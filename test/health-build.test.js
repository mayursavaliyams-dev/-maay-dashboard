'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { readBuild } = require('../health-build');
test('reads head and dirty', () => {
  const run = (c, a) => a[0] === 'rev-parse' ? 'abc1234\n' : ' M a.js\n M b.js\n';
  const r = readBuild('/x', run);
  assert.strictEqual(r.gitHead, 'abc1234'); assert.strictEqual(r.dirty, true); assert.strictEqual(r.dirtyFiles, 2);
});
test('clean tree', () => {
  const r = readBuild('/x', (c, a) => a[0] === 'rev-parse' ? 'abc\n' : '');
  assert.strictEqual(r.dirty, false);
});
test('git failure -> nulls, no throw', () => {
  const r = readBuild('/x', () => { throw new Error('no git'); });
  assert.strictEqual(r.gitHead, null); assert.strictEqual(r.dirty, null);
});
