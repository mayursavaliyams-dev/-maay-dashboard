'use strict';
/**
 * reversal-engine — PHASE 1E of PROMPT-OPTION-SYSTEM.md: TOP / BOTTOM reversals on CLOSED 5-minute candles
 * (15-minute market confirm), the success labels the spec defines, and the statistics the page shows.
 * docs/211-REVERSAL-ENGINE.md is the full write-up. Paper / research only — there is no order code here.
 *
 * THE CANDIDATE
 *   On a timeframe's closed bars, bar e is a TOP candidate when its high is the session high so far
 *   (>= every earlier bar of the same day) and the next bar c = e + 1 does not make a higher high; a BOTTOM
 *   candidate is the mirror. The decision is taken at the CLOSE of c (the confirmation candle), never earlier,
 *   and uses bars <= c only. Entry is the next candle's open (bar c + 1).
 *
 * THE TEN SIGNALS (points from the spec text; true / false / null — null = data missing, never 0 by guess)
 *    1 stretch          2  extreme ≥ reversal.vwap_stretch_atr × ATR from session VWAP, or beyond the
 *                         ± indicators.vwap_band_sd VWAP band
 *    2 emaStretch       1  extreme ≥ reversal.ema_stretch_atr × ATR from EMA(ema.slow)
 *    3 rsiDiv           2  RSI(indicators.rsi) divergence: the extreme beyond the latest same-day pivot
 *                         (a bar higher/lower than both neighbours) while RSI is not
 *    4 exhaustion       1  wick ≥ reversal.wick_min_pct % of the range (shooting star / hammer) or an
 *                         engulfing bar against the move
 *    5 climax           1  volume ≥ reversal.climax_vol_x × average of the previous indicators.vol_avg
 *                         bars AND the next candle's volume is lower
 *    6 oiWall           1  extreme within oi.wall_near_atr × ATR of the biggest CE wall (TOP) / PE wall
 *                         (BOTTOM) with CALL / PUT writing at that strike in the last oi.window_min
 *                         (writing-flow.js; only days the blast-watch ladder recorded OI)
 *    7 mismatch         1  OI-price mismatch spec type 1/4 (TOP) or 2/5 (BOTTOM) in the last oi.window_min
 *                         (oi-mismatch.js log; only days the live bot ran)
 *    8 failedBreakout   1  the ORB level or the session extreme before e broken by e, then a close back
 *                         inside on e or c (within reversal.failed_breakout_bars; no bar after c is read)
 *    9 confirmation     2  REQUIRED: c closes beyond e's opposite end AND the EMA(ema.fast) slope changes
 *                         sign from e to c
 *   10 market           1  NIFTY (an index: its own) 15-minute EMA fast/slow is NOT trending hard against:
 *                         hard = |gap| ≥ ema.min_gap_atr × ATR15 and the fast EMA still moving that way
 *   raw 0..14 (spec) → shown = clamp(round(raw × 10 / 14), 1, 10), sign − for TOP, + for BOTTOM.
 *   NOTE: the spec's points add up to 13, not 14 (2+1+2+1+1+1+1+1+2+1). The spec's /14 is applied as
 *   written, so the highest shown score is 9; the conflict is listed in docs/211 for the owner.
 *
 * SIDE   PUT (TOP) / CALL (BOTTOM) only if shown ≥ reversal.trade_min_score AND signal 9 is present
 *        (reversal.require_confirmation); else WAIT with the reason. Also WAIT: decision after
 *        reversal.block_after or before session.entry_start; a board meeting that day announced before
 *        09:15 (bt-data/board-meetings.json); fewer than candles.warmup_bars closed bars; a data gap.
 *
 * SUCCESS (labels; the spec's definitions)
 *   STOCK  +reversal.success_stock_atr × ATR in the reversal direction BEFORE reversal.fail_stock_atr × ATR
 *          against, within reversal.success_window_bars × candles.main_tf minutes and before
 *          session.square_off, walked on 1-minute bars from the entry minute. A minute that touches both
 *          counts as FAIL (the order inside a minute is unknown). MFE / MAE in ATR over the whole window.
 *   OPTION ATM and OTM1 premium +option_trade.partial_book_pct % BEFORE −option_trade.sl_pct %, before
 *          square-off. The ask is not recorded historically: entry = Black-Scholes at the next candle's
 *          open + option_trade.slippage_ticks ticks ("model"), with the previous evening's ATM IV from
 *          bhav. Costs via charges.js. Max multiple reached to square-off. The measured model optimism of
 *          docs/201 (+2.01 pp per trade) is reported as a second line.
 *
 * NUMBERS: every threshold is read from config/option-system.json through option-config.js. The constants
 * below are NOT thresholds: spec points, report buckets, exchange facts and two measured biases, each cited.
 * No broker call. No network. Closed candles only; a bar after the decision is never read.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const OC = require('./option-config.js');
const IND = require('./ema-scanner/indicators.js');
const CND = require('./ema-scanner/candles.js');
const ESC = require('./ema-scanner/config.js');
const { roundTripCharges } = require('./charges.js');
const { dataPath } = require('./data-paths.js');

const ROOT = __dirname;
const MIN = 60e3;

/* ── constants that are not thresholds (each cited) ───────────────────────────────────────────── */
/* spec §4 Phase 1E, signal list: the points written beside each signal (1 where none is written) */
const POINTS = Object.freeze({ stretch: 2, emaStretch: 1, rsiDiv: 2, exhaustion: 1, climax: 1, oiWall: 1, mismatch: 1, failedBreakout: 1, confirmation: 2, market: 1 });
const SIGNALS = Object.freeze(Object.keys(POINTS));
const SIGNAL_NO = Object.freeze({ stretch: 1, emaStretch: 2, rsiDiv: 3, exhaustion: 4, climax: 5, oiWall: 6, mismatch: 7, failedBreakout: 8, confirmation: 9, market: 10 });
const RAW_MAX_SPEC = 14;            // spec text "Raw 0–14 → shown 1–10" (the points sum to 13 — docs/211 §conflicts)
/* spec §4 Phase 1E breakdown "time of day" */
const TIME_BUCKETS = Object.freeze([['09:30', '11:00'], ['11:00', '13:00'], ['13:00', '14:30']]);
/* NSE option tick (contract specification; instrument-registry verifies the same ₹0.05 for every index) */
const OPTION_TICK = 0.05;
/* Black-Scholes risk-free rate — copied with bs()/iv() from bt-greek-buy-12y-stocks.js */
const RISK_FREE = 0.065;
/* docs/201 §5: model gross minus real gross, mean over 37 real-price trades (the model was optimistic) */
const MODEL_BIAS_PP = 2.01;
/* docs/201 §2 pre-registered base cost for stock options (route D measured ATM spreads ~4%) — a stress line */
const STRESS_COST_PCT = 4;
/* bt-opening-drive.js / tools/opening-drive-forward.js: an ATM leg must have traded ≥ 25 contracts for its
   bhav close to give the evening IV (same rule as docs/201, so the model is the measured one) */
const IV_MIN_TRADED = 25;
/* T197 (S3 2273c36a): Dhan stock 1-min is back-adjusted for LATER splits/bonuses, bhav-stocks is raw → an entry
   price / bhav evening spot outside this band means the two are on different bases: no option label, never rebased
   (same band as the opening-drive and 12-month scanner backtests) */
const BASIS_LO = 0.8, BASIS_HI = 1.25;
/* oi-mismatch.js type numbers → the spec §1C numbers the reversal signal names */
const MISMATCH_FOR = Object.freeze({ TOP: ['shortCovering', 'callWritingRally'], BOTTOM: ['longUnwinding', 'putWritingFall'] });
const Z_OF_CI = Object.freeze({ wilson95: 1.959963984540054 });

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const r2 = (v) => (isNum(v) ? Math.round(v * 100) / 100 : null);
const r3 = (v) => (isNum(v) ? Math.round(v * 1000) / 1000 : null);
const r4 = (v) => (isNum(v) ? Math.round(v * 1e4) / 1e4 : null);
const minOf = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/* ── config (read every call: a saved change applies to the next scan) ───────────────────────── */
function conf() {
  return {
    rev: OC.get('reversal'), ind: OC.get('indicators'), stats: OC.get('stats'), opt: OC.get('option_trade'),
    session: OC.get('session'), candles: OC.get('candles'), ema: OC.get('ema'), oi: OC.get('oi'), universe: OC.get('universe'),
  };
}
function escConf() { return ESC.load(); }

