'use strict';
/* E17 exit simulators X1-X4 (PRE-REG reports/s3/E17-PREREG.md). Pure, offline. Same trade/cost shape as e14-run simTrade. */
const MIN = 60000;
const X = Object.freeze({ stopAtr: 0.5, targetAtr: 0.5, trigAtr: 0.3, trailAtr: 0.3, timeMin: 60, costPct: 0.06, exitMin: null });
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/* bars: [{t,o,h,l,c}] 1-min asc; side UP|DOWN; entryT bar start; atr price units; exitT = 15:15 ms; opts {tiredT: ms|null (X4)} */
function simExit(kind, bars, side, entryT, atr, exitT, opts = {}) {
  const i0 = bars.findIndex((b) => b.t === entryT);
  if (i0 < 0 || !isNum(atr) || !(atr > 0)) return null;
  const up = side === 'UP', sg = up ? 1 : -1, entry = bars[i0].o, dist = X.stopAtr * atr;
  let stop = entry - sg * dist, best = entry, trailOn = false;
  const target = entry + sg * X.targetAtr * atr;
  const hardT = kind === 'X2' ? Math.min(exitT, entryT + X.timeMin * MIN) : exitT;
  let exit = null, how = 'TIME', exitAt = null;
  for (let j = i0; j < bars.length; j++) {
    const b = bars[j];
    if (b.t >= hardT) { exit = b.o; exitAt = b.t; break; }
    if (kind === 'X4' && isNum(opts.tiredT) && b.t >= opts.tiredT && j > i0) { exit = b.o; how = 'STATE'; exitAt = b.t; break; }
    const hitStop = up ? b.l <= stop : b.h >= stop;
    if (hitStop) { exit = up ? Math.min(stop, b.o) : Math.max(stop, b.o); how = 'STOP'; exitAt = b.t; break; }
    if (kind === 'X1' && (up ? b.h >= target : b.l <= target)) { exit = target; how = 'TARGET'; exitAt = b.t; break; }
    if (kind === 'X3') { // stop updates at bar close, applied from next bar
      best = up ? Math.max(best, b.h) : Math.min(best, b.l);
      if (sg * (best - entry) >= X.trigAtr * atr) { trailOn = true; }
      if (trailOn) { const ns = Math.max(sg * entry, sg * (best - sg * X.trailAtr * atr)) * sg; if (sg * ns > sg * stop) stop = ns; }
    }
  }
  if (exit === null) { const b = bars[bars.length - 1]; if (b.t < entryT + 30 * MIN) return null; exit = b.c; how = 'LASTBAR'; exitAt = b.t; }
  const gross = sg * (exit - entry) / entry * 100, net = gross - X.costPct, riskPct = dist / entry * 100;
  return { kind, side, entry, exit, how, gross, net, R: net / riskPct, holdMin: Math.max(1, (exitAt - entryT) / MIN) };
}
module.exports = { X, simExit };
