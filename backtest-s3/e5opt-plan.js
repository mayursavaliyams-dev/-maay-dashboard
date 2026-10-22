#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/e5opt-plan.js — T222 E5 OPTIONS part, fetch planning (0 Dhan calls).
 * Reads the E5 UNDERLYING trades.csv (STRATEGY-S3-E5 v1 §4: months with trades only) and plans the Dhan
 * rollingoption requests for the index months that have an E5 trade.
 *
 * The option leg is the NEAREST monthly — STRATEGY-S3-E5 §4 "≥ 3 calendar days left → expiryCode 1, else 2": an
 * entry in the last days of month Y re-centres to the next monthly, so the month's and the next month's
 * monthlies are both asked. One request per instrument × month × code × CE/PE × strike (ATM−2 … ATM+2):
 *   code 1 = the nearest monthly of month Y (Y's own monthly when Y is a monthly month, Y+1's monthly when Y
 *   is a weeklies-only month — the Dhan monthly list then starts at Y+1's nearest monthly);
 *   code 2 = one step further: asked only when the last-days entry can re-centre past the nearest monthly to
 *   the one after it (a monthly month whose next month is monthly too, or two consecutive weeklies-only months
 *   whose nearest-monthly month is followed by a monthly month).
 *
 * The month-level kind (monthly month vs weeklies-only month) is NOT readable from the raw bhavcopy D.expiries
 * — it records each expiry only on its own expiry day, so a weekly month lists 4–5 dates and a monthly month 1
 * (MEASURED 2026-10-22: NIFTY 2024-03 lists 03-07/14/21/28; FINNIFTY 2024-03 lists 03-26 only; from 2025-06
 * NIFTY lists weeklies all year while FINNIFTY / MIDCPNIFTY list one monthly all year). The kind therefore
 * comes from the data-lake L2 table expiry_calendar (T251, built from the raw NSE archives with the build_l2.py
 * rule): the month's LAST-LISTED expiry is marked 'monthly' iff the month listed exactly one FUTURE (a monthly
 * month); a weeklies-only month's last-listed expiry is the NEXT month's monthly, so the month has ≥ 1 row of
 * kind 'weekly'. Month kind = 'weekly' iff any expiry listed in that month carries kind 'weekly', else
 * 'monthly'. (Weeklies-only months are measurable only where the exchange listed a WEEKLY: NIFTY 2019–2024 +
 * selected 2025 months, BANKNIFTY 2016–2024, FINNIFTY 2021–2024, MIDCPNIFTY 2022–2024 — the exchange moved to
 * ALL-MONTHLY from 2025, so a month with no weekly row in 2025+ is a monthly month.)
 *
 * UNFETCHABLE (a month gets 10 counted tasks, no request): a weeklies-only month whose nearest-monthly month
 * (Y+1) is ALSO weeklies-only and not measured monthly — the rollingoption answer for code 1 is the nearest
 * monthly offer Dhan can serve, which is the month after; that case does not occur in the measured calendar
 * (no two consecutive weeklies-only months of the same instrument since 2019). The pre-horizon months before
 * Dhan's first measured index option (NIFTY 2020-07, BANKNIFTY/FINNIFTY 2021-06, MIDCPNIFTY 2021-12 = EXP_FROM)
 * are skipped by the EXP_FROM filter, never unfetchable. A Dhan request that misses the offer answers empty;
 * the sim marks those trades unmeasured — counted, not fetched, never guessed around.
 * No stock-options part: Dhan has no rolling stock-option series; the E5 option sim is index-only, per §4.
 *
 *   node backtest-s3/e5opt-plan.js --trades data-s3/out/<tag>/trades.csv [--dry]  → writes data-s3/e5opt-plan.json
 */
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const D = require('./data.js');
const F = require('./fetch-options.js');

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const TRADES = opt('--trades', null);
const OUT = path.join(ROOT, 'data-s3', 'e5opt-plan.json');
const KINDS = path.join(ROOT, 'data-s3', 'e5opt-kinds.json');
const STRIKES = [-2, -1, 0, 1, 2];
const INDEX4 = ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY'];
const EXP_FROM = F.FROM;   // the index underlying 1-min starts (measured 2026-10-13) — no signal before it

