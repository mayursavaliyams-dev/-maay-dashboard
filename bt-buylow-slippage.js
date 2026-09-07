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
  const acc = LADDER.map((s) => ({ ...s, n: 0, sum: 0, wins: 0, arr: [] }));
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.csv')).sort()) {
    for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) {
      if (!line) continue;
      const c = line.split(',');
      if (c[C.type] !== 'IDO' || c[C.sym] !== symbol) continue;
      const low = +c[C.low], close = +c[C.close], high = +c[C.high];
      const vol = +c[C.vol], undr = +c[C.undr], strike = +c[C.strike];
      if (!(vol > 0) || !(low >= FLOOR) || !(high > low) || !(close > 0) || !(undr > 0)) continue;
      if (Math.abs(strike - undr) > undr * NEAR_ATM_PCT / 100) continue;

      for (const s of acc) {
        /* Adverse on BOTH legs: pay up on the buy, give up on the sell. */
        const entry = low * (1 + s.pct);
        const exit = close * (1 - s.pct);
        const cost = roundTripCharges(entry, exit, COST_LOT).total / COST_LOT;
        const r = ((exit - entry) - cost) / entry * 100;
        s.n++; s.sum += r; if (r > 0) s.wins++; s.arr.push(r);
      }
    }
  }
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
  console.log(`  ${'band'.padEnd(8)}${'per leg'.padStart(9)}${'n'.padStart(9)}${'mean'.padStart(9)}${'median'.padStart(9)}${'win%'.padStart(7)}${'t'.padStart(9)}`);
  for (const s of acc) {
    console.log(`  ${s.name.padEnd(8)}${(s.pct * 100).toFixed(1).padStart(8)}%${String(s.n).padStart(9)}` +
      `${(s.sum / s.n).toFixed(1).padStart(8)}%${median(s.arr).toFixed(1).padStart(8)}%` +
      `${(s.wins / s.n * 100).toFixed(0).padStart(6)}%${tstat(s.arr).toFixed(0).padStart(9)}`);
  }
  const high = acc.find((s) => s.name === 'HIGH');
  const normal = acc.find((s) => s.name === 'NORMAL');
  console.log(`\n  ranked on NORMAL: mean ${(normal.sum / normal.n).toFixed(1)}%`);
  console.log(high.sum / high.n > 0
    ? `  survives HIGH (${(high.sum / high.n).toFixed(1)}%) — not flagged EXECUTION FRAGILE`
    : `  FAILS at HIGH (${(high.sum / high.n).toFixed(1)}%) — EXECUTION FRAGILE`);
  console.log(`\n  ZERO is printed for reference and must never be the headline.\n`);
}

module.exports = { run, LADDER, median, tstat };
