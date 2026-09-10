/* bt-report.js — the honest footer every backtest in this repository should print.
 *
 * WHY THIS EXISTS
 *
 * Measured 2026-09-08 across the 24 `bt-*.js` scripts in this repository:
 *
 *     2 compute a Sharpe ratio
 *     1 reports a t-statistic
 *     0 report the number of configurations tried
 *
 * and `bt-validate.js` — which implements the Probabilistic Sharpe Ratio, the
 * Deflated Sharpe Ratio with the expected-maximum null, walk-forward and purged
 * k-fold with an embargo, and cites SSRN 2460551 for all of it — is called by
 * exactly one file, and that file is a forward-test reporter, not a backtest.
 *
 * The mathematics was built and then not used. This module is the missing
 * connector: three lines at the bottom of a backtest, and the result is stated
 * to the standard the repository already decided on.
 *
 * WHY IT REFUSES TO RUN WITHOUT `nTrials`
 *
 * Bailey & López de Prado, verified 3-0 against the primary source while
 * researching docs/113:
 *
 *     "the most important piece of information missing from virtually all
 *      backtests ... is the number of trials attempted. Without this information,
 *      it is impossible to assess the relevance of a backtest. Put bluntly, a
 *      backtest where the researcher has not controlled for the extent of the
 *      search involved in his or her finding is worthless, regardless of how
 *      excellent the reported performance might be. ... After a sufficient number
 *      of trials, it is guaranteed that a researcher will always find a
 *      misleadingly profitable strategy, a false positive."
 *
 * So `nTrials` is a required argument with no default. A default of 1 would be a
 * lie told by omission on every call site that forgot, and 1 is the single most
 * flattering value it can take. If the honest answer is "I do not know how many
 * variants were tried", pass `null` — the report then prints UNKNOWN and refuses
 * to give a verdict, which is the correct outcome and a different one from
 * passing.
 *
 * WHY IT ASKS WHAT ONE RETURN IS
 *
 * `unit` is required for the same reason. docs/104 aggregates to the expiry
 * because "ten strikes on one day move together and are not ten observations";
 * `bt-buylow-slippage.js` did not, and reported n = 465,400 where the honest n
 * was 2,949 — an inflation of 4.9x, measured. A series has no meaning without
 * knowing what one element of it is, and the label is what makes a reader check.
 *
 * USAGE
 *
 *     const { report } = require('./bt-report.js');
 *     report({
 *       label:   'buy-low NORMAL slippage',
 *       returns: perDayMeans,          // one number per INDEPENDENT observation
 *       unit:    'day',
 *       nTrials: 5,                    // ladder bands tried
 *       notes:   ['entry is the day LOW — a ceiling'],
 *     });
 */

'use strict';

const V = require('./bt-validate.js');

/** Sample t-statistic of a return series. Null below 3 observations. */
function tstat(a) {
  const n = a.length;
  if (n < 3) return null;
  const m = a.reduce((x, y) => x + y, 0) / n;
  const sd = Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / (n - 1));
  return sd === 0 ? null : m / (sd / Math.sqrt(n));
}

/**
 * Print the validation footer.
 *
 * @param {object}   o
 * @param {string}   o.label     what was tested, in words
 * @param {number[]} o.returns   ONE number per independent observation
 * @param {string}   o.unit      what one element is: 'day', 'expiry', 'trade'
 * @param {number|null} o.nTrials how many configurations were tried; null = unknown
 * @param {string[]} [o.notes]   caveats to print verbatim under the numbers
 * @param {function} [o.log]     defaults to console.log
 * @returns {object} the computed figures, for a caller that wants them
 */
