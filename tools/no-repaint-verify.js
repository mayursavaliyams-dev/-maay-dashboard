#!/usr/bin/env node
'use strict';
/**
 * tools/no-repaint-verify.js — the owner's NO-REPAINT VERIFICATION PROTOCOL, Phase 2 (VERIFY),
 * run against the primary scanner (ema-scanner/: EMA 9/21 on CLOSE, 5-min main, 15-min
 * confirmation). Specification: docs/198-NO-REPAINT-PROTOCOL.md. Results: docs/199.
 *
 *   node tools/no-repaint-verify.js                       full run (≈ 10-20 min), writes the evidence JSON
 *   node tools/no-repaint-verify.js --out <file.json>     evidence to another file
 *   node tools/no-repaint-verify.js --quick               fixtures only (what test/no-repaint.test.js runs)
 *
 * WHAT IT DRIVES — the scanner's OWN code, never a re-implementation:
 *   ema-scanner/candles.js     CandleBuilder (upsert1m / onTick / build / closedBars), aggregate
 *   ema-scanner/indicators.js  computeAll / ema / atr / vwap / supertrend
 *   ema-scanner/signals.js     crossAt / evaluate / trendContext / dailyContext / SignalEngine
 *   ema-scanner/index.js       the LIVE mount (tick → quotes → bar close → exact re-read → card →
 *                              ledger; warm-up; catch-up after a restart; last-session replay;
 *                              board) with a fake broker built from recorded Dhan 1-min bars
 *   server.js _emaSeries       the chart API's EMA (/api/chart/candles), lifted verbatim from the
 *                              file text (server.js cannot be required: it starts the bot)
 *   candlestick-patterns.js    the chart API's aggregator
 *   ta.js, ema-x-engine.js     the other EMA implementations in the repo (EMA cross-module check)
 *
 * WHAT IT READS (read-only): bt-data/stock-1min/<SYM>.json.gz (reference Dhan 1-min bars),
 * data/ema-scanner/ (the live ledger cards-<day>.jsonl, reports, the warm cache and the tail bars) and
 * data/stock-options/<day>.jsonl (the bot's own chain-sweep records: the REAL ATM IV a mount day had).
 *
 * IV + OI (fix round 2, docs/199 X10): the scanner now takes ATM IV and the ATM CE/PE OI change over
 * 15 min as inputs, read as known at the bar close (ema-scanner/ivoi.js). Every path here feeds them:
 * the pure paths get a synthetic observation set (poisoned / truncated with the bars), the mount
 * simulations get a fake host (IV records + OI in the leg quotes) — real archived IV where the day has it.
 * It writes only its evidence file and temp directories under os.tmpdir(). No broker call, no
 * order code, no change to data/.
 *
 * A reference implementation appears in exactly one place: refEma / refAtr / refVwap / refSupertrend
 * below are the textbook definitions the scanner's indicators are VALIDATED against (§35). They
 * never stand in for the scanner.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');
const CFGMOD = require(path.join(ROOT, 'ema-scanner', 'config.js'));
const C = require(path.join(ROOT, 'ema-scanner', 'candles.js'));
const I = require(path.join(ROOT, 'ema-scanner', 'indicators.js'));
const S = require(path.join(ROOT, 'ema-scanner', 'signals.js'));
const mountScanner = require(path.join(ROOT, 'ema-scanner', 'index.js'));
const IVOI = require(path.join(ROOT, 'ema-scanner', 'ivoi.js'));
const SO_DIR = path.join(ROOT, 'data', 'stock-options');
const TA = require(path.join(ROOT, 'ta.js'));
const X = require(path.join(ROOT, 'ema-x-engine.js'));
const CP = require(path.join(ROOT, 'candlestick-patterns.js'));
const charges = require(path.join(ROOT, 'charges.js')).roundTripCharges;

const RAW = JSON.parse(fs.readFileSync(CFGMOD.DEFAULT_FILE, 'utf8'));
const cfg = CFGMOD.validate(RAW);                       // the production config, unchanged
const variant = (fn) => { const r = JSON.parse(JSON.stringify(RAW)); fn(r); return CFGMOD.validate(r); };
/* Mount simulations: option-premium charts off (they need option contracts the reference does not
   have) — that section never feeds the stock cross cards. Everything else is the shipped config. */
const cfgSim = variant((r) => { r.optionChart.enabled = false; });

const MIN = 60e3;
const LAG = cfg.candles.finalizeLagSec * 1000;
const REF_DIR = path.join(ROOT, 'bt-data', 'stock-1min');
const LIVE_DIR = path.join(ROOT, 'data', 'ema-scanner');
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const at = (day, hhmm, sec = 0) => Date.parse(`${day}T${hhmm}:00+05:30`) + sec * 1000;
const hm = (ms) => new Date(ms + 19800e3).toISOString().slice(11, 16);
const hms = (ms) => new Date(ms + 19800e3).toISOString().slice(11, 19);
const iso = (ms) => new Date(ms + 19800e3).toISOString().slice(0, 16) + '+05:30';
const dayOf = (ms) => C.istParts(ms, cfg).day;
const minOf = (ms) => C.istParts(ms, cfg).minOfDay;
const plusDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
const round2 = (x) => Math.round(x * 100) / 100;
const PLAN = C.warmupPlan(cfg, 'equity');
const WARM_DAYS = PLAN.intradayCalendarDays;           // what warmOne() asks for (15 calendar days)

/* ───────────────────────────── failures (§44 shape) ───────────────────────────── */
const FAIL = [];
function fail(o) { FAIL.push({ severity: 'HIGH', ...o }); }
const NOT_TESTABLE = [];

/* ───────────────────────────── generic comparison ───────────────────────────── */
/* Deep diff. Numbers: equal within relTol (relative, floor 1e-12 absolute). Everything else exact.
   Returns [{ path, a, b }]. */
function diff(a, b, relTol = 1e-9, p = '', out = []) {
  if (out.length > 40) return out;
  if (isNum(a) && isNum(b)) {
    if (a !== b && Math.abs(a - b) > Math.max(1e-12, relTol * Math.max(Math.abs(a), Math.abs(b)))) out.push({ path: p, a, b });
    return out;
  }
  if (a === b) return out;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') { out.push({ path: p, a, b }); return out; }
  if (Array.isArray(a) !== Array.isArray(b)) { out.push({ path: p, a: 'array?', b: 'array?' }); return out; }
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) diff(a[k], b[k], relTol, p ? `${p}.${k}` : k, out);
  return out;
}

/* signal-level = anything a decision reads (cross, score, side, gates' pass, state, OHLCV of the
   decision bar, 15m candle, daily) and any float off by more than 1e-6 relative.
   bookkeeping = the closed-bar COUNT (nBars, t15.nBars, the warm gate's "N closed bars" note) and
   floats within 1e-6 — these move with how much history the builder holds, not with prices. */
function classifyDiff(d) {
  const isBook = (x) => /(^|\.)nBars$|^eval\.notes/.test(x.path);
  const rel = (x) => Math.abs(x.a - x.b) / Math.max(Math.abs(x.a), Math.abs(x.b));
  const floats = d.filter((x) => !isBook(x) && isNum(x.a) && isNum(x.b));
  const discrete = d.filter((x) => !isBook(x) && !(isNum(x.a) && isNum(x.b)));
  const bigFloats = floats.filter((x) => rel(x) > 1e-6);
  return { discrete, floats, bigFloats, signal: [...discrete, ...bigFloats], book: [...d.filter(isBook), ...floats.filter((x) => rel(x) <= 1e-6)] };
}

/* ───────────────────────────── reference data ───────────────────────────── */
const _ref = new Map();
function refBars(sym, keep = true) {
  if (_ref.has(sym)) return _ref.get(sym);
  const f = path.join(REF_DIR, `${sym}.json.gz`);
  const j = JSON.parse(zlib.gunzipSync(fs.readFileSync(f)));
  if (keep) _ref.set(sym, j.bars);
  return j.bars;
}
const toRow = (b) => ({ ts: b.ts, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume });
function rowsBetween(sym, from, to) { return refBars(sym).filter((b) => b.day >= from && b.day <= to).map(toRow); }
function dailyOf(bars) {
  const m = new Map();
  for (const b of bars) {
    let d = m.get(b.day);
    if (!d) { d = { day: b.day, open: b.open, high: b.high, low: b.low, close: b.close, n: 0 }; m.set(b.day, d); }
    d.high = Math.max(d.high, b.high); d.low = Math.min(d.low, b.low); d.close = b.close; d.n++;
  }
  return [...m.values()];
}
const refSymbols = () => fs.readdirSync(REF_DIR).filter((f) => f.endsWith('.json.gz')).map((f) => f.replace('.json.gz', '')).sort();

/* the ≥20 liquid F&O symbols every multi-symbol test uses */
const TEST_SYMS = ['RELIANCE', 'HDFCBANK', 'ICICIBANK', 'INFY', 'TCS', 'SBIN', 'AXISBANK', 'KOTAKBANK', 'LT', 'ITC', 'BHARTIARTL',
  'HINDUNILVR', 'BAJFINANCE', 'MARUTI', 'SUNPHARMA', 'TATASTEEL', 'M&M', 'TITAN', 'NTPC', 'POWERGRID', 'ONGC', 'COALINDIA', 'HCLTECH', 'WIPRO'];

/* ───────────────────────────── session selection (§36) ─────────────────────────────
   No NIFTY 1-min series is in the reference, so "market behaviour" is the equal-weight average of
   the 100 reference stocks (a breadth proxy, said so in the report). */
function classifySessions() {
  const per = new Map();       // day → [{gap, ret, range, n}]
  const syms = refSymbols();
  let first = null;
  for (const s of syms) {
    const d = dailyOf(refBars(s, false));
    for (let i = 1; i < d.length; i++) {
      const x = d[i], prev = d[i - 1];
      if (!first || x.day < first) first = x.day;
      if (!per.has(x.day)) per.set(x.day, []);
      per.get(x.day).push({ gap: x.open / prev.close - 1, ret: x.close / x.open - 1, range: (x.high - x.low) / x.open, n: x.n });
    }
  }
  const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
  const median = (a) => { const b = [...a].sort((p, q) => p - q); return b[Math.floor(b.length / 2)]; };
  const days = [...per.entries()].map(([day, a]) => ({ day, nSym: a.length, gap: mean(a.map((x) => x.gap)), ret: mean(a.map((x) => x.ret)),
    range: mean(a.map((x) => x.range)), absRet: mean(a.map((x) => Math.abs(x.ret))), medBars: median(a.map((x) => x.n)) }))
    .filter((d) => d.nSym >= 90 && d.medBars >= 340 && d.day >= plusDays(first, WARM_DAYS + 10))
    .sort((a, b) => (a.day < b.day ? -1 : 1));
  const used = new Set();
  const pickBy = (label, score) => {
    const c = days.filter((d) => !used.has(d.day)).sort((a, b) => score(b) - score(a))[0];
    used.add(c.day);
    return { label, ...c };
  };
  const medRange = median(days.map((d) => d.range));
  const out = [
    pickBy('gap / abnormal open', (d) => Math.abs(d.gap)),
    pickBy('high volatility', (d) => d.range),
    pickBy('trend up', (d) => d.ret),
    pickBy('trend down', (d) => -d.ret),
    pickBy('sideways', (d) => (d.range <= medRange ? -d.absRet - d.range : -Infinity)),
  ];
  return { sessions: out, eligibleDays: days.length, medianRange: medRange, from: days[0].day, to: days[days.length - 1].day };
}

/* ───────────────────────────── scanner snapshot at time T ─────────────────────────────
   Exactly what the live loop computes at a bar close (index.js onBarClose): the CLOSED bars of the
   timeframe, computeAll on them, the 15-min context closed by the bar's end, the daily context of
   sessions before today, and evaluate() on the last bar. Plus the score of BOTH sides on every bar,
   so a look-ahead in a score input shows even on bars that are not crosses. */
function snapshot(builder, sym, tf, T, daily, day, ivsrc = null) {
  const bars = builder.build(tf, T);
  if (bars.length < 2) return { nBars: bars.length };
  const i = bars.length - 1, last = bars[i];
  const ind = I.computeAll(bars, cfg);
  const b15 = builder.build(cfg.timeframes.trendMin, T);
  const t15 = S.trendContext(b15, C.barEnd(last), cfg);
  /* fix round 2: the IV + OI inputs as of the bar's close (from an observation set that may be poisoned / truncated after T) */
  const ivoi = ivsrc ? IVOI.snapshot(ivsrc, C.barEnd(last), cfg, day) : null;
  const ctx = { banned: false, eventToday: false, news: null, orb: C.orb(builder.bars1m(), day, cfg), ivoi };
  const r = S.evaluate({ symbol: sym, kind: 'equity', tf, bars, ind, t15, daily, nowMs: T, state: { lastSignal: null, todayCount: 0 }, ctx }, cfg);
  const s = ind.series;
  const x = { close: last.c, rsi: s.rsi[i], adx: s.adx[i], plusDI: s.plusDI[i], minusDI: s.minusDI[i], stDir: s.stDir[i], vwap: s.vwap[i],
    relVol: s.relVol[i], chop: s.chop[i], t15: t15 ? { close: t15.last.close, emaFast: t15.last.emaFast, emaSlow: t15.last.emaSlow, emaTrend: t15.last.emaTrend } : null, daily };
  const side = (d) => { const z = S.scoreSetup(d, x, cfg); return [z.score, z.coveragePct, z.components.map((c) => c.pass)]; };
  return {
    barT: last.t, barEnd: C.barEnd(last), ohlcvn: [last.o, last.h, last.l, last.c, last.v, last.n], nBars: bars.length,
    series: { emaFast: s.emaFast[i], emaSlow: s.emaSlow[i], emaTrend: s.emaTrend[i], atr: s.atr[i], vwap: s.vwap[i], rsi: s.rsi[i],
      adx: s.adx[i], plusDI: s.plusDI[i], minusDI: s.minusDI[i], stLine: s.stLine[i], stDir: s.stDir[i], chop: s.chop[i], relVol: s.relVol[i], volAvgPrev: s.volAvgPrev[i],
      emaFastPrev: s.emaFast[i - 1], emaSlowPrev: s.emaSlow[i - 1] },
    warm: ind.warm,
    cross: S.crossAt(s.emaFast, s.emaSlow, i),
    t15: t15 ? { t: t15.last.t, nBars: t15.bars, close: t15.last.close, emaFast: t15.last.emaFast, emaSlow: t15.last.emaSlow, emaTrend: t15.last.emaTrend } : null,
    daily,
    ivoi,
    scoreUp: side('UP'), scoreDown: side('DOWN'),
    eval: r ? { cross: r.card.cross, state: r.card.state, score: r.card.score, coverage: r.card.coveragePct, blockedBy: r.card.blockedBy,
      gates: r.card.gates.map((g) => [g.id, g.pass, g.blocks]), comps: r.card.components.map((c) => [c.key, c.has, c.pass, c.points]),
      verdict: [r.verdict.status, r.verdict.score, r.verdict.abstainReason], notes: r.card.gates.map((g) => g.note) } : null,
  };
}
const builderOf = (sym, rows) => { const b = new C.CandleBuilder(cfg, sym); b.upsert1m(rows); return b; };
/* the bar ends (3/5/15) of one session, as the live loop sees them: every 3-minute boundary,
   with the timeframes that close there (index.js closedTfs) */
function closesOf(day, lastMin = cfg._derived.equityEndMin) {
  const out = [];
  for (let m = cfg._derived.openMin + 3; m <= lastMin; m++) {
    const tfs = cfg.timeframes.signalMin.filter((tf) => (m - cfg._derived.openMin) % tf === 0);
    if (tfs.length) out.push({ end: at(day, `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`), tfs });
  }
  return out;
}

