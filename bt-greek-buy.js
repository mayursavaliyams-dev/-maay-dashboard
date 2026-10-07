#!/usr/bin/env node
/**
 * bt-greek-buy.js — can Greeks (and everything else we archive) find a stock-option BUY?
 *
 * Owner, 2026-10-07: "all parameter ad kari buy no signal na male tyar sudhi kam chalu rakho"
 * — add every parameter and keep going until a buy signal is found.
 *
 * THE DANGER IN THAT INSTRUCTION, AND HOW THIS FILE HANDLES IT
 *
 *   "Keep searching until something wins" is how a false strategy is manufactured:
 *   try enough rules on enough noise and one of them looks brilliant. So the search
 *   is built to be refused by the truth, not to please it:
 *
 *   1. Rules are FOUND on the first days and JUDGED on later days nobody looked at.
 *   2. The judgement is charged for every rule tried (deflated Sharpe, bt-validate.js).
 *   3. Trades fill at the ASK and exit at the BID, with brokerage and taxes on top
 *      (charges.js, per lot). Mid-price backtests of stock options are fiction: the
 *      spread alone is often several percent of the premium.
 *   4. The unit of evidence is one SNAPSHOT TIME, not one trade. Thirty stocks bought
 *      at 10:29 on the same day are one bet on the same market move, not thirty bets.
 *      Returns are averaged per snapshot time before any statistic is computed.
 *
 *   "Until" therefore means: until a rule passes all four, or the space is exhausted.
 *
 * DATA
 *
 *   data/stock-options/<day>.jsonl — the 210-stock sweep, ~9 snapshots per stock per day,
 *   24 strikes each: LTP, OI, previous OI, volume, IV, bid/ask/qty for CE and PE.
 *   Delta/gamma/theta/vega were not archived; they are recomputed here from the archived
 *   IV with Black-Scholes, the same model the server uses to fill them live.
 *
 * NO LOOKAHEAD
 *
 *   Every feature at an entry uses only that snapshot and earlier ones. IV rank and
 *   realised volatility are built from PRIOR snapshots of the same stock only.
 *   Thresholds come from the training days only.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const V = require('./bt-validate.js');
const { roundTripCharges } = require('./charges.js');

const DIR = path.join(__dirname, 'data', 'stock-options');
const OUT = path.join(__dirname, 'bt-data', 'greek-buy-result.json');
const R = 0.065;                          // risk-free rate for Black-Scholes
const MIN_PRIOR_IV = 20;                  // IV rank needs this many earlier readings
const TEST_DAYS = Number(process.env.GB_TEST_DAYS || 5);
const MIN_BUCKETS = Number(process.env.GB_MIN_BUCKETS || 15);   // snapshot-times a rule must trade in, per half

/* GB_TARGET=mid ranks rules on MID-to-MID returns with no costs — the question "does any
   parameter pick options that move MORE than the rest", with the spread taken out. The
   first pass showed why it is needed: its two "passing" rules were a spread filter, worth
   +0.1% at mid and +2% only because they paid 1.1% spread instead of 4.1%. */
const TARGET = process.env.GB_TARGET === 'mid' ? 'retMid' : 'ret';
const N = (x) => V.normCdf(x);
const n = (x) => Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI);
const num = (v) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
const IST = 5.5 * 3600e3;

