'use strict';
/** Pure retrospective stock-option evaluator. No IO, clock, configuration, broker, or model dependency.
 * A saved scorecard is selected, overlapping simulated alerts, not an independent trading trial.
 * In particular, the historical scorecard omits measured expiry: raw-alert expiry proves intent only.
 */
const IST = 330 * 60000, MIN = 60000;
const INDEX = new Set(['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX', 'BANKEX', 'NIFTYNXT50']);
const num = v => typeof v === 'number' && Number.isFinite(v);
const text = v => typeof v === 'string' && v.length > 0;
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const has = (o, k) => object(o) && Object.prototype.hasOwnProperty.call(o, k);
function validDay(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const t = Date.parse(v + 'T00:00:00Z');
  return num(t) && new Date(t).toISOString().slice(0, 10) === v;
}
function timestamp(v) {
  if (num(v) && Number.isInteger(v) && v > 0 && v < 8640000000000000) return v;
  if (typeof v !== 'string' || !validDay(v.slice(0, 10)) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(v)) return null;
  const parts = /T(\d{2}):(\d{2}):(\d{2})/.exec(v);
  if (+parts[1] > 23 || +parts[2] > 59 || +parts[3] > 59) return null;
  const t = Date.parse(v); return num(t) && t > 0 ? t : null;
}
const dayOf = t => new Date(t + IST).toISOString().slice(0, 10);
const hmOf = t => new Date(t + IST).toISOString().slice(11, 16);
const start = d => Date.parse(d + 'T00:00:00Z') - IST;
const canonical = v => Array.isArray(v) ? '[' + v.map(canonical).join(',') + ']'
  : object(v) ? '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}' : JSON.stringify(v);