OC.registerConsumer('reversal-engine', [
  ...['vwap_stretch_atr', 'ema_stretch_atr', 'wick_min_pct', 'climax_vol_x', 'failed_breakout_bars', 'trade_min_score', 'require_confirmation', 'block_after', 'success_stock_atr', 'fail_stock_atr', 'success_window_bars']
    .map((k) => ({ key: `reversal.${k}`, target: `reversal-engine ${k}`, status: 'wired', applies: 'next scan' })),
  ...['atr', 'rsi', 'vol_avg', 'vwap_band_sd'].map((k) => ({ key: `indicators.${k}`, target: `reversal-engine ${k}`, status: 'wired', applies: 'next scan' })),
  ...['min_samples_for_pct', 'ci', 'paper_rolling_days', 'backtest_months', 'wf_train_months', 'wf_test_months'].map((k) => ({ key: `stats.${k}`, target: `reversal-engine / bt-reversal-wf ${k}`, status: 'wired', applies: 'next scan' })),
  ...['capital_per_trade', 'strikes', 'sl_pct', 'partial_book_pct', 'slippage_ticks'].map((k) => ({ key: `option_trade.${k}`, target: `reversal-engine option label ${k}`, status: 'wired', applies: 'next scan', note: k === 'partial_book_pct' ? 'the spec\'s +40% option success = partial-book level' : '' })),
  ...['entry_start', 'square_off'].map((k) => ({ key: `session.${k}`, target: `reversal-engine ${k}`, status: 'wired', applies: 'next scan' })),
  ...['main_tf', 'confirm_tf', 'warmup_bars'].map((k) => ({ key: `candles.${k}`, target: `reversal-engine ${k}`, status: 'wired', applies: 'next scan' })),
  ...['fast', 'slow', 'seed', 'min_gap_atr'].map((k) => ({ key: `ema.${k}`, target: `reversal-engine ${k}`, status: 'wired', applies: 'next scan', note: k === 'min_gap_atr' ? 'market filter: "trending hard" = EMA gap ≥ this × ATR(15-min)' : '' })),
  ...['wall_near_atr', 'window_min'].map((k) => ({ key: `oi.${k}`, target: `reversal-engine signals 6/7 ${k}`, status: 'wired', applies: 'next scan' })),
  { key: 'universe.include_next_expiry_if_days_left_le', target: 'reversal-engine option expiry pick', status: 'wired', applies: 'next scan' },
]);

/* ════════════════════════════════════════════════════════════════════════════════════════════════
   1. STATISTICS
   ════════════════════════════════════════════════════════════════════════════════════════════════ */
/** Wilson score interval for k successes of n → [lo, hi] as fractions, or [null, null] for n = 0. */
function wilson(k, n, ci) {
  if (!(n > 0)) return [null, null];
  const z = Z_OF_CI[ci || conf().stats.ci];
  if (!isNum(z)) throw new Error(`reversal-engine: unknown ci ${ci}`);
  const p = k / n, den = 1 + (z * z) / n, c = (p + (z * z) / (2 * n)) / den;
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / den;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}
/** "58% (n=214, 51–64%)" or "Not enough data (n=12)" — the n < stats.min_samples_for_pct rule. */
function pctCell(k, n, C = conf()) {
  if (!(n >= C.stats.min_samples_for_pct)) return { k, n, pct: null, lo: null, hi: null, enough: false, text: `Not enough data (n=${n})` };
  const [lo, hi] = wilson(k, n, C.stats.ci);
  const pct = (100 * k) / n;
  return { k, n, pct: r2(pct), lo: r2(lo * 100), hi: r2(hi * 100), enough: true, text: `${Math.round(pct)}% (n=${n}, ${Math.round(lo * 100)}–${Math.round(hi * 100)}%)` };
}
function profitFactor(rs) {
  let win = 0, loss = 0;
  for (const r of rs) { if (r > 0) win += r; else if (r < 0) loss -= r; }
  if (loss === 0) return { pf: null, note: win > 0 ? 'no losing trade' : 'no trade with a result' };
  return { pf: r3(win / loss), note: null };
}
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
function median(a) { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }

/**
 * Summary of labelled trades: stock success, ATM and OTM1 option success (+ Wilson), expectancy (avg R after
 * costs), profit factor, the docs/201 bias-adjusted and stressed variants, median max multiple.
 * trade = { stock: { outcome, R, mfe, mae }, opt: { ATM: { outcome, R, maxMult }, OTM1: {...} } }
 */
function summarise(trades, C = conf()) {
  const st = trades.filter((t) => t.stock && t.stock.outcome);
  const out = { n: trades.length, days: new Set(trades.map((t) => t.day)).size, stock: null, ATM: null, OTM1: null };
  if (st.length) {
    const Rs = st.map((t) => t.stock.R).filter(isNum);
    out.stock = { ...pctCell(st.filter((t) => t.stock.outcome === 'success').length, st.length, C), avgR: r3(mean(Rs)), ...pfOf(Rs), avgMfe: r3(mean(st.map((t) => t.stock.mfe).filter(isNum))), avgMae: r3(mean(st.map((t) => t.stock.mae).filter(isNum))), note: 'underlying move in R (risk = fail_stock_atr × ATR), before costs — not a tradable P&L' };
  }
  for (const leg of ['ATM', 'OTM1']) {
    const L = trades.map((t) => t.opt && t.opt[leg]).filter((o) => o && o.outcome);
    if (!L.length) continue;
    const R = L.map((o) => o.R), Ra = L.map((o) => o.R - MODEL_BIAS_PP / C.opt.sl_pct), Rs = L.map((o) => o.R - STRESS_COST_PCT / C.opt.sl_pct);
    /* max drawdown of the cumulative R, trades taken in decision order (1 trade = 1 R of risk) */
    const ordered = trades.filter((t) => t.opt && t.opt[leg] && t.opt[leg].outcome).sort((a, b) => (a.decisionMs || 0) - (b.decisionMs || 0));
    let cum = 0, peak = 0, dd = 0;
    for (const t of ordered) { cum += t.opt[leg].R; if (cum > peak) peak = cum; if (peak - cum > dd) dd = peak - cum; }
    out[leg] = { ...pctCell(L.filter((o) => o.outcome === 'success').length, L.length, C), avgR: r3(mean(R)), ...pfOf(R), totalR: r3(cum), maxDdR: r3(dd),
      adj: { avgR: r3(mean(Ra)), ...pfOf(Ra), note: `model minus ${MODEL_BIAS_PP} pp per trade (docs/201 measured optimism)` },
      stress: { avgR: r3(mean(Rs)), ...pfOf(Rs), note: `extra ${STRESS_COST_PCT}% of premium per round trip (docs/201 base cost)` },
      medianMaxMult: r3(median(L.map((o) => o.maxMult).filter(isNum))), capitalTooLow: L.filter((o) => o.capitalTooLow).length };
  }
  return out;
}
function pfOf(rs) { const p = profitFactor(rs); return { pf: p.pf, pfNote: p.note }; }

/** "Stock 58% (n=214, 51–64%) | Option 41% (n=214, 35–48%)" */
function successLine(sum) {
  const s = sum && sum.stock ? sum.stock.text : 'Not enough data (n=0)';
  const o = sum && sum.ATM ? sum.ATM.text : 'Not enough data (n=0)';
  return `Stock ${s} | Option ${o}`;
}

/* ════════════════════════════════════════════════════════════════════════════════════════════════
   2. THE SCAN
   ════════════════════════════════════════════════════════════════════════════════════════════════ */
function seriesOf(bars, C, esc) {
  const closes = bars.map((b) => b.c);
  return {
    emaF: IND.ema(closes, C.ema.fast, C.ema.seed),
    emaS: IND.ema(closes, C.ema.slow, C.ema.seed),
    atr: IND.atr(bars, C.ind.atr),
    rsi: IND.rsi(closes, C.ind.rsi),
    band: IND.vwapBands(bars, C.ind.vwap_band_sd, esc.indicators.vwapSource),
    vol: IND.volume(bars, C.ind.vol_avg),
  };
}

