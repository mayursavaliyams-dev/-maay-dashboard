'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { loadInputs } = require('../tools/stock-weekly-inputs');
const D1 = '2026-11-02', D2 = '2026-11-03';
const T = Date.parse(D1 + 'T03:45:00Z');
const snapshot = (day = D1) => ({ day, fetchedAt: day + 'T03:00:00Z', source: { lots: 'https://nsearchives.nseindia.com/content/fo/fo_mktlots.csv', ban: 'https://nsearchives.nseindia.com/content/fo/fo_secban.csv' }, symbols: { ABC: { lot: 100, lotMonth: 'NOV-26' } }, banDate: day, banDateMatchesDay: true, banned: [] });
const cache = (key = 'ABC') => ({ v: 2, vendor: 'dhan', key, lastDay: D1, savedAt: D2 + 'T01:00:00Z', rows: [[T, 100, 102, 99, 101, 20], [T + 60000, 101, 103, 100, 102, 0]] });
function fixture() {
  // Isolated fixtures intentionally remain in the temporary directory; no deletion.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stock-weekly-inputs-'));
  const write = (relative, value) => { const f = path.join(root, relative); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof value === 'string' ? value : JSON.stringify(value)); };
  write('data/fo-eligibility/' + D1 + '.json', snapshot());
  write('data/ema-scanner/warm/ABC.1m.json', cache());
  return { root, write, run: (days = [D1]) => loadInputs({ projectRoot: root, days }) };
}

test('loads only dated membership and exact Dhan cache, preserving zero volume and hashes', () => {
  const f = fixture();
  f.write('data/stock-universe.json', '{NOT READ');
  f.write('.env', 'DO_NOT_READ');
  const r = f.run();
  assert.deepEqual(Object.keys(r.symbols), ['ABC']);
  assert.equal(r.diagnostics.status, 'COMPLETE_INPUTS');
  assert.deepEqual(r.symbols.ABC.rows[1], { t: T + 60000, o: 101, h: 103, l: 100, c: 102, v: 0 });
  assert.equal(r.symbols.ABC.provenance.kind, 'OFFICIAL_1M');
  assert.equal(r.symbols.ABC.eligibilityByDay[D1].asOf, D1 + 'T03:00:00Z');
  assert.equal(r.symbols.ABC.eligibilityByDay[D1].lot, 100);
  assert.equal(r.manifest.length, 2);
  for (const m of r.manifest) {
    const b = fs.readFileSync(path.join(f.root, m.path));
    assert.equal(m.sha256, crypto.createHash('sha256').update(b).digest('hex'));
    assert.equal(m.bytes, b.length);
  }
});

test('missing membership day stays unknown and has a missing-file manifest entry', () => {
  const r = fixture().run([D1, D2]);
  assert.equal(r.diagnostics.status, 'PARTIAL');
  assert.deepEqual(r.symbols.ABC.eligibilityByDay[D2], { asOf: null, eligible: null, banned: null, lot: null });
  assert.deepEqual(r.manifest.find((m) => m.path.includes(D2)), { path: 'data/fo-eligibility/' + D2 + '.json', sha256: null, bytes: null });
});

test('union retains changing membership, dated bans and later asOf without backdating', () => {
  const f = fixture(), s = snapshot(D2);
  s.fetchedAt = D2 + 'T05:15:00Z'; s.symbols = { XYZ: { lot: 75, lotMonth: 'NOV-26' } }; s.banned = ['XYZ'];
  f.write('data/fo-eligibility/' + D2 + '.json', s);
  f.write('data/ema-scanner/warm/XYZ.1m.json', cache('XYZ'));
  const r = f.run([D2, D1]);
  assert.deepEqual(Object.keys(r.symbols), ['ABC', 'XYZ']);
  assert.equal(r.symbols.ABC.eligibilityByDay[D2].eligible, false);
  assert.equal(r.symbols.XYZ.eligibilityByDay[D2].banned, true);
  assert.equal(r.symbols.XYZ.eligibilityByDay[D2].asOf, s.fetchedAt);
});

