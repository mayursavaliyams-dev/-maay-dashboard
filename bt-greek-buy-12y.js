#!/usr/bin/env node
/**
 * bt-greek-buy-12y.js — the same "can Greeks find a BUY?" search, over twelve years.
 *
 * Owner, 2026-10-07: "last 12 year no data sathe check karo" — check it against the last
 * twelve years. bt-greek-buy.js had 14 days of stock options; this has 2014-09 → 2026-09.
 *
 * WHAT TWELVE YEARS EXISTS, AND WHAT IT IS NOT
 *
 *   bt-data/bhav-multi — NSE's own F&O bhavcopy, INDEX options only (NIFTY, BANKNIFTY,
 *   FINNIFTY, MIDCPNIFTY), one row per contract per DAY: close, OI, volume, underlying.
 *   No intraday, no bid/ask, no IV. So:
 *     - IV is IMPLIED from each traded close with Black-Scholes, and every Greek from it —
 *       the same way the server fills them live.
 *     - costs are an ASSUMPTION (no spread in the file): a round-trip cost in % of premium,
 *       run at 0.5%, 1% and 2%. The main verdict is the cost-free MID test, as in docs/187.
 *     - holding periods are in days: 1, 2, 5 sessions, and to expiry.
 *     - only TRADED rows count. A bhavcopy close with zero volume can be years stale — a
 *       legacy BANKNIFTY 24900 CE shows close 1969.35 beside a settlement of 2933.90.
 *
 * THE SAME FIVE GATES AS docs/187
 *   train on the first ~7 years, judge on the last ~5 the search never saw; charge the
 *   deflated Sharpe for every rule tried; one return per DAY per side (four indices on one
 *   day are one bet on one market); excess over buying EVERY ATM option of that side that
 *   day; and costs on top.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const V = require('./bt-validate.js');

const DIR = path.join(__dirname, 'bt-data', 'bhav-multi');
const OUT = path.join(__dirname, 'bt-data', 'greek-buy-12y-result.json');
const R = 0.065;
const SPLIT = process.env.GB_SPLIT || '2021-09-01';       // train before, test from
const MIN_DAYS = Number(process.env.GB_MIN_DAYS || 60);
const C = { date: 0, sym: 7, expiry: 9, strike: 11, type: 12, close: 17, under: 20, oi: 22, chgOi: 23, vol: 24 };
const num = (v) => { const x = Number(v); return Number.isFinite(x) ? x : null; };
const N = (x) => V.normCdf(x);
const n = (x) => Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI);

function bsPrice(type, S, K, s, T) {
  const sq = Math.sqrt(T), d1 = (Math.log(S / K) + (R + s * s / 2) * T) / (s * sq), d2 = d1 - s * sq;
  return type === 'CE' ? S * N(d1) - K * Math.exp(-R * T) * N(d2) : K * Math.exp(-R * T) * N(-d2) - S * N(-d1);
}
/* implied vol by bisection; null when the price is below intrinsic or no vol fits */
function impliedVol(type, S, K, price, T) {
  if (!(price > 0) || !(T > 0)) return null;
  const intrinsic = type === 'CE' ? Math.max(0, S - K * Math.exp(-R * T)) : Math.max(0, K * Math.exp(-R * T) - S);
  if (price <= intrinsic + 1e-6) return null;
  let lo = 0.005, hi = 5;
  if (bsPrice(type, S, K, hi, T) < price) return null;
  for (let i = 0; i < 80; i++) { const m = (lo + hi) / 2; if (bsPrice(type, S, K, m, T) > price) hi = m; else lo = m; }
  return (lo + hi) / 2;
}
function greeks(type, S, K, s, T) {
  const sq = Math.sqrt(T), d1 = (Math.log(S / K) + (R + s * s / 2) * T) / (s * sq), d2 = d1 - s * sq;
  const thetaYr = type === 'CE'
    ? -(S * n(d1) * s) / (2 * sq) - R * K * Math.exp(-R * T) * N(d2)
    : -(S * n(d1) * s) / (2 * sq) + R * K * Math.exp(-R * T) * N(-d2);
  return { delta: type === 'CE' ? N(d1) : N(d1) - 1, gamma: n(d1) / (S * s * sq), thetaDay: thetaYr / 365, vega: S * n(d1) * sq / 100 };
}

