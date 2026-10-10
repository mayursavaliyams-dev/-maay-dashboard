'use strict';
/**
 * bt-phase4-sim.js — the trade simulator of the Phase 4 REAL-PREMIUM backtest (docs/218). Pure functions, no I/O
 * except charges.js (the bot's own cost model). Tested in test/phase4-sim.test.js.
 *
 * THE OWNER'S RULES (PROMPT-OPTION-SYSTEM §4 exit plan + Phase 4 STEP 3, 2026-10-09):
 *   entry   the candle AFTER the signal candle; there is no historical bid/ask, so the buy fill is the signal
 *           candle's CLOSE + half the measured spread + slippage ticks (option_trade.slippage_ticks), rounded UP to
 *           the tick. Every later price is read from the candles after the signal candle only (no look-ahead).
 *   size    lots = floor(capital_per_trade / (fill × lot)); 0 lots → the trade is SKIPPED and counted.
 *   exits   hard SL −sl_pct % · book partial_book_qty_pct % of the lots at +partial_book_pct % · the rest exits at
 *           +target_pct %, or on the trail (a 5-min close against the trail rule, checked only after the partial),
 *           or at the square-off candle's close. Levels are measured from the FILL (what was paid).
 *           Inside one candle: SL is checked FIRST — if the low touches the SL and the high touches a profit level
 *           in the same candle, the SL is assumed (owner rule). A candle that OPENS through the SL exits at its open.
 *           A profit level fills AT the level (never better). A sell fill = reference − half spread − slippage
 *           ticks, rounded DOWN to the tick, never below 0.
 *   1 lot   a single lot cannot be split: with lots = 1 nothing is booked at +40 %; the +40 % touch only ARMS the
 *           trail for the whole lot (target and SL unchanged). Stated in docs/218.
 *   costs   charges.js roundTripCharges per sell leg; the buy is ONE order, so the extra buy-side brokerage that a
 *           per-leg call counts (₹20 + 18 % GST per extra leg) is removed.
 *   R       net ₹ ÷ (fill × qty × sl_pct %): −1 R ≈ the planned SL loss before costs.
 */
const CH = require('./charges.js');

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const EPS = 1e-9;
/** round to the tick, up or down (prices in ₹, tick e.g. 0.05) — integer arithmetic in ticks */
function ceilTick(x, tick) { return Math.ceil(x / tick - EPS) * tick; }
function floorTick(x, tick) { return Math.floor(x / tick + EPS) * tick; }
const r2 = (v) => (isNum(v) ? Math.round(v * 100) / 100 : null);

/** buy fill from a reference premium (₹): ref × (1 + half) + ticks × tick, up to the tick */
function buyFill(ref, half, tick, ticks) {
  if (!(ref > 0) || !isNum(half) || half < 0) return null;
  return +ceilTick(ref * (1 + half) + ticks * tick, tick).toFixed(4);
}
/** sell fill from a reference premium: ref × (1 − half) − ticks × tick, down to the tick, ≥ 0 */
function sellFill(ref, half, tick, ticks) {
  if (!isNum(ref) || ref < 0 || !isNum(half)) return null;
  return +Math.max(0, floorTick(ref * (1 - half) - ticks * tick, tick)).toFixed(4);
}
/** lots for a capital: floor(capital / (fill × lot)); null when an input is missing */
function lotsFor(capital, fill, lot) {
  if (!(capital > 0) || !(fill > 0) || !(lot > 0)) return null;
  return Math.floor(capital / (fill * lot) + EPS);
}
/** charges of one buy + several sell legs (legs: [{ px, qty }]) — one buy order */
function chargesFor(fill, legs) {
  let total = 0;
  for (const L of legs) total += CH.roundTripCharges(fill, L.px, L.qty).total;
  const perOrder = 20 * 1.18;                                   // charges.js default brokerage + GST (extra buy legs removed)
  const brk = Number(process.env.CHARGE_BROKERAGE_PER_ORDER || 20) * (1 + Number(process.env.CHARGE_GST_PCT || 18) / 100);
  return Math.max(0, total - Math.max(0, legs.length - 1) * (isNum(brk) ? brk : perOrder));
}

/**
 * Simulate one long option trade.
 * @param {object} a
 *   path       bars of the SAME contract strictly AFTER the signal candle, time order: { t (start ms), m (IST minute of
 *              the start), o, h, l, c }
 *   ref        the signal candle's close (₹)
 *   half       half the quoted spread as a fraction (0.004 = 0.4 %)
 *   tick, slipTicks, lot, capital
 *   cfg        { slPct, targetPct, partialPct, partialQtyPct, squareOffMin, tfMin }
 *   trail      (bar, idx) → true when the 5-min close is against the trail rule (checked after the partial only)
 *   entryMs    the signal candle's end (ms) — minutes to 2X / 5X are counted from here to the END of the candle
 * @returns {object}
 */