/* ── load ─────────────────────────────────────────────────────────────────── */
function load() {
  const files = fs.readdirSync(DIR).filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort();
  const lotOf = (() => {
    try { const m = require('./data/dhan/instrument-map.json').map || {}; return (s) => { const r = m[s]; const l = r && r.options && r.options.lotSizes; return l && l.length ? Number(l[l.length - 1]) : null; }; }
    catch (_) { return () => null; }
  })();
  const snaps = [];                        // { sym, day, at, spot, expiry, rows: Map(strike -> row), lot, flow }
  for (const f of files) {
    for (const line of fs.readFileSync(path.join(DIR, f), 'utf8').split('\n')) {
      if (!line) continue;
      let j; try { j = JSON.parse(line); } catch (_) { continue; }
      if (!j.ok || !Array.isArray(j.strikes) || !Array.isArray(j.strikeCols)) continue;
      const spot = num(j.ind && j.ind.spot && j.ind.spot.v);
      const expiry = j.ind && j.ind.expiry && j.ind.expiry.v;
      if (!(spot > 0) || !expiry) continue;
      const ci = Object.fromEntries(j.strikeCols.map((c, i) => [c, i]));
      const rows = new Map();
      for (const s of j.strikes) rows.set(Number(s[ci.k]), {
        CE: { ltp: num(s[ci.ceLtp]), oi: num(s[ci.ceOi]), prevOi: num(s[ci.cePrevOi]), vol: num(s[ci.ceVol]), iv: num(s[ci.ceIv]), bid: num(s[ci.ceBid]), ask: num(s[ci.ceAsk]) },
        PE: { ltp: num(s[ci.peLtp]), oi: num(s[ci.peOi]), prevOi: num(s[ci.pePrevOi]), vol: num(s[ci.peVol]), iv: num(s[ci.peIv]), bid: num(s[ci.peBid]), ask: num(s[ci.peAsk]) },
      });
      snaps.push({ sym: j.symbol, day: j.day, at: Number(j.at), spot, expiry, rows, lot: lotOf(j.symbol),
        pcrOi: num(j.ind.pcrOi && j.ind.pcrOi.v), flow: j.flow || null });
    }
  }
  snaps.sort((a, b) => a.at - b.at);
  return { snaps, days: files.map((f) => f.slice(0, 10)) };
}

/* ── Black-Scholes, per unit; IV arrives in percent ───────────────────────── */
function greeks(type, S, K, ivPct, T) {
  const s = ivPct / 100;
  if (!(s > 0) || !(T > 0) || !(S > 0) || !(K > 0)) return null;
  const sq = Math.sqrt(T), d1 = (Math.log(S / K) + (R + s * s / 2) * T) / (s * sq), d2 = d1 - s * sq;
  const delta = type === 'CE' ? N(d1) : N(d1) - 1;
  const gamma = n(d1) / (S * s * sq);
  const thetaYr = type === 'CE'
    ? -(S * n(d1) * s) / (2 * sq) - R * K * Math.exp(-R * T) * N(d2)
    : -(S * n(d1) * s) / (2 * sq) + R * K * Math.exp(-R * T) * N(-d2);
  return { delta, gamma, thetaDay: thetaYr / 365, vega: S * n(d1) * sq / 100 };
}

