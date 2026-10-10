/* TEST CATEGORIES — @test:integration @test:regression @test:failure
   Declared 2026-10-10 (PROGRESS-S1) from what this file ACTUALLY contains; nothing else is claimed. */
'use strict';
/**
 * no-repaint — the fixture half of the owner's NO-REPAINT VERIFICATION PROTOCOL
 * (docs/198-NO-REPAINT-PROTOCOL.md; results docs/199-NO-REPAINT-RESULTS.md), as a guard on the
 * EMA 9/21 scanner (ema-scanner/).
 * Run: node test/no-repaint.test.js        (≈ 10 s; no network, no data/ writes — temp dirs only)
 *
 * Every check drives the scanner's OWN code (candles.js, indicators.js, signals.js and the live
 * mount index.js with a fake broker) on synthetic sessions built in tools/no-repaint-verify.js:
 *   F1  closed-candle door (§1-2)          F2  intrabar cross that reverts → no card (§22)
 *   F3  intrabar cross that survives → one card at the close (§23, §7)
 *   F4  a later reversal is a new event (§24)   F5  15m vote = latest CLOSED 15m candle (§10)
 *   F6  no retroactive rewrite (§11)        F7  restart → identical ledger (§25)
 *   F8  same session ×3 → byte-identical ledger (§21)
 *   F9  future-data poison (§27)            F10 truncation (§28)
 *   F11 batch = point-in-time (§26)         F12 the 10:30-10:35 cross is reported live (§23 §26)
 *   X1-X10 edge cases (§37, §38)
 *
 * THIS SUITE IS EXPECTED TO FAIL until the scanner is fixed. Zero tolerance (§39-44): it asserts
 * the protocol, not the current behaviour. At the time of writing (2026-10-09) F7, F12, X2, X7, X9
 * and X10 fail — the 5-minute timeframe is evaluated only every 15 minutes, a restart adds cards,
 * EMA equality is decided on float noise, a missing candle and a late tick pass silently, and the
 * "IV + OI" inputs do not exist in the signal. Do not weaken a check to make it pass; fix the
 * scanner (docs/199 lists every fix) and the check turns green by itself.
 *
 * FIX ROUND 1 (2026-10-09, docs/199 "Fix round 1"): F7, F12, X2, X7, X9 pass. X6 was re-stated to
 * the owner's §9 window ("cross within the last 3 closed candles" — a decision 120 s after a 5m
 * close is valid, one 3 closed bars later is STALE DATA), replacing the old 90-second rule it
 * pinned. X10 (IV / OI as signal inputs) still fails: out of scope for round 1.
 *
 * FIX ROUND 2 (2026-10-09, docs/199 "Fix round 2"): X10 is now a behavioural check (it used to grep
 * signals.js for a gate name). IV and the 15-minute OI change are signal inputs read as known at the
 * bar close (ema-scanner/ivoi.js); X10 passes only if (a) poisoning / cutting every IV and OI
 * observation after T leaves the snapshot at T byte-identical at every minute of a session, (b) an OI
 * outage gives "OI DATA MISSING" exactly where the window needs it and no interpolated value, (c) every
 * card of the production mount stores its inputs as of its close with times ≤ the close, (d)/(e) a
 * mount whose IV/OI is poisoned / cut after 11:00 leaves every card up to 11:00 identical, (f) no source
 * → WAIT "IV DATA MISSING" / "OI DATA MISSING" on every card, (g) news changes no decision. The fixture
 * mounts (F2-F8, F12) now run WITH the IV/OI feed, so F7 also proves the restart reloads it.
 * Green here (22/22) is necessary, not sufficient, for PHASE 2 — PASS: docs/199 §9 lists the
 * requirements that cannot be tested offline, and each one is a blocker under §44.
 */
const assert = require('assert');
const path = require('path');

const V = require(path.join(__dirname, '..', 'tools', 'no-repaint-verify.js'));

(async () => {
  console.log('\nno-repaint protocol — fixture checks (Phase 2)\n');
  const t0 = Date.now();
  const checks = await V.fixtureChecks();
  let pass = 0;
  const failed = [];
  for (const c of checks) {
    if (c.pass) { pass++; console.log(`  ✓ ${c.id} ${c.protocol} — ${c.detail}`); }
    else { failed.push(c); console.log(`  ✗ ${c.id} ${c.protocol} — ${c.detail}`); }
  }
  console.log(`\n${pass} of ${checks.length} protocol checks pass (${Date.now() - t0} ms)`);
  assert.ok(checks.length >= 20, `the fixture set ran (${checks.length} checks)`);
  if (failed.length) {
    console.log(`\nPHASE 2 — FAIL: ${failed.map((c) => c.id).join(', ')} (see docs/199-NO-REPAINT-RESULTS.md)`);
    process.exit(1);
  }
  console.log('\nall fixture checks pass');
})().catch((e) => { console.error(e); process.exit(1); });
