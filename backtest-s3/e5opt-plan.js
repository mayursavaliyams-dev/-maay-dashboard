#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/e5opt-plan.js — T222 E5 OPTIONS part, fetch planning (0 Dhan calls).
 * Reads the E5 UNDERLYING trades.csv (STRATEGY-S3-E5 v1 §4: months with trades only), plans the rollingoption
 * requests per the frozen spec — index months (NIFTY / BANKNIFTY / FINNIFTY / MIDCPNIFTY):
 *   expiryFlag = the bhavcopy month's flag (WEEK/MONTH, flagOf — the bhavcopy lists what was LIVE that day),
 *   expiryCode: monthly → 1 (nearest); weekly → the month's last bhavcopy expiry, as the 1-based index in Dhan's
 *     expiry list for that month (a request that misses the list → an empty answer, counted not fetched);
 *   strikes ATM−2 … ATM+2, CE + PE, one request per instrument × month × type × strike (2 × 5 = 10 / index month).
 *   No stock-options part: Dhan has no rolling stock-option series; the E5 option sim is index-only, per the §4
 *   ATM CE / PE at the entry minute.
 * Writes data-s3/e5opt-plan.json {tasks[], byYear, totals} — input of e5opt-fetch.js.
 *   node backtest-s3/e5opt-plan.js --trades data-s3/out/<tag>/trades.csv [--dry]
 */
const fs = require('fs');
const path = require('path');
const D = require('./data.js');

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const TRADES = opt('--trades', null);
const OUT = path.join(ROOT, 'data-s3', 'e5opt-plan.json');
const STRIKES = [-2, -1, 0, 1, 2];
const INDEX4 = ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY'];

function plan(tradesCsv) {
  const EXP = D.expiries();
  const flagOf = require('./fetch-options.js').flagOf;
  /* month → its expiries from the bhavcopy (what was listed that month) */
  const expByMonth = (sym) => {
    const m = new Map(); for (const d of (EXP.index.get(sym) || [])) { const ym = d.slice(0, 7); if (!m.has(ym)) m.set(ym, []); m.get(ym).push(d); }
    return m;
  };
  /* the distinct instrument-month units that have an E5 trade; index rows only */
  const units = new Map();
  for (const line of tradesCsv.split('\n').slice(1)) {
    if (!line) continue;
    const c = line.split(','); const sym = c[2], date = c[3];
    if (sym === 'SENSEX') continue;        // SENSEX is descriptive-only (§1) → not in the fetch
    if (!INDEX4.includes(sym)) continue;   // stock-option premiums are not fetchable on Dhan
    const key = `${sym}|${date.slice(0, 7)}`;
    units.set(key, (units.get(key) || 0) + 1);   // trade count per unit (report + fetch order)
  }
  const tasks = [];
  for (const [u, trades] of units) {
    const [sym, ym] = u.split('|');
    const exps = expByMonth(sym).get(ym) || [];
    const flag = flagOf(sym, EXP)(`${ym}-01`);
    /* expiryCode: monthly → 1 (nearest). Weekly → the month's last bhavcopy expiry, 1-based index into Dhan's
       expiry list for that month. Pre-2019 weekly and pre-launch months may list an expiry Dhan no longer has:
       the request still goes (an empty answer is stored, counted not fetched — never guessed around). */
    let code = 1;
    if (flag === 'WEEK') code = exps.length;   // last bhavcopy expiry of the month, 1-based index
    for (const type of ['CE', 'PE']) for (const off of STRIKES) tasks.push({ sym, ym, exps: exps.length, flag, code, trades, type, off });
  }
  const byYear = {};
  for (const t of tasks) byYear[t.ym.slice(0, 4)] = (byYear[t.ym.slice(0, 4)] || 0) + 1;
  return { tasks, byYear, units: units.size, instruments: INDEX4 };
}

function main() {
  if (!TRADES) { console.log('usage: --trades data-s3/out/<tag>/trades.csv'); return; }
  const csv = fs.readFileSync(TRADES, 'utf8');
  const p = plan(csv);
  console.log(`E5 options fetch plan: ${p.units} index instrument-months → ${p.tasks.length} requests (2 × 5 × 2)`);
  for (const [y, n] of Object.entries(p.byYear).sort()) console.log(`  ${y}: ${n}`);
  if (args.includes('--dry')) { console.log('dry run, nothing written'); return; }
  fs.writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), tradesFile: TRADES, ...p }, null, 1));
  console.log(`wrote ${OUT}`);
}

if (require.main === module) main();
module.exports = { plan, STRIKES, INDEX4 };
