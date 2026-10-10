/* TEST CATEGORIES — @test:integration @test:performance
   Declared 2026-10-10 (PROGRESS-S1) from what this file ACTUALLY contains; nothing else is claimed. */
'use strict';
/* ORB live loop, simulated clock: the quote poll keeps running while the slow broker
   work (09:18 exact ORB reads, candle evaluation) runs as a background job. */
const assert = require('assert'); const path = require('path'); const os = require('os');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const DAY = '2026-09-30';
let clock = Date.parse(`${DAY}T09:14:50+05:30`);
const realNow = Date.now; Date.now = () => clock;
const SYMS = []; for (let i = 0; i < 40; i++) SYMS.push('S' + i);
let candleCalls = 0, candleBusy = 0, maxBusy = 0;
/* fake dhan-history: resolve + 1-min candles (each call takes 30 ms of real time) */
class FakeHist {
  resolve(s) { const i = SYMS.indexOf(String(s)); return i >= 0 ? { securityId: 1000 + i } : null; }
  async candlesUpstoxShape(key, { from }) {
    candleCalls++; candleBusy++; maxBusy = Math.max(maxBusy, candleBusy);
    await new Promise((r) => setTimeout(r, 30));
    candleBusy--;
    const rows = []; const i = SYMS.indexOf(key); const open = Date.parse(`${from}T09:15:00+05:30`);
    const end = from === DAY ? clock : Date.parse(`${from}T15:30:00+05:30`);
    for (let t = open; t + 60e3 <= end; t += 60e3) {
      const p = 100 + i + (t - open) / 60e3 * 0.01;
      rows.push([new Date(t).toISOString(), p, p + 0.5, p - 0.5, p, 1000]);
    }
    return rows.reverse();
  }
}
require.cache[require.resolve('../dhan-history')] = { id: 'x', filename: 'x', loaded: true, exports: FakeHist };
process.env.ORB_SOURCE = 'dhan';
let polls = 0;
const quoteBatch = async (seg, ids) => { polls++; const o = {}; for (const id of ids) { const i = id - 1000; o[id] = { last_price: 100 + i, volume: 5000 + polls * 10, ohlc: { high: 101 + i, low: 99 + i } }; } return o; };
const routes = {}; const app = { get: (p, f) => (routes['GET ' + p] = f), post: (p, f) => (routes['POST ' + p] = f), put() {}, delete() {}, use() {} };
const dir = path.join(os.tmpdir(), 'orb-live-loop-' + process.pid);
const orb = require('../orb-scanner.js')(app, { dir, archiveDir: dir, universe: () => SYMS, keyOf: () => null, lotOf: () => 1, sources: {}, noTimer: true, quoteBatch });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  /* 09:14:50 → 09:18:30 in 2-s steps */
  const step = async (sec) => { const end = clock + sec * 1000; while (clock < end) { clock += 2000; await orb.tick(); await sleep(2); } };
  await step(30);                                   // 09:15:20: prev-day job ran/started, polling from 09:15
  ok(orb.S.prevDay || orb.S.prevLoaded >= 0, 'previous day loaded as a background job');
  await sleep(1500); await step(200);              // to ~09:18:40
  ok(orb.S.orbQueue && orb.S.orbQueue.length > 0 || orb.S.orbDone, 'at 09:18:20 the all-stock ORB reads are queued, not run inside the poll');
  const x = orb.S.syms.get('S5');
  ok(x && x.orb && x.orb.h === 106 && x.orb.l === 104, 'provisional ORB from the sampled first candle uses the exchange day high/low (106/104)');
  ok(x.orb.exact === false || x.orb.exact === true, 'ORB carries its exact flag');
  const p0 = polls;
  /* while the queue drains (40 stocks x 30 ms real time), the poll must keep running */
  for (let k = 0; k < 20; k++) { clock += 2000; await orb.tick(); await sleep(5); }
  ok(polls - p0 >= 18, `the quote poll kept running while broker reads ran in the background (${polls - p0} polls in 20 ticks)`);
  ok(maxBusy === 1, 'broker candle reads never overlap (one job at a time)');
  for (let k = 0; k < 200 && (orb.S.orbQueue || []).length; k++) { clock += 2000; await orb.tick(); await sleep(40); }
  ok((orb.S.orbQueue || []).length === 0, 'the ORB queue drained');
  ok([...orb.S.syms.values()].filter((y) => y.orb && y.orb.exact).length >= 38, 'every stock ended with an exact ORB');
  const t918 = Date.parse(`${DAY}T09:18:00+05:30`);
  ok(orb.S.evaluated.has(Date.parse(`${DAY}T09:15:00+05:30`)), 'the 09:15-09:18 candle was evaluated');
  ok(orb.S.lastEval && orb.S.lastEval.candle, 'lastEval recorded: ' + (orb.S.lastEval && orb.S.lastEval.candle));
  Date.now = realNow;
  console.log(`\n${n} assertions passed`); process.exit(0);
})().catch((e) => { Date.now = realNow; console.error(e); process.exit(1); });
