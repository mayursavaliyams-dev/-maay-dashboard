'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { SlowTrendEngine, buildRvolProfile } = require('../slow-trend/engine');
const indicators = require('../ema-scanner/indicators');

const DAY = '2026-11-26', PRIOR = '2026-11-25', STEP = 300000;
const open = day => Date.parse(day + 'T09:15:00+05:30');
// Synthetic calendar sequence, independent of actual holidays (the adapter's job).
const days = Array.from({ length: 20 }, (_, i) => '2026-11-' + String(i + 6).padStart(2, '0'));
const sessions = () => days.map(day => ({ day, normalSession: true, sessionBars: 72, volumes: Array(72).fill(100) }));
const profile = buildRvolProfile('MCX', sessions(), days);
function bar(slot, sign = 1, day = DAY) {
  const close = 100 + sign * (0.3 * slot + 4 * Math.sin(slot * Math.PI / 4));
  return { startMs: open(day) + slot * STEP, open: close, close, high: close + .6, low: close - .6,
    volume: 150, complete: true };
}
function put(e, b, ctx = {}) {
  return e.onBar(b, { asOfMs: b.startMs + STEP, normalSession: true, priorSessionDay: PRIOR, rvolProfile: profile, ...ctx });
}
function prefix(count, sign = 1) {
  const engine = new SlowTrendEngine('MCX'), results = [];
  for (let i = 0; i < count; i++) results.push(put(engine, bar(i, sign)));
  return { engine, results };
}

