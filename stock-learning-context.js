'use strict';
/* Decision-time NIFTY context from the host's already sealed underlying bars.
 * No REST, subscription, orders or file writes. Three-minute close-to-close window.
 * Sep-30 top-ten weights are approximate and partial, never a full NIFTY forecast.
 */
const weights = require('./docs/learning/nifty-weights-2026-09-30.json');
const { validateSnapshot } = require('./nifty-contribution');
const MIN = 60000;
const number = x => typeof x === 'number' && Number.isFinite(x);

function captureNifty({ wsBars, slotEnd, decisionAt, weightSnapshot = weights } = {}) {
  const missing = why => ({ ok: false, info: 'CONTEXT_ONLY', why, snapshot: null });
  const validTime = t => Number.isSafeInteger(t) && t >= 0 && t <= 8640000000000000 - 330 * MIN;
  if (!validTime(slotEnd) || !validTime(decisionAt) || decisionAt < slotEnd) return missing('invalid decision / candle time');
  if (!weightSnapshot || !Array.isArray(weightSnapshot.rows) || weightSnapshot.rows.some(r => !r || typeof r !== 'object')) return missing('invalid weight snapshot');
  if (!wsBars || !(wsBars.routes instanceof Map)) return missing('underlying FINAL bars unavailable');
  const start = slotEnd - 3 * MIN;
  const startDay = new Date(start + 330 * MIN).toISOString().slice(0, 10);
  const open = Date.parse(startDay + 'T09:15:00+05:30');
  const close = Date.parse(startDay + 'T15:30:00+05:30');
  // A start boundary needs a preceding traded minute from this session.
  if (start <= open) return missing('no same-session close at the start of the three-minute window');
  if (slotEnd > close || (slotEnd - open) % (3 * MIN) !== 0) return missing('not a completed three-minute session boundary');
  const routes = new Map();
  for (const r of wsBars.routes.values()) if (r && (r.kind === 'STOCK' || r.kind === 'INDEX')) routes.set(r.key, r);
  function closeAt(symbol, end) {
    const r = routes.get(symbol);
    if (!r || !r.builder || typeof r.builder.wsFinal !== 'function') return null;
    const answer = r.builder.wsFinal(1, end - MIN, decisionAt);
    return answer && answer.state === 'FINAL' && answer.bar && answer.bar.t === end - MIN &&
      number(answer.decidedAt) && answer.decidedAt <= decisionAt && number(answer.bar.c) && answer.bar.c > 0 ? answer.bar.c : null;
  }
  const indexStart = closeAt('NIFTY', start);
  if (indexStart === null) return missing('NIFTY FINAL start close unavailable');
  const input = {
    startIndex: indexStart, weightsAsOf: weightSnapshot.weightsAsOf, weightsAvailableAt: weightSnapshot.weightsAvailableAt,
    windowStart: new Date(start).toISOString(), windowEnd: new Date(slotEnd).toISOString(), universeComplete: weightSnapshot.universeComplete === true,
    rows: weightSnapshot.rows.map(w => {
      const a = closeAt(w.symbol, start), b = closeAt(w.symbol, slotEnd);
      return { ...w, returnPct: a !== null && b !== null ? (b / a - 1) * 100 : null,
        windowStart: new Date(start).toISOString(), windowEnd: new Date(slotEnd).toISOString() };
    }),
  };
  const checked = validateSnapshot(input, decisionAt);
  if (!checked.ok) return missing(checked.errors.join('; '));
  const indexEnd = closeAt('NIFTY', slotEnd);
  return { ok: true, info: 'CONTEXT_ONLY', decisionAt: new Date(decisionAt).toISOString(), source: 'FINAL underlying 1-minute closes',
    weightSource: weightSnapshot.source, input, snapshot: checked.snapshot,
    observedIndexPoints: indexEnd === null ? null : indexEnd - indexStart,
    why: 'Known constituent subtotal only. Old rounded weights; remaining constituents unknown. Not a prediction.' };
}

module.exports = { captureNifty, weights };