test('invalid whole snapshots fail closed, never using their membership', () => {
  const cases = [s => { s.day = D2; }, s => { s.fetchedAt = D2 + 'T03:00:00Z'; }, s => { s.fetchedAt = '2026-11-01T18:00:00Z'; }, s => { s.banDate = D2; }, s => { s.banDateMatchesDay = false; }, s => { s.banned = null; }, s => { s.banned = ['ABC', 'ABC']; }, s => { s.symbols.ABC.lot = 0; }, s => { s.symbols.ABC.lot = '100'; }, s => { s.symbols.ABC.lotMonth = 'unknown'; }, s => { s.symbols = { NIFTY: { lot: 65, lotMonth: 'NOV-26' } }; }, s => { s.symbols = []; }, s => { s.source = null; }];
  for (const change of cases) {
    const f = fixture(), s = snapshot(); change(s); f.write('data/fo-eligibility/' + D1 + '.json', s);
    const r = f.run(); assert.equal(r.diagnostics.status, 'PARTIAL'); assert.deepEqual(r.symbols, {}); assert.equal(r.manifest.length, 1);
  }
});

test('missing cache retains symbol and unknown provenance', () => {
  const f = fixture(), s = snapshot(); s.symbols = { XYZ: { lot: 100, lotMonth: 'NOV-26' } };
  f.write('data/fo-eligibility/' + D1 + '.json', s);
  const r = f.run(); assert.deepEqual(r.symbols.XYZ.rows, []); assert.equal(r.symbols.XYZ.provenance, null); assert.equal(r.manifest[1].sha256, null);
});

test('cache identity, metadata and invalid rows fail closed with no row filling', () => {
  const cases = [j => { j.v = 1; }, j => { j.vendor = 'upstox'; }, j => { j.key = 'XYZ'; }, j => { j.lastDay = '2026-02-30'; }, j => { j.savedAt = 'invalid'; }, j => { j.rows = {}; }, j => { j.rows[0].push(5); }, j => { j.rows[0][5] = null; }, j => { j.rows[0][5] = -1; }, j => { j.rows[0][2] = 90; }, j => { j.rows[0][0] += 1; }, j => { j.rows[1][0] = j.rows[0][0]; }, j => { j.rows.reverse(); }, j => { j.savedAt = D1 + 'T03:45:30Z'; }];
  for (const change of cases) {
    const f = fixture(), j = cache(); change(j); f.write('data/ema-scanner/warm/ABC.1m.json', j);
    const r = f.run(); assert.deepEqual(r.symbols.ABC.rows, []); assert.equal(r.symbols.ABC.provenance, null); assert.equal(r.diagnostics.status, 'PARTIAL'); assert.ok(r.diagnostics.caches[0].errors.length);
  }
});

test('malformed JSON, empty arrays and filename collisions remain explicit', () => {
  const f = fixture(); f.write('data/ema-scanner/warm/ABC.1m.json', '{bad');
  assert.equal(f.run().diagnostics.caches[0].status, 'INVALID');
  const j = cache(); j.rows = []; f.write('data/ema-scanner/warm/ABC.1m.json', j);
  assert.equal(f.run().diagnostics.caches[0].status, 'EMPTY');
  const s = snapshot(); s.symbols = { 'A&B': { lot: 1, lotMonth: 'NOV-26' }, A_B: { lot: 1, lotMonth: 'NOV-26' } };
  f.write('data/fo-eligibility/' + D1 + '.json', s);
  assert.ok(f.run().diagnostics.caches.every((x) => x.errors[0].includes('collision')));
});

test('invalid requested dates are rejected before source reads', () => {
  for (const days of [[], [D1, D1], ['2026-02-30'], ['../secret'], null]) assert.throws(() => loadInputs({ projectRoot: 'not-present', days }), /days/);
  assert.throws(() => loadInputs({ days: [D1] }), /projectRoot/);
});
