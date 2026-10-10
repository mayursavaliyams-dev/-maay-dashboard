'use strict';
/**
 * trend-verify — a rate is never published below its sample, and a flat outcome
 * is not a correct one.
 * Run: node test/trend-verify.test.js
 *
 * @test:unit @test:regression @test:failure @test:boundary
 * @test:characterization @test:integration @test:security @test:rollback
 *
 * THE TWO DEFECTS THIS WAS WRITTEN FOR — both measured 2026-09-09 on live files
 *
 * 1. `/api/confirmed-signals` publishes an **83% hit rate**. The ledger holds 41
 *    resolutions, of which **35 are FLAT** and are dropped from the denominator.
 *    The 83% is **5 correct out of 6 decided**, and two of its per-instrument
 *    "100%" figures are 1 of 1. It has no minimum-sample gate, while
 *    `fo-calibration.js` uses 30 and `calibration.js` uses 200.
 *
 * 2. A first draft of the Trend Verify tab put `/api/signal-health` in its hero:
 *    a 69.8% win rate and an expectancy of -145.06. Those 43 outcomes are every
 *    one an **IRON_CONDOR** — a selling structure. Printing them on a page about
 *    direction would have been the most convincing wrong thing on the screen.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const T = require(path.join(ROOT, 'trend-verify.js'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

console.log('trend-verify\n');

/* ── §1 — no rate below its sample ──────────────────────────────────────────*/
console.log('  §1 — a percentage is a claim about a sample');

const rows = (n, pnl) => Array.from({ length: n }, () => ({ pnl }));

const small = T.summarise('x', rows(9, -10), 'pnl');
ok(small.status === 'UNDER_SAMPLE' && small.winRate === null,
  `9 closed trades publishes NO win rate — the minimum is ${T.MIN_N}`);
ok(small.n === 9 && small.total === -90,
  'but the COUNT and the TOTAL are still reported: they are sums, not estimates of a rate');
ok(/not estimates of a rate/.test(small.note),
  'and the row says why, so a reader is not left guessing at a blank');

const big = T.summarise('x', rows(T.MIN_N, 10), 'pnl');
ok(big.status === 'MEASURED' && big.winRate === 100,
  `at exactly ${T.MIN_N} the rate is published`);

const none = T.summarise('x', [], 'pnl');
ok(none.status === 'NO_ROWS' && none.winRate === null && none.total === null,
  'an empty ledger is NO_ROWS with a null total — not a zero result');
ok(/nothing has been recorded/.test(none.note),
  'and it says so: an empty ledger and a break-even ledger are different facts');

/* ── §2 — the arithmetic ────────────────────────────────────────────────────*/
console.log('\n  §2 — the profit factor');

ok(T.summarise('x', rows(40, 5), 'pnl').pf === Infinity,
  'a set with no losses has an infinite profit factor, not a made-up one');
ok(T.summarise('x', [{ pnl: 30 }, { pnl: -10 }, { pnl: -20 }], 'pnl').pf === 1,
  '30 of wins against 30 of losses is exactly 1.00 — which is break-even BEFORE costs');

/* ── §3 — a FLAT outcome is not a correct one ───────────────────────────────*/
console.log('\n  §3 — the flats, put back');

const live = T.confirmationRecord();
ok(live.status !== 'UNREADABLE',
  `the live ledger parses (${live.stored} stored, ${live.resolved} resolved)`);
ok(live.flat + live.decided === live.resolved,
  'every resolution is either flat or decided — the two account for all of them, which is the '
  + 'arithmetic the published hit rate skips');
if (live.decided < T.MIN_N) {
  ok(live.hitRate === null,
    `with ${live.decided} decided calls NO hit rate is published here, while /api/confirmed-signals `
    + 'publishes one from this same ledger');
  ok(/FLAT/.test(live.note) && new RegExp(String(live.decided)).test(live.note),
    'and the note names how many were flat and how many were left');
} else {
  ok(live.hitRate !== null, `${live.decided} decided calls is at or above the minimum, so a rate is published`);
}

/* ── §4 — figures that cannot drift from their file ─────────────────────────*/
console.log('\n  §4 — the standing backtest is read, not remembered');

const back = T.standingBacktest();
ok(back.length === 3, 'three indices are looked for');
const measured = back.filter((x) => x.status === 'MEASURED');
ok(measured.length > 0, `${measured.length} have a result artefact on disk`);
ok(measured.every((x) => x.n > 0 && x.pf !== null),
  'each carries the trade count it was computed from');
