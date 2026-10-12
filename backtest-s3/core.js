'use strict';
/**
 * backtest-s3/core.js — STRATEGY-S3 v1 as pure functions (no file, no network). Every rule cites its § in STRATEGY-S3.md.
 *
 * Shapes
 *   minute   { t (epoch s), o, h, l, c, v }
 *   bar3     { k, m (IST start minute), t, o, h, l, c, v, n (minutes inside) }
 *   day      { date, bars: bar3[], levels: {pdH,pdL,pdC,pwH,pwL,P,BC,TC}, vwapSrc: 'own'|'futures'|null, fut?: bar3[] }
 *   series   per instrument, days in time order; indicators are carried across days (§5)
 */
const OPEN_M = 9 * 60 + 15;                 // 555
const LAST_ENTRY_M = 14 * 60 + 30;          // §6 no entry after 14:30 (entry bar start ≤ 870)
const SQUARE_M = 15 * 60 + 15;              // §7 square-off 15:15 (bar starting 915)
const WARMUP = 600;                         // §5
const IST_S = 19800;

const istMinute = (tSec) => Math.floor(((tSec + IST_S) % 86400) / 60);
const istDate = (tSec) => new Date((tSec + IST_S) * 1000).toISOString().slice(0, 10);

/** §3 — 1-min → 3-min buckets aligned to 09:15. Minutes outside 09:15–15:29 are ignored. */
function to3min(mins) {
  const out = []; let cur = null;
  for (const x of mins) {
    const m = istMinute(x.t);
    if (m < OPEN_M || m > 15 * 60 + 29) continue;
    const k = Math.floor((m - OPEN_M) / 3);
    if (!cur || cur.k !== k) { if (cur) out.push(cur); cur = { k, m: OPEN_M + 3 * k, t: x.t - (m - (OPEN_M + 3 * k)) * 60, o: x.o, h: x.h, l: x.l, c: x.c, v: x.v || 0, n: 1 }; continue; }
    if (x.h > cur.h) cur.h = x.h; if (x.l < cur.l) cur.l = x.l; cur.c = x.c; cur.v += x.v || 0; cur.n++;
  }
  if (cur) out.push(cur);
  return out;
}

/** §5 — streaming indicators carried across days. EMA seeded with the SMA of the first n closes; ATR Wilder 14. */
function makeIndicators(periods = [9, 15, 21, 50, 200]) {
  const st = { count: 0, prevC: null, ema: {}, seed: {}, atr: null, trSeed: [] };
  for (const p of periods) { st.ema[p] = null; st.seed[p] = []; }
  return {
    push(b) {
      for (const p of periods) {
        if (st.ema[p] === null) { st.seed[p].push(b.c); if (st.seed[p].length === p) st.ema[p] = st.seed[p].reduce((a, x) => a + x, 0) / p; }
        else st.ema[p] += (2 / (p + 1)) * (b.c - st.ema[p]);
      }
      const tr = st.prevC === null ? b.h - b.l : Math.max(b.h - b.l, Math.abs(b.h - st.prevC), Math.abs(b.l - st.prevC));
      if (st.atr === null) { st.trSeed.push(tr); if (st.trSeed.length === 14) st.atr = st.trSeed.reduce((a, x) => a + x, 0) / 14; }
      else st.atr = (st.atr * 13 + tr) / 14;
      st.prevC = b.c; st.count++;
      const e = {}; for (const p of periods) e[p] = st.ema[p];
      return { ema: e, atr: st.atr, ready: st.count >= WARMUP && periods.every((p) => st.ema[p] !== null) && st.atr !== null };
    },
  };
}

/** §4 — session VWAP per bar from 09:15 (typical price × volume). null while Σ volume is 0. */
function vwapSeries(bars) {
  let pv = 0, vv = 0;
  return bars.map((b) => { pv += ((b.h + b.l + b.c) / 3) * (b.v || 0); vv += b.v || 0; return vv > 0 ? pv / vv : null; });
}

/** §4 — CPR from the previous day */
function cpr(H, L, C) { const P = (H + L + C) / 3, BC = (H + L) / 2, TC = 2 * P - BC; return { P, BC: Math.min(BC, TC), TC: Math.max(BC, TC) }; }

