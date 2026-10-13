'use strict';
/**
 * T159 L3 — characterization FIRST (2026-10-13, market hours, no live code changed). docs/251 §3-§4.
 * Run: node test/regime-daily-closes-t159.test.js
 *
 * @test:characterization @test:regression @test:unit
 *
 * WHAT WAS MEASURED (GET /api/data-panel lanes.data.byCaller, 12:09 IST, 0 Dhan calls)
 *   "server·_chartFetchCandles ← server·_dailyCloses ← server·_computeRegime" = 496 Dhan data-lane calls by 12:09.
 *
 * WHY (server.js _chartFetchCandles, pinned below on the REAL function text with a fake broker — never Dhan)
 *   _dailyCloses(inst) asks _chartFetchCandles(inst, 15): one /v2/charts/intraday 1-min call PER DAY for the last 15
 *   weekdays. The merged answer is cached for only 30 s, so every regime read more than 30 s after the last one fetches
 *   all 15 days again — although the 14 past sessions cannot change intraday. Holidays are not skipped either.
 *
 * §1 = behaviour that must survive the fix. §2 = the cost as it is today; the L3 fix (after 15:30) flips each §2
 * assertion on purpose (past days fetched once per IST day, only today re-read) and says so in its message.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8').replace(/\r\n/g, '\n');
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

/* the real function, cut out of server.js (from its header to the first closing brace at column 0) */
const m = /async function _chartFetchCandles\(inst, days = 5\) \{[\s\S]*?\n\}\n/.exec(SRC);
ok(!!m, 'server.js still has async function _chartFetchCandles(inst, days = 5)');

function load(clockMs) {
  const calls = [];
  const clock = { now: clockMs };
  class FakeDate extends Date { constructor(...a) { if (a.length) super(...a); else super(clock.now); } static now() { return clock.now; } }
  const live = { client: { _post: async (url, body) => {
    calls.push({ url, day: body.fromDate, at: clock.now });
    const t0 = Date.parse(body.fromDate + 'T03:45:00Z') / 1000;               // 09:15 IST
    return { timestamp: [t0, t0 + 60], open: [1, 1], high: [1, 1], low: [1, 1], close: [100, 101], volume: [0, 0] };
  } } };
  const fn = new Function('Date', 'live', 'PS_INSTS', '_chartCandleCache', '_chartCandleAt', `${m[0]}; return _chartFetchCandles;`)(
    FakeDate, live, { NIFTY: { sid: 13 } }, {}, {});
  return { fn, calls, clock };
}

(async () => {
  /* Tue 2026-10-13 12:09 IST */
  const T = Date.parse('2026-10-13T06:39:00Z');

  console.log('§1 must survive the fix');
  {
    const { fn, calls } = load(T);
    const r = await fn('NIFTY', 15);
    const days = calls.map((c) => c.day);
    ok(days.length === 15 && days[days.length - 1] === '2026-10-13', `15 weekdays asked, newest = today (got ${days.length}, last ${days[days.length - 1]})`);
    ok(days.every((d) => ![0, 6].includes(new Date(d + 'T00:00:00Z').getUTCDay())), 'no Saturday / Sunday is asked');
    ok(days.slice().sort().join() === days.join(), 'merged oldest → newest');
    ok(r.timestamp.length === 30 && r.close.length === 30, 'merged answer holds every bar of every day');
    ok(calls.every((c) => c.url === '/v2/charts/intraday'), 'intraday 1-min route only');
  }
  {
    const { fn, calls, clock } = load(T);
    await fn('NIFTY', 15); clock.now += 20000; await fn('NIFTY', 15);
    ok(calls.length === 15, `a second read within 30 s is served from memory (calls ${calls.length})`);
  }

  console.log('§2 the cost today (the L3 fix flips these)');
  {
    const { fn, calls, clock } = load(T);
    await fn('NIFTY', 15); clock.now += 31000; await fn('NIFTY', 15);
    const second = calls.slice(15);
    ok(second.length === 15, `PINNED (L3 flips: expect 1 = today only): a read 31 s later re-fetches all 15 days (got ${second.length})`);
    ok(second.filter((c) => c.day < '2026-10-13').length === 14, 'PINNED (L3 flips: expect 0): 14 immutable past sessions fetched again');
    /* one regime read a minute over a 375-min session = 375 × 15 = 5,625 calls/day at most; measured 496 by 12:09 */
  }
  {
    const { fn, calls } = load(Date.parse('2026-10-21T06:39:00Z'));      // the week after the 2026-10-20 holiday (ROADMAP: Tue 20 holiday)
    await fn('NIFTY', 15);
    ok(calls.some((c) => c.day === '2026-10-20'), 'PINNED (L3 flips: holidays skipped via market-calendar): a market holiday is still asked');
  }

  console.log(`\nregime-daily-closes-t159: ${pass} checks passed`);
})().catch((e) => { console.error(e); process.exit(1); });
