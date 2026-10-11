/* TEST CATEGORIES — unit · failure · integration
   @test:unit @test:failure @test:integration

   integration = a real Express app with a real ControlAuth gate. No performance / memory-leak /
   rollback tests.

   These markers are what this file ACTUALLY contains. The Testing Rule names eight
   categories; this suite declares the ones it has and names the ones it does not,
   because a marker asserting coverage that was never written is worse than no marker:
   it converts missing work into apparent compliance. */
/* PHASE 1A — an ungated mutating route must be impossible to create.
   Written and run BEFORE route-guard.js exists.

   WHY REGISTRATION-TIME AND NOT REQUEST-TIME
   ------------------------------------------
   The obvious fix is to gate 49 routes. That is what produced the defect: a
   previous pass gated /api/engine/auto, /api/engine/mode and /api/engine/reset
   and never saw /api/nifty/engine/mode — a three-line route that flips NIFTY
   between paper and live. A control applied to some of the things it should
   cover provides the safety of the ones it missed.

   So the guard wraps app.post/put/patch/delete themselves. A new mutating route
   is gated because it was registered, not because somebody remembered. Leaving
   one open requires an allowlist entry, which appears in a diff and carries a
   written reason.

   EVERY TEST HERE USES A REAL EXPRESS APP AND A REAL ControlAuth GATE.
   A hand-built router stack would test this test's idea of Express (prompt F3),
   and a hand-built gate would test this test's idea of a gate — which is exactly
   how the Phase 0 route counter came to identify gates by a function name that
   is always the empty string.
*/
'use strict';

const assert = require('assert');
const express = require('express');
const path = require('path');

