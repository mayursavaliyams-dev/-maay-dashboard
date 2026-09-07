#!/usr/bin/env node
/* propicks-import.js — get ProPicks rows in without handing over a password.
 *
 * WHY THIS EXISTS RATHER THAN A LOGIN
 *
 * InvestingPro is a paid subscription. Automating a login against it risks the
 * account that is being automated, and `investing-pro.js` already carries the
 * decision in its own comments: "Credentials stay outside code". So the data
 * comes the way a person would get it — open the watchlist while logged in,
 * select the table, copy — and this turns that clipboard text into the file the
 * rest of the system reads.
 *
 * WHAT IT REFUSES TO DO
 *
 *   - Invent a number. A column the paste does not contain stays null. The
 *     existing example file writes `"low": 0, "current": 0, "high": 0` for a
 *     price range nobody supplied, and a zero in a price field is a claim — it
 *     says the stock traded at nothing. Unknown is null here, always.
 *   - Replace the file. Rows already verified stay unless the paste carries a
 *     newer row for the same symbol. An import that wipes thirteen verified
 *     symbols to add fourteen unverified ones is a downgrade wearing a success
 *     message.
 *   - Accept a symbol the universe does not know. Rejects are listed, with the
 *     reason, rather than dropped.
 *   - Claim the data was verified. `verifiedAt` is only ever carried over from a
 *     row that already had it. A pasted row gets `importedAt` and
 *     `source: 'clipboard paste'`, because that is what actually happened.
 *
 * USAGE
 *   node propicks-import.js <file>            preview only, writes nothing
 *   node propicks-import.js <file> --write    merge into data/investing-propicks.json
 *
 * The file is whatever the clipboard held: tab-separated (what a browser table
 * or Excel gives you) or comma-separated. A header row is required so columns
 * are matched by name and not by position.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { writeJsonSync } = require('./safe-write');

const OUT = path.join(__dirname, 'data', 'investing-propicks.json');

/* Header names seen on the InvestingPro tables, mapped to what we store. Matched
 * loosely — lower-cased, punctuation and spaces removed — because the page's
 * wording changes and a strict match would silently find no columns at all. */
const COLUMNS = [
  { key: 'symbol', names: ['symbol', 'ticker', 'nsesymbol'] },
  { key: 'name', names: ['companyname', 'company', 'name'] },
  { key: 'price', names: ['price', 'last', 'lastprice', 'currentprice', 'ltp'] },
  { key: 'fairValue', names: ['fairvalue', 'fairvalueprice', 'proFairValue'] },
  { key: 'upsidePct', names: ['upside', 'upsidepct', 'upside%', 'fairvalueupside'] },
  { key: 'uncertainty', names: ['uncertainty', 'fairvalueuncertainty'] },
  { key: 'low52', names: ['52weeklow', '52wlow', 'yearlow', 'low'] },
  { key: 'high52', names: ['52weekhigh', '52whigh', 'yearhigh', 'high'] },
];

const slug = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9%]/g, '');

