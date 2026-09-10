/**
 * greek-provenance — a Greek says whether it was observed or computed.
 * Run: node test/greek-provenance.test.js
 *
 * @test:unit @test:integration @test:regression
 *
 * WHY THIS EXISTS
 *   `iv` has carried `ivSource` ('feed' | 'bsm') since the beginning. The four
 *   Greeks carried nothing. A vendor-supplied delta and a delta this server
 *   solved out of Black-Scholes reached every chart, every engine and the
 *   ten-year archive under the same name, and no consumer could tell them apart.
 *
 *   Measured 2026-09-02 against a live NIFTY chain, 166 legs:
 *
 *       all four from the vendor : 91
 *       none from the vendor     :  2
 *       MIXED                    : 73   (44%)
 *       per Greek from the vendor: delta 164, gamma 91, theta 122, vega 122
 *
 *   That measurement decided the shape. One `greekSource` label for all four
 *   would have been false on 44% of rows, and the mix is systematic — the vendor
 *   gives delta almost always and gamma about half the time — not noise that
 *   averages out.
 *
 * THE THIRD ANSWER
 *   null means neither the vendor nor the model produced a value. The number is
 *   still reported as 0 in that case (a known defect, documented at the call
 *   site), so the marker is the only thing separating an absence from a real 0.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); };
const eq = (a, b, m) => { n++; assert.strictEqual(a, b, m); };

const ROOT = path.join(__dirname, '..');
const SRC = ['delta', 'gamma', 'theta', 'vega'];

// ── @test:regression — the producer emits a marker for every Greek ───────────
{
  const src = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  for (const g of SRC) {
    ok(new RegExp(`${g}Src:\\s*gsrc\\.${g}`).test(src),
       `server.js publishes ${g}Src beside ${g} — a Greek without a marker is a model output wearing an observation's name`);
  }
  ok(/gsrc\[name\] = 'feed'/.test(src) && /gsrc\[name\] = 'model'/.test(src) && /gsrc\[name\] = null/.test(src),
     'all three answers exist in the producer: feed, model, and neither');
}

// ── @test:regression — the archive carries them, or provenance dies at the disk ─
{
  const wc = fs.readFileSync(path.join(ROOT, 'warehouse-capture.js'), 'utf8');
  for (const g of SRC) {
    ok(new RegExp(`'${g}Src'`).test(wc),
       `warehouse-capture stores ${g}Src — provenance that lives only in the API is lost the moment it is archived`);
  }
  const capture = require('../warehouse-capture.js');
  const row = capture.buildChainSnapshot('NIFTY', {
    expiry: '2026-09-04', spotPrice: 24000, atmStrike: 24000,
    strikes: [{ strike: 24000, ce: { ltp: 100, delta: 0.5, deltaSrc: 'feed', gammaSrc: 'model', thetaSrc: null, vegaSrc: 'feed' }, pe: null }],
  }, 1000).strikes[0].ce;
  eq(row.deltaSrc, 'feed', 'a string marker survives the archive write');
  eq(row.gammaSrc, 'model', 'and so does the other one');
  eq(row.thetaSrc, null, 'and null stays null — num() would have made it 0, which is a different claim');
}

/* ── @test:unit — the markers must not make the archive write more often ──────
 *
 * The chain fingerprint keys on observed market state only. A Greek flipping
 * from 'feed' to 'model' because the vendor briefly stopped supplying it is not
 * a market event, and if it voted, the capture would write rows all day for
 * nothing — the exact failure that kept the Greeks out of the fingerprint. */
{
  const capture = require('../warehouse-capture.js');
  const chain = (gsrc) => ({
    expiry: '2026-09-04', spotPrice: 24000, atmStrike: 24000,
    strikes: [{ strike: 24000, ce: { ltp: 100, oi: 50, delta: 0.5, deltaSrc: gsrc }, pe: null }],
  });
  const a = capture.buildChainSnapshot('NIFTY', chain('feed'), 1000);
  const b = capture.buildChainSnapshot('NIFTY', chain('model'), 1000);
  eq(capture.chainFingerprint(a), capture.chainFingerprint(b),
     'provenance rides along in the row but gets no vote on whether the market changed');
}

/* ── @test:integration — the invariant, against the running process ───────────
 *
 * Presence is not the property worth testing. The property is that the marker
 * and the number agree: a marked Greek has a value, an unmarked one does not. */
