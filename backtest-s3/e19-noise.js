'use strict';
/* E19 noise-area break core (PRE-REG reports/s3/E19-PREREG.md). Pure, offline, no I/O.
   bars = [{t,o,h,l,c,v}] 1-min asc, t = bar start ms; d0 = ms of 09:15 IST that day.
   VWAP = cumulative sum(typical*v)/sum(v), typical=(h+l+c)/3, from 09:15 (stated here; prereg says "day VWAP"). */
const MIN = 60000;
const P = Object.freeze({ sigFromMin: 30, sigToMin: 315, exitMin: 360, costPct: 0.06, minPrior: 14 });
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** per-minute |close - dayOpen| for one session, array index = minute from 09:15 (null when missing). */
function moveProfile(bars, d0) {
  const first = bars.find((x) => x.t === d0);
  const out = new Array(P.exitMin + 1).fill(null);
  if (!first || !isNum(first.o)) return out;
  for (const b of bars) { const m = (b.t - d0) / MIN; if (m >= 0 && m <= P.exitMin && isNum(b.c)) out[m] = Math.abs(b.c - first.o); }
  return out;
}
/** N(m) = mean of prior profiles at minute m; null when fewer than minPrior prior values at that minute. */
const NOISE_CACHE = new WeakMap(); // priorProfiles array (never mutated) -> per-minute noise, identical values, computed once
function noiseAt(priorProfiles, m) {
  if (priorProfiles && typeof priorProfiles === 'object') {
    let arr = NOISE_CACHE.get(priorProfiles);
    if (!arr) { arr = new Array(P.exitMin + 1).fill(undefined); NOISE_CACHE.set(priorProfiles, arr); }
    if (m >= 0 && m < arr.length && Number.isInteger(m)) {
      if (arr[m] === undefined) arr[m] = noiseAtRaw(priorProfiles, m);
      return arr[m];
    }
  }
  return noiseAtRaw(priorProfiles, m);
}
function noiseAtRaw(priorProfiles, m) {
  const v = (priorProfiles || []).map((p) => p && p[m]).filter(isNum);
  return v.length >= P.minPrior ? v.reduce((a, b) => a + b, 0) / v.length : null;
}
/** one trade. exitKind 'A' = VWAP cross, 'B' = back inside band. First break only, 1 trade/day. */
function simNoise(bars, d0, priorProfiles, exitKind, opts = {}) {
  const first = bars.find((x) => x.t === d0);
  if (!first || (exitKind !== 'A' && exitKind !== 'B')) return null;
  const open = first.o;
  let pv = 0, vv = 0; const vwap = new Map();
  for (const b of bars) { const m = (b.t - d0) / MIN; if (m < 0 || !isNum(b.v) || b.v <= 0) { if (m >= 0) vwap.set(m, vv > 0 ? pv / vv : null); continue; } pv += (b.h + b.l + b.c) / 3 * b.v; vv += b.v; vwap.set(m, pv / vv); }
  let i = -1, side = null;
  const from = opts.forceMin != null ? opts.forceMin : P.sigFromMin;
  for (let j = 0; j < bars.length; j++) {
    const m = (bars[j].t - d0) / MIN;
    if (m < from) continue; if (m > P.sigToMin) break;
    const n = noiseAt(priorProfiles, m); if (n === null) continue;
    if (opts.forceSide) { i = j; side = opts.forceSide; break; }
    if (bars[j].c > open + n) { i = j; side = 'UP'; break; }
    if (bars[j].c < open - n) { i = j; side = 'DOWN'; break; }
  }
  if (!side || i < 0 || i + 1 >= bars.length) return null;
  const up = side === 'UP', sg = up ? 1 : -1, eb = bars[i + 1], entry = eb.o, exitT = d0 + P.exitMin * MIN;
  let exit = null, how = 'TIME';
  for (let j = i + 1; j < bars.length; j++) {
    const b = bars[j];
    if (b.t >= exitT) { exit = b.o; break; }
    if (j >= i + 2) {           // decision on bar j-1 close -> exit at bar j open; bar j-1 is after the entry bar's own close? (entry bar j=i+1 close can already trigger)
    }
    const pb = bars[j - 1], pm = (pb.t - d0) / MIN;
    if (j - 1 >= i + 1) {
      let hit = false;
      if (exitKind === 'A') { const vw = vwap.get(pm); hit = isNum(vw) && (up ? pb.c < vw : pb.c > vw); }
      else { const n = noiseAt(priorProfiles, pm); hit = n !== null && (up ? pb.c < open + n : pb.c > open - n); }
      if (hit) { exit = b.o; how = exitKind === 'A' ? 'VWAP' : 'BAND'; break; }
    }
  }
  if (exit === null) { const b = bars[bars.length - 1]; if (b.t < eb.t + 30 * MIN) return null; exit = b.c; how = 'LASTBAR'; }
  const gross = sg * (exit - entry) / entry * 100, net = gross - P.costPct;
  return { side, entryT: eb.t, entry, exit, how, gross, net };
}
module.exports = { P, moveProfile, noiseAt, simNoise };
