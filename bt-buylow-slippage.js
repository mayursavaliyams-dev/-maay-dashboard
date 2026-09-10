#!/usr/bin/env node
/* bt-buylow-slippage.js — the charter's slippage ladder on the buy-low rule.
 *
 * The charter requires ZERO / LOW / NORMAL / HIGH / STRESS on every strategy,
 * ranked on NORMAL, and flags EXECUTION FRAGILE if the result does not survive
 * HIGH. docs/111 measured the rule's decay curve at zero slippage only, so the
 * one number the charter says must never headline is the one that exists.
 *
 * SLIPPAGE IS ALWAYS ADVERSE
 *   A buyer pays MORE than the price they aimed at and sells for LESS. Both legs
 *   are moved against the trade; nothing here can improve a fill.
 *
 * THE ENTRY IS STILL A CEILING
 *   Entry is the day's low, which is only knowable afterwards. Slippage does not
 *   fix that — it makes an already-optimistic entry slightly less optimistic.
 *   A rule that dies under slippage from a ceiling entry is dead twice over.
 *
 * BANDS
 *   The option-specific figure this project has measured is docs/108: a stop-loss
 *   filled a median 3.9% past its trigger, p75 12%, p90 27%. Those are stop-order
 *   fills in a moving market — the worst case. A resting entry should do better,
 *   so the ladder is anchored below them and STRESS reaches into that range.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { roundTripCharges } = require('./charges');

const BHAV = path.join(__dirname, 'bt-data', 'bhav');
const COST_LOT = 50;
const FLOOR = 10;              // premium floor — docs/111: below this, charges dominate
const NEAR_ATM_PCT = 3;

/** Per-leg adverse move, as a fraction of the price. */
const LADDER = [
  { name: 'ZERO', pct: 0, note: 'never rank on this row — it is here only as the baseline' },
  { name: 'LOW', pct: 0.005 },
  { name: 'NORMAL', pct: 0.015, note: 'the ranking row' },
  { name: 'HIGH', pct: 0.04, note: 'must stay positive or the rule is EXECUTION FRAGILE' },
  { name: 'STRESS', pct: 0.10, note: 'inside the range docs/108 measured for stop fills' },
];

const C = { date: 0, type: 4, sym: 7, expiry: 9, strike: 11, right: 12,
            open: 14, high: 15, low: 16, close: 17, undr: 20, vol: 24 };

function run({ dir = BHAV, symbol = 'NIFTY' } = {}) {
  /* `byDay` is the correction, and it is a correction to THIS FILE'S OWN ERROR.
   *
   * The first version accumulated 465,400 contract-days into one array and
   * reported the mean and win% over it. Those rows are not independent: every
   * near-ATM strike on a given day shares one underlying path, so ten strikes on
   * one day are closer to one observation than to ten. docs/104 states the rule
   * explicitly — "ten strikes on one day move together and are not ten
   * observations" — reports per-trade (n=4,480) and per-expiry (n=448) side by
   * side, and never merges them. This file ignored that and published no
   * t-statistic at all, so there was nothing to be wrong ABOUT the significance;
   * there was simply no claim, next to a very large n that implied one.
   *
   * Both units are now kept. Neither is dropped and neither is merged. */
  const acc = LADDER.map((s) => ({ ...s, n: 0, sum: 0, wins: 0, arr: [], byDay: new Map() }));
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.csv')).sort()) {
    for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) {
      if (!line) continue;
      const c = line.split(',');
      if (c[C.type] !== 'IDO' || c[C.sym] !== symbol) continue;
      const low = +c[C.low], close = +c[C.close], high = +c[C.high];
      const vol = +c[C.vol], undr = +c[C.undr], strike = +c[C.strike];
      if (!(vol > 0) || !(low >= FLOOR) || !(high > low) || !(close > 0) || !(undr > 0)) continue;
      if (Math.abs(strike - undr) > undr * NEAR_ATM_PCT / 100) continue;
      const day = c[C.date];
      if (!day) continue;                       // a row with no date cannot be clustered

      for (const s of acc) {
        /* Adverse on BOTH legs: pay up on the buy, give up on the sell. */
        const entry = low * (1 + s.pct);
        const exit = close * (1 - s.pct);
        const cost = roundTripCharges(entry, exit, COST_LOT).total / COST_LOT;
        const r = ((exit - entry) - cost) / entry * 100;
        s.n++; s.sum += r; if (r > 0) s.wins++; s.arr.push(r);
        let d = s.byDay.get(day);
        if (!d) { d = { sum: 0, n: 0 }; s.byDay.set(day, d); }
        d.sum += r; d.n++;
      }
    }
  }
  /* One number per day: the equal-weighted mean of that day's contract-days.
     That is the series a t-statistic may legitimately be computed on. */
  for (const s of acc) s.dayArr = [...s.byDay.values()].map((d) => d.sum / d.n);
  return acc;
}

const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : NaN; };
const tstat = (a) => {
  const n = a.length; if (n < 3) return NaN;
  const m = a.reduce((x, y) => x + y, 0) / n;
  const sd = Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / (n - 1));
  return m / (sd / Math.sqrt(n));
};

