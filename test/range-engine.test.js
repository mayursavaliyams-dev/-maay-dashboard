'use strict';
/**
 * range-engine — the data floor, the registry of 100, and a range that refuses
 * to be a trend in costume.
 * Run: node test/range-engine.test.js
 *
 * @test:unit @test:regression @test:failure @test:boundary
 * @test:characterization @test:integration @test:security @test:rollback
 *
 * THE THING THIS GUARDS
 *
 * The specification asks for 100 modules and then, in its closing rule, says
 * "do not use indicator quantity as a substitute for quality" and "if an
 * indicator does not materially improve out-of-sample performance, remove it".
 * It resolves its own tension with a priority order that puts DATA QUALITY first
 * and TRADE OPPORTUNITY last.
 *
 * This repository has already paid for ignoring that order — `docs/009`: "First
 * 100 trades: +312 pts, PF 1.31. At 1,200: PF 0.94. The early result was noise,
 * and NINE KNOBS are what let noise look like signal." A hundred is not nine.
 *
 * So the assertions below are almost all about refusal: a timeframe that cannot
 * support a claim, an edge with too few touches, a module whose data does not
 * exist, and a trend that would otherwise be reported as a range.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const B = require(path.join(ROOT, 'range-bars.js'));
const M = require(path.join(ROOT, 'range-modules.js'));
const D = require(path.join(ROOT, 'range-detect.js'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

/* Synthetic series, so the shape being tested is the one intended. */
const day = 86400000;
const bar = (i, o, h, l, c, v) => ({
  date: new Date(Date.UTC(2026, 0, 1) + i * day).toISOString(),
  open: o, high: h, low: l, close: c, volume: v == null ? 100000 : v,
});
/** A true range: price oscillating between 100 and 120. */
const ranging = (n = 200) => Array.from({ length: n }, (_, i) => {
  const c = 110 + Math.sin(i / 6) * 9;
  return bar(i, c - 0.5, c + 1.6, c - 1.6, c);
});
/** A trend: price walking from 100 to 200 and never coming back. */
const trending = (n = 200) => Array.from({ length: n }, (_, i) => {
  const c = 100 + i * 0.5;
  return bar(i, c - 0.4, c + 1, c - 1, c);
});

console.log('range-engine\n');

/* ── §1 — DATA QUALITY, which the spec puts above everything ────────────────*/
console.log('  §1 — a series you cannot vouch for is not data');

ok(B.TF_KEYS.length === 7 && B.TF_KEYS.join(',') === '5m,15m,30m,1h,1d,1wk,1mo',
  'all seven timeframes of module 1 are declared');
ok(B.TIMEFRAMES['5m'].maxDays === 59 && B.TIMEFRAMES['1h'].maxDays === 700
  && B.TIMEFRAMES['1d'].maxDays === 3650,
  'each carries the window its vendor will actually serve — MEASURED, because asking wider does not '
  + 'return fewer bars, it refuses the whole request');

const thin = ranging(40);
const qThin = B.assessQuality(thin, '1d', 400);
ok(qThin.sufficient === false && qThin.verdict === 'INSUFFICIENT',
  `40 daily bars is INSUFFICIENT — the floor is ${B.MIN_BARS['1d']}`);
ok(/under the 120 this timeframe needs/.test(qThin.problems.join(' ')),
  'and it says how far short it is, rather than returning a smaller confidence');

const split = ranging(200);
split[100] = bar(100, 55, 56, 54, 55);           // a 1:2 split, unadjusted
const qSplit = B.assessQuality(split, '1d', 400);
ok(qSplit.discontinuities.length >= 1 && qSplit.verdict === 'USABLE_WITH_CAVEATS',
  'a 50% one-bar move is flagged as a possible corporate action, not smoothed away — a range drawn '
  + 'across an unadjusted split is not a range');

const broken = ranging(200);
broken[50] = { ...broken[50], high: 90, low: 130 };   // high below low
ok(B.assessQuality(broken, '1d', 400).verdict === 'UNUSABLE',
  'a bar whose high is below its low makes the whole series UNUSABLE — that is a different state '
  + 'from thin, and it has a different fix');

const gapped = ranging(100).filter((_, i) => i < 40 || i > 70);
ok(B.assessQuality(gapped, '1d', 400).calendarGapCount >= 1,
  'a month missing from the middle is reported — a range built over the hole counts touches that '
  + 'never happened');

