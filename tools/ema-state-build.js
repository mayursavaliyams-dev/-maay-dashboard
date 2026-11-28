#!/usr/bin/env node
'use strict';
// MASTER-PROMPT STEP 3b part 1 builder (T299): data/oneside-store/bars1m (held, CLOSED official 1-min bars)
// -> 3/5/15-min CLOSED candles -> oneside/ema-state.buildState -> data/ema-state/<day>.json.
// The state for <day> uses ONLY sessions strictly before <day> (so it can be loaded at 09:00 with no warm-up fetch).
// Offline: 0 Dhan, 0 AI, no server change. Incomplete buckets (e.g. a day ending 15:14) are dropped, never invented.
//
//   node tools/ema-state-build.js --day 2026-11-27 [--sessions 5] [--dry-run]
const path = require('path');
const fs = require('fs');
const { Store, istMinute, OPEN_MIN, MIN } = require('../oneside/store');
const ES = require('../oneside/ema-state');

const ROOT = path.resolve(__dirname, '..');
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

// 1-min bars of ONE day (oldest first) -> tf-min candles. Only buckets holding all tf minutes are kept (closed + complete).
function aggregate(bars1m, tf) {
  const buckets = new Map();
  for (const b of bars1m || []) {
    if (!b || !isNum(b.t) || ![b.o, b.h, b.l, b.c].every(isNum)) continue;
    const m = istMinute(b.t) - OPEN_MIN;
    if (m < 0) continue;
    const k = Math.floor(m / tf);
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k).push(b);
  }
  const out = [];
  for (const k of [...buckets.keys()].sort((a, b) => a - b)) {
    const xs = buckets.get(k).sort((a, b) => a.t - b.t);
    if (xs.length !== tf || xs[tf - 1].t - xs[0].t !== (tf - 1) * MIN) continue; // incomplete -> drop
    const v = xs.every((x) => isNum(x.v)) ? xs.reduce((s, x) => s + x.v, 0) : null;
    out.push({ t: xs[0].t, o: xs[0].o, h: Math.max(...xs.map((x) => x.h)), l: Math.min(...xs.map((x) => x.l)), c: xs[tf - 1].c, v });
  }
  return out;
}

function listSymbols(store) {
  const d = path.join(store.root, 'bars1m');
  try { return fs.readdirSync(d).filter((s) => /^[A-Z0-9&_-]+$/.test(s)).sort(); } catch (_) { return []; }
}

function buildFromStore(store, day, { sessions = 5, symbols } = {}) {
  const bySymbol = {};
  const skipped = [];
  for (const sym of symbols || listSymbols(store)) {
    const days = store.priorSessions(sym, day, sessions);
    if (!days.length) { skipped.push(sym); continue; }
    bySymbol[sym] = {};
    for (const tf of ES.TFS) bySymbol[sym][tf] = days.flatMap((bars) => aggregate(bars, tf));
  }
  const state = ES.buildState(day, bySymbol);
  state.sessions = sessions;
  state.skipped = skipped;
  return state;
}

function main(argv) {
  const arg = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
  const day = arg('--day');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day || '')) { console.error('usage: --day YYYY-MM-DD [--sessions N] [--dry-run]'); return 2; }
  const sessions = Number(arg('--sessions', 5));
  if (!Number.isInteger(sessions) || sessions < 1 || sessions > 60) { console.error('--sessions must be 1..60'); return 2; }
  const store = new Store(path.join(ROOT, 'data', 'oneside-store'));
  const state = buildFromStore(store, day, { sessions });
  const n = Object.keys(state.symbols).length;
  const nulls = Object.values(state.symbols).filter((s) => ES.TFS.some((tf) => !s[tf])).length;
  console.log(`ema-state ${day}: symbols ${n}, with a null timeframe ${nulls}, skipped (no prior session) ${state.skipped.length}`);
  if (argv.includes('--dry-run')) return 0;
  console.log('wrote', ES.save(ROOT, state));
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { aggregate, buildFromStore, listSymbols, main };