if (require.main === module) {
  const symbol = process.argv[2] || 'NIFTY';
  const acc = run({ symbol });
  if (!acc[0].n) { console.log(`\n  no ${symbol} rows cleared the filters\n`); process.exit(0); }

  console.log(`\n  buy-low → sell-close, ${symbol} near-ATM, premium >= Rs${FLOOR}, net of charges`);
  console.log(`  entry is the day LOW — a ceiling — so these are optimistic before slippage is applied\n`);
  console.log(`  ${'band'.padEnd(8)}${'per leg'.padStart(9)}${'rows'.padStart(9)}${'mean'.padStart(9)}${'median'.padStart(9)}` +
    `${'win%'.padStart(7)}${'days'.padStart(7)}${'t/day'.padStart(8)}${'t/row'.padStart(8)}`);
  for (const s of acc) {
    console.log(`  ${s.name.padEnd(8)}${(s.pct * 100).toFixed(1).padStart(8)}%${String(s.n).padStart(9)}` +
      `${(s.sum / s.n).toFixed(1).padStart(8)}%${median(s.arr).toFixed(1).padStart(8)}%` +
      `${(s.wins / s.n * 100).toFixed(0).padStart(6)}%${String(s.dayArr.length).padStart(7)}` +
      `${tstat(s.dayArr).toFixed(2).padStart(8)}${tstat(s.arr).toFixed(0).padStart(8)}`);
  }

  /* The two t columns are printed together ON PURPOSE, and t/row is the one that
     must never be quoted. Every near-ATM strike on a day shares one underlying
     path, so t/row treats a few hundred correlated rows as a few hundred
     independent draws and inflates the statistic by roughly the square root of
     the rows-per-day. The ratio below is that inflation, measured rather than
     assumed. docs/104 §1 for the rule; docs/111's headline table was computed
     before this column existed and should be read with it. */
  const nrm = acc.find((s) => s.name === 'NORMAL');
  const rowsPerDay = nrm.n / nrm.dayArr.length;
  const tDay = tstat(nrm.dayArr), tRow = tstat(nrm.arr);
  console.log(`\n  clustering: ${nrm.n} rows across ${nrm.dayArr.length} days = ${rowsPerDay.toFixed(0)} rows/day.`);
  /* sqrt(rows-per-day) is the UPPER BOUND on the inflation — it assumes the rows
     within a day are perfectly correlated. They are not, so the observed ratio is
     smaller, and printing the bound as if it were the measurement would be exactly
     the error this column exists to correct. Both are shown, labelled. */
  console.log(`  t/row ${tRow.toFixed(0)} vs t/day ${tDay.toFixed(2)} — inflation ${(tRow / tDay).toFixed(1)}x MEASURED, `
    + `against an upper bound of sqrt(${rowsPerDay.toFixed(0)}) = ${Math.sqrt(rowsPerDay).toFixed(1)}x if they were perfectly correlated.`);
  console.log('  The honest unit is the DAY. t/row is NOT a significance claim.');
  /* And t/day is not one either, for a different reason entirely. */
  console.log(`\n  READ t/day WITH ITS ENTRY: it is ${tDay.toFixed(0)} because the entry is the day's LOW,`);
  console.log('  which is knowable only afterwards. A large t on a ceiling measures the ceiling.');
  console.log('  docs/111 section 1: buying at the OPEN — the no-skill control — returns +0.3%.');
  const high = acc.find((s) => s.name === 'HIGH');
  const normal = acc.find((s) => s.name === 'NORMAL');
  console.log(`\n  ranked on NORMAL: mean ${(normal.sum / normal.n).toFixed(1)}% `
    + `(per-day t = ${tstat(normal.dayArr).toFixed(2)}, n = ${normal.dayArr.length} days)`);
  console.log(high.sum / high.n > 0
    ? `  survives HIGH (${(high.sum / high.n).toFixed(1)}%) — not flagged EXECUTION FRAGILE`
    : `  FAILS at HIGH (${(high.sum / high.n).toFixed(1)}%) — EXECUTION FRAGILE`);
  console.log(`\n  ZERO is printed for reference and must never be the headline.`);

  /* Through the repository's own validator, on the honest unit, with the trial
     count declared. Measured 2026-09-08: NO backtest routed through
     bt-validate.js — the mathematics was written, tested, cited to SSRN 2460551,
     and called by nothing. This is the first. */
  require('./bt-report.js').report({
    label: `buy-low -> sell-close, ${symbol} near-ATM, NORMAL slippage band`,
    returns: normal.dayArr,
    unit: 'day',
    /* Five: the ladder's five slippage bands, and all five are reported rather
       than selected from. No strike filter, stop or exit rule was searched over
       here — the premium floor and the near-ATM window come from docs/105, they
       were not tuned in this file. If a later edit sweeps any of those, this
       number must rise with it, or the DSR below becomes a flattering fiction. */
    nTrials: LADDER.length,
    notes: [
      "the ENTRY is the day's LOW, knowable only afterwards — every figure above is a ceiling",
      'docs/111 section 1: the no-skill control (buy at the open) returns +0.3%, so the entry IS the result',
      'one observation is one DAY; the 465,400 contract-days behind it cluster ~158 per day',
    ],
  });
  console.log('');
}

module.exports = { run, LADDER, median, tstat };
