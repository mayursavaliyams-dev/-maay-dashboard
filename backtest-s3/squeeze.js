#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/squeeze.js — STRATEGY-S3-SQUEEZE v1: (A) the LIVE squeeze-breakout rule on index history, tf 5 (live)
 * and tf 3 (variant); (B) H2 open drive on the index. Per EVENT outcomes: move hit + lead time, direction, underlying
 * bracket trade in R, ATM option trade in ₹ (2020+, data-s3/ro1), random baseline, walk-forward, years, regimes.
 * 0 Dhan calls. The rule is CALLED (alerts-engine.js evSqueeze via bt-squeeze-60d.js frozenRule / routeCandles /
 * toEvents, imported read-only), never copied.
 *
 *   node --max-old-space-size=8000 backtest-s3/squeeze.js --study A|B [--sims 1000] [--only NIFTY] [--tag x] [--no-options]
 *   --group stocks (study B only, §E / T205): the 110 universe stocks, universe years only, 2 ticks slippage per side,
 *     rebased daily for ADX, stock expiry era + result days; options Unknown (no stock-option 1-min history)
 *     → data-s3/out/<tag>/{result.json, events.csv, equity.csv}
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const C = require('./core.js');
const D = require('./data.js');
const RG = require('./regimes.js');
const ROOT = path.join(__dirname, '..');
const SQ = require(path.join(ROOT, 'bt-squeeze-60d.js'));
const HY = require(path.join(ROOT, 'hypotheses.js'));

