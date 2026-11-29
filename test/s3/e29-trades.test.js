'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { vwapAt, hit15, buildTrade, contextOk, GATED_EXIT } = require('../../backtest-s3/e29-trades.js');

// 2026-11-23 09:15 IST = 03:45 UTC
const T0 = Date.UTC(2026, 10, 23, 3, 45);
const at = (min) => T0 + min * 60000; // minutes after 09:15
const DAY15 = at(360); // 15:15
// flat-ish rising 1-min series from 09:15 to 15:29
function series(step) {
  const out = [];
  for (let k = 0; k < 375; k++) { const p = 100 + step * k; out.push({ t: at(k), o: p, h: p + 0.05, l: p - 0.05, c: p, v: 10 }); }
  return out;
}

test('vwapAt uses only bars up to t and needs volume', () => {
  const m1 = series(0);
  assert.ok(Math.abs(vwapAt(m1, at(10)) - 100) < 1e-9);
  assert.strictEqual(vwapAt(m1.map((b) => ({ ...b, v: 0 })), at(10)), null);
});

test('buildTrade enters at the next 1-min open, gated exit = 30 min', () => {
  const m1 = series(0.01);
  const ev = { pattern: 'BULL_MARUBOZU', dir: 'UP', closeAt: at(30), close: 100.29 };
  const tr = buildTrade(m1, ev, 2, DAY15);
  assert.strictEqual(GATED_EXIT, 30);
  assert.strictEqual(tr.entryT, at(30));
  assert.strictEqual(tr.exits[30].how, 'TIME');
  // entry open 100.30 -> exit open at +30 min 100.60 -> gross 0.299 % minus 0.06 % cost
  assert.ok(Math.abs(tr.exits[30].gross - (0.3 / 100.3) * 100) < 1e-9);
  assert.ok(Math.abs(tr.net - (tr.exits[30].gross - 0.06)) < 1e-9);
  assert.ok(tr.exits[60].gross > tr.exits[15].gross);
});

test('buildTrade returns null when the entry bar is missing', () => {
  const m1 = series(0.01).filter((b) => b.t !== at(30));
  assert.strictEqual(buildTrade(m1, { pattern: 'X', dir: 'UP', closeAt: at(30), close: 100 }, 2, DAY15), null);
});

test('exits are capped at 15:15', () => {
  const m1 = series(0);
  const tr = buildTrade(m1, { pattern: 'X', dir: 'UP', closeAt: at(350), close: 100 }, 2, DAY15);
  assert.strictEqual(tr.exits[30].how, 'TIME');
  assert.strictEqual(tr.exits[30].gross, tr.exits[60].gross);
});

test('hit15: target before stop = true, stop first = false', () => {
  const up = series(0.05); // +0.75 in 15 min, ATR 1 -> target +0.5
  assert.strictEqual(hit15(up, 'UP', at(30), 1), true);
  assert.strictEqual(hit15(up, 'DOWN', at(30), 1), false);
  assert.strictEqual(hit15(series(0), 'UP', at(30), 1), false);
  assert.strictEqual(hit15(up, 'UP', at(30), NaN), null);
});

test('contextOk needs RVOL >= 2 and the right VWAP side; missing RVOL = false', () => {
  const m1 = series(0.01);
  const ev = { pattern: 'X', dir: 'UP', closeAt: at(60), close: 100.6 };
  assert.strictEqual(contextOk(m1, ev, 2.5), true);
  assert.strictEqual(contextOk(m1, ev, 1.9), false);
  assert.strictEqual(contextOk(m1, ev, null), false);
  assert.strictEqual(contextOk(m1, { ...ev, dir: 'DOWN' }, 3), false);
});
