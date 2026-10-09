'use strict';
/**
 * bt-candidate-hitrate.js — PHASE 4, the missing piece: how often does a "2X / 5X CANDIDATE" actually reach 2X / 5X?
 *
 * Read only. No network, no broker call, no order code. Writes bt-data/candidate-hitrate-result.json and
 * bt-data/candidate-hitrate-events.jsonl.gz. Same code as live: every rule decision below is a call to the live
 * module's own exported pure function (iv-oi-ema.js for the spec 1B rule, alerts-prob.js for the alerts engine's
 * measured rule). Nothing is re-implemented except the reading of the recorded files.
 *
 * TWO CANDIDATE RULES ARE REPLAYED, point in time
 *
 *   A. SPEC 1B (iv-oi-ema.js, PROMPT-OPTION-SYSTEM §4 Phase 1B) — at each 5-min decision minute in the entry window
 *      (session.entry_start … entry_end): expected move = expectedMove(ATR14 of closed 15-min underlying bars,
 *      daily ATR14 of days BEFORE the session, barsLeft(m)); IV = implied from the recorded premium with iv-oi-ema's
 *      own bs() (r = 0); prob = |delta|; px = potentialX(...); bucket = potentialBucket(px, prob, cfg).
 *      "2X candidate" = bucket '2X', "5X candidate" = bucket '5X'; LOTTERY counted apart (never sided).
 *   B. ALERTS ENGINE rules 1 / 2 (alerts-engine.js evCandidates via alerts-prob.lookup) — walk-forward: the measured
 *      probability table for session D is built with alerts-prob.build({ until: the session before D }), so no
 *      case of D or later is in the table that judges D (the live engine's table, too, is built from past days).
 *      Every minute 09:15 … 15:00: measured bucket AND P(5X) ≥ cand5x.prob AND potential ≥ 5 → 5X; else P(2X) ≥
 *      cand2x.prob AND potential ≥ 2 → 2X; premium ≥ minPremium. Thresholds from config/alerts.json.
 *
 * TRADED-TODAY RULE (a deviation from the live code, stated): a stock leg whose recorded day volume is not > 0 at the
 *   decision minute is skipped — its last price is the previous session's, not a price anyone can buy at (found in the
 *   first run: BANDHANBNK 167.5 PE printed 2.62 all day with no trade). Index legs are 1-min candles built from trades.
 *
 * ONE EVENT per contract, bucket and session (the first decision minute it qualifies) — as the engine's onceKey.
 * Correlation is SHOWN: `clusters` = distinct underlying-days (five strikes of one stock on one day are one event).
 *
 * OUTCOME (closes only, as alerts-prob: index 1-min closes, stock per-minute last price):
 *   entry = the first recorded price AFTER the decision minute (next candle; ≤ 3 min later, else no entry);
 *   reached 2X / 5X = a later close ≥ 2 × / 5 × entry by the end of the record; minutes to reach;
 *   "−30 % first" = a close ≤ 0.70 × entry came before the first 2X (5X for 5X candidates) — or 2X never came;
 *   a contract not recorded to 15:20 has an unknown outcome and is not counted.
 * TRADE (for the family table, spec exit plan simplified to the candidate's own target): buy at entry; exit at the
 *   first close ≥ target (2X or 5X), the first close ≤ −30 % (SL), else the last close ≤ 15:15. Costs: charges.js
 *   round trip on one lot + 2 ticks of slippage each side (option_trade.slippage_ticks). R = net return ÷ 30 %.
 *
 * Statistics: Wilson 95 % (reversal-engine.wilson), n < stats.min_samples_for_pct → "Not enough data (n=…)".
 *
 * DATA WINDOWS: stock = every data/blast-watch/min day (2026-10-05 onwards); index = data/opt-candles from
 *   config/alerts.json prob.indexFrom (2026-09-15: before it /api/options/analytics could write a simulated chain
 *   into this archive — alerts-prob.js header), trading days only (market-calendar).
 *
 * Usage: node bt-candidate-hitrate.js [--rule A|B|AB] [--quiet]
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = __dirname;
const IOE = require('./iv-oi-ema.js');
const PROB = require('./alerts-prob.js');
const REV = require('./reversal-engine.js');
const CH = require('./charges.js');
const P2 = require('./tools/phase2-compare.js');
const C = require('./ema-scanner/candles.js');
const SCFG = require('./ema-scanner/config.js');

const IST = 5.5 * 3600e3;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const ymd = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const dayStart = (day) => Date.parse(day + 'T00:00:00Z') - IST;
const hhmm = (s) => Number(String(s).slice(0, 2)) * 60 + Number(String(s).slice(3, 5));
const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const r2 = (v) => (isNum(v) ? Math.round(v * 100) / 100 : null);
const r4 = (v) => (isNum(v) ? Math.round(v * 1e4) / 1e4 : null);

/* definitions of this study (not trading thresholds) */
const STUDY = Object.freeze({
  maxGapMin: 3,              // a price older than 3 min is not "the price now" (alerts-prob convention)
  endNeededMin: 15 * 60 + 20, // outcome known only if recorded to 15:20 (alerts-prob END_NEEDED)
  ruleBFromMin: 9 * 60 + 15, ruleBToMin: 15 * 60, // alerts-engine evaluates 09:15 … 15:00 (ctx.m > 15:00 → skip)
  ivLo: 0.5, ivHi: 400,      // IV search bracket, percent
  optionTick: 0.05,
});

