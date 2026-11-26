#!/usr/bin/env node
'use strict';
// MASTER-PROMPT STEP 3b part 4 (T299): evening EMA stage report, OFFLINE replay of one held session.
// State = ema-state built from sessions strictly BEFORE <day> (same as the 09:00 load). Then every CLOSED,
// COMPLETE 3/5/15-min candle of <day> is checked against the trigger computed BEFORE that candle:
//   CONFIRMED = close beyond the trigger (oneside/ema-state.confirmed), CROSS = EMA9/21 actually crossed.
// VERIFIED / REJECTED need the 1-call REST verify of the live queue -> written as NOT_COMPUTED, never guessed.
// INFO_ONLY: 0 Dhan, 0 AI, no order, no strategy change.
//
//   node tools/ema-stage-report.js --day 2026-11-26 [--sessions 5] [--dry-run]
const path = require('path');
const fs = require('fs');
const { Store } = require('../oneside/store');
const ES = require('../oneside/ema-state');
const { aggregate, buildFromStore, listSymbols } = require('./ema-state-build');

const ROOT = path.resolve(__dirname, '..');

function stageReport(store, day, { sessions = 5, symbols } = {}) {
  const syms = symbols || listSymbols(store);
  const state = buildFromStore(store, day, { sessions, symbols: syms });
  const byTf = {};
  for (const tf of ES.TFS) byTf[tf] = { candles: 0, confirmedUp: 0, confirmedDown: 0, crossUp: 0, crossDown: 0, noState: 0 };
  const events = [];
  for (const sym of syms) {
    const bars = store.readDay(sym, day) || [];
    for (const tf of ES.TFS) {
      const s = state.symbols[sym] && state.symbols[sym][tf];
      const candles = aggregate(bars, tf);
      if (!s) { if (candles.length) byTf[tf].noState++; continue; }
      const tr = new ES.EmaTracker(s);
      for (const k of candles) {
        const before = tr.trigger;
        const conf = ES.confirmed(before, k.c);
        const r = tr.onClosedBar(k);
        if (r.ignored) continue;
        byTf[tf].candles++;
        if (conf) byTf[tf][conf.side === 'UP' ? 'confirmedUp' : 'confirmedDown']++;
        if (r.cross) byTf[tf][r.cross === 'UP' ? 'crossUp' : 'crossDown']++;
        if (conf || r.cross) {
          events.push({ symbol: sym, tf, t: k.t, close: k.c, stage: conf ? 'CONFIRMED' : null, side: conf ? conf.side : r.cross,
            cross: r.cross, trigger: before && Number.isFinite(before.price) ? before.price : null, verify: 'NOT_COMPUTED' });
        }
      }
    }
  }
  events.sort((a, b) => a.t - b.t || a.symbol.localeCompare(b.symbol) || a.tf - b.tf);
  return { version: 1, day, kind: 'ema-stage-report', infoOnly: true, sessions, symbols: syms.length,
    skipped: state.skipped.length, verified: 'NOT_COMPUTED (needs live 1-call REST verify queue)', byTf, events };
}

function save(root, rep) {
  const p = path.join(root, 'data', 'ema-stage', `${rep.day}.json`);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p + '.tmp', JSON.stringify(rep));
  fs.renameSync(p + '.tmp', p);
  return p;
}

function main(argv) {
  const arg = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
  const day = arg('--day');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day || '')) { console.error('usage: --day YYYY-MM-DD [--sessions N] [--dry-run]'); return 2; }
  const sessions = Number(arg('--sessions', 5));
  if (!Number.isInteger(sessions) || sessions < 1 || sessions > 60) { console.error('--sessions must be 1..60'); return 2; }
  const rep = stageReport(new Store(path.join(ROOT, 'data', 'oneside-store')), day, { sessions });
  for (const tf of ES.TFS) {
    const b = rep.byTf[tf];
    console.log(`${day} ${tf}m: candles ${b.candles}, CONFIRMED up ${b.confirmedUp} down ${b.confirmedDown}, cross up ${b.crossUp} down ${b.crossDown}, no state ${b.noState}`);
  }
  console.log(`symbols ${rep.symbols}, skipped ${rep.skipped}, events ${rep.events.length}, VERIFIED NOT_COMPUTED`);
  if (argv.includes('--dry-run')) return 0;
  console.log('wrote', save(ROOT, rep));
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { stageReport, save, main };
