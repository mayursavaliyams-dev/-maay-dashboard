#!/usr/bin/env node
'use strict';
/**
 * backfill-stock-news — fill the stock-news ledger from the media archive we already
 * have, so the history does not start empty (docs/175).
 *
 *   node tools/backfill-stock-news.js            # what it would write
 *   node tools/backfill-stock-news.js --write    # write it
 *
 * WHAT IT CAN AND CANNOT DO
 *
 *   CAN: data/news/*.jsonl holds every media item since 2026-07-01 with the source's
 *   own published time and the time our collector first saw it. Those rows are real
 *   and are written to the day they were CAPTURED, each marked `firstSeenIsArchive`.
 *
 *   CANNOT: NSE FILINGS. They were never written anywhere, and the exchange's RSS is
 *   a day feed. Every filing before the store went live is simply gone — the ledger
 *   says so by having no filing rows on those days, and this tool never invents one.
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const { StockNewsStore } = require(path.join(ROOT, 'stock-news-store.js'));
const N = require(path.join(ROOT, 'stock-news.js'));
const { detectStocks } = require(path.join(ROOT, 'news-engine.js'));

const WRITE = process.argv.includes('--write');
const NEWS_DIR = path.join(ROOT, 'data', 'news');
const IST = 330 * 60000;
const istDay = (ms) => new Date(ms + IST).toISOString().slice(0, 10);

const store = new StockNewsStore();
const files = fs.readdirSync(NEWS_DIR).filter((f) => /^news-\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort();
console.log(`${files.length} archive days, writing to ${store.dir}${WRITE ? '' : ' (DRY RUN — pass --write)'}\n`);

let items = 0, kept = 0, written = 0, skipped = 0, noTime = 0, fromFileDay = 0;
const perDay = new Map();
for (const f of files) {
  for (const line of fs.readFileSync(path.join(NEWS_DIR, f), 'utf8').split('\n')) {
    if (!line.trim()) continue;
    let o; try { o = JSON.parse(line); } catch (_) { continue; }
    items++;
    /* THE DAY WE SAW IT, not the day it was published.
       Older archive files carry no capturedAt at all (measured: 344 of 344 items on
       2026-07-01), so falling back to the published time filed a July row under its
       own headline date — seven rows landed in April 2024 on the first attempt. The
       ARCHIVE FILE is named for the IST day our collector wrote it, which IS the day
       we saw it, so that is the day used whenever the item carries no time of its own. */
    const cap = Date.parse(o.capturedAt || '') || null;
    const day = cap ? istDay(cap) : f.slice(5, 15);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) { noTime++; continue; }
    if (!cap) fromFileDay++;
    if (!perDay.has(day)) perDay.set(day, []);
    perDay.get(day).push(o);
  }
}

for (const [day, media] of [...perDay].sort()) {
    /* THE STOCK LINK IS RE-READ WITH TODAY'S MATCHER.
     The archive rows carry the claims the engine made at the time, and those included
     236 sibling-brand mistakes fixed on 2026-09-18 (docs/178): "SBI Life" claiming SBIN,
     "Airtel Payments Bank" claiming BHARTIARTL. A ledger meant to answer "what happened
     to this stock" is more useful with the corrected link, so it is recomputed — and
     every backfilled row says so, keeping the original claim beside it. */
  for (const o of media) {
    const text = (o.title + '. ' + (o.summary || '')).slice(0, 600);
    const now = detectStocks(text).stocks;
    if (String(now) !== String(o.stocks || [])) { o.stocksAsCaptured = o.stocks || []; o.stocks = now; }
  }
  const list = N.collect({ media });
  /* collect() builds fresh items, so carry the original claim across by id */
  const captured = new Map(media.filter((o) => o.stocksAsCaptured).map((o) => [`m:${o.id || o.url || o.title}`, o.stocksAsCaptured]));
  for (const it of list) if (captured.has(it.id)) it.stocksAsCaptured = captured.get(it.id);
  const keepable = list.filter((x) => (x.symbols || []).length || x.enforcement);
  kept += keepable.length;
  if (!WRITE) { written += keepable.length; continue; }
  const at = Date.parse(`${day}T18:00:00Z`);     // a fixed hour inside that IST day
  const r = store.record(list, at, { backfill: true, day, from: `data/news/news-${day}.jsonl` });
  if (r.error) { console.error(`  ${day}: FAILED ${r.error}`); process.exitCode = 1; break; }
  written += r.written; skipped += r.skipped;
}

console.log(`archive items read      ${items}`);
console.log(`no time of their own, dated by the archive file  ${fromFileDay}`);
console.log(`could not be placed on any day, left out      ${noTime}`);
console.log(`name an F&O stock or are a government action  ${kept}`);
console.log(`${WRITE ? 'written' : 'would write'}  ${written}${skipped ? ` · already there ${skipped}` : ''}`);
if (WRITE) {
  const st = store.status();
  console.log(`\nledger now: ${st.days} days, ${st.firstDay} → ${st.lastDay}, ${(st.bytes / 1e6).toFixed(2)} MB`);
  console.log('NSE filings before today are NOT in this backfill — they were never saved anywhere and cannot be recovered.');
}