/* ════════════════════════════ pure helpers (tested) ════════════════════════════ */
/** implied vol (percent) of a premium with iv-oi-ema's own bs() (r = 0) — bisection; null when no IV fits */
function impliedIv({ S, K, T, type, price }) {
  if (!(price > 0) || !(S > 0) || !(K > 0) || !(T > 0)) return null;
  const at = (iv) => { const v = IOE.bs({ S, K, T, iv, type }); return v ? v.price : null; };
  const lo0 = at(STUDY.ivLo), hi0 = at(STUDY.ivHi);
  if (!isNum(lo0) || !isNum(hi0) || price < lo0 || price > hi0) return null;
  let lo = STUDY.ivLo, hi = STUDY.ivHi;
  for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (at(m) > price) hi = m; else lo = m; }
  return (lo + hi) / 2;
}
/** the newest point at or before ts within maxGap (pts sorted [[ms, price], …]) → index or −1 */
function idxAt(pts, ts, maxGapMs = STUDY.maxGapMin * 60e3) {
  let lo = 0, hi = pts.length - 1, r = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (pts[mid][0] <= ts) { r = mid; lo = mid + 1; } else hi = mid - 1; }
  return r >= 0 && ts - pts[r][0] <= maxGapMs ? r : -1;
}
/**
 * Outcome of one event. pts = the contract's [[ms, close]] of the day; decision at ts (a closed minute);
 * target = 2 or 5. → null when there is no entry or the record stops before 15:20.
 */
function outcomeOf(pts, ts, target, { slPct = 30, squareOffMin = 15 * 60 + 15, day } = {}) {
  let i = pts.findIndex((p) => p[0] > ts);
  if (i < 0 || pts[i][0] - ts > STUDY.maxGapMin * 60e3) return null;
  const lastMin = Math.round(((pts[pts.length - 1][0] + IST) % 86400e3) / 60e3);
  if (lastMin < STUDY.endNeededMin) return null;
  const entry = pts[i][1], t0 = pts[i][0]; if (!(entry > 0)) return null;
  const sq = dayStart(day || ymd(ts)) + squareOffMin * 60e3;
  let t2 = null, t5 = null, tSl = null, maxM = 1, exit = null, exitWhy = null, exitAt = null, lastBeforeSq = entry;
  for (let j = i + 1; j < pts.length; j++) {
    const [t, p] = pts[j], m = p / entry;
    if (m > maxM) maxM = m;
    if (t2 === null && m >= 2 - 1e-9) t2 = t;
    if (t5 === null && m >= 5 - 1e-9) t5 = t;
    if (tSl === null && m <= 1 - slPct / 100 + 1e-9) tSl = t;
    if (t <= sq) lastBeforeSq = p;
    if (exit === null && t <= sq) {
      if (m >= target - 1e-9) { exit = p; exitWhy = 'target'; exitAt = t; }
      else if (m <= 1 - slPct / 100 + 1e-9) { exit = p; exitWhy = 'SL'; exitAt = t; }
    }
  }
  if (exit === null) { exit = lastBeforeSq; exitWhy = 'square-off'; exitAt = sq; }
  const tT = target === 5 ? t5 : t2;
  return { entry, entryAt: t0, hit2: t2 !== null, hit5: t5 !== null, min2: t2 !== null ? (t2 - t0) / 60e3 : null, min5: t5 !== null ? (t5 - t0) / 60e3 : null,
    slFirst: tSl !== null && (tT === null || tSl < tT), maxMult: maxM, closeMult: pts[pts.length - 1][1] / entry, exit, exitWhy, exitAt };
}
/** net trade result for one lot: { grossPct, netPct, netRs, R } (charges.js + slippage ticks each side) */
function tradeNet({ entry, exit, lot, slippageTicks = 2, tick = STUDY.optionTick, slPct = 30 }) {
  if (!(entry > 0) || !isNum(exit) || !(lot > 0)) return null;
  const buy = entry + slippageTicks * tick, sell = Math.max(0, exit - slippageTicks * tick);
  const ch = CH.roundTripCharges(buy, sell, lot).total;
  const netRs = (sell - buy) * lot - ch, cost = entry * lot;
  const netPct = netRs / cost * 100;
  return { grossPct: (exit - entry) / entry * 100, netPct, netRs, R: netPct / slPct };
}
/** max drawdown of a running sum (time order) */
function maxDrawdown(xs) { let s = 0, peak = 0, dd = 0; for (const x of xs) { s += x; if (s > peak) peak = s; if (peak - s > dd) dd = peak - s; } return { total: s, maxDD: dd }; }
const median = (a) => { const b = a.filter(isNum).sort((x, y) => x - y); if (!b.length) return null; const m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };

