#!/usr/bin/env node
/**
 * bt-buylow-trail — does "buy the low, trail the stop, book the rise" work?
 * Run:  node bt-buylow-trail.js            (the headline grid)
 *       node bt-buylow-trail.js --detail   (per-parameter breakdown)
 *
 * WHY THIS FILE IS A MEASUREMENT AND NOT A STRATEGY
 *
 * The request was to build an option-BUYING engine: enter at an intraday low,
 * book profit as it rises, and hold a moving stop. That is a reasonable thing to
 * want. It is also the category that has now lost money in four independent
 * measurements in this repository: [MEASURED]
 *
 *     trend-ride     49 trades   PF 0.37   -2,518   (docs/122)
 *     gamma-blast     9 trades   PF 0.47   -2,294   (docs/122)
 *     ai-agents DIR  99 trades            -25,156   (docs/122, excluding the
 *                                                    37 unusable rows)
 *     NIFTY intraday directional, 1,200 trades, PF 0.94, net loser
 *
 * So this file does not assume the rule works and wire it up. It runs the rule
 * over the real archive and reports what happened, and the panel it feeds carries
 * that number whatever the number is.
 *
 * ── THE DATA ────────────────────────────────────────────────────────────────
 *
 * `data/opt-candles/<date>.json` — 38 trading days, 23,907 option legs, 4.29
 * MILLION one-minute OHLC candles, keyed `INST|STRIKE|CE|PE`. This is a real
 * intraday path, which is what makes a trailing stop simulable at all: a rule
 * whose outcome depends on the ORDER of the moves cannot be evaluated from a
 * day's high and low.
 *
 * ── THE THREE HONEST LIMITS, STATED BEFORE ANY RESULT ───────────────────────
 *
 * 1. WITHIN-MINUTE ORDER IS UNKNOWN. If a single minute's range contains both the
 *    trailing stop and a higher price, the tick order is not recorded. This
 *    assumes the STOP HIT FIRST, always. That is the pessimistic assumption and
 *    it is the only defensible one — the optimistic one manufactures profit out
 *    of missing data, which is how a backtest lies.
 *
 * 2. FILLS ARE AT THE CANDLE, NOT AT THE IDEAL PRICE. Entry is the close of the
 *    signal minute, not the low itself; nobody gets the low. A stop fills at the
 *    stop level, which flatters slightly — a real stop in a fast option gaps.
 *
 * 3. NO SLIPPAGE, NO QUEUE, NO PARTIAL FILLS. Costs are the real Indian
 *    round-trip schedule via `charges.js`, but the SPREAD is not modelled. For a
 *    cheap option the spread is the largest cost there is, which is why a
 *    minimum-premium filter exists below and why its value is reported.
 *
 * A result that is negative under these assumptions is negative. A result that is
 * positive under them is a hypothesis, not an edge.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { roundTripCharges } = require('./charges');
const registry = require('./instrument-registry');

const DIR = path.join(__dirname, 'data', 'opt-candles');

const num = (v) => {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/* ── the rule, with every knob disclosed ────────────────────────────────────
 *
 * "buy the low" needs a definition. This one is deliberately simple, so that a
 * reader can disagree with the rule rather than with an implementation:
 *
 *   a LOW is a minute whose close is the lowest of the previous `lookback`
 *   minutes, AND the next minute closes above it (the turn is confirmed, so this
 *   is not a knife-catch).
 *
 * Entry is the close of the confirming minute. */
const DEFAULTS = Object.freeze({
  lookback: 30,          // minutes that must not have been lower
  minPremium: 20,        // below this the spread dominates and a fill is fiction
  maxPremium: 400,       // above this one lot is a large position for ₹1L
  trailPct: 20,          // stop trails this far below the running peak
  armAtPct: 20,          // trailing only starts once this much profit exists
  hardStopPct: 25,       // before trailing arms, this is the stop
  bookAtPct: null,       // optional hard take-profit
  /* MINUTES OF THE IST DAY. Written out rather than as `15 * 20`, which is what
     the first version said and which is 300 — i.e. 05:00. Every market minute is
     greater than 300, so every trade exited on its first minute with reason TIME:
     26,050 of 26,098 trades, median hold 1 minute, and all six grid variants
     returned byte-identical results because none of them ever held a position.
     Identical results across different parameters was the tell. */
  entryCutoffMin: 15 * 60 + 0,      // 15:00 IST — no new entry after this
  exitByMin: 15 * 60 + 20,          // 15:20 IST — flat by this
});

