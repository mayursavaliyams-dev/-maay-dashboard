'use strict';
/* Read-only adapters for the stock learning lab. No broker calls, jobs or weight writes.
 * Old lossy learning.jsonl is deliberately not a training source. Official scorecard
 * diagnostics and forward FINAL-close observations remain separate measurement types.
 */
const fs = require('fs');
const path = require('path');
const { dataDir } = require('./data-paths');
const { buildLearning, validDay } = require('./stock-option-learning');
const number = x => typeof x === 'number' && Number.isFinite(x);
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const time = x => number(x) && x > 0 && x < 864e13 ? x : typeof x === 'string' && validDay(x.slice(0, 10)) &&
  /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(x) ? Date.parse(x) : NaN;
const MIN = 60000;
const dayOf = t => new Date(t + 330 * MIN).toISOString().slice(0, 10);
const INDEX = new Set(['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX', 'BANKEX', 'NIFTYNXT50']);
const canonical = x => Array.isArray(x) ? '[' + x.map(canonical).join(',') + ']'
  : object(x) ? '{' + Object.keys(x).sort().map(k => JSON.stringify(k) + ':' + canonical(x[k])).join(',') + '}' : JSON.stringify(x);

function read(file, lines, warnings) {
  try {
    const text = fs.readFileSync(file, 'utf8');
    if (!lines) return JSON.parse(text);
    const rows = []; let bad = 0;
    for (const line of text.split('\n')) if (line.trim()) { try { rows.push(JSON.parse(line)); } catch (_) { bad++; } }
    if (bad) warnings.push({ file, why: `${bad} malformed lines excluded` });
    return rows;
  } catch (e) { warnings.push({ file, why: e.code === 'ENOENT' ? 'data not yet available' : String(e.message).slice(0, 160) }); return lines ? [] : null; }
}

function forwardStats(rows) {
  const n = rows.length, targets = rows.filter(r => r.outcome.result === 'TARGET').length;
  return { n, targets, stops: rows.filter(r => r.outcome.result === 'STOP').length,
    eod: rows.filter(r => r.outcome.result === 'EOD').length,
    targetPct: n >= 30 ? 100 * targets / n : null,
    days: [...new Set(rows.map(r => r.day))].sort(), netRs: null, profitFactor: null,
    why: 'FINAL-close path observations; no executable fills or costs. Percentages withheld below 30. Overlapping observations are not independent trades.' };
}

