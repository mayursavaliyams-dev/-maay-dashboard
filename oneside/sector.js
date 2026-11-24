'use strict';
/**
 * oneside/sector.js — NSE sector of an F&O stock for the ONE-SIDE board / sector strip (Claude chat 24-11, S2 ask).
 * Source: market-data/india_stock_master.json (NSE sector map). Order: `sector` → `nse_industry` (NSE's own
 * industry/sector name, used when `sector` is blank) → null. A symbol not in the master stays null ("—" in the UI);
 * nothing is guessed.
 */
const path = require('path');
// manual: no NSE master row (Claude chat ORDER-1845 D). Used only when the master has no sector.
const MANUAL = { ICICILIFE: 'Financial Services' };
let MAP = null;
function load(file) {
  const m = new Map();
  const rows = require('../safe-write').readJsonSync(file || path.join(__dirname, '..', 'market-data', 'india_stock_master.json'), { fallback: [] });
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || !r.nse_symbol) continue;
    const s = (r.sector && String(r.sector).trim()) || (r.nse_industry && String(r.nse_industry).trim()) || null;
    m.set(String(r.nse_symbol).toUpperCase(), s);
  }
  return m;
}
function sectorOf(sym, file) {
  if (!MAP || file) MAP = load(file);
  const k = String(sym || '').toUpperCase();
  return MAP.get(k) || (!file && MANUAL[k]) || null;
}
module.exports = { sectorOf, load, _reset: () => { MAP = null; } };
