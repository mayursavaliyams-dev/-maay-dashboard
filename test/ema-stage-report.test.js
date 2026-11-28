'use strict';
// @test:unit  (S1 new-module contract suite; Testing Rule marker added 2026-11-27)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { stageReport } = require('../tools/ema-stage-report');
const { Store } = require('../oneside/store');

const MIN = 60e3;
const open = (day) => Date.parse(day + 'T09:15:00+05:30');
function dayBars(day, closes) {
  const t0 = open(day);
  return closes.map((c, i) => ({ t: t0 + i * MIN, o: c, h: c + 0.5, l: c - 0.5, c, v: 10 }));
}

test('stageReport: falling prior days then a rally today -> UP CONFIRMED + UP cross, VERIFIED not computed', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ema-stage-'));
  const st = new Store(root);
  st.writeDay('AAA', '2026-11-25', dayBars('2026-11-25', Array.from({ length: 360 }, (_, i) => 500 - i * 0.5)));
  st.writeDay('AAA', '2026-11-26', dayBars('2026-11-26', Array.from({ length: 360 }, (_, i) => 320 + i * 1)));
  const rep = stageReport(st, '2026-11-26', { sessions: 5 });
  assert.strictEqual(rep.infoOnly, true);
  assert.strictEqual(rep.symbols, 1);
  for (const tf of [3, 5, 15]) {
    assert.ok(rep.byTf[tf].candles > 0, `tf ${tf} candles`);
    assert.ok(rep.byTf[tf].confirmedUp >= 1, `tf ${tf} confirmed up`);
    assert.strictEqual(rep.byTf[tf].crossUp, 1, `tf ${tf} one UP cross`);
    assert.strictEqual(rep.byTf[tf].crossDown, 0);
  }
  assert.ok(rep.events.length > 0);
  assert.ok(rep.events.every((e) => e.verify === 'NOT_COMPUTED'));
  for (let i = 1; i < rep.events.length; i++) assert.ok(rep.events[i - 1].t <= rep.events[i].t);
});

test('stageReport: the day itself is never used for state; no prior session -> skipped/noState, no events', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ema-stage-'));
  const st = new Store(root);
  st.writeDay('BBB', '2026-11-26', dayBars('2026-11-26', Array.from({ length: 360 }, (_, i) => 100 + i)));
  const rep = stageReport(st, '2026-11-26');
  assert.strictEqual(rep.skipped, 1);
  assert.strictEqual(rep.events.length, 0);
  for (const tf of [3, 5, 15]) { assert.strictEqual(rep.byTf[tf].candles, 0); assert.strictEqual(rep.byTf[tf].noState, 1); }
});

test('STEP 5 check: incremental EmaTracker after a replayed day == batch EMA over prior+day candles (exact)', () => {
  const ES = require('../oneside/ema-state');
  const { aggregate, buildFromStore } = require('../tools/ema-state-build');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ema-stage-'));
  const st = new Store(root);
  const wave = (n, base, amp, f) => Array.from({ length: n }, (_, i) => Math.round((base + amp * Math.sin(i / f) + i * 0.01) * 100) / 100);
  st.writeDay('CCC', '2026-11-25', dayBars('2026-11-25', wave(360, 200, 5, 17)));
  st.writeDay('CCC', '2026-11-26', dayBars('2026-11-26', wave(360, 203, 7, 11)));
  const s = buildFromStore(st, '2026-11-26', { symbols: ['CCC'] });
  for (const tf of ES.TFS) {
    const tr = new ES.EmaTracker(s.symbols.CCC[tf]);
    const today = aggregate(st.readDay('CCC', '2026-11-26'), tf);
    today.forEach((k) => tr.onClosedBar(k));
    const all = st.priorSessions('CCC', '2026-11-26', 5).flatMap((b) => aggregate(b, tf)).concat(today).map((k) => k.c);
    assert.strictEqual(tr.e9.value, ES.emaBatch(9, all), `tf ${tf} ema9`);
    assert.strictEqual(tr.e21.value, ES.emaBatch(21, all), `tf ${tf} ema21`);
    assert.strictEqual(tr.e50.value, ES.emaBatch(50, all), `tf ${tf} ema50`);
  }
});
