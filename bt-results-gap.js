#!/usr/bin/env node
/**
 * bt-results-gap.js — ROUTE C of docs/195 (binding pre-registration): after a results board meeting,
 * does the opening gap of the first session continue or reverse by the close, and can a FUTURE
 * (stock-price proxy) or the ATM option capture it after costs?
 *
 *   node --max-old-space-size=8192 bt-results-gap.js
 *
 * EVENT  D = the first trading session strictly after... more precisely: the first session of our calendar
 *        with days[i-1] <= meetingDate < days[i] (a meeting on D-1, or on a weekend/holiday before D),
 *        isResults, not cancelled before 09:15 IST on D, stock-month covered by the feed, bhavcopy symbol
 *        mapped with toNseSym (makeMapper(loadSymbolChanges()) of bt-board-meetings-history.js).
 *        Gap g = open(D)/close(D-1) * F - 1, F = corporate-action factor (bt-premove.js detectCA, copied).
 *        Trigger |g| >= 2%. One trade per stock per day per variant.
 *   C1  continuation, FUTURE proxy: stock open(D) -> close(D) in the gap direction, cost 0.10% (0.05 / 0.20 shown)
 *   C2  reversal, same trigger, opposite direction
 *   C3  ATM option of the gap direction (gap up -> CE, down -> PE), near expiry (first expiry > D), strike nearest
 *       open(D), open print -> close print of D, leg must trade >= 25 contracts on D; cost 4% (2 / 6 shown)
 *   C4  the opposite option (gap up -> PE, down -> CE)
 * STATISTICS  train 2014-09-01..2020-12-31, test 2021-01-01..2026-10-07; mean per trade; circular moving-block
 *   bootstrap over the period's trading days (blocks 5 and 20, 2000 resamples, seeded) of sum(net)/sum(n);
 *   per-year table; deflated Sharpe (bt-validate.js) on the per-day series (mean net of that day's trades)
 *   with nTrials = every variant evaluated. PASS (test): mean > 0, both CIs above 0, positive in a majority
 *   of test years, DSR >= 0.95.
 *
 * No broker calls. Reads bt-data only. Writes bt-data/results-gap-result.json.
 * ENV (smoke only): RG_MAX_DAY (default 2026-10-07), RG_OUT.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const V = require('C:/Users/Admin/Downloads/Expiry-Friday-5x/bt-validate.js');
const BMH = require('C:/Users/Admin/Downloads/Expiry-Friday-5x/bt-board-meetings-history.js');

const ROOT = 'C:/Users/Admin/Downloads/Expiry-Friday-5x';
const EQ_DIR = path.join(ROOT, 'bt-data', 'bhav-equity');
const ST_DIR = path.join(ROOT, 'bt-data', 'bhav-stocks');
const CAL_FILE = path.join(ROOT, 'bt-data', 'board-meetings.json');
const COV_FILE = path.join(ROOT, 'bt-data', 'board-meetings-coverage.json');
const SYMMAP_FILE = path.join(ROOT, 'bt-data', 'board-meetings-symbol-map.json');
const OUT = process.env.RG_OUT || path.join(ROOT, 'bt-data', 'results-gap-result.json');
const START = '2014-09-01';
const SPLIT = '2021-01-01';
const MAX_DAY = process.env.RG_MAX_DAY || '2026-10-07';
const BOOT = 2000, SEED = 195;
const BLOCKS = [5, 20];
const TRIGGER = 0.02;
const LIQ = 25;
const ATM_MAX = 0.05;
const GAP_RESET = 3;
const FUT_COSTS = [0.0005, 0.0010, 0.0020], FUT_BASE = 0.0010;
const OPT_COSTS = [0.02, 0.04, 0.06], OPT_BASE = 0.04;
const BUCKETS = [['2-4%', 0.02, 0.04], ['4-7%', 0.04, 0.07], ['7%+', 0.07, Infinity]];
const LIQ_BUCKETS = [[25, 100], [100, 500], [500, Infinity]];   // contracts traded by the chosen leg on D
const IVC_MIN = 0.03, FP_MIN = 0.02, CASH_PP = 0.04;
const MUHURAT = ['2015-11-11', '2017-10-19', '2018-11-07', '2021-11-04', '2022-10-24', '2024-11-01', '2025-10-21'];
const MISSING_SESSIONS = ['2021-03-30'];

/* ── copied from bt-premove.js (unchanged logic) ── */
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
const num = (v) => { if (v === undefined || v === null) return null; const s = String(v).trim(); if (s === '') return null; const x = Number(s); return Number.isFinite(x) ? x : null; };
const fin = (x) => typeof x === 'number' && Number.isFinite(x);
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
function median(a) { const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
function quantile(sorted, p) { const n = sorted.length; if (!n) return NaN; const h = (n - 1) * p, f = Math.floor(h); return f + 1 < n ? sorted[f] + (h - f) * (sorted[f + 1] - sorted[f]) : sorted[f]; }
function mulberry32(a) { return function () { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const r4 = (x) => (fin(x) ? +x.toFixed(4) : null);
const r3 = (x) => (fin(x) ? +x.toFixed(3) : null);
const pct = (x, d = 2) => (fin(x) ? (x * 100).toFixed(d) + '%' : 'n/a');
const yearOf = (d) => d.slice(0, 4);

const unreadable = [];
function readGz(f) { try { return zlib.gunzipSync(fs.readFileSync(f)).toString().split('\n'); } catch (e) { unreadable.push(path.basename(f)); return null; } }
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
      foi: num(c[ix.futOi]), fchg: num(c[ix.futChgOi]), fnc: num(c[ix.futNearClose]), fne: (c[ix.futNearExp] || '').trim() || null });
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
    // [expiry, strike, isPE, close, vol, oi, chgOi, open, lot]
    a.push([c[ix.expiry], num(c[ix.strike]), t === 'PE', num(c[ix.close]), num(c[ix.vol]), num(c[ix.oi]), num(c[ix.chgOi]), num(c[ix.open]), ix.lot !== undefined ? num(c[ix.lot]) : null]);
  }
  return by;
}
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
/* the straddle-state part of bt-premove.js optSummary (needed only for the ivCollapse / earlyExpiry CA rules) */
function stradState(rows, S, day) {
  let near = null;
  for (const r of rows) if (r[0] > day && (near === null || r[0] < near)) near = r[0];
  if (!near) return null;
  const T = T_OF(near, day); if (!(T > 0)) return null;
  const a = atmOf(rows, near, S, LIQ); if (!a) return null;
  const ic = iv('CE', S, a.k, a.ce, T), ip = iv('PE', S, a.k, a.pe, T);
  return { dte: T * 365, atmIV: ic !== null && ip !== null ? (ic + ip) / 2 * 100 : null,
    stradCollapsed: a.ce + a.pe <= bs('CE', S, a.k, 0.05, T) + bs('PE', S, a.k, 0.05, T) };
}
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

