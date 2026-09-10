'use strict';
/**
 * range-bars — the data floor for the Range Intelligence Engine.
 *
 * THE SPEC'S OWN PRIORITY ORDER PUTS THIS FIRST
 *
 *     DATA QUALITY > RANGE ACCURACY > OUT-OF-SAMPLE VALIDATION >
 *     FALSE SIGNAL REDUCTION > RISK MANAGEMENT > TRADE OPPORTUNITY
 *
 * So nothing above this file is worth writing until this one refuses to hand out
 * bars it cannot vouch for. A range drawn on 40 sessions of a 10-year stock is
 * not a structural range; a range drawn across an unadjusted 1:5 split is not a
 * range at all.
 *
 * WHAT IS ACTUALLY AVAILABLE — MEASURED 2026-09-09 on RELIANCE.NS, not assumed
 *
 *   interval   usable window     bars      what the spec calls it
 *   5m         59 days           3,225     intraday
 *   15m        59 days           1,075     intraday
 *   30m        59 days             559     intraday
 *   1h         700 days          3,351     intraday
 *   1d         3,650 days        2,473     daily        (10 years)
 *   1wk        3,650 days          523     weekly
 *   1mo        3,650 days          121     monthly
 *
 * All seven timeframes of module 1 are reachable. Asking for a WIDER window than
 * the cap does not truncate — Yahoo refuses the whole request, which is why the
 * caps below are enforced here rather than hoped for.
 *
 * Until today this repository had used exactly one of `yahoo-finance2`'s thirteen
 * intervals: `'1d'`.
 *
 * WHAT THIS FILE WILL NOT DO
 *
 * Return bars without saying how deep they are, silently drop a corporate action,
 * or hand back a short series that looks like a long one. Every response carries
 * `quality`, and a caller that ignores it gets a series it was warned about.
 */

const path = require('path');

/* Measured caps. Exceeding one is not a slow request — it is a refused one. */
const TIMEFRAMES = Object.freeze({
  '5m':  { interval: '5m',  maxDays: 59,   label: '5 minute',  tier: 'intraday' },
  '15m': { interval: '15m', maxDays: 59,   label: '15 minute', tier: 'intraday' },
  '30m': { interval: '30m', maxDays: 59,   label: '30 minute', tier: 'intraday' },
  '1h':  { interval: '1h',  maxDays: 700,  label: '1 hour',    tier: 'intraday' },
  '1d':  { interval: '1d',  maxDays: 3650, label: 'daily',     tier: 'daily' },
  '1wk': { interval: '1wk', maxDays: 3650, label: 'weekly',    tier: 'weekly' },
  '1mo': { interval: '1mo', maxDays: 3650, label: 'monthly',   tier: 'monthly' },
});
const TF_KEYS = Object.freeze(Object.keys(TIMEFRAMES));

/* Below this a timeframe cannot support a range CLAIM. It can still be shown —
   the count travels with it — but `sufficient` is false and every module that
   consumes it must say so rather than compute a confident number from twelve
   bars. Not tuned: it is the point below which a "range" is a handful of candles
   and a straight line through them. */
const MIN_BARS = Object.freeze({ '5m': 200, '15m': 200, '30m': 150, '1h': 150,
                                 '1d': 120, '1wk': 52, '1mo': 24 });

const DAY = 86400000;

