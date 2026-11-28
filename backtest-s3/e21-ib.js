'use strict';
/* E21 core (PRE-REG reports/s3/E21-PREREG.md): narrow Initial Balance filter on E12-14 LATE trades. Pure, offline. */
const MIN = 60000;
const P = Object.freeze({ ibBars: 60, narrow: 0.5, minEntryMin: 61 /* alert >= 10:15 => entry bar >= 10:16 */ });
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
/** IB = high/low of the 60 bars 09:15..10:14; null when fewer than 55 bars. */
function ib(bars, d0) {
  let hi = -Infinity, lo = Infinity, n = 0;
  for (const b of bars) { const m = (b.t - d0) / MIN; if (m < 0 || m >= P.ibBars || !isNum(b.h) || !isNum(b.l)) continue; hi = Math.max(hi, b.h); lo = Math.min(lo, b.l); n++; }
  return n >= 55 ? { hi, lo, range: hi - lo } : null;
}
/** close of the bar just before the entry bar = the alert bar close. */
function alertClose(bars, entryT) { let c = null; for (const b of bars) { if (b.t >= entryT) break; if (isNum(b.c)) c = b.c; } return c; }
/** keep = narrow day AND alert close breaks IB in trade direction; entry must be >= 10:16 (IB complete). */
function keep(trade, bars, d0, atr) {
  if (!trade || !isNum(atr) || atr <= 0 || (trade.entryT - d0) / MIN < P.minEntryMin) return { eligible: false, keep: false };
  const x = ib(bars, d0); if (!x) return { eligible: false, keep: false };
  const c = alertClose(bars, trade.entryT); if (!isNum(c)) return { eligible: false, keep: false };
  const narrow = x.range / atr <= P.narrow, brk = trade.side === 'UP' ? c > x.hi : c < x.lo;
  return { eligible: true, narrow, breaks: brk, keep: narrow && brk };
}
module.exports = { P, ib, alertClose, keep };