/**
 * Robustness of a trade list whose events cluster (many strikes of one underlying-day): a cluster bootstrap of the
 * mean R (resample underlying-days with replacement; seeded, so the run is reproducible) and the PF without the
 * single best underlying-day. → { meanR95: [lo, hi], pfWithoutBestDay, bestDay }
 */
function clusterRobustness(trades, B = 2000, seed = 214) {
  const by = new Map(); for (const e of trades) { if (!by.has(e.cluster)) by.set(e.cluster, []); by.get(e.cluster).push(e.trade.R); }
  const cl = [...by.values()]; if (cl.length < 2) return { meanR95: [null, null], pfWithoutBestDay: null, bestDay: null };
  let x = seed >>> 0; const rnd = () => { x = (x + 0x6D2B79F5) >>> 0; let t = x; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const means = [];
  for (let b = 0; b < B; b++) { let sum = 0, n = 0; for (let i = 0; i < cl.length; i++) { const c = cl[Math.floor(rnd() * cl.length)]; for (const r of c) { sum += r; n++; } } means.push(sum / n); }
  means.sort((a, b) => a - b);
  const tot = [...by.entries()].map(([k, rs]) => [k, rs.reduce((s2, r) => s2 + r, 0)]).sort((a, b) => b[1] - a[1]);
  const rest = trades.filter((e) => e.cluster !== tot[0][0]).map((e) => e.trade.netPct);
  return { meanR95: [r4(means[Math.floor(B * 0.025)]), r4(means[Math.floor(B * 0.975)])], pfWithoutBestDay: REV.profitFactor(rest).pf, bestDay: tot[0][0], bestDayR: r4(tot[0][1]) };
}
/** summary of events → hit rates with Wilson, medians, trade stats */
function summarise(evs, target) {
  const known = evs.filter((e) => e.out);
  const n = known.length, cl = new Set(known.map((e) => e.cluster)).size, days = new Set(known.map((e) => e.day)).size;
  const k2 = known.filter((e) => e.out.hit2).length, k5 = known.filter((e) => e.out.hit5).length, ksl = known.filter((e) => e.out.slFirst).length;
  const trades = known.filter((e) => e.trade).sort((a, b) => a.out.entryAt - b.out.entryAt);
  const Rs = trades.map((e) => e.trade.R), net = trades.map((e) => e.trade.netPct);
  const dd = maxDrawdown(Rs);
  /* the effective-sample view: the FIRST event of each underlying-day only */
  const firstPer = new Map(); for (const e of known.slice().sort((a, b) => a.ts - b.ts)) if (!firstPer.has(e.cluster)) firstPer.set(e.cluster, e);
  const f = [...firstPer.values()];
  return {
    events: evs.length, known: n, unknownOutcome: evs.length - n, clusters: cl, days,
    reached2x: REV.pctCell(k2, n), reached5x: REV.pctCell(k5, n), slFirst: REV.pctCell(ksl, n),
    medianMinTo2x: r2(median(known.filter((e) => e.out.hit2).map((e) => e.out.min2))), medianMinTo5x: r2(median(known.filter((e) => e.out.hit5).map((e) => e.out.min5))),
    medianCloseMult: r4(median(known.map((e) => e.out.closeMult))), medianMaxMult: r4(median(known.map((e) => e.out.maxMult))),
    firstPerUnderlyingDay: { n: f.length, reached2x: REV.pctCell(f.filter((e) => e.out.hit2).length, f.length), reached5x: REV.pctCell(f.filter((e) => e.out.hit5).length, f.length), slFirst: REV.pctCell(f.filter((e) => e.out.slFirst).length, f.length) },
    trade: { target: `${target}X`, n: trades.length, winPct: trades.length ? r2(trades.filter((e) => e.trade.netRs > 0).length / trades.length * 100) : null,
      avgR: r4(Rs.length ? Rs.reduce((s, x) => s + x, 0) / Rs.length : null), expectancyPct: r4(net.length ? net.reduce((s, x) => s + x, 0) / net.length : null),
      pf: REV.profitFactor(net).pf, pfNote: REV.profitFactor(net).note, totalR: r4(dd.total), maxDDR: r4(dd.maxDD),
      exits: trades.reduce((o, e) => { o[e.out.exitWhy] = (o[e.out.exitWhy] || 0) + 1; return o; }, {}), robustness: clusterRobustness(trades) },
  };
}

/* ════════════════════════════ data readers ════════════════════════════ */
function readJson(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; } }
/** one blast-watch day → { stocks: Map(sym → pts), legs: [{sym,type,strike,expiry,pts}] } (prices per minute slot) */
function readStockDay(file, day) {
  const raw = P2.readBlastDay(file); if (!raw) return null;
  const base = dayStart(day), stocks = new Map(), legs = [];
  const toPts = (arr) => { const out = []; for (const x of arr) { const ts = base + x.m * 60e3; if (!out.length || out[out.length - 1][0] < ts) out.push([ts, x.p, x.v]); } return out; };
  for (const [k, arr] of raw) {
    if (k.startsWith('S:')) { stocks.set(k.slice(2), toPts(arr)); continue; }
    const [sym, type, ks, expiry] = k.split('|'); const strike = Number(ks);
    if (!sym || !isNum(strike) || (type !== 'CE' && type !== 'PE')) continue;
    legs.push({ sym, type, strike, expiry, pts: toPts(arr) });
  }
  return { stocks, legs };
}
/** one opt-candles day → Map(inst → { legs:[{type,strike,pts}], spotAt(ts) }) — parity spot as alerts-prob */
function readIndexDay(file) {
  const j = readJson(file); if (!j || !j.series) return null;
  const by = new Map();
  for (const k of Object.keys(j.series)) {
    const [inst, ks, type] = k.split('|'); const strike = Number(ks);
    if (!inst || !isNum(strike) || (type !== 'CE' && type !== 'PE')) continue;
    const pts = (j.series[k] || []).filter((b) => Array.isArray(b) && isNum(b[0]) && isNum(b[4]) && b[4] > 0).map((b) => [b[0], b[4]]);
    if (!by.has(inst)) by.set(inst, []);
    by.get(inst).push({ type, strike, pts });
  }
  const out = new Map();
  for (const [inst, legs] of by) {
    const byStrike = new Map();
    for (const l of legs) { const s = byStrike.get(l.strike) || {}; s[l.type] = l.pts; byStrike.set(l.strike, s); }
    const cache = new Map();
    const spotAt = (ts) => {
      if (cache.has(ts)) return cache.get(ts);
      let best = null;
      for (const [k, s] of byStrike) {
        if (!s.CE || !s.PE) continue;
        const a = idxAt(s.CE, ts), b = idxAt(s.PE, ts); if (a < 0 || b < 0) continue;
        const c = s.CE[a][1], p = s.PE[b][1], d = Math.abs(c - p); if (!best || d < best.d) best = { d, spot: k + c - p };
      }
      const v = best ? best.spot : null; cache.set(ts, v); return v;
    };
    out.set(inst, { legs, spotAt });
  }
  return out;
}
/** daily ATR(14) from the scanner's daily cache, days strictly before `day` */
function dailyAtr(sym, day) {
  const j = readJson(path.join(ROOT, 'data', 'ema-scanner', 'warm', `${sym}.daily.json`));
  const rows = j && Array.isArray(j.rows) ? j.rows.filter((r) => r && r.day < day && r.high > 0 && r.low > 0 && r.close > 0).map((r) => ({ h: r.high, l: r.low, c: r.close })) : [];
  return IOE.atrWilder(rows.slice(-60), 14);
}
/** a minute-close series → 15-min bars {t,h,l,c} aligned to 09:15 (h/l of minute closes — states its own approximation) */
function barsFromPoints(pts, scfg) {
  const bars = pts.map(([t, p]) => ({ t, o: p, h: p, l: p, c: p, v: null }));
  return C.aggregate(bars, 15, scfg);
}

