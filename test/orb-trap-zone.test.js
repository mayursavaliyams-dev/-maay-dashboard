'use strict';
/* @test:unit @test:integration — 05-10-2026 (owner: "TRAP NE PARFECT … BANAVO"). The trap watch list over every stock: a failed
   breakdown is a BEAR TRAP → CALL WATCH (🪤 alert only with trap volume ≥ 2×, 5 an hour); a failed breakout up then a re-break of the
   ORB high → RE-BREAK UP → CALL WATCH; the move after each is measured. (Original header kept below.) An ORB
   signal whose next 3-min candle closes back inside the opening range is a BULL TRAP: marked on the signal and alerted as a
   SHAKEOUT (6 months of data: the bigger move after a failed breakout up was still UP → never flip to PUT); every stock's
   first ORB break / trap / re-break goes to the trap watch list. A warning and a watch, not an entry or exit rule. */
const assert = require('assert'); const path = require('path'); const os = require('os');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const DAY = '2026-10-06', PREV = '2026-10-05';
const T = (h, m, s = 0) => Date.parse(`${DAY}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}+05:30`);
let clock = T(9, 14, 50);
const realNow = Date.now; Date.now = () => clock;
const SYMS = ['S0']; for (let i = 1; i < 25; i++) SYMS.push('S' + i);
/* one minute of S0: ORB 09:15-09:18 high 101; flat after; a breakout with 6× volume at 09:30-09:33 */
const bar0 = (t) => { const m = (t - T(9, 15)) / 60e3;
  if (m < 3) return [100, 101, 99.5, 100, 1000]; if (m < 15) return [100.2, 100.4, 100, 100.2, 1000];
  if (m < 18) return [99.8, 99.9, 99.1, 99.2, 1000];          // 09:30-09:33 closes below the ORB low 99.5
  if (m < 21) return [99.3, 100.1, 99.3, 100, 8000];          // 09:33-09:36 back above it, heavy volume → BEAR TRAP
  if (m < 45) return [100.2, 100.4, 100, 100.2, 1000];
  if (m < 48) return [100.8, 101.7, 100.8, 101.6, 1000];      // 10:00-10:03 above the ORB high 101
  if (m < 51) return [101.4, 101.5, 100.7, 100.8, 1000];      // 10:03-10:06 back below → BULL TRAP
  if (m < 54) return [101, 101.9, 101, 101.8, 1000];          // 10:06-10:09 above again → RE-BREAK UP
  return [101.8, 102.6, 101.7, 102.5, 1000]; };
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
const dir = path.join(os.tmpdir(), 'orb-zone-' + process.pid);
const orb = require('../orb-scanner.js')(app, { dir, archiveDir: dir, universe: () => SYMS, keyOf: () => null, lotOf: () => 1, sources: {}, noTimer: true, quoteBatch,
  notifyOrb: (t) => { const g = orb.S.signals[orb.S.signals.length - 1]; sent.push({ t, at: clock, optionStatus: g && g.option && g.option.status }); } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  console.log('orb-trap-zone\n');
  const run = async (until) => { while (clock < until) { clock += 2000; await orb.tick(); await sleep(1); } };
  const settle = async (t) => { for (let k = 0; k < 60 && !orb.S.evaluated.has(t); k++) { await sleep(10); clock += 500; await orb.tick(); } };
  await run(T(9, 19)); for (let k = 0; k < 60 && (orb.S.orbQueue || []).length; k++) { clock += 2000; await orb.tick(); await sleep(5); }
  await run(T(9, 36, 10)); await settle(T(9, 33));
  const bt = orb.S.trapZone.find((q) => q.symbol === 'S0' && q.kind === 'BEAR TRAP');
  ok(bt && bt.time === '09:36' && bt.watch === 'CALL WATCH' && bt.candles === 1, `BEAR TRAP at ${bt && bt.time} → CALL WATCH (${bt && bt.odds})`);
  ok(bt.volX >= 2 && sent.some((x) => /^🪤 BEAR TRAP — S0/.test(x.t) && /not an entry rule/.test(x.t) && /no order/.test(x.t)), `🪤 alert sent (trap volume ×${bt.volX}), labelled a watch, not an entry rule`);
  await run(T(10, 9, 10)); await settle(T(10, 6));
  const kinds = orb.S.trapZone.filter((q) => q.symbol === 'S0').map((q) => q.kind);
  ok(kinds.includes('BULL TRAP') && kinds.includes('RE-BREAK UP'), `then BULL TRAP (10:06) and RE-BREAK UP (10:09): ${kinds.join(', ')}`);
  const rb = orb.S.trapZone.find((q) => q.kind === 'RE-BREAK UP');
  ok(rb.watch === 'CALL WATCH' && !sent.some((x) => /^🪤 RE-BREAK UP/.test(x.t)), 'RE-BREAK UP → CALL WATCH on the page; no 🪤 alert because its volume was ordinary');
  ok(orb.S.trapZone.find((q) => q.kind === 'BULL TRAP').watch === null, 'BULL TRAP → no side (shakeout)');
  await run(T(10, 40));
  ok(bt.up60 !== null && bt.up60 > 1.5 && bt.dn60 !== null, `move after the BEAR TRAP measured: up ${bt.up60}% / down ${bt.dn60}% within 60 min`);
  ok(orb.S.trapZone.every((q) => q.symbol === 'S0'), 'flat stocks: nothing');
  Date.now = realNow; console.log(`\n${n} assertions passed`); process.exit(0);
})().catch((e) => { Date.now = realNow; console.error(e); process.exit(1); });
