'use strict';
/**
 * bt-oi-daily-lib.js — shared plumbing for docs/208 T2 (bt-writing-daily.js) and T3 (bt-mismatch-daily.js).
 *
 * WHAT IS COPIED, AND FROM WHERE
 *   The corporate-action detection (detectCA and its helpers, cashDistOf, pushBasis, the straddle-collapse state)
 *   is COPIED VERBATIM from bt-premove.js (the reviewed implementation, docs/191-193): NSE's CM prevClose is the
 *   RAW previous close in both eras, so a bonus/split ex-date would otherwise be a fake -50%/-80% "move".
 *   bt-premove.js is not required (it runs its study on load); nothing in it was changed.
 *
 * WHAT IT DOES
 *   runPass() walks the union calendar of bt-data/bhav-equity and bt-data/bhav-stocks (Muhurat sessions removed,
 *   2021-03-30 known missing, unseen Saturday sessions detected from prevClose mismatches, exactly as bt-premove),
 *   and for every F&O stock-day calls onStockDay(ctx) with the equity row, the corporate-action verdict and the
 *   stock's option rows for today and for the previous session. After the pass it returns per-day returns
 *   (close->close with the CA factor, open->close) and the F&O medians used for idiosyncratic returns.
 *   It also provides the circular moving-block bootstrap (docs/195: blocks 5 and 20, 2,000 resamples, seeded) and
 *   the per-variant gate evaluation (mean net > 0, both block CIs above 0, majority of test years positive, DSR >= 0.95).
 *
 * Public NSE files only. No broker call, no network, no write outside bt-data/*-result.json (done by the callers).
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const V = require(path.join(__dirname, 'bt-validate.js'));

const ROOT = __dirname; // was the old-PC hardcoded path C:/Users/Admin/Downloads/Expiry-Friday-5x
const EQ_DIR = path.join(ROOT, 'bt-data', 'bhav-equity');
const ST_DIR = path.join(ROOT, 'bt-data', 'bhav-stocks');
const START = process.env.BT_START || '2014-09-01';     // env overrides: smoke tests only
const SPLIT = process.env.BT_SPLIT || '2021-01-01';
const MAX_DAY = process.env.BT_MAX_DAY || '2026-10-07';
const BOOT = 2000, BLOCKS = [5, 20];
const MUHURAT = ['2015-11-11', '2017-10-19', '2018-11-07', '2021-11-04', '2022-10-24', '2024-11-01', '2025-10-21'];
const MISSING_SESSIONS = ['2021-03-30'];
/* constants copied from bt-premove.js */
const ATM_MAX = 0.05, GAP_RESET = 3, LIQ = 25, IVC_MIN = 0.03, FP_MIN = 0.02, CASH_PP = 0.04;

/* ── Black-Scholes, IV bisection: copied from bt-premove.js (itself from bt-greek-buy-12y-stocks.js) ── */
const R = 0.065;
const N = (x) => V.normCdf(x);
function bs(type, S, K, s, T) {
  const sq = Math.sqrt(T), d1 = (Math.log(S / K) + (R + s * s / 2) * T) / (s * sq), d2 = d1 - s * sq;
  return type === 'CE' ? S * N(d1) - K * Math.exp(-R * T) * N(d2) : K * Math.exp(-R * T) * N(-d2) - S * N(-d1);
}
function iv(type, S, K, price, T) {
  if (!(price > 0) || !(T > 0)) return null;
  const intrinsic = type === 'CE' ? Math.max(0, S - K * Math.exp(-R * T)) : Math.max(0, K * Math.exp(-R * T) - S);
  if (price <= intrinsic + 1e-6 || bs(type, S, K, 5, T) < price) return null;
  let lo = 0.005, hi = 5;
  for (let i = 0; i < 70; i++) { const m = (lo + hi) / 2; if (bs(type, S, K, m, T) > price) hi = m; else lo = m; }
  return (lo + hi) / 2;
}
const T_OF = (exp, day) => (Date.parse(exp + 'T15:30:00+05:30') - Date.parse(day + 'T15:30:00+05:30')) / (365 * 86400e3);

