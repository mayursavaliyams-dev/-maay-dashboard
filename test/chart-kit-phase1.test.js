'use strict';
// @test:unit @test:regression
/* test/chart-kit-phase1.test.js — Pro Chart phase 1 (D/W/M, renamed stocks, split/bonus back-adjustment, client buckets
   and Heikin Ashi). Fake daily source, no network, no disk writes. */
const assert = require('assert');
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const D = require('../chart-kit/daily');
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };

(async () => {
  console.log('§1 split / bonus back-adjustment and renames');
  const bar = (day, c) => [day, c, c * 1.01, c * 0.99, c, 1000, 'x'];
  // a 1:1 bonus on 2024-01-03 (gap −50 %), a demerger-like −37 % gap on 2023-06-02 (not a plain ratio)
  const raw = [bar('2023-06-01', 1000), bar('2023-06-02', 630), bar('2024-01-02', 2000), ['2024-01-03', 1000, 1010, 990, 1005, 2000, 'x'], bar('2024-01-04', 1010)];
  const fake = { series: async (sym) => (sym === 'NEWCO' ? { ok: true, kind: 'equity', bars: raw.slice(2) } : sym === 'OLDCO' ? { ok: true, kind: 'equity', bars: raw.slice(0, 2) } : { ok: false, error: 'none' }) };
  D.renames().set('NEWCO', [{ old: 'OLDCO', until: '2023-12-31' }]);
  const r = await D.series(fake, 'NEWCO');
  ok(r.joined.length === 1 && r.joined[0].old === 'OLDCO' && r.bars[0].day === '2023-06-01', 'a renamed stock keeps its old-name history (OLDCO joined before NEWCO)');
  ok(r.adjustments.length === 1 && r.adjustments[0].day === '2024-01-03' && r.adjustments[0].ratio === 0.5, 'the −50 % gap is a plain 1:1 bonus → back-adjusted by 0.5');
  ok(Math.abs(r.bars.find((b) => b.day === '2024-01-02').c - 1000) < 1e-9 && r.bars.find((b) => b.day === '2024-01-02').v === 2000, 'bars before the bonus are halved (price) and doubled (volume)');
  ok(r.unadjusted.some((u) => u.day === '2023-06-02'), 'a −37 % gap that is not a plain ratio is LEFT AS IS and listed (demerger / real crash)');
  ok(Math.abs(r.bars.find((b) => b.day === '2024-01-04').c - 1010) < 1e-9, 'bars after the bonus are untouched');
  const fail = await D.series(fake, 'NOPE');
  ok(fail.ok === false, 'no data → ok:false, never an empty chart claiming success');

  console.log('§2 W / M aggregation');
  const days = ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-30', '2026-12-01'].map((d, i) => ({ day: d, o: 100 + i, h: 110 + i, l: 90 + i, c: 105 + i, v: 10 }));
  const W = D.aggregate(days, 'W'), M = D.aggregate(days, 'M'), Dd = D.aggregate(days, 'D');
  ok(W.length === 2 && W[0].o === 100 && W[0].c === 109 && W[0].h === 114 && W[0].l === 90 && W[0].v === 50, 'a week: first open, last close, max high, min low, summed volume');
  ok(M.length === 2 && M[1].t === D.secOf('2026-12-01'), 'months split on the 1st');
  ok(Dd[0].t === Date.parse('2026-11-23T09:15:00+05:30') / 1000, 'a D bar is stamped 09:15 IST of its day');
  ok(D.weekKey('2026-11-29') === '2026-11-23', 'Sunday belongs to the week that started Monday');

  console.log('§3 client buckets (public/js/chart-kit/core.js) match the server');
  const ctx = { window: {}, document: { documentElement: {} }, getComputedStyle: () => ({ getPropertyValue: () => '' }) };
  ctx.window.LightweightCharts = {}; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'chart-kit', 'core.js'), 'utf8'), ctx);
  const K = ctx.window.ChartKit;
  const t = Date.parse('2026-11-25T13:47:00+05:30') / 1000;
  ok(K.bucketOf(t, 'D') === D.secOf('2026-11-25'), 'D bucket = the server D bar time');
  ok(K.bucketOf(t, 'W') === D.secOf('2026-11-23'), 'W bucket = Monday 09:15');
  ok(K.bucketOf(t, 'M') === D.secOf('2026-11-01'), 'M bucket = the 1st 09:15');
  ok(K.bucketOf(t, 5) === Date.parse('2026-11-25T13:45:00+05:30') / 1000, '5-minute bucket unchanged (09:15 anchor)');
  const h1 = K.haBar({ time: 1, open: 10, high: 14, low: 9, close: 12 }, null), h2 = K.haBar({ time: 2, open: 12, high: 15, low: 11, close: 14 }, h1);
  ok(h1.close === 11.25 && h1.open === 11 && h2.open === (h1.open + h1.close) / 2 && h2.high === 15, 'Heikin Ashi: close = OHLC/4, open = mid of the previous HA bar');
  ok(K.TYPES.length === 8 && K.TFS.indexOf('D') >= 0, 'eight chart types and D/W/M timeframes are offered');
  console.log(`\n${n} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
