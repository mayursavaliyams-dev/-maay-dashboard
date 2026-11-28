'use strict';
const test = require('node:test'), assert = require('node:assert');
const X = require('../../backtest-s3/e23-rules');
const bar = (c, h, l) => ({ t: 0, o: c, c, h: h === undefined ? c + 0.1 : h, l: l === undefined ? c - 0.1 : l });
const flat = (n, v = 100) => Array.from({ length: n }, () => bar(v));

test('er: straight line = 1, zigzag low, short = null', () => {
  const up = Array.from({ length: 25 }, (_, i) => bar(100 + i));
  assert.strictEqual(X.er(up, 24), 1);
  const zz = Array.from({ length: 25 }, (_, i) => bar(100 + (i % 2)));
  assert.ok(X.er(zz, 24) < 0.1);
  assert.strictEqual(X.er(up, 5), null);
  assert.strictEqual(X.er(flat(25), 24), 0);
});
test('isTrap UP: sweep then closes back inside = trap; closes staying above = not', () => {
  const b = flat(22); b.push(bar(100.05, 101, 100)); b.push(bar(100.0)); // sweep high 101 > 100.1, close inside
  assert.strictEqual(X.isTrap(b, b.length - 1, 'UP'), true);
  const c = flat(22); c.push(bar(101.5, 101.6, 100)); c.push(bar(101.6, 101.6, 101.5));
  assert.strictEqual(X.isTrap(c, c.length - 1, 'UP'), false);
});
test('isTrap DOWN mirror', () => {
  const b = flat(22); b.push(bar(99.95, 100, 99)); b.push(bar(100.0));
  assert.strictEqual(X.isTrap(b, b.length - 1, 'DOWN'), true);
});
test('isChoppy needs low ER and small move/ADR', () => {
  const zz = Array.from({ length: 25 }, (_, i) => bar(100 + (i % 2) * 0.1));
  assert.strictEqual(X.isChoppy(zz, 24, 100, 5), true);
  assert.strictEqual(X.isChoppy(zz, 24, 90, 5), false); // move/ADR large
  assert.strictEqual(X.isChoppy(zz, 24, 100, 0), false);
  assert.strictEqual(X.r1Veto(zz, 24, 'UP', 100, 5), 'CHOPPY');
});
test('camarilla formula', () => {
  const l = X.camarilla(110, 90, 100);
  assert.ok(Math.abs(l.H3 - 105.5) < 1e-9 && Math.abs(l.H4 - 111) < 1e-9 && Math.abs(l.L3 - 94.5) < 1e-9 && Math.abs(l.L4 - 89) < 1e-9);
});
test('camEvents: break up, reject H3, first per type only', () => {
  const lv = X.camarilla(110, 90, 100);
  const bars = [bar(100), bar(104.9, 105.8, 104.5), bar(111.5, 111.6, 110), bar(112, 112.1, 111)];
  const ev = X.camEvents(bars, lv);
  assert.deepStrictEqual(ev.map((e) => e.type + ':' + e.i), ['REJECT_H3:1', 'BREAK_UP:2']);
});
test('soup: sweep high then close back in => enter DOWN; no sweep => null', () => {
  const b = flat(22); b.push(bar(100.0, 101, 100)); b.push(bar(100.0));
  const s = X.soup(b); assert.strictEqual(s.entryDir, 'DOWN'); assert.strictEqual(s.sweepI, 22);
  assert.strictEqual(X.soup(flat(30)), null);
});
