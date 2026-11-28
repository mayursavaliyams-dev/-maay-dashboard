'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const { loadReferences, SOURCE } = require('../tools/stock-gap-reference');
const DAY = '2026-11-02', PREV = '2026-10-30', RECEIPT = Date.parse(DAY + 'T09:08:35+05:30');
const calendar = { prevExchangeTradingDay: () => PREV, yearCovered: () => true, sessionAt: day => ({ day, yearCovered: true, calendarKnown: true, timingsKnown: true, tradingDay: true, source: 'held NSE circular' }) };
const row = (sym = 'ABC') => ({ sym, prevClose: 100, iep: 999, lastUpdateAt: RECEIPT - 30000 });
const snapshot = () => ({ day: DAY, source: SOURCE, fetchedAt: RECEIPT, bad: 0, rows: [row()] });
function fixture(j = snapshot()) {
  // Temporary fixtures are retained; no production files or deletes.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stock-gap-reference-'));
  const file = path.join(root, 'data/hypotheses/preopen/' + DAY + '.json'); fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof j === 'string' ? j : JSON.stringify(j));
  return { root, file, run: (over = {}) => loadReferences({ projectRoot: root, days: [DAY], symbolsByDay: { [DAY]: ['ABC'] }, calendar, ...over }) };
}
test('extracts only prevClose, exact receipt availability, inferred calendar date and source hash', () => {
  const f = fixture(), r = f.run(), ref = r.references[DAY].ABC;
  assert.equal(ref.prevClose, 100); assert.equal(ref.availableAt, new Date(RECEIPT).toISOString());
  assert.equal(ref.day, DAY); assert.equal(ref.referenceDay, DAY); assert.equal(ref.previousDay, PREV);
  assert.equal(ref.previousDayBasis, 'INFERRED_NSE_PREVCLOSE_AND_CALENDAR'); assert.equal(ref.source, SOURCE);
  assert.equal(ref.iep, undefined); assert.equal(r.diagnostics.corporateActions, 'UNKNOWN');
  assert.equal(r.diagnostics.status, 'COMPLETE_REFERENCES');
  const b = fs.readFileSync(f.file); assert.deepEqual(r.manifest[0], { path: 'data/hypotheses/preopen/' + DAY + '.json', sha256: crypto.createHash('sha256').update(b).digest('hex'), bytes: b.length });
});
test('late snapshot keeps actual receipt and never becomes a pre-open observation', () => {
  const j = snapshot(); j.fetchedAt = Date.parse(DAY + 'T09:45:00+05:30'); j.late = true;
  const r = fixture(j).run(); assert.equal(r.references[DAY].ABC.availableAt, new Date(j.fetchedAt).toISOString()); assert.equal(r.diagnostics.days[0].beforeOpen, false);
});
test('missing dates and requested missing stocks remain absent with explicit counts', () => {
  const f = fixture(), next = '2026-11-03';
  const r = f.run({ days: [DAY, next], symbolsByDay: { [DAY]: ['ABC', 'XYZ'], [next]: ['ABC'] } });
  assert.deepEqual(r.references[next], {}); assert.equal(r.diagnostics.missingDates, 1); assert.equal(r.diagnostics.missingRows, 2);
  assert.deepEqual(r.manifest[1], { path: 'data/hypotheses/preopen/' + next + '.json', sha256: null, bytes: null });
});
test('invalid file envelope never publishes its rows', () => {
  const changes = [j => { j.day = PREV; }, j => { j.source += '&other=1'; }, j => { j.fetchedAt = String(RECEIPT); }, j => { j.fetchedAt -= 86400000; }, j => { j.rows = {}; }, j => { j.bad = -1; }, j => { delete j.bad; }];
  for (const change of changes) { const j = snapshot(); change(j); const r = fixture(j).run(); assert.deepEqual(r.references[DAY], {}); assert.equal(r.diagnostics.status, 'PARTIAL'); assert.equal(r.diagnostics.missingRows, 1); }
  assert.equal(fixture('{oops').run().diagnostics.days[0].status, 'INVALID');
});
test('invalid row values/times quarantine only affected identity, without fallback to IEP', () => {
  const changes = [r => { r.prevClose = 0; }, r => { r.prevClose = -1; }, r => { r.prevClose = '100'; }, r => { r.prevClose = null; }, r => { delete r.prevClose; }, r => { r.lastUpdateAt = String(RECEIPT); }, r => { r.lastUpdateAt = RECEIPT + 1; }, r => { r.lastUpdateAt -= 86400000; }, r => { delete r.lastUpdateAt; }];
  for (const change of changes) { const j = snapshot(); change(j.rows[0]); j.rows.push(row('XYZ')); const r = fixture(j).run({ symbolsByDay: { [DAY]: ['ABC', 'XYZ'] } }); assert.equal(r.references[DAY].ABC, undefined); assert.equal(r.references[DAY].XYZ.prevClose, 100); assert.equal(r.diagnostics.invalidRows, 1); }
});
test('duplicate identity is wholly quarantined including malformed-first valid-second rows', () => {
  for (const bad of [false, true]) { const j = snapshot(); if (bad) j.rows[0].prevClose = null; j.rows.push(row(), row('XYZ')); const r = fixture(j).run({ symbolsByDay: { [DAY]: ['ABC', 'XYZ'] } }); assert.equal(r.references[DAY].ABC, undefined); assert.equal(r.references[DAY].XYZ.prevClose, 100); assert.equal(r.diagnostics.duplicateSymbols, 1); assert.equal(r.diagnostics.invalidRows, 2); }
});
test('dated requested scope excludes unexpected stocks and indices', () => {
  const j = snapshot(); j.rows.push(row('XYZ'), row('NIFTY')); const r = fixture(j).run(); assert.deepEqual(Object.keys(r.references[DAY]), ['ABC']); assert.equal(r.diagnostics.days[0].excludedRows, 2);
  const absent = fixture().run({ symbolsByDay: {} }); assert.deepEqual(absent.references[DAY], {}); assert.equal(absent.diagnostics.status, 'PARTIAL');
  const noScope = fixture().run({ symbolsByDay: undefined }); assert.equal(noScope.diagnostics.days[0].membershipScope, 'UNVERIFIED_STOCK_NAMES');
});
test('unknown or inconsistent calendar leaves prior date null rather than inventing one', () => {
  const calendars = [undefined, {}, { ...calendar, prevExchangeTradingDay: () => DAY }, { ...calendar, yearCovered: d => d !== PREV }, { ...calendar, sessionAt: d => ({ ...calendar.sessionAt(d), source: null }) }, { ...calendar, sessionAt: d => ({ ...calendar.sessionAt(d), calendarKnown: false }) }, { ...calendar, prevExchangeTradingDay: () => { throw Error('unavailable'); } }];
  for (const cal of calendars) { const r = fixture().run({ calendar: cal }); assert.equal(r.references[DAY].ABC.previousDay, null); assert.equal(r.references[DAY].ABC.previousDayBasis, 'UNKNOWN'); assert.equal(r.diagnostics.status, 'PARTIAL'); }
});
test('bad source row count and malformed identities are visible; arguments reject before I/O', () => {
  const j = snapshot(); j.bad = 2; j.rows.push(null); const r = fixture(j).run(); assert.equal(r.diagnostics.status, 'PARTIAL'); assert.equal(r.diagnostics.invalidRows, 1); assert.equal(r.references[DAY].ABC.prevClose, 100);
  for (const days of [[], [DAY, DAY], ['2026-02-30'], ['../../secret']]) assert.throws(() => loadReferences({ projectRoot: 'missing', days }), /days/);
  assert.throws(() => fixture().run({ symbolsByDay: { [DAY]: ['NIFTY'] } }), /membership/);
  assert.throws(() => fixture().run({ symbolsByDay: { [DAY]: ['ABC', 'ABC'] } }), /membership/);
});
