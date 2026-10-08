/**
 * route-smoke — every registered GET /api route answers without crashing.
 * Run: node test/route-smoke.test.js
 *
 * @test:integration @test:regression @test:failure
 *
 * WHY THIS EXISTS
 *   On 2026-09-02 `/api/readiness` was returning HTTP 500 —
 *   `ReferenceError: path is not defined` — while the full suite reported
 *   112/112 green. The readiness page had been dead since the calibration change
 *   and nothing noticed.
 *
 *   The wiring test that was supposed to cover it greps server.js for the route
 *   string. That proves REGISTRATION. It cannot prove EXECUTION, and the defect
 *   lived entirely in the gap between the two.
 *
 *   Measured the same day: 203 distinct /api paths in server.js, 64 mentioned
 *   anywhere in test/. About 139 routes had never been executed by anything.
 *
 * WHAT IT DOES AND DOES NOT ASSERT
 *   It asserts only that a route does not 5xx. A 400 or 404 from a route that
 *   wants a query parameter is a route working correctly — this file is not a
 *   contract test and does not pretend to be one. A 5xx is the server failing to
 *   handle its own request, and there is no input for which that is correct.
 *
 * WHY IT DOES NOT SPAWN ITS OWN SERVER
 *   server.js starts engines, opens broker connections and writes into data/.
 *   A second instance would race the real one over the same files. So this runs
 *   against whatever is already listening, and when nothing is, it says so in
 *   the loudest terms available rather than passing quietly.
 *
 * WHY CONCURRENCY IS LOW
 *   Several of these routes reach the broker. The connector owns its own call
 *   rate, but firing 135 requests at once is a burst it should not have to
 *   absorb during a live session. Four at a time, and it is still fast.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const BASE = process.env.SMOKE_BASE || 'http://127.0.0.1:3000';
const CONCURRENCY = 4;
const TIMEOUT_MS = 12000;

let failures = 0;
function t(name, fn) {
  try { fn(); console.log(`  ✓ ${name}`); }
  catch (e) { failures++; console.log(`  ✗ ${name}\n      ${e.message}`); }
}

/* ── the route inventory, taken from the source ───────────────────────────────
 *
 * Read out of server.js rather than kept as a hand-maintained list, so a new
 * route is covered the day it is written and nobody has to remember this file. */
function registeredGetRoutes(src) {
  const out = [];
  for (const m of src.matchAll(/app\.get\(\s*['"](\/api\/[^'"]*)['"]/g)) out.push(m[1]);
  return [...new Set(out)].sort();
}

/* `/api/gex/:inst(nifty|sensex|banknifty)` declares its own valid values in the
 * pattern. Use the first alternative rather than inventing one — a guessed
 * parameter tests the guess, not the route. */
/* Some parameters are legitimately OPEN-ENDED. `/api/range/:symbol` accepts any
 * NSE equity — constraining it to a fixed list to satisfy this file would break
 * the route to make a test pass. So such routes declare a SAMPLE here instead,
 * and are then genuinely exercised rather than exempted. Covering is strictly
 * better than excusing: an exemption list grows and an exercised route does not.
 *
 * A sample must be a value the route is MEANT to take. If a sample ever needs to
 * be something odd to get a 200, that is the route telling you something. */
const SAMPLES = {
  '/api/range/:symbol': 'RELIANCE',
  /* any F&O stock in the stock-options archive; RELIANCE always is */
  '/api/move-watch/:sym': 'RELIANCE',
};

function concreteUrl(route) {
  const m = route.match(/:([a-zA-Z_]+)\(([^)]+)\)/);
  if (m) return { url: route.replace(/:[a-zA-Z_]+\([^)]+\)/, m[2].split('|')[0]), covered: true };
  if (Object.prototype.hasOwnProperty.call(SAMPLES, route)) {
    return { url: route.replace(/:[a-zA-Z_]+/, SAMPLES[route]), covered: true, sampled: true };
  }
  if (route.includes(':')) return { url: null, covered: false, why: 'takes a parameter with no declared value set, and no SAMPLES entry' };
  return { url: route, covered: true };
}

/* A dropped connection is retried once; a TIMEOUT is not.
 *
 * Measured 2026-09-02: this file hits four routes at a time and one of them
 * (/api/opt-at-low) takes over 10 seconds, so the server can drop a connection
 * under load this test created itself. That failure says nothing about the
 * route, and a safety test that cries wolf is one people learn to ignore.
 *
 * The distinction is the point: a timeout means the route did not answer, which
 * is exactly the defect this file exists to catch, and it is never retried. */