function forwardLearning(rows, eligibilityByDay, now) {
  now = time(now);
  if (!number(now)) throw new TypeError('now must be an explicit valid timestamp with timezone');
  const opens = new Map(), closes = new Map(), conflicts = new Set(), excluded = {};
  const reject = why => { excluded[why] = (excluded[why] || 0) + 1; };
  for (const row of rows) {
    if (!row || !row.id || !['open', 'close'].includes(row.type)) continue;
    const map = row.type === 'open' ? opens : closes;
    if (map.has(row.id) && canonical(map.get(row.id)) !== canonical(row)) conflicts.add(row.id);
    else map.set(row.id, row);
  }
  const accepted = new Map();
  for (const [id, row] of opens) {
    if (conflicts.has(id)) { reject('conflicting duplicate'); continue; }
    if (row.segment !== 'STOCK') { reject('not STOCK'); continue; }
    if (!validDay(row.day) || Date.parse(row.day + 'T15:30:00+05:30') > now) { reject('session incomplete'); continue; }
    const sessionOpen = Date.parse(row.day + 'T09:15:00+05:30'), sessionClose = Date.parse(row.day + 'T15:30:00+05:30');
    const l = row.learning, c = l && l.contract, b = l && l.closedBar;
    if (!l || !c || !b) { reject('legacy observation lacks frozen learning metadata'); continue; }
    const decision = time(l.decisionAt), barAt = time(b.at), slot = time(l.slotEnd);
    if (l.schema !== 1 || l.tfMin !== 3 || b.final !== true || b.source !== 'ws-trades' || l.decisionAtSource !== 'evaluation-clock' ||
      !number(decision) || !number(barAt) || !number(slot) || time(row.at) !== slot || barAt !== slot ||
      barAt < sessionOpen + 3 * MIN || (barAt - sessionOpen) % (3 * MIN) !== 0 || barAt > decision ||
      decision >= sessionClose || decision > now || dayOf(decision) !== row.day) { reject('unverified closed 3-minute decision'); continue; }
    const symbol = c.underlying;
    const parts = typeof c.key === 'string' ? c.key.split('|') : [];
    if (c.segment !== 'STOCK' || typeof symbol !== 'string' || !/^[A-Z0-9&_-]+$/.test(symbol) || INDEX.has(symbol) ||
      !['CE', 'PE'].includes(c.optionType) || !(number(c.strike) && c.strike > 0) || !validDay(c.expiry) || c.expiry < row.day || c.key !== row.key ||
      parts.length !== 4 || parts[0] !== symbol || parts[1] !== c.optionType || !/^\d+(?:\.\d+)?$/.test(parts[2]) || Number(parts[2]) !== c.strike || parts[3] !== c.expiry) { reject('contract identity missing'); continue; }
    const eligibility = object(eligibilityByDay) && eligibilityByDay[row.day], eligibleAt = time(eligibility && eligibility.fetchedAt);
    if (!eligibility || eligibility.day !== row.day || !object(eligibility.symbols) || !Object.prototype.hasOwnProperty.call(eligibility.symbols, symbol) ||
      (Array.isArray(eligibility.indices) && eligibility.indices.includes(symbol)) || !number(eligibleAt) || eligibleAt > decision || dayOf(eligibleAt) !== row.day) { reject('same-day F&O eligibility unavailable at decision'); continue; }
    const close = closes.get(id);
    const closeAt = time(close && close.at);
    if (!['EVENT', 'CONTROL'].includes(row.kind) || !close || close.day !== row.day || close.key !== row.key || close.kind !== row.kind || close.entry !== row.entry ||
      !['TARGET', 'STOP', 'EOD'].includes(close.outcome) || !number(close.price) || close.price <= 0 || !number(row.entry) || row.entry <= 0 ||
      !number(closeAt) || closeAt <= decision || closeAt > now || closeAt > sessionClose || dayOf(closeAt) !== row.day || close.resumed === true) { reject('missing / interrupted / invalid completed outcome'); continue; }
    const sourceFeatures = l.features || {}, features = {};
    // Copy only named entry-time fields, never arbitrary labels smuggled into features.
    for (const k of ['runScore', 'r2_30m', 'r2_60m', 'greenPct', 'volRatio', 'runningSinceMinutes']) features[k] = number(sourceFeatures[k]) ? sourceFeatures[k] : null;
    for (const k of ['ema9Above21', 'aboveVwap']) features[k] = typeof sourceFeatures[k] === 'boolean' ? sourceFeatures[k] : null;
    features.direction = ['UP', 'DOWN', 'FLAT'].includes(sourceFeatures.direction) ? sourceFeatures.direction : null;
    features.flow = ['BUYING', 'SHORT_COVERING', 'WRITING', 'LONG_UNWINDING'].includes(sourceFeatures.flow) ? sourceFeatures.flow : null;
    let context = null;
    const nc = l.niftyContext;
    if (nc && nc.ok === true && time(nc.windowEnd) === slot && time(nc.windowStart) === slot - 3 * MIN && time(nc.decisionAt) === decision && Array.isArray(nc.rows) && nc.rows.length <= 50) {
      const checked = require('./nifty-contribution').validateSnapshot(nc, decision);
      if (checked.ok) context = { knownContributionPoints: checked.snapshot.knownContributionPoints,
        observedIndexPoints: number(nc.observedIndexPoints) ? nc.observedIndexPoints : null,
        pricedWeightPct: checked.snapshot.coverage.pricedWeightPct,
        approximate: true, windowStart: nc.windowStart, windowEnd: nc.windowEnd, weightsAsOf: nc.weightsAsOf };
    }
    accepted.set(id, { id, day: row.day, kind: row.kind,
      contract: { key: c.key, securityId: typeof c.securityId === 'string' ? c.securityId : null, underlying: symbol, optionType: c.optionType, strike: c.strike, expiry: c.expiry, segment: 'STOCK' },
      decisionAt: l.decisionAt, features, niftyContext: context,
      outcome: { result: close.outcome, closeAt: close.at, closeMultiple: close.price / row.entry, netRs: null } });
  }
  const unique = new Map();
  for (const [id, r] of accepted) if (r.kind === 'EVENT') {
    const key = [r.day, r.contract.key, time(r.decisionAt)].join('|'), { id: unused, ...content } = r;
    if (!unique.has(key)) unique.set(key, { id, fingerprint: canonical(content), conflict: false });
    else {
      const prior = unique.get(key); accepted.delete(id);
      if (prior.conflict || prior.fingerprint !== canonical(content)) { prior.conflict = true; accepted.delete(prior.id); reject('conflicting duplicate observation'); }
      else reject('duplicate observation');
    }
  }
  const events = [...accepted.values()].filter(r => r.kind === 'EVENT');
  const group = fn => {
    const m = new Map(); for (const r of events) { const key = fn(r); if (!m.has(key)) m.set(key, []); m.get(key).push(r); }
    return [...m].map(([key, rs]) => ({ key, ...forwardStats(rs) }));
  };
  const pairs = events.filter(r => { const o = opens.get(r.id), ctrl = o.controlId && accepted.get(o.controlId), original = ctrl && opens.get(ctrl.id);
    return ctrl && ctrl.kind === 'CONTROL' && original.forEvent === r.id && ctrl.contract.underlying === r.contract.underlying &&
      ctrl.contract.expiry === r.contract.expiry && ctrl.contract.key !== r.contract.key && time(ctrl.decisionAt) === time(r.decisionAt); });
  return { records: events, report: { info: 'RESEARCH_ONLY', strict3m: true, summary: forwardStats(events),
    byRunScore: group(r => r.features.runScore === null ? 'unavailable' : String(r.features.runScore)),
    byFlow: group(r => r.features.flow || 'unavailable'),
    byNiftyMove: group(r => !r.niftyContext || r.niftyContext.observedIndexPoints === null ? 'unavailable' : r.niftyContext.observedIndexPoints > 0 ? 'UP' : r.niftyContext.observedIndexPoints < 0 ? 'DOWN' : 'FLAT'),
    withNiftyContext: events.filter(r => r.niftyContext).length, stockControlPairs: pairs.length,
    controlWhy: 'Counts only; legacy H5 controls are not matched on liquidity. No random-beating claim.',
    excluded, trainingReady: false, autoApplied: false, proposals: [],
    next: 'Collect completed sessions with frozen 3-minute features, exact option prices and separate chronological holdout before changing trading rules.' } };
}