/* ── results calendar: meetings by NSE symbol ── */
function loadCalendar() {
  const changes = BMH.loadSymbolChanges();
  let toNse, mapSrc;
  if (changes) { toNse = BMH.makeMapper(changes); mapSrc = 'toNseSym = makeMapper(loadSymbolChanges()) (bt-board-meetings-history.js)'; }
  else {
    const mp = JSON.parse(fs.readFileSync(SYMMAP_FILE, 'utf8')).map || {};
    toNse = (s, d) => { const segs = mp[s]; if (!segs) return s; for (const g of segs) if (g.until === null || g.until > d) return g.nseSym; return s; };
    mapSrc = 'bt-data/board-meetings-symbol-map.json';
  }
  const arr = JSON.parse(fs.readFileSync(CAL_FILE, 'utf8'));
  const by = new Map();
  for (const m of arr) {
    if (!m || !m.sym || !m.meetingDate || !m.isResults) continue;
    let a = by.get(m.sym); if (!a) { a = []; by.set(m.sym, a); }
    a.push({ md: m.meetingDate, ca: m.cancelledAt ? Date.parse(m.cancelledAt) : null });
  }
  for (const a of by.values()) a.sort((x, y) => (x.md < y.md ? -1 : x.md > y.md ? 1 : 0));
  const unc = new Map();
  const cv = JSON.parse(fs.readFileSync(COV_FILE, 'utf8'));
  for (const [s, u] of Object.entries(cv.uncovered || {})) unc.set(s, new Set(u.months || []));
  return { by, toNse, unc, mapSrc };
}

/* ── option leg: ATM (strike nearest open(D)) of the near expiry (first expiry > D) ── */
function optionLeg(rows, day, S, isPE) {
  let near = null;
  for (const r of rows) if (r[0] > day && (near === null || r[0] < near)) near = r[0];
  if (!near) return { st: 'noNearExpiry' };
  let best = null, minK = Infinity, maxK = -Infinity;
  for (const r of rows) {
    if (r[0] !== near || r[2] !== isPE || r[1] === null) continue;
    if (r[1] < minK) minK = r[1]; if (r[1] > maxK) maxK = r[1];
    const d = Math.abs(r[1] - S);
    if (!best || d < best.d || (d === best.d && r[1] < best.r[1])) best = { r, d };
  }
  if (!best) return { st: 'noStrikes' };
  if (S < minK || S > maxK) return { st: 'atmOutsideBand', exp: near };        // true ATM not in the +-10% file band
  if (Math.abs(best.r[1] / S - 1) > ATM_MAX) return { st: 'atmTooFar', exp: near };
  const r = best.r, vol = r[4] || 0;
  const base = { exp: near, k: r[1], vol, dte: T_OF(near, day) * 365 };
  if (!(vol > 0)) return { st: 'untraded', ...base };
  if (vol < LIQ) return { st: 'thin', ...base };
  if (!(r[7] > 0) || !(r[3] > 0)) return { st: 'noOpenOrClosePrint', ...base };
  return { st: 'ok', ...base, o: r[7], c: r[3] };
}

