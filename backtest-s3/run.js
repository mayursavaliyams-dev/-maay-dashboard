#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/run.js — STRATEGY-S3 v1 underlying backtest (§6, §7, §9, §10). 0 Dhan calls; reads data-s3/ + bt-data/.
 *
 *   node backtest-s3/run.js [--only NIFTY,SBIN] [--sims 1000] [--seed 20261013] [--tag <label>]
 *     → data-s3/out/<tag>/result.json   (tables, random baseline, walk-forward, DSR/PBO, data gaps)
 *       data-s3/out/<tag>/trades.csv    (every trade)
 *       data-s3/out/<tag>/equity.csv    (cumulative R per variant × group, by date)
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const C = require('./core.js');
const D = require('./data.js');

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const SIMS = Number(opt('--sims', 1000)), SEED = Number(opt('--seed', 20261013));
const ONLY = opt('--only', null) ? new Set(opt('--only').split(',')) : null;
const TAG = opt('--tag', new Date(Date.now() + 19800e3).toISOString().slice(0, 10));
const OUT = path.join(D.DS3, 'out', TAG);
const VARIANTS = [3, 15, 30].flatMap((L) => ['A', 'B'].map((entry) => ({ L, entry, id: `ORB${L}-${entry}` })));
const BUDGET = new Set(['2017-02-01', '2018-02-01', '2019-02-01', '2019-07-05', '2020-02-01', '2021-02-01', '2022-02-01', '2023-02-01', '2024-02-01', '2024-07-23', '2025-02-01', '2026-02-01']);
const YEARS = []; for (let y = 2017; y <= 2026; y++) YEARS.push(y);

const strategySha = crypto.createHash('sha1').update(fs.readFileSync(path.join(ROOT, 'STRATEGY-S3.md'))).digest('hex');

/* ---------- daily context: prev-day / prev-week levels, regimes ---------- */
const mondayOf = (d) => { const x = new Date(d + 'T00:00:00Z'); const wd = (x.getUTCDay() + 6) % 7; return new Date(x - wd * 86400e3).toISOString().slice(0, 10); };
function dailyContext(daily) {
  daily = daily.filter((r) => Number.isFinite(r.h) && Number.isFinite(r.l) && Number.isFinite(r.c) && r.h > 0).sort((a, b) => (a.date < b.date ? -1 : 1));
  const dedup = []; for (const r of daily) if (!dedup.length || dedup[dedup.length - 1].date !== r.date) dedup.push(r);
  const adx = C.adx14(dedup);
  const weeks = new Map(); for (const r of dedup) { const w = mondayOf(r.date); const x = weeks.get(w); if (!x) weeks.set(w, { h: r.h, l: r.l }); else { x.h = Math.max(x.h, r.h); x.l = Math.min(x.l, r.l); } }
  const wkeys = [...weeks.keys()].sort();
  const dates = dedup.map((r) => r.date);
  /** context for trade date d: previous trading day's bar & ADX, previous completed week */
  return (d) => {
    let lo = 0, hi = dates.length - 1, p = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (dates[m] < d) { p = m; lo = m + 1; } else hi = m - 1; }
    if (p < 0) return null;
    const pr = dedup[p];
    const wk = mondayOf(d); let wi = -1; lo = 0; hi = wkeys.length - 1; while (lo <= hi) { const m = (lo + hi) >> 1; if (wkeys[m] < wk) { wi = m; lo = m + 1; } else hi = m - 1; }
    const pw = wi >= 0 ? weeks.get(wkeys[wi]) : null;
    const cp = C.cpr(pr.h, pr.l, pr.c);
    return { prevDate: pr.date, levels: { pdH: pr.h, pdL: pr.l, pdC: pr.c, pwH: pw ? pw.h : null, pwL: pw ? pw.l : null, ...cp }, adx: adx[p], close: pr.c };
  };
}
function niftyTrend() {
  const d = D.dailyIndex('NIFTY'); const e = C.emaSeries(d.map((r) => r.c), 200); const dates = d.map((r) => r.date);
  return (day) => { let p = -1; for (let lo = 0, hi = dates.length - 1; lo <= hi;) { const m = (lo + hi) >> 1; if (dates[m] < day) { p = m; lo = m + 1; } else hi = m - 1; } return p >= 0 && e[p] !== null ? (d[p].c > e[p] ? 'BULL' : 'BEAR') : 'UNKNOWN'; };
}
function vixLevel() {
  const d = D.dailyIndex('INDIAVIX'); const dates = d.map((r) => r.date);
  return (day) => { let p = -1; for (let lo = 0, hi = dates.length - 1; lo <= hi;) { const m = (lo + hi) >> 1; if (dates[m] < day) { p = m; lo = m + 1; } else hi = m - 1; } if (p < 0) return 'UNKNOWN'; const v = d[p].c; return v < 13 ? 'LOW' : v <= 20 ? 'NORMAL' : 'HIGH'; };
}
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function eraOf(expList) {
  if (!expList || !expList.length) return () => ({ era: 'UNKNOWN', expiryDay: null });
  return (day) => {
    let i = expList.findIndex((e) => e >= day); if (i < 0) return { era: 'UNKNOWN', expiryDay: false };
    const e = expList[i];
    const kind = expList.filter((x) => x.slice(0, 7) === e.slice(0, 7)).length >= 3 ? 'weekly' : 'monthly';   // ≥ 3 expiries in that month
    return { era: `${kind}-${WD[new Date(e + 'T00:00:00Z').getUTCDay()]}`, expiryDay: e === day, expiry: e };
  };
}
const adxBand = (a) => (a === null || a === undefined ? 'UNKNOWN' : a > 25 ? 'TRENDING' : a < 20 ? 'RANGE' : 'MIXED');

