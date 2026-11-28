'use strict';
// @test:unit @test:regression
/* tools/indirect-news.js make() — offline. */
const test = require('node:test');
const assert = require('node:assert');
const N = require('../tools/indirect-news');
const stats = { links: [
  { driver: 'crude', driverName: 'Brent crude', lag: 'next', thresholdPct: 1.84, sym: 'HINDPETRO', dir: -1, why: 'margins', status: 'USABLE', test: { n: 316, hit: 60.8, meanC2C: 0.7, meanO2C: 0.39, hitO2C: 58.9 } },
  { driver: 'crude', driverName: 'Brent crude', lag: 'next', thresholdPct: 1.84, sym: 'ONGC', dir: 1, why: 'producer', status: 'USABLE', test: { n: 316, hit: 58.9 } },
  { driver: 'nasdaq', driverName: 'Nasdaq', lag: 'next', thresholdPct: 1.01, sym: 'TCS', dir: 1, why: 'x', status: 'REJECTED', test: {} },
  { driver: 'silver', driverName: 'Silver', lag: 'next', thresholdPct: 1.41, sym: 'HINDZINC', dir: 1, why: 'y', status: 'WEAK', test: { n: 219, hit: 65.3, meanC2C: 0.6 } },
  { driver: 'silver', driverName: 'Silver', lag: 'next', thresholdPct: 1.41, sym: 'VEDL', dir: 1, why: 'y', status: 'WEAK', test: { n: 219, hit: 51, meanC2C: 0.1 } },
] };
const T = Date.parse('2026-11-30T08:00:00+05:30');

test('big crude up → HINDPETRO negative, ONGC positive; rejected links never used', () => {
  const r = N.make({ stats, moves: { crude: { pct: 2.9 }, nasdaq: { pct: 3 } }, now: T });
  assert.deepStrictEqual(r.map((x) => [x.fno, x.sentiment]), [['HINDPETRO', 'negative'], ['ONGC', 'positive']]);
  assert.ok(r[0].headline.includes('Brent crude +2.90%')); assert.strictEqual(r[0].via, 'bot-made'); assert.strictEqual(r[0].key, 'm-crude-HINDPETRO-2026-11-30-d');
});
test('below threshold → nothing; weak link is labelled weak', () => {
  assert.strictEqual(N.make({ stats, moves: { crude: { pct: 1.0 } }, now: T }).length, 0);
  const w = N.make({ stats, moves: { silver: { pct: -2 } }, now: T });
  assert.strictEqual(w.length, 1); assert.strictEqual(w[0].sentiment, 'negative'); assert.ok(w[0].headline.includes('નબળો સંબંધ'));   // VEDL weak link with a failing recent period is not used
});

test('headline "crude rises" makes early rows; skipped when the price row exists or the rule is negated', () => {
  const news = [{ at: T - 30 * 60e3, title: 'Oil jumps as OPEC extends cuts', time: '07:30', source: 'X', rules: ['crude rises −1.5'] },
    { at: T - 30 * 60e3, title: 'Oil does not rise', rules: ['NOT crude rises'] }, { at: T - 5 * 3600e3, title: 'old', rules: ['crude falls +1.5'] }];
  const h = N.fromHeadlines({ stats, news, now: T });
  assert.deepStrictEqual(h.map((x) => [x.fno, x.sentiment]), [['HINDPETRO', 'negative'], ['ONGC', 'positive']]);
  assert.ok(h[0].headline.includes('ભાવ હજી ન ચાલ્યો'));
  const priceRows = N.make({ stats, moves: { crude: { pct: 2.5 } }, now: T });
  assert.strictEqual(N.fromHeadlines({ stats, news, priceRows, now: T }).length, 0);
});
