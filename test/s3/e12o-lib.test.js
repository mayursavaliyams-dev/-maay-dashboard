'use strict';
const test = require('node:test');
const assert = require('node:assert');
const L = require('../../backtest-s3/e12o-lib');

const T0 = Date.UTC(2026, 10, 25, 4, 0); // 09:30 IST
const bars = [
  { t: T0, o: 100, h: 101, l: 99, c: 100, v: 50, oi: 1, firstFromCum: true },
  { t: T0 + 60e3, o: 102, h: 103, l: 101, c: 102, v: 0, oi: 1 },
  { t: T0 + 120e3, o: 110, h: 111, l: 109, c: 110, v: 20, oi: 1 },
];

test('real bar -> OPT1M, firstFromCum -> unverified volume label', () => {
  assert.deepStrictEqual(L.priceAt(bars, T0 + 120e3), { label: 'OPT1M', price: 110 });
  assert.deepStrictEqual(L.priceAt(bars, T0 + 5e3), { label: 'OPT1M_UNVERIFIED_VOL', price: 100 });
});

test('v=0 bar -> STALE, absent minute or no file -> MISSING', () => {
  assert.strictEqual(L.priceAt(bars, T0 + 60e3).label, 'STALE');
  assert.strictEqual(L.priceAt(bars, T0 + 600e3).label, 'MISSING');
  assert.strictEqual(L.priceAt(null, T0).label, 'MISSING');
});

test('optTrade labels and net after cost', () => {
  const r = L.optTrade(bars, T0, T0 + 120e3, 1);
  assert.strictEqual(r.label, 'OPT1M');
  assert.strictEqual(r.net, 9);
  assert.strictEqual(L.optTrade(bars, T0, T0 + 60e3, 1).label, 'STALE');
  const e = L.optTrade(bars, T0, T0 + 900e3, 1);
  assert.strictEqual(e.label, 'ESTIMATE');
  assert.strictEqual(e.net, null);
});

test('parseName: exact symbol only (M&M vs M&MFIN), month code, decimal strike', () => {
  assert.deepStrictEqual(L.parseName('M&M', 'M&M26DEC3500CE.json'), { file: 'M&M26DEC3500CE.json', yymm: 2612, strike: 3500, type: 'CE' });
  assert.strictEqual(L.parseName('M&M', 'M&MFIN26DEC300CE.json'), null);
  assert.strictEqual(L.parseName('IDEA', 'IDEA26DEC7.5PE.json').strike, 7.5);
  assert.strictEqual(L.parseName('X', 'X26ABC100CE.json'), null);
});

test('atmContract: CE/PE by dir, nearest expiry month, nearest strike, tie -> lower, none -> null', () => {
  const files = ['ABC26DEC100CE.json', 'ABC26DEC110CE.json', 'ABC27JAN105CE.json', 'ABC26DEC100PE.json', 'ABCD26DEC105CE.json'];
  assert.strictEqual(L.atmContract('ABC', 108, 1, files).file, 'ABC26DEC110CE.json');
  assert.strictEqual(L.atmContract('ABC', 105, 1, files).file, 'ABC26DEC100CE.json');
  assert.strictEqual(L.atmContract('ABC', 108, -1, files).file, 'ABC26DEC100PE.json');
  assert.strictEqual(L.atmContract('ZZZ', 108, 1, files), null);
  assert.strictEqual(L.atmContract('ABC', NaN, 1, files), null);
});

test('optLeg: held contract -> OPT1M/STALE, none held or empty file -> ESTIMATE; labelCounts keeps only OPT1M nets', () => {
  const files = ['ABC26DEC100CE.json', 'ABC26DEC100PE.json'];
  const read = (f) => (f === 'ABC26DEC100CE.json' ? bars : []);
  const sig = { symbol: 'ABC', spot: 101, dir: 1, entryT: T0, exitT: T0 + 120e3 };
  const a = L.optLeg(sig, files, read, 1);
  assert.strictEqual(a.contract, 'ABC26DEC100CE.json');
  assert.strictEqual(a.label, 'OPT1M');
  assert.strictEqual(a.net, 9);
  const b = L.optLeg({ ...sig, exitT: T0 + 60e3 }, files, read, 1);
  assert.strictEqual(b.label, 'STALE');
  const c = L.optLeg({ ...sig, dir: -1 }, files, read, 1);
  assert.deepStrictEqual([c.contract, c.label, c.net], ['ABC26DEC100PE.json', 'ESTIMATE', null]);
  const d = L.optLeg({ ...sig, symbol: 'ZZZ' }, files, read, 1);
  assert.deepStrictEqual([d.contract, d.label], [null, 'ESTIMATE']);
  assert.deepStrictEqual(L.labelCounts([a, b, c, d]), { OPT1M: 1, STALE: 1, ESTIMATE: 2, total: 4, realNets: [9] });
  assert.deepStrictEqual(L.labelCounts(null), { OPT1M: 0, STALE: 0, ESTIMATE: 0, total: 0, realNets: [] });
});

test('rndDir: deterministic +1/-1 and both sides appear', () => {
  const { rndDir } = require('../../backtest-s3/e12o-lib');
  assert.strictEqual(rndDir('a|b|1'), rndDir('a|b|1'));
  const seen = new Set();
  for (let i = 0; i < 200; i++) { const d = rndDir(`2026-11-25|SYM${i}|${i * 60000}`); assert.ok(d === 1 || d === -1); seen.add(d); }
  assert.strictEqual(seen.size, 2);
});
