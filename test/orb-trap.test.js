'use strict';
/* @test:unit @test:integration — 05-10-2026 (owner: "TRAPING KYA THAY CHE E PAN APDABOT MA ADD KARVANU"). An ORB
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
  if (m < 3) return [100, 101, 99.5, 100, 1000]; if (m < 15) return [100.5, 100.8, 100.2, 100.5, 1000]; if (m < 18) return [103, 103.2, 102.8, 103, 6000]; return [100.5, 101, 100.2, 100.5, m < 21 ? 7000 : 1000]; };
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
const dir = path.join(os.tmpdir(), 'orb-trap-' + process.pid);
const orb = require('../orb-scanner.js')(app, { dir, archiveDir: dir, universe: () => SYMS, keyOf: () => null, lotOf: () => 1, sources: {}, noTimer: true, quoteBatch,
  notifyOrb: (t) => { const g = orb.S.signals[orb.S.signals.length - 1]; sent.push({ t, at: clock, optionStatus: g && g.option && g.option.status }); } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  console.log('orb-trap\n');
  const run = async (until) => { while (clock < until) { clock += 2000; await orb.tick(); await sleep(1); } };
  await run(T(9, 19)); for (let k = 0; k < 60 && (orb.S.orbQueue || []).length; k++) { clock += 2000; await orb.tick(); await sleep(5); }
  await run(T(9, 33, 10)); for (let k = 0; k < 50 && !orb.S.evaluated.has(T(9, 30)); k++) { await sleep(10); clock += 500; await orb.tick(); }
  const g = orb.S.signals.find((x) => x.symbol === 'S0');
  ok(g && g.side === 'CE' && !g.trap, 'S0 CALL BUY at 09:33, no trap yet');
  await run(T(9, 36, 10)); for (let k = 0; k < 50 && !orb.S.evaluated.has(T(9, 33)); k++) { await sleep(10); clock += 500; await orb.tick(); }
  ok(g.trap && g.trap.kind === 'BULL TRAP' && g.trap.time === '09:36' && g.trap.candlesAfter === 1 && g.trap.close < g.orbHigh, `BULL TRAP at ${g.trap && g.trap.time}: closed ₹${g.trap && g.trap.close} back below the ORB high ₹${g.orbHigh}`);
  ok(g.trap.watch === null && /shakeout/.test(g.trap.odds), `BULL TRAP → no PUT (${g.trap.odds})`);
  const msg = sent.map((x) => x.t).find((t) => /^⚠ BULL TRAP — S0/.test(t));
  ok(msg && /SHAKEOUT/.test(msg) && /do not flip to PUT/.test(msg) && /not an exit or entry rule/.test(msg) && /no order/.test(msg), 'the ⚠ alert says SHAKEOUT, no PUT, a warning not a rule');
  const z = orb.S.trapZone.filter((q) => q.symbol === 'S0');
  ok(z.length === 1 && z[0].kind === 'BULL TRAP' && z[0].watch === null && orb.S.trapZone.every((q) => q.symbol === 'S0'), 'trap watch list: S0 BULL TRAP, nothing for the flat stocks');
  const v = orb.S.signals.filter((x) => x.trap);
  ok(v.length === 1 && orb.S.signals.filter((x) => x.symbol !== 'S0').every((x) => !x.trap), 'only the failed breakout is marked');
  await run(T(9, 48));
  ok(sent.filter((x) => /^⚠/.test(x.t)).length === 1 && !sent.some((x) => /^🪤/.test(x.t)), 'one trap alert only — the watch list does not alert a BULL TRAP');
  Date.now = realNow; console.log(`\n${n} assertions passed`); process.exit(0);
})().catch((e) => { Date.now = realNow; console.error(e); process.exit(1); });