/* ═════════════════════════════ §34 CANDLE VALIDATION ═════════════════════════════ */
function candleValidation(sessions) {
  const out = {};
  /* (a) the live scanner's candle SOURCE for past days (its warm cache: Upstox 1-min cut at 15:15,
         or Dhan) vs the Dhan reference, minute by minute */
  {
    const tickTol = 0.05 + 1e-9;
    const rows = [];
    let common = 0, ohlcOk = 0, volOk = 0, volJudged = 0, onlyLive = 0, onlyRef = 0;
    const worst = [];
    let cacheV2 = 0, cacheOld = 0;
    for (const sym of refSymbols()) {
      const f = path.join(LIVE_DIR, 'warm', `${sym.replace(/[^A-Za-z0-9_-]/g, '_')}.1m.json`);
      if (!fs.existsSync(f)) continue;
      const w = JSON.parse(fs.readFileSync(f, 'utf8'));
      /* fix round 1: the scanner reads only v2 caches written from ONE vendor (Dhan); an older
         file (v1, Upstox past days) is never loaded again — it is historical evidence */
      if (w.v === 2 && w.vendor === 'dhan') cacheV2++; else cacheOld++;
      const ref = refBars(sym, false);
      const lastRef = ref[ref.length - 1].day;
      const live = (w.rows || []).filter((r) => dayOf(r[0]) <= lastRef);
      if (!live.length) continue;
      const firstDay = dayOf(live[0][0]);
      const R = new Map(ref.filter((b) => b.day >= firstDay).map((b) => [b.ts, b]));
      const L = new Map(live.map((r) => [r[0], r]));
      let c = 0, ok = 0, vok = 0, vj = 0;
      for (const [ts, r] of L) {
        const b = R.get(ts);
        if (!b) { onlyLive++; continue; }
        c++;
        const good = Math.abs(r[1] - b.open) <= tickTol && Math.abs(r[2] - b.high) <= tickTol && Math.abs(r[3] - b.low) <= tickTol && Math.abs(r[4] - b.close) <= tickTol;
        if (good) ok++; else if (worst.length < 12) worst.push({ sym, t: iso(ts), live: r.slice(1, 5), ref: [b.open, b.high, b.low, b.close] });
        if (isNum(r[5]) && isNum(b.volume)) { vj++; if (b.volume === 0 ? r[5] === 0 : Math.abs(r[5] - b.volume) / b.volume <= 0.02) vok++; }
      }
      for (const ts of R.keys()) if (!L.has(ts) && minOf(ts) < cfg._derived.equityEndMin) onlyRef++;
      common += c; ohlcOk += ok; volOk += vok; volJudged += vj;
      rows.push({ sym, days: `${firstDay}..${lastRef}`, common: c, ohlcPct: c ? +(100 * ok / c).toFixed(3) : null, volPct: vj ? +(100 * vok / vj).toFixed(3) : null });
    }
    const ohlcPct = common ? 100 * ohlcOk / common : null, volPct = volJudged ? 100 * volOk / volJudged : null;
    const symsBelow = rows.filter((r) => r.ohlcPct !== null && (r.ohlcPct < 99 || r.volPct < 99));
    out.liveSourceVsReference = { cacheFilesCurrentFormat: cacheV2, cacheFilesPreFix: cacheOld, configPriorDaysSource: cfg.history.priorDaysSource, symbols: rows.length, commonMinutes: common, ohlcWithinTickPct: ohlcPct, volumeWithin2PctPct: volPct, minutesOnlyInLive: onlyLive, minutesOnlyInReference: onlyRef,
      symbolsBelow99: symsBelow.length, worstSymbols: rows.sort((a, b) => (a.volPct ?? 101) - (b.volPct ?? 101)).slice(0, 8), examples: worst };
    if (!(ohlcPct >= 99) || !(volPct >= 99)) {
      fail({ id: 'C1', scope: cacheV2 ? 'current' : 'historical', protocol: '§34', module: 'ema-scanner/index.js rangeRows() + upstox-history.js (warm-up source for past days)',
        symbol: `${symsBelow.length} of ${rows.length} symbols`, timestamp: 'past days in data/ema-scanner/warm (2026-09-24..10-07)',
        expected: 'OHLC within one tick on ≥ 99% of minutes AND volume within 2% (vs Dhan reference)', actual: `OHLC ${ohlcPct && ohlcPct.toFixed(2)}%, volume ${volPct && volPct.toFixed(2)}%`,
        cause: 'the past days the scanner warms on come from Upstox (history.priorDaysSource = "upstox"), a second vendor whose 1-min OHLC/volume are not Dhan\'s; the live day comes from Dhan — one EMA series is stitched from two vendors',
        severity: 'HIGH', fix: 'warm on the SAME vendor the day is decided on (priorDaysSource "dhan"), or prove vendor parity per minute (verify-sources) and refuse a symbol whose parity fails' });
    }
  }
  /* (b) the equity 15:15-15:29 "tail" minutes the live scanner adds to its history from 10-s quotes */
  {
    let files = 0, mins = 0, syms = new Set();
    const tdir = path.join(LIVE_DIR, 'tail');
    if (fs.existsSync(tdir)) for (const f of fs.readdirSync(tdir)) {
      const j = JSON.parse(fs.readFileSync(path.join(tdir, f), 'utf8'));
      files++;
      for (const [s, rows] of Object.entries(j.symbols || {})) { syms.add(s); mins += rows.length; }
    }
    out.tailMinutes = { days: files, symbols: syms.size, minutes: mins,
      note: 'quote-SAMPLED minutes (15:15-15:29) that the live scanner appends to its warm-up history; Dhan (the reference and every replay/backtest) has none of them' };
    const idxSrc = fs.readFileSync(path.join(ROOT, 'ema-scanner', 'index.js'), 'utf8');
    out.tailMinutes.loadedIntoEmaHistory = idxSrc.includes('function loadTails') || idxSrc.includes('loadTails(');
    if (mins > 0) fail({ id: 'C2', scope: out.tailMinutes.loadedIntoEmaHistory ? 'current' : 'historical', protocol: '§6 §21 §34', module: 'ema-scanner/index.js loadTails()/saveTail()', symbol: `${syms.size} symbols`, timestamp: `${files} days of tail files`,
      expected: 'live, replay and backtest compute EMAs on the same candles', actual: `${mins} sampled 15:15-15:29 minutes are in the live EMA history and in no replay/backtest series`,
      cause: 'the tail is built from 10-s quotes (sampled, volume from cumulative deltas) and folded into the next days\' EMA history', severity: 'MEDIUM',
      fix: 'either drop the tail from the indicator history (keep it for display only) or make the replay/backtest load the same tail files; never mix sampled and exchange candles in one EMA' });
  }
  /* (c) the scanner's own aggregate() vs an independent bucket build, 24 symbols × 5 sessions × 3/5/15 */
  {
    let slots = 0, bad = 0; const ex = [];
    for (const s of sessions) for (const sym of TEST_SYMS) {
      const rows = rowsBetween(sym, s.day, s.day);
      const { bars } = C.fromDhanRows(rows);
      for (const tf of [3, 5, 15]) {
        const mine = new Map();
        for (const r of rows) {
          const m = minOf(r.ts); if (m < cfg._derived.openMin || m >= cfg._derived.closeMin) continue;
          const slot = at(s.day, '09:15') + Math.floor((m - cfg._derived.openMin) / tf) * tf * MIN;
          const x = mine.get(slot);
          if (!x) mine.set(slot, { o: r.open, h: r.high, l: r.low, c: r.close, v: r.volume, n: 1 });
          else { x.h = Math.max(x.h, r.high); x.l = Math.min(x.l, r.low); x.c = r.close; x.v += r.volume; x.n++; }
        }
        const agg = C.aggregate(bars, tf, cfg);
        for (const b of agg) {
          slots++;
          const m = mine.get(b.t);
          if (!m || m.o !== b.o || m.h !== b.h || m.l !== b.l || m.c !== b.c || m.v !== b.v || m.n !== b.n) { bad++; if (ex.length < 5) ex.push({ sym, tf, t: iso(b.t), scanner: b, independent: m }); }
        }
        if (agg.length !== mine.size) { bad++; if (ex.length < 5) ex.push({ sym, tf, day: s.day, scannerSlots: agg.length, independentSlots: mine.size }); }
      }
    }
    out.aggregateVsIndependent = { slots, mismatches: bad, examples: ex };
    if (bad) fail({ id: 'C3', protocol: '§34', module: 'ema-scanner/candles.js aggregate()', symbol: 'see examples', timestamp: '', expected: 'identical 3/5/15 bars', actual: `${bad} mismatches`, cause: 'aggregation', severity: 'HIGH', fix: 'fix aggregate()' });
  }
  /* (d) the live decision candle vs the FINAL reference candle of the same slot, from the live ledger */
  {
    const refS = new Set(refSymbols());
    const stats = {}; const ex = []; const after = [];
    const days = fs.readdirSync(LIVE_DIR).filter((f) => /^cards-\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).map((f) => f.slice(6, 16)).sort();
    const bySym = new Map();
    for (const d of days) {
      for (const line of fs.readFileSync(path.join(LIVE_DIR, `cards-${d}.jsonl`), 'utf8').split('\n')) {
        if (!line) continue;
        let c; try { c = JSON.parse(line); } catch (_) { continue; }
        if (c._update) continue;
        if (!bySym.has(c.symbol)) bySym.set(c.symbol, []);
        bySym.get(c.symbol).push(c);
      }
    }
    for (const [sym, cards] of bySym) {
      const isEq = cards[0].kind === 'equity';
      if (isEq) for (const c of cards) if (minOf(c.barEnd) > cfg._derived.equityEndMin && /exact/.test(c.source)) after.push(c);
      if (!refS.has(sym)) continue;
      const ref = refBars(sym, false);
      const lastRef = ref[ref.length - 1].day;
      const memo = new Map();
      for (const c of cards) {
        if (c.day > lastRef) continue;
        const src = /catch-up/.test(c.source) ? 'catchUp' : /exact/.test(c.source) ? 'exact' : 'other';
        const st = (stats[src] = stats[src] || { cards: 0, noReferenceBar: 0, sameClose: 0, differentClose: 0 });
        st.cards++;
        const k = `${c.day}:${c.tf}`;
        if (!memo.has(k)) memo.set(k, new Map(C.aggregate(C.fromDhanRows(ref.filter((b) => b.day === c.day).map(toRow)).bars, c.tf, cfg).map((b) => [b.t, b])));
        const rb = memo.get(k).get(c.barT);
        if (!rb) { st.noReferenceBar++; continue; }
        if (Math.abs(rb.c - c.close) < 1e-9) st.sameClose++;
        else { st.differentClose++; if (ex.length < 400) ex.push({ sym, day: c.day, tf: c.tf, barT: hm(c.barT), barEnd: hm(c.barEnd), src, liveClose: c.close, finalClose: rb.c, cross: c.cross, state: c.state }); }
      }
    }
    const byTime = {};
    for (const e of ex) { const k = e.barT === '09:15' ? 'first bar (09:15)' : 'later bars'; byTime[k] = (byTime[k] || 0) + 1; }
    out.liveDecisionCandleVsFinal = { stats, differentCloseBySlot: byTime, examples: ex.slice(0, 25), cardsAfterEquityDataEnd: after.length,
      afterExamples: after.slice(0, 5).map((c) => ({ sym: c.symbol, day: c.day, tf: c.tf, barEnd: hm(c.barEnd), state: c.state, source: c.source })) };
    const nDiff = (stats.exact ? stats.exact.differentClose : 0);
    if (nDiff) fail({ id: 'C4', scope: 'historical', protocol: '§1-4 §8 §39', module: 'ema-scanner/index.js onBarClose() + candles.js CandleBuilder (REST re-read merged with quote-built minutes)',
      symbol: `${new Set(ex.filter((e) => e.src === 'exact').map((e) => e.sym)).size} symbols`, timestamp: ex.filter((e) => e.src === 'exact').slice(0, 3).map((e) => `${e.sym} ${e.day} ${e.tf}m ${e.barT}`).join('; '),
      expected: 'a card is decided on the FINAL candle (its close equals the exchange candle of that slot)', actual: `${nDiff} live 'dhan 1-min (exact)' cards were decided on a close that differs from the final Dhan candle of the same slot`,
      cause: 'the bar-close job runs finalizeLagSec (5 s) after the bar end; any minute Dhan has not yet served (or later revises — 09:15 most often) stays the quote-sampled minute, so the card is computed from a candle that later changes; there is no FINAL flag and no LATE_TICK/revision log',
      severity: 'CRITICAL', fix: 'decide only when the exact re-read CONTAINS every minute of the bar (n === tf, all src === "rest"); otherwise WAIT "CANDLE NOT FINAL" and retry; log every later revision of a decided bar (LATE_TICK) and re-evaluate as a NEW event, never silently' });
    if (after.length) fail({ id: 'C5', scope: 'historical', protocol: '§1 §3 §38', module: 'ema-scanner/index.js onBarClose() (equity after 15:15) + onResult() source label',
      symbol: `${new Set(after.map((c) => c.symbol)).size} symbols`, timestamp: after.slice(0, 3).map((c) => `${c.symbol} ${c.day} ${hm(c.barEnd)}`).join('; '),
      expected: 'no card from a candle the exchange source does not have; a card\'s source label tells the truth', actual: `${after.length} equity cards with bar end after 15:15 (Dhan equity intraday stops at 15:14) labelled "dhan 1-min (exact)"`,
      cause: 'after 15:15 the equity bars exist only as quote samples; the exact re-read adds nothing, and the sampled bar is evaluated and labelled exact', severity: 'MEDIUM',
      fix: 'refuse evaluation when the bar has no REST minute (WAIT "CANDLE NOT FINAL"); label source per bar from the minutes\' src' });
  }
  /* (e) the ledger of 2026-10-02 — an NSE holiday (config/market-holidays.json) */
  {
    const f = path.join(LIVE_DIR, 'cards-2026-10-02.jsonl');
    if (fs.existsSync(f)) {
      const L = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((c) => !c._update);
      const counts = {}; for (const c of L) counts[c.state] = (counts[c.state] || 0) + 1;
      out.holidayLedger = { day: '2026-10-02', holiday: true, cards: L.length, states: counts, sources: [...new Set(L.map((c) => c.source))] };
      if (L.length) fail({ id: 'C6', scope: 'historical', protocol: '§1 §38', module: 'ema-scanner/index.js tick()/onBarClose() (no REST bar → sampled bar evaluated)', symbol: `${new Set(L.map((c) => c.symbol)).size} symbols`,
        timestamp: '2026-10-02 (NSE holiday) ' + hm(L[0].barEnd) + '..' + hm(L[L.length - 1].barEnd),
        expected: 'no market → no candle → no signal (WAIT "STALE DATA")', actual: `${L.length} cards (${JSON.stringify(counts)}) all labelled "dhan 1-min (exact)"`,
        cause: 'the exact re-read returned no minute for the day, so the bars were built only from repeated stale quotes and evaluated; the holiday guard was added the same day (isHol_), but the underlying rule — "evaluate whatever bars exist" — is unchanged',
        severity: 'HIGH', fix: 'an exact re-read that returns no minute for the bar must block evaluation (WAIT "STALE DATA"/"CANDLE NOT FINAL"), independent of the calendar' });
    }
  }
  return out;
}

/* ═════════════════════════════ §6 §35 EMA / INDICATOR VALIDATION ═════════════════════════════ */
/* textbook references (validation only) */
function refEma(closes, n) {             // α = 2/(n+1), seed = SMA of the first n closes (the documented seed, §5)
  const out = new Array(closes.length).fill(null); const a = 2 / (n + 1); let e = null, s = 0;
  for (let i = 0; i < closes.length; i++) { if (e === null) { s += closes[i]; if (i === n - 1) { e = s / n; out[i] = e; } continue; } e = a * closes[i] + (1 - a) * e; out[i] = e; }
  return out;
}
function refAtr(bars, n) {
  const tr = bars.map((b, i) => (i === 0 ? b.h - b.l : Math.max(b.h - b.l, Math.abs(b.h - bars[i - 1].c), Math.abs(b.l - bars[i - 1].c))));
  const out = new Array(bars.length).fill(null); let r = null, s = 0;
  for (let i = 0; i < tr.length; i++) { if (r === null) { s += tr[i]; if (i === n - 1) { r = s / n; out[i] = r; } continue; } r = (r * (n - 1) + tr[i]) / n; out[i] = r; }
  return out;
}
function refVwap(bars) {
  const out = []; let d = null, pv = 0, v = 0;
  for (const b of bars) { if (b.day !== d) { d = b.day; pv = 0; v = 0; } pv += ((b.h + b.l + b.c) / 3) * b.v; v += b.v; out.push(v > 0 ? pv / v : null); }
  return out;
}
function refSupertrend(bars, n, f) {
  const a = refAtr(bars, n); const line = []; let fu = null, fl = null, st = null, dir = null;
  for (let i = 0; i < bars.length; i++) {
    if (a[i] === null) { line.push(null); continue; }
    const mid = (bars[i].h + bars[i].l) / 2, bu = mid + f * a[i], bl = mid - f * a[i], pc = i ? bars[i - 1].c : null;
    const nu = fu === null || bu < fu || pc > fu ? bu : fu;
    const nl = fl === null || bl > fl || pc < fl ? bl : fl;
    if (st === null) dir = 1; else if (st === fu) dir = bars[i].c > nu ? -1 : 1; else dir = bars[i].c < nl ? 1 : -1;
    st = dir === -1 ? nl : nu; fu = nu; fl = nl; line.push(st);
  }
  return line;
}
function serverFunction(name) {
  const src = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  const start = src.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`server.js: function ${name} not found`);
  let depth = 0, end = -1;
  for (let i = src.indexOf('{', start); i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}' && --depth === 0) { end = i + 1; break; } }
  return new Function(`'use strict'; ${src.slice(start, end)}; return ${name};`)();   // eslint-disable-line no-new-func
}
function chartDaysParam(tf) {           // mirrors /api/chart/candles' default window (fix round 1: 15 calendar days for 3/5/15m)
  return Math.max(2, Math.min(20, Math.max(Math.ceil(250 * tf / 375) + 1, tf >= 3 && tf <= 15 ? 15 : 0)));
}
function emaValidation(sessions) {
  const out = { modules: {}, indicators: {}, crossModule: {}, chartApi: {} };
  const _emaSeries = serverFunction('_emaSeries');
  const SYMS10 = TEST_SYMS.slice(0, 10);
  const tfs = [3, 5, 15];
  const pct = (a, b, p) => (isNum(a) && isNum(b) ? (100 * Math.abs(a - b)) / p : null);
  /* (a) scanner indicators vs textbook references, every bar after warm-up */
  const ind = { emaFast: [0, 0], emaSlow: [0, 0], atr: [0, 0], vwap: [0, 0], stLine: [0, 0] };   // [max %, bars]
  let indCrossMismatch = 0;
  /* (b) cross-module on IDENTICAL closes; (c) chart API on its own window */
  const mods = { 'ta.js ema (sma seed)': [0, 0, 0], 'ema-x-engine emaSeries': [0, 0, 0], 'indicators.ema seed=first': [0, 0, 0], 'server.js _emaSeries (chart API)': [0, 0, 0] };
  const chart = { bars: 0, over005: 0, maxPct: 0, crossMismatch: 0, crossesScanner: 0, crossesChart: 0, examples: [] };
  for (const s of sessions) for (const sym of SYMS10) {
    const rows = rowsBetween(sym, plusDays(s.day, -WARM_DAYS), s.day);
    const b = builderOf(sym, rows);
    for (const tf of tfs) {
      const bars = b.build(tf, at(s.day, '23:00'));
      const closes = bars.map((x) => x.c);
      const A = I.computeAll(bars, cfg).series;
      const rE9 = refEma(closes, 9), rE21 = refEma(closes, 21), rA = refAtr(bars, cfg.indicators.atrPeriod), rV = refVwap(bars), rS = refSupertrend(bars, cfg.indicators.supertrendAtrPeriod, cfg.indicators.supertrendFactor);
      for (let i = cfg.warmup.minBars - 1; i < bars.length; i++) {
        const p = bars[i].c;
        const upd = (k, a, r) => { const d = pct(a, r, p); if (d !== null) { ind[k][0] = Math.max(ind[k][0], d); ind[k][1]++; } };
        upd('emaFast', A.emaFast[i], rE9[i]); upd('emaSlow', A.emaSlow[i], rE21[i]); upd('atr', A.atr[i], rA[i]); upd('vwap', A.vwap[i], rV[i]); upd('stLine', A.stLine[i], rS[i]);
        const c1 = S.crossAt(A.emaFast, A.emaSlow, i), c2 = S.crossAt(rE9, rE21, i);
        if (c1 !== c2) indCrossMismatch++;
      }
      /* cross-module, same closes */
      const series = {
        'ta.js ema (sma seed)': [TA.ema(closes, 9), TA.ema(closes, 21)],
        'ema-x-engine emaSeries': [X.emaSeries(closes, 9), X.emaSeries(closes, 21)],
        'indicators.ema seed=first': [I.ema(closes, 9, 'first'), I.ema(closes, 21, 'first')],
        'server.js _emaSeries (chart API)': [_emaSeries(closes.map((c) => +c.toFixed(2)), 9), _emaSeries(closes.map((c) => +c.toFixed(2)), 21)],
      };
      for (const [k, [f, sl]] of Object.entries(series)) {
        for (let i = cfg.warmup.minBars - 1; i < bars.length; i++) {
          const d = Math.max(pct(f[i], A.emaFast[i], bars[i].c) || 0, pct(sl[i], A.emaSlow[i], bars[i].c) || 0);
          mods[k][0] = Math.max(mods[k][0], d); mods[k][1]++;
          if (S.crossAt(f, sl, i) !== S.crossAt(A.emaFast, A.emaSlow, i)) mods[k][2]++;
        }
      }
      /* (c) the chart API as deployed: its own window (days param), its own aggregator, its own EMA,
             compared bar by bar with the scanner's series on the session day */
      const days = chartDaysParam(tf);
      const crow = rowsBetween(sym, plusDays(s.day, -days), s.day);
      const oneMin = { timestamp: crow.map((r) => Math.round(r.ts / 1000)), open: crow.map((r) => r.open), high: crow.map((r) => r.high), low: crow.map((r) => r.low), close: crow.map((r) => r.close), volume: crow.map((r) => r.volume) };
      const cb = CP.aggregate(oneMin, tf);
      const cc = cb.map((x) => +x.c.toFixed(2));
      const ce9 = _emaSeries(cc, 9), ce21 = _emaSeries(cc, 21);
      const scanIdx = new Map(bars.map((x, i) => [x.t, i]));
      for (let j = 0; j < cb.length; j++) {
        const slot = at(dayOf(cb[j].t * 1000), '09:15') + Math.floor((minOf(cb[j].t * 1000) - cfg._derived.openMin) / tf) * tf * MIN;
        if (dayOf(slot) !== s.day) continue;
        const i = scanIdx.get(slot);
        if (i === undefined || !isNum(ce9[j]) || !isNum(ce21[j])) continue;
        chart.bars++;
        const d = Math.max(pct(ce9[j], A.emaFast[i], bars[i].c), pct(ce21[j], A.emaSlow[i], bars[i].c));
        chart.maxPct = Math.max(chart.maxPct, d);
        if (d > 0.05) chart.over005++;
        const xs = S.crossAt(A.emaFast, A.emaSlow, i);
        const xc = j > 0 ? S.crossAt(ce9, ce21, j) : null;
        if (xs) chart.crossesScanner++;
        if (xc) chart.crossesChart++;
        if (xs !== xc) { chart.crossMismatch++; if (chart.examples.length < 12) chart.examples.push({ sym, tf, day: s.day, bar: hm(slot), scanner: xs, chart: xc, scanEma: [round2(A.emaFast[i]), round2(A.emaSlow[i])], chartEma: [ce9[j], ce21[j]], chartWindowDays: days, chartBarIndex: j }); }
      }
    }
  }
  out.indicators = Object.fromEntries(Object.entries(ind).map(([k, [m, n]]) => [k, { maxDiffPctOfPrice: m, bars: n, pass: m <= 0.05 }]));
  out.indicators.crossCandleMismatchVsTextbook = indCrossMismatch;
  out.crossModule = Object.fromEntries(Object.entries(mods).map(([k, [m, n, x]]) => [k, { maxDiffPctOfPrice: m, bars: n, crossMismatchAfterWarmup: x }]));
  out.chartApi = { ...chart, note: 'chart window = /api/chart/candles default days (fix round 1: 15 calendar days for 3/5/15m); seed = SMA of the first N (as the scanner); bars stamped by first minute; values not rounded' };
  out.seeds = {
    'ema-scanner (live, replay, catch-up, backtest tools)': 'SMA of first N (config indicators.emaSeed = "sma"), series starts at the oldest bar held (warm-up 15 calendar days; 3m capped at 400 archived bars)',
    'server.js _emaSeries → /api/chart/candles → chart-any.html (click-to-chart target)': 'fix round 1: SMA of first N (same arithmetic as indicators.ema sma), window 15 calendar days for 3/5/15m, not rounded',
    'ema-x-engine (EMA cross alert system)': 'SMA of first N; signals allowed after 5 × slow = 105 bars (not 200)',
    'ta.js (ema-cross.js)': 'SMA of first N (default)',
  };
  for (const [k, v] of Object.entries(out.indicators)) if (v && v.pass === false) fail({ id: 'E1-' + k, protocol: '§35', module: 'ema-scanner/indicators.js', symbol: '10 symbols', timestamp: '', expected: '≤ 0.05% of price vs reference', actual: `${v.maxDiffPctOfPrice.toFixed(4)}%`, cause: 'definition differs', severity: 'HIGH', fix: 'align definition' });
  if (indCrossMismatch) fail({ id: 'E1-cross', protocol: '§35', module: 'ema-scanner/indicators.js', symbol: '', timestamp: '', expected: 'every cross on the same candle', actual: `${indCrossMismatch}`, cause: '', severity: 'HIGH', fix: '' });
  if (chart.over005 || chart.crossMismatch) fail({ id: 'E2', protocol: '§6 §30 §35', module: 'server.js _emaSeries + /api/chart/candles (rendered by public/chart-any.html, the scanner\'s click-to-chart target via public/js/links.js LK.chart)',
    symbol: `${new Set(chart.examples.map((e) => e.sym)).size}+ symbols`, timestamp: chart.examples.slice(0, 3).map((e) => `${e.sym} ${e.day} ${e.tf}m ${e.bar}`).join('; '),
    expected: 'ONE seed method; chart EMA9/21 within 0.05% of the scanner\'s and every cross on the same candle', actual: `${chart.over005} of ${chart.bars} chart bars differ by > 0.05% (max ${chart.maxPct.toFixed(3)}%); ${chart.crossMismatch} crosses on a different candle (scanner ${chart.crossesScanner}, chart ${chart.crossesChart})`,
    cause: 'a second EMA implementation: seeded with the FIRST close of a short window (5 calendar days on 5m, 3 on 3m) and every value ROUNDED to 2 dp; the level stays within 0.05% but near-ties of the two lines land on a different candle, and the link from the scanner (LK.chart(sym)) carries no timeframe and no cross time', severity: 'MEDIUM',
    fix: 'make /api/chart/candles use ema-scanner/indicators.ema with the config seed over the same warm-up window (or serve the scanner\'s own series), and deep-link to the stored cross candle (tf + barEnd)' });
  return out;
}

