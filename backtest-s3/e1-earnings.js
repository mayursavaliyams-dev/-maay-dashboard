#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/e1-earnings.js — STRATEGY-S3-E v1 §E1: pre-result ATM straddle (close of S0, the last session BEFORE the
 * meeting date) vs the realized move to the reaction session r. Per event: implied I, realized gap / extreme / close,
 * ratio, realized > breakeven, IV crush, straddle ₹ after costs. Random baseline (same stock, random non-result session
 * of the same year, same number of sessions), OOS 2020-23 / 2024-26, ranked "systematically cheap" list, DSR with the
 * GLOBAL trial count. 0 Dhan calls (NSE bhavcopy on disk).
 *
 * Implementation reading of §E1 "closes > 0": an option close with 0 volume that day is a STALE last-trade price
 * (measured: RELIANCE 1420 CE 2020-01-10 close 102.15, settle 135.35, vol 0), so both legs must have TRADED (vol > 0)
 * at S0 and at r, else the event is unmeasured with that reason.
 *
 *   node --max-old-space-size=8000 backtest-s3/e1-earnings.js [--sims 1000] [--tag e1-<date>]
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const C = require('./core.js');
const CH = require('../charges.js');
const TR = require('./trials.js');
const RG = require('./regimes.js');

const ROOT = path.join(__dirname, '..');
const BT = path.join(ROOT, 'bt-data');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const SIMS = Number(opt('--sims', 1000)), SEED = Number(opt('--seed', 20261013));
const TAG = opt('--tag', `e1-${new Date(Date.now() + 19800e3).toISOString().slice(0, 10)}`);
const OUT = path.join(ROOT, 'data-s3', 'out', TAG);
const FROM = '2019-12-01', R_FROM = '2020-01-01', R_TO = '2026-10-12';
const CAP = 25000, SLIP = 0.01, RATE = 0.065;
const TRAIN = [2020, 2023], TEST = [2024, 2026];

/* ───────── pure pieces (tested) ───────── */
function ncdf(x) { return C.normCdf(x); }
function bs(S, K, T, r, sig, type) {
  if (!(T > 0) || !(sig > 0)) return Math.max(0, type === 'CE' ? S - K : K - S);
  const d1 = (Math.log(S / K) + (r + sig * sig / 2) * T) / (sig * Math.sqrt(T)), d2 = d1 - sig * Math.sqrt(T);
  return type === 'CE' ? S * ncdf(d1) - K * Math.exp(-r * T) * ncdf(d2) : K * Math.exp(-r * T) * ncdf(-d2) - S * ncdf(-d1);
}
/** implied vol by bisection; null when the price is outside [intrinsic, S] */
function iv(price, S, K, T, r, type) {
  if (!(price > 0) || !(T > 0)) return null;
  let lo = 1e-4, hi = 5; if (bs(S, K, T, r, hi, type) < price || bs(S, K, T, r, lo, type) > price) return null;
  for (let i = 0; i < 80; i++) { const m = (lo + hi) / 2; if (bs(S, K, T, r, m, type) > price) hi = m; else lo = m; }
  return (lo + hi) / 2;
}
const yearsTo = (from, expiry) => Math.max(0, (Date.parse(expiry + 'T15:30:00+05:30') - Date.parse(from + 'T15:30:00+05:30')) / (365 * 86400e3));
/** ₹ result of a straddle bought at (ce0, pe0) and sold at (ce1, pe1), ₹CAP premium, 1 % slippage per side, charges.js */
function straddlePnl(ce0, pe0, ce1, pe1) {
  const b = (ce0 + pe0) * (1 + SLIP), units = CAP / b;
  const gross = units * ((ce1 + pe1) * (1 - SLIP) - b);
  const ch = CH.roundTripCharges(ce0 * (1 + SLIP), ce1 * (1 - SLIP), units).total + CH.roundTripCharges(pe0 * (1 + SLIP), pe1 * (1 - SLIP), units).total;
  return gross - ch;
}
const median = (a) => { const b = a.filter(Number.isFinite).sort((x, y) => x - y); if (!b.length) return null; const k = b.length >> 1; return b.length % 2 ? b[k] : (b[k - 1] + b[k]) / 2; };