/* ── build trades with features ───────────────────────────────────────────── */
function build({ snaps, days }) {
  const bySym = new Map();
  for (const s of snaps) { if (!bySym.has(s.sym)) bySym.set(s.sym, []); bySym.get(s.sym).push(s); }
  const trades = [];
  const HZ = ['h1', 'h2', 'eod', 'next'];
  for (const [sym, list] of bySym) {
    const ivHist = [];                    // prior ATM IVs of this stock
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      /* the strike nearest spot */
      let atm = null;
      for (const k of s.rows.keys()) if (atm === null || Math.abs(k - s.spot) < Math.abs(atm - s.spot)) atm = k;
      const row = s.rows.get(atm);
      const ivAtm = [row.CE.iv, row.PE.iv].filter((v) => v > 0);
      const ivNow = ivAtm.length ? ivAtm.reduce((a, b) => a + b, 0) / ivAtm.length : null;
      const ivRank = ivNow !== null && ivHist.length >= MIN_PRIOR_IV ? ivHist.filter((v) => v <= ivNow).length / ivHist.length : null;

      /* realised vol from PRIOR intraday snapshot-to-snapshot spot returns (last ~2 days) */
      let rv = null;
      {
        const rets = [];
        for (let k = Math.max(1, i - 18); k < i; k++) {
          const a = list[k - 1], b = list[k];
          if (a.day !== b.day) continue;
          const mins = (b.at - a.at) / 60000;
          if (mins <= 0) continue;
          rets.push(Math.log(b.spot / a.spot) / Math.sqrt(mins));
        }
        if (rets.length >= 8) {
          const m = rets.reduce((a, b) => a + b, 0) / rets.length;
          const sd = Math.sqrt(rets.reduce((a, b) => a + (b - m) ** 2, 0) / (rets.length - 1));
          rv = sd * Math.sqrt(252 * 375) * 100;            // annualised, percent
        }
      }
      const prev = i > 0 && list[i - 1].day === s.day ? list[i - 1] : null;
      const first = list.slice(0, i + 1).find((x) => x.day === s.day);
      const momPrev = prev ? (s.spot / prev.spot - 1) * 100 : null;
      const momDay = first && first !== s ? (s.spot / first.spot - 1) * 100 : null;
      const snapIdx = list.slice(0, i + 1).filter((x) => x.day === s.day).length - 1;
      const T = (Date.parse(s.expiry + 'T15:30:00+05:30') - s.at) / (365 * 86400e3);
      const dte = T * 365;

      for (const type of ['CE', 'PE']) {
        const L = row[type];
        if (!(L.ask > 0) || !(L.bid > 0) || L.ask < L.bid || !(L.iv > 0)) continue;
        const mid = (L.ask + L.bid) / 2;
        const g = greeks(type, s.spot, atm, L.iv, T);
        if (!g) continue;
        const prevLeg = prev && prev.rows.get(atm) ? prev.rows.get(atm)[type] : null;
        const f = {
          iv: L.iv, ivRank, ivMinusRv: rv !== null ? L.iv - rv : null,
          delta: Math.abs(g.delta), gammaPct: g.gamma * s.spot / mid * 100,          // % premium change per 1% spot, from gamma
          thetaPct: -g.thetaDay / mid * 100,                                          // % of premium lost per day
          vegaPct: g.vega / mid * 100,                                                // % premium per vol point
          reqMovePct: mid / (Math.abs(g.delta) * s.spot) * 100,                       // spot % move that pays the premium via delta
          dte, spreadPct: (L.ask - L.bid) / mid * 100,
          momPrev: momPrev === null ? null : (type === 'CE' ? momPrev : -momPrev),    // signed in the leg's favour
          momDay: momDay === null ? null : (type === 'CE' ? momDay : -momDay),
          oiChgDay: L.oi !== null && L.prevOi > 0 ? (L.oi / L.prevOi - 1) * 100 : null,
          oiChgSnap: prevLeg && prevLeg.oi > 0 && L.oi !== null ? (L.oi / prevLeg.oi - 1) * 100 : null,
          pcrOi: s.pcrOi, snapIdx,
          buyPressure: s.flow && s.flow[type.toLowerCase()] ? num(s.flow[type.toLowerCase()].buyPressure) : null,
        };
        /* exits on the SAME contract (strike + expiry), at the bid */
        const exitAt = (j) => {
          const e = list[j];
          if (!e || e.expiry !== s.expiry || !e.rows.has(atm)) return null;
          const b = e.rows.get(atm)[type].bid;
          return b > 0 ? b : null;
        };
        const later = (pred) => { for (let j = i + 1; j < list.length; j++) if (pred(list[j])) return j; return -1; };
        const jH1 = list[i + 1] && list[i + 1].day === s.day ? i + 1 : -1;
        const jH2 = list[i + 2] && list[i + 2].day === s.day ? i + 2 : -1;
        let jEod = -1; for (let j = i + 1; j < list.length && list[j].day === s.day; j++) jEod = j;
        const jNext = later((x) => x.day > s.day);
        const ret = {}, retMid = {};
        const midAt = (j) => { const e = list[j]; if (!e || e.expiry !== s.expiry || !e.rows.has(atm)) return null; const x = e.rows.get(atm)[type]; return x.bid > 0 && x.ask > 0 ? (x.bid + x.ask) / 2 : null; };
        for (const [h, j] of [['h1', jH1], ['h2', jH2], ['eod', jEod], ['next', jNext]]) {
          const m1 = j >= 0 ? midAt(j) : null; retMid[h] = m1 === null ? null : (m1 / mid - 1) * 100;
          const bid = j >= 0 ? exitAt(j) : null;
          if (bid === null) { ret[h] = null; continue; }
          const qty = s.lot || 1;
          const cost = roundTripCharges(L.ask, bid, qty).total / qty;               // per unit, incl. brokerage
          ret[h] = ((bid - L.ask - cost) / L.ask) * 100;
        }
        trades.push({ sym, day: s.day, at: s.at, bucket: `${s.day}#${snapIdx}`, type, strike: atm, f, ret, retMid });
      }
      if (ivNow !== null) ivHist.push(ivNow);
    }
  }
  return { trades, HZ };
}

