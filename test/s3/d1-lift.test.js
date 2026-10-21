'use strict';
/** test/s3/d1-lift.test.js — backtest-s3/d1-lift.py quintile buckets, Wilson CI, BH-FDR and the confirm-list rule on synthetic rows (its --selftest; 0 network, no lake read). */
const assert = require('assert');
const path = require('path');
const { spawnSync } = require('child_process');

const r = spawnSync('python', [path.join(__dirname, '..', '..', 'backtest-s3', 'd1-lift.py'), '--selftest'], { encoding: 'utf8' });
process.stdout.write(r.stdout || '');
if (r.status !== 0) process.stderr.write(r.stderr || (r.error && r.error.message) || '');
assert.strictEqual(r.status, 0, 'd1-lift.py --selftest exits 0');
assert.ok(/d1-lift selftest: (\d+)\/\1 passed/.test(r.stdout), 'every selftest check passed');
