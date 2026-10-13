#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/e5-ema-stack.js — STRATEGY-S3-E5 v1: EMA 9/15/21/50/200 stack + pullback, underlying part (2017–2026).
 * 8 variants (band 15-21 | 9-15 × trigger EMA9 | prevHigh × tf 3 | 5), groups index (NIFTY, BANKNIFTY, FINNIFTY,
 * MIDCPNIFTY), stocks (A8 liquid-25), SENSEX shown apart. Walk-forward 3y/1y OOS, random 1,000, years, regimes,
 * DSR with the global trial count. Writes trades.csv (input of the option part). 0 Dhan calls.
 *   node --max-old-space-size=10000 backtest-s3/e5-ema-stack.js [--sims 1000] [--only NIFTY,SBIN] [--tag e5-<date>] [--no-ledger]
 */
process.env.S3_DROP_MOCK = process.env.S3_DROP_MOCK || '1';      // §1 weekend mock sessions dropped
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const C = require('./core.js');
const D = require('./data.js');
const RG = require('./regimes.js');
const TR = require('./trials.js');

const ROOT = path.join(__dirname, '..');
const IST_S = 19800, OPEN = 555, ENTRY_FROM = 9 * 60 + 33, ENTRY_TO = 14 * 60 + 30, SQ = 15 * 60 + 15;
const A8 = ['RELIANCE', 'HDFCBANK', 'INFY', 'SBIN', 'BSE', 'ICICIBANK', 'DIXON', 'BEL', 'AXISBANK', 'MARUTI', 'ETERNAL', 'BHARTIARTL', 'HINDALCO', 'INDIGO', 'M&M', 'TCS', 'HAL', 'LT', 'TMPV', 'BAJFINANCE', 'MCX', 'COFORGE', 'ADANIPORTS', 'BAJAJ-AUTO', 'ADANIENT'];
const INDEX4 = ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY'];
const VARIANTS = [];
for (const tf of [3, 5]) for (const band of ['15-21', '9-15']) for (const trig of ['ema9', 'prevHigh']) VARIANTS.push({ id: `E5-${tf}m-${band}-${trig}`, tf, band, trig });

/* ───────── pure pieces (tested in test/s3/e5.test.js) ───────── */
const istMin = (t) => Math.floor(((t + IST_S) % 86400) / 60);
/** 1-min → n-min bars aligned to 09:15 (session minutes 09:15–15:29 only) */
function toN(mins, n) {
  const out = []; let cur = null;
  for (const x of mins) {
    const m = istMin(x.t); if (m < OPEN || m > 15 * 60 + 29) continue;
    const k = Math.floor((m - OPEN) / n);
    if (!cur || cur.k !== k) { if (cur) out.push(cur); cur = { k, m: OPEN + n * k, end: OPEN + n * (k + 1), o: x.o, h: x.h, l: x.l, c: x.c, v: x.v || 0 }; continue; }
    if (x.h > cur.h) cur.h = x.h; if (x.l < cur.l) cur.l = x.l; cur.c = x.c; cur.v += x.v || 0;
  }
  if (cur) out.push(cur);
  return out;
}
/** carried EMAs with a per-length usable flag (≥ 3n bars) + ATR14 Wilder */
function makeEma(periods) {
  const st = { n: 0, e: {}, seed: {}, atr: null, tr: [], pc: null };
  for (const p of periods) { st.e[p] = null; st.seed[p] = []; }
  return (b) => {
    for (const p of periods) { if (st.e[p] === null) { st.seed[p].push(b.c); if (st.seed[p].length === p) st.e[p] = st.seed[p].reduce((a, x) => a + x, 0) / p; } else st.e[p] += (2 / (p + 1)) * (b.c - st.e[p]); }
    const tr = st.pc === null ? b.h - b.l : Math.max(b.h - b.l, Math.abs(b.h - st.pc), Math.abs(b.l - st.pc));
    if (st.atr === null) { st.tr.push(tr); if (st.tr.length === 14) st.atr = st.tr.reduce((a, x) => a + x, 0) / 14; } else st.atr = (st.atr * 13 + tr) / 14;
    st.pc = b.c; st.n++;
    const out = { atr: st.atr, n: st.n }; for (const p of periods) out[p] = st.n >= 3 * p ? st.e[p] : null;
    return out;
  };
}
/**
 * §3 signal scan + §4 underlying exits for ONE day of ONE variant.
 * bars/ind: the entry-timeframe bars of the day and their indicator snapshots; ctx(i, dir) → true when the §3.1/§3.2
 * trend filters pass for a trigger at bar i; slip = price units per side. → trades
 */