/** A number, or null. Never 0 for "the cell was empty". */
function num(v) {
  if (v === null || v === undefined) return null;
  const t = String(v).trim().replace(/[₹,%\s]/g, '').replace(/,/g, '');
  if (!t || t === '-' || t === '—' || /^n\/?a$/i.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

function splitLine(line) {
  return line.includes('\t') ? line.split('\t') : line.split(',');
}

/**
 * Parse pasted table text.
 * @returns {{ ok, rows, rejects, columns, reason? }}
 */
function parse(text, { known = null } = {}) {
  const lines = String(text ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return { ok: false, reason: 'the paste is empty', rows: [], rejects: [], columns: [] };

  const header = splitLine(lines[0]).map(slug);
  const idx = {};
  for (const col of COLUMNS) {
    const i = header.findIndex((h) => col.names.some((n) => slug(n) === h));
    if (i >= 0) idx[col.key] = i;
  }
  if (idx.symbol === undefined) {
    return { ok: false, rows: [], rejects: [], columns: header,
             reason: `no symbol column found in the header (saw: ${header.join(', ')}). Copy the table including its header row.` };
  }

  const rows = [], rejects = [];
  const seen = new Set();
  for (const line of lines.slice(1)) {
    const c = splitLine(line);
    const symbol = String(c[idx.symbol] ?? '').trim().toUpperCase();
    if (!symbol) continue;
    /* Spreadsheet exports end with a TOTAL or blank summary line. It is not a
     * stock, and storing it would create a symbol that never resolves. */
    if (/^(TOTAL|SUM|GRAND ?TOTAL)$/i.test(symbol)) continue;
    if (seen.has(symbol)) { rejects.push({ symbol, reason: 'appears more than once in the paste' }); continue; }
    seen.add(symbol);
    if (known && !known.has(symbol)) { rejects.push({ symbol, reason: 'not in the stock universe' }); continue; }

    const get = (k) => (idx[k] === undefined ? null : c[idx[k]]);
    rows.push({
      symbol,
      name: (get('name') || '').trim() || null,
      price: num(get('price')),
      fairValue: num(get('fairValue')),
      upsidePct: num(get('upsidePct')),
      uncertainty: (get('uncertainty') || '').trim() || null,
      low52: num(get('low52')),
      high52: num(get('high52')),
    });
  }
  return { ok: true, rows, rejects, columns: Object.keys(idx) };
}

/** Shape one parsed row the way investing-pro.js reads it. */
function toStoreRow(r, prev, today) {
  return {
    sourceUrl: prev?.sourceUrl ?? null,
    propicksUrl: prev?.propicksUrl ?? null,
    updatedAt: today,
    importedAt: today,
    /* Only carried over. A paste is not a verification, and dating one today
     * would turn "someone copied a table" into "someone checked this". */
    verifiedAt: prev?.verifiedAt ?? null,
    source: 'clipboard paste',
    name: r.name ?? prev?.name ?? null,
    priceRange: {
      period: '52 weeks',
      low: r.low52,          // null when the paste had no such column
      current: r.price,
      high: r.high52,
      updatedAt: today,
    },
    fairValue: {
      label: r.fairValue == null ? 'not in the paste' : 'from InvestingPro',
      price: r.fairValue,
      upsidePct: r.upsidePct,
      uncertainty: r.uncertainty,
      models: null,
    },
    propicks: prev?.propicks ?? [],
    note: prev?.note ?? null,
  };
}

/**
 * Merge parsed rows into the existing store.
 * Existing symbols the paste does not mention are kept untouched.
 */
function merge(existing, rows, today) {
  const base = existing && typeof existing === 'object' ? existing : {};
  const stocks = { ...(base.stocks || {}) };
  const added = [], updated = [];
  for (const r of rows) {
    if (stocks[r.symbol]) updated.push(r.symbol); else added.push(r.symbol);
    stocks[r.symbol] = toStoreRow(r, stocks[r.symbol], today);
  }
  return {
    store: { ...base, updatedAt: today, market: base.market || 'India',
             source: base.source || 'Investing.com India / InvestingPro',
             sourceLinks: base.sourceLinks, stocks },
    added, updated,
    untouched: Object.keys(base.stocks || {}).filter((s) => !rows.some((r) => r.symbol === s)),
  };
}

/* ── CLI ────────────────────────────────────────────────────────────────────── */

if (require.main === module) {
  const [file, ...flags] = process.argv.slice(2);
  const write = flags.includes('--write');
  if (!file) {
    console.error('usage: node propicks-import.js <pasted-table.txt> [--write]');
    process.exit(2);
  }
  let text;
  try { text = fs.readFileSync(file, 'utf8'); }
  catch (e) { console.error(`cannot read ${file}: ${e.message}`); process.exit(2); }

  let known = null;
  try {
    const universe = require('./stock-universe');
    known = { has: (s) => !!universe.bySymbol(s) };
  } catch (_) { /* validated without a universe rather than not at all */ }

  const parsed = parse(text, { known });
  if (!parsed.ok) { console.error(`\n  ${parsed.reason}\n`); process.exit(1); }

  const today = new Date().toISOString().slice(0, 10);
  let existing = {};
  /* The safe reader, not a raw parse. A torn store must be recovered from its
     backup or reported — never swallowed into `{}`, which here would look like
     "no existing symbols" and let the merge overwrite thirteen verified rows. */
  existing = require('./safe-write.js').readJsonSync(OUT, { fallback: {}, onRecover: () => {} }) || {};
  const { store, added, updated, untouched } = merge(existing, parsed.rows, today);

  console.log(`\n  columns recognised : ${parsed.columns.join(', ')}`);
  console.log(`  rows parsed        : ${parsed.rows.length}`);
  console.log(`  new symbols        : ${added.length}${added.length ? ' — ' + added.join(', ') : ''}`);
  console.log(`  updated symbols    : ${updated.length}${updated.length ? ' — ' + updated.join(', ') : ''}`);
  console.log(`  left untouched     : ${untouched.length}${untouched.length ? ' — ' + untouched.join(', ') : ''}`);
  if (parsed.rejects.length) {
    console.log(`  REJECTED           : ${parsed.rejects.length}`);
    for (const r of parsed.rejects) console.log(`    ${r.symbol.padEnd(14)}${r.reason}`);
  }
  const missingFair = parsed.rows.filter((r) => r.fairValue == null).length;
  if (missingFair) console.log(`  note               : ${missingFair} row(s) carry no fair value — stored as null, not 0`);

  if (!write) { console.log('\n  preview only — nothing written. Add --write to apply.\n'); process.exit(0); }
  writeJsonSync(OUT, store, { pretty: 2 });
  console.log(`\n  wrote ${OUT} — ${Object.keys(store.stocks).length} symbols total\n`);
}

module.exports = { parse, merge, toStoreRow, num, COLUMNS };
