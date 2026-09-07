#!/usr/bin/env node
/* bt-stop-slippage.js — what does a stop-loss actually fill at?
 *
 * docs/106 measured that a stop at 100% of premium lifts the weekly expiry-day
 * selling t from 2.50 to 3.68 — and said plainly that the whole result rested on
 * an assumption nobody had measured: that a stop fills at its trigger. It closed
 * with "the next task is measuring what a stop actually fills at, because that
 * single number decides whether any of this is real."
 *
 * This is that measurement. It turns out not to be a single number.
 *
 * METHOD
 *   Source: data/opt-candles — 1-minute option bars [ms, o, h, l, c] keyed by
 *   INST|STRIKE|TYPE. 34 days, 21,769 contract-days, ~3.87M bars.
 *
 *   For each contract-day: entry = the first captured bar's open. Trigger
 *   T = entry x (1 + stop). Find the first later bar whose HIGH reaches T — that
 *   is the minute the stop fired. Then ask what price was available:
 *
 *     worstInMinute  (high  - T)/T   the worst point inside that minute
 *     atClose        (close - T)/T   where it stood a minute later
 *     nextOpen       (open' - T)/T   where a fill at the boundary would land
 *
 * TWO LIMITS, BOTH ONE-DIRECTIONAL
 *
 *   1. A 1-minute bar hides the path inside the minute. `worstInMinute` is a
 *      genuine upper bound on slippage within that minute; a real fill lands
 *      somewhere between T and it.
 *
 *   2. CAPTURE DOES NOT START AT 09:15 ON MOST DAYS. Measured: 2026-08-20 begins
 *      at 12:31, 2026-08-21 at 11:00, and only three of the recent days begin at
 *      09:15. So `entry` is usually NOT the day's open, and the opening move —
 *      the most violent premium move of the session, and the one most likely to
 *      blow through a stop — is missing from this sample.
 *
 *   Both biases run the same way: **this is a LOWER BOUND on real slippage.**
 *   The days that do start at 09:15 are reported separately so the reader can
 *   see how much the truncation matters.
 */

'use strict';

const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, 'data', 'opt-candles');
const MIN_PREMIUM = 5;      // below this a percentage move is arithmetic, not a market
const MIN_BARS = 30;
const STOPS = [0.25, 0.50, 1.00];

/** IST HH:MM of an epoch ms. */
const hm = (ms) => new Date(ms + 330 * 60000).toISOString().slice(11, 16);

/** Days whose first bar is at or before this time are treated as full sessions. */
function sessionStarts(dir = DIR) {
  const out = {};
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    let first = Infinity;
    for (const k in j.series) { const b = j.series[k]; if (b.length) first = Math.min(first, b[0][0]); }
    if (Number.isFinite(first)) out[f.replace('.json', '')] = hm(first);
  }
  return out;
}

/**
 * @returns {{stop, entries, triggers, worstInMinute[], atClose[], nextOpen[]}[]}
 */
function measure({ dir = DIR, days = null, instrument = null } = {}) {
  const acc = STOPS.map((stop) => ({ stop, entries: 0, triggers: 0, worstInMinute: [], atClose: [], nextOpen: [] }));
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
    const day = f.replace('.json', '');
    if (days && !days.has(day)) continue;
    const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    for (const key in j.series) {
      if (instrument && !key.startsWith(instrument + '|')) continue;
      const b = j.series[key];
      if (!Array.isArray(b) || b.length < MIN_BARS) continue;
      const entry = b[0][1];
      if (!(entry >= MIN_PREMIUM)) continue;
      for (const a of acc) {
        a.entries++;
        const T = entry * (1 + a.stop);
        let i = -1;
        for (let k = 1; k < b.length; k++) if (b[k][2] >= T) { i = k; break; }
        if (i < 0) continue;
        a.triggers++;
        a.worstInMinute.push((b[i][2] - T) / T * 100);
        a.atClose.push((b[i][4] - T) / T * 100);
        if (b[i + 1]) a.nextOpen.push((b[i + 1][1] - T) / T * 100);
      }
    }
  }
  return acc;
}

const pct = (arr, p) => {
  if (!arr.length) return null;
  const s = [...arr].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor(s.length * p))];
};
/** Share of fills that slipped worse than `x` percent. */
const shareOver = (arr, x) => (arr.length ? arr.filter((v) => v > x).length / arr.length * 100 : null);

/* docs/106 measured the stop advantage against a flat slippage assumption. These
 * are the rungs it reported, so the shares below can be read straight against
 * them rather than re-derived. */
const DOCS106 = [
  { slip: 2, verdict: 'advantage holds (t 3.26 vs no-stop 2.50)' },
  { slip: 5, verdict: 'marginal (t 2.66 vs 2.50)' },
  { slip: 10, verdict: 'WORSE than not stopping (t 1.73)' },
];

if (require.main === module) {
  const starts = sessionStarts();
  const fullDays = new Set(Object.entries(starts).filter(([, t]) => t <= '09:16').map(([d]) => d));

  console.log(`\nstop-loss slippage — ${Object.keys(starts).length} captured days, ` +
              `${fullDays.size} of them from 09:15\n`);

  for (const [label, days] of [['ALL CAPTURED DAYS', null], ['DAYS FROM 09:15 ONLY', fullDays]]) {
    console.log(`  ── ${label} ──`);
    console.log(`  ${'stop'.padEnd(7)}${'fired'.padStart(8)}${'median'.padStart(9)}${'p75'.padStart(9)}${'p90'.padStart(9)}${'p95'.padStart(9)}`);
    for (const a of measure({ days })) {
      const w = a.worstInMinute;
      if (!w.length) continue;
      console.log(`  ${(a.stop * 100 + '%').padEnd(7)}` +
        `${(a.triggers / a.entries * 100).toFixed(1).padStart(7)}%` +
        `${pct(w, 0.5).toFixed(2).padStart(8)}%${pct(w, 0.75).toFixed(2).padStart(8)}%` +
        `${pct(w, 0.90).toFixed(2).padStart(8)}%${pct(w, 0.95).toFixed(2).padStart(8)}%`);
    }
    const hundred = measure({ days }).find((a) => a.stop === 1.00);
    if (hundred && hundred.worstInMinute.length >= 20) {
      console.log(`\n  at a 100% stop (n=${hundred.triggers}), against the docs/106 thresholds:`);
      for (const d of DOCS106) {
        console.log(`      ${String(shareOver(hundred.worstInMinute, d.slip).toFixed(0)).padStart(3)}% of stops slip past ${d.slip}%  — ${d.verdict}`);
      }
    }
    console.log('');
  }
  console.log('  worstInMinute is an UPPER bound within the minute and the sample misses most opens,');
  console.log('  so the true figure is worse than this. See the header.\n');
}

module.exports = { measure, sessionStarts, pct, shareOver, STOPS, MIN_PREMIUM, DOCS106 };
