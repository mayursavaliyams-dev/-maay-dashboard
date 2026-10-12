#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/universe.js — STRATEGY-S3 §1 liquid-stock list per year, with no look-ahead.
 *   Universe of year Y = the 50 stocks with the highest MEDIAN daily cash turnover over calendar year Y−1, among the
 *   stocks that were in F&O on the LAST trading day of Y−1 (bhav-equity row has futures OI > 0 that day).
 * Source: bt-data/bhav-equity/eq-YYYYMMDD.csv.gz (NSE cash bhavcopy + F&O columns, 2014-09 →). 0 Dhan calls.
 * Dhan equity id: data/dhan/api-scrip-master.csv (NSE, E, series EQ), old symbols mapped through
 * bt-data/nse-symbolchange.csv (old → new, chained). No id → listed in `noId` (survivorship gap, counted in the report).
 *
 *   node backtest-s3/universe.js [--n 50] [--from 2017] [--to 2026]  → data-s3/universe-stocks.json
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const ROOT = path.join(__dirname, '..');
const EQ = path.join(ROOT, 'bt-data', 'bhav-equity');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? Number(args[i + 1]) : d; };
const N = opt('--n', 50), Y0 = opt('--from', 2017), Y1 = opt('--to', 2026);

function readEq(file) {
  const t = zlib.gunzipSync(fs.readFileSync(path.join(EQ, file))).toString().split('\n');
  const h = t[0].split(','); const ix = (k) => h.indexOf(k);
  const iS = ix('sym'), iT = ix('turnover'), iO = ix('futOi');
  const rows = [];
  for (let i = 1; i < t.length; i++) { const c = t[i].split(','); if (c.length < h.length) continue; rows.push({ sym: c[iS], turnover: Number(c[iT]), fo: Number(c[iO]) > 0 }); }
  return rows;
}
function symbolChanges() {
  const m = new Map();
  const t = fs.readFileSync(path.join(ROOT, 'bt-data', 'nse-symbolchange.csv'), 'utf8').split('\n');
  for (const l of t) { const c = l.split(','); if (c.length < 4) continue; const o = c[c.length - 3].trim(), n = c[c.length - 2].trim(); if (o && n && o !== n) m.set(o, n); }
  return m;
}
function equityIds() {
  const m = new Map();
  for (const l of fs.readFileSync(path.join(ROOT, 'data', 'dhan', 'api-scrip-master.csv'), 'utf8').split('\n')) {
    const c = l.split(','); if (c[0] === 'NSE' && c[1] === 'E' && c[14] === 'EQ') m.set(c[5], c[2]);
  }
  return m;
}
const median = (a) => { const b = a.slice().sort((x, y) => x - y); const k = b.length >> 1; return b.length % 2 ? b[k] : (b[k - 1] + b[k]) / 2; };

function main() {
  const files = fs.readdirSync(EQ).filter((f) => /^eq-\d{8}\.csv\.gz$/.test(f)).sort();
  const chg = symbolChanges(), ids = equityIds();
  const resolve = (s) => { let x = s, hops = 0; while (!ids.has(x) && chg.has(x) && hops++ < 5) x = chg.get(x); return ids.has(x) ? { now: x, id: ids.get(x) } : null; };
  const years = {}, symbols = {}, noId = {};
  for (let Y = Y0; Y <= Y1; Y++) {
    const prev = files.filter((f) => f.slice(3, 7) === String(Y - 1));
    if (!prev.length) { years[Y] = { error: `no bhav-equity files for ${Y - 1}` }; continue; }
    const last = readEq(prev[prev.length - 1]);
    const inFo = new Set(last.filter((r) => r.fo).map((r) => r.sym));
    const tv = new Map();
    for (const f of prev) for (const r of readEq(f)) if (inFo.has(r.sym) && r.turnover > 0) { if (!tv.has(r.sym)) tv.set(r.sym, []); tv.get(r.sym).push(r.turnover); }
    const ranked = [...tv].map(([sym, a]) => ({ sym, med: median(a), days: a.length })).sort((a, b) => b.med - a.med).slice(0, N);
    years[Y] = { basis: `${Y - 1}: ${prev.length} sessions, F&O on ${prev[prev.length - 1].slice(3, 11)} = ${inFo.size} stocks`, list: ranked.map((r) => r.sym), medTurnoverCr: ranked.map((r) => Math.round(r.med / 1e7)) };
    for (const r of ranked) {
      const res = resolve(r.sym);
      if (!res) { (noId[r.sym] = noId[r.sym] || []).push(Y); continue; }
      const s = symbols[r.sym] || (symbols[r.sym] = { dhanSymbol: res.now, securityId: res.id, years: [] });
      s.years.push(Y);
    }
  }
  const out = { builtAt: new Date().toISOString(), rule: `top ${N} by median daily cash turnover in Y-1 among F&O stocks on the last session of Y-1`, years, symbols, noId,
    counts: { symbols: Object.keys(symbols).length, noId: Object.keys(noId).length, symbolYears: Object.values(symbols).reduce((a, s) => a + s.years.length, 0) } };
  fs.mkdirSync(path.join(ROOT, 'data-s3'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'data-s3', 'universe-stocks.json'), JSON.stringify(out, null, 1));
  console.log(JSON.stringify(out.counts), 'noId:', JSON.stringify(noId));
  for (const Y of Object.keys(years)) console.log(Y, years[Y].basis || years[Y].error, (years[Y].list || []).slice(0, 8).join(' '));
}
main();
