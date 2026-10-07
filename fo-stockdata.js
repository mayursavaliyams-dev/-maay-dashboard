'use strict';
/**
 * fo-stockdata — the per-stock facts that turn three of the design's gates from
 * "cannot evaluate" into "evaluated".
 *
 * WHAT CHANGED
 *
 * `docs/117` §1 recorded that lane 9 could confirm nothing for a single stock,
 * because this repository carries an INDEX option chain only. That was true of
 * DERIVATIVES and it is still true. It was not true of PRICE and VOLUME: the repo
 * already reaches Yahoo Finance for arbitrary NSE equities (`stock-analyst.js`,
 * `/api/watchlists/quotes`), and price, % change, volume and average volume all
 * come back for any F&O name.
 *
 * That closes three of the design's own gates, and they are exactly the three
 * that matter for catching a big DOWN move rather than arriving after it:
 *
 *   already-priced   "stock has already moved X% and there is no new
 *                     incremental information — do not chase"
 *   contradiction    "strong headline but the stock moves the other way —
 *                     trap / positioning / expectations"
 *   confirmation     "price-volume-OI alignment before any call/put stance"
 *
 * WHAT IT STILL CANNOT DO, SAID ONCE HERE SO IT IS NOT RE-DISCOVERED
 *
 * The design asks for price-volume-**OI** alignment. There is no per-stock
 * futures or options data in this repository, so the strongest verdict this file
 * will emit is `PRICE_VOLUME_ONLY` — never `CONFIRMED`. Naming it after what was
 * actually measured is the whole point; a verdict called CONFIRMED that was
 * computed from two of three inputs is a lie with a timestamp on it.
 *
 * ONE DELIBERATE REFUSAL
 *
 * `stock-analyst.js:519` reads `Number(r.regularMarketChangePercent) || 0`. A
 * stock with no quote therefore reports as **flat**, and "flat" is the single
 * most dangerous value here: the already-priced gate would read it as "has not
 * moved yet" and wave through a catalyst that is hours old. So this file does not
 * use that path. `num()` below keeps null as null, and every gate returns
 * UNEVALUABLE rather than a verdict computed from a fabricated zero.
 */

const DEFAULT_TTL_MS = 60 * 1000;

/* null stays null. Number(null) === 0, Number('') === 0, and Number.isFinite(0)
   is true — which is how a missing price becomes a confident zero. */