/* ── pass 1: per index per day, the underlying, the nearest expiry > today, its ATM legs,
       PCR, and every TRADED close of contracts near the money (for exits) ─────────── */
function load() {
  const files = fs.readdirSync(DIR).filter((f) => /^idx-\d{8}\.csv$/.test(f)).sort();
  const days = [];
  const under = new Map();            // sym -> Map(day -> close)
  const closes = new Map();           // `${sym}|${exp}|${k}|${type}` -> Map(day -> close)  (traded only)
  const daily = [];                   // { day, sym, exp, S, legs:{CE,PE}, pcr }
  for (const f of files) {
    const day = f.slice(4, 8) + '-' + f.slice(8, 10) + '-' + f.slice(10, 12);
    days.push(day);
    const per = new Map();            // sym -> { S, rows: [] }
    for (const line of fs.readFileSync(path.join(DIR, f), 'utf8').split('\n')) {
      if (!line) continue;
      const c = line.split(',');
      const sym = c[C.sym], type = c[C.type];
      if (type !== 'CE' && type !== 'PE') continue;
      const S = num(c[C.under]); if (!(S > 0)) continue;
      if (!per.has(sym)) per.set(sym, { S, rows: [] });
      per.get(sym).rows.push({ exp: c[C.expiry], k: num(c[C.strike]), type, close: num(c[C.close]), oi: num(c[C.oi]), chgOi: num(c[C.chgOi]), vol: num(c[C.vol]) });
    }
    for (const [sym, p] of per) {
      if (!under.has(sym)) under.set(sym, new Map());
      under.get(sym).set(day, p.S);
      const exps = [...new Set(p.rows.map((r) => r.exp))].filter((e) => e > day).sort();
      const near = exps[0];
      if (!near) continue;
      /* keep traded closes within ±6% of spot for the two nearest expiries — exits need them */
      for (const r of p.rows) {
        if (!(r.vol > 0) || !(r.close > 0) || !exps.slice(0, 2).includes(r.exp)) continue;
        if (Math.abs(r.k / p.S - 1) > 0.06) continue;
        const key = `${sym}|${r.exp}|${r.k}|${r.type}`;
        if (!closes.has(key)) closes.set(key, new Map());
        closes.get(key).set(day, r.close);
      }
      const nr = p.rows.filter((r) => r.exp === near);
      let atm = null;
      for (const r of nr) if (r.k !== null && (atm === null || Math.abs(r.k - p.S) < Math.abs(atm - p.S))) atm = r.k;
      const legs = {};
      for (const type of ['CE', 'PE']) legs[type] = nr.find((r) => r.k === atm && r.type === type) || null;
      const ceOi = nr.filter((r) => r.type === 'CE').reduce((a, r) => a + (r.oi || 0), 0);
      const peOi = nr.filter((r) => r.type === 'PE').reduce((a, r) => a + (r.oi || 0), 0);
      daily.push({ day, sym, exp: near, S: p.S, atm, legs, pcr: ceOi > 0 ? peOi / ceOi : null });
    }
  }
  return { days, under, closes, daily };
}

