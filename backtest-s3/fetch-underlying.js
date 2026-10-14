#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/fetch-underlying.js — S3 data fetch (STRATEGY-S3 §1): 1-min candles for indices / stocks, daily candles
 * for indices + India VIX. Resume-safe: one gz file per (symbol, window) under data-s3/; a window whose file exists is
 * never asked again (an empty answer is stored too, with bars 0, so it is not asked again either). A failed request
 * writes nothing and is retried on the next run. All calls go through backtest-s3/dhan-s3.js (16:00–08:00 IST,
 * ≤ 15,000 per night, counted before sending). Read-only market data; no order code.
 *
 *   node backtest-s3/fetch-underlying.js index            5 indices 1-min, 2017-01-01 → 2025-08-31
 *   node backtest-s3/fetch-underlying.js daily            5 indices + INDIA VIX daily, 2006-01-01 → today
 *   node backtest-s3/fetch-underlying.js stocks <file>    stocks listed in <file> (JSON {sym: [fromYear, toYear]})
 *   options: --win <calendar days> (default 90, falls back to 30 then 7 on a refusal), --dry (plan only)
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const S = require('./dhan-s3.js');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'data-s3');
const INDEX = { NIFTY: 13, BANKNIFTY: 25, FINNIFTY: 27, MIDCPNIFTY: 442, SENSEX: 51 };
const VIX_ID = 21;
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const DRY = args.includes('--dry');
/* --stop-at HH:MM (IST): start no new request after it — a foreground chunk of a scheduled run ends cleanly */
const STOP_AT = opt('--stop-at', null);

const plusDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
const todayIst = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);

function writeGzAtomic(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, zlib.gzipSync(JSON.stringify(obj)));
  fs.renameSync(tmp, file);
}
function compact(json) {
  const d = json && (json.data || json);
  const t = (d && d.timestamp) || [];
  return { bars: t.length, t, o: d.open || [], h: d.high || [], l: d.low || [], c: d.close || [], v: d.volume || [], oi: d.open_interest || d.oi || [] };
}
function equityId(sym) {
  const m = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'dhan', 'instrument-map.json'), 'utf8')).map;
  return m[sym] && m[sym].equity ? String(m[sym].equity.securityId) : null;
}

/** calendar windows [from, to] inclusive, `win` days each */
function windows(from, to, win) { const out = []; for (let a = from; a <= to; a = plusDays(a, win)) { const b = plusDays(a, win - 1); out.push([a, b > to ? to : b]); } return out; }

const stats = { asked: 0, ok: 0, empty: 0, failed: 0, skipped: 0, bars: 0 };

/** fetch one window; on a range refusal split it in smaller windows (90 → 30 → 7) */
async function intradayWindow(sym, id, seg, inst, a, b, win) {
  const file = path.join(OUT, 'min1', sym, `${a}_${b}.json.gz`);
  if (fs.existsSync(file)) { stats.skipped++; return; }
  if (DRY) { stats.asked++; return; }
  if (S.pastStopAt(STOP_AT)) { stats.stoppedAt = STOP_AT; return; }
  stats.asked++;
  const r = await S.post('/v2/charts/intraday', { securityId: String(id), exchangeSegment: seg, instrument: inst, interval: '1', oi: false, fromDate: a, toDate: plusDays(b, 1) }, { key: `s3|1m|${sym}|${a}`, sym });
  if (r.ok) {
    const z = compact(r.json);
    writeGzAtomic(file, { sym, securityId: String(id), seg, from: a, to: b, interval: 1, fetchedAt: new Date().toISOString(), ...z });
    if (z.bars) { stats.ok++; stats.bars += z.bars; } else stats.empty++;
    return;
  }
  if (r.status === 429 || r.rate) { console.log(`  ${sym} ${a} rate limit → back off 60 s`); await new Promise((z) => setTimeout(z, 60000)); }
  const smaller = win > 30 ? 30 : win > 7 ? 7 : null;
  /* 504 (gateway timeout) came back on ~1 in 9 ninety-day windows on 2026-10-13 — a smaller window answers faster */
  if (smaller && (r.status === 429 || r.status === 400 || r.status === 504 || /range|RATE|DH-90/i.test(String(r.error)))) {
    console.log(`  ${sym} ${a}..${b} refused (${r.status} ${String(r.error).slice(0, 80)}) → ${smaller}-day windows`);
    for (const [x, y] of windows(a, b, smaller)) await intradayWindow(sym, id, seg, inst, x, y, smaller);
    return;
  }
  stats.failed++;
  console.log(`  ${sym} ${a}..${b} FAILED ${r.status} ${String(r.error).slice(0, 120)}`);
}

