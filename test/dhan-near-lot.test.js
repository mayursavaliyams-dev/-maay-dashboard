'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { nearLot, istToday } = require('../tools/dhan-near-lot.js');

test('nearest unexpired expiry wins over a revised far-month lot', () => {
  // APOLLOHOSP shape from the 2026-11-23 NSE FO bhavcopy: Nov/Dec 125, Jan 75
  const m = { '2027-01-25': 75, '2026-11-24': 125, '2026-12-29': 125 };
  assert.strictEqual(nearLot(m, '2026-11-23'), 125);
});

test('expired contracts are skipped; expiry day itself still counts', () => {
  const m = { '2026-11-24': 2625, '2026-12-29': 2625, '2027-01-25': 1250 };
  assert.strictEqual(nearLot(m, '2026-11-24'), 2625);
  assert.strictEqual(nearLot(m, '2027-01-01'), 1250);
  assert.strictEqual(nearLot(m, '2027-02-01'), null);
});

test('bad input fails closed to null', () => {
  assert.strictEqual(nearLot(null, '2026-11-23'), null);
  assert.strictEqual(nearLot({}, '2026-11-23'), null);
  assert.strictEqual(nearLot('x', '2026-11-23'), null);
  assert.strictEqual(nearLot({ 'bad-date': 10 }, '2026-11-23'), null);
});

test('non-positive / non-numeric lot skipped to next expiry', () => {
  const m = { '2026-11-24': 0, '2026-12-29': 'abc', '2027-01-25': 450 };
  assert.strictEqual(nearLot(m, '2026-11-23'), 450);
});

test('istToday is IST date (UTC+5:30)', () => {
  assert.strictEqual(istToday(Date.UTC(2026, 10, 27, 18, 31)), '2026-11-28');
  assert.strictEqual(istToday(Date.UTC(2026, 10, 27, 18, 29)), '2026-11-27');
});
