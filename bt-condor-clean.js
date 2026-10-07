#!/usr/bin/env node
/* bt-condor-clean.js — the iron condor that is actually running, without look-ahead.
 *
 * WHY THIS EXISTS
 *
 * `strangle-engine.js` runs with `STRANGLE_FORCE_CONDOR: true` and
 * `STRANGLE_CAPITAL: 700000` in `data/config-overrides.json`. It is enabled. And
 * as of 2026-09-08 there is **no valid backtest of that structure anywhere in this
 * repository**:
 *
 *   docs/007 said "no backtest of the condor exists".
 *   `bt-strangle-tailsafe.js` looked like the exception — it is the only script
 *   that tests wings — and a sweep found it carries the same look-ahead that
 *   voided `bt-strategies.js` and `bt-strangle-costs.js`: strikes chosen from
 *   `atmStrike(day)`, which reads the day's CLOSING level, then opened at the
 *   same day's OPEN. It is now marked VOID.
 *
 * So the engine deploying ₹7L has nothing behind its structure. This script is
 * the measurement that was missing.
 *
 * WHAT IS DIFFERENT FROM THE VOID SCRIPT
 *
 *   THE STRIKE IS CHOSEN FROM THE PRIOR SESSION'S CLOSE — the only underlying a
 *   trader actually had before the open. That single change is what separated a
 *   PF of 7.41 from a PF of 0.55 on the naked strangle, and it is the whole
 *   reason this file exists rather than a patch to the other one.
 *
 * The void script is kept, deliberately: running both is the only way to see what
 * the bias was worth, and this file prints that comparison.
 *
 * WHAT IS TESTED
 *
 * The parameters are read off the engine, not invented here:
 *   otmPct   1.5%   strangle-engine.js:79
 *   wingPts  200    strangle-engine.js:93
 *   hold to the expiry-day close (the engine's "close on expiry day")
 * and NAKED is run beside CONDOR so the wings' cost is visible rather than
 * asserted.
 *
 * WHAT IS NOT TESTED, AND IT MATTERS
 *
 *   - NO STOP. The engine carries `stopMult: 2.0`. It is not modelled, because
 *     docs/109 measured the stop as strictly worse in 400 of 400 seeded runs once
 *     real fill slippage is applied, and modelling it from daily bars would mean
 *     assuming a fill at exactly 2x — the assumption that made docs/106 wrong.
 *     Hold-to-close is therefore the FAVOURABLE reading of the engine's rule.
 *   - NO SLIPPAGE. Entry at the open, exit at the close, both as printed.
 *   - DAILY BARS. There is no intraday path, so nothing here says what the
 *     position looked like at 11:00.
 *
 * Every one of those omissions flatters the result.
 */

'use strict';

const { loadExpiryData, seriesOf, C, STEP } = require('./bt-expiry-buy-vs-sell.js');
const { roundTripCharges } = require('./charges.js');
const { report } = require('./bt-report.js');

/* Read off strangle-engine.js, not chosen here. */
const OTM_PCT = 1.5;
const WING_PTS = 200;
const LOT = 65;                 // NIFTY, instrument-registry.js — see the note below

/* `Number('')` is 0 and `Number.isFinite(0)` is true, so the obvious one-liner
   turns a BLANK cell into a zero price. Caught by this file's own test on
   2026-09-08, in a backtest written the same day by the person writing the
   sweep for exactly this defect elsewhere in the repository.
   What it would have done: a blank CLOSE priced as 0, so a short leg keeps the
   entire premium — a maximum-profit expiry manufactured out of a missing cell. */
