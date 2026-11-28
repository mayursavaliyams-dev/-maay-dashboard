'use strict';
/* E18 ORB core (PRE-REG reports/s3/E18-PREREG.md). Pure, offline, no I/O. bars = [{t,o,h,l,c,v}] 1-min asc, t = bar start ms.
   dayStartMs = ms of 09:15 IST of that day. */
const MIN = 60000;
const P = Object.freeze({ orBars: 5, sigFromMin: 5, sigToMin: 75, atrCap: 0.5, costPct: 0.06, exitMin: 360, minPrior: 14, topN: 20 });
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** volume of the first 5 bars (09:15-09:19) or null when any is missing. */
function orVolume(bars, d0) {
  let v = 0;
  for (let k = 0; k < P.orBars; k++) { const b = bars.find((x) => x.t === d0 + k * MIN); if (!b || !isNum(b.v)) return null; v += b.v; }
  return v;
}
/** RVOL = today's OR volume / mean of prior sessions' OR volume; null when fewer than minPrior prior values. */
function rvol(todayVol, priorVols) {
  const p = (priorVols || []).filter(isNum);
  if (!isNum(todayVol) || p.length < P.minPrior) return null;
  const m = p.reduce((a, b) => a + b, 0) / p.length;
  return m > 0 ? todayVol / m : null;
}
/** top-N by RVOL desc, tie symbol A-Z. items [{s, rvol}] */
function rankTop(items, n = P.topN) {
  return items.filter((x) => isNum(x.rvol)).sort((a, b) => b.rvol - a.rvol || (a.s < b.s ? -1 : a.s > b.s ? 1 : 0)).slice(0, n);
}
/** one trade: first close beyond OR after 09:20 until 10:30; entry next bar open; stop other OR side capped 0.5*atr; exit 15:15 bar open. */
function simOrb(bars, d0, atr, opts = {}) {
  const orb = []; for (let k = 0; k < P.orBars; k++) { const b = bars.find((x) => x.t === d0 + k * MIN); if (!b) return null; orb.push(b); }
  const hi = Math.max(...orb.map((b) => b.h)), lo = Math.min(...orb.map((b) => b.l));
  const from = opts.forceMin != null ? opts.forceMin : P.sigFromMin;
  let i = -1, side = null;
  for (let j = 0; j < bars.length; j++) {
    const m = (bars[j].t - d0) / MIN;
    if (m < from) continue; if (m > P.sigToMin) break;
    if (opts.forceSide) { if (m === from) { i = j - 1; side = opts.forceSide; break; } continue; }
    if (bars[j].c > hi) { i = j; side = 'UP'; break; }
    if (bars[j].c < lo) { i = j; side = 'DOWN'; break; }
  }
  if (!side || i < 0 || i + 1 >= bars.length) return null;
  const eb = bars[i + 1], entry = eb.o, up = side === 'UP', sg = up ? 1 : -1;
  let dist = up ? entry - lo : hi - entry;
  if (isNum(atr) && atr > 0) dist = Math.min(dist, P.atrCap * atr);
  if (!(dist > 0)) return null;
  const stop = entry - sg * dist, exitT = d0 + P.exitMin * MIN;
  let exit = null, how = 'TIME';
  for (let j = i + 1; j < bars.length; j++) {
    const b = bars[j];
    if (b.t >= exitT) { exit = b.o; break; }
    if (up ? b.l <= stop : b.h >= stop) { exit = up ? Math.min(stop, b.o) : Math.max(stop, b.o); how = 'STOP'; break; }
  }
  if (exit === null) { const b = bars[bars.length - 1]; if (b.t < eb.t + 30 * MIN) return null; exit = b.c; how = 'LASTBAR'; }
  const gross = sg * (exit - entry) / entry * 100, net = gross - P.costPct;
  return { side, entryT: eb.t, entry, stop, exit, how, gross, net, R: net / (dist / entry * 100) };
}
module.exports = { P, orVolume, rvol, rankTop, simOrb };
