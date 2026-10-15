'use strict';
/* @test:unit @test:regression — pure stock-option learning evidence boundaries; no disk/network/runtime state. */
const assert = require('assert');
const { buildLearning, validDay } = require('../stock-option-learning');
let n = 0;
const test = (name, fn) => { fn(); n++; console.log('  ok ' + name); };
const D = '2026-10-09', at = '2026-10-09T04:00:00.000Z', now = '2026-10-15T08:00:00.000Z';
const clone = x => JSON.parse(JSON.stringify(x));
function fixture() {
  const own = { measured: true, zeroLot: false, lots: 1, netRs: -100, fill: 20, strike: 100, type: 'CE',
    src: 'Dhan official 1-min OHLC', exitWhy: 'SL', alertHm: '09:30', maxMult: 5, reached2x: true, reached5x: true };
  return { now, scorecard: { ok: true, builtAt: '2026-10-12T20:15:04.223Z', bars: 'official',
    method: { costs: 'charges.js round trip + half the measured spread each side + 2 ticks each side' },
    rows: [{ id: 'a', day: D, hm: '09:30', rule: 'emaCross', family: 'ema', priority: 'P2', tag: 'STOCK',
      score: 8, sym: 'ABC', leg: { kind: 'contract' }, own, rnd: { ...own, type: 'PE', strike: 105, netRs: 50, exitWhy: 'target' } }] },
    alertsByDay: { [D]: [{ id: 'a', day: D, hm: '09:30', at: Date.parse(at), rule: 'emaCross', priority: 'P2', tag: 'STOCK',
      contract: { sym: 'ABC', type: 'CE', strike: 100, expiry: '2026-10-27' },
      onceKey: 'ema|ABC|3|' + Date.parse('2026-10-09T03:57:00.000Z'), fields: { score: '8/10' }, chart: '/chart?tf=1' }] },
    eligibilityByDay: { [D]: { day: D, fetchedAt: '2026-10-09T03:00:00.000Z', symbols: { ABC: { lot: 50 } }, indices: [] } } };
}
const row = x => x.scorecard.rows[0], raw = x => x.alertsByDay[D][0];
function excluded(x, why) { const r = buildLearning(x); assert.strictEqual(r.records.length, 0); assert.strictEqual(r.report.excluded[why], 1); }
function confirm(x) {
  row(x).own.expiry = row(x).rnd.expiry = '2026-10-27';
  row(x).own.measuredExpirySource = row(x).rnd.measuredExpirySource = 'selected-series';
  return x;
}

