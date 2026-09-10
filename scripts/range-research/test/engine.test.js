'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { analyze, countVisits, rollingAtr, validateDataset } = require('../engine');

function bars(count = 180) {
  const start = Date.parse('2025-01-01T00:00:00Z');
  return Array.from({ length: count }, (_, index) => {
    const close = index % 30 < 20 ? 100 + (index % 5) : 112 + (index % 3);
    return { date: new Date(start + index * 86400000).toISOString().slice(0, 10), open: close, high: close + 1, low: close - 1, close, volume: 1000, source: 'fixture' };
  });
}

test('rejects synthetic data and unverified adjustments', () => {
  const result = validateDataset(bars().map((bar) => ({ ...bar, source: 'synthetic' })), { source: 'fixture', adjusted: false });
  assert.equal(result.ok, false);
  assert.ok(result.errors.includes('SYNTHETIC_DATA_REJECTED'));
  assert.ok(result.errors.includes('ADJUSTMENT_STATUS_UNVERIFIED'));
});

test('consecutive inside days are one visit', () => {
  const sample = [90, 100, 101, 102, 90, 89, 100, 101].map((close, index) => ({
    date: `2026-01-${String(index + 1).padStart(2, '0')}`, open: close, high: close + 1, low: close - 1, close, volume: 1,
  }));
  const visits = countVisits(sample, { lower: 99, upper: 103 }, rollingAtr(sample), 0.5, 2);
  assert.equal(visits.count, 2);
  assert.deepEqual(visits.segments.map((x) => [x.start, x.end]), [['2026-01-02', '2026-01-04'], ['2026-01-07', '2026-01-08']]);
});

test('publishes a candidate only after the data gate passes', () => {
  const result = analyze(bars(), { source: 'verified-fixture', adjusted: true });
  assert.ok(['VALID_RANGE_CANDIDATE', 'LOW_CONFIDENCE_RANGE'].includes(result.status));
  assert.equal(result.bars, 180);
  assert.ok(result.range.upper > result.range.lower);
  assert.ok(result.score.strength >= 0 && result.score.strength <= 100);
});