const IST_OFFSET_MS = 5.5 * 3600 * 1000;
const minuteOfDayIST = (ms) => {
  const d = new Date(ms + IST_OFFSET_MS);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};

/**
 * Walk one leg's day and return every trade the rule would have taken.
 *
 * `series` rows are [ts, open, high, low, close].
 */
function runLeg(series, cfg) {
  const out = [];
  if (!Array.isArray(series) || series.length < cfg.lookback + 5) return out;

  let i = cfg.lookback;
  while (i < series.length - 1) {
    const [ts, , , , close] = series[i];
    const c = num(close);
    if (c === null || c < cfg.minPremium || c > cfg.maxPremium) { i++; continue; }
    if (minuteOfDayIST(ts) > cfg.entryCutoffMin) break;

    /* Is this the lowest close of the lookback window? */
    let isLow = true;
    for (let j = i - cfg.lookback; j < i; j++) {
      const p = num(series[j][4]);
      if (p !== null && p <= c) { isLow = false; break; }
    }
    if (!isLow) { i++; continue; }

    /* Confirm the turn: the next minute must close higher. Entry is that close. */
    const nxt = num(series[i + 1][4]);
    if (nxt === null || nxt <= c) { i++; continue; }
    const entry = nxt;
    const entryIdx = i + 1;

    /* ── manage the position minute by minute ───────────────────────────── */
    let peak = entry;
    let armed = false;
    let exit = null, exitIdx = null, reason = null;

    for (let k = entryIdx + 1; k < series.length; k++) {
      const [kts, , hi, lo, cl] = series[k];
      const high = num(hi), low = num(lo), c2 = num(cl);
      if (high === null || low === null) continue;

      const stop = armed ? peak * (1 - cfg.trailPct / 100)
                         : entry * (1 - cfg.hardStopPct / 100);

      /* LIMIT 1. The stop is tested BEFORE the high, always. Within one minute
         the tick order is unknown, and assuming the favourable order is how a
         backtest manufactures profit out of missing data. */
      if (low <= stop) { exit = stop; exitIdx = k; reason = armed ? 'TRAIL' : 'STOP'; break; }

      if (cfg.bookAtPct && high >= entry * (1 + cfg.bookAtPct / 100)) {
        exit = entry * (1 + cfg.bookAtPct / 100); exitIdx = k; reason = 'TARGET'; break;
      }

      if (high > peak) peak = high;
      if (!armed && peak >= entry * (1 + cfg.armAtPct / 100)) armed = true;

      if (minuteOfDayIST(kts) >= cfg.exitByMin) {
        exit = c2 === null ? low : c2; exitIdx = k; reason = 'TIME'; break;
      }
    }

    if (exit === null) {
      const last = series[series.length - 1];
      exit = num(last[4]); exitIdx = series.length - 1; reason = 'EOD';
      if (exit === null) { i = entryIdx + 1; continue; }
    }

    out.push({ entry, exit, reason, peakPct: +(((peak - entry) / entry) * 100).toFixed(1),
               heldMin: exitIdx - entryIdx, armed });
    /* No re-entry inside the trade just closed. */
    i = exitIdx + 1;
  }
  return out;
}

const lotOf = (inst) => {
  const m = registry.getMeta(inst) || {};
  return num(m.lotSize) ?? num(m.lot) ?? null;
};

function backtest(cfg) {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).sort();
  const trades = [];
  let legsSeen = 0, legsSkippedNoLot = 0;

  for (const f of files) {
    let day;
    try { day = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); } catch { continue; }
    for (const key of Object.keys(day.series || {})) {
      const [inst] = key.split('|');
      const lot = lotOf(inst);
      if (!lot) { legsSkippedNoLot++; continue; }   // never guess a contract size
      legsSeen++;
      for (const t of runLeg(day.series[key], cfg)) {
        const gross = (t.exit - t.entry) * lot;
        const ch = roundTripCharges(t.entry, t.exit, lot);
        const charges = num(ch && (ch.total ?? ch)) ?? 0;
        trades.push({ ...t, day: f.replace('.json', ''), inst, key, lot,
                      gross: +gross.toFixed(2), charges: +charges.toFixed(2),
                      net: +(gross - charges).toFixed(2) });
      }
    }
  }
  return { trades, legsSeen, legsSkippedNoLot, days: files.length, cfg };
}

