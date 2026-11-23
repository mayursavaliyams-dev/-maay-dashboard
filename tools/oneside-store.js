#!/usr/bin/env node
'use strict';
/**
 * tools/oneside-store.js — fill the One-Side kit store (data/oneside-store) with REGULAR-session 1-min bars.
 *
 *   node tools/oneside-store.js backfill --to YYYY-MM-DD [--days 22] [--no-fetch]
 *
 * For every F&O stock (dated eligibility snapshot) + NIFTY and every one of the last N NSE trading days ≤ --to:
 *   1. already in the store → skip (0 calls)
 *   2. in the early915 1-min cache (data/early915/m1/<SYM>.json) with ≥ 300 bars → copied (0 calls)
 *   3. else → Dhan intraday 1-min for that day (dhan-history, shared paced lane), unless --no-fetch
 * A day Dhan answers with nothing is reported as missing, never written as an empty file.
 * INFO_ONLY, no orders. Prints one JSON summary line.
 */
const fs = require('fs');
const path = require('path');
const { Store, tradingDays, istDay, REGULAR_MIN_BARS } = require('../oneside/store');

const ROOT = path.join(__dirname, '..');
const arg = (k, d = null) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const isHoliday = (d) => { try { return require('../market-calendar').isHoliday(d); } catch (_) { return false; } };

function universe(day) {
  const dir = path.join(ROOT, 'data', 'fo-eligibility');
  const f = fs.readdirSync(dir).filter((x) => /^\d{4}-\d{2}-\d{2}\.json$/.test(x) && x.slice(0, 10) <= day).sort().pop();
  const j = require('../safe-write').readJsonSync(path.join(dir, f), { fallback: null });
  if (!j || !j.symbols) throw new Error('no dated F&O eligibility snapshot');
  return { file: f, symbols: Object.keys(j.symbols).sort() };
}

function cacheDays(sym) {
  const j = require('../safe-write').readJsonSync(path.join(ROOT, 'data', 'early915', 'm1', `${sym}.json`), { fallback: null });
  const by = new Map();
  for (const b of (j && Array.isArray(j.bars) ? j.bars : [])) { const d = istDay(b.t); if (!by.has(d)) by.set(d, []); by.get(d).push(b); }
  return by;
}

async function backfill(to, days, fetchOk) {
  const all = tradingDays(new Date(Date.parse(to + 'T00:00:00Z') - 60 * 86400e3).toISOString().slice(0, 10), to, isHoliday);
  const want = all.slice(-days);
  const uni = universe(to);
  const store = new Store(path.join(ROOT, 'data', 'oneside-store'));
  const hist = new (require('../dhan-history'))({});
  hist.noUpstoxFallback = true;
  const sum = { to, days: want.length, from: want[0], universe: uni.symbols.length + 1, source: uni.file, had: 0, fromCache: 0, fetched: 0, calls: 0, missing: [], short: [] };
  for (const sym of [...uni.symbols, 'NIFTY']) {
    const cache = sym === 'NIFTY' ? new Map() : cacheDays(sym);
    for (const day of want) {
      if (store.hasDay(sym, day)) { sum.had++; continue; }
      const c = cache.get(day);
      if (c && c.length >= REGULAR_MIN_BARS) { store.writeDay(sym, day, c); sum.fromCache++; continue; }
      if (!fetchOk) { sum.missing.push(`${sym} ${day}`); continue; }
      try {
        const rows = await hist.intraday(sym, { interval: '1', from: day, to: day });
        sum.calls++;
        const bars = rows.map((b) => ({ t: b.ts, o: b.open, h: b.high, l: b.low, c: b.close, v: b.volume }));
        if (!bars.length) { sum.missing.push(`${sym} ${day} (Dhan returned no bars)`); continue; }
        const n = store.writeDay(sym, day, bars);
        sum.fetched++;
        if (n < REGULAR_MIN_BARS) sum.short.push(`${sym} ${day} ${n} bars`);
      } catch (e) { sum.missing.push(`${sym} ${day} (${String(e.message).slice(0, 80)})`); }
    }
  }
  sum.missingCount = sum.missing.length; sum.missing = sum.missing.slice(0, 20); sum.short = sum.short.slice(0, 20);
  console.log(JSON.stringify(sum));
  return sum;
}

if (require.main === module) {
  (async () => {
    if (process.argv[2] !== 'backfill' || !/^\d{4}-\d{2}-\d{2}$/.test(String(arg('--to')))) throw new Error('usage: oneside-store.js backfill --to YYYY-MM-DD [--days 22] [--no-fetch]');
    await backfill(arg('--to'), Number(arg('--days', 22)), !process.argv.includes('--no-fetch'));
  })().catch((e) => { console.error('[oneside-store]', e.message); process.exit(1); });
}
module.exports = { backfill };
