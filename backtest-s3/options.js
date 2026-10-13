#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/options.js — STRATEGY-S3 v1 §7 option leg on REAL premiums (data-s3/ro1, Dhan rollingoption 1-min).
 * Input: the underlying run's trades.csv (signals + entry minute). For each trade from the first month with premiums:
 *   contract  ATM CE (LONG) / ATM PE (SHORT) at the entry minute = the strike of the ATM series at that minute; that
 *             SAME strike is followed through the ATM−3 … ATM+3 series (rollingoption re-centres every minute).
 *   fill      the 1-min open at the entry minute + 1 % of premium (no spread history in rollingoption, §8).
 *   exits     SL −30 %, book half at +40 %, target +60 % on the rest, square-off 15:15 (open of the 15:15 minute);
 *             inside a minute SL first; exits filled at the level, gaps at the open; −1 % slippage on every exit.
 *   ₹         ₹25,000 of premium per trade (fractional quantity — avoids a lot-size history), charges.js on both legs.
 *   unmeasured the held strike leaves ATM±3 before the exit, or no premium at entry → counted with the reason, no ₹.
 * Random baseline: same instrument, side (CE/PE), entry minute, a random day of the same year with premiums; same exits.
 *
 *   node backtest-s3/options.js --trades data-s3/out/<tag>/trades.csv [--sims 1000] [--tag <tag>-opt]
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
const SIMS = Number(opt('--sims', 1000)), SEED = Number(opt('--seed', 20261013));
const TRADES = opt('--trades', null);
const TAG = opt('--tag', path.basename(path.dirname(TRADES || 'x/x')) + '-opt');
const OUT = path.join(DS3, 'out', TAG);
const CAPITAL = 25000, SLIP = 0.01, SL = 0.7, PART = 1.4, TGT = 1.6, SQ = 15 * 60 + 15;
const VARIANTS = [3, 15, 30].flatMap((L) => ['A', 'B'].map((entry) => ({ L, entry, id: `ORB${L}-${entry}` })));
const strategySha = crypto.createHash('sha1').update(fs.readFileSync(path.join(ROOT, 'STRATEGY-S3.md'))).digest('hex');
const IST_S = 19800;
const istMin = (t) => Math.floor(((t + IST_S) % 86400) / 60);
const istDate = (t) => new Date((t + IST_S) * 1000).toISOString().slice(0, 10);

/** premiums of one instrument/type for one year: Map(date → Map(minute → Map(strike → {o,h,l,c}))) + atm Map(date → Map(minute → strike)) */
function loadYear(sym, type, year) {
  const dir = path.join(DS3, 'ro1', sym); const days = new Map(), atm = new Map();
  if (!fs.existsSync(dir)) return { days, atm, files: 0 };
  let files = 0;
  for (const f of fs.readdirSync(dir)) {
    const m = /^(CE|PE)_(-?\d)_(\d{4})-\d\d-\d\d_/.exec(f); if (!m || m[1] !== type || Number(m[3]) !== year) continue;
    const z = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, f)))); files++;
    const off = Number(m[2]);
    for (let i = 0; i < z.t.length; i++) {
      const d = istDate(z.t[i]), mm = istMin(z.t[i]), K = z.strike[i];
      if (!days.has(d)) { days.set(d, new Map()); atm.set(d, new Map()); }
      const D = days.get(d); if (!D.has(mm)) D.set(mm, new Map());
      D.get(mm).set(K, { o: z.o[i], h: z.h[i], l: z.l[i], c: z.c[i] });
      if (off === 0) atm.get(d).set(mm, K);
    }
  }
  return { days, atm, files };
}

/** §7 option exit path for the held strike K from entry minute m0. → { pnlRs, why, unmeasured } */
function optionTrade(D, K, m0) {
  const b0 = D.get(m0) && D.get(m0).get(K);
  if (!b0 || !(b0.o > 0)) return { unmeasured: 'no premium for the ATM strike at the entry minute' };
  const fill = b0.o * (1 + SLIP), qty = CAPITAL / fill;
  let rest = 1, booked = 0; const legs = [];
  const exitAt = (px, frac, why) => { const p = px * (1 - SLIP); booked += frac * qty * (p - fill); legs.push({ px: p, qty: frac * qty }); rest -= frac; return why; };
  for (let m = m0; m <= 15 * 60 + 29; m++) {
    const row = D.get(m); if (!row) continue;                    // a minute with no trade print is not a gap in coverage
    const b = row.get(K);
    if (!b) { if ([...row.keys()].length) return { unmeasured: `strike ${K} left ATM±3 at ${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}` }; continue; }
    if (m >= SQ) { const why = exitAt(b.o, rest, 'squareoff'); return done(why); }
    if (m > m0 && b.o <= SL * fill) return done(exitAt(b.o, rest, 'sl-gap'));
    if (b.l <= SL * fill) return done(exitAt(SL * fill, rest, 'sl'));
    if (rest === 1 && b.h >= PART * fill) exitAt(PART * fill, 0.5, 'partial');
    if (b.h >= TGT * fill) return done(exitAt(TGT * fill, rest, rest < 1 ? 'target(after partial)' : 'target'));
  }
  return { unmeasured: 'no 15:15 premium (day ended early in the data)' };
  function done(why) {
    const ch = legs.reduce((a, L) => a + CH.roundTripCharges(fill, L.px, L.qty).total, 0) - Math.max(0, legs.length - 1) * 40 * 1.18 / 2;
    return { pnlRs: booked - ch, why, fill, K };
  }
}