function runDayE5(bars, ind, ctx, V, slip, expiryDay) {
  const trades = []; if (expiryDay) return trades;
  let busyUntil = -1, entries = 0;
  const lo = (V.band === '15-21' ? 15 : 9), hiE = (V.band === '15-21' ? 21 : 15);   // touch EMA, floor EMA
  for (let i = 6; i < bars.length - 1 && entries < 2; i++) {
    if (i <= busyUntil) continue;
    const eStart = bars[i + 1].m; if (eStart < ENTRY_FROM) continue; if (eStart > ENTRY_TO) break;
    for (const dir of [1, -1]) {
      const s = ind[i]; if (!s || s[9] === null || s[15] === null || s[21] === null || s.atr === null) continue;
      /* 3 stack on T−4 … T */
      let stack = true; for (let k = i - 4; k <= i; k++) { const x = ind[k]; if (!x || x[9] === null || x[21] === null || !(dir > 0 ? x[9] > x[15] && x[15] > x[21] : x[9] < x[15] && x[15] < x[21])) { stack = false; break; } }
      if (!stack) continue;
      /* 4 pullback inside T−6 … T−1; no close beyond the floor on T−6 … T */
      let P = -1, Pfirst = -1, broken = false;
      for (let k = i - 6; k <= i; k++) {
        const x = ind[k], b = bars[k]; if (!x || x[lo] === null || x[hiE] === null || x.atr === null) { broken = true; break; }
        const floor = x[hiE] - dir * 0.1 * x.atr;
        if (dir > 0 ? b.c < floor : b.c > floor) { broken = true; break; }
        if (k < i && (dir > 0 ? b.l <= x[lo] : b.h >= x[lo])) { P = k; if (Pfirst < 0) Pfirst = k; }
      }
      if (broken || P < 0) continue;
      /* 5 trigger: FIRST bar after P meeting the trigger, and it must be T */
      const trig = (k) => { const b = bars[k], x = ind[k]; const green = dir > 0 ? b.c > b.o : b.c < b.o; const t = V.trig === 'ema9' ? (dir > 0 ? b.c > x[9] : b.c < x[9]) : (dir > 0 ? b.c > bars[k - 1].h : b.c < bars[k - 1].l); return green && t; };
      let first = -1; for (let k = P + 1; k <= i; k++) if (trig(k)) { first = k; break; }
      if (first !== i) continue;
      if (!ctx(i, dir)) continue;
      /* 4 exits */
      const E = bars[i + 1].o;
      let ext = dir > 0 ? Infinity : -Infinity; for (let k = Pfirst; k <= i; k++) ext = dir > 0 ? Math.min(ext, bars[k].l) : Math.max(ext, bars[k].h);
      const SL = ext - dir * 0.25 * s.atr, R = dir * (E - SL);
      if (!(R > 0)) { trades.push({ skipped: 'sl-wrong-side' }); continue; }
      const T = E + dir * 2 * R; let oneR = false, exit = null, why = null, j;
      for (j = i + 1; j < bars.length; j++) {
        const b = bars[j];
        if (b.m >= SQ) { exit = b.o; why = 'squareoff'; break; }
        if (j > i + 1) { if (dir > 0 ? b.o <= SL : b.o >= SL) { exit = b.o; why = 'sl-gap'; break; } if (dir > 0 ? b.o >= T : b.o <= T) { exit = b.o; why = 'target-gap'; break; } }
        const hS = dir > 0 ? b.l <= SL : b.h >= SL, hT = dir > 0 ? b.h >= T : b.l <= T;
        if (hS) { exit = SL; why = hT ? 'sl(both)' : 'sl'; break; }
        if (hT) { exit = T; why = 'target'; break; }
        if (dir > 0 ? b.h >= E + R : b.l <= E - R) oneR = true;
        const e21 = ind[j] && ind[j][21];
        if (oneR && e21 !== null && (dir > 0 ? b.c < e21 : b.c > e21)) { exit = b.c; why = 'trail'; break; }
      }
      if (exit === null) { j = bars.length - 1; exit = bars[j].c; why = 'lastbar'; }
      const net = dir * (exit - E) - 2 * slip;
      /* option part (§4): close minutes of every later bar that closed beyond EMA21 against the trade (the 'rest' trail) */
      const e21x = []; for (let q = i + 1; q < bars.length; q++) { const e = ind[q] && ind[q][21]; if (e !== null && (dir > 0 ? bars[q].c < e : bars[q].c > e)) e21x.push(bars[q].end || bars[q].m + V.tf); }
      trades.push({ dir, sigM: bars[i].m, entryM: bars[i + 1].m, entry: E, sl: SL, tgt: T, R, slAtr: R / s.atr, exitM: bars[j].m, exit, why, rNet: net / R, e21x });
      entries++; busyUntil = j; break;           // one open position; the other side waits
    }
  }
  return trades;
}
/** random outcome for an entry at bar j (open), side dir, SL at mult × ATR(j−1), same exits */
function randomR(bars, ind, j, dir, mult, slip) {
  const s = ind[j - 1]; if (!s || s.atr === null || !bars[j]) return NaN;
  const E = bars[j].o, R = mult * s.atr, SL = E - dir * R, T = E + dir * 2 * R; let oneR = false;
  for (let k = j; k < bars.length; k++) {
    const b = bars[k];
    if (b.m >= SQ) return (dir * (b.o - E) - 2 * slip) / R;
    if (k > j) { if (dir > 0 ? b.o <= SL : b.o >= SL) return (dir * (b.o - E) - 2 * slip) / R; if (dir > 0 ? b.o >= T : b.o <= T) return (dir * (b.o - E) - 2 * slip) / R; }
    if (dir > 0 ? b.l <= SL : b.h >= SL) return (dir * (SL - E) - 2 * slip) / R;
    if (dir > 0 ? b.h >= T : b.l <= T) return (dir * (T - E) - 2 * slip) / R;
    if (dir > 0 ? b.h >= E + R : b.l <= E - R) oneR = true;
    const e21 = ind[k] && ind[k][21]; if (oneR && e21 !== null && (dir > 0 ? b.c < e21 : b.c > e21)) return (dir * (b.c - E) - 2 * slip) / R;
  }
  return (dir * (bars[bars.length - 1].c - E) - 2 * slip) / R;
}

