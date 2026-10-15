'use strict';
/**
 * Pure, offline NIFTY constituent attribution; no forecasts, orders or learning weights.
 *
 * attribute({ startIndex, weightsAsOf, weightsAvailableAt, windowStart, windowEnd, universeComplete, rows })
 * rows: { symbol, member: true|false|null, weightPct, returnPct, windowStart, windowEnd }
 * A measured return must name its OWN start/end, matching the index reference window.
 * Timestamps are epoch milliseconds or ISO datetimes with an explicit timezone.
 * No absent constituent, return or membership is assumed flat. universeComplete is an
 * explicit caller assertion; even then every return and 100% of weight must be present.
 * Stale weights remain labelled approximate; weights from AFTER windowStart are refused.
 * weightsAvailableAt is when the source was actually known, not its older effective date.
 * It is optional for arithmetic but mandatory for a decision-time context snapshot.
 */

const number = (x) => typeof x === 'number' && Number.isFinite(x);
const absent = (x) => x === null || x === undefined;
const EPS = 1e-6;

function timestamp(value) {
  if (Number.isSafeInteger(value) && value >= 0 && value <= 8640000000000000) return value;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return null;
  const year = Number(value.slice(0, 4)), month = Number(value.slice(5, 7)), day = Number(value.slice(8, 10));
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (month < 1 || month > 12 || day < 1 || day > days[month - 1] || Number(value.slice(11, 13)) >= 24) return null;
  const parsed = Date.parse(value);
  return number(parsed) ? parsed : null;
}

function attribute(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return invalid(['input must be an object']);
  const errors = [], rows = [], seen = new Set();
  const start = timestamp(input.windowStart), end = timestamp(input.windowEnd), weights = timestamp(input.weightsAsOf);
  const available = absent(input.weightsAvailableAt) ? null : timestamp(input.weightsAvailableAt);
  if (!number(input.startIndex) || input.startIndex <= 0) errors.push('startIndex must be a finite positive number');
  if (start === null || end === null || end <= start) errors.push('windowStart/windowEnd must be explicit timestamps with end after start');
  if (weights === null) errors.push('weightsAsOf must be an explicit timestamp');
  if (!absent(input.weightsAvailableAt) && available === null) errors.push('weightsAvailableAt must be an explicit timestamp');
  if (weights !== null && start !== null && weights > start) errors.push('weightsAsOf is after windowStart: later weights cannot be backfilled');
  if (!absent(input.universeComplete) && typeof input.universeComplete !== 'boolean') errors.push('universeComplete must be boolean');
  if (!Array.isArray(input.rows)) errors.push('rows must be an array');
  if (errors.length) return invalid(errors);

  let knownWeight = 0, pricedWeight = 0, subtotal = 0;
  for (const raw of input.rows) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { errors.push('row must be an object'); continue; }
    const symbol = typeof raw.symbol === 'string' ? raw.symbol.trim().toUpperCase() : '';
    if (!/^[A-Z0-9][A-Z0-9&.-]*$/.test(symbol)) { errors.push('row symbol is missing or invalid'); continue; }
    if (seen.has(symbol)) { errors.push(`${symbol}: duplicate constituent`); continue; }
    seen.add(symbol);
    if (absent(raw.member)) {
      rows.push({ symbol, member: null, status: 'MISSING', why: 'membership unknown', weightPct: null, returnPct: null, points: null });
      continue;
    }
    if (raw.member !== true && raw.member !== false) { errors.push(`${symbol}: member must be true, false or null`); continue; }
    if (raw.member === false) {
      if (!absent(raw.weightPct) && raw.weightPct !== 0) { errors.push(`${symbol}: a known nonconstituent cannot have index weight`); continue; }
      rows.push({ symbol, member: false, status: 'NONCONSTITUENT', why: 'explicitly not an index member', weightPct: 0, returnPct: null, points: 0 });
      continue;
    }
    if (absent(raw.weightPct)) {
      rows.push({ symbol, member: true, status: 'MISSING', why: 'weight unavailable', weightPct: null, returnPct: null, points: null });
      continue;
    }
    if (!number(raw.weightPct) || raw.weightPct <= 0 || raw.weightPct > 100) { errors.push(`${symbol}: weightPct must be > 0 and <= 100`); continue; }
    knownWeight += raw.weightPct;
    if (absent(raw.returnPct)) {
      rows.push({ symbol, member: true, status: 'MISSING', why: 'same-window stock return unavailable', weightPct: raw.weightPct, returnPct: null, points: null });
      continue;
    }
    if (!number(raw.returnPct) || raw.returnPct < -100) { errors.push(`${symbol}: returnPct must be finite and >= -100`); continue; }
    if (timestamp(raw.windowStart) !== start || timestamp(raw.windowEnd) !== end) { errors.push(`${symbol}: return window does not match index window`); continue; }
    const points = input.startIndex * raw.weightPct * raw.returnPct / 10000;
    if (!number(points)) { errors.push(`${symbol}: calculated contribution is not finite`); continue; }
    pricedWeight += raw.weightPct;
    subtotal += points;
    rows.push({ symbol, member: true, status: 'MEASURED', why: null, weightPct: raw.weightPct, returnPct: raw.returnPct,
      windowStart: new Date(start).toISOString(), windowEnd: new Date(end).toISOString(), points });
  }
  if (knownWeight > 100 + EPS) errors.push('constituent weights exceed 100%');
  if (!number(subtotal)) errors.push('subtotal is not finite');
  if (errors.length) return invalid(errors);
  const missing = rows.filter((r) => r.status === 'MISSING');
  const complete = input.universeComplete === true && Math.abs(pricedWeight - 100) <= EPS && missing.length === 0;
  const measured = rows.filter((r) => r.status === 'MEASURED').length;
  const stale = weights < start;
  return {
    ok: true, status: complete ? 'COMPLETE_APPROXIMATE' : 'PARTIAL_APPROXIMATE', info: 'CONTEXT_ONLY', approximate: true,
    formula: 'startIndex * weightPct * same-window returnPct / 10000',
    startIndex: input.startIndex, windowStart: new Date(start).toISOString(), windowEnd: new Date(end).toISOString(),
    weightsAsOf: new Date(weights).toISOString(), weightsStale: stale, weightsAgeMs: start - weights,
    weightsAvailableAt: available === null ? null : new Date(available).toISOString(),
    approximationWhy: stale ? 'weights predate the price reference; historical weights may have drifted' : 'fixed start weights; divisor and constituent changes are not modelled',
    universeComplete: input.universeComplete === true,
    coverage: { complete, knownWeightPct: knownWeight, pricedWeightPct: pricedWeight,
      unmeasuredWeightPct: Math.max(0, 100 - pricedWeight), measuredConstituents: measured,
      missingSymbols: missing.map((r) => r.symbol), unknownRemainder: input.universeComplete !== true || knownWeight < 100 - EPS },
    knownContributionPoints: measured ? subtotal : null,
    estimatedIndexPoints: complete ? subtotal : null,
    estimatedIndexEnd: complete ? input.startIndex + subtotal : null,
    indexDirection: complete ? (subtotal > 0 ? '+' : subtotal < 0 ? '-' : '0') : null,
    note: complete ? 'Approximate attribution of this completed window; not a prediction.' : 'Known constituents only; missing constituents may offset this subtotal. Net index movement is unavailable.',
    rows,
  };
}