/** The 15-minute market context (NIFTY, or the index itself): closed confirm_tf bars + EMA fast/slow + ATR. */
function prepareMarket(bars1m, C = conf(), esc = escConf(), sym = 'NIFTY', tfBars = null) {
  const tf = C.candles.confirm_tf;
  const bars = tfBars || CND.aggregate(bars1m, tf, esc);
  const closes = bars.map((b) => b.c);
  return { sym, tf, bars, emaF: IND.ema(closes, C.ema.fast, C.ema.seed), emaS: IND.ema(closes, C.ema.slow, C.ema.seed), atr: IND.atr(bars, C.ind.atr) };
}
/** Market state at decision time: the last confirm_tf bar CLOSED by then, on the same day. */
function marketState(M, decisionMs, day, C) {
  if (!M || !M.bars.length) return { v: null, why: 'no market data' };
  let lo = 0, hi = M.bars.length - 1, j = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (M.bars[mid].t + M.tf * MIN <= decisionMs) { j = mid; lo = mid + 1; } else hi = mid - 1; }
  if (j < 1 || M.bars[j].day !== day) return { v: null, why: `${M.sym} ${M.tf}-min data not available for ${day}` };
  const f = M.emaF[j], s = M.emaS[j], fp = M.emaF[j - 1], a = M.atr[j];
  if (!isNum(f) || !isNum(s) || !isNum(fp) || !isNum(a)) return { v: null, why: `${M.sym} ${M.tf}-min EMA/ATR warming up` };
  const gap = f - s, slope = f - fp;
  const hard = Math.abs(gap) >= C.ema.min_gap_atr * a && Math.sign(slope) === Math.sign(gap) && gap !== 0 ? (gap > 0 ? 'UP' : 'DOWN') : null;
  return { v: true, hard, gapAtr: r3(gap / a), slope: r4(slope), at: M.bars[j].t, why: hard ? `${M.sym} ${M.tf}-min trending ${hard} (gap ${r2(gap / a)} ATR)` : `${M.sym} ${M.tf}-min flat or turning` };
}

