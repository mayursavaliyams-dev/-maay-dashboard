/* TEST CATEGORIES — @test:regression @test:integration @test:failure
   Declared 2026-10-10 (PROGRESS-S1) from what this file ACTUALLY contains; nothing else is claimed. */
'use strict';
/**
 * orb-source — the ORB scanner MOUNTS, under every source it claims to support.
 *
 * WHY THIS TEST EXISTS
 *
 *   On 2026-09-25 the scanner was moved from Upstox to Dhan behind ORB_SOURCE. The
 *   new `keyOf` read `SOURCE`, but `SOURCE` was declared further down the same
 *   function. A `const` is in its temporal dead zone until its own line runs, so the
 *   2026-09-26 boot logged
 *
 *       [orb-scanner] mount failed: Cannot access 'SOURCE' before initialization
 *
 *   and the scanner — which runs inside the LIVE server — did not exist until the
 *   next restart. Nothing else noticed: server.js catches the mount error so the rest
 *   of the bot can boot, `node --check` passed because the file is valid syntax, and
 *   every other suite stayed green.
 *
 *   A syntax check cannot see this class of fault. Only running the module can. So
 *   this suite calls the real factory with a fake app, once per source, and asserts
 *   the route was registered.
 */

const assert = require('assert');
const path = require('path');

let passed = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); console.log('  ✓ ' + msg); passed++; };

/* A stand-in for Express that only records what was registered. */
function fakeApp() {
  const routes = [];
  const reg = (method) => (p) => { routes.push(method + ' ' + p); };
  return { routes, get: reg('GET'), post: reg('POST'), put: reg('PUT'), delete: reg('DELETE'), use: () => {} };
}

function freshScanner() {
  const file = require.resolve(path.join(__dirname, '..', 'orb-scanner.js'));
  delete require.cache[file];
  return require(file);
}

function deps(extra = {}) {
  return {
    dir: path.join(require('os').tmpdir(), 'orb-source-test'),
    archiveDir: path.join(require('os').tmpdir(), 'orb-source-test-archive'),
    universe: () => ['RELIANCE', 'TCS'],
    keyOf: (s) => 'NSE_EQ|' + s,
    lotOf: () => 1,
    sources: {},
    noTimer: true,                      // mount only; never start the 10-second loop
    ...extra,
  };
}

const saved = {
  ORB_SOURCE: process.env.ORB_SOURCE,
  STOCK_CHAIN_SOURCE: process.env.STOCK_CHAIN_SOURCE,
  LIVE_CONNECTOR: process.env.LIVE_CONNECTOR,
};
const restore = () => { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } };

console.log('orb-source\n');

/* ── §1 — each supported source mounts ───────────────────────────────────────*/
console.log('  §1 — the scanner mounts under each source it names');

for (const src of ['dhan', 'upstox']) {
  process.env.ORB_SOURCE = src;
  const app = fakeApp();
  let err = null;
  try { freshScanner()(app, deps({ quoteBatch: async () => ({}) })); } catch (e) { err = e; }
  ok(err === null, `ORB_SOURCE=${src}: the factory runs to the end — ${err ? 'THREW: ' + err.message : 'no throw'}`);
  ok(app.routes.includes('GET /api/orb-scanner'), `ORB_SOURCE=${src}: GET /api/orb-scanner is registered`);
}

/* ── §2 — the fallback chain, which is how the live server reaches it ────────*/
console.log('\n  §2 — with ORB_SOURCE unset, it follows the rest of the bot');
delete process.env.ORB_SOURCE;
process.env.STOCK_CHAIN_SOURCE = 'dhan';
{
  const app = fakeApp();
  let err = null;
  try { freshScanner()(app, deps({ quoteBatch: async () => ({}) })); } catch (e) { err = e; }
  ok(err === null, 'STOCK_CHAIN_SOURCE=dhan alone: mounts — this is the path .env actually takes');
  ok(app.routes.includes('GET /api/orb-scanner'), 'and the route is there');
}

/* ── §3 — an unknown name is refused, not guessed ────────────────────────────*/
console.log('\n  §3 — a name it has no path for is refused');
process.env.ORB_SOURCE = 'kotak';
{
  let err = null;
  try { freshScanner()(fakeApp(), deps()); } catch (e) { err = e; }
  ok(err && /unknown ORB_SOURCE/.test(err.message),
    'ORB_SOURCE=kotak throws "unknown ORB_SOURCE" — named, never inferred, like connector-select');
  ok(!(err && /before initialization/.test(err.message)),
    'and the refusal is the deliberate one, not a temporal-dead-zone accident');
}

/* ── §4 — the Dhan path without its dependency says so ───────────────────────*/
console.log('\n  §4 — Dhan without a quote function mounts, and reports why it cannot poll');
process.env.ORB_SOURCE = 'dhan';
{
  const app = fakeApp();
  let err = null;
  try { freshScanner()(app, deps({ quoteBatch: null })); } catch (e) { err = e; }
  ok(err === null, 'mounting does not require quoteBatch — the server passes null when the connector cannot quote a basket');
}

restore();
console.log(`\n${passed} assertions passed`);
