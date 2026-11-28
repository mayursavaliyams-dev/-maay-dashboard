'use strict';
const test = require('node:test'); const assert = require('node:assert');
const N = require('../../backtest-s3/e20-nifty-mom');
const MIN = 60000, d0 = Date.parse('2026-06-01T00:00:00Z');
function day(open, c44, o1500, last) {
  const bars = [];
  for (let m = 0; m <= 374; m++) bars.push({ t: d0 + m * MIN, o: open, h: open, l: open, c: open });
  bars[0].o = open; bars[29].c = c44; bars[345].o = o1500; bars[374].c = last;
  return bars;
}
test('signal up/down/zero', () => {
  assert.strictEqual(N.signal(day(100, 101, 100, 100), d0).side, 1);
  assert.strictEqual(N.signal(day(100, 99, 100, 100), d0).side, -1);
  assert.strictEqual(N.signal(day(100, 100, 100, 100), d0), null);
});
test('simDay long and short with cost', () => {
  const up = N.simDay(day(100, 101, 100, 101), d0); assert.strictEqual(up.side, 'UP'); assert.ok(Math.abs(up.gross - 1) < 1e-9); assert.ok(Math.abs(up.net - 0.97) < 1e-9);
  const dn = N.simDay(day(100, 99, 100, 101), d0); assert.strictEqual(dn.side, 'DOWN'); assert.ok(Math.abs(dn.gross + 1) < 1e-9);
});
test('missing entry bar or signal bar -> null; uses last close when 15:29 absent', () => {
  const b = day(100, 101, 100, 101); assert.strictEqual(N.simDay(b.filter((x) => x.t !== d0 + 345 * MIN), d0), null);
  assert.strictEqual(N.simDay(b.filter((x) => x.t !== d0 + 29 * MIN), d0), null);
  const c = day(100, 101, 100, 101).slice(0, 374); c[c.length - 1].c = 100.5; assert.strictEqual(N.simDay(c, d0).exit, 100.5);
});
test('forceSide overrides signal', () => { assert.strictEqual(N.simDay(day(100, 101, 100, 101), d0, { forceSide: -1 }).side, 'DOWN'); });
