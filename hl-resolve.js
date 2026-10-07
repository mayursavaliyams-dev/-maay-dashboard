'use strict';
/**
 * hl-resolve — ONE answer to "what were this leg's high and low, and how much
 * should I trust it?"
 *
 * WHY THIS EXISTS
 *
 * Before this module there were six paths that could set or state an option
 * leg's high/low, and a reader had no way to tell which one had answered:
 *
 *   1. `_updateOptHL`          live poll, gated by hl-verify next-tick confirmation
 *   2. `_restoreOptCandles`    boot rebuild from data/opt-candles (widens, seeds verifier)
 *   3. `_restoreFromRedis`     boot restore from Redis  (BLIND SET — see below)
 *   4. `_backfillOptHLFromDhan` on-demand 1-minute-candle reconcile, one strike at a time
 *   5. `data/opthl/<date>.json` end-of-day snapshot — four fields, NO tier
 *   6. the warehouse L2 rebuild, from the mirrored candles
 *
 * Every one of them wrote into the SAME record shape, and that shape has no
 * field saying where the number came from. So a leg reconciled against exchange
 * candles and a leg that was sampled once at 09:16 and never confirmed were
 * byte-identical to every reader — the page, the Buy Low entry zone, the sell
 * ladder, the audit.
 *
 * `hl-verify.js` COND-2 already requires the opposite: "two honesty tiers, never
 * merged... the UI badge MUST say WHICH tier." The record threw the tier away,
 * so the requirement could not be met by anybody downstream.
 *
 * This module does not fetch anything and does not decide policy. It takes the
 * pieces a caller already has and returns one resolved answer WITH its tier, so
 * that "how sure are we" stops being re-derived, differently, at each call site.
 *
 * THREE RULES
 *
 *   null is not zero.       A leg never observed has `low: null`, never 0. A 0
 *                           low reads as "it traded to zero", which on expiry is
 *                           a sentence with real meaning, and it would be a lie.
 *   never narrow.           Two real observations of the same leg are combined by
 *                           taking the LOWER low and the HIGHER high. Neither
 *                           source can see everything; neither is discarded.
 *   impossible is a state.  high < low cannot come from ticks. It is reported as
 *                           IMPOSSIBLE, not silently swapped — 66 such rows exist
 *                           in the archive and they mark half-completed restores.
 */

/* Ordered worst → best. A merge may only ever move UP this list. */
const TIER = {
  NONE: 'NONE',                              // nothing observed
  SAMPLED: 'SAMPLED_UNCONFIRMED',            // a poll saw it; no second look
  FEED: 'FEED_VALIDATED',                    // hl-verify next-tick confirmed
  EXCHANGE: 'EXCHANGE_RECONCILED',           // agreed with a 1-minute exchange candle
};
const RANK = { NONE: 0, SAMPLED_UNCONFIRMED: 1, FEED_VALIDATED: 2, EXCHANGE_RECONCILED: 3 };

/* The one thing every reader of this codebase has got wrong at least once. */
const num = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const TIER_NOTE = {
  NONE: 'nothing was observed for this leg — this is not a low of zero',
  SAMPLED_UNCONFIRMED:
    'seen by a single poll and never confirmed. The tracker samples; it cannot see between its '
    + 'own samples, which is why expiry-day lows are missed (docs/130)',
  FEED_VALIDATED:
    'confirmed by a second tick. Good against feed glitches, still blind between polls',
  EXCHANGE_RECONCILED:
    'agreed with a 1-minute exchange candle — the only tier that has seen inside a minute',
};

/**
 * Resolve one leg.
 *
 * @param {object}  opts
 * @param {object}  opts.record     the `_optHL` record, or a row from data/opthl
 * @param {object}  [opts.verified] hl-verify's own record for the key, if held
 * @param {object}  [opts.candle]   {high, low} re-derived from data/opt-candles
 * @param {string}  [opts.day]      IST date the caller is asking about
 * @returns {{high:number|null, low:number|null, highAt:number|null, lowAt:number|null,
 *            tier:string, sources:string[], usable:boolean, why:string, note:string,
 *            stale:boolean}}
 */
