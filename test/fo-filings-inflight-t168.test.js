'use strict';
/**
 * T168 — characterization FIRST (2026-10-13, market hours, no live code changed).
 * Run: node test/fo-filings-inflight-t168.test.js
 *
 * @test:characterization @test:regression @test:failure @test:unit
 *
 * WHAT WAS MEASURED (tools/live-check.js, 0 Dhan calls)
 *   /api/fo-monitor/filings p95 3,007 ms (09:16), 3,029 ms (10:20), 3,013 ms with p50 3,001 ms (11:04).
 *   Every slow call waited the route's full 3 s deadline (server.js `_withDeadline(... 3000)`).
 *
 * WHY (read in nse-announcements.js, pinned below on an INJECTED fetch, never the exchange)
 *   1. single-flight: a page call that arrives while an NSE fetch is in flight is handed that same
 *      promise, so it waits for the exchange (up to the 25 s fetch timeout) — the route's deadline
 *      is what stops it, at 3 s, even though a last good read exists the whole time.
 *   2. a FAILED fetch never sets `_lastAt` and has no backoff: once the min gap since the last
 *      SUCCESS has passed, every later call starts a new exchange fetch.
 *
 * §1 = behaviour that must survive the fix. §2 = the bug as it is today; the T168 fix (after 15:30)
 * flips each §2 assertion on purpose and says so in its message.
 */

const assert = require('assert');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const { NseAnnouncements } = require(path.join(ROOT, 'nse-announcements.js'));
const { withDeadline } = require(path.join(ROOT, 'route-snapshot.js'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ROW = { symbol: 'RELIANCE', sm_name: 'Reliance Industries Limited', desc: 'Bagging/Receiving of orders/contracts',
  an_dt: '13-Oct-2026 10:01:12', seq_id: 1 };
const jsonReply = (body) => ({ ok: true, status: 200, headers: { getSetCookie: () => [] }, text: async () => JSON.stringify(body) });

/* An exchange whose API answer is chosen per call: 'ok' | 'fail' | { hangMs } (answers ok after a delay). */
function exchange(plan) {
  let calls = 0;
  const f = async (url) => {
    if (!String(url).includes('/api/')) return { ok: true, status: 200, headers: { getSetCookie: () => ['sid=abc; Path=/'] }, text: async () => '<html>' };
    const step = plan[Math.min(calls, plan.length - 1)]; calls++;
    if (step === 'fail') throw new Error('The operation was aborted due to timeout');
    if (step && step.hangMs) { await sleep(step.hangMs); return jsonReply([ROW]); }
    return jsonReply([ROW]);
  };
  f.apiCalls = () => calls;
  return f;
}

(async () => {
  console.log('§1 must survive the fix');
  {
    const f = exchange(['ok']);
    const a = new NseAnnouncements({ fetch: f, minGapMs: 60000 });
    const r1 = await a.fetch();
    ok(r1.ok && r1.rows.length === 1 && a.lastGood() && a.lastGood().rows.length === 1, 'a successful read is kept as the last good read');
    const r2 = await a.fetch();
    ok(r2.cached === true && f.apiCalls() === 1, 'inside the min gap a second call is served from cache — no new exchange call');
  }
  {
    const f = exchange([{ hangMs: 80 }]);
    const a = new NseAnnouncements({ fetch: f, minGapMs: 0 });
    const [x, y] = await Promise.all([a.fetch(), a.fetch()]);
    ok(x.ok && y.ok && f.apiCalls() === 1 && a.status().stats.coalesced === 1, 'two callers at once = ONE exchange call (single-flight)');
  }
  {
    const f = exchange(['fail']);
    const a = new NseAnnouncements({ fetch: f, minGapMs: 0 });
    const r = await a.fetch();
    ok(r.ok === false && r.reason === 'UNREACHABLE' && Array.isArray(r.rows) && r.rows.length === 0 && a.lastGood() === null,
      'a failure with no earlier read is ok:false (never an empty day) and there is no last good read');
  }

  console.log('§2 the bug as it is today (T168 flips these)');
  {
    // last good read exists; the next exchange fetch hangs 400 ms; the route deadline here is 150 ms (3,000 ms live)
    const f = exchange(['ok', { hangMs: 400 }]);
    const a = new NseAnnouncements({ fetch: f, minGapMs: 20 });
    await a.fetch();
    await sleep(30);                                              // past the min gap → the next call fetches
    const first = a.fetch();                                      // starts the slow fetch (in flight)
    const t0 = Date.now();
    const got = await withDeadline(() => a.fetch(), 150, 'nse-announcements');
    const waited = Date.now() - t0;
    ok(got.timedOut === true && waited >= 140, `BUG (T168): with a last good read in hand, a page call during an in-flight fetch waits the whole deadline (${waited} ms of 150) — fix: answer lastGood at once`);
    ok(a.lastGood() !== null, 'the last good read was available the whole time (the route then shows it as LAST_GOOD, after the wait)');
    await first;
  }
  {
    // success, then the exchange starts failing; min gap since the success has passed
    const f = exchange(['ok', 'fail', 'fail', 'fail']);
    const a = new NseAnnouncements({ fetch: f, minGapMs: 20 });
    await a.fetch();
    await sleep(30);
    const r1 = await a.fetch();
    const r2 = await a.fetch();
    const r3 = await a.fetch();
    ok(!r1.ok && !r2.ok && !r3.ok && f.apiCalls() === 4,
      `BUG (T168): after a failure there is no backoff — 3 calls in a row = 3 new exchange fetches (${f.apiCalls() - 1}) — fix: back off after a failure`);
    ok(a.status().stats.failed === 3 && a.status().lastOkAt !== null, 'a failure does not move lastOkAt (correct: it is the last SUCCESS) — which is why the min gap never applies');
  }

  console.log(`\nfo-filings-inflight-t168: ${pass} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
