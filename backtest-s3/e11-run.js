#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/e11-run.js — E11 ablation runner (pre-registered backtest-s3/STRATEGY-S3-E11.md, FROZEN).
 * S3 backtest only: held data/oneside-store, 0 Dhan, 0 AI, no live change. Kit + oneside/scanner used read-only.
 *
 *   node backtest-s3/e11-run.js --day YYYY-MM-DD   replay one day (B1 STARTING / B2 RUNNING events + outcomes)
 *                                                  -> data-s3/e11/events-<day>.json (checkpoint: skipped if present)
 *   node backtest-s3/e11-run.js --report --days d1,d2   C-a table (base vs RVOL>=1.5) -> reports/s3/E11-result.json
 *
 * Outcome (section 1): +0.5 ATR before -0.5 ATR (side-adjusted) from the event bar close, later bars same day.
 * Neither touched by the day end = UNRESOLVED: counted and shown, excluded from precision (stated in section 6).
 * ATR = Wilder-14 on 15 prior daily {h,l,c} built from the store's own 1-min sessions (section 6 substitute).
 */
const fs = require('fs');
const path = require('path');
const K = require('../vendor/oneside-kit');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'data-s3', 'e11');

/** one daily {h,l,c} row from a 1-min session (null when empty) */
function dailyFrom1m(bars) {
  if (!Array.isArray(bars) || !bars.length) return null;
  let h = -Infinity, l = Infinity;
  for (const b of bars) { if (b.h > h) h = b.h; if (b.l < l) l = b.l; }
  return { h, l, c: bars[bars.length - 1].c };
}

/** first touch of entry +/- 0.5 ATR after index i (exclusive). 1 = target first, 0 = stop first, null = neither.
 *  A bar touching both counts as stop (conservative). */
function firstTouch(bars, i, dir, atr) {
  if (!(atr > 0) || !(dir === 1 || dir === -1) || !bars[i]) return null;
  const entry = bars[i].c, up = entry + 0.5 * atr, dn = entry - 0.5 * atr;
  for (let j = i + 1; j < bars.length; j++) {
    const b = bars[j];
    const hitUp = b.h >= up, hitDn = b.l <= dn;
    if (dir === 1) { if (hitDn) return 0; if (hitUp) return 1; } else { if (hitUp) return 0; if (hitDn) return 1; }
  }
  return null;
}

/** precision row: k/n with Wilson 95 %; cells n < 30 shown as "-" by the renderer */
function precisionRow(outcomes) {
  const xs = outcomes.filter((o) => o === 0 || o === 1);
  const k = xs.reduce((a, b) => a + b, 0), n = xs.length;
  const w = n ? K.stats.wilson(k, n) : null;
  return { n, k, unresolved: outcomes.length - n, precision: n ? k / n : null, ci: w };
}

/** same-count random baseline: for each event pick a random stock (seeded) at the same bar time, same dir. */
function randomBaseline(events, barsBySym, atrBy, draws = 1000, seed = 42) {
  const rnd = K.stats.rng(seed);
  const syms = Object.keys(barsBySym).filter((s) => atrBy[s] > 0).sort();
  const idx = {};
  for (const s of syms) { idx[s] = new Map(); barsBySym[s].forEach((b, i) => idx[s].set(b.t, i)); }
  const sims = [];
  for (let d = 0; d < draws; d++) {
    const out = [];
    for (const e of events) {
      const s = syms[Math.floor(rnd() * syms.length)];
      const i = s ? idx[s].get(e.t) : undefined;
      out.push(i === undefined ? null : firstTouch(barsBySym[s], i, e.dir, atrBy[s]));
    }
    sims.push(precisionRow(out).precision);
  }
  const ok = sims.filter((x) => x !== null).sort((a, b) => a - b);
  return { draws, p95: ok.length ? ok[Math.min(ok.length - 1, Math.floor(0.95 * ok.length))] : null, mean: ok.length ? ok.reduce((a, b) => a + b, 0) / ok.length : null };
}

/** keep rule (section 5): CI low > base precision AND n >= 100 AND precision > random p95 */
function keepVerdict(base, withCheck, rand) {
  if (!withCheck || withCheck.n < 100 || !withCheck.ci || base.precision === null) return 'NOT KEPT';
  if (!(withCheck.ci.lo > base.precision)) return 'NOT KEPT';
  if (rand && rand.p95 !== null && !(withCheck.precision > rand.p95)) return 'NOT KEPT';
  return 'PROMISING, INSUFFICIENT SPAN';
}

function replayOne(day) {
  const SC = require('../oneside/scanner');
  const { Store } = require('../oneside/store');
  const store = new Store(path.join(ROOT, 'data', 'oneside-store'));
  const syms = fs.readdirSync(path.join(ROOT, 'data', 'oneside-store', 'bars1m')).filter((s) => s !== 'NIFTY').sort();
  const ctxBy = {}, barsBySym = {}, atrBy = {};
  for (const s of syms) {
    const bars = store.readDay(s, day);
    if (!bars) continue;
    const prior = store.priorSessions(s, day, 20);
    const daily15 = prior.slice(-15).map(dailyFrom1m).filter(Boolean);
    ctxBy[s] = SC.buildCtx({ priorSessions: prior, daily15, sector: null });
    barsBySym[s] = bars.filter((b) => K.istHHMM(b.t) >= 915).sort((a, b) => a.t - b.t);
    atrBy[s] = ctxBy[s].atr;
  }
  const { events } = SC.replayDay(day, ctxBy, barsBySym);
  const rows = [];
  for (const e of events) {
    if (e.state !== 'STARTING' && e.state !== 'RUNNING') continue;
    const bars = barsBySym[e.symbol];
    const i = bars.findIndex((b) => b.t === e.confirmedAtTime);
    rows.push({ day, symbol: e.symbol, state: e.state, dir: e.dir, t: e.confirmedAtTime, relVolume: e.relVolume ?? null,
      outcome: i < 0 ? null : firstTouch(bars, i, e.dir, atrBy[e.symbol]) });
  }
  return { day, kitVersion: K.VERSION, stocks: Object.keys(ctxBy).length, atrMissing: syms.filter((s) => ctxBy[s] && ctxBy[s].atr == null).length, rows };
}

function main() {
  const a = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
  const day = a('--day');
  if (day) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error('bad --day');
    const f = path.join(OUT, `events-${day}.json`);
    if (fs.existsSync(f)) { console.log(`checkpoint: ${f} exists, skipped`); return; }
    const t0 = Date.now();
    const r = replayOne(day);
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(f, JSON.stringify(r));
    console.log(`${day}: ${r.rows.length} base events, ${r.stocks} stocks, ${Math.round((Date.now() - t0) / 1000)} s -> ${f}`);
    return;
  }
  console.log('usage: --day YYYY-MM-DD  (report step: next run)');
}

if (require.main === module) main();
module.exports = { dailyFrom1m, firstTouch, precisionRow, randomBaseline, keepVerdict };
