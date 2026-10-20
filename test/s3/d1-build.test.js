'use strict';
/** test/s3/d1-build.test.js — backtest-s3/d1-build.py window maths, labels and option SQL on synthetic rows (its --selftest; 0 network, no lake read). */
const assert = require('assert');
const path = require('path');
const { spawnSync } = require('child_process');

const r = spawnSync('python', [path.join(__dirname, '..', '..', 'backtest-s3', 'd1-build.py'), '--selftest'], { encoding: 'utf8' });
process.stdout.write(r.stdout || '');
if (r.status !== 0) process.stderr.write(r.stderr || (r.error && r.error.message) || '');
assert.strictEqual(r.status, 0, 'd1-build.py --selftest exits 0');
assert.ok(/d1-build selftest: (\d+)\/\1 passed/.test(r.stdout), 'every selftest check passed');