/* ───────── data ───────── */
function loadEquity(dates, syms) {
  const eq = new Map();
  for (const d of dates) {
    const f = path.join(BT, 'bhav-equity', `eq-${d.replace(/-/g, '')}.csv.gz`); if (!fs.existsSync(f)) continue;
    const t = zlib.gunzipSync(fs.readFileSync(f)).toString().split('\n'); const h = t[0].split(',');
    const iS = h.indexOf('sym'), iO = h.indexOf('open'), iH = h.indexOf('high'), iL = h.indexOf('low'), iC = h.indexOf('close');
    const m = new Map();
    for (let i = 1; i < t.length; i++) { const c = t[i].split(','); if (!syms.has(c[iS])) continue; m.set(c[iS], { o: +c[iO], h: +c[iH], l: +c[iL], c: +c[iC] }); }
    eq.set(d, m);
  }
  return eq;
}
/** per date → Map(sym → Map(expiry → Map(strike → {ce:{c,v}, pe:{c,v}}))) for the first 2 expiries ≥ date */
function loadOptions(dates, syms) {
  const op = new Map();
  for (const d of dates) {
    const f = path.join(BT, 'bhav-stocks', `stk-${d.replace(/-/g, '')}.csv.gz`); if (!fs.existsSync(f)) continue;
    const t = zlib.gunzipSync(fs.readFileSync(f)).toString().split('\n');
    const bySym = new Map();
    for (let i = 1; i < t.length; i++) {
      const c = t[i].split(','); if (c.length < 13 || !syms.has(c[1]) || c[2] < d) continue;
      let ex = bySym.get(c[1]); if (!ex) { ex = new Map(); bySym.set(c[1], ex); }
      let ks = ex.get(c[2]); if (!ks) { ks = new Map(); ex.set(c[2], ks); }
      const K = Number(c[3]); let x = ks.get(K); if (!x) { x = {}; ks.set(K, x); }
      x[c[4] === 'CE' ? 'ce' : 'pe'] = { c: Number(c[8]), v: Number(c[12]) };
    }
    for (const [s, ex] of bySym) { const keep = [...ex.keys()].sort().slice(0, 2); for (const e of [...ex.keys()]) if (!keep.includes(e)) ex.delete(e); }
    op.set(d, bySym);
  }
  return op;
}

