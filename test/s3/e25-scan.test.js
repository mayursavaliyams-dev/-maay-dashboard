'use strict';
const test = require('node:test'), assert = require('node:assert');
const { measure } = require('../../backtest-s3/e25-scan');

test('E25 measure: fallMin, hit50, never fell, ticks before T0 / after end ignored', () => {
  const M = 60000, T0 = 1000 * M;
  const ticks = [{ t: T0 - M, ltp: 1 }, { t: T0 + M, ltp: 11 }, { t: T0 + 2 * M, ltp: 15 }, { t: T0 + 5 * M, ltp: 9.5 }, { t: T0 + 99 * M, ltp: 1 }];
  assert.deepStrictEqual(measure(10, T0, ticks, T0 + 50 * M), { ticksAfter: 3, fallMin: 5, neverFell: false, hit50: true, hit50Min: 2 });
  assert.deepStrictEqual(measure(10, T0, [{ t: T0 + M, ltp: 12 }], T0 + 50 * M), { ticksAfter: 1, fallMin: null, neverFell: true, hit50: false, hit50Min: null });
  assert.deepStrictEqual(measure(10, T0, [], T0 + 50 * M), { ticksAfter: 0, fallMin: null, neverFell: false, hit50: false, hit50Min: null });
});
