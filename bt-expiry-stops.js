#!/usr/bin/env node
/* bt-expiry-stops.js — does the twelve-year expiry-day selling edge survive a stop?
 *
 * docs/104 measured the rule with NO stop: every short carried from the open to
 * the close. Its own conclusion was that the tail decides everything —
 *
 *     the best 10 of 448 expiries produce 53% of all selling profit
 *     the worst single expiry is -2,689 points against a mean of +40.9
 *
 * — and that the run, by construction, never lets the tail happen. This is the
 * test that lets it happen.
 *
 * WHAT DAILY BARS CAN AND CANNOT ANSWER
 *
 *   CAN: whether a stop was touched. For a SHORT, the adverse direction is up,
 *   so the day's HIGH is the worst point the position ever saw. If
 *   high >= entry x (1 + stop), the stop was hit at some moment; if not, it was
 *   never hit. That is exact, not inferred.
 *
 *   CANNOT: when it was hit, or the order of events within the day. This matters
 *   for rules with both a stop and a target — you cannot tell which came first —
 *   so no target is modelled here. A pure stop has no such ambiguity.
 *
 *   CANNOT: the fill. A stop order fills at market, at or worse than its trigger.
 *   This assumes a fill exactly at the trigger, which flatters every stopped
 *   trade. The bias runs one way and is stated rather than corrected, because
 *   correcting it would need a slippage number nothing here has measured.
 *
 * The comparison unit is the EXPIRY, not the trade: ten strikes on one day move
 * together and are not ten observations. docs/104 measured that a naive
 * per-trade t inflates by about 3.2x.
 */

'use strict';

const { roundTripCharges } = require('./charges');
const M = require('./bt-expiry-buy-vs-sell.js');

/* Stop as a fraction of the premium collected. 1.00 means "the premium doubled
 * against us" — the short's loss equals what was taken in. `null` is the docs/104
 * baseline: no stop at all. */
const STOPS = [0.25, 0.50, 0.75, 1.00, 1.50, 2.00, null];
const COST_LOT = 50;

function build(byDate) {
  const dates = [...byDate.keys()].sort();
  const expiryDates = dates.filter((x) => (byDate.get(x).settling || []).length);
  const rows = [];

  for (let i = 1; i < dates.length; i++) {
    const d = dates[i];
    const day = byDate.get(d);
    if (!day.settling.length) continue;
    const prev = byDate.get(dates[i - 1])?.underlying;
    if (!Number.isFinite(prev)) continue;
    const atm = Math.round(prev / M.STEP) * M.STEP;
    const month = d.slice(0, 7);
    const series = expiryDates.some((e) => e.slice(0, 7) === month && e > d) ? 'weekly' : 'monthly';

    for (const off of M.OFFSETS) {
      for (const right of ['CE', 'PE']) {
        const row = day.settling.find((c) =>
          Number(c[M.C.strike]) === atm + off * M.STEP && c[M.C.right] === right);
        if (!row) continue;
        const entry = Number(row[M.C.open]);
        const close = Number(row[M.C.close]);
        const high = Number(row[M.C.high]);
        const vol = Number(row[M.C.vol]);
        if (!(entry > 0) || !Number.isFinite(close) || !Number.isFinite(high) || !(vol > 0)) continue;
        rows.push({ date: d, series, entry, close, high, lot: Number(row[M.C.lot]) || null });
      }
    }
  }
  return rows;
}

/** One short, under one stop rule. Returns net P&L in premium points per unit. */
function shortPnl(r, stop) {
  const costLot = r.lot || COST_LOT;
  let exit, stopped = false;
  if (stop !== null && r.high >= r.entry * (1 + stop)) {
    exit = r.entry * (1 + stop);          // filled at the trigger — optimistic, see header
    stopped = true;
  } else {
    exit = r.close;
  }
  // Sold at entry, bought back at exit: STT belongs on the entry, so the
  // arguments to roundTripCharges are swapped.
  const cost = roundTripCharges(exit, r.entry, costLot).total / costLot;
  return { pnl: (r.entry - exit) - cost, stopped };
}

function stats(perExpiry) {
  const a = [...perExpiry.values()];
  const n = a.length;
  if (n < 3) return null;
  const mean = a.reduce((x, y) => x + y, 0) / n;
  const sd = Math.sqrt(a.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1));
  const srt = [...a].sort((x, y) => x - y);
  const desc = [...a].sort((x, y) => y - x);
  const total = a.reduce((x, y) => x + y, 0);
  return {
    n, mean, total,
    t: mean / (sd / Math.sqrt(n)),
    winPct: a.filter((v) => v > 0).length / n * 100,
    worst: srt[0],
    top10Pct: total > 0 ? desc.slice(0, 10).reduce((x, y) => x + y, 0) / total * 100 : null,
  };
}

if (require.main === module) {
  const rows = build(M.loadExpiryData());
  const weekly = rows.filter((r) => r.series === 'weekly');
  console.log(`\nexpiry-day SHORT with a stop — ${rows.length} contract-trades, ` +
              `${new Set(rows.map((r) => r.date)).size} expiries`);
  console.log(`weekly only: ${weekly.length} trades across ${new Set(weekly.map((r) => r.date)).size} expiries\n`);

  const head = `  ${'stop'.padEnd(8)}${'expiries'.padStart(9)}${'mean'.padStart(9)}${'t'.padStart(7)}` +
               `${'win%'.padStart(7)}${'worst'.padStart(9)}${'top10'.padStart(8)}${'stopped%'.padStart(10)}`;

  for (const [label, set] of [['WEEKLY', weekly], ['ALL SERIES', rows]]) {
    console.log(`  ── ${label} ──\n${head}`);
    for (const stop of STOPS) {
      const perExpiry = new Map();
      let hit = 0, total = 0;
      for (const r of set) {
        const { pnl, stopped } = shortPnl(r, stop);
        perExpiry.set(r.date, (perExpiry.get(r.date) || 0) + pnl);
        total++; if (stopped) hit++;
      }
      const s = stats(perExpiry);
      if (!s) continue;
      const name = stop === null ? 'none' : `${(stop * 100).toFixed(0)}%`;
      console.log(`  ${name.padEnd(8)}${String(s.n).padStart(9)}${s.mean.toFixed(1).padStart(9)}` +
                  `${s.t.toFixed(2).padStart(7)}${s.winPct.toFixed(0).padStart(6)}%` +
                  `${s.worst.toFixed(0).padStart(9)}` +
                  `${(s.top10Pct === null ? '—' : s.top10Pct.toFixed(0) + '%').padStart(8)}` +
                  `${(hit / total * 100).toFixed(1).padStart(9)}%`);
    }
    console.log('');
  }
  console.log('  mean and worst are premium points per unit. t is per EXPIRY, not per trade.');
  console.log('  a stopped trade is assumed filled at its trigger — the one bias here, and it favours stops.\n');
}

module.exports = { build, shortPnl, stats, STOPS };
