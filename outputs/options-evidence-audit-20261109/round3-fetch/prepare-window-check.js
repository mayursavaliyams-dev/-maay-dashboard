'use strict';
// Isolated Round 3 preparation and local time-gate check only. No auth or network initialization.
const fs = require('fs'), path = require('path'), crypto = require('crypto'), assert = require('assert');
const ROOT = path.resolve(__dirname, '../../..'), OUT = __dirname;
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const read = p => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const write = (name, value) => fs.writeFileSync(path.join(OUT, name), JSON.stringify(value, null, 2) + '\n', {flag: 'wx'});
const oldPath = 'outputs/dhan-october-cache-audit-20261109/plan.json';
const fixedPath = 'outputs/options-evidence-audit-20261109/fixed-contract-route/prepared-requests.json';
const old = read(oldPath), fixed = read(fixedPath);
const extra = [oldPath, fixedPath, 'data/dhan/api-scrip-master-detailed.csv', 'outputs/dhan-october-cache-audit-20261109/audit.js', 'safe-write.js'];
const files = [...new Set([...old.allFiles.map(v => v.file), ...old.protectedFiles.map(v => v.file), ...extra])];
const baseline = files.map(file => ({file, sha256: sha(fs.readFileSync(path.join(ROOT, file)))}));
const backfill = require(path.join(ROOT, 'tools/stock-paper-backfill.js'));
const gate = require(path.join(ROOT, 'tools/phase4-dhan.js'));
// Requiring these modules has no init/main invocation. Never call gate.init/post here.
const q7 = [-3, -2, -1, 0, 1, 2, 3].map(offset => {
  const cache = old.allFiles.filter(v => v.request?.symbol === 'HDFCBANK' && v.request.type === 'CE' && v.request.offset === offset && v.request.from === '2026-10-06' && v.request.to === '2026-10-06');
  assert.equal(cache.length, 1);
  const c = cache[0], body = backfill.body(c.request);
  assert.equal(body.expiryFlag, 'MONTH'); assert.equal(body.expiryCode, 1);
  assert.equal(body.securityId, '1333'); assert.equal(body.drvOptionType, 'CALL');
  assert.equal(body.fromDate, '2026-10-06'); assert.equal(body.toDate, '2026-10-07');
  return {question: 'Q7', key: c.request.id, symbol: 'HDFCBANK', day: '2026-10-06', offset,
    cacheFile: c.file, cachedSha256: c.sha256, cacheRequest: c.request,
    identityStatus: 'ROLLING_MONTH_NEAREST_NOT_EXACT_EXPIRY',
    method: 'POST', url: 'https://api.dhan.co/v2/charts/rollingoption', body};
});
const expected = [
  ['2026-11-02', 'ADANIENT', '67873'], ['2026-11-03', 'BAJAJ-AUTO', '74838'],
  ['2026-11-04', 'HDFCBANK', '116883'], ['2026-11-05', 'INFY', '129683'],
  ['2026-11-06', 'RELIANCE', '144173']
];
assert.equal(fixed.cases.length, 5);
const q8 = fixed.cases.map((c, i) => {
  assert.deepStrictEqual([c.day, c.contract.symbol, c.contract.securityId], expected[i]);
  const p = c.requestPreparedNotSent;
  assert.equal(p.method, 'POST'); assert.equal(p.url, 'https://api.dhan.co/v2/charts/intraday');
  assert.deepStrictEqual(p.body, {securityId: expected[i][2], exchangeSegment: 'NSE_FNO', instrument: 'OPTSTK', interval: 1, oi: true, fromDate: c.day + ' 09:15:00', toDate: c.day + ' 15:30:00'});
  return {question: 'Q8', key: c.signalId, day: c.day, symbol: c.contract.symbol, logicalKey: c.logicalKey,
    contract: c.contract, identityStatus: 'CURRENT_MASTER_REQUEST_CANDIDATE_NOT_HISTORICAL_IDENTITY_PROOF',
    method: p.method, url: p.url, body: p.body};
});
const requests = [...q7, ...q8].map((r, i) => ({sequence: i + 1, ...r, serializedBodySha256: sha(JSON.stringify(r.body))}));
assert.equal(requests.length, 12);
assert.equal(new Set(requests.map(r => r.url + '\n' + JSON.stringify(r.body))).size, 12);
const now = Date.now(), ist = new Date(now + 19800000);
const guards = {checkedAtUtc: new Date(now).toISOString(), checkedAtIST: ist.toISOString().replace('Z', '+05:30'),
  backfillAllowed: backfill.allowed(now), phase4MarketWindow: gate.marketWindow(now),
  backfillRule: '16:00 <= IST time OR IST time < 08:00',
  phase4Refusal: 'Weekdays 08:55 <= IST time < 15:35',
  sourceIdentity: 'Existing phase4-dhan research helper; no alternate source/group',
  earliestSameDayTimePermittedByBothClockGates: ist.toISOString().slice(0, 10) + 'T16:00:00+05:30',
  futureChecksStillRequired: ['stored-auth validity', 'shared budget', 'schema', 'no refusal', 'unchanged approved payloads']};