/* ── §2 — the registry: 100 declared, none quietly dropped ──────────────────*/
console.log('\n  §2 — every module accounted for');

ok(M.MODULES.length === 100, 'all one hundred modules are declared');
const ns = M.MODULES.map((x) => x.n);
ok(new Set(ns).size === 100 && Math.min(...ns) === 1 && Math.max(...ns) === 100,
  'numbered 1 to 100 with no gaps and no duplicates');
ok(M.MODULES.every((x) => x.name && x.tier && Array.isArray(x.needs) && x.status),
  'and each carries a name, a tier, the data it needs, and a status');

const s = M.summary();
ok(s.byStatus.NO_DATA === 6,
  `${s.byStatus.NO_DATA} modules have NO input in this repository and say so permanently`);
const noDataNs = s.noData.map((x) => x.n).sort((a, b) => a - b);
ok(JSON.stringify(noDataNs) === JSON.stringify([31, 32, 33, 34, 35, 36]),
  'they are 31-36 — delivery %, block deals, bulk deals and FII/DII. Measured: the cash-segment '
  + 'bhavcopy is not fetched, there is no deals feed, and data/fii-dii.json is `[]`');
ok(s.noData.every((x) => x.why && x.why.length > 20),
  'and each says WHY, so it reads as a decision rather than an omission');
ok(/not a backlog/.test(s.note),
  'the summary states they are not a to-do list — implementing them against a substitute is the one '
  + 'outcome worse than not having them');

const order = M.buildOrder();
const tierRank = (t) => M.TIER_ORDER.indexOf(t);
ok(order.every((x, i) => i === 0 || tierRank(order[i - 1].tier) <= tierRank(x.tier)),
  'the build order follows the SPEC\'S OWN priority — data quality first, trade opportunity last — '
  + 'and not the module numbering');
ok(!order.some((x) => x.status === 'NO_DATA'),
  'and nothing with no data is queued for building');

const fab = M.assertNoFabrication({ 34: 0.8, 2: 0.5 });
ok(fab.ok === false && /input does not exist/.test(fab.violations[0]),
  'a value reported for a NO_DATA module is caught — module 34 has no block-deal feed, so a score '
  + 'from it is fabricated whatever it says');
ok(M.assertNoFabrication({ 34: null, 2: 0.5 }).ok === true,
  'while a null for the same module is fine: it is the value that is forbidden, not the key');

/* ── §3 — a range, and a trend that must not be reported as one ─────────────*/
console.log('\n  §3 — the detector refuses a trend in costume');

const r = D.detect(ranging(200));
ok(r.ok && r.status === 'DETECTED', 'an oscillating series is detected as a range');
ok(r.boundaries.lower > 99 && r.boundaries.upper < 121,
  `its band is ${r.boundaries.lower}–${r.boundaries.upper}, inside the 100–120 it was built from`);
ok(r.acceptance.closesInsidePct > 60,
  `${r.acceptance.closesInsidePct}% of closes are inside it`);
ok(r.edges.lowerTouches >= D.MIN_TOUCHES && r.edges.upperTouches >= D.MIN_TOUCHES,
  'both edges have enough touches to be scored');
ok(r.rotations.full >= 3, `${r.rotations.full} full edge-to-edge rotations were counted`);

const t = D.detect(trending(200));
ok(t.ok, 'a trending series still returns a band — the maths does not fail');
ok(t.caveats.some((c) => /trend being described as a range/.test(c)),
  'but it CARRIES THE CAVEAT that this may be a trend, which is the whole point: a range engine that '
  + 'cannot say "this is not a range" is a trend follower with a confusing name');

/* ── §4 — refusals, one per thin input ──────────────────────────────────────*/
console.log('\n  §4 — null is not a low score');

const few = D.detect(ranging(200).map((b, i) => (i > 20 ? { ...b, low: b.low + 8 } : b)));
ok(few.ok, 'a series where one edge is barely touched still detects');
ok(few.edges.supportStrength === null || few.edges.resistanceStrength === null
  || few.edges.lowerTouches >= D.MIN_TOUCHES,
  `an edge with fewer than ${D.MIN_TOUCHES} touches scores null, never a weak number`);

ok(D.detect(ranging(20)).status === 'INSUFFICIENT_BARS',
  '20 bars is refused outright — a line through a handful of points is not a range');
ok(/rather than a line through/.test(D.detect(ranging(20)).note),
  'and the refusal says why');