/* ════════════════════════════ rule A (spec 1B) ════════════════════════════ */
function ruleAEvents({ day, src, cluster, sym, type, strike, expiry, pts, spotAt, atr15At, atrD, cfg, lot }) {
  const out = [], seen = new Set();
  const m0 = hhmm(cfg.session.entry_start), m1 = hhmm(cfg.session.entry_end), step = cfg.candles.main_tf;
  const sqMs = dayStart(day) + hhmm(cfg.session.square_off) * 60e3;
  for (let m = m0; m <= m1; m += step) {
    const ts = dayStart(day) + m * 60e3, i = idxAt(pts, ts); if (i < 0) continue;
    const p = pts[i][1], S = spotAt(ts); if (!(p > 0) || !isNum(S)) continue;
    if (pts[i].length > 2 && !(pts[i][2] > 0)) continue;   // stock leg: not traded yet today → its price is yesterday's, not a candidate
    const T = IOE.yearsToExpiry(ts, expiry, cfg), tEnd = IOE.yearsToExpiry(Math.max(ts, sqMs), expiry, cfg);
    if (!(T > 0) || !isNum(tEnd)) continue;
    const iv = impliedIv({ S, K: strike, T, type, price: p }); if (!isNum(iv)) continue;
    const g = IOE.bs({ S, K: strike, T, iv, type }); if (!g) continue;
    const em = IOE.expectedMove({ atr15: atr15At(ts), atrDaily: atrD, bars: IOE.barsLeft(m, cfg) }); if (!isNum(em.value)) continue;
    const px = IOE.potentialX({ spot: S, strike, type, iv, tEnd, move: em.value, premium: p });
    const prob = Math.abs(g.delta), bucket = IOE.potentialBucket(px, prob, cfg);
    if (!bucket || seen.has(bucket)) continue;
    seen.add(bucket);
    const target = bucket === '5X' ? 5 : 2;
    const o = outcomeOf(pts, ts, bucket === 'LOTTERY' ? 25 : target, { slPct: cfg.option_trade.sl_pct, squareOffMin: hhmm(cfg.session.square_off), day });
    out.push({ rule: 'A', src, day, cluster, sym, type, strike, expiry, ts, hm: hm(m), bucket, premium: p, spot: r2(S), iv: r2(iv), prob: r4(prob), px: r2(px), em: r2(em.value), out: o,
      trade: o && bucket !== 'LOTTERY' ? tradeNet({ entry: o.entry, exit: o.exit, lot, slippageTicks: cfg.option_trade.slippage_ticks, slPct: cfg.option_trade.sl_pct }) : null });
  }
  return out;
}