function report({ label, returns, unit, nTrials, notes = [], log = console.log } = {}) {
  if (!Array.isArray(returns)) throw new TypeError('bt-report: `returns` must be an array');
  if (typeof unit !== 'string' || !unit) {
    throw new TypeError('bt-report: `unit` is required — say what ONE element of `returns` is '
      + "('day', 'expiry', 'trade'). A series whose unit is unstated cannot be read.");
  }
  if (nTrials === undefined) {
    throw new TypeError('bt-report: `nTrials` is required — the number of configurations tried. '
      + 'Pass null if it is genuinely unknown; do NOT omit it, and do not pass 1 unless one '
      + 'configuration was tried. See the note at the top of this file.');
  }

  const n = returns.length;
  const out = { label, unit, n, nTrials, sharpe: null, t: null, psr: null, dsr: null, verdict: null };

  log(`\n  ── validation: ${label} ──`);
  log(`  unit of observation : 1 ${unit}   (n = ${n})`);

  if (n < 4) {
    out.verdict = 'UNEVALUABLE';
    log(`  n = ${n} — too few observations to say anything. UNEVALUABLE.`);
    for (const x of notes) log(`  note: ${x}`);
    return out;
  }

  out.sharpe = V.sharpe(returns);
  out.t = tstat(returns);
  const sk = V.skewness(returns), ku = V.kurtosis(returns);

  log(`  mean / sd           : ${V.mean(returns).toFixed(3)} / ${V.std(returns, true).toFixed(3)}`);
  log(`  Sharpe (per ${unit})   : ${out.sharpe.toFixed(3)}`);
  log(`  t                   : ${out.t === null ? 'n/a' : out.t.toFixed(2)}`);
  log(`  skew / kurtosis     : ${sk.toFixed(2)} / ${ku.toFixed(2)}`);

  /* PSR asks whether the Sharpe beats zero given n, skew and kurtosis. It does
     NOT correct for selection, which is what DSR is for. Reporting only PSR is
     how a searched-for result passes a test it was never subjected to. */
  const psr = V.probabilisticSharpe(returns, 0);
  out.psr = typeof psr === 'number' ? psr : (psr && psr.psr);
  log(`  PSR (SR > 0)        : ${out.psr == null ? 'n/a' : out.psr.toFixed(4)}   `
    + '(corrects for n, skew and fat tails — NOT for selection)');

  if (nTrials === null) {
    out.verdict = 'UNKNOWN — trials not disclosed';
    log('  Deflated Sharpe     : NOT COMPUTED — nTrials is unknown.');
    log('  VERDICT: UNKNOWN. A backtest that cannot say how many configurations were');
    log('           tried carries no evidential weight, however good the numbers look.');
  } else {
    const d = V.deflatedSharpe(returns, nTrials);
    out.dsr = d && d.dsr;
    if (out.dsr == null) {
      out.verdict = 'UNEVALUABLE';
      log(`  Deflated Sharpe     : UNEVALUABLE — ${d && d.reason ? d.reason : 'no reason given'}`);
    } else {
      /* 0.95 is the threshold bt-validate's own CLI uses, and it is the level the
         source paper works through in its example. */
      const passed = out.dsr >= 0.95;
      out.verdict = passed ? 'SURVIVES DSR @95%' : 'FAILS DSR @95% — likely overfit';
      log(`  Deflated Sharpe     : ${out.dsr.toFixed(4)}   (${nTrials} trial${nTrials === 1 ? '' : 's'} declared)`);
      log(`  VERDICT: ${out.verdict}`);
      if (nTrials === 1) {
        log('           nTrials = 1 is the most flattering value this can take. If more');
        log('           than one configuration was ever run, this number is too low.');
      }

      /* HOW MUCH OF THE VERDICT IS THE JUDGEMENT?
       *
       * `nTrials` is not measured — it is the author's honest count of what was
       * searched, and reasonable people can differ by a factor of five. Printing
       * the verdict alone hides that. Printing the ladder shows exactly where the
       * answer flips, so a reader can see whether the conclusion rests on the
       * data or on one judgement call.
       *
       * Measured 2026-09-08 on the twelve-year weekly selling result: it passes
       * at 2 declared trials and fails at 5. That is a conclusion resting on a
       * judgement, and it must say so. */
      const ladder = [1, 2, 5, 10, 25, 50]
        .map((k) => ({ k, d: (V.deflatedSharpe(returns, k) || {}).dsr }))
        .filter((x) => x.d != null && Number.isFinite(x.d));
      if (ladder.length) {
        log('  sensitivity to the declared trial count — where the verdict flips:');
        log('    ' + ladder.map(({ k, d }) => `${k}:${d.toFixed(2)}${d >= 0.95 ? '✓' : '·'}`).join('  '));
        const flip = ladder.find((x) => x.d < 0.95);
        const lastPass = [...ladder].reverse().find((x) => x.d >= 0.95);
        if (flip && lastPass) {
          log(`    passes up to ${lastPass.k} declared trials, fails from ${flip.k}. `
            + `Declared: ${nTrials}.`);
        }
      }

      /* AND HOW MUCH IS THE SHAPE OF THE RETURNS?
       *
       * DSR deflates for skew and kurtosis as well as for selection, and short
       * premium is the case it penalises hardest: losses are rare, large, and all
       * on one side. Comparing against a SYMMETRIC series of the same mean, sd and
       * length separates "we searched too much" from "this return shape needs a
       * higher Sharpe to mean the same thing".
       *
       * MANY DRAWS, NOT ONE — and this correction is the reason the block exists
       * in this form. The first version drew ONE seeded normal series. With one
       * seed it reported DSR 0.9513 (pass) for the comparison; with another,
       * 0.8945 (fail). A single draw of n=303 carries its own sampling noise in
       * skew and kurtosis, and DSR is a function of exactly those — so the
       * conclusion "the shape alone flips this" was resting on the seed. That is
       * the error this whole file exists to catch, one level down.
       *
       * 200 draws, seeded, and the MEDIAN with the 10th-90th percentile beside
       * it. A comparison whose spread straddles the threshold says so instead of
       * picking a side. */
      const DRAWS = 200;
      let seed = 20260908;
      const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
      const m = V.mean(returns), sd = V.std(returns, true);
      const symDsrs = [];
      for (let d0 = 0; d0 < DRAWS; d0++) {
        const sym = [];
        for (let i2 = 0; i2 < n; i2++) {
          const u = Math.max(1e-9, rnd()), v = rnd();
          sym.push(m + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v));
        }
        const x = (V.deflatedSharpe(sym, nTrials) || {}).dsr;
        if (x != null && Number.isFinite(x)) symDsrs.push(x);
      }
      if (symDsrs.length >= 20) {
        symDsrs.sort((a, b) => a - b);
        const q = (f) => symDsrs[Math.min(symDsrs.length - 1, Math.floor(f * symDsrs.length))];
        const med = q(0.5), lo = q(0.10), hi = q(0.90);
        out.symmetricDsrMedian = med;
        log(`  same mean/sd/n but SYMMETRIC : DSR median ${med.toFixed(4)}  [p10 ${lo.toFixed(4)} – p90 ${hi.toFixed(4)}, ${symDsrs.length} draws]`);
        const straddles = lo < 0.95 && hi >= 0.95;
        if (straddles) {
          log('    that spread STRADDLES the 0.95 threshold, so the shape\'s effect cannot be');
          log('    called decisive either way from this comparison alone.');
        } else if (med >= 0.95 && out.dsr < 0.95) {
          log(`    a symmetric series of the same size and Sharpe would PASS (median ${med.toFixed(4)}) while this one`);
          log(`    fails at ${out.dsr.toFixed(4)} — the return SHAPE (skew ${sk.toFixed(2)}, kurtosis ${ku.toFixed(2)}) is what costs it.`);
        } else if (med < 0.95 && out.dsr < 0.95) {
          log(`    a symmetric series of the same size and Sharpe would ALSO fail (median ${med.toFixed(4)}) —`);
          log('    the Sharpe is simply too low for this many declared trials, shape aside.');
        }
      }
    }
  }

  for (const x of notes) log(`  note: ${x}`);
  /* Said every time, because it is the failure mode none of the above detects. */
  log('  DSR, PSR and purged k-fold all assume the strategy could have been traded');
  log('  as written. NONE of them detects look-ahead — see test/bt-validate-lookahead.test.js.');
  return out;
}

module.exports = { report, tstat };
