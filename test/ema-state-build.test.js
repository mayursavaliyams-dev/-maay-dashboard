'use strict';
// @test:unit  (S1 new-module contract suite; Testing Rule marker added 2026-11-27)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { aggregate, buildFromStore } = require('../tools/ema-state-build');
const { Store } = require('../oneside/store');

const MIN = 60e3;
const open = (day) => Date.parse(day + 'T09:15:00+05:30');
function dayBars(day, n, start = 100) {
  const t0 = open(day);
  return Array.from({ length: n }, (_, i) => ({ t: t0 + i * MIN, o: start + i, h: start + i + 1, l: start + i - 1, c: start + i + 0.5, v: 10 }));
}

test('aggregate: complete buckets only, OHLCV correct', () => {
  const bars = dayBars('2026-11-26', 7); // 3-min: 2 complete buckets, 1 left over
  const k3 = aggregate(bars, 3);
  assert.strictEqual(k3.length, 2);
  assert.deepStrictEqual(k3[0], { t: bars[0].t, o: 100, h: 103, l: 99, c: 102.5, v: 30 });
  assert.strictEqual(k3[1].t, bars[3].t);
});

test('aggregate: a missing minute drops the bucket; null volume -> v null', () => {
  const bars = dayBars('2026-11-26', 6);
  bars.splice(1, 1); // remove 09:16
  bars[3].v = null;  // inside 2nd bucket
  const k3 = aggregate(bars, 3);
  assert.strictEqual(k3.length, 1);
  assert.strictEqual(k3[0].v, null);
});

test('buildFromStore: uses only sessions before day, skips symbols with none', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ema-state-build-'));
  const st = new Store(root);
  st.writeDay('AAA', '2026-11-25', dayBars('2026-11-25', 360));
  st.writeDay('AAA', '2026-11-26', dayBars('2026-11-26', 360, 500));
  st.writeDay('AAA', '2026-11-27', dayBars('2026-11-27', 360, 9000)); // the day itself: must not be used
  st.writeDay('BBB', '2026-11-27', dayBars('2026-11-27', 360));
  const s = buildFromStore(st, '2026-11-27', { sessions: 5 });
  assert.deepStrictEqual(s.skipped, ['BBB']);
  const a = s.symbols.AAA;
  assert.strictEqual(a[3].bars, 240);
  assert.strictEqual(a[5].bars, 144);
  assert.strictEqual(a[15].bars, 48);
  assert.ok(a[3].ema9 < 9000, 'same-day bars leaked into state');
  assert.strictEqual(a[3].lastT, open('2026-11-26') + 357 * MIN);
});