function levelList(lv) { return ['pdH', 'pdL', 'pdC', 'pwH', 'pwL', 'P', 'BC', 'TC'].map((k) => lv && lv[k]).filter((x) => Number.isFinite(x)); }
/** nearest mapped level strictly beyond `px` in direction dir (+1 above, −1 below); null when none */
function nextLevel(lv, px, dir) {
  let best = null;
  for (const x of levelList(lv)) if (dir > 0 ? x > px : x < px) if (best === null || Math.abs(x - px) < Math.abs(best - px)) best = x;
  return best;
}

/** §6 conditions on a CLOSED bar i. ind = indicator snapshot after bar i. vw = {own, fut} VWAP context. */
function setupAt(b, ind, orb, lv, vw, dir) {
  const e = ind.ema;
  const brk = dir > 0 ? b.c > orb.h : b.c < orb.l;
  const stack = dir > 0 ? e[9] > e[15] && e[15] > e[21] && e[21] > e[50] : e[9] < e[15] && e[15] < e[21] && e[21] < e[50];
  const e200 = dir > 0 ? b.c > e[200] : b.c < e[200];
  let vwapOk = true, vwapNa = false;
  if (vw && vw.na) vwapNa = true;
  else if (vw) vwapOk = dir > 0 ? vw.px > vw.vwap : vw.px < vw.vwap;
  const nl = nextLevel(lv, b.c, dir);
  const room = nl === null ? true : Math.abs(nl - b.c) >= ind.atr;
  return { ok: brk && stack && e200 && vwapOk && room, brk, stack, e200, vwapOk, vwapNa, noLevel: nl === null, room };
}

/**
 * §7 underlying exit simulation from entry bar index j (enter at bars[j].o).
 * emaOf(i) → EMA21 after bar i. Returns { exitPx, exitM, why, bars }.
 */
function simulateExit(bars, j, dir, sl, tgt, ema21Of) {
  for (let i = j; i < bars.length; i++) {
    const b = bars[i];
    if (b.m >= SQUARE_M) return { exitPx: b.o, exitM: b.m, why: 'squareoff', i };
    if (i > j) {   // gaps at a bar open
      if (dir > 0 ? b.o <= sl : b.o >= sl) return { exitPx: b.o, exitM: b.m, why: 'sl-gap', i };
      if (dir > 0 ? b.o >= tgt : b.o <= tgt) return { exitPx: b.o, exitM: b.m, why: 'target-gap', i };
    }
    const hitSl = dir > 0 ? b.l <= sl : b.h >= sl;
    const hitT = dir > 0 ? b.h >= tgt : b.l <= tgt;
    if (hitSl) return { exitPx: sl, exitM: b.m, why: hitT ? 'sl(both)' : 'sl', i };      // §7 SL first
    if (hitT) return { exitPx: tgt, exitM: b.m, why: 'target', i };
    const e21 = ema21Of(i);
    if (e21 !== null && (dir > 0 ? b.c < e21 : b.c > e21)) return { exitPx: b.c, exitM: b.m + 3, why: 'trail', i };
  }
  const last = bars[bars.length - 1];
  return { exitPx: last.c, exitM: last.m + 3, why: 'eod-lastbar', i: bars.length - 1 };
}

/** §7 SL / target for an entry */
function stopsFor(entry, dir, orb, atr, lv) {
  const slOrb = dir > 0 ? orb.l : orb.h, slAtr = entry - dir * 1.5 * atr;
  const sl = dir > 0 ? Math.max(slOrb, slAtr) : Math.min(slOrb, slAtr);
  if (dir > 0 ? sl >= entry : sl <= entry) return null;
  const R = Math.abs(entry - sl);
  const nl = nextLevel(lv, entry, dir);
  return { sl, tgt: nl !== null ? nl : entry + dir * 2 * R, tgtWhy: nl !== null ? 'level' : '2R', R };
}

/**
 * Run one variant over one instrument day. Inputs already computed by the caller:
 *   bars (day), ind[i] snapshots (carried from previous days), vw(i) → {na}|{px,vwap}
 *   variant { L: 3|15|30, entry: 'A'|'B' }, slip (price units per side)
 * Returns trades of that day (0..2).
 */