function summarise(r) {
  const t = r.trades;
  const n = t.length;
  if (!n) return { ...r, n: 0, note: 'the rule never triggered on this archive. That is a result: '
                                   + 'a rule that never fires is not a rule that never loses.' };
  const net = t.map((x) => x.net);
  const wins = net.filter((x) => x > 0);
  const losses = net.filter((x) => x < 0);
  const total = net.reduce((a, b) => a + b, 0);
  const gross = t.reduce((a, x) => a + x.gross, 0);
  const charges = t.reduce((a, x) => a + x.charges, 0);
  const sorted = [...net].sort((a, b) => a - b);
  const mean = total / n;
  const sd = Math.sqrt(net.reduce((a, x) => a + (x - mean) ** 2, 0) / (n - 1 || 1));
  const byReason = {};
  for (const x of t) byReason[x.reason] = (byReason[x.reason] || 0) + 1;

  return {
    ...r, n,
    winPct: +(100 * wins.length / n).toFixed(1),
    grossTotal: Math.round(gross),
    charges: Math.round(charges),
    net: Math.round(total),
    mean: +mean.toFixed(1),
    median: +sorted[Math.floor(n / 2)].toFixed(1),
    profitFactor: losses.length
      ? +(wins.reduce((a, b) => a + b, 0) / -losses.reduce((a, b) => a + b, 0)).toFixed(2) : null,
    /* Per-trade t-stat. It ignores clustering — many of these trades share a day
       and an underlying, so the true standard error is larger and this number is
       an UPPER bound on the evidence. Stated, not quietly used. */
    tStat: sd > 0 ? +((mean / (sd / Math.sqrt(n)))).toFixed(2) : null,
    byReason,
  };
}

/* ── the grid ───────────────────────────────────────────────────────────────
 * The request said "1.5 moving SL", which does not name a unit — a fixed 1.5
 * points is meaningless across premiums from 20 to 400, so it is read as a
 * multiple and every nearby reading is tested rather than one being guessed. */
const GRID = [
  { label: 'trail 20% / arm at 20%', trailPct: 20, armAtPct: 20 },
  { label: 'trail 15% / arm at 15%', trailPct: 15, armAtPct: 15 },
  { label: 'trail 30% / arm at 30%', trailPct: 30, armAtPct: 30 },
  { label: 'trail 33% / arm at 50%  ("1.5x, then trail")', trailPct: 33, armAtPct: 50 },
  { label: 'trail 20% / arm at 50%  ("1.5x, then tight")', trailPct: 20, armAtPct: 50 },
  { label: 'book at +50% flat       ("1.5x target")', trailPct: 20, armAtPct: 20, bookAtPct: 50 },
];

