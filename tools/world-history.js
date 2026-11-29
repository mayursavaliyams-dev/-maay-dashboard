#!/usr/bin/env node
'use strict';
/**
 * tools/world-history.js — the FULL daily history (Yahoo chart API, daily bars since 2000-01-01; range=max silently returns MONTHLY bars, so period1/period2 are used) of every "track" and every global
 * peer stock the chain-to-chain study uses (owner 29-11-2026: "2001 થી backtest, જેટલો data જોઈએ એટલો download કરો").
 *
 *   node tools/world-history.js            fetch every symbol in config/chain-graph.json (skips files < 20 h old)
 *   node tools/world-history.js --force    re-fetch all
 *
 * Output: bt-data/world-max/<KEY>.json  { symbol, fetchedAt, firstDate, lastDate, rows: [[date, open, high, low, close, adjClose, volume]] }
 * Dates are in the exchange's own time zone (a US close dated D happens after the Indian session of D).
 * Public data, no key, paced 1.5 s per symbol. Read only for the bot.
 */
const fs = require('fs');
const path = require('path');
const https = require('https');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'bt-data', 'world-max');
const GRAPH = path.join(ROOT, 'config', 'chain-graph.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function get(url) {
  return new Promise((res, rej) => https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' }, timeout: 60e3 }, (r) => {
    let s = ''; r.on('data', (d) => (s += d));
    r.on('end', () => (r.statusCode === 200 ? res(s) : rej(new Error('HTTP ' + r.statusCode))));
  }).on('error', rej).on('timeout', function () { this.destroy(new Error('timeout')); }));
}

async function fetchMax(sym) {
  const j = JSON.parse(await get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?period1=946684800&period2=${Math.floor(Date.now() / 1000)}&interval=1d&events=div%2Csplit`));
  const r = j && j.chart && j.chart.result && j.chart.result[0];
  if (!r || !Array.isArray(r.timestamp)) throw new Error((j && j.chart && j.chart.error && j.chart.error.description) || 'no data');
  const off = (r.meta.gmtoffset || 0) * 1000, q = r.indicators.quote[0], adj = (r.indicators.adjclose && r.indicators.adjclose[0] && r.indicators.adjclose[0].adjclose) || [];
  const rows = [];
  r.timestamp.forEach((t, i) => {
    const c = q.close[i]; if (typeof c !== 'number' || !(c > 0)) return;
    rows.push([new Date(t * 1000 + off).toISOString().slice(0, 10), q.open[i] ?? null, q.high[i] ?? null, q.low[i] ?? null, c, typeof adj[i] === 'number' ? adj[i] : null, q.volume[i] ?? null]);
  });
  return { symbol: sym, currency: r.meta.currency || null, exchange: r.meta.exchangeName || null, rows };
}

function allSymbols(graph) {
  const m = new Map();
  for (const [key, t] of Object.entries(graph.tracks || {})) if (t.yahoo) m.set(key, t.yahoo);
  for (const [key, p] of Object.entries(graph.globalPeers || {})) if (p.yahoo) m.set(key, p.yahoo);
  for (const [key, a] of Object.entries(graph.indiaAbroad || {})) if (a.yahoo) m.set(key, a.yahoo);
  for (const [key, x] of Object.entries(graph.indiaIndex || {})) if (x.yahoo) m.set(key, x.yahoo);
  return m;
}

async function main() {
  const force = process.argv.includes('--force');
  const graph = JSON.parse(fs.readFileSync(GRAPH, 'utf8'));
  fs.mkdirSync(OUT, { recursive: true });
  const syms = allSymbols(graph), report = [];
  for (const [key, sym] of syms) {
    const f = path.join(OUT, key + '.json');
    try { if (!force && Date.now() - fs.statSync(f).mtimeMs < 20 * 3600e3) { report.push([key, 'cached']); continue; } } catch (_) { /* not fetched yet */ }
    try {
      const d = await fetchMax(sym);
      const body = { key, ...d, fetchedAt: new Date().toISOString(), firstDate: d.rows[0] ? d.rows[0][0] : null, lastDate: d.rows.length ? d.rows[d.rows.length - 1][0] : null };
      const tmp = f + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(body)); fs.renameSync(tmp, f);
      report.push([key, sym, body.firstDate, body.lastDate, d.rows.length]);
    } catch (e) { report.push([key, sym, 'ERROR ' + String(e.message || e).slice(0, 80)]); }
    await sleep(1500);
  }
  for (const r of report) console.log(r.join('  '));
  fs.writeFileSync(path.join(OUT, '_manifest.json'), JSON.stringify({ at: new Date().toISOString(), report }, null, 1));
}

if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });
module.exports = { fetchMax, allSymbols };
