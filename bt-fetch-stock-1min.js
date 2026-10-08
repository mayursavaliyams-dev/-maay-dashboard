#!/usr/bin/env node
/**
 * bt-fetch-stock-1min.js — one-minute bars for the most liquid F&O stocks, for Route B of docs/195.
 *
 *   node bt-fetch-stock-1min.js [stocks=100] [months=12]
 *
 * Owner, 2026-10-08: "BIG MOVEMENT CAPTURE" — Route B ("catch the move once it starts") needs the
 * first 30 minutes of every session, which no daily file has. Dhan serves ~9 years of 1-minute stock
 * bars (docs/184), but its data lane is SHARED with the running bot, so this script:
 *   - refuses to run between 08:55 and 15:35 IST (it stops itself mid-run if that window arrives),
 *   - waits DHAN_CHART_MIN_GAP_MS (default here 1500 ms) between calls — slower than the bot's own,
 *   - never falls back to Upstox / 5paisa (noUpstoxFallback),
 *   - backs off 60 s on a refusal and stops after 5 refusals in a row.
 *
 * Universe: the N stocks with the highest median turnover over the last 60 sessions of
 * bt-data/bhav-equity (no future knowledge is needed for a fetch list; the study itself decides
 * nothing from it). Output: bt-data/stock-1min/<SYM>.json.gz (the bars exactly as dhan-history
 * returns them), resumable — a stock whose file exists is skipped.
 */
'use strict';

process.env.DHAN_CHART_MIN_GAP_MS = process.env.DHAN_CHART_MIN_GAP_MS || '1500';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const DhanHistory = require('./dhan-history.js');

const N = Number(process.argv[2] || 100);
const MONTHS = Number(process.argv[3] || 12);
const EQ = path.join(__dirname, 'bt-data', 'bhav-equity');
const OUT = path.join(__dirname, 'bt-data', 'stock-1min');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const istMinutes = () => { const d = new Date(Date.now() + 5.5 * 3600e3); return d.getUTCDay() === 0 || d.getUTCDay() === 6 ? -1 : d.getUTCHours() * 60 + d.getUTCMinutes(); };
const marketWindow = () => { const m = istMinutes(); return m >= 8 * 60 + 55 && m < 15 * 60 + 35; };

function universe() {
  const files = fs.readdirSync(EQ).filter((f) => /^eq-\d{8}\.csv\.gz$/.test(f)).sort().slice(-60);
  const turn = new Map();
  for (const f of files) {
    const lines = zlib.gunzipSync(fs.readFileSync(path.join(EQ, f))).toString().split('\n');
    const h = lines[0].split(','), iS = h.indexOf('sym'), iT = h.indexOf('turnover');
    for (let i = 1; i < lines.length; i++) {
      const c = lines[i].split(','); if (!c[iS]) continue;
      if (!turn.has(c[iS])) turn.set(c[iS], []);
      turn.get(c[iS]).push(Number(c[iT]) || 0);
    }
  }
  const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
  return [...turn].filter(([, a]) => a.length >= 50).map(([s, a]) => [s, med(a)]).sort((a, b) => b[1] - a[1]).slice(0, N).map(([s]) => s);
}

(async () => {
  if (marketWindow()) { console.log('market hours (08:55-15:35 IST): not fetching — the bot owns the Dhan lane now'); process.exit(0); }
  fs.mkdirSync(OUT, { recursive: true });
  const syms = universe();
  const to = new Date(Date.now() + 5.5 * 3600e3 - 86400e3).toISOString().slice(0, 10);
  const fromD = new Date(to + 'T00:00:00Z'); fromD.setUTCMonth(fromD.getUTCMonth() - MONTHS);
  const from = fromD.toISOString().slice(0, 10);
  const hist = new DhanHistory({});
  hist.noUpstoxFallback = true;
  console.log(`stock-1min — ${syms.length} stocks, ${from} -> ${to}, gap ${process.env.DHAN_CHART_MIN_GAP_MS} ms`);
  const tally = { done: 0, cached: 0, failed: 0, bars: 0 };
  let refusedInARow = 0;
  for (const sym of syms) {
    if (marketWindow()) { console.log('market window reached — stopping; re-run after 15:35 to resume'); break; }
    const file = path.join(OUT, `${sym}.json.gz`);
    if (fs.existsSync(file)) { tally.cached++; continue; }
    try {
      const bars = await hist.intraday(sym, { interval: '1', from, to });
      fs.writeFileSync(file, zlib.gzipSync(JSON.stringify({ sym, from, to, fetchedAt: new Date().toISOString(), bars })));
      tally.done++; tally.bars += Array.isArray(bars) ? bars.length : 0; refusedInARow = 0;
      console.log(`  ${sym.padEnd(12)} ${Array.isArray(bars) ? bars.length : '?'} bars  (${tally.done + tally.cached}/${syms.length})`);
    } catch (e) {
      tally.failed++;
      console.log(`  ${sym.padEnd(12)} FAILED ${e.code || ''} ${String(e.message).slice(0, 120)}`);
      if (e.code === 'DHAN_RATE' || /429|rate/i.test(e.message)) {
        if (++refusedInARow >= 5) { console.log('5 refusals in a row — stopping'); break; }
        await sleep(60000);
      }
    }
  }
  console.log(`done: fetched ${tally.done}, cached ${tally.cached}, failed ${tally.failed}, bars ${tally.bars}`);
})();