async function hit(url, attempt = 0) {
  const started = Date.now();
  try {
    const res = await fetch(BASE + url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    return { url, status: res.status, ms: Date.now() - started, retried: attempt > 0 };
  } catch (e) {
    const timedOut = e.name === 'TimeoutError';
    if (!timedOut && attempt === 0) {
      await new Promise((r) => setTimeout(r, 1500));
      return hit(url, 1);
    }
    return { url, status: null, ms: Date.now() - started, retried: attempt > 0,
             error: timedOut ? `no answer in ${TIMEOUT_MS}ms` : `${e.message} (retried once)` };
  }
}

async function pool(items, worker, width) {
  const out = [];
  let i = 0;
  await Promise.all(Array.from({ length: width }, async () => {
    while (i < items.length) { const k = i++; out[k] = await worker(items[k]); }
  }));
  return out;
}

(async () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const routes = registeredGetRoutes(src);
  const plans = routes.map((r) => ({ route: r, ...concreteUrl(r) }));
  const testable = plans.filter((p) => p.covered);
  const uncoverable = plans.filter((p) => !p.covered);

  console.log(`\nroute-smoke — ${routes.length} GET /api routes registered in server.js`);

  t('the inventory is read from the source, not from a list kept by hand', () => {
    assert.ok(routes.length > 50,
      `only ${routes.length} routes found — the extractor has probably stopped matching, which would make this whole file pass by finding nothing`);
  });

  /* A server that is not running must never look like a server that passed. */
  const alive = await hit('/api/readiness');
  if (alive.status === null) {
    console.log(`\n  UNEVALUABLE — nothing is listening on ${BASE}.`);
    console.log(`  ${testable.length} routes were NOT checked. This is not a pass; it is an absence of evidence.`);
    console.log(`  Start the server and run again:  node server.js\n`);
    console.log(`${failures === 0 ? 'UNEVALUABLE' : 'FAIL'} — ${failures} failing, and the live routes were NOT checked`);
  /* EXIT 3 = UNEVALUABLE, and it is not the same thing as PASS.
   *
   * This branch is reached when the evidence could not be gathered — nothing is
   * listening, so the live checks did not run. The file's own output already said
   * so in words. The EXIT CODE said 0, and `test/run.js` reads only the exit
   * code, so the summary line counted this suite among the passes: "121/121
   * suites passed" while four suites had checked nothing.
   *
   * That is the one merge this project forbids everywhere else — PASS, BLOCKED
   * and UNEVALUABLE are three outcomes, never two. The runner now counts 3
   * separately and refuses to call it a pass. */
    process.exit(failures === 0 ? 3 : 1);
  }

  const results = await pool(testable.map((p) => p.url), hit, CONCURRENCY);

  /* 500 and 502 are not the same finding, and merging them would hide one of
   * them. 500 is this server failing to handle its own request — there is no
   * input for which that is correct. 502/503 is this server correctly reporting
   * that something it depends on is unavailable, which is the route working.
   *
   * This distinction was drawn on 2026-09-02 after /api/dhan/login was fixed
   * FROM 500 TO 502 — the route got better and a "no 5xx" assertion still called
   * it broken. Upstream failures are listed by name every run so they stay
   * visible rather than tolerated. */
  const crashed = results.filter((r) => r.status === 500);
  const upstream = results.filter((r) => r.status === 502 || r.status === 503 || r.status === 504);
  const noAnswer = results.filter((r) => r.status === null);
  const ok = results.filter((r) => r.status !== null && r.status < 500);

  console.log(`\n  answered under 500 : ${ok.length}`);
  console.log(`  500 (we crashed)   : ${crashed.length}`);
  console.log(`  no answer          : ${noAnswer.length}`);
  if (upstream.length) {
    console.log(`  upstream degraded  : ${upstream.length} — reported correctly, not a fault of this server`);
    for (const u of upstream) console.log(`      ${u.status}  ${u.url}`);
  }
  if (uncoverable.length) {
    console.log(`  not coverable here : ${uncoverable.length}`);
    for (const u of uncoverable) console.log(`      ${u.route} — ${u.why}`);
  }

  const slow = ok.filter((r) => r.ms > 3000).sort((a, b) => b.ms - a.ms).slice(0, 5);
  if (slow.length) {
    console.log(`  slowest answers    :`);
    for (const s of slow) console.log(`      ${String(s.ms).padStart(6)}ms  ${s.url}`);
  }

  t('no GET route crashes with a 500', () => {
    assert.strictEqual(crashed.length, 0,
      `${crashed.length} route(s) failed inside the server:\n      ` +
      crashed.map((r) => `500  ${r.url}`).join('\n      ') +
      '\n      A 500 is the server failing to handle its own request. There is no input for which that is correct.');
  });

  t('every route answers within the timeout', () => {
    assert.strictEqual(noAnswer.length, 0,
      `${noAnswer.length} route(s) did not answer:\n      ` +
      noAnswer.map((r) => `${r.url} — ${r.error}`).join('\n      ') +
      '\n      A route that hangs is a route that will hang the page that calls it.');
  });

  t('every registered route was actually reached', () => {
    assert.strictEqual(uncoverable.length, 0,
      `${uncoverable.length} route(s) could not be exercised: ${uncoverable.map((u) => u.route).join(', ')}. ` +
      'Give the parameter a declared value set in the route pattern, or this file cannot see them.');
  });

  console.log(`\n${failures === 0 ? 'PASS' : 'FAIL'} — ${failures} failing`);
  process.exit(failures === 0 ? 0 : 1);
})();