ok(measured.every((x) => x.n >= 1000),
  'and the counts are in the thousands — this is the real-data run, not a sample of it');

/* ── §5 — the headline counts evidence, it does not opine ───────────────────*/
console.log('\n  §5 — the headline');

const r = T.report();
ok(typeof r.headline.measuredSets === 'number'
  && typeof r.headline.withProfitFactorAboveOne === 'number',
  'the headline is two counts, not a verdict');
ok(r.headline.withProfitFactorAboveOne <= r.headline.measuredSets,
  'and the survivors can never exceed the sets');
ok(/paper profit is not evidence of an edge/.test(r.caveat),
  'the caveat states the asymmetry: a paper loss is evidence of a problem, a paper profit is not');
ok(r.minN === T.MIN_N, 'the minimum sample travels in the payload, so the page can explain a blank');

/* ── §6 — an unreadable file is not an empty one ────────────────────────────*/
console.log('\n  §6 — absence, named');

for (const row of T.liveRecord()) {
  ok(['MEASURED', 'UNDER_SAMPLE', 'NO_ROWS', 'NO_LEDGER', 'UNREADABLE'].includes(row.status),
    `${row.label} reports one of the five states, never a bare zero (${row.status})`);
}

/* ── §7 — the wrong number, kept off the page ───────────────────────────────*/
console.log('\n  §7 — a selling win rate does not belong on a direction page');

// Trend verification is retained on the advanced dashboard; the home page now
// presents the consolidated overview rather than this detailed research pane.
/* PATH updated 2026-10-10 (PROGRESS-S1) — the assertions are unchanged.
   public/dashboard-advanced.html no longer exists: the 2026-10-05 UI restore
   (backups/ui-before-restore-20261005-2230/restore-plan.json) put it back as
   public/dashboard.html. Located by content so a rename cannot become a skip. */
const page = (() => {
  for (const f of ['dashboard-advanced.html', 'dashboard.html']) {
    const p = path.join(ROOT, 'public', f);
    if (!fs.existsSync(p)) continue;
    const s = fs.readFileSync(p, 'utf8');
    if (s.includes('══ TREND VERIFY')) return s;
  }
  throw new Error('no dashboard page under public/ carries the TREND VERIFY tab');
})();
const tabStart = page.indexOf('══ TREND VERIFY');
const tab = page.slice(tabStart, page.indexOf('data-tab="health"', tabStart));
ok(tabStart > 0, 'the Trend Verify tab is in the page');
/* Narrowed, with the proof kept. The first version forbade the STRING
   "signal-health" anywhere in the tab, and tripped on this tab's own comment
   explaining why it does not use it — deleting the comment to pass would have
   deleted the record of the decision. What matters is whether the tab FETCHES
   it, so that is what is checked, and the check is exercised against a synthetic
   fetch to show it is not merely weaker. */
const fetchesHealth = (src) => /(fetch|j)\(\s*[`'"][^`'"]*signal-health/.test(src);
ok(!fetchesHealth(tab),
  'its panes do NOT fetch /api/signal-health — those 43 outcomes are all IRON_CONDOR, and a '
  + 'selling win rate on a direction page is a convincing wrong number');
ok(fetchesHealth("j('/api/signal-health').then(renderHero)"),
  'and the check is proved to catch it: a synthetic fetch of that route is flagged');
ok(/A first draft of this tab put \/api\/signal-health in the hero/.test(tab),
  'while the tab keeps the comment saying why it does not — the reason is the part worth keeping');
ok(/api\/trend-verify/.test(page),
  'they read /api/trend-verify, which computes only from directional artefacts');
ok(/Agreement is not accuracy/.test(page),
  'the live vote grid says agreement is not accuracy beside it');
/* The sentence is built by concatenation in the source, so the phrase is
   matched by its distinctive half rather than whole. */
ok(/minimum-sample gate/.test(page) && /fo-calibration uses 30/.test(page),
  'and the page names the gap between what it publishes and what /api/confirmed-signals publishes');
ok(/break-even <b>before<\/b> brokerage/.test(page),
  'and it says a profit factor of 1.0 is break-even BEFORE costs, so 0.94 is not "nearly working"');

console.log(`\n${pass} assertions passed`);