function simulate(a) {
  const { path, ref, half, tick = 0.05, slipTicks = 2, lot, capital, cfg, trail = null, entryMs } = a;
  const tf = cfg.tfMin || 5;
  const out = { skipped: null, ref, fill: null, lots: null, qty: null, legs: [], exitWhy: null, exitAt: null, grossRs: null, chargesRs: null, netRs: null, R: null,
    maxMult: null, min2x: null, min5x: null, reached2x: false, reached5x: false, holdMin: null, armed: false,
    maxMultClose: null, min2xClose: null, min5xClose: null, reached2xClose: false, reached5xClose: false };
  const bars = (path || []).filter((b) => isNum(b.m) && b.m + tf <= cfg.squareOffMin && b.c > 0);
  if (!bars.length) { out.skipped = 'no option candle after the signal before square-off'; return out; }
  const fill = buyFill(ref, half, tick, slipTicks);
  if (!(fill > 0)) { out.skipped = 'no reference price'; return out; }
  out.fill = fill;
  const lots = lotsFor(capital, fill, lot);
  if (lots === null) { out.skipped = 'lot unknown'; return out; }
  out.lots = lots; out.qty = lots * lot;
  if (lots === 0) { out.skipped = '0-lot (1 lot costs more than capital_per_trade)'; return out; }
  const sl = fill * (1 - cfg.slPct / 100), book = fill * (1 + cfg.partialPct / 100), tgt = fill * (1 + cfg.targetPct / 100);
  const partLots = Math.floor(lots * cfg.partialQtyPct / 100 + EPS);
  let left = lots, partialDone = false;
  const sell = (lotsN, refPx, why, bar) => { out.legs.push({ lots: lotsN, qty: lotsN * lot, ref: r2(refPx), px: sellFill(refPx, half, tick, slipTicks), why, t: bar.t + tf * 60e3 }); left -= lotsN; };
  /* outcome measures over the whole path to square-off, independent of the exits */
  let maxH = -Infinity;
  for (const b of bars) {
    const h = isNum(b.h) ? b.h : b.c;
    if (h > maxH) maxH = h;
    const end = b.t + tf * 60e3;
    if (out.min2x === null && h >= 2 * fill - EPS) { out.min2x = (end - entryMs) / 60e3; out.reached2x = true; }
    if (out.min5x === null && h >= 5 * fill - EPS) { out.min5x = (end - entryMs) / 60e3; out.reached5x = true; }
  }
  out.maxMult = maxH / fill;
  /* the same measures on candle CLOSES only (docs/218 §3: the intra-candle high of an illiquid strike can be a print far
     from any close, e.g. LICHSGFIN 545 CE 2026-04-28 09:45 o/h 3.20 vs close 0.50 at spot 542.8) */
  let maxC = -Infinity;
  for (const b of bars) { const end = b.t + tf * 60e3; if (b.c > maxC) maxC = b.c; if (out.min2xClose === null && b.c >= 2 * fill - EPS) { out.min2xClose = (end - entryMs) / 60e3; out.reached2xClose = true; } if (out.min5xClose === null && b.c >= 5 * fill - EPS) { out.min5xClose = (end - entryMs) / 60e3; out.reached5xClose = true; } }
  out.maxMultClose = maxC / fill;
  for (let i = 0; i < bars.length && left > 0; i++) {
    const b = bars[i];
    const lo = isNum(b.l) ? b.l : b.c, hi = isNum(b.h) ? b.h : b.c, op = isNum(b.o) ? b.o : b.c;
    if (lo <= sl + EPS) { sell(left, op <= sl + EPS ? op : sl, op <= sl + EPS ? 'SL (gap through)' : 'SL', b); out.exitWhy = out.legs[out.legs.length - 1].why; break; }
    if (!partialDone && hi >= book - EPS) {
      partialDone = true;
      if (partLots >= 1 && partLots < left) sell(partLots, book, 'partial +' + cfg.partialPct + '%', b);
      else out.armed = true;
    }
    if (hi >= tgt - EPS) { sell(left, tgt, 'target +' + cfg.targetPct + '%', b); out.exitWhy = 'target'; break; }
    if (partialDone && trail && trail(b, i)) { sell(left, b.c, 'trail', b); out.exitWhy = 'trail'; break; }
    if (i === bars.length - 1) { sell(left, b.c, 'square-off', b); out.exitWhy = 'square-off'; break; }
  }
  const last = out.legs[out.legs.length - 1];
  out.exitAt = last ? last.t : null;
  out.holdMin = last ? (last.t - entryMs) / 60e3 : null;
  let gross = 0; for (const L of out.legs) gross += (L.px - fill) * L.qty;
  out.grossRs = gross;
  out.chargesRs = chargesFor(fill, out.legs.map((L) => ({ px: L.px, qty: L.qty })));
  out.netRs = gross - out.chargesRs;
  out.R = out.netRs / (fill * out.qty * cfg.slPct / 100);
  return out;
}

/* ── statistics ── */
/** Wilson 95 % interval for k of n → { pct, lo, hi } in percent (null when n = 0) */
function wilson(k, n, z = 1.959964) {
  if (!(n > 0)) return { pct: null, lo: null, hi: null };
  const p = k / n, d = 1 + z * z / n, c = p + z * z / (2 * n), w = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n));
  return { pct: 100 * p, lo: 100 * (c - w) / d, hi: 100 * (c + w) / d };
}
/** profit factor of ₹ results: Σwins / Σ|losses|; null when there is no loss (stated, not infinity) */
function profitFactor(xs) {
  let w = 0, l = 0; for (const x of xs) { if (x > 0) w += x; else l -= x; }
  return l > 0 ? w / l : null;
}
/** max drawdown (₹) of a running sum in the given order, and the longest losing streak */
function drawdown(xs) {
  let s = 0, peak = 0, dd = 0, streak = 0, best = 0;
  for (const x of xs) { s += x; if (s > peak) peak = s; if (peak - s > dd) dd = peak - s; if (x <= 0) { streak++; if (streak > best) best = streak; } else streak = 0; }
  return { total: s, maxDD: dd, longestLosing: best };
}
/** seeded PRNG (mulberry32) — B0 picks and bootstraps are reproducible */
function mulberry32(a) { return function () { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

module.exports = { simulate, buyFill, sellFill, lotsFor, chargesFor, ceilTick, floorTick, wilson, profitFactor, drawdown, mulberry32 };