function loadLearning({ alertsDir = dataDir('alerts-engine', 'ALERTS_ENGINE_DIR'), eligibilityDir = dataDir('fo-eligibility', 'FO_ELIGIBILITY_DIR'), runningDir = dataDir('running-strikes', 'RUNNING_STRIKES_DIR'), now = Date.now() } = {}) {
  const warnings = [], scorecard = read(path.join(alertsDir, 'scorecard-official.json'), false, warnings);
  const h5 = read(path.join(runningDir, 'h5.jsonl'), true, warnings);
  const days = [...new Set([...(scorecard && Array.isArray(scorecard.rows) ? scorecard.rows.map(r => r && r.day) : []), ...h5.map(r => r && r.day)])].filter(validDay);
  const alertsByDay = {}, eligibilityByDay = {};
  for (const day of days) {
    alertsByDay[day] = read(path.join(alertsDir, `alerts-${day}.jsonl`), true, warnings);
    eligibilityByDay[day] = read(path.join(eligibilityDir, `${day}.json`), false, warnings);
  }
  const official = buildLearning({ scorecard, alertsByDay, eligibilityByDay, now });
  const forward = forwardLearning(h5, eligibilityByDay, now);
  return { ok: true, readOnly: true, info: 'RESEARCH_ONLY', asOf: new Date(now).toISOString(),
    report: { official: official.report, forward3m: forward.report, warnings,
      scope: 'NSE F&O stock CALL/PUT learning. NIFTY contribution is context only; index options excluded.',
      autoApplied: false }, records: { official: official.records, forward3m: forward.records } };
}

function createReader(options = {}) {
  let cache = null, at = -Infinity;
  return () => { const now = options.now ? options.now() : Date.now(); if (!cache || now - at >= MIN || now < at) { const r = loadLearning({ ...options, now }); cache = { ...r, records: undefined }; at = now; } return cache; };
}
module.exports = { loadLearning, createReader, forwardLearning, forwardStats };