/* ═════════════════════════════ main ═════════════════════════════ */
function main() {
  const t0 = Date.now();
  const listDays = (dir, re) => fs.readdirSync(dir).map((f) => re.exec(f)).filter(Boolean).map((m) => `${m[1]}-${m[2]}-${m[3]}`);
  const eqDays = listDays(EQ_DIR, /^eq-(\d{4})(\d{2})(\d{2})\.csv\.gz$/);
  const stDays = listDays(ST_DIR, /^stk-(\d{4})(\d{2})(\d{2})\.csv\.gz$/);
  const MUH = new Set(MUHURAT);
  const days = [...new Set([...eqDays, ...stDays])].sort().filter((d) => !MUH.has(d) && d >= START && d <= MAX_DAY);
  const D = days.length, eqSet = new Set(eqDays);
  console.log(`bt-results-gap — docs/195 route C. calendar ${days[0]} .. ${days[D - 1]} (${D} sessions), split ${SPLIT}`);
  const gapBefore = new Uint8Array(D);
  for (let i = 1; i < D; i++) for (const m of [...MUHURAT, ...MISSING_SESSIONS]) if (m > days[i - 1] && m < days[i]) gapBefore[i] = 1;
  const hasEq = new Uint8Array(D);

  const cal = loadCalendar();
  /* event candidates per day: does stock sym have a results meeting with days[i-1] <= md < days[i]? */
  const meetingFor = (sym, i, cnt) => {
    const ns = cal.toNse(sym, days[i]);
    const a = cal.by.get(ns); if (!a) return null;
    const lo = days[i - 1], hi = days[i], open = Date.parse(hi + 'T09:15:00+05:30');
    let hit = null, cancelled = false;
    for (const m of a) {
      if (m.md < lo) continue; if (m.md >= hi) break;
      if (m.ca !== null && m.ca <= open) { cancelled = true; continue; }
      if (!hit) hit = m;
    }
    if (!hit && cancelled) cnt.cancelledExcluded++;
    return hit ? { md: hit.md, nseSym: ns, renamed: ns !== sym } : null;
  };

  const st = new Map();
  let prevOpt = null, prevOptDay = -1;
  const cnt = { meetingStockDays: 0, cancelledExcluded: 0, uncoveredExcluded: 0, renamed: 0, noPrevSession: 0, spansRemovedSession: 0,
    caDropped: 0, caFactorApplied: 0, noOpen: 0, rowsBad: 0, eqDaysMissing: 0, unseenSessionDays: 0 };
  const caDropByYear = {};
  const events = [];           // every results-reaction session with a defined gap

  for (let i = 0; i < D; i++) {
    const day = days[i], stamp = day.replace(/-/g, '');
    const eq = eqSet.has(day) ? loadEq(stamp) : null;
    if (!eq) { cnt.eqDaysMissing++; continue; }
    hasEq[i] = 1;
    const opt = loadStk(stamp);
    const optPrev = prevOptDay === i - 1 ? prevOpt : null;
    let pcMismatch = 0, pcSeen = 0;
    const cands = [];
    for (const [sym, e] of eq) {
      if (!(e.c > 0) || !(e.pc > 0) || !(e.h > 0) || !(e.l > 0)) { cnt.rowsBad++; continue; }
      let s = st.get(sym);
      if (s && i - s.last - 1 > GAP_RESET) s = null;
      const fresh = () => ({ last: -1, lastClose: null, lastFoi: null, lastFne: null, lastFnc: null, lastIvCollapsed: false, lastStradCollapsed: false, bPrev: null, bPrev2: null });
      if (!s) { s = fresh(); st.set(sym, s); }
      /* is this a results-reaction session? (calendar is public before the open) */
      let mt = null;
      if (i > 0) {
        mt = meetingFor(sym, i, cnt);
        if (mt) {
          const u = cal.unc.get(sym);
          if (u && u.has(day.slice(0, 7))) { cnt.uncoveredExcluded++; mt = null; }
        }
        if (mt) { cnt.meetingStockDays++; if (mt.renamed) cnt.renamed++; }
      }
      let Fca = 1, ca = { kind: 'none' }, pcAdj = null;
      if (s.last === i - 1 && s.lastClose > 0) {
        pcSeen++; if (Math.abs(s.lastClose / e.pc - 1) > 5e-4) pcMismatch++;
        ca = detectCA(e, s, days[i - 1], opt ? opt.get(sym) : null, optPrev ? optPrev.get(sym) : null);
        if (ca.kind === 'none') { const cd = cashDistOf(e, s, day, i); if (cd) ca = { F: 1, kind: 'cashDist' }; }
        if (DROP_KINDS.has(ca.kind)) {
          if (mt) { cnt.caDropped++; const y = yearOf(day); (caDropByYear[y] = caDropByYear[y] || {})[ca.kind] = (caDropByYear[y][ca.kind] || 0) + 1; }
          if (RESTART_KINDS.has(ca.kind)) { s = fresh(); st.set(sym, s); }
          s.last = i; s.lastClose = e.c; s.lastFoi = e.foi; s.lastFne = e.fne; s.lastFnc = e.fnc; s.lastIvCollapsed = false; s.lastStradCollapsed = false; pushBasis(s, e, i);
          continue;
        }
        Fca = ca.F; pcAdj = s.lastClose / Fca;
        if (ca.kind !== 'none') cnt['caAllStocks_' + ca.kind] = (cnt['caAllStocks_' + ca.kind] || 0) + 1;   // detector sanity (all stock-days)
      }
      if (mt) {
        if (pcAdj === null) cnt.noPrevSession++;
        else if (!(e.o > 0)) cnt.noOpen++;
        else cands.push({ sym, e, pcAdj, Fca, caKind: ca.kind, mt });
      }
      const ss = opt && opt.has(sym) ? stradState(opt.get(sym), e.c, day) : null;
      s.last = i; s.lastClose = e.c; s.lastFoi = e.foi; s.lastFne = e.fne; s.lastFnc = e.fnc; pushBasis(s, e, i);
      s.lastIvCollapsed = !!(ss && ss.dte >= 2 && !(ss.atmIV > 5));
      s.lastStradCollapsed = !!(ss && ss.dte >= 2 && ss.stradCollapsed);
    }
    if (pcSeen >= 20 && pcMismatch / pcSeen > 0.5) { if (!gapBefore[i]) cnt.unseenSessionDays++; gapBefore[i] = 1; }
    for (const c of cands) {
      if (gapBefore[i]) { cnt.spansRemovedSession++; continue; }
      if (c.Fca !== 1) cnt.caFactorApplied++;
      const e = c.e, g = e.o / c.pcAdj - 1, dir = g >= 0 ? 1 : -1;
      const ev = { day, i, sym: c.sym, md: c.mt.md, F: c.Fca, caKind: c.caKind, g, dir, o: e.o, c: e.c, intra: e.c / e.o - 1, cc: e.c / c.pcAdj - 1, trig: Math.abs(g) >= TRIGGER,
        basis: e.fnc > 0 && e.fne && e.fne > day ? e.fnc / e.c : null };
      if (ev.trig) {
        const rows = opt ? opt.get(c.sym) : null;
        const leg = (isPE) => (!opt ? { st: 'noOptionFile' } : !rows ? { st: 'stockNotInOptionFile' } : optionLeg(rows, day, e.o, isPE));
        ev.legWith = leg(dir < 0);         // gap direction: up -> CE, down -> PE
        ev.legAgainst = leg(dir > 0);
      }
      events.push(ev);
    }
    prevOpt = opt; prevOptDay = opt ? i : -1;
    if (i % 100 === 0) process.stderr.write(`  pass ${i}/${D} ${day} events ${events.length} ${((Date.now() - t0) / 1000).toFixed(0)}s\r`);
  }
  process.stderr.write('\n');

  /* ── trades ── */
  const trig = events.filter((e) => e.trig);
  const variants = [
    { id: 'C1', name: 'continuation, FUTURE proxy (stock open->close in gap direction)', kind: 'fut', costs: FUT_COSTS, base: FUT_BASE, gross: (e) => e.dir * e.intra },
    { id: 'C2', name: 'reversal, FUTURE proxy (stock open->close against the gap)', kind: 'fut', costs: FUT_COSTS, base: FUT_BASE, gross: (e) => -e.dir * e.intra },
    { id: 'C3', name: 'ATM option OF the gap direction (up->CE, down->PE), open print -> close print', kind: 'opt', leg: 'legWith', costs: OPT_COSTS, base: OPT_BASE, gross: (e) => (e.legWith.st === 'ok' ? e.legWith.c / e.legWith.o - 1 : null) },
    { id: 'C4', name: 'ATM option AGAINST the gap (up->PE, down->CE), open print -> close print', kind: 'opt', leg: 'legAgainst', costs: OPT_COSTS, base: OPT_BASE, gross: (e) => (e.legAgainst.st === 'ok' ? e.legAgainst.c / e.legAgainst.o - 1 : null) },
  ];
  /* 4 x 3 costs + 4 x 5 descriptive cuts at base cost + 2 option variants x 3 liquidity buckets (data-quality diagnostic) */
  const nTrials = variants.length * 3 + variants.length * (BUCKETS.length + 2) + 2 * LIQ_BUCKETS.length;

  /* bootstrap weights per period (all trading days of the period, seeded) */
  const periods = { train: [], test: [] };
  for (let i = 0; i < D; i++) if (hasEq[i]) (days[i] < SPLIT ? periods.train : periods.test).push(i);
  const rng = mulberry32(SEED);
  const WB = {};
  for (const p of ['train', 'test']) {
    const nD = periods[p].length; WB[p] = {};
    for (const Lb of BLOCKS) {
      WB[p][Lb] = [];
      for (let b = 0; b < BOOT; b++) {
        const w = new Uint16Array(nD); let c = 0;
        while (c < nD) { const s0 = Math.floor(rng() * nD); for (let k = 0; k < Lb && c < nD; k++, c++) w[(s0 + k) % nD]++; }
        WB[p][Lb].push(w);
      }
    }
  }
  const pos = new Int32Array(D).fill(-1);
  for (const p of ['train', 'test']) periods[p].forEach((d, k) => { pos[d] = k; });

  function stats(trades, p, cost, withBoot = true) {
    const T = trades.filter((t) => (p === 'train' ? days[t.i] < SPLIT : days[t.i] >= SPLIT));
    if (!T.length) return { n: 0 };
    const nets = T.map((t) => t.g - cost);
    const nD = periods[p].length, sumD = new Float64Array(nD), nDay = new Float64Array(nD);
    for (const t of T) { const k = pos[t.i]; sumD[k] += t.g - cost; nDay[k]++; }
    const out = { n: T.length, days: 0, mean: mean(nets), median: median(nets), winRate: nets.filter((x) => x > 0).length / nets.length,
      grossMean: mean(T.map((t) => t.g)) };
    const series = []; for (let k = 0; k < nD; k++) if (nDay[k]) series.push(sumD[k] / nDay[k]);
    out.days = series.length;
    if (withBoot) {
      out.ci95 = {};
      for (const Lb of BLOCKS) {
        const res = new Float64Array(BOOT);
        for (let b = 0; b < BOOT; b++) { const w = WB[p][Lb][b]; let s = 0, n = 0; for (let k = 0; k < nD; k++) { const ww = w[k]; if (ww && nDay[k]) { s += ww * sumD[k]; n += ww * nDay[k]; } } res[b] = n ? s / n : NaN; }
        const srt = Float64Array.from(Array.from(res).filter(Number.isFinite)).sort();
        out.ci95[Lb] = [quantile(srt, 0.025), quantile(srt, 0.975)];
      }
      const dsr = series.length >= 4 ? V.deflatedSharpe(series, nTrials) : null;
      out.dsr = dsr ? { dsr: dsr.dsr, sr: dsr.sr, srBenchmark: dsr.srBenchmark, n: dsr.n, nTrials } : null;
    }
    const by = {};
    for (const t of T) { const y = yearOf(days[t.i]); (by[y] = by[y] || []).push(t.g - cost); }
    out.byYear = Object.fromEntries(Object.keys(by).sort().map((y) => [y, { n: by[y].length, mean: r4(mean(by[y])), win: r3(by[y].filter((x) => x > 0).length / by[y].length) }]));
    const ys = Object.values(out.byYear); out.yearsPositive = ys.filter((y) => y.mean > 0).length; out.years = ys.length;
    return out;
  }
  const fmt = (o) => (o.n ? `n ${o.n} mean ${pct(o.mean)} (gross ${pct(o.grossMean)}) win ${pct(o.winRate, 1)}${o.ci95 ? ` b5 [${pct(o.ci95[5][0])}, ${pct(o.ci95[5][1])}]` + ` b20 [${pct(o.ci95[20][0])}, ${pct(o.ci95[20][1])}]` : ''}${o.dsr ? ` DSR ${fin(o.dsr.dsr) ? o.dsr.dsr.toFixed(3) : 'n/a'}` : ''} yrs+ ${o.yearsPositive}/${o.years}` : 'n 0');

  const result = { generatedAt: new Date().toISOString(), script: 'bt-results-gap.js', preregistration: 'docs/195 route C', split: SPLIT, maxDay: MAX_DAY,
    calendar: { first: days[0], last: days[D - 1], sessions: D }, symbolMap: cal.mapSrc, counts: cnt, caDropByYear, nTrials,
    trialsCounted: '4 variants x 3 cost levels + 4 variants x (3 gap-size buckets + up + down) at base cost', variants: {}, descriptive: {}, optionDrops: {}, deviations: [] };

  console.log(`\nresults-reaction stock-sessions with a defined gap: ${events.length} (train ${events.filter((e) => e.day < SPLIT).length}, test ${events.filter((e) => e.day >= SPLIT).length}); |g| >= 2%: ${trig.length} (train ${trig.filter((e) => e.day < SPLIT).length}, test ${trig.filter((e) => e.day >= SPLIT).length})`);
  console.log(`exclusions: cancelled ${cnt.cancelledExcluded}, uncovered ${cnt.uncoveredExcluded}, CA no-factor ${cnt.caDropped}, no previous session ${cnt.noPrevSession}, spans removed session ${cnt.spansRemovedSession}, no open ${cnt.noOpen}; CA factor applied ${cnt.caFactorApplied}; symbols renamed ${cnt.renamed}`);

  /* descriptive: does the gap continue or reverse? */
  const desc = (E) => {
    if (!E.length) return { n: 0 };
    const withDir = E.map((e) => e.dir * e.intra);
    return { n: E.length, meanIntraInGapDir: r4(mean(withDir)), medianIntraInGapDir: r4(median(withDir)), shareContinued: r3(withDir.filter((x) => x > 0).length / E.length),
      shareFullyFilled: r3(E.filter((e) => e.dir * e.cc <= 0).length / E.length), meanAbsGap: r4(mean(E.map((e) => Math.abs(e.g)))) };
  };
  for (const p of ['train', 'test']) {
    const inP = (e) => (p === 'train' ? e.day < SPLIT : e.day >= SPLIT);
    const E = trig.filter(inP);
    result.descriptive[p] = { allTriggered: desc(E), allEventsIncludingSmallGaps: desc(events.filter(inP)), up: desc(E.filter((e) => e.dir > 0)), down: desc(E.filter((e) => e.dir < 0)) };
    for (const [b, lo, hi] of BUCKETS) result.descriptive[p]['gap ' + b] = desc(E.filter((e) => Math.abs(e.g) >= lo && Math.abs(e.g) < hi));
  }

  /* variants */
  for (const v of variants) {
    const trades = []; const drops = {};
    for (const e of trig) {
      if (v.kind === 'opt') { const st0 = e[v.leg].st; if (st0 !== 'ok') { drops[st0] = (drops[st0] || 0) + 1; continue; } }
      trades.push({ i: e.i, g: v.gross(e), e });
    }
    const R0 = { name: v.name, baseCost: v.base, costs: {}, buckets: {}, gate: null };
    if (v.kind === 'opt') {
      /* is the option drop outcome-dependent? the stock's move (in gap dir) for kept vs dropped */
      const kept = trig.filter((e) => e[v.leg].st === 'ok'), dropped = trig.filter((e) => e[v.leg].st !== 'ok');
      R0.drops = drops; R0.keptShare = r3(kept.length / trig.length);
      R0.selectionCheck = { keptMeanStockMoveInGapDir: r4(kept.length ? mean(kept.map((e) => e.dir * e.intra)) : NaN), droppedMeanStockMoveInGapDir: r4(dropped.length ? mean(dropped.map((e) => e.dir * e.intra)) : NaN),
        keptMeanAbsGap: r4(kept.length ? mean(kept.map((e) => Math.abs(e.g))) : NaN), droppedMeanAbsGap: r4(dropped.length ? mean(dropped.map((e) => Math.abs(e.g))) : NaN),
        dropsTest: Object.fromEntries(Object.entries(drops).map(([k]) => [k, trig.filter((e) => e.day >= SPLIT && e[v.leg].st === k).length])) };
      R0.missingCloseRangeCases = 0;   // an entered leg traded on D, so its close print exists (see DEVIATIONS)
      R0.medianDteDaysAtEntry = r3(kept.length ? median(kept.map((e) => e[v.leg].dte)) : NaN);
    }
    for (const c of v.costs) R0.costs[String(c)] = { train: stats(trades, 'train', c), test: stats(trades, 'test', c) };
    const B = R0.costs[String(v.base)];
    for (const [b, lo, hi] of BUCKETS) { const T = trades.filter((t) => Math.abs(t.e.g) >= lo && Math.abs(t.e.g) < hi); R0.buckets['gap ' + b] = { train: stats(T, 'train', v.base), test: stats(T, 'test', v.base) }; }
    R0.buckets.up = { train: stats(trades.filter((t) => t.e.dir > 0), 'train', v.base), test: stats(trades.filter((t) => t.e.dir > 0), 'test', v.base) };
    R0.buckets.down = { train: stats(trades.filter((t) => t.e.dir < 0), 'train', v.base), test: stats(trades.filter((t) => t.e.dir < 0), 'test', v.base) };
    if (v.kind === 'opt') for (const [lo, hi] of LIQ_BUCKETS) {
      const T = trades.filter((t) => t.e[v.leg].vol >= lo && t.e[v.leg].vol < hi);
      R0.buckets[`liq ${lo}-${hi === Infinity ? '' : hi - 1}`] = { train: stats(T, 'train', v.base), test: stats(T, 'test', v.base) };
    }
    const te = B.test;
    const g = { meanPositive: te.n > 0 && te.mean > 0, ciB5Above0: !!(te.ci95 && te.ci95[5][0] > 0), ciB20Above0: !!(te.ci95 && te.ci95[20][0] > 0),
      majorityYearsPositive: te.n > 0 && te.yearsPositive > te.years / 2, dsrAtLeast095: !!(te.dsr && te.dsr.dsr >= 0.95) };
    g.verdict = Object.values(g).every(Boolean) ? 'PASS' : 'FAIL';
    R0.gate = g;
    /* round for output */
    const rnd = (o) => { if (!o || !o.n) return o; return { ...o, mean: r4(o.mean), median: r4(o.median), winRate: r3(o.winRate), grossMean: r4(o.grossMean), ci95: o.ci95 ? Object.fromEntries(Object.entries(o.ci95).map(([k, c]) => [k, [r4(c[0]), r4(c[1])]])) : undefined }; };
    for (const k of Object.keys(R0.costs)) R0.costs[k] = { train: rnd(R0.costs[k].train), test: rnd(R0.costs[k].test) };
    for (const k of Object.keys(R0.buckets)) R0.buckets[k] = { train: rnd(R0.buckets[k].train), test: rnd(R0.buckets[k].test) };
    result.variants[v.id] = R0;
    R0._fmt = { train: fmt(B.train), test: fmt(B.test), others: v.costs.filter((c) => c !== v.base).map((c) => `cost ${(c * 100).toFixed(2)}%: train ${pct(R0.costs[String(c)].train.mean)} test ${pct(R0.costs[String(c)].test.mean)}`).join(' | ') };
  }

  /* OPEN-PRINT CHECK (diagnostic, not a trial): put-call parity at the same strike, both legs traded >= 25 contracts.
     resid = (CE - PE) - (S*b - K), b = near-future/spot ratio of D's close (carry), S = stock open (or close).
     Signed in the gap direction and divided by the stock price: < 0 means the gap-direction option printed CHEAP
     against its partner (a stale open print), which flatters C3 and hurts C4. At the close it should be ~0. */
  const parity = {};
  for (const p of ['train', 'test']) {
    const rows = [];
    for (const e of trig) {
      if ((p === 'train') !== (e.day < SPLIT)) continue;
      const a = e.legWith, b2 = e.legAgainst;
      if (!a || !b2 || a.st !== 'ok' || b2.st !== 'ok' || a.k !== b2.k || !(e.basis > 0)) continue;
      const ce = e.dir > 0 ? a : b2, pe = e.dir > 0 ? b2 : a, K = a.k;
      const rO = (ce.o - pe.o) - (e.o * e.basis - K), rC = (ce.c - pe.c) - (e.c * e.basis - K);
      const prem = (ce.o + pe.o) / 2;
      rows.push({ o: e.dir * rO / e.o, c: e.dir * rC / e.c, oPrem: e.dir * rO / prem });
    }
    if (!rows.length) { parity[p] = { n: 0 }; continue; }
    const q = (k) => { const s = rows.map((x) => x[k]).sort((x, y) => x - y); return { mean: r4(mean(s)), median: r4(quantile(s, 0.5)), p10: r4(quantile(s, 0.1)), p90: r4(quantile(s, 0.9)) }; };
    parity[p] = { n: rows.length, openResidInGapDirOverSpot: q('o'), closeResidInGapDirOverSpot: q('c'), openResidInGapDirOverAvgPremium: q('oPrem'),
      shareOpenCheapBy1pctPremium: r3(rows.filter((x) => x.oPrem <= -0.01).length / rows.length) };
  }
  result.openPrintParityCheck = parity;

  result.deviations = [
    'EVENT DAY: "first trading session after a results board meeting" implemented as days[i-1] <= meetingDate < days[i] (a meeting held ON D-1 during or after market hours, or on a weekend/holiday before D). A meeting held on D itself is not a D event (its reaction session is D+1). Results released during D-1 market hours put part of the reaction in close(D-1), so the gap understates the total reaction on those.',
    'CANCELLED: excluded when cancelledAt <= 09:15 IST on D (known before entry); docs/195 says "cancelled before it".',
    'COVERAGE: the bhavcopy symbol\'s month of D is checked against board-meetings-coverage.json (uncovered = excluded, counted).',
    'FUTURE = stock-price proxy: CM open(D) -> CM close(D); bhavcopy has no futures OPEN print, so basis change intraday is ignored.',
    'OPTION near expiry = first expiry strictly after D (as bt-premove.js; an expiry-day contract and its physical-settlement close are avoided). ATM = listed strike of that expiry/type nearest to the stock OPEN of D (ties -> lower), chosen WITHOUT looking at liquidity; it must be within +-5% of the open and the open must lie inside the file\'s strike range (the +-10% band is centred on the day\'s underlying close, so a big gap that reverses can push the open-ATM out of the band: counted as atmOutsideBand).',
    'OPTION liquidity: the chosen contract must trade >= 25 contracts on D with an open and a close print; otherwise the trade is dropped and counted by reason (untraded / thin / band). Kept-vs-dropped stock moves are printed to show whether the drop is outcome-dependent.',
    'MISSING-CLOSE RANGE (bt-premove intrinsic / IV-held): does not arise here — entry needs the contract to have traded on D, so its close print (last trade of D) always exists; 0 cases. The option OPEN print is the first trade of the day, which for thin stock options may be well after 09:15 (no timestamp in bhavcopy) — stated as a limit, not corrected.',
    'STATISTICS: mean per trade; bootstrap resamples blocks of the period\'s trading days (days with no trade contribute nothing) and computes sum(net)/sum(trades); deflated Sharpe on the per-day series of days with >= 1 trade (mean net of that day\'s trades), trialSharpeVar left to bt-validate\'s default (null-SE).',
    `nTrials = ${nTrials}: 4 variants x 3 cost levels + 4 variants x 5 descriptive cuts (3 gap-size buckets, up, down) at base cost + 2 option variants x 3 leg-liquidity buckets (25-99 / 100-499 / 500+ contracts) — conservative (cost levels are sensitivity, not selection).`,
    'ADDED DIAGNOSTICS (not in docs/195, not gated): leg-liquidity buckets for C3/C4 (as bt-premove.js) and an OPEN-PRINT put-call parity check (CE-PE at the open vs S_open*carry-K, signed in the gap direction), because a stale first print of the gap-direction option would manufacture a C3 profit and a C4 loss.',
    'Majority of test years: years 2021..2026 present in the test trades, mean net > 0 in more than half (2026 is partial, to 2026-10-07).',
  ];

  /* ── console ── */
  console.log('\nDESCRIPTIVE (|g| >= 2%): open->close in the gap direction');
  for (const p of ['train', 'test']) {
    const d0 = result.descriptive[p];
    for (const k of Object.keys(d0)) { const x = d0[k]; if (x.n) console.log(`  ${p.padEnd(5)} ${k.padEnd(28)} n ${String(x.n).padStart(5)}  mean ${pct(x.meanIntraInGapDir)}  median ${pct(x.medianIntraInGapDir)}  continued ${pct(x.shareContinued, 1)}  fully filled ${pct(x.shareFullyFilled, 1)}  |g| ${pct(x.meanAbsGap)}`); }
  }
  console.log(`\nVARIANTS at base cost (futures 0.10%, options 4%); nTrials ${nTrials}`);
  for (const [id, R0] of Object.entries(result.variants)) {
    console.log(`  ${id} ${R0.name}`);
    if (R0.drops) console.log(`     option kept ${pct(R0.keptShare, 1)} of triggers; drops ${JSON.stringify(R0.drops)}; stock move in gap dir kept ${pct(R0.selectionCheck.keptMeanStockMoveInGapDir)} vs dropped ${pct(R0.selectionCheck.droppedMeanStockMoveInGapDir)}; median dte ${R0.medianDteDaysAtEntry}`);
    console.log(`     train: ${R0._fmt.train}`);
    console.log(`     test : ${R0._fmt.test}`);
    console.log(`     ${R0._fmt.others}`);
    const yrs = R0.costs[String(R0.baseCost)].test.byYear || {};
    console.log(`     test by year: ${Object.entries(yrs).map(([y, o]) => `${y} ${pct(o.mean)} (n ${o.n})`).join(' · ')}`);
    const trYrs = R0.costs[String(R0.baseCost)].train.byYear || {};
    console.log(`     train by year: ${Object.entries(trYrs).map(([y, o]) => `${y} ${pct(o.mean)} (n ${o.n})`).join(' · ')}`);
    for (const [b, o] of Object.entries(R0.buckets)) console.log(`     ${b.padEnd(9)} train n ${o.train.n} ${pct(o.train.mean)} | test n ${o.test.n} ${pct(o.test.mean)}${o.test.ci95 ? ` b20 [${pct(o.test.ci95[20][0])}, ${pct(o.test.ci95[20][1])}]` : ''}`);
    const g = R0.gate;
    console.log(`     GATE (test): mean>0 ${g.meanPositive} · b5 CI>0 ${g.ciB5Above0} · b20 CI>0 ${g.ciB20Above0} · majority years ${g.majorityYearsPositive} · DSR>=0.95 ${g.dsrAtLeast095}  => ${g.verdict}`);
    delete R0._fmt;
  }
  console.log('\nOPEN-PRINT PARITY CHECK (same strike, both legs >= 25 contracts; resid signed in gap dir; < 0 = gap-direction option printed cheap)');
  for (const p of ['train', 'test']) {
    const x = parity[p]; if (!x.n) continue;
    console.log(`  ${p.padEnd(5)} n ${x.n}  open resid/spot mean ${pct(x.openResidInGapDirOverSpot.mean, 3)} median ${pct(x.openResidInGapDirOverSpot.median, 3)} | close resid/spot mean ${pct(x.closeResidInGapDirOverSpot.mean, 3)} median ${pct(x.closeResidInGapDirOverSpot.median, 3)} | open resid/avg premium median ${pct(x.openResidInGapDirOverAvgPremium.median)} mean ${pct(x.openResidInGapDirOverAvgPremium.mean)}; cheap by >=1% of premium ${pct(x.shareOpenCheapBy1pctPremium, 1)}`);
  }
  console.log('\nDEVIATIONS / interpretations:');
  result.deviations.forEach((d, k) => console.log(`  ${k + 1}. ${d}`));
  if (unreadable.length) console.log(`unreadable files: ${unreadable.join(', ')}`);
  result.unreadable = unreadable;
  result.events = events.filter((e) => e.trig).map((e) => ({ day: e.day, sym: e.sym, md: e.md, g: r4(e.g), F: r4(e.F), ca: e.caKind, intra: r4(e.intra),
    with: e.legWith ? { st: e.legWith.st, k: e.legWith.k, exp: e.legWith.exp, vol: e.legWith.vol, o: e.legWith.o, c: e.legWith.c } : null,
    against: e.legAgainst ? { st: e.legAgainst.st, k: e.legAgainst.k, exp: e.legAgainst.exp, vol: e.legAgainst.vol, o: e.legAgainst.o, c: e.legAgainst.c } : null }));
  fs.writeFileSync(OUT, JSON.stringify(result, null, 1));
  console.log(`\nwritten ${OUT} in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
}

main();
