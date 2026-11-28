#!/usr/bin/env node
/**
 * bt-reversal-wf.js — walk-forward backtest of the PHASE 1E reversal engine (reversal-engine.js), reporting
 * ONLY out-of-sample results. docs/211-REVERSAL-ENGINE.md. Research / paper only: no order code, no broker
 * call, no network. Same code as live: every signal and label comes from reversal-engine.js (no fork).
 *
 * DATA (recorded files only)
 *   stocks  bt-data/stock-1min/<SYM>.json.gz — 100 stocks, Dhan 1-minute, 2025-10-07 … 2026-10-07/08
 *           (Dhan's equity day stops at 15:14 from 2026-08-03; square-off is 15:15 so nothing is lost).
 *   index   bt-data/{nifty,banknifty,sensex}-1min.json — 2025-09-01 … 2026-06-19, volume 0 = NO volume
 *           (stored as null: VWAP, VWAP bands and the volume climax are "—" for an index).
 *   market  NIFTY 15-minute from the same file: the market filter (signal 10) is "—" after 2026-06-19.
 *   options previous evening's bhav: bt-data/bhav-stocks (stocks), bt-data/bhav (NIFTY), bt-data/bhav-multi
 *           (BANKNIFTY); SENSEX has no local option bhav → its option label is "—".
 *   events  bt-data/board-meetings.json (meeting that day, announced before 09:15) → WAIT.
 *   real    data/blast-watch/min/<day>.jsonl.gz — real per-minute option prices on the recorded days, used
 *           ONLY to compare the model with real prices (signals 6 and 7 are also computable there).
 *
 * WALK-FORWARD  window = the last stats.backtest_months of stock data; folds train stats.wf_train_months,
 *   test stats.wf_test_months, rolled by the test length. The engine has NO fitted parameter (every number
 *   is config), so "train" is used for exactly one thing: the TRAIN-SELECTED family picks the signal
 *   combinations whose train PF after costs ≥ PF_GATE with n ≥ stats.min_samples_for_pct, and only their
 *   test-period trades are reported. Nothing is tuned on a test window. Only test-window trades are reported.
 *
 * FAMILIES (declared before the run, docs/211 §5)
 *   SPEC        side ≠ WAIT exactly as the spec says (shown ≥ 7 on the /14 scale, confirmation, gates)
 *   AVAIL       same, but the score normalised by the points whose data exists (null signals left out of
 *               the denominator) — a sensitivity line because signals 6/7 (and 10 after June) are "—"
 *   CONFIRMED   every confirmed, un-blocked candidate at any score — the base rate, for context
 *   TRAINSEL    CONFIRMED trades whose combination qualified in its fold's train window
 *   One position per symbol and timeframe (risk.one_position_per_underlying): a candidate whose entry is
 *   before the previous kept trade's exit is dropped from that family and counted.
 *
 * OUTPUT  bt-data/reversal-wf-result.json (read by reversal-engine.getReversalStats) and
 *         bt-data/reversal-wf-trades.jsonl.gz (every labelled candidate, for audit).
 * Run: node bt-reversal-wf.js [--syms A,B] [--no-real] [--out tmp/x.json]
 */
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const RE = require('C:/Users/Admin/Downloads/Expiry-Friday-5x/reversal-engine.js');
const CND = require('C:/Users/Admin/Downloads/Expiry-Friday-5x/ema-scanner/candles.js');
const CAL = require('C:/Users/Admin/Downloads/Expiry-Friday-5x/market-calendar.js');
const OC = require('C:/Users/Admin/Downloads/Expiry-Friday-5x/option-config.js');

const ROOT = 'C:/Users/Admin/Downloads/Expiry-Friday-5x';
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
/* --out <file.json>: a comparison run that must not replace the canonical result the live getReversalStats reads
   (T197); the trades file goes next to it as <file>-trades.jsonl.gz */
