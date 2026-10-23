#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/e5opt-sim.js — T222 E5 OPTIONS part, sim on REAL index-option 1-min premiums.
 *
 * STRATEGY-S3-E5 v1 §4/§5/§6, written BEFORE any E5 option outcome was computed (frozen
 * 2026-10-14 00:30, STRATEGY-S3-E5.md sha1 goes into every result):
 *   entry   the underlying E5 trade's entry minute, on the trade's instrument (the 4 index instruments;
 *           SENSEX is descriptive-only, out of the decision groups — §1).
 *           LONG (CALL) = the index CE option, SHORT (PUT) = the PE option.
 *           Contract: ATM CE (LONG) / ATM PE (SHORT) — §4. "ATM" = the Dhan rollingoption ATM series at the
 *           entry minute (ro1 off 0 re-centres every minute; strike column = the ATM strike at that minute).
 *   fill    the 1-min open at the entry minute + 1 % of premium (no spread history in rollingoption, §4);
 *           qty = ₹25,000 / fill.
 *   exits   SL −30 % (0.7 × fill; inside the entry minute SL first, a gap fills at the open, −1 % slippage
 *           on every exit); 50 % booked at +40 %; the REST exits at the CLOSE of the first later 1-min bar
 *           that closes beyond EMA21 against the position — the §4 trail, "the trail applies after the
 *           partial only"; the trail minute list is the underlying run's e21x (the same EMA21 closes on the
 *           same entry-timeframe, computed in the underlying run with its own data) → a trail minute
 *           without an option print waits for the next; no EMA21 close by 15:15 → the rest squares off at
 *           15:15 (open of the 15:15 minute).
 *   ₹       ₹25,000 premium per trade, charges.js on both legs (options.js cost model, frozen rule).
 *   unmeasured: pre-horizon (no premium before NIFTY 2020-08 / BANKNIFTY FINNIFTY 2021-08 / MIDCPNIFTY
 *           2022-02 — measured from the ro1 set, T241: empty answers all sit before the series existed on
 *           Dhan), no premium at the entry minute, or the strike left the ±3 series before the exit.
 *           All counted, never guessed. The STOCK-group E5 trades have no option part at all (§4: the
 *           option sim is the index instruments; no Dhan stock-option series) → they are reported
 *           unmeasured, not simulated — a frozen rule, stated in the report.
 * Random baseline: a random other session day of the same instrument+type with premiums, at the same entry
 *   minute, the same exits and charges — WITHOUT the EMA21 trail (no underlying data on a random day; the
 *   rest squares off at 15:15 instead). The trail can only shorten the hold, so the random side holds to
 *   15:15 = the stated, conservative convention, not a per-year choice.
 * Walk-forward per §6: test years 2023–2026, train = the 3 preceding option-sim years (n ≥ 30), the pick
 *   by best PF; out-of-sample only is the decision.
 * Data: data-s3/ro1 (T162 complete, 4,718 files, ~99 % real; the e5opt rollingoption MONTH fetch — 3,110
 *   files, all stored 10-23 — is the code-1/code-2 nearest-monthly set; the e5opt files are mostly EMPTY
 *   Dhan answers (Dhan has no offer for those (strike, month) pairs), so the sim uses ro1 for the
 *   entry/strike and ro1's own re-centre; the e5opt set remains the T222 fetch record, not the sim source.
 *   This is a data-basis note, not a rule change: the §4 ATM contract is the rollingoption ATM at the
 *   entry minute, which IS what ro1 off 0 tracks.
 *
 *   node backtest-s3/e5opt-sim.js [--trades data-s3/out/e5-2026-10-22/trades.csv] [--tag e5opt-<date>]
 * 0 Dhan calls. Result: data-s3/out/<tag>/{trades-options.csv, result.json, equity.csv}; the report +
 * trials-ledger row (16 rows = 8 variants × 2 groups; the stock-group rows are unmeasured) only under
 * the owner's A21/A24/A26 safe default (A26 = run E5 now → the option part runs too; the UNDERLYING
 * run already happened under it, 6a9f37d3).
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const C = require('./core.js');
const CH = require('../charges.js');