/* ═════════════════════════════ §27 §28 POISON + TRUNCATION ═════════════════════════════ */
function lookAhead(sessions, { syms = TEST_SYMS, every = 1 } = {}) {
  /* signal-level = anything a decision reads (cross, score, side, gates' pass, state, OHLCV of the
     decision bar, 15m candle, daily) and any float off by more than 1e-6 relative.
     bookkeeping = the closed-bar COUNT (nBars, t15.nBars, the warm gate's "N closed bars" note) and
     floats within 1e-6 — these move with how much history the builder holds, not with prices. */
  const res = { evaluations: 0, poisonFail: 0, truncFail: 0, crossesSeen: 0, cardsSeen: 0, examples: [], bookkeepingOnly: 0, maxFloatRel: 0, bookkeepingExamples: [] };
  const classify = (d) => { const c = classifyDiff(d); return { discrete: c.discrete, bigFloats: c.bigFloats, floats: c.floats, notes: c.book }; };
  for (const s of sessions) for (const sym of syms) {
    const from = plusDays(s.day, -WARM_DAYS);
    const all = rowsBetween(sym, from, plusDays(s.day, 4));            // includes the NEXT sessions (future)
    const dailyAll = dailyOf(refBars(sym));
    const dailyCtx = (rows) => S.dailyContext(rows, s.day, cfg);
    const full = builderOf(sym, all);
    const daily = dailyCtx(dailyAll);
    const grid = closesOf(s.day, cfg._derived.closeMin);
    const ivAll = synthSrc(sym, s.day);
    for (let g = 0; g < grid.length; g += every) {
      const { end, tfs } = grid[g];
      const T = end + LAG + 1000;
      const known = all.filter((r) => r.ts + MIN <= T);
      const poison = all.map((r, k) => (r.ts + MIN <= T ? r : (() => { const f = k % 2 ? 1.37 : 0.61; return { ts: r.ts, open: round2(r.open * f), high: round2(r.high * f * 1.01), low: round2(r.low * f * 0.99), close: round2(r.close * (k % 3 ? f : 1 / f)), volume: r.volume * 40 + 7 }; })()));
      /* extra future minutes that never existed (a phantom revision inside the forming bar) */
      poison.push({ ts: Math.floor((T + 30e3) / MIN) * MIN, open: 1, high: 999999, low: 1, close: 5, volume: 1e9 });
      const dailyPoison = dailyAll.map((r) => (r.day >= s.day ? { ...r, close: r.close * 3, open: r.open * 3 } : r));
      const bP = builderOf(sym, poison), bT = builderOf(sym, known);
      const dP = dailyCtx(dailyPoison), dT = dailyCtx(dailyAll.filter((r) => r.day < s.day));
      const ivP = poisonSrc(ivAll, T), ivT = truncSrc(ivAll, T);
      for (const tf of [...new Set([...tfs, 5, 15])]) {
        const a = snapshot(full, sym, tf, T, daily, s.day, ivAll);
        const p = snapshot(bP, sym, tf, T, dP, s.day, ivP);
        const t = snapshot(bT, sym, tf, T, dT, s.day, ivT);
        if (a.ivoi && a.ivoi.iv && a.ivoi.oi) res.withIvOi = (res.withIvOi || 0) + 1;
        res.evaluations++;
        if (a.cross) res.crossesSeen++;
        if (a.eval) res.cardsSeen++;
        for (const [kind, other] of [['poison', p], ['truncation', t]]) {
          const d = diff(a, other, 0);
          if (!d.length) continue;
          const c = classify(d);
          for (const f of c.floats) res.maxFloatRel = Math.max(res.maxFloatRel, Math.abs(f.a - f.b) / Math.max(Math.abs(f.a), Math.abs(f.b)));
          if (!c.discrete.length && !c.bigFloats.length) { res.bookkeepingOnly++; if (res.bookkeepingExamples.length < 6) res.bookkeepingExamples.push({ kind, sym, day: s.day, T: hms(T), tf, diffs: d.slice(0, 3) }); continue; }
          if (kind === 'poison') res.poisonFail++; else res.truncFail++;
          if (res.examples.length < 30) res.examples.push({ kind, sym, day: s.day, T: hms(T), tf, diffs: [...c.discrete, ...c.bigFloats].slice(0, 4) });
        }
      }
    }
  }
  return res;
}

/* ═════════════════════════════ §26 BATCH vs EVENT-DRIVEN (pure path) + §21 determinism ═════════════════════════════ */
const sig = (r) => (r ? { barT: r.card.barT, barEnd: r.card.barEnd, tf: r.card.tf, cross: r.card.cross, state: r.card.state, score: r.card.score, blockedBy: r.card.blockedBy.join(','),
  comps: r.card.components.map((c) => `${c.key}:${c.pass}`).join(','), emaFast: r.card.emaFast, emaSlow: r.card.emaSlow, close: r.card.close,
  waits: (r.card.waitReasons || []).join(','), ivoi: ivoiSig(r.card.ivoi) } : null);
/* the batch replay loop of index.js replayStock() — full-day closed bars, ONE computeAll, the
   engine walked over every cross index — on the scanner's own functions */
function batchReplay(sym, day, rows, dailyRows, ivsrc = null) {
  const t = at(day, '16:00');
  const b = builderOf(sym, rows);
  const closedBy = t - LAG;
  const daily = S.dailyContext(dailyRows, day, cfg);
  const t15 = b.build(cfg.timeframes.trendMin, t);
  const eng = new S.SignalEngine(cfg);
  const orb = C.orb(b.bars1m(), day, cfg);
  const out = [];
  for (const tf of cfg.timeframes.signalMin) {
    const bars = b.build(tf, t).filter((x) => x.day <= day && C.barEnd(x) <= closedBy);
    if (bars.length < 2) continue;
    const full = I.computeAll(bars, cfg);
    for (let i = 1; i < bars.length; i++) {
      if (!S.crossAt(full.series.emaFast, full.series.emaSlow, i)) continue;
      if (bars[i].day !== day) continue;
      const end = C.barEnd(bars[i]);
      const r = eng.onBars({ symbol: sym, kind: 'equity', tf, bars: bars.slice(0, i + 1), ind: { series: full.series, warm: i + 1 >= cfg.warmup.minBars, bars: i + 1, last: {} },
        t15: S.trendContext(t15, end, cfg), daily, nowMs: end + LAG, ctx: { banned: false, eventToday: false, news: null, orb, ivoi: ivsrc ? IVOI.snapshot(ivsrc, end, cfg, day) : null } });
      if (r) out.push(sig(r));
    }
  }
  return out.sort((a, b) => a.barEnd - b.barEnd || a.tf - b.tf);
}
/* point-in-time: the minutes are added as they would be served (after the minute ends), and at
   every bar close the live loop's call is made: computeAll(closed bars), trendContext, onBars */
function eventReplay(sym, day, rows, dailyRows, ivsrc = null) {
  const b = new C.CandleBuilder(cfg, sym);
  const past = rows.filter((r) => dayOf(r.ts) < day), today = rows.filter((r) => dayOf(r.ts) === day);
  b.upsert1m(past);
  const daily = S.dailyContext(dailyRows, day, cfg);
  const eng = new S.SignalEngine(cfg);
  const out = [];
  let k = 0;
  for (const { end, tfs } of closesOf(day, cfg._derived.closeMin)) {
    const T = end + LAG;
    const add = [];
    while (k < today.length && today[k].ts + MIN <= T) add.push(today[k++]);
    if (add.length) b.upsert1m(add);
    const t15 = b.build(cfg.timeframes.trendMin, T);
    for (const tf of tfs) {
      const bars = b.build(tf, T);
      if (!bars.length || C.barEnd(bars[bars.length - 1]) !== end) continue;
      /* point-in-time: only the IV / OI observations that existed at T are handed over */
      const r = eng.onBars({ symbol: sym, kind: 'equity', tf, bars, ind: I.computeAll(bars, cfg), t15: S.trendContext(t15, end, cfg), daily, nowMs: T,
        ctx: { banned: false, eventToday: false, news: null, orb: C.orb(b.bars1m(), day, cfg), ivoi: ivsrc ? IVOI.snapshot(truncSrc(ivsrc, T), end, cfg, day) : null } });
      if (r) out.push(sig(r));
    }
  }
  return out.sort((a, b2) => a.barEnd - b2.barEnd || a.tf - b2.tf);
}
function batchVsEvent(sessions, syms = TEST_SYMS) {
  const res = { pairs: 0, batchEvents: 0, eventEvents: 0, matched: 0, onlyBatch: 0, onlyEvent: 0, changed: 0, floatOnly: 0, examples: [], determinism: { runs: 3, identical: true } };
  for (const s of sessions) for (const sym of syms) {
    const rows = rowsBetween(sym, plusDays(s.day, -WARM_DAYS), s.day);
    const dailyRows = dailyOf(refBars(sym));
    const ivsrc = synthSrc(sym, s.day);
    const A = batchReplay(sym, s.day, rows, dailyRows, ivsrc);
    const B = eventReplay(sym, s.day, rows, dailyRows, ivsrc);
    res.withIvOi = (res.withIvOi || 0) + A.filter((e) => e.ivoi && JSON.parse(e.ivoi).iv && JSON.parse(e.ivoi).oi).length;
    res.pairs++; res.batchEvents += A.length; res.eventEvents += B.length;
    const key = (e) => `${e.tf}:${e.barT}`;
    const MA = new Map(A.map((e) => [key(e), e])), MB = new Map(B.map((e) => [key(e), e]));
    for (const [k, e] of MA) {
      const o = MB.get(k);
      if (!o) { res.onlyBatch++; if (res.examples.length < 20) res.examples.push({ kind: 'only batch', sym, day: s.day, tf: e.tf, bar: hm(e.barEnd), batch: e }); continue; }
      const d = diff(e, o, 1e-9);
      if (!d.length) { res.matched++; continue; }
      if (d.every((x) => isNum(x.a) && isNum(x.b))) { res.floatOnly++; res.matched++; continue; }
      res.changed++; if (res.examples.length < 20) res.examples.push({ kind: 'changed', sym, day: s.day, tf: e.tf, bar: hm(e.barEnd), diffs: d.slice(0, 4) });
    }
    for (const [k, e] of MB) if (!MA.has(k)) { res.onlyEvent++; if (res.examples.length < 20) res.examples.push({ kind: 'only event', sym, day: s.day, tf: e.tf, bar: hm(e.barEnd), event: e }); }
    /* §21: the same session replayed three times */
    if (sym === syms[0] || sym === syms[1]) {
      const A2 = JSON.stringify(batchReplay(sym, s.day, rows, dailyRows, ivsrc)), A3 = JSON.stringify(batchReplay(sym, s.day, rows, dailyRows, ivsrc));
      const B2 = JSON.stringify(eventReplay(sym, s.day, rows, dailyRows, ivsrc)), B3 = JSON.stringify(eventReplay(sym, s.day, rows, dailyRows, ivsrc));
      if (A2 !== JSON.stringify(A) || A3 !== A2 || B2 !== JSON.stringify(B) || B3 !== B2) res.determinism.identical = false;
    }
  }
  return res;
}

/* ═════════════════════════════ IV + OI FEEDS (fix round 2, docs/199 X10) ═════════════════════════════
   The scanner reads IV from the host (the chain sweep's latest record, every ~42 min a stock) and OI
   from the quotes of its own ATM CE/PE legs. Offline there are two sources:
     real   data/stock-options/<day>.jsonl — the bot's archived sweep records (ATM IV), for the days
            the archive has (2026-09-17 onward); read-only
     model  synthFeed: an IV read every 14 min from 09:15, and per-contract OI that changes every
            minute (a random walk with ±1.5% steps, seeded by the contract id — deterministic)
   No OI history is recorded anywhere (the leg quotes are not archived), so OI is always the model. */