const addYm = (ym, k) => { const [y, m] = ym.split('-').map(Number); const t = m - 1 + k; return `${y + Math.floor(t / 12)}-${String((t % 12 + 12) % 12 + 1).padStart(2, '0')}`; };

/** month-level kind per index instrument, from the L2 expiry_calendar table (T251): 'weekly' iff any expiry
    listed in the month carries kind 'weekly' (L2 rule: those exist only in a weeklies-only month), else
    'monthly'. The L2 builder's old-horizon rows carry non-YYYY-MM ym keys ('12-05-3') — drop them; only
    20xx months feed the plan. Cached in data-s3/e5opt-kinds.json. → { NIFTY: { '2024-03': 'weekly', … } } */
function kindsFromL2() {
  if (fs.existsSync(KINDS)) return JSON.parse(fs.readFileSync(KINDS, 'utf8')).k;
  const dir = path.join(D.DS3, 'lake', 'parquet', 'expiry_calendar');
  if (!fs.existsSync(dir)) throw new Error('no data-s3/lake/parquet/expiry_calendar — build the lake first (T251)');
  /* the Python helper is written to a .py file (multi-line `python -c` does not survive the Windows command
     line) and run — the same DuckDB + lake source build_l2.py reads */
  const pyScript = path.join(ROOT, 'data-s3', 'tmp-e5opt-kinds.py');
  const py = `import duckdb, json, re
con = duckdb.connect()
sql = """
SELECT sym, substr(expiry::VARCHAR, 1, 7) AS ym,
       bool_or(kind = 'weekly') AS wk
FROM read_parquet(${JSON.stringify(path.join(dir, '*', 'part.parquet').replace(/\\/g, '/'))})
WHERE sym IN (${INDEX4.map((s) => `'${s}'`).join(', ')})
GROUP BY sym, ym
"""
res = {}
for sym, ym, wk in con.sql(sql).fetchall():
    if not re.match(r'^20\\d\\d-', ym): continue        # drop the L2 builder's old-horizon '12-05-3'-style keys
    res.setdefault(sym, {})[ym] = 'weekly' if wk else 'monthly'
print(json.dumps(res))
`;
  fs.writeFileSync(pyScript, py);
  const out = execSync(`python ${JSON.stringify(pyScript)}`, { maxBuffer: 1 << 29, encoding: 'utf8' });
  const j = JSON.parse(out.trim().split('\n').pop());
  fs.writeFileSync(KINDS, JSON.stringify({ builtAt: new Date().toISOString(), source: 'data-s3/lake/parquet/expiry_calendar (build_l2.py rule; kind of the LAST-LISTED expiry of the month)', k: j }, null, 1));
  return j;
}

/** codes of ONE instrument-month from the kind map (see the file header for the rule). Pure:
    (ym, getKind) → { codes: [n], why } */
function codesOf(ym, getKind) {
  const Y = getKind(ym), Y1 = getKind(addYm(ym, 1)), Y2 = getKind(addYm(ym, 2));
  if (Y === 'monthly') {
    if (Y1 === 'monthly') return { codes: [1, 2], why: `${ym} is a MONTHLY month (code 1 = ${ym}'s monthly) and ${addYm(ym, 1)} is monthly too → the last-days entry re-centres to the ${addYm(ym, 1)} monthly (code 2)` };
    return { codes: [1], why: `${ym} is a MONTHLY month → code 1 only (${addYm(ym, 1)} is not a measured monthly month)` };
  }
  if (Y === 'weekly') {
    if (Y1 === 'monthly') return { codes: [1], why: `${ym} is a WEEKLY month → the nearest monthly = the ${addYm(ym, 1)} monthly (code 1); no second step (${addYm(ym, 1)} monthly, ${addYm(ym, 2)} ${Y2 || 'not measured'})` };
    if (Y2 === 'monthly') return { codes: [1, 2], why: `${ym} WEEKLY, ${addYm(ym, 1)} WEEKLY too; the last-days re-centre lands on the ${addYm(ym, 2)} monthly → codes 1 + 2` };
    return { codes: [1], why: `${ym} + ${addYm(ym, 1)} both WEEKLY months, no measured monthly offer after them → code 1 only (the nearest monthly Dhan serves); the sim marks any last-days trades unmeasured` };
  }
  /* Y has no L2 row: a pre-horizon month (no F&O listing measured) or a month after the measured series ends.
     If the next month IS measured monthly the nearest monthly of Y sits there (code 1, the last-days entry
     re-centres into it); otherwise no measured offer → unfetchable. */
  if (Y1 === 'monthly') return { codes: [1], why: `${ym} not measured (pre-horizon) → the nearest monthly = the ${addYm(ym, 1)} monthly (code 1)` };
  return { codes: [], why: `${ym} + ${addYm(ym, 1)}: no measured monthly expiry offer (UNFETCHABLE, pre-horizon) — no guessed code; the sim marks these trades unmeasured` };
}