function invalid(errors) {
  return { ok: false, status: 'INVALID', info: 'CONTEXT_ONLY', errors, knownContributionPoints: null, estimatedIndexPoints: null, estimatedIndexEnd: null, indexDirection: null };
}

/** Validate ORIGINAL attribution input against a decision timestamp, then freeze a
 * canonical context result. A result object or `{ok:true}` is not accepted as evidence.
 * The caller remains responsible for establishing source authenticity/availability. */
function validateSnapshot(input, decisionAt) {
  const decision = timestamp(decisionAt);
  if (decision === null) return { ok: false, errors: ['decisionAt must be an explicit timestamp'], snapshot: null };
  const result = attribute(input);
  if (!result.ok) return { ok: false, errors: result.errors, snapshot: null };
  if (result.weightsAvailableAt === null) return { ok: false, errors: ['weightsAvailableAt is required: effective date alone does not prove decision-time availability'], snapshot: null };
  if (timestamp(result.weightsAvailableAt) > decision) return { ok: false, errors: ['weights source became available after the decision'], snapshot: null };
  if (timestamp(result.windowEnd) > decision) return { ok: false, errors: ['price window ends after the decision'], snapshot: null };
  if (timestamp(result.weightsAsOf) > decision) return { ok: false, errors: ['weights were not available at the decision'], snapshot: null };
  return { ok: true, errors: [], snapshot: freeze({ ...result, decisionAt: new Date(decision).toISOString() }) };
}

function freeze(value) {
  if (value && typeof value === 'object') { Object.freeze(value); for (const child of Object.values(value)) freeze(child); }
  return value;
}

module.exports = { attribute, validateSnapshot };
