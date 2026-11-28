'use strict';
/**
 * scripts/fetch-results.js — S1 T280 STEP 3: screener.in quarterly results per F&O stock.
 *
 * Source: https://www.screener.in/company/<SYM>/consolidated/ — if the Net Profit row is
 * empty for every quarter, fall back to /company/<SYM>/ and set standalone:true
 * (the 18 banks/standalone-only stocks, e.g. BANDHANBNK, COLPAL, IDEA, POWERINDIA,
 * GVT&D, TATAELXSI that the order names).
 *
 * Parses the "quarters" section: Sales (or Revenue), Net Profit, OPM % (or
 * Financing Margin % for banks), EPS. The quarter header is a row of
 * <th data-date-key="YYYY-MM-DD"> cells (the order's bug note: the label regex must
 * NOT swallow <thead> — we match <th(\s[^>]*)?> only).
 *
 * Polite rate: 1 request / 3 s, a real User-Agent, cache to
 * data/range/results/<SYM>.json. Full refresh = run with no args (or --all).
 * Incremental (the 07:00 weekday run) = --rss, refetch only symbols named in the NSE
 * RSS Financial_Results.xml since the last run (that URL is 404 now, so --rss with an
 * unreachable feed refetches nothing and is a no-op — safe default).
 *
 * Output shape (per symbol):
 *   { sym, standalone, asOf, url, fetchedAt,
 *     quarters: [ { end:'YYYY-MM-DD', label, sales, netProfit, opmPct, eps } ] }
 * quarters are NEWEST first (engines/rangeEngine.resultsTrend expects q[0] = latest).
 * A missing value is null, never 0. 0 Dhan calls.
 */
const fs = require('fs');
const path = require('path');
const fetch = require('node-fetch');
const ROOT = __dirname + '/..';
const CACHE = path.join(ROOT, 'data/range/results');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AntigravityBot-Range/1.0';
const PAUSE_MS = 3000;