/** Event days per symbol from bt-data/board-meetings.json: meeting that day, announced before 09:15 IST. */
let _events = null;
function eventDays(file = path.join(ROOT, 'bt-data', 'board-meetings.json')) {
  if (_events && _events.file === file) return _events.map;
  const map = new Map();
  let rows = [];
  try { rows = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { rows = []; }
  for (const r of rows) {
    if (!r || !r.sym || !r.meetingDate || !r.announcedAt) continue;
    const ann = Date.parse(r.announcedAt), open = Date.parse(`${r.meetingDate}T09:15:00+05:30`);
    if (!isNum(ann) || !(ann < open)) continue;
    let s = map.get(r.sym); if (!s) { s = new Map(); map.set(r.sym, s); }
    s.set(r.meetingDate, r.isResults ? 'results' : (r.purpose || 'board meeting'));
  }
  _events = { file, map, rows: rows.length };
  return map;
}

/**
 * Scan one symbol on one timeframe.
 * @param {object} p
 *   sym, kind 'STOCK'|'INDEX', bars1m [{t,o,h,l,c,v}] (several days: the warm-up comes from them),
 *   tf (minutes), market (prepareMarket() or null), events (Map day → label, or null),
 *   wall(q) / mismatch(q) providers → { v: true|false|null, why } (null provider → signal null),
 *   days (Set of days to emit rows for; default all), nowMs (only bars closed by then), onlyConfirmed.
 * @returns {object[]} rows, oldest first
 */
function scanSymbol(p, C = conf(), esc = escConf()) {
  const { sym, kind = 'STOCK', tf, market = null, events = null, wall = null, mismatch = null, days = null, onlyConfirmed = false } = p;
  const nowMs = isNum(p.nowMs) ? p.nowMs : Infinity;
  const all = p.tfBars || CND.aggregate(p.bars1m, tf, esc);
  const bars = Number.isFinite(nowMs) ? CND.closedBars(all, nowMs, esc) : all;
  const n = bars.length;
  if (n < 3) return [];
  const S = seriesOf(bars, C, esc);
  const byDay = new Map();
  for (const b of p.bars1m) { const d = CND.istParts(b.t, esc).day; let a = byDay.get(d); if (!a) { a = []; byDay.set(d, a); } a.push(b); }
  const orbOf = new Map();
  const rows = [];
  let dayStart = 0;
  for (let e = 0; e < n - 1; e++) {
    if (e === 0 || bars[e].day !== bars[e - 1].day) dayStart = e;
    const c = e + 1;
    if (bars[c].day !== bars[e].day) continue;
    const day = bars[e].day;
    if (days && !days.has(day)) continue;
    let dayHi = -Infinity, dayLo = Infinity;
    for (let i = dayStart; i < e; i++) { if (bars[i].h > dayHi) dayHi = bars[i].h; if (bars[i].l < dayLo) dayLo = bars[i].l; }
    for (const type of ['TOP', 'BOTTOM']) {
      const top = type === 'TOP';
      const isExtreme = top ? bars[e].h >= dayHi && bars[c].h <= bars[e].h : bars[e].l <= dayLo && bars[c].l >= bars[e].l;
      if (!isExtreme) continue;
      if (!orbOf.has(day)) orbOf.set(day, CND.orb(byDay.get(day) || [], day, esc));
      const row = evaluate({ sym, kind, tf, bars, S, e, c, dayStart, type, dayHi, dayLo, orb: orbOf.get(day), market, events, wall, mismatch, byDay }, C, esc);
      if (onlyConfirmed && row.signals.confirmation.v !== true) continue;
      rows.push(row);
    }
  }
  return rows;
}

/** raw points → shown 1-10 (spec: clamp(round(raw × 10 / max), 1, 10)) */
function shownOf(raw, max = RAW_MAX_SPEC) { return Math.min(10, Math.max(1, Math.round((raw * 10) / max))); }

function evaluate(x, C, esc) {
  const { sym, kind, tf, bars, S, e, c, dayStart, type, dayHi, dayLo, orb, market, events, wall, mismatch } = x;
  const top = type === 'TOP', d = top ? -1 : +1;          // d = the reversal direction
  const B = bars[e], K = bars[c], day = B.day;
  const decisionMs = K.t + tf * MIN;
  const ext = top ? B.h : B.l;
  const atr = S.atr[e], vw = S.band.vwap[e], sd = S.band.sd[e], up = S.band.upper[e], lw = S.band.lower[e];
  const sig = {};
  const set = (k, v, why, extra) => { sig[k] = { v, why, ...(extra || {}) }; };

  /* 1 stretch */
  {
    const partA = isNum(vw) && isNum(atr) ? (top ? ext - vw : vw - ext) >= C.rev.vwap_stretch_atr * atr : null;
    const partB = isNum(up) && isNum(lw) ? (top ? ext > up : ext < lw) : null;
    const v = partA === true || partB === true ? true : partA === null && partB === null ? null : false;
    set('stretch', v, v === null ? 'no VWAP (no volume) or ATR warming up' : `${r2(isNum(vw) && isNum(atr) ? (ext - vw) / atr : null)} ATR from VWAP${partB ? `, beyond ${C.ind.vwap_band_sd} SD band` : ''}`,
      { distAtr: isNum(vw) && isNum(atr) ? r3((ext - vw) / atr) : null });
  }
  /* 2 EMA stretch */
  {
    const es = S.emaS[e];
    const v = isNum(es) && isNum(atr) ? (top ? ext - es : es - ext) >= C.rev.ema_stretch_atr * atr : null;
    set('emaStretch', v, v === null ? 'EMA/ATR warming up' : `${r2((ext - es) / atr)} ATR from EMA${C.ema.slow}`);
  }
  /* 3 RSI divergence against the latest same-day pivot before e (pivot needs its right neighbour ≤ e − 1) */
  {
    let p = -1;
    for (let i = e - 2; i >= dayStart + 1; i--) {
      const piv = top ? bars[i].h > bars[i - 1].h && bars[i].h > bars[i + 1].h : bars[i].l < bars[i - 1].l && bars[i].l < bars[i + 1].l;
      if (piv) { p = i; break; }
    }
    if (!isNum(S.rsi[e])) set('rsiDiv', null, 'RSI warming up');
    else if (p < 0) set('rsiDiv', false, 'no earlier pivot today');
    else if (!isNum(S.rsi[p])) set('rsiDiv', null, 'RSI warming up at the pivot');
    else {
      const v = top ? B.h > bars[p].h && S.rsi[e] < S.rsi[p] : B.l < bars[p].l && S.rsi[e] > S.rsi[p];
      set('rsiDiv', v, `pivot ${hm(CND.istParts(bars[p].t, esc).minOfDay)} RSI ${r2(S.rsi[p])} → ${r2(S.rsi[e])}`, { pivotT: bars[p].t, pivotPrice: top ? bars[p].h : bars[p].l, rsiPivot: r2(S.rsi[p]), rsiNow: r2(S.rsi[e]) });
    }
  }
  /* 4 exhaustion candle */
  {
    const range = B.h - B.l;
    const wick = top ? B.h - Math.max(B.o, B.c) : Math.min(B.o, B.c) - B.l;
    const wickOk = range > 0 && wick >= (C.rev.wick_min_pct / 100) * range;
    const P = e > dayStart ? bars[e - 1] : null;
    const engulf = !!P && (top ? P.c > P.o && B.c < B.o && B.o >= P.c && B.c <= P.o : P.c < P.o && B.c > B.o && B.o <= P.c && B.c >= P.o);
    set('exhaustion', wickOk || engulf, wickOk ? `${top ? 'shooting star' : 'hammer'}: wick ${r2((100 * wick) / range)}% of range` : engulf ? `${top ? 'bearish' : 'bullish'} engulfing` : range > 0 ? `wick ${r2((100 * wick) / range)}% of range` : 'zero range');
  }
  /* 5 volume climax */
  {
    const rel = S.vol.rel[e];
    const v = isNum(rel) && isNum(B.v) && isNum(K.v) ? rel >= C.rev.climax_vol_x && K.v < B.v : null;
    set('climax', v, v === null ? 'no volume' : `volume ${r2(rel)}× avg${C.ind.vol_avg}, next ${K.v < B.v ? 'lower' : 'not lower'}`, { relVol: r2(rel) });
  }
  /* 6 OI wall, 7 mismatch — providers (null provider = not available) */
  const q = { sym, kind, type, day, extreme: ext, atr, eStartMs: B.t, decisionMs };
  {
    let w = null; try { w = wall ? wall(q, C) : null; } catch (err) { w = { v: null, why: 'wall provider error: ' + err.message }; }
    set('oiWall', w ? w.v : null, w ? w.why : 'no OI wall data for this day (writing-flow records live days only)', w && w.wall !== undefined ? { wall: w.wall } : null);
    let m = null; try { m = mismatch ? mismatch(q, C) : null; } catch (err) { m = { v: null, why: 'mismatch provider error: ' + err.message }; }
    set('mismatch', m ? m.v : null, m ? m.why : 'no OI-price mismatch log for this day (oi-mismatch records live days only)', m && m.typeId ? { typeId: m.typeId } : null);
  }
  /* 8 failed breakout: ORB level, or the session extreme before e */
  {
    const levels = [];
    const orbEndMs = orb ? CND.istMs(day, esc._derived.orbEndMin, esc) : null;
    if (orb && orb.complete && B.t >= orbEndMs) levels.push(['ORB', top ? orb.high : orb.low]);
    if (e > dayStart) levels.push(['day', top ? dayHi : dayLo]);
    let hit = null;
    for (const [name, L] of levels) {
      const broke = top ? B.h > L : B.l < L;
      const backIn = top ? B.c < L || (c - e <= C.rev.failed_breakout_bars && K.c < L) : B.c > L || (c - e <= C.rev.failed_breakout_bars && K.c > L);
      if (broke && backIn) { hit = { name, L }; break; }
    }
    set('failedBreakout', hit ? true : levels.length ? false : null, hit ? `${hit.name} ${top ? 'high' : 'low'} ${r2(hit.L)} broken, closed back inside` : levels.length ? 'no failed breakout' : 'first bar of the day and no ORB yet');
  }
  /* 9 confirmation */
  {
    const s0 = isNum(S.emaF[e]) && isNum(S.emaF[e - 1]) ? S.emaF[e] - S.emaF[e - 1] : null;
    const s1 = isNum(S.emaF[c]) ? S.emaF[c] - S.emaF[e] : null;
    const closeOk = top ? K.c < B.l : K.c > B.h;
    const slopeOk = s0 === null || s1 === null ? null : top ? s0 > 0 && s1 < 0 : s0 < 0 && s1 > 0;
    const v = slopeOk === null ? (closeOk ? null : false) : closeOk && slopeOk;
    set('confirmation', v, `close ${r2(K.c)} ${closeOk ? 'beyond' : 'not beyond'} ${top ? 'low' : 'high'} ${r2(top ? B.l : B.h)}; EMA${C.ema.fast} slope ${slopeOk === null ? 'warming up' : slopeOk ? 'turned' : 'did not turn'}`);
  }
  /* 10 market filter */
  {
    const m = marketState(market, decisionMs, day, C);
    set('market', m.v === null ? null : top ? m.hard !== 'UP' : m.hard !== 'DOWN', m.why);
  }

  /* score */
  let raw = 0, avail = 0;
  const hits = [];
  for (const k of SIGNALS) { if (sig[k].v !== null) avail += POINTS[k]; if (sig[k].v === true) { raw += POINTS[k]; hits.push(SIGNAL_NO[k]); } }
  const shown = shownOf(raw);
  const shownAvail = avail > 0 ? shownOf(raw, Math.min(RAW_MAX_SPEC, avail)) : null;

  /* side + WAIT reasons */
  const decMin = CND.istParts(decisionMs, esc).minOfDay;
  const reasons = [];
  if (decMin > minOf(C.rev.block_after)) reasons.push(`AFTER ${C.rev.block_after}`);
  if (decMin < minOf(C.session.entry_start)) reasons.push(`BEFORE ${C.session.entry_start}`);
  const ev = events && events.get(day);
  if (ev) reasons.push(`EVENT DAY (${ev})`);
  if (e < C.candles.warmup_bars) reasons.push(`WARMING UP (${e}/${C.candles.warmup_bars} bars)`);
  if (B.gapBefore || K.gapBefore) reasons.push('DATA GAP');
  if (decMin >= minOf(C.session.square_off)) reasons.push(`AFTER ${C.session.square_off}`);
  const gateReasons = reasons.slice();
  if (C.rev.require_confirmation && sig.confirmation.v !== true) reasons.push('NO CONFIRMATION');
  if (shown < C.rev.trade_min_score) reasons.push(`SCORE ${shown} < ${C.rev.trade_min_score}`);
  const side = reasons.length ? 'WAIT' : top ? 'PUT' : 'CALL';
  const sideAvail = gateReasons.length || (C.rev.require_confirmation && sig.confirmation.v !== true) || !(shownAvail >= C.rev.trade_min_score) ? 'WAIT' : top ? 'PUT' : 'CALL';

  return {
    id: `${sym}|${tf}|${type}|${B.t}`, sym, kind, tf, day, type, dir: d,
    eT: B.t, cT: K.t, decisionMs, time: hm(decMin), extreme: ext, price: K.c, atr: r4(atr),
    vwap: r4(vw), vwapSd: r4(sd), vwapDistAtr: sig.stretch.distAtr, signals: sig, hits, combo: hits.join('+') || '—',
    raw, availMax: avail, shown, shownAvail, sign: top ? '−' : '+', score: `${shown} ${top ? '−' : '+'}`,
    side, sideAvail, reasons, gateReasons, blocked: gateReasons.length > 0,
  };
}

/* ════════════════════════════════════════════════════════════════════════════════════════════════
   3. LABELS
   ════════════════════════════════════════════════════════════════════════════════════════════════ */
/**
 * Stock label. path1m = 1-minute bars [{t,o,h,l,c}] starting at the entry minute, already cut at the
 * earlier of (entry + window) and square-off. entry = the entry minute's open.
 */
function labelStock({ dir, entry, atr, path1m }, C = conf()) {
  if (!isNum(entry) || !isNum(atr) || !(atr > 0) || !path1m || !path1m.length) return null;
  const win = entry + dir * C.rev.success_stock_atr * atr, lose = entry - dir * C.rev.fail_stock_atr * atr;
  let outcome = null, at = null, mfe = 0, mae = 0, exit = null;
  for (const b of path1m) {
    const fav = dir > 0 ? b.h - entry : entry - b.l, adv = dir > 0 ? entry - b.l : b.h - entry;
    if (fav > mfe) mfe = fav; if (adv > mae) mae = adv;
    if (outcome) continue;
    const hitW = dir > 0 ? b.h >= win : b.l <= win, hitL = dir > 0 ? b.l <= lose : b.h >= lose;
    if (hitL) { outcome = 'fail'; at = b.t; exit = lose; }          // a minute touching both → fail (order unknown)
    else if (hitW) { outcome = 'success'; at = b.t; exit = win; }
  }
  const last = path1m[path1m.length - 1];
  if (!outcome) { outcome = 'timeout'; exit = last.c; at = last.t; }
  const risk = C.rev.fail_stock_atr * atr;
  return { outcome, at, entry: r4(entry), exit: r4(exit), R: r3((dir * (exit - entry)) / risk), mfe: r3(mfe / atr), mae: r3(mae / atr) };
}

/* Black-Scholes — copied from bt-greek-buy-12y-stocks.js (unchanged maths), normCdf from bt-validate.js */
const V = require('./bt-validate.js');
function bs(type, S, K, s, T) {
  const sq = Math.sqrt(T), d1 = (Math.log(S / K) + (RISK_FREE + (s * s) / 2) * T) / (s * sq), d2 = d1 - s * sq;
  return type === 'CE' ? S * V.normCdf(d1) - K * Math.exp(-RISK_FREE * T) * V.normCdf(d2) : K * Math.exp(-RISK_FREE * T) * V.normCdf(-d2) - S * V.normCdf(-d1);
}
function iv(type, S, K, price, T) {
  if (!(price > 0) || !(T > 0)) return null;
  const intrinsic = type === 'CE' ? Math.max(0, S - K * Math.exp(-RISK_FREE * T)) : Math.max(0, K * Math.exp(-RISK_FREE * T) - S);
  if (price <= intrinsic + 1e-6 || bs(type, S, K, 5, T) < price) return null;
  let lo = 0.005, hi = 5;
  for (let i = 0; i < 70; i++) { const m = (lo + hi) / 2; if (bs(type, S, K, m, T) > price) hi = m; else lo = m; }
  return (lo + hi) / 2;
}
const expiryMs = (exp) => Date.parse(exp + 'T15:30:00+05:30');
const yearsTo = (exp, ms) => (expiryMs(exp) - ms) / (365 * 86400e3);

/**
 * Option label on a premium path. prem(t, spot) → model premium; or realPath [{t, p}] for real prints.
 * Success = +partial_book_pct % BEFORE −sl_pct %, before square-off; same-minute both → fail.
 */
function labelOption({ type, entryPrem, path1m, premAt, lot, realPath }, C = conf()) {
  if (!isNum(entryPrem) || !(entryPrem > 0)) return null;
  const slip = C.opt.slippage_ticks * OPTION_TICK;
  const entry = entryPrem + slip;
  const tgt = entry * (1 + C.opt.partial_book_pct / 100), stop = entry * (1 - C.opt.sl_pct / 100);
  let outcome = null, exitPrem = null, at = null, maxHi = entry;
  const steps = realPath
    ? realPath.map((r) => ({ t: r.t, o: r.p, hi: r.p, lo: r.p, c: r.p }))
    : path1m.map((b) => {
      const pO = premAt(b.t, b.o), pH = premAt(b.t, type === 'CE' ? b.h : b.l), pL = premAt(b.t, type === 'CE' ? b.l : b.h), pC = premAt(b.t, b.c);
      return { t: b.t, o: pO, hi: pH, lo: pL, c: pC };
    });
  for (const s of steps) {
    if (!isNum(s.hi) || !isNum(s.lo)) continue;
    if (s.hi > maxHi) maxHi = s.hi;
    if (outcome) continue;
    if (isNum(s.o) && s.o <= stop) { outcome = 'fail'; exitPrem = s.o; at = s.t; continue; }        // gapped through the stop
    if (isNum(s.o) && s.o >= tgt) { outcome = 'success'; exitPrem = s.o; at = s.t; continue; }
    if (s.lo <= stop) { outcome = 'fail'; exitPrem = stop; at = s.t; continue; }                    // both in one minute → fail
    if (s.hi >= tgt) { outcome = 'success'; exitPrem = tgt; at = s.t; }
  }
  if (!outcome) {
    const last = [...steps].reverse().find((s) => isNum(s.c));
    if (!last) return null;
    outcome = 'timeout'; exitPrem = last.c; at = last.t;
  }
  const exitNet = Math.max(0, exitPrem - slip);
  const lotsFor = isNum(lot) && lot > 0 ? Math.floor(C.opt.capital_per_trade / (entry * lot)) : null;
  const qty = isNum(lot) && lot > 0 ? Math.max(1, lotsFor) * lot : null;
  const charges = qty ? roundTripCharges(entry, exitNet, qty).total : null;
  const pnl = qty ? (exitNet - entry) * qty - charges : null;
  const R = qty ? pnl / ((C.opt.sl_pct / 100) * entry * qty) : null;
  return { outcome, at, entry: r2(entry), exit: r2(exitNet), maxMult: r3(maxHi / entry), lots: lotsFor, capitalTooLow: lotsFor === 0, qty, charges, pnl: r2(pnl), R: r3(R), retPct: qty ? r2((100 * pnl) / (entry * qty)) : null };
}

/** The 1-minute path from the entry minute: [entryMs, min(entryMs + window, square-off)). */
function pathFrom(day1m, entryMs, endMs) {
  const out = [];
  for (const b of day1m) { if (b.t < entryMs) continue; if (b.t >= endMs) break; out.push(b); }
  return out;
}

/* ── bhav: previous-evening ATM IV, expiry, strike grid, lot ───────────────────────────────────── */
function readGz(f) { const b = fs.readFileSync(f); return (b[0] === 0x1f && b[1] === 0x8b ? zlib.gunzipSync(b) : b).toString(); }
/** bt-data/bhav-stocks/stk-YYYYMMDD.csv.gz → Map(sym → [{exp,k,type,close,vol,under,src,lot}]) or null */
function loadStockBhav(day, dir = path.join(ROOT, 'bt-data', 'bhav-stocks'), only = null) {
  const f = path.join(dir, `stk-${day.replace(/-/g, '')}.csv.gz`);
  if (!fs.existsSync(f)) return null;
  const lines = readGz(f).split('\n');
  const h = lines[0].trim().split(','), ix = Object.fromEntries(h.map((k, i) => [k, i])), by = new Map();
  for (let i = 1; i < lines.length; i++) {
    const L = lines[i]; if (!L) continue;
    const c = L.trim().split(','); const sym = c[ix.sym];
    if (only && !only.has(sym)) continue;
    const t = c[ix.type]; if (t !== 'CE' && t !== 'PE') continue;
    let a = by.get(sym); if (!a) { a = []; by.set(sym, a); }
    a.push({ exp: c[ix.expiry], k: Number(c[ix.strike]), type: t, close: Number(c[ix.close]), vol: Number(c[ix.vol]), under: Number(c[ix.under]), src: c[ix.underSrc], lot: Number(c[ix.lot]) });
  }
  return by;
}
/** NSE UDiFF index bhav (bt-data/bhav/nifty-*.csv, bt-data/bhav-multi/idx-*.csv) → rows of one symbol */
function loadIndexBhav(sym, day) {
  const ymd = day.replace(/-/g, '');
  const f = sym === 'NIFTY' ? path.join(ROOT, 'bt-data', 'bhav', `nifty-${ymd}.csv`) : path.join(ROOT, 'bt-data', 'bhav-multi', `idx-${ymd}.csv`);
  if (!fs.existsSync(f)) return null;
  const out = [];
  for (const L of readGz(f).split('\n')) {
    const c = L.split(','); if (c.length < 29 || c[7] !== sym || c[4] !== 'IDO') continue;
    const t = c[12]; if (t !== 'CE' && t !== 'PE') continue;
    out.push({ exp: c[9], k: Number(c[11]), type: t, close: Number(c[17]), vol: Number(c[24]), under: Number(c[20]), src: 'spot', lot: Number(c[28]) });
  }
  return out.length ? out : null;
}
/**
 * Option context for day D from the previous session's rows: expiry (the nearest on/after D; the next one when
 * ≤ universe.include_next_expiry_if_days_left_le trading days remain), strike grid, evening ATM IV, lot.
 */
function optionContext(rows, prevDay, D, C = conf(), tradingDaysLeft = null) {
  if (!rows || !rows.length) return { ok: false, why: 'no bhav rows for the previous session' };
  const S0 = rows.find((r) => r.under > 0);
  if (!S0) return { ok: false, why: 'no underlying price in bhav' };
  if (S0.src === 'future') return { ok: false, why: 'bhav gives a future, not the spot' };
  const exps = [...new Set(rows.map((r) => r.exp))].filter((e) => e >= D).sort();
  if (!exps.length) return { ok: false, why: 'no expiry on/after the day' };
  let exp = exps[0];
  const left = tradingDaysLeft ? tradingDaysLeft(D, exp) : null;
  if (isNum(left) && left <= C.universe.include_next_expiry_if_days_left_le) {
    if (!exps[1]) return { ok: false, why: `near expiry ${exp} has ${left} trading days left and the next is not in bhav` };
    exp = exps[1];
  }
  const nr = rows.filter((r) => r.exp === exp && isNum(r.k));
  const strikes = [...new Set(nr.map((r) => r.k))].sort((a, b) => a - b);
  if (!strikes.length) return { ok: false, why: 'empty strike grid' };
  let atm = strikes[0]; for (const k of strikes) if (Math.abs(k - S0.under) < Math.abs(atm - S0.under)) atm = k;
  const ivs = [];
  const T = yearsTo(exp, Date.parse(`${prevDay}T15:30:00+05:30`));
  for (const type of ['CE', 'PE']) {
    const L = nr.find((r) => r.k === atm && r.type === type);
    if (!L || !(L.vol >= IV_MIN_TRADED) || !(L.close > 0)) continue;
    const s = iv(type, S0.under, atm, L.close, T); if (s !== null) ivs.push(s);
  }
  if (!ivs.length) return { ok: false, why: `no ATM leg traded ≥ ${IV_MIN_TRADED} on ${prevDay}: no evening IV` };
  const lot = (nr.find((r) => r.lot > 0) || {}).lot || null;
  return { ok: true, exp, strikes, sigma: ivs.reduce((a, b) => a + b, 0) / ivs.length, lot, prevDay, ivSrc: 'bhav', spot: S0.under };
}
/** ATM / OTM1 strike for a side: ATM = nearest to spot; OTM1 = one listed strike further out (CE up, PE down). */
function strikesFor(grid, spot, optType) {
  let a = 0; for (let i = 1; i < grid.length; i++) if (Math.abs(grid[i] - spot) < Math.abs(grid[a] - spot)) a = i;
  const o = optType === 'CE' ? a + 1 : a - 1;
  return { ATM: grid[a], OTM1: o >= 0 && o < grid.length ? grid[o] : null };
}

/**
 * Label one row: stock (always) and options (when an option context is given). day1m = that day's 1-minute bars.
 * Returns { entryMs, stock, opt: { ATM, OTM1 }, optWhy }.
 */
function labelRow(row, day1m, ctx, C = conf(), esc = escConf()) {
  const entryMs = row.decisionMs;
  const sqMs = CND.istMs(row.day, minOf(C.session.square_off), esc);
  const first = day1m.find((b) => b.t >= entryMs);
  if (!first || first.t >= sqMs) return { entryMs, stock: null, opt: null, optWhy: 'no 1-minute bar to enter before square-off' };
  const winEnd = Math.min(entryMs + C.rev.success_window_bars * C.candles.main_tf * MIN, sqMs);
  const stock = labelStock({ dir: row.dir, entry: first.o, atr: row.atr, path1m: pathFrom(day1m, first.t, winEnd) }, C);
  if (!ctx || !ctx.ok) return { entryMs: first.t, spotEntry: first.o, stock, opt: null, optWhy: ctx ? ctx.why : 'no option context' };
  const basis = first.o / ctx.spot;
  if (!(basis >= BASIS_LO && basis <= BASIS_HI)) return { entryMs: first.t, spotEntry: first.o, stock, opt: null, optWhy: 'priceBasisMismatch: Dhan 1-min entry vs raw bhav evening spot outside the band (split/bonus basis)', basis: isNum(basis) ? r4(basis) : null };
  const optType = row.type === 'TOP' ? 'PE' : 'CE';
  const ks = strikesFor(ctx.strikes, first.o, optType);
  const path1m = pathFrom(day1m, first.t, sqMs);
  const opt = {};
  for (const leg of C.opt.strikes) {
    const K = ks[leg];
    if (!isNum(K)) { opt[leg] = null; continue; }
    const premAt = (t, S) => { const T = yearsTo(ctx.exp, t); return T > 0 ? bs(optType, S, K, ctx.sigma, T) : Math.max(0, optType === 'CE' ? S - K : K - S); };
    const e0 = premAt(first.t, first.o);
    if (!(e0 >= OPTION_TICK)) { opt[leg] = { outcome: null, why: 'model premium below one tick' }; continue; }
    const L = labelOption({ type: optType, entryPrem: e0, path1m, premAt, lot: ctx.lot }, C);
    opt[leg] = L ? { ...L, strike: K, optType, exp: ctx.exp, iv: r4(ctx.sigma), price: 'model' } : null;
  }
  return { entryMs: first.t, spotEntry: first.o, stock, opt, optWhy: null };
}

/* ════════════════════════════════════════════════════════════════════════════════════════════════
   4. DATA ACCESS (recorded files only; no broker call)
   ════════════════════════════════════════════════════════════════════════════════════════════════ */
const STOCK_DIRS = [path.join(ROOT, 'bt-data', 'stock-1min'), path.join(ROOT, 'bt-data', 'od-forward-1min')];
/** 1-minute bars of a stock from the recorded files that cover `day` (stock-1min first, then the docs/201 cache). */
function loadStock1m(sym, day = null, dirs = STOCK_DIRS) {
  for (const dir of dirs) {
    const f = path.join(dir, `${sym}.json.gz`);
    if (!fs.existsSync(f)) continue;
    let d; try { d = JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString()); } catch (_) { continue; }
    if (!d || !Array.isArray(d.bars)) continue;
    const ranges = Array.isArray(d.fetched) ? d.fetched : d.from && d.to ? [[d.from, d.to]] : [];
    if (day && !ranges.some(([a, b]) => day >= a && day <= b)) continue;
    return { src: path.basename(dir), from: d.from || null, to: d.to || null, bars: CND.fromDhanRows(d.bars).bars };
  }
  return null;
}
const INDEX_1MIN = { NIFTY: 'nifty-1min.json', BANKNIFTY: 'banknifty-1min.json', SENSEX: 'sensex-1min.json' };
/** Index 1-minute bars (bt-data/<index>-1min.json). Index volume is 0 in the file = no volume → null, never 0. */
function loadIndex1m(sym) {
  const f = INDEX_1MIN[sym] && path.join(ROOT, 'bt-data', INDEX_1MIN[sym]);
  if (!f || !fs.existsSync(f)) return null;
  const rows = JSON.parse(fs.readFileSync(f, 'utf8'));
  const bars = [];
  for (const r of rows) { const t = Date.parse(r[0]); if (!isNum(t) || !(r[1] > 0 && r[2] > 0 && r[3] > 0 && r[4] > 0)) continue; bars.push({ t, o: r[1], h: r[2], l: r[3], c: r[4], v: null }); }
  bars.sort((a, b) => a.t - b.t);
  return { src: INDEX_1MIN[sym], from: rows.length ? String(rows[0][0]).slice(0, 10) : null, to: rows.length ? String(rows[rows.length - 1][0]).slice(0, 10) : null, bars };
}

