#!/usr/bin/env node
/**
 * bt-greek-buy-12y-stocks.js — the Greek buy search on twelve years of STOCK options.
 *
 * Third test of one question (docs/187 stock options 14 days, docs/188 index options
 * 12 years): does any Greek or other parameter pick option BUYS that beat buying every
 * ATM option, on years the search never saw?
 *
 * DATA  bt-data/bhav-stocks/stk-*.csv.gz (bt-bhav-stocks.js): ~200 stocks a day, two
 *       nearest expiries, strikes within ±10%, daily closes, volume kept.
 *
 * WHAT IS DIFFERENT FROM docs/188, AND WHY
 *   1. NO OVERLAP. docs/188 §4: a to-expiry trade entered on consecutive days is one bet
 *      counted many times, and that is what made its only "interesting" rule look good.
 *      Here every holding period is NON-overlapping: 1-day entries every day, 2-day every
 *      2nd day, 5-day every 5th day, and to-expiry is scored as ONE basket per expiry.
 *   2. FUTURE AS UNDERLYING. Before 2024-07 the file has no stock price, so the near-month
 *      future is used. IV is then solved with Black-76 (S = F·e^(−rT)), which is the right
 *      model for an option priced off a future — not Black-Scholes on F.
 *   3. COSTS. Stock options are wide: the live archive measured an ATM spread of 4.1% of
 *      premium. Costs are assumed at 2%, 4% and 6% per round trip; the main test is still
 *      cost-free, as in docs/187 §5.
 *
 * The other gates are unchanged: train 2014-09 → 2021-08, judge 2021-09 → 2026-09;
 * deflated Sharpe charged for every trial; excess over buying EVERY ATM option of the same
 * side at the same time; only TRADED closes (volume > 0) for entries and exits.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const V = require('./bt-validate.js');

const DIR = path.join(__dirname, 'bt-data', 'bhav-stocks');
const OUT = path.join(__dirname, 'bt-data', 'greek-buy-12y-stocks-result.json');
const R = 0.065;
const SPLIT = process.env.GB_SPLIT || '2021-09-01';
const MIN_UNITS = Number(process.env.GB_MIN_UNITS || 40);
const N = (x) => V.normCdf(x);
const n = (x) => Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI);
const num = (v) => { const x = Number(v); return Number.isFinite(x) ? x : null; };

function bs(type, S, K, s, T) {
  const sq = Math.sqrt(T), d1 = (Math.log(S / K) + (R + s * s / 2) * T) / (s * sq), d2 = d1 - s * sq;
  return type === 'CE' ? S * N(d1) - K * Math.exp(-R * T) * N(d2) : K * Math.exp(-R * T) * N(-d2) - S * N(-d1);
}
function iv(type, S, K, price, T) {
  if (!(price > 0) || !(T > 0)) return null;
  const intrinsic = type === 'CE' ? Math.max(0, S - K * Math.exp(-R * T)) : Math.max(0, K * Math.exp(-R * T) - S);
  if (price <= intrinsic + 1e-6 || bs(type, S, K, 5, T) < price) return null;
  let lo = 0.005, hi = 5;
  for (let i = 0; i < 70; i++) { const m = (lo + hi) / 2; if (bs(type, S, K, m, T) > price) hi = m; else lo = m; }
  return (lo + hi) / 2;
}
function greeks(type, S, K, s, T) {
  const sq = Math.sqrt(T), d1 = (Math.log(S / K) + (R + s * s / 2) * T) / (s * sq), d2 = d1 - s * sq;
  const th = type === 'CE' ? -(S * n(d1) * s) / (2 * sq) - R * K * Math.exp(-R * T) * N(d2) : -(S * n(d1) * s) / (2 * sq) + R * K * Math.exp(-R * T) * N(-d2);
  return { delta: type === 'CE' ? N(d1) : N(d1) - 1, gamma: n(d1) / (S * s * sq), thetaDay: th / 365, vega: S * n(d1) * sq / 100 };
}
const T_OF = (exp, day) => (Date.parse(exp + 'T15:30:00+05:30') - Date.parse(day + 'T15:30:00+05:30')) / (365 * 86400e3);

function readDay(f) {
  const lines = zlib.gunzipSync(fs.readFileSync(path.join(DIR, f))).toString().split('\n');
  const h = lines[0].split(','), ix = Object.fromEntries(h.map((k, i) => [k, i]));
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i]) continue;
    const c = lines[i].split(',');
    rows.push({ sym: c[ix.sym], exp: c[ix.expiry], k: num(c[ix.strike]), type: c[ix.type], close: num(c[ix.close]),
      oi: num(c[ix.oi]), chgOi: num(c[ix.chgOi]), vol: num(c[ix.vol]), under: num(c[ix.under]), src: c[ix.underSrc] });
  }
  return rows;
}

function main() {
  const t0 = Date.now();
  const files = fs.readdirSync(DIR).filter((f) => /^stk-\d{8}\.csv\.gz$/.test(f)).sort();
  const days = files.map((f) => `${f.slice(4, 8)}-${f.slice(8, 10)}-${f.slice(10, 12)}`);
  const di = new Map(days.map((d, i) => [d, i]));

  /* PASS 1 — entries: per stock per day, the ATM CE/PE of the nearest expiry, with features */
  const under = new Map();             // sym -> Map(dayIdx -> spot-equivalent)
  const ivHist = new Map(), volHist = new Map();
  const cands = [];
  const need = new Map();              // contract key -> Set(dayIdx needed) — filled after
  for (let i = 0; i < files.length; i++) {
    const day = days[i];
    const rows = readDay(files[i]);
    const bySym = new Map();
    for (const r of rows) { if (!bySym.has(r.sym)) bySym.set(r.sym, []); bySym.get(r.sym).push(r); }
    for (const [sym, rs] of bySym) {
      const exps = [...new Set(rs.map((r) => r.exp))].filter((e) => e > day).sort();
      const near = exps[0]; if (!near) continue;
      const T = T_OF(near, day); if (!(T > 0)) continue;
      const u0 = rs[0].under, src = rs[0].src;
      if (!(u0 > 0)) continue;
      /* Black-76 via S = F·e^(−rT) — discounted by the FUTURE's own time to expiry.
         MEASURED 2026-10-08: this used the next OPTION expiry's T on every day, so on an
         expiry day — when the nearest future is the one expiring today and its close IS the
         spot — the spot came out ~0.5% too low (RELIANCE 2018-09-27: 1,246.4 instead of
         1,252.6; that day's 1240 CE closed at 11.30, which only 1,252 explains). Against an
         ATM premium of ~3% of spot that is ~15% of the premium, in the PUT's favour: the first
         run showed "buy every ATM put to expiry: +19% / +22%" and calls −20%. Stock futures
         and options share monthly expiries, so on any other day the two T's are the same. */
      const futureExpiresToday = rs.some((r) => r.exp === day);
      const S = src === 'future' ? u0 * Math.exp(-R * (futureExpiresToday ? 0 : T)) : u0;
      if (!under.has(sym)) under.set(sym, new Map());
      under.get(sym).set(i, S);
      const nr = rs.filter((r) => r.exp === near);
      let atm = null; for (const r of nr) if (r.k !== null && (atm === null || Math.abs(r.k - S) < Math.abs(atm - S))) atm = r.k;
      const ceOi = nr.filter((r) => r.type === 'CE').reduce((a, r) => a + (r.oi || 0), 0), peOi = nr.filter((r) => r.type === 'PE').reduce((a, r) => a + (r.oi || 0), 0);
      const u = under.get(sym), uAt = (j) => u.get(j);
      const ret = (a, b) => (a > 0 && b > 0 ? (b / a - 1) * 100 : null);
      const rr = []; for (let j = i - 20; j < i; j++) { const a = uAt(j - 1), b = uAt(j); if (a > 0 && b > 0) rr.push(Math.log(b / a)); }
      let rv = null; if (rr.length >= 15) { const m = rr.reduce((a, b) => a + b, 0) / rr.length; rv = Math.sqrt(rr.reduce((a, b) => a + (b - m) ** 2, 0) / (rr.length - 1)) * Math.sqrt(252) * 100; }
      const m1 = ret(uAt(i - 1), S), m5 = ret(uAt(i - 5), S), m20 = ret(uAt(i - 20), S);
      const ivs = [];
      for (const type of ['CE', 'PE']) {
        const L = nr.find((r) => r.k === atm && r.type === type);
        if (!L || !(L.vol > 0) || !(L.close > 0)) continue;
        const s = iv(type, S, atm, L.close, T); if (s === null) continue;
        ivs.push(s * 100);
        const g = greeks(type, S, atm, s, T);
        const prior = (ivHist.get(sym) || []).slice(-252);
        const vk = sym + '|' + type, vh = volHist.get(vk) || [];
        const avgVol = vh.length >= 10 ? vh.slice(-20).reduce((a, b) => a + b, 0) / Math.min(20, vh.length) : null;
        const sg = type === 'CE' ? 1 : -1;
        cands.push({ i, day, sym, type, exp: near, k: atm, entry: L.close, f: {
          iv: s * 100, ivRank: prior.length >= 120 ? prior.filter((v) => v <= s * 100).length / prior.length : null,
          ivMinusRv: rv !== null ? s * 100 - rv : null, delta: Math.abs(g.delta), gammaPct: g.gamma * S / L.close * 100,
          thetaPct: -g.thetaDay / L.close * 100, vegaPct: g.vega / L.close * 100, reqMovePct: L.close / (Math.abs(g.delta) * S) * 100,
          dte: T * 365, mom1: m1 === null ? null : sg * m1, mom5: m5 === null ? null : sg * m5, mom20: m20 === null ? null : sg * m20,
          oiChgPct: L.oi > 0 && L.chgOi !== null ? L.chgOi / Math.max(1, L.oi - L.chgOi) * 100 : null,
          volRatio: avgVol ? L.vol / avgVol : null, pcr: ceOi > 0 ? peOi / ceOi : null, dow: new Date(day + 'T00:00:00Z').getUTCDay() } });
        vh.push(L.vol); volHist.set(vk, vh);
      }
      if (ivs.length) { if (!ivHist.has(sym)) ivHist.set(sym, []); ivHist.get(sym).push(ivs.reduce((a, b) => a + b, 0) / ivs.length); }
    }
    if (i % 250 === 0) process.stdout.write(`  pass 1: ${i}/${files.length} days, ${cands.length} candidates\r`);
  }
  for (const c of cands) {
    const key = `${c.sym}|${c.exp}|${c.k}|${c.type}`;
    if (!need.has(key)) need.set(key, new Set());
    for (const st of [1, 2, 5]) if (days[c.i + st] && days[c.i + st] <= c.exp) need.get(key).add(c.i + st);
  }

  /* PASS 2 — the exit closes, only for contracts and days that are needed */
  const closeAt = new Map();           // key -> Map(dayIdx -> close)  (traded only)
  for (let i = 0; i < files.length; i++) {
    for (const r of readDay(files[i])) {
      if (!(r.vol > 0) || !(r.close > 0)) continue;
      const key = `${r.sym}|${r.exp}|${r.k}|${r.type}`;
      const want = need.get(key);
      if (!want || !want.has(i)) continue;
      if (!closeAt.has(key)) closeAt.set(key, new Map());
      closeAt.get(key).set(i, r.close);
    }
    if (i % 250 === 0) process.stdout.write(`  pass 2: ${i}/${files.length} days                    \r`);
  }
  /* forward returns; to-expiry = intrinsic against the spot-equivalent on expiry day */
  for (const c of cands) {
    const key = `${c.sym}|${c.exp}|${c.k}|${c.type}`, cl = closeAt.get(key) || new Map();
    c.fwd = {};
    for (const [h, st] of [['d1', 1], ['d2', 2], ['d5', 5]]) c.fwd[h] = cl.has(c.i + st) ? (cl.get(c.i + st) / c.entry - 1) * 100 : null;
    const ei = di.get(c.exp), Sx = ei !== undefined && under.get(c.sym) ? under.get(c.sym).get(ei) : undefined;
    c.fwd.exp = Sx > 0 ? ((c.type === 'CE' ? Math.max(0, Sx - c.k) : Math.max(0, c.k - Sx)) / c.entry - 1) * 100 : null;
  }

  /* units: non-overlapping */
  const unitOf = (c, hz) => {
    if (hz === 'd1') return c.day;
    if (hz === 'd2') return c.i % 2 === 0 ? c.day : null;
    if (hz === 'd5') return c.i % 5 === 0 ? c.day : null;
    return c.exp;                       // one basket per expiry
  };
  const basket = (rows, hz, cost) => {
    const by = new Map();
    for (const c of rows) { const u = unitOf(c, hz), r = c.fwd[hz]; if (u === null || r === null || r === undefined) continue; if (!by.has(u)) by.set(u, []); by.get(u).push(r - cost); }
    return new Map([...by].map(([k, a]) => [k, a.reduce((x, y) => x + y, 0) / a.length / 100]));
  };
  const stats = (sel, base) => {
    const ks = [...sel.keys()], s = ks.map((k) => sel.get(k));
    const ex = ks.filter((k) => base && base.has(k)).map((k) => sel.get(k) - base.get(k));
    const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
    return { units: s.length, mean: s.length ? mean(s) * 100 : null, win: s.length ? s.filter((x) => x > 0).length / s.length * 100 : null,
      exMean: ex.length ? mean(ex) * 100 : null, exSharpe: ex.length > 2 ? V.sharpe(ex) : null, exSeries: ex };
  };

  const HZ = ['d1', 'd2', 'd5', 'exp'];
  const train = cands.filter((c) => c.day < SPLIT), test = cands.filter((c) => c.day >= SPLIT);
  const FE = Object.keys(cands[0].f);
  console.log(`\nGREEK-BUY SEARCH · 12 YEARS · STOCK OPTIONS — ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  console.log(`  ${days.length} days (${days[0]} .. ${days[days.length - 1]}) · ${under.size} stocks · ${cands.length} ATM buys (traded, IV solved)`);
  console.log(`  train before ${SPLIT}: ${train.length} · test from ${SPLIT}: ${test.length} · units are NON-overlapping (to-expiry = one basket per expiry)`);

  console.log('\n  BASELINE — buy every ATM option of a side (mean % per unit)');
  console.log('    side hz   │ train mid   win  │ test mid    win  │ test after 2% / 4% / 6%');
  const base = {};
  for (const type of ['CE', 'PE']) for (const hz of HZ) {
    const trB = basket(train.filter((c) => c.type === type), hz, 0), teB = basket(test.filter((c) => c.type === type), hz, 0);
    base[`tr|${type}|${hz}`] = trB; base[`te|${type}|${hz}`] = teB;
    const tr = stats(trB), te = stats(teB);
    const fx = (v) => (v === null ? '—' : v.toFixed(2));
    console.log(`    ${type} ${hz.padEnd(4)} │ ${fx(tr.mean).padStart(7)}% ${fx(tr.win).padStart(5)}% │ ${fx(te.mean).padStart(7)}% ${fx(te.win).padStart(5)}% │ ${te.mean === null ? '—' : [2, 4, 6].map((c) => fx(te.mean - c)).join(' / ') + '%'}  (${te.units} units)`);
  }

  /* GB_DUMP_BASELINE=1: write every baseline unit (per side, per holding period) so the one
     number a reader will fix on — "buy every ATM put to expiry" — can be checked year by
     year and for significance, instead of being admired as an average. */
  if (process.env.GB_DUMP_BASELINE) {
    const dump = {};
    for (const [k, m] of Object.entries(base)) dump[k] = [...m].map(([u, v]) => [u, +(v * 100).toFixed(3)]);
    fs.writeFileSync(path.join(__dirname, 'bt-data', 'greek-buy-12y-stocks-baseline.json'), JSON.stringify(dump));
  }

  const q = (vals, p) => { const s = vals.filter((v) => v !== null && Number.isFinite(v)).sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : null; };
  const conds = [];
  for (const fe of FE) for (const p of [0.2, 0.3, 0.4, 0.6, 0.7, 0.8]) {
    const v = q(train.map((c) => c.f[fe]), p); if (v === null) continue;
    conds.push({ id: `${fe} ${p < 0.5 ? '<=' : '>='} q${Math.round(p * 100)} (${+v.toFixed(3)})`, fe, p, t: p < 0.5 ? (c) => c.f[fe] !== null && c.f[fe] <= v : (c) => c.f[fe] !== null && c.f[fe] >= v });
  }
  const rules = conds.map((c) => ({ id: c.id, t: c.t }));
  const pc = conds.filter((c) => c.p === 0.3 || c.p === 0.7);
  for (let a = 0; a < pc.length; a++) for (let b = a + 1; b < pc.length; b++) if (pc[a].fe !== pc[b].fe) { const A = pc[a], B = pc[b]; rules.push({ id: `${A.id} AND ${B.id}`, t: (c) => A.t(c) && B.t(c) }); }
  const nTrials = rules.length * 2 * HZ.length;
  console.log(`\n  SEARCH SPACE: ${rules.length} rules × 2 sides × ${HZ.length} holding periods = ${nTrials} trials`);

  const scored = [];
  for (const type of ['CE', 'PE']) {
    const trT = train.filter((c) => c.type === type), teT = test.filter((c) => c.type === type);
    for (const r of rules) {
      const a = trT.filter(r.t), b = teT.filter(r.t);
      for (const hz of HZ) {
        const st = stats(basket(a, hz, 0), base[`tr|${type}|${hz}`]);
        if (st.units < MIN_UNITS || st.exSharpe === null) continue;
        const teUnits = basket(b, hz, 0).size;
        if (teUnits < MIN_UNITS) continue;
        scored.push({ type, hz, rule: r.id, train: st, b });
      }
    }
  }
  scored.sort((x, y) => y.train.exSharpe - x.train.exSharpe);
  console.log(`  rules with ≥ ${MIN_UNITS} units in BOTH halves: ${scored.length}`);

  console.log('\n  THE 25 BEST ON 2014–2021 (excess, no costs), judged on 2021–2026');
  console.log('    side hz   │ TRAIN raw  excess  exSh │ TEST raw   excess  exSh  exWin units │ DSR   rule');
  const fx = (v, d = 2) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : v.toFixed(d));
  const results = [];
  for (const s of scored.slice(0, 25)) {
    const te = stats(basket(s.b, s.hz, 0), base[`te|${s.type}|${s.hz}`]);
    const exWin = te.exSeries.length ? te.exSeries.filter((x) => x > 0).length / te.exSeries.length * 100 : null;
    const dsr = te.exSeries.length >= 10 ? V.deflatedSharpe(te.exSeries, nTrials) : null;
    results.push({ side: s.type, hz: s.hz, rule: s.rule, train: { mean: s.train.mean, exMean: s.train.exMean, exSharpe: s.train.exSharpe, units: s.train.units },
      test: { mean: te.mean, exMean: te.exMean, exSharpe: te.exSharpe, exWin, units: te.units }, dsr: dsr ? dsr.dsr : null });
    console.log(`    ${s.type} ${s.hz.padEnd(4)} │ ${fx(s.train.mean).padStart(7)}% ${fx(s.train.exMean).padStart(6)}% ${fx(s.train.exSharpe).padStart(5)} │ ${fx(te.mean).padStart(7)}% ${fx(te.exMean).padStart(6)}% ${fx(te.exSharpe).padStart(5)} ${fx(exWin, 0).padStart(4)}% ${String(te.units).padStart(5)} │ ${dsr ? (dsr.dsr * 100).toFixed(0).padStart(3) + '%' : '  — '}  ${s.rule}`);
  }
  const beat = results.filter((r) => r.test.exMean > 0), pass = results.filter((r) => r.test.exMean > 0 && r.dsr !== null && r.dsr >= 0.95);
  console.log('\n  VERDICT (top 25 of 2014–2021, on 2021–2026)');
  console.log(`    beat buying every ATM option, same side, same unit : ${beat.length}`);
  console.log(`    … and passed the deflated Sharpe at 95% (${nTrials} trials) : ${pass.length}`);
  for (const c of [2, 4, 6]) console.log(`    … and made money after a ${c}% round-trip cost : ${pass.filter((p) => p.test.mean - c > 0).length}`);
  pass.forEach((p) => console.log(`      • ${p.side} ${p.hz}: ${p.rule} — test raw ${p.test.mean.toFixed(2)}%, excess ${p.test.exMean.toFixed(2)}%, ${p.test.units} units`));
  fs.writeFileSync(OUT, JSON.stringify({ builtAt: new Date().toISOString(), days: days.length, stocks: under.size, candidates: cands.length, nTrials, top: results }, null, 1));
  console.log(`  written ${path.relative(__dirname, OUT)} · ${((Date.now() - t0) / 1000).toFixed(0)} s\n`);
}

if (require.main === module) main();
module.exports = { iv, greeks, bs };