test('honest historical diagnostic: 5X after exit does not erase net loss or prove measured expiry', () => {
  const r = buildLearning(fixture());
  assert.strictEqual(r.records.length, 1); assert.strictEqual(r.report.diagnostic.summary.netRs, -100);
  assert.strictEqual(r.report.diagnostic.summary.pf, 0); assert.strictEqual(r.report.diagnostic.summary.wins, 0);
  assert.strictEqual(r.report.diagnostic.summary.winRate, null); assert.strictEqual(r.report.strict3m.summary.n, 0);
  assert.strictEqual(r.records[0].outcome.entryAt, null); assert.strictEqual(r.records[0].outcome.exitAt, null);
  assert.strictEqual(r.report.counts.intendedOnly, 1); assert.strictEqual(r.records[0].contractEvidence, 'INTENDED_CONTRACT_ONLY');
  assert.strictEqual(r.report.diagnostic.paired.n, 0); assert.strictEqual(r.records[0].controlReason, 'MEASURED_CONTROL_EXPIRY_NOT_PERSISTED');
});
test('confirmed measured expiry and actual closed 3m provenance qualify only for strict retrospective statistics', () => {
  const r = buildLearning(confirm(fixture()));
  assert.strictEqual(r.report.strict3m.summary.n, 1); assert.strictEqual(r.records[0].features.tfSource, 'emaCross.onceKey');
  assert.strictEqual(r.report.strict3m.paired.n, 1); assert.strictEqual(r.report.strict3m.paired.own.netRs, -100);
  assert.strictEqual(r.report.strict3m.paired.control.netRs, 50); assert.strictEqual(r.report.strict3m.paired.control.pf, null);
  assert.strictEqual(r.report.trainingReady, false); assert.strictEqual(r.report.autoApplied, false);
});
test('copied intended expiry without selected-series evidence remains diagnostic; null is unknown', () => {
  const f = fixture(); row(f).own.expiry = '2026-10-27';
  assert.strictEqual(buildLearning(f).report.strict3m.summary.n, 0);
  row(f).own.expiry = null; assert.strictEqual(buildLearning(f).report.counts.intendedOnly, 1);
});
test('feature whitelist cannot leak future returns, free text, chart, targets or outcome fields', () => {
  const f = fixture(); Object.assign(raw(f).fields, { maxMult: 99, futureReturn: 88, target: 33, afterClose: true });
  row(f).score = 8; row(f).maxMult = 999;
  const p = buildLearning(f).records[0].features;
  assert.deepStrictEqual(Object.keys(p).sort(), ['decisionAt', 'decisionTfMin', 'family', 'rule', 'score', 'scoreBucket', 'signalClosedAt', 'tfSource']);
  assert(!JSON.stringify(p).includes('99')); assert.strictEqual(p.decisionAt, Date.parse(at));
});
test('chart tf=3 and scorecard exit tf=3 cannot label a 3m decision', () => {
  const f = confirm(fixture()); delete raw(f).onceKey; raw(f).chart = '/chart?tf=3'; f.scorecard.method.exits = { tfMin: 3 };
  const r = buildLearning(f); assert.strictEqual(r.records[0].features.decisionTfMin, null); assert.strictEqual(r.report.strict3m.summary.n, 0);
});
test('5m actual signal remains all-timeframe diagnostic even with a 3m chart', () => {
  const f = confirm(fixture()); raw(f).onceKey = 'ema|ABC|5|' + Date.parse('2026-10-09T03:55:00Z'); raw(f).chart = '?tf=3';
  const r = buildLearning(f); assert.strictEqual(r.records[0].features.decisionTfMin, 5); assert.strictEqual(r.report.strict3m.summary.n, 0);
});
test('future unfinished signal candle is excluded rather than relabelled', () => {
  const f = fixture(); raw(f).onceKey = 'ema|ABC|3|' + Date.parse('2026-10-09T03:59:00Z'); excluded(f, 'INVALID_OR_FUTURE_SIGNAL_PROVENANCE');
});
test('explicit timestamped signal proof validates close and capture before decision', () => {
  const f = confirm(fixture()); delete raw(f).onceKey;
  raw(f).fields.signal = { tfMin: 3, barOpenAt: '2026-10-09T03:57:00Z', barCloseAt: at, capturedAt: at, source: 'frozen-signal-v1' };
  assert.strictEqual(buildLearning(f).report.strict3m.summary.n, 1);
  raw(f).fields.signal.capturedAt = '2026-10-09T04:01:00Z'; excluded(f, 'INVALID_OR_FUTURE_SIGNAL_PROVENANCE');
});
test('conflicting signal proofs are not silently picked', () => {
  const f = fixture(); raw(f).fields.signal = { tfMin: 5, barOpenAt: '2026-10-09T03:55:00Z', barCloseAt: at, capturedAt: at, source: 'frozen' };
  excluded(f, 'CONFLICTING_SIGNAL_PROVENANCE');
});
test('same-day F&O eligibility must have existed at decision time', () => {
  const f = fixture(); f.eligibilityByDay[D].fetchedAt = '2026-10-09T04:01:00Z'; excluded(f, 'FNO_MEMBERSHIP_NOT_KNOWN_AT_DECISION');
  f.eligibilityByDay[D].fetchedAt = null; excluded(f, 'FNO_MEMBERSHIP_NOT_KNOWN_AT_DECISION');
});
test('current or different-day eligibility cannot stand in for historical membership', () => {
  const f = fixture(); f.eligibilityByDay[D].day = '2026-10-15'; excluded(f, 'FNO_MEMBERSHIP_NOT_CONFIRMED');
  f.eligibilityByDay[D].day = D; delete f.eligibilityByDay[D].symbols.ABC; excluded(f, 'FNO_MEMBERSHIP_NOT_CONFIRMED');
});
test('index instruments are refused even when falsely tagged STOCK or in membership map', () => {
  const f = fixture(); row(f).sym = 'NIFTY'; raw(f).contract.sym = 'NIFTY'; f.eligibilityByDay[D].symbols.NIFTY = {};
  excluded(f, 'NOT_EXPLICIT_STOCK');
});
test('underlying return and retrospective ATM selection cannot become option trades', () => {
  const f = fixture(); row(f).leg.kind = 'underlying'; excluded(f, 'NOT_EXPLICIT_ENTRY_CONTRACT');
  row(f).leg.kind = 'side'; excluded(f, 'NOT_EXPLICIT_ENTRY_CONTRACT');
});
test('incomplete or mismatched contract identity fails closed without numeric coercion', () => {
  for (const [key, value] of [['expiry', null], ['expiry', '2026-02-30'], ['strike', '100'], ['strike', null], ['type', 'PE']]) {
    const f = fixture(); raw(f).contract[key] = value; excluded(f, 'INCOMPLETE_OR_MISMATCHED_CONTRACT');
  }
  const f = fixture(); row(f).own.expiry = '2026-11-24'; excluded(f, 'MEASURED_EXPIRY_MISMATCH');
});
test('missing/null PNL, zero lots, unmeasured and sampled series cannot enter costed statistics', () => {
  for (const [key, value] of [['netRs', null], ['netRs', '10'], ['netRs', Infinity], ['lots', 0], ['lots', null], ['zeroLot', true], ['measured', false], ['fill', null], ['src', 'sampled LTP']]) {
    const f = fixture(); row(f).own[key] = value; excluded(f, 'NO_MEASURED_COSTED_OPTION_TRADE');
  }
});
test('scorecard source and cost provenance are required', () => {
  const f = fixture(); f.scorecard.bars = 'sampled'; excluded(f, 'INVALID_OFFICIAL_COSTED_SOURCE');
  f.scorecard.bars = 'official'; f.scorecard.method.costs = null; excluded(f, 'INVALID_OFFICIAL_COSTED_SOURCE');
});
test('future scorecard, future alert and incomplete session are excluded', () => {
  const f = fixture(); f.scorecard.builtAt = '2026-10-16T00:00:00Z'; excluded(f, 'INVALID_OFFICIAL_COSTED_SOURCE');
  const g = fixture(); g.now = '2026-10-09T04:01:00Z'; g.scorecard.builtAt = g.now; excluded(g, 'SESSION_NOT_COMPLETED');
  const h = fixture(); raw(h).at = Date.parse('2026-10-09T04:31:00Z'); excluded(h, 'INVALID_DECISION_TIMESTAMP');
});
test('outcome entry/exit cannot predate decision or occur after available data', () => {
  const f = fixture(); row(f).own.entryAt = '2026-10-09T03:59:00Z'; excluded(f, 'INVALID_OUTCOME_TIMESTAMP');
  delete row(f).own.entryAt; row(f).own.exitAt = '2026-10-16T00:00:00Z'; excluded(f, 'INVALID_OUTCOME_TIMESTAMP');
  row(f).own.exitAt = '2026-10-12T04:00:00Z'; excluded(f, 'INVALID_OUTCOME_TIMESTAMP');
});
test('exact duplicate rows/alerts are idempotent and conflicting IDs exclude every version', () => {
  const f = fixture(); f.scorecard.rows.push(clone(row(f))); f.alertsByDay[D].push(clone(raw(f)));
  const r = buildLearning(f); assert.strictEqual(r.records.length, 1); assert.strictEqual(r.report.counts.duplicateRows, 1); assert.strictEqual(r.report.counts.duplicateAlerts, 1);
  f.scorecard.rows[1].own.netRs = 999; excluded(f, 'CONFLICTING_SCORECARD_ID');
  const g = fixture(); g.alertsByDay[D].push(clone(raw(g))); g.alertsByDay[D][1].contract.strike = 101; excluded(g, 'CONFLICTING_RAW_ALERT_ID');
});
test('duplicate logical signal with different IDs counts once; conflicting outcome counts neither', () => {
  const f = fixture(), r2 = clone(row(f)), a2 = clone(raw(f)); r2.id = 'b'; a2.id = 'b';
  f.scorecard.rows.push(r2); f.alertsByDay[D].push(a2);
  assert.strictEqual(buildLearning(f).records.length, 1); assert.strictEqual(buildLearning(f).report.counts.duplicateRecords, 1);
  r2.own.netRs = 101; excluded(f, 'CONFLICTING_DUPLICATE_SIGNAL');
});
test('score cannot be silently replaced after the alert', () => { const f = fixture(); row(f).score = 10; excluded(f, 'FROZEN_SCORE_MISMATCH'); });
test('missing score stays null, not zero', () => {
  const f = fixture(); delete raw(f).fields.score; row(f).score = null;
  const r = buildLearning(f); assert.strictEqual(r.records[0].features.score, null); assert.strictEqual(r.report.diagnostic.byScoreBucket[0].key, 'no score');
});
test('matched-control summary uses the identical measured-identity paired subset', () => {
  const f = confirm(fixture()), r2 = clone(row(f)), a2 = clone(raw(f)); r2.id = 'b'; a2.id = 'b'; a2.at += 1000;
  r2.own.netRs = 1000; r2.rnd.measured = false; f.scorecard.rows.push(r2); f.alertsByDay[D].push(a2);
  const r = buildLearning(f); assert.strictEqual(r.report.diagnostic.summary.n, 2); assert.strictEqual(r.report.diagnostic.summary.netRs, 900);
  assert.strictEqual(r.report.diagnostic.paired.n, 1); assert.strictEqual(r.report.diagnostic.paired.own.netRs, -100);
  assert.strictEqual(r.report.diagnostic.paired.control.netRs, 50); assert.strictEqual(r.report.diagnostic.paired.significance, null);
});
test('200 selected same-day rows never imply independent OOS evidence or an automatic change', () => {
  const f = confirm(fixture()), a = clone(raw(f)), r = clone(row(f)); f.scorecard.rows = []; f.alertsByDay[D] = [];
  for (let i = 0; i < 200; i++) {
    const ri = clone(r), ai = clone(a); ri.id = ai.id = 'r' + i; ai.at += i; ri.own.netRs = i % 2 ? -100 : 10;
    f.scorecard.rows.push(ri); f.alertsByDay[D].push(ai);
  }
  const out = buildLearning(f); assert.strictEqual(out.report.strict3m.summary.n, 200);
  assert.strictEqual(out.report.strict3m.summary.daySymbolClusters, 1); assert.strictEqual(out.report.strict3m.summary.winRate, 0.5);
  assert.strictEqual(out.report.trainingReady, false); assert(out.report.trainingReasons.includes('NO_UNTOUCHED_CHRONOLOGICAL_HOLDOUT'));
  assert(out.report.proposals.length === 1 && out.report.proposals[0].applied === false);
});
test('no losses means undefined PF, not Infinity; missing set means missing PNL', () => {
  const f = fixture(); row(f).own.netRs = 10; const r = buildLearning(f);
  assert.strictEqual(r.report.diagnostic.summary.pf, null); assert.strictEqual(r.report.diagnostic.summary.pfReason, 'NO_LOSS_DENOMINATOR');
  assert.strictEqual(r.report.strict3m.summary.netRs, null);
});
test('real calendar dates and explicit timestamp are required', () => {
  assert(validDay('2024-02-29')); assert(!validDay('2026-02-29')); assert(!validDay('2026-13-01')); assert(!validDay('2026-1-09'));
  for (const t of [null, '2026-10-15', '2026-02-30T04:00:00Z', '2026-10-15T25:00:00Z', '2026-10-15T04:00:00']) assert.throws(() => buildLearning({ now: t }), TypeError);
});
test('pure evaluator neither mutates inputs nor changes on a deterministic rerun', () => {
  const f = fixture(), before = clone(f), first = buildLearning(f), second = buildLearning(f);
  assert.deepStrictEqual(f, before); assert.deepStrictEqual(first, second); assert(!JSON.stringify(first).includes('Infinity'));
});
console.log(`stock-option-learning: ${n} tests passed`);
