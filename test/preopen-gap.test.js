'use strict';
// @test:unit @test:regression
const test = require('node:test');
const assert = require('node:assert');
const P = require('../tools/preopen-gap');
test('rowsFrom: gap vs previous close, imbalance from pending quantities', () => {
  const rows = P.rowsFrom({ NSE_EQ: { 2885: { last_price: 1410, ohlc: { open: 1414, close: 1390 }, buy_quantity: 300, sell_quantity: 100 }, 9: { last_price: 5 } } }, { 2885: 'RELIANCE' }, { RELIANCE: 1400 });
  assert.strictEqual(rows.length, 1); assert.strictEqual(rows[0].gapPct, 1); assert.strictEqual(rows[0].imb, 50); assert.strictEqual(rows[0].prevClose, 1400);
});