function runDay(day, ind, vw, variant, slip) {
  const bars = day.bars, nOrb = variant.L / 3;
  if (bars.length <= nOrb || bars[0].k !== 0) return { trades: [], skip: bars.length ? 'no 09:15 bar' : 'no bars' };
  for (let i = 0; i < nOrb; i++) if (!bars[i] || bars[i].k !== i) return { trades: [], skip: 'opening range incomplete' };
  const orb = { h: Math.max(...bars.slice(0, nOrb).map((b) => b.h)), l: Math.min(...bars.slice(0, nOrb).map((b) => b.l)) };
  const trades = []; const used = { 1: false, '-1': false }; let busyUntil = -1;
  const pending = { 1: null, '-1': null };   // retest setups (variant B)
  const ema21Of = (i) => (ind[i] ? ind[i].ema[21] : null);
  const enter = (dir, sig, j, extra) => {
    const b = bars[j]; if (!b || b.m > LAST_ENTRY_M) return false;
    const st = stopsFor(b.o, dir, orb, ind[sig].atr, day.levels);
    if (!st) { trades.push({ skipped: 'sl-wrong-side', dir, sigM: bars[sig].m }); used[dir] = true; return true; }
    const x = simulateExit(bars, j, dir, st.sl, st.tgt, ema21Of);
    const gross = dir * (x.exitPx - b.o), net = gross - 2 * slip;
    trades.push({ dir, sigM: bars[sig].m, entryM: b.m, entry: b.o, sl: st.sl, tgt: st.tgt, tgtWhy: st.tgtWhy, R: st.R, exitM: x.exitM, exit: x.exitPx, why: x.why,
      grossPts: gross, netPts: net, rGross: gross / st.R, rNet: net / st.R, orbH: orb.h, orbL: orb.l, ...extra });
    used[dir] = true; busyUntil = x.i; return true;
  };
  for (let i = nOrb; i < bars.length; i++) {
    const b = bars[i];
    if (b.m + 3 > LAST_ENTRY_M + 3) break;              // a signal on a bar starting after 14:30 cannot enter by 14:30
    if (!ind[i] || !ind[i].ready) continue;
    for (const dir of [1, -1]) {
      if (used[dir] || i <= busyUntil) continue;
      if (variant.entry === 'B' && pending[dir] !== null) {
        const p = pending[dir];
        const backInside = dir > 0 ? b.c < orb.l : b.c > orb.h;     // §6 B cancel
        if (backInside) { pending[dir] = null; continue; }
        const retest = dir > 0 ? b.l <= orb.h && b.c > orb.h : b.h >= orb.l && b.c < orb.l;
        if (retest && i + 1 < bars.length && i > p.i) { if (enter(dir, i, i + 1, { setupM: bars[p.i].m, vwapNa: p.vwapNa, noLevel: p.noLevel })) pending[dir] = null; }
        continue;
      }
      const s = setupAt(b, ind[i], orb, day.levels, vw(i), dir);
      if (!s.ok) continue;
      if (variant.entry === 'A') { if (i + 1 < bars.length) enter(dir, i, i + 1, { vwapNa: s.vwapNa, noLevel: s.noLevel }); }
      else pending[dir] = { i, vwapNa: s.vwapNa, noLevel: s.noLevel };
    }
  }
  return { trades, orb };
}