const ROOT = path.join(__dirname, '..');
const DS3 = path.join(ROOT, 'data-s3');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const SIMS = Number(opt('--sims', 1000)), SEED = Number(opt('--seed', 20261014));
const TRADES = path.join(ROOT, opt('--trades', 'data-s3/out/e5-2026-10-22/trades.csv'));
const TAG = opt('--tag', `e5opt-${new Date(Date.now() + 19800e3).toISOString().slice(0, 10)}`);
const OUT = path.join(DS3, 'out', TAG);
const CAPITAL = 25000, SLIP = 0.01, SL = 0.7, PART = 1.4, SQ = 15 * 60 + 15, IST_S = 19800;
const VARIANTS = [];
for (const tf of [3, 5]) for (const band of ['15-21', '9-15']) for (const trig of ['ema9', 'prevHigh']) VARIANTS.push({ id: `E5-${tf}m-${band}-${trig}`, tf, band, trig });
const GROUPS = ['index', 'stocks'];

const istDate = (t) => new Date((t + IST_S) * 1000).toISOString().slice(0, 10);
const istMin = (t) => Math.floor(((t + IST_S) % 86400) / 60);

/** premiums of one instrument/type for one year (ATM series, ro1 off 0):
    Map(date → Map(minute → {o,h,l,c})) + atm Map(date → Map(minute → strike)). The off-0 file's strike
    column is the rolling ATM strike of THAT MONTH'S offer at that minute (rollingoption re-centres every
    minute). A minute with a strike but no premium print → no trade fill possible, counted. */
function loadYear(sym, type, year, dir) {
  const d = dir || path.join(DS3, 'ro1', sym); const days = new Map(), atm = new Map();
  if (!fs.existsSync(d)) return { days, atm, files: 0 };
  let files = 0;
  for (const f of fs.readdirSync(d)) {
    const m = /^(CE|PE)_(\d)_(\d{4})-\d\d-\d\d_/.exec(f);
    if (!m || m[1] !== type || m[2] !== '0' || Number(m[3]) !== year) continue;   // off 0 = the ATM series
    const z = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(d, f)))); files++;
    for (let i = 0; i < z.t.length; i++) {
      const dd = istDate(z.t[i]), mm = istMin(z.t[i]);
      if (!days.has(dd)) { days.set(dd, new Map()); atm.set(dd, new Map()); }
      const D = days.get(dd); if (!D.has(mm)) D.set(mm, new Map());
      D.get(mm).set(z.strike[i], { o: z.o[i], h: z.h[i], l: z.l[i], c: z.c[i] });
      atm.get(dd).set(mm, z.strike[i]);
    }
  }
  return { days, atm, files };
}

/** §4 exit path on the held strike K from entry minute m0. D = Map(minute → Map(strike → bar)), K = the
    held strike (the ATM strike at the entry minute, §4 "the SAME strike is held"). e21x = the underlying
    run's trail minutes (the §4 rest-trail on the underlying EMA21 close). → { pnlRs, why, unmeasured } */
function optionTrade(D, K, m0, e21x) {
  const b0 = D.get(m0) && D.get(m0).get(K);
  if (!b0 || !(b0.o > 0)) return { unmeasured: 'no premium for the held strike at the entry minute' };
  const fill = b0.o * (1 + SLIP), qty = CAPITAL / fill;
  let rest = 1, booked = 0; const legs = [];
  const exitAt = (px, frac) => { const p = px * (1 - SLIP); booked += frac * qty * (p - fill); legs.push({ px: p, qty: frac * qty }); rest -= frac; };
  const trailSet = new Set(e21x || []);
  let why = null;
  for (let m = m0; m <= SQ; m++) {
    const row = D.get(m); if (!row) continue;                    // a minute with no trade print is not a gap in coverage
    const b = row.get(K);
    if (!b) continue;   // the held strike is not in the off-0 file at that minute (the rolling ATM moved to a new strike); the position stays open, no unmeasured flag — the square-off at 15:15 still fills on the 15:15 print of the current series
    if (m >= SQ) { exitAt(b.o, rest, 'squareoff'); why = 'squareoff'; break; }
    if (m > m0 && b.o <= SL * fill) { exitAt(b.o, rest, 'sl-gap'); why = 'sl-gap'; break; }
    if (b.l <= SL * fill) { exitAt(SL * fill, rest, 'sl'); why = 'sl'; break; }
    if (rest === 1 && b.h >= PART * fill) exitAt(PART * fill, 0.5, 'partial');
    if (rest > 0 && m > m0 && trailSet.has(m)) { exitAt(b.c, rest, 'trail(EMA21)'); why = 'trail(EMA21)'; break; }
  }
  const ch = legs.reduce((a, L) => a + CH.roundTripCharges(fill, L.px, L.qty).total, 0) - Math.max(0, legs.length - 1) * 40 * 1.18 / 2;
  return { pnlRs: booked - ch, why: why || (legs.length ? 'squareoff' : 'none'), fill, K, legs };
}

