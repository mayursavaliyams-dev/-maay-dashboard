'use strict';
// @test:unit @test:regression @test:failure
/* test/chart-kit-alerts.test.js — Pro Chart phase 8 chart alerts: validation, price crosses on live ticks (first look
   only sets the side), once vs every + cooldown, watchlist % change, drawn-line value in time, indicator cross on
   closed bars only (no forming bar), session hours, soft delete, the 1,000 cap, persistence. Fake feed / store / inbox. */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const EventEmitter = require('events');
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const { ChartAlerts, normalise } = require('../chart-kit/alerts');
const IND = require('../public/js/chart-kit/indicators.js');

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cka-'));
  let NOW = Date.parse('2026-11-27T10:00:00+05:30');
  const feed = new EventEmitter();
  const sent = [];
  const ids = { RELIANCE: 2885, SBIN: 3045, TCS: 11536 };
  const bars = [];
  const store = { bars: async () => ({ bars: bars.slice() }), todayRows: async () => [] };
  const mk = () => new ChartAlerts({ file: path.join(tmp, 'alerts.json'), now: () => NOW, resolve: (r, s) => (ids[s] ? { segment: 'NSE_EQ', securityId: ids[s] } : null),
    store, peekFeed: () => feed, alerts: { send: async (x) => { sent.push(x); return { delivered: true }; } }, IND, isTradingDay: () => true });
  const A = mk(); A.ensureFeed();
  const q = (p, extra) => ({ last_price: p, ohlc: { close: 1000, high: 1010, low: 990 }, ...extra });
  const tick = (k, p, extra) => { NOW += 1000; feed.emit('tick', k, q(p, extra)); };

  ok(normalise({ symbol: 'reliance', conds: [{ left: { k: 'price' }, op: 'zz', right: { k: 'value', v: 1 } }] }, IND).error, 'an unknown operator is refused');
  ok(normalise({ symbols: ['A', 'B'], conds: [{ left: { k: 'ind', id: 'rsi' }, op: 'gt', right: { k: 'value', v: 70 } }] }, IND).error, 'watchlist alerts cannot use indicators (no 218× indicator load)');
  ok(normalise({ symbol: 'X', conds: [{ left: { k: 'ind', id: 'nope' }, op: 'gt', right: { k: 'value', v: 1 } }] }, IND).error, 'an unknown indicator is refused');

  const r1 = A.add({ symbol: 'RELIANCE', conds: [{ left: { k: 'price' }, op: 'xup', right: { k: 'value', v: 1400 } }], origin: 'price' }).rule;
  ok(r1 && r1.mode === 'once' && /RELIANCE/.test(r1.name), 'a price alert is created (once by default) with a readable name');
  tick('NSE_EQ:2885', 1405);
  ok(sent.length === 0, 'first tick above 1400 only sets the side — no "cross" without seeing it below first');
  tick('NSE_EQ:2885', 1395); tick('NSE_EQ:2885', 1401);
  ok(sent.length === 1 && sent[0].kind === 'chart-alert' && /ઉપર ક્રોસ/.test(sent[0].title) && /INFO_ONLY/.test(sent[0].body), 'below then above → one bot-inbox alert (kind chart-alert, INFO_ONLY)');
  ok(A.ruleById(r1.id).enabled === false, '"once" turns the alert off after it fires');
  tick('NSE_EQ:2885', 1390); tick('NSE_EQ:2885', 1410);
  ok(sent.length === 1, 'an off alert stays quiet');

  const r2 = A.add({ symbol: 'SBIN', mode: 'every', cooldownSec: 60, conds: [{ left: { k: 'price' }, op: 'gt', right: { k: 'value', v: 800 } }] }).rule;
  tick('NSE_EQ:3045', 801);
  ok(sent.length === 2, '"above" fires at once (no cross needed)');
  tick('NSE_EQ:3045', 805);
  ok(sent.length === 2, '"every" waits its cooldown (60 s)');
  NOW += 61e3; tick('NSE_EQ:3045', 806);
  ok(sent.length === 3, '…and fires again after it');
  A.update(r2.id, { enabled: false });

  // watchlist: % change ≥ 2 on any of three stocks
  A.add({ symbols: ['RELIANCE', 'SBIN', 'TCS'], conds: [{ left: { k: 'chg' }, op: 'gt', right: { k: 'value', v: 2 } }], origin: 'watchlist' });
  tick('NSE_EQ:11536', 1015); tick('NSE_EQ:11536', 1025);
  ok(sent.length === 4 && /TCS/.test(sent[3].title), 'watchlist: TCS +2.5 % vs previous close fires for TCS');
  tick('NSE_EQ:11536', 1030);
  ok(sent.length === 4, 'watchlist "once": TCS does not fire again the same day');
  tick('NSE_EQ:3045', 1030);
  ok(sent.length === 5 && /SBIN/.test(sent[4].title), '…but SBIN still can (once per stock per day)');
  A.rules.filter((r) => r.symbols).forEach((r) => A.update(r.id, { enabled: false }));

  // drawn line: from (t1, 1000) to (t1+600, 1060) → at t1+300 the line is 1030
  const t1 = Math.floor(NOW / 1000);
  const r4 = A.add({ symbol: 'RELIANCE', conds: [{ left: { k: 'price' }, op: 'xdn', right: { k: 'line', t1, p1: 1000, t2: t1 + 600, p2: 1060 } }], origin: 'drawing' }).rule;
  NOW = (t1 + 299) * 1000; feed.emit('tick', 'NSE_EQ:2885', q(1040));
  NOW = (t1 + 300) * 1000 + 300; feed.emit('tick', 'NSE_EQ:2885', q(1020));
  ok(sent.length === 6 && /trend line/.test(sent[5].title), 'price falling through the drawn trend line (1030 at that time) fires');
  NOW = (t1 + 700) * 1000; A.update(r4.id, { enabled: true }); feed.emit('tick', 'NSE_EQ:2885', q(900)); NOW += 1000; feed.emit('tick', 'NSE_EQ:2885', q(1200));
  ok(sent.length === 6, 'a trend line (not a ray) has no value after its end point');

  // indicator: close crosses above EMA(3) on CLOSED 5m bars only
  NOW = Date.parse('2026-11-27T11:00:07+05:30');
  const base = Math.floor(Date.parse('2026-11-27T09:15:00+05:30') / 1000);
  for (let i = 0; i < 20; i++) bars.push({ t: base + i * 300, o: 100, h: 101, l: 99, c: 100 - i * 0.5, v: 10 });
  bars.push({ t: base + 20 * 300, o: 90, h: 120, l: 89, c: 118, v: 10 });   // 10:55 bar closed at 11:00
  bars.push({ t: base + 21 * 300, o: 118, h: 130, l: 70, c: 70, v: 10 });   // 11:00 bar still forming
  A.add({ symbol: 'TCS', tf: 5, conds: [{ left: { k: 'close' }, op: 'xup', right: { k: 'ind', id: 'ema', params: { n: 3 } } }], origin: 'indicator' });
  await A.tick();
  ok(sent.length === 7 && /EMA/.test(sent[6].title), 'close crossing above EMA(3) on the last CLOSED bar fires (the forming bar is ignored)');
  await A.tick();
  ok(sent.length === 7, 'the same closed bar is evaluated once');

  // session hours
  NOW = Date.parse('2026-11-27T16:00:00+05:30');
  A.add({ symbol: 'SBIN', conds: [{ left: { k: 'price' }, op: 'gt', right: { k: 'value', v: 1 } }] });
  tick('NSE_EQ:3045', 900);
  ok(sent.length === 7, 'after 15:30 IST nothing is evaluated');

  // delete is soft, persistence, cap
  const before = A.rules.length; A.remove(r1.id);
  ok(A.rules.length === before - 1 && A.deleted.some((d) => d.id === r1.id), 'delete keeps the rule in the deleted list (no hard delete)');
  await new Promise((r) => setTimeout(r, 400));
  const B = mk();
  ok(B.rules.length === A.rules.length && B.fires.length === 7, 'rules and fire history survive a restart (file)');
  B.rules = new Array(1000).fill(0).map((_, i) => ({ id: 'x' + i, conds: [] }));
  ok(/1000/.test(B.add({ symbol: 'SBIN', conds: [{ left: { k: 'price' }, op: 'gt', right: { k: 'value', v: 1 } }] }).error), 'the 1,001st alert is refused');
  A.stop(); B.stop();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${n} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