/** Signal 6 provider for one day: writing-flow (read-only) over the blast-watch ladder / index chain polls. */
function writingWallProvider(day, deps = {}) {
  const WF = require('./writing-flow.js');
  const wf = deps.writingFlow || new WF.WritingFlow({ readOnly: true, ...(deps.blastMinDir ? { blastMinDir: deps.blastMinDir } : {}), ...(deps.dir ? { dir: deps.dir } : {}) });
  if (!deps.writingFlow) { wf.setDay(day); wf.readStockMinutes(day); }
  return (q, C) => {
    const R = wf.compute(q.sym, C.candles.main_tf, q.decisionMs);
    if (!R.ok) return { v: null, why: R.why };
    const cs = R.candles.filter((k) => k.close <= q.decisionMs);
    const last = cs[cs.length - 1];
    if (!last) return { v: null, why: 'no closed writing-flow candle yet' };
    const wall = q.type === 'TOP' ? last.ceWall : last.peWall;
    if (!isNum(wall)) return { v: null, why: 'no OI wall on the last candle' };
    if (!isNum(q.atr)) return { v: null, why: 'ATR warming up' };
    const near = Math.abs(q.extreme - wall) <= C.oi.wall_near_atr * q.atr;
    const want = q.type === 'TOP' ? 'CW' : 'PW';
    const fresh = cs.filter((k) => k.close > q.decisionMs - C.oi.window_min * MIN).some((k) => k.crow.some((r) => r[0] === wall && r[2] === want));
    return { v: near && fresh, wall, why: `${q.type === 'TOP' ? 'CE' : 'PE'} wall ${wall}: ${near ? 'near' : 'not near'} the extreme, ${fresh ? 'fresh' : 'no fresh'} ${want} in the last ${C.oi.window_min} min (estimated from OI + premium)` };
  };
}
/** Signal 7 provider for one day: oi-mismatch's own log (data/alerts-engine/mismatch-outcomes-<day>.jsonl). */
function mismatchLogProvider(day, dir = dataPath('alerts-engine', 'ALERTS_ENGINE_DIR')) {
  const f = path.join(dir, `mismatch-outcomes-${day}.jsonl`);
  if (!fs.existsSync(f)) return null;
  let MM = null; try { MM = require('./oi-mismatch.js'); } catch (_) { return null; }
  const idOf = new Map(MM.TYPES.map((t) => [t.n, t.id]));
  const alerts = [];
  for (const l of fs.readFileSync(f, 'utf8').split('\n')) { if (!l) continue; let r; try { r = JSON.parse(l); } catch (_) { continue; } if (r && r.kind === 'alert' && r.sym && isNum(r.at)) alerts.push({ sym: r.sym, at: r.at, typeId: idOf.get(r.type) }); }
  return (q, C) => {
    const want = MISMATCH_FOR[q.type];
    const own = alerts.filter((a) => a.sym === q.sym && a.at <= q.decisionMs);
    const hit = own.find((a) => a.at > q.decisionMs - C.oi.window_min * MIN && want.includes(a.typeId));
    return { v: !!hit, typeId: hit ? hit.typeId : null, why: hit ? `mismatch ${hit.typeId} at ${hm(CND.istParts(hit.at, escConf()).minOfDay)}` : `no ${want.join('/')} in the last ${C.oi.window_min} min (${own.length} earlier detections today)` };
  };
}

