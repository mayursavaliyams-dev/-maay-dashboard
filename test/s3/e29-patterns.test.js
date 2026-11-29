'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { PATTERNS, to3m, detectSession, inWindow } = require('../../backtest-s3/e29-patterns.js');

// 2026-11-23 09:15 IST = 03:45 UTC
const T0 = Date.UTC(2026, 10, 23, 3, 45);
const at = (min) => T0 + min * 60000; // minutes after 09:15
const bar = (o, h, l, c, k = 0) => ({ t: at(30 + 3 * k), o, h, l, c, v: 100 });

test('to3m aligns to 09:15 and drops partial buckets', () => {
  const m1 = [];
  for (let k = 0; k < 7; k++) m1.push({ t: at(k), o: 10 + k, h: 11 + k, l: 9 + k, c: 10.5 + k, v: 1 });
  const b3 = to3m(m1);
  assert.strictEqual(b3.length, 2);
  assert.deepStrictEqual(b3[0], { t: at(0), o: 10, h: 13, l: 9, c: 12.5, v: 3 });
  assert.strictEqual(b3[1].t, at(3));
});

test('window: close 09:30..14:15 only', () => {
  assert.strictEqual(inWindow({ t: at(12) }), true);   // 09:27 start -> 09:30 close
  assert.strictEqual(inWindow({ t: at(9) }), false);   // 09:27 close
  assert.strictEqual(inWindow({ t: at(297) }), true);  // 14:12 start -> 14:15 close
  assert.strictEqual(inWindow({ t: at(300) }), false);
});

test('engulfing both directions', () => {
  assert.ok(PATTERNS.BULL_ENGULF.fn([bar(102, 102.5, 99.5, 100), bar(99.8, 103, 99.5, 102.5, 1)], 1));
  assert.ok(!PATTERNS.BULL_ENGULF.fn([bar(102, 102.5, 99.5, 100), bar(100.5, 103, 99.5, 102.5, 1)], 1));
  assert.ok(PATTERNS.BEAR_ENGULF.fn([bar(100, 102.5, 99.5, 102), bar(102.2, 102.5, 99, 99.5, 1)], 1));
});

test('hammer needs prior net down, shooting star mirror', () => {
  const down = [bar(105, 105, 103, 104), bar(104, 104, 102, 103, 1), bar(103, 103, 101, 102, 2)];
  const ham = bar(101, 101.6, 98, 101.5, 3); // body .5, lower wick 3, upper .1, close top third
  assert.ok(PATTERNS.HAMMER.fn([...down, ham], 3));
  const up = [bar(95, 97, 95, 96), bar(96, 98, 96, 97), bar(97, 99, 97, 98)];
  assert.ok(!PATTERNS.HAMMER.fn([...up, ham], 3));
  const star = bar(99, 102, 98.4, 98.5, 3); // body .5, upper wick 3, lower .1
  assert.ok(PATTERNS.SHOOTING_STAR.fn([...up, star], 3));
});

test('morning / evening star', () => {
  assert.ok(PATTERNS.MORNING_STAR.fn([bar(110, 110.5, 99.5, 100), bar(100, 101, 99, 100.5, 1), bar(100.5, 107, 100, 106, 2)], 2));
  assert.ok(!PATTERNS.MORNING_STAR.fn([bar(110, 110.5, 99.5, 100), bar(100, 101, 99, 100.5, 1), bar(100.5, 104, 100, 104, 2)], 2));
  assert.ok(PATTERNS.EVENING_STAR.fn([bar(100, 110.5, 99.5, 110), bar(110, 111, 109, 109.5, 1), bar(109.5, 110, 103, 104, 2)], 2));
});

test('three white soldiers / black crows', () => {
  const lead = bar(99, 100, 98, 99.5);
  const w = [lead, bar(99.2, 101.2, 99, 101, 1), bar(100.5, 103.2, 100.3, 103, 2), bar(102, 105.2, 101.8, 105, 3)];
  assert.ok(PATTERNS.THREE_WHITE.fn(w, 3));
  const w2 = w.slice(); w2[3] = bar(103.5, 105.2, 103.4, 105, 3); // open above prev body
  assert.ok(!PATTERNS.THREE_WHITE.fn(w2, 3));
  const b = [lead, bar(105, 105.2, 102.8, 103, 1), bar(103.5, 103.7, 100.8, 101, 2), bar(102, 102.2, 98.8, 99, 3)];
  assert.ok(PATTERNS.THREE_BLACK.fn(b, 3));
});

test('marubozu needs ATR and range >= 0.05 ATR', () => {
  const m = bar(100, 101.02, 99.98, 101);
  assert.ok(PATTERNS.BULL_MARUBOZU.fn([m], 0, 10));
  assert.ok(!PATTERNS.BULL_MARUBOZU.fn([m], 0, 30));      // range 1.04 < 1.5
  assert.ok(!PATTERNS.BULL_MARUBOZU.fn([m], 0, undefined)); // no ATR -> no event
  assert.ok(PATTERNS.BEAR_MARUBOZU.fn([bar(101, 101.02, 99.98, 100)], 0, 10));
});

test('detectSession: first event per pattern per day, window enforced', () => {
  const B = [];
  for (let k = -8; k < 6; k++) B.push({ t: at(30 + 3 * k), o: 100, h: 101.05, l: 99.95, c: 101, v: 1 });
  const ev = detectSession(B, 10).filter((e) => e.pattern === 'BULL_MARUBOZU');
  assert.strictEqual(ev.length, 1);
  assert.strictEqual(ev[0].barStart, at(12)); // first bar closing at 09:30
  assert.strictEqual(ev[0].dir, 'UP');
});