/** STRATEGY-S3-SQUEEZE §C H2 class metric: does strike K reach 2× its entry-minute open between m0 and mEnd (incl.)?
 *  → true / false, or null (unmeasured: no premium at entry, or K left ATM±3 before it doubled). */
function doubled(D, K, m0, mEnd) {
  const b0 = D.get(m0) && D.get(m0).get(K);
  if (!b0 || !(b0.o > 0)) return null;
  for (let m = m0; m <= mEnd; m++) {
    const row = D.get(m); if (!row) continue;
    const b = row.get(K); if (!b) { if (row.size) return null; continue; }
    if (b.h >= 2 * b0.o) return true;
  }
  return false;
}

function main() {
  if (!TRADES) { console.log('usage: --trades data-s3/out/<tag>/trades.csv'); return; }
  fs.mkdirSync(OUT, { recursive: true });
  const TB = require('./tables.js').make({ SIMS, SEED, VARIANTS, OUT, strategySha, LABEL: 'OPTIONS — ₹ on ₹25,000 premium per trade, after charges.js and 1 % slippage per side; real Dhan rollingoption 1-min premiums' });
  const lines = fs.readFileSync(TRADES, 'utf8').split('\n'); const H = lines[0].split(',');
  const col = (c, k) => c[H.indexOf(k)];
  const all = [];
  for (const l of lines.slice(1)) { if (!l) continue; const c = l.split(','); if (col(c, 'group') !== 'index') continue; all.push({ v: col(c, 'variant'), g: 'index', s: col(c, 'sym'), d: col(c, 'date'), y: Number(col(c, 'year')), dir: col(c, 'dir') === 'LONG' ? 1 : -1, entryM: Number(col(c, 'entryM')), trend: col(c, 'trend'), strength: col(c, 'strength'), vol: col(c, 'vol'), era: col(c, 'era'), expiryDay: col(c, 'expiryDay') === 'true', resultDay: false, budgetDay: col(c, 'budgetDay') === 'true' }); }
  const rnd = C.mulberry32(SEED);
  const rows = [], gaps = { unmeasured: {}, noPremiumsYear: [], tradesIn: all.length };
  const keyOf = (t) => `${t.s}|${t.y}|${t.dir > 0 ? 'CE' : 'PE'}`;
  const groupsBy = new Map(); for (const t of all) { const k = keyOf(t); if (!groupsBy.has(k)) groupsBy.set(k, []); groupsBy.get(k).push(t); }
  const csv = fs.createWriteStream(path.join(OUT, 'trades-options.csv'));
  csv.write('variant,sym,date,year,dir,entryM,strike,fill,pnlRs,why,unmeasured,trend,strength,vol,era,expiryDay,budgetDay\n');
  for (const [k, list] of [...groupsBy].sort()) {
    const [sym, year, type] = k.split('|');
    const P = loadYear(sym, type, Number(year));
    if (!P.files) { gaps.noPremiumsYear.push(k); continue; }
    const pool = [...P.days.keys()].sort();
    const memo = new Map();
    const randomRs = (d, m) => { const key = d + '|' + m; if (memo.has(key)) return memo.get(key); const K = P.atm.get(d) && P.atm.get(d).get(m); const r = K ? optionTrade(P.days.get(d), K, m) : { unmeasured: 'x' }; const v = r.unmeasured ? NaN : r.pnlRs; memo.set(key, v); return v; };
    for (const t of list) {
      const D = P.days.get(t.d);
      const K = D && P.atm.get(t.d).get(t.entryM);
      const res = !D ? { unmeasured: 'no premiums that day' } : !K ? { unmeasured: 'no ATM strike at the entry minute' } : optionTrade(D, K, t.entryM);
      csv.write([t.v, t.s, t.d, t.y, t.dir > 0 ? 'LONG' : 'SHORT', t.entryM, res.K || K || '', res.fill ? res.fill.toFixed(2) : '', res.pnlRs !== undefined ? res.pnlRs.toFixed(0) : '', res.why || '', res.unmeasured || '', t.trend, t.strength, t.vol, t.era, t.expiryDay, t.budgetDay].join(',') + '\n');
      if (res.unmeasured) { const u = res.unmeasured.replace(/\d+:\d+|\d{4,}/g, '#'); gaps.unmeasured[u] = (gaps.unmeasured[u] || 0) + 1; continue; }
      rows.push({ ...t, r: res.pnlRs });
      const keys = [`index|${t.v}|Y${t.y}`, ...['trend', 'strength', 'vol', 'era'].map((dim) => `index|${t.v}|${dim}=${t[dim]}`)];
      const As = keys.map(TB.acc);
      for (let s = 0; s < SIMS; s++) {
        let r = NaN; for (let i = 0; i < 20 && Number.isNaN(r); i++) r = randomRs(pool[Math.floor(rnd() * pool.length)], t.entryM);
        if (Number.isNaN(r)) continue;
        for (const A of As) { if (r > 0) A.pos[s] += r; else A.neg[s] -= r; }
      }
    }
    console.log(`${k}: ${list.length} trades, premium days ${pool.length}, files ${P.files}`);
  }
  csv.end();
  const res = TB.tables(rows, gaps);
  fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify(res, null, 1));
  TB.equityCsv(rows);
  console.log('measured', rows.length, 'of', all.length, 'unmeasured', JSON.stringify(gaps.unmeasured), 'wrote', OUT);
}
if (require.main === module) main();
module.exports = { optionTrade, loadYear, doubled };
