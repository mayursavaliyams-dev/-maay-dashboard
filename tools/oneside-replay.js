#!/usr/bin/env node
'use strict';
/**
 * tools/oneside-replay.js — replay one recorded day through the live ONE-SIDE scanner path, TWICE, and compare.
 *
 *   node tools/oneside-replay.js --day YYYY-MM-DD
 *
 * Inputs (held data only, 0 broker calls): data/oneside-store bars1m (the day + prior REGULAR sessions),
 * data/early915/levels-<day>.json (daily15 for ATR). Uses oneside/scanner.replayDay — the same bar-by-bar path
 * as the live mount. Writes data/continuous/replay-<day>.json. INFO_ONLY.
 */
const fs = require('fs');
const path = require('path');
const K = require('../vendor/oneside-kit');
const SC = require('../oneside/scanner');
const { Store } = require('../oneside/store');

const ROOT = path.join(__dirname, '..');
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };

/** same counts as OneSideScanner.sectors() (RUNNING up / down, total per sector) for the replayed end-of-day rows */
function sectorsOf(rows) {
  const m = new Map();
  for (const r of rows) { if (!r || !r.sector) continue; const x = m.get(r.sector) || { sector: r.sector, runningUp: 0, runningDown: 0, total: 0 }; x.total++; if (r.state === 'RUNNING') { if (r.dir > 0) x.runningUp++; else if (r.dir < 0) x.runningDown++; } m.set(r.sector, x); }
  return [...m.values()].sort((a, b) => (b.runningUp + b.runningDown) - (a.runningUp + a.runningDown) || (a.sector < b.sector ? -1 : 1));
}

function run(day) {
  const store = new Store(path.join(ROOT, 'data', 'oneside-store'));
  const lv = require('../safe-write').readJsonSync(path.join(ROOT, 'data', 'early915', `levels-${day}.json`), { fallback: null });
  if (!lv || !lv.rows) throw new Error(`no early915 levels for ${day}`);
  const syms = Object.keys(lv.rows).sort();
  const ctxBy = {}, bars = {};
  for (const s of syms) {
    ctxBy[s] = SC.buildCtx({ priorSessions: store.priorSessions(s, day, 20), daily15: lv.rows[s].daily15 || null, sector: require('../oneside/sector').sectorOf(s) });
    bars[s] = store.readDay(s, day) || [];
  }
  const t0 = Date.now();
  const a = SC.replayDay(day, ctxBy, bars);
  const ms = Date.now() - t0;
  const b = SC.replayDay(day, ctxBy, bars);
  const ev = a.events;
  const cnt = (st) => ev.filter((e) => e.state === st).length;
  const lanes = {};
  for (const e of ev) if (e.lane) lanes[e.lane] = (lanes[e.lane] || 0) + 1;
  const top = a.rows.filter((r) => typeof r.score === 'number').sort((x, y) => (y.moveATR || 0) - (x.moveATR || 0)).slice(0, 10)
    .map((r) => ({ symbol: r.symbol, state: r.state, score: r.score, side: r.dir > 0 ? '+' : r.dir < 0 ? '−' : '±', moveATR: r.moveATR, relVolume: r.relVolume, runningMin: r.runningSinceMin }));
  const out = {
    day, kitVersion: K.VERSION, stocks: syms.length, withBars: syms.filter((s) => bars[s].length).length,
    dataGap: a.rows.filter((r) => r.state === 'DATA_GAP').length, identicalTwice: JSON.stringify(a) === JSON.stringify(b), replayMs: ms,
    events: { STARTING: cnt('STARTING'), RUNNING: cnt('RUNNING'), TIRING: cnt('TIRING'), ENDED: cnt('ENDED') },
    phoneAlerts: lanes, suppressedByCooldown: ev.filter((e) => e.suppressed).length,
    alerts: ev.filter((e) => e.lane).map((e) => ({ symbol: e.symbol, state: e.state, lane: e.lane, close: K.istHHMM(e.closeT), score: e.score, relVolume: e.relVolume ? Math.round(e.relVolume * 100) / 100 : null })),
    top10: top,
  };
  fs.mkdirSync(path.join(ROOT, 'data', 'continuous'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'data', 'continuous', `replay-${day}.json`), JSON.stringify({ ...out, rows: a.rows, sectors: sectorsOf(a.rows) }, null, 1));
  return out;
}

if (require.main === module) {
  const day = arg('--day');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day))) { console.error('usage: oneside-replay.js --day YYYY-MM-DD'); process.exit(2); }
  try { console.log(JSON.stringify(run(day), null, 1)); } catch (e) { console.error('[oneside-replay]', e.message); process.exit(1); }
}
module.exports = { run };