function hash32(str) { let h = 2166136261; for (const ch of String(str)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
function synthFeed(day, { poisonAfter = null, stopAfter = null, noIv = false, noOi = false, ivEveryMin = 14, visibleSec = 3 } = {}) {
  const open = at(day, '09:15'), close = at(day, '15:30');
  const ivRead = (sym, k) => { const h = hash32(sym); const r = rng(h + k * 7919); return round2(18 + (h % 17) + 4 * Math.sin(k / 3 + (h % 5)) + r() * 0.8); };
  const reads = (sym, clock) => {
    if (noIv) return [];
    const out = [];
    for (let k = 0; ; k++) {
      const a = open + k * ivEveryMin * MIN;
      if (a > close || a + visibleSec * 1000 > clock || (stopAfter !== null && a > stopAfter)) break;
      let v = ivRead(sym, k);
      if (poisonAfter !== null && a > poisonAfter) v = round2(v * 3 + 40);
      out.push({ at: a, atmIv: v, src: 'synthetic sweep' });
    }
    return out;
  };
  const walks = new Map();
  const walk = (id) => {
    let w = walks.get(id);
    if (!w) { const h = hash32(id), r = rng(h); w = [20000 + (h % 80000)]; for (let m = 1; m < 400; m++) w.push(Math.max(0, Math.round(w[m - 1] * (1 + (r() - 0.5) * 0.03)))); walks.set(id, w); }
    return w;
  };
  return {
    about: { iv: 'synthetic (every 14 min)', oi: 'synthetic (per contract, changes every minute)' },
    snapAt: (sym, clock) => { const r = reads(sym, clock); return r.length ? r[r.length - 1] : null; },
    seriesAt: (sym, clock) => reads(sym, clock),
    oiAt: (id, t) => {
      if (noOi || (stopAfter !== null && t > stopAfter)) return undefined;
      const m = Math.floor((t - open) / MIN);
      if (m < 0 || m >= 400) return undefined;
      const v = walk(id)[m];
      return poisonAfter !== null && t > poisonAfter ? v * 50 + 7 : v;
    },
  };
}
/* the same model as a pure observation set (what ivoi.snapshot reads): IV obs known knownLagSec after
   their stamp, OI obs every 60 s at :20 */
function synthSrc(sym, day) {
  const F = synthFeed(day);
  const ivObs = F.seriesAt(sym, Infinity).map((r) => ({ at: r.at, knownAt: r.at + cfg.ivoi.iv.knownLagSec * 1000, day, iv: r.atmIv, k: null, src: r.src }));
  const leg = (type) => { const out = []; for (let t = at(day, '09:15', 20); t <= at(day, '15:30'); t += MIN) { const id = `${sym}|${type}`; const oi = F.oiAt(id, t); if (oi !== undefined) out.push({ t, id, strike: null, oi, day }); } return out; };
  return { ivObs, ceObs: leg('CE'), peObs: leg('PE'), priorCloses: [] };
}
/* everything not known at T changed dramatically, plus phantoms: an IV stamped before T but known only
   after it, and an OI observation one ms after T */
function poisonSrc(src, T) {
  const day = (src.ivObs[0] || src.ceObs[0] || {}).day;
  const ivObs = src.ivObs.map((o) => (o.knownAt > T ? { ...o, iv: round2(o.iv * 3 + 40) } : o)).concat([{ at: T - 1000, knownAt: T + 59000, day, iv: 150, k: null, src: 'phantom' }]).sort((a, b) => a.at - b.at);
  const leg = (L) => L.map((o) => (o.t > T ? { ...o, oi: o.oi * 50 + 7 } : o)).concat(L.length ? [{ ...L[0], t: T + 1, oi: 1 }] : []).sort((a, b) => a.t - b.t);
  return { ...src, ivObs, ceObs: leg(src.ceObs), peObs: leg(src.peObs) };
}
const truncSrc = (src, T) => ({ ...src, ivObs: src.ivObs.filter((o) => o.knownAt <= T), ceObs: src.ceObs.filter((o) => o.t <= T), peObs: src.peObs.filter((o) => o.t <= T) });
/* the day's REAL ATM IV from the bot's sweep archive (read-only), visible 3 s after each record's stamp */
function archiveIvFeed(day, syms) {
  const f = path.join(SO_DIR, `${day}.jsonl`);
  if (!fs.existsSync(f)) return null;
  const want = new Set(syms), per = new Map();
  for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
    if (!line) continue;
    let r; try { r = JSON.parse(line); } catch (_) { continue; }
    if (!r || !r.ok || !r.ind || !want.has(r.symbol)) continue;
    const v = (k) => (r.ind[k] ? r.ind[k].v : null);
    if (!per.has(r.symbol)) per.set(r.symbol, []);
    per.get(r.symbol).push({ at: Number(r.at), atmIv: v('atmIv'), atmIvCe: v('atmIvCe'), atmIvPe: v('atmIvPe'), atmStrike: v('atmStrike'), expiry: v('expiry'), src: 'stock-options chain sweep (archive)' });
  }
  for (const a of per.values()) a.sort((x, y) => x.at - y.at);
  const vis = (s, c) => (per.get(s) || []).filter((r) => r.at + 3000 <= c);
  return { symbols: per.size, records: [...per.values()].reduce((n, a) => n + a.length, 0), snapAt: (s, c) => { const v = vis(s, c); return v.length ? v[v.length - 1] : null; }, seriesAt: vis };
}
function mountFeed(day, syms) {
  const syn = synthFeed(day), arch = archiveIvFeed(day, syms);
  return { snapAt: arch ? arch.snapAt : syn.snapAt, seriesAt: arch ? arch.seriesAt : syn.seriesAt, oiAt: syn.oiAt,
    about: { iv: arch ? `REAL — data/stock-options/${day}.jsonl, ${arch.records} sweep records of ${arch.symbols} symbols` : 'synthetic (no sweep archive for this day)', oi: syn.about.oi } };
}
/* a contract master for the fake broker: one expiry, a strike ladder around the last close BEFORE the day */
function fakeContracts(W, day) {
  const px = (s) => { const w = W.get(s); const past = w.rows.filter((r) => dayOf(r.ts) < day); const r = past[past.length - 1] || w.rows[0]; return r ? r.close : 1000; };
  const stepOf = (p) => (p < 250 ? 2.5 : p < 1000 ? 5 : p < 3000 ? 10 : p < 10000 ? 50 : 100);
  return {
    expiries: () => [plusDays(day, 23)],
    strikes: (s) => { const p = px(s), st = stepOf(p), c = Math.round(p / st) * st; return Array.from({ length: 121 }, (_, i) => round2(c + (i - 60) * st)); },
    resolveOption: (s, o) => ({ securityId: `${s}|${o.strike}|${o.type}`, segment: 'NSE_FNO', instrument: 'OPTSTK', kind: 'option', lot: 100 }),
  };
}
/* a leg quote: premium from the spot, OI from the feed (no `oi` key when the feed has none) */
function legQuote(id, spot, oi) {
  const [, k, type] = id.split('|');
  const intr = isNum(spot) ? (type === 'CE' ? Math.max(0, spot - Number(k)) : Math.max(0, Number(k) - spot)) : 0;
  const q = { last_price: round2(intr + 12), volume: 5e5 };
  if (oi !== undefined) q.oi = oi;
  return q;
}
/* the IV / OI part of a card that a comparison must see (values and their times; not labels) */
const ivoiSig = (v) => (v ? JSON.stringify({ asOf: v.asOf,
  iv: v.iv ? [v.iv.now, v.iv.at, v.iv.knownAt, v.iv.ago ? [v.iv.ago.v, v.iv.ago.at] : null, v.iv.open.v, v.iv.open.at, v.iv.avg, v.iv.percentile] : null,
  oi: v.oi ? [v.oi.ce.id, v.oi.ce.now, v.oi.ce.at, v.oi.ce.prev, v.oi.ce.prevAt, v.oi.pe.id, v.oi.pe.now, v.oi.pe.at, v.oi.pe.prev, v.oi.pe.prevAt, v.oi.tiltPct] : null,
  ivMissing: !!v.ivMissing, oiMissing: !!v.oiMissing }) : null);

/* ═════════════════════════════ LIVE MOUNT SIMULATION (production index.js) ═════════════════════════════
   A fake broker over the reference bars. Dhan's measured rules: a 1-min bar is served only after the
   minute ends (+ delaySec), equity intraday stops at 15:14, quotes run all session. Quotes: the
   price inside the current minute moves linearly from its open to its close (a MODEL — real quotes
   are not recorded), cumulative volume likewise. */
function makeWorld(syms, day, { pastDays = WARM_DAYS + 3 } = {}) {
  const W = new Map();
  for (const s of syms) {
    const bars = refBars(s, false).filter((b) => b.day >= plusDays(day, -pastDays) && b.day <= day);
    const rows = bars.map(toRow).filter((r) => minOf(r.ts) < cfg._derived.equityEndMin);
    const daily = dailyOf(refBars(s, false).filter((b) => b.day <= day));
    W.set(s, { rows, daily, today: rows.filter((r) => dayOf(r.ts) === day) });
  }
  return W;
}
async function runMount(W, day, opt = {}) {
  const { delaySec = 0, stop = null, failExact = null, emptyToday = false, tickSec = 15, endHHMM = '15:45', trackBoard = false, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nr-mount-')), feed = null } = opt;
  const syms = [...W.keys()];
  let clock = at(day, '09:00');
  const calls = { intraday: 0, exactFail: 0 };
  const hist = {
    resolve: (s) => (W.has(s) ? { symbol: s, securityId: s, segment: 'NSE_EQ', instrument: 'EQUITY', kind: 'equity' } : null),
    async intraday(id, { from, to }) {
      calls.intraday++;
      const isExact = from === day && to === day;
      if (failExact && isExact && clock >= failExact[0] && clock < failExact[1]) { calls.exactFail++; throw new Error('simulated Dhan intraday failure'); }
      return W.get(id.symbol).rows.filter((r) => {
        const d = dayOf(r.ts);
        if (d < from || d > to) return false;
        if (emptyToday && d === day) return false;
        return r.ts + MIN + delaySec * 1000 <= clock;
      });
    },
    async daily(id, { from, to }) { return W.get(id.symbol).daily.filter((r) => r.day >= from && r.day <= to); },
    ...(feed ? fakeContracts(W, day) : { expiries: () => [], strikes: () => [], resolveOption: () => null }),
  };
  const priceAt = (s, t) => {
    const w = W.get(s); let cur = null, prev = null, cum = 0;
    for (const r of w.today) {
      if (r.ts + MIN <= t) { prev = r; cum += r.volume; continue; }
      if (r.ts <= t) { cur = r; break; }
      break;
    }
    if (cur) { const f = (t - cur.ts) / MIN; return { ltp: round2(cur.open + (cur.close - cur.open) * f), cum: cum + Math.round(cur.volume * f) }; }
    if (prev) return { ltp: prev.close, cum };
    const p = w.rows.filter((r) => r.ts < t); return { ltp: p.length ? p[p.length - 1].close : null, cum: 0 };
  };
  async function quoteBatch(seg, ids) {
    const o = {};
    for (const id of ids) {
      if (seg === 'NSE_FNO') { if (feed) o[id] = legQuote(String(id), priceAt(String(id).split('|')[0], clock).ltp, feed.oiAt(String(id), clock)); continue; }
      const q = priceAt(String(id), clock); if (q.ltp) o[id] = { last_price: q.ltp, volume: q.cum };
    }
    return o;
  }
  const deps = () => ({ cfg: cfgSim, hist, quoteBatch, universe: () => syms, dir, noTimer: true, now: () => clock, charges, upstox: null, scannerOnly: true,
    banList: async () => ({ ok: true, symbols: [] }), eventToday: () => false, ownCalendar: false, newsFor: () => null, optionIv: () => null,
    optionSnap: feed ? (s) => feed.snapAt(s, clock) : undefined, optionSeries: feed ? (s) => feed.seriesAt(s, clock) : undefined });
  let api = mountScanner(null, deps());
  await api.warmup();
  const seen = new Map();             // key → { at, card snapshot }
  const emitted = [];
  const board = new Map();            // sym:tf → [{ at, end, dir }]
  const record = () => {
    for (const c of api.state.cards) {
      const k = `${c.symbol}:${c.tf}:${c.barT}`;
      if (!seen.has(k)) { seen.set(k, true); emitted.push({ k, at: clock, barEnd: c.barEnd, src: c.source, cross: c.cross, state: c.state, score: c.score }); }
    }
    if (trackBoard && api.state.board && api.state.board.at !== record._b) {
      record._b = api.state.board.at;
      for (const r of api.state.board.rows) for (const [tf, v] of Object.entries(r.tf || {})) {
        if (!v || !v.pairs || !v.pairs['9x21']) continue;
        const p = v.pairs['9x21'];
        const k = `${r.symbol}:${tf}`;
        if (!board.has(k)) board.set(k, []);
        const h = board.get(k), lastH = h[h.length - 1];
        const cur = { at: clock, end: p.lastCrossEnd, dir: p.lastCross, barsSince: p.barsSince };
        if (!lastH || lastH.end !== cur.end || lastH.dir !== cur.dir) h.push(cur);
      }
    }
  };
  let restarted = false;
  const end = at(day, endHHMM);
  for (clock = at(day, '09:15', 5); clock <= end; clock += tickSec * 1000) {
    if (stop && !restarted && clock >= stop.at) {
      api.stop(); restarted = true;
      clock = stop.resumeAt;
      api = mountScanner(null, deps());
      await api.tick();
      while (api.state.warmup.running) await new Promise((r) => setImmediate(r));
      record();
    }
    await api.tick();
    record();
  }
  /* the ledger exactly as on disk */
  const f = path.join(dir, `cards-${day}.jsonl`);
  const lines = fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  const ledger = new Map(); const firstLine = new Map(); let dupes = 0; const dupKeys = [];
  for (const c of lines) {
    const k = `${c.symbol}:${c.tf}:${c.barT}`;
    if (!c._update) { if (firstLine.has(k)) { dupes++; dupKeys.push(k); } else firstLine.set(k, c); }
    const cc = { ...c }; delete cc._update; ledger.set(k, cc);
  }
  const health = { ...api.state.health, waits: { ...(api.state.health.waits || {}) } };
  /* fix round 1: the last decided bar per symbol+tf (the decision path's own record) */
  const done = Object.fromEntries([...api.state.sym].map(([s, x]) => [s, { ...(x.done || {}) }]));
  const resumedAt = restarted && stop ? stop.resumeAt : null, stoppedAt = restarted && stop ? stop.at : null;
  const ivoiStatus = api.ivoi ? api.ivoi.status() : null;
  const boardNow =api.state.board ? api.state.board.rows.map((r) => ({ s: r.symbol, tf: Object.fromEntries(Object.entries(r.tf || {}).map(([k, v]) => [k, v && v.pairs && v.pairs['9x21'] ? [v.pairs['9x21'].lastCrossEnd, v.pairs['9x21'].lastCross, v.pairs['9x21'].barsSince] : null])) })) : null;
  api.stop();
  const raw = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
  if (!opt.keep) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* a temp dir that cannot be removed is left for the OS */ } }
  return { dir, lines, ledger, firstLine, dupes, dupKeys, emitted, health, calls, board, boardNow, raw, done, resumedAt, stoppedAt, ivoiStatus };
}
/* the production LAST-SESSION replay (index.js replayStock 'last' mode): a fresh mount the next
   morning with an empty directory, so nothing saved live can win */
async function mountBatch(W, day, { feed = null, ivFrom = null } = {}) {
  const next = plusDays(day, 1);
  const syms = [...W.keys()];
  const clock = at(next, '08:30');
  const hist = {
    resolve: (s) => ({ symbol: s, securityId: s, segment: 'NSE_EQ', instrument: 'EQUITY', kind: 'equity' }),
    async intraday(id, { from, to }) { return W.get(id.symbol).rows.filter((r) => { const d = dayOf(r.ts); return d >= from && d <= to && r.ts + MIN <= clock; }); },
    async daily(id, { from, to }) { return W.get(id.symbol).daily.filter((r) => r.day >= from && r.day <= to); },
    ...(feed ? fakeContracts(W, day) : { expiries: () => [], strikes: () => [], resolveOption: () => null }),
  };
  const bdir = fs.mkdtempSync(path.join(os.tmpdir(), 'nr-batch-'));
  /* the IV / OI observations the live run persisted (data/ema-scanner/iv-history) — the replay reads them back */
  if (ivFrom && fs.existsSync(ivFrom)) fs.cpSync(ivFrom, path.join(bdir, 'iv-history'), { recursive: true });
  const api = mountScanner(null, { cfg: cfgSim, hist, quoteBatch: async () => ({}), universe: () => syms, dir: bdir, noTimer: true, now: () => clock, charges, upstox: null, scannerOnly: true,
    banList: async () => ({ ok: true, symbols: [] }), eventToday: () => false, ownCalendar: false });
  await api.warmup();
  const cards = api.state.last.cards.filter((c) => c.day === day);
  api.stop();
  try { fs.rmSync(bdir, { recursive: true, force: true }); } catch (_) { /* left for the OS */ }
  return new Map(cards.map((c) => [`${c.symbol}:${c.tf}:${c.barT}`, c]));
}
const cardSig = (c) => ({ cross: c.cross, state: c.state, score: c.score, blockedBy: (c.blockedBy || []).join(','), close: c.close, emaFast: c.emaFast, emaSlow: c.emaSlow,
  comps: (c.components || []).map((x) => `${x.key}:${x.pass}`).join(','), gates: (c.gates || []).map((g) => `${g.id}:${g.pass}`).join(','),
  waits: (c.waitReasons || []).join(','), ivoi: ivoiSig(c.ivoi) });
function compareLedgers(A, B, { ignore = [] } = {}) {
  const r = { a: A.size, b: B.size, matched: 0, onlyA: [], onlyB: [], changed: [] };
  for (const [k, c] of A) {
    const o = B.get(k);
    if (!o) { r.onlyA.push(k); continue; }
    const sa = cardSig(c), sb = cardSig(o);
    for (const f of ignore) { delete sa[f]; delete sb[f]; }
    const d = diff(sa, sb, 1e-9);
    if (d.length) r.changed.push({ k, diffs: d.slice(0, 4) }); else r.matched++;
  }
  for (const k of B.keys()) if (!A.has(k)) r.onlyB.push(k);
  return r;
}
const sumCmp = (r) => ({ a: r.a, b: r.b, matched: r.matched, onlyA: r.onlyA.length, onlyB: r.onlyB.length, changed: r.changed.length,
  examples: { onlyA: r.onlyA.slice(0, 6).map(fmtKey), onlyB: r.onlyB.slice(0, 6).map(fmtKey), changed: r.changed.slice(0, 6).map((x) => ({ k: fmtKey(x.k), diffs: x.diffs })) } });
function fmtKey(k) { const [s, tf, t] = k.split(':'); return `${s} ${tf}m bar ${hm(Number(t))}-${hm(Number(t) + Number(tf) * MIN)} (${dayOf(Number(t))})`; }

/* board repaint: the board's "last cross" per symbol/tf over the day. A displayed cross whose end
   moves EARLIER, or flips direction at the same end, or vanishes (null after a value), is a repaint.
   A cross that first appears with an end older than the previous refresh is a late appearance. */
function boardRepaints(board) {
  const ev = [];
  for (const [k, h] of board) {
    for (let i = 1; i < h.length; i++) {
      const p = h[i - 1], c = h[i];
      if (p.end === null) continue;
      if (c.end === null) ev.push({ k, kind: 'vanished', was: `${hm(p.end)} ${p.dir}`, at: hms(c.at) });
      else if (c.end < p.end) ev.push({ k, kind: 'moved earlier / disappeared', was: `${hm(p.end)} ${p.dir}`, now: `${hm(c.end)} ${c.dir}`, at: hms(c.at) });
      else if (c.end === p.end && c.dir !== p.dir) ev.push({ k, kind: 'flipped', was: `${hm(p.end)} ${p.dir}`, now: `${hm(c.end)} ${c.dir}`, at: hms(c.at) });
      else if (c.end > p.end && c.end + LAG + 60e3 < p.at) ev.push({ k, kind: 'appeared late', cross: `${hm(c.end)} ${c.dir}`, firstShown: hms(c.at), previousRefresh: hms(p.at) });
    }
  }
  return ev;
}