function bucket(s) { return s === null ? 'no score' : s < 5 ? '1-4' : s < 7 ? '5-6' : s < 9 ? '7-8' : '9-10'; }
function frozenScore(a) {
  const f = object(a.fields) ? a.fields : {}, w = object(f.writing) ? f.writing : {};
  let s = num(w.strength) ? w.strength : num(f.score) ? f.score : null;
  if (s === null && typeof f.score === 'string') {
    const m = f.score.match(/(\d+(?:\.\d+)?)\s*\/\s*10(?!\d)/g);
    if (m) s = Number(m[m.length - 1].replace(/\s*\/\s*10$/, ''));
  }
  return num(s) && s >= 1 && s <= 10 ? s : null;
}
/** Never read chart/extra2/default timeframe. Sources below carry actual frozen signal provenance. */
function signalProof(a, decisionAt) {
  const f = object(a.fields) ? a.fields : {}, proofs = [];
  if (object(f.signal)) {
    const s = f.signal;
    proofs.push({ tf: s.tfMin, open: timestamp(s.barOpenAt), close: timestamp(s.barCloseAt),
      captured: timestamp(s.capturedAt), source: text(s.source) ? 'fields.signal:' + s.source : null, explicit: true });
  }
  if (a.rule === 'emaCross' && typeof a.onceKey === 'string') {
    const m = /^ema\|([^|]+)\|(\d+)\|(\d+)$/.exec(a.onceKey);
    if (m && object(a.contract) && m[1] === a.contract.sym) {
      const open = timestamp(Number(m[3])), tf = Number(m[2]);
      proofs.push({ tf, open, close: open === null ? null : open + tf * MIN, captured: decisionAt, source: 'emaCross.onceKey', explicit: false });
    }
  }
  if (['writersCovering', 'heavyWriting'].includes(a.rule) && object(f.writing)) {
    const w = f.writing, open = timestamp(w.candle);
    proofs.push({ tf: w.tf, open, close: open === null || !num(w.tf) ? null : open + w.tf * MIN,
      captured: decisionAt, source: 'fields.writing.tf+candle', explicit: false });
  }
  if (!proofs.length) return { tfMin: null, source: null, closedAt: null, reason: 'NO_FROZEN_SIGNAL_TIMEFRAME' };
  const good = proofs.filter(p => num(p.tf) && Number.isInteger(p.tf) && p.tf > 0 && p.tf <= 375 && p.source &&
    p.open !== null && p.close !== null && p.captured !== null && p.close - p.open === p.tf * MIN &&
    p.close <= decisionAt && p.captured >= p.close && p.captured <= decisionAt && dayOf(p.open) === a.day &&
    p.open >= start(a.day) + 555 * MIN && p.close <= start(a.day) + 930 * MIN);
  if (good.length !== proofs.length) return { tfMin: null, source: null, closedAt: null, reason: 'INVALID_OR_FUTURE_SIGNAL_PROVENANCE' };
  if (new Set(good.map(p => p.tf + '|' + p.close)).size !== 1) return { tfMin: null, source: null, closedAt: null, reason: 'CONFLICTING_SIGNAL_PROVENANCE' };
  return { tfMin: good[0].tf, source: good.map(p => p.source).join('+'), closedAt: good[0].close, reason: null };
}
function costed(o) {
  return object(o) && o.measured === true && o.zeroLot === false && num(o.lots) && Number.isInteger(o.lots) && o.lots > 0 &&
    num(o.netRs) && num(o.fill) && o.fill > 0 && num(o.strike) && o.strike > 0 && ['CE', 'PE'].includes(o.type) &&
    text(o.src) && /^Dhan official 1-min OHLC(?: \(.*\))?$/.test(o.src) && text(o.exitWhy);
}
function outcome(o, costBasis) {
  return { netRs: o.netRs, fill: o.fill, lots: o.lots, exitWhy: o.exitWhy, costBasis,
    chargesRs: num(o.chargesRs) && o.chargesRs >= 0 ? o.chargesRs : null,
    entryAt: timestamp(o.entryAt), exitAt: timestamp(o.exitAt), source: o.src,
    reached2x: typeof o.reached2x === 'boolean' ? o.reached2x : null,
    reached5x: typeof o.reached5x === 'boolean' ? o.reached5x : null,
    maxMult: num(o.maxMult) ? o.maxMult : null };
}
function statsOf(records) {
  const xs = records.map(r => r.outcome.netRs), n = xs.length;
  const wins = xs.filter(x => x > 0).length, losses = xs.filter(x => x < 0).length;
  const grossProfitRs = xs.reduce((s, x) => s + Math.max(x, 0), 0), grossLossRs = -xs.reduce((s, x) => s + Math.min(x, 0), 0);
  const days = [...new Set(records.map(r => r.day))].sort();
  return { n, wins, losses, breakeven: n - wins - losses, days, dayCount: days.length,
    daySymbolClusters: new Set(records.map(r => r.day + '|' + r.contract.sym)).size,
    netRs: n ? xs.reduce((s, x) => s + x, 0) : null,
    grossProfitRs: n ? grossProfitRs : null, grossLossRs: n ? grossLossRs : null,
    pf: grossLossRs > 0 ? grossProfitRs / grossLossRs : null,
    pfReason: !n ? 'NO_MEASURED_TRADES' : !grossLossRs ? 'NO_LOSS_DENOMINATOR' : null,
    winRate: n >= 30 ? wins / n : null, rateReason: n < 30 ? 'FEWER_THAN_30_TRADES' : null };
}
function section(records) {
  const groups = key => {
    const m = new Map(); for (const r of records) { const k = key(r); if (!m.has(k)) m.set(k, []); m.get(k).push(r); }
    return [...m].sort(([a], [b]) => a.localeCompare(b)).map(([key, rows]) => ({ key, ...statsOf(rows) }));
  };
  const paired = records.filter(r => r.control !== null);
  return { summary: statsOf(records), byRule: groups(r => r.features.rule), byScoreBucket: groups(r => r.features.scoreBucket),
    paired: { n: paired.length, own: statsOf(paired), control: statsOf(paired.map(r => ({ ...r, contract: r.control.contract, outcome: r.control.outcome }))),
      basis: 'Same retained rows only; observed opposite-side mirror, not an independently sampled random benchmark.',
      independence: false, significance: null } };
}
function buildLearning({ scorecard, alertsByDay = {}, eligibilityByDay = {}, now } = {}) {
  const nowMs = timestamp(now);
  if (nowMs === null) throw new TypeError('now must be an explicit valid timestamp with timezone');
  const reasons = {}, count = { inputRows: Array.isArray(scorecard && scorecard.rows) ? scorecard.rows.length : 0,
    duplicateRows: 0, duplicateAlerts: 0, duplicateRecords: 0, retained: 0, intendedOnly: 0, measuredIdentity: 0, excluded: 0 };
  const reject = why => { reasons[why] = (reasons[why] || 0) + 1; count.excluded++; };
  const builtAt = timestamp(scorecard && scorecard.builtAt);
  const costs = scorecard && scorecard.method && scorecard.method.costs;
  const validSource = object(scorecard) && scorecard.ok === true && scorecard.bars === 'official' && builtAt !== null && builtAt <= nowMs &&
    text(costs) && /charges\.js/i.test(costs) && /spread/i.test(costs) && /ticks?/i.test(costs);
  const raw = new Map(), rowMap = new Map();
  function collect(map, key, value, duplicateKey) {
    if (!map.has(key)) map.set(key, { value, fingerprint: canonical(value), conflict: false });
    else { const old = map.get(key); if (old.fingerprint !== canonical(value)) old.conflict = true; else count[duplicateKey]++; }
  }
  for (const [d, rows] of Object.entries(object(alertsByDay) ? alertsByDay : {})) if (Array.isArray(rows)) {
    for (const a of rows) if (object(a) && text(a.id)) collect(raw, d + '|' + a.id, a, 'duplicateAlerts');
  }
  for (const r of Array.isArray(scorecard && scorecard.rows) ? scorecard.rows : []) {
    if (!object(r) || !text(r.id) || !validDay(r.day)) { reject('INVALID_ROW_ID_OR_DAY'); continue; }
    collect(rowMap, r.day + '|' + r.id, r, 'duplicateRows');
  }
  const candidates = [];
  for (const [key, item] of rowMap) {
    const r = item.value;
    if (!validSource) { reject('INVALID_OFFICIAL_COSTED_SOURCE'); continue; }
    if (item.conflict) { reject('CONFLICTING_SCORECARD_ID'); continue; }
    if (r.tag !== 'STOCK' || INDEX.has(r.sym)) { reject('NOT_EXPLICIT_STOCK'); continue; }
    if (!['P1', 'P2'].includes(r.priority) || !r.leg || r.leg.kind !== 'contract') { reject('NOT_EXPLICIT_ENTRY_CONTRACT'); continue; }
    if (!costed(r.own)) { reject('NO_MEASURED_COSTED_OPTION_TRADE'); continue; }
    const found = raw.get(key);
    if (!found || found.conflict) { reject(found ? 'CONFLICTING_RAW_ALERT_ID' : 'RAW_ALERT_NOT_FOUND'); continue; }
    const a = found.value, t = timestamp(a.at), c = a.contract;
    if (a.day !== r.day || a.tag !== 'STOCK' || a.rule !== r.rule || a.priority !== r.priority || !text(a.rule)) { reject('RAW_ALERT_IDENTITY_MISMATCH'); continue; }
    if (t === null || dayOf(t) !== r.day || t > nowMs || t > builtAt || t < start(r.day) + 555 * MIN || t >= start(r.day) + 930 * MIN ||
      a.hm !== hmOf(t) || r.hm !== hmOf(t) || r.own.alertHm !== hmOf(t)) { reject('INVALID_DECISION_TIMESTAMP'); continue; }
    if (start(r.day) + 930 * MIN > nowMs || start(r.day) + 930 * MIN > builtAt) { reject('SESSION_NOT_COMPLETED'); continue; }
    if (!object(c) || !text(c.sym) || !/^[A-Z0-9&_-]+$/.test(c.sym) || INDEX.has(c.sym) || c.sym !== r.sym ||
      !['CE', 'PE'].includes(c.type) || c.type !== r.own.type || !num(c.strike) || c.strike <= 0 || c.strike !== r.own.strike ||
      !validDay(c.expiry) || c.expiry < r.day) { reject('INCOMPLETE_OR_MISMATCHED_CONTRACT'); continue; }
    if (r.own.expiry !== undefined && r.own.expiry !== null && r.own.expiry !== c.expiry) { reject('MEASURED_EXPIRY_MISMATCH'); continue; }
    const elig = has(eligibilityByDay, r.day) ? eligibilityByDay[r.day] : null;
    const eligibleAt = timestamp(elig && elig.fetchedAt);
    if (!object(elig) || elig.day !== r.day || !has(elig.symbols, c.sym) || (Array.isArray(elig.indices) && elig.indices.includes(c.sym))) { reject('FNO_MEMBERSHIP_NOT_CONFIRMED'); continue; }
    if (eligibleAt === null || eligibleAt > t || dayOf(eligibleAt) !== r.day) { reject('FNO_MEMBERSHIP_NOT_KNOWN_AT_DECISION'); continue; }
    const score = frozenScore(a);
    if ((r.score === null ? null : num(r.score) ? r.score : undefined) !== score) { reject('FROZEN_SCORE_MISMATCH'); continue; }
    const proof = signalProof(a, t);
    if (proof.reason === 'INVALID_OR_FUTURE_SIGNAL_PROVENANCE' || proof.reason === 'CONFLICTING_SIGNAL_PROVENANCE') { reject(proof.reason); continue; }
    const out = outcome(r.own, costs);
    const sessionEnd = start(r.day) + 930 * MIN;
    if ((r.own.entryAt !== undefined && (out.entryAt === null || out.entryAt < t || out.entryAt >= sessionEnd || out.entryAt > builtAt)) ||
      (r.own.exitAt !== undefined && (out.exitAt === null || out.exitAt < (out.entryAt || t) || out.exitAt > sessionEnd || out.exitAt > builtAt || out.exitAt > nowMs))) { reject('INVALID_OUTCOME_TIMESTAMP'); continue; }
    const measuredExpiryKnown = r.own.expiry === c.expiry && r.own.measuredExpirySource === 'selected-series';
    const strictReasons = [];
    if (proof.tfMin !== 3) strictReasons.push(proof.reason || 'SIGNAL_TIMEFRAME_IS_NOT_3_MIN');
    if (!measuredExpiryKnown) strictReasons.push('MEASURED_EXPIRY_NOT_PERSISTED');
    let control = null, controlReason = 'NO_MATCHED_MEASURED_CONTROL';
    const rnd = r.rnd;
    if (costed(rnd) && rnd.type !== c.type && rnd.alertHm === hmOf(t) && rnd.expiry === c.expiry && rnd.measuredExpirySource === 'selected-series' && measuredExpiryKnown) {
      const co = outcome(rnd, costs);
      if ((rnd.entryAt === undefined || (co.entryAt !== null && co.entryAt >= t && co.entryAt < sessionEnd && co.entryAt <= builtAt)) &&
        (rnd.exitAt === undefined || (co.exitAt !== null && co.exitAt >= (co.entryAt || t) && co.exitAt <= sessionEnd && co.exitAt <= builtAt && co.exitAt <= nowMs))) {
        control = { contract: { sym: c.sym, type: rnd.type, strike: rnd.strike, expiry: rnd.expiry }, outcome: co }; controlReason = null;
      }
    } else if (costed(rnd) && (rnd.expiry === undefined || rnd.expiry === null || rnd.measuredExpirySource !== 'selected-series' || !measuredExpiryKnown)) controlReason = 'MEASURED_CONTROL_EXPIRY_NOT_PERSISTED';
    candidates.push({ id: r.id, day: r.day, contract: { sym: c.sym, type: c.type, strike: c.strike, expiry: c.expiry },
      contractEvidence: measuredExpiryKnown ? 'MEASURED_EXPIRY_CONFIRMED' : 'INTENDED_CONTRACT_ONLY',
      features: { rule: a.rule, family: text(r.family) ? r.family : null, score, scoreBucket: bucket(score),
        decisionAt: t, decisionTfMin: proof.tfMin, tfSource: proof.source, signalClosedAt: proof.closedAt },
      eligibility: { day: elig.day, knownAt: eligibleAt, confirmed: true }, outcome: out, control, controlReason,
      strict3m: strictReasons.length === 0, strictReasons });
  }
  const signals = new Map();
  for (const r of candidates) {
    const key = [r.day, r.contract.sym, r.contract.type, r.contract.strike, r.contract.expiry, r.features.decisionAt, r.features.rule].join('|');
    const comparable = { ...r }; delete comparable.id;
    if (!signals.has(key)) signals.set(key, { record: r, fingerprint: canonical(comparable), conflict: false });
    else { const prev = signals.get(key); if (prev.fingerprint !== canonical(comparable)) prev.conflict = true; else count.duplicateRecords++; }
  }
  const records = [];
  for (const item of signals.values()) if (item.conflict) reject('CONFLICTING_DUPLICATE_SIGNAL'); else records.push(item.record);
  records.sort((a, b) => a.features.decisionAt - b.features.decisionAt || a.id.localeCompare(b.id)); count.retained = records.length;
  count.intendedOnly = records.filter(r => r.contractEvidence === 'INTENDED_CONTRACT_ONLY').length;
  count.measuredIdentity = records.length - count.intendedOnly;
  const strict = records.filter(r => r.strict3m), diagnostic = section(records), strict3m = section(strict);
  const strictExclusions = {}; for (const r of records) for (const why of r.strictReasons) strictExclusions[why] = (strictExclusions[why] || 0) + 1;
  const trainingReasons = ['NO_UNTOUCHED_CHRONOLOGICAL_HOLDOUT', 'SELECTED_OVERLAPPING_ALERTS_ARE_NOT_INDEPENDENT'];
  if (strict.length < 200) trainingReasons.push('FEWER_THAN_200_CONFIRMED_3_MIN_TRADES');
  if (strict3m.summary.dayCount < 30) trainingReasons.push('FEWER_THAN_30_COMPLETED_3_MIN_SESSIONS');
  return { records, report: { schemaVersion: 1, info: 'RESEARCH_ONLY', asOf: new Date(nowMs).toISOString(),
    source: { bars: scorecard && scorecard.bars || null, builtAt: builtAt === null ? null : new Date(builtAt).toISOString(),
      costBasis: text(costs) ? costs : null, valid: validSource, outcomeType: 'SIMULATED_AFTER_COST_OPTION_PNL',
      costsAreEstimated: true },
    counts: count, excluded: reasons, diagnostic, strict3m: { ...strict3m, exclusions: strictExclusions },
    trainingReady: false, trainingReasons, autoApplied: false,
    proposals: diagnostic.byRule.filter(g => g.n >= 30 && g.pf !== null && g.pf < 1).sort((a, b) => a.pf - b.pf).slice(0, 5)
      .map(g => ({ rule: g.key, action: 'REVIEW_AFTER_COST_LOSSES', n: g.n, pf: g.pf, applied: false, basis: 'RETROSPECTIVE_DIAGNOSTIC_ONLY' })),
    limitations: ['Only stored selected alerts, not all opportunities. Repeated contract alerts overlap; trades and controls are not iid.',
      'Intended raw-alert expiry does not prove measured expiry: historical scorecard lookup could fall back to another series. Such rows remain diagnostic only.',
      'Historical scorecard omits exact entry/exit timestamps and itemised charges; null means unrecorded. Cost model is inherited from the stored scorecard.',
      'Chart-link timeframe and scorecard exit timeframe are not the decision timeframe. Only frozen closed signal provenance qualifies for 3-minute study.',
      'Max multiplier/2X labels may occur after the simulated exit; profitability uses netRs only.',
      '200 trades alone is not a promotion gate. Independent chronological evaluation, dated universe coverage and execution validation remain required.'] } };
}
module.exports = { buildLearning, validDay, statsOf };