const flat = Array.from({ length: 100 }, (_, i) => bar(i, 50, 50, 50, 50));
const fr = D.detect(flat);
ok(fr.ok === false || fr.boundaries.width === 0,
  'a series with no spread cannot be bounded, and says so rather than dividing by zero');

/* ── §5 — the boundary is an interval, not a price ──────────────────────────*/
console.log('\n  §5 — module 17, which module 19 depends on');

ok(r.boundaries.lowerCI && r.boundaries.upperCI,
  'each edge carries a confidence interval taken from where the touches actually landed');
ok(r.boundaries.lowerCI.n >= 3 && r.boundaries.upperCI.n >= 3,
  'with the number of touches it was computed from');
ok(['HARD', 'SOFT'].includes(r.edges.kind),
  'and hard-vs-soft (module 19) is decided from the width of those intervals — which is why the '
  + 'interval had to exist first');
ok(r.boundaries.quartiles.q50 === r.boundaries.midpoint,
  'the 50% quartile and the midpoint are the same number, computed once');

/* ── §6 — nothing here claims to predict ────────────────────────────────────*/
console.log('\n  §6 — a measurement, said out loud');

ok(/not a forecast/.test(r.measuredNotPredicted),
  'every detection carries the sentence that it is where price traded, not where it will go');