for (const [direction, sign] of [['UP', 1], ['DOWN', -1]]) {
  test(direction + ' WATCH first, close-based confirmation on a later candle, stable dedup ID', () => {
    const { engine, results } = prefix(26, sign);
    assert.deepEqual(results.filter(r => r.event).map(r => r.event.type), ['WATCH', 'CONFIRMED']);
    const [w, c] = results.slice(24);
    assert.equal(w.direction, direction);
    assert.equal(w.rvol, 1.5);
    assert.equal(w.event.setupId, c.event.setupId);
    assert.equal(c.event.firstWatchCloseMs, w.closeMs);
    assert.equal(c.event.observedMs, c.closeMs);
    assert.equal(w.event.timeliness, 'ON_TIME');
    assert.equal(put(engine, bar(25, sign)).event, null);
    assert.equal(put(engine, bar(26, sign)).event, null);
  });
  test(direction + ' wick fails breakout, close through pivot or VWAP cancels', () => {
    const { engine, results } = prefix(25, sign);
    const setup = results.at(-1).event;
    const fake = bar(25, sign);
    if (sign > 0) fake.close = setup.breakoutLevel - .1;
    else fake.close = setup.breakoutLevel + .1;
    assert.equal(put(engine, fake).status, 'WATCH');
    const invalid = bar(26, sign);
    invalid.close = invalid.open = setup.invalidationPivot - sign * 10;
    invalid.low = invalid.close - .1;
    invalid.high = invalid.close + .1;
    const result = put(engine, invalid);
    assert.equal(result.event.type, 'CANCELLED');
    assert.equal(result.event.setupId, setup.setupId);
    assert.equal(put(engine, invalid).event, null);
  });
}
test('confirmed pivots require both later completed bars, with strict tie handling', () => {
  const { engine } = prefix(4);
  assert.equal(engine.highs.length, 0);
  const b = bar(4);
  assert.equal(put(engine, b, { asOfMs: b.startMs + STEP - 1 }).status, 'WAIT');
  assert.equal(engine.highs.length, 0);
  put(engine, b);
  assert.deepEqual(engine.highs[0], { price: bar(2).high, startMs: bar(2).startMs, recognizedMs: b.startMs + STEP });
  const flat = new SlowTrendEngine('MCX');
  for (let i = 0; i < 60; i++) put(flat, { ...bar(0), startMs: bar(i).startMs });
  assert.equal(flat.highs.length + flat.lows.length, 0);
  assert.equal(flat.window.length, 5);
});
test('VWAP is session HLC3, EMA has the repository SMA seed; opening range uses precisely the first three bars', () => {
  const { results } = prefix(30), input = Array.from({ length: 30 }, (_, i) => bar(i));
  const close = input.map(b => b.close);
  assert.deepEqual(results.map(r => r.ema9), indicators.ema(close, 9, 'sma'));
  assert.deepEqual(results.map(r => r.ema21), indicators.ema(close, 21, 'sma'));
  assert.equal(results[1].openingRange, null);
  assert.deepEqual(results[2].openingRange, {
    high: Math.max(...input.slice(0, 3).map(b => b.high)), low: Math.min(...input.slice(0, 3).map(b => b.low)),
  });
  assert.deepEqual(results.at(-1).openingRange, results[2].openingRange);
  const e = new SlowTrendEngine('MCX');
  const a = { ...bar(0), high: 126, low: 80, close: 100, volume: 2 };
  const b = { ...bar(1), high: 116, low: 90, close: 112, volume: 3 };
  put(e, a);
  assert.equal(put(e, b).vwap, (((126 + 80 + 100) / 3) * 2 + ((116 + 90 + 112) / 3) * 3) / 5);
});
test('insufficient RVOL, unavailable profile or missing volume retain a WATCH without confirmation', () => {
  for (const [change, ctx] of [[{ volume: 100 }, {}], [{ volume: null }, {}], [{}, { rvolProfile: null }],
    [{}, { priorSessionDay: '2026-11-24' }], [{}, { rvolProfile: { ...profile, symbol: 'OTHER' } }]]) {
    const { engine } = prefix(25);
    const r = put(engine, { ...bar(25), ...change }, ctx);
    assert.equal(r.status, 'WATCH');
    assert.equal(r.event, null);
    if (change.volume === null) {
      assert.equal(r.vwap, null);
      assert.equal(put(engine, bar(26)).rvol, null);
    }
  }
});
test('calendar-defined latest 20 full sessions, intraday cumulative ratio and mixed cash session closes', () => {
  const s = sessions();
  s[0].volumes[0] = 200;
  s[0].sessionBars = 75;
  s[0].volumes.push(600, 600, 600);
  const p = buildRvolProfile('MCX', s, days);
  assert.deepEqual(p.meanCumulative.slice(0, 3), [105, 205, 305]);
  assert.equal(p.meanCumulative[72], null);
  assert.equal(p.meanCumulative[71], 7205);
  const scaled = put(new SlowTrendEngine('MCX'), bar(0), { rvolProfile: p });
  assert.equal(scaled.rvol, 150 / 105);
  for (const bad of [ss => ss.pop(), ss => ss[5].volumes.pop(), ss => { ss[9].volumes[5] = null; },
    ss => { ss[1].normalSession = false; }, ss => { ss[4].day = days[3]; },
    ss => { ss[0].symbol = 'MIXED'; }]) {
    const copy = sessions(); bad(copy);
    assert.equal(buildRvolProfile('MCX', copy, days), null);
  }
  assert.equal(buildRvolProfile('MCX', sessions(), days.toReversed()), null);
});
test('a stale price, feed break or skipped close quarantines until verified contiguous evidence', () => {
  const { engine } = prefix(25);
  assert.equal(put(engine, bar(25), { stale: true }).status, 'STALE');
  assert.equal(put(engine, bar(27)).status, 'GAP');
  assert.equal(put(engine, bar(25)).status, 'GAP');
  assert.equal(put(engine, bar(26), { reconciled: true }).status, 'GAP');
  assert.equal(put(engine, bar(25), { reconciled: true }).status, 'GAP');
  assert.equal(put(engine, bar(26), { reconciled: true }).status, 'GAP');
  assert.equal(put(engine, bar(27), { reconciled: true }).status, 'CONFIRMED');
  engine.markGap('DISCONNECTED');
  assert.equal(put(engine, bar(28)).reason, 'DISCONNECTED');
  assert.equal(put(engine, bar(28), { reconciled: true }).status, 'CONFIRMED');
});
test('incomplete, wrong-clock, invalid and conflicting final candles never advance without recovery', () => {
  const e = new SlowTrendEngine('MCX');
  const first = bar(0);
  assert.equal(put(e, first, { normalSession: false }).status, 'WAIT');
  assert.equal(put(e, { ...first, startMs: first.startMs + 1 }).status, 'WAIT');
  assert.equal(put(e, first, { asOfMs: first.startMs + 10 * 60000 }).status, 'STALE');
  assert.equal(put(e, { ...first, complete: false }).status, 'GAP');
  assert.equal(put(e, { ...first, low: 110, high: 80 }).status, 'GAP');
  put(e, first, { reconciled: true });
  assert.equal(put(e, first).reason, 'DUPLICATE');
  assert.equal(put(e, { ...first, volume: 151 }).reason, 'CONFLICTING_FINAL_CANDLE_REBUILD');
  assert.equal(put(e, bar(1), { reconciled: true }).status, 'GAP');
  const disconnected = new SlowTrendEngine('MCX');
  disconnected.markGap();
  assert.equal(put(disconnected, first).status, 'GAP');
});
test('a stale repeat cannot republish CONFIRMED, a later missing volume keeps prior confirmation historical', () => {
  const { engine, results } = prefix(26);
  assert.equal(results.at(-1).status, 'CONFIRMED');
  assert.equal(put(engine, bar(25), { stale:true }).status, 'STALE');
  const missing = { ...bar(26), volume:null };
  assert.equal(put(engine, missing).status, 'WATCH');
  assert.equal(put(engine, missing).status, 'WATCH');
});
test('invalidation inside a reconciled gap cancels the old setup before any later breakout', () => {
  const { engine, results } = prefix(25);
  const id = results.at(-1).event.setupId;
  assert.equal(put(engine, bar(26)).status, 'GAP');
  const bust = { ...bar(25), open: 99, high: 100, low: 98, close: 99 };
  const cancelled = put(engine, bust, { reconciled: true });
  assert.equal(cancelled.status, 'GAP');
  assert.equal(cancelled.event.setupId, id);
  assert.equal(cancelled.event.type, 'CANCELLED');
  assert.notEqual(put(engine, bar(26), { reconciled: true }).event?.type, 'CONFIRMED');
});
test('verified delayed observations are marked LATE with actual observation and original close separately', () => {
  const { engine } = prefix(24);
  const b = bar(24);
  const result = put(engine, b, { asOfMs: b.startMs + STEP * 3, reconciled: true });
  assert.equal(result.status, 'LATE');
  assert.equal(result.event.type, 'LATE');
  assert.equal(result.event.timeliness, 'LATE');
  assert.equal(result.event.observedMs - result.closeMs, 2 * STEP);
});
test('new session resets VWAP, opening range and pivots; only consecutive validated EMA history carries', () => {
  const e = new SlowTrendEngine('MCX');
  for (let i = 0; i < 72; i++) put(e, bar(i, 1, PRIOR));
  const old = e.slow.value;
  const first = { ...bar(0), close: 100.5 };
  const r = put(e, first);
  assert.equal(r.ema21, 2 / 22 * first.close + (1 - 2 / 22) * old);
  assert.equal(r.vwap, ((first.high + first.low + first.close) / 3 * first.volume) / first.volume);
  assert.equal(e.highs.length + e.lows.length, 0);
  assert.equal(r.openingRange, null);
  for (const partial of [false, true]) {
    const other = new SlowTrendEngine('MCX');
    for (let i = 0; i < (partial ? 70 : 72); i++) put(other, bar(i, 1, '2026-11-24'));
    assert.equal(put(other, first, { priorSessionDay: partial ? '2026-11-24' : PRIOR }).ema21, null);
  }
  assert.equal(put(e, bar(72)).reason, 'OUTSIDE_VERIFIED_NORMAL_CASH_SESSION');
});