const OUT = arg('--out') ? path.resolve(arg('--out')) : path.join(ROOT, 'bt-data', 'reversal-wf-result.json');
const TRADES = arg('--out') ? OUT.replace(/\.json$/, '') + '-trades.jsonl.gz' : path.join(ROOT, 'bt-data', 'reversal-wf-trades.jsonl.gz');
/* spec Phase 4: "Profit factor after costs < 1.3 for a signal family → stop … (no live alerts for it)" */
const PF_GATE = 1.3;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

function addMonths(day, m) {
  const [y, mo, d] = day.split('-').map(Number);
  const t = new Date(Date.UTC(y, mo - 1 + m, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), Math.min(d, last))).toISOString().slice(0, 10);
}
function foldsFor(start, end, S) {
  const folds = [];
  for (let k = 0; ; k++) {
    const trainFrom = addMonths(start, k * S.wf_test_months), trainTo = addMonths(trainFrom, S.wf_train_months);
    if (trainTo >= end) break;
    const testTo = addMonths(trainTo, S.wf_test_months);
    /* test windows are [from, to): the last one runs through the data's final day */
    folds.push({ k: k + 1, trainFrom, trainTo, testFrom: trainTo, testTo: testTo >= end ? CAL.nextTradingDay(end) : testTo, partial: testTo > end });
    if (testTo >= end) break;
  }
  return folds;
}
const timeBucket = (hhmm) => { for (const [a, b] of RE.TIME_BUCKETS) if (hhmm >= a && hhmm < b) return `${a}–${b}`; return hhmm === RE.TIME_BUCKETS[RE.TIME_BUCKETS.length - 1][1] ? RE.TIME_BUCKETS.map((x) => `${x[0]}–${x[1]}`).pop() : 'outside'; };
const scoreBucket = (s) => (s >= 9 ? '9-10' : s >= 7 ? String(s) : '<7');

function verdictOf(sum, C) {
  const A = sum.ATM;
  if (!A || !(A.n >= C.stats.min_samples_for_pct)) return { pass: false, text: `Not enough data (n=${A ? A.n : 0}) — no live alerts for this family`, pf: A ? A.pf : null, n: A ? A.n : 0 };
  if (A.pf === null) return { pass: false, text: `PF undefined (${A.pfNote}) — no live alerts`, pf: null, n: A.n };
  const pass = A.pf >= PF_GATE;
  return { pass, n: A.n, pf: A.pf, pfAdj: A.adj.pf, text: pass ? `PF after costs ${A.pf} ≥ ${PF_GATE} (model; ${A.adj.pf} after the docs/201 −${RE.MODEL_BIAS_PP} pp) — passes the Phase 4 gate on model prices only` : `PF after costs ${A.pf} < ${PF_GATE} → no live alerts for this family (spec Phase 4)` };
}

/* keep one position per symbol + timeframe: drop a trade entering before the previous kept trade's exit */
function noOverlap(trades) {
  const by = new Map(), kept = []; let dropped = 0;
  for (const t of [...trades].sort((a, b) => a.decisionMs - b.decisionMs)) {
    const k = `${t.sym}|${t.tf}`; const last = by.get(k);
    if (last !== undefined && t.entryMs < last) { dropped++; continue; }
    kept.push(t); by.set(k, t.exitMs);
  }
  return { kept, dropped };
}
function breakdowns(trades, C, withLow) {
  const keys = {
    combination: (t) => t.combo, scoreBucket: (t) => scoreBucket(t.shown), timeframe: (t) => `${t.tf}-min`, timeOfDay: (t) => timeBucket(t.time),
    stock: (t) => t.sym, topBottom: (t) => t.type, indexVsStock: (t) => t.kind,
  };
  const out = {};
  for (const [name, f] of Object.entries(keys)) {
    const g = new Map();
    for (const t of trades) { const k = f(t); if (!withLow && name === 'scoreBucket' && k === '<7') continue; if (!g.has(k)) g.set(k, []); g.get(k).push(t); }
    out[name] = [...g.entries()].map(([k, a]) => ({ key: k, ...compact(RE.summarise(a, C)) })).sort((a, b) => b.n - a.n);
  }
  return out;
}
const compact = (s) => ({ n: s.n, days: s.days, stock: s.stock, ATM: s.ATM, OTM1: s.OTM1 });