/* ── small helpers (copied) ── */
const num = (v) => { if (v === undefined || v === null) return null; const s = String(v).trim(); if (s === '') return null; const x = Number(s); return Number.isFinite(x) ? x : null; };
const fin = (x) => typeof x === 'number' && Number.isFinite(x);
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
function median(a) { const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
function quantile(sorted, p) { const n = sorted.length; if (!n) return NaN; const h = (n - 1) * p, f = Math.floor(h); return f + 1 < n ? sorted[f] + (h - f) * (sorted[f + 1] - sorted[f]) : sorted[f]; }
function mulberry32(a) { return function () { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const r4 = (x) => (fin(x) ? +x.toFixed(4) : null);
const r3 = (x) => (fin(x) ? +x.toFixed(3) : null);
const r2 = (x) => (fin(x) ? +x.toFixed(2) : null);
const r6 = (x) => (fin(x) ? +x.toFixed(6) : null);
const yearOf = (d) => d.slice(0, 4);

/* ── file loading (copied; option rows: [expiry, strike, isPE, close, vol, oi, chgOi, open, lot]) ── */
const unreadable = [];
function readGz(f) {
  try { return zlib.gunzipSync(fs.readFileSync(f)).toString().split('\n'); }
  catch (e) { unreadable.push(path.basename(f)); return null; }
}
function loadEq(stamp) {
  const f = path.join(EQ_DIR, `eq-${stamp}.csv.gz`);
  if (!fs.existsSync(f)) return null;
  const lines = readGz(f); if (!lines) return null;
  const h = lines[0].trim().split(','), ix = Object.fromEntries(h.map((k, i) => [k, i]));
  const m = new Map();
  for (let i = 1; i < lines.length; i++) {
    const L = lines[i].trim(); if (!L) continue;
    const c = L.split(',');
    m.set(c[ix.sym], { o: num(c[ix.open]), h: num(c[ix.high]), l: num(c[ix.low]), c: num(c[ix.close]), pc: num(c[ix.prevClose]),
      vol: num(c[ix.vol]), foi: num(c[ix.futOi]), fchg: num(c[ix.futChgOi]), fvol: num(c[ix.futVol]), fnc: num(c[ix.futNearClose]), fne: (c[ix.futNearExp] || '').trim() || null });
  }
  return m;
}
function loadStk(stamp) {
  const f = path.join(ST_DIR, `stk-${stamp}.csv.gz`);
  if (!fs.existsSync(f)) return null;
  const lines = readGz(f); if (!lines) return null;
  const h = lines[0].trim().split(','), ix = Object.fromEntries(h.map((k, i) => [k, i]));
  const by = new Map();
  for (let i = 1; i < lines.length; i++) {
    const L = lines[i].trim(); if (!L) continue;
    const c = L.split(',');
    const t = c[ix.type]; if (t !== 'CE' && t !== 'PE') continue;
    const sym = c[ix.sym];
    let a = by.get(sym); if (!a) { a = []; by.set(sym, a); }
    a.push([c[ix.expiry], num(c[ix.strike]), t === 'PE', num(c[ix.close]), num(c[ix.vol]), num(c[ix.oi]), num(c[ix.chgOi]), num(c[ix.open]), ix.lot !== undefined ? num(c[ix.lot]) : null]);
  }
  return by;
}

/* ── near-expiry ATM straddle state, the part of bt-premove.optSummary that detectCA's state needs (copied) ── */
function atmOf(rows, exp, S, minVol) {
  const m = new Map();
  for (const r of rows) {
    if (r[0] !== exp || !(r[4] >= minVol) || !(r[3] > 0) || r[1] === null) continue;
    const o = m.get(r[1]) || {}; if (r[2]) { o.pe = r[3]; o.vpe = r[4]; } else { o.ce = r[3]; o.vce = r[4]; } m.set(r[1], o);
  }
  let best = null;
  for (const [k, o] of m) {
    if (!(o.ce > 0 && o.pe > 0) || Math.abs(k / S - 1) > ATM_MAX) continue;
    const d = Math.abs(k - S);
    if (!best || d < best.d || (d === best.d && k < best.k)) best = { k, ce: o.ce, pe: o.pe, vce: o.vce, vpe: o.vpe, d };
  }
  return best;
}
function stradState(rows, S, day) {
  const expSet = new Set(); for (const r of rows) if (r[0] > day) expSet.add(r[0]);
  const near = [...expSet].sort()[0] || null;
  const o = { strad: false, dte: null, atmIV: null, stradCollapsed: false };
  if (!near) return o;
  const T = T_OF(near, day); if (!(T > 0)) return o;
  o.dte = T * 365;
  const a = atmOf(rows, near, S, LIQ);
  if (a) {
    o.strad = true;
    const ic = iv('CE', S, a.k, a.ce, T), ip = iv('PE', S, a.k, a.pe, T);
    if (ic !== null && ip !== null) o.atmIV = (ic + ip) / 2 * 100;
    o.stradCollapsed = a.ce + a.pe <= bs('CE', S, a.k, 0.05, T) + bs('PE', S, a.k, 0.05, T);
  }
  return o;
}

/* ── corporate actions: COPIED VERBATIM from bt-premove.js (see its comment block for the evidence) ── */
const NICE = (() => { const s = new Set([2, 2.5, 4, 5, 10, 20, 25, 50, 100, 0.5, 0.2, 0.1]); for (let a = 1; a <= 10; a++) for (let b = 1; b <= 10; b++) s.add(+((a + b) / b).toFixed(6)); return [...s].sort((x, y) => x - y); })();
function prevIndex(rows) {
  const m = new Map();
  for (const r of rows) {
    if (r[1] === null) continue;
    const key = r[0] + '|' + (r[2] ? 1 : 0);
    let a = m.get(key); if (!a) { a = { s: [], oiN: new Map(), clN: new Map(), byOi: new Map(), byCl: new Map() }; m.set(key, a); }
    a.s.push([r[1], r[5] > 0 ? r[5] : 0, r[3] > 0 ? r[3] : 0]);
    if (r[5] > 0) { a.oiN.set(r[5], (a.oiN.get(r[5]) || 0) + 1); a.byOi.set(r[5], r[1]); }
    if (r[3] > 0) { a.clN.set(r[3], (a.clN.get(r[3]) || 0) + 1); a.byCl.set(r[3], r[1]); }
  }
  for (const a of m.values()) a.s.sort((x, y) => x[0] - y[0]);
  return m;
}
function contScore(rowsT, pidx, F) {
  let n = 0, m = 0;
  for (const r of rowsT) {
    if (r[1] === null) continue;
    const a = pidx.get(r[0] + '|' + (r[2] ? 1 : 0)); if (!a || !a.s.length) continue;
    const K = r[1] * F, s = a.s;
    let lo = 0, hi = s.length - 1; while (lo < hi) { const mid = (lo + hi) >> 1; if (s[mid][0] < K) lo = mid + 1; else hi = mid; }
    let b = s[lo]; if (lo > 0 && Math.abs(s[lo - 1][0] - K) < Math.abs(b[0] - K)) b = s[lo - 1];
    if (Math.abs(b[0] / K - 1) > 0.004) continue;
    const prior = r[5] !== null ? r[5] - (r[6] || 0) : 0;
    if (prior > 0 && b[1] > 0 && a.oiN.get(b[1]) === 1) {
      n++; const o = b[1];
      if (Math.abs(prior - o) <= Math.max(1, 0.01 * o) || Math.abs(prior - F * o) <= Math.max(1, 0.01 * F * o)) m++;
    } else if (!(r[4] > 0) && r[3] > 0 && b[2] > 0 && a.clN.get(b[2]) === 1) {
      n++; if (r[3] === b[2]) m++;
    }
  }
  return { n, m };
}
function fingerprintF(rowsT, pidx) {
  const ratios = [];
  for (const r of rowsT) {
    if (r[1] === null || !(r[1] > 0)) continue;
    const a = pidx.get(r[0] + '|' + (r[2] ? 1 : 0)); if (!a) continue;
    const prior = r[5] !== null ? r[5] - (r[6] || 0) : 0;
    if (prior > 0 && a.oiN.get(prior) === 1) ratios.push(a.byOi.get(prior) / r[1]);
    else if (!(r[4] > 0) && r[3] > 0 && a.clN.get(r[3]) === 1) ratios.push(a.byCl.get(r[3]) / r[1]);
  }
  if (ratios.length < 3) return null;
  const med = median(ratios), agree = ratios.filter((x) => Math.abs(x / med - 1) <= 0.005);
  if (agree.length < 3 || agree.length / ratios.length < 0.6) return null;
  return { F: mean(agree), n: ratios.length, share: agree.length / ratios.length };
}
function detectCA(e, s, prevDay, rowsT, rowsPrev) {
  const rr = e.c / s.lastClose - 1, g = s.lastClose / e.c;
  const postExp = s.lastFne === prevDay;
  const q1 = s.lastFoi > 0 && fin(e.foi) && fin(e.fchg) ? (e.foi - e.fchg) / s.lastFoi : null;
  if (q1 !== null && !postExp && q1 <= 0.05) return { F: 1, kind: 'cancelled', q1 };
  const cands = [];
  if (q1 !== null && !postExp && Math.abs(q1 - 1) > 0.005) cands.push({ F: q1, src: 'futOI' });
  const fpc = s.lastClose / e.pc; if (Math.abs(fpc - 1) > 5e-4) cands.push({ F: fpc, src: 'prevClose' });
  if (Math.abs(rr) >= 0.07) for (const v of NICE) if (Math.abs(g / v - 1) <= 0.15) cands.push({ F: v, src: 'ratio' });
  const usable = cands.filter((c) => Math.abs(c.F - 1) >= 0.02);
  const haveOpt = rowsT && rowsT.length && rowsPrev && rowsPrev.length;
  let pidx = null;
  if (usable.length && haveOpt) {
    pidx = prevIndex(rowsPrev); const base = contScore(rowsT, pidx, 1);
    const baseShare = base.n >= 3 ? base.m / base.n : 0;
    let best = null;
    for (const c of usable) {
      const sc = contScore(rowsT, pidx, c.F);
      if (sc.n < 3) continue;
      const share = sc.m / sc.n;
      if (sc.m >= 3 && share >= 0.6 && share > baseShare && (!best || share > best.share || (share === best.share && c.src === 'futOI'))) best = { ...c, share, n: sc.n };
    }
    if (best) return { F: best.F, kind: best.src, q1, share: best.share, n: best.n };
  }
  if (haveOpt && Math.abs(rr) >= FP_MIN) {
    if (!pidx) pidx = prevIndex(rowsPrev);
    const fp = fingerprintF(rowsT, pidx);
    if (fp && Math.abs(fp.F - 1) >= 0.02 && Math.abs(fp.F * (1 + rr) - 1) < Math.abs(rr)) return { F: fp.F, kind: 'fingerprint', q1, share: fp.share, n: fp.n };
  }
  if (usable.length && !haveOpt) {
    const fq = usable.find((c) => c.src === 'futOI');
    if (fq && Math.abs(fq.F * (1 + rr) - 1) <= 0.5 * Math.abs(rr)) return { F: fq.F, kind: 'futOI', q1, noOptions: true };
  }
  return pricedOrNone(rr, s, q1, usable.length, rowsT);
}
function allNewContracts(rowsT) {
  if (!rowsT) return false;
  let nOi = 0, nNew = 0;
  for (const r of rowsT) { if (!(r[5] > 0)) continue; nOi++; if (r[5] - (r[6] || 0) === 0) nNew++; }
  return nOi >= 3 && nNew === nOi;
}
function pricedOrNone(rr, s, q1, nRejected, rowsT) {
  if (s.lastIvCollapsed && Math.abs(rr) >= 0.15 && allNewContracts(rowsT)) return { F: 1, kind: 'earlyExpiry', q1 };
  if (s.lastStradCollapsed && rr <= -IVC_MIN) return { F: 1, kind: 'ivCollapse', q1 };
  return { F: 1, kind: 'none', q1, rejected: nRejected };
}
function cashDistOf(e, s, day, i) {
  if (!(e.fnc > 0 && s.lastFnc > 0 && s.lastClose > 0 && e.fne && e.fne === s.lastFne && e.fne > day)) return null;
  const rawS = e.c / s.lastClose - 1, rawF = e.fnc / s.lastFnc - 1, b0 = s.lastFnc / s.lastClose - 1, b1 = e.fnc / e.c - 1, gap = rawS - rawF;
  const bm2 = s.bPrev2;
  if (rawS < 0 && b0 <= -CASH_PP && gap <= -CASH_PP && Math.abs(gap - b0) <= 0.015 && Math.abs(b1) <= 0.015
    && bm2 && bm2.d === i - 2 && bm2.fne === e.fne && Math.abs(b0 - bm2.b) <= 0.01) return { rawF, b0, b1 };
  return null;
}
function pushBasis(s, e, i) { s.bPrev2 = s.bPrev; s.bPrev = e.fnc > 0 && e.c > 0 && e.fne ? { d: i, fne: e.fne, b: e.fnc / e.c - 1 } : null; }
const DROP_KINDS = new Set(['cancelled', 'earlyExpiry', 'ivCollapse', 'cashDist']);
const RESTART_KINDS = new Set(['cancelled', 'earlyExpiry', 'ivCollapse']);

/* ═══════════════ the chronological pass ═══════════════
 * onStockDay(ctx) for every valid equity row; ctx = { i, day, sym, e, Fca, caKind, drop, prevOk, lastClose, r0, rowsT, rowsPrev }
 *   prevOk: the stock had an equity row on day i-1 (the previous session of the calendar). An unseen session between
 *   i-1 and i is only known at the END of day i (gapBefore[i]); callers must re-check gapBefore after the pass.
 *   rowsPrev: the stock's option rows of day i-1 (null if no option file on i-1). rowsT: today's (null if none). */
function runPass({ onStockDay, onDayEnd, label = '' }) {
  const t0 = Date.now();
  const listDays = (dir, re) => (fs.existsSync(dir) ? fs.readdirSync(dir) : []).map((f) => re.exec(f)).filter(Boolean).map((m) => `${m[1]}-${m[2]}-${m[3]}`);
  const eqDays = listDays(EQ_DIR, /^eq-(\d{4})(\d{2})(\d{2})\.csv\.gz$/);
  const stDays = listDays(ST_DIR, /^stk-(\d{4})(\d{2})(\d{2})\.csv\.gz$/);
  const MUH = new Set(MUHURAT);
  const allDays = [...new Set([...eqDays, ...stDays])].sort();
  const days = allDays.filter((d) => !MUH.has(d) && d >= START && d <= MAX_DAY);
  const D = days.length;
  const eqSet = new Set(eqDays);
  const gapBefore = new Uint8Array(D);
  const gapKnown = [...MUHURAT, ...MISSING_SESSIONS];
  for (let i = 1; i < D; i++) for (const m of gapKnown) if (m > days[i - 1] && m < days[i]) gapBefore[i] = 1;
  const hasEq = new Uint8Array(D), mkt = new Float64Array(D).fill(NaN), mktOc = new Float64Array(D).fill(NaN);
  const dayRet = new Array(D);                 // Map sym -> [r (CA-adjusted close->close, null on a drop day), oc (open->close of the day)]
  const st = new Map();
  let prevOpt = null, prevOptDay = -1;
  const cnt = { eqDaysMissing: 0, stkDaysMissing: 0, rowsBad: 0, resets: 0, unseenSessionDays: 0 };
  const caCount = {};
  for (let i = 0; i < D; i++) {
    const day = days[i], stamp = day.replace(/-/g, '');
    const eq = eqSet.has(day) ? loadEq(stamp) : null;
    if (!eq) { cnt.eqDaysMissing++; prevOpt = null; prevOptDay = -1; continue; }
    hasEq[i] = 1;
    const opt = loadStk(stamp);
    if (!opt) cnt.stkDaysMissing++;
    const optPrev = prevOptDay === i - 1 ? prevOpt : null;
    const dr = new Map(), rets = [], ocs = [];
    let pcMismatch = 0, pcSeen = 0;
    for (const [sym, e] of eq) {
      if (!(e.c > 0) || !(e.pc > 0) || !(e.h > 0) || !(e.l > 0)) { cnt.rowsBad++; continue; }
      let s = st.get(sym);
      if (s && i - s.last - 1 > GAP_RESET) { s = null; cnt.resets++; }
      const fresh = () => ({ last: -1, lastClose: null, lastFoi: null, lastFne: null, lastFnc: null, lastIvCollapsed: false, lastStradCollapsed: false, bPrev: null, bPrev2: null });
      if (!s) { s = fresh(); st.set(sym, s); }
      const oc = e.o > 0 ? e.c / e.o - 1 : null;
      if (oc !== null) ocs.push(oc);
      const prevOk = s.last === i - 1 && s.lastClose > 0;
      const lastClose = s.lastClose;
      const rowsT = opt ? opt.get(sym) || null : null, rowsPrev = optPrev ? optPrev.get(sym) || null : null;
      let Fca = 1, ca = { kind: 'none' }, pcAdj = e.pc;
      if (prevOk) {
        pcSeen++; if (Math.abs(s.lastClose / e.pc - 1) > 5e-4) pcMismatch++;
        ca = detectCA(e, s, days[i - 1], rowsT, rowsPrev);
        if (ca.kind === 'none') { const cd = cashDistOf(e, s, day, i); if (cd) ca = { F: 1, kind: 'cashDist' }; }
        if (DROP_KINDS.has(ca.kind)) {
          caCount[ca.kind] = (caCount[ca.kind] || 0) + 1;
          dr.set(sym, [null, oc]);
          onStockDay({ i, day, sym, e, Fca: 1, caKind: ca.kind, drop: true, prevOk, lastClose, r0: null, rowsT, rowsPrev });
          if (RESTART_KINDS.has(ca.kind)) { s = fresh(); st.set(sym, s); }
          s.last = i; s.lastClose = e.c; s.lastFoi = e.foi; s.lastFne = e.fne; s.lastFnc = e.fnc; s.lastIvCollapsed = false; s.lastStradCollapsed = false; pushBasis(s, e, i);
          continue;
        }
        Fca = ca.F; pcAdj = s.lastClose / Fca;
        if (ca.kind !== 'none') caCount[ca.kind] = (caCount[ca.kind] || 0) + 1;
      }
      const r0 = e.c / pcAdj - 1;
      dr.set(sym, [r0, oc]); rets.push(r0);
      onStockDay({ i, day, sym, e, Fca, caKind: ca.kind, drop: false, prevOk, lastClose, r0, rowsT, rowsPrev });
      const os = rowsT ? stradState(rowsT, e.c, day) : null;
      s.last = i; s.lastClose = e.c; s.lastFoi = e.foi; s.lastFne = e.fne; s.lastFnc = e.fnc; pushBasis(s, e, i);
      s.lastIvCollapsed = !!(os && os.strad && os.dte >= 2 && !(os.atmIV > 5));
      s.lastStradCollapsed = !!(os && os.strad && os.dte >= 2 && os.stradCollapsed);
    }
    dayRet[i] = dr;
    mkt[i] = rets.length ? median(rets) : NaN;
    mktOc[i] = ocs.length ? median(ocs) : NaN;
    if (pcSeen >= 20 && pcMismatch / pcSeen > 0.5) { if (!gapBefore[i]) cnt.unseenSessionDays++; gapBefore[i] = 1; }
    if (onDayEnd) onDayEnd(i, day);
    prevOpt = opt; prevOptDay = opt ? i : -1;
    if (i % 100 === 0) process.stderr.write(`  ${label} pass: ${i}/${D} ${day}, ${((Date.now() - t0) / 1000).toFixed(0)}s, heap ${(process.memoryUsage().heapUsed / 1e9).toFixed(2)} GB\r`);
  }
  process.stderr.write('\n');
  return { days, D, hasEq, gapBefore, dayRet, mkt, mktOc, cnt, caCount, unreadable, secs: (Date.now() - t0) / 1000 };
}

/* next-session outcome of a row (stock sym, signal day i): null + reason if not usable */
function nextOutcome(P, i, sym) {
  const j = i + 1;
  if (P.gapBefore[i]) return { why: 'signalSpansUnseenSession' };
  if (j >= P.D) return { why: 'endOfData' };
  if (!P.hasEq[j]) return { why: 'nextEqFileMissing' };
  if (P.gapBefore[j]) return { why: 'nextSpansRemovedSession' };
  const nx = P.dayRet[j].get(sym);
  if (!nx) return { why: 'stockAbsentNextDay' };
  const oc = nx[1], r = nx[0];
  return { j, oc, ocIdio: oc !== null && fin(P.mktOc[j]) ? oc - P.mktOc[j] : null, cc: r, ccIdio: r !== null && fin(P.mkt[j]) ? r - P.mkt[j] : null };
}

/* per-stock trailing mean |idiosyncratic open->close| over the stock's own sessions t-19..t (>= 15), known at the close of t */
function trailingAbsOcIdio(P) {
  const bySym = new Map();
  for (let i = 0; i < P.D; i++) {
    if (!P.hasEq[i] || !fin(P.mktOc[i])) continue;
    for (const [sym, v] of P.dayRet[i]) { if (v[1] === null) continue; let a = bySym.get(sym); if (!a) { a = []; bySym.set(sym, a); } a.push([i, Math.abs(v[1] - P.mktOc[i])]); }
  }
  /* returns fn(sym, i) */
  const idx = new Map();
  for (const [sym, a] of bySym) { const m = new Map(); a.forEach((x, k) => m.set(x[0], k)); idx.set(sym, m); }
  return (sym, i) => {
    const a = bySym.get(sym); if (!a) return null;
    const m = idx.get(sym);
    let k = m.get(i);
    if (k === undefined) { let lo = 0, hi = a.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (a[mid][0] <= i) lo = mid + 1; else hi = mid; } k = lo - 1; }
    if (k < 0) return null;
    let s = 0, n = 0;
    for (let q = k; q >= 0 && a[q][0] >= i - 19; q--) { s += a[q][1]; n++; }
    return n >= 15 && s > 0 ? s / n : null;
  };
}

/* ═══════════════ bootstrap and gates (docs/195) ═══════════════ */
function makeBoot(P, seed) {
  const firstTest = P.days.findIndex((d) => d >= SPLIT);
  const idx = []; for (let i = firstTest; i >= 0 && i < P.D; i++) if (P.hasEq[i]) idx.push(i);
  const pos = new Int32Array(P.D).fill(-1); idx.forEach((d, p) => { pos[d] = p; });
  const n = idx.length, rng = mulberry32(seed), W = {};
  for (const Lb of BLOCKS) {
    W[Lb] = [];
    for (let b = 0; b < BOOT; b++) {
      const w = new Uint16Array(n); let c = 0;
      while (c < n) { const s0 = Math.floor(rng() * n); for (let k = 0; k < Lb && c < n; k++, c++) w[(s0 + k) % n]++; }
      W[Lb].push(w);
    }
  }
  return { idx, pos, n, W };
}
const pctl = (arr, p) => { const s = Float64Array.from(Array.from(arr).filter(Number.isFinite)).sort(); return s.length ? quantile(s, p) : NaN; };
const sdArr = (arr) => { const a = Array.from(arr).filter(Number.isFinite); return a.length > 1 ? V.std(a) : NaN; };
function bootRatio(sum, c, U) {
  const out = {};
  for (const Lb of BLOCKS) {
    const arr = new Float64Array(BOOT);
    for (let b = 0; b < BOOT; b++) { const w = U.W[Lb][b]; let S = 0, C = 0; for (let p = 0; p < U.n; p++) { const ww = w[p]; if (ww) { S += ww * sum[p]; C += ww * c[p]; } } arr[b] = C ? S / C : NaN; }
    out[Lb] = arr;
  }
  return out;
}
/* ratio of two trade-weighted means (signal rows vs reference rows), bootstrapped on the same resamples */
function bootRatioOfMeans(s1, c1, s2, c2, U) {
  const out = {};
  for (const Lb of BLOCKS) {
    const arr = new Float64Array(BOOT);
    for (let b = 0; b < BOOT; b++) { const w = U.W[Lb][b]; let A = 0, B = 0, C = 0, E = 0; for (let p = 0; p < U.n; p++) { const ww = w[p]; if (ww) { A += ww * s1[p]; B += ww * c1[p]; C += ww * s2[p]; E += ww * c2[p]; } } arr[b] = B && C && E ? (A / B) / (C / E) : NaN; }
    out[Lb] = arr;
  }
  return out;
}

/**
 * Evaluate one directional variant on TEST: trades = [{ i, g }] with g the signed gross return (fraction).
 * Returns everything the docs/195 gate needs except the DSR (finalised once every variant is known: finalizeDsr).
 * costs: fractions, base first.  Hit = g > 0 (gross, before cost) vs 50%.
 */
function evalVariant(trades, U, P, costs, train) {
  const base = costs[0];
  const sum = new Float64Array(U.n), c = new Float64Array(U.n), hit = new Float64Array(U.n);
  const byYear = {};
  let n = 0, s = 0, h = 0;
  for (const t of trades) {
    const p = U.pos[t.i]; if (p < 0) continue;
    sum[p] += t.g; c[p]++; if (t.g > 0) hit[p]++;
    n++; s += t.g; if (t.g > 0) h++;
    const y = yearOf(P.days[t.i]); const by = (byYear[y] = byYear[y] || { n: 0, s: 0, h: 0 }); by.n++; by.s += t.g; if (t.g > 0) by.h++;
  }
  const o = { n, days: 0 };
  if (!n) return o;
  const bt = bootRatio(sum, c, U), bh = bootRatio(hit, c, U);
  const ci = Object.fromEntries(BLOCKS.map((Lb) => [Lb, [r6(pctl(bt[Lb], 0.025) - base), r6(pctl(bt[Lb], 0.975) - base)]]));
  const ciHit = Object.fromEntries(BLOCKS.map((Lb) => [Lb, [r4(pctl(bh[Lb], 0.025)), r4(pctl(bh[Lb], 0.975))]]));
  const seRaw = Math.max(...BLOCKS.map((Lb) => sdArr(bt[Lb]))), se = n >= 5 && seRaw > 1e-12 ? seRaw : NaN;   // z undefined for a handful of trades
  const years = Object.keys(byYear).sort();
  const yearsPos = years.filter((y) => byYear[y].s / byYear[y].n - base > 0).length;
  const series = []; for (let p = 0; p < U.n; p++) if (c[p] > 0) series.push(sum[p] / c[p] - base);
  const meanG = s / n;
  Object.assign(o, {
    days: series.length, hitRate: r4(h / n), ciHit,
    meanGross: r6(meanG), meanNet: Object.fromEntries(costs.map((k) => [`net${(k * 100).toFixed(2)}pct`, r6(meanG - k)])),
    ci95NetBase: ci, zGross: r3(se > 0 ? meanG / se : NaN), zNet: r3(se > 0 ? (meanG - base) / se : NaN),
    byYear: Object.fromEntries(years.map((y) => [y, { n: byYear[y].n, net: r6(byYear[y].s / byYear[y].n - base), hit: r4(byYear[y].h / byYear[y].n) }])),
    yearsPositive: `${yearsPos}/${years.length}`, _base: base, _yearsPos: yearsPos, _years: years.length, _series: series,
    sharpePerDay: r4(V.sharpe(series)),
  });
  if (train) o.train = train;
  return o;
}
function finalizeDsr(variants, nTrials) {
  const srs = variants.filter((v) => v && v._series && v._series.length >= 4).map((v) => V.sharpe(v._series));
  const empVar = srs.length > 1 ? V.std(srs) ** 2 : null;
  for (const v of variants) {
    if (!v || !v._series) continue;
    const d0 = v._series.length >= 4 ? V.deflatedSharpe(v._series, nTrials) : { dsr: null };
    const d1 = v._series.length >= 4 && empVar !== null ? V.deflatedSharpe(v._series, nTrials, empVar) : { dsr: null };
    const dsr = d0.dsr === null ? null : d1.dsr === null ? d0.dsr : Math.min(d0.dsr, d1.dsr);
    v.deflatedSharpe = { dsr, dsrNullVar: d0.dsr, dsrEmpiricalTrialVar: d1.dsr, sr: d0.sr, srBenchmarkNullVar: d0.srBenchmark, srBenchmarkEmpVar: d1.srBenchmark, nTrials, empiricalTrialSharpeVar: r6(empVar) };
    const gate = { meanNetAboveZero: v.meanGross - (v._base || 0) > 0, ci5Above0: v.ci95NetBase[5][0] > 0, ci20Above0: v.ci95NetBase[20][0] > 0,
      majorityYearsPositive: v._yearsPos > v._years / 2, dsrAtLeast095: dsr !== null && dsr >= 0.95 };
    v.gate = gate; v.verdict = Object.values(gate).every(Boolean) ? 'PASS' : 'FAIL';
    delete v._series; delete v._yearsPos; delete v._years; delete v._base;
  }
}

module.exports = { ROOT, START, SPLIT, MAX_DAY, BOOT, BLOCKS, MUHURAT, MISSING_SESSIONS, LIQ,
  runPass, nextOutcome, trailingAbsOcIdio, makeBoot, bootRatio, bootRatioOfMeans, evalVariant, finalizeDsr, pctl, sdArr,
  fin, mean, median, quantile, mulberry32, r2, r3, r4, r6, yearOf, T_OF };
