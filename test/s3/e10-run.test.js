'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const E10 = require('../../backtest-s3/e10-run');

// 09:15 IST on a given UTC day = 03:45 UTC
function mkDay(dayIdx, closes) {
  const base = Date.UTC(2026, 0, 1 + dayIdx, 3, 45);
  return closes.map((c, i) => ({ t: base + i * 60000, o: c, h: c, l: c, c, v: 100 }));
}
function mkStore(nDays, lastCloses) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e10-'));
  fs.mkdirSync(path.join(dir, 'AAA'));
  const days = [];
  for (let d = 0; d < nDays; d++) {
    const day = new Date(Date.UTC(2026, 0, 1 + d)).toISOString().slice(0, 10);
    days.push(day);
    const closes = d === nDays - 1 ? lastCloses : Array.from({ length: 375 }, (_, i) => 100 - i * 0.01);
    fs.writeFileSync(path.join(dir, 'AAA', day + '.json'), JSON.stringify(mkDay(d, closes)));
  }
  return { dir, days };
}

test('sessionBars keeps 09:15-15:29 IST only, sorted', () => {
  const b = mkDay(0, [1, 2, 3]);
  const pre = { t: b[0].t - 60000, c: 9 };
  const out = E10.sessionBars([b[2], pre, b[0], b[1]]);
  assert.deepStrictEqual(out.map((x) => x.c), [1, 2, 3]);
});

test('no warm-up (< 20 prior sessions) -> null, not filled', () => {
  const { dir, days } = mkStore(5, Array.from({ length: 375 }, () => 100));
  assert.strictEqual(E10.v0StockDay(dir, 'AAA', days[4], days), null);
  const r = E10.runDay(days[4], dir);
  assert.strictEqual(r.noWarm, 1);
  assert.strictEqual(r.events, 0);
});

test('downtrend warm-up then strong rally -> one long V0 cross with entry = bucket close', () => {
  const rally = Array.from({ length: 375 }, (_, i) => 96 + i * 0.05);
  const { dir, days } = mkStore(22, rally);
  const ev = E10.v0StockDay(dir, 'AAA', days[21], days);
  assert.ok(ev.length >= 1);
  assert.strictEqual(ev[0].dir, 1);
  assert.ok(ev[0].entry > 96);
  const r = E10.runDay(days[21], dir);
  assert.strictEqual(r.variant, 'V0');
  assert.strictEqual(r.noWarm, 0);
  assert.strictEqual(r.events, ev.length);
});

test('index folders (NIFTY) are excluded - F&O stocks only', () => {
  const rally = Array.from({ length: 375 }, (_, i) => 96 + i * 0.05);
  const { dir, days } = mkStore(22, rally);
  fs.cpSync(path.join(dir, 'AAA'), path.join(dir, 'NIFTY'), { recursive: true });
  const r = E10.runDay(days[21], dir);
  assert.strictEqual(r.stocks, 1);
  assert.ok(r.rows.every((x) => x.symbol === 'AAA'));
});
