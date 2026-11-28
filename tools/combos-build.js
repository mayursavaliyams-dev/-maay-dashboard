#!/usr/bin/env node
'use strict';
// MASTER-PROMPT STEP 4 "Combos" writer, OFFLINE part (T299): held data/oneside-store 1-min bars of <day>
// -> K.inPlayTop (RVOL5 top-20 at 09:20, 14 prior sessions) + K.c1Signal per in-play stock (NIFTY first-candle
// context) -> data/combos/<day>.jsonl (INFO_ONLY). C3 needs a live options confirm that the store does not hold,
// so it is written as one explicit NOT_COMPUTED line, never guessed. 0 Dhan, 0 AI, no server change.
//
//   node tools/combos-build.js --day 2026-11-26 [--dry-run]
const path = require('path');
const fs = require('fs');
const { Store } = require('../oneside/store');
const K = require('../vendor/oneside-kit/lib/combos');
const { listSymbols } = require('./ema-state-build');

const ROOT = path.resolve(__dirname, '..');
const INDEX = 'NIFTY';

function niftyFirstDir(bars) {
  const first = (bars || []).slice(0, 5);
  if (first.length < 5) return null;
  const d = first[4].c - first[0].o;
  return d > 0 ? 1 : d < 0 ? -1 : 0;
}

function buildCombos(store, day, { symbols } = {}) {
  const syms = (symbols || listSymbols(store)).filter((s) => s !== INDEX);
  const universe = [];
  for (const symbol of syms) {
    const todayBars = store.readDay(symbol, day);
    if (!Array.isArray(todayBars) || !todayBars.length) continue;
    universe.push({ symbol, todayBars, priorSessions: store.priorSessions(symbol, day, 14) });
  }
  const nDir = niftyFirstDir(store.readDay(INDEX, day));
  const top = K.inPlayTop(universe);
  const rows = [{ type: 'inPlayTop', day, at: '09:20', niftyFirstDir: nDir, universe: universe.length, top }];
  for (const x of top) {
    const u = universe.find((v) => v.symbol === x.symbol);
    const sig = K.c1Signal(u.todayBars, nDir);
    rows.push({ type: 'C1', day, symbol: x.symbol, rvol5: x.rvol5, result: sig || { none: 'NO_BREAK_BY_1100' } });
  }
  rows.push({ type: 'C3', day, status: 'NOT_COMPUTED', reason: 'needs live options confirm (not in held store)' });
  return rows;
}

function save(root, day, rows) {
  const dir = path.join(root, 'data', 'combos');
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, `${day}.jsonl`);
  fs.writeFileSync(f, rows.map((r) => JSON.stringify({ ...r, infoOnly: true })).join('\n') + '\n');
  return f;
}

function main(argv) {
  const i = argv.indexOf('--day');
  const day = i >= 0 ? argv[i + 1] : null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day || '')) { console.error('usage: --day YYYY-MM-DD [--dry-run]'); return 2; }
  const rows = buildCombos(new Store(path.join(ROOT, 'data', 'oneside-store')), day);
  const c1 = rows.filter((r) => r.type === 'C1');
  console.log(`combos ${day}: universe ${rows[0].universe}, inPlay ${rows[0].top.length}, C1 fired ${c1.filter((r) => r.result.dir).length}, niftyFirstDir ${rows[0].niftyFirstDir}`);
  if (argv.includes('--dry-run')) return 0;
  console.log('wrote', save(ROOT, day, rows));
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { buildCombos, niftyFirstDir, save, main };