(async () => {
  let chain = null;
  try {
    const res = await fetch('http://127.0.0.1:3000/api/options/chain?instrument=NIFTY',
      { signal: AbortSignal.timeout(25000) });
    chain = await res.json();
  } catch (_) {
    console.log('\n  UNEVALUABLE — no server on :3000, so the live invariant was NOT checked.');
    console.log(`  Source-level checks above still ran.\n\n${n} assertions passed`);
    /* EXIT 3 = UNEVALUABLE. It ran, it did not fail, and it checked nothing.
     *
     * `test/run.js` reads only the exit code. Exiting 0 from here put this suite in
     * the passed count while its own output said the live checks had been skipped —
     * the exact PASS/UNEVALUABLE merge this project refuses everywhere else.     */
    process.exit(3);
  }

  const legs = [];
  for (const row of chain.strikes || []) for (const t of ['ce', 'pe']) if (row[t]) legs.push(row[t]);
  ok(legs.length > 0, 'the live chain returned legs to check');

  const tally = { feed: 0, model: 0, none: 0, mixed: 0 };
  let disagree = 0, missing = 0;
  for (const leg of legs) {
    const marks = SRC.map((g) => leg[`${g}Src`]);
    if (marks.some((m) => m === undefined)) { missing++; continue; }
    for (const g of SRC) {
      const mark = leg[`${g}Src`], val = leg[g];
      /* A marked Greek must have a value, and an unmarked one must not. If these
         ever disagree, the marker is decorative and worse than nothing.
         ─────────────────────────────────────────────────────────────────────
         CORRECTED 2026-09-09, and the proof is this file's own header.
         Lines 26-28 say: "null means neither the vendor nor the model produced a
         value. THE NUMBER IS STILL REPORTED AS 0 IN THAT CASE (a known defect,
         documented at the call site)". The rule below was `val === 0`, and it was
         only meaningful BECAUSE of that defect.
         The defect is fixed: server.js metric() now returns null, not 0, when
         neither produced a value — and its own comment says "It is that change".
         So a marked 0 is now a GENUINE MEASUREMENT, and the old rule flagged it.
         Measured against the live chain 2026-09-09, market open, 174 legs: 92
         gammas, 60 thetas and 60 vegas are exactly 0 and marked `feed`. The
         21900 CE, deep ITM, reports delta 1 and gamma 0 — which is precisely what
         that option's Greeks are. The feed sent them; the marker is right.
         The real invariant is presence, so it is tested as presence. */
      const absent = val === null || val === undefined;
      if (mark && absent) disagree++;
      if (!mark && !absent) disagree++;
    }
    const set = new Set(marks);
    if (set.size > 1) tally.mixed++;
    else if (set.has('feed')) tally.feed++;
    else if (set.has('model')) tally.model++;
    else tally.none++;
  }

  console.log(`\n  live legs: ${legs.length} — all-feed ${tally.feed}, all-model ${tally.model}, ` +
              `mixed ${tally.mixed}, none ${tally.none}`);

  /* PROOF THAT THE CORRECTED RULE IS NOT MERELY A WEAKER ONE.
     The original defect was a marker sitting beside a value nobody produced. Both
     shapes of that are constructed here and must still be caught — otherwise the
     2026-09-09 correction above would have traded a real check for a green tick. */
  {
    const rule = (mark, val) => {
      const absent = val === null || val === undefined;
      return (mark && absent) || (!mark && !absent);
    };
    ok(rule('feed', null) === true,
      'a marker beside a value nobody produced is STILL caught — that is the original defect');
    ok(rule('model', undefined) === true, 'and so is a model marker on a missing value');
    ok(rule(null, 0.42) === true, 'and an unmarked Greek that has a value is still caught');
    ok(rule('feed', 0) === false,
      'while a feed-supplied 0 now passes — a deep-ITM gamma really is 0, and calling that '
      + 'decorative was the stale rule, not a defect');
    ok(rule(null, null) === false, 'and an unmarked absence passes, as it should');
  }

  eq(missing, 0, `${missing} leg(s) carried no markers at all — the producer did not reach them`);
  eq(disagree, 0,
     `${disagree} Greek(s) disagree with their own marker. A marker that does not match the number ` +
     'beside it is decorative, and decorative provenance is worse than none — it invites trust it has not earned.');
  ok(tally.mixed > 0 || tally.feed + tally.model > 0,
     'the tally is populated, so this assertion is examining real rows rather than an empty list');

  console.log(`\n${n} assertions passed`);
})();
