#!/usr/bin/env node
/* RESEARCH-ONLY daily OI chain archive.
   Digests data/ema-scanner/iv-history/oi-YYYY-MM-DD.jsonl (held bot OI data)
   into compact per-contract first/last OI + day % change:
       data/daily-oi-archive/oi-YYYY-MM-DD.json
   Idempotent: existing digests are never overwritten; re-runs append a log
   line to data/daily-oi-archive/archive-log.jsonl. ZERO Dhan calls, ZERO
   network, writes only under data/daily-oi-archive/.
   Usage:
     node tools/daily-oi-archive.js                 # digest the latest oi-*.jsonl
     node tools/daily-oi-archive.js --date 2026-11-16
     node tools/daily-oi-archive.js --all           # digest every missing day
   Then feed data/dr-success-rate3.js (extend OI files list) once more days exist.
*/
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..'); // was the old-PC path C:/Users/Admin/Downloads (fixed 2026-11-29)
const OI_DIR = path.join(ROOT, 'data/ema-scanner/iv-history');
const OUT_DIR = path.join(ROOT, 'data/daily-oi-archive');

function digestOne(date) {
  const src = path.join(OI_DIR, 'oi-' + date + '.jsonl');
  if (!fs.existsSync(src)) return { date, status: 'NO_SOURCE_FILE' };
  const out = path.join(OUT_DIR, 'oi-' + date + '.json');
  if (fs.existsSync(out)) {
    logLine({ date, action: 'SKIP_EXISTS', out: path.relative(ROOT, out) });
    return { date, status: 'EXISTS' };
  }
  const t0 = Date.now();
  const contracts = {}; // "SYM|CE" -> {f,l}
  let firstT = null, lastT = null, ticks = 0;
  const buf = fs.readFileSync(src);
  let pos = 0, pending = '';
  // streaming-ish line parse (files are ~0.4GB; one read is fine)
  const lines = buf.toString('utf8').split('\n');
  for (const line of lines) {
    if (!line) continue;
    let j;
    try { j = JSON.parse(line); } catch (e) { continue; }
    const k = j.k;
    const pipe = String(k || '').lastIndexOf('|');
    if (pipe < 0) continue;
    const type = k.slice(pipe + 1);
    if (type !== 'CE' && type !== 'PE') continue;
    const e2 = contracts[k] || (contracts[k] = { f: j.oi, l: j.oi, t0: j.t, t1: j.t });
    e2.l = j.oi; e2.t1 = j.t;
    if (firstT === null) firstT = j.t;
    lastT = j.t;
    ticks++;
  }
  const stocks = {};
  for (const key of Object.keys(contracts)) {
    const [sym, type] = key.split('|');
    const c = contracts[key];
    const pct = c.f ? +(((c.l - c.f) / c.f) * 100).toFixed(2) : null;
    const o = { first: c.f, last: c.l, pct, ticksFirst: c.t0 ? new Date(c.t0).toISOString() : null, ticksLast: c.t1 ? new Date(c.t1).toISOString() : null };
    (stocks[sym] || (stocks[sym] = {}))[type === 'CE' ? 'ce' : 'pe'] = o;
  }
  const digest = {
    about: 'Daily OI chain digest: first vs last intraday OI tick per contract from the held bot OI feed (oi-' + date + '.jsonl). Day % change. Underlying/OI research only - no signal claim.',
    date, sourceFile: path.relative(ROOT, src), ticks,
    window: { firstTick: firstT ? new Date(firstT).toISOString() : null, lastTick: lastT ? new Date(lastT).toISOString() : null },
    stockCount: Object.keys(stocks).length,
    stocks,
  };
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(out, JSON.stringify(digest, null, 0));
  logLine({ date, action: 'ARCHIVED', out: path.relative(ROOT, out), stocks: digest.stockCount, ticks, ms: Date.now() - t0 });
  return { date, status: 'ARCHIVED', stocks: digest.stockCount, ticks };
}

function logLine(rec) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.appendFileSync(path.join(OUT_DIR, 'archive-log.jsonl'), JSON.stringify({ at: new Date().toISOString(), ...rec }) + '\n');
}

const arg = process.argv.slice(2);
if (arg.includes('--all')) {
  const days = fs.readdirSync(OI_DIR).filter(f => /^oi-\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).map(f => f.slice(3, 13)).sort();
  let n = 0;
  for (const d of days) { const r = digestOne(d); if (r.status === 'ARCHIVED') n++; }
  console.log('--all: ' + days.length + ' days, archived=' + n + ' (skipped: existing/no-source)');
} else {
  const di = arg.indexOf('--date');
  let d = arg[di + 1];
  if (!d) d = fs.readdirSync(OI_DIR).filter(f => /^oi-\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).map(f => f.slice(3, 13)).sort().pop();
  if (!d) { console.error('no oi-*.jsonl found in ' + OI_DIR); process.exit(1); }
  const r = digestOne(d);
  console.log(JSON.stringify(r));
}