async function runIntraday(list, win) {
  for (const { sym, id, seg, inst, from, to } of list) {
    const ws = windows(from, to, win);
    console.log(`${sym}: ${ws.length} windows of ${win} days (${from} → ${to})`);
    for (const [a, b] of ws) await intradayWindow(sym, id, seg, inst, a, b, win);
    console.log(`  done ${sym}: ${JSON.stringify(stats)}`);
  }
}

async function runDaily() {
  const list = [...Object.entries(INDEX).map(([sym, id]) => ({ sym, id })), { sym: 'INDIAVIX', id: VIX_ID }];
  for (const { sym, id } of list) {
    const file = path.join(OUT, 'daily', `${sym}.json.gz`);
    if (fs.existsSync(file) && !args.includes('--refresh')) { stats.skipped++; continue; }
    if (DRY) { stats.asked++; continue; }
    stats.asked++;
    const to = todayIst();
    const r = await S.post('/v2/charts/historical', { securityId: String(id), exchangeSegment: 'IDX_I', instrument: 'INDEX', expiryCode: 0, oi: false, fromDate: '2006-01-01', toDate: plusDays(to, 1) }, { key: `s3|1d|${sym}`, sym });
    if (!r.ok) { stats.failed++; console.log(`  ${sym} daily FAILED ${r.status} ${r.error}`); continue; }
    const z = compact(r.json);
    writeGzAtomic(file, { sym, securityId: String(id), from: '2006-01-01', to, interval: 'D', fetchedAt: new Date().toISOString(), ...z });
    stats.ok++; stats.bars += z.bars;
    console.log(`  ${sym} daily ${z.bars} bars ${z.bars ? new Date(z.t[0] * 1000).toISOString().slice(0, 10) : '-'} → ${z.bars ? new Date(z.t[z.bars - 1] * 1000).toISOString().slice(0, 10) : '-'}`);
  }
}

async function main() {
  const mode = args[0];
  S.init(mode || 'fetch');
  const win = Number(opt('--win', 90));
  if (mode === 'index') {
    const only = opt('--sym', null);
    const list = Object.entries(INDEX).filter(([s]) => !only || s === only).map(([sym, id]) => ({ sym, id, seg: 'IDX_I', inst: 'INDEX', from: opt('--from', '2017-01-01'), to: opt('--to', '2025-08-31') }));
    await runIntraday(list, win);
  } else if (mode === 'daily') {
    await runDaily();
  } else if (mode === 'stocks') {
    /* spec (data-s3/fetch-spec-stocks.json, built from universe.js): { SYM: { securityId, ranges: [[from, to], …] } };
       windows start at each range's own `from`, so a re-run with the same spec hits the same files */
    const spec = JSON.parse(fs.readFileSync(args[1], 'utf8'));
    const list = [];
    for (const [sym, s] of Object.entries(spec)) {
      const id = s.securityId || equityId(sym);
      if (!id) { console.log(`  ${sym}: no Dhan equity id (renamed / delisted?) — skipped, counted`); stats.noId = (stats.noId || 0) + 1; continue; }
      for (const [from, to] of s.ranges) list.push({ sym, id, seg: 'NSE_EQ', inst: 'EQUITY', from, to });
    }
    await runIntraday(list, win);
  } else { console.log('usage: index | daily | stocks <file>'); return; }
  console.log('FINAL', JSON.stringify(stats));
}
if (require.main === module) main().catch((e) => {
  if (e && e.code === 'S3_STOP') { console.log('STOP:', e.message, '— resumes from checkpoints next run.', JSON.stringify(stats)); return; }
  if (e && e.code === 'STOP') { console.log('STOP (phase4-dhan):', e.message, JSON.stringify(stats)); return; }
  console.error(e); process.exitCode = 1;
});
module.exports = { windows, plusDays };
