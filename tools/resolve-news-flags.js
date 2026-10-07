#!/usr/bin/env node
'use strict';
/**
 * resolve-news-flags — did a fraud / enforcement red flag mean anything for the share
 * price? Measured against the same stocks' ordinary days, not against a feeling (docs/179).
 *
 *   node tools/resolve-news-flags.js            # measure, print, write nothing
 *   node tools/resolve-news-flags.js --write    # also save the result
 *
 * WHAT IT DOES
 *
 *   Reads the saved stock-news ledger, marks every row that the fraud radar or the
 *   enforcement reader flags, and compares the stock's return around that day with the
 *   SAME stock's ordinary days in the same window. Daily candles come from the broker's
 *   historical endpoint (market data, one call per symbol, cached on disk).
 *
 * WHAT IT REFUSES
 *
 *   To call a small sample an edge. The repository has measured twice that news does not
 *   predict moves (docs/160: 3 of 187; docs/164: direction from an event class is
 *   unsupported), so the null here is "no difference" and the burden is on the flags.
 *   With fewer than 30 usable flags the tool says so and stops claiming anything.
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
require(path.join(ROOT, 'node_modules', 'dotenv')).config({ path: path.join(ROOT, '.env') });
const { StockNewsStore } = require(path.join(ROOT, 'stock-news-store.js'));
const FRAUD = require(path.join(ROOT, 'fraud-radar.js'));

const WRITE = process.argv.includes('--write');
const CACHE = path.join(ROOT, 'data', 'daily-cache');
const OUT = path.join(ROOT, 'data', 'news-flag-outcomes.json');
const DhanHistory = require(path.join(ROOT, 'dhan-history.js'));
const hist = new DhanHistory({});
const MIN_FLAGS = 30;

/* ── the flags ────────────────────────────────────────────────────────────── */
const store = new StockNewsStore();
const days = store.days();
if (!days.length) { console.log('the stock-news ledger is empty — nothing to resolve'); process.exit(0); }
const flags = [];
for (const d of days) {
  for (const r of store.read(d).rows) {
    const item = { title: r.title, summary: null, kind: r.kind, tier: r.tier, category: r.category,
                   source: r.source, sourceName: r.sourceName, symbols: r.symbols,
                   enforcement: r.enforcement ? { ...r.enforcement, authorityNames: r.enforcement.authorities || [] } : null };
    const flag = FRAUD.classify(item);
    if (!flag && !r.enforcement) continue;
    if (flag && flag.severity === 'CLOSED') continue;             // a closure is not a warning
    for (const sym of r.symbols || []) {
      flags.push({ day: r.day, symbol: sym, title: r.title, kind: flag ? flag.class : 'ENFORCEMENT',
                   severity: flag ? flag.severity : (r.enforcement && r.enforcement.status) || 'UNKNOWN',
                   official: r.tier === 'A1' });
    }
  }
}
/* one flag per stock per day: three stories about the same case are one event */
const seen = new Set();
const events = flags.filter((f) => { const k = `${f.symbol}|${f.day}`; if (seen.has(k)) return false; seen.add(k); return true; });
console.log(`ledger: ${days.length} days · flagged rows ${flags.length} · distinct stock-days ${events.length}`);
if (!events.length) process.exit(0);

/* ── daily candles, one call per symbol, cached ───────────────────────────── */
const isin = new Map();
for (const r of JSON.parse(fs.readFileSync(path.join(ROOT, 'market-data', 'india_stock_master.json'), 'utf8'))) {
  if (r && r.nse_symbol && r.isin) isin.set(String(r.nse_symbol).toUpperCase(), r.isin);
}
const from = days[0], to = days[days.length - 1];
async function candles(sym) {
  const f = path.join(CACHE, `${sym}.json`);
  if (fs.existsSync(f)) { try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); if (j.from === from && j.to === to) return j.rows; } catch (_) { /* refetch */ } }
  /* DAILY CANDLES COME FROM DHAN NOW (docs/181 §9 closed).
     The Upstox token this used to need is no longer renewed, so the same request on
     the same dates is made through dhan-history.js, which resolves the symbol to a
     Dhan security id itself and returns null rather than a near-name match. It also
     corrects an off-by-one the old URL had no way to know about: Dhan's toDate is
     exclusive on the daily endpoint, so the last day of a study window used to be
     silently absent. A missing day here does not throw; it changes an answer. */
  let rows = null;
  try {
    const bars = await hist.daily(sym, { from, to });
    if (bars.length) rows = bars.map((x) => ({ d: x.day, o: x.open, h: x.high, l: x.low, c: x.close }));
  } catch (e) { rows = null; }
  if (rows) { fs.mkdirSync(CACHE, { recursive: true }); fs.writeFileSync(f, JSON.stringify({ from, to, rows })); }
  return rows;
}