/* ════════════════════════════ rule B (alerts engine, walk-forward) ════════════════════════════ */
function ruleBEvents({ day, src, cluster, sym, type, strike, expiry, pts, spotAt, dte, table, acfg, cfg, lot }) {
  const out = [], seen = new Set(), R = acfg.rules, Pp = acfg.prob;
  if (!table) return out;
  for (let m = STUDY.ruleBFromMin; m <= STUDY.ruleBToMin; m++) {
    const ts = dayStart(day) + m * 60e3, i = idxAt(pts, ts); if (i < 0) continue;
    const p = pts[i][1], S = spotAt(ts); if (!(p > 0) || !isNum(S)) continue;
    if (pts[i].length > 2 && !(pts[i][2] > 0)) continue;   // same traded-today rule as rule A
    const lk = PROB.lookup(table, { src, premium: p, minute: m, dte, otm: PROB.otmOf(type, strike, S) }, { minN: Pp.minN, minClusters: Pp.minClusters, potentialProb: Pp.potentialProb });
    if (!lk.key || !lk.measured) continue;
    const ok5 = R.cand5x.on && lk.prob[5] >= R.cand5x.prob && lk.potential >= R.cand5x.potential && p >= R.cand5x.minPremium;
    const ok2 = R.cand2x.on && lk.prob[2] >= R.cand2x.prob && lk.potential >= R.cand2x.potential && p >= R.cand2x.minPremium;
    const bucket = ok5 ? '5X' : ok2 ? '2X' : null;
    if (!bucket || seen.has(bucket)) continue;
    seen.add(bucket);
    const target = bucket === '5X' ? 5 : 2;
    const o = outcomeOf(pts, ts, target, { slPct: cfg.option_trade.sl_pct, squareOffMin: hhmm(cfg.session.square_off), day });
    out.push({ rule: 'B', src, day, cluster, sym, type, strike, expiry, ts, hm: hm(m), bucket, premium: p, spot: r2(S), key: lk.key, n: lk.n, p2: r4(lk.prob[2]), p5: r4(lk.prob[5]), out: o,
      trade: o ? tradeNet({ entry: o.entry, exit: o.exit, lot, slippageTicks: cfg.option_trade.slippage_ticks, slPct: cfg.option_trade.sl_pct }) : null });
  }
  return out;
}