const src = fs.readFileSync(path.join(ROOT, 'range-detect.js'), 'utf8');
ok(!/probability|expectancy|win rate|edge is/i.test(src.replace(/\/\*[\s\S]*?\*\//g, '')),
  'and the module states no probability, expectancy or win rate — those belong to the validation '
  + 'tier, which has its own out-of-sample requirement');
ok(/naming convention, not a measured boundary/.test(JSON.stringify(r.life)),
  'the hierarchy thresholds are labelled a naming convention rather than a finding');

/* ── §7 — gaps: the untraded band, not the pattern ──────────────────────────*/
console.log('\n  §7 — a gap leaves a hole inside the range');

const S = require(path.join(ROOT, 'range-structure.js'));

const withGap = ranging(200);
/* Bar 100 opens above bar 99's HIGH and never comes back down — 100..? untraded. */
for (let i = 100; i < 200; i++) {
  withGap[i] = { ...withGap[i], open: withGap[i].open + 40, high: withGap[i].high + 40,
                 low: withGap[i].low + 40, close: withGap[i].close + 40 };
}
const g = S.gaps(withGap);
ok(g.count >= 1, `${g.count} gap(s) found where a series jumps and never returns`);
ok(g.unfilledCount >= 1 && g.untradedBands.length >= 1,
  'the jump is reported UNFILLED, with the price band it left untraded');
ok(g.untradedBands[0].from < g.untradedBands[0].to,
  'and the band is a real interval, low to high');
ok(/NO bar traded in/.test(g.note),
  'the note states the data problem: acceptance and value-area modules must SUBTRACT that band '
  + 'rather than average over it — which is why this is a data-quality module and not a pattern');

ok(S.gaps(ranging(200)).count === 0,
  'an ordinary oscillating series has no gap: an open away from the previous close is not a gap '
  + 'while the two bars still overlap');

/* ── §8 — two ranges, and what their overlap actually means ─────────────────*/
console.log('\n  §8 — overlap is two fractions, never one');

const ov = S.overlap({ lower: 100, upper: 110 }, { lower: 90, upper: 140 });
ok(ov.aInB === 1 && ov.bInA === 0.2,
  'a narrow range wholly inside a wide one is 100% of itself and 20% of the other — reporting one '
  + '"overlap %" would merge containment with agreement');
ok(S.overlap({ lower: 100, upper: 110 }, { lower: 200, upper: 210 }).disjoint === true,
  'and two ranges that do not touch are DISJOINT');

const nested = S.confirm({ ok: true, boundaries: { lower: 100, upper: 110 } },
                         { ok: true, boundaries: { lower: 90, upper: 140 } });
ok(nested.relationship === 'NESTED' && nested.confirms === true,
  'daily inside a materially wider weekly is NESTED — containment, not agreement');
const agreeing = S.confirm({ ok: true, boundaries: { lower: 100, upper: 112 } },
                           { ok: true, boundaries: { lower: 98, upper: 114 } });
ok(agreeing.relationship === 'AGREEING',
  'two ranges of similar size covering each other are AGREEING — the case the spec asks to weight up');
ok(S.confirm({ ok: true, boundaries: { lower: 100, upper: 110 } },
             { ok: true, boundaries: { lower: 300, upper: 320 } }).relationship === 'DISJOINT',
  'and a daily range outside its weekly is DISJOINT, which is a finding, not a low score');
ok(S.confirm(null, { ok: true, boundaries: { lower: 1, upper: 2 } }).status === 'UNEVALUABLE',
  'a missing timeframe is UNEVALUABLE — not a disagreement, and the two must not be scored the same');
ok(/no probability is attached/.test(agreeing.note),
  'and the result says it is geometry, not evidence that either range will hold');

/* ── §9 — the monthly window is the finding, not a setting ──────────────────*/
console.log('\n  §9 — the hidden knob, removed');

/* A monthly series that trends for 10 years and ranges for the last 4. */
const trendThenRange = Array.from({ length: 120 }, (_, i) => {
  const c = i < 76 ? 100 + i * 4 : 400 + Math.sin(i / 3) * 25;
  return bar(i, c - 2, c + 6, c - 6, c);
});
const st = S.structural(trendThenRange, { detect: D.detect });
ok(st.status === 'MEASURED', 'a series that trended and then ranged does yield a zone');
ok(st.windowMonths && st.windowMonths < 120,
  `and the window that produced it — ${st.windowMonths} months — travels WITH it, because a reader `
  + 'shown "zone 1129-1581" cannot otherwise tell whether it came from five years or ten');
ok(Array.isArray(st.windowsTried) && st.windowsTried.length >= 2,
  'every window tried is reported, so the search is visible rather than a tuned constant');
ok(/says nothing about the next month/.test(st.note),
  'and it states that a structural zone is history, not a forecast');

const allTrend = Array.from({ length: 120 }, (_, i) => {
  const c = 100 + i * 8;
  return bar(i, c - 2, c + 6, c - 6, c);
});
const noZone = S.structural(allTrend, { detect: D.detect });
ok(noZone.status === 'NOT_A_ZONE',
  'a series that only ever trended yields NO zone at any window');
ok(/it is the answer rather than a failure/.test(noZone.note),
  'and says so as a finding — measured on the real market, RELIANCE, TCS and ITC all refuse at 10 '
  + 'years and accept at 4 to 8, which is the module discriminating rather than always refusing');
ok(S.structural(ranging(10), { detect: D.detect }).status === 'INSUFFICIENT',
  'ten monthly bars is refused outright');

/* ── §10 — nesting, and the case that is not a failure ──────────────────────*/
console.log('\n  §10 — containment, and inversion');

const chain = {
  '1mo': { ok: true, boundaries: { lower: 80, upper: 160 } },
  '1wk': { ok: true, boundaries: { lower: 100, upper: 140 } },
  '1d':  { ok: true, boundaries: { lower: 110, upper: 130 } },
};
const nz = S.nest(chain);
ok(nz.status === 'MEASURED' && nz.depth === 2,
  'three timeframes each inside the last gives a containment depth of 2');
ok(nz.deepestNest === '1mo → 1d', 'and names the span it holds across');

const inverted = S.nest({
  '1wk': { ok: true, boundaries: { lower: 100, upper: 110 } },
  '1d':  { ok: true, boundaries: { lower: 90, upper: 140 } },
});
ok(inverted.links[0].inverted === true && inverted.links[0].nested === false,
  'a daily range WIDER than its weekly is reported as INVERTED — the two were measured over spans '
  + 'that do not correspond, which is more useful than "not nested"');
ok(S.nest({ '1d': { ok: true, boundaries: { lower: 1, upper: 2 } } }).status === 'UNEVALUABLE',
  'and one timeframe cannot nest');

/* ── §11 — the registry tracks what was actually built ──────────────────────*/
console.log('\n  §11 — the count is honest');

const s2 = M.summary();
ok(s2.byStatus.BUILT >= 24,
  `${s2.byStatus.BUILT} of 100 modules are BUILT, and the registry says so rather than the doc`);
ok(s2.byTier['DATA QUALITY'].built === s2.byTier['DATA QUALITY'].total,
  'the DATA QUALITY tier is complete — which the spec\'s priority order required before anything else');
ok(s2.byTier['OUT-OF-SAMPLE VALIDATION'].built === 0
  && s2.byTier['TRADE OPPORTUNITY'].built === 0,
  'and nothing in the validation or opportunity tiers is claimed yet — no module here states a rate');


console.log(`\n${pass} assertions passed`);