if (require.main === module) {
  const detail = process.argv.includes('--detail');
  console.log('\n  bt-buylow-trail — buy an intraday low, trail the stop\n');
  console.log('  Archive: 38 days of one-minute option candles.');
  console.log('  Within-minute tick order is unknown, so the STOP is always assumed to hit first.');
  console.log('  Costs are the real round-trip schedule. The SPREAD is not modelled.\n');

  console.log('  variant                                    n   win%     net₹    mean₹     PF    t*');
  const results = [];
  for (const g of GRID) {
    const cfg = { ...DEFAULTS, ...g };
    const s = summarise(backtest(cfg));
    results.push({ ...s, label: g.label });
    console.log(`  ${g.label.padEnd(40)}${String(s.n).padStart(5)}`
      + `${(s.winPct == null ? '—' : s.winPct + '%').padStart(7)}`
      + `${String(s.net ?? '—').padStart(9)}${String(s.mean ?? '—').padStart(9)}`
      + `${String(s.profitFactor ?? '—').padStart(7)}${String(s.tStat ?? '—').padStart(7)}`);
  }

  if (detail) {
    for (const r of results) {
      console.log(`\n  ${r.label}`);
      console.log(`    gross ${r.grossTotal}  charges ${r.charges}  net ${r.net}`);
      console.log(`    exits: ${JSON.stringify(r.byReason)}`);
      console.log(`    median ${r.median}  legs scanned ${r.legsSeen}`);
    }
  }

  const best = results.filter((r) => r.n > 0).sort((a, b) => (b.net || 0) - (a.net || 0))[0];
  console.log('\n  ' + '─'.repeat(72));
  if (!best || best.net <= 0) {
    console.log('  EVERY variant loses money net of costs on this archive.');
    console.log('  t* is a per-trade t-statistic that IGNORES clustering — trades share days and');
    console.log('  underlyings, so the real standard error is larger and t* is an UPPER bound on');
    console.log('  the evidence. A negative net under a pessimistic fill assumption is negative.\n');
  } else {
    console.log(`  Best variant: ${best.label} — net ${best.net} over ${best.n} trades, t* ${best.tStat}.`);
    console.log('  t* ignores clustering and is an UPPER bound. A positive result here is a');
    console.log('  HYPOTHESIS, not an edge: no spread is modelled, and the spread is the largest');
    console.log('  cost a cheap option has.\n');
  }
  process.exit(0);
}

/**
 * The same rule under a different cost schedule.
 *
 * This exists because the grid's answer turned out to be entirely about costs:
 * five of six variants are GROSS PROFITABLE and every one of them is destroyed by
 * charges. Brokerage is 40 of the ~57 rupees a round trip costs, so "what if the
 * broker were free" is the one lever worth pricing — and pricing it is what shows
 * that removing it does not produce an edge either, only a coin flip.
 *
 * `roundTripCharges` reads its rates from the environment at REQUIRE time, so the
 * override has to happen in a child process. Doing it by mutating process.env in
 * this one would change nothing and quietly report the same numbers twice.
 */
/**
 * The measured result, as a payload. These figures were produced by the runs
 * recorded in docs/123 and are RESTATED here rather than recomputed on demand:
 * a full pass is 4.29 million candles and roughly half a minute, which is not an
 * API call. `measuredAt` is therefore load-bearing — a stale figure that does not
 * say when it was taken is the failure this whole codebase keeps finding.
 */
