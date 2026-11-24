#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/e13-store.js — builds an S3-PRIVATE copy of the oneside-kit store format for E13 (STRATEGY-S3-E13.md) from data
 * S3 already holds. 0 Dhan calls, 0 network. Never writes data/oneside-store (S1's live store).
 *   stocks   data-s3/e14/m1/<SYM>/*.json.gz      -> data-s3/e13-store/bars1m/<SYM>/<day>.json   (regular sessions only)
 *   index    data-s3/e14/idx/<NIFTY|BANKNIFTY>/  -> data-s3/e13-store/bars1m/<IDX>/<day>.json
 *   FO bhav  data-s3/lake/raw/fo/<year>/BhavCopy_NSE_FO_*.zip (copied, never moved) -> data-s3/e13-store/bhav/
 * Regular session = >= 100 stocks with >= 300 one-minute bars that day (same rule as e14-run.js; Muhurat drops out).
 *   node backtest-s3/e13-store.js [--from 2025-10-13] [--to 2026-11-23] [--out data-s3/e13-store] [--only SYM,SYM]
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const istDay = (ms) => new Date(ms + 330 * 60e3).toISOString().slice(0, 10);
const istHM = (ms) => { const d = new Date(ms + 330 * 60e3); return d.getUTCHours() * 100 + d.getUTCMinutes(); };
/** Data-validity rule (added 24-11 after the kit crashed on an empty 09:15-09:29 opening range): a stock-day whose
 *  first bar is after 09:30 IST is a partial download, not a session -> left out of the store and listed in BUILD.json. */
const lateStart = (bs) => !bs.length || istHM(bs[0].t) > 930;

function readGz(f) { try { return JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString('utf8')); } catch (_) { return null; } }
/** All 1-min bars of one symbol dir, de-duplicated by t, grouped by IST day. */
function barsByDay(dir) {
  const seen = new Map();
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => x.endsWith('.json.gz')) : []) {
    const j = readGz(path.join(dir, f)); if (!j || !j.bars) continue;
    for (let i = 0; i < j.t.length; i++) { const t = j.t[i] * 1000; if (!seen.has(t) && [j.o[i], j.h[i], j.l[i], j.c[i]].every(isNum)) seen.set(t, { t, o: j.o[i], h: j.h[i], l: j.l[i], c: j.c[i], v: isNum(j.v[i]) ? j.v[i] : 0 }); }
  }
  const by = {};
  for (const b of [...seen.values()].sort((a, b) => a.t - b.t)) (by[istDay(b.t)] = by[istDay(b.t)] || []).push(b);
  return by;
}

function build({ from, to, out, only } = {}) {
  from = from || '2025-10-13'; to = to || '2026-11-23'; out = path.resolve(ROOT, out || 'data-s3/e13-store');
  const src = path.join(ROOT, 'data-s3', 'e14');
  let syms = fs.readdirSync(path.join(src, 'm1')).sort();
  if (only) syms = syms.filter((s) => only.includes(s));
  const all = {}, count = {};
  for (const s of syms) { all[s] = barsByDay(path.join(src, 'm1', s)); for (const [d, bs] of Object.entries(all[s])) if (bs.length >= 300) count[d] = (count[d] || 0) + 1; }
  const minStocks = only ? 1 : 100;
  const sessions = new Set(Object.keys(count).filter((d) => count[d] >= minStocks && d >= from && d <= to));
  const sum = { stocks: 0, stockDays: 0, lateStart: [], index: {}, bhavCopied: 0, bhavMissing: [], sessions: sessions.size };
  for (const s of syms) {
    const dir = path.join(out, 'bars1m', s); fs.mkdirSync(dir, { recursive: true }); let n = 0;
    for (const [d, bs] of Object.entries(all[s])) if (sessions.has(d)) { if (lateStart(bs)) { sum.lateStart.push(`${s} ${d} ${istHM(bs[0].t)}`); continue; } fs.writeFileSync(path.join(dir, d + '.json'), JSON.stringify(bs)); n++; }
    if (n) { sum.stocks++; sum.stockDays += n; }
  }
  for (const ix of ['NIFTY', 'BANKNIFTY']) {
    const by = barsByDay(path.join(src, 'idx', ix)), dir = path.join(out, 'bars1m', ix); let n = 0;
    for (const [d, bs] of Object.entries(by)) if (sessions.has(d)) { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, d + '.json'), JSON.stringify(bs)); n++; }
    sum.index[ix] = n;
  }
  const bdir = path.join(out, 'bhav'); fs.mkdirSync(bdir, { recursive: true });
  for (const d of [...sessions].sort()) {
    const name = `BhavCopy_NSE_FO_0_0_0_${d.replace(/-/g, '')}_F_0000.csv.zip`, dst = path.join(bdir, name);
    if (fs.existsSync(dst) && fs.statSync(dst).size > 1000) { sum.bhavCopied++; continue; }
    const lake = path.join(ROOT, 'data-s3', 'lake', 'raw', 'fo', d.slice(0, 4), name);
    if (fs.existsSync(lake)) { fs.copyFileSync(lake, dst); sum.bhavCopied++; } else sum.bhavMissing.push(d);
  }
  fs.writeFileSync(path.join(out, 'BUILD.json'), JSON.stringify({ builtAt: new Date().toISOString(), from, to, source: 'data-s3/e14 (Dhan via dhan-s3 door) + data-s3/lake/raw/fo (NSE public)', ...sum, bhavMissing: sum.bhavMissing }, null, 1));
  return sum;
}
if (require.main === module) {
  const only = opt('--only', null);
  const s = build({ from: opt('--from'), to: opt('--to'), out: opt('--out'), only: only ? only.split(',') : null });
  console.log(JSON.stringify({ ...s, bhavMissing: s.bhavMissing.length + ' days' + (s.bhavMissing.length ? ` (${s.bhavMissing[0]}..${s.bhavMissing[s.bhavMissing.length - 1]})` : '') }));
}
module.exports = { build, barsByDay, lateStart };
