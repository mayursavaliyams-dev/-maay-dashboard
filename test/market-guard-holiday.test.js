'use strict';
// ORDER-20261124-1420 item 1: the runner market guard (scripts/run-session.ps1) asks market-calendar.isHoliday().
// 2026-11-24 (Guru Nanak Jayanti) must not be a trading day; 2026-11-25 must be.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const mc = require('../market-calendar');

test('2026-11-24 is an NSE holiday / not a trading day', () => {
  assert.strictEqual(mc.isHoliday('2026-11-24'), true);
  assert.strictEqual(mc.isTradingDay('2026-11-24'), false);
});
test('2026-11-25 is a trading day', () => {
  assert.strictEqual(mc.isHoliday('2026-11-25'), false);
  assert.strictEqual(mc.isTradingDay('2026-11-25'), true);
});
test('run-session.ps1 market guard uses market-calendar isHoliday', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'run-session.ps1'), 'utf8');
  assert.match(src, /require\('\.\/market-calendar'\)\.isHoliday/);
});