const pctBetween = (a, b) => (a > 0 && b > 0 ? ((b - a) / a) * 100 : null);
const med = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const r2 = (x) => (x === null || !Number.isFinite(x) ? null : Math.round(x * 100) / 100);

(async () => {
  const syms = [...new Set(events.map((e) => e.symbol))];
  console.log(`fetching daily candles for ${syms.length} stocks (${from} → ${to})…`);
  const bars = new Map();
  let got = 0, missing = [];
  for (const s of syms) {
    const c = await candles(s);
    if (c && c.length) { bars.set(s, c); got++; } else missing.push(s);
  }
  console.log(`  candles for ${got} of ${syms.length}${missing.length ? ` · missing: ${missing.slice(0, 8).join(', ')}${missing.length > 8 ? '…' : ''}` : ''}`);

  const out = [];
  for (const e of events) {
    const c = bars.get(e.symbol);
    if (!c) continue;
    const i = c.findIndex((x) => x.d >= e.day);
    if (i < 1 || i >= c.length) continue;               // need a previous close, and the day itself
    const prev = c[i - 1].c, d0 = c[i].c;
    const d1 = c[i + 1] ? c[i + 1].c : null;
    const d5 = c[i + 5] ? c[i + 5].c : null;
    out.push({ ...e, prevClose: prev, closeD0: d0,
      retD0: r2(pctBetween(prev, d0)), retD1: r2(pctBetween(prev, d1)), retD5: r2(pctBetween(prev, d5)),
      rangeD0: r2(pctBetween(c[i].l, c[i].h)) });
  }
  console.log(`usable flags (a flag, a stock and a price on that day): ${out.length}`);

  /* the same stocks' ordinary days, as the yardstick */
  const base = [];
  for (const s of bars.keys()) {
    const c = bars.get(s);
    for (let i = 1; i < c.length - 1; i++) {
      if (events.some((e) => e.symbol === s && e.day === c[i].d)) continue;
      base.push({ retD0: pctBetween(c[i - 1].c, c[i].c), retD1: pctBetween(c[i - 1].c, c[i + 1].c), rangeD0: pctBetween(c[i].l, c[i].h) });
    }
  }
  const share = (arr, f) => (arr.length ? (arr.filter(f).length / arr.length) * 100 : null);
  const line = (name, arr) => {
    const d0 = arr.map((x) => x.retD0).filter((x) => x !== null);
    const d1 = arr.map((x) => x.retD1).filter((x) => x !== null);
    const rg = arr.map((x) => x.rangeD0).filter((x) => x !== null);
    console.log(`  ${name.padEnd(22)} n ${String(arr.length).padStart(5)} · median D0 ${String(r2(med(d0))).padStart(6)}% · down on D0 ${String(r2(share(arr, (x) => x.retD0 < 0))).padStart(5)}% · |D0| >= 3% ${String(r2(share(arr, (x) => Math.abs(x.retD0) >= 3))).padStart(5)}% · median D+1 ${String(r2(med(d1))).padStart(6)}% · |D+1 move| >= 3% ${String(r2(share(arr,(x)=>x.retD1!==null&&Math.abs(x.retD1-(x.retD0||0))>=3))).padStart(5)}% · median day range ${r2(med(rg))}%`);
  };
  console.log('\nflagged stock-days against the same stocks\' ordinary days:');
  line('ordinary days', base);
  line('all flags', out);
  for (const sev of ['HIGH', 'MEDIUM', 'LOW']) { const g = out.filter((x) => x.severity === sev); if (g.length) line(`severity ${sev}`, g); }
  const off = out.filter((x) => x.official); if (off.length) line('exchange filings only', off);

  console.log('\nverdict:');
  if (out.length < MIN_FLAGS) {
    console.log(`  NOT ANSWERABLE YET — ${out.length} usable flags, and at least ${MIN_FLAGS} are needed before any difference is worth reading.`);
    console.log('  The ledger only began saving on 2026-09-18, and exchange filings before that were never stored at all (docs/175).');
  } else {
    const fD0 = out.map((x) => x.retD0).filter((x) => x !== null);
    const bD0 = base.map((x) => x.retD0).filter((x) => x !== null);
    console.log(`  median return on the flag day ${r2(med(fD0))}% against ${r2(med(bD0))}% on an ordinary day of the same stocks.`);
    console.log('  This is a difference in medians on a small sample, not a tested edge. It is not permission to trade.');
  }
  console.log('\nlimits: the flag day is the day we SAW the item, not necessarily the day it was published;');
  console.log('        close-to-close returns ignore where inside the day the news landed;');
  console.log('        one stock can contribute several flags, so the rows are not independent.');

  /* ── the bigger question, answerable today ─────────────────────────────────
     Red flags are rare. The news agent (docs/176) sorts every headline into a company
     EVENT or market CHATTER, and the ledger holds thousands of both. If news matters to
     a price at all, an EVENT day should not look like an ordinary day. */
  if (process.argv.includes('--all-news')) {
    const F = require(path.join(ROOT, 'news-finder.js'));
    const byDay = new Map();      // "SYM|day" -> what the agent read that day
    for (const d of days) {
      for (const r of store.read(d).rows) {
        const lab = F.rules({ title: r.title, symbols: r.symbols, kind: r.kind, tier: r.tier,
                              enforcement: r.enforcement, duplicateOf: r.duplicateOf }).label;
        for (const sym of r.symbols || []) {
          const k = sym + '|' + r.day;
          const cur = byDay.get(k) || { sym, day: r.day, event: 0, chatter: 0 };
          if (lab === 'EVENT') cur.event++; else cur.chatter++;
          byDay.set(k, cur);
        }
      }
    }
    const wanted = [...new Set([...byDay.values()].map((x) => x.sym))];
    console.log('\nall-news: ' + byDay.size + ' stock-days across ' + wanted.length + ' stocks · fetching the candles still missing…');
    let more = 0;
    for (const sym of wanted) {
      if (bars.has(sym)) continue;
      const c = await candles(sym);
      if (c && c.length) { bars.set(sym, c); more++; }
    }
    console.log('  fetched ' + more + ' more · candles held for ' + bars.size + ' stocks');
    const ev = [], ch = [], none = [];
    for (const sym of bars.keys()) {
      const c = bars.get(sym);
      for (let i = 1; i < c.length - 1; i++) {
        const row = { retD0: pctBetween(c[i - 1].c, c[i].c), retD1: pctBetween(c[i - 1].c, c[i + 1].c), rangeD0: pctBetween(c[i].l, c[i].h) };
        const hit = byDay.get(sym + '|' + c[i].d);
        if (!hit) none.push(row);
        else if (hit.event) ev.push(row);
        else ch.push(row);
      }
    }
    console.log('\ndays of the same stocks, split by what the agent read that day:');
    line('no news at all', none);
    line('only chatter', ch);
    line('at least one EVENT', ev);
    console.log('\n  A difference here is a fact about these days, not a strategy: it says nothing about WHICH');
    console.log('  way a stock moves, and the agent\'s EVENT label is itself a rule, not a truth.');
  }

  if (WRITE) {
    fs.writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), from, to, events: out, baseDays: base.length }, null, 1));
    console.log(`\nwritten ${OUT}`);
  } else console.log('\n(dry run — pass --write to save the rows)');
})();
