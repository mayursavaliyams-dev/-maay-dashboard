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
 * §1 = behaviour that must survive the fix. §2 = FLIPPED by the L3 fix (2026-10-13 18:xx, owner data budget): a closed
 * session is kept per inst+date, only today's live day is re-read, NSE holidays are skipped, and after 15:35 today is
 * closed too.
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
  const cal = { holidayName: (d) => (d === '2026-10-20' ? 'Diwali (test)' : null) };
  const fn = new Function('Date', 'live', 'PS_INSTS', '_chartCandleCache', '_chartCandleAt', '_chartDayCache', 'require', '_noteCatch', `${m[0]}; return _chartFetchCandles;`)(
    FakeDate, live, { NIFTY: { sid: 13 } }, {}, {}, new Map(), (p) => { if (p === './market-calendar') return cal; throw new Error('unexpected require ' + p); }, () => {});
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

  console.log('§2 the L3 fix (was: every read > 30 s later re-fetched all 15 days)');
  {
    const { fn, calls, clock } = load(T);
    await fn('NIFTY', 15); clock.now += 31000; const r2 = await fn('NIFTY', 15);
    const second = calls.slice(15);
    ok(second.length === 1 && second[0].day === '2026-10-13', `FLIPPED: a read 31 s later re-reads TODAY only (got ${second.length}: ${second.map((c) => c.day).join(',')}) — was 15`);
    ok(r2.timestamp.length === 30, 'and the merged answer still holds every bar of all 15 days (14 from the day cache)');
    /* 375 regime reads a session × 1 call = ≤ 375/day instead of ≤ 5,625 (measured 496 by 12:09 on 10-13) */
  }
  {
    const { fn, calls, clock } = load(Date.parse('2026-10-13T10:10:00Z'));   // 15:40 IST: the session is over
    await fn('NIFTY', 15); clock.now += 31000; await fn('NIFTY', 15);
    ok(calls.length === 15, `after 15:35 today is a closed session too: the second read costs 0 calls (total ${calls.length})`);
  }
  {
    const { fn, calls } = load(Date.parse('2026-10-21T06:39:00Z'));      // the week after the 2026-10-20 holiday (ROADMAP: Tue 20 holiday)
    await fn('NIFTY', 15);
    ok(!calls.some((c) => c.day === '2026-10-20') && calls.length === 15, 'FLIPPED: the NSE holiday 2026-10-20 is skipped (market-calendar) and 15 TRADING days are still asked');
  }

  console.log(`\nregime-daily-closes-t159: ${pass} checks passed`);
})().catch((e) => { console.error(e); process.exit(1); });
