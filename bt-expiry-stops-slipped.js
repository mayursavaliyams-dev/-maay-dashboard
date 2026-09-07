#!/usr/bin/env node
/* bt-expiry-stops-slipped.js — the honest version of the docs/106 table.
 *
 * docs/106 applied ONE slippage number to every stopped trade. docs/108 measured
 * that slippage is not a number: at a 100% stop the median is 3.9% and p90 is
 * 27%, and 27% of stops land past 10% — the level docs/106 itself identified as
 * worse than not stopping.
 *
 * So this draws a slippage PER STOPPED TRADE from the measured distribution, and
 * repeats the whole backtest many times. The output is not a t — it is the
 * distribution of t, which is the shape the question always had.
 *
 * WHAT IS BRACKETED RATHER THAN GUESSED
 *   A real fill lands somewhere between the trigger and the worst point of that
 *   minute. Neither bound is knowable without tick data, so both are run:
 *
 *     atClose        the minute's close  — the kinder end
 *     worstInMinute  the minute's high   — the upper bound
 *
 *   If the answer is the same at both ends, the missing tick data does not
 *   matter. If it differs, that difference IS the finding and is reported.
 *
 * THE POPULATION MISMATCH, STATED
 *   The slippage samples come from all captured days. The trades are expiry-day
 *   only. docs/108 found just 18 NIFTY triggers on expiry days — far too few to
 *   build a distribution from. Expiry days move harder than average, so the
 *   borrowed distribution is very likely TOO KIND. That bias runs one way and is
 *   not corrected, because correcting it would need a number nothing has measured.
 */

'use strict';

const M = require('./bt-expiry-buy-vs-sell.js');
const S = require('./bt-expiry-stops.js');
const SLIP = require('./bt-stop-slippage.js');
const { roundTripCharges } = require('./charges');

const COST_LOT = 50;
const RUNS = Number(process.env.SLIP_RUNS || 400);
const STOP = 1.00;              // the docs/106 rung that looked best

/* A seeded generator, so a reported number can be reproduced exactly. Math.random
 * would make every run of this file disagree with the page describing it. */
function rng(seed) {
  let s = seed >>> 0;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

/** One pass over the trades, drawing a slippage for each stop that fired. */
function onePass(rows, samples, rand) {
  const perExpiry = new Map();
  let fired = 0;
  for (const r of rows) {
    const costLot = r.lot || COST_LOT;
    const trigger = r.entry * (1 + STOP);
    let exit;
    if (r.high >= trigger) {
      fired++;
      const slipPct = samples[Math.floor(rand() * samples.length)];
      exit = trigger * (1 + Math.max(0, slipPct) / 100);
    } else {
      exit = r.close;
    }
    const cost = roundTripCharges(exit, r.entry, costLot).total / costLot;
    perExpiry.set(r.date, (perExpiry.get(r.date) || 0) + ((r.entry - exit) - cost));
  }
  const a = [...perExpiry.values()];
  const n = a.length, mean = a.reduce((x, y) => x + y, 0) / n;
  const sd = Math.sqrt(a.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1));
  return { mean, t: mean / (sd / Math.sqrt(n)), worst: Math.min(...a), fired };
}

function baseline(rows, stop) {
  const perExpiry = new Map();
  for (const r of rows) {
    const { pnl } = S.shortPnl(r, stop);
    perExpiry.set(r.date, (perExpiry.get(r.date) || 0) + pnl);
  }
  return S.stats(perExpiry);
}

if (require.main === module) {
  const rows = S.build(M.loadExpiryData()).filter((r) => r.series === 'weekly');
  const measured = SLIP.measure().find((x) => x.stop === STOP);

  const noStop = baseline(rows, null);
  const perfect = baseline(rows, STOP);

  console.log(`\nweekly expiry-day short, ${STOP * 100}% stop — slippage drawn per trade`);
  console.log(`  trades ${rows.length}, expiries ${noStop.n}, ${RUNS} runs, ` +
              `slippage samples ${measured.worstInMinute.length}\n`);

  console.log(`  ${'assumption'.padEnd(30)}${'mean'.padStart(9)}${'t'.padStart(8)}${'worst'.padStart(10)}`);
  console.log(`  ${'no stop (docs/104)'.padEnd(30)}${noStop.mean.toFixed(1).padStart(9)}${noStop.t.toFixed(2).padStart(8)}${noStop.worst.toFixed(0).padStart(10)}`);
  console.log(`  ${'fills at trigger (docs/106)'.padEnd(30)}${perfect.mean.toFixed(1).padStart(9)}${perfect.t.toFixed(2).padStart(8)}${perfect.worst.toFixed(0).padStart(10)}`);

  const pct = (a, p) => [...a].sort((x, y) => x - y)[Math.floor(a.length * p)];

  for (const [label, key] of [['drawn: close of minute', 'atClose'], ['drawn: worst of minute', 'worstInMinute']]) {
    const samples = measured[key];
    const rand = rng(20260902);
    const ts = [], means = [];
    for (let i = 0; i < RUNS; i++) { const r = onePass(rows, samples, rand); ts.push(r.t); means.push(r.mean); }
    const beats = ts.filter((t) => t > noStop.t).length / ts.length * 100;
    console.log(`  ${label.padEnd(30)}${pct(means, 0.5).toFixed(1).padStart(9)}${pct(ts, 0.5).toFixed(2).padStart(8)}` +
                `        t p05 ${pct(ts, 0.05).toFixed(2)} · p95 ${pct(ts, 0.95).toFixed(2)}`);
    console.log(`  ${''.padEnd(30)}beats the no-stop baseline in ${beats.toFixed(0)}% of runs`);
  }

  console.log(`\n  slippage borrowed from all captured days; expiry days move harder, so this is`);
  console.log(`  very likely TOO KIND. Seeded run — reproducible.\n`);
}

module.exports = { onePass, baseline, rng, STOP };
