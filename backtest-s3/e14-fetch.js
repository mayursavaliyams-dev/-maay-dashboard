#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/e14-fetch.js — E14 (EARLY 9:15) data fetch, STRATEGY-S3-E14.md §3. Read-only market data, no orders.
 * All calls go through backtest-s3/dhan-s3.js (16:00–08:00 IST, counted, S3 night budget). Resume-safe: one gz file per
 * (symbol, window); an existing file (even with 0 bars) is never asked again; a failed request writes nothing.
 *
 *   node backtest-s3/e14-fetch.js m1  [--from 2026-04-20] [--to 2026-11-23] [--stop-at 07:45] [--only SYM]   1-min stocks
 *   node backtest-s3/e14-fetch.js fut [--from 2026-09-01] [--to 2026-11-24] [--stop-at 07:45]                  5-min futures + OI
 *   node backtest-s3/e14-fetch.js idx [--from 2025-10-13] [--to 2026-11-23]                                   1-min NIFTY + BANKNIFTY (IDX_I, E13 store)
 *   options: --dry (plan only, 0 calls)
 * Futures: only LIVE contracts exist on Dhan (expired = 0 bars, measured 2026-11-24 on RELIANCE OCT FUT id 48987), so the
 * contracts read from the scrip master (nearest + next) are fetched; days before their history are C1-UNTESTABLE in the run.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const S = require('./dhan-s3.js');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'data-s3', 'e14');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const DRY = args.includes('--dry'), STOP_AT = opt('--stop-at', null);
const plusDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
const todayIst = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const stats = { asked: 0, ok: 0, empty: 0, failed: 0, skipped: 0, bars: 0, noId: 0 };

function writeGz(file, obj) { fs.mkdirSync(path.dirname(file), { recursive: true }); const tmp = file + '.tmp'; fs.writeFileSync(tmp, zlib.gzipSync(JSON.stringify(obj))); fs.renameSync(tmp, file); }
function compact(json) {
  const d = json && (json.data || json); const t = (d && d.timestamp) || [];
  return { bars: t.length, t, o: d.open || [], h: d.high || [], l: d.low || [], c: d.close || [], v: d.volume || [], oi: d.open_interest || d.oi || [] };
}
function windows(from, to, win) { const out = []; for (let a = from; a <= to; a = plusDays(a, win)) { const b = plusDays(a, win - 1); out.push([a, b > to ? to : b]); } return out; }
const universe = () => Object.entries(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'dhan', 'instrument-map.json'), 'utf8')).map)
  .filter(([, v]) => v && v.equity && v.equity.securityId).map(([sym, v]) => ({ sym, id: String(v.equity.securityId) })).sort((a, b) => (a.sym < b.sym ? -1 : 1));

async function window1(kind, sym, id, seg, inst, interval, oi, a, b, win, file) {
  if (fs.existsSync(file)) { stats.skipped++; return; }
  if (DRY) { stats.asked++; return; }
  if (S.pastStopAt(STOP_AT)) { stats.stopped = true; return; }
  stats.asked++;
  const r = await S.post('/v2/charts/intraday', { securityId: String(id), exchangeSegment: seg, instrument: inst, interval, oi, fromDate: a, toDate: plusDays(b, 1) }, { key: `s3|e14|${kind}|${sym}|${a}`, sym });
  if (r.ok) { const z = compact(r.json); writeGz(file, { kind, sym, securityId: String(id), from: a, to: b, interval, fetchedAt: new Date().toISOString(), ...z }); if (z.bars) { stats.ok++; stats.bars += z.bars; } else stats.empty++; return; }
  if (r.status === 429 || r.rate) { console.log(`  ${sym} rate limit -> back off 60 s`); await new Promise((z) => setTimeout(z, 60000)); }
  const smaller = win > 30 ? 30 : win > 7 ? 7 : null;
  if (smaller && (r.status === 429 || r.status === 400 || r.status === 504 || /range|RATE|DH-90/i.test(String(r.error)))) {
    for (const [x, y] of windows(a, b, smaller)) await window1(kind, sym, id, seg, inst, interval, oi, x, y, smaller, file.replace(/\.json\.gz$/, '') + `__${x}_${y}.json.gz`);
    return;
  }
  stats.failed++; console.log(`  ${sym} ${a}..${b} FAILED ${r.status} ${String(r.error).slice(0, 120)}`);
}

async function main() {
  const mode = args[0]; S.init(`e14-${mode || 'x'}`);
  if (mode === 'm1') {
    const from = opt('--from', '2026-04-20'), to = opt('--to', '2026-11-23'), only = opt('--only', null);
    for (const { sym, id } of universe().filter((u) => !only || u.sym === only)) {
      for (const [a, b] of windows(from, to, 90)) await window1('m1', sym, id, 'NSE_EQ', 'EQUITY', '1', false, a, b, 90, path.join(OUT, 'm1', sym, `${a}_${b}.json.gz`));
      if (stats.stopped) break;
    }
  } else if (mode === 'fut') {
    const L = require('../early915/levels.js');
    const fm = L.futuresMaster(path.join(ROOT, 'data', 'dhan', 'api-scrip-master-detailed.csv'));
    const from = opt('--from', '2026-09-01'), to = opt('--to', todayIst());
    for (const { sym } of universe()) {
      const list = (fm.get(sym) || []).slice(0, 2);
      if (!list.length) { stats.noId++; continue; }
      for (const c of list) for (const [a, b] of windows(from, to, 85)) await window1('fut5', sym, c.securityId, 'NSE_FNO', 'FUTSTK', '5', true, a, b, 85, path.join(OUT, 'fut5', sym, `${c.expiry}__${a}_${b}.json.gz`));
      if (stats.stopped) break;
    }
  } else if (mode === 'idx') {
    const from = opt('--from', '2025-10-13'), to = opt('--to', '2026-11-23');
    for (const [sym, id] of [['NIFTY', 13], ['BANKNIFTY', 25]]) for (const [a, b] of windows(from, to, 90)) await window1('idx', sym, id, 'IDX_I', 'INDEX', '1', false, a, b, 90, path.join(OUT, 'idx', sym, `${a}_${b}.json.gz`));
  } else { console.log('usage: m1 | fut | idx [--dry] [--stop-at HH:MM]'); return; }
  console.log('FINAL', JSON.stringify(stats));
}
main().catch((e) => { console.error(e.code || '', e.message); console.log('FINAL', JSON.stringify(stats)); process.exitCode = e.code === 'S3_STOP' ? 0 : 1; });
