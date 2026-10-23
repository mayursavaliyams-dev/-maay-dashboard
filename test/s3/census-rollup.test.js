'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const rollup = () => {
  const files = fs.readdirSync(path.join(ROOT, 'reports', 's3')).filter(f => f.startsWith('census-rollup-') && f.endsWith('.json'));
  assert(files.length >= 1, 'census-rollup-*.json must exist in reports/s3 after running backtest-s3/census-rollup.js');
  const latest = JSON.parse(fs.readFileSync(path.join(ROOT, 'reports', 's3', files[files.length - 1]), 'utf8'));
  assert(Array.isArray(latest.rows), 'rows must be an array');
  assert(latest.rows.length >= 8, 'at least 8 census days expected (Jul 6 → Oct 21)');
  assert(latest.alerts1009 && typeof latest.alerts1009.p1p2 === 'number', 'alerts1009.p1p2 measured from the JSONL');
  assert(latest.alerts1009.p1p2 >= 1200, `P1/P2 count expected ~1,290, got ${latest.alerts1009.p1p2}`);
  assert(typeof latest.aggregate.totalMoves2x === 'number', 'aggregate.totalMoves2x is a number');
  return latest;
};

const r = rollup();
console.log(`census-rollup: ${r.rows.length} days, ${r.aggregate.totalMoves2x} total 2X moves, ${r.aggregate.daysWithBeatsRandom} days beat random p95`);
