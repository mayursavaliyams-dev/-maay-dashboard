'use strict';
/**
 * spike-filter — find the INVENTED prices in the minute-candle archive, and only
 * those.
 *
 * WHAT WAS MEASURED — 2026-09-14
 *
 * The SENSEX candle archive held bars that no exchange ever printed. Across 41
 * days, 15 events, every one SENSEX, each ~12-15 CE and ~12-15 PE falling in the
 * SAME minute, ~18-20 of them to exactly 5.00. Of the non-5.00 values, 76 of 102
 * were OFF the 0.05 tick — against 0.27% of ordinary bars. They were not traded.
 *
 * They were generated. `/api/options/analytics` falls back, when Sensibull fails,
 * to option-analyzer's simulated chain:
 *
 *     calculateTimeValue() { return Math.max(5, 50 - decay + (Math.random()*20 - 10)); }
 *
 * — so every OTM leg is exactly 5.00, every ITM leg is intrinsic plus noise — and
 * `_withLegHistory` wrote those into the real H/L tracker. Pattern Signals polls
 * that route, so each Sensibull outage stamped a fake chain into the day.
 * 197 archived day lows came from it.
 *
 * WHY THE RULE IS CROSS-SECTIONAL
 *
 * A first version judged each leg alone: a price far from both neighbours while
 * they agree. It also flagged REAL moves — on expiry, the last ten minutes swing
 * ±50% and back. Measured: 69 such bars where CE and PE moved in OPPOSITE
 * directions (SENSEX 77800 CE 158.90 → 81.85 → 165.35 while 77900 PE went
 * 11.10 → 39.40 → 7.85). A spot move always pushes calls and puts opposite ways.
 *
 * An invented chain does not. It knocks calls AND puts the same way at once. So a
 * bar is only a FEED spike when, in that instrument and that minute, at least two
 * calls AND at least two puts spiked in the same direction. Measured: 354 bars
 * are FEED (all SENSEX, 249 of 351 lows at 5.00, only 7 in the final ten
 * minutes); 89 are REAL and are left alone.
 */

const DEFAULT_PCT = 0.5;
const MIN_REF = 5;      // rupees: below this a percentage is a tick, not a move
const MIN_ABS = 2;      // rupees: the smallest gap that can be called a spike
const MIN_PER_SIDE = 2; // calls AND puts that must move together to call it invented

const agree = (a, b, pct) => a > 0 && b > 0 && Math.abs(a - b) / Math.min(a, b) <= pct;

/**
 * Direction of a single bar's spike, or null.
 * A DOWN spike sits well BELOW its references and an UP spike well ABOVE — the
 * direction is part of the answer, because it is what separates an invented chain
 * from a real spot move. References are the previous close and either this bar's
 * own close (the price came back inside the minute) or the next bar's open (the
 * whole bar was one bad poll). They must agree with each other.
 */
function spikeDirection(prevC, bar, nextO, pct = DEFAULT_PCT) {
  if (!Array.isArray(bar) || bar.length < 5 || !(prevC >= MIN_REF)) return null;
  const [, , h, l, c] = bar;
  const inBar = agree(prevC, c, pct);
  const whole = agree(prevC, nextO, pct);
  if (!inBar && !whole) return null;
  const refLo = inBar ? Math.min(prevC, c) : Math.min(prevC, nextO);
  const refHi = inBar ? Math.max(prevC, c) : Math.max(prevC, nextO);
  if (l < refLo * (1 - pct) && refLo - l >= MIN_ABS && (inBar || c < refLo * (1 - pct))) return 'down';
  if (h > refHi * (1 + pct) && h - refHi >= MIN_ABS && (inBar || c > refHi * (1 + pct))) return 'up';
  return null;
}

/**
 * The invented bars in one day's series, as a Set of "key|ts".
 * @param {object} series  { "SENSEX|74100|PE": [[ts,o,h,l,c], ...], ... }
 */
function feedSpikes(series, pct = DEFAULT_PCT) {
  const groups = new Map();   // "inst|ts|dir" -> { CE, PE, members[] }
  for (const [key, bars] of Object.entries(series || {})) {
    if (!Array.isArray(bars)) continue;
    const [inst, , type] = String(key).split('|');
    if (type !== 'CE' && type !== 'PE') continue;
    for (let i = 1; i < bars.length; i++) {
      const prev = bars[i - 1];
      const next = bars[i + 1];
      const dir = spikeDirection(Array.isArray(prev) ? prev[4] : null, bars[i],
        Array.isArray(next) ? next[1] : null, pct);
      if (!dir) continue;
      const g = `${inst}|${bars[i][0]}|${dir}`;
      if (!groups.has(g)) groups.set(g, { CE: 0, PE: 0, members: [] });
      const e = groups.get(g);
      e[type]++;
      e.members.push(`${key}|${bars[i][0]}`);
    }
  }
  const out = new Set();
  for (const e of groups.values()) {
    if (e.CE >= MIN_PER_SIDE && e.PE >= MIN_PER_SIDE) for (const m of e.members) out.add(m);
  }
  return out;
}

/**
 * Remove the invented bars from one leg's series. Only bars named in `feed` are
 * touched, and they are REMOVED rather than patched: the price was generated, so
 * there is no true value to repair it to, and inventing one would repeat the
 * defect.
 */
function cleanBars(key, bars, feed) {
  if (!feed || !feed.size || !Array.isArray(bars)) return { bars: bars || [], removed: 0 };
  const kept = bars.filter((b) => !(Array.isArray(b) && feed.has(`${key}|${b[0]}`)));
  return { bars: kept, removed: bars.length - kept.length };
}

module.exports = { spikeDirection, feedSpikes, cleanBars, DEFAULT_PCT, MIN_REF, MIN_ABS, MIN_PER_SIDE };