const num = (v) => {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/* ── index transmission ──────────────────────────────────────────────────────
 *
 * A single-stock catalyst is not directly tradeable here — this bot trades index
 * options. So the only question that matters for a trade is how much of the
 * stock's move reaches the index, which is the same "credible transmission
 * channel" the design demands of task 7, applied one level down.
 *
 * The weights come from `agents-engine.js` INDEX_WEIGHT. They are hand-written,
 * undated, and not traced to an NSE index factsheet, so they are graded
 * [ESTIMATED] and never [VERIFIED].
 *
 * `agents-engine.js:85` returns **0.5 for any symbol not in the table**. That
 * default is invented: an unknown small-cap is not 0.5% of NIFTY, and a fabricated
 * weight produces a fabricated index impact that looks computed. Here an unknown
 * symbol yields `null` and the transmission is UNKNOWN.
 */
function indexTransmission(symbol, changePct, deps = {}) {
  const table = deps.weights || require('./agents-engine').INDEX_WEIGHT || {};
  const w = table[String(symbol || '').replace('&', '_')];
  const pct = num(changePct);

  if (!w) {
    return { status: 'UNKNOWN', weights: null, impactPct: null,
             reason: `${symbol} is not in the index-weight table. agents-engine defaults an unknown `
                   + 'symbol to 0.5%, which is an invented number; this returns UNKNOWN instead.',
             grade: 'UNKNOWN' };
  }
  if (pct === null) {
    return { status: 'UNEVALUABLE', weights: w, impactPct: null,
             reason: 'no % change for the stock, so no impact can be computed — not zero impact',
             grade: 'UNKNOWN' };
  }

  const impactPct = {};
  for (const idx of ['NIFTY', 'SENSEX', 'BANKNIFTY']) {
    const wi = num(w[idx]);
    impactPct[idx] = wi === null ? null : Math.round(pct * (wi / 100) * 1000) / 1000;
  }
  return {
    status: 'ESTIMATED', weights: w, impactPct,
    reason: `${symbol} at ${pct}% moves NIFTY by about ${impactPct.NIFTY}% on a static-weight `
          + 'arithmetic, ignoring correlation, sector spillover and the rest of the index',
    grade: 'ESTIMATED',
  };
}

/* ── the quote ───────────────────────────────────────────────────────────────
 *
 * `deps.yf` is injectable, so every branch below — including the ones that
 * matter most, the failures — is testable without a network call. */
function shape(q) {
  const price = num(q.regularMarketPrice);
  const changePct = num(q.regularMarketChangePercent);
  const volume = num(q.regularMarketVolume);
  /* 10-day average preferred; it reacts to a changed regime, where the 3-month
     average would still be describing a market that is gone. */
  const avgVolume = num(q.averageDailyVolume10Day) ?? num(q.averageDailyVolume3Month);
  return {
    symbol: String(q.symbol || '').replace(/\.(NS|BO)$/, ''),
    yahooSymbol: q.symbol || null,
    price, changePct, volume, avgVolume,
    volumeRatio: (volume === null || avgVolume === null || avgVolume === 0)
      ? null : Math.round((volume / avgVolume) * 100) / 100,
    prevClose: num(q.regularMarketPreviousClose),
    /* REGULAR / PRE / POST / POSTPOST / CLOSED. A % change from a closed session
       is yesterday's fact, and a gate that does not know the difference will read
       a stale move as a live one. */
    marketState: q.marketState || null,
    at: new Date().toISOString(),
  };
}

async function quotes(symbols, deps = {}) {
  const wanted = [...new Set((symbols || []).map((s) => String(s || '').trim().toUpperCase()).filter(Boolean))];
  const out = new Map();
  const missing = [];
  if (!wanted.length) return { quotes: out, missing, error: null };

  const cache = deps.cache instanceof Map ? deps.cache : null;
  const now = typeof deps.now === 'function' ? deps.now() : Date.now();
  const ttl = deps.ttlMs || DEFAULT_TTL_MS;

  const ask = [];
  for (const s of wanted) {
    const hit = cache ? cache.get(s) : null;
    if (hit && now - hit.at < ttl) out.set(s, { ...hit.q, cached: true });
    else ask.push(s);
  }
  if (!ask.length) return { quotes: out, missing, error: null };

  let yf = deps.yf;
  if (!yf) {
    try {
      const YahooFinance = require('yahoo-finance2').default;
      yf = new YahooFinance({ suppressNotices: ['yahooSurvey'] });
    } catch (e) {
      /* No quote source is not "no move". Every gate downstream returns
         UNEVALUABLE, which is a different claim from a passing gate. */
      return { quotes: out, missing: ask, error: `yahoo-finance2 unavailable: ${e.message}` };
    }
  }

  const pull = async (suffix, list) => {
    if (!list.length) return [];
    const rows = await yf.quote(list.map((s) => s + suffix), undefined, { validateResult: false });
    return Array.isArray(rows) ? rows : [rows];
  };

  let err = null;
  try {
    const rows = await pull('.NS', ask);
    for (const r of rows) {
      if (!r || !r.symbol) continue;
      const q = shape(r);
      /* A row with no price is not a quote. Recording it would let a gate read
         `price === null` as a value it had measured. */
      if (q.price === null) continue;
      out.set(q.symbol, { ...q, cached: false });
      if (cache) cache.set(q.symbol, { at: now, q });
    }
    /* BSE-only names — the repo has hit this before (the .BO retry in
       server.js:8022 exists for the same reason). */
    const stillMissing = ask.filter((s) => !out.has(s));
    if (stillMissing.length) {
      const bo = await pull('.BO', stillMissing);
      for (const r of bo) {
        if (!r || !r.symbol) continue;
        const q = shape(r);
        if (q.price === null) continue;
        out.set(q.symbol, { ...q, cached: false });
        if (cache) cache.set(q.symbol, { at: now, q });
      }
    }
  } catch (e) {
    err = e.message;
  }

  for (const s of wanted) if (!out.has(s)) missing.push(s);
  return { quotes: out, missing, error: err };
}

/* ── the three gates ─────────────────────────────────────────────────────────
 *
 * Each returns a status, never a boolean. A boolean forces a caller to decide
 * what `false` means, and "did not pass" and "could not be evaluated" are
 * different facts that a boolean merges. */

const DEFAULTS = Object.freeze({
  /* How much of a move counts as "already priced". Until 2026-09-15 this was 3,
     a judgement made because the design gave no number. The owner's master
     prompt (docs/158, "MOVE ALREADY HAPPENED?") now states one: "approximately
     4–6% or more before our alert" → MOVE MOSTLY CAPTURED / WAIT. The lower
     bound is taken — refusing to chase from 4% is the conservative side of the
     rule. Still NOT measured — no test has produced a false-positive rate for
     this threshold; the number's source changed, not its evidence grade. */
  alreadyPricedPct: 4,
  /* How far the wrong way before a headline and a tape are in open conflict. */
  contradictionPct: 1,
  /* Volume that says the tape noticed. 1.5x the 10-day average. */
  volumeSurge: 1.5,
});

const dirSign = (d) => (d === 'NEGATIVE' ? -1 : d === 'POSITIVE' ? 1 : 0);

/**
 * The design's already-priced gate:
 * *"stock has already moved X% and there is no new incremental information —
 * do not chase."*
 *
 * This is the gate that decides whether a big DOWN move is still catchable or
 * already over, so it is the one that most needs to refuse to guess.
 */
function alreadyPriced(quote, direction, opts = {}) {
  const lim = num(opts.alreadyPricedPct) ?? DEFAULTS.alreadyPricedPct;
  const sign = dirSign(direction);
  const pct = quote ? num(quote.changePct) : null;

  if (!quote || pct === null) {
    return { status: 'UNEVALUABLE', movedPct: null, threshold: lim,
             reason: 'no % change for this stock. That is "not measured" — NOT "has not moved yet", '
                   + 'which is the reading that would wave a stale catalyst through.' };
  }
  if (sign === 0) {
    return { status: 'UNEVALUABLE', movedPct: pct, threshold: lim,
             reason: `the catalyst direction is ${direction || 'unstated'}, so there is no direction `
                   + 'to compare the move against' };
  }
  const inDir = pct * sign;   // positive = the stock has moved WITH the catalyst
  if (inDir >= lim) {
    return { status: 'PRICED', movedPct: pct, movedWithCatalystPct: Math.round(inDir * 100) / 100,
             threshold: lim, marketState: quote.marketState || null,
             reason: `the stock has already moved ${Math.round(inDir * 100) / 100}% in the catalyst's `
                   + `direction, past the ${lim}% line. The design says do not chase this without new `
                   + 'incremental information.' };
  }
  return { status: 'FRESH', movedPct: pct, movedWithCatalystPct: Math.round(inDir * 100) / 100,
           threshold: lim, marketState: quote.marketState || null,
           reason: `the stock has moved ${Math.round(inDir * 100) / 100}% in the catalyst's direction, `
                 + `inside the ${lim}% line` };
}

/**
 * The design's contradiction check:
 * *"strong headline but the stock moves the opposite way — trap / positioning /
 * expectations."*
 *
 * A CONTRADICTED result is not a weaker signal. It is a different event, and the
 * design treats it as a reason to stand down rather than as a discount.
 */
function contradiction(quote, direction, opts = {}) {
  const lim = num(opts.contradictionPct) ?? DEFAULTS.contradictionPct;
  const sign = dirSign(direction);
  const pct = quote ? num(quote.changePct) : null;

  if (!quote || pct === null || sign === 0) {
    return { status: 'UNEVALUABLE', movedPct: pct, threshold: lim,
             reason: 'no % change, or no stated catalyst direction, so headline and tape cannot be compared' };
  }
  const against = pct * sign * -1;   // positive = moving AGAINST the catalyst
  if (against >= lim) {
    return { status: 'CONTRADICTED', movedPct: pct, againstPct: Math.round(against * 100) / 100, threshold: lim,
             reason: `the headline reads ${direction} and the stock is ${Math.round(against * 100) / 100}% `
                   + 'the other way. The design calls this a trap, positioning, or an expectation already '
                   + 'held — not a weaker version of the same signal.' };
  }
  /* The threshold applies to BOTH sides. An earlier version required `lim` to
     disagree but any move at all to agree, so a stock down 0.1% on a negative
     catalyst reported ALIGNED — calling noise agreement. Caught by this file's
     own test §5. */
  const withIt = pct * sign;
  if (withIt >= lim) {
    return { status: 'ALIGNED', movedPct: pct, withPct: Math.round(withIt * 100) / 100, threshold: lim,
             reason: `the tape is moving with the headline, by ${Math.round(withIt * 100) / 100}%` };
  }
  return { status: 'NEUTRAL', movedPct: pct, threshold: lim,
           reason: `the stock has moved ${Math.round(withIt * 100) / 100}% with the headline, inside `
                 + `the ${lim}% line — not enough either way to agree or disagree` };
}

/**
 * The design's market-confirmation gate:
 * *"call/put stance requires price-volume-OI alignment."*
 *
 * There is no per-stock OI here, so this can never return the design's full
 * confirmation. `PRICE_VOLUME_ONLY` is named after what was measured.
 */
function marketConfirmation(quote, direction, opts = {}) {
  const surge = num(opts.volumeSurge) ?? DEFAULTS.volumeSurge;
  const sign = dirSign(direction);
  const pct = quote ? num(quote.changePct) : null;
  const vr = quote ? num(quote.volumeRatio) : null;

  const missingOi = 'per-stock OI is absent from this repository, so the design\'s price-volume-OI '
                  + 'alignment can never be fully evaluated here';

  if (!quote || pct === null || sign === 0) {
    return { status: 'UNEVALUABLE', priceAligned: null, volumeRatio: vr, missing: ['OI', 'price'],
             reason: `no usable % change or no stated direction. ${missingOi}` };
  }
  const priceAligned = pct * sign > 0;
  if (vr === null) {
    return { status: 'UNEVALUABLE', priceAligned, volumeRatio: null, missing: ['OI', 'volume'],
             reason: `price ${priceAligned ? 'agrees' : 'disagrees'} with the catalyst, but there is no `
                   + `volume ratio, so participation is unmeasured. ${missingOi}` };
  }
  if (!priceAligned) {
    return { status: 'NOT_CONFIRMED', priceAligned: false, volumeRatio: vr, missing: ['OI'],
             reason: `price is moving against the catalyst. ${missingOi}` };
  }
  if (vr < surge) {
    return { status: 'NOT_CONFIRMED', priceAligned: true, volumeRatio: vr, missing: ['OI'],
             reason: `price agrees but volume is ${vr}x its 10-day average, under the ${surge}x line — `
                   + `a move without participation. ${missingOi}` };
  }
  return { status: 'PRICE_VOLUME_ONLY', priceAligned: true, volumeRatio: vr, missing: ['OI'],
           reason: `price agrees with the catalyst and volume is ${vr}x its 10-day average. This is NOT `
                 + `the design's full confirmation: ${missingOi}.` };
}

/**
 * All three, plus transmission, for one candidate. Returned as one object so a
 * caller cannot obtain the encouraging gate without the discouraging one.
 */
function evaluate(symbol, quote, direction, opts = {}) {
  return {
    symbol,
    quote: quote || null,
    direction: direction || null,
    alreadyPriced: alreadyPriced(quote, direction, opts),
    contradiction: contradiction(quote, direction, opts),
    confirmation: marketConfirmation(quote, direction, opts),
    transmission: indexTransmission(symbol, quote ? quote.changePct : null, opts),
    thresholds: { ...DEFAULTS, ...opts },
    thresholdNote: 'these thresholds are judgements, disclosed rather than buried. No test has '
                 + 'produced a false-positive rate for any of them.',
  };
}

module.exports = {
  DEFAULTS, num, shape, quotes,
  alreadyPriced, contradiction, marketConfirmation, indexTransmission, evaluate,
};