/* ── evaluate a set of trades: one return per snapshot time ───────────────────
 *
 * TWO NUMBERS, BECAUSE THE FIRST RUN WAS FOOLED BY THE MARKET.
 *
 *   The first pass ranked rules by their raw return, and every winner was a PE rule —
 *   because the market FELL over these fourteen days, and buying any put made money.
 *   Buying every ATM put to the close returned +1.45% on the training days and +2.81%
 *   on the test days with no filter at all. That is the sample's direction, not a
 *   Greek finding.
 *
 *   So each rule is also measured as EXCESS over the baseline: in every snapshot-time
 *   basket, the rule's average minus the average of buying EVERY ATM option of the same
 *   side at that same moment. The market's move at that moment cancels. What is left
 *   is what the filter itself chose. A real buy signal needs both: positive on its own
 *   (it must make money) AND positive in excess (the Greeks must be why). */
function evalSet(rows, hz, baseline = null) {
  const by = new Map();
  for (const t of rows) {
    const r = t[TARGET][hz];
    if (r === null || r === undefined) continue;
    if (!by.has(t.bucket)) by.set(t.bucket, []);
    by.get(t.bucket).push(r);
  }
  const keys = [...by.keys()];
  const series = keys.map((k) => by.get(k).reduce((x, y) => x + y, 0) / by.get(k).length / 100);
  const out = { buckets: series.length, trades: [...by.values()].reduce((a, b) => a + b.length, 0), mean: null, sharpe: null, win: null, series, excess: null };
  if (series.length < 2) return out;
  const mean = series.reduce((a, b) => a + b, 0) / series.length;
  Object.assign(out, { mean: mean * 100, sharpe: V.sharpe(series), win: series.filter((x) => x > 0).length / series.length * 100 });
  if (baseline) {
    const ex = keys.map((k, i) => (baseline.has(k) ? series[i] - baseline.get(k) : null)).filter((v) => v !== null);
    if (ex.length >= 2) {
      const m = ex.reduce((a, b) => a + b, 0) / ex.length;
      out.excess = { mean: m * 100, sharpe: V.sharpe(ex), win: ex.filter((x) => x > 0).length / ex.length * 100, series: ex };
    }
  }
  return out;
}

/* average return of buying EVERY candidate of one side, per snapshot-time basket */
function basketMeans(rows, hz) {
  const by = new Map();
  for (const t of rows) { const r = t[TARGET][hz]; if (r === null || r === undefined) continue; if (!by.has(t.bucket)) by.set(t.bucket, []); by.get(t.bucket).push(r); }
  return new Map([...by].map(([k, a]) => [k, a.reduce((x, y) => x + y, 0) / a.length / 100]));
}

/* ── the search ───────────────────────────────────────────────────────────── */
function quantile(vals, q) { const s = vals.filter((v) => v !== null && Number.isFinite(v)).sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : null; }

