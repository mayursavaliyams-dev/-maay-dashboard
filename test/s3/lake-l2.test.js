'use strict';
/** test/s3/lake-l2.test.js — backtest-s3/lake/build_l2.py on a tiny synthetic lake (its --selftest; temp dir, 0 network). */
const assert = require('assert');
const path = require('path');
const { spawnSync } = require('child_process');

const r = spawnSync('python', [path.join(__dirname, '..', '..', 'backtest-s3', 'lake', 'build_l2.py'), '--selftest'], { encoding: 'utf8' });
process.stdout.write(r.stdout || '');
if (r.status !== 0) process.stderr.write(r.stderr || (r.error && r.error.message) || '');
assert.strictEqual(r.status, 0, 'build_l2.py --selftest exits 0');
assert.ok(/lake-l2 selftest: (\d+)\/\1 passed/.test(r.stdout), 'every selftest check passed');