function resolve({ record = null, verified = null, candle = null, day = null } = {}) {
  const parts = [];

  /* The persisted archive keeps no tier, so a bare record can claim no more than
     SAMPLED unless something else corroborates it. That is a downgrade from what
     the old readers assumed, and it is the honest reading: the field is absent. */
  if (record && (num(record.high) !== null || num(record.low) !== null)) {
    const fromCandles = record.restoredFromCandles === true || record.lowFrom === 'candles'
      || record.highFrom === 'candles';
    parts.push({
      src: fromCandles ? 'candles-restore' : 'tracker',
      /* NOT EXCHANGE. Corrected 2026-09-14: data/opt-candles is built by
         `_recordOptCandle` from the SAME polled LTP as the tracker, and it ran
         before the verifier, so it carried prints the verifier rejects — 57 legs
         archived with a 5.00 spike as their day low. Self-built candles are
         sampled data with no second look. Only a verifier confirmation against an
         exchange candle (`verified.tier`) earns EXCHANGE_RECONCILED. */
      tier: fromCandles ? TIER.SAMPLED : (record.tier && RANK[record.tier] ? record.tier : TIER.SAMPLED),
      high: num(record.high), low: num(record.low),
      highAt: num(record.highAt), lowAt: num(record.lowAt),
    });
  }
  if (verified && (num(verified.high) !== null || num(verified.low) !== null)) {
    parts.push({
      src: 'hl-verify',
      tier: verified.tier && RANK[verified.tier] ? verified.tier : TIER.FEED,
      high: num(verified.high), low: num(verified.low),
      highAt: num(verified.highAt), lowAt: num(verified.lowAt),
    });
  }
  if (candle && (num(candle.high) !== null || num(candle.low) !== null)) {
    parts.push({
      src: 'opt-candles',
      tier: TIER.SAMPLED,   // self-built from polls — see the note above, not an exchange record
      high: num(candle.high), low: num(candle.low),
      highAt: num(candle.highAt), lowAt: num(candle.lowAt),
    });
  }

  if (!parts.length) {
    return {
      high: null, low: null, highAt: null, lowAt: null,
      tier: TIER.NONE, sources: [], usable: false,
      why: 'no source held a high or a low for this leg',
      note: TIER_NOTE.NONE, stale: false,
    };
  }

  /* NEVER NARROW. Each source saw part of the day; the union is what the leg did. */
  let high = null, low = null, highAt = null, lowAt = null;
  let tier = TIER.NONE;
  for (const p of parts) {
    if (p.high !== null && (high === null || p.high > high)) { high = p.high; highAt = p.highAt; }
    if (p.low !== null && (low === null || p.low < low)) { low = p.low; lowAt = p.lowAt; }
    if (RANK[p.tier] > RANK[tier]) tier = p.tier;
  }

  /* A tier is a claim about the WEAKEST side of the answer. If the high came from
     an exchange candle and the low only from an unconfirmed poll, the pair is not
     exchange-reconciled — and the low is the number the Buy Low page is built on. */
  const sideTier = (val, pick) => {
    let t = TIER.NONE;
    for (const p of parts) if (pick(p) !== null && pick(p) === val && RANK[p.tier] > RANK[t]) t = p.tier;
    return t;
  };
  const hTier = high === null ? TIER.NONE : sideTier(high, (p) => p.high);
  const lTier = low === null ? TIER.NONE : sideTier(low, (p) => p.low);
  tier = RANK[hTier] <= RANK[lTier] ? hTier : lTier;

  const sources = [...new Set(parts.map((p) => p.src))];

  /* Impossible is its own outcome, never a quiet swap. Swapping would produce a
     plausible-looking range out of a record we KNOW is half-written. */
  if (high !== null && low !== null && high < low) {
    return {
      high, low, highAt, lowAt, tier: 'IMPOSSIBLE', sources, usable: false,
      why: `high ${high} is below low ${low}, which ticks cannot produce`,
      note: 'this is what a half-completed restore looks like (server.js:1157). The record is not '
        + 'repaired here, because a swapped pair would look trustworthy and is not',
      stale: false,
    };
  }

  /* One side missing is not a range. Everything the page computes — distance
     above the low, the entry zone, the sell ladder — needs both. */
  const halfOnly = high === null || low === null;

  return {
    high, low, highAt, lowAt, tier, sources,
    usable: !halfOnly && RANK[tier] >= RANK[TIER.SAMPLED],
    why: halfOnly
      ? `only the ${high === null ? 'low' : 'high'} was ever observed — not a range`
      : `low from ${lTier}, high from ${hTier}; reported as the weaker of the two`,
    note: TIER_NOTE[tier] || '',
    stale: !!(day && record && record.date && record.date !== day),
  };
}

/** Human sentence for a badge. Never says a tier it was not given. */
function describe(r) {
  if (!r) return 'not resolved';
  if (r.tier === 'IMPOSSIBLE') return 'IMPOSSIBLE — ' + r.why;
  if (r.tier === TIER.NONE) return 'NOT OBSERVED — ' + r.note;
  return `${r.tier} — ${r.note}`;
}

module.exports = { resolve, describe, TIER, RANK, TIER_NOTE, num };
