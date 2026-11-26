'use strict';
const test = require('node:test'); const assert = require('node:assert');
const { classify } = require('../../backtest-s3/e23-r1');
const MIN = 60000, bar = (i, h, l, c) => ({ t: i * 3 * MIN, o: c, h, l, c });
test('signal before enough history is unknown, not vetoed', () => {
  const b = Array.from({ length: 10 }, (_, i) => bar(i, 101, 99, 100));
  assert.deepEqual(classify(b, 5 * 3 * MIN + 3 * MIN, 'UP', 100, 5), { veto: null, known: false });
});
test('flat chop below 0.6 ADR is CHOPPY; trending move is kept', () => {
  const flat = Array.from({ length: 40 }, (_, i) => bar(i, 100.2 + (i % 2) * 0.1, 99.8, 100 + (i % 2) * 0.1));
  assert.equal(classify(flat, 30 * 3 * MIN + 3 * MIN, 'UP', 100, 5).veto, 'CHOPPY');
  const up = Array.from({ length: 40 }, (_, i) => bar(i, 100 + i + 0.5, 100 + i - 0.5, 100 + i));
  assert.equal(classify(up, 30 * 3 * MIN + 3 * MIN, 'UP', 100, 5).veto, null);
});
