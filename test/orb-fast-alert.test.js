'use strict';
/* @test:unit @test:integration — 05-10-2026 (owner: "ORB ne EMA na alert ma time delay na ave"). A closed 3-min
   candle is evaluated 5 s after its close (was 20 s); the signal is pushed and sent BEFORE its option premium and news
   are looked up; the lag after the candle close is stored; a backfilled (restart) candle is LATE and never sent. */
const assert = require('assert'); const path = require('path'); const os = require('os');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const DAY = '2026-10-06', PREV = '2026-10-05';
const T = (h, m, s = 0) => Date.parse(`${DAY}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}+05:30`);
let clock = T(9, 14, 50);
const realNow = Date.now; Date.now = () => clock;
const SYMS = ['S0']; for (let i = 1; i < 25; i++) SYMS.push('S' + i);
/* one minute of S0: ORB 09:15-09:18 high 101; flat after; a breakout with 6× volume at 09:30-09:33 */
const bar0 = (t) => { const m = (t - T(9, 15)) / 60e3;
  if (m < 3) return [100, 101, 99.5, 100, 1000]; if (m < 15) return [100.5, 100.8, 100.2, 100.5, 1000]; return [103, 103.2, 102.8, 103, m < 18 ? 6000 : 1000]; };
const barX = (i) => [100 + i, 100.5 + i, 99.5 + i, 100 + i, 1000];
class FakeHist {
  resolve(s) { const i = SYMS.indexOf(String(s)); return i >= 0 ? { securityId: 1000 + i } : null; }
  async candlesUpstoxShape(key, { from }) {
    const i = SYMS.indexOf(key); const open = Date.parse(`${from}T09:15:00+05:30`);
    const end = from === DAY ? clock : Date.parse(`${from}T15:30:00+05:30`); const rows = [];
    for (let t = open; t + 60e3 <= end; t += 60e3) { const b = from === DAY && i === 0 ? bar0(t) : barX(i === 0 ? 0 : i); rows.push([new Date(t).toISOString(), ...b]); }
    return rows.reverse();
  }
}
require.cache[require.resolve('../dhan-history')] = { id: 'x', filename: 'x', loaded: true, exports: FakeHist };
process.env.ORB_SOURCE = 'dhan'; delete process.env.UPSTOX_ACCESS_TOKEN;
const cum = (i) => { let v = 0; for (let t = T(9, 15); t + 60e3 <= clock; t += 60e3) v += i === 0 ? bar0(t)[4] : 1000; return v; };
const price = (i) => { if (clock < T(9, 15)) return 100 + i; const t = T(9, 15) + Math.floor((clock - T(9, 15)) / 60e3) * 60e3; return i === 0 ? bar0(t)[3] : 100 + i; };
const quoteBatch = async (seg, ids) => { const o = {}; for (const id of ids) { const i = id - 1000; o[id] = { last_price: price(i), volume: cum(i), ohlc: { high: i === 0 ? (clock >= T(9, 30) ? 103.2 : 101) : 100.5 + i, low: 99.5 + i, close: 100 + i } }; } return o; };
const app = { get() {}, post() {}, put() {}, delete() {}, use() {} };
const sent = [];
const dir = path.join(os.tmpdir(), 'orb-fast-' + process.pid);
const orb = require('../orb-scanner.js')(app, { dir, archiveDir: dir, universe: () => SYMS, keyOf: () => null, lotOf: () => 1, sources: {}, noTimer: true, quoteBatch,
  notifyOrb: (t) => { const g = orb.S.signals[orb.S.signals.length - 1]; sent.push({ t, at: clock, optionStatus: g && g.option && g.option.status }); } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  console.log('orb-fast-alert\n');
  const run = async (until) => { while (clock < until) { clock += 2000; await orb.tick(); await sleep(1); } };
  await run(T(9, 19)); for (let k = 0; k < 60 && (orb.S.orbQueue || []).length; k++) { clock += 2000; await orb.tick(); await sleep(5); }
  await run(T(9, 33, 2)); await sleep(30);
  const t930 = T(9, 30);
  ok(!orb.S.evaluated.has(t930), 'at 09:33:02 the 09:30-09:33 candle is not evaluated yet (5 s after the close)');
  await run(T(9, 33, 8)); for (let k = 0; k < 50 && !orb.S.evaluated.has(t930); k++) { await sleep(10); clock += 500; await orb.tick(); }
  ok(orb.S.evaluated.has(t930), `evaluated by ${new Date(clock + 5.5 * 3600e3).toISOString().slice(11, 19)} (was 09:33:20 at the earliest)`);
  const g = orb.S.signals.find((x) => x.symbol === 'S0');
  ok(g && g.side === 'CE' && g.time === '09:33', 'S0: CALL BUY on the 09:30-09:33 breakout with the volume spike');
  ok(g.lagSec !== null && g.lagSec <= 12, `lag after the candle close stored: ${g.lagSec} s`);
  const main = sent.filter((x) => /^ORB CALL BUY/.test(x.t));
  ok(main.length === 1 && main[0].optionStatus === 'checking…' && /no order/.test(main[0].t), 'the closed-candle signal is sent at once — before the option premium and news were looked up');
  /* FAST ALERT: ⚡ during the candle, then ✅ at its close */
  const fa = orb.S.early.find((e) => e.symbol === 'S0' && e.side === 'CE');
  const iFast = sent.findIndex((x) => /^⚡ ORB CALL BUY — S0 NOT CONFIRMED/.test(x.t)), iMain = sent.findIndex((x) => /^ORB CALL BUY/.test(x.t));
  ok(fa && fa.closesAt === '09:33' && fa.secondsGained > 60 && iFast >= 0 && iFast < iMain, `⚡ NOT CONFIRMED at ${fa && fa.time}, ${fa && fa.secondsGained} s before the 09:33 close (volume so far ×${fa && fa.volX})`);
  ok(fa.status === 'CONFIRMED' && sent.some((x) => /^✅ CONFIRMED — ORB CALL BUY S0/.test(x.t)), '✅ CONFIRMED when the closed candle gave the signal');
  ok(!orb.S.early.some((e) => e.symbol !== 'S0'), 'no fast alert for the flat stocks');
  for (let k = 0; k < 50 && g.option.status === 'checking…'; k++) await sleep(10);
  ok(g.option.status !== 'checking…' && g.detailAt >= g.decidedAt && typeof g.newsScore !== 'undefined', `option (${g.option.status}) and news filled afterwards on the same row`);
  ok(orb.S.spikes.some((r) => r.symbol === 'S0' && r.orbBuy), 'the spike row is there too');
  /* restart late: the same candle rebuilt by the backfill is history — LATE, never sent */
  Date.now = () => clock;
  const dir2 = path.join(os.tmpdir(), 'orb-fast2-' + process.pid); const sent2 = [];
  const orb2 = require('../orb-scanner.js')(app, { dir: dir2, archiveDir: dir2, universe: () => SYMS, keyOf: () => null, lotOf: () => 1, sources: {}, noTimer: true, quoteBatch, notifyOrb: (t) => sent2.push(t) });
  clock = T(9, 50); for (let k = 0; k < 200 && !orb2.S.signals.length; k++) { clock += 2000; await orb2.tick(); await sleep(3); }
  const g2 = orb2.S.signals.find((x) => x.symbol === 'S0');
  ok(g2 && g2.late === true && sent2.length === 0, 'after a restart the backfilled signal is marked LATE and not sent');
  Date.now = realNow; console.log(`\n${n} assertions passed`); process.exit(0);
})().catch((e) => { Date.now = realNow; console.error(e); process.exit(1); });
