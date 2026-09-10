'use strict';
/**
 * readiness — the three agent blockers this page could not see.
 * Run: node test/readiness-agent-checks.test.js
 *
 * @test:unit @test:regression @test:failure @test:boundary
 * @test:characterization @test:integration @test:security @test:rollback
 *
 * WHY THESE THREE
 *
 * readiness.html says of itself: *"Real trade and recommendation gates. This page
 * shows runtime blockers, not intention."* Measured 2026-09-08, three runtime
 * blockers existed that it could not see:
 *
 *   1. ANTHROPIC_API_KEY was set, `aiAvailable()` said `reason: null`, and every
 *      real call returned HTTP 401. A present, dead credential.
 *   2. Not one agent forecast had ever been scored — every likelihood the system
 *      states is an unscored forecast.
 *   3. Six of ten catalyst lanes have no real source, so a silent run is not
 *      evidence of a quiet market.
 *
 * All three gate whether anything this system writes may be called a
 * recommendation, which is exactly what this page is for.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

const server = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
const code = server.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
const page = fs.readFileSync(path.join(ROOT, 'public', 'readiness.html'), 'utf8');

console.log('readiness — agent blockers\n');

/* ── §1 — the three checks exist and block ─────────────────────────────────*/
console.log('  §1 — three blockers, in the area they actually gate');

for (const id of ['model-credential', 'forecast-calibration', 'fo-source-coverage']) {
  ok(new RegExp(`id: '${id}'`).test(code), `readiness carries a '${id}' check`);
}
ok((code.match(/area: 'recommendation'/g) || []).length >= 4,
  'all three sit in the `recommendation` area — they gate whether anything written here may be '
  + 'called a recommendation, which is not the same gate as placing an order');

/* ── §2 — NOT_PROBED IS NOT READY. The assertion this file exists for. ─────*/
console.log('\n  §2 — an unmeasured credential is unmeasured');

ok(/status: 'NOT_PROBED', blocking: true/.test(code),
  'before any probe completes the credential check is NOT_PROBED and BLOCKING — a credential that '
  + 'has not been checked is not a credential that works');
ok(/NOT_PROBED is not READY/.test(server),
  'and it says so in words, because "no result yet" rendering as green is the whole failure');
ok(/blocking: ai\.status !== 'READY'/.test(code),
  'and only a real READY clears it — REJECTED, UNREACHABLE and ABSENT all keep blocking');

/* The measured case: a present, dead key. */
ok(/indistinguishable to a reader/.test(server),
  'a REJECTED key explains that every agent will read UNAVAILABLE and that nothing else would '
  + 'point at the cause — which is what made this defect survive');

/* ── §3 — the probe must never delay the page ──────────────────────────────*/
console.log('\n  §3 — a slow third party is a different fault');

ok(/_CRED_TTL_MS/.test(code) && /10 \* 60 \* 1000/.test(code),
  'the probe is cached, so opening the page does not spend a network request per view');
ok(!/await require\('\.\/preflight-credentials'\)/.test(code),
  'and it is NOT awaited inside the snapshot — a hanging third-party API would otherwise make this '
  + 'page look broken, which is a different fault from the one it is reporting');
ok(/\.then\(\(rows\)/.test(code) && /\.catch\(\(e\)/.test(code),
  'the background probe handles both outcomes; a rejected promise does not become an unhandled one');
ok(/_credProbe\.running/.test(code),
  'and a probe already in flight is not started again on every request');

/* ── §4 — calibration and coverage report what is actually true ────────────*/
console.log('\n  §4 — the other two, measured live');

const rep = require(path.join(ROOT, 'fo-calibration')).report();
ok(rep.status !== 'CALIBRATED',
  `calibration is ${rep.status} with ${rep.scored} scored — so the check blocks, correctly`);
ok(/UNSCORED FORECAST/.test(server),
  'and the detail names what every agent number currently is: an unscored forecast');

const sum = require(path.join(ROOT, 'fo-lanes')).laneSummary();
ok(sum.partial + sum.noSource > 0,
  `${sum.partial + sum.noSource} of ${sum.total} lanes are blind, so coverage blocks too`);
ok(/blocking: sum === null \|\| blind > 0/.test(code),
  'coverage blocks while ANY lane is blind, and an unloadable lane list blocks rather than passing');
ok(/never "nothing happened"/.test(server),
  'and the detail repeats the rule, because this page is where someone decides to trust a quiet run');

/* ── §5 — the page's own API list is true ──────────────────────────────────*/
console.log('\n  §5 — the page documents what it actually calls');

const fetches = [...page.matchAll(/fetch\('([^']+)'/g)].map((m) => m[1]);
ok(fetches.length === 1 && fetches[0] === '/api/readiness',
  `the page makes exactly ONE call (${fetches.join(', ')}) — the old list implied five`);
ok(/the ONLY call this page makes/.test(page),
  'and the Required-APIs section says so, rather than listing four routes the page never touches');
ok(/Feeding it, server-side/.test(page),
  'the other sources are listed as what feeds it server-side, which is what they are');
ok(/preflight:creds/.test(page) && /Presence is not readiness/.test(page),
  'including the credential probe, with the reason it exists');
ok(/fo-monitor\/calibration/.test(page) && /fo-monitor\/lanes/.test(page),
  'and the two agent sources added today');

/* The statuses the new checks emit must render, not fall through to a default. */
for (const st of ['not_probed', 'uncalibrated', 'partial', 'rejected', 'unreadable']) {
  ok(new RegExp(`\\.pill\\.${st}\\b`).test(page),
    `the page has a colour for '${st}' — an unstyled pill reads as neutral, and REJECTED is not neutral`);
}
ok(/\.pill\.rejected[^{]*\{[^}]*#ffc8d1/.test(page),
  'and REJECTED is coloured as an alarm, not as a warning');

console.log(`\n${pass} assertions passed`);
