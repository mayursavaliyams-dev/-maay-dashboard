'use strict';
// Strategy combinations (frozen rules, see STRATEGY-S3-E9.md).
// C1 In-Play ORB: Participation (RVOL5 top-20) + Price trigger (5-min ORB) + Context (NIFTY first candle).
// C3 One-Side + Options Confirm: Persistence (RUNNING) + Options flow + Participation.
const { isNum, istHHMM, minuteOfSession } = require('./bars');

// RVOL5 = volume 09:15–09:20 / average of same 5 minutes over prior 14 sessions.
function rvol5(todayBars, priorSessions, lookback = 14) {
  const first = todayBars.filter(b => minuteOfSession(b.t) < 5);
  if (first.length < 5 || first.some(b => !isNum(b.v))) return null;
  const days = priorSessions.slice(-lookback);
  if (days.length < lookback) return null;
  const v = first.reduce((s, b) => s + b.v, 0);
  const avg = days.map(d => d.filter(b => minuteOfSession(b.t) < 5).reduce((s, b) => s + (b.v || 0), 0))
    .reduce((a, b) => a + b, 0) / days.length;
  return avg > 0 ? v / avg : null;
}

// Rank universe at 09:20. universe = [{symbol, todayBars, priorSessions}] → top N symbols with RVOL5 ≥ 1.0
function inPlayTop(universe, topN = 20) {
  return universe
    .map(u => ({ symbol: u.symbol, rvol5: rvol5(u.todayBars, u.priorSessions) }))
    .filter(x => isNum(x.rvol5) && x.rvol5 >= 1.0)
    .sort((a, b) => b.rvol5 - a.rvol5)
    .slice(0, topN);
}

/**
 * C1 signal for one stock, evaluated on closed bars up to now.
 * Returns null until a signal fires; then { dir, entryLevel, signalT }.
 * niftyFirstDir = sign of NIFTY 09:15–09:20 candle (close-open), null if unknown.
 */
function c1Signal(todayBars, niftyFirstDir) {
  const first = todayBars.filter(b => minuteOfSession(b.t) < 5);
  if (first.length < 5) return null;
  const orH = Math.max(...first.map(b => b.h)), orL = Math.min(...first.map(b => b.l));
  const o = first[0].o, c = first[4].c;
  const dir = c > o ? 1 : c < o ? -1 : 0;
  if (dir === 0) return { skip: 'DOJI_FIRST_CANDLE' };
  if (niftyFirstDir !== null && niftyFirstDir !== undefined && niftyFirstDir !== 0 && niftyFirstDir !== dir)
    return { skip: 'AGAINST_NIFTY' };
  for (const b of todayBars) {
    const m = minuteOfSession(b.t);
    if (m < 5) continue;
    if (istHHMM(b.t) > 1100) break;
    if (dir > 0 && b.h > orH) return { dir, entryLevel: orH, signalT: b.t, orH, orL };
    if (dir < 0 && b.l < orL) return { dir, entryLevel: orL, signalT: b.t, orH, orL };
  }
  return null;
}

// C3: needs state RUNNING + options confirm ok + participation (stock relVolume ≥ 1.5), 09:30–14:30.
function c3Signal({ state, dir, relVolume, optConfirm, t }) {
  const hhmm = istHHMM(t);
  if (hhmm < 930 || hhmm > 1430) return null;
  if (state !== 'RUNNING') return null;
  if (!isNum(relVolume) || relVolume < 1.5) return null;
  if (!optConfirm || optConfirm.ok !== true) return null;
  return { dir, signalT: t, oiLess: optConfirm.oiLess };
}

module.exports = { rvol5, inPlayTop, c1Signal, c3Signal };
