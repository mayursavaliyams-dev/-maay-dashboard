'use strict';
const test = require('node:test'); const assert = require('node:assert');
const { to3m } = require('../../backtest-s3/e23-run');
test('to3m groups 1-min bars into 3-min OHLC', () => {
  const t = Date.UTC(2026, 0, 5, 4, 0); const m = 60000;
  const r = to3m([{ t, o: 1, h: 3, l: 1, c: 2 }, { t: t + m, o: 2, h: 5, l: 2, c: 4 }, { t: t + 2 * m, o: 4, h: 4, l: 0, c: 1 }, { t: t + 3 * m, o: 1, h: 2, l: 1, c: 2 }]);
  assert.equal(r.length, 2); assert.deepEqual([r[0].o, r[0].h, r[0].l, r[0].c], [1, 5, 0, 1]);
});
