'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { verdict, priorProfiles, FROZEN } = require('../../backtest-s3/e19-run');
test('verdict NO TRADES and frozen seed/cells', () => {
  assert.strictEqual(verdict([], [], null).verdict, 'NO TRADES');
  assert.strictEqual(FROZEN.seed, 1419);
  assert.strictEqual(FROZEN.cells, 2);
});
test('priorProfiles takes only the last 14 earlier sessions', () => {
  const sessions = []; for (let i = 1; i <= 20; i++) sessions.push('2026-05-' + String(i).padStart(2, '0'));
  const prof = { A: {} }; sessions.forEach((d, i) => { prof.A[d] = [i]; });
  const out = priorProfiles(prof, sessions, 'A', '2026-05-18');
  assert.strictEqual(out.length, 14);
  assert.deepStrictEqual(out[13], [16]);
  assert.deepStrictEqual(priorProfiles(prof, sessions, 'B', '2026-05-18'), []);
});
