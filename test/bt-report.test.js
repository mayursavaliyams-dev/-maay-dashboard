'use strict';
/**
 * bt-report — a backtest may not report a verdict without saying what it searched.
 * Run: node test/bt-report.test.js
 *
 * @test:unit @test:regression @test:failure @test:boundary
 * @test:characterization @test:integration @test:security @test:rollback
 *
 * WHAT THIS MODULE IS FOR
 *
 * Measured 2026-09-08 across the repository's 24 `bt-*.js` scripts: 2 compute a
 * Sharpe ratio, 1 reports a t-statistic, and 0 report the number of
 * configurations tried. Meanwhile `bt-validate.js` implements PSR, the Deflated
 * Sharpe Ratio with the expected-maximum null, walk-forward and purged k-fold —
 * and was called by no backtest at all. The mathematics existed and was not
 * connected to anything.
 *
 * `bt-report.js` is the connector, and its contracts are the point of it:
 *
 *   - `nTrials` is REQUIRED. Bailey & López de Prado: "a backtest where the
 *     researcher has not controlled for the extent of the search involved in his
 *     or her finding is worthless, regardless of how excellent the reported
 *     performance might be." A default would be a lie told by omission, and the
 *     obvious default — 1 — is the most flattering value it can take.
 *   - `null` is an allowed, DIFFERENT answer: trials genuinely unknown. It
 *     produces no verdict. That is the correct outcome and it must not be
 *     confusable with passing.
 *   - `unit` is REQUIRED, because a series has no meaning without knowing what
 *     one element of it is. `bt-buylow-slippage.js` reported n = 465,400 where
 *     the honest n was 2,949 days — a measured 4.9x inflation of t.
 *   - The look-ahead warning prints EVERY time, because it is the one failure
 *     none of the statistics can detect.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const { report, tstat } = require(path.join(ROOT, 'bt-report.js'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

/* Capture the report's output instead of printing it. */
const cap = (opts) => {
  const lines = [];
  const out = report({ ...opts, log: (s) => lines.push(String(s)) });
  return { out, text: lines.join('\n') };
};

/* A series with a real, modest edge — not so strong that every verdict is PASS. */
const SERIES = Array.from({ length: 200 }, (_, i) => Math.sin(i * 1.7) * 2 + 0.28);

console.log('bt-report — the contracts\n');

/* ── §1 — the required arguments, and why each one is required ───────────────*/
console.log('  §1 — what it refuses');