/* ── pass 2: candidate trades with features and forward returns ───────────────── */
function build({ days, under, closes, daily }) {
  const dayIdx = new Map(days.map((d, i) => [d, i]));
  const ivHist = new Map();            // sym -> [atm iv by day, in order]
  const volHist = new Map();           // sym|type -> recent ATM volumes
  const trades = [];
  for (const d of daily) {
    const S = d.S, i = dayIdx.get(d.day);
    const u = under.get(d.sym);
    const uAt = (j) => (days[j] ? u.get(days[j]) : undefined);
    const ret = (a, b) => (a > 0 && b > 0 ? (b / a - 1) * 100 : null);
    /* realised vol: prior 20 close-to-close returns of the underlying */
    const rr = [];
    for (let j = i - 20; j < i; j++) { const a = uAt(j - 1), b = uAt(j); if (a > 0 && b > 0) rr.push(Math.log(b / a)); }
    let rv = null;
    if (rr.length >= 15) { const m = rr.reduce((a, b) => a + b, 0) / rr.length; rv = Math.sqrt(rr.reduce((a, b) => a + (b - m) ** 2, 0) / (rr.length - 1)) * Math.sqrt(252) * 100; }
    const mom1 = ret(uAt(i - 1), S), mom5 = ret(uAt(i - 5), S), mom20 = ret(uAt(i - 20), S);
    const T = (Date.parse(d.exp + 'T15:30:00+05:30') - Date.parse(d.day + 'T15:30:00+05:30')) / (365 * 86400e3);
    const dte = T * 365;
    const ivs = [];
    for (const type of ['CE', 'PE']) {
      const L = d.legs[type];
      if (!L || !(L.vol > 0) || !(L.close > 0)) continue;
      const s = impliedVol(type, S, d.atm, L.close, T);
      if (s === null) continue;
      ivs.push(s * 100);
      const g = greeks(type, S, d.atm, s, T);
      const prior = ivHist.get(d.sym) || [];
      const win = prior.slice(-252);
      const vk = `${d.sym}|${type}`, vh = volHist.get(vk) || [];
      const avgVol = vh.length >= 10 ? vh.slice(-20).reduce((a, b) => a + b, 0) / Math.min(20, vh.length) : null;
      const sgn = type === 'CE' ? 1 : -1;
      const f = {
        iv: s * 100, ivRank: win.length >= 120 ? win.filter((v) => v <= s * 100).length / win.length : null,
        ivMinusRv: rv !== null ? s * 100 - rv : null,
        delta: Math.abs(g.delta), gammaPct: g.gamma * S / L.close * 100, thetaPct: -g.thetaDay / L.close * 100,
        vegaPct: g.vega / L.close * 100, reqMovePct: L.close / (Math.abs(g.delta) * S) * 100, dte,
        mom1: mom1 === null ? null : sgn * mom1, mom5: mom5 === null ? null : sgn * mom5, mom20: mom20 === null ? null : sgn * mom20,
        oiChgPct: L.oi > 0 && L.chgOi !== null ? L.chgOi / Math.max(1, L.oi - L.chgOi) * 100 : null,
        volRatio: avgVol ? L.vol / avgVol : null, pcr: d.pcr, dow: new Date(d.day + 'T00:00:00Z').getUTCDay(),
      };
      /* forward returns on the SAME contract, traded closes only; to expiry = intrinsic */
      const key = `${d.sym}|${d.exp}|${d.atm}|${type}`, cl = closes.get(key) || new Map();
      const fwd = {};
      for (const [h, steps] of [['d1', 1], ['d2', 2], ['d5', 5]]) {
        const dd = days[i + steps];
        fwd[h] = dd && dd <= d.exp && cl.has(dd) ? (cl.get(dd) / L.close - 1) * 100 : null;
      }
      const Sx = u.get(d.exp);
      fwd.exp = Sx > 0 ? ((type === 'CE' ? Math.max(0, Sx - d.atm) : Math.max(0, d.atm - Sx)) / L.close - 1) * 100 : null;
      trades.push({ day: d.day, sym: d.sym, type, f, fwd });
      vh.push(L.vol); volHist.set(vk, vh);
    }
    if (ivs.length) { if (!ivHist.has(d.sym)) ivHist.set(d.sym, []); ivHist.get(d.sym).push(ivs.reduce((a, b) => a + b, 0) / ivs.length); }
  }
  return trades;
}

/* ── evaluation: one basket per DAY per side; excess over all ATM of that side that day ── */
function baskets(rows, hz, costPct) {
  const by = new Map();
  for (const t of rows) { const r = t.fwd[hz]; if (r === null || r === undefined) continue; if (!by.has(t.day)) by.set(t.day, []); by.get(t.day).push(r - costPct); }
  return new Map([...by].map(([k, a]) => [k, a.reduce((x, y) => x + y, 0) / a.length / 100]));
}
function stats(sel, base) {
  const keys = [...sel.keys()];
  const s = keys.map((k) => sel.get(k));
  const ex = keys.filter((k) => base.has(k)).map((k) => sel.get(k) - base.get(k));
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  return { days: s.length, mean: s.length ? mean(s) * 100 : null, sharpe: s.length > 2 ? V.sharpe(s) : null,
    win: s.length ? s.filter((x) => x > 0).length / s.length * 100 : null,
    exMean: ex.length ? mean(ex) * 100 : null, exSharpe: ex.length > 2 ? V.sharpe(ex) : null, exSeries: ex };
}
const quantile = (vals, q) => { const s = vals.filter((v) => v !== null && Number.isFinite(v)).sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : null; };

