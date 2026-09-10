'use strict';
/**
 * range-structure — gaps, and how one timeframe's range relates to another's.
 *
 * MODULES IMPLEMENTED HERE
 *   14  gap handling                    (DATA QUALITY — the last one in that tier)
 *    2  daily vs weekly confirmation
 *    3  monthly structural range
 *    4  nested range detection
 *
 * WHY GAP HANDLING IS A DATA-QUALITY PROBLEM AND NOT A PATTERN
 *
 * The obvious reading of "gap handling" is a trading pattern — breakaway gaps,
 * exhaustion gaps, the usual taxonomy. That reading is an interpretation, and
 * this tier is not the place for one.
 *
 * The data problem is sharper and nobody usually states it: **a gap leaves a
 * price band inside the range where no trading happened.** If a stock closes at
 * 100 and opens at 108, the band 100–108 has no bars in it, but every module
 * that measures "acceptance inside the range" will count that band as part of a
 * range price was supposedly comfortable in. `range-detect`'s density histogram
 * will happily put a bin there and find it empty; its neighbours will not know
 * why.
 *
 * So this file measures the untraded bands and hands them back, so that
 * acceptance, value area and point-of-control can subtract them rather than
 * quietly averaging over them.
 *
 * WHY OVERLAP AND NOT AGREEMENT
 *
 * The spec asks for "higher confidence when daily and weekly ranges overlap".
 * Overlap is not one number. Two ranges can share 90% of the daily range and 20%
 * of the weekly one — the daily sitting inside a much wider weekly. That is a
 * NESTED range (module 4), and it is a different structure from two ranges of
 * similar size sharing most of their span, which is genuine agreement.
 *
 * Reporting a single "overlap %" would merge those two, so both fractions are
 * reported and the relationship is named.
 */

