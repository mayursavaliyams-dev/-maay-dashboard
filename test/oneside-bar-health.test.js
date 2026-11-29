'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { build } = require('../oneside/bar-health');

test('bar coverage stays pending until 09:20 IST', () => {
  assert.equal(build({ minute: 9 * 60 + 19, symbols: ['A'], bars: new Map() }).status, 'PENDING');
});

test('zero-bar eligible symbols become a named health gap at 09:20 IST', () => {
  const result = build({ minute: 9 * 60 + 20, symbols: ['APARINDS', 'ACUTAAS'], bars: new Map([['APARINDS', [{ t: 1 }]]]) });
  assert.equal(result.status, 'GAP');
  assert.equal(result.expected, 2);
  assert.equal(result.withBars, 1);
  assert.deepEqual(result.missingSymbols, ['ACUTAAS']);
});

test('complete coverage and unavailable universe are distinct states', () => {
  assert.equal(build({ minute: 560, symbols: ['A'], bars: new Map([['A', [{ t: 1 }]]]) }).status, 'OK');
  assert.equal(build({ minute: 560, symbols: [], bars: new Map() }).status, 'UNIVERSE_UNAVAILABLE');
});
