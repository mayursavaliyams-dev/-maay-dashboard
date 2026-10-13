#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/eta.js — owner order 2026-10-13: "ETA per dataset in each status (rows done / total, est. nights left)".
 * Rows = requests (one stored file each). Time per request is MEASURED from the S3 ledger results
 * (bt-data/phase4/results/*-s3-*.jsonl, median ms by dataset and era), floored at the 1.5 s per-worker gap.
 * Nights left = max(time needed ÷ (hours per night × workers), requests ÷ the 15,000 S3 calls per night).
 *   node backtest-s3/eta.js [--hours 8] [--workers stocks=1,options=2] [--json]
 * 0 Dhan calls; reads only.
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const FU = require('./fetch-underlying.js');
const FO = require('./fetch-options.js');
const D = require('./data.js');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const HOURS = Number(opt('--hours', 8));
const W = Object.fromEntries(String(opt('--workers', 'stocks=1,options=2')).split(',').map((x) => x.split('=')).map(([k, v]) => [k, Number(v)]));
const GAP = 1500, NIGHT_CALLS = 15000;

function ledgerMs() {
  const dir = path.join(ROOT, 'bt-data', 'phase4', 'results'); const out = { stockOld: [], stockNew: [], ro: [] };
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir).filter((x) => /-s3-/.test(x))) for (const l of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) {
    if (!l) continue; let r; try { r = JSON.parse(l); } catch (_) { continue; }
    if (r.status !== 200 || !(r.ms > 0) || !r.key) continue;
    const k = r.key.split('|');
    if (k[1] === '1m' && r.w && /stocks/.test(r.w)) (Number(k[3].slice(0, 4)) < 2021 ? out.stockOld : out.stockNew).push(r.ms);
    else if (k[1] === 'ro1') out.ro.push(r.ms);
  }
  return out;
}
/* MEAN of max(ms, gap): the slow tail (p90 ≈ 20 s on 2017-2020 equity windows) is real time, a median would hide it */
const median = (a) => (a.length ? a.reduce((s, x) => s + Math.max(x, GAP), 0) / a.length : null);

function stocks(ms) {
  const spec = JSON.parse(fs.readFileSync(path.join(ROOT, 'data-s3', 'fetch-spec-stocks.json'), 'utf8'));
  let total = 0, done = 0, symsDone = 0, secLeft = 0;
  const mOld = Math.max(GAP, median(ms.stockOld) || 22000), mNew = Math.max(GAP, median(ms.stockNew) || 1500);
  for (const [sym, s] of Object.entries(spec)) {
    let t = 0, d = 0;
    for (const [from, to] of s.ranges) for (const [a, b] of FU.windows(from, to, 30)) {
      t++; if (fs.existsSync(path.join(ROOT, 'data-s3', 'min1', sym, `${a}_${b}.json.gz`))) d++; else secLeft += (Number(a.slice(0, 4)) < 2021 ? mOld : mNew) / 1000;
    }
    total += t; done += d; if (t === d) symsDone++;
  }
  return { dataset: 'Stocks 1-min (110)', done, total, extra: `${symsDone}/${Object.keys(spec).length} stocks complete`, secLeft, workers: W.stocks || 1, msPerCall: { before2021: mOld, from2021: mNew } };
}
function options(ms) {
  const tasks = FO.planTasks(Object.keys(FO.ID), D.expiries());
  const m = Math.max(GAP, median(ms.ro) || 4000);
  const tiers = {};
  for (const t of tasks) { const x = tiers[t.tier] || (tiers[t.tier] = { done: 0, total: 0 }); x.total++; if (fs.existsSync(FO.fileOf(t))) x.done++; }
  const NAME = { 1: 'Options tier 1: NIFTY+BANKNIFTY ATM, ±1', 2: 'Options tier 2: FINNIFTY/MIDCPNIFTY/SENSEX ATM, ±1', 3: 'Options tier 3: all ±2, ±3' };
  return Object.entries(tiers).map(([k, x]) => ({ dataset: NAME[k], done: x.done, total: x.total, secLeft: ((x.total - x.done) * m) / 1000, workers: W.options || 2, msPerCall: m }));
}

function main() {
  const ms = ledgerMs();
  const rows = [stocks(ms), ...options(ms)];
  /* options tiers run one after another on the same workers → cumulative */
  let cum = 0;
  for (const r of rows) {
    const left = r.total - r.done;
    let hours = r.secLeft / 3600 / r.workers;
    if (/^Options/.test(r.dataset)) { cum += hours; hours = cum; }
    r.left = left; r.hoursLeft = hours;
    r.nightsLeft = left === 0 ? 0 : Math.max(Math.ceil(hours / HOURS), Math.ceil(left / NIGHT_CALLS));
  }
  if (args.includes('--json')) { console.log(JSON.stringify({ at: new Date().toISOString(), hoursPerNight: HOURS, rows }, null, 1)); return; }
  console.log(`| Dataset | Done / total | % | Left | Est. hours | Nights left (${HOURS} h/night) |`);
  console.log('|---|---|---|---|---|---|');
  for (const r of rows) console.log(`| ${r.dataset} | ${r.done.toLocaleString('en-IN')} / ${r.total.toLocaleString('en-IN')}${r.extra ? ` (${r.extra})` : ''} | ${((100 * r.done) / r.total).toFixed(0)} % | ${r.left.toLocaleString('en-IN')} | ${r.hoursLeft.toFixed(1)} | ${r.nightsLeft} |`);
}
if (require.main === module) main();
module.exports = { main };