assert.throws(() => report({ label: 'x', returns: SERIES, unit: 'day' }),
  /nTrials` is required/);
ok(true, 'omitting nTrials THROWS — it is not defaulted to 1, which is its most flattering value');

assert.throws(() => report({ label: 'x', returns: SERIES, nTrials: 3 }),
  /`unit` is required/);
ok(true, 'omitting unit THROWS — a series whose unit is unstated cannot be read');

assert.throws(() => report({ label: 'x', returns: 'not an array', unit: 'day', nTrials: 1 }),
  /must be an array/);
ok(true, 'a non-array `returns` throws rather than being coerced into something');

/* ── §2 — unknown trials is an answer, and it is not a pass ──────────────────*/
console.log('\n  §2 — nTrials: null');

const unk = cap({ label: 'unknown trials', returns: SERIES, unit: 'day', nTrials: null });
ok(unk.out.verdict === 'UNKNOWN — trials not disclosed',
  'nTrials: null yields an explicit UNKNOWN verdict, not a pass and not a crash');
ok(unk.out.dsr === null, 'and no Deflated Sharpe is computed — there is nothing to deflate against');
ok(/no evidential weight/.test(unk.text),
  'and it says why, in the source paper\'s terms, rather than printing a bare "UNKNOWN"');
ok(unk.out.sharpe !== null && unk.out.t !== null,
  'the descriptive statistics ARE still reported — refusing a verdict is not refusing to measure');

/* ── §3 — the trial count actually changes the verdict ───────────────────────
 *
 * If it did not, declaring it would be ceremony. This is the mechanism the paper
 * describes: the null is the EXPECTED MAXIMUM Sharpe across trials, which rises
 * with the number of trials, so the same series must clear a higher bar. */
console.log('\n  §3 — more trials is a higher bar');

const few = cap({ label: 'few trials', returns: SERIES, unit: 'day', nTrials: 2 });
const many = cap({ label: 'many trials', returns: SERIES, unit: 'day', nTrials: 5000 });
ok(few.out.dsr !== null && many.out.dsr !== null, 'both produce a Deflated Sharpe');
ok(many.out.dsr < few.out.dsr,
  `declaring 5000 trials LOWERS the deflated Sharpe vs 2 (${many.out.dsr.toFixed(4)} < ${few.out.dsr.toFixed(4)}) — `
  + 'the number is load-bearing, not decorative');
ok(few.out.sharpe === many.out.sharpe,
  'while the raw Sharpe is identical — the series did not change, only what we admit about the search');

/* ── §4 — nTrials: 1 is called out ───────────────────────────────────────────*/
console.log('\n  §4 — the flattering value');

const one = cap({ label: 'single trial', returns: SERIES, unit: 'day', nTrials: 1 });
ok(/most flattering value/.test(one.text),
  'nTrials = 1 prints a warning that it is the most flattering value the field can take');

/* ── §5 — too little data is UNEVALUABLE, not zero and not a pass ────────────*/
console.log('\n  §5 — thin data');

const thin = cap({ label: 'thin', returns: [1, 2], unit: 'trade', nTrials: 1 });
ok(thin.out.verdict === 'UNEVALUABLE', 'two observations is UNEVALUABLE, not a verdict');
ok(thin.out.sharpe === null, 'and no Sharpe is invented for it');
ok(/too few observations/.test(thin.text), 'and the output says so in words');

/* ── §6 — the warning that none of the mathematics can replace ───────────────*/
console.log('\n  §6 — the limit of every statistic here');

for (const c of [unk, few, many, one]) {
  ok(/NONE of them detects look-ahead/.test(c.text),
    `"${c.out.label}": the look-ahead warning is printed — it is the failure PSR, DSR and purged k-fold all miss`);
}

/* ── §7 — notes travel with the numbers ──────────────────────────────────────*/
console.log('\n  §7 — caveats');

const noted = cap({ label: 'with notes', returns: SERIES, unit: 'day', nTrials: 3,
  notes: ['the entry is a ceiling', 'the control returns +0.3%'] });
ok(/the entry is a ceiling/.test(noted.text) && /control returns \+0\.3%/.test(noted.text),
  'every note is printed verbatim beneath the verdict, where a reader cannot miss it');

/* ── §8 — tstat matches the repository's other implementation ────────────────*/
console.log('\n  §8 — the t-statistic');

const bt = require(path.join(ROOT, 'bt-buylow-slippage.js'));
ok(Math.abs(tstat(SERIES) - bt.tstat(SERIES)) < 1e-9,
  'bt-report.tstat agrees with bt-buylow-slippage.tstat to floating point — '
  + 'two implementations that disagreed would make every comparison between scripts meaningless');
ok(tstat([1, 2]) === null, 'fewer than 3 observations yields null, not a number');
ok(tstat([5, 5, 5, 5]) === null, 'a zero-variance series yields null rather than dividing by zero');

/* ── §9 — the first consumer is wired ───────────────────────────────────────*/
console.log('\n  §9 — adoption');

const src = fs.readFileSync(path.join(ROOT, 'bt-buylow-slippage.js'), 'utf8');
const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
ok(/require\('\.\/bt-report\.js'\)/.test(code),
  'bt-buylow-slippage routes its result through bt-report — the first backtest in the repo to do so');
ok(/unit: 'day'/.test(code),
  'and declares the DAY as its unit, not the contract-day it used to count');
ok(/nTrials: LADDER\.length/.test(code),
  'and declares its trial count from the ladder rather than hardcoding a flattering number');
ok(/dayArr/.test(code),
  'and passes the per-day series, so the statistics are computed on independent observations');

console.log(`\n${pass} assertions passed`);
