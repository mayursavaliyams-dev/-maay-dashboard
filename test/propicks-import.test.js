/* propicks-import.test.js
 *
 * Two properties, and everything else is detail:
 *   1. an empty cell becomes null, never 0
 *   2. an import never loses a symbol it was not asked about
 */

'use strict';

const assert = require('assert');
const P = require('../propicks-import.js');

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); };
const eq = (a, b, m) => { n++; assert.strictEqual(a, b, m); };

const TSV = [
  'Symbol\tCompany Name\tPrice\tFair Value\tUpside\t52W Low\t52W High',
  'ITC\tITC Ltd\t266.60\t310.50\t16.5%\t255.50\t427.00',
  'SAIL\tSteel Authority of India Ltd\t193.00\t\t\t\t',
  '\tTOTAL\t\t\t\t\t',
].join('\n');

// ── @test:unit — an empty cell is null, and null is not zero ─────────────────
{
  const r = P.parse(TSV);
  eq(r.ok, true, 'a tab-separated paste with a header parses');
  eq(r.rows.length, 2, 'two stocks — the TOTAL footer is not one of them');

  const sail = r.rows.find((x) => x.symbol === 'SAIL');
  eq(sail.fairValue, null, 'an empty fair value is null');
  eq(sail.low52, null, 'an empty 52-week low is null');
  ok(sail.fairValue !== 0,
     'and never 0 — a zero in a price field claims the stock is worth nothing');
  eq(sail.price, 193, 'the cell that WAS filled still parses');

  const itc = r.rows.find((x) => x.symbol === 'ITC');
  eq(itc.fairValue, 310.5, 'a fair value parses');
  eq(itc.upsidePct, 16.5, 'and a percentage loses its sign but not its value');
  eq(itc.name, 'ITC Ltd', 'the company name comes through');
}

// ── @test:unit — the footer row of a spreadsheet is not a stock ──────────────
{
  const r = P.parse('Symbol,Price\nITC,266\nTOTAL,999');
  eq(r.rows.length, 1, 'a TOTAL line is dropped');
  eq(r.rows[0].symbol, 'ITC', 'the real row survives');
  ok(!r.rows.some((x) => x.symbol === 'TOTAL'),
     'storing TOTAL would create a symbol that never resolves and reads as missing data forever');
}

// ── @test:unit — a header is required, and its absence is said plainly ───────
{
  const r = P.parse('ITC\t266\nSAIL\t193');
  eq(r.ok, false, 'a paste with no recognisable header is refused');
  ok(/no symbol column/.test(r.reason), 'and the reason says what was missing');
  ok(/Copy the table including its header row/.test(r.reason), 'and what to do about it');
  eq(P.parse('').ok, false, 'an empty paste is refused too');
}

// ── @test:unit — unknown symbols are rejected, listed, not dropped ───────────
{
  const known = { has: (s) => s === 'ITC' };
  const r = P.parse('Symbol,Price\nITC,266\nNOTREAL,10', { known });
  eq(r.rows.length, 1, 'only the known symbol is kept');
  eq(r.rejects.length, 1, 'the unknown one is reported');
  eq(r.rejects[0].symbol, 'NOTREAL', 'by name');
  ok(/not in the stock universe/.test(r.rejects[0].reason), 'with the reason');

  const dup = P.parse('Symbol,Price\nITC,266\nITC,270');
  eq(dup.rows.length, 1, 'a repeated symbol is taken once');
  ok(/more than once/.test(dup.rejects[0].reason), 'and the duplicate is reported, not silently merged');
}

/* ── @test:regression — an import must not wipe what it was not asked about ───
 *
 * The file already holds thirteen verified symbols. An import that replaces the
 * store to add fourteen unverified ones is a downgrade wearing a success message. */
{
  const existing = {
    market: 'India',
    stocks: {
      EMIL: { verifiedAt: '2026-08-25', name: 'ELECTRONICS MART', propicks: [{ x: 1 }], sourceUrl: 'u' },
      ITC: { verifiedAt: '2026-08-25', name: 'OLD NAME', propicks: [{ y: 2 }] },
    },
  };
  const { store, added, updated, untouched } =
    P.merge(existing, P.parse(TSV).rows, '2026-09-01');

  eq(untouched.length, 1, 'EMIL was not in the paste');
  ok(store.stocks.EMIL, 'and is still in the store');
  eq(store.stocks.EMIL.verifiedAt, '2026-08-25', 'with its verification date intact');
  eq(added.join(','), 'SAIL', 'SAIL is new');
  eq(updated.join(','), 'ITC', 'ITC was already there');

  eq(store.stocks.ITC.verifiedAt, '2026-08-25',
     'an existing verification is carried over — a paste does not un-verify a row');
  eq(store.stocks.ITC.propicks.length, 1, 'and its existing picks are preserved');
  eq(store.stocks.SAIL.verifiedAt, null,
     'but a freshly pasted row is NOT marked verified — copying a table is not checking it');
  eq(store.stocks.SAIL.source, 'clipboard paste', 'and it says where it came from');
}

// ── @test:unit — nulls survive the trip into the stored shape ───────────────
{
  const { store } = P.merge({}, P.parse(TSV).rows, '2026-09-01');
  const sail = store.stocks.SAIL;
  eq(sail.priceRange.low, null, 'an unknown 52-week low stays null in the stored row');
  eq(sail.fairValue.price, null, 'and so does an unknown fair value');
  eq(sail.fairValue.label, 'not in the paste', 'with a label that says why rather than a blank');
  eq(store.stocks.ITC.priceRange.current, 266.6, 'known numbers are stored as numbers');
}

// ── @test:unit — the number parser ──────────────────────────────────────────
{
  eq(P.num('₹1,234.50'), 1234.5, 'currency and thousands separators are stripped');
  eq(P.num('16.5%'), 16.5, 'a percent sign is stripped');
  eq(P.num(''), null, 'empty is null');
  eq(P.num('—'), null, 'an em dash is null');
  eq(P.num('N/A'), null, 'N/A is null');
  eq(P.num('0'), 0, 'a real zero is still zero — only ABSENCE is null');
}

console.log(`\n${n} assertions passed`);
