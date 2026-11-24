'use strict';
// @test:unit @test:regression @test:failure
// Pure synthetic fixtures only: no repository dependencies, files, credentials, or network.
const assert = require('assert');
const C = require('../tools/census-publication.js');
const DAY = '2026-11-06', IST = 19800000;
const at = (m, day = DAY) => Date.parse(day + 'T00:00:00Z') - IST + m * 60000;
let checks = 0;
function eq(actual, expected, label) { assert.deepStrictEqual(actual, expected, label); checks++; }
function ok(actual, label) { assert.ok(actual, label); checks++; }
function fixture() {
  const idx = { date: DAY, savedAt: at(1000), series: { 'NIFTY|25000|CE': [] } };
  const stk = { bad: 0, series: new Map([['ITC|PE|400|2026-11-24', []]]) };
  for (let m = 561; m <= 929; m++) idx.series['NIFTY|25000|CE'].push([at(m), 0.5, 0.5, 0.5, 0.5]);
  for (let m = 560; m <= 929; m++) stk.series.values().next().value.push({ t: at(m) + 2345, m, p: 0.5, v: 0 });
  return { idx, stk };
}
function inspect(f, off) { return C.inspectPriceInputs(DAY, f.idx, f.stk, off); }
function report(p, bars = 'sampled') { return { day: DAY, bars, coverage: { priceInputs: p }, summary: { baseRate: { moves2x: 0, eligible: 0 } }, sources: { alerts: null } }; }
function rejects(p, bars) {
  try { C.assertPublishable(report(p, bars)); assert.fail('expected publication rejection'); }
  catch (e) { eq(e.code, 'CENSUS_INPUT_UNAVAILABLE', 'coded rejection'); ok(e.reasons.length > 0, 'reasons attached'); }
}
function damaged(mutator, expected = 'partial', text) {
  const f = fixture(); mutator(f);
  const p = inspect(f); eq(p.status, expected, text); if (text) ok(p.reasons.some((r) => r.includes(text)), text);
  rejects(p); return p;
}
const healthy = inspect(fixture());
eq(healthy.status, 'usable', 'flat/sub-floor/zero-volume input is observable');
eq(healthy.INDEX.observedMinutes.length, 369);
eq(healthy.STOCK.observedMinutes.length, 370);
eq(healthy.INDEX.firstMinute, 561); eq(healthy.STOCK.lastMinute, 929);
ok(/not per-contract/.test(healthy.scope));
eq(C.assertPublishable(report(healthy)).coverage.priceInputs, healthy, 'zero moves and no alerts are publishable');
damaged((f) => { f.idx = null; }, 'unavailable', 'absent');
damaged((f) => { f.stk = null; }, 'unavailable', 'absent');
damaged((f) => { f.idx = { error: 'corrupt' }; }, 'unavailable');
damaged((f) => { f.stk = { error: 'gzip' }; }, 'unavailable');
damaged((f) => { f.idx.series = []; }, 'unavailable', 'schema');
damaged((f) => { f.stk.series = {}; }, 'unavailable', 'schema');
damaged((f) => { f.idx.series = {}; }, 'unavailable', 'no usable');
damaged((f) => { f.stk.series.clear(); }, 'unavailable', 'no usable');
damaged((f) => { f.idx.date = '2026-11-05'; }, 'partial', 'date mismatch');
damaged((f) => { f.idx.savedAt = null; }, 'unavailable', 'savedAt');
damaged((f) => { f.idx.savedAt = at(929) + 30000; }, 'partial', 'incomplete');
damaged((f) => { f.stk.bad = 1; }, 'partial', 'JSONL');
damaged((f) => { f.stk.bad = -1; }, 'partial', 'bad-row');
damaged((f) => { f.stk.schemaIssues = 1; }, 'partial', 'array schema');
damaged((f) => { f.stk.schemaIssues = -1; }, 'partial', 'schema-issue');
damaged((f) => { f.stk.schemaIssues = '0'; }, 'partial', 'schema-issue');
{ const f = fixture(); f.stk.schemaIssues = 0; eq(inspect(f).status, 'usable', 'zero schemaIssues allowed'); }
damaged((f) => { Object.values(f.idx.series)[0].shift(); }, 'partial', 'incomplete');
damaged((f) => { Object.values(f.idx.series)[0].pop(); }, 'partial', 'incomplete');
damaged((f) => { Object.values(f.idx.series)[0].splice(150, 1); }, 'partial', 'incomplete');
damaged((f) => { f.stk.series.values().next().value.shift(); }, 'partial', 'incomplete');
damaged((f) => { f.stk.series.values().next().value.pop(); }, 'partial', 'incomplete');
damaged((f) => { f.stk.series.values().next().value.splice(150, 1); }, 'partial', 'incomplete');
damaged((f) => { Object.values(f.idx.series)[0][0][0] = at(561, '2026-11-05'); }, 'partial', 'wrong-day');
damaged((f) => { f.stk.series.values().next().value[0].t = at(560, '2026-11-05'); }, 'partial', 'wrong-day');
damaged((f) => { Object.values(f.idx.series)[0][0][0] = Infinity; }, 'partial', 'timestamp');
damaged((f) => { f.stk.series.values().next().value[0].t = 1e99; }, 'partial', 'timestamp');
damaged((f) => { f.stk.series.values().next().value[0].m = 561; }, 'partial', 'label');
damaged((f) => { Object.values(f.idx.series)[0].push(Object.values(f.idx.series)[0][0]); }, 'partial', 'duplicate');
damaged((f) => { f.stk.series.values().next().value.push(f.stk.series.values().next().value[0]); }, 'partial', 'duplicate');
damaged((f) => { Object.values(f.idx.series)[0][0][2] = 0.1; }, 'partial', 'OHLC');
damaged((f) => { Object.values(f.idx.series)[0][0][1] = '0.5'; }, 'partial', 'OHLC');
damaged((f) => { Object.values(f.idx.series)[0][0] = null; }, 'partial', 'schema');
damaged((f) => { f.stk.series.values().next().value[0].v = -1; }, 'partial', 'volume');
damaged((f) => { f.stk.series.values().next().value[0].p = 0; }, 'partial', 'price');
damaged((f) => { delete f.stk.series.values().next().value[0].p; }, 'partial', 'price');
damaged((f) => { f.stk.series.values().next().value[0].p = null; f.stk.series.values().next().value[0].v = -1; }, 'partial', 'volume');
damaged((f) => { Object.values(f.idx.series)[0][0][1] = null; Object.values(f.idx.series)[0][0][2] = -1; }, 'partial', 'OHLC');
damaged((f) => { f.stk.series.values().next().value[0] = []; }, 'partial', 'schema');
damaged((f) => { f.idx.series['NIFTY||CE'] = []; }, 'partial', 'key');
damaged((f) => { f.stk.series.set('ITC|BAD|400|2026-11-24', []); }, 'partial', 'key');
damaged((f) => { f.stk.series.set('ITC|CE|400|2026-02-30', []); }, 'partial', 'key');
damaged((f) => { Object.values(f.idx.series)[0][368][0] += 30000; }, 'partial', 'incomplete');
const nullMissing = damaged((f) => { f.stk.series.values().next().value[100].v = null; }, 'partial', 'incomplete');
eq(nullMissing.STOCK.nullObservations, 1); eq(nullMissing.STOCK.invalidRows, 0);
{
  const f = fixture();
  f.idx.series['NIFTY|25100|CE'] = [[at(561), null, null, null, null]];
  f.stk.series.set('ITC|CE|400|2026-11-24', [{ t: at(560), m: 560, p: null, v: null }]);
  const p = inspect(f); eq(p.status, 'usable', 'null contract observations do not block sound union');
  eq(p.INDEX.nullObservations, 1); eq(p.STOCK.nullObservations, 1);
}
{
  const f = fixture();
  f.idx.series['NIFTY|25100|CE'] = Object.values(f.idx.series)[0].splice(200);
  f.stk.series.set('ITC|CE|400|2026-11-24', f.stk.series.values().next().value.splice(200));
  eq(inspect(f).status, 'usable', 'coverage union may span different contracts');
  f.idx.series['NIFTY|25200|CE'] = [[at(561), 1, 1, 1, 1]];
  eq(inspect(f).status, 'usable', 'minute overlap across contracts is expected');
}
function official() { return { ok: true, INDEX: [[{ t: at(600), o: 1, h: 1, l: 1, c: 1 }]], STOCK: [[{ t: at(700), o: 1, h: 1, l: 1, c: 1, v: 0 }]] }; }
{
  const p = inspect(fixture(), official());
  eq(p.status, 'usable', 'sparse selectively fetched official contracts allowed');
  eq(p.official.lowerBound, true); eq(p.official.STOCK.usable, 1);
  C.assertPublishable(report(p, 'official')); checks++;
}
for (const [mutate, expected] of [
  [(o) => { o.ok = false; }, 'unavailable'],
  [(o) => { o.INDEX = []; }, 'unavailable'],
  [(o) => { o.STOCK = []; }, 'unavailable'],
  [(o) => { o.STOCK[0][0].v = null; }, 'unavailable'],
  [(o) => { o.INDEX[0][0].t = at(600, '2026-11-05'); }, 'unavailable'],
  [(o) => { o.INDEX.push([{ t: at(601), o: 1, h: 0.5, l: 1, c: 1 }]); }, 'partial'],
  [(o) => { o.STOCK[0].push(o.STOCK[0][0]); }, 'partial'],
  [(o) => { o.STOCK.push(null); }, 'partial'],
]) { const o = official(); mutate(o); const p = inspect(fixture(), o); eq(p.status, expected); rejects(p, 'official'); }
rejects(healthy, 'official');
rejects(undefined);
for (const mutate of [
  (p) => { p.day = '2026-11-05'; },
  (p) => { p.schemaVersion = 2; },
  (p) => { p.INDEX.contracts = 0; },
  (p) => { p.STOCK.missingMinutes = [600]; },
  (p) => { p.INDEX.observedMinutes[0] = 560; },
  (p) => { p.STOCK.invalidRows = 1; },
]) { const p = JSON.parse(JSON.stringify(healthy)); mutate(p); rejects(p); }
const f = fixture(); eq(C.inspectPriceInputs('2026-02-30', f.idx, f.stk).status, 'unavailable');
console.log('census-publication: ' + checks + ' checks passed');