const text = (h) => String(h || '').replace(/<[^>]*>/g, ' ')
  .replace(/&nbsp;|&#160;/gi, ' ').replace(/&amp;/gi, '&')
  .replace(/&#8722;|&minus;/gi, '-').replace(/\s+/g, ' ').trim();
const num = (v) => {
  const s = text(v).replace(/,/g, '').replace(/%$/, '').trim();
  if (!s || s === '—' || s === '-' || s === 'N/A') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Parse the screener "quarters" section from page HTML → newest-first quarter rows. */
function parseQuarters(html) {
  const source = String(html || '');
  const start = source.search(/<section[^>]+id=["']quarters["']/i);
  if (start < 0) return [];
  const end = source.indexOf('</section>', start);
  const section = source.slice(start, end < 0 ? source.length : end + 10);

  // quarter columns from the data-date-key th cells ONLY (NOT <thead>). Each column is
  //   <th class="..." data-date-key="2023-09-30">\n Sep 2023 \n</th>
  // (the order's bug note: the label regex must not swallow <thead> — th(\s[^>]*)?> form)
  const cols = [...section.matchAll(/<th\b[^>]*data-date-key=["'](\d{4}-\d{2}-\d{2})["'][^>]*>([\s\S]*?)<\/th>/gi)]
    .map((m) => ({ end: m[1], label: text(m[2]) }));
  if (!cols.length) return [];
  const dates = cols.map((c) => c.end);
  const labels = cols.map((c) => c.label);

  const byMetric = {};
  for (const rm of section.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...rm[1].matchAll(/<t[dh](\s[^>]*)?>([\s\S]*?)<\/t[dh]>/gi)]
      .map((m) => m[2]);
    if (cells.length < 2) continue;
    const label = text(cells[0]).replace(/\s*\+\s*$/, '').toLowerCase();
    const vals = cells.slice(1, 1 + dates.length).map(num);
    if (/^revenue/.test(label) || /^sales/.test(label)) byMetric.sales = vals;
    else if (/^net profit|^net income/.test(label)) byMetric.netProfit = vals;
    else if (/operating|opm|operating margin|financing margin|^opm/i.test(label)) byMetric.opmPct = vals;
    else if (/^eps\b|^eps in/i.test(label)) byMetric.eps = vals;
  }
  if (!byMetric.netProfit) return [];          // empty Net Profit row → caller falls back

  // build newest-first (dates[] is ascending, so reverse)
  const out = [];
  for (let i = dates.length - 1; i >= 0; i--) {
    out.push({
      end: dates[i],
      label: labels[i] || dates[i].slice(5),
      sales: byMetric.sales ? byMetric.sales[i] : null,
      netProfit: byMetric.netProfit[i] != null ? byMetric.netProfit[i] : null,
      opmPct: byMetric.opmPct ? byMetric.opmPct[i] : null,
      eps: byMetric.eps ? byMetric.eps[i] : null,
    });
  }
  return out;
}

async function getPage(url) {
  const r = await fetch(url, { headers: { 'user-agent': UA, accept: 'text/html' }, timeout: 20000, redirect: 'follow' });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return await r.text();
}

async function fetchSymbol(sym) {
  const base = 'https://www.screener.in/company/' + sym;
  // try the consolidated page first; if it has no Net Profit rows OR is STALE
  // (TATAELXSI's consolidated table stops at 2015) use the standalone page and flag it.
  let html = await getPage(base + '/consolidated/');
  let quarters = parseQuarters(html);
  let standalone = false;
  const stale = !quarters.length || (quarters[0] && quarters[0].end < '2024-01-01');
  if (quarters.length && stale) quarters = []; // stale consolidated → fall through to standalone
  if (!quarters.length) {
    html = await getPage(base + '/');
    quarters = parseQuarters(html);
    standalone = true;
  }
  return {
    sym, standalone, url: standalone ? base + '/' : base + '/consolidated/',
    fetchedAt: new Date().toISOString(),
    asOf: quarters[0] ? quarters[0].end : null,
    quarters,
  };
}

function writeSymbol(rec) {
  fs.mkdirSync(CACHE, { recursive: true });
  fs.writeFileSync(path.join(CACHE, rec.sym + '.json'), JSON.stringify(rec, null, 1));
}

/** NSE RSS of financial results since a date; unreachable → [] (safe no-op). */
async function rssSymbols(sinceIso) {
  try {
    const html = await getPage('https://www.nseindia.com/content/rss/Financial_Results.xml');
    const items = [...html.matchAll(/<item>[\s\S]*?<\/item>/g)].map((m) => m[0]);
    const syms = new Set();
    for (const it of items) {
      const d = (it.match(/<pubDate>[^<]*<\//) || [])[0];
      const t = text(d || '');
      const sym = it.match(/\/company\/([A-Z0-9&-]+)/i);
      if (sym && (!t || new Date(t) >= new Date(sinceIso))) syms.add(sym[1].toUpperCase());
    }
    return [...syms];
  } catch (_) { return []; }   // RSS 404 today → nothing to refetch, no error
}

async function main() {
  const args = process.argv.slice(2);
  const all = args.includes('--all') || args.length === 0;
  const rss = args.includes('--rss');
  const only = args.filter((a) => !a.startsWith('--') && a !== 'since');
  fs.mkdirSync(CACHE, { recursive: true });

  let targets;
  if (only.length) targets = only;
  else if (rss) {
    const since = args[args.indexOf('since') + 1] || new Date(Date.now() - 49 * 3600e3).toISOString().slice(0, 10);
    targets = await rssSymbols(since);
    console.log(`--rss: ${targets.length} symbols in the NSE results RSS since ${since}`);
  } else {
    // full refresh: every symbol in the current F&O universe
    const u = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/range/universe.json'), 'utf8'));
    targets = u.symbols.map((s) => s.symbol);
  }

  let ok = 0, empty = 0, err = 0, cached = 0;
  for (let i = 0; i < targets.length; i++) {
    const sym = targets[i];
    // resume support: a cached file from the last 7 days is skipped (--all forces re-fetch)
    const fp = path.join(CACHE, sym + '.json');
    if (!args.includes('--force') && fs.existsSync(fp) && Date.now() - fs.statSync(fp).mtimeMs < 7 * 86400000) {
      cached++;
      if (i % 50 === 0) console.log(`  ${cached} cached so far`);
      continue;
    }
    try {
      const rec = await fetchSymbol(sym);
      writeSymbol(rec);
      if (rec.quarters.length) { ok++; if (i % 20 === 0) console.log(`  ${sym} (${i + 1}/${targets.length}) ${rec.quarters.length} quarters${rec.standalone ? ' [standalone]' : ''}`); }
      else { empty++; console.log(`  EMPTY ${sym} — no Net Profit row on either page`); }
    } catch (e) { err++; console.log(`  ERR ${sym}: ${e.message.slice(0, 50)}`); }
    if (i < targets.length - 1) await sleep(PAUSE_MS);
  }
  console.log(`\nfetch-results done: ${ok} ok, ${empty} empty, ${err} errors (of ${targets.length}). 0 Dhan calls.`);
}
if (require.main === module) main();
module.exports = { parseQuarters, fetchSymbol, rssSymbols, writeSymbol, CACHE };