function plan(tradesCsv, kinds) {
  const K = kinds || kindsFromL2();
  /* the distinct instrument-month units that have an E5 trade; index rows only */
  const units = new Map();
  for (const line of tradesCsv.split('\n').slice(1)) {
    if (!line) continue;
    const c = line.split(','); const sym = c[2], date = c[3];
    if (sym === 'SENSEX') continue;        // SENSEX is descriptive-only (§1) → not in the fetch
    if (!INDEX4.includes(sym)) continue;   // stock-option premiums are not fetchable on Dhan
    const ym = date.slice(0, 7);
    if (!EXP_FROM[sym] || ym < EXP_FROM[sym]) continue;   // the underlying 1-min starts there → no signal before it
    const key = `${sym}|${ym}`;
    units.set(key, (units.get(key) || 0) + 1);   // trade count per unit (report + fetch order)
  }
  const tasks = [];
  for (const [u, trades] of units) {
    const [sym, ym] = u.split('|');
    const map = K[sym] || {};
    const { codes, why } = codesOf(ym, (m) => map[m] || null);
    for (const code of codes) for (const type of ['CE', 'PE']) for (const off of STRIKES) tasks.push({ sym, ym, code, fetchable: true, why, trades, type, off });
    if (!codes.length) for (const type of ['CE', 'PE']) for (const off of STRIKES) tasks.push({ sym, ym, code: null, fetchable: false, why, trades, type, off });
  }
  const byYear = {};
  for (const t of tasks) if (t.fetchable) byYear[t.ym.slice(0, 4)] = (byYear[t.ym.slice(0, 4)] || 0) + 1;
  const unfetch = tasks.reduce((a, t) => a + (t.fetchable ? 0 : 1), 0);
  return { tasks, byYear, units: units.size, instruments: INDEX4, totals: { fetchable: tasks.length - unfetch, unfetchable: unfetch, units: units.size } };
}

function main() {
  if (!TRADES) { console.log('usage: --trades data-s3/out/<tag>/trades.csv [--dry]'); return; }
  const csv = fs.readFileSync(TRADES, 'utf8');
  const p = plan(csv);
  const fetchable = p.totals.fetchable, unfetch = p.totals.unfetchable;
  console.log(`E5 options fetch plan (month-level calendar = lake L2 expiry_calendar kinds; §4 nearest-monthly, code 2 when the last-days entry re-centres): ${p.units} index instrument-months → ${fetchable} fetchable requests + ${unfetch} unfetchable (no measured monthly offer → unmeasured in the sim)`);
  for (const [y, n] of Object.entries(p.byYear).sort()) console.log(`  ${y}: ${n}`);
  if (args.includes('--dry')) { console.log('dry run, nothing written'); return; }
  fs.writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), tradesFile: TRADES, ...p }, null, 1));
  console.log(`wrote ${OUT} — ${fetchable} requests ≈ ~${fetchable + Math.round(fetchable / 40)} Dhan calls with the 504 pieces`);
}

if (require.main === module) main();
module.exports = { plan, codesOf, kindsFromL2, addYm, STRIKES, INDEX4, EXP_FROM };
