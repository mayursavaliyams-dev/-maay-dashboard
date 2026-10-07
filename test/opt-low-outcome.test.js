'use strict';
/**
 * opt-low-outcomes — the ledger that is supposed to say whether the "will it go
 * up" call was right.
 * Run: node test/opt-low-outcome.test.js
 *
 * @test:unit @test:regression @test:failure @test:boundary
 * @test:characterization @test:integration @test:security @test:rollback
 *
 * WHAT WAS MEASURED — 2026-09-11
 *
 * `data/opt-low-outcomes.json` holds 1,000 recorded calls. 394 had resolved, and
 * 378 of those had "hit a target" — a 95.9% success rate, which is the kind of
 * number that should stop a reader rather than please one.
 *
 * The targets are a recovery toward the day's HIGH. A leg recorded while it is
 * already high in its own range therefore gets a target1 BELOW the price it was
 * recorded at, and the very next poll reports "last price reached target1".
 *
 *     resolved rows                        394
 *     entry ALREADY at/above target1       292   (74.1%)  -> hit rate 100.0%
 *     entry genuinely below target1        102            -> hit rate  84.3%
 *
 * So three-quarters of the ledger was recording a race that was already won.
 *
 * On the 102 rows that ARE tests, the stated probability is ordered correctly but
 * wrong in level, understating by 60-70 points:
 *
 *     stated  0-9%   -> actually hit  75.8%
 *     stated 10-19%  -> actually hit  87.5%
 *     stated 40-49%  -> actually hit 100.0%
 *
 * This file guards the first of those two findings. The second is a calibration
 * problem, not a code defect, and it needs days rather than a fix.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

console.log('opt-low-outcomes\n');

const src = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
const i = src.indexOf('function _resolveOptLowOutcome(');
ok(i > 0, 'the resolver is found in server.js');
const fn = src.slice(i, src.indexOf('\nfunction ', i + 10));

/* ── §1 — a row that was already past its target is not a test ─────────────*/
console.log('\n  §1 — nothing risked, nothing forecast');

ok(/NOT_A_TEST/.test(fn),
  'the resolver has a NOT_A_TEST outcome — a row recorded ABOVE its own target1 predicted nothing '
  + 'and moved nowhere, and scoring it as a hit is what produced a 95.9% success rate');

ok(/entryPx >= Number\(sp\.target1\)/.test(fn),
  'and the condition is exactly that: the recorded entry was already at or above target1');

/* The guard is worthless if it runs after the target branches, because those
   would claim the row first. Position is the assertion. */
ok(fn.indexOf('NOT_A_TEST') < fn.indexOf("status = 'TARGET1'"),
  'it is checked BEFORE the target branches — running it afterwards would let the hit be recorded '
  + 'first and the guard would never fire');
ok(fn.indexOf('NOT_A_TEST') < fn.indexOf("status = 'STOP_OR_FAILED_LOW'"),
  'and before the stop branch too, so such a row is not counted as a loss either');

ok(/existing\?\.entry \?\? row\.last/.test(fn),
  'the entry used is the one RECORDED on the row, falling back to the current price only for a row '
  + 'being created — using the live price would re-judge an old row against a number it never had');

/* ?? not ||. `entry` of 0 is not a missing entry, and Number(null) is 0. */
ok(!/existing\?\.entry \|\| row\.last/.test(fn),
  'and it uses ?? rather than ||, so an entry of 0 is not silently treated as absent');

/* ── §2 — it is neither a hit nor a miss ───────────────────────────────────*/
console.log('\n  §2 — a third outcome, not a relabelled second one');

ok(/neither a hit nor a miss/.test(fn),
  'the reason says the row is neither a hit nor a miss. Folding these into misses would be as '
  + 'wrong as folding them into hits — the call was never put at risk');

/* ── §3 — history is not rewritten ─────────────────────────────────────────*/
console.log('\n  §3 — what is on disk stays on disk');

ok(/Existing rows on disk are left exactly as they are/.test(fn),
  'the change governs what is WRITTEN from here, not what was already recorded — 292 rows carry a '
  + 'hit they should not have, and silently rewriting the owner\'s ledger is a decision, not a fix');

/* ── §4 — the real file, as it actually is ─────────────────────────────────*/
console.log('\n  §4 — the ledger on disk');

{
  const f = path.join(ROOT, 'data', 'opt-low-outcomes.json');
  if (!fs.existsSync(f)) {
    ok(true, 'no ledger on this machine — SKIPPED, and the skip is reported rather than passing '
      + 'silently');
  } else {
    const doc = JSON.parse(fs.readFileSync(f, 'utf8'));
    const rows = Array.isArray(doc) ? doc : (doc.rows || []);
    const resolved = rows.filter((r) => r.status && r.status !== 'PENDING');
    const already = resolved.filter((r) => {
      const t1 = r.sellPlan && r.sellPlan.target1;
      return t1 != null && Number(r.entry) >= Number(t1);
    });
    const days = new Set(rows.map((r) => r.day));

    ok(rows.length > 0, `${rows.length} recorded calls, ${resolved.length} resolved`);
    ok(already.length > 0,
      `${already.length} of the ${resolved.length} resolved rows were already past target1 when `
      + 'written. They are still on disk and still say TARGET — this documents the debt rather '
      + 'than hiding it');
    ok(days.size < 30,
      `the ledger covers ${days.size} day(s). Below 30 nothing here is a rate — it is an anecdote, `
      + 'and this assertion fails on purpose once enough days exist to demand a real calibration '
      + 'check be written');
  }
}

console.log(`\n${pass} assertions passed`);