function main() {
  const t0 = Date.now();
  const data = load();
  const { trades, HZ } = build(data);
  const days = [...new Set(trades.map((t) => t.day))].sort();
  const testDays = new Set(days.slice(-TEST_DAYS));
  const train = trades.filter((t) => !testDays.has(t.day)), test = trades.filter((t) => testDays.has(t.day));
  const FEATURES = Object.keys(trades[0].f);
  console.log(`\nTARGET: ${TARGET === 'retMid' ? 'MID-to-MID, no costs — does anything pick better options?' : 'ask-to-bid after costs — would it make money?'}`);
  console.log(`\nGREEK-BUY SEARCH — ${data.snaps.length} snapshots, ${trades.length} candidate ATM buys, ${days.length} days`);
  console.log(`  train ${days.length - TEST_DAYS} days (${days[0]} .. ${days[days.length - TEST_DAYS - 1]}) · test ${TEST_DAYS} days (${days[days.length - TEST_DAYS]} .. ${days[days.length - 1]})`);
  console.log(`  features (${FEATURES.length}): ${FEATURES.join(', ')}`);

  /* baseline: buy every ATM option */
  console.log(TARGET === 'retMid'
    ? '\n  BASELINE — buy every ATM option, MID to MID, no costs (mean % per snapshot-time basket)'
    : '\n  BASELINE — buy every ATM option at the ask, sell at the bid, after costs (mean % per snapshot-time basket)');
  const base = {};
  for (const type of ['CE', 'PE']) for (const hz of HZ) {
    const tr = evalSet(train.filter((t) => t.type === type), hz), te = evalSet(test.filter((t) => t.type === type), hz);
    base[`${type}|${hz}`] = { train: tr, test: te };
    console.log(`    ${type} ${hz.padEnd(4)} train ${String(tr.mean === null ? '—' : tr.mean.toFixed(2)).padStart(7)}% (win ${tr.win === null ? '—' : tr.win.toFixed(0)}%) · test ${String(te.mean === null ? '—' : te.mean.toFixed(2)).padStart(7)}% (win ${te.win === null ? '—' : te.win.toFixed(0)}%)`);
  }

  /* candidate rules: single-feature quantile cuts, and pairs of 30/70 cuts — thresholds from TRAIN only */
  const cuts = {};
  for (const fe of FEATURES) cuts[fe] = [0.2, 0.3, 0.4, 0.6, 0.7, 0.8].map((q) => ({ q, v: quantile(train.map((t) => t.f[fe]), q) })).filter((c) => c.v !== null);
  const conds = [];
  for (const fe of FEATURES) for (const c of cuts[fe]) {
    if (c.q < 0.5) conds.push({ id: `${fe} <= q${Math.round(c.q * 100)} (${+c.v.toFixed(3)})`, test: (t) => t.f[fe] !== null && t.f[fe] <= c.v, fe, q: c.q });
    else conds.push({ id: `${fe} >= q${Math.round(c.q * 100)} (${+c.v.toFixed(3)})`, test: (t) => t.f[fe] !== null && t.f[fe] >= c.v, fe, q: c.q });
  }
  const rules = conds.map((c) => ({ id: c.id, test: c.test }));
  const pairConds = conds.filter((c) => c.q === 0.3 || c.q === 0.7);
  for (let a = 0; a < pairConds.length; a++) for (let b = a + 1; b < pairConds.length; b++) {
    if (pairConds[a].fe === pairConds[b].fe) continue;
    const A = pairConds[a], B = pairConds[b];
    rules.push({ id: `${A.id} AND ${B.id}`, test: (t) => A.test(t) && B.test(t) });
  }
  const nTrials = rules.length * 2 * HZ.length;
  console.log(`\n  SEARCH SPACE: ${rules.length} rules × 2 sides × ${HZ.length} horizons = ${nTrials} trials (every one is charged for)`);

  /* baselines per side & horizon, per basket — what "buy everything" did at each moment */
  const BASE = {};
  for (const type of ['CE', 'PE']) for (const hz of HZ) {
    BASE[`tr|${type}|${hz}`] = basketMeans(train.filter((t) => t.type === type), hz);
    BASE[`te|${type}|${hz}`] = basketMeans(test.filter((t) => t.type === type), hz);
  }

  /* stage 1 — score on TRAIN only, by EXCESS Sharpe. A rule is eligible only if it can
     trade at all in the test period. Counting its test TRADES is not peeking at test
     RETURNS: the first run showed why it is needed — every training winner was an
     "expiry within 5 days" rule, and the test days had no such contract, so they could
     neither pass nor fail. That is a rule about one expiry, i.e. about one event. */
  const scored = [];
  let untestable = 0;
  for (const type of ['CE', 'PE']) {
    const trT = train.filter((t) => t.type === type), teT = test.filter((t) => t.type === type);
    for (const r of rules) {
      const inTr = trT.filter(r.test);
      if (inTr.length < MIN_BUCKETS) continue;
      const inTe = teT.filter(r.test);
      for (const hz of HZ) {
        const e = evalSet(inTr, hz, BASE[`tr|${type}|${hz}`]);
        if (e.buckets < MIN_BUCKETS || !e.excess) continue;
        const teBuckets = new Set(inTe.filter((t) => t[TARGET][hz] !== null && t[TARGET][hz] !== undefined).map((t) => t.bucket)).size;
        if (teBuckets < MIN_BUCKETS) { untestable++; continue; }
        scored.push({ type, hz, rule: r.id, test: r.test, train: e, inTe });
      }
    }
  }
  scored.sort((a, b) => (b.train.excess.sharpe ?? -9) - (a.train.excess.sharpe ?? -9));
  const TOP = scored.slice(0, 25);
  console.log(`  rules testable on both halves: ${scored.length} · dropped as untestable (no trades in the test regime): ${untestable}`);

  /* stage 2 — the top 25 by TRAIN excess Sharpe, judged on days the search never saw */
  console.log('\n  THE 25 BEST ON TRAINING DAYS (by excess over "buy every ATM option" at the same moment), judged on unseen days');
  console.log('    side hz    │ TRAIN raw   excess  exSh │ TEST raw    excess  exSh  exWin baskets  DSR(excess)  rule');
  const fx = (v, d = 2) => (v === null || v === undefined ? '—' : v.toFixed(d));
  const results = [];
  for (const s of TOP) {
    const te = evalSet(s.inTe, s.hz, BASE[`te|${s.type}|${s.hz}`]);
    const dsr = te.excess && te.excess.series.length >= 5 ? V.deflatedSharpe(te.excess.series, nTrials) : null;
    results.push({ side: s.type, hz: s.hz, rule: s.rule,
      train: { mean: s.train.mean, excess: s.train.excess.mean, exSharpe: s.train.excess.sharpe, buckets: s.train.buckets },
      test: { mean: te.mean, excess: te.excess ? te.excess.mean : null, exSharpe: te.excess ? te.excess.sharpe : null, exWin: te.excess ? te.excess.win : null, buckets: te.buckets, trades: te.trades },
      dsr: dsr ? { dsr: dsr.dsr, verdict: dsr.verdict, benchmark: dsr.srBenchmark } : null });
    console.log(`    ${s.type} ${s.hz.padEnd(5)} │ ${fx(s.train.mean).padStart(7)}% ${fx(s.train.excess.mean).padStart(7)}% ${fx(s.train.excess.sharpe).padStart(5)} │ ${fx(te.mean).padStart(7)}% ${fx(te.excess && te.excess.mean).padStart(7)}% ${fx(te.excess && te.excess.sharpe).padStart(5)} ${fx(te.excess && te.excess.win, 0).padStart(4)}% ${String(te.buckets).padStart(5)}   ${dsr ? (dsr.dsr * 100).toFixed(0).padStart(3) + '%' : '  — '}   ${s.rule}`);
  }

  /* a BUY SIGNAL must make money on its own AND beat buying everything, on unseen days,
     and survive the charge for every trial */
  const beatsBase = results.filter((r) => r.test.excess > 0);
  const makesMoney = results.filter((r) => r.test.mean > 0 && r.test.excess > 0);
  const passed = results.filter((r) => r.test.mean > 0 && r.test.excess > 0 && r.dsr && r.dsr.dsr >= 0.95);
  console.log(`\n  VERDICT`);
  console.log(`    of the 25 best training rules, on the unseen days:`);
  console.log(`      beat "buy every ATM option" at the same moment : ${beatsBase.length}`);
  console.log(`      and also made money ${TARGET === 'retMid' ? 'at mid (no costs)' : 'after costs      '}      : ${makesMoney.length}`);
  console.log(`      and passed the deflated Sharpe at 95% (${nTrials} trials): ${passed.length}`);
  if (passed.length) passed.forEach((p) => console.log(`      ✓ ${p.side} ${p.hz}: ${p.rule} — test ${p.test.mean.toFixed(2)}% raw, ${p.test.excess.toFixed(2)}% excess, ${p.test.buckets} baskets`));
  console.log(`  read in ${((Date.now() - t0) / 1000).toFixed(1)} s`);

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(TARGET === 'retMid' ? OUT.replace('.json', '-mid.json') : OUT, JSON.stringify({ builtAt: new Date().toISOString(), target: TARGET, days, testDays: [...testDays], trades: trades.length, nTrials,
    baseline: Object.fromEntries(Object.entries(base).map(([k, v]) => [k, { train: { mean: v.train.mean, win: v.train.win, buckets: v.train.buckets }, test: { mean: v.test.mean, win: v.test.win, buckets: v.test.buckets } }])),
    top: results, passed: passed.map((p) => ({ side: p.side, hz: p.hz, rule: p.rule, test: p.test, dsr: p.dsr })) }, null, 1));
  console.log(`  written ${path.relative(__dirname, TARGET === 'retMid' ? OUT.replace('.json', '-mid.json') : OUT)}\n`);
}

if (require.main === module) main();
module.exports = { greeks, evalSet, load, build, basketMeans };
