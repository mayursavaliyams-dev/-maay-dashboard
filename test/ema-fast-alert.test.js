'use strict';
/* @test:unit — 05-10-2026 FAST ALERT (owner chose it): the EMA 9/21/50 trigger price of the forming 5-min candle is exact
   (closed form = brute force), ⚡ NOT CONFIRMED fires on the tick the price passes it (2 ticks, 0.05 % buffer, one per
   stock per side per candle), then CONFIRMED / CANCELLED at the candle close. A rule, not a backtest. */
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
console.log('ema-fast-alert\n');
const X = require('../ema-cross.js');
/* 1. the formula against a brute-force search */
const ema = (e, c, k) => k * c + (1 - k) * e; const K = (p) => 2 / (p + 1);
for (const [e9, e21, e50] of [[244.1, 245.0, 243.2], [100, 101, 102], [250, 248, 246], [99.5, 99.5, 99.5]]) {
  const tr = X.triggers(e9, e21, e50);
  let bf = null; for (let c = 50; c <= 350; c = Math.round((c + 0.01) * 100) / 100) { const a9 = ema(e9, c, K(9)), a21 = ema(e21, c, K(21)), a50 = ema(e50, c, K(50)); if (a9 > a21 && a21 > a50 && c > a50) { bf = c; break; } }
  ok(bf !== null && Math.abs(bf - tr.up) <= 0.011, `trigger ↑ ${tr.up.toFixed(3)} = brute force ${bf} (EMAs ${e9}/${e21}/${e50})`);
}
ok(Math.abs(X.triggers(100, 100, 90).c1 - 100) < 1e-9, 'e9 = e21 → the 9×21 line is exactly e21');
/* 2. the live flow on a stock */
const DAY = '2026-10-06'; const at = (h, m, s = 0) => Date.parse(`${DAY}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}+05:30`);
const sent = []; const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exfa-'));
const ex = require('../ema-cross.js')(null, { dir, hist: {}, quoteBatch: null, cfgFile: path.join(dir, 'none.json'), noTimer: true, notify: (t) => sent.push(t) });
ex.S.day = DAY;
const it = { key: 'S:AAA', kind: 'STOCK', sym: 'AAA', list: '01', past: [1], short: false, cand: new Map(), liveFrom: 1, todayRead: true, e9: 99.0, e21: 99.6, e50: 100.0, state: false, stateDown: false };
ex.S.items.set(it.key, it);
const tr = X.triggers(it.e9, it.e21, it.e50);
const q = (p) => ({ last_price: p, ohlc: { close: 98 }, volume: 1000 });
const sampleAt = (t, p) => ex._internals.early(it, p, t, DAY);
sampleAt(at(10, 1, 10), tr.up * 1.001);
ok(ex.S.early.length === 0, 'one tick past the trigger: nothing yet (2 ticks needed)');
sampleAt(at(10, 1, 12), tr.up * 0.999);
sampleAt(at(10, 1, 14), tr.up * 1.001);
ok(ex.S.early.length === 0, 'a dip back below resets the count (no flicker alert)');
sampleAt(at(10, 1, 16), tr.up * 1.002);
const e = ex.S.early[0];
ok(e && e.lean === 'CALL' && e.status === 'NOT CONFIRMED' && e.closesAt === '10:05' && e.secondsGained === 224, `⚡ CALL NOT CONFIRMED at 10:01:16, ${e && e.secondsGained} s before the 10:05 close`);
/* T77 / A16 (2026-10-12): Telegram removed — page only, nothing sent, no message field on the row (was: sent at once) */
ok(sent.length === 0 && !('telegram' in e), 'page only: nothing sent (notifier ignored), no message field on the row');
sampleAt(at(10, 2, 0), tr.up * 1.01); sampleAt(at(10, 2, 2), tr.up * 1.01);
ok(ex.S.early.length === 1, 'one fast alert per stock per side per candle');
sampleAt(at(15, 1, 0), tr.up * 1.01); sampleAt(at(15, 1, 2), tr.up * 1.01);
ok(ex.S.early.length === 1, 'nothing for a candle closing after 15:00');
/* the candle closes: confirmed or cancelled */
const card0 = ex.view().earlyCard;
ok(card0.open === 1 && card0.alerts === 1, 'scorecard: 1 open');
const ea = ex.S.early[0];
/* resolve through the internal path the evaluator uses (bull alignment true at the close) */
ex.S.early.push({ ...ea, id: 'BBB|PUT|x', symbol: 'BBB', lean: 'PUT', candleClose: ea.candleClose, telegram: null });
const itB = { ...it, key: 'S:BBB', sym: 'BBB' };
// AAA confirmed, BBB cancelled
const before = sent.length;
ex._internals.resolveEarly(it, at(10, 0), true, false, 101); ex._internals.resolveEarly(itB, at(10, 0), false, false, 99);
ok(ex.S.early[0].status === 'CONFIRMED' && ex.S.early[0].closeAtCandle === 101 && ex.S.early[1].status === 'CANCELLED', 'at the 10:05 close: AAA CONFIRMED (aligned), BBB CANCELLED (not aligned)');
ok(sent.length === before, 'no follow-up message either (page only, A16)');
const card = ex.view().earlyCard;
ok(card.confirmed === 1 && card.cancelled === 1 && card.confirmedPct === 50 && card.medianSecondsGained === 224, `scorecard: confirmed ${card.confirmedPct}%, median ${card.medianSecondsGained} s gained`);
ok(/not a backtest/.test(ex.view().earlyRule), 'the page says it is a rule, not a backtest');
console.log(`\n${n} assertions passed`);
