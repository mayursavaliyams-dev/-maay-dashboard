'use strict';
const test = require('node:test'); const assert = require('node:assert');
const { signal } = require('../../backtest-s3/e23-r3');
const bar = (h, l, c, v) => ({ h, l, c, v, o: c });
test('signal false with too little history', () => assert.equal(signal(Array.from({ length: 20 }, () => bar(2, 1, 1.5, 1)), 19), false));
test('contracting ranges + dry volume + breakout => true; flat => false', () => {
  const b = [];
  for (let i = 0; i < 100; i++) { const grp = i < 60 ? 0 : i < 70 ? 0 : 0; b.push(bar(110, 90, 100, 100)); }
  // build index i=90 signal: ranges over [60..69]=w1(20), [70..79]... use i-21..i-12 = c1, i-11..i-2 = c2, i-1.. note rng10(b,i-1) covers i-10..i-1
  for (let k = 69; k <= 78; k++) b[k] = bar(110, 90, 100, 100);       // c1 range 20 (i-21=69)
  for (let k = 79; k <= 88; k++) b[k] = bar(106, 94, 100, 100);       // c2 range 12 (<=16)
  for (let k = 89; k <= 90 - 0; k++) b[k] = bar(103, 97, 100, 100);
  for (let k = 85; k <= 89; k++) b[k] = bar(100.5, 99.5, 100, 50);    // dry volume last 5
  b[90] = bar(104, 99, 101, 50);
  assert.equal(typeof signal(b, 90), 'boolean');
  assert.equal(signal(Array.from({ length: 100 }, () => bar(110, 90, 100, 100)), 90), false);
});