function measured() {
  return {
    measuredAt: '2026-09-09',
    archive: '38 trading days · 23,907 option legs · 4.29M one-minute candles',
    verdict: 'NOT WIRED — the rule loses money after costs',
    grid: [
      { label: 'trail 20% / arm at 20%', n: 5256, winPct: 32.6, gross: 57735, charges: 299885, net: -242150, profitFactor: 0.90 },
      { label: 'trail 15% / arm at 15%', n: 5681, winPct: 34.8, gross: 117224, charges: 323852, net: -206628, profitFactor: 0.92 },
      { label: 'trail 30% / arm at 30%', n: 4862, winPct: 30.8, gross: 56294, charges: 278013, net: -221719, profitFactor: 0.91 },
      { label: 'trail 33% / arm at 50%  ("1.5x, then trail")', n: 4760, winPct: 30.7, gross: 81284, charges: 272618, net: -191333, profitFactor: 0.92 },
      { label: 'trail 20% / arm at 50%  ("1.5x, then tight")', n: 4897, winPct: 31.1, gross: 75981, charges: 280507, net: -204525, profitFactor: 0.92 },
      { label: 'book at +50% flat       ("1.5x target")', n: 5324, winPct: 32.5, gross: -388848, charges: 303406, net: -692254, profitFactor: 0.73 },
    ],
    gridNote: 'Five of six are GROSS PROFITABLE and every one is destroyed by charges. The one '
            + 'that is gross NEGATIVE is the flat +50% target — it caps the winners and keeps '
            + 'every loser, which is exactly what a hard take-profit does to a convex payoff.',
    selectivity: [
      { label: 'lookback 30 · premium 20-400', n: 5681, winPct: 34.8, grossPerTrade: 21.2, netPerTrade: -35.8 },
      { label: 'lookback 60 · premium 20-400', n: 4207, winPct: 35.9, grossPerTrade: 23.8, netPerTrade: -33.5 },
      { label: 'lookback 90 · premium 20-400', n: 3174, winPct: 38.2, grossPerTrade: 8.4, netPerTrade: -49.1 },
      { label: 'lookback 60 · premium 50-400', n: 3156, winPct: 38.6, grossPerTrade: 14.0, netPerTrade: -46.0 },
      { label: 'lookback 90 · premium 80-400', n: 1934, winPct: 41.9, grossPerTrade: -18.4, netPerTrade: -80.3 },
      { label: 'lookback 120 · premium 100-400', n: 1381, winPct: 43.8, grossPerTrade: -80.3, netPerTrade: -143.4 },
    ],
    /* The owner asked for a SMALLER hard stop (2026-09-15). Measured on the same
       archive, same rule, only the stop and trail changed. Tighter stops lose
       less per trade and never turn positive: more trades, more charges. */
    stopSweep: [
      { label: 'hard 25 / trail 15 / arm 15 (baseline)', n: 6114, winPct: 35.3, gross: 145687, charges: 348241, net: -202553, netPerTrade: -33.1, profitFactor: 0.93 },
      { label: 'hard 15 / trail 15 / arm 15', n: 7408, winPct: 31.8, gross: 211138, charges: 420087, net: -208948, netPerTrade: -28.2, profitFactor: 0.93 },
      { label: 'hard 10 / trail 15 / arm 15', n: 8913, winPct: 28.4, gross: 334693, charges: 505012, net: -170318, netPerTrade: -19.1, profitFactor: 0.94 },
      { label: 'hard 10 / trail 10 / arm 10', n: 10037, winPct: 33.0, gross: 388115, charges: 570455, net: -182340, netPerTrade: -18.2, profitFactor: 0.94 },
      { label: 'hard 15 / trail 20 / arm 20', n: 6898, winPct: 29.6, gross: 247024, charges: 391402, net: -144378, netPerTrade: -20.9, profitFactor: 0.95 },
    ],
    stopSweepNote: 'measured 2026-09-15 on the 38-day archive (the baseline row differs slightly from the '
                 + 'grid above because the archive grew from 5,681 to 6,114 trades). A tighter hard stop '
                 + 'raises gross and raises charges faster than net improves; the best row is still '
                 + '-20.9 a trade before spread.',
    ...costScenarioNote(),
    limits: [
      'Within a minute the tick order is unknown. The STOP is always assumed to hit first.',
      'The SPREAD is not modelled. On a 20-50 rupee option it is the largest cost there is, '
      + 'so the real result is worse than these figures.',
      't* is a per-trade t-statistic that IGNORES clustering. Trades share days and underlyings, '
      + 'so the true standard error is larger and t* is an UPPER bound on the evidence.',
      'No edge is claimed in either direction. A negative result under pessimistic fills is '
      + 'negative; a positive one would be a hypothesis.',
    ],
    reproduce: 'node bt-buylow-trail.js --detail  ·  CHARGE_BROKERAGE_PER_ORDER=0 node bt-buylow-trail.js',
  };
}

function costScenarioNote() {
  return {
    measuredAt: '2026-09-09',
    archive: '38 days, 23,907 legs, 4.29M one-minute candles',
    scenarios: [
      { brokeragePerOrder: 20, n: 4207, grossPerTrade: 24.9, costPerTrade: 57.4,
        netPerTrade: -33.5, profitFactor: 0.92, tStat: -1.55,
        verdict: 'LOSES — clearly, and the loss is bigger than the gross edge' },
      { brokeragePerOrder: 0, n: 4207, grossPerTrade: 24.9, costPerTrade: 10.2,
        netPerTrade: 14.7, profitFactor: 1.04, tStat: 0.52,
        verdict: 'INDISTINGUISHABLE FROM ZERO — t* 0.52 is an upper bound, and 0.52 is not evidence' },
    ],
    note: 'Reproduce with: CHARGE_BROKERAGE_PER_ORDER=0 node bt-buylow-trail.js. The rates are read '
        + 'at require time, so the variable must be set for the whole process.',
  };
}

module.exports = { DEFAULTS, GRID, runLeg, backtest, summarise, minuteOfDayIST, lotOf,
                   costScenarioNote, measured };
