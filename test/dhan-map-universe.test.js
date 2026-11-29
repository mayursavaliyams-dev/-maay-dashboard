'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { mergeUniverse } = require('../tools/dhan-map-universe');

test('current dated F&O members are added without dropping static members', () => {
  const result = mergeUniverse(
    [{ s: 'OLDSTOCK', f: 1 }, { s: 'NOT_FNO', f: 0 }],
    { day: '2026-11-25', symbols: { ACUTAAS: { lot: 1 }, APARINDS: { lot: 2 } } },
  );
  assert.deepEqual(result.rows.map((row) => row.s), ['OLDSTOCK', 'ACUTAAS', 'APARINDS']);
  assert.equal(result.snapshotDay, '2026-11-25');
});

test('invalid or empty dated snapshots fail closed', () => {
  assert.throws(() => mergeUniverse([], { day: '2026-11-25', symbols: {} }), /empty/);
  assert.throws(() => mergeUniverse([], { day: 'bad', symbols: { ACUTAAS: {} } }), /invalid shape/);
  assert.throws(() => mergeUniverse([], { day: '2026-11-25', symbols: { 'bad symbol': {} } }), /invalid F&O symbol/);
});
