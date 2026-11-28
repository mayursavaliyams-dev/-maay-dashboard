'use strict';
// Option-side helpers. Option bar = { t, o, h, l, c, v, oi } (oi may be null).
const { isNum, minuteOfSession } = require('./bars');

// Contract name in the broker search format: "AMBUJACEM 27 OCT 2026 CE 280.00"
function contractName(symbol, expiry /* Date or 'YYYY-MM-DD' */, type, strike) {
  const d = typeof expiry === 'string' ? new Date(expiry + 'T00:00:00Z') : expiry;
  const M = ['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'];
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${symbol} ${dd} ${M[d.getUTCMonth()]} ${d.getUTCFullYear()} ${type} ${Number(strike).toFixed(2)}`;
}

function atmStrike(spot, strikes) {
  if (!strikes || !strikes.length || !isNum(spot)) return null;
  return strikes.reduce((a, b) => Math.abs(b - spot) < Math.abs(a - spot) ? b : a);
}

// Multiple of current close over the day's low so far (closed bars only).
function multipleFromLow(optBars) {
  if (!optBars || !optBars.length) return null;
  const low = Math.min(...optBars.map(b => b.l).filter(isNum));
  const c = optBars[optBars.length - 1].c;
  return (isNum(low) && low > 0 && isNum(c)) ? c / low : null;
}

// Price-OI quadrant over a window: LONG_BUILDUP, SHORT_COVERING, SHORT_BUILDUP, LONG_UNWINDING.
function oiQuadrant(dPrice, dOI) {
  if (!isNum(dPrice) || !isNum(dOI) || dPrice === 0 || dOI === 0) return null;
  if (dPrice > 0 && dOI > 0) return 'LONG_BUILDUP';
  if (dPrice > 0 && dOI < 0) return 'SHORT_COVERING';
  if (dPrice < 0 && dOI > 0) return 'SHORT_BUILDUP';
  return 'LONG_UNWINDING';
}

// Volume over the last `win` bars vs the same-time window average of prior sessions.
function volumeSpike(optBars, priorOptSessions, win = 15) {
  if (!optBars || optBars.length < win || !priorOptSessions || !priorOptSessions.length) return null;
  const tail = optBars.slice(-win);
  if (tail.some(b => !isNum(b.v))) return null;
  const now = tail.reduce((s, b) => s + b.v, 0);
  const m1 = minuteOfSession(tail[0].t), m2 = minuteOfSession(tail[tail.length - 1].t);
  const avgs = priorOptSessions.map(day => day.filter(b => { const m = minuteOfSession(b.t); return m >= m1 && m <= m2; })
    .reduce((s, b) => s + (b.v || 0), 0));
  const avg = avgs.reduce((a, b) => a + b, 0) / avgs.length;
  return avg > 0 ? now / avg : null;
}

// "Options confirm" for combo C3 on the trade side (CE for up, PE for down).
// Writer unwinding = trade-side option price up while its OI falls ≥ 5% over the window.
function optionsConfirm(optBars, priorOptSessions, { win = 15, volX = 2.0, oiDrop = 0.05 } = {}) {
  const spike = volumeSpike(optBars, priorOptSessions, win);
  if (spike === null) return { ok: null, spike: null, quadrant: null, oiLess: true };
  const a = optBars[optBars.length - win], b = optBars[optBars.length - 1];
  const hasOI = isNum(a.oi) && isNum(b.oi) && a.oi > 0;
  const dP = b.c - a.c, dOI = hasOI ? (b.oi - a.oi) / a.oi : null;
  const quadrant = hasOI ? oiQuadrant(dP, dOI) : null;
  const unwinding = hasOI ? (dP > 0 && dOI <= -oiDrop) : null;
  const ok = spike >= volX && (hasOI ? unwinding : true);
  return { ok, spike, quadrant, oiChange: dOI, oiLess: !hasOI };
}

module.exports = { contractName, atmStrike, multipleFromLow, oiQuadrant, volumeSpike, optionsConfirm };