const num = (v) => {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/**
 * One expiry's structure, priced from the settling chain.
 * @returns {{naked:number, condor:number, credit:number, capped:number}|null} points per unit
 */
function priceOne(day, atm, { wings }) {
  const find = (strike, right) => day.settling.find((c) =>
    Number(c[C.strike]) === strike && c[C.right] === right);

  const off = Math.round((atm * (OTM_PCT / 100)) / STEP) * STEP;
  const sCe = find(atm + off, 'CE'), sPe = find(atm - off, 'PE');
  if (!sCe || !sPe) return null;

  const px = (row) => ({ open: num(row[C.open]), close: num(row[C.close]), vol: num(row[C.vol]) });
  const a = px(sCe), b = px(sPe);
  /* A contract that never traded has an "open" that is a carried reference price,
     not a price anyone could transact at. Skipped, not priced. */
  if (!a.open || !b.open || !(a.vol > 0) || !(b.vol > 0)) return null;
  if (a.close === null || b.close === null) return null;

  /* SHORT: collect the open, pay back the close. */
  const shortPnl = (p) => p.open - p.close;
  let perUnit = shortPnl(a) + shortPnl(b);
  let credit = a.open + b.open;
  let charges = roundTripCharges(a.open, a.close, LOT).total
              + roundTripCharges(b.open, b.close, LOT).total;

  let capped = null;
  if (wings) {
    const lCe = find(atm + off + WING_PTS, 'CE'), lPe = find(atm - off - WING_PTS, 'PE');
    if (!lCe || !lPe) return null;                       // no wings priced ⇒ no condor
    const c = px(lCe), d = px(lPe);
    if (!c.open || !d.open || c.close === null || d.close === null) return null;
    /* LONG: pay the open, recover the close. */
    perUnit += (c.close - c.open) + (d.close - d.open);
    credit -= (c.open + d.open);
    charges += roundTripCharges(c.open, c.close, LOT).total
             + roundTripCharges(d.open, d.close, LOT).total;
    /* The whole point of the wings: the loss cannot exceed this. */
    capped = WING_PTS - credit;
  }

  return { perUnit, credit, charges: charges / LOT, capped };
}

function run(byDate = loadExpiryData()) {
  const dates = [...byDate.keys()].sort();
  /* The same weekly/monthly rule the twelve-year run uses, imported rather than
     re-derived: an expiry is MONTHLY when no later expiry exists in its month.
     A second copy of that rule would eventually disagree with the first, and the
     disagreement would be read as a finding. */
  const expiryDates = dates.filter((d) => (byDate.get(d).settling || []).length);
  const rows = [];
  let skippedNoPrev = 0, skippedNoQuote = 0, skippedNoWings = 0;

  for (let i = 1; i < dates.length; i++) {
    const day = byDate.get(dates[i]);
    if (!day.settling || !day.settling.length) continue;

    /* THE ONE LINE THIS FILE IS ABOUT. */
    const prevUnderlying = byDate.get(dates[i - 1])?.underlying;
    if (!Number.isFinite(prevUnderlying)) { skippedNoPrev++; continue; }
    const atm = Math.round(prevUnderlying / STEP) * STEP;

    const naked = priceOne(day, atm, { wings: false });
    if (!naked) { skippedNoQuote++; continue; }
    const condor = priceOne(day, atm, { wings: true });
    if (!condor) skippedNoWings++;

    rows.push({
      date: dates[i],
      series: seriesOf(dates[i], expiryDates),
      nakedNet: naked.perUnit - naked.charges,
      condorNet: condor ? condor.perUnit - condor.charges : null,
      credit: naked.credit,
      condorCredit: condor ? condor.credit : null,
      capped: condor ? condor.capped : null,
    });
  }
  return { rows, skippedNoPrev, skippedNoQuote, skippedNoWings };
}

/* ── CLI ────────────────────────────────────────────────────────────────────── */

const stat = (xs) => {
  const v = xs.filter((x) => x !== null && Number.isFinite(x));
  if (!v.length) return null;
  const s = [...v].sort((a, b) => a - b);
  const mean = v.reduce((a, b) => a + b, 0) / v.length;
  return { n: v.length, mean, median: s[Math.floor(s.length / 2)],
           win: v.filter((x) => x > 0).length / v.length * 100,
           worst: s[0], best: s[s.length - 1] };
};
const line = (label, s) => s
  ? `  ${label.padEnd(22)}${String(s.n).padStart(5)}${s.mean.toFixed(1).padStart(9)}`
    + `${s.median.toFixed(1).padStart(9)}${s.win.toFixed(0).padStart(7)}%`
    + `${s.worst.toFixed(0).padStart(10)}${s.best.toFixed(0).padStart(9)}`
  : `  ${label.padEnd(22)}  no data`;

/* MACHINE-READABLE OUTPUT, for research/condor.py.
   The Python port is not trusted until it reproduces these counts, totals and
   validation figures. Comparing the printed report would compare rounding. */
if (require.main === module && process.argv.includes('--json')) {
  const V = require('./bt-validate.js');
  const { rows, skippedNoPrev, skippedNoQuote, skippedNoWings } = run();
  const sumOf = (xs) => { let s = 0; for (const x of xs) s += x; return s; };
  const paired = rows.filter((r) => r.condorNet !== null);
  const bySeries = {};
  for (const series of ['weekly', 'monthly']) {
    const sub = rows.filter((r) => r.series === series);
    const rets = sub.map((r) => r.condorNet).filter((x) => x !== null && Number.isFinite(x));
    if (sub.length < 4) { bySeries[series] = { expiries: sub.length, tooFew: true }; continue; }
    const out = report({ label: series, returns: rets, unit: 'expiry', nTrials: 4, log: () => {} });
    bySeries[series] = {
      expiries: sub.length, n: rets.length,
      mean: V.mean(rets), sd: V.std(rets, true), skew: V.skewness(rets), kurt: V.kurtosis(rets),
      sharpe: out.sharpe, t: out.t, psr: out.psr, dsr: out.dsr, verdict: out.verdict,
      symmetricDsrMedian: out.symmetricDsrMedian ?? null,
      ladder: [1, 2, 5, 10, 25, 50].map((k) => (V.deflatedSharpe(rets, k) || {}).dsr ?? null),
    };
  }
  console.log(JSON.stringify({
    expiries: rows.length, skippedNoPrev, skippedNoQuote, skippedNoWings,
    weeklyCount: rows.filter((r) => r.series === 'weekly').length,
    firstDate: rows.length ? rows[0].date : null,
    lastDate: rows.length ? rows[rows.length - 1].date : null,
    sumNakedNet: sumOf(rows.map((r) => r.nakedNet)),
    sumCondorNet: sumOf(paired.map((r) => r.condorNet)),
    sumCredit: sumOf(rows.map((r) => r.credit)),
    naked: stat(rows.map((r) => r.nakedNet)),
    condor: stat(rows.map((r) => r.condorNet)),
    wings: paired.length ? {
      paired: paired.length,
      dCredit: paired.reduce((a, r) => a + (r.credit - r.condorCredit), 0) / paired.length,
      dNet: paired.reduce((a, r) => a + (r.nakedNet - r.condorNet), 0) / paired.length,
      nakedWorst: Math.min(...paired.map((r) => r.nakedNet)),
      condorWorst: Math.min(...paired.map((r) => r.condorNet)),
    } : null,
    bySeries,
  }));
} else if (require.main === module) {
  const t0 = Date.now();
  const { rows, skippedNoPrev, skippedNoQuote, skippedNoWings } = run();

  console.log('\n  IRON CONDOR vs NAKED STRANGLE — NIFTY expiry day, real NSE bhavcopy');
  console.log('  strikes chosen from the PRIOR session close; entry at the open, exit at the close');
  console.log(`  otmPct ${OTM_PCT}%, wings ${WING_PTS} points — both read off strangle-engine.js\n`);
  console.log(`  expiries priced   : ${rows.length}`);
  console.log(`  skipped           : ${skippedNoPrev} with no prior session, ${skippedNoQuote} unpriced/untraded, `
    + `${skippedNoWings} with no wings available`);

  console.log(`\n  ${'structure'.padEnd(22)}${'n'.padStart(5)}${'mean'.padStart(9)}${'median'.padStart(9)}`
    + `${'win%'.padStart(8)}${'worst'.padStart(10)}${'best'.padStart(9)}   (points per unit, net of charges)`);
  console.log(line('NAKED strangle', stat(rows.map((r) => r.nakedNet))));
  console.log(line('IRON CONDOR', stat(rows.map((r) => r.condorNet))));

  /* The wings' price, stated as a number rather than as a claim. */
  const paired = rows.filter((r) => r.condorNet !== null);
  if (paired.length) {
    const dCredit = paired.reduce((a, r) => a + (r.credit - r.condorCredit), 0) / paired.length;
    const dNet = paired.reduce((a, r) => a + (r.nakedNet - r.condorNet), 0) / paired.length;
    const nWorst = Math.min(...paired.map((r) => r.nakedNet));
    const cWorst = Math.min(...paired.map((r) => r.condorNet));
    console.log(`\n  what the wings cost, on the ${paired.length} expiries where both existed:`);
    console.log(`    credit given up   : ${dCredit.toFixed(1)} points per unit`);
    console.log(`    mean P&L given up : ${dNet.toFixed(1)} points per unit`);
    console.log(`    worst single expiry: naked ${nWorst.toFixed(0)}  →  condor ${cWorst.toFixed(0)}`
      + `   (the wings' entire purpose)`);
  }

  /* Weekly and monthly, never merged — docs/104's rule. */
  const perExpiry = (sub, key) => sub.map((r) => r[key]).filter((x) => x !== null && Number.isFinite(x));
  for (const series of ['weekly', 'monthly']) {
    const sub = rows.filter((r) => r.series === series);
    if (sub.length < 4) { console.log(`\n  ${series}: ${sub.length} expiries — too few to evaluate`); continue; }
    report({
      label: `IRON CONDOR, ${series} expiries, hold to close, net of charges`,
      returns: perExpiry(sub, 'condorNet'),
      unit: 'expiry',
      /* Two structures (naked/condor) x two series, all four reported rather than
         selected from. The OTM% and wing width are the ENGINE'S settings, read off
         strangle-engine.js — they were not swept here. If a later edit sweeps
         either, this must rise. */
      nTrials: 4,
      notes: [
        'NO STOP is modelled — the engine carries stopMult 2.0; docs/109 measured that as strictly worse',
        'NO slippage; entry at the open and exit at the close, both as printed',
        'the strike comes from the PRIOR session — this is the fix that voided bt-strangle-tailsafe.js',
      ],
    });
  }

  console.log(`\n  computed in ${((Date.now() - t0) / 1000).toFixed(1)}s\n`);
}

module.exports = { run, priceOne, stat, OTM_PCT, WING_PTS, LOT };
