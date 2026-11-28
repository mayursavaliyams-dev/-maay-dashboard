'use strict';
/**
 * scripts/fetch-universe.js — S1 T280 STEP 1 (universe): the DAILY F&O stock list.
 *
 * Source: https://nsearchives.nseindia.com/content/fo/fo_mktlots.csv  (free, no login,
 * no key — the same archive the bhav pipeline already uses). The stock section begins
 * at the separator row "… ,Symbol ,<month> ,…"; every row after it is one F&O stock.
 * We NEVER hardcode a count (it is 218 today but the list changes at expiry/revamp).
 *
 * OUTPUT: data/range/universe.json
 *   { fetchedAt, source, count, expiries[], symbols: [{ symbol, name, lot }] }
 * 0 Dhan calls. Polite: one request per day at 08:30 (Task Scheduler).
 */
const fs = require('fs');
const path = require('path');
const fetch = require('node-fetch');
const ROOT = __dirname + '/..';

async function fetchUniverse() {
  const url = 'https://nsearchives.nseindia.com/content/fo/fo_mktlots.csv';
  const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AntigravityBot/1.0' }, timeout: 20000, redirect: 'follow' });
  if (!r.ok) throw new Error('HTTP ' + r.status + ' from ' + url);
  const lines = (await r.text()).split(/\r?\n/);
  // the stock-section separator: a row whose 2nd field is the literal "Symbol"
  const sep = lines.findIndex((l) => /^\s*[^,]*,\s*Symbol\s*[,]/.test(l));
  if (sep < 0) throw new Error('no "Symbol" separator row found — layout changed?');
  const hdr = lines[sep].split(',').map((s) => s.trim());
  const expiries = hdr.slice(2, hdr.length - 1).filter(Boolean);
  const symbols = [];
  for (const ln of lines.slice(sep + 1)) {
    if (!ln.trim()) continue;
    const c = ln.split(',');
    const sym = (c[1] || '').trim();
    if (!/^[A-Z0-9&-]{1,20}$/.test(sym)) continue;      // skip index rows/footers
    const lots = {};
    for (let i = 2; i < c.length - 1; i++) {
      const key = (c[i] || '').trim() || expiries[i - 2] || ('exp' + i);
      lots[key] = c[i + 1] !== undefined && c[i + 1] !== '' ? Number(c[i + 1]) : null;
    }
    symbols.push({ symbol: sym, name: (c[0] || '').trim(), lots });
  }
  if (!symbols.length) throw new Error('parsed 0 F&O symbols — layout changed?');
  return { fetchedAt: new Date().toISOString(), source: url, count: symbols.length, expiries, symbols };
}

function main() {
  fetchUniverse().then((u) => {
    fs.mkdirSync(path.join(ROOT, 'data/range'), { recursive: true });
    fs.writeFileSync(path.join(ROOT, 'data/range/universe.json'), JSON.stringify(u, null, 1));
    console.log(`universe OK: ${u.count} symbols (was ${u.expiries.length} expiry cols) → data/range/universe.json`);
  }).catch((e) => { console.error('fetch-universe FAIL:', e.message); process.exit(1); });
}
if (require.main === module) main();
module.exports = { fetchUniverse };
