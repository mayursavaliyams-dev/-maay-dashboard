'use strict';
/**
 * range-detect — where price actually spent its time, and how sure we can be.
 *
 * WHAT A RANGE IS HERE
 *
 * A measurement, not a prediction: the band that held the most trading, with an
 * interval around each edge and a set of scores describing how the band was
 * respected. Nothing in this file forecasts anything. Modules that do come later
 * and must carry their own out-of-sample evidence.
 *
 * WHY A HISTOGRAM AND NOT A HIGH/LOW
 *
 * `stock-technicals.js` already gives the 52-week high and low and a linear
 * position between them. That is a scalar, and it is what the screener filters
 * on today. It cannot say where price CONGREGATED — the 52-week high can be a
 * single spike nobody traded at.
 *
 * So the boundaries are taken from a distribution of closes, not from extremes:
 * the dense core is found first, the edges are then read off the touch
 * distribution as percentiles, and the spread of those touches becomes the
 * confidence interval the spec asks for in module 17. An edge that eleven bars
 * agreed on to within 0.2% is a different object from one that eleven bars
 * agreed on to within 4%, and a single price hides that.
 *
 * MODULES IMPLEMENTED HERE
 *   5  hierarchy            6  age              7  freshness       8  decay
 *   9  revival             10  acceptance density               11  close acceptance
 *  12  wick rejection      13  body acceptance  17  boundary precision
 *  18  dynamic width       19  hard vs soft     20  support strength
 *  21  resistance strength 22  boundary asymmetry              23  midpoint
 *  24  quartiles           77  rotation count   79  partial rotations
 *
 * Each returns null rather than a number when its input is too thin. A score
 * computed from four touches is not a score.
 */

