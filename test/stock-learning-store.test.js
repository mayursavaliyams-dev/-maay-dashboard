'use strict';
/* @test:unit @test:integration @test:regression @test:failure @test:rollback
 * Read-only evaluator checks on synthetic observations and OS-temp fixtures only.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { forwardLearning, loadLearning, createReader } = require('../stock-learning-store');
const { learningSnapshot } = require('../running-strikes.mount');
const { validateSnapshot } = require('../nifty-contribution');
const DAY = '2026-10-14', SLOT = Date.parse(DAY + 'T10:30:00+05:30'), NOW = Date.parse('2026-10-15T16:00:00+05:30');
const AT = new Date(SLOT).toISOString(), DECISION = new Date(SLOT + 3500).toISOString();
const clone = x => JSON.parse(JSON.stringify(x));
const eligibility = () => ({ [DAY]: { day: DAY, fetchedAt: DAY + 'T09:00:00+05:30', symbols: { TEST: { lot: 100 }, OTHER: { lot: 50 } }, indices: ['NIFTY'] } });
let n = 0;
const check = (c, label) => { assert.ok(c, label); n++; };
function fixture(symbol = 'TEST', optionType = 'CE', kind = 'EVENT', id = 'event', price = 40) {
  const key = `${symbol}|${optionType}|100|2026-10-27`;
  const row = { key, securityId: '123', underlying: symbol, optionType, strike: 100, expiry: '2026-10-27', segment: 'STOCK',
    close: price, runScore: 8, direction: 'UP', flow: 'BUYING', candleCloseAt: AT, bars: 'ws-trades', greenPct: 70 };
  const open = { type: 'open', id, day: DAY, kind, key, segment: 'STOCK', at: AT, entry: price, target: price * 2, stop: price * 0.7,
    runScore: 8, learning: clone(learningSnapshot(row, { tf: 3, decisionAt: DECISION }, SLOT)) };
  const close = { type: 'close', id, day: DAY, kind, key, entry: price, price: price * 2, outcome: 'TARGET', at: DAY + 'T10:32:00+05:30', resumed: false };
  return [open, close];
}
function run(rows = fixture(), elig = eligibility(), now = NOW) { return forwardLearning(rows, elig, now); }
function rejects(label, mutate) { const rows = fixture(), elig = eligibility(); mutate(rows, elig); check(run(rows, elig).records.length === 0, label); }

let r = run();
check(r.records.length === 1 && r.report.strict3m && r.records[0].contract.underlying === 'TEST', 'known same-day F&O stock with exact closed3m identity is retained');
check(r.report.summary.targetPct === null && r.report.summary.netRs === null && r.report.summary.profitFactor === null &&
  r.records[0].outcome.closeMultiple === 2 && r.report.trainingReady === false && r.report.autoApplied === false,
'small FINAL-close samples expose no rate, portfolio P&L, profitability or automatic promotion');
rejects('INDEX option observations are excluded', rows => { rows[0].segment = 'INDEX'; });
rejects('an index ticker falsely tagged STOCK cannot enter', (rows, elig) => {
  const replacement = fixture('NIFTY'); rows.splice(0, rows.length, ...replacement); elig[DAY].symbols.NIFTY = { lot: 65 }; elig[DAY].indices = [];
});
check(run(fixture(), eligibility(), Date.parse(DAY + 'T12:00:00+05:30')).records.length === 0, 'unfinished market sessions are excluded');
rejects('legacy observations remain unmeasured without inferred metadata', rows => { delete rows[0].learning; });
rejects('unknown timeframe is not inferred from nearby chart data', rows => { delete rows[0].learning.tfMin; rows[0].chartTf = 3; });
rejects('five-minute observations cannot enter strict3m', rows => { rows[0].learning.tfMin = 5; });
rejects('fallback nominal decision time is not actual observation evidence', rows => { rows[0].learning.decisionAtSource = 'slot-boundary-fallback'; });
rejects('future decisions cannot enter a completed old session', rows => { rows[0].learning.decisionAt = '2026-10-16T10:30:00+05:30'; });
rejects('decision timestamps require an explicit timezone', rows => { rows[0].learning.decisionAt = DAY + 'T10:30:03.500'; });
rejects('prior-day decision cannot be attached to this session', rows => { rows[0].learning.decisionAt = '2026-10-13T10:30:03+05:30'; });
rejects('stale completed candle cannot claim the current 3m slot', rows => { rows[0].learning.closedBar.at = new Date(SLOT - 180000).toISOString(); });
rejects('nonaligned slot is not a completed 3m observation', rows => {
  rows[0].learning.slotEnd = rows[0].learning.closedBar.at = rows[0].at = new Date(SLOT - 60000).toISOString();
});
rejects('a string FINAL flag is not verified bar provenance', rows => { rows[0].learning.closedBar.final = 'true'; });
rejects('option key must agree with frozen strike', rows => { rows[0].learning.contract.strike = 200; });
rejects('option key must agree with frozen expiry', rows => { rows[0].learning.contract.expiry = '2026-11-24'; });
rejects('symbol must exist in the object-shaped same-day eligibility snapshot', (rows, elig) => { delete elig[DAY].symbols.TEST; });
rejects('array-shaped legacy eligibility cannot be guessed into the current schema', (rows, elig) => { elig[DAY].symbols = ['TEST']; });
rejects('previous-day eligibility fetch cannot prove same-day membership', (rows, elig) => { elig[DAY].fetchedAt = '2026-10-13T09:00:00+05:30'; });
rejects('eligibility learned after the decision cannot be backdated', (rows, elig) => { elig[DAY].fetchedAt = DAY + 'T11:00:00+05:30'; });
rejects('an unmatched open row is unmeasured', rows => { rows.pop(); });
rejects('interrupted resumed EOD is not silently treated as a loss', rows => { rows[1].resumed = true; rows[1].outcome = 'EOD'; });
rejects('missing outcome price stays unmeasured', rows => { rows[1].price = null; });
rejects('same-instant outcome predates executable decision and is excluded', rows => { rows[1].at = DECISION; });
rejects('next-day close cannot become same-day path evidence', rows => { rows[1].at = '2026-10-15T10:32:00+05:30'; });
rejects('close contract mismatch is rejected', rows => { rows[1].key = 'OTHER|CE|100|2026-10-27'; });
rejects('close kind mismatch is rejected', rows => { rows[1].kind = 'CONTROL'; });
rejects('close entry mismatch is rejected', rows => { rows[1].entry = 999; });
const base = fixture(), reordered = Object.fromEntries(Object.entries(base[0]).reverse());
check(run([...base, reordered, clone(base[1])]).records.length === 1, 'identical repeated lines including property reorder count once');
check(run([...base, { ...clone(base[1]), price: 81 }]).records.length === 0, 'conflicting duplicate close quarantines the observation');
const rerun = clone(base).map(x => ({ ...x, id: 'rerun' }));
check(run([...base, ...rerun]).records.length === 1, 'rerun with a different id and same economic observation counts once');
rerun[1].price = 81;
check(run([...base, ...rerun]).records.length === 0, 'different-id conflicting rerun excludes both versions');
const poison = fixture();
Object.assign(poison[0].learning.features, { runScore: 'TARGET', flow: 'TARGET', direction: 'BUY_NOW', ema9Above21: 'true', outcome: 'TARGET', futureReturn: 5, maxMult: 10 });
poison[0].learning.contract.outcome = 'TARGET';
r = run(poison);
check(r.records[0].features.runScore === null && r.records[0].features.flow === null && r.records[0].features.direction === null &&
  r.records[0].features.ema9Above21 === null && !/futureReturn|maxMult|"outcome"/.test(JSON.stringify(r.records[0].features)) &&
  !Object.hasOwn(r.records[0].contract, 'outcome'), 'frozen feature and contract whitelist rejects label poisoning and wrong types');

function paired(symbol = 'TEST', segment = 'STOCK') {
  const rows = [...fixture(), ...fixture(symbol, 'PE', 'CONTROL', 'control', 20)];
  rows[0].controlId = 'control'; rows[2].forEvent = 'event'; rows[2].segment = segment; return rows;
}
check(run(paired()).report.stockControlPairs === 1, 'same-stock same-expiry same-decision reciprocal control is counted');
check(run(paired('OTHER')).report.stockControlPairs === 0, 'different stock control is excluded from matched comparisons');
check(run(paired('NIFTY', 'INDEX')).report.stockControlPairs === 0, 'index control is excluded from stock comparisons');
const wrongPair = paired(); wrongPair[2].forEvent = 'unrelated';
check(run(wrongPair).report.stockControlPairs === 0, 'unrelated control cannot claim a matched event');

const input = { startIndex: 25000, weightsAsOf: '2026-09-30T10:00:00Z', weightsAvailableAt: DAY + 'T09:00:00+05:30',
  windowStart: new Date(SLOT - 180000).toISOString(), windowEnd: AT, universeComplete: false,
  rows: [{ symbol: 'TEST', member: true, weightPct: 10, returnPct: 1, windowStart: new Date(SLOT - 180000).toISOString(), windowEnd: AT }] };
const contextRows = fixture();
contextRows[0].learning.niftyContext = { ...clone(validateSnapshot(input, DECISION).snapshot), observedIndexPoints: 30 };
check(run(contextRows).report.withNiftyContext === 1, 'validated same-window historical Nifty context remains available');
contextRows[0].learning.niftyContext.knownContributionPoints = 999999;
check(run(contextRows).records[0].niftyContext.knownContributionPoints === 25, 'Nifty subtotal is recomputed from original constituent fields');
contextRows[0].learning.niftyContext.weightsAvailableAt = '2026-10-15T09:00:00+05:30';
check(run(contextRows).records[0].niftyContext === null, 'future weights strip context without converting stock outcomes into labels');
const before = JSON.stringify(base); r = run(base); r.records[0].features.runScore = 1; r.records[0].contract.underlying = 'MUTATED';
check(JSON.stringify(base) === before, 'read-only evaluator neither mutates inputs nor returns mutable references into them');
assert.throws(() => run(base, eligibility(), NaN), /now/); n++;

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'stock-learning-store-'));
try {
  const alertsDir = path.join(temp, 'alerts'), eligibilityDir = path.join(temp, 'eligibility'), runningDir = path.join(temp, 'running');
  for (const dir of [alertsDir, eligibilityDir, runningDir]) fs.mkdirSync(dir);
  const files = [path.join(alertsDir, 'scorecard-official.json'), path.join(alertsDir, `alerts-${DAY}.jsonl`),
    path.join(eligibilityDir, `${DAY}.json`), path.join(runningDir, 'h5.jsonl')];
  fs.writeFileSync(files[0], JSON.stringify({ ok: true, bars: 'official', builtAt: new Date(NOW).toISOString(), rows: [], method: { costs: 'charges.js + spread + 2 ticks' } }));
  fs.writeFileSync(files[1], ''); fs.writeFileSync(files[2], JSON.stringify(eligibility()[DAY]));
  fs.writeFileSync(files[3], fixture().map(JSON.stringify).join('\n') + '\nnot-json\n');
  const hash = () => files.map(file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')).join('|');
  const oldHash = hash(), options = { alertsDir, eligibilityDir, runningDir, now: NOW };
  const loaded = loadLearning(options);
  check(loaded.ok && loaded.readOnly && loaded.records.forward3m.length === 1 && loaded.records.official.length === 0,
    'loadLearning reads real file schemas from explicit isolated directories');
  check(loaded.report.warnings.some(w => /malformed lines/.test(w.why)), 'malformed JSONL is reported and does not erase valid observations');
  const reader = createReader({ ...options, now: () => NOW });
  check(reader() === reader() && reader().records === undefined, 'cached report reader withholds raw records');
  check(hash() === oldHash && [alertsDir, eligibilityDir, runningDir].reduce((sum, dir) => sum + fs.readdirSync(dir).length, 0) === files.length,
    'load and repeated cached reads preserve all fixture hashes and create no files');
  const empty = loadLearning({ alertsDir: path.join(temp, 'missing-a'), eligibilityDir: path.join(temp, 'missing-e'), runningDir: path.join(temp, 'missing-r'), now: NOW });
  check(empty.records.forward3m.length === 0 && empty.report.warnings.length >= 2 && !fs.existsSync(path.join(temp, 'missing-r')),
    'missing stores are explicit warnings with no created runtime directory');
} finally {
  if (!path.resolve(temp).startsWith(path.resolve(os.tmpdir()) + path.sep)) throw new Error('refusing cleanup outside OS temp');
  fs.rmSync(temp, { recursive: true, force: true });
}
console.log(`stock-learning-store: ${n} passed`);