/* ───────── main ───────── */
function main() {
  const args = process.argv.slice(2);
  const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
  const SIMS = Number(opt('--sims', 1000)), SEED = Number(opt('--seed', 20261014));
  const ONLY = opt('--only', null) ? new Set(opt('--only').split(',')) : null;
  const TAG = opt('--tag', `e5-${new Date(Date.now() + IST_S * 1000).toISOString().slice(0, 10)}`);
  const OUT = path.join(D.DS3, 'out', TAG); fs.mkdirSync(OUT, { recursive: true });
  const strategySha = crypto.createHash('sha1').update(fs.readFileSync(path.join(ROOT, 'STRATEGY-S3-E5.md'))).digest('hex');
  const TB = require('./tables.js').make({ SIMS, SEED, VARIANTS, OUT, strategySha, GROUPS: ['index', 'stocks', 'sensex'], LABEL: 'E5 UNDERLYING — R net of slippage (index 1 pt, stocks 2 ticks per side); charges.js not applied (options schedule)' });
  const uni = JSON.parse(fs.readFileSync(path.join(D.DS3, 'universe-stocks.json'), 'utf8'));
  const byDhan = {}; for (const [s, x] of Object.entries(uni.symbols)) byDhan[x.dhanSymbol] = s;
  const inst = [...INDEX4.map((s) => ({ sym: s, g: 'index' })), { sym: 'SENSEX', g: 'sensex' }, ...A8.map((s) => ({ sym: byDhan[s] || s, dhan: s, g: 'stocks' }))].filter((x) => !ONLY || ONLY.has(x.sym) || ONLY.has(x.dhan));
  const stockDaily = D.dailyStocks([...new Set(inst.filter((x) => x.g === 'stocks').flatMap((x) => [x.sym, x.dhan]))]);
  const EXP = D.expiries(); const TREND = RG.niftyTrend(); const VIX = RG.vixLevel(); const stockExp = new Set(EXP.stock);
  const rnd = C.mulberry32(SEED);
  const rows = [], gaps = { instruments: [], slWrongSide: 0, noDaily: 0, a8Bias: 'A8 list chosen on 2026 liquidity — survivor list for 2017–2025' };
  const csv = fs.createWriteStream(path.join(OUT, 'trades.csv'));
  csv.write('variant,group,sym,date,year,dir,sigM,entryM,entry,sl,tgt,R,slAtr,exitM,exit,why,rNet,trend,strength,vol,era,e21x\n');
  for (const I of inst) {
    const t0 = Date.now();
    const { days } = D.minutes(I.sym);
    let daily = I.g === 'stocks' ? [...(stockDaily.get(I.sym) || []), ...(I.dhan && I.dhan !== I.sym ? stockDaily.get(I.dhan) || [] : [])] : D.dailyIndex(I.sym);
    if (I.g === 'stocks') daily = D.rebaseDaily(daily, days).daily;
    daily = daily.filter((r) => r.c > 0).sort((a, b) => (a.date < b.date ? -1 : 1));
    const dd = []; for (const r of daily) if (!dd.length || dd[dd.length - 1].date !== r.date) dd.push(r);
    const dEma = C.emaSeries(dd.map((r) => r.c), 200); const dDates = dd.map((r) => r.date);
    const adx = C.adx14(dd);
    const prevIdx = (d) => { let lo = 0, hi = dDates.length - 1, p = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (dDates[m] < d) { p = m; lo = m + 1; } else hi = m - 1; } return p; };
    const expSet = I.g === 'stocks' ? stockExp : new Set(EXP.index.get(I.sym) || []);
    const era = RG.eraOf(I.g === 'stocks' ? EXP.stock : EXP.index.get(I.sym));
    const slip = I.g === 'stocks' ? 2 * D.tickOf(I.dhan || I.sym) : 1;
    const dates = [...days.keys()].sort();
    if (!dates.length) { gaps.instruments.push({ sym: I.sym, g: I.g, why: 'no 1-min data' }); continue; }
    for (const tf of [3, 5]) {
      /* bars + carried indicators: entry tf and 15-min */
      let fE = makeEma([9, 15, 21, 50, 200]), f15 = makeEma([50, 200]); let prev = null;
      const DAYS = [];
      for (const d of dates) {
        if (prev && (Date.parse(d) - Date.parse(prev)) / 86400e3 > 10) { fE = makeEma([9, 15, 21, 50, 200]); f15 = makeEma([50, 200]); }
        prev = d;
        const mins = days.get(d); const bars = toN(mins, tf), b15 = toN(mins, 15);
        const ind = bars.map(fE); const i15 = b15.map((b) => ({ end: b.end, c: b.c, ...f15(b) }));
        DAYS.push({ d, y: Number(d.slice(0, 4)), bars, ind, i15 });
      }
      const ctxFor = (DD, di) => {
        const p = prevIdx(DD.d); const dOk = p >= 399 && dEma[p] !== null;
        /* the last CLOSED 15-min bars may be yesterday's: the last 4 of the previous days, then today's closed ones */
        const prev15 = []; for (let q = Math.max(0, di - 2); q < di; q++) prev15.push(...DAYS[q].i15);
        const tail = prev15.slice(-4);
        return (i, dir) => {
          if (!dOk) return false;
          const dUp = dd[p].c > dEma[p]; if (dir > 0 ? !dUp : dUp) return false;
          const closeAt = DD.bars[i].m + tf; let k = -1; for (let q = 0; q < DD.i15.length; q++) if (DD.i15[q].end <= closeAt) k = q;
          const all = tail.concat(DD.i15.slice(0, k + 1));
          if (all.length < 4) return false;
          const x = all[all.length - 1], xm3 = all[all.length - 4];
          if (x[200] === null || x[50] === null || xm3[50] === null) return false;
          return dir > 0 ? x.c > x[200] && x.c > x[50] && x[50] - xm3[50] > 0 : x.c < x[200] && x.c < x[50] && x[50] - xm3[50] < 0;
        };
      };
      const byYear = new Map(); DAYS.forEach((x, i) => { if (!byYear.has(x.y)) byYear.set(x.y, []); byYear.get(x.y).push(i); });
      const memo = new Map();
      for (const V of VARIANTS.filter((v) => v.tf === tf)) {
        for (let di = 0; di < DAYS.length; di++) {
          const DD = DAYS[di]; const p = prevIdx(DD.d); if (p < 0) { gaps.noDaily++; continue; }
          const tr = runDayE5(DD.bars, DD.ind, ctxFor(DD, di), V, slip, expSet.has(DD.d));
          for (const T of tr) {
            if (T.skipped) { gaps.slWrongSide++; continue; }
            const tags = { trend: TREND(DD.d), strength: RG.adxBand(adx[p]), vol: VIX(DD.d), era: era(DD.d).era };
            rows.push({ v: V.id, g: I.g, s: I.sym, d: DD.d, y: DD.y, dir: T.dir, r: T.rNet, ...tags, expiryDay: false, resultDay: false, budgetDay: RG.BUDGET.has(DD.d) });
            csv.write([V.id, I.g, I.sym, DD.d, DD.y, T.dir > 0 ? 'LONG' : 'SHORT', T.sigM, T.entryM, T.entry, T.sl.toFixed(2), T.tgt.toFixed(2), T.R.toFixed(3), T.slAtr.toFixed(3), T.exitM, T.exit, T.why, T.rNet.toFixed(4), tags.trend, tags.strength, tags.vol, tags.era, T.e21x.join(';')].join(',') + '\n');
            const keys = [`${I.g}|${V.id}|Y${DD.y}`, ...['trend', 'strength', 'vol', 'era'].map((k) => `${I.g}|${V.id}|${k}=${tags[k]}`)].map(TB.acc);
            const pool = byYear.get(DD.y) || []; const kEntry = (T.entryM - OPEN) / tf;
            for (let s = 0; s < SIMS && pool.length; s++) {
              let r = NaN;
              for (let q = 0; q < 20 && Number.isNaN(r); q++) {
                const rd = pool[Math.floor(rnd() * pool.length)]; const RD = DAYS[rd];
                const key = `${rd}|${kEntry}|${T.dir}|${Math.round(T.slAtr * 20)}|${V.id.slice(3, 5)}`;
                if (memo.has(key)) { r = memo.get(key); continue; }
                const j = RD.bars.findIndex((b) => b.k === kEntry); r = j > 0 ? randomR(RD.bars, RD.ind, j, T.dir, Math.round(T.slAtr * 20) / 20, slip) : NaN; memo.set(key, r);
              }
              if (Number.isNaN(r)) continue;
              for (const A of keys) { if (r > 0) A.pos[s] += r; else A.neg[s] -= r; }
            }
          }
        }
      }
    }
    gaps.instruments.push({ sym: I.sym, g: I.g, days: dates.length, from: dates[0], to: dates[dates.length - 1], sec: (Date.now() - t0) / 1000 });
    console.log(`${I.sym.padEnd(11)} ${I.g} days ${dates.length} ${((Date.now() - t0) / 1000).toFixed(0)} s, trades so far ${rows.length}`);
  }
  csv.end();
  const res = TB.tables(rows, gaps);
  const N = args.includes('--no-ledger') ? TR.total() : TR.add({ study: 'E5 EMA stack + pullback', run: `${TAG} underlying (8 variants × index/stocks)`, rows: 16, note: 'STRATEGY-S3-E5 §5' });
  res.globalTrials = N;
  for (const [g, w] of Object.entries(res.walkForward)) { const oos = rows.filter((r) => r.g === g && w.series.some((x) => x.pick === r.v && x.year === r.y)); w.dsr = C.deflatedSharpe(oos.map((r) => r.r), N); }
  fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify(res, null, 1));
  TB.equityCsv(rows);
  console.log(`trades ${rows.length}, global trials ${N}; wrote ${OUT}`);
}

if (require.main === module) main();
module.exports = { toN, makeEma, runDayE5, randomR, VARIANTS };
