'use strict';
// @test:unit  (S1 new-module contract suite; Testing Rule marker added 2026-11-27)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const S = require('../oneside/ema-state');

const T0 = Date.UTC(2026, 10, 25, 3, 45); // 09:15 IST
function candles(n, f) {
  const out = [];
  for (let i = 0; i < n; i++) { const c = f(i); out.push({ t: T0 + i * 60e3, o: c, h: c + 1, l: c - 1, c, v: 100 + i }); }
  return out;
}

test('incremental EMA == batch EMA (exact)', () => {
  const all = candles(120, i => 100 + Math.sin(i / 5) * 4 + i * 0.01);
  const seed = S.buildTfState(all.slice(0, 60));
  const tr = new S.EmaTracker(seed);
  for (const b of all.slice(60)) tr.onClosedBar(b);
  const batch = S.buildTfState(all);
  assert.strictEqual(tr.e9.value, batch.ema9);
  assert.strictEqual(tr.e21.value, batch.ema21);
  assert.strictEqual(tr.e50.value, batch.ema50);
});

test('trigger price is exact: closing at it makes EMA9 == EMA21', () => {
  const tr = new S.EmaTracker(S.buildTfState(candles(50, i => 200 - i * 0.3)));
  const trg = tr.trigger;
  assert.strictEqual(trg.side, 'UP');
  const e9 = tr.e9.next(trg.price), e21 = tr.e21.next(trg.price);
  assert.ok(Math.abs(e9 - e21) < 1e-9);
});

test('stage transitions: provisional -> confirmed -> verified; REST disagreement -> REJECTED', () => {
  const trg = { price: 100, side: 'UP' };
  assert.strictEqual(S.provisional(trg, 99.9), null);
  assert.deepStrictEqual(S.provisional(trg, 100.2), { stage: 'PROVISIONAL', side: 'UP' });
  assert.deepStrictEqual(S.confirmed(trg, 100.3), { stage: 'CONFIRMED', side: 'UP' });
  assert.deepStrictEqual(S.verify(trg, 100.3, 100.31), { stage: 'VERIFIED', side: 'UP' });
  assert.strictEqual(S.verify(trg, 100.3, 101.5).reason, 'REST_DISAGREES');
  assert.strictEqual(S.verify(trg, 100.3, null).reason, 'REST_NO_CANDLE');
  assert.strictEqual(S.verify({ price: 100.3, side: 'UP' }, 100.31, 100.29).reason, 'REST_NOT_BEYOND_TRIGGER');
  assert.deepStrictEqual(S.confirmed({ price: 50, side: 'DOWN' }, 49), { stage: 'CONFIRMED', side: 'DOWN' });
});

test('tracker reports a cross and ignores duplicate/old bars', () => {
  const tr = new S.EmaTracker(S.buildTfState(candles(50, i => 200 - i * 0.3)));
  const last = tr.lastT;
  assert.ok(tr.onClosedBar({ t: last, c: 999 }).ignored);
  const r = tr.onClosedBar({ t: last + 60e3, c: tr.trigger.price + 5 });
  assert.strictEqual(r.cross, 'UP');
  assert.strictEqual(r.trigger.side, 'DOWN');
});

test('ATR Wilder + volume per minute-of-day; bad input fails closed', () => {
  const k = candles(30, () => 100);
  assert.strictEqual(S.atrWilder(k), 2); // h-l = 2, flat closes
  assert.strictEqual(S.atrWilder(k.slice(0, 10)), null);
  const st = S.buildTfState(k);
  assert.strictEqual(st.volAvgByMinute['09:15'], 100);
  assert.strictEqual(S.buildTfState([{ t: T0, c: NaN, h: 1, l: 1 }]), null);
  assert.strictEqual(S.buildTfState([]), null);
});

test('save/load round trip under data/ema-state/<day>.json', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ema-state-'));
  const st = S.buildState('2026-11-25', { ABC: { 3: candles(40, i => 100 + i), 5: candles(40, i => 100 + i) } });
  const p = S.save(root, st);
  assert.ok(p.endsWith(path.join('data', 'ema-state', '2026-11-25.json')));
  const back = S.load(root, '2026-11-25');
  assert.deepStrictEqual(back, st);
  assert.strictEqual(back.symbols.ABC[15], null);
  assert.strictEqual(S.load(root, '2026-11-26'), null);
});