/** one straddle window S0 → r for stock sym; → result object or { unmeasured } */
function measure(EQ, OP, sessions, iS0, iR, sym) {
  const S0 = sessions[iS0], R = sessions[iR];
  const e0 = EQ.get(S0) && EQ.get(S0).get(sym), eR = EQ.get(R) && EQ.get(R).get(sym);
  if (!e0 || !eR || !(e0.c > 0)) return { unmeasured: 'no stock bhav on S0 or r' };
  const ex0 = OP.get(S0) && OP.get(S0).get(sym); if (!ex0) return { unmeasured: 'no options listed on S0' };
  const expiry = [...ex0.keys()].sort().find((x) => x >= R); if (!expiry) return { unmeasured: 'no expiry ≥ r listed on S0' };
  const ks = ex0.get(expiry); const P0 = e0.c;
  const both = [...ks.entries()].filter(([, x]) => x.ce && x.pe);
  if (!both.length) return { unmeasured: 'no strike with both CE and PE' };
  both.sort((a, b) => Math.abs(a[0] - P0) - Math.abs(b[0] - P0) || a[0] - b[0]);
  const [K, x0] = both[0];
  if (!(x0.ce.v > 0 && x0.pe.v > 0 && x0.ce.c > 0 && x0.pe.c > 0)) return { unmeasured: 'ATM straddle not traded on S0' };
  const exR = OP.get(R) && OP.get(R).get(sym); const xR = exR && exR.get(expiry) && exR.get(expiry).get(K);
  if (!xR || !xR.ce || !xR.pe || !(xR.ce.v > 0 && xR.pe.v > 0)) return { unmeasured: 'straddle not traded on r' };
  const I = (x0.ce.c + x0.pe.c) / P0;
  let ext = 0; for (let i = iS0 + 1; i <= iR; i++) { const e = EQ.get(sessions[i]) && EQ.get(sessions[i]).get(sym); if (e) ext = Math.max(ext, Math.abs(e.h / P0 - 1), Math.abs(e.l / P0 - 1)); }
  const realized = { gap: Math.abs(eR.o / P0 - 1), extreme: ext, close: Math.abs(eR.c / P0 - 1) };
  const iv0 = [iv(x0.ce.c, P0, K, yearsTo(S0, expiry), RATE, 'CE'), iv(x0.pe.c, P0, K, yearsTo(S0, expiry), RATE, 'PE')];
  const ivR = [iv(xR.ce.c, eR.c, K, yearsTo(R, expiry), RATE, 'CE'), iv(xR.pe.c, eR.c, K, yearsTo(R, expiry), RATE, 'PE')];
  const cr = [0, 1].map((k) => (iv0[k] && ivR[k] ? ivR[k] / iv0[k] - 1 : null)).filter((x) => x !== null);
  return { S0, R, expiry, K, P0, I, realized, ratio: realized.close / I, ratioGap: realized.gap / I, ratioExt: realized.extreme / I, beyondBE: realized.close > I,
    ivCrush: cr.length ? cr.reduce((a, b) => a + b, 0) / cr.length : null, pnl: straddlePnl(x0.ce.c, x0.pe.c, xR.ce.c, xR.pe.c) };
}

