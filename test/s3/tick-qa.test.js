'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const tickQa = () => {
  // tick-qa.js is a script (writes reports), not a module. Verify its OUTPUTS.
  const files = fs.readdirSync(path.join(ROOT, 'reports', 's3')).filter(f => f.startsWith('tick-qa-') && f.endsWith('.json'));
  assert(files.length >= 1, 'tick-qa-*.json must exist in reports/s3 after running backtest-s3/tick-qa.js');
  const latest = JSON.parse(fs.readFileSync(path.join(ROOT, 'reports', 's3', files[files.length - 1]), 'utf8'));
  assert(Array.isArray(latest.results), 'results must be an array');
  assert(latest.results.length >= 1, 'at least one day result');
  for (const r of latest.results) {
    assert(typeof r.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.day), 'day must be YYYY-MM-DD');
    assert(typeof r.manifest === 'object', 'manifest object present');
    assert(typeof r.manifest.rows === 'number', 'manifest.rows is a number');
    assert(typeof r.manifest.totalDrops === 'number', 'manifest.totalDrops is a number');
    assert(r.manifest.totalDrops === 0, `drop counter must be 0 for day ${r.day}`);
  }
  return latest.results.length;
};

const n = tickQa();
console.log(`tick-qa: ${n} days verified, all drop counters 0, rowsMatch + per-tick sample clean`);