const IST = 330 * 60000;
const ymd = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const minOf = (ms) => { const d = new Date(ms + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const SQ_MIN = 15 * 60 + 15;
const LIVE3 = new Set(['NIFTY', 'BANKNIFTY', 'SENSEX']);
const M_MAIN = 0.005, M_SENS = [0.0025, 0.01];
const TRADE_WIN = [9 * 60 + 30, 14 * 60 + 45];   // STRATEGY §A tradeable (option-system entry window)

/* ───────────── pure outcome functions (tested in test/s3/squeeze.test.js) ───────────── */
/** day minutes → Map(IST minute → {o,h,l,c}) */
function minuteMap(mins) { const m = new Map(); for (const x of mins) m.set(minOf(x.t * 1000), x); return m; }
/**
 * §C outcomes from entry minute m0 (open of that minute), direction dir (+1/−1), move fraction M.
 * → { entry, hit, leadMin, rNet, why, dirRight } or null when no entry bar.
 */
function outcome(mm, m0, dir, M, slipPts = 1) {
  const b0 = mm.get(m0); if (!b0) return null;
  const E = b0.o, up = E * (1 + M), dn = E * (1 - M), tgt = dir > 0 ? up : dn, stp = dir > 0 ? dn : up;
  let hit = false, lead = null, exitPx = null, why = null, last = null;
  for (let m = m0; m <= 15 * 60 + 29; m++) {
    const b = mm.get(m); if (!b) continue;
    if (m >= SQ_MIN) { exitPx = b.o; why = 'squareoff'; break; }
    const hT = dir > 0 ? b.h >= tgt : b.l <= tgt, hS = dir > 0 ? b.l <= stp : b.h >= stp;
    if (hS) { exitPx = m > m0 && (dir > 0 ? b.o <= stp : b.o >= stp) ? b.o : stp; why = hT ? 'stop(both)' : 'stop'; break; }   // same minute → MISS
    if (hT) { hit = true; lead = m - m0; exitPx = m > m0 && (dir > 0 ? b.o >= tgt : b.o <= tgt) ? b.o : tgt; why = 'target'; break; }
    last = b;
  }
  if (exitPx === null) { if (!last) return null; exitPx = last.c; why = 'lastbar'; }
  /* direction at 15:15: last close at or before 15:14 */
  let cSq = null; for (let m = SQ_MIN - 1; m >= m0; m--) { const b = mm.get(m); if (b) { cSq = b.c; break; } }
  const R = E * M;
  return { entry: E, hit, leadMin: lead, rNet: (dir * (exitPx - E) - 2 * slipPts) / R, why, dirRight: cSq === null ? null : dir * (cSq - E) > 0 };
}

/* ───────────── signals ───────────── */
function squeezeAlerts(inst, rows1, tf, R) {
  const candles = SQ.routeCandles(rows1, tf);
  const AE = require(path.join(ROOT, 'alerts-engine.js'));
  const ev = AE.AlertsEngine.prototype.evSqueeze;
  const self = { cfg: { rules: { squeezeBreakout: R } }, hist: { squeezeBar: {} } };
  const out = []; let lo = 0;
  for (let i = 0; i < candles.length; i++) {
    const day = ymd(candles[i][0]);
    const from = new Date(Date.parse(day) - 15 * 86400e3).toISOString().slice(0, 10);
    while (lo < i && (ymd(candles[lo][0]) < from || i - lo >= 300)) lo++;
    const res = ev.call(self, { t: candles[i][0] + 5 * 60e3, candles: { tf5: { [inst]: { ok: true, candles: candles.slice(lo, i + 1), final: true } } } }) || [];
    for (const a of res) {
      const barT = Number(String(a.onceKey).split('|')[2]);
      out.push({ inst, day, barT, t: candles[i][0] + tf * 60e3, dir: /UP$/.test(a.title) ? 'UP' : 'DOWN', close: candles[i][4], rank: a.rank });
    }
  }
  return { alerts: out, candles };
}
/** §E: keep only the sessions of the years the stock is in the universe (no look-ahead); pure (tested) */
function universeDays(days, years) { const out = new Map(); for (const [d, v] of days) if (years.has(Number(d.slice(0, 4)))) out.set(d, v); return out; }
function h2Events(inst, days, thr) {
  const P = HY.PREREG.H2, cut = P.cutoffHms[0] * 60 + P.cutoffHms[1];
  const out = [];
  for (const [day, mins] of days) {
    const mm = minuteMap(mins); const o = mm.get(9 * 60 + 15), c = mm.get(cut - 1);
    if (!o || !c) continue;
    const s = c.c / o.o - 1;
    if (Math.abs(s) < thr) continue;
    out.push({ inst, day, t: Date.parse(day + 'T00:00:00Z') - IST + cut * 60e3, dir: s > 0 ? 'UP' : 'DOWN', s });
  }
  return out;
}

/* ───────────── main ───────────── */
function main() {
  const args = process.argv.slice(2);
  const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
  const STUDY = opt('--study', 'A'), SIMS = Number(opt('--sims', 1000)), SEED = Number(opt('--seed', 20261013));
  const ONLY = opt('--only', null) ? new Set(opt('--only').split(',')) : null;
  const TAG = opt('--tag', `squeeze-${STUDY}-${new Date(Date.now() + 19800e3).toISOString().slice(0, 10)}`);
  const OUT = path.join(D.DS3, 'out', TAG); fs.mkdirSync(OUT, { recursive: true });
  const GROUP = opt('--group', 'index');
  if (GROUP === 'stocks' && STUDY !== 'B') throw new Error('--group stocks is defined for study B only (STRATEGY-S3-SQUEEZE §E)');
  const STOCKS = GROUP === 'stocks';
  const WITH_OPT = !STOCKS && !args.includes('--no-options');
  const strategySha = crypto.createHash('sha1').update(fs.readFileSync(path.join(ROOT, 'STRATEGY-S3-SQUEEZE.md'))).digest('hex');
  const FR = SQ.frozenRule();
  const VARIANTS = STUDY === 'A' ? [{ id: 'SQZ-5', tf: 5 }, { id: 'SQZ-3', tf: 3 }] : [{ id: 'H2-0.5', thr: HY.PREREG.H2.minStockMove }];
  const SENS = STUDY === 'B' ? [{ id: 'H2-0.25', thr: 0.0025 }] : [];
  const TB = require('./tables.js').make({ SIMS, SEED, VARIANTS, OUT, strategySha, GROUPS: STOCKS ? ['stocks'] : ['index', 'live3'], LABEL: STOCKS ? 'UNDERLYING ONLY (stocks) — per EVENT, bracket ±0.5 % (R = 0.5 % of entry), net of 2 ticks slippage per side; options Unknown' : 'UNDERLYING — per EVENT, bracket ±0.5 % (R = 0.5 % of entry), net of 1 index point slippage per side' });
  const TBo = WITH_OPT ? require('./tables.js').make({ SIMS, SEED, VARIANTS, OUT: path.join(OUT, 'options'), strategySha, GROUPS: ['index', 'live3'], LABEL: 'OPTIONS — ATM, ₹ on ₹25,000 premium per event, charges.js + 1 % slippage per side, real rollingoption 1-min premiums' }) : null;
  if (TBo) fs.mkdirSync(path.join(OUT, 'options'), { recursive: true });
  const O = WITH_OPT ? require('./options.js') : null;
  const EXP = D.expiries(); const TREND = RG.niftyTrend(); const VIX = RG.vixLevel();
  const uni = STOCKS ? JSON.parse(fs.readFileSync(path.join(D.DS3, 'universe-stocks.json'), 'utf8')) : null;
  const INST = STOCKS ? Object.entries(uni.symbols).map(([s, u]) => ({ sym: s, years: new Set(u.years), dhanSymbol: u.dhanSymbol })) : D.INDICES.map((s) => ({ sym: s }));
  const stockDaily = STOCKS ? D.dailyStocks([...new Set(INST.flatMap((x) => [x.sym, x.dhanSymbol]))]) : null;
  const RES = STOCKS ? D.resultDays() : null; const stockEra = STOCKS ? RG.eraOf(EXP.stock) : null;
  const rnd = C.mulberry32(SEED);
  const rows = [], orows = [], hits = [], gaps = { instruments: [], unmeasuredOpt: {}, sens: [] };
  const csv = fs.createWriteStream(path.join(OUT, 'events.csv'));
  csv.write('variant,sym,date,year,decision,dir,alerts,flips,tradeable,entry,hit,leadMin,rNet,why,dirRight,hit025,hit100,optRs,optWhy,optUnmeasured,trend,strength,vol,era,expiryDay,budgetDay,cls2x\n');
  const randomHit = new Map();   // variant|group → { real: [n, hits], sims: Float64Array(SIMS) hits }
  const randomCls = new Map();   // B only: variant|group → { n, h, unmeasured, sims, simN }

  for (const I of INST.filter((x) => !ONLY || ONLY.has(x.sym))) {
    const t0 = Date.now(); const sym = I.sym;
    const raw = D.minutes(sym).days;
    const days = STOCKS ? universeDays(raw, I.years) : raw;
    const dates = [...days.keys()].sort();
    if (!dates.length) { gaps.instruments.push({ sym, group: GROUP, why: 'no 1-min data in its universe years' }); continue; }
    let daily = STOCKS ? [...(stockDaily.get(sym) || []), ...(I.dhanSymbol !== sym ? stockDaily.get(I.dhanSymbol) || [] : [])] : D.dailyIndex(sym);
    if (STOCKS) daily = D.rebaseDaily(daily, raw).daily;   // T195: ADX on the 1-min price basis
    const ctxOf = RG.dailyContext(daily);
    const era = STOCKS ? stockEra : RG.eraOf(EXP.index.get(sym));
    const slip = STOCKS ? 2 * D.tickOf(I.dhanSymbol || sym) : 1;
    const resSet = STOCKS ? new Set([...(RES.get(sym) || []), ...(RES.get(I.dhanSymbol) || [])]) : null;
    const MM = new Map(); for (const d of dates) MM.set(d, minuteMap(days.get(d)));
    const byYear = new Map(); for (const d of dates) { const y = Number(d.slice(0, 4)); if (!byYear.has(y)) byYear.set(y, []); byYear.get(y).push(d); }
    const rows1 = []; for (const d of dates) for (const x of days.get(d)) rows1.push({ ts: x.t * 1000, open: x.o, high: x.h, low: x.l, close: x.c });
    const optYears = new Map();
    const optOf = (year, dir) => { const k = `${year}|${dir}`; if (!optYears.has(k)) optYears.set(k, O.loadYear(sym, dir > 0 ? 'CE' : 'PE', year)); return optYears.get(k); };
    const memo = new Map();
    const rOut = (d, m, dir) => { const k = `${d}|${m}|${dir}`; if (!memo.has(k)) { const o = outcome(MM.get(d), m, dir, M_MAIN, slip); memo.set(k, o); } return memo.get(k); };
    const optMemo = new Map();
    const optRs = (d, m, dir) => {
      const k = `${d}|${m}|${dir}`; if (optMemo.has(k)) return optMemo.get(k);
      let v = { unmeasured: 'no premiums that year' };
      const P = optOf(Number(d.slice(0, 4)), dir);
      if (P.files) { const Dd = P.days.get(d); const K = Dd && P.atm.get(d).get(m); v = !Dd ? { unmeasured: 'no premiums that day' } : !K ? { unmeasured: 'no ATM strike at the entry minute' } : O.optionTrade(Dd, K, m); }
      optMemo.set(k, v); return v;
    };
    /* §C H2 class metric (B, options 2020+): ATM of the side at 2× between the entry and classStartToMin; null = unmeasured */
    const clsMemo = new Map();
    const cls2x = (d, m, dir) => {
      const k = `${d}|${m}|${dir}`; if (clsMemo.has(k)) return clsMemo.get(k);
      const P = optOf(Number(d.slice(0, 4)), dir); const Dd = P.files && P.days.get(d); const K = Dd && P.atm.get(d).get(m);
      const v = K ? O.doubled(Dd, K, m, HY.PREREG.H2.classStartToMin) : null;
      clsMemo.set(k, v); return v;
    };
    for (const V of [...VARIANTS, ...SENS]) {
      let events;
      if (STUDY === 'A') { const { alerts } = squeezeAlerts(sym, rows1, V.tf, FR.R); events = SQ.toEvents(alerts); }
      else events = h2Events(sym, days, V.thr);
      const sens = SENS.includes(V);
      let nEv = 0;
      for (const e of events) {
        const m0 = minOf(e.t); const dir = e.dir === 'UP' ? 1 : -1; const d = e.day; const y = Number(d.slice(0, 4));
        const tradeable = STUDY === 'B' || (m0 >= TRADE_WIN[0] && m0 <= TRADE_WIN[1]);
        const o = rOut(d, m0, dir);
        const s025 = outcome(MM.get(d), m0, dir, M_SENS[0]), s100 = outcome(MM.get(d), m0, dir, M_SENS[1]);
        const cx = ctxOf(d); const er = era(d);
        const tags = { trend: TREND(d), strength: RG.adxBand(cx && cx.adx), vol: VIX(d), era: er.era, expiryDay: !!er.expiryDay, resultDay: STOCKS ? resSet.has(d) : false, budgetDay: RG.BUDGET.has(d) };
        const op = WITH_OPT && tradeable && !sens && y >= 2020 ? optRs(d, m0, dir) : null;
        const c2 = STUDY === 'B' && WITH_OPT && !sens && y >= 2020 ? cls2x(d, m0, dir) : null;
        csv.write([V.id, sym, d, y, `${String(Math.floor(m0 / 60)).padStart(2, '0')}:${String(m0 % 60).padStart(2, '0')}`, e.dir, e.alerts || 1, e.flips || 0, tradeable, o ? o.entry : '', o ? o.hit : '', o && o.leadMin !== null ? o.leadMin : '', o ? o.rNet.toFixed(4) : '', o ? o.why : 'no entry bar', o ? o.dirRight : '', s025 ? s025.hit : '', s100 ? s100.hit : '',
          op && op.pnlRs !== undefined ? op.pnlRs.toFixed(0) : '', op && op.why ? op.why : '', op && op.unmeasured ? op.unmeasured : '', tags.trend, tags.strength, tags.vol, tags.era, tags.expiryDay, tags.budgetDay, c2 === null ? '' : c2].join(',') + '\n');
        if (sens) { gaps.sens.push({ v: V.id, sym, d, hit: o && o.hit }); continue; }
        if (!tradeable || !o) continue;
        nEv++;
        const groups = STOCKS ? ['stocks'] : ['index', ...(LIVE3.has(sym) ? ['live3'] : [])];
        const pool = (byYear.get(y) || []);
        for (const g of groups) {
          const row = { v: V.id, g, s: sym, d, y, dir, r: o.rNet, ...tags };
          rows.push(row); hits.push({ v: V.id, g, y, hit: o.hit, lead: o.leadMin, dirRight: o.dirRight, sym });
          const hk = `${V.id}|${g}`; if (!randomHit.has(hk)) randomHit.set(hk, { n: 0, h: 0, sims: new Float64Array(SIMS), simN: new Float64Array(SIMS) });
          const RH = randomHit.get(hk); RH.n++; if (o.hit) RH.h++;
          const keys = [`${g}|${V.id}|Y${y}`, ...['trend', 'strength', 'vol', 'era'].map((k) => `${g}|${V.id}|${k}=${tags[k]}`)];
          const As = keys.map(TB.acc);
          const opOk = op && op.pnlRs !== undefined;
          if (opOk) orows.push({ ...row, r: op.pnlRs });
          const Ao = opOk ? keys.map(TBo.acc) : null;
          let RC = null;
          if (STUDY === 'B' && WITH_OPT && y >= 2020) {
            const ck = `${V.id}|${g}`; if (!randomCls.has(ck)) randomCls.set(ck, { n: 0, h: 0, unmeasured: 0, sims: new Float64Array(SIMS), simN: new Float64Array(SIMS) });
            RC = randomCls.get(ck); if (c2 === null) { RC.unmeasured++; RC = null; } else { RC.n++; if (c2) RC.h++; }
          }
          for (let s = 0; s < SIMS; s++) {
            let ro = null, rd = null;
            for (let k = 0; k < 20 && !ro; k++) { rd = pool[Math.floor(rnd() * pool.length)]; ro = rOut(rd, m0, dir); }
            if (!ro) continue;
            if (RC) { const rc = cls2x(rd, m0, dir); if (rc !== null) { RC.simN[s]++; if (rc) RC.sims[s]++; } }
            for (const A of As) { if (ro.rNet > 0) A.pos[s] += ro.rNet; else A.neg[s] -= ro.rNet; }
            RH.simN[s]++; if (ro.hit) RH.sims[s]++;
            if (Ao) { const rv = optRs(rd, m0, dir); if (rv && rv.pnlRs !== undefined) for (const A of Ao) { if (rv.pnlRs > 0) A.pos[s] += rv.pnlRs; else A.neg[s] -= rv.pnlRs; } }
          }
        }
        if (op && op.unmeasured) { const u = op.unmeasured.replace(/\d+:\d+|\d{4,}/g, '#'); gaps.unmeasuredOpt[u] = (gaps.unmeasuredOpt[u] || 0) + 1; }
      }
      console.log(`${sym.padEnd(11)} ${V.id} events ${events.length} tradeable ${nEv}`);
    }
    gaps.instruments.push({ sym, group: GROUP, slipPerSide: slip, days: dates.length, from: dates[0], to: dates[dates.length - 1], sec: (Date.now() - t0) / 1000 });
    console.log(`${sym} done in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  }
  csv.end();
  /* hit rate vs random */
  const hitTable = [...randomHit].map(([k, RH]) => {
    const [v, g] = k.split('|'); const rates = []; for (let s = 0; s < SIMS; s++) if (RH.simN[s]) rates.push(RH.sims[s] / RH.simN[s]); rates.sort((a, b) => a - b);
    const real = RH.n ? RH.h / RH.n : null; const leads = hits.filter((h) => h.v === v && h.g === g && h.hit).map((h) => h.lead).sort((a, b) => a - b);
    const q = (p) => (leads.length ? leads[Math.min(leads.length - 1, Math.floor(p * leads.length))] : null);
    const dr = hits.filter((h) => h.v === v && h.g === g && h.dirRight !== null);
    return { variant: v, group: g, n: RH.n, hitPct: real === null ? null : 100 * real, randomMedianPct: 100 * rates[rates.length >> 1], randomP95Pct: 100 * rates[Math.floor(rates.length * 0.95)], pct: real === null ? null : (100 * rates.filter((x) => x < real).length) / rates.length,
      leadMin: { p25: q(0.25), median: q(0.5), p75: q(0.75) }, dirRightPct: dr.length ? (100 * dr.filter((h) => h.dirRight).length) / dr.length : null };
  });
  const res = TB.tables(rows, gaps); res.study = STUDY; res.group = GROUP; res.dropMock = process.env.S3_DROP_MOCK === '1'; res.rule = { source: STUDY === 'A' ? 'alerts-engine.js evSqueeze (called) via bt-squeeze-60d.js frozenRule/routeCandles/toEvents' : 'hypotheses.js PREREG.H2 (price part)', params: STUDY === 'A' ? FR.R : HY.PREREG.H2, hash: STUDY === 'A' ? FR.hash : null };
  res.hitRate = hitTable;
  if (randomCls.size) res.classMetric = [...randomCls].map(([k, RC]) => {
    const [v, g] = k.split('|'); const rates = []; for (let s = 0; s < SIMS; s++) if (RC.simN[s]) rates.push(RC.sims[s] / RC.simN[s]); rates.sort((a, b) => a - b);
    const real = RC.n ? RC.h / RC.n : null;
    return { variant: v, group: g, n: RC.n, doubled: RC.h, unmeasured: RC.unmeasured, pct2x: real === null ? null : 100 * real,
      randomMedianPct: rates.length ? 100 * rates[rates.length >> 1] : null, randomP95Pct: rates.length ? 100 * rates[Math.floor(rates.length * 0.95)] : null,
      pct: real === null || !rates.length ? null : (100 * rates.filter((x) => x < real).length) / rates.length, window: '09:21–10:20 (PREREG.H2 classStartToMin)' };
  });
  if (gaps.sens.length) { const by = {}; for (const x of gaps.sens) { const k = x.v; by[k] = by[k] || { n: 0, h: 0 }; by[k].n++; if (x.hit) by[k].h++; } res.sensitivity = by; delete gaps.sens; }
  fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify(res, null, 1));
  TB.equityCsv(rows);
  if (TBo) { const ro = TBo.tables(orows, { unmeasured: gaps.unmeasuredOpt }); fs.writeFileSync(path.join(OUT, 'options', 'result.json'), JSON.stringify(ro, null, 1)); TBo.equityCsv(orows); }
  console.log('events (tradeable, all groups)', rows.length, 'option events', orows.length, 'wrote', OUT);
}

if (require.main === module) main();
module.exports = { outcome, minuteMap, squeezeAlerts, h2Events, universeDays };