/* ---------- statistics ---------- */
function pf(rs) { let w = 0, l = 0; for (const r of rs) { if (r > 0) w += r; else l -= r; } return l > 0 ? w / l : (w > 0 ? Infinity : null); }
function maxDD(rs) { let eq = 0, pk = 0, dd = 0; for (const r of rs) { eq += r; if (eq > pk) pk = eq; if (pk - eq > dd) dd = pk - eq; } return dd; }
function summary(rs) {
  const n = rs.length; if (!n) return { n: 0 };
  const wins = rs.filter((r) => r > 0).length, mean = rs.reduce((a, r) => a + r, 0) / n;
  const sd = Math.sqrt(rs.reduce((a, r) => a + (r - mean) ** 2, 0) / Math.max(1, n - 1));
  return { n, winPct: (100 * wins) / n, pf: pf(rs), avgR: mean, sumR: mean * n, maxDD: maxDD(rs), sharpe: sd > 0 ? mean / sd : null };
}
function mulberry32(a) { return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** Deflated Sharpe ratio (Bailey & López de Prado 2014): P(true SR > SR0) given N trials. sr per trade. */
function deflatedSharpe(rs, trials, srTrialsVar = null) {
  const n = rs.length; if (n < 10) return null;
  const m = rs.reduce((a, r) => a + r, 0) / n, sd = Math.sqrt(rs.reduce((a, r) => a + (r - m) ** 2, 0) / (n - 1)); if (!(sd > 0)) return null;
  const sr = m / sd;
  const sk = rs.reduce((a, r) => a + ((r - m) / sd) ** 3, 0) / n, ku = rs.reduce((a, r) => a + ((r - m) / sd) ** 4, 0) / n;
  const g = 0.5772156649, N = Math.max(1, trials);
  const v = srTrialsVar !== null ? srTrialsVar : 1 / n;    // variance of SR estimates across trials (default: sampling variance)
  const sr0 = N > 1 ? Math.sqrt(v) * ((1 - g) * invNorm(1 - 1 / N) + g * invNorm(1 - 1 / (N * Math.E))) : 0;
  const z = ((sr - sr0) * Math.sqrt(n - 1)) / Math.sqrt(Math.max(1e-12, 1 - sk * sr + ((ku - 1) / 4) * sr * sr));
  return { sr, sr0, skew: sk, kurt: ku, dsr: normCdf(z), trials: N };
}
function normCdf(x) { const t = 1 / (1 + 0.2316419 * Math.abs(x)); const d = 0.3989423 * Math.exp(-x * x / 2); const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return x > 0 ? 1 - p : p; }
function invNorm(p) { // Acklam
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const pl = 0.02425; let q, r;
  if (p < pl) { q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  if (p > 1 - pl) { q = Math.sqrt(-2 * Math.log(1 - p)); return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  q = p - 0.5; r = q * q; return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

/** daily ADX(14), Wilder; input [{h,l,c}] in time order → array of ADX (null until ready) */
function adx14(d) {
  const out = new Array(d.length).fill(null); let trS = 0, pS = 0, mS = 0, adx = null; const dxs = [];
  for (let i = 1; i < d.length; i++) {
    const up = d[i].h - d[i - 1].h, dn = d[i - 1].l - d[i].l;
    const pdm = up > dn && up > 0 ? up : 0, mdm = dn > up && dn > 0 ? dn : 0;
    const tr = Math.max(d[i].h - d[i].l, Math.abs(d[i].h - d[i - 1].c), Math.abs(d[i].l - d[i - 1].c));
    if (i <= 14) { trS += tr; pS += pdm; mS += mdm; if (i < 14) continue; }
    else { trS = trS - trS / 14 + tr; pS = pS - pS / 14 + pdm; mS = mS - mS / 14 + mdm; }
    const pdi = trS > 0 ? (100 * pS) / trS : 0, mdi = trS > 0 ? (100 * mS) / trS : 0;
    const dx = pdi + mdi > 0 ? (100 * Math.abs(pdi - mdi)) / (pdi + mdi) : 0;
    if (adx === null) { dxs.push(dx); if (dxs.length === 14) adx = dxs.reduce((a, x) => a + x, 0) / 14; }
    else adx = (adx * 13 + dx) / 14;
    out[i] = adx;
  }
  return out;
}
function emaSeries(xs, p) { const out = new Array(xs.length).fill(null); let e = null, s = 0; for (let i = 0; i < xs.length; i++) { if (e === null) { s += xs[i]; if (i === p - 1) e = s / p; } else e += (2 / (p + 1)) * (xs[i] - e); out[i] = e; } return out; }

module.exports = { to3min, makeIndicators, vwapSeries, cpr, nextLevel, levelList, setupAt, simulateExit, stopsFor, runDay, pf, maxDD, summary, mulberry32, deflatedSharpe, normCdf, invNorm, adx14, emaSeries, istMinute, istDate, OPEN_M, LAST_ENTRY_M, SQUARE_M, WARMUP };