function main() {
  const t0 = Date.now();
  const data = load();
  const trades = build(data);
  const HZ = ['d1', 'd2', 'd5', 'exp'];
  const train = trades.filter((t) => t.day < SPLIT), test = trades.filter((t) => t.day >= SPLIT);
  const FE = Object.keys(trades[0].f);
  const syms = [...new Set(trades.map((t) => t.sym))];
  console.log(`\nGREEK-BUY SEARCH · 12 YEARS · INDEX OPTIONS — read in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  console.log(`  ${data.days.length} trading days (${data.days[0]} .. ${data.days[data.days.length - 1]}) · ${syms.join(', ')}`);
  console.log(`  ${trades.length} ATM buys (traded closes, IV implied) · train before ${SPLIT}: ${train.length} · test from ${SPLIT}: ${test.length}`);
  console.log(`  parameters (${FE.length}): ${FE.join(', ')}`);

  console.log('\n  BASELINE — buy every ATM option of a side at the close (mean % per day-basket)');
  console.log('    side hz   │ train mid  win  │ test mid   win  │ test after 1% cost');
  for (const type of ['CE', 'PE']) for (const hz of HZ) {
    const tr = stats(baskets(train.filter((t) => t.type === type), hz, 0), new Map());
    const te = stats(baskets(test.filter((t) => t.type === type), hz, 0), new Map());
    const te1 = stats(baskets(test.filter((t) => t.type === type), hz, 1), new Map());
    console.log(`    ${type} ${hz.padEnd(4)} │ ${tr.mean.toFixed(2).padStart(7)}% ${tr.win.toFixed(0).padStart(3)}% │ ${te.mean.toFixed(2).padStart(7)}% ${te.win.toFixed(0).padStart(3)}% │ ${te1.mean.toFixed(2).padStart(7)}%`);
  }

  /* rules: thresholds from TRAIN only */
  const conds = [];
  for (const fe of FE) for (const q of [0.2, 0.3, 0.4, 0.6, 0.7, 0.8]) {
    const v = quantile(train.map((t) => t.f[fe]), q); if (v === null) continue;
    const id = `${fe} ${q < 0.5 ? '<=' : '>='} q${Math.round(q * 100)} (${+v.toFixed(3)})`;
    conds.push({ id, fe, q, test: q < 0.5 ? (t) => t.f[fe] !== null && t.f[fe] <= v : (t) => t.f[fe] !== null && t.f[fe] >= v });
  }
  const rules = conds.map((c) => ({ id: c.id, test: c.test }));
  const pc = conds.filter((c) => c.q === 0.3 || c.q === 0.7);
  for (let a = 0; a < pc.length; a++) for (let b = a + 1; b < pc.length; b++) {
    if (pc[a].fe === pc[b].fe) continue;
    const A = pc[a], B = pc[b];
    rules.push({ id: `${A.id} AND ${B.id}`, test: (t) => A.test(t) && B.test(t) });
  }
  const nTrials = rules.length * 2 * HZ.length;
  console.log(`\n  SEARCH SPACE: ${rules.length} rules × 2 sides × ${HZ.length} holding periods = ${nTrials} trials`);

  /* cost-free (mid) search: does anything pick options that do BETTER than the rest? */
  const base = {};
  for (const type of ['CE', 'PE']) for (const hz of HZ) {
    base[`tr|${type}|${hz}`] = baskets(train.filter((t) => t.type === type), hz, 0);
    base[`te|${type}|${hz}`] = baskets(test.filter((t) => t.type === type), hz, 0);
  }
  const scored = [];
  for (const type of ['CE', 'PE']) {
    const trT = train.filter((t) => t.type === type), teT = test.filter((t) => t.type === type);
    for (const r of rules) {
      const a = trT.filter(r.test), b = teT.filter(r.test);
      for (const hz of HZ) {
        const st = stats(baskets(a, hz, 0), base[`tr|${type}|${hz}`]);
        if (st.days < MIN_DAYS || st.exSharpe === null) continue;
        const teDays = new Set(b.filter((t) => t.fwd[hz] !== null).map((t) => t.day)).size;
        if (teDays < MIN_DAYS) continue;
        scored.push({ type, hz, rule: r.id, train: st, teRows: b });
      }
    }
  }
  scored.sort((x, y) => y.train.exSharpe - x.train.exSharpe);
  console.log(`  rules with ≥ ${MIN_DAYS} trading days in BOTH halves: ${scored.length}`);

  console.log('\n  THE 25 BEST ON 2014–2021 (excess over all ATM, no costs), judged on 2021–2026');
  console.log('    side hz   │ TRAIN raw  excess  exSh │ TEST raw   excess  exSh  exWin  days │ after 1%  DSR   rule');
  const fx = (v, d = 2) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : v.toFixed(d));
  const results = [];
  for (const s of scored.slice(0, 25)) {
    const te = stats(baskets(s.teRows, s.hz, 0), base[`te|${s.type}|${s.hz}`]);
    const te1 = stats(baskets(s.teRows, s.hz, 1), new Map());
    const exWin = te.exSeries.length ? te.exSeries.filter((x) => x > 0).length / te.exSeries.length * 100 : null;
    const dsr = te.exSeries.length >= 10 ? V.deflatedSharpe(te.exSeries, nTrials) : null;
    results.push({ side: s.type, hz: s.hz, rule: s.rule, train: { mean: s.train.mean, exMean: s.train.exMean, exSharpe: s.train.exSharpe, days: s.train.days },
      test: { mean: te.mean, exMean: te.exMean, exSharpe: te.exSharpe, exWin, days: te.days, meanAfter1pct: te1.mean }, dsr: dsr ? { dsr: dsr.dsr, verdict: dsr.verdict } : null });
    console.log(`    ${s.type} ${s.hz.padEnd(4)} │ ${fx(s.train.mean).padStart(7)}% ${fx(s.train.exMean).padStart(6)}% ${fx(s.train.exSharpe).padStart(5)} │ ${fx(te.mean).padStart(7)}% ${fx(te.exMean).padStart(6)}% ${fx(te.exSharpe).padStart(5)} ${fx(exWin, 0).padStart(4)}% ${String(te.days).padStart(5)} │ ${fx(te1.mean).padStart(6)}%  ${dsr ? (dsr.dsr * 100).toFixed(0).padStart(3) + '%' : '  — '}  ${s.rule}`);
  }

  const beats = results.filter((r) => r.test.exMean > 0);
  const passDsr = results.filter((r) => r.test.exMean > 0 && r.dsr && r.dsr.dsr >= 0.95);
  const money = (c) => results.filter((r) => r.test.exMean > 0 && r.dsr && r.dsr.dsr >= 0.95 && r.test.mean - c > 0);
  console.log('\n  VERDICT (top 25 of 2014–2021, on 2021–2026)');
  console.log(`    beat buying every ATM option of the same side, same day : ${beats.length}`);
  console.log(`    … and passed the deflated Sharpe at 95% (${nTrials} trials)  : ${passDsr.length}`);
  console.log(`    … and still made money at a 0.5% / 1% / 2% round-trip cost : ${money(0.5).length} / ${money(1).length} / ${money(2).length}`);
  passDsr.forEach((p) => console.log(`      • ${p.side} ${p.hz}: ${p.rule} — test raw ${p.test.mean.toFixed(2)}%, excess ${p.test.exMean.toFixed(2)}%, ${p.test.days} days`));

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ builtAt: new Date().toISOString(), split: SPLIT, days: data.days.length, trades: trades.length, nTrials, top: results }, null, 1));
  console.log(`  written ${path.relative(__dirname, OUT)} · ${((Date.now() - t0) / 1000).toFixed(0)} s\n`);
}

if (require.main === module) main();
module.exports = { impliedVol, greeks, bsPrice };
