#!/usr/bin/env node
'use strict';
/* E10 random baseline (STRATEGY-S3-E10 sections 14/16). Same count, same bar time, same dir as each V0/V1 event, random
   F&O stock (index folders excluded), outcome = e11 firstTouch +/-0.5 ATR, ATR = scanner buildCtx on 15 prior daily rows
   from the 20 prior 1m sessions (same as e10-run underlyingOutcome). 1000 draws. Pooled across days: per draw the target /
   stop counts of every day are summed, then precision per draw -> mean and p95. Per-day rng seed = 42 + yyyymmdd
   (section 16; makes each day an independent resumable checkpoint). Held data only, 0 Dhan, 0 AI.
     node backtest-s3/e10-baseline.js day <YYYY-MM-DD>          -> data-s3/e10/base-<v>-<day>.json (skipped if present)
     node backtest-s3/e10-baseline.js window <learn|oos> [n]     run up to n missing days of that window (default all)
     node backtest-s3/e10-baseline.js report <learn|oos> <V0|V1> pooled mean / p95 */
const fs = require('fs');
const path = require('path');
const K = require('../vendor/oneside-kit');
const { sessionBars, stockDays, WARM, INDICES } = require('./e10-run');
// same as e10-run readDay (not exported there; e10-run left unchanged)
function readDay(store, sym, day) { return sessionBars(JSON.parse(fs.readFileSync(path.join(store, sym, day + '.json'), 'utf8'))); }
const { dailyFrom1m, firstTouch } = require('./e11-run');
const { WINDOWS } = require('./e10-agg');

const ROOT = path.join(__dirname, '..');
const STORE = path.join(ROOT, 'data-s3', 'e13-store-v2', 'bars1m');
const OUT = path.join(ROOT, 'data-s3', 'e10');
const DRAWS = 1000;

function daySeed(day) { return 42 + Number(day.replace(/-/g, '')); }

/* per-draw target/stop counts for one day's events. barsBySym/atrBy as in e11 randomBaseline. */
function drawCounts(events, barsBySym, atrBy, seed, draws = DRAWS) {
  const rnd = K.stats.rng(seed);
  const syms = Object.keys(barsBySym).filter((s) => atrBy[s] > 0).sort();
  const idx = {};
  for (const s of syms) { idx[s] = new Map(); barsBySym[s].forEach((b, i) => idx[s].set(b.t, i)); }
  const tgt = new Array(draws).fill(0), stp = new Array(draws).fill(0);
  for (let d = 0; d < draws; d++) {
    for (const e of events) {
      const s = syms[Math.floor(rnd() * syms.length)];
      const i = s ? idx[s].get(e.t) : undefined;
      const o = i === undefined ? null : firstTouch(barsBySym[s], i, e.dir, atrBy[s]);
      if (o === 1) tgt[d]++; else if (o === 0) stp[d]++;
    }
  }
  return { tgt, stp };
}

function pooled(dayCounts) {
  if (!dayCounts.length) return { days: 0, draws: 0, mean: null, p95: null };
  const draws = dayCounts[0].tgt.length;
  const prec = [];
  for (let d = 0; d < draws; d++) {
    let t = 0, s = 0;
    for (const c of dayCounts) { t += c.tgt[d]; s += c.stp[d]; }
    if (t + s > 0) prec.push(t / (t + s));
  }
  prec.sort((a, b) => a - b);
  return { days: dayCounts.length, draws, mean: prec.length ? prec.reduce((a, b) => a + b, 0) / prec.length : null,
    p95: prec.length ? prec[Math.min(prec.length - 1, Math.floor(0.95 * prec.length))] : null };
}

function loadUniverse(day, store = STORE) {
  const SC = require('../oneside/scanner');
  const barsBySym = {}, atrBy = {};
  for (const sym of fs.readdirSync(store).filter((s) => !INDICES.has(s)).sort()) {
    let ds;
    try { ds = stockDays(store, sym); } catch { continue; }
    const k = ds.indexOf(day);
    if (k < WARM) continue;
    const prior = ds.slice(k - WARM, k).map((d) => readDay(store, sym, d));
    const ctx = SC.buildCtx({ priorSessions: prior, daily15: prior.slice(-15).map(dailyFrom1m).filter(Boolean), sector: null });
    barsBySym[sym] = readDay(store, sym, day);
    atrBy[sym] = ctx.atr;
  }
  return { barsBySym, atrBy };
}

function runDay(day, outDir = OUT, store = STORE) {
  const todo = ['V0', 'V1'].filter((v) => fs.existsSync(path.join(outDir, `out-${v.toLowerCase()}-${day}.json`)) &&
    !fs.existsSync(path.join(outDir, `base-${v.toLowerCase()}-${day}.json`)));
  if (!todo.length) return 0;
  const { barsBySym, atrBy } = loadUniverse(day, store);
  for (const v of todo) {
    const rows = JSON.parse(fs.readFileSync(path.join(outDir, `out-${v.toLowerCase()}-${day}.json`), 'utf8')).rows;
    const c = drawCounts(rows.map((r) => ({ t: r.t, dir: r.dir })), barsBySym, atrBy, daySeed(day));
    fs.writeFileSync(path.join(outDir, `base-${v.toLowerCase()}-${day}.json`),
      JSON.stringify({ day, variant: v, events: rows.length, seed: daySeed(day), draws: DRAWS, ...c }));
  }
  return todo.length;
}

function windowDays(win, outDir = OUT) {
  const [a, b] = WINDOWS[win];
  return [...new Set(fs.readdirSync(outDir).filter((f) => /^out-v[01]-\d{4}-\d{2}-\d{2}\.json$/.test(f))
    .map((f) => f.slice(7, 17)))].filter((d) => d >= a && d <= b).sort();
}

function report(win, v, outDir = OUT) {
  const days = windowDays(win, outDir);
  const have = days.map((d) => path.join(outDir, `base-${v.toLowerCase()}-${d}.json`)).filter((f) => fs.existsSync(f))
    .map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
  return { window: win, variant: v, daysInWindow: days.length, ...pooled(have) };
}

function main() {
  const [cmd, a, b] = process.argv.slice(2);
  if (cmd === 'day') console.log(a, runDay(a));
  else if (cmd === 'window' && WINDOWS[a]) {
    let n = b ? Number(b) : Infinity;
    for (const d of windowDays(a)) { if (n <= 0) break; const w = runDay(d); if (w) { n--; console.log(d, w); } }
  } else if (cmd === 'report' && WINDOWS[a]) console.log(JSON.stringify(report(a, (b || 'V0').toUpperCase())));
  else console.log('usage: day <d> | window <learn|oos> [n] | report <learn|oos> <V0|V1>');
}
if (require.main === module) main();
module.exports = { drawCounts, pooled, daySeed, runDay, report, windowDays };
