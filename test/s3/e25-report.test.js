'use strict';
const test = require('node:test'), assert = require('node:assert');
const { table } = require('../../backtest-s3/e25-report');

test('E25 report: clean days only, never-fell ranks high, n<30 -> null window', () => {
  const row = (fallMin, hit50) => ({ rule: 'cand2x', ticksAfter: 5, fallMin, hit50, hit50Min: hit50 ? 3 : null });
  const rows = []; for (let i = 0; i < 40; i++) rows.push(row(i < 10 ? 2 : i < 30 ? 8 : null, i % 4 === 0));
  const t = table({ '2026-11-05': { truncatedFiles: [], rows: [...rows, { rule: 'cand2x', ticksAfter: 0 }] }, '2026-11-06': { truncatedFiles: ['x'], rows: [row(1, false)] } });
  const c = t.cand2x;
  assert.strictEqual(c.alerts, 42); assert.strictEqual(c.measured, 41); assert.strictEqual(c.truncatedDayExcluded, 1); assert.strictEqual(c.n, 40);
  assert.strictEqual(c.neverFellPct, 25); assert.strictEqual(c.hit50Pct, 25); assert.strictEqual(c.buyWindowMin, 6); // p25 interpolated 2 + 0.75*(8-2) = 6.5 -> floor 6 assert.strictEqual(c.label, 'PRELIMINARY');
  const s = table({ d: { truncatedFiles: [], rows: [row(4, false)] } }).cand2x; assert.strictEqual(s.buyWindowMin, null); assert.strictEqual(s.label, 'INSUFFICIENT_N');
});