async function mountSuite(day, syms) {
  const W = makeWorld(syms, day);
  const out = { day, symbols: syms.length };
  /* fix round 2: the fake host carries IV (the day's REAL archived sweep IV when data/stock-options has
     the day, else synthetic) and OI in the ATM leg quotes (synthetic) — every run below uses it */
  const feed = mountFeed(day, syms);
  out.feed = feed.about;
  const t0 = Date.now();
  const M1 = await runMount(W, day, { trackBoard: true, feed, keep: true });
  out.msPerRun = Date.now() - t0;
  out.live = { cards: M1.ledger.size, lines: M1.lines.length, duplicates: M1.dupes, exactReads: M1.health.exactReads, exactSkipped: M1.health.exactSkipped === undefined ? 'n/a — no cap, no subset (fix round 1)' : M1.health.exactSkipped,
    decided: M1.health.decided, waits: M1.health.waits, catchUp: M1.health.catchUpCards || 0, errors: M1.health.errors };
  /* X10 on the production mount: the stored inputs are point-in-time on every card */
  {
    const cs = [...M1.ledger.values()];
    const T15 = cfg.ivoi.oi.windowMin * MIN;
    out.ivoi = { cards: cs.length,
      withIv: cs.filter((c) => c.ivAt !== null && c.ivAt !== undefined).length, withOi: cs.filter((c) => c.oiAt !== null && c.oiAt !== undefined).length,
      asOfIsClose: cs.filter((c) => c.ivoi && c.ivoi.asOf === c.barEnd).length,
      pointInTime: cs.filter((c) => (c.ivAt == null || (c.ivAt <= c.barEnd && c.ivKnownAt <= c.barEnd)) && (c.oiAt == null || c.oiAt <= c.barEnd) && (c.oiPrevAt == null || c.oiPrevAt <= c.barEnd - T15)).length,
      waitIv: cs.filter((c) => (c.waitReasons || []).includes('IV DATA MISSING')).length, waitOi: cs.filter((c) => (c.waitReasons || []).includes('OI DATA MISSING')).length,
      blockedByOiRule: cs.filter((c) => (c.blockedBy || []).includes('oi') && !(c.waitReasons || []).includes('OI DATA MISSING')).length,
      blockedByIvRule: cs.filter((c) => (c.blockedBy || []).includes('iv') && !(c.waitReasons || []).includes('IV DATA MISSING')).length,
      states: { ELIGIBLE: cs.filter((c) => c.state === 'ELIGIBLE').length, WATCH: cs.filter((c) => c.state === 'WATCH').length, BLOCKED: cs.filter((c) => c.state === 'BLOCKED').length },
      store: M1.ivoiStatus };
  }
  /* G1 (fix round 1): every symbol decided every bar of every timeframe up to the one ending 15:15,
     at its own bar end; and 5m crosses off the 15-minute grid exist */
  {
    const g = { symbols: 0, symbolTfs: 0, fullyDecided: 0, notDecided: [], cards5m: 0, cards5mOff15: 0, decidedLateAtClose: 0 };
    for (const s of syms) {
      const todayRows = W.get(s).today;
      if (!todayRows.length) continue;
      g.symbols++;
      for (const tf of cfg.timeframes.signalMin) {
        const bars = C.aggregate(C.fromDhanRows(todayRows).bars, tf, cfg).filter((b) => minOf(C.barEnd(b)) <= cfg._derived.equityEndMin);
        if (!bars.length) continue;
        g.symbolTfs++;
        const want = bars[bars.length - 1].t, got = (M1.done[s] || {})[tf];
        if (got >= want) g.fullyDecided++; else if (g.notDecided.length < 8) g.notDecided.push(`${s} ${tf}m: last decided ${got ? hm(got) : 'none'}, expected ${hm(want)}`);
      }
    }
    for (const c of M1.ledger.values()) if (c.tf === 5) { g.cards5m++; if ((minOf(c.barEnd) - cfg._derived.openMin) % 15 !== 0) g.cards5mOff15++; }
    g.decidedLateAtClose = [...M1.ledger.values()].filter((c) => c.barsSinceCross > 0).length;
    out.grid = g;
  }
  /* D2 / T1 (fix round 1): the stored event fields */
  {
    const idRe = /^[A-Z0-9&_-]+_(3|5|15)M_\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\+05:30_(BULL|BEAR)$/;
    const ev = M1.lines.filter((l) => !l._update);
    const ts = (v) => (typeof v === 'string' ? Date.parse(v) : NaN);
    out.eventStore = { lines: M1.lines.length, events: ev.length,
      withId: ev.filter((c) => idRe.test(c.id || '')).length,
      idMatchesFields: ev.filter((c) => c.id && c.id.startsWith(`${c.symbol}_${c.tf}M_`) && c.id.endsWith(c.cross === 'UP' ? '_BULL' : '_BEAR')).length,
      withBarsSinceCross: ev.filter((c) => Number.isInteger(c.barsSinceCross) && c.barsSinceCross >= 0).length,
      timestampsOrdered: ev.filter((c) => c.barEnd <= ts(c.calcStartAt) && ts(c.calcStartAt) <= ts(c.calcEndAt) && ts(c.calcEndAt) <= ts(c.emittedAt)).length,
      duplicateIds: ev.length - new Set(ev.map((c) => c.id)).size,
      example: ev[0] ? { id: ev[0].id, barsSinceCross: ev[0].barsSinceCross, calcStartAt: ev[0].calcStartAt, calcEndAt: ev[0].calcEndAt, emittedAt: ev[0].emittedAt, late: ev[0].late } : null };
  }
  /* §32 alert timing (simulated clock): emit tick time ≥ bar end + lag */
  const early = M1.emitted.filter((e) => e.at < e.barEnd + LAG);
  const lat = M1.emitted.map((e) => (e.at - e.barEnd) / 1000);
  out.alertTiming = { cards: M1.emitted.length, emittedBeforeCloseOrLag: early.length, minSecAfterClose: Math.min(...lat), maxSecAfterClose: Math.max(...lat) };
  /* §21 determinism: the same live session three times */
  const M1b = await runMount(W, day, { feed }), M1c = await runMount(W, day, { feed });
  out.determinism = { identicalLedgerFiles: M1.raw === M1b.raw && M1b.raw === M1c.raw, bytes: M1.raw.length };
  /* §26 live (event-driven, production) vs production batch replay */
  const B = await mountBatch(W, day, { feed, ivFrom: path.join(M1.dir, 'iv-history') });
  try { fs.rmSync(M1.dir, { recursive: true, force: true }); } catch (_) { /* left for the OS */ }
  const lb = compareLedgers(M1.ledger, B, { ignore: ['gates'] });
  out.liveVsBatch = sumCmp(lb);
  out.liveVsBatch.gateDiffNote = 'gates compared separately: the fresh gate note/age differs by construction (live t vs end+lag)';
  /* §25 restart: immediate, and after 89 minutes of downtime */
  const rA = await runMount(W, day, { feed, stop: { at: at(day, '11:02', 20), resumeAt: at(day, '11:02', 20) } });
  const rB = await runMount(W, day, { feed, stop: { at: at(day, '11:02', 20), resumeAt: at(day, '12:31', 5) } });
  out.restartImmediate = { ...sumCmp(compareLedgers(M1.ledger, rA.ledger)), duplicates: rA.dupes, catchUp: rA.health.catchUpCards || 0 };
  const cmpB = compareLedgers(M1.ledger, rB.ledger);
  out.restartAfterGap = { ...sumCmp(cmpB), duplicates: rB.dupes, catchUp: rB.health.catchUpCards || 0,
    lateEmitted: rB.emitted.filter((e) => e.at - e.barEnd > 120e3).length };
  /* fix round 1: bars that closed while the scanner was down are decided after the restart, as
     NEW events with real timestamps and late: true. Their state can differ from the
     uninterrupted run (a cross decided 89 min late is STALE DATA by §9), and so can the state of
     a later cross of the same symbol+tf (cooldown / whipsaw / day cap follow the late decision).
     Those differences are EXPLAINED; anything else is a failure. */
  {
    /* fix round 2: an OI change needs an observation 15 min before the close; the restarted process
       could not quote the legs while it was down, so a bar whose 15-min window reaches back into the
       downtime is WAIT "OI DATA MISSING" — data that truly did not exist for it (the uninterrupted
       run had it). Explained like a late decision, and so are later events of that symbol+tf. */
    const outageOi = (c) => (c.waitReasons || []).includes('OI DATA MISSING') && c.barEnd - cfg.ivoi.oi.windowMin * MIN <= rB.resumedAt + 2 * MIN;
    const lateKeys = new Set([...rB.ledger].filter(([, c]) => c.late || outageOi(c)).map(([k]) => k));
    out.restartAfterGap.oiMissingAfterResume = [...rB.ledger.values()].filter((c) => !c.late && outageOi(c)).length;
    const firstLate = new Map();
    for (const k of lateKeys) { const [s, tf, t] = k.split(':'); const kk = `${s}:${tf}`; if (!firstLate.has(kk) || Number(t) < firstLate.get(kk)) firstLate.set(kk, Number(t)); }
    const explained = (k) => { if (lateKeys.has(k)) return true; const [s, tf, t] = k.split(':'); const f = firstLate.get(`${s}:${tf}`); return f !== undefined && Number(t) > f; };
    const catchUpCards = [...rB.ledger.values()].filter((c) => c.barEnd + LAG > rB.stoppedAt && c.barEnd + LAG < rB.resumedAt);
    out.restartAfterGap.lateDecided = lateKeys.size;
    out.restartAfterGap.changedExplainedByLate = cmpB.changed.filter((x) => explained(x.k)).length;
    out.restartAfterGap.changedUnexplained = cmpB.changed.filter((x) => !explained(x.k)).map((x) => ({ k: fmtKey(x.k), diffs: x.diffs })).slice(0, 6);
    out.restartAfterGap.catchUpRealTimestamps = catchUpCards.filter((c) => c.late === true && Date.parse(c.calcStartAt) >= rB.resumedAt).length;
    out.restartAfterGap.catchUpCards = catchUpCards.length;
  }
  out.boardAfterRestart = { compared: 0, differ: 0, examples: [] };
  for (const [R, name] of [[rA, 'immediate'], [rB, 'gap']]) {
    if (!R.boardNow || !M1.boardNow) continue;
    const m = new Map(M1.boardNow.map((r) => [r.s, r.tf]));
    for (const r of R.boardNow) for (const [tf, v] of Object.entries(r.tf)) {
      out.boardAfterRestart.compared++;
      const o = (m.get(r.s) || {})[tf];
      if (JSON.stringify(o) !== JSON.stringify(v)) { out.boardAfterRestart.differ++; if (out.boardAfterRestart.examples.length < 6) out.boardAfterRestart.examples.push({ restart: name, sym: r.s, tf, uninterrupted: o, restarted: v }); }
    }
  }
  /* REST latency: Dhan serves a minute 20 s after it ends (finalizeLagSec is 5 s) */
  const rL = await runMount(W, day, { feed, delaySec: 20 });
  const lat20 = compareLedgers(M1.ledger, rL.ledger);
  let nonFinal = 0; const nfEx = [];
  const finalClose = new Map();
  for (const s of syms) for (const tf of cfg.timeframes.signalMin) for (const b of C.aggregate(C.fromDhanRows(W.get(s).today).bars, tf, cfg)) finalClose.set(`${s}:${tf}:${b.t}`, b.c);
  for (const [k, c] of rL.ledger) { const fc = finalClose.get(k); if (isNum(fc) && Math.abs(fc - c.close) > 1e-9) { nonFinal++; if (nfEx.length < 6) nfEx.push({ k: fmtKey(k), decidedClose: c.close, finalClose: fc, cross: c.cross, state: c.state }); } }
  out.restLatency20s = { ...sumCmp(lat20), cardsOnNonFinalCandle: nonFinal, nonFinalExamples: nfEx };
  let nonFinal0 = 0;
  for (const [k, c] of M1.ledger) { const fc = finalClose.get(k); if (isNum(fc) && Math.abs(fc - c.close) > 1e-9) nonFinal0++; }
  out.live.cardsOnNonFinalCandle = nonFinal0;
  /* exact re-read failing 11:00-11:30, no restart; then the same with a restart at 13:00 */
  const rF = await runMount(W, day, { feed, failExact: [at(day, '11:00'), at(day, '11:30')] });
  const rFR = await runMount(W, day, { feed, failExact: [at(day, '11:00'), at(day, '11:30')], stop: { at: at(day, '13:00', 5), resumeAt: at(day, '13:00', 5) } });
  out.exactReadOutage = { failedReads: rF.calls.exactFail, waitsStaleData: (rF.health.waits || {})['STALE DATA'] || 0, ...sumCmp(compareLedgers(M1.ledger, rF.ledger)),
    lateAfterOutage: [...rF.ledger.values()].filter((c) => c.late && c.barEnd >= at(day, '11:00') && c.barEnd < at(day, '11:31')).length };
  const retro = rFR.emitted.filter((e) => e.at - e.barEnd > 15 * 60e3);
  out.exactReadOutageThenRestart = { ...sumCmp(compareLedgers(M1.ledger, rFR.ledger)),
    retroactive: retro.map((e) => ({ k: fmtKey(e.k), emittedAt: hms(e.at), barEnd: hm(e.barEnd), src: e.src, late: (rFR.ledger.get(e.k) || {}).late })).slice(0, 6),
    retroactiveCount: retro.length,
    retroactiveNotFlaggedLate: retro.filter((e) => (rFR.ledger.get(e.k) || {}).late !== true).length,
    duplicates: rFR.dupes };
  /* no REST minute for today at all (vendor outage / holiday): does a card still appear? */
  const rE = await runMount(W, day, { feed, emptyToday: true, endHHMM: '12:00' });
  out.noRestToday = { cards: rE.ledger.size, sources: [...new Set([...rE.ledger.values()].map((c) => c.source))] };
  /* board repaint over the uninterrupted day */
  const rep = boardRepaints(M1.board);
  const kinds = {}; for (const e of rep) kinds[e.kind] = (kinds[e.kind] || 0) + 1;
  out.boardRepaint = { tracked: M1.board.size, events: rep.length, kinds, examples: rep.slice(0, 10) };
  return out;
}

/* ═════════════════════════════ live ledger vs replay (§21) ═════════════════════════════ */
function liveVsReplay() {
  const days = fs.readdirSync(LIVE_DIR).filter((f) => /^cards-\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).map((f) => f.slice(6, 16)).sort();
  const refS = refSymbols();
  const live = new Map();       // sym → day → Map(key → card)
  for (const d of days) for (const line of fs.readFileSync(path.join(LIVE_DIR, `cards-${d}.jsonl`), 'utf8').split('\n')) {
    if (!line) continue; let c; try { c = JSON.parse(line); } catch (_) { continue; }
    delete c._update;
    if (!live.has(c.symbol)) live.set(c.symbol, new Map());
    const m = live.get(c.symbol); if (!m.has(c.day)) m.set(c.day, new Map());
    m.get(c.day).set(`${c.tf}:${c.barT}`, c);
  }
  const res = { days: [], symbols: 0, liveCards: 0, replayCards: 0, matched: 0, liveOnly: 0, replayOnly: 0, directionMismatch: 0, emaRelMax: 0, emaOver005: 0, examples: [] };
  const perDay = {};
  for (const sym of refS) {
    if (!live.has(sym)) continue;
    const bars = refBars(sym, false);
    const lastRef = bars[bars.length - 1].day;
    const dailyRows = dailyOf(bars);
    res.symbols++;
    for (const [day, L] of live.get(sym)) {
      if (day > lastRef || !bars.some((b) => b.day === day)) continue;
      const rows = bars.filter((b) => b.day >= plusDays(day, -WARM_DAYS) && b.day <= day).map(toRow).filter((r) => minOf(r.ts) < cfg._derived.equityEndMin);
      const R = new Map(batchReplay(sym, day, rows, dailyRows).map((e) => [`${e.tf}:${e.barT}`, e]));
      const pd = (perDay[day] = perDay[day] || { live: 0, replay: 0, matched: 0, liveOnly: 0, replayOnly: 0 });
      for (const [k, c] of L) {
        if (c.kind !== 'equity' || minOf(c.barEnd) > cfg._derived.equityEndMin) continue;
        res.liveCards++; pd.live++;
        const r = R.get(k);
        if (!r) { res.liveOnly++; pd.liveOnly++; if (res.examples.length < 30) res.examples.push({ kind: 'live only', sym, day, tf: c.tf, bar: `${hm(c.barT)}-${hm(c.barEnd)}`, cross: c.cross, src: c.source }); continue; }
        if (r.cross !== c.cross) { res.directionMismatch++; continue; }
        res.matched++; pd.matched++;
        const rel = Math.max(Math.abs(r.emaFast - c.emaFast) / c.close, Math.abs(r.emaSlow - c.emaSlow) / c.close) * 100;
        res.emaRelMax = Math.max(res.emaRelMax, rel); if (rel > 0.05) res.emaOver005++;
      }
      for (const [k, r] of R) { if (L.has(k)) continue; res.replayOnly++; pd.replayOnly++; if (res.examples.length < 30 && res.examples.filter((e) => e.kind === 'replay only').length < 12) res.examples.push({ kind: 'replay only', sym, day, tf: r.tf, bar: `${hm(r.barT)}-${hm(r.barEnd)}`, cross: r.cross, state: r.state }); }
      res.replayCards += R.size;
      pd.replay += R.size;
      for (const c of L.values()) { const src = /catch-up/.test(c.source) ? 'catchUp' : 'exact'; pd[src] = (pd[src] || 0) + 1; }
    }
  }
  res.days = perDay;
  return res;
}

/* ═════════════════════════════ ledger audits: §33 ids, §32 timing, §8 stored fields ═════════════════════════════ */
function ledgerAudit() {
  const days = fs.readdirSync(LIVE_DIR).filter((f) => /^cards-\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).map((f) => f.slice(6, 16)).sort();
  const res = { grid5m: { liveExact: 0, liveExactOn15: 0, catchUp: 0, catchUpOff15: 0 }, files: days.length, lines: 0, cards: 0, updateLines: 0, duplicateKeys: 0, conflictingDuplicates: 0, conflictExamples: [], sameBarBothDirections: 0, fresh: { n: 0, belowLag: 0, negative: 0, min: Infinity, max: -Infinity }, catchUpCards: 0, catchUpFreshNoteSynthetic: 0, storedFields: null };
  for (const d of days) {
    const first = new Map();
    for (const line of fs.readFileSync(path.join(LIVE_DIR, `cards-${d}.jsonl`), 'utf8').split('\n')) {
      if (!line) continue; let c; try { c = JSON.parse(line); } catch (_) { continue; }
      res.lines++;
      if (!res.storedFields) res.storedFields = Object.keys(c);
      if (c._update) { res.updateLines++; const f = first.get(`${c.symbol}:${c.tf}:${c.barT}`); if (f && (f.cross !== c.cross || f.state !== c.state || f.score !== c.score)) { res.conflictingDuplicates++; } continue; }
      const k = `${c.symbol}:${c.tf}:${c.barT}`;
      res.cards++;
      if (c.tf === 5) { const on15 = (minOf(c.barEnd) - cfg._derived.openMin) % 15 === 0; if (/catch-up/.test(c.source || '')) { res.grid5m.catchUp++; if (!on15) res.grid5m.catchUpOff15++; } else { res.grid5m.liveExact++; if (on15) res.grid5m.liveExactOn15++; } }
      if (first.has(k)) {
        res.duplicateKeys++;
        const f = first.get(k);
        if (f.cross !== c.cross || f.state !== c.state || f.score !== c.score) { res.conflictingDuplicates++; if (res.conflictExamples.length < 8) res.conflictExamples.push({ k: fmtKey(k), first: [f.cross, f.state, f.score, f.source], later: [c.cross, c.state, c.score, c.source] }); }
        if (f.cross !== c.cross) res.sameBarBothDirections++;
      } else first.set(k, c);
      const g = (c.gates || []).find((x) => x.id === 'fresh');
      const m = g && /closed (-?\d+) s ago/.exec(g.note);
      if (/catch-up/.test(c.source || '')) { res.catchUpCards++; if (m && Number(m[1]) === cfg.candles.finalizeLagSec) res.catchUpFreshNoteSynthetic++; continue; }
      if (m) { const s = Number(m[1]); res.fresh.n++; res.fresh.min = Math.min(res.fresh.min, s); res.fresh.max = Math.max(res.fresh.max, s); if (s < cfg.candles.finalizeLagSec) res.fresh.belowLag++; if (s < 0) res.fresh.negative++; }
    }
  }
  return res;
}

/* ═════════════════════════════ FIXTURES (also run by test/no-repaint.test.js) ═════════════════════════════ */
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
const FIX_DAY = '2026-07-15';                     // a Wednesday, not an NSE holiday
function weekdaysBefore(day, n) { const out = []; let d = day; while (out.length < n) { d = plusDays(d, -1); const w = new Date(d + 'T00:00:00Z').getUTCDay(); if (w !== 0 && w !== 6) out.push(d); } return out.reverse(); }
const mm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
/* history: 12 sessions of a mild random walk around 1000; `today(m, prev)` shapes the target day */
function fixtureRows({ seed = 11, today = null, endMin = cfg._derived.equityEndMin, gapPct = 0 } = {}) {
  const r = rng(seed); const rows = []; let p = 1000;
  for (const d of [...weekdaysBefore(FIX_DAY, 12), FIX_DAY]) {
    const isToday = d === FIX_DAY;
    if (isToday && gapPct) p = round2(p * (1 + gapPct / 100));
    for (let m = cfg._derived.openMin; m < endMin; m++) {
      const o = p;
      let c = round2(p + (r() - 0.5) * 1.2);
      if (isToday && today) { const v = today(m, o); if (v !== undefined) c = v; }
      rows.push({ ts: at(d, mm(m)), open: o, high: round2(Math.max(o, c) + 0.1), low: round2(Math.min(o, c) - 0.1), close: c, volume: 1000 + Math.floor(r() * 500) });
      p = c;
    }
  }
  return rows;
}
const dailyFromRows = (rows) => dailyOf(rows.map((r) => ({ ...r, day: dayOf(r.ts) })));
/* the intrabar fixture: a decline into 10:30, then a 10:30-10:35 candle whose 10:31-10:32 minutes
   spike up (an intrabar EMA cross on the FORMING candle) and then either revert or survive */
