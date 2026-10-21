'use strict';
/** test/s3/d1-parity.test.js — backtest-s3/d1-parity.py Wilder ATR, BIG / GAP labels, F17 window, VIX buckets, R6 contract value and the F26 window on synthetic rows (its --selftest; 0 network, no lake read). */
const assert = require('assert');
const path = require('path');
const { spawnSync } = require('child_process');

const r = spawnSync('python', [path.join(__dirname, '..', '..', 'backtest-s3', 'd1-parity.py'), '--selftest'], { encoding: 'utf8' });
process.stdout.write(r.stdout || '');
if (r.status !== 0) process.stderr.write(r.stderr || (r.error && r.error.message) || '');
assert.strictEqual(r.status, 0, 'd1-parity.py --selftest exits 0');
assert.ok(/d1-parity selftest: (\d+)\/\1 passed/.test(r.stdout), 'every selftest check passed');