/* ════════════════════════════════════════════════════════════════════════════════════════════════
   5. EXPORTS FOR THE PAGE / API  (mounted by the routes agent; this module mounts nothing)
   ════════════════════════════════════════════════════════════════════════════════════════════════ */
const RESULT_FILE = path.join(ROOT, 'bt-data', 'reversal-wf-result.json');
const paperDir = () => dataPath('reversal', 'REVERSAL_DIR');
const _dayCache = new Map();
/* calendar days of history loaded before a past day: candles.warmup_bars (200) 5-min bars ≈ 3 sessions; 21
   calendar days cover them across holidays and leave the 15-min market EMA (21 × 15 min) warm too */
const WARM_DAYS = 21;

function tradingDaysLeftFn() {
  const cal = require('./market-calendar.js');
  return (D, exp) => { let n = 0, d = D; for (let i = 0; i < 40 && d < exp; i++) { d = cal.nextTradingDay(d); n++; } return n; };
}

/**
 * Reversal rows for a past day ('YYYY-MM-DD', from recorded files, labelled) or for 'live' (deps.bars1mOf /
 * deps.scanner = the ema-scanner mount handle; closed candles by deps.now()).
 * → { ok, day, asOf, rows: [...], skipped: { reason: count }, columns, notes }
 */