const num = (v) => {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/* ── data quality ────────────────────────────────────────────────────────────
 *
 * Four things can make a bar series unusable, and each is a different problem
 * with a different fix, so each is reported separately rather than rolled into
 * one score. */

/**
 * A corporate action shows up as a one-bar move no market makes. `stock-technicals`
 * already uses a 25% threshold for the same purpose; this reports EVERY break
 * rather than the first, because a series with three splits in it is a different
 * object from one with a single old split near the start.
 */
function discontinuities(bars, pct = 25) {
  const out = [];
  for (let i = 1; i < bars.length; i++) {
    const a = num(bars[i - 1].close), b = num(bars[i].close);
    if (a === null || b === null || a === 0) continue;
    const move = ((b - a) / a) * 100;
    if (Math.abs(move) >= pct) {
      out.push({ at: bars[i].date, from: a, to: b, movePct: Math.round(move * 10) / 10 });
    }
  }
  return out;
}

/**
 * Calendar gaps. A daily series missing a fortnight is not a daily series with
 * fewer bars — something was not fetched, and a range built over the hole will
 * count touches that never happened.
 */
function calendarGaps(bars, tfKey) {
  if (bars.length < 3) return [];
  /* Expected spacing, generously: a weekend and a holiday run are normal. */
  const maxGapDays = { '5m': 4, '15m': 4, '30m': 4, '1h': 5, '1d': 6, '1wk': 21, '1mo': 70 }[tfKey] || 6;
  const out = [];
  for (let i = 1; i < bars.length; i++) {
    const a = new Date(bars[i - 1].date).getTime();
    const b = new Date(bars[i].date).getTime();
    const days = (b - a) / DAY;
    if (days > maxGapDays) out.push({ from: bars[i - 1].date, to: bars[i].date, days: Math.round(days) });
  }
  return out;
}

function assessQuality(bars, tfKey, askedDays) {
  const n = bars.length;
  const need = MIN_BARS[tfKey] || 100;
  const breaks = discontinuities(bars);
  const gaps = calendarGaps(bars, tfKey);
  const noVolume = bars.filter((b) => num(b.volume) === null || num(b.volume) === 0).length;
  const badOhlc = bars.filter((b) => {
    const o = num(b.open), h = num(b.high), l = num(b.low), c = num(b.close);
    if (o === null || h === null || l === null || c === null) return true;
    return h < l || h < o || h < c || l > o || l > c;
  }).length;

  const problems = [];
  if (n < need) problems.push(`${n} bars, under the ${need} this timeframe needs to support a range claim`);
  if (breaks.length) problems.push(`${breaks.length} price discontinuit${breaks.length === 1 ? 'y' : 'ies'} of 25% or more — a split or bonus the series may not be adjusted for`);
  if (gaps.length) problems.push(`${gaps.length} calendar gap(s) longer than a normal holiday run`);
  if (badOhlc) problems.push(`${badOhlc} bar(s) with impossible OHLC (high below low, or close outside the bar)`);
  if (noVolume > n * 0.2) problems.push(`${noVolume} of ${n} bars carry no volume — volume-based modules cannot run on this`);

  return {
    bars: n, needed: need, sufficient: n >= need && badOhlc === 0,
    askedDays,
    firstBar: n ? bars[0].date : null,
    lastBar: n ? bars[n - 1].date : null,
    spanDays: n > 1 ? Math.round((new Date(bars[n - 1].date) - new Date(bars[0].date)) / DAY) : 0,
    discontinuities: breaks,
    calendarGaps: gaps.slice(0, 5),
    calendarGapCount: gaps.length,
    barsWithoutVolume: noVolume,
    impossibleBars: badOhlc,
    problems,
    /* A caller that reads only this field still cannot mistake a thin series for
       a deep one. */
    verdict: badOhlc ? 'UNUSABLE' : (!problems.length ? 'CLEAN'
      : (n >= need ? 'USABLE_WITH_CAVEATS' : 'INSUFFICIENT')),
  };
}

/* ── fetching ────────────────────────────────────────────────────────────────*/

function normalise(quotes) {
  const out = [];
  for (const q of quotes || []) {
    const o = num(q.open), h = num(q.high), l = num(q.low), c = num(q.close);
    /* A bar missing a price is dropped, and the drop is counted by the quality
       pass as a shorter series — never patched with the previous close, which
       would invent a doji that the market did not print. */
    if (o === null || h === null || l === null || c === null) continue;
    out.push({ date: new Date(q.date).toISOString(), open: o, high: h, low: l, close: c,
               volume: num(q.volume), adjclose: num(q.adjclose) });
  }
  return out;
}

/**
 * One timeframe for one symbol.
 *
 * `deps.chart` is injectable so every branch — including the refusals — is
 * testable without a network.
 */
async function fetchTf(symbol, tfKey, opts = {}) {
  const tf = TIMEFRAMES[tfKey];
  if (!tf) return { ok: false, tf: tfKey, status: 'UNKNOWN_TIMEFRAME', bars: [],
                    error: `${tfKey} is not one of ${TF_KEYS.join(', ')}` };

  const askedDays = Math.min(num(opts.days) ?? tf.maxDays, tf.maxDays);
  const cappedFrom = num(opts.days) !== null && num(opts.days) > tf.maxDays;

  const chart = opts.chart || (async (sym, o) => {
    const YahooFinance = require('yahoo-finance2').default;
    const yf = new YahooFinance({ suppressNotices: ['yahooSurvey'] });
    return yf.chart(sym, o, { validateResult: false });
  });

  const suffix = opts.suffix || '.NS';
  let raw;
  try {
    raw = await chart(`${symbol}${suffix}`, {
      period1: new Date(Date.now() - askedDays * DAY),
      /* period2 is sent explicitly. Omitting it made every intraday request fail
         outright — "5m data not available for startTime=…" — rather than return
         a shorter series. Measured 2026-09-09. */
      period2: new Date(),
      interval: tf.interval,
    });
  } catch (e) {
    return { ok: false, tf: tfKey, status: 'FETCH_FAILED', bars: [],
             error: String(e.message || e).slice(0, 200),
             note: 'no bars were obtained. That is NOT an empty range — nothing was looked at.' };
  }

  const bars = normalise(raw && raw.quotes);
  const quality = assessQuality(bars, tfKey, askedDays);
  return {
    ok: true, tf: tfKey, label: tf.label, tier: tf.tier, interval: tf.interval,
    symbol, bars, quality,
    cappedToMaxDays: cappedFrom ? tf.maxDays : null,
    note: cappedFrom
      ? `asked for more than ${tf.maxDays} days; ${tfKey} is capped there. Asking wider does not `
      + 'return a shorter series — the whole request is refused, so the cap is applied here.'
      : null,
  };
}

/**
 * Every timeframe the spec's module 1 asks for, in one call.
 *
 * Sequential on purpose: seven parallel requests to one vendor for one symbol is
 * how a research tool gets rate-limited into looking broken.
 */
async function fetchAll(symbol, opts = {}) {
  const want = Array.isArray(opts.timeframes) && opts.timeframes.length
    ? opts.timeframes.filter((k) => TIMEFRAMES[k]) : TF_KEYS;
  const out = {};
  for (const k of want) out[k] = await fetchTf(symbol, k, opts);

  const usable = want.filter((k) => out[k].ok && out[k].quality.sufficient);
  const clean = want.filter((k) => out[k].ok && out[k].quality.verdict === 'CLEAN');
  return {
    symbol, timeframes: out,
    summary: {
      asked: want.length, fetched: want.filter((k) => out[k].ok).length,
      usable: usable.length, clean: clean.length,
      usableList: usable,
      /* Named because a module that needs weekly cannot substitute daily, and a
         reader should see which one is missing rather than a count. */
      unusableList: want.filter((k) => !usable.includes(k)),
    },
    note: 'a timeframe that is not `usable` has too few bars, or bars that cannot be right. '
        + 'Modules that depend on it must report UNAVAILABLE rather than compute from what is there.',
  };
}

module.exports = { TIMEFRAMES, TF_KEYS, MIN_BARS, num, normalise,
                   discontinuities, calendarGaps, assessQuality, fetchTf, fetchAll };