/* ════════════════════════════ run ════════════════════════════ */
function stockLots() {
  /* lot per stock from the newest local NSE bhav (lot column) — local, exchange-published */
  const dir = path.join(ROOT, 'bt-data', 'bhav-stocks');
  let files = []; try { files = fs.readdirSync(dir).filter((f) => /^stk-\d{8}\.csv\.gz$/.test(f)).sort(); } catch (_) { /* none */ }
  const m = new Map();
  for (const f of files.slice(-3)) {
    const b = P2.readBhav(path.join(dir, f)); if (!b) continue;
    for (const [k, v] of b) { const sym = k.split('|')[0]; if (v.lot > 0) m.set(sym, v.lot); }
  }
  return m;
}
function run({ rules = 'AB', log = console.log } = {}) {
  const cfg = IOE.loadConfig(), scfg = SCFG.load();
  const cal = (() => { try { return require('./market-calendar'); } catch (_) { return null; } })();
  const acfgRaw = readJson(path.join(ROOT, 'config', 'alerts.json')) || {};
  let acfg; try { const AE = require('./alerts-engine.js'); const v = AE.validateConfig ? AE.validateConfig(acfgRaw) : null; acfg = v && v.ok ? v.config : null; } catch (_) { acfg = null; }
  if (!acfg) acfg = { rules: { cand2x: { on: true, ...acfgRaw.rules.cand2x }, cand5x: { on: true, ...acfgRaw.rules.cand5x } }, prob: acfgRaw.prob };
  const indexFrom = (acfg.prob && acfg.prob.indexFrom) || '2026-09-15';
  const reg = (() => { try { return require('./instrument-registry'); } catch (_) { return null; } })();
  const lots = stockLots();
  const stockDir = path.join(ROOT, 'data', 'blast-watch', 'min'), indexDir = path.join(ROOT, 'data', 'opt-candles');
  const list = (dir, re) => { try { return fs.readdirSync(dir).filter((f) => re.test(f)).sort(); } catch (_) { return []; } };
  const trading = (d) => (cal && cal.isTradingDay ? cal.isTradingDay(d) : true);
  const stockDays = list(stockDir, /^\d{4}-\d{2}-\d{2}\.jsonl\.gz$/).map((f) => f.slice(0, 10)).filter(trading);
  const indexFiles = list(indexDir, /^\d{4}-\d{2}-\d{2}\.json$/).map((f) => f.slice(0, 10));
  const indexDays = indexFiles.filter((d) => d >= indexFrom && trading(d));
  const events = [], skips = {};
  const skip = (w) => { skips[w] = (skips[w] || 0) + 1; };
  const tables = new Map();
  const tableFor = (day) => {
    if (!rules.includes('B')) return null;
    const prev = cal && cal.prevTradingDay ? cal.prevTradingDay(day) : null; if (!prev) return null;
    if (!tables.has(prev)) tables.set(prev, PROB.build({ until: prev, indexFrom, calendar: cal, indexDir, stockDir }));
    return tables.get(prev);
  };

  /* ── STOCK ── */
  for (const day of stockDays) {
    const D = readStockDay(path.join(stockDir, `${day}.jsonl.gz`), day); if (!D) { skip('stock day unreadable'); continue; }
    const table = tableFor(day);
    const atr15Cache = new Map(), atrDCache = new Map();
    for (const L of D.legs) {
      const sp = D.stocks.get(L.sym); if (!sp || !sp.length) { skip('stock price missing'); continue; }
      const spotAt = (ts) => { const i = idxAt(sp, ts); return i >= 0 ? sp[i][1] : null; };
      if (!atr15Cache.has(L.sym)) {
        /* the underlying's 1-min candles up to this session (10 calendar days are > 120 closed 15-min bars) */
        const from = dayStart(day) - 15 * 86400e3, b = P2.loadBot1m(L.sym).bars.filter((x) => x.t >= from && ymd(x.t) <= day);
        const bars = C.aggregate(b, 15, scfg), memo = new Map();
        atr15Cache.set(L.sym, (ts) => { if (memo.has(ts)) return memo.get(ts); const v = IOE.atrWilder(bars.filter((x) => C.barEnd(x) <= ts).slice(-120), 14); memo.set(ts, v); return v; });
        atrDCache.set(L.sym, dailyAtr(L.sym, day));
      }
      const cluster = `${L.sym}|${day}`, lot = lots.get(L.sym) || null;
      if (!lot) skip('stock lot unknown (trade not costed)');
      if (rules.includes('A')) events.push(...ruleAEvents({ day, src: 'STOCK', cluster, ...L, spotAt, atr15At: atr15Cache.get(L.sym), atrD: atrDCache.get(L.sym), cfg, lot }));
      if (rules.includes('B')) events.push(...ruleBEvents({ day, src: 'STOCK', cluster, ...L, spotAt, dte: PROB.sessionsBetween(day, L.expiry, cal), table, acfg, cfg, lot }));
    }
    log(`stock ${day}: ${D.legs.length} contracts, events so far ${events.length}`);
  }
  /* ── INDEX ── */
  for (const day of indexDays) {
    const D = readIndexDay(path.join(indexDir, `${day}.json`)); if (!D) { skip('index day unreadable'); continue; }
    const prevDay = indexFiles.filter((d) => d < day).pop();
    const Dp = prevDay ? readIndexDay(path.join(indexDir, `${prevDay}.json`)) : null;
    const table = tableFor(day);
    for (const [inst, X] of D) {
      const expiry = PROB.indexExpiry(inst, day, cal); if (!expiry) { skip(`${inst} expiry unknown`); continue; }
      const dte = PROB.sessionsBetween(day, expiry, cal);
      /* parity spot minute series (previous day + today) → 15-min bars for ATR14 */
      const spotPts = [];
      for (const [dd, XX] of [[prevDay, Dp && Dp.get(inst)], [day, X]]) {
        if (!dd || !XX) continue;
        for (let m = 9 * 60 + 15; m < 15 * 60 + 30; m++) { const ts = dayStart(dd) + m * 60e3; const s = XX.spotAt(ts); if (isNum(s)) spotPts.push([ts, s]); }
      }
      const bars = barsFromPoints(spotPts, scfg);
      const memo = new Map();
      const atr15At = (ts) => { if (memo.has(ts)) return memo.get(ts); const v = IOE.atrWilder(bars.filter((x) => C.barEnd(x) <= ts).slice(-120), 14); memo.set(ts, v); return v; };
      const atrD = dailyAtr(inst, day);
      const lot = reg && reg.lotSize ? reg.lotSize(inst) : null;
      for (const L of X.legs) {
        const cluster = `${inst}|${day}`;
        if (rules.includes('A')) events.push(...ruleAEvents({ day, src: 'INDEX', cluster, sym: inst, type: L.type, strike: L.strike, expiry, pts: L.pts, spotAt: X.spotAt, atr15At, atrD, cfg, lot }));
        if (rules.includes('B')) events.push(...ruleBEvents({ day, src: 'INDEX', cluster, sym: inst, type: L.type, strike: L.strike, expiry, pts: L.pts, spotAt: X.spotAt, dte, table, acfg, cfg, lot }));
      }
    }
    log(`index ${day}: events so far ${events.length}`);
  }

  /* ── summaries ── */
  const groups = {};
  for (const rule of ['A', 'B']) for (const bucket of ['2X', '5X', 'LOTTERY']) for (const src of ['ALL', 'STOCK', 'INDEX']) {
    const evs = events.filter((e) => e.rule === rule && e.bucket === bucket && (src === 'ALL' || e.src === src));
    if (!evs.length && bucket === 'LOTTERY' && rule === 'B') continue;
    groups[`${rule}|${bucket}|${src}`] = summarise(evs, bucket === '5X' ? 5 : bucket === 'LOTTERY' ? 25 : 2);
  }
  /* time of day for rule A 2X (ALL) */
  const tod = {};
  for (const [lab, a, b] of [['09:30-11:00', 570, 660], ['11:00-13:00', 660, 780], ['13:00-14:45', 780, 886]]) {
    for (const rule of ['A', 'B']) for (const bucket of ['2X', '5X']) {
      const evs = events.filter((e) => e.rule === rule && e.bucket === bucket && (() => { const m = hhmm(e.hm); return m >= a && m < b; })());
      tod[`${rule}|${bucket}|${lab}`] = summarise(evs, bucket === '5X' ? 5 : 2);
    }
  }
  const result = {
    generatedAt: new Date().toISOString(), script: 'bt-candidate-hitrate.js', spec: 'PROMPT-OPTION-SYSTEM §4 Phase 4 (2X/5X candidates) · Phase 1B rule',
    data: { stockDays, indexDays, indexFrom, note: 'stock = data/blast-watch/min per-minute last price (ATM ±3 ladder); index = data/opt-candles 1-min closes, spot by put-call parity' },
    config: { entry: `${cfg.session.entry_start}-${cfg.session.entry_end} every ${cfg.candles.main_tf} min (rule A)`, ruleB: '09:15-15:00 every minute', cand2xMinProb: cfg.multiplier.candidate_2x_min_prob,
      cand5xMinProb: cfg.multiplier.candidate_5x_min_prob, lotteryMinX: cfg.multiplier.lottery_min_x, slPct: cfg.option_trade.sl_pct, slippageTicks: cfg.option_trade.slippage_ticks,
      alerts: { cand2x: acfg.rules.cand2x, cand5x: acfg.rules.cand5x, prob: acfg.prob } },
    definitions: { outcome: 'closes only; entry = next recorded price after the decision minute (≤ 3 min); reached kX = a later close ≥ k × entry; −30 % first = a close ≤ 0.70 × entry before the first target close; outcome unknown if not recorded to 15:20',
      trade: 'buy at entry, exit first of: target close (2X / 5X), −30 % close, last close ≤ 15:15; charges.js on one lot + slippage ticks each side; R = net % ÷ 30',
      approximations: ['stock IV and delta are implied from the recorded LAST price with iv-oi-ema bs() (r = 0) — the live page uses the chain IV', 'index spot is put-call parity of 1-min closes (alerts-prob method) and its 15-min ATR uses minute closes as high/low (understates a true ATR)', 'no bid/ask: last prices only; the spread is the slippage ticks'] },
    skips, counts: { events: events.length, A: events.filter((e) => e.rule === 'A').length, B: events.filter((e) => e.rule === 'B').length }, groups, timeOfDay: tod,
  };
  return { result, events };
}

