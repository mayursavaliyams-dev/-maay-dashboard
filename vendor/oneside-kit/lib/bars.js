'use strict';
// Bar helpers. A bar = { t: epochMs (bar START, IST session), o, h, l, c, v }.
// Only CLOSED bars are ever passed in. null means "missing" and is never turned into 0.

const MIN = 60 * 1000;

function isNum(x) { return typeof x === 'number' && Number.isFinite(x); }

// Minute-of-day index from 09:15 IST (0 = 09:15 bar). t is epoch ms (UTC).
function minuteOfSession(t) {
  const d = new Date(t + 5.5 * 60 * MIN); // shift to IST, read UTC fields
  return d.getUTCHours() * 60 + d.getUTCMinutes() - (9 * 60 + 15);
}

function istHHMM(t) {
  const d = new Date(t + 5.5 * 60 * MIN);
  return d.getUTCHours() * 100 + d.getUTCMinutes();
}

// Aggregate 1-min bars into n-min bars aligned to 09:15. Incomplete last bucket is dropped.
function aggregate(bars, n) {
  const out = [];
  let cur = null, curKey = null, count = 0;
  for (const b of bars) {
    const m = minuteOfSession(b.t);
    const key = Math.floor(m / n);
    if (key !== curKey) {
      if (cur && count === n) out.push(cur);
      cur = { t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v };
      curKey = key; count = 1;
    } else {
      cur.h = Math.max(cur.h, b.h);
      cur.l = Math.min(cur.l, b.l);
      cur.c = b.c;
      cur.v = (isNum(cur.v) && isNum(b.v)) ? cur.v + b.v : null;
      count++;
    }
  }
  if (cur && count === n) out.push(cur);
  return out;
}

// Running session VWAP per bar (typical price). Returns array aligned with bars; null if volume missing.
function vwapSeries(bars) {
  let pv = 0, vv = 0, broken = false;
  return bars.map(b => {
    if (!isNum(b.v) || broken) { broken = true; return null; }
    const tp = (b.h + b.l + b.c) / 3;
    pv += tp * b.v; vv += b.v;
    // No trade yet (v = 0 so far, e.g. illiquid stock at 09:15): VWAP = typical price, not null.
    return vv > 0 ? pv / vv : tp;
  });
}

module.exports = { MIN, isNum, minuteOfSession, istHHMM, aggregate, vwapSeries };
