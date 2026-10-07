'use strict';
/**
 * bt-calendar-lift — derive the board-meeting lift, its significance and its
 * confidence interval FROM THE COUNTS, so every published figure can be
 * reproduced instead of quoted.
 *
 * Run:  node bt-calendar-lift.js          print the derivation
 *       node bt-calendar-lift.js --check  verify what the code publishes matches
 *
 * WHY THIS FILE EXISTS
 *
 * An adversarial review of 2026-09-16 asked a question nobody had asked: does
 * the published 95% CI reproduce from the counts it is stated over? It did not.
 * `catalyst-calendar.js` carried **1.57x-3.44x** and no script anywhere in this
 * repository derived it, so there was no way to tell whether it was a typo, a
 * different method, or invented. Recomputed by the standard method for the
 * ratio of two proportions it is **1.70x-3.68x**.
 *
 * The lift (2.50x) and the two-proportion z (4.76) both reproduced exactly. Only
 * the interval was wrong, and it was wrong in the direction that made the effect
 * look better bounded than it is.
 *
 * A number that cannot be re-derived is not a measurement. This file is the
 * derivation, and `--check` fails loudly if the constants drift away from it.
 *
 * THE COUNTS, AND WHERE THEY COME FROM [MEASURED]
 *
 * Bhavcopy close-to-close moves for the F&O single-stock universe, against NSE's
 * own board-meeting calendar, over two windows:
 *
 *   in sample   2026-07-01..09-16   213 meeting symbol-days, 15 moved >= 5%
 *                                   7,426 same-date control days, 119 moved
 *   holdout     2026-04-01..06-30   215 meeting symbol-days, 11 moved >= 5%
 *                                   9,438 same-date control days, 290 moved
 *
 * The holdout was measured AFTER the in-sample result was published, on a window
 * chosen only because it preceded the first one. Its lift is 1.67x at 1.7 sigma,
 * which is not significant: the in-sample 4.39x did not replicate. Pooling both
 * windows is the honest summary, and that is what the code publishes.
 *
 * WHY THE CONTROL IS SAME-DATE
 *
 * 140 of the 213 in-sample meeting days fall in July and 85 in August, which is
 * results season, when everything is more volatile. Comparing a meeting day
 * against the whole window would measure the season. Comparing it against the
 * OTHER F&O stocks on the SAME date measures the meeting.
 */

const IN_SAMPLE = Object.freeze({
  window: '2026-07-01..2026-09-16',
  meetingDays: 213, meetingHits: 15,
  controlDays: 7426, controlHits: 119,
});
const HOLDOUT = Object.freeze({
  window: '2026-04-01..2026-06-30',
  meetingDays: 215, meetingHits: 11,
  controlDays: 9438, controlHits: 290,
});
const THRESHOLD_PCT = 5;
const Z_95 = 1.959964;

const r2 = (v) => Math.round(v * 100) / 100;
const pct2 = (v) => Math.round(v * 10000) / 100;

/**
 * The ratio of two proportions, its 95% interval and the two-proportion z.
 *
 * The interval is Katz's log method: the sampling distribution of a RATIO is
 * skewed, so the interval is built on log(ratio), where it is approximately
 * normal, and exponentiated back. That is why it is not symmetric about 2.50.
 *
 * @returns {object|null} null when any count makes the ratio undefined — a
 *   zero numerator has no log, and reporting an interval anyway would be
 *   inventing one.
 */