/* s0 = the intrabar candle's start, in minutes after 09:15: 85 → 10:40-10:45 (a 5m bar the live
   loop evaluates), 75 → 10:30-10:35 (the protocol's own example) */
function intrabarRows(mode, s0 = 85) {
  return fixtureRows({ seed: 5, today: (m) => {
    const t = m - cfg._derived.openMin;                 // minutes since 09:15
    const base = 1000 - 75 * 0.12;
    if (t < s0) return round2(1000 - Math.min(t, 75) * 0.12 - Math.max(0, t - 75) * 0.02);   // steady decline into the candle
    const pre = round2(base - (s0 - 75) * 0.02);
    if (t < s0 + 5) {
      if (t === s0 + 1 || t === s0 + 2) return 1035;      // spike (+44: enough to pull EMA9 over EMA21 on the forming candle)
      if (mode === 'revert') return round2(pre - 0.5 - (t - s0) * 0.05);
      return t >= s0 + 3 ? 1035.5 : 1034;
    }
    if (mode === 'survive' && t < s0 + 20) return round2(1035.6 + (t - s0 - 5) * 0.01);
    if (mode === 'survive') return round2(pre - 1 - (t - s0 - 20) * 0.3);   // later: a fall → a later DOWN cross
    return round2(pre - 1 - (t - s0 - 5) * 0.05);
  } });
}
/* run one fixture symbol through the PRODUCTION mount; the quote inside a minute follows the
   row from open to close, with the intrabar spike visible to the quotes */
async function fixtureMount(rows, { stop = null, tickSec = 5, endHHMM = '15:45', feed = synthFeed(FIX_DAY), keep = false } = {}) {
  const W = new Map([['FIXA', { rows, daily: dailyFromRows(rows).map(({ day, open, high, low, close }) => ({ day, open, high, low, close })), today: rows.filter((r) => dayOf(r.ts) === FIX_DAY) }]]);
  return runMount(W, FIX_DAY, { stop, tickSec, endHHMM, trackBoard: true, feed, keep });
}
async function fixtureChecks() {
  const checks = [];
  const check = (id, protocol, pass, detail) => { checks.push({ id, protocol, pass: !!pass, detail }); };
  const sym = 'FIXA';

  /* F1 closed-candle door: at every second-resolution time inside a session, build() returns only
     bars whose end + lag ≤ now; a forming minute fed by ticks never reaches a closed bar */
  {
    const rows = fixtureRows({ seed: 3 });
    const past = rows.filter((r) => dayOf(r.ts) < FIX_DAY), today = rows.filter((r) => dayOf(r.ts) === FIX_DAY);
    const b = new C.CandleBuilder(cfg, sym); b.upsert1m(past);
    let violations = 0, evals = 0, k = 0, cum = 0;
    for (let T = at(FIX_DAY, '09:15', 1); T < at(FIX_DAY, '11:00'); T += 7000) {
      const add = []; while (k < today.length && today[k].ts + MIN <= T) { add.push(today[k]); cum += today[k].volume; k++; }
      if (add.length) b.upsert1m(add);
      const cur = today[k];
      if (cur && cur.ts <= T) b.onTick({ ts: T, ltp: round2(cur.open + (cur.close - cur.open) * ((T - cur.ts) / MIN) + 5), dayVolume: cum });   // a forming tick, deliberately off-price
      for (const tf of [3, 5, 15]) {
        const bars = b.build(tf, T); evals++;
        const last = bars[bars.length - 1];
        if (last && C.barEnd(last) + LAG > T) violations++;
      }
    }
    check('F1', '§1-2', violations === 0, `${evals} builds at 7-s steps 09:15-11:00 with a forming tick-built minute: ${violations} returned a bar that was not closed`);
  }

  /* F2/F3 intrabar cross on the FORMING 10:40-10:45 candle: revert → no card; survive → one card,
     stamped at the close (10:45), first emitted after 10:45:05 */
  const C0 = at(FIX_DAY, '10:40'), C1 = at(FIX_DAY, '10:45');
  for (const mode of ['revert', 'survive']) {
    const rows = intrabarRows(mode, 85);
    /* fixture validity: the FORMING candle (as of 10:42:40, REST minutes + the spike quote) shows a cross */
    const b = new C.CandleBuilder(cfg, sym);
    b.upsert1m(rows.filter((r) => r.ts + MIN <= C0 + 160e3));
    b.onTick({ ts: C0 + 160e3, ltp: 1035, dayVolume: null });
    const forming = b.build(5, C0 + 160e3, { includeForming: true });
    const fi = I.computeAll(forming, cfg).series;
    const formingCross = S.crossAt(fi.emaFast, fi.emaSlow, forming.length - 1);
    const batch = batchReplay(sym, FIX_DAY, rows, dailyFromRows(rows)).filter((e) => e.tf === 5 && e.barT === C0);
    const M = await fixtureMount(rows);
    const key = `${sym}:5:${C0}`;
    const card = M.ledger.get(key);
    const em = M.emitted.find((e) => e.k === key);
    if (mode === 'revert') {
      check('F2', '§22', formingCross === 'UP' && !card && batch.length === 0,
        `forming 10:40-10:45 candle at 10:42:40 crosses UP (fixture valid: ${formingCross}); it reverted by the close — live card for that bar: ${card ? card.cross + ' ' + card.state : 'none'}, batch replay: ${batch.length ? batch[0].cross : 'none'}`);
    } else {
      check('F3', '§23 §7', formingCross === 'UP' && card && card.cross === 'UP' && card.barEnd === C1 && em && em.at >= C1 + LAG && batch.length === 1,
        `survive: live card ${card ? card.cross : 'none'} bar ${card ? hm(card.barT) + '-' + hm(card.barEnd) : '-'} (cross_time = close ${card ? hm(card.barEnd) : '-'}), first emitted ${em ? hms(em.at) : '-'} (must be ≥ 10:45:05); batch replay ${batch.length ? batch[0].cross + ' ' + hm(batch[0].barEnd) : 'none'}`);
      const later = [...M.ledger.values()].filter((c) => c.barEnd > C1 && c.cross === 'DOWN').sort((p, q) => p.barEnd - q.barEnd);
      const first = M.firstLine.get(key);
      check('F4', '§24 §8', later.length >= 1 && first && card && JSON.stringify(cardSig(first)) === JSON.stringify(cardSig(card)),
        `a later reversal is a NEW event (${later.length} DOWN card(s) after 10:45: ${later.map((c) => c.tf + 'm ' + hm(c.barEnd)).join(', ')}); the 10:45 UP card is unchanged (first ledger line = last)`);
      /* §10: the 10:45 card's 15m vote = the latest 15m candle CLOSED by 10:45 (10:30-10:45), computed here
         independently from the rows */
      const t15 = card && card.components.find((c) => c.key === 'trend15');
      const s15 = rows.filter((r) => r.ts >= at(FIX_DAY, '10:30') && r.ts < C1);
      check('F5', '§10', t15 && t15.value && Math.abs(t15.value.close - s15[s15.length - 1].close) < 1e-9,
        `15m confirmation on the 10:45 card = closed 15m candle 10:30-10:45 (close ${s15[s15.length - 1].close}; card ${t15 && t15.value ? t15.value.close : '-'})`);
      const lines = M.lines.filter((c) => `${c.symbol}:${c.tf}:${c.barT}` === key);
      check('F6', '§11', card && lines.length >= 1 && lines.every((c) => c.state === card.state && c.score === card.score && JSON.stringify(c.components) === JSON.stringify(card.components)),
        `${lines.length} ledger line(s) for the 10:45 card; none rewrites its state/score/15m component after the 11:00 15m close`);
      /* §25 restart right after the confirmed cross */
      const R = await fixtureMount(rows, { stop: { at: at(FIX_DAY, '10:46', 2), resumeAt: at(FIX_DAY, '10:46', 2) } });
      const cmp = compareLedgers(M.ledger, R.ledger);
      const bA = M.boardNow && M.boardNow[0], bB = R.boardNow && R.boardNow[0];
      check('F7', '§25', cmp.onlyA.length === 0 && cmp.onlyB.length === 0 && cmp.changed.length === 0 && R.dupes === 0 && JSON.stringify(bA) === JSON.stringify(bB),
        `restart at 10:46:02: uninterrupted ${M.ledger.size} cards vs restarted ${R.ledger.size}; missing ${cmp.onlyA.length}, extra ${cmp.onlyB.length} ${cmp.onlyB.length ? '(' + cmp.onlyB.map(fmtKey).join('; ') + ')' : ''}, changed ${cmp.changed.length}, duplicate lines ${R.dupes}; board barsSince identical: ${JSON.stringify(bA) === JSON.stringify(bB)}`);
      /* §21 determinism ×3 */
      const M2 = await fixtureMount(rows), M3 = await fixtureMount(rows);
      check('F8', '§21', M.raw === M2.raw && M2.raw === M3.raw && M.raw.length > 0, `three replays of the fixture session through the live mount: ledger files byte-identical (${M.raw.length} bytes)`);
    }
  }
  /* F12 the protocol's own example: a cross that survives on the 10:30-10:35 candle must be
     reported at 10:35 by the LIVE loop (batch replay finds it) */
  {
    const rows = intrabarRows('survive', 75);
    const batch = batchReplay(sym, FIX_DAY, rows, dailyFromRows(rows)).filter((e) => e.tf === 5);
    const M = await fixtureMount(rows);
    const live5 = [...M.ledger.values()].filter((c) => c.tf === 5);
    const card = M.ledger.get(`${sym}:5:${at(FIX_DAY, '10:30')}`);
    const off15 = (e) => (minOf(e.barEnd) - cfg._derived.openMin) % 15 !== 0;
    check('F12', '§23 §26 (5m grid)', !!card && batch.length === live5.length,
      `batch replay: 5m crosses at ${batch.map((e) => hm(e.barEnd) + ' ' + e.cross).join(', ')}; live loop: ${live5.map((c) => hm(c.barEnd) + ' ' + c.cross).join(', ') || 'none'} — the 10:35 cross ${card ? 'was' : 'was NOT'} reported live. Live 5m bars evaluated only at 15-min boundaries: ${live5.every((c) => !off15(c))}; batch crosses off the 15-min grid: ${batch.filter(off15).length}`);
  }

  /* F9/F10 poison + truncation on the fixture, at every 3/5/15 close */
  {
    const rows = fixtureRows({ seed: 9 });
    const full = builderOf(sym, rows);
    const daily = S.dailyContext(dailyFromRows(rows), FIX_DAY, cfg);
    const ivAll = synthSrc(sym, FIX_DAY);
    let n = 0, pBad = 0, tBad = 0, book = 0; const ex = [];
    for (const { end, tfs } of closesOf(FIX_DAY)) {
      const T = end + LAG + 1000;
      const known = rows.filter((r) => r.ts + MIN <= T);
      const poison = rows.map((r) => (r.ts + MIN <= T ? r : { ...r, open: r.open * 2, high: r.high * 2.5, low: r.low * 0.5, close: r.close * 2, volume: r.volume * 99 }));
      const bP = builderOf(sym, poison), bT = builderOf(sym, known);
      const ivP = poisonSrc(ivAll, T), ivT = truncSrc(ivAll, T);
      for (const tf of [...new Set([...tfs, 15])]) {
        n++;
        const a = snapshot(full, sym, tf, T, daily, FIX_DAY, ivAll);
        const cp = classifyDiff(diff(a, snapshot(bP, sym, tf, T, daily, FIX_DAY, ivP), 0)), ct = classifyDiff(diff(a, snapshot(bT, sym, tf, T, daily, FIX_DAY, ivT), 0));
        if (cp.signal.length) { pBad++; if (ex.length < 3) ex.push({ kind: 'poison', T: hms(T), tf, d: cp.signal.slice(0, 2) }); }
        if (ct.signal.length) { tBad++; if (ex.length < 3) ex.push({ kind: 'truncation', T: hms(T), tf, d: ct.signal.slice(0, 2) }); }
        if (!cp.signal.length && !ct.signal.length && (cp.book.length || ct.book.length)) book++;
      }
    }
    check('F9', '§27', pBad === 0, `future-data poison (bars AND IV/OI observations) at ${n} (time, timeframe) points: ${pBad} signal-level outputs changed ${ex.length ? JSON.stringify(ex) : ''}`);
    check('F10', '§28', tBad === 0, `truncation at ${n} points: ${tBad} signal-level outputs changed (${book} points differ only in the closed-bar COUNT / float < 1e-6, from memory trimming)`);
  }

  /* F11 batch vs event-driven on the fixture (pure path) */
  {
    const rows = fixtureRows({ seed: 21 });
    const d = dailyFromRows(rows);
    const iv = synthSrc(sym, FIX_DAY);
    const A = batchReplay(sym, FIX_DAY, rows, d, iv), B = eventReplay(sym, FIX_DAY, rows, d, iv);
    const dd = diff(A, B, 1e-9);
    check('F11', '§26', A.length > 0 && dd.length === 0, `batch ${A.length} events vs point-in-time ${B.length} events: ${dd.length} differences`);
  }

  /* ── edge cases (§37) ── */
  /* E-gap: an 8% gap-up open — poison/truncation still clean and the first-bar cross is decided on closed bars */
  {
    const rows = fixtureRows({ seed: 13, gapPct: 8 });
    const d = dailyFromRows(rows);
    const iv = synthSrc(sym, FIX_DAY);
    const A = batchReplay(sym, FIX_DAY, rows, d, iv), B = eventReplay(sym, FIX_DAY, rows, d, iv);
    const first = A.find((e) => e.tf === 5);
    check('X1', '§37 large gap', diff(A, B, 1e-9).length === 0, `8% gap open: batch ${A.length} = event ${B.length}; first 5m cross ${first ? hm(first.barEnd) + ' ' + first.cross + ' ' + first.state + ' [' + first.blockedBy + ']' : 'none'}`);
  }
  /* E-equal: EMA9 == EMA21 exactly (flat prices), then a rise → exactly one UP cross at the first bar with EMA9 > EMA21 */
  {
    const bars = []; const day0 = '2026-07-01';
    for (let i = 0; i < 260; i++) { const c = i < 240 ? 500 : 500 + (i - 239) * 0.5; bars.push({ t: at(day0, '09:15') + i * 5 * MIN, tf: 5, day: day0, o: c, h: c, l: c, c, v: 100 }); }
    const e9 = I.ema(bars.map((x) => x.c), 9), e21 = I.ema(bars.map((x) => x.c), 21);
    const crosses = []; for (let i = 1; i < bars.length; i++) { const x = S.crossAt(e9, e21, i); if (x) crosses.push([i, x]); }
    check('X2', '§7 §37 EMA9 == EMA21', crosses.length === 1 && crosses[0][0] === 240 && crosses[0][1] === 'UP',
      `flat 240 bars (EMA9 and EMA21 are both exactly 500 in real arithmetic), then a rise from bar 240: expected ONE UP cross at bar 240; scanner crosses ${JSON.stringify(crosses)} — at bar 21 EMA9 = ${e9[21]}, EMA21 = ${e21[21]} (float rounding of 500·α + 500·(1−α)), so "EMA9 > EMA21" is decided on a ${(e9[21] - e21[21]).toExponential(1)} difference. crossAt() has no tolerance; crossGap passes it whenever ATR = 0 (flat bars, e.g. stale holiday quotes)`);
  }
  /* E-warm: a cross on the first bar after warm-up (index 199 = the 200th closed bar) vs one bar earlier */
  {
    const mk = (n) => { const c = []; for (let i = 0; i < n; i++) c.push(500); for (let i = 0; i < 30; i++) c.push(500 - i * 0.4); for (let i = 0; i < 30; i++) c.push(488 + i * 1.2); return c; };
    const probe = mk(40); const pe9 = I.ema(probe, 9), pe21 = I.ema(probe, 21);
    let ci = -1; for (let i = 41; i < probe.length; i++) if (S.crossAt(pe9, pe21, i) === 'UP') { ci = i; break; }
    const results = {};
    for (const [label, idx] of [['first warm bar', 199], ['last warm-up bar', 198]]) {
      const closes = mk(40 + (idx - ci));
      const bars = closes.map((c, i) => ({ t: at('2026-07-01', '09:15') + i * 5 * MIN, tf: 5, day: '2026-07-01', o: c, h: c + 0.2, l: c - 0.2, c, v: 100 }));
      const sl = bars.slice(0, idx + 1);
      const r = S.evaluate({ symbol: sym, kind: 'equity', tf: 5, bars: sl, ind: I.computeAll(sl, cfg), t15: null, daily: null, nowMs: C.barEnd(sl[idx]) + LAG, state: null, ctx: { banned: false, eventToday: false } }, cfg);
      results[label] = r ? { warmGate: r.card.gates.find((g) => g.id === 'warm').pass, state: r.card.state } : null;
    }
    check('X3', '§5 §37 first post-warm-up bar', results['first warm bar'] && results['first warm bar'].warmGate === true && results['last warm-up bar'] && results['last warm-up bar'].warmGate === false && results['last warm-up bar'].state === 'BLOCKED',
      `cross on closed bar #200 → warm gate ${JSON.stringify(results['first warm bar'])}; cross on bar #199 → ${JSON.stringify(results['last warm-up bar'])} (BLOCKED "warm", never a signal)`);
  }
  /* E-open / E-close / E-15m boundary: gate and context checks on the intrabar-survive session */
  {
    const rows = intrabarRows('survive');
    const b = builderOf(sym, rows);
    const ok = []; let bad = 0;
    for (const { end, tfs } of closesOf(FIX_DAY)) for (const tf of tfs) {
      const t15 = S.trendContext(b.build(15, end + LAG), end, cfg);
      if (!t15) continue;
      const lastEnd = t15.last.t + 15 * MIN;
      const expectEnd = at(FIX_DAY, '09:15') + Math.floor((end - at(FIX_DAY, '09:15')) / (15 * MIN)) * 15 * MIN;
      if (lastEnd > end || (dayOf(t15.last.t) === FIX_DAY && lastEnd !== expectEnd)) bad++;
      if (end === at(FIX_DAY, '10:30') || end === at(FIX_DAY, '10:36') || end === at(FIX_DAY, '10:35')) ok.push(`${tf}m bar ending ${hm(end)} → 15m ${hm(t15.last.t)}-${hm(lastEnd)}`);
    }
    check('X4', '§10 §37 15m boundary', bad === 0, `every 3/5/15 bar's 15m context is the latest CLOSED 15m candle (${bad} violations): ${[...new Set(ok)].join('; ')}`);
    const nearOpen = S.evaluate({ symbol: sym, kind: 'equity', tf: 5, bars: [{ t: 0, tf: 5, day: FIX_DAY, c: 1 }, { t: at(FIX_DAY, '09:20'), tf: 5, day: FIX_DAY, o: 1, h: 1, l: 1, c: 1 }],
      ind: { series: { emaFast: [1, 2], emaSlow: [2, 1], rsi: [null, null], adx: [null, null], plusDI: [null, null], minusDI: [null, null], stDir: [null, null], vwap: [null, null], relVol: [null, null], chop: [null, null], atr: [null, 1] }, warm: true, bars: 300 },
      t15: null, daily: null, nowMs: at(FIX_DAY, '09:25', 5), state: null, ctx: {} }, cfg);
    const timeGate = nearOpen && nearOpen.card.gates.find((g) => g.id === 'time');
    check('X5', '§37 near open', timeGate && timeGate.pass === false && nearOpen.card.state === 'BLOCKED', `cross on the 09:20-09:25 bar → time gate ${timeGate && timeGate.note}; state ${nearOpen && nearOpen.card.state}`);
  }
  /* E-stale: a decision computed long after the bar closed must WAIT with a reason (STALE DATA).
     Fix round 1: "too late" is §9's definition — the cross must be within the last 3 closed
     candles of its timeframe (config signals.maxBarsSinceCross = 2) — not the old 90-second age
     (the full-universe sweep can decide a bar a few minutes after its close; docs/199 rate math).
     So: 120 s after a 5m close (0 bars later) is still a valid decision; 16 min after (3 bars
     later) is STALE DATA. */
  {
    const rows = intrabarRows('survive', 85);
    const b = builderOf(sym, rows);
    const ev = (T) => {
      const bars = b.build(5, T).filter((x) => C.barEnd(x) <= at(FIX_DAY, '10:45'));
      return S.evaluate({ symbol: sym, kind: 'equity', tf: 5, bars, ind: I.computeAll(bars, cfg), t15: null, daily: null, nowMs: T, state: null, ctx: { banned: false, eventToday: false } }, cfg);
    };
    const r2 = ev(at(FIX_DAY, '10:45') + 120e3), r16 = ev(at(FIX_DAY, '11:01'));
    const g2 = r2 && r2.card.gates.find((x) => x.id === 'fresh'), g16 = r16 && r16.card.gates.find((x) => x.id === 'fresh');
    check('X6', '§38 STALE DATA (§9 window)', g2 && g2.pass === true && g16 && g16.pass === false && r16.card.state === 'BLOCKED' && (r16.card.waitReasons || []).includes('STALE DATA') && r16.card.barsSinceCross === 3,
      `120 s after the close → fresh: ${g2 && g2.note}; 16 min after (3 closed bars later) → ${g16 && g16.note}; state ${r16 && r16.card.state}, wait ${JSON.stringify(r16 && r16.card.waitReasons)}`);
  }
  /* E-missing candle: a 5m slot with no minute at all; the scanner computes straight across it */
  {
    const rows = fixtureRows({ seed: 17 }).filter((r) => !(dayOf(r.ts) === FIX_DAY && r.ts >= at(FIX_DAY, '11:00') && r.ts < at(FIX_DAY, '11:05')));
    const b = builderOf(sym, rows);
    const bars = b.build(5, at(FIX_DAY, '11:10', 5));
    const hasSlot = bars.some((x) => x.t === at(FIX_DAY, '11:00'));
    const after = bars[bars.length - 1];
    const ind = I.computeAll(bars, cfg);
    const flagged = hasSlot || after.gap === true || after.final === false || after.gapBefore === true;
    const fin = typeof b.finality === 'function' ? b.finality(after) : null;
    check('X7', '§37 no ticks in a candle / §38', flagged,
      flagged ? `the 11:00-11:05 slot is ${hasSlot ? 'present' : 'absent'}; the 11:05-11:10 bar carries gapBefore=${after.gapBefore} → finality ${JSON.stringify(fin)} (the live loop answers WAIT "${fin && fin.reason}" for it, no signal)`
        : `the 11:00-11:05 slot is absent (${hasSlot ? 'present' : 'absent'}); the 11:05-11:10 bar is evaluated directly after 10:55-11:00 with no WAIT reason and no gap flag (EMA9 ${round2(ind.last.emaFast)}). The protocol requires incomplete data → WAIT with the reason; the scanner has none.`);
  }
  /* E-single tick: a minute made of one quote → o=h=l=c, volume unknown → VWAP for the rest of the day null (by design) */
  {
    const b = new C.CandleBuilder(cfg, sym);
    b.onTick({ ts: at(FIX_DAY, '10:00', 10), ltp: 1000, dayVolume: 5000 });
    const one = b.bars1m()[0];
    check('X8', '§37 single-tick candle', one.o === 1000 && one.h === 1000 && one.l === 1000 && one.c === 1000 && one.v === null && b.build(5, at(FIX_DAY, '10:00', 30)).length === 0,
      `one quote → bar ${JSON.stringify({ o: one.o, h: one.h, l: one.l, c: one.c, v: one.v })}; not returned by build() until 10:05:05`);
  }
  /* E-late / out-of-order tick: a quote stamped inside an already CLOSED minute changes the bar silently */
  {
    const b = new C.CandleBuilder(cfg, sym);
    b.onTick({ ts: at(FIX_DAY, '10:34', 10), ltp: 1000, dayVolume: 100 });
    b.onTick({ ts: at(FIX_DAY, '10:34', 50), ltp: 1001, dayVolume: 200 });
    const before = b.build(5, at(FIX_DAY, '10:35', 6), { includeForming: true })[0];
    const snap = { ...before };
    b.onTick({ ts: at(FIX_DAY, '10:34', 30), ltp: 990, dayVolume: 150 });       // late, out of order, for a closed bar
    const afterB = b.build(5, at(FIX_DAY, '10:35', 7), { includeForming: true })[0];
    const lateLog = [];
    if (afterB.c === snap.c && afterB.l === snap.l) { b.onLate = (e) => lateLog.push(e.kind); b.onTick({ ts: at(FIX_DAY, '10:34', 20), ltp: 980, dayVolume: 160 }); }
    const unchanged = afterB.c === snap.c && afterB.l === snap.l;
    check('X9', '§3 §37 late / out-of-order tick', unchanged && lateLog.length === 1,
      unchanged ? `a quote stamped 10:34:30 arriving after a 10:34:50 quote (the 10:30-10:35 bar closed) left the bar ${JSON.stringify([snap.l, snap.c])} unchanged; a second late quote was reported to the LATE_TICK hook as ${JSON.stringify(lateLog)}. Quotes are display-only since fix round 1 (decisions need REST minutes); they are still stamped with the PC clock at poll time, not the exchange time`
        : `a quote stamped 10:34:30 arriving after the 10:30-10:35 bar closed changed it ${JSON.stringify([snap.l, snap.c])} → ${JSON.stringify([afterB.l, afterB.c])} with no LATE_TICK log; live quotes are stamped with the PC clock at poll time (index.js pollQuotes → onTick({ ts: t })), not the exchange time`);
  }
  /* X10 IV + OI as POINT-IN-TIME signal inputs (fix round 2; §15 §16 §17 §38). Composite: every part
     must pass. (a) pure snapshot at every minute: poison / truncation after T → identical;
     (b) an OI outage → missing exactly where the 15-min window needs it, never interpolated;
     (c) the production mount: every card's inputs as of its close, persisted, reloaded by a restart (F7);
     (d) mount poison after 11:00 → every card up to 11:00 identical; (e) mount truncation after 11:00 →
     identical up to 11:00, later WAIT; (f) no IV / no OI source → WAIT with the reason on every card;
     (g) news is beside the score only: changing it changes no decision. */
  {
    const parts = [];
    const part = (id, pass, detail) => parts.push({ id, pass: !!pass, detail });
    const T15 = cfg.ivoi.oi.windowMin * MIN, maxAge = cfg.ivoi.oi.maxAgeSec * 1000;
    {
      const src = synthSrc(sym, FIX_DAY);
      let n = 0, bad = 0, both = 0, first = null;
      for (let T = at(FIX_DAY, '09:16'); T <= at(FIX_DAY, '15:30'); T += MIN) {
        const a = JSON.stringify(IVOI.snapshot(src, T, cfg, FIX_DAY));
        n++;
        if (a !== JSON.stringify(IVOI.snapshot(poisonSrc(src, T), T, cfg, FIX_DAY)) || a !== JSON.stringify(IVOI.snapshot(truncSrc(src, T), T, cfg, FIX_DAY))) { bad++; if (!first) first = hm(T); }
        const o = JSON.parse(a); if (o.iv && o.oi) both++;
      }
      part('(a) pure poison/truncation', bad === 0 && both > 100, `${n} minutes 09:16-15:30, IV/OI after T poisoned (×3+40 / ×50, plus an IV stamped before T but known after it) or cut: ${bad} snapshots changed${first ? ' (first ' + first + ')' : ''}; ${both} had both inputs`);
    }
    {
      const src = synthSrc(sym, FIX_DAY);
      const g0 = at(FIX_DAY, '11:00'), g1 = at(FIX_DAY, '11:20');
      const gap = { ...src, ceObs: src.ceObs.filter((o) => o.t < g0 || o.t >= g1) };
      let n = 0, wrong = 0, missing = 0, interp = 0;
      for (let T = at(FIX_DAY, '10:45'); T <= at(FIX_DAY, '12:00'); T += MIN) {
        const sn = IVOI.snapshot(gap, T, cfg, FIX_DAY);
        const has = (lo, hi) => gap.ceObs.some((o) => o.t >= lo && o.t <= hi);
        const expectMissing = !has(T - maxAge, T) || !has(T - T15 - maxAge, T - T15);
        n++; if (!!sn.oiMissing !== expectMissing) wrong++; if (sn.oiMissing) missing++;
        if (sn.oi) { const c = sn.oi.ce; const o1 = gap.ceObs.find((o) => o.t === c.at), o0 = gap.ceObs.find((o) => o.t === c.prevAt); if (!o1 || !o0 || o1.oi !== c.now || o0.oi !== c.prev) interp++; }
      }
      part('(b) OI outage 11:00-11:20', wrong === 0 && interp === 0 && missing > 0, `${n} minutes: ${missing} OI DATA MISSING, exactly where the now / 15-min-ago window had no observation (${wrong} wrong); ${interp} values not equal to a real observation (no interpolation)`);
    }
    const rows = intrabarRows('survive', 85);
    const P = at(FIX_DAY, '11:00');
    const base = await fixtureMount(rows, { keep: true });
    {
      const cs = [...base.ledger.values()];
      const ok = cs.filter((c) => c.ivoi && c.ivoi.asOf === c.barEnd && (c.ivAt == null || (c.ivAt <= c.barEnd && c.ivKnownAt <= c.barEnd)) && (c.oiAt == null || c.oiAt <= c.barEnd) && (c.oiPrevAt == null || c.oiPrevAt <= c.barEnd - T15));
      const both = cs.filter((c) => c.ivAt != null && c.oiAt != null);
      const ivf = path.join(base.dir, 'iv-history', `iv-${FIX_DAY}.jsonl`), oif = path.join(base.dir, 'iv-history', `oi-${FIX_DAY}.jsonl`);
      const persisted = fs.existsSync(ivf) && fs.existsSync(oif);
      part('(c) production mount', cs.length > 0 && ok.length === cs.length && both.length > 0 && persisted,
        `${cs.length} cards, ${ok.length} with asOf = close and every input time ≤ close (OI prev ≤ close − 15 min), ${both.length} with both inputs (${both.map((c) => `${c.tf}m ${hm(c.barEnd)} ${c.cross} ${c.state} IV ${c.ivoi.iv.now}@${hm(c.ivAt)} OI tilt ${c.ivoi.oi.tiltPct}% ${hm(c.oiPrevAt)}→${hm(c.oiAt)}`).slice(0, 3).join('; ')}); observations persisted: ${persisted}; restart reload: see F7`);
      try { fs.rmSync(base.dir, { recursive: true, force: true }); } catch (_) { /* left for the OS */ }
    }
    const upTo = (M) => new Map([...M.ledger].filter(([, c]) => c.barEnd <= P));
    const after = (M) => new Map([...M.ledger].filter(([, c]) => c.barEnd > P));
    {
      const M = await fixtureMount(rows, { feed: synthFeed(FIX_DAY, { poisonAfter: P }) });
      const a = compareLedgers(upTo(base), upTo(M)), b = compareLedgers(after(base), after(M));
      part('(d) mount poison after 11:00', a.a > 0 && !a.onlyA.length && !a.onlyB.length && !a.changed.length && b.changed.length > 0,
        `cards ≤ 11:00: ${a.a} vs ${a.b}, changed ${a.changed.length}, missing ${a.onlyA.length}, extra ${a.onlyB.length}; after 11:00 the poison is visible (${b.changed.length} changed, e.g. ${b.changed.slice(0, 1).map((x) => fmtKey(x.k)).join('')})`);
    }
    {
      const M = await fixtureMount(rows, { feed: synthFeed(FIX_DAY, { stopAfter: P }) });
      const a = compareLedgers(upTo(base), upTo(M));
      const later = [...after(M).values()];
      part('(e) mount truncation after 11:00', a.a > 0 && !a.onlyA.length && !a.onlyB.length && !a.changed.length && later.every((c) => c.waitReasons.includes('OI DATA MISSING')),
        `cards ≤ 11:00 identical (${a.matched} of ${a.a}); ${later.length} later card(s) WAIT ${JSON.stringify([...new Set(later.flatMap((c) => c.waitReasons))])}`);
    }
    {
      const nI = await fixtureMount(rows, { feed: synthFeed(FIX_DAY, { noIv: true }) });
      const nO = await fixtureMount(rows, { feed: synthFeed(FIX_DAY, { noOi: true }) });
      const nN = await fixtureMount(rows, { feed: null });
      const all = (M, r) => M.ledger.size > 0 && [...M.ledger.values()].every((c) => c.state === 'BLOCKED' && c.waitReasons.includes(r));
      part('(f) no source → WAIT', all(nI, 'IV DATA MISSING') && all(nO, 'OI DATA MISSING') && all(nN, 'IV DATA MISSING') && all(nN, 'OI DATA MISSING'),
        `no IV: ${nI.ledger.size} cards all WAIT "IV DATA MISSING"; no OI in the quotes: ${nO.ledger.size} all WAIT "OI DATA MISSING"; no host and no contracts: ${nN.ledger.size} all WAIT both`);
    }
    {
      const b = builderOf(sym, rows);
      const bars = b.build(5, at(FIX_DAY, '10:45', 6)).filter((x) => C.barEnd(x) <= at(FIX_DAY, '10:45'));
      const ivoi = IVOI.snapshot(synthSrc(sym, FIX_DAY), at(FIX_DAY, '10:45'), cfg, FIX_DAY);
      const ev = (news) => S.evaluate({ symbol: sym, kind: 'equity', tf: 5, bars, ind: I.computeAll(bars, cfg), t15: null, daily: null, nowMs: at(FIX_DAY, '10:45', 6), state: null, ctx: { banned: false, eventToday: false, news, ivoi } }, cfg);
      const x = ev(null), y = ev({ score: 99, dir: '-', title: 'a headline published after the close' });
      const same = x && y && JSON.stringify([x.card.state, x.card.score, x.card.gates]) === JSON.stringify([y.card.state, y.card.score, y.card.gates]);
      part('(g) news beside only', same, `news null vs a strong opposite headline → state/score/gates identical (${x ? x.card.state : '-'}): news is shown beside the card, never an input`);
    }
    check('X10', '§15 §16 §17 §38 IV / OI point-in-time', parts.every((p) => p.pass), parts.map((p) => `${p.pass ? 'ok' : 'FAIL'} ${p.id}: ${p.detail}`).join(' | '));
  }
  return checks;
}

