#!/usr/bin/env node
'use strict';
/**
 * tools/edge-tracker.js — MVP-2 paper tracker CLI (held data only, 0 broker / AI calls, INFO_ONLY).
 *
 *   node tools/edge-tracker.js build --day YYYY-MM-DD        live signals of the day → data/edge-tracker/<day>.json
 *   node tools/edge-tracker.js summary                       StrategyRow[] from the saved days (what /api/edge/strategies serves)
 *   node tools/edge-tracker.js replay --day YYYY-MM-DD       ONE-SIDE / LATE signals re-made by oneside/scanner.replayDay
 *                                                            → data/edge-tracker-replay/<day>.json (NOT live; never read by
 *                                                            the API; a check that the tracker works on a real day)
 */
const path = require('path');
const T = require('../oneside/tracker');
const ROOT = path.join(__dirname, '..');
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const D = (n) => path.join(ROOT, 'data', n);
const P = { configFile: path.join(ROOT, 'config', 'strategies.json'), contDir: D('continuous'), early915Dir: D('early915'), combosDir: D('combos'),
  storeRoot: D('oneside-store'), outDir: D('edge-tracker') };

const cmd = process.argv[2];
const day = arg('--day');
if ((cmd === 'build' || cmd === 'replay') && !/^\d{4}-\d{2}-\d{2}$/.test(String(day))) { console.error('--day YYYY-MM-DD required'); process.exit(2); }

function brief(o) {
  const s = {};
  for (const [k, v] of Object.entries(o.strategies)) {
    const pn = v.trades.map((t) => t.pnlPct), op = v.trades.map((t) => t.option).filter(Boolean);
    s[k] = { signals: v.signals, trades: v.trades.length, missing: v.missing.length, win: pn.length ? +(100 * pn.filter((x) => x > 0).length / pn.length).toFixed(1) : null,
      avgPct: pn.length ? +(pn.reduce((a, b) => a + b, 0) / pn.length).toFixed(3) : null, optionN: op.length };
  }
  return s;
}

if (cmd === 'build') {
  const o = T.buildDay(day, P); T.saveDay(P, o);
  console.log(JSON.stringify({ ok: true, day, file: `data/edge-tracker/${day}.json`, strategies: brief(o) }, null, 1));
} else if (cmd === 'summary') {
  console.log(JSON.stringify(T.summary(P), null, 1));
} else if (cmd === 'replay') {
  const K = require('../vendor/oneside-kit');
  const SC = require('../oneside/scanner');
  const { Store } = require('../oneside/store');
  const sw = require('../safe-write');
  const store = new Store(P.storeRoot);
  const lv = sw.readJsonSync(path.join(P.early915Dir, `levels-${day}.json`), { fallback: null });
  if (!lv || !lv.rows) { console.error(`no early915 levels for ${day}`); process.exit(1); }
  const ctxBy = {}, bars = {};
  for (const s of Object.keys(lv.rows)) { ctxBy[s] = SC.buildCtx({ priorSessions: store.priorSessions(s, day, 20), daily15: lv.rows[s].daily15 || null, sector: null }); bars[s] = store.readDay(s, day) || []; }
  const ev = SC.replayDay(day, ctxBy, bars).events.filter((e) => e.lane && !e.suppressed && (e.state === 'STARTING' || e.state === 'RUNNING'));
  const signals = {};
  for (const e of ev) (signals[e.lane] = signals[e.lane] || []).push({ symbol: e.symbol, dir: e.dir, closeT: e.closeT });
  const cfg = T.loadConfig(P.configFile);
  cfg.strategies = cfg.strategies.filter((s) => s.signal.source === 'oneside-ledger').map((s) => ({ ...s, signal: { source: 'list' } }));
  const o = T.buildDay(day, { ...P, signals: { 'ONE-SIDE': signals['ONE-SIDE'] || [], 'LATE ONE-SIDE': signals['LATE ONE-SIDE'] || [] }, outDir: D('edge-tracker-replay') }, cfg);
  o.source = 'REPLAY (not live)'; o.kitVersion = K.VERSION;
  T.saveDay({ outDir: D('edge-tracker-replay') }, o);
  const one = T.perf([o], 'ONE-SIDE'), late = T.perf([o], 'LATE ONE-SIDE');
  console.log(JSON.stringify({ ok: true, day, source: o.source, file: `data/edge-tracker-replay/${day}.json`, strategies: brief(o), perf: { 'ONE-SIDE': one, 'LATE ONE-SIDE': late } }, null, 1));
} else { console.error('usage: build --day D | summary | replay --day D'); process.exit(2); }
