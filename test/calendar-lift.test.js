'use strict';
/**
 * calendar-lift — the published board-meeting numbers must be DERIVABLE, and the
 * two modules that publish them must agree.
 * Run: node test/calendar-lift.test.js
 *
 * @test:unit @test:regression @test:boundary
 *
 * WHY THIS SUITE EXISTS
 *
 * An adversarial review of 2026-09-16 asked one question nobody had asked: does
 * the published 95% CI follow from the counts it is stated over? It did not.
 * `catalyst-calendar.js` carried 1.57x-3.44x, no script in the repository
 * derived it, and there was no way to tell whether it was a typo, a different
 * method, or invented. By the standard method for the ratio of two proportions
 * it is 1.71x-3.68x. The lift and the z both reproduced exactly; only the
 * interval was wrong, and it was wrong in the direction that made the effect
 * look better bounded than it is.
 *
 * The same review found a second way for these numbers to go wrong: `fo-watch`
 * keeps its OWN copy of the figures, for the alert body, and nothing asserted
 * the two copies agree. Two published copies of one measurement can drift
 * silently, and the alert is the copy a person actually reads.
 *
 * So this suite pins three things:
 *   1. the derivation reproduces the numbers the code publishes,
 *   2. both modules publish the SAME numbers,
 *   3. a number that cannot be computed comes back null, not a guess.
 *
 * No network, no files.
 */
const assert = require('assert');
const path = require('path');
const L = require(path.join(__dirname, '..', 'bt-calendar-lift.js'));
const { MEASURED } = require(path.join(__dirname, '..', 'catalyst-calendar.js'));
const W = require(path.join(__dirname, '..', 'fo-watch.js'));
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
console.log('calendar-lift\n');

/* ── §1 the derivation reproduces what is published ───────────────────────── */
{
  const p = L.pooled();
  ok(p.meetingDays === 428 && p.meetingHits === 26 && p.controlDays === 16864 && p.controlHits === 409,
     'the two windows pool to 26/428 meeting days against 409/16,864 control days');
  ok(p.meetingRatePct === 6.07 && p.controlRatePct === 2.43, 'which are the 6.07% and 2.43% the code publishes');
  ok(p.lift === 2.5, 'the pooled lift derives as 2.50x');
  ok(p.z === 4.76 && p.significant === true, 'the two-proportion z derives as 4.76, and that is significant');
  ok(p.ci95[0] === 1.71 && p.ci95[1] === 3.68,
     'and the 95% interval derives as 1.71x-3.68x — NOT the 1.57x-3.44x first published, which follows from no standard method');
  ok(/Katz log method/.test(p.method), 'the method is named on the result, so the interval can be checked rather than believed');
}

/* ── §2 the windows separately: one replicated, one did not ───────────────── */
{
  const i = L.lift(L.IN_SAMPLE), h = L.lift(L.HOLDOUT);
  ok(i.lift === 4.39 && i.significant === true, 'in sample the lift was 4.39x and significant — that is the figure that was published');
  ok(h.lift === 1.67 && h.significant === false,
     'on the untouched earlier window it is 1.67x and NOT significant: the headline did not replicate');
  ok(h.controlRatePct > i.controlRatePct * 1.8,
     'and the reason is the CONTROL rate, which nearly doubled between the windows — the meeting rate barely moved');
  ok(i.ci95[0] > 1 && h.ci95[0] < 1,
     'the in-sample interval excludes 1.0 and the holdout interval does NOT — the holdout cannot rule out no effect at all');
}

/* ── §3 the two published copies must agree ───────────────────────────────── */
{
  const p = L.pooled();
  ok(MEASURED.lift === p.lift && MEASURED.z === p.z && MEASURED.ci95[0] === p.ci95[0] && MEASURED.ci95[1] === p.ci95[1],
     'catalyst-calendar MEASURED matches the derivation exactly');
  ok(MEASURED.meetingDays === p.meetingDays && MEASURED.controlDays === p.controlDays,
     'including the counts it is derived from, so the object cannot quote a lift from days it does not name');
  ok(W.MEASURED.lift === MEASURED.lift && W.MEASURED.z === MEASURED.z
     && W.MEASURED.ci95[0] === MEASURED.ci95[0] && W.MEASURED.ci95[1] === MEASURED.ci95[1],
     'fo-watch publishes the SAME lift, z and interval — the alert a person reads cannot drift from the module');
  ok(W.MEASURED.meetingDayRatePct === MEASURED.meetingRatePct && W.MEASURED.controlRatePct === MEASURED.controlRatePct
     && W.MEASURED.meetingSymbolDays === MEASURED.meetingDays && W.MEASURED.controlSymbolDays === MEASURED.controlDays,
     'and the same rates over the same counts');
  ok(MEASURED.inSample.lift === L.lift(L.IN_SAMPLE).lift && MEASURED.outOfSample.significant === false,
     'the retracted in-sample figure is still carried, and still marked as the one that failed to replicate');
}

/* ── §4 the in-sample-only fields are LABELLED as such ────────────────────── */
{
  ok(/ONLY, not pooled/.test(MEASURED.moveShapeWindow),
     'the move-shape numbers say which window they came from — they were never re-derived on the holdout');
  ok(MEASURED.inSample.symbolSessions === 11629 && MEASURED.symbolSessions === undefined,
     'the 11,629 session count sits inside inSample, not at the top of a POOLED object where it contradicted the pooled totals');
  ok(/window alone/.test(MEASURED.note) && /does not find the SIZE or the SIDE/.test(MEASURED.note),
     'and the note says both that the calendar finds neither size nor side, and that those figures are in-sample only');
}

/* ── §5 a number that cannot be computed is null, never a guess ───────────── */
{
  ok(L.lift({ meetingDays: 100, meetingHits: 0, controlDays: 1000, controlHits: 20 }) === null,
     'a zero numerator has no log ratio, so the answer is NULL rather than an interval around nothing');
  ok(L.lift({ meetingDays: 0, meetingHits: 0, controlDays: 0, controlHits: 0 }) === null,
     'and an empty window is null too — not a lift of 1.0');
}

console.log(`\n${pass} assertions passed`);