/* ═════════════════════════════ main ═════════════════════════════ */
async function main() {
  const args = process.argv.slice(2);
  const quick = args.includes('--quick');
  const outIdx = args.indexOf('--out');
  const outFile = outIdx >= 0 ? args[outIdx + 1] : path.join(ROOT, 'docs', '199-no-repaint-evidence.json');
  const t0 = Date.now();
  const log = (m) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${m}`);
  const result = { protocol: 'docs/198-NO-REPAINT-PROTOCOL.md', runAt: new Date().toISOString(), config: { finalizeLagSec: cfg.candles.finalizeLagSec, emaSeed: cfg.indicators.emaSeed, warmupMinBars: cfg.warmup.minBars, signalMin: cfg.timeframes.signalMin, trendMin: cfg.timeframes.trendMin, exactReadsPerBar: cfg.live.exactReadsPerBar, nearCrossAtr: cfg.live.nearCrossAtr, priorDaysSource: cfg.history.priorDaysSource } };

  log('fixtures (closed candle, intrabar revert/survive, 15m, restart, determinism, poison, truncation, edge cases)');
  result.fixtures = await fixtureChecks();
  for (const c of result.fixtures) log(`  ${c.pass ? 'PASS' : 'FAIL'} ${c.id} ${c.protocol}: ${c.detail.slice(0, 160)}`);
  if (quick) { console.log(JSON.stringify(result.fixtures, null, 1)); return; }

  log('session selection');
  result.sessions = classifySessions();
  const sessions = result.sessions.sessions;
  for (const s of sessions) log(`  ${s.label}: ${s.day} (gap ${(s.gap * 100).toFixed(2)}%, open→close ${(s.ret * 100).toFixed(2)}%, range ${(s.range * 100).toFixed(2)}%)`);

  log('§34 candle validation');
  result.candles = candleValidation(sessions);
  log('§6 §35 EMA / indicator validation');
  result.ema = emaValidation(sessions);
  log('§27 §28 future-data poison + truncation (24 symbols × 5 sessions × every 3/5/15 close)');
  result.lookAhead = lookAhead(sessions);
  log(`  ${result.lookAhead.evaluations} evaluations, poison fails ${result.lookAhead.poisonFail}, truncation fails ${result.lookAhead.truncFail}, bookkeeping-only ${result.lookAhead.bookkeepingOnly}`);
  log('§26 batch vs point-in-time + §21 determinism (pure path)');
  result.batchVsEvent = batchVsEvent(sessions);
  log(`  matched ${result.batchVsEvent.matched}, only batch ${result.batchVsEvent.onlyBatch}, only event ${result.batchVsEvent.onlyEvent}, changed ${result.batchVsEvent.changed}`);
  log('§21 live ledger vs replay of the same days');
  result.liveVsReplay = liveVsReplay();
  log(`  live ${result.liveVsReplay.liveCards}, matched ${result.liveVsReplay.matched}, live-only ${result.liveVsReplay.liveOnly}, replay-only ${result.liveVsReplay.replayOnly}`);
  log('§32 §33 ledger audit');
  result.ledger = ledgerAudit();
  const mountDays = [{ day: '2026-10-05', why: 'a live-ledger day (Dhan reference ends 15:14, as live)' }, ...sessions.filter((s) => s.day >= '2026-08-03').slice(0, 1).map((s) => ({ day: s.day, why: s.label }))];
  result.mount = [];
  for (const m of mountDays) {
    log(`live mount simulation ${m.day} (${m.why}) — 100 symbols, 11 runs`);
    const r = await mountSuite(m.day, refSymbols());
    r.why = m.why;
    result.mount.push(r);
    log(`  live ${r.live.cards} cards, exactSkipped ${r.live.exactSkipped}; live vs batch: only live ${r.liveVsBatch.onlyA}, only batch ${r.liveVsBatch.onlyB}, changed ${r.liveVsBatch.changed}; restart(gap) missing ${r.restartAfterGap.onlyA} extra ${r.restartAfterGap.onlyB} changed ${r.restartAfterGap.changed}; board repaints ${r.boardRepaint.events}`);
  }

  /* ── failures derived from the measured sections ── */
  const LA = result.lookAhead;
  if (LA.poisonFail || LA.truncFail) fail({ id: 'L1', protocol: '§27 §28', module: 'ema-scanner (see examples)', symbol: (LA.examples[0] || {}).sym, timestamp: (LA.examples[0] || {}).T,
    expected: 'identical output at T', actual: `poison ${LA.poisonFail}, truncation ${LA.truncFail}`, cause: 'see examples', severity: 'CRITICAL', fix: 'remove the dependency on data after T' });
  const BE = result.batchVsEvent;
  if (BE.onlyBatch || BE.onlyEvent || BE.changed) fail({ id: 'R1', protocol: '§26', module: 'ema-scanner/index.js replayStock() vs onBarClose() path', symbol: (BE.examples[0] || {}).sym, timestamp: (BE.examples[0] || {}).bar,
    expected: '100% same direction, candle, timestamp', actual: `only batch ${BE.onlyBatch}, only event ${BE.onlyEvent}, changed ${BE.changed}`, cause: 'see examples', severity: 'HIGH', fix: '' });
  if (!BE.determinism.identical) fail({ id: 'R2', protocol: '§21', module: 'ema-scanner', symbol: '', timestamp: '', expected: '3 identical replays', actual: 'differ', cause: '', severity: 'CRITICAL', fix: '' });
  const LR = result.liveVsReplay;
  /* scope 'historical': measured on data the PRE-FIX code wrote (data/ema-scanner/cards-*.jsonl up to
     2026-10-08, its warm cache and tail files). A re-run cannot change those files; they stay listed,
     and they do not decide the verdict of the CURRENT code (fix round 1). The current code is
     judged on the fixtures and the live-mount simulation, which run it. */
  if (LR.liveOnly || LR.replayOnly || LR.directionMismatch) fail({ id: 'R3', scope: 'historical', protocol: '§21 §26', module: 'ema-scanner/index.js live loop (pre-fix: exactReadsPerBar cap, near-cross screen on sampled bars, restarts) + warm-up vendor mix',
    symbol: `${LR.symbols} symbols`, timestamp: Object.keys(LR.days).join(', '),
    expected: 'live = replay (no signal mismatch)', actual: `${LR.liveCards} live cards vs replay: matched ${LR.matched}, live-only ${LR.liveOnly}, replay-only ${LR.replayOnly}, direction mismatch ${LR.directionMismatch}; EMA diff max ${LR.emaRelMax.toFixed(4)}% of price (${LR.emaOver005} > 0.05%)`,
    cause: 'the pre-fix live run evaluated only near-cross symbols and at most exactReadsPerBar (20) of them per bar close; the warm-up history mixed Upstox minutes and sampled tails',
    severity: 'CRITICAL', fix: 'fix round 1: every symbol at every bar close on FINAL candles, one vendor — to be re-measured on the first live days of the new code' });
  const LG = result.ledger;
  if (LG.conflictingDuplicates || LG.duplicateKeys) fail({ id: 'D1', scope: 'historical', protocol: '§33 §8', module: 'ema-scanner/index.js saveCard()/loadCards()', symbol: (LG.conflictExamples[0] || {}).k || '', timestamp: '',
    expected: 'no duplicate ids; a stored event never changes', actual: `${LG.duplicateKeys} duplicate keys (${LG.conflictingDuplicates} with a different cross/state/score) in the pre-fix ledger`, cause: 'two scanner processes appended to the same cards file at once (2026-09-30)', severity: 'HIGH', fix: 'fix round 1: scanner.lock single writer (a second process is refused — test/ema-scanner-live.test.js) and write-once ids' });
  const EVS = result.mount.map((m) => m.eventStore);
  const evBad = EVS.filter((e) => !e || e.withId !== e.events || e.idMatchesFields !== e.events || e.withBarsSinceCross !== e.events || e.duplicateIds);
  if (evBad.length) fail({ id: 'D2', protocol: '§33 §8 §29', module: 'ema-scanner/index.js onResult()/saveCard() + signals.js card', symbol: 'all', timestamp: result.mount.map((m) => m.day).join(', '),
    expected: 'stable id SYMBOL_<TF>M_<cross close ISO IST>_<BULL|BEAR> and bars_since_cross on every stored event, unique',
    actual: JSON.stringify(EVS), cause: 'see eventStore', severity: 'MEDIUM', fix: 'id + barsSinceCross on every card' });
  const tBad = EVS.filter((e) => !e || e.timestampsOrdered !== e.events);
  const lateBad = result.mount.filter((m) => m.restartAfterGap.catchUpRealTimestamps !== m.restartAfterGap.catchUpCards);
  if (tBad.length || lateBad.length) fail({ id: 'T1', protocol: '§32', module: 'ema-scanner/index.js onResult()', symbol: 'all', timestamp: result.mount.map((m) => m.day).join(', '),
    expected: 'candle close ≤ calcStartAt ≤ calcEndAt ≤ emittedAt on every event (real clock); catch-up events flagged late with their real time',
    actual: `events with ordered timestamps: ${EVS.map((e) => e && `${e.timestampsOrdered}/${e.events}`).join(', ')}; catch-up after a restart flagged late with real timestamps: ${result.mount.map((m) => `${m.restartAfterGap.catchUpRealTimestamps}/${m.restartAfterGap.catchUpCards}`).join(', ')}`,
    cause: 'see eventStore', severity: 'HIGH', fix: 'store calcStartAt, calcEndAt, emittedAt; late: true' });
  for (const m of result.mount) {
    if (m.liveVsBatch.onlyA || m.liveVsBatch.onlyB || m.liveVsBatch.changed) fail({ id: 'M1-' + m.day, protocol: '§26 §21', module: 'ema-scanner/index.js decideSymbol() (live) vs replayStock() (batch)',
      symbol: `${m.symbols} symbols`, timestamp: m.day, expected: 'live closed-candle execution = batch replay', actual: `live ${m.liveVsBatch.a} vs batch ${m.liveVsBatch.b}: missing live ${m.liveVsBatch.onlyB}, extra live ${m.liveVsBatch.onlyA}, changed ${m.liveVsBatch.changed} ${JSON.stringify(m.liveVsBatch.examples)}`,
      cause: 'see examples', severity: 'CRITICAL', fix: 'see examples' });
    const rg = m.restartAfterGap, ri = m.restartImmediate;
    if (ri.onlyA || ri.onlyB || ri.changed || ri.duplicates || rg.onlyA || rg.onlyB || rg.duplicates || rg.changedUnexplained.length) fail({ id: 'S1-' + m.day, protocol: '§25', module: 'ema-scanner/index.js decideSymbol() + engine-<day>.json',
      symbol: `${m.symbols} symbols`, timestamp: `${m.day} stop 11:02:20, resume 11:02:20 / 12:31:05`, expected: 'immediate restart: identical ledger; after a gap: the same events, no duplicate, nothing missing, and differences only on bars decided late (flagged) or downstream of them',
      actual: `immediate: missing ${ri.onlyA}, extra ${ri.onlyB}, changed ${ri.changed}, dup ${ri.duplicates}; after gap: missing ${rg.onlyA}, extra ${rg.onlyB}, changed ${rg.changed} (explained by late decisions ${rg.changedExplainedByLate}, unexplained ${rg.changedUnexplained.length}), dup ${rg.duplicates}`,
      cause: 'see examples', severity: 'HIGH', fix: 'see examples' });
    if (m.restLatency20s.cardsOnNonFinalCandle || m.restLatency20s.changed || m.restLatency20s.onlyA || m.restLatency20s.onlyB) fail({ id: 'N1-' + m.day, protocol: '§1-4 §8', module: 'ema-scanner/index.js decideSymbol() + candles.js finality()',
      symbol: (m.restLatency20s.nonFinalExamples[0] || {}).k || '', timestamp: m.day, expected: 'with the source 20 s late the scanner waits for the final candle; same ledger as with a punctual source',
      actual: `${m.restLatency20s.cardsOnNonFinalCandle} cards decided on a non-final candle; vs punctual: missing ${m.restLatency20s.onlyA}, extra ${m.restLatency20s.onlyB}, changed ${m.restLatency20s.changed}`,
      cause: 'see examples', severity: 'CRITICAL', fix: 'see examples' });
    const ro = m.exactReadOutage, rr = m.exactReadOutageThenRestart;
    if (ro.onlyA || !ro.waitsStaleData || rr.retroactiveNotFlaggedLate || rr.onlyA || rr.duplicates) fail({ id: 'O1-' + m.day, protocol: '§11 §38 §37 data pause', module: 'ema-scanner/index.js readAndDecide() / decideSymbol()',
      symbol: '', timestamp: `${m.day} 11:00-11:30 outage`, expected: 'an outage → WAIT "STALE DATA" for those bars, then the bars are decided when data returns, as NEW late events; a later restart adds nothing retroactively',
      actual: `missing ${ro.onlyA}, WAIT STALE DATA ${ro.waitsStaleData}, late decisions after the outage ${ro.lateAfterOutage}; with a 13:00 restart: missing ${rr.onlyA}, dup ${rr.duplicates}, decided > 15 min after close ${rr.retroactiveCount} of which NOT flagged late ${rr.retroactiveNotFlaggedLate}`,
      cause: 'see examples', severity: 'HIGH', fix: 'see examples' });
    if (m.noRestToday.cards) fail({ id: 'O2-' + m.day, protocol: '§1 §38', module: 'ema-scanner/index.js decideSymbol()', symbol: '', timestamp: m.day + ' 09:15-12:00', expected: 'no exchange candle → no signal', actual: `${m.noRestToday.cards} cards, labelled ${JSON.stringify(m.noRestToday.sources)}`, cause: 'see C6', severity: 'HIGH', fix: 'see C6' });
    if (m.boardRepaint.events) fail({ id: 'B1-' + m.day, protocol: '§8 §30', module: 'ema-scanner/index.js sideOf()/refreshBoard() (board "Last cross", barsSince)', symbol: (m.boardRepaint.examples[0] || {}).k || '', timestamp: (m.boardRepaint.examples[0] || {}).at || '',
      expected: 'a displayed cross never moves, flips or disappears', actual: `${m.boardRepaint.events} board repaints over the day ${JSON.stringify(m.boardRepaint.kinds)}`,
      cause: 'see examples', severity: 'HIGH', fix: 'the board shows decided (final, frozen) bars only' });
    if (!m.determinism.identicalLedgerFiles) fail({ id: 'R4-' + m.day, protocol: '§21', module: 'ema-scanner/index.js', symbol: '', timestamp: m.day, expected: 'byte-identical ledgers ×3', actual: 'differ', cause: '', severity: 'CRITICAL', fix: '' });
    if (m.alertTiming.emittedBeforeCloseOrLag) fail({ id: 'T2-' + m.day, protocol: '§32', module: 'ema-scanner', symbol: '', timestamp: m.day, expected: 'emit ≥ close + lag', actual: String(m.alertTiming.emittedBeforeCloseOrLag), cause: '', severity: 'CRITICAL', fix: '' });
    const iv = m.ivoi;
    if (!iv || iv.asOfIsClose !== iv.cards || iv.pointInTime !== iv.cards || !iv.withIv || !iv.withOi) fail({ id: 'X10-' + m.day, protocol: '§15 §16 §38', module: 'ema-scanner/ivoi.js + index.js decideSymbol()',
      symbol: `${m.symbols} symbols`, timestamp: m.day, expected: 'every card: IV/OI snapshot as of its close, every stored observation time ≤ the close (OI prev ≤ close − 15 min), and the inputs present where the host had them',
      actual: JSON.stringify(iv), cause: 'see actual', severity: 'HIGH', fix: 'see actual' });
    const g = m.grid;
    if (!g || g.fullyDecided !== g.symbolTfs || (g.cards5m > 0 && g.cards5mOff15 === 0)) fail({ id: 'G1-' + m.day, protocol: '§1 §21 §25 §26 (main timeframe)', module: 'ema-scanner/index.js sweep()/decideSymbol()',
      symbol: `${g ? g.symbols : '?'} symbols`, timestamp: m.day, expected: 'every symbol decides every bar of every timeframe at its own close (5m at every 5-minute close)',
      actual: g ? `${g.fullyDecided} of ${g.symbolTfs} symbol×timeframe series fully decided; 5m cards ${g.cards5m}, off the 15-min grid ${g.cards5mOff15}; ${JSON.stringify(g.notDecided)}` : 'no grid measurement',
      cause: 'see actual', severity: 'CRITICAL', fix: 'see actual' });
  }
  /* the pre-fix ledger's 5m grid (historical evidence of G1; the current code is judged above) */
  const G = LG.grid5m;
  if (G.liveExact && G.liveExactOn15 === G.liveExact) fail({ id: 'G1-ledger', scope: 'historical', protocol: '§1 §21 §25 §26 (main timeframe)', module: 'ema-scanner/index.js tick() (pre-fix: lastEnd on the 3-min grid + closedTfs())',
    symbol: 'every symbol', timestamp: 'data/ema-scanner/cards-*.jsonl up to 2026-10-08',
    expected: 'every closed 5-minute candle is evaluated at its close',
    actual: `${G.liveExactOn15} of ${G.liveExact} live 5m cards of the pre-fix ledger sit on a 15-min boundary`,
    cause: 'pre-fix: lastEnd stepped on the 3-minute grid', severity: 'CRITICAL', fix: 'fix round 1: one-minute grid (sweep + decideSymbol)' });
  for (const c of result.fixtures) if (!c.pass) {
    const map = {
      X10: { module: 'ema-scanner/ivoi.js + signals.js (gates oi, iv) + index.js decideSymbol() ctx', severity: 'HIGH', cause: 'see detail (fix round 2 wired IV and OI as point-in-time inputs)', fix: 'see detail' },
    }[c.id] || { module: 'ema-scanner', severity: 'HIGH', cause: 'see detail', fix: 'see detail' };
    fail({ id: c.id, protocol: c.protocol, symbol: 'FIXA (fixture)', timestamp: FIX_DAY, expected: 'protocol behaviour', actual: c.detail, ...map });
  }
  {
    const sigSrc = fs.readFileSync(path.join(ROOT, 'ema-scanner', 'signals.js'), 'utf8');
    const hasSlope = sigSrc.includes("gate('slowSlope'"), hasTrend = sigSrc.includes("gate('trend15'");
    const ok9 = cfg.signals.crossMinGapAtr >= 0.10 && cfg.signals.maxBarsSinceCross === 2 && hasSlope && hasTrend;
    result.p1 = { crossMinGapAtr: cfg.signals.crossMinGapAtr, maxBarsSinceCross: cfg.signals.maxBarsSinceCross, slowSlopeGate: hasSlope, trend15Gate: hasTrend };
    if (!ok9) fail({ id: 'P1', protocol: '§9', module: 'config/ema-scanner.json signals + ema-scanner/signals.js gates', symbol: 'all', timestamp: 'all',
      expected: 'validity gates: cross within the last 3 closed candles; |EMA9 − EMA21| ≥ 0.10 × ATR(14); EMA21 slope agrees; 15m trend agrees — all on closed data',
      actual: JSON.stringify(result.p1), cause: 'config/gates', severity: 'MEDIUM', fix: 'align §9' });
  }
  {
    const src = ['index.js', 'signals.js', 'candles.js'].map((f) => fs.readFileSync(path.join(ROOT, 'ema-scanner', f), 'utf8')).join('\n');
    const reasons = ['CANDLE NOT FINAL', '15M NOT CLOSED', 'STALE DATA', 'WARMUP INCOMPLETE', 'DATA GAP', 'SESSION END', 'OI DATA MISSING', 'IV DATA MISSING'];
    const present = reasons.filter((r) => src.includes(`'${r}'`));
    const finalFlag = src.includes('finality(bar)') && src.includes('freezeThrough(');
    result.k1 = { waitReasons: present, finalityAndFreeze: finalFlag, ivOiReasons: ['OI DATA MISSING', 'IV DATA MISSING'].filter((r) => present.includes(r)) };
    if (present.length !== reasons.length || !finalFlag) fail({ id: 'K1', protocol: '§2 §4 §38', module: 'ema-scanner/candles.js finality()/freezeThrough() + index.js decideSymbol()', symbol: 'all', timestamp: 'all',
      expected: 'a candle is FINAL when the source has served every minute; then frozen; WAIT "CANDLE NOT FINAL" until then; the §38 WAIT reasons', actual: JSON.stringify(result.k1),
      cause: 'design', severity: 'HIGH', fix: 'FINAL flag, freeze, WAIT reasons' });
  }

  NOT_TESTABLE.push(
    { req: '§3 late / duplicate / out-of-order TICKS by exchange timestamp', why: 'no raw tick stream is recorded anywhere (the scanner polls quotes every 2 s and stamps them with the PC clock; the Dhan WebSocket feed is not persisted). Fix round 1 made quotes display-only (a decision needs REST minutes) and the builder refuses + logs (LATE_TICK) an out-of-order or frozen-minute quote (fixture X9 passes) — but the exchange-timestamp behaviour itself cannot be replayed offline.' },
    { req: '§37 WebSocket reconnect', why: 'the scanner opens no WebSocket; the host quoteBatch may read the shared dhan-tick-feed, whose reconnects are not recorded. Untestable offline.' },
    { req: '§2/§4 the real source\'s "final" marker and REST publication latency', why: 'Dhan\'s REST publication latency for the last minute is not recorded. Fix round 1 no longer depends on it (a bar waits until every minute is served — simulated at 0 s and 20 s, N1), but the real latency, and how often Dhan revises a served minute, will only be known from the LATE_TICK log of the first live days.' },
    { req: '§30 click-to-chart opens the exact stored cross candle (browser behaviour)', why: 'fix round 1 adds tf + cross time to the deep link and a marker on that candle in chart-any.html; whether the browser shows it is a manual check (no headless browser run in this round).' },
    { req: '§21 live = replay for the live days with the SAME inputs', why: 'needs live days recorded by the fixed code; the existing ledger was written by the pre-fix code (R3, historical).' },
  );
  result.failures = FAIL;
  result.notTestable = NOT_TESTABLE;
  const current = FAIL.filter((f) => f.scope !== 'historical'), historical = FAIL.filter((f) => f.scope === 'historical');
  result.failuresCurrentCode = current.map((f) => f.id);
  result.failuresHistorical = historical.map((f) => f.id);
  result.verdict = current.length || NOT_TESTABLE.length ? 'PHASE 2 — FAIL' : 'PHASE 2 — PASS';
  result.verdictWhy = current.length ? `current-code failures: ${result.failuresCurrentCode.join(', ')}` + (NOT_TESTABLE.length ? `; plus ${NOT_TESTABLE.length} NOT TESTABLE requirements (§44 blockers)` : '')
    : NOT_TESTABLE.length ? `0 current-code failures; ${NOT_TESTABLE.length} requirements NOT TESTABLE offline, each a blocker under §44: ${NOT_TESTABLE.map((x) => x.req).join(' | ')}` : 'every check passes';
  fs.writeFileSync(outFile, JSON.stringify(result, null, 1));
  log(`${FAIL.length} failures (${current.length} current code: ${result.failuresCurrentCode.join(', ') || 'none'}; ${historical.length} historical ledger: ${result.failuresHistorical.join(', ') || 'none'}), ${NOT_TESTABLE.length} not testable → ${result.verdict}`);
  log(`evidence: ${outFile}`);
}

module.exports = { synthFeed, synthSrc, poisonSrc, truncSrc, mountFeed, fixtureChecks, snapshot, batchReplay, eventReplay, fixtureRows, intrabarRows, diff, classifyDiff, FIX_DAY,
  classifySessions, candleValidation, emaValidation, lookAhead, batchVsEvent, liveVsReplay, ledgerAudit, mountSuite, makeWorld, runMount, mountBatch, TEST_SYMS, refSymbols };
if (require.main === module) main().catch((e) => { console.error(e); process.exit(2); });
