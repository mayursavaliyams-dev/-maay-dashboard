'use strict';
/**
 * chart-kit/orderflow — footprint + delta per bar from the bot's tick archive (Pro Chart phase 7).
 *
 * APPROXIMATE (owner 29-11: "approximate" ચાલે). The Dhan feed does not say who was the aggressor, so each packet's
 * traded volume (cumulative-volume difference) is classed:
 *   1. quote rule — the packet carries bid/ask: price ≥ ask → BUY, price ≤ bid → SELL;
 *   2. tick rule  — otherwise price above the previous price → BUY, below → SELL, equal → the previous side;
 *   3. the first packet of a day with no side → UNKNOWN (counted, never guessed).
 * One packet can hold several trades at different prices; all of its volume goes to its last price.
 * The answer counts how much volume each rule classed, so the page can say how much is quote-based.
 */
const IST = 5.5 * 3600e3;
const OPEN_MIN = 9 * 60 + 15;

/** a readable price step for footprint rows: about 0.05 % of price, rounded to 0.05 / 0.1 / 0.25 / 0.5 / 1 / 2.5 / 5 … */
function stepFor(price) {
  const raw = Math.max(0.05, price * 0.0005);
  const nice = [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 25, 50, 100];
  for (const n of nice) if (n >= raw) return n;
  return 100;
}
/** minute bucket start (seconds) for tf minutes, anchored at 09:15 IST (pre-open packets fall in a bucket before it) */
function bucketSec(tMs, tf) {
  const d = new Date(tMs + IST), dayStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - IST;
  const m = d.getUTCHours() * 60 + d.getUTCMinutes();
  const b = Math.floor((m - OPEN_MIN) / tf);
  return Math.round((dayStart + (OPEN_MIN + b * tf) * 60e3) / 1000);
}
/**
 * ticks: [[tMs, p, q, cumVol, bid, ask]] sorted. → { step, bars:[{t, levels:[[price, buy, sell]], buy, sell, unknown, delta, cvd, poc}], rules }
 */
function footprint(ticks, tf, step) {
  if (!ticks.length) return { step: step || null, bars: [], rules: { quote: 0, tick: 0, unknown: 0 } };
  step = step || stepFor(ticks[ticks.length - 1][1]);
  const bars = [], rules = { quote: 0, tick: 0, unknown: 0 };
  let cur = null, prevP = null, prevSide = 0, prevCum = null, cvd = 0;
  const lv = (p) => Math.round(Math.round(p / step) * step * 100) / 100;
  const close = () => {
    if (!cur) return;
    const levels = [...cur.map.entries()].sort((a, b) => b[0] - a[0]).map(([p, x]) => [p, x[0], x[1]]);
    let poc = null, best = -1; for (const [p, b, s] of levels) if (b + s > best) { best = b + s; poc = p; }
    cvd += cur.buy - cur.sell;
    bars.push({ t: cur.t, levels, buy: cur.buy, sell: cur.sell, unknown: cur.unknown, delta: cur.buy - cur.sell, cvd, poc });
  };
  for (const [t, p, , cum, bid, ask] of ticks) {
    const v = prevCum != null && cum != null && cum >= prevCum ? cum - prevCum : 0;
    if (cum != null) prevCum = cum;
    let side = 0, rule = 'unknown';
    if (bid > 0 && ask > 0 && ask >= bid) { if (p >= ask) { side = 1; rule = 'quote'; } else if (p <= bid) { side = -1; rule = 'quote'; } }
    if (!side && prevP != null) { side = p > prevP ? 1 : p < prevP ? -1 : prevSide; rule = side ? 'tick' : 'unknown'; }
    prevP = p; if (side) prevSide = side;
    const bt = bucketSec(t, tf);
    if (!cur || cur.t !== bt) { close(); cur = { t: bt, map: new Map(), buy: 0, sell: 0, unknown: 0 }; }
    if (!(v > 0)) continue;
    rules[rule] += v;
    const k = lv(p); let x = cur.map.get(k); if (!x) { x = [0, 0]; cur.map.set(k, x); }
    if (side > 0) { x[0] += v; cur.buy += v; } else if (side < 0) { x[1] += v; cur.sell += v; } else cur.unknown += v;
  }
  close();
  return { step, bars, rules };
}
/** session volume profile at a step from the same ticks (exact traded volume per price, no side) */
function profile(ticks, step) {
  const m = new Map(); let prevCum = null;
  for (const [, p, , cum] of ticks) {
    const v = prevCum != null && cum != null && cum >= prevCum ? cum - prevCum : 0; if (cum != null) prevCum = cum;
    if (v > 0) { const k = Math.round(Math.round(p / step) * step * 100) / 100; m.set(k, (m.get(k) || 0) + v); }
  }
  return [...m.entries()].sort((a, b) => a[0] - b[0]);
}

module.exports = { footprint, profile, stepFor, bucketSec };
