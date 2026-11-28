'use strict';
/* E20 core (PRE-REG reports/s3/E20-PREREG.md): NIFTY first-30-min sign -> trade 15:00 open .. 15:30 (last close).
   Pure, offline. bars = 1-min [{t,o,h,l,c}] t = bar start ms; d0 = ms of 09:15 IST. Index proxy (spot), costPct round trip. */
const MIN = 60000;
const P = Object.freeze({ sigEndMin: 29, entryMin: 345, lastMin: 375, costPct: 0.03, costPctHigh: 0.06 });
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** sign of (close of 09:44 bar - open of 09:15 bar). Needs both bars. */
function signal(bars, d0) {
  const first = bars.find((b) => b.t === d0), last = bars.find((b) => b.t === d0 + P.sigEndMin * MIN);
  if (!first || !last || !isNum(first.o) || !isNum(last.c)) return null;
  const r = (last.c - first.o) / first.o * 100;
  return r > 0 ? { side: 1, retPct: r } : r < 0 ? { side: -1, retPct: r } : null;
}
/** one trade. entry = open of 15:00 bar; exit = close of 15:29 bar (15:30 print), else the last close in 15:00..15:29. */
function simDay(bars, d0, opts = {}) {
  const sg = opts.forceSide || (signal(bars, d0) || {}).side; if (!sg) return null;
  const eb = bars.find((b) => b.t === d0 + P.entryMin * MIN); if (!eb || !isNum(eb.o)) return null;
  let xb = null;
  for (const b of bars) if (b.t >= eb.t && b.t < d0 + P.lastMin * MIN && isNum(b.c)) xb = b;
  if (!xb) return null;
  const gross = sg * (xb.c - eb.o) / eb.o * 100, cost = opts.costPct != null ? opts.costPct : P.costPct;
  return { side: sg > 0 ? 'UP' : 'DOWN', entry: eb.o, exit: xb.c, exitT: xb.t, gross, net: gross - cost, R: gross, optPct: 0 };
}
module.exports = { P, signal, simDay };