function getReversalRows(dayOrLive, deps = {}) {
  const C = conf(), esc = escConf();
  const live = dayOrLive === 'live';
  const nowMs = live ? (deps.now ? deps.now() : Date.now()) : Infinity;
  const day = live ? CND.istParts(nowMs, esc).day : String(dayOrLive || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return { ok: false, why: 'day must be YYYY-MM-DD or "live"' };
  if (!live && _dayCache.has(day)) return _dayCache.get(day);
  const skipped = {}; const skip = (w) => { skipped[w] = (skipped[w] || 0) + 1; };
  let barsOf = null, symbols = [], tfBarsOf = null;
  if (live) {
    const st = deps.scanner && deps.scanner.state;
    barsOf = deps.bars1mOf || (st ? (s) => { const x = st.sym.get(s); return x && x.builder ? x.builder.bars1m() : null; } : null);
    /* the scanner keeps older days only as folded tf bars: read them (archive + live, closed only) for the warm-up */
    tfBarsOf = deps.tfBarsOf || (st ? (s, tf) => { const x = st.sym.get(s); return x && x.builder ? x.builder.build(tf, nowMs) : null; } : null);
    if (!barsOf) return { ok: false, day, why: 'live needs deps.bars1mOf(sym) or deps.scanner (the ema-scanner mount handle) — this module opens no feed' };
    symbols = deps.symbols || (st ? [...st.sym.keys()] : []);
  } else {
    const names = new Set();
    for (const dir of STOCK_DIRS) { try { for (const f of fs.readdirSync(dir)) if (f.endsWith('.json.gz')) names.add(f.slice(0, -8)); } catch (_) { /* absent dir */ } }
    symbols = [...Object.keys(INDEX_1MIN), ...[...names].sort()];
    /* a past day needs that day plus enough earlier days for the warm-up: keep the last WARM_DAYS calendar days */
    const endMs = CND.istMs(day, 24 * 60, esc), fromMs = endMs - WARM_DAYS * 86400e3;
    barsOf = (s) => { const x = INDEX_1MIN[s] ? loadIndex1m(s) : loadStock1m(s, day); return x ? x.bars.filter((b) => b.t >= fromMs && b.t < endMs) : null; };
  }
  const nifty = barsOf('NIFTY');
  const niftyTf = tfBarsOf ? tfBarsOf('NIFTY', C.candles.confirm_tf) : null;
  const market = niftyTf && niftyTf.length ? prepareMarket(null, C, esc, 'NIFTY', niftyTf) : nifty && nifty.length ? prepareMarket(nifty, C, esc, 'NIFTY') : null;
  const events = eventDays();
  const wall = (() => { try { return writingWallProvider(day, deps); } catch (_) { return null; } })();
  const mm = mismatchLogProvider(day);
  const prev = require('./market-calendar.js').prevTradingDay(day);
  const daysLeft = tradingDaysLeftFn();
  const stockBhav = live ? null : loadStockBhav(prev);
  const rows = [];
  for (const sym of symbols) {
    const b1 = barsOf(sym);
    if (!b1 || !b1.length) { skip('no 1-minute bars for the day'); continue; }
    const kind = INDEX_1MIN[sym] || /NIFTY|SENSEX|BANKEX/.test(sym) ? 'INDEX' : 'STOCK';
    const mk = market;                                     // NIFTY is its own market; other indices and stocks use NIFTY
    const tfb = tfBarsOf ? tfBarsOf(sym, C.candles.main_tf) : null;
    const R = scanSymbol({ sym, kind, bars1m: b1, tfBars: tfb && tfb.length ? tfb : null, tf: C.candles.main_tf, market: mk, events: events.get(sym) || null, wall, mismatch: mm, days: new Set([day]), nowMs }, C, esc);
    if (!R.length) continue;
    const day1m = b1.filter((b) => CND.istParts(b.t, esc).day === day);
    const ctx = live ? null : kind === 'INDEX' ? optionContext(loadIndexBhav(sym, prev), prev, day, C, daysLeft) : optionContext(stockBhav && stockBhav.get(sym), prev, day, C, daysLeft);
    for (const r of R) {
      if (r.signals.confirmation.v !== true && !(live && r === R[R.length - 1])) continue;
      const L = live ? null : labelRow(r, day1m, ctx, C, esc);
      rows.push(rowView(r, L, C));
    }
  }
  rows.sort((a, b) => b.decisionMs - a.decisionMs || b.shown - a.shown);
  const stats = getReversalStats();
  for (const r of rows) r.success = stats.lineFor(r);
  const out = { ok: true, day, asOf: live ? new Date(nowMs).toISOString() : null, count: rows.length, rows, skipped, columns: COLUMNS,
    notes: ['Rows are confirmed candidates (signal 9) — plus, live, the newest forming candidate per symbol.', 'Option premiums for past days are Black-Scholes "model" prices with the previous evening\'s ATM IV (no recorded ask).', 'Signals 6/7 need the live bot\'s OI recordings; "—" when the day was not recorded.'] };
  if (!live) _dayCache.set(day, out);
  return out;
}
const COLUMNS = ['Time', 'Symbol', 'Type', 'Score ±', 'Signals hit', 'Price', 'VWAP dist (ATR)', 'RSI div', 'OI wall', 'Mismatch', 'Stock Success % (n)', 'Option Success % (n)', 'Avg R', 'Side', 'ATM/OTM1 premium', 'Lots ₹25,000', 'SL/Target', 'Flags'];
function rowView(r, L, C) {
  const atm = L && L.opt && L.opt.ATM, otm = L && L.opt && L.opt.OTM1;
  return {
    id: r.id, time: r.time, decisionMs: r.decisionMs, eT: r.eT, sym: r.sym, kind: r.kind, tf: r.tf, type: r.type, score: r.score, shown: r.shown, raw: r.raw, rawMax: RAW_MAX_SPEC, availMax: r.availMax,
    signalsHit: r.hits, combo: r.combo, price: r.price, extreme: r.extreme, vwapDistAtr: r.vwapDistAtr,
    rsiDiv: r.signals.rsiDiv.v, oiWall: r.signals.oiWall.v, mismatch: r.signals.mismatch.v, side: r.side, reasons: r.reasons,
    signals: Object.fromEntries(SIGNALS.map((k) => [k, { no: SIGNAL_NO[k], points: POINTS[k], v: r.signals[k].v, why: r.signals[k].why }])),
    premium: { ATM: atm ? atm.entry : null, OTM1: otm ? otm.entry : null, strikeATM: atm ? atm.strike : null, strikeOTM1: otm ? otm.strike : null, src: atm ? 'model' : null },
    lots: atm ? (atm.capitalTooLow ? 'CAPITAL TOO LOW' : atm.lots) : null,
    slTarget: atm ? { sl: r2(atm.entry * (1 - C.opt.sl_pct / 100)), target: r2(atm.entry * (1 + C.opt.partial_book_pct / 100)) } : null,
    outcome: L ? { stock: L.stock, ATM: atm || null, OTM1: otm || null, optWhy: L.optWhy } : null,
    flags: [...(r.kind === 'INDEX' ? ['[INDEX]'] : ['[STOCK]']), ...r.gateReasons],
    chart: `/iv-oi-ema.html?symbol=${encodeURIComponent(r.sym)}&tf=${r.tf}&at=${r.eT}`,
  };
}

/** Paper outcomes: label a finished day's rows and append them to data/reversal/outcomes-<day>.jsonl (idempotent). */
function resolveDay(day, deps = {}) {
  const R = getReversalRows(day, deps);
  if (!R.ok) return R;
  const dir = paperDir(); const f = path.join(dir, `outcomes-${day}.jsonl`);
  const seen = new Set();
  try { for (const l of fs.readFileSync(f, 'utf8').split('\n')) if (l) { try { seen.add(JSON.parse(l).id); } catch (_) { /* skip */ } } } catch (_) { /* new file */ }
  const add = R.rows.filter((r) => r.side !== 'WAIT' && r.outcome && !seen.has(r.id)).map((r) => JSON.stringify({ id: r.id, day, sym: r.sym, kind: r.kind, tf: r.tf, type: r.type, shown: r.shown, combo: r.combo, time: r.time, decisionMs: r.decisionMs, stock: r.outcome.stock, opt: { ATM: r.outcome.ATM, OTM1: r.outcome.OTM1 } }));
  if (add.length && !deps.dryRun) { fs.mkdirSync(dir, { recursive: true }); fs.appendFileSync(f, add.join('\n') + '\n'); }
  return { ok: true, day, appended: add.length, file: f };
}

/**
 * Backtest result (out-of-sample only) + rolling paper outcomes. lineFor(row) gives the row's "Success %":
 * the same signal combination for that stock, else for all stocks, from the backtest's OOS trades.
 */
function getReversalStats(opts = {}) {
  const C = conf();
  let bt = null, btWhy = null;
  try { bt = JSON.parse(fs.readFileSync(opts.resultFile || RESULT_FILE, 'utf8')); } catch (e) { btWhy = `no backtest result yet (${path.basename(opts.resultFile || RESULT_FILE)}): run node bt-reversal-wf.js`; }
  const dir = opts.paperDir || paperDir();
  let files = []; try { files = fs.readdirSync(dir).filter((f) => /^outcomes-\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort().slice(-C.stats.paper_rolling_days); } catch (_) { files = []; }
  const paper = [];
  for (const f of files) for (const l of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) { if (!l) continue; try { paper.push(JSON.parse(l)); } catch (_) { /* skip */ } }
  const paperSum = summarise(paper, C);
  const combos = bt && bt.lookup ? bt.lookup : null;
  const lineFor = (row) => {
    if (!combos) return { text: 'Not enough data (n=0)', src: 'no backtest' };
    const k1 = `${row.sym}|${row.combo}`, k2 = `*|${row.combo}`;
    const a = combos[k1], b = combos[k2];
    const pick = a && a.n >= C.stats.min_samples_for_pct ? [a, 'this stock, same combination'] : b ? [b, 'all stocks, same combination'] : [null, 'no history'];
    return pick[0] ? { text: pick[0].line, src: pick[1], n: pick[0].n, avgR: pick[0].avgR } : { text: 'Not enough data (n=0)', src: pick[1] };
  };
  /* T70 (S2 request 2026-10-12 09:29): realPrices.rows (most of the answer's size) only on request */
  const rp = bt && bt.realPrices ? (opts.rows ? bt.realPrices : (() => { const { rows, ...rest } = bt.realPrices; return { ...rest, rowsOmitted: Array.isArray(rows) ? rows.length : 0 }; })()) : null;
  return {
    ok: true, generatedAt: bt ? bt.generatedAt : null, backtest: bt ? { verdict: bt.verdict, families: bt.families, folds: bt.folds, data: bt.data, conflicts: bt.conflicts, realPrices: rp, breakdowns: bt.breakdowns } : null, backtestWhy: btWhy,
    paper: { days: files.length, rollingDays: C.stats.paper_rolling_days, summary: paperSum, line: successLine(paperSum), trades: paperTrades(paper) },
    definitions: definitions(C), lineFor,
  };
}
/**
 * T70: the rolling paper outcomes, one row per trade in DECISION order (the page draws the paper equity curve).
 * Rows written before 2026-10-12 carry no decisionMs: it is rebuilt from day + time (IST, minute precision) and
 * the row says decisionMsSrc 'day+time'. A row with neither stays at the end of its day (decisionMs null).
 */
function paperTrades(rows, esc = escConf()) {
  const leg = (o) => (o ? { outcome: o.outcome == null ? null : o.outcome, R: isNum(o.R) ? o.R : null } : null);
  const out = rows.map((t, i) => {
    let ms = isNum(t.decisionMs) ? t.decisionMs : null, src = ms !== null ? 'stored' : null;
    if (ms === null && /^\d{4}-\d{2}-\d{2}$/.test(String(t.day || '')) && /^\d{2}:\d{2}$/.test(String(t.time || ''))) { ms = CND.istMs(t.day, minOf(t.time), esc); src = 'day+time'; }
    return { id: t.id || null, day: t.day || null, time: t.time || null, sym: t.sym || null, kind: t.kind || null, tf: isNum(t.tf) ? t.tf : null, type: t.type || null, shown: isNum(t.shown) ? t.shown : null, combo: t.combo || null,
      decisionMs: ms, decisionMsSrc: src, opt: { ATM: leg(t.opt && t.opt.ATM), OTM1: leg(t.opt && t.opt.OTM1) }, _i: i };
  });
  out.sort((a, b) => String(a.day || '').localeCompare(String(b.day || '')) || (a.decisionMs === null) - (b.decisionMs === null) || (a.decisionMs || 0) - (b.decisionMs || 0) || a._i - b._i);
  return out.map(({ _i, ...r }) => r);
}
function definitions(C = conf()) {
  return {
    stock: `STOCK success = spot moves ≥ ${C.rev.success_stock_atr} × ATR in the reversal direction BEFORE ${C.rev.fail_stock_atr} × ATR against, within ${C.rev.success_window_bars} ${C.candles.main_tf}-min bars and before ${C.session.square_off}. MFE / MAE in ATR units.`,
    option: `OPTION success = ATM (and 1 OTM separately) premium hits +${C.opt.partial_book_pct}% BEFORE −${C.opt.sl_pct}%, before ${C.session.square_off}; entry = next candle (live: ask; backtest: model price + ${C.opt.slippage_ticks} ticks); costs via charges.js. Max multiple recorded.`,
    score: `Raw 0–${RAW_MAX_SPEC} → shown 1–10 = clamp(round(raw × 10 / ${RAW_MAX_SPEC}), 1, 10). Side only if shown ≥ ${C.rev.trade_min_score} AND confirmation (signal 9).`,
    nRule: `n < ${C.stats.min_samples_for_pct} → "Not enough data (n=…)"; ranges are Wilson 95%.`,
  };
}

module.exports = {
  POINTS, SIGNALS, SIGNAL_NO, RAW_MAX_SPEC, TIME_BUCKETS, OPTION_TICK, MODEL_BIAS_PP, STRESS_COST_PCT, MISMATCH_FOR, COLUMNS,
  conf, escConf, wilson, pctCell, profitFactor, summarise, successLine, shownOf,
  prepareMarket, marketState, eventDays, scanSymbol, evaluate,
  labelStock, labelOption, labelRow, pathFrom, bs, iv, yearsTo, optionContext, strikesFor, loadStockBhav, loadIndexBhav,
  loadStock1m, loadIndex1m, writingWallProvider, mismatchLogProvider, tradingDaysLeftFn,
  getReversalRows, getReversalStats, resolveDay, definitions, paperTrades, RESULT_FILE, INDEX_1MIN, STOCK_DIRS,
};
