'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { FROZEN } = require('../../backtest-s3/e12b-run');
const { SUB } = require('../../backtest-s3/e12-run');

test('E12b keeps the 18 frozen E12 lanes and the frozen 12-month window', () => {
  assert.strictEqual(SUB.length, 18);
  assert.deepStrictEqual(FROZEN.window, { from: '2025-11-24', to: '2026-11-23' });
  assert.strictEqual(FROZEN.seed, 1412);
});
test('E12b has per-day checkpoint/resume + time budget (ORDER-1840)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'backtest-s3', 'e12b-run.js'), 'utf8');
  assert.match(src, /--budget-sec/); assert.match(src, /k: 'day'/); assert.match(src, /k: 'lane'/);
  assert.match(src, /ck\.day\[day\]/);
});
test('E12b is pre-registered and wired into the night script after E12-19/20', () => {
  const root = path.join(__dirname, '..', '..');
  assert.match(fs.readFileSync(path.join(root, 'backtest-s3', 'STRATEGY-S3-E12.md'), 'utf8'), /E12b/);
  const sh = fs.readFileSync(path.join(root, 'backtest-s3', 'night-e12x-e13.sh'), 'utf8');
  assert.ok(sh.indexOf('e12b-run.js') > sh.indexOf('e12x-run.js'));
});