function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const strategySha = crypto.createHash('sha1').update(fs.readFileSync(path.join(ROOT, 'STRATEGY-S3-E.md'))).digest('hex');
  const H = JSON.parse(fs.readFileSync(path.join(BT, 'results-move-history.json'), 'utf8'));
  const allEv = H.events;
  const evs = allEv.filter((e) => e.r >= R_FROM && e.r <= R_TO);
  const syms = new Set(evs.map((e) => e.s));
  const sessions = fs.readdirSync(path.join(BT, 'bhav-equity')).filter((f) => /^eq-\d{8}\.csv\.gz$/.test(f)).map((f) => `${f.slice(3, 7)}-${f.slice(7, 9)}-${f.slice(9, 11)}`).filter((d) => d >= FROM).sort();
  const idx = new Map(sessions.map((d, i) => [d, i]));
  console.log(`events ${evs.length}, stocks ${syms.size}, sessions ${sessions.length}; loading bhav …`);
  const EQ = loadEquity(sessions, syms); const OP = loadOptions(sessions, syms);
  console.log('loaded');
  /* result blackout per stock: sessions within 5 of any meeting / reaction (all years) */
  const black = new Map();
  for (const e of allEv) { if (!syms.has(e.s)) continue; let b = black.get(e.s); if (!b) { b = new Set(); black.set(e.s, b); }
    for (const d of [e.m, e.r]) { if (!d) continue; let i = sessions.findIndex((x) => x >= d); if (i < 0) continue; for (let k = i - 5; k <= i + 5; k++) if (k >= 0 && k < sessions.length) b.add(k); } }
  const TB = require('./tables.js').make({ SIMS, SEED, VARIANTS: [{ id: 'E1-straddle' }], OUT, strategySha, GROUPS: ['stocks'], LABEL: 'E1 — pre-result ATM straddle S0 close → reaction-session close, ₹ on ₹25,000, charges.js + 1 % slippage per side per leg (bhavcopy closes, both legs traded)' });
  const rnd = C.mulberry32(SEED); const TREND = RG.niftyTrend(); const VIX = RG.vixLevel();
  const rows = [], meas = [], gaps = { unmeasured: {}, events: evs.length };
  const simRatio = new Float64Array(SIMS), simN = new Float64Array(SIMS), simBE = new Float64Array(SIMS);
  const memo = new Map();
  const randomM = (sym, iS0, k) => { const key = `${sym}|${iS0}|${k}`; if (!memo.has(key)) memo.set(key, measure(EQ, OP, sessions, iS0, iS0 + k, sym)); return memo.get(key); };
  const csv = fs.createWriteStream(path.join(OUT, 'events.csv'));
  csv.write('sym,meeting,S0,r,year,expiry,strike,P0,implied,gap,extreme,close,ratio,ratioGap,ratioExt,beyondBE,ivCrush,pnlRs,unmeasured\n');
  for (const e of evs) {
    let iM = sessions.findIndex((x) => x >= e.m); const iR = idx.get(e.r);
    if (iR === undefined || iM < 1) { gaps.unmeasured['reaction session not in bhav'] = (gaps.unmeasured['reaction session not in bhav'] || 0) + 1; continue; }
    const iS0 = iM - 1;                    // last session strictly before the meeting date
    const k = iR - iS0;
    const res = measure(EQ, OP, sessions, iS0, iR, e.s);
    const y = Number(e.r.slice(0, 4));
    if (res.unmeasured) { gaps.unmeasured[res.unmeasured] = (gaps.unmeasured[res.unmeasured] || 0) + 1; csv.write([e.s, e.m, sessions[iS0], e.r, y, '', '', '', '', '', '', '', '', '', '', '', '', '', res.unmeasured].join(',') + '\n'); continue; }
    csv.write([e.s, e.m, res.S0, res.R, y, res.expiry, res.K, res.P0, res.I.toFixed(5), res.realized.gap.toFixed(5), res.realized.extreme.toFixed(5), res.realized.close.toFixed(5), res.ratio.toFixed(4), res.ratioGap.toFixed(4), res.ratioExt.toFixed(4), res.beyondBE, res.ivCrush === null ? '' : res.ivCrush.toFixed(4), res.pnl.toFixed(0), ''].join(',') + '\n');
    meas.push({ s: e.s, y, ...res });
    const tags = { trend: TREND(res.S0), strength: 'n/a', vol: VIX(res.S0), era: 'monthly', expiryDay: false, resultDay: true, budgetDay: RG.BUDGET.has(res.R) };
    rows.push({ v: 'E1-straddle', g: 'stocks', s: e.s, d: res.R, y, dir: 0, r: res.pnl, ...tags });
    const keys = [`stocks|E1-straddle|Y${y}`, `stocks|E1-straddle|trend=${tags.trend}`, `stocks|E1-straddle|vol=${tags.vol}`].map(TB.acc);
    const pool = []; const b = black.get(e.s) || new Set();
    for (let i = 0; i < sessions.length - k; i++) if (Number(sessions[i].slice(0, 4)) === Number(res.S0.slice(0, 4)) && !b.has(i) && !b.has(i + k)) pool.push(i);
    for (let s = 0; s < SIMS && pool.length; s++) {
      let m = null; for (let t = 0; t < 20 && (!m || m.unmeasured); t++) m = randomM(e.s, pool[Math.floor(rnd() * pool.length)], k);
      if (!m || m.unmeasured) continue;
      for (const A of keys) { if (m.pnl > 0) A.pos[s] += m.pnl; else A.neg[s] -= m.pnl; }
      simRatio[s] += m.ratio; simN[s]++; if (m.beyondBE) simBE[s]++;
    }
  }
  csv.end();
  /* tables + random for ratio / breakeven */
  const res = TB.tables(rows, gaps);
  const mr = meas.map((x) => x.ratio), meanRatio = mr.reduce((a, b) => a + b, 0) / mr.length;
  const sr = [], sb = []; for (let s = 0; s < SIMS; s++) if (simN[s]) { sr.push(simRatio[s] / simN[s]); sb.push((100 * simBE[s]) / simN[s]); } sr.sort((a, b) => a - b); sb.sort((a, b) => a - b);
  const be = (100 * meas.filter((x) => x.beyondBE).length) / meas.length;
  res.e1 = {
    measured: meas.length, events: evs.length,
    meanRatio, medianRatio: median(mr), randomMeanRatio: { median: sr[sr.length >> 1], p95: sr[Math.floor(sr.length * 0.95)], pct: (100 * sr.filter((x) => x < meanRatio).length) / sr.length },
    beyondBEPct: be, randomBEPct: { median: sb[sb.length >> 1], p95: sb[Math.floor(sb.length * 0.95)], pct: (100 * sb.filter((x) => x < be).length) / sb.length },
    medianImpliedPct: 100 * median(meas.map((x) => x.I)), medianRealizedPct: { gap: 100 * median(meas.map((x) => x.realized.gap)), extreme: 100 * median(meas.map((x) => x.realized.extreme)), close: 100 * median(meas.map((x) => x.realized.close)) },
    medianRatioGap: median(meas.map((x) => x.ratioGap)), medianRatioExt: median(meas.map((x) => x.ratioExt)), medianIvCrushPct: 100 * median(meas.map((x) => x.ivCrush)),
    train: (() => { const t = meas.filter((x) => x.y >= TRAIN[0] && x.y <= TRAIN[1]); return { n: t.length, medianRatio: median(t.map((x) => x.ratio)), pf: C.pf(rows.filter((r) => r.y >= TRAIN[0] && r.y <= TRAIN[1]).map((r) => r.r)) }; })(),
    test: (() => { const t = meas.filter((x) => x.y >= TEST[0] && x.y <= TEST[1]); return { n: t.length, medianRatio: median(t.map((x) => x.ratio)), pf: C.pf(rows.filter((r) => r.y >= TEST[0] && r.y <= TEST[1]).map((r) => r.r)) }; })(),
  };
  /* per stock + the "systematically cheap" list (§E1 ranked list) */
  const per = new Map(); for (const x of meas) { if (!per.has(x.s)) per.set(x.s, []); per.get(x.s).push(x); }
  res.perStock = [...per].map(([s, a]) => {
    const tr = a.filter((x) => x.y <= TRAIN[1]), te = a.filter((x) => x.y >= TEST[0]);
    return { sym: s, n: a.length, medianRatio: median(a.map((x) => x.ratio)), beyondBEPct: (100 * a.filter((x) => x.beyondBE).length) / a.length, medianIvCrushPct: 100 * (median(a.map((x) => x.ivCrush)) ?? NaN),
      pnlRs: a.reduce((q, x) => q + x.pnl, 0), nTrain: tr.length, ratioTrain: median(tr.map((x) => x.ratio)), nTest: te.length, ratioTest: median(te.map((x) => x.ratio)), pfTest: C.pf(te.map((x) => x.pnl)) };
  }).sort((a, b) => (b.medianRatio || 0) - (a.medianRatio || 0));
  res.cheapList = res.perStock.filter((p) => p.nTrain >= 8 && p.ratioTrain > 1.2 && p.nTest >= 3 && p.ratioTest > 1.2).sort((a, b) => b.ratioTest - a.ratioTest);
  res.trainCandidates = res.perStock.filter((p) => p.nTrain >= 8 && p.ratioTrain > 1.2).length;
  /* global trials + deflated significance */
  const N = TR.add({ study: 'E1 earnings straddles', run: `${TAG} (whole-study rule + cheap-list rule)`, rows: 2, note: 'STRATEGY-S3-E §E1' });
  res.globalTrials = N; res.dsr = C.deflatedSharpe(rows.map((r) => r.r / CAP), N);
  fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify(res, null, 1));
  console.log(`measured ${meas.length} / ${evs.length}; unmeasured ${JSON.stringify(gaps.unmeasured)}; global trials ${N}; wrote ${OUT}`);
}

if (require.main === module) main();
module.exports = { bs, iv, straddlePnl, yearsTo, median, measure };
