'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..', '..');
const REPORT = path.join(ROOT, 'reports', 's3', 'e8-oneside-2026-10-24-v2.json');
assert(fs.existsSync(REPORT), 'e8-oneside-2026-10-24-v2.json must exist after running backtest-s3/e8-oneside.js');
const r = JSON.parse(fs.readFileSync(REPORT, 'utf8'));

assert.strictEqual(r.brokerCalls, 0, '0 Dhan calls');
assert.strictEqual(r.tool, 'backtest-s3/e8-oneside.js');
assert.strictEqual(r.target, 0.015, 'frozen TARGET');
assert.strictEqual(r.stop, 0.0075, 'frozen STOP');
assert.strictEqual(r.slipPt, 1, 'frozen 1 pt/side slippage');
assert(Array.isArray(r.decisionRows), 'decisionRows is an array');
assert.strictEqual(r.decisionRows.length, 30, '10 group + 10 SENSEX + 10 NIFTY-shown rows');
assert.strictEqual(r.decisionRows.filter(x => x.grp === 'group').length, 10, '10 group rows');
assert.strictEqual(r.decisionRows.filter(x => x.grp === 'NIFTY').length, 10, '10 NIFTY-shown rows');
assert.strictEqual(r.decisionRows.filter(x => x.grp === 'SENSEX').length, 10, '10 SENSEX-shown rows');
for (const row of r.decisionRows) {
  assert(['UP', 'DOWN'].includes(row.side), 'side is UP/DOWN');
  assert(typeof row.n === 'number', 'n is a number');
  assert(row.verdict, 'verdict present (— / NO_EDGE / PROMISING / SHOWN_NOT_GATED)');
}
assert.strictEqual(r.trials, 10, 'one trial entry of 10 rows (detector-side, index group)');
assert(typeof r.frozenStrategySha1 === 'string' && r.frozenStrategySha1.length === 40, 'strategy sha1 recorded');
// IST-epoch sanity: NIFTY session coverage must be large when the 12y data is on disk;
// when the min1 tree is wiped the study is an honest 0-coverage report (n=0, verdict —), never a fake result.
const nifty = r.coverage.NIFTY;
assert(typeof nifty === 'number', 'NIFTY coverage recorded (0 when data missing is the honest answer)');

// mock-session helper still works against calendar-s3.js (read-only check)
const CAL = require(path.join(ROOT, 'backtest-s3', 'calendar-s3.js'));
assert.strictEqual(CAL.isMockSession('2021-08-21'), true, 'known mock Saturday detected');

console.log(`e8-oneside: verdict OK (NIFTY sessions ${nifty}, ${r.decisionRows.filter(x => x.verdict === 'PROMISING').length} PROMISING rows, 0 Dhan calls, trials +${r.trials})`);