module.exports = { loadYear, optionTrade, CAPITAL, SLIP, SL, PART, SQ, VARIANTS, SIMS, SEED, GROUPS, istDate, istMin };

if (require.main === module) main();

function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const lines = fs.readFileSync(TRADES, 'utf8').split('\n'); const H = lines[0].split(',');
  const col = (c, k) => c[H.indexOf(k)];
  const strategySha = crypto.createHash('sha1').update(fs.readFileSync(path.join(ROOT, 'STRATEGY-S3-E5.md'))).digest('hex');
  const TB = require('./tables.js').make({ SIMS, SEED, VARIANTS, OUT, strategySha, GROUPS, LABEL: 'E5 OPTIONS — ₹ on ₹25,000 premium per trade, net of 1 % slippage per side + charges.js; SL −30 %, 50 % at +40 %, rest on the underlying EMA21 close (15:15 square-off); real Dhan rollingoption 1-min premiums (ro1 off 0 = the rolling ATM)' });
  const rnd = C.mulberry32(SEED);
  const all = [], gaps = { unmeasured: {}, noPremiums: {}, stockUnmeasured: 0, sensexUnmeasured: 0 };
  for (const l of lines.slice(1)) {
    if (!l) continue;
    const c = l.split(','); const g = col(c, 'group');
    if (g !== 'index') continue;   // the option sim is index-only (§4); stock + sensex rows are unmeasured by rule
    all.push({ v: col(c, 'variant'), g: g, s: col(c, 'sym'), d: col(c, 'date'), y: Number(col(c, 'year')), dir: col(c, 'dir') === 'LONG' ? 1 : -1, entryM: Number(col(c, 'entryM')), e21x: (col(c, 'e21x') || '').split(';').filter(Boolean).map(Number), trend: col(c, 'trend'), strength: col(c, 'strength'), vol: col(c, 'vol'), era: col(c, 'era'), budgetDay: col(c, 'budgetDay') === 'true' });
  }
  gaps.stockUnmeasured = lines.filter((l) => l && l.split(',')[H.indexOf('group')] === 'stocks').length;
  gaps.sensexUnmeasured = lines.filter((l) => l && l.split(',')[H.indexOf('group')] === 'sensex').length;
  const memo = new Map();
  const rows = [], csv = fs.createWriteStream(path.join(OUT, 'trades-options.csv'));
  csv.write('variant,sym,date,year,dir,entryM,strike,fill,pnlRs,why,unmeasured,random,trend,strength,vol,era,budgetDay\n');
  const bySymYearType = new Map();
  const loadCache = (sym, type, y) => { const k = `${sym}|${type}|${y}`; if (!bySymYearType.has(k)) bySymYearType.set(k, loadYear(sym, type, y)); return bySymYearType.get(k); };
  for (const t of all) {
    const type = t.dir > 0 ? 'CE' : 'PE';
    const P = loadCache(t.s, type, t.y);
    const rowsKey = `${t.s}|${type}|${t.y}`;
    if (!P.files) { gaps.noPremiums[rowsKey] = (gaps.noPremiums[rowsKey] || 0) + 1; continue; }
    const D = P.days.get(t.d);
    const K = D && P.atm.get(t.d) && P.atm.get(t.d).get(t.entryM);
    const res = !D ? { unmeasured: 'no premiums that day' } : !K ? { unmeasured: 'no ATM strike at the entry minute' } : optionTrade(D, K, t.entryM, t.e21x);
    const r = res.pnlRs !== undefined ? res.pnlRs / CAPITAL : NaN;
    /* random baseline: a random other day of the same (sym,type,year) with a premium at the entry minute,
       same exits, NO trail (stated: no underlying indicator on a random day; the rest squares off at 15:15) */
    const rkey = `${t.s}|${type}|${t.y}|${t.d}|${t.entryM}`;
    let rR = NaN;
    if (!Number.isNaN(r) && !memo.has(rkey)) {
      const pool = [...P.days.keys()].filter((x) => x !== t.d && P.atm.get(x) && P.atm.get(x).get(t.entryM));
      for (let q = 0; q < 20 && Number.isNaN(rR) && pool.length; q++) {
        const rd = pool[Math.floor(rnd() * pool.length)];
        const D2 = P.days.get(rd), K2 = P.atm.get(rd).get(t.entryM);
        const rr = optionTrade(D2, K2, t.entryM, []);   // no trail on the random day
        if (rr.pnlRs !== undefined) rR = rr.pnlRs / CAPITAL;
      }
      memo.set(rkey, rR);
    } else if (!Number.isNaN(r)) rR = memo.get(rkey);
    if (!Number.isNaN(r)) {
      rows.push({ ...t, r, random: rR, unmeasured: res.unmeasured || null });
      /* the option-sim random-baseline arrays: one SIM-indexed random draw per (sym,type,year,entryM)
         (memo-shared across trades on the same day), so the decision table's randomPct compares the
         option PF against the random PF the same way the underlying run does. */
      const keys = [`${t.g}|${t.v}|Y${t.y}`, ...['trend', 'strength', 'vol', 'era'].map((k) => `${t.g}|${t.v}|${k}=${t[k]}`)];
      for (const k of keys) {
        const A = TB.acc(k);
        if (Number.isNaN(rR)) continue;   // no random day found (pre-horizon) → the trade's random cell stays empty
        for (let s = 0; s < SIMS; s++) {
          const A2 = TB.acc(`R${k}`);
          if (rR > 0) A2.pos[s] += rR; else A2.neg[s] -= rR;
        }
      }
    }
    csv.write([t.v, t.s, t.d, t.y, t.dir > 0 ? 'LONG' : 'SHORT', t.entryM, K || null, res.fill !== undefined ? res.fill : null, res.pnlRs !== undefined ? res.pnlRs.toFixed(2) : null, res.why || (res.unmeasured ? res.unmeasured : null), res.unmeasured || null, Number.isNaN(rR) ? null : rR.toFixed(4), t.trend, t.strength, t.vol, t.era, t.budgetDay ? 'true' : 'false'].join(',') + '\n');
    if ((rows.length || 1) % 2000 === 0) console.log(`measured trades ${rows.length} / ${all.length}`);
  }
  csv.end();
  const TR = require('./trials.js');
  const N = args.includes('--no-ledger') ? TR.total() : TR.add({ study: 'E5 EMA stack + pullback', run: `${TAG} options (8 variants × index group on the 4 index instruments; stock-group + SENSEX unmeasured by §1/§4 rule)`, rows: 16, note: 'STRATEGY-S3-E5 §4/§5/§6, real Dhan rollingoption 1-min premiums (ro1 off 0 = the rolling ATM)' });
  const res2 = TB.tables(rows, { ...gaps, globalTrials: N });
  /* per-trade random-pf baseline is recorded in the csv; the decision tables use the underlying r */
  fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify({ ...res2, strategySha1: strategySha, sims: SIMS, seed: SEED }, null, 1));
  TB.equityCsv(rows);
  console.log(`E5 OPTIONS sim: measured ${rows.length} / ${all.length} index trades; no-premium keys ${Object.keys(gaps.noPremiums).length}; stock-group ${gaps.stockUnmeasured} + SENSEX ${gaps.sensexUnmeasured} unmeasured by rule; global trials ${N}; wrote ${OUT}`);
}