assert(!guards.backfillAllowed && guards.phase4MarketWindow, 'This record is only for the observed market-window block.');
const preservation = baseline.map(v => ({...v, afterSha256: sha(fs.readFileSync(path.join(ROOT, v.file)))}));
preservation.forEach(v => {v.unchanged = v.sha256 === v.afterSha256; assert(v.unchanged, 'Source changed during local preparation');});
const historicalComparisons = [...old.allFiles, ...old.protectedFiles].map(v => ({file: v.file, priorAuditSha256: v.sha256,
  currentSha256: baseline.find(b => b.file === v.file).sha256,
  agreesWithPriorAudit: baseline.find(b => b.file === v.file).sha256 === v.sha256}));
const plan = {createdAt: new Date(now).toISOString(), mode: 'PREPARED_ONLY_NOT_EXECUTED', maximumRequests: 12,
  q7Requests: 7, q8Requests: 5, minimumGapMs: 2500, requests,
  allowedRoutes: ['/v2/charts/rollingoption', '/v2/charts/intraday'],
  executionPolicy: 'Exact body and URL allowlist; shared original source/budget and existing window gates; no retry, refresh, mint, account probes, or live source/config changes. Stop at first auth, quota, schema, transport or HTTP refusal.',
  dataPolicy: 'Preserve safe numeric market arrays plus request metadata only; no auth headers, credentials, raw sensitive errors, or P&L.',
  status: 'NOT_SENT_WINDOW_BLOCKED', sourceInputs: extra.slice(0, 3).map(file => baseline.find(v => v.file === file))};
const result = {status: 'NOT_SENT_WINDOW_BLOCKED', completedAtUtc: new Date().toISOString(),
  plannedRequests: 12, preflightChecks: 1, providerAttempts: 0, sentRequests: 0, httpResponses: 0,
  successfulHTTP: 0, failedHTTP: 0, responseArtifacts: 0, completedCases: 0, notSentCases: 12,
  accountRequests: 0, authReads: 0, authRefreshes: 0, orderRequests: 0,
  guards, noAutomaticRetryOrSchedule: true,
  cases: requests.map(r => ({sequence: r.sequence, question: r.question, key: r.key, day: r.day, symbol: r.symbol,
    securityId: r.body.securityId, offset: r.offset ?? null, outcome: 'NOT_SENT_WINDOW_BLOCKED',
    httpStatus: null, fetchedBars: null, regularSessionBars: null})),
  limitations: [
    'No fresh Q7 or Q8 bars were fetched. Missing evidence is unknown, not a zero-bar provider response.',
    'Any held-cache coverage calculation must be explicitly labelled held cache, not fresh-fetch verification.',
    'Current master mappings are request candidates, not dated historical identity proof.',
    'Existing time restrictions were honored without changing caller/source, gate, or live files.',
    'Authentication and budget were not initialized or probed after the time gate blocked.'
  ],
  hashPreservation: {checkedFiles: preservation.length, unchanged: preservation.filter(v => v.unchanged).length,
    priorAuditCompared: historicalComparisons.length, priorAuditMatches: historicalComparisons.filter(v => v.agreesWithPriorAudit).length,
    priorAuditDifferences: historicalComparisons.filter(v => !v.agreesWithPriorAudit)}};
write('plan.json', plan); write('source-hashes.json', {baselineAndAfter: preservation, priorAuditComparison: historicalComparisons});
write('result.json', result);
console.log(JSON.stringify({status: result.status, planned: 12, providerAttempts: 0, sent: 0, http: 0, cases: result.cases,
  checkedAtIST: guards.checkedAtIST, earliestSameDayWindow: guards.earliestSameDayTimePermittedByBothClockGates,
  hashPreservation: result.hashPreservation}));