function lift({ meetingDays, meetingHits, controlDays, controlHits }) {
  if (!meetingDays || !controlDays || !meetingHits || !controlHits) return null;
  const p1 = meetingHits / meetingDays;
  const p2 = controlHits / controlDays;
  const rr = p1 / p2;

  /* Katz log-ratio standard error. */
  const seLog = Math.sqrt(1 / meetingHits - 1 / meetingDays + 1 / controlHits - 1 / controlDays);
  const ciLo = Math.exp(Math.log(rr) - Z_95 * seLog);
  const ciHi = Math.exp(Math.log(rr) + Z_95 * seLog);

  /* Pooled two-proportion z, for "is the difference real at all". */
  const pPool = (meetingHits + controlHits) / (meetingDays + controlDays);
  const seDiff = Math.sqrt(pPool * (1 - pPool) * (1 / meetingDays + 1 / controlDays));
  const z = seDiff > 0 ? (p1 - p2) / seDiff : null;

  return {
    meetingDays, meetingHits, controlDays, controlHits,
    meetingRatePct: pct2(p1), controlRatePct: pct2(p2),
    lift: r2(rr), ci95: [r2(ciLo), r2(ciHi)], z: z === null ? null : r2(z),
    significant: z !== null && Math.abs(z) >= Z_95,
    method: 'risk ratio of two proportions; 95% interval by Katz log method; z from the pooled two-proportion test',
  };
}

/** The two windows added together — one sample, not an average of two ratios. */
function pooled(a = IN_SAMPLE, b = HOLDOUT) {
  return lift({
    meetingDays: a.meetingDays + b.meetingDays,
    meetingHits: a.meetingHits + b.meetingHits,
    controlDays: a.controlDays + b.controlDays,
    controlHits: a.controlHits + b.controlHits,
  });
}

function report() {
  return {
    thresholdPct: THRESHOLD_PCT,
    inSample: { window: IN_SAMPLE.window, ...lift(IN_SAMPLE) },
    outOfSample: { window: HOLDOUT.window, ...lift(HOLDOUT) },
    pooled: { window: `${HOLDOUT.window} + ${IN_SAMPLE.window}, pooled`, ...pooled() },
    note: 'the in-sample figure did NOT replicate out of sample; the pooled row is what the code publishes',
  };
}

if (require.main === module) {
  const rep = report();
  const line = (name, r) => console.log(
    `${name.padEnd(12)} ${String(r.meetingHits + '/' + r.meetingDays).padStart(8)}  ${String(r.meetingRatePct + '%').padStart(7)}`
    + `  vs ${String(r.controlHits + '/' + r.controlDays).padStart(10)}  ${String(r.controlRatePct + '%').padStart(7)}`
    + `   lift ${String(r.lift + 'x').padStart(6)}  CI ${r.ci95[0]}x-${r.ci95[1]}x  z ${r.z}${r.significant ? '' : '  NOT SIGNIFICANT'}`);
  console.log(`board-meeting day vs same-date control, move >= ${THRESHOLD_PCT}%\n`);
  line('in sample', rep.inSample);
  line('holdout', rep.outOfSample);
  line('POOLED', rep.pooled);
  console.log(`\nmethod: ${rep.pooled.method}`);
  console.log(`note:   ${rep.note}`);

  if (process.argv.includes('--check')) {
    const { MEASURED } = require('./catalyst-calendar');
    const p = rep.pooled;
    const bad = [];
    if (MEASURED.lift !== p.lift) bad.push(`lift: published ${MEASURED.lift}, derived ${p.lift}`);
    if (MEASURED.z !== p.z) bad.push(`z: published ${MEASURED.z}, derived ${p.z}`);
    if (!MEASURED.ci95 || MEASURED.ci95[0] !== p.ci95[0] || MEASURED.ci95[1] !== p.ci95[1]) {
      bad.push(`ci95: published ${JSON.stringify(MEASURED.ci95)}, derived ${JSON.stringify(p.ci95)}`);
    }
    if (MEASURED.meetingDays !== p.meetingDays) bad.push(`meetingDays: published ${MEASURED.meetingDays}, derived ${p.meetingDays}`);
    console.log('');
    if (bad.length) { console.error('DRIFT between the published constants and this derivation:\n  ' + bad.join('\n  ')); process.exit(1); }
    console.log('catalyst-calendar MEASURED matches this derivation exactly.');
  }
}

module.exports = { lift, pooled, report, IN_SAMPLE, HOLDOUT, THRESHOLD_PCT };
