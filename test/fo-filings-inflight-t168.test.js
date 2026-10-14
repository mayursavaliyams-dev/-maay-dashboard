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
 * §1 = behaviour that must survive the fix. §2 = the bug as it was; the T168 fix (15:3x) flipped each
 * §2 assertion on purpose and says so in its message. §3 = the edges of the fix (no last good read,
 * force, a success ending the back-off, the scan path keeping single-flight).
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

  /* §2 was the bug (11:0x, unchanged code): an in-flight call waited the whole deadline with a last
     good read in hand, and 3 failures in a row were 3 new exchange fetches. FIXED 15:3x (T168):
     fetch({ wait: false }) answers IN_FLIGHT at once when a last good read exists (the route shows it
     as LAST_GOOD), and a failure starts a back-off (failGapMs) during which no new fetch starts. */
  console.log('§2 FIXED (T168): no wait with a last good read; back off after a failure');
  {
    // last good read exists; the next exchange fetch hangs 400 ms; the route deadline here is 150 ms (3,000 ms live)
    const f = exchange(['ok', { hangMs: 400 }]);
    const a = new NseAnnouncements({ fetch: f, minGapMs: 20 });
    await a.fetch();
    await sleep(30);                                              // past the min gap → the next call fetches
    const first = a.fetch();                                      // starts the slow fetch (in flight)
    const t0 = Date.now();
    const got = await withDeadline(() => a.fetch({ wait: false }), 150, 'nse-announcements');
    const waited = Date.now() - t0;
    ok(got.ok === true && got.timedOut !== true && waited < 100,
      `FIXED (T168): with a last good read in hand, a page call during an in-flight fetch answers at once (${waited} ms, was the whole 150 ms deadline)`);
    ok(got.value.ok === false && got.value.reason === 'IN_FLIGHT' && got.value.inFlight === true && got.value.rows.length === 0,
      'the answer is IN_FLIGHT, ok:false with no rows (never an empty day) — the route then shows the last good read as LAST_GOOD with its age');
    ok(a.status().inFlight === true && a.lastGood() !== null, 'status() says a fetch is in flight, and the last good read is there');
    const done = await first;
    ok(done.ok === true && f.apiCalls() === 2 && a.status().inFlight === false, 'the slow fetch itself still finishes and is kept (one exchange call, not two)');
  }
  {
    // success, then the exchange starts failing; min gap since the success has passed
    const f = exchange(['ok', 'fail', 'fail', 'fail']);
    const a = new NseAnnouncements({ fetch: f, minGapMs: 20, failGapMs: 60000 });
    await a.fetch();
    await sleep(30);
    const r1 = await a.fetch();
    const r2 = await a.fetch();
    const r3 = await a.fetch();
    ok(!r1.ok && r1.reason === 'UNREACHABLE' && !r2.ok && r2.reason === 'BACKOFF' && !r3.ok && r3.reason === 'BACKOFF' && f.apiCalls() === 2,
      `FIXED (T168): after a failure the next calls inside the back-off start NO exchange fetch (${f.apiCalls() - 1} fetch after the success, was 3)`);
    ok(r2.rows.length === 0 && r2.backoff === true && r2.retryInMs > 0 && /NOT an empty day/.test(r2.detail),
      'a back-off answer is ok:false with no rows, says when the next try is, and is never an empty day');
    ok(a.status().stats.failed === 1 && a.status().stats.backedOff === 2 && a.status().lastOkAt !== null && a.status().backoffUntil > Date.now(),
      'one failure counted, two back-offs counted (not silent); lastOkAt stays the last SUCCESS; status() shows backoffUntil');
  }

  console.log('§3 the edges of the fix');
  {
    // no last good read: a page call still waits on the in-flight fetch (the route says SLOW_SOURCE, as before)
    const f = exchange([{ hangMs: 400 }]);
    const a = new NseAnnouncements({ fetch: f, minGapMs: 0 });
    const first = a.fetch();
    const got = await withDeadline(() => a.fetch({ wait: false }), 150, 'nse-announcements');
    ok(got.timedOut === true, 'with NO last good read, wait:false still waits (there is nothing better to show) → the route answers SLOW_SOURCE');
    await first;
  }
  {
    // force bypasses the back-off (someone asked explicitly); a success ends the back-off
    const f = exchange(['fail', 'ok', 'ok']);
    const a = new NseAnnouncements({ fetch: f, minGapMs: 0, failGapMs: 60000 });
    const r1 = await a.fetch();
    const r2 = await a.fetch({ force: true });
    ok(!r1.ok && r2.ok && f.apiCalls() === 2, 'force bypasses the back-off');
    const r3 = await a.fetch();
    ok(r3.ok && r3.reason !== 'BACKOFF' && f.apiCalls() === 3 && a.status().backoffUntil === null, 'and a success ends it: the next call (min gap 0) fetches again');
  }
  {
    // the lanes' scan path keeps single-flight: the default wait:true still hands over the same promise
    const f = exchange(['ok', { hangMs: 80 }]);
    const a = new NseAnnouncements({ fetch: f, minGapMs: 0 });
    await a.fetch();
    const [x, y] = await Promise.all([a.fetch(), a.fetch()]);
    ok(x.ok && y.ok && x.reason !== 'IN_FLIGHT' && y.reason !== 'IN_FLIGHT' && f.apiCalls() === 2, 'the default (scan path) still waits for the fresh read — wait:false is the page route only');
  }

  /* §4 (2026-10-15 00:1x): the 10-14 13:18 live read had filings p95 3,013 ms again — 1 call of 10. That call
     was not in flight and not in a back-off: it was the call that STARTED a refresh (min gap over), and it
     waited the whole route deadline with a last good read in hand. Pinned on unchanged code first (16/16,
     157 ms = the whole 150 ms deadline); FIXED 00:1x: that call answers REFRESHING at once, the refresh runs on. */
  console.log('§4 FIXED: the page call that STARTS a refresh (min gap over, no back-off, last good read in hand)');
  {
    const f = exchange(['ok', { hangMs: 400 }]);
    const a = new NseAnnouncements({ fetch: f, minGapMs: 20 });
    await a.fetch();
    await sleep(30);                                              // past the min gap; nothing in flight
    const t0 = Date.now();
    const got = await withDeadline(() => a.fetch({ wait: false }), 150, 'nse-announcements');
    const waited = Date.now() - t0;
    ok(got.timedOut !== true && got.ok === true && waited < 100,
      `FIXED (T168 §4): the call that starts a refresh answers at once (${waited} ms, was the whole 150 ms deadline)`);
    ok(got.value.ok === false && got.value.reason === 'REFRESHING' && got.value.inFlight === true && got.value.rows.length === 0
      && /NOT an empty day/.test(got.value.detail),
      'the answer is REFRESHING, ok:false with no rows (never an empty day) — the route shows the last good read as LAST_GOOD');
    ok(a.status().inFlight === true && a.status().stats.background === 1 && f.apiCalls() === 2,
      'the refresh really started (in flight, ONE exchange call) and is counted in stats.background');
    const again = await a.fetch({ wait: false });
    ok(again.reason === 'IN_FLIGHT' && f.apiCalls() === 2, 'a second page call meanwhile is IN_FLIGHT — no second exchange call');
    await sleep(450);
    ok(a.status().inFlight === false && a.lastGood().at > t0 && a.status().stats.ok === 2 && f.apiCalls() === 2,
      'the background refresh lands: the last good read the route shows next is the NEW one');
  }
  {
    // no last good read: the call that starts the first fetch still waits (nothing better to show) → SLOW_SOURCE
    const f = exchange([{ hangMs: 400 }]);
    const a = new NseAnnouncements({ fetch: f, minGapMs: 0 });
    const got = await withDeadline(() => a.fetch({ wait: false }), 150, 'nse-announcements');
    ok(got.timedOut === true && a.status().stats.background === 0, 'with NO last good read the starting call still waits → the route answers SLOW_SOURCE');
    await sleep(450);
  }
  {
    // force (asked explicitly) still waits for the fresh read
    const f = exchange(['ok', { hangMs: 80 }]);
    const a = new NseAnnouncements({ fetch: f, minGapMs: 60000 });
    await a.fetch();
    const r = await a.fetch({ force: true, wait: false });
    ok(r.ok === true && r.cached === false && f.apiCalls() === 2 && a.status().stats.background === 0, 'force=1 still waits for the fresh exchange read');
  }
  {
    // a refresh that FAILS in the background: next page call is BACKOFF (no new fetch), last good read kept
    const f = exchange(['ok', 'fail', 'ok']);
    const a = new NseAnnouncements({ fetch: f, minGapMs: 20, failGapMs: 60000 });
    await a.fetch();
    await sleep(30);
    const r1 = await a.fetch({ wait: false });
    await sleep(20);
    const r2 = await a.fetch({ wait: false });
    ok(r1.reason === 'REFRESHING' && r2.reason === 'BACKOFF' && f.apiCalls() === 2 && a.lastGood() !== null && a.status().stats.failed === 1,
      'a background refresh that fails starts the back-off (no third call) and the last good read is kept');
  }

  console.log(`\nfo-filings-inflight-t168: ${pass} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
