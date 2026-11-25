'use strict';
const test = require('node:test'); const assert = require('node:assert');
const { P, orVolume, rvol, rankTop, simOrb } = require('../../backtest-s3/e18-orb');
const M = 60000, d0 = Date.UTC(2026, 10, 2, 3, 45);
const mk = (i, o, h, l, c, v = 100) => ({ t: d0 + i * M, o, h, l, c, v });
function day(fn) { const a = []; for (let i = 0; i < 375; i++) a.push(fn(i)); return a; }
test('orVolume sums 5 bars, null when missing', () => {
  const b = day(() => mk(0, 1, 1, 1, 1)).map((x, i) => mk(i, 100, 101, 99, 100, 10));
  assert.strictEqual(orVolume(b, d0), 50); assert.strictEqual(orVolume(b.slice(1), d0), null);
});
test('rvol needs 14 prior', () => {
  assert.strictEqual(rvol(300, Array(13).fill(100)), null); assert.strictEqual(rvol(300, Array(14).fill(100)), 3);
});
test('rankTop sorts desc, ties by symbol, skips null', () => {
  const r = rankTop([{ s: 'B', rvol: 2 }, { s: 'A', rvol: 2 }, { s: 'C', rvol: null }, { s: 'D', rvol: 3 }], 3);
  assert.deepStrictEqual(r.map((x) => x.s), ['D', 'A', 'B']);
});
test('long break: entry next open, time exit, cost', () => {
  const b = day((i) => i < 6 ? mk(i, 100, 101, 99, 100) : i === 6 ? mk(i, 101, 103, 101, 102.5) : i < 360 ? mk(i, 103 + 0, 104, 102, 103) : mk(i, 105, 105, 105, 105));
  const t = simOrb(b, d0, 10);
  assert.strictEqual(t.side, 'UP'); assert.strictEqual(t.entryT, d0 + 7 * M); assert.strictEqual(t.how, 'TIME');
  assert.ok(Math.abs(t.net - ((105 - 103) / 103 * 100 - P.costPct)) < 1e-9);
});
test('stop capped by 0.5 ATR, stop-first', () => {
  const b = day((i) => i < 6 ? mk(i, 100, 101, 99, 100) : i === 6 ? mk(i, 101, 103, 101, 102.5) : i === 8 ? mk(i, 103, 103.2, 101, 102) : mk(i, 103, 103.1, 102.9, 103));
  const t = simOrb(b, d0, 2); // dist = min(103-99, 1) = 1 -> stop 102
  assert.strictEqual(t.how, 'STOP'); assert.strictEqual(t.stop, 102);
});
test('no break -> null', () => { assert.strictEqual(simOrb(day((i) => mk(i, 100, 100.5, 99.5, 100)), d0, 2), null); });