const num = (v) => {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const round = (v, d = 2) => (v === null ? null : Math.round(v * 10 ** d) / 10 ** d);
const pctl = (sorted, p) => {
  if (!sorted.length) return null;
  const i = (sorted.length - 1) * p;
  const lo = Math.floor(i), hi = Math.ceil(i);
  return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
};

/* A touch must be a decision, not a rounding error. Below this a bar that came
   within a whisker of an edge is noise, and counting it inflates every strength
   score in the file. Expressed in ATR so a ₹90 stock and a ₹9,000 stock are held
   to the same standard — a fixed percentage is a different test at each price. */
const TOUCH_ATR = 0.35;

/* Fewer than this and no rate is published for that edge. The spec's own closing
   rule — out-of-sample validation above trade opportunity — applies at this scale
   too: three touches is an anecdote. */
const MIN_TOUCHES = 5;

/** True range, with gaps. */
function atr(bars, period = 14) {
  if (bars.length < period + 1) return null;
  let sum = 0;
  for (let i = bars.length - period; i < bars.length; i++) {
    const h = num(bars[i].high), l = num(bars[i].low), pc = num(bars[i - 1].close);
    if (h === null || l === null || pc === null) return null;
    sum += Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
  }
  return sum / period;
}

/**
 * The dense core: the price band holding the most closes.
 *
 * Bin count scales with the sample. A fixed 50 bins over 120 bars puts two
 * closes in a bin and calls the tallest one a value area; over 2,000 bars it
 * smears the structure. `sqrt(n)` keeps roughly the same bars-per-bin either way.
 */
function densityCore(bars, opts = {}) {
  const closes = bars.map((b) => num(b.close)).filter((x) => x !== null);
  if (closes.length < 20) return null;
  const lo = Math.min(...closes), hi = Math.max(...closes);
  if (!(hi > lo)) return null;

  const bins = Math.max(12, Math.min(80, Math.round(Math.sqrt(closes.length) * 2)));
  const w = (hi - lo) / bins;
  const counts = new Array(bins).fill(0);
  for (const c of closes) counts[Math.min(bins - 1, Math.floor((c - lo) / w))]++;

  /* Grow outward from the busiest bin until the band holds `share` of all closes.
     This is the value-area construction, and it is honest about being one: it
     describes where trading happened, and says nothing about what happens next. */
  const share = num(opts.share) ?? 0.70;
  const target = closes.length * share;
  let peak = counts.indexOf(Math.max(...counts));
  let a = peak, b = peak, held = counts[peak];
  while (held < target && (a > 0 || b < bins - 1)) {
    const takeLow = a > 0 ? counts[a - 1] : -1;
    const takeHigh = b < bins - 1 ? counts[b + 1] : -1;
    if (takeHigh >= takeLow) { b++; held += counts[b]; } else { a--; held += counts[a]; }
  }
  return {
    lower: lo + a * w, upper: lo + (b + 1) * w,
    poc: lo + peak * w + w / 2,          // module 26, on this timeframe's bars
    binWidth: w, bins, coverage: round(held / closes.length, 3),
    sampleCloses: closes.length,
  };
}

/** Bars that came within `TOUCH_ATR` of a level, from the correct side. */
function touches(bars, level, tol, side) {
  const out = [];
  for (const b of bars) {
    const h = num(b.high), l = num(b.low);
    if (h === null || l === null) continue;
    const hit = side === 'low' ? Math.abs(l - level) <= tol : Math.abs(h - level) <= tol;
    if (hit) out.push(b);
  }
  return out;
}

/**
 * One range on one bar series.
 *
 * `bars` must be oldest-first. Everything is computed from them; nothing is
 * carried in from another timeframe, because a daily range confirmed by a weekly
 * one is module 2's job and mixing the two here would make that confirmation
 * circular.
 */
function detect(bars, opts = {}) {
  const list = (bars || []).filter((b) => num(b.close) !== null);
  if (list.length < 30) {
    return { ok: false, status: 'INSUFFICIENT_BARS', bars: list.length,
             note: `${list.length} bars. A range needs at least 30 to be a range rather than a line ` +
                   'through a handful of points.' };
  }

  const lookback = Math.min(num(opts.lookback) ?? 250, list.length);
  const win = list.slice(-lookback);
  const core = densityCore(win, opts);
  if (!core) return { ok: false, status: 'NO_CORE', bars: win.length,
                      note: 'closes carry no spread — nothing to bound.' };

  const a = atr(win);
  const tol = a !== null ? a * TOUCH_ATR : (core.upper - core.lower) * 0.05;

  /* MODULE 17 — the edge is where the touches actually clustered, and the
     interval is how much they disagreed. Taking the extreme of the touches would
     put the edge on the single worst wick. */
  const lowTouch = touches(win, core.lower, tol, 'low');
  const highTouch = touches(win, core.upper, tol, 'high');
  const lowPrices = lowTouch.map((b) => num(b.low)).sort((x, y) => x - y);
  const highPrices = highTouch.map((b) => num(b.high)).sort((x, y) => x - y);

  const lower = lowPrices.length >= 3 ? pctl(lowPrices, 0.25) : core.lower;
  const upper = highPrices.length >= 3 ? pctl(highPrices, 0.75) : core.upper;
  const width = upper - lower;
  if (!(width > 0)) return { ok: false, status: 'DEGENERATE', note: 'upper is not above lower.' };

  const lowerCI = lowPrices.length >= 3
    ? { lo: round(pctl(lowPrices, 0.05)), hi: round(pctl(lowPrices, 0.5)), n: lowPrices.length } : null;
  const upperCI = highPrices.length >= 3
    ? { lo: round(pctl(highPrices, 0.5)), hi: round(pctl(highPrices, 0.95)), n: highPrices.length } : null;

  /* MODULES 10-13 — acceptance. Three different questions, kept apart because a
     series can score well on one and badly on another, and averaging them into
     "acceptance" would hide exactly that. */
  const inside = (v) => v !== null && v >= lower && v <= upper;
  const closesIn = win.filter((b) => inside(num(b.close))).length;
  const bodiesIn = win.filter((b) => inside(num(b.open)) && inside(num(b.close))).length;
  const anyIn = win.filter((b) => {
    const h = num(b.high), l = num(b.low);
    return h !== null && l !== null && h >= lower && l <= upper;
  }).length;

  /* MODULE 12 — a rejection is a wick THROUGH the edge that closed back inside.
     A bar that merely touched is not a rejection; a bar that closed outside is a
     break. Counting either as a rejection is how a broken range keeps scoring
     well. */
  const rejLow = win.filter((b) => num(b.low) < lower && num(b.close) >= lower).length;
  const rejHigh = win.filter((b) => num(b.high) > upper && num(b.close) <= upper).length;
  const closedBelow = win.filter((b) => num(b.close) < lower).length;
  const closedAbove = win.filter((b) => num(b.close) > upper).length;

  /* MODULES 6-9 — age, freshness, decay, revival. Measured in BARS and in
     calendar days, because 40 bars is two months of daily and three years of
     monthly. */
  const firstInside = win.findIndex((b) => inside(num(b.close)));
  const ageBars = firstInside < 0 ? 0 : win.length - firstInside;
  const t0 = firstInside < 0 ? null : new Date(win[firstInside].date).getTime();
  const tN = new Date(win[win.length - 1].date).getTime();
  const ageDays = t0 === null ? null : Math.round((tN - t0) / 86400000);

  const lastTouch = [...lowTouch, ...highTouch]
    .map((b) => new Date(b.date).getTime()).sort((x, y) => y - x)[0] || null;
  const sinceTouchDays = lastTouch === null ? null : Math.round((tN - lastTouch) / 86400000);
  const totalTouches = lowTouch.length + highTouch.length;

  /* MODULE 77/79 — a rotation is edge to opposite edge. Counted by walking the
     closes and recording which edge was reached last; a move that turned back
     before the far edge is a partial, and the two are reported separately
     because a range that rotates and a range that fades are different trades. */
  let at = null, full = 0, partial = 0;
  for (const b of win) {
    const c = num(b.close);
    if (c === null) continue;
    const nearLow = c <= lower + width * 0.15;
    const nearHigh = c >= upper - width * 0.15;
    const mid = c > lower + width * 0.4 && c < upper - width * 0.4;
    if (nearLow) { if (at === 'high') full++; at = 'low'; }
    else if (nearHigh) { if (at === 'low') full++; at = 'high'; }
    else if (mid && at) partial++;
  }

  /* MODULES 20-22 — each edge scored on its own, then compared. A range with a
     wall below and nothing above is not "a range"; it is a floor. */
  const edgeScore = (nTouch, nRej, nBreak) => {
    if (nTouch < MIN_TOUCHES) return null;                       // not enough to score
    const held = nTouch - nBreak;
    const base = Math.max(0, held) / nTouch;                     // how often it held
    const bonus = Math.min(0.25, (nRej / nTouch) * 0.5);         // and rejected visibly
    return Math.round(Math.min(1, base * 0.8 + bonus) * 100);
  };
  const support = edgeScore(lowTouch.length, rejLow, closedBelow);
  const resistance = edgeScore(highTouch.length, rejHigh, closedAbove);

  const last = num(win[win.length - 1].close);
  const posPct = round(((last - lower) / width) * 100, 1);

  /* MODULE 5 — hierarchy by how long the range has stood, in calendar days. The
     thresholds are a naming convention, not a finding, and are labelled so. */
  const hierarchy = ageDays === null ? null
    : ageDays < 10 ? 'MICRO' : ageDays < 30 ? 'SHORT_TERM' : ageDays < 90 ? 'SWING'
    : ageDays < 250 ? 'POSITIONAL' : 'STRUCTURAL';

  const freshness = sinceTouchDays === null ? null
    : sinceTouchDays <= 5 ? 'FRESH' : sinceTouchDays <= 20 ? 'ACTIVE'
    : sinceTouchDays <= 60 ? 'AGING' : 'OBSOLETE';

  return {
    ok: true, status: 'DETECTED',
    bars: win.length, lookback,
    boundaries: {
      lower: round(lower), upper: round(upper), width: round(width),
      widthPct: round((width / lower) * 100, 2),
      midpoint: round(lower + width / 2),
      quartiles: { q25: round(lower + width * 0.25), q50: round(lower + width * 0.5),
                   q75: round(lower + width * 0.75) },                       // module 24
      lowerCI, upperCI,                                                       // module 17
      touchToleranceAtr: TOUCH_ATR, touchTolerance: round(tol),
      atr14: round(a),                                                        // module 18
      poc: round(core.poc), coreCoverage: core.coverage,                      // module 26
    },
    acceptance: {                                                             // 10, 11, 13
      closesInsidePct: round((closesIn / win.length) * 100, 1),
      bodiesInsidePct: round((bodiesIn / win.length) * 100, 1),
      barsOverlappingPct: round((anyIn / win.length) * 100, 1),
      densityCoverage: core.coverage,
    },
    edges: {                                                                  // 12, 20, 21, 22
      lowerTouches: lowTouch.length, upperTouches: highTouch.length,
      lowerRejections: rejLow, upperRejections: rejHigh,
      closesBelow: closedBelow, closesAbove: closedAbove,
      supportStrength: support, resistanceStrength: resistance,
      asymmetry: (support === null || resistance === null) ? null : support - resistance,
      strongerSide: (support === null || resistance === null) ? null
        : (Math.abs(support - resistance) < 10 ? 'BALANCED' : (support > resistance ? 'SUPPORT' : 'RESISTANCE')),
      minTouchesToScore: MIN_TOUCHES,
      /* MODULE 19. A hard boundary is one price rejects at; a soft one is a zone
         it drifts through. The CI width is what separates them, which is why
         module 17 had to come first. */
      kind: (lowerCI && upperCI)
        ? (((lowerCI.hi - lowerCI.lo) + (upperCI.hi - upperCI.lo)) / 2 / width < 0.12 ? 'HARD' : 'SOFT')
        : null,
    },
    life: {                                                                   // 5, 6, 7, 8, 9
      ageBars, ageDays, hierarchy, freshness,
      daysSinceLastTouch: sinceTouchDays, totalTouches,
      decay: sinceTouchDays === null ? null
        : round(Math.max(0, 1 - sinceTouchDays / 90), 2),
      revived: (sinceTouchDays !== null && sinceTouchDays <= 5 && ageDays !== null && ageDays > 90),
      hierarchyNote: 'the day thresholds are a naming convention, not a measured boundary',
    },
    rotations: { full, partial },                                             // 77, 79
    position: { lastClose: round(last), positionPct: posPct,
                zone: posPct <= 20 ? 'LOWER_EDGE' : posPct >= 80 ? 'UPPER_EDGE'
                    : (posPct >= 40 && posPct <= 60 ? 'MIDPOINT' : 'INTERIOR') },
    caveats: [
      totalTouches < MIN_TOUCHES * 2
        ? `only ${totalTouches} edge touches in ${win.length} bars — every edge score here is thin`
        : null,
      (support === null || resistance === null)
        ? `an edge with fewer than ${MIN_TOUCHES} touches is not scored, and is reported null rather `
          + 'than as a weak score' : null,
      closedBelow + closedAbove > win.length * 0.25
        ? `${closedBelow + closedAbove} of ${win.length} closes are outside the band — this may be a `
          + 'trend being described as a range' : null,
    ].filter(Boolean),
    measuredNotPredicted: 'this is where price traded. It is not a forecast, and no module in this '
                        + 'file claims an edge holds next time.',
  };
}

module.exports = { TOUCH_ATR, MIN_TOUCHES, num, round, pctl, atr, densityCore, touches, detect };