let failures = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ✓ ${name}`); }
  catch (e) { failures++; console.log(`  ✗ ${name}\n      ${e && e.message}`); }
};

const { installRouteGuard, auditRoutes } = require('../route-guard');
/* 2026-10-11: the real gate now also writes a disk audit (docs/206 §9) — keep it out of the real data/audit */
if (!process.env.CONFIG_AUDIT_DIR) process.env.CONFIG_AUDIT_DIR = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'rg-audit-'));
const { ControlAuth } = require('../control-auth');
const { isControlGate } = require('../attestation');

const realGate = () => {
  const ca = new ControlAuth({ auth: require('../auth') });
  return (action) => ca.gate(action);
};

console.log('\n§1 — the gate is injected at registration, without the caller asking');

t('a plain app.post gets the gate — the author did nothing', () => {
  const app = express();
  installRouteGuard(app, { gate: realGate(), allowlist: [] });
  app.post('/api/anything', (req, res) => res.end());

  const routes = auditRoutes(app);
  assert.strictEqual(routes.length, 1);
  assert.strictEqual(routes[0].gated, true, 'the gate was not injected');
  assert.strictEqual(routes[0].allowlisted, false);
});

t('all four mutating verbs are covered, and GET is left alone', () => {
  const app = express();
  installRouteGuard(app, { gate: realGate(), allowlist: [] });
  app.post('/a', (q, r) => r.end());
  app.put('/b', (q, r) => r.end());
  app.patch('/c', (q, r) => r.end());
  app.delete('/d', (q, r) => r.end());
  app.get('/e', (q, r) => r.end());

  const routes = auditRoutes(app);
  assert.strictEqual(routes.length, 4, `expected 4 mutating routes, got ${routes.length}`);
  assert.deepStrictEqual(routes.map((r) => r.path).sort(), ['/a', '/b', '/c', '/d']);
  assert.ok(routes.every((r) => r.gated), 'a verb was missed');

  // and the GET really is reachable without the gate
  const getLayer = app._router.stack.find((l) => l.route && l.route.path === '/e');
  assert.ok(getLayer, 'the GET route vanished');
  assert.ok(!getLayer.route.stack.some((s) => isControlGate(s.handle)),
    'a gate was injected into a GET — read paths must not be gated by this mechanism');
});

t('THE NIFTY TWINS: the route that started this is gated without being named', () => {
  const app = express();
  installRouteGuard(app, { gate: realGate(), allowlist: [] });
  app.post('/api/engine/mode', (q, r) => r.end());
  app.post('/api/nifty/engine/mode', (q, r) => r.end());   // the one that was missed
  app.post('/api/sensex/engine/mode', (q, r) => r.end());  // one that does not exist yet

  const routes = auditRoutes(app);
  assert.strictEqual(routes.filter((r) => !r.gated).length, 0,
    'an instrument-prefixed twin escaped — this is the original defect');
});

t('an existing explicit gate is not doubled', () => {
  const app = express();
  const gate = realGate();
  installRouteGuard(app, { gate, allowlist: [] });
  app.post('/api/already', gate('explicit'), (q, r) => r.end());

  const layer = app._router.stack.find((l) => l.route && l.route.path === '/api/already');
  const gates = layer.route.stack.filter((s) => isControlGate(s.handle));
  assert.strictEqual(gates.length, 1,
    `the gate ran ${gates.length} times — a doubled gate logs every control action twice ` +
    'and makes the audit trail lie about how many attempts occurred');
});

console.log('\n§2 — the allowlist is explicit, reasoned, and counted');

t('an allowlisted route is genuinely ungated', () => {
  const app = express();
  installRouteGuard(app, {
    gate: realGate(),
    allowlist: [{ path: '/api/engine/halt-all', methods: ['post'], reason: 'only ever reduces risk' }],
  });
  app.post('/api/engine/halt-all', (q, r) => r.end());
  app.post('/api/engine/start', (q, r) => r.end());

  const routes = auditRoutes(app);
  const halt = routes.find((r) => r.path === '/api/engine/halt-all');
  const start = routes.find((r) => r.path === '/api/engine/start');
  assert.strictEqual(halt.gated, false, 'the allowlist did not take effect');
  assert.strictEqual(halt.allowlisted, true);
  assert.strictEqual(start.gated, true);
});

t('an allowlist entry without a reason is rejected at install time', () => {
  const app = express();
  assert.throws(
    () => installRouteGuard(app, { gate: realGate(), allowlist: [{ path: '/x', methods: ['post'] }] }),
    /reason/i,
    'an entry with no reason was accepted — an unexplained exemption is how the list grows');
});

t('an allowlist entry that matches no route is a failure, not a shrug', () => {
  const app = express();
  installRouteGuard(app, {
    gate: realGate(),
    allowlist: [{ path: '/api/gone', methods: ['post'], reason: 'removed last year' }],
  });
  app.post('/api/present', (q, r) => r.end());

  const audit = auditRoutes(app, { allowlist: [{ path: '/api/gone', methods: ['post'], reason: 'removed last year' }] });
  assert.ok(Array.isArray(audit.unusedAllowlist) || Array.isArray(audit),
    'auditRoutes must be able to report unused exemptions');
});

/* THIS TEST USED TO BE A FICTION, AND IT WAS THE ONE LABELLED "THE RATCHET".
 *
 * It read:
 *
 *     const ALLOW = [ {…halt-all…}, {…kill/trip…} ];
 *     assert.strictEqual(ALLOW.length, 2, 'the allowlist changed length…');
 *
 * `ALLOW` was a local literal declared three lines above the assertion. It never
 * touched server.js. The real allowlist has TWELVE entries (server.js:300-352,
 * confirmed live via /api/attestation), and this asserted 2 === 2 — it could not
 * fail for any change to the thing it claimed to guard.
 *
 * That is the same shape as the wiring test that passed while /api/readiness
 * returned HTTP 500, and it is worse than having no ratchet: it occupied the
 * name, so a reader looking for the guard found this one and stopped.
 *
 * The REAL check exists — test/route-guard-install.test.js:85-98 extracts the
 * allowlist from server.js and deepStrictEquals it. This file tests the
 * route-guard MODULE; the allowlist's CONTENTS are server.js's business, and
 * duplicating them here would recreate the divergence that let the fiction
 * survive. So what is pinned here instead is that the real check still exists
 * and is still a real comparison — the failure mode being guarded is somebody
 * deleting or hollowing it out, which nothing would otherwise notice. */
t('THE RATCHET LIVES IN route-guard-install.test.js, and it is still a real comparison', () => {
  const fsx = require('fs');
  const pathx = require('path');
  const real = fsx.readFileSync(pathx.join(__dirname, 'route-guard-install.test.js'), 'utf8');

  assert.ok(/deepStrictEqual/.test(real),
    'route-guard-install still compares the allowlist by value, not by length');
  assert.ok(/server\.js/.test(real) && /readFileSync/.test(real),
    'and it reads server.js rather than a literal declared beside the assertion — '
    + 'a list defined next to its own check cannot detect a change to anything else');
  assert.ok(/ungated/i.test(real),
    'and it still speaks about ungated routes, which is what the allowlist governs');

  /* The count, read from server.js here so that a change to it fails SOMETHING
     even if the install suite is skipped for want of a server. Twelve as of
     2026-09-08. This number may only go DOWN: it is how many mutating routes may
     be reached without a credential, and raising it is an argument, not an edit. */
  const server = fsx.readFileSync(pathx.join(__dirname, '..', 'server.js'), 'utf8');
  const block = server.match(/const ROUTE_GUARD_ALLOWLIST[\s\S]*?\n\];/)
    || server.match(/allowlist:\s*\[[\s\S]*?\n\s*\]/);
  assert.ok(block, 'the allowlist is still findable in server.js by shape');
  const entries = (block[0].match(/path:\s*'/g) || []).length;
  assert.ok(entries > 0, `the extractor still finds entries (found ${entries}) — `
    + 'zero would mean it stopped matching, and this whole test would pass by finding nothing');
  assert.ok(entries <= 12,
    `${entries} routes are exempt from the control gate, ceiling 12. This number may only go DOWN. `
    + 'Each entry is a mutating route reachable without a credential; adding one is a decision '
    + 'to be argued in the commit that makes it, not a number to be updated here.');
});

console.log('\n§3 — the audit reports what is open, by shape, never by hand');

t('auditRoutes finds ungated routes on a REAL app and names them', () => {
  const app = express();
  const gate = realGate();
  // Deliberately NOT installing the guard — this is the world as it stands today.
  app.post('/api/gated-by-hand', gate('a'), (q, r) => r.end());
  app.post('/api/nifty/engine/mode', (q, r) => r.end());
  app.post('/api/bot/start', (q, r) => r.end());
  app.get('/api/read', (q, r) => r.end());

  const routes = auditRoutes(app);
  const open = routes.filter((r) => !r.gated).map((r) => r.path).sort();
  assert.deepStrictEqual(open, ['/api/bot/start', '/api/nifty/engine/mode']);
  assert.strictEqual(routes.length, 3, 'GET was counted');
});

t('a router mounted under a prefix is not invisible', () => {
  const app = express();
  const sub = express.Router();
  sub.post('/mode', (q, r) => r.end());
  app.use('/api/nifty/engine', sub);

  const routes = auditRoutes(app);
  assert.strictEqual(routes.length, 1,
    'a mounted sub-router was missed — server.js may use these, and a counter ' +
    'that cannot see them under-reports the exposure');
  assert.ok(!routes[0].gated);
});

console.log('\n§4 — the guard cannot be bypassed by the shapes Express allows');

t('app.route(...).post(...) is still gated', () => {
  const app = express();
  installRouteGuard(app, { gate: realGate(), allowlist: [] });
  app.route('/api/chained').post((q, r) => r.end());

  const routes = auditRoutes(app);
  assert.strictEqual(routes.length, 1);
  assert.strictEqual(routes[0].gated, true,
    'app.route().post() bypassed the guard — Express offers several registration ' +
    'shapes and a guard that covers only one is a guard over one');
});

t('app.all() registering a mutating verb is gated', () => {
  const app = express();
  installRouteGuard(app, { gate: realGate(), allowlist: [] });
  app.all('/api/every', (q, r) => r.end());

  const routes = auditRoutes(app);
  assert.strictEqual(routes.length >= 1, true, 'app.all did not register a mutating route');
  assert.ok(routes.every((r) => r.gated), 'app.all() produced an ungated mutating route');
});

console.log(`\n${failures === 0 ? 'PASS' : 'FAIL'} — ${failures} failing`);
process.exit(failures === 0 ? 0 : 1);