const num = (v) => {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const round = (v, d = 2) => (v === null ? null : Math.round(v * 10 ** d) / 10 ** d);

/* A gap worth recording, in ATR. Below this it is an ordinary open away from the
   previous close, which every bar has. Expressed in ATR so a ₹90 stock and a
   ₹9,000 stock face the same test — the same reason range-detect measures a
   touch in ATR. */
const GAP_ATR = 0.5;

/** True range over the trailing window, used to size what counts as a gap. */
function atrAt(bars, i, period = 14) {
  if (i < period) return null;
  let s = 0;
  for (let k = i - period + 1; k <= i; k++) {
    const h = num(bars[k].high), l = num(bars[k].low), pc = num(bars[k - 1].close);
    if (h === null || l === null || pc === null) return null;
    s += Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
  }
  return s / period;
}

/**
 * MODULE 14 — every overnight gap, with the band it left untraded and whether
 * price ever came back to fill it.
 *
 * A gap is UP when the open is above the previous high, DOWN when the open is
 * below the previous low. Open-above-previous-close is not a gap: the two bars
 * still overlap, and there is no untraded band.
 */
function gaps(bars, opts = {}) {
  const list = (bars || []).filter((b) => num(b.close) !== null);
  const minAtr = num(opts.minAtr) ?? GAP_ATR;
  const out = [];

  for (let i = 1; i < list.length; i++) {
    const prev = list[i - 1], cur = list[i];
    const po = num(prev.high), pl = num(prev.low), pc = num(prev.close);
    const o = num(cur.open), h = num(cur.high), l = num(cur.low);
    if ([po, pl, pc, o, h, l].some((x) => x === null)) continue;

    let dir = null, from = null, to = null;
    if (l > po) { dir = 'UP'; from = po; to = l; }        // today's LOW above yesterday's HIGH
    else if (h < pl) { dir = 'DOWN'; from = h; to = pl; } // today's HIGH below yesterday's LOW
    if (!dir) continue;

    const size = to - from;
    const a = atrAt(list, i);
    /* Without an ATR the gap cannot be sized against the stock's own movement, so
       it is recorded with `atrMultiple: null` rather than compared to a
       percentage pulled from nowhere. */
    const mult = a && a > 0 ? size / a : null;
    if (mult !== null && mult < minAtr) continue;

    /* Filled when a later bar trades back through the untraded band. */
    let filledAt = null, filledBars = null;
    for (let k = i + 1; k < list.length; k++) {
      const kh = num(list[k].high), kl = num(list[k].low);
      if (kh === null || kl === null) continue;
      const touchedBand = dir === 'UP' ? kl <= from : kh >= to;
      if (touchedBand) { filledAt = list[k].date; filledBars = k - i; break; }
    }

    out.push({
      at: cur.date, direction: dir,
      untraded: { from: round(from), to: round(to), width: round(size) },
      pctOfPrice: round((size / pc) * 100, 2),
      atrMultiple: round(mult, 2),
      filled: filledAt !== null, filledAt, barsToFill: filledBars,
    });
  }

  const unfilled = out.filter((g) => !g.filled);
  return {
    count: out.length, gaps: out,
    unfilledCount: unfilled.length,
    /* THE PART THAT MATTERS TO EVERY MODULE ABOVE THIS ONE. */
    untradedBands: unfilled.map((g) => g.untraded),
    minAtr,
    note: out.length
      ? `${out.length} gap(s) of ${minAtr} ATR or more; ${unfilled.length} never filled. An unfilled `
      + 'gap leaves a price band inside the range that NO bar traded in — acceptance and value-area '
      + 'modules must subtract it rather than average over it.'
      : `no gap of ${minAtr} ATR or more. An open away from the previous close is not a gap while the `
      + 'two bars still overlap: there is no untraded band.',
  };
}

/**
 * How much of each range the two share. Two fractions, never one.
 *
 * `aInB` is what fraction of A lies inside B; `bInA` the reverse. A daily range
 * wholly inside a weekly one gives aInB = 1 and bInA = 0.3, and calling that
 * "30% overlap" or "100% overlap" would both be wrong.
 */
function overlap(a, b) {
  const lo = Math.max(a.lower, b.lower), hi = Math.min(a.upper, b.upper);
  const shared = Math.max(0, hi - lo);
  const wa = a.upper - a.lower, wb = b.upper - b.lower;
  if (!(wa > 0) || !(wb > 0)) return null;
  return {
    shared: round(shared),
    aInB: round(shared / wa, 3), bInA: round(shared / wb, 3),
    widthRatio: round(wa / wb, 3),
    disjoint: shared === 0,
  };
}

/**
 * MODULE 2 — daily vs weekly confirmation.
 *
 * The spec asks for higher confidence when the two overlap. It gets a NAMED
 * relationship instead of a confidence bump, because the same overlap number
 * means three different things and only one of them is confirmation.
 */
function confirm(daily, weekly) {
  if (!daily || !daily.ok || !weekly || !weekly.ok) {
    return { status: 'UNEVALUABLE', relationship: null,
             note: 'one of the two timeframes did not produce a range. That is not a disagreement — '
                 + 'it is a missing measurement, and the two must not be scored the same.' };
  }
  const d = daily.boundaries, w = weekly.boundaries;
  const ov = overlap(d, w);
  if (!ov) return { status: 'UNEVALUABLE', relationship: null, note: 'a range with no width.' };

  let rel, confirms, why;
  if (ov.disjoint) {
    rel = 'DISJOINT'; confirms = false;
    why = 'the daily range sits entirely outside the weekly one. Price has moved to a level the '
        + 'weekly structure does not contain — the weekly range is stale, or the daily one is a '
        + 'breakout in progress.';
  } else if (ov.aInB >= 0.9 && ov.widthRatio <= 0.6) {
    rel = 'NESTED'; confirms = true;
    why = 'the daily range lies inside a materially wider weekly one. This is containment, not '
        + 'agreement: the weekly edges are the ones that matter, and the daily range is a pause '
        + 'inside them.';
  } else if (ov.aInB >= 0.7 && ov.bInA >= 0.7) {
    rel = 'AGREEING'; confirms = true;
    why = 'both ranges cover most of each other. The two timeframes are describing the same '
        + 'structure, which is the case the specification asks to weight up.';
  } else if (ov.aInB >= 0.4 || ov.bInA >= 0.4) {
    rel = 'PARTIAL'; confirms = false;
    why = 'the ranges share a part of their span but neither contains the other. One of them is '
        + 'shifting.';
  } else {
    rel = 'MARGINAL'; confirms = false;
    why = 'they barely touch.';
  }

  return {
    status: 'MEASURED', relationship: rel, confirms, overlap: ov,
    daily: { lower: d.lower, upper: d.upper }, weekly: { lower: w.lower, upper: w.upper },
    why,
    /* Said explicitly, because a "confidence bump" is how a weighting quietly
       becomes a claim. */
    note: 'this names a geometric relationship between two measured bands. It is not evidence that '
        + 'either range will hold, and no probability is attached to it here.',
  };
}

/**
 * MODULE 3 — the monthly structural range.
 *
 * Monthly bars are the thinnest series this system has: a 10-year pull is 121
 * bars. That is enough to see structure and not enough for a rate, so this
 * returns the band and REFUSES the statistics that the daily detector reports.
 */
function structural(monthlyBars, opts = {}) {
  const detect = opts.detect || require('./range-detect').detect;
  const minBars = num(opts.minBars) ?? 36;
  const maxWidthPct = num(opts.maxWidthPct) ?? 60;
  /* Two, not one: see the note at the acceptance test below. */
  const minRotations = num(opts.minRotations) ?? 2;

  const bars = Array.isArray(monthlyBars) ? monthlyBars
    : (monthlyBars && Array.isArray(monthlyBars.bars) ? monthlyBars.bars : null);
  if (!bars) {
    return { status: 'UNEVALUABLE',
             note: 'structural() takes monthly BARS. It runs the detector itself, over several '
                 + 'windows, because the window is the answer — see below.' };
  }
  if (bars.length < minBars) {
    return { status: 'INSUFFICIENT', bars: bars.length, needed: minBars,
             note: `${bars.length} monthly bars. A structural zone read off fewer than ${minBars} is `
                 + 'three years of history described as a decade.' };
  }

  /* THE LOOKBACK IS NOT A SETTING. IT IS THE FINDING.
     ────────────────────────────────────────────────────────────────────────
     Measured 2026-09-09 on three large caps, the same detector over the same
     monthly bars gives:

       RELIANCE  121 months -> 180.6% wide (not a zone)
                  60 months ->  36.8% (a zone)
                  36 months ->  21.3% (a zone)
       ITC       121 -> 117.3%   60 -> 63.0%   36 -> 31.5%
       HDFCBANK  121 ->  87.5%   60 -> 26.9%   36 -> 40.0%

     So a hand-picked lookback picks the answer, and a reader shown "zone
     1155-1581" cannot tell whether it came from five years or ten. That is a
     hidden knob, and the specification's closing rule is about exactly this.

     It is removed by SEARCHING: the widest window that still produces a band
     tighter than `maxWidthPct` is the structural zone, and the window is
     reported with it. "No window produced one" is a real and common answer for
     a stock that has trended for a decade. */
  const windows = [...new Set(opts.windows || [bars.length, 120, 96, 72, 60, 48, 36])]
    .filter((w) => w >= minBars && w <= bars.length)
    .sort((a, b) => b - a);
  const tried = [];
  let found = null;

  for (const w of windows) {
    const d = detect(bars, { lookback: w });
    if (!d.ok) { tried.push({ months: w, status: d.status }); continue; }
    const wp = d.boundaries.widthPct;
    /* WIDTH ALONE IS NOT ENOUGH, and the test caught it: a steady trend cut to a
       short enough window always produces a narrow band. A 120-bar series rising
       8 a bar gives a 37%-wide band over its last 36 — under any width limit, and
       not a zone. Price passed through those levels once.

       The discriminator already exists one file down: `range-detect` flags a band
       whose closes keep landing outside it as "this may be a trend being described
       as a range". Reusing it beats inventing a second threshold — and a zone
       price never rotated inside is not a zone either. */
    /* ROTATION IS THE DISCRIMINATOR, and the count has to be TWO.
       Measured while writing this: a 120-bar series rising 8 a bar, cut to its
       last 36, gives a 27.2%-wide band with NO trend caveat and exactly ONE full
       traversal. One traversal is what a trend does — low edge to high edge,
       once, never returning. A range is where price comes BACK.

       The trend caveat is kept as an additional reject but not relied on: on the
       same synthetic it fired at 120, 72, 60 and 48 months and NOT at 96 or 36,
       which is not a property to build on. */
    const trendy = (d.caveats || []).some((c) => /trend being described as a range/.test(c));
    const rotations = (d.rotations && d.rotations.full) || 0;
    const accepted = wp !== null && wp <= maxWidthPct && !trendy && rotations >= minRotations;
    tried.push({ months: w, widthPct: wp, trendCaveat: trendy, fullRotations: rotations, accepted });
    if (found === null && accepted) found = { window: w, range: d };
  }

  if (!found) {
    const widest = tried.find((t) => t.widthPct != null) || {};
    return {
      status: 'NOT_A_ZONE', bars: bars.length, maxWidthPct, tried,
      widestBand: widest.widthPct == null ? null : { months: widest.months, widthPct: widest.widthPct },
      note: `no window from ${windows[windows.length - 1]} to ${windows[0]} months produced a band `
          + `that was tighter than ${maxWidthPct}%, free of the trend caveat, AND traversed at least `
          + `${minRotations} times. One traversal is a trend; a range is where price comes back. `
          + 'That is what a decade of trend looks like when a range is asked for, and it is the '
          + 'answer rather than a failure.',
    };
  }

  const b = found.range.boundaries;
  return {
    status: 'MEASURED', bars: bars.length,
    /* The window travels with the zone. Without it the number is unreadable. */
    windowMonths: found.window,
    windowsTried: tried,
    zone: { lower: b.lower, upper: b.upper, midpoint: b.midpoint, widthPct: b.widthPct },
    touches: { lower: found.range.edges.lowerTouches, upper: found.range.edges.upperTouches },
    strengthWithheld: 'edge strength is not scored on monthly bars: the minimum touch count that '
                    + 'makes a daily score meaningful is a decade of history here.',
    note: `the widest monthly window that still organises into a band is ${found.window} months. `
        + 'A structural zone is where price has repeatedly settled over years; it says nothing '
        + 'about the next month.',
  };
}

/**
 * MODULE 4 — nested ranges.
 *
 * Walks the timeframes from widest to narrowest and reports, for each adjacent
 * pair, whether the narrower one sits inside the wider. A chain of three or more
 * is the structure the spec's hierarchy (module 5) is naming.
 */
function nest(rangesByTf, order = ['1mo', '1wk', '1d', '1h', '30m', '15m', '5m']) {
  const present = order.filter((k) => rangesByTf[k] && rangesByTf[k].ok);
  if (present.length < 2) {
    return { status: 'UNEVALUABLE', levels: present.length,
             note: 'nesting needs at least two timeframes with a detected range.' };
  }
  const links = [];
  for (let i = 0; i < present.length - 1; i++) {
    const outer = rangesByTf[present[i]].boundaries;
    const inner = rangesByTf[present[i + 1]].boundaries;
    const ov = overlap(inner, outer);
    links.push({
      outer: present[i], inner: present[i + 1],
      outerBand: { lower: outer.lower, upper: outer.upper },
      innerBand: { lower: inner.lower, upper: inner.upper },
      overlap: ov,
      nested: !!ov && ov.aInB >= 0.85,
      /* An inner range WIDER than its outer is not a nesting failure — it is a
         sign the two were measured over spans that do not correspond, and saying
         so is more useful than reporting `nested: false`. */
      inverted: !!ov && ov.widthRatio > 1.1,
    });
  }
  let depth = 0;
  for (const l of links) { if (l.nested) depth++; else break; }

  return {
    status: 'MEASURED', levels: present.length, chain: present, links, depth,
    deepestNest: depth ? `${present[0]} → ${present[depth]}` : null,
    note: depth >= 2
      ? `${depth} levels of containment. The outermost band is the one a break has to clear; the `
      + 'inner ones are pauses inside it.'
      : 'no chain of containment. The timeframes are describing different structures, which is '
      + 'itself a finding — it usually means one of them is mid-transition.',
  };
}

module.exports = { GAP_ATR, num, round, atrAt, gaps, overlap, confirm, structural, nest };