/* random-baseline accumulators + tables (backtest-s3/tables.js) */
const TB = require('./tables.js').make({ SIMS, SEED, VARIANTS, OUT, strategySha, LABEL: 'UNDERLYING ONLY — R net of slippage (index 1 pt, stocks 2 ticks per side); charges.js not applied (options schedule)' });
const { acc, tables, equityCsv } = TB;

function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const uni = JSON.parse(fs.readFileSync(path.join(D.DS3, 'universe-stocks.json'), 'utf8'));
  const inst = [...D.INDICES.map((s) => ({ sym: s, group: 'index', years: null })),
    ...Object.entries(uni.symbols).map(([s, u]) => ({ sym: s, group: 'stocks', years: new Set(u.years), dhanSymbol: u.dhanSymbol }))].filter((x) => !ONLY || ONLY.has(x.sym));
  const stockSyms = inst.filter((x) => x.group === 'stocks').flatMap((x) => [x.sym, x.dhanSymbol]);
  const stockDaily = stockSyms.length ? D.dailyStocks([...new Set(stockSyms)]) : new Map();
  const EXP = D.expiries(); const RES = D.resultDays(); const TREND = niftyTrend(); const VIX = vixLevel();
  const stockEra = eraOf(EXP.stock);
  const tradesCsv = fs.createWriteStream(path.join(OUT, 'trades.csv'));
  tradesCsv.write('variant,group,sym,date,year,dir,sigM,entryM,entry,sl,tgt,tgtWhy,R,exitM,exit,why,netPts,rNet,rGross,vwapNa,noLevel,trend,strength,vol,era,expiryDay,resultDay,budgetDay\n');
  const trades = [];            // compact rows for tables
  const gaps = { instruments: [], survivorship: uni.noId, vwapNaDays: { index: 0, stocks: 0 }, daysTested: { index: 0, stocks: 0 }, partialBuckets: 0, slWrongSide: 0, eodLastBar: 0, noDaily: 0 };
  const rnd = C.mulberry32(SEED);

  for (const I of inst) {
    const t0 = Date.now();
    const { days, src } = D.minutes(I.sym);
    let daily = I.group === 'index' ? D.dailyIndex(I.sym) : [...(stockDaily.get(I.sym) || []), ...(I.dhanSymbol !== I.sym ? stockDaily.get(I.dhanSymbol) || [] : [])];
    const ctxOf = dailyContext(daily);
    const era = I.group === 'index' ? eraOf(EXP.index.get(I.sym)) : stockEra;
    const slip = I.group === 'index' ? 1 : 2 * D.tickOf(I.dhanSymbol || I.sym);
    const dates = [...days.keys()].sort();
    if (!dates.length) { gaps.instruments.push({ sym: I.sym, group: I.group, why: 'no 1-min data', src }); continue; }

    /* pass 1: bars + carried indicators for every day (indicators reset after a > 10-calendar-day gap) */
    let ind = C.makeIndicators(); let prevDate = null;
    const DAYS = [];
    for (const d of dates) {
      if (prevDate && (Date.parse(d) - Date.parse(prevDate)) / 86400e3 > 10) ind = C.makeIndicators();
      prevDate = d;
      const bars = C.to3min(days.get(d));
      gaps.partialBuckets += bars.filter((b) => b.n < 3 && b.m < 15 * 60 + 27).length;
      const snaps = bars.map((b) => ind.push(b));
      const year = Number(d.slice(0, 4));
      const inDomain = I.group === 'index' || I.years.has(year);
      const cx = ctxOf(d);
      const vw = I.group === 'stocks' ? C.vwapSeries(bars) : null;
      DAYS.push({ date: d, year, bars, snaps, inDomain, cx, vw });
    }
    days.clear();

    /* random-outcome memo per (dayIdx, k, dir, L): R net of costs, NaN = not computable */
    const memo = new Map();
    const randomR = (di, k, dir, L) => {
      const key = ((di * 125 + k) * 2 + (dir > 0 ? 1 : 0)) * 3 + (L === 3 ? 0 : L === 15 ? 1 : 2);
      if (memo.has(key)) return memo.get(key);
      let r = NaN; const DD = DAYS[di];
      const j = DD.bars.findIndex((b) => b.k === k);
      const nOrb = L / 3;
      if (j > 0 && DD.cx && DD.bars[0].k === 0 && DD.bars.length > nOrb && j >= nOrb && DD.snaps[j - 1].ready) {
        const ob = DD.bars.slice(0, nOrb); const orb = { h: Math.max(...ob.map((b) => b.h)), l: Math.min(...ob.map((b) => b.l)) };
        const st = C.stopsFor(DD.bars[j].o, dir, orb, DD.snaps[j - 1].atr, DD.cx.levels);
        if (st) { const x = C.simulateExit(DD.bars, j, dir, st.sl, st.tgt, (i) => DD.snaps[i].ema[21]); r = (dir * (x.exitPx - DD.bars[j].o) - 2 * slip) / st.R; }
      }
      memo.set(key, r); return r;
    };
    const daysByYear = new Map(); DAYS.forEach((x, i) => { if (x.inDomain && x.cx) { if (!daysByYear.has(x.year)) daysByYear.set(x.year, []); daysByYear.get(x.year).push(i); } });

    let nTr = 0;
    for (const V of VARIANTS) {
      for (let di = 0; di < DAYS.length; di++) {
        const DD = DAYS[di]; if (!DD.inDomain) continue;
        if (!DD.cx) { if (V === VARIANTS[0]) gaps.noDaily++; continue; }
        if (V === VARIANTS[0]) gaps.daysTested[I.group]++;
        let vwapNaDay = false;
        const vwf = (i) => { if (I.group === 'index') { vwapNaDay = true; return { na: true }; } const v = DD.vw[i]; if (v === null) { vwapNaDay = true; return { na: true }; } return { px: DD.bars[i].c, vwap: v }; };
        const res = C.runDay({ bars: DD.bars, levels: DD.cx.levels }, DD.snaps, vwf, V, slip);
        if (V === VARIANTS[0] && vwapNaDay) gaps.vwapNaDays[I.group]++;
        for (const T of res.trades) {
          if (T.skipped) { gaps.slWrongSide++; continue; }
          if (T.why === 'eod-lastbar') gaps.eodLastBar++;
          const er = era(DD.date);
          const tags = { trend: TREND(DD.date), strength: adxBand(DD.cx.adx), vol: VIX(DD.date), era: er.era, expiryDay: !!er.expiryDay, resultDay: I.group === 'stocks' && !!(RES.get(I.sym) || RES.get(I.dhanSymbol) || new Set()).has(DD.date), budgetDay: BUDGET.has(DD.date) };
          const row = { v: V.id, g: I.group, s: I.sym, d: DD.date, y: DD.year, dir: T.dir, r: T.rNet, ...tags };
          trades.push(row); nTr++;
          tradesCsv.write([V.id, I.group, I.sym, DD.date, DD.year, T.dir > 0 ? 'LONG' : 'SHORT', T.sigM, T.entryM, T.entry, T.sl.toFixed(2), T.tgt.toFixed(2), T.tgtWhy, T.R.toFixed(2), T.exitM, T.exit, T.why, T.netPts.toFixed(2), T.rNet.toFixed(4), T.rGross.toFixed(4), !!T.vwapNa, !!T.noLevel, tags.trend, tags.strength, tags.vol, tags.era, tags.expiryDay, tags.resultDay, tags.budgetDay].join(',') + '\n');
          /* random baseline: SIMS draws on random days of the same year, same k, same side */
          const pool = daysByYear.get(DD.year) || [];
          const k = DD.bars.find((b) => b.m === T.entryM).k;
          const keys = [`${I.group}|${V.id}|Y${DD.year}`];
          for (const [dim, val] of Object.entries(tags)) if (typeof val === 'string') keys.push(`${I.group}|${V.id}|${dim}=${val}`);
          const As = keys.map(acc);
          for (let s = 0; s < SIMS; s++) {
            let r = NaN;
            for (let tries = 0; tries < 20 && Number.isNaN(r); tries++) r = randomR(pool[Math.floor(rnd() * pool.length)], k, T.dir, V.L);
            if (Number.isNaN(r)) continue;
            for (const A of As) { if (r > 0) A.pos[s] += r; else A.neg[s] -= r; }
          }
        }
      }
    }
    gaps.instruments.push({ sym: I.sym, group: I.group, days: DAYS.length, domainDays: DAYS.filter((x) => x.inDomain).length, from: dates[0], to: dates[dates.length - 1], trades: nTr, src, sec: (Date.now() - t0) / 1000 });
    console.log(`${I.sym.padEnd(12)} ${I.group} days ${DAYS.length} (${dates[0]} → ${dates[dates.length - 1]}) trades ${nTr} memo ${memo.size} ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  }
  tradesCsv.end();
  const result = tables(trades, gaps);
  fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify(result, null, 1));
  equityCsv(trades);
  console.log('wrote', OUT);
}


main();