function main() {
  const t0 = Date.now();
  const C = RE.conf(), esc = RE.escConf(), S = C.stats;
  const log = (m) => process.stdout.write(m + '\n');
  const only = arg('--syms') ? new Set(arg('--syms').split(',')) : null;
  const stockNames = fs.readdirSync(path.join(ROOT, 'bt-data', 'stock-1min')).filter((f) => f.endsWith('.json.gz')).map((f) => f.slice(0, -8)).filter((s) => !only || only.has(s)).sort();
  const indexNames = Object.keys(RE.INDEX_1MIN).filter((s) => !only || only.has(s));

  /* coverage and the backtest window */
  let dataTo = null, dataFrom = null;
  for (const s of stockNames.slice(0, 200)) { const d = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(ROOT, 'bt-data', 'stock-1min', `${s}.json.gz`))).toString()); if (!dataTo || d.to > dataTo) dataTo = d.to; if (!dataFrom || d.from < dataFrom) dataFrom = d.from; }
  if (!dataTo) dataTo = '2026-06-19';
  if (!dataFrom) dataFrom = '2025-10-07';
  const winFrom = [addMonths(dataTo, -S.backtest_months), dataFrom].sort().pop();
  const folds = foldsFor(winFrom, dataTo, S);
  log(`window ${winFrom} … ${dataTo}; folds: ${folds.map((f) => `#${f.k} train ${f.trainFrom}→${f.trainTo} test ${f.testFrom}→${f.testTo}${f.partial ? ' (partial)' : ''}`).join(' | ')}`);
  const foldOf = (day) => folds.find((f) => day >= f.testFrom && day < f.testTo) || null;

  /* market + events */
  const nifty = RE.loadIndex1m('NIFTY');
  const market = nifty ? RE.prepareMarket(nifty.bars, C, esc, 'NIFTY') : null;
  const events = RE.eventDays();
  const daysLeft = RE.tradingDaysLeftFn();

  /* option context cache: prevDay bhav loaded once per day */
  const stockBhav = new Map();
  const universe = new Set(stockNames);
  const ctxCache = new Map();
  function ctxFor(sym, kind, day) {
    const key = `${sym}|${day}`; if (ctxCache.has(key)) return ctxCache.get(key);
    const prev = CAL.prevTradingDay(day);
    let ctx;
    if (kind === 'INDEX') {
      ctx = sym === 'SENSEX' ? { ok: false, why: 'no SENSEX option bhav stored locally' } : RE.optionContext(RE.loadIndexBhav(sym, prev), prev, day, C, daysLeft);
    } else {
      if (!stockBhav.has(prev)) { if (stockBhav.size > 3) stockBhav.delete(stockBhav.keys().next().value); stockBhav.set(prev, RE.loadStockBhav(prev, undefined, universe)); }
      const by = stockBhav.get(prev);
      ctx = by ? RE.optionContext(by.get(sym), prev, day, C, daysLeft) : { ok: false, why: `no bhav-stocks file for ${prev}` };
    }
    ctxCache.set(key, ctx);
    return ctx;
  }

  /* PASS 1 — scan + label every confirmed candidate, symbol by symbol (bhav loaded per day, in day order) */
  const all = [];
  const freq = {}; for (const k of RE.SIGNALS) freq[k] = { true: 0, false: 0, null: 0 };
  const optWhy = {}; const counts = { candidates: 0, confirmed: 0, blocked: {}, symbolsNoData: [] };
  const syms = [...indexNames.map((s) => [s, 'INDEX']), ...stockNames.map((s) => [s, 'STOCK'])];
  for (let si = 0; si < syms.length; si++) {
    const [sym, kind] = syms[si];
    const src = kind === 'INDEX' ? RE.loadIndex1m(sym) : RE.loadStock1m(sym, null, [path.join(ROOT, 'bt-data', 'stock-1min')]);
    if (!src || !src.bars.length) { counts.symbolsNoData.push(sym); continue; }
    const bars1m = src.bars;
    const byDay = new Map();
    for (const b of bars1m) { const d = CND.istParts(b.t, esc).day; let a = byDay.get(d); if (!a) { a = []; byDay.set(d, a); } a.push(b); }
    const days = new Set([...byDay.keys()].filter((d) => d >= winFrom && d <= dataTo));
    const mk = market;                                 // NIFTY 15-min is the market for every symbol (NIFTY: its own)
    for (const tf of [...new Set([C.candles.main_tf, C.candles.confirm_tf])]) {
      const rows = RE.scanSymbol({ sym, kind, bars1m, tf, market: mk, events: events.get(sym) || null, days }, C, esc);
      counts.candidates += rows.length;
      const pending = [];
      for (const r of rows) {
        if (r.signals.confirmation.v !== true) continue;
        counts.confirmed++;
        for (const k of RE.SIGNALS) freq[k][String(r.signals[k].v)]++;
        for (const g of r.gateReasons) { const gk = g.replace(/\s*\(.*\)$/, ''); counts.blocked[gk] = (counts.blocked[gk] || 0) + 1; }
        pending.push(r);
      }
      pending.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
      for (const r of pending) {
        const ctx = r.blocked ? null : ctxFor(sym, kind, r.day);
        const L = RE.labelRow(r, byDay.get(r.day) || [], r.blocked ? { ok: false, why: 'blocked (not labelled for options)' } : ctx, C, esc);
        if (L.optWhy) optWhy[L.optWhy.replace(/\d{4}-\d{2}-\d{2}/g, 'D').replace(/\d+ trading days/, 'N trading days')] = (optWhy[L.optWhy.replace(/\d{4}-\d{2}-\d{2}/g, 'D').replace(/\d+ trading days/, 'N trading days')] || 0) + 1;
        const legs = {};
        for (const leg of C.opt.strikes) { const o = L.opt && L.opt[leg]; legs[leg] = o && o.outcome ? { outcome: o.outcome, R: o.R, maxMult: o.maxMult, capitalTooLow: o.capitalTooLow, entry: o.entry, exit: o.exit, strike: o.strike, exp: o.exp, iv: o.iv, at: o.at, lots: o.lots } : null; }
        const exits = [L.stock && L.stock.at, ...Object.values(legs).map((o) => o && o.at)].filter(isNum);
        all.push({ id: r.id, sym, kind, tf, day: r.day, time: r.time, type: r.type, shown: r.shown, shownAvail: r.shownAvail, raw: r.raw, availMax: r.availMax, combo: r.combo, hits: r.hits,
          side: r.side, sideAvail: r.sideAvail, blocked: r.blocked, gateReasons: r.gateReasons, decisionMs: r.decisionMs, entryMs: L.entryMs, exitMs: exits.length ? Math.max(...exits) : L.entryMs,
          atr: r.atr, stock: L.stock ? { outcome: L.stock.outcome, R: L.stock.R, mfe: L.stock.mfe, mae: L.stock.mae, at: L.stock.at } : null, opt: legs, optWhy: L.optWhy, fold: (foldOf(r.day) || {}).k || null });
      }
    }
    if (si % 10 === 0) log(`  ${si + 1}/${syms.length} ${sym}: ${all.length} labelled candidates, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  }

  /* families */
  const isOos = (t) => t.fold !== null;
  const fam = {
    SPEC: all.filter((t) => t.side !== 'WAIT'),
    AVAIL: all.filter((t) => t.sideAvail !== 'WAIT'),
    CONFIRMED: all.filter((t) => !t.blocked),
  };
  const famOut = {}, bks = {};
  for (const [name, list] of Object.entries(fam)) {
    const { kept, dropped } = noOverlap(list);
    const oos = kept.filter(isOos);
    const sum = RE.summarise(oos, C);
    famOut[name] = { all: list.length, overlapDropped: dropped, oos: compact(sum), line: RE.successLine(sum), verdict: verdictOf(sum, C),
      perFold: folds.map((f) => ({ fold: f.k, test: `${f.testFrom}→${f.testTo}`, ...compact(RE.summarise(oos.filter((t) => t.fold === f.k), C)) })),
      inSampleOnlyN: kept.filter((t) => !isOos(t)).length };
    bks[name] = breakdowns(oos, C, name === 'CONFIRMED');
  }
  /* TRAINSEL: combinations chosen on train only */
  {
    const conf = noOverlap(fam.CONFIRMED).kept;
    const picked = [], sel = [];
    for (const f of folds) {
      const train = conf.filter((t) => t.day >= f.trainFrom && t.day < f.trainTo);
      const g = new Map(); for (const t of train) { if (!g.has(t.combo)) g.set(t.combo, []); g.get(t.combo).push(t); }
      const chosen = [];
      for (const [combo, a] of g) { const s = RE.summarise(a, C); if (s.ATM && s.ATM.n >= S.min_samples_for_pct && isNum(s.ATM.pf) && s.ATM.pf >= PF_GATE) chosen.push({ combo, trainN: s.ATM.n, trainPf: s.ATM.pf }); }
      sel.push({ fold: f.k, train: `${f.trainFrom}→${f.trainTo}`, chosen });
      const set = new Set(chosen.map((c) => c.combo));
      picked.push(...conf.filter((t) => t.fold === f.k && set.has(t.combo)));
    }
    const sum = RE.summarise(picked, C);
    famOut.TRAINSEL = { selection: sel, oos: compact(sum), line: RE.successLine(sum), verdict: verdictOf(sum, C) };
    bks.TRAINSEL = breakdowns(picked, C, true);
  }

  /* row lookup for the page: same combination, all 12 months of CONFIRMED (the past, for a live row) */
  const lookup = {};
  {
    const conf = noOverlap(fam.CONFIRMED).kept;
    const g = new Map();
    for (const t of conf) for (const k of [`${t.sym}|${t.combo}`, `*|${t.combo}`]) { if (!g.has(k)) g.set(k, []); g.get(k).push(t); }
    for (const [k, a] of g) { const s = RE.summarise(a, C); lookup[k] = { n: a.length, line: RE.successLine(s), avgR: s.ATM ? s.ATM.avgR : null }; }
  }

  /* REAL prices on the recorded blast-watch days */
  const realPrices = process.argv.includes('--no-real') ? { skipped: 'flag --no-real' } : realPriceCompare(C, esc, market, events, daysLeft, log);

  const result = {
    generatedAt: new Date().toISOString(), tool: 'bt-reversal-wf.js', engine: 'reversal-engine.js', runtimeSec: Math.round((Date.now() - t0) / 1000),
    config: { reversal: C.rev, indicators: C.ind, stats: C.stats, option_trade: C.opt, session: C.session, candles: C.candles, ema: C.ema, oi: C.oi },
    data: { stocks: stockNames.length, indices: indexNames, stockFrom: dataFrom, stockTo: dataTo, window: [winFrom, dataTo], indexTo: nifty ? nifty.to : null, symbolsNoData: counts.symbolsNoData,
      notes: ['Index 1-minute files have no volume: VWAP, VWAP bands and the volume climax are "—" for indices.', `NIFTY 1-minute ends ${nifty ? nifty.to : '—'}: the market filter (signal 10) is "—" after it.`, 'Signals 6 (OI wall) and 7 (mismatch) need OI recordings that exist only for live days: "—" in the 12-month backtest.', 'Option prices: Black-Scholes with the previous evening ATM IV (bhav), entry next candle open + slippage ticks (no recorded ask).'] },
    folds, counts: { ...counts, labelled: all.length, oosLabelled: all.filter(isOos).length }, signalFrequencyConfirmed: freq, optionNotLabelled: optWhy,
    pfGate: PF_GATE, verdict: famOut.SPEC.verdict, families: famOut, breakdowns: bks, lookup, realPrices,
    conflicts: [
      `Spec says raw 0–${RE.RAW_MAX_SPEC} but its points add up to ${Object.values(RE.POINTS).reduce((a, b) => a + b, 0)}: with /14 the highest shown score is 9 (owner decision).`,
      'Signals 6/7 (and 10 after 2026-06-19) are "—" in the backtest; on the /14 scale a stock must hit almost everything else to reach 7. The AVAIL family shows the same rule normalised by available points.',
    ],
  };
  fs.writeFileSync(OUT + '.tmp', JSON.stringify(result, null, 1)); fs.renameSync(OUT + '.tmp', OUT);
  fs.writeFileSync(TRADES, zlib.gzipSync(all.map((t) => JSON.stringify(t)).join('\n') + '\n'));
  log(`\nwrote ${OUT} (${all.length} labelled candidates, ${result.counts.oosLabelled} out-of-sample) in ${result.runtimeSec} s`);
  for (const [k, v] of Object.entries(famOut)) log(`${k.padEnd(10)} OOS n=${v.oos.n}  ${v.line}  | ATM avgR ${v.oos.ATM ? v.oos.ATM.avgR : '—'} PF ${v.oos.ATM ? v.oos.ATM.pf : '—'} (adj ${v.oos.ATM ? v.oos.ATM.adj.pf : '—'}) | OTM1 PF ${v.oos.OTM1 ? v.oos.OTM1.pf : '—'} | stock avgR ${v.oos.stock ? v.oos.stock.avgR : '—'} → ${v.verdict.text}`);
  return result;
}

/* model vs real option prices on the days data/blast-watch recorded (signals 6 and 7 live there too) */
function realPriceCompare(C, esc, market, events, daysLeft, log) {
  const ODF = require('C:/Users/Admin/Downloads/Expiry-Friday-5x/tools/opening-drive-forward.js');
  const dir = path.join(ROOT, 'data', 'blast-watch', 'min');
  let files = []; try { files = fs.readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl\.gz$/.test(f)).sort(); } catch (_) { return { why: 'no blast-watch recordings' }; }
  const out = { days: [], rows: [], note: 'Real = the recorded per-minute LTP of the same contract (first print at/after the entry minute + the same slippage ticks); model = Black-Scholes with the previous evening ATM IV. Every confirmed, un-blocked candidate is compared (any score), because the recorded days are few.' };
  const sqMin = Number(C.session.square_off.slice(0, 2)) * 60 + Number(C.session.square_off.slice(3));
  for (const f of files) {
    const day = f.slice(0, 10);
    let rec; try { rec = ODF.parseRecording(fs.readFileSync(path.join(dir, f))); } catch (e) { out.days.push({ day, why: 'recording unreadable: ' + e.message }); continue; }
    const wall = (() => { try { return RE.writingWallProvider(day); } catch (_) { return null; } })();
    const mm = RE.mismatchLogProvider(day);
    const prev = CAL.prevTradingDay(day);
    const bhav = RE.loadStockBhav(prev);
    const D = { day, stocks: rec.stocks.length, withBars: 0, confirmed: 0, compared: 0, noStrike: 0, noPrint: 0, sig6: { true: 0, false: 0, null: 0 }, sig7: { true: 0, false: 0, null: 0 }, mismatchLog: !!mm };
    for (const sym of rec.stocks) {
      const src = RE.loadStock1m(sym, day);
      if (!src) continue;
      const endMs = CND.istMs(day, 24 * 60, esc), fromMs = endMs - 21 * 86400e3;
      const b1 = src.bars.filter((b) => b.t >= fromMs && b.t < endMs);
      const day1m = b1.filter((b) => CND.istParts(b.t, esc).day === day);
      if (!day1m.length) continue;
      D.withBars++;
      const rows = RE.scanSymbol({ sym, kind: 'STOCK', bars1m: b1, tf: C.candles.main_tf, market, events: events.get(sym) || null, wall, mismatch: mm, days: new Set([day]) }, C, esc);
      for (const r of rows) {
        if (r.signals.confirmation.v !== true || r.blocked) continue;
        D.confirmed++;
        D.sig6[String(r.signals.oiWall.v)]++; D.sig7[String(r.signals.mismatch.v)]++;
        const ctx = RE.optionContext(bhav && bhav.get(sym), prev, day, C, daysLeft);
        const L = RE.labelRow(r, day1m, ctx, C, esc);
        if (!L.opt || !L.opt.ATM || !L.opt.ATM.outcome) continue;
        const m = L.opt.ATM;
        const key = `${sym}|${m.optType}|${m.strike}|${m.exp}`;
        const ser = rec.series(key);
        if (!ser.length) { D.noStrike++; continue; }
        const entryMin = CND.istParts(L.entryMs, esc).minOfDay;
        const pr = ODF.printFrom(ser, entryMin);
        if (!pr) { D.noPrint++; continue; }
        const realPath = ser.filter((x) => x.m >= pr.m && x.m < sqMin).map((x) => ({ t: x.t, p: x.p }));
        const real = RE.labelOption({ type: m.optType, entryPrem: pr.p, realPath, lot: ctx.lot }, C);
        if (!real) continue;
        D.compared++;
        out.rows.push({ day, sym, time: r.time, type: r.type, shown: r.shown, shownAvail: r.shownAvail, combo: r.combo, oiWall: r.signals.oiWall.v, mismatch: r.signals.mismatch.v, strike: m.strike, exp: m.exp,
          model: { entry: m.entry, outcome: m.outcome, R: m.R, ret: m.retPct, maxMult: m.maxMult }, real: { entry: real.entry, outcome: real.outcome, R: real.R, ret: real.retPct, maxMult: real.maxMult, entryWaitMin: pr.waited },
          stock: L.stock ? L.stock.outcome : null });
      }
    }
    out.days.push(D);
    log(`  real-price day ${day}: ${D.withBars} stocks with bars, ${D.confirmed} confirmed, ${D.compared} compared`);
  }
  const rs = out.rows;
  const both = rs.filter((x) => isNum(x.model.ret) && isNum(x.real.ret));
  out.summary = {
    n: rs.length, sameOutcome: rs.filter((x) => x.model.outcome === x.real.outcome).length,
    modelSuccess: rs.filter((x) => x.model.outcome === 'success').length, realSuccess: rs.filter((x) => x.real.outcome === 'success').length,
    meanModelMinusRealPp: both.length ? Math.round((both.reduce((a, x) => a + (x.model.ret - x.real.ret), 0) / both.length) * 100) / 100 : null,
    meanRealR: both.length ? Math.round((both.reduce((a, x) => a + x.real.R, 0) / both.length) * 1000) / 1000 : null,
    meanModelEntryVsRealPct: both.length ? Math.round((both.reduce((a, x) => a + (x.model.entry / x.real.entry - 1) * 100, 0) / both.length) * 100) / 100 : null,
    effectiveSample: `${new Set(rs.map((x) => x.day)).size} day(s) — trades on one day are not independent`,
  };
  return out;
}

if (require.main === module) {
  try { main(); } catch (e) { console.error(e); process.exit(1); }
}
module.exports = { addMonths, foldsFor, noOverlap, timeBucket, scoreBucket, verdictOf, PF_GATE };