function main() {
  const quiet = process.argv.includes('--quiet');
  const ri = process.argv.indexOf('--rule'); const rules = ri > 0 ? String(process.argv[ri + 1] || 'AB').toUpperCase() : 'AB';
  const t0 = Date.now();
  const { result, events } = run({ rules, log: quiet ? () => {} : console.log });
  result.runtimeSec = Math.round((Date.now() - t0) / 1000);
  fs.writeFileSync(path.join(ROOT, 'bt-data', 'candidate-hitrate-result.json'), JSON.stringify(result, null, 1));
  fs.writeFileSync(path.join(ROOT, 'bt-data', 'candidate-hitrate-events.jsonl.gz'), zlib.gzipSync(events.map((e) => JSON.stringify(e)).join('\n') + '\n'));
  const line = (k) => { const g = result.groups[k]; if (!g) return `${k}: none`; return `${k}: events ${g.events} known ${g.known} clusters ${g.clusters} | 2X ${g.reached2x.text} | 5X ${g.reached5x.text} | -30% first ${g.slFirst.text} | med min to 2X ${g.medianMinTo2x ?? '—'} | trade n ${g.trade.n} win ${g.trade.winPct}% avgR ${g.trade.avgR} PF ${g.trade.pf ?? '—'} maxDD ${g.trade.maxDDR}R`; };
  for (const k of Object.keys(result.groups)) console.log(line(k));
  console.log('skips', JSON.stringify(result.skips), 'runtime', result.runtimeSec, 's');
}
if (require.main === module) main();

module.exports = { STUDY, clusterRobustness, impliedIv, idxAt, outcomeOf, tradeNet, maxDrawdown, summarise, ruleAEvents, ruleBEvents, readStockDay, readIndexDay, barsFromPoints, dailyAtr, run };
