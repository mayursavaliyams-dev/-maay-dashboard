'use strict';
// @test:unit @test:regression
/* tools/alert-capture.js — offline, no network. */
const test = require('node:test');
const assert = require('node:assert');
const A = require('../tools/alert-capture');

test('firstAlerts: earliest entry alert per symbol and direction; after-the-fact rules ignored', () => {
  const m = A.firstAlerts([
    { symbol: 'HAL', dir: 1, hm: '10:33', source: 'ALERT milestone' },
    { symbol: 'HAL', dir: 1, hm: '09:40', source: 'ONE-SIDE' },
    { symbol: 'HAL', dir: 1, hm: '09:27', source: 'EMA 9/21 3m' },
    { symbol: 'HAL', dir: -1, hm: '11:00', source: 'EMA 9/21 5m' },
    { symbol: 'HAL', dir: 0, hm: '09:00', source: 'x' },
  ]);
  assert.deepStrictEqual(m.get('HAL|1'), { m: 567, hm: '09:27', source: 'EMA 9/21 3m', key: null });
  assert.strictEqual(m.get('HAL|-1').hm, '11:00');
});

test('fromAlert: entry = first print at/after alert, exit = best later print, late vs day low', () => {
  const s = [{ m: 555, t: 1, p: 100 }, { m: 560, t: 2, p: 90 }, { m: 567, t: 3, p: 120 }, { m: 600, t: 4, p: 240 }, { m: 610, t: 5, p: 200 }];
  const f = A.fromAlert(s, 566);
  assert.strictEqual(f.entry, 120); assert.strictEqual(f.entryHm, '09:27');
  assert.strictEqual(f.exitHi, 240); assert.strictEqual(f.exitHm, '10:00'); assert.strictEqual(f.x, 2);
  assert.strictEqual(f.dayLow, 90); assert.strictEqual(f.lateMin, 6); assert.strictEqual(f.aboveLowPct, 33.3);
  assert.strictEqual(A.fromAlert(s, 700), null);                 // no print after the alert
  assert.strictEqual(A.fromAlert(s, 610).x, null);               // entry is the last print: no later exit
});

test('build: board contract and best of side from the alert', () => {
  const series = new Map([
    ['HAL|CE|5050|2026-12-29', [{ m: 565, t: 1, p: 111 }, { m: 567, t: 2, p: 117 }, { m: 646, t: 3, p: 245.7 }]],
    ['HAL|CE|5100|2026-12-29', [{ m: 567, t: 1, p: 80 }, { m: 640, t: 2, p: 200 }]],
  ]);
  const out = A.build({ day: '2026-11-27', firstSeen: [{ symbol: 'HAL', dir: 1, hm: '09:27', source: 'EMA 9/21 3m' }], series,
    stockHl: { stocks: [{ sym: 'HAL', best: { type: 'CE', strike: 5050 } }] } });
  const r = out.rows[0];
  assert.strictEqual(r.CE.alertHm, '09:27'); assert.strictEqual(r.CE.board.strike, 5050); assert.strictEqual(r.CE.board.x, 2.1);
  assert.strictEqual(r.CE.top.strike, 5100); assert.strictEqual(r.CE.top.x, 2.5); assert.strictEqual(r.PE, null);
});
