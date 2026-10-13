'use strict';
/**
 * iv-oi-ema — PHASE 1 (EMA + IV + OI table), PHASE 1A (multiplier board) and PHASE 1B (potential
 * multiple detector) of PROMPT-OPTION-SYSTEM.md, built ON the existing EMA scanner (ema-scanner/ v0.5,
 * no-repaint verified, docs/199). This file is NOT a second scanner: every EMA cross it shows is a
 * cross the scanner already decided and stored (data/ema-scanner/cards-<day>.jsonl), every EMA side is
 * the scanner's board (decided bars only), every ATR / VWAP / relative volume is the scanner's own value
 * on CLOSED bars (/api/ema-scanner/symbol/:sym). Documented in docs/212-IV-OI-EMA-PAGE.md.
 *
 * PAPER / READ ONLY. No order code, no order route, no broker call of its own, no token, no WebSocket.
 * It reads:
 *   in process (the host's own HTTP routes, memory only):
 *     /api/ema-scanner/board            EMA sides 3/5/15m, last cross, LTP, change %, ATM strike + quotes
 *     /api/ema-scanner/symbol/:sym      last closed-bar ATR / VWAP / relVol / EMA per timeframe
 *     /api/chart/candles                ONLY when a person opens a chart (the route chart-any.html uses;
 *                                        30 s cache, the shared paced Dhan lane) — never from the table,
 *                                        the boards, the timer or the SSE push
 *   recorded files (nothing is written by this module):
 *     data/ema-scanner/cards-<day>.jsonl          the scanner's decided crosses (gates, IV/OI as known)
 *     data/ema-scanner/iv-history/iv-<day>.jsonl  the scanner's point-in-time ATM IV observations
 *     data/ema-scanner/warm/<SYM>.daily.json      daily bars (daily ATR(14), closed days only)
 *     data/stock-options/<day>.jsonl              210-stock chain sweep (~42 min per stock, measured)
 *     data/warehouse/L0_raw/chain/<INST>/<day>    index chains every 300 s (NIFTY, BANKNIFTY, SENSEX)
 *     data/blast-watch/min/<day>.jsonl.gz         per-minute LTP / day volume / OI of the stock ladder
 *     data/opt-candles/<day>.json                 1-min OHLC of the polled index strikes
 *     data/iv-history/iv_history.jsonl            daily ATM IV (iv-snapshot.js, Phase 0)
 *     data/alerts-engine/alerts-<day>.jsonl       mismatch / wall alerts (1C) for the Reason column
 *     data/alerts-engine/prob-table.json          MEASURED P(2X/5X/25X) per bucket (alerts-prob.js)
 *     bt-data/board-meetings.json                 results / board meetings (event within N days)
 *   writing-flow.js (process-wide instance)       Phase 1D link (+2 potential / −1 score)
 *   reversal-engine.js (if present)               Phase 1E rows / stats
 *
 * NUMBERS. Every threshold is config/option-system.json through option-config.js. A broken config
 * stops this module (the API answers 503 with the config error) — no fallback number. The few
 * constants below are spec rules that have no config key (spec §4 1B/1D) and say so (SPEC_RULES).
 * r = 0 in Black-Scholes is an ASSUMPTION (THE-ONE-DOCUMENT F3: no futures feed, no observable rate).
 *
 * MISSING → null, shown "—". Never 0. A gate whose input is missing FAILS (fail closed) and says
 * "data missing: …". Probability beside a potential multiple is |delta| — risk-neutral, labelled
 * "approx"; the MEASURED frequency from alerts-prob.js is shown beside it only where its bucket has
 * n ≥ stats.min_samples_for_pct. 25X lives in the LOTTERY box and never gets a CALL/PUT side.
 *
 * ENGINE-VERDICT NOTE: Side CALL / PUT here is the spec's paper label for "every rule passed". It is
 * not an order and nothing acts on it; the measured backtest of the EMA family is FAIL (docs/209 T1,
 * PF 0.74), so the page shows that verdict beside every side.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { dataPath } = require('./data-paths.js');

const IST = 5.5 * 3600e3;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const num = (v) => (v === null || v === undefined || v === '' ? null : (Number.isFinite(Number(v)) ? Number(v) : null));
const pos = (v) => { const n = num(v); return n !== null && n > 0 ? n : null; };
const r1 = (v) => (isNum(v) ? Math.round(v * 10) / 10 : null);
const r2 = (v) => (isNum(v) ? Math.round(v * 100) / 100 : null);
const r3 = (v) => (isNum(v) ? Math.round(v * 1000) / 1000 : null);
const ymd = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const minIST = (ms) => { const d = new Date(ms + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const hmOf = (ms) => hm(minIST(ms));
const dayStart = (day) => Date.parse(day + 'T00:00:00Z') - IST;
const hhmm = (s) => Number(String(s).slice(0, 2)) * 60 + Number(String(s).slice(3, 5));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const INDICES = new Set(['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX', 'BANKEX']);
const safe = (fn, d = null) => { try { return fn(); } catch (_) { return d; } };

/* spec rules with no config key (PROMPT-OPTION-SYSTEM §4). Changing one is a spec change. */
const SPEC_RULES = Object.freeze({
  writing_score_penalty: 1,          // 1D: fresh heavy writing just above (CE) / below (PE) spot → −1 CALL / PUT score
  writing_potential_bonus: 2,        // 1D: writers covering at the nearest big wall → +2 potential
  writing_near_strikes: 2,           // "just above / below spot" = the first two listed strikes on that side (definition, docs/212 §4)
  potential_iv_pctile_below: 50,     // 1B: IV rising from IV percentile < 50
  potential_vwap_slack_pct: 2,       // 1B: premium still ≤ its session VWAP + 2 %
  potential_bb_lookback: 100,        // 1B: BB width in the lowest squeeze_pct % of the last 100 bars
  news_strong: 7,                    // 1B: news-lane score ≥ 7 in the side's direction
  bucket_2x: 2, bucket_5x: 5,        // 1B bucket names: "2X candidate" ≥ 2, "5X candidate" ≥ 5
  oi_atm_strikes: 2,                 // §4 OI: options ATM ± 2
});

/* ════════════════════════════════════════════════════════════════════════════════════════════════
   1. CONFIG — option-system.json, fail closed
   ════════════════════════════════════════════════════════════════════════════════════════════════ */
let _oc = null;
function oc() { if (!_oc) _oc = require('./option-config.js'); return _oc; }
/** the whole option-system config (frozen). Throws when the file is invalid — the caller refuses. */
function loadConfig(override) { return override || oc().get(); }
let _registered = false;
function registerConsumer() {
  if (_registered) return; _registered = true;
  const keys = ['session.entry_start', 'session.entry_end', 'session.no_new_after', 'session.no_new_after_exception_score', 'session.square_off',
    'candles.main_tf', 'candles.confirm_tf', 'candles.close_grace_ms', 'ema.cross_lookback_bars', 'ema.min_gap_atr', 'ema.seed', 'indicators.vol_spike_x',
    'indicators.vwap_band_sd', 'indicators.vol_avg', 'indicators.bb_period', 'indicators.bb_sd', 'indicators.squeeze_pct',
    'iv.rising_points_vs_open', 'iv.too_high_vs_7d_pct', 'iv.pctile_min_days', 'iv.pctile_good_low', 'iv.pctile_good_high', 'iv.pctile_too_high', 'iv.event_block_days',
    'oi.window_min', 'oi.improve_min_pct', 'oi.wall_near_atr', 'writing.alert_heavy_strength', 'writing.alert_covering_strength',
    'multiplier.milestones', 'multiplier.candidate_2x_min_prob', 'multiplier.candidate_5x_min_prob', 'multiplier.lottery_min_x', 'multiplier.strike_vol_burst_x', 'multiplier.expiry_gamma_days',
    'gates.room_to_run_x', 'gates.max_spread_pct', 'gates.min_option_vol_contracts', 'gates.block_fo_ban', 'gates.block_event_day',
    'score.raw_max', 'score.trade_min', 'score.weights.ema_cross', 'score.weights.confirm_tf', 'score.weights.iv_rising', 'score.weights.oi_improving', 'score.weights.volume',
    'score.weights.vwap', 'score.weights.iv_level', 'score.weights.market', 'score.weights.sector', 'score.weights.rel_strength', 'score.weights.option_flow',
    'score.rel_strength_min_pct', 'score.option_flow_vol_x', 'option_trade.capital_per_trade', 'option_trade.sl_pct', 'option_trade.target_pct',
    'option_trade.partial_book_pct', 'option_trade.partial_book_qty_pct', 'stats.min_samples_for_pct', 'alerts.stale_after_min', 'universe.include_next_expiry_if_days_left_le'];
  try { oc().registerConsumer('iv-oi-ema', keys.map((k) => ({ key: k, target: 'iv-oi-ema.js', status: 'wired', applies: 'next table build', note: 'docs/212' }))); }
  catch (_) { _registered = false; }
}

/* ════════════════════════════════════════════════════════════════════════════════════════════════
   2. PURE MATHS — Black-Scholes (r = 0 assumption), expected move, sizing, milestones, EMA, VWAP
   ════════════════════════════════════════════════════════════════════════════════════════════════ */
/* Abramowitz & Stegun 7.1.26 (|error| < 1.5e-7) */
function erf(x) {
  const s = x < 0 ? -1 : 1, a = Math.abs(x), t = 1 / (1 + 0.3275911 * a);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-a * a);
  return s * y;
}
const normCdf = (x) => 0.5 * (1 + erf(x / Math.SQRT2));
const normPdf = (x) => Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI);
/**
 * Black-Scholes on spot (r = 0 by default — F3). iv in PERCENT (e.g. 14.2). T in years.
 * → { price, delta, gamma, thetaDay (₹ per unit per calendar day), vega (per 1 IV point) } or null.
 */
function bs({ S, K, T, iv, type, r = 0 }) {
  if (!(S > 0) || !(K > 0) || !isNum(T) || !(iv > 0) || (type !== 'CE' && type !== 'PE')) return null;
  const sig = iv / 100;
  if (T <= 0) {
    const intr = type === 'CE' ? Math.max(0, S - K) : Math.max(0, K - S);
    return { price: intr, delta: type === 'CE' ? (S > K ? 1 : 0) : (S < K ? -1 : 0), gamma: 0, thetaDay: 0, vega: 0 };
  }
  const sq = sig * Math.sqrt(T), d1 = (Math.log(S / K) + (r + sig * sig / 2) * T) / sq, d2 = d1 - sq, df = Math.exp(-r * T);
  const common = -(S * normPdf(d1) * sig) / (2 * Math.sqrt(T));
  if (type === 'CE') return { price: S * normCdf(d1) - K * df * normCdf(d2), delta: normCdf(d1), gamma: normPdf(d1) / (S * sq), thetaDay: (common - r * K * df * normCdf(d2)) / 365, vega: S * normPdf(d1) * Math.sqrt(T) / 100 };
  return { price: K * df * normCdf(-d2) - S * normCdf(-d1), delta: normCdf(d1) - 1, gamma: normPdf(d1) / (S * sq), thetaDay: (common + r * K * df * normCdf(-d2)) / 365, vega: S * normPdf(d1) * Math.sqrt(T) / 100 };
}
/** years from `ms` to the expiry day's session close (cfg.session.close); 0 after it; null when unknown */
function yearsToExpiry(ms, expiry, cfg) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(expiry || ''))) return null;
  const end = dayStart(expiry) + hhmm(cfg.session.close) * 60e3;
  return Math.max(0, (end - ms) / (365 * 86400e3));
}
/** whole confirm-tf (15-min) bars left from minute-of-day m to the square-off */
function barsLeft(m, cfg) { return Math.max(0, Math.floor((hhmm(cfg.session.square_off) - m) / cfg.candles.confirm_tf)); }
/**
 * Expected move (spec §4): ATR(14, 15-min) × √(15-min bars left to 15:15), capped by the daily ATR(14).
 * → { value, uncapped, capped, why }
 */
function expectedMove({ atr15, atrDaily, bars }) {
  if (!(atr15 > 0)) return { value: null, uncapped: null, capped: false, why: '15-min ATR missing' };
  if (!isNum(bars)) return { value: null, uncapped: null, capped: false, why: 'bars left unknown' };
  const u = atr15 * Math.sqrt(Math.max(0, bars));
  if (atrDaily > 0 && u > atrDaily) return { value: atrDaily, uncapped: u, capped: true, why: 'capped by daily ATR(14)' };
  return { value: u, uncapped: u, capped: false, why: atrDaily > 0 ? null : 'daily ATR missing — not capped' };
}
/** breakeven in spot points = premium / |delta| */
function breakevenMove(premium, delta) { return premium > 0 && isNum(delta) && Math.abs(delta) > 0 ? premium / Math.abs(delta) : null; }
/** Wilder ATR on [{h,l,c}] bars (closed only); null when fewer than n + 1 bars */
function atrWilder(bars, n) {
  if (!Array.isArray(bars) || bars.length < n + 1) return null;
  const tr = []; for (let i = 1; i < bars.length; i++) { const b = bars[i], p = bars[i - 1].c; tr.push(Math.max(b.h - b.l, Math.abs(b.h - p), Math.abs(b.l - p))); }
  let a = tr.slice(0, n).reduce((x, y) => x + y, 0) / n;
  for (let i = n; i < tr.length; i++) a = (a * (n - 1) + tr[i]) / n;
  return a;
}
/** EMA with the scanner's seed rule ('sma' = TradingView ta.ema, 'first' = first close) — nulls until seeded */
function emaSeries(vals, n, seed = 'sma') {
  const out = new Array(vals.length).fill(null), k = 2 / (n + 1);
  if (seed === 'first') { let e = null; for (let i = 0; i < vals.length; i++) { e = e === null ? vals[i] : vals[i] * k + e * (1 - k); out[i] = e; } return out; }
  if (vals.length < n) return out;
  let e = vals.slice(0, n).reduce((a, b) => a + b, 0) / n; out[n - 1] = e;
  for (let i = n; i < vals.length; i++) { e = vals[i] * k + e * (1 - k); out[i] = e; }
  return out;
}
/** session VWAP (hlc3) ± sd·σ, volume weighted, reset each IST day. Zero volume (an index) → nulls. */
function vwapBands(candles, sd) {
  const out = []; let day = null, pv = 0, v = 0, pv2 = 0;
  for (const c of candles) {
    const d = ymd(c.t); if (d !== day) { day = d; pv = 0; v = 0; pv2 = 0; }
    const tp = (c.h + c.l + c.c) / 3, vol = isNum(c.v) && c.v > 0 ? c.v : 0;
    pv += tp * vol; v += vol; pv2 += tp * tp * vol;
    if (!(v > 0)) { out.push({ t: c.t, vwap: null, up: null, dn: null }); continue; }
    const w = pv / v, s = Math.sqrt(Math.max(0, pv2 / v - w * w));
    out.push({ t: c.t, vwap: w, up: w + sd * s, dn: w - sd * s });
  }
  return out;
}
/** the candle a deep link `at` (epoch SECONDS) opens on: the one whose [t, t+tf) contains it; else the last one before it */
function focusIndex(candles, atSec, tfMin) {
  if (!Array.isArray(candles) || !candles.length || !isNum(Number(atSec))) return null;
  const at = Number(atSec) * 1000, span = tfMin * 60e3; let best = null;
  for (let i = 0; i < candles.length; i++) {
    const t = candles[i].t;
    if (t <= at && at < t + span) return i;
    if (t <= at) best = i;
  }
  return best;
}
/** a contract's minute closes → low / open / now, multiples, milestones reached and the minutes each took */
function multipleOf(p, uptoI, milestones) {
  let low = Infinity, lowI = -1, open = null, openI = -1, now = null, nowI = -1;
  for (let i = 0; i <= Math.min(uptoI, p.length - 1); i++) {
    const v = p[i]; if (!(v > 0)) continue;
    if (open === null) { open = v; openI = i; }
    if (v < low) { low = v; lowI = i; }
    now = v; nowI = i;
  }
  if (lowI < 0) return null;
  const hits = [];
  for (const k of [...milestones].sort((a, b) => a - b)) {
    let hit = null;
    for (let i = lowI + 1; i <= Math.min(uptoI, p.length - 1); i++) if (p[i] > 0 && p[i] >= low * k) { hit = { k, i, mins: i - lowI }; break; }
    if (!hit) break;
    hits.push(hit);
  }
  return { low, lowI, open, openI, now, nowI, multLow: now / low, multOpen: now / open, hits, milestone: hits.length ? hits[hits.length - 1] : null };
}

/* ── sizing, plan, capital view (charges.js — its rates are UNKNOWN per THE-ONE-DOCUMENT E1) ── */
const CHARGES_NOTE = 'net of charges.js — its STT / exchange rates are UNKNOWN (THE-ONE-DOCUMENT E1): an estimate';
function sizing({ premium, lot, capital }) {
  if (!(premium > 0)) return { oneLot: null, lots: null, capitalTooLow: null, why: 'premium missing' };
  if (!(lot > 0)) return { oneLot: null, lots: null, capitalTooLow: null, why: 'lot unknown' };
  const oneLot = premium * lot, lots = Math.floor(capital / oneLot);
  return { oneLot, lots, capitalTooLow: lots === 0, why: lots === 0 ? 'CAPITAL TOO LOW' : null };
}
function optionPlan({ premium, lot, cfg, charges }) {
  const T = cfg.option_trade, S = sizing({ premium, lot, capital: T.capital_per_trade });
  if (S.lots === null) return { ...S, sl: null, target: null, book: null, lossRs: null, profitRs: null };
  const sl = premium * (1 - T.sl_pct / 100), target = premium * (1 + T.target_pct / 100), book = premium * (1 + T.partial_book_pct / 100);
  if (!S.lots) return { ...S, sl, target, book, lossRs: null, profitRs: null, note: 'CAPITAL TOO LOW — 1 lot costs more than capital_per_trade' };
  const qty = S.lots * lot;
  const cl = charges ? charges(premium, sl, qty).total : null, cp = charges ? charges(premium, target, qty).total : null;
  return { ...S, qty, sl, target, book, lossRs: (premium - sl) * qty + (cl || 0), profitRs: (target - premium) * qty - (cp || 0), chargesLoss: cl, chargesProfit: cp, chargesNote: CHARGES_NOTE };
}
function capitalView({ premium, lot, cfg, charges }) {
  const S = sizing({ premium, lot, capital: cfg.option_trade.capital_per_trade });
  if (!S.lots) return { ...S, zeroRiskRs: null, profitAt: null };
  const qty = S.lots * lot, profitAt = {};
  for (const k of [SPEC_RULES.bucket_2x, SPEC_RULES.bucket_5x, cfg.multiplier.lottery_min_x]) profitAt[k] = (k - 1) * premium * qty - (charges ? charges(premium, premium * k, qty).total : 0);
  return { ...S, qty, zeroRiskRs: premium * qty, profitAt, chargesNote: CHARGES_NOTE };
}

/* ── Potential X (1B) ── */
/**
 * Potential X = BS premium at the session's end (square-off) if spot moves `move` points the contract's way,
 * at the CURRENT IV, ÷ the current premium. tNow / tEnd in years. → number or null.
 */
function potentialX({ spot, strike, type, iv, tEnd, move, premium }) {
  if (!(premium > 0) || !(spot > 0) || !isNum(move) || !isNum(tEnd)) return null;
  const S2 = type === 'CE' ? spot + move : spot - move;
  const v = bs({ S: Math.max(S2, 1e-6), K: strike, T: tEnd, iv, type });
  return v ? v.price / premium : null;
}
/** bucket: LOTTERY first (never sided), then 5X, then 2X; probability = |delta| (approx) */
function potentialBucket(px, probAbs, cfg) {
  const M = cfg.multiplier;
  if (!isNum(px)) return null;
  if (px >= M.lottery_min_x) return 'LOTTERY';
  if (!isNum(probAbs)) return null;
  if (px >= SPEC_RULES.bucket_5x && probAbs >= M.candidate_5x_min_prob) return '5X';
  if (px >= SPEC_RULES.bucket_2x && probAbs >= M.candidate_2x_min_prob) return '2X';
  return null;
}
const BUCKET_LABEL = { '2X': '2X candidate', '5X': '5X candidate', LOTTERY: 'LOTTERY — very low probability' };
/** potential score 0-10: +1 per check that holds (+2 for writers covering); checks without data are "—" */
function potentialScore(checks) {
  let s = 0, has = 0; const parts = [];
  for (const c of checks) {
    const w = c.weight || 1, v = c.value === undefined ? null : c.value;
    if (v !== null) has++;
    const pts = v === true ? w : 0; s += pts;
    parts.push({ key: c.key, label: c.label, value: v, points: pts, weight: w, why: c.why || null });
  }
  return { score: Math.min(10, s), raw: s, has, of: checks.length, parts };
}

/* ── Phase 1 score ── */
/**
 * f: { emaCross, confirm, ivRising, oiImproving, volume, vwap, rs, optFlow, sector: bool|null,
 *      ivLevel, market: +1|0|−1|null, writing: true (penalty) | false | null }
 * → { raw, rawMax, shown, parts }   shown = clamp(round(raw × 10 / raw_max), 1, 10)
 */
function scoreSide(f, cfg) {
  const W = cfg.score.weights, parts = [];
  const add = (key, weight, v, mode, why) => {
    const has = v !== null && v !== undefined;
    let points = 0;
    if (has) points = mode === 'signed' ? v * weight : mode === 'penalty' ? (v ? -weight : 0) : (v ? weight : 0);
    parts.push({ key, weight, has, value: has ? v : null, points, why: why || null });
  };
  add('ema_cross', W.ema_cross, f.emaCross, 'bool', 'valid EMA 9/21 cross in the side direction (scanner card)');
  add('confirm_tf', W.confirm_tf, f.confirm, 'bool', '15-min EMA side agrees');
  add('iv_rising', W.iv_rising, f.ivRising, 'bool', `IV ≥ +${cfg.iv.rising_points_vs_open} pts vs open AND above 7-day avg`);
  add('oi_improving', W.oi_improving, f.oiImproving, 'bool', `ATM±${SPEC_RULES.oi_atm_strikes} OI agrees and ≥ +${cfg.oi.improve_min_pct}% in ${cfg.oi.window_min} min`);
  add('volume', W.volume, f.volume, 'bool', `5-min volume > ${cfg.indicators.vol_spike_x}× avg${cfg.indicators.vol_avg}`);
  add('vwap', W.vwap, f.vwap, 'bool', 'price on the side\'s side of VWAP');
  add('iv_level', W.iv_level, f.ivLevel, 'signed', `IV %ile ${cfg.iv.pctile_good_low}-${cfg.iv.pctile_good_high} and rising +1 · > ${cfg.iv.pctile_too_high} −1`);
  add('market', W.market, f.market, 'signed', 'NIFTY 15-min EMA9/21 same side +1, against −1');
  add('sector', W.sector, f.sector, 'bool', 'sector index 15-min EMA side agrees');
  add('rel_strength', W.rel_strength, f.rs, 'bool', `relative strength vs NIFTY ≥ ${cfg.score.rel_strength_min_pct}% the side's way`);
  add('option_flow', W.option_flow, f.optFlow, 'bool', `premium above its session VWAP AND option volume > ${cfg.score.option_flow_vol_x}× its 20-bar avg`);
  add('writing', SPEC_RULES.writing_score_penalty, f.writing, 'penalty', 'Phase 1D: fresh heavy writing just above spot (CALL) / below spot (PUT)');
  const raw = parts.reduce((a, p) => a + p.points, 0);
  return { raw, rawMax: cfg.score.raw_max, shown: clamp(Math.round(raw * 10 / cfg.score.raw_max), 1, 10), parts, has: parts.filter((p) => p.has).length, of: parts.length };
}

/* ── gates: every one PASS or FAIL(reason); a missing input FAILS (fail closed) ── */
const G = (id, label, ok, reason, extra = {}) => ({ id, label, status: ok ? 'PASS' : 'FAIL', reason, ...extra });
const GM = (id, label, what) => ({ id, label, status: 'FAIL', reason: `data missing: ${what}`, missing: true });
function gateRoom({ side, spot, wall, premium, delta }, cfg) {
  const L = 'Room to run';
  if (side !== 'CALL' && side !== 'PUT') return GM('room', L, 'no side');
  if (!(spot > 0) || !(premium > 0) || !isNum(delta) || delta === 0) return GM('room', L, 'spot / premium / delta');
  if (!isNum(wall)) return GM('room', L, `no ${side === 'CALL' ? 'CE OI wall above' : 'PE OI wall below'} spot in the chain read`);
  const need = (cfg.option_trade.target_pct / 100) * premium / Math.abs(delta);
  const dist = side === 'CALL' ? wall - spot : spot - wall;
  const ok = dist >= cfg.gates.room_to_run_x * need;
  return G('room', L, ok, `${side === 'CALL' ? 'CE' : 'PE'} wall ${wall}: ${r2(dist)} pts vs ${cfg.gates.room_to_run_x} × ${r2(need)} needed for +${cfg.option_trade.target_pct}%`,
    { roomPct: dist / spot * 100, needPts: need, distPts: dist });
}
function gateExpMove({ em, be }) {
  const L = 'Expected move ≥ breakeven';
  if (!isNum(em)) return GM('expMove', L, 'expected move');
  if (!isNum(be)) return GM('expMove', L, 'breakeven (premium / delta)');
  return G('expMove', L, em >= be, `expected ${r2(em)} vs breakeven ${r2(be)} pts`);
}
function gateTime({ m, shown }, cfg) {
  const S = cfg.session, cut = hhmm(S.no_new_after);
  if (m < cut) return G('t1400', `No new buys after ${S.no_new_after}`, true, `before ${S.no_new_after}`);
  return G('t1400', `No new buys after ${S.no_new_after}`, shown >= S.no_new_after_exception_score, shown >= S.no_new_after_exception_score ? `after ${S.no_new_after}, score ${shown} = exception` : `after ${S.no_new_after} and score ${shown} < ${S.no_new_after_exception_score}`);
}
function gateIv({ ivNow, avg7, pct, pctDays, eventDays }, cfg) {
  const I = cfg.iv, L = 'IV TOO HIGH', bad = [], unknown = [];
  if (!isNum(ivNow)) return GM('ivHigh', L, 'IV now');
  if (isNum(avg7)) { if (ivNow > avg7 * (1 + I.too_high_vs_7d_pct / 100)) bad.push(`IV ${r2(ivNow)} > 7D avg ${r2(avg7)} + ${I.too_high_vs_7d_pct}%`); }
  else unknown.push('7D avg —');
  if (isNum(pct)) { if (pct > I.pctile_too_high) bad.push(`IV %ile ${r1(pct)} > ${I.pctile_too_high}`); }
  else unknown.push(`IV history short (${pctDays || 0}/${I.pctile_min_days})`);
  if (eventDays === null || eventDays === undefined) unknown.push('event calendar —');
  else if (eventDays <= I.event_block_days) bad.push(`result/event in ${eventDays} day(s) (≤ ${I.event_block_days})`);
  return { ...G('ivHigh', L, !bad.length, bad.length ? bad.join('; ') : `not too high${unknown.length ? ' (partial: ' + unknown.join(', ') + ')' : ''}`), partial: unknown.length > 0, flag: bad.length ? 'IV TOO HIGH' : null };
}
function gateSpread({ bid, ask }, cfg) {
  const L = `Spread ≤ ${cfg.gates.max_spread_pct}%`;
  if (!(bid > 0) || !(ask > 0) || ask < bid) return GM('spread', L, 'bid / ask');
  const sp = (ask - bid) / ((ask + bid) / 2) * 100;
  return G('spread', L, sp <= cfg.gates.max_spread_pct, `spread ${r2(sp)}%`, { spreadPct: sp });
}
function gateVolume({ volUnits, lot }, cfg) {
  const L = `Option volume ≥ ${cfg.gates.min_option_vol_contracts} contracts`;
  if (!isNum(volUnits)) return GM('optVol', L, 'option volume');
  if (!(lot > 0)) return GM('optVol', L, 'lot (to convert units → contracts)');
  const c = volUnits / lot;
  return G('optVol', L, c >= cfg.gates.min_option_vol_contracts, `${Math.round(c)} contracts (${Math.round(volUnits)} units ÷ lot ${lot})`, { contracts: c });
}
function gateBan({ banned, isIndex }, cfg) {
  const L = 'Not in F&O ban';
  if (isIndex) return G('foBan', L, true, 'index — no ban list');
  if (!cfg.gates.block_fo_ban) return G('foBan', L, true, 'ban gate off (config)');
  if (banned === null || banned === undefined) return GM('foBan', L, 'ban status (no scanner card today)');
  return G('foBan', L, !banned, banned ? 'in today\'s F&O ban list' : 'not in ban list');
}
function gateWindow({ m }, cfg) {
  const S = cfg.session, a = hhmm(S.entry_start), b = hhmm(S.entry_end);
  return G('window', `Entry window ${S.entry_start}-${S.entry_end}`, m >= a && m <= b, `now ${hm(m)}`);
}
function gateExpiry({ sessionsLeft }, cfg) {
  const L = 'Expiry > 2 trading days', n = cfg.universe.include_next_expiry_if_days_left_le;
  if (!isNum(sessionsLeft)) return GM('expiry', L.replace('2', String(n)), 'expiry / sessions left');
  return G('expiry', L.replace('2', String(n)), sessionsLeft > n, sessionsLeft > n ? `${sessionsLeft} trading days left` : `${sessionsLeft} trading day(s) left — use next month`);
}
function gateEvent({ eventToday, isIndex }, cfg) {
  const L = 'No result / event today';
  if (isIndex) return G('eventDay', L, true, 'index');
  if (!cfg.gates.block_event_day) return G('eventDay', L, true, 'event gate off (config)');
  if (eventToday === null || eventToday === undefined) return GM('eventDay', L, 'event calendar');
  return G('eventDay', L, !eventToday, eventToday ? 'board meeting / result today' : 'no event today');
}
/** news sign from the news lane: +1 bullish, −1 bearish, 0 / null unknown */
function newsSign(n) {
  if (!n) return null;
  const d = String(n.dir || '').toLowerCase();
  if (/neg|bear|down|sell|short|^-/.test(d)) return -1;
  if (/pos|bull|up|buy|long|^\+/.test(d)) return 1;
  return null;
}
/** Side: CALL / PUT only when shown ≥ trade_min, every gate PASS and no NEWS AGAINST; else WAIT with reasons */
function decideSide({ dir, shown, gates, newsAgainst }, cfg) {
  if (dir !== 'CALL' && dir !== 'PUT') return { side: 'WAIT', reasons: ['no EMA 9/21 side on the 5-min chart'] };
  const reasons = [];
  if (!(shown >= cfg.score.trade_min)) reasons.push(`score ${shown}/10 < ${cfg.score.trade_min}`);
  for (const g of gates) if (g.status !== 'PASS') reasons.push(`${g.label}: ${g.reason}`);
  if (newsAgainst) reasons.push('NEWS AGAINST — stays WAIT until the owner confirms');
  return { side: reasons.length ? 'WAIT' : dir, reasons };
}
/** IV percentile of `iv` among the stored daily ATM IVs before today (needs ≥ minDays) and the 7-day average */
function ivContext(hist, day, iv, minDays) {
  const past = (hist || []).filter((r) => r.date < day && isNum(r.iv)).sort((a, b) => (a.date < b.date ? -1 : 1));
  const last7 = past.slice(-7);
  const avg7 = last7.length >= 7 ? last7.reduce((a, r) => a + r.iv, 0) / 7 : null;
  let pct = null;
  if (isNum(iv) && past.length >= minDays) pct = 100 * past.filter((r) => r.iv <= iv).length / past.length;
  return { avg7, avg7Days: last7.length, pct, pctDays: past.length, pctMinDays: minDays, straddle7: last7.length ? last7[0].straddle : null, straddle7Date: last7.length ? last7[0].date : null, trend: last7.map((r) => ({ date: r.date, ce: r.ce, pe: r.pe })) };
}
const exitPlanText = (cfg) => {
  const T = cfg.option_trade;
  return `Book ${T.partial_book_qty_pct}% at +${T.partial_book_pct}%, trail the rest by the 5-min close vs EMA21 or Supertrend(10,3), hard SL −${T.sl_pct}%, target +${T.target_pct}%, square-off ${cfg.session.square_off}.`;
};

/* ════════════════════════════════════════════════════════════════════════════════════════════════
   3. RECORDED-FILE READERS (incremental; nothing is written)
   ════════════════════════════════════════════════════════════════════════════════════════════════ */
function readJson(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; } }
/** new complete lines of a growing jsonl since the last call (state = { off }) */
function tailJsonl(file, st, maxBytes = 32 * 1024 * 1024) {
  let s; try { s = fs.statSync(file); } catch (_) { return { ok: false, rows: [] }; }
  if (s.size < st.off) st.off = 0;
  if (s.size === st.off) return { ok: true, rows: [] };
  const len = Math.min(maxBytes, s.size - st.off);
  let txt; try { const fd = fs.openSync(file, 'r'); const b = Buffer.alloc(len); fs.readSync(fd, b, 0, len, st.off); fs.closeSync(fd); txt = b.toString('utf8'); } catch (e) { return { ok: false, rows: [], error: e.message }; }
  const cut = txt.lastIndexOf('\n'); if (cut < 0) return { ok: true, rows: [] };
  st.off += Buffer.byteLength(txt.slice(0, cut + 1));
  const rows = []; for (const l of txt.slice(0, cut).split('\n')) { if (!l) continue; try { rows.push(JSON.parse(l)); } catch (_) { /* a torn line */ } }
  return { ok: true, rows };
}
const newSer = (n) => ({ p: new Array(n).fill(NaN), v: new Array(n).fill(NaN), oi: new Array(n).fill(NaN) });

class IvOiEma {
  /**
   * @param {object} deps  fetch(path) → json (in-process HTTP to the host), now(), dirs{...}, writingFlow (or null),
   *                       reversal (module or null), charges(entry, exit, qty), calendar (market-calendar),
   *                       config (a frozen option-system object — tests), lotOf(sym), registryLot(inst)
   */
  constructor(deps = {}) {
    this.deps = deps;
    this.now = deps.now || Date.now;
    this.fetch = deps.fetch || (async (u) => { const r = await fetch(`http://127.0.0.1:${process.env.PORT || 3000}${u}`, { headers: { 'cache-control': 'no-store' } }); return r.json(); });
    const D = deps.dirs || {};
    const root = __dirname;
    this.dirs = {
      scanner: D.scanner || dataPath('ema-scanner', 'EMA_SCANNER_DIR'),
      stockOptions: D.stockOptions || dataPath('stock-options', 'STOCK_OPTIONS_DIR'),
      blastMin: D.blastMin || path.join(dataPath('blast-watch', 'BLAST_WATCH_DIR'), 'min'),
      optCandles: D.optCandles || dataPath('opt-candles', 'OPT_CANDLES_DIR'),
      chain: D.chain || process.env.IV_CHAIN_DIR || path.join(root, 'data', 'warehouse', 'L0_raw', 'chain'),
      ivHistory: D.ivHistory || process.env.IV_HISTORY_FILE || path.join(root, 'data', 'iv-history', 'iv_history.jsonl'),
      alerts: D.alerts || dataPath('alerts-engine', 'ALERTS_ENGINE_DIR'),
      boardMeetings: D.boardMeetings || path.join(root, 'bt-data', 'board-meetings.json'),
      master: D.master || path.join(root, 'market-data', 'india_stock_master.json'),
    };
    this.charges = deps.charges !== undefined ? deps.charges : safe(() => require('./charges.js').roundTripCharges);
    this.cal = deps.calendar !== undefined ? deps.calendar : safe(() => require('./market-calendar.js'));
    this.reg = deps.registry !== undefined ? deps.registry : safe(() => require('./instrument-registry.js'));
    this._wf = deps.writingFlow;                 // undefined → the process-wide instance, lazily
    this.reversal = deps.reversal !== undefined ? deps.reversal : safe(() => require('./reversal-engine.js'));
    this.st = { day: null };
    this.cache = { table: null, at: 0, building: null };
    this.stats = { builds: 0, lastBuildMs: null, lastError: null, inputs: {} };
    registerConsumer();
  }
  cfg() { return loadConfig(this.deps.config); }
  wf() {
    if (this._wf === undefined) this._wf = safe(() => require('./writing-flow.js').shared());
    return this._wf;
  }
  _in(k, ok, extra = {}) { this.stats.inputs[k] = { ok: !!ok, at: new Date(this.now()).toISOString(), ...extra }; }

  /* ── day state ── */
  _day(day) {
    if (this.st.day === day) return this.st;
    this.st = { day, cards: { off: 0, bySym: new Map() }, iv: { off: 0, bySym: new Map() }, sweep: { off: 0, bySym: new Map() },
      chain: new Map(), stock: null, index: null, alerts: { off: 0, rows: [] }, daily: new Map(), ivHist: null, ivHistMtime: null, events: null, master: this.st.master || null, prob: null, probMtime: null };
    return this.st;
  }
  readCards(day) {
    const S = this._day(day), R = tailJsonl(path.join(this.dirs.scanner, `cards-${day}.jsonl`), S.cards);
    for (const c of R.rows) {
      if (!c || !c.symbol) continue;
      const k = String(c.symbol).toUpperCase(); const l = S.cards.bySym.get(k) || [];
      const i = c.id ? l.findIndex((x) => x.id === c.id) : -1;          // an _update line replaces its event
      const keep = { id: c.id, symbol: k, kind: c.kind, tf: c.tf, barT: c.barT, barEnd: c.barEnd, close: c.close, cross: c.cross, leg: c.leg, state: c.state,
        blockedBy: c.blockedBy, waitReasons: c.waitReasons, emaFast: c.emaFast, emaSlow: c.emaSlow, gates: c.gates, ivoi: c.ivoi || null, news: c.beside ? c.beside.news : null, late: !!c.late, pick: c.pick || null };
      if (i >= 0) l[i] = { ...l[i], ...keep }; else l.push(keep);
      S.cards.bySym.set(k, l);
    }
    this._in('scannerCards', R.ok, { symbols: S.cards.bySym.size });
    return S.cards.bySym;
  }
  readIv(day) {
    const S = this._day(day), R = tailJsonl(path.join(this.dirs.scanner, 'iv-history', `iv-${day}.jsonl`), S.iv);
    for (const r of R.rows) {
      if (!r || !r.s || !isNum(r.iv)) continue;
      const k = String(r.s).toUpperCase(); const l = S.iv.bySym.get(k) || [];
      l.push({ at: Number(r.knownAt || r.at), iv: r.iv, ce: num(r.ivCe), pe: num(r.ivPe), k: r.k, expiry: r.expiry || null, src: r.src || null });
      S.iv.bySym.set(k, l);
    }
    for (const l of S.iv.bySym.values()) l.sort((a, b) => a.at - b.at);
    this._in('scannerIv', R.ok, { symbols: S.iv.bySym.size });
    return S.iv.bySym;
  }
  readSweep(day) {
    const S = this._day(day), R = tailJsonl(path.join(this.dirs.stockOptions, `${day}.jsonl`), S.sweep);
    for (const r of R.rows) {
      if (!r || !r.ok || !r.symbol || !Array.isArray(r.strikes) || !r.ind) continue;
      const cols = Array.isArray(r.strikeCols) ? r.strikeCols : ['k', 'ceLtp', 'ceOi', 'cePrevOi', 'ceVol', 'ceIv', 'peLtp', 'peOi', 'pePrevOi'];
      const ix = Object.fromEntries(cols.map((c, i) => [c, i]));
      const g = (a, c) => (ix[c] === undefined ? null : num(a[ix[c]]));
      const strikes = r.strikes.filter(Array.isArray).map((a) => ({ k: g(a, 'k'),
        ce: { ltp: pos(g(a, 'ceLtp')), oi: g(a, 'ceOi'), prevOi: g(a, 'cePrevOi'), vol: g(a, 'ceVol'), iv: pos(g(a, 'ceIv')), bid: pos(g(a, 'ceBid')), ask: pos(g(a, 'ceAsk')), delta: null, thetaDay: null, prevClose: null },
        pe: { ltp: pos(g(a, 'peLtp')), oi: g(a, 'peOi'), prevOi: g(a, 'pePrevOi'), vol: g(a, 'peVol'), iv: pos(g(a, 'peIv')), bid: pos(g(a, 'peBid')), ask: pos(g(a, 'peAsk')), delta: null, thetaDay: null, prevClose: null } }))
        .filter((s) => isNum(s.k)).sort((a, b) => a.k - b.k);
      const v = (k) => (r.ind[k] ? r.ind[k].v : null);
      S.sweep.bySym.set(String(r.symbol).toUpperCase(), { at: Number(r.at), src: 'stock-options chain sweep (~42 min / stock, docs/204)', spot: pos(v('spot')), expiry: v('expiry'), strikes, deltaSrc: 'BS (r = 0, sweep IV)' });
    }
    this._in('stockSweep', R.ok, { symbols: S.sweep.bySym.size });
    return S.sweep.bySym;
  }
  readIndexChain(day, inst) {
    const S = this._day(day);
    let st = S.chain.get(inst); if (!st) { st = { off: 0, snaps: [] }; S.chain.set(inst, st); }
    const R = tailJsonl(path.join(this.dirs.chain, inst, `${day}.jsonl`), st, 64 * 1024 * 1024);
    for (const r of R.rows) {
      if (!r || !Array.isArray(r.strikes)) continue;
      const leg = (o) => (o ? { ltp: pos(o.ltp), oi: num(o.oi), prevOi: isNum(num(o.oi)) && isNum(num(o.changeOI)) ? o.oi - o.changeOI : null, vol: num(o.volume), iv: pos(o.iv), bid: pos(o.bid), ask: pos(o.ask),
        delta: num(o.delta), thetaDay: num(o.theta), prevClose: pos(o.prevClose) } : null);
      st.snaps.push({ at: Number(r.ts) || Date.parse(r.at), src: `warehouse chain (${r.source || 'dhan'}, every 300 s)`, spot: pos(r.spot), expiry: r.expiry || null,
        strikes: r.strikes.map((s) => ({ k: num(s.k), ce: leg(s.ce), pe: leg(s.pe) })).filter((s) => isNum(s.k)).sort((a, b) => a.k - b.k), deltaSrc: 'feed' });
    }
    if (st.snaps.length > 120) st.snaps = st.snaps.slice(-120);
    this._in('indexChain:' + inst, st.snaps.length > 0, { snaps: st.snaps.length });
    return st.snaps;
  }
  /** stock option minutes: data/blast-watch/min/<day>.jsonl.gz, one gzip member per minute (same parse as alerts-engine) */
  readStockMinutes(day, cfg) {
    const S = this._day(day), open = hhmm(cfg.session.open), N = hhmm(cfg.session.close) - open + 1;
    if (!S.stock) S.stock = { off: 0, keys: [], c: new Map(), lastM: null };
    const X = S.stock, f = path.join(this.dirs.blastMin, `${day}.jsonl.gz`);
    let s; try { s = fs.statSync(f); } catch (_) { this._in('stockMinutes', false, { error: 'no blast-watch minute file today' }); return X; }
    if (s.size > X.off) {
      let buf; try { const fd = fs.openSync(f, 'r'); buf = Buffer.alloc(s.size - X.off); fs.readSync(fd, buf, 0, buf.length, X.off); fs.closeSync(fd); } catch (e) { this._in('stockMinutes', false, { error: e.message }); return X; }
      let text; try { text = zlib.gunzipSync(buf).toString('utf8'); } catch (e) { this._in('stockMinutes', false, { error: 'a minute is still being written' }); return X; }
      X.off = s.size;
      for (const line of text.split('\n')) {
        if (!line) continue; let x; try { x = JSON.parse(line); } catch (_) { continue; }
        if (x.keys) { X.keys = x.keys; continue; }
        if (!Array.isArray(x.p) || !isNum(x.m)) continue;
        const i = x.m - open; if (i < 0 || i >= N) continue;
        for (let j = 0; j < X.keys.length; j++) {
          const k = X.keys[j]; let c = X.c.get(k); if (!c) { c = newSer(N); X.c.set(k, c); }
          const p = x.p[j]; if (isNum(p) && p > 0) c.p[i] = p;
          if (Array.isArray(x.v) && isNum(x.v[j])) c.v[i] = x.v[j];
          if (Array.isArray(x.oi) && isNum(x.oi[j])) c.oi[i] = x.oi[j];
        }
        X.lastM = x.m;
      }
    }
    this._in('stockMinutes', X.lastM !== null, { lastMinute: X.lastM === null ? null : hm(X.lastM), series: X.c.size });
    return X;
  }
  /** index option minutes: data/opt-candles/<day>.json (closes of every polled strike) */
  readIndexMinutes(day, cfg) {
    const S = this._day(day), open = hhmm(cfg.session.open), N = hhmm(cfg.session.close) - open + 1;
    if (!S.index) S.index = { mtime: null, c: new Map(), lastM: null };
    const X = S.index, f = path.join(this.dirs.optCandles, `${day}.json`);
    let s; try { s = fs.statSync(f); } catch (_) { this._in('indexMinutes', false, { error: 'no opt-candles file today' }); return X; }
    const sig = `${s.mtimeMs}:${s.size}`;
    if (sig !== X.mtime) {
      const j = readJson(f); if (!j) { this._in('indexMinutes', false, { error: 'unreadable' }); return X; }
      X.mtime = sig; X.c = new Map(); const base = dayStart(day);
      for (const [k, bars] of Object.entries(j.series || {})) {
        const [inst, ks, type] = k.split('|'); const strike = Number(ks);
        if (!inst || !isNum(strike) || (type !== 'CE' && type !== 'PE') || !Array.isArray(bars)) continue;
        const c = newSer(N); c.inst = inst; c.strike = strike; c.type = type;
        for (const b of bars) { if (!Array.isArray(b) || !isNum(b[0]) || !isNum(b[4])) continue; const i = Math.round((b[0] - base) / 60e3) - open; if (i >= 0 && i < N && b[4] > 0) { c.p[i] = b[4]; if (X.lastM === null || open + i > X.lastM) X.lastM = open + i; } }
        X.c.set(`${inst}|${type}|${strike}`, c);
      }
    }
    this._in('indexMinutes', X.lastM !== null, { lastMinute: X.lastM === null ? null : hm(X.lastM), series: X.c.size });
    return X;
  }
  readAlerts(day) {
    const S = this._day(day), R = tailJsonl(path.join(this.dirs.alerts, `alerts-${day}.jsonl`), S.alerts);
    for (const a of R.rows) if (a && a.rule) S.alerts.rows.push({ at: a.at, hm: a.hm, rule: a.rule, name: a.name, priority: a.priority, tag: a.tag, title: a.title, subject: a.subject, contract: a.contract, fields: a.fields || {}, chart: a.chart, gu: a.gu });
    this._in('alertsLog', R.ok, { rows: S.alerts.rows.length });
    return S.alerts.rows;
  }
  ivHistory() {
    const S = this.st; let s; try { s = fs.statSync(this.dirs.ivHistory); } catch (_) { this._in('ivHistory', false, { error: 'no iv_history.jsonl' }); return new Map(); }
    if (S.ivHist && S.ivHistMtime === s.mtimeMs) return S.ivHist;
    const m = new Map();
    for (const l of fs.readFileSync(this.dirs.ivHistory, 'utf8').split('\n')) {
      if (!l) continue; let r; try { r = JSON.parse(l); } catch (_) { continue; }
      if (!r || !r.date || !r.underlying) continue;
      const ce = pos(r.atmCeIv), pe = pos(r.atmPeIv);
      const iv = ce && pe ? (ce + pe) / 2 : (ce || pe || null);
      const k = String(r.underlying).toUpperCase(); const a = m.get(k) || [];
      a.push({ date: r.date, iv, ce, pe, straddle: pos(r.atmStraddle) }); m.set(k, a);
    }
    S.ivHist = m; S.ivHistMtime = s.mtimeMs;
    this._in('ivHistory', true, { underlyings: m.size, days: new Set([...m.values()].flatMap((a) => a.map((r) => r.date))).size });
    return m;
  }
  /** sym → days to the next result / board meeting (0 = today), from today, or null (calendar unreadable) */
  eventDays(sym, day) {
    const S = this.st;
    if (S.events === null) {
      const rows = readJson(this.dirs.boardMeetings);
      if (!Array.isArray(rows)) { S.events = false; this._in('boardMeetings', false, { error: 'unreadable' }); }
      else {
        const m = new Map();
        for (const r of rows) { if (!r || !r.sym || !r.meetingDate || r.meetingDate < day) continue; const k = String(r.sym).toUpperCase(); const d = m.get(k); if (!d || r.meetingDate < d) m.set(k, r.meetingDate); }
        S.events = m; this._in('boardMeetings', true, { upcoming: m.size });
      }
    }
    if (!S.events) return null;
    const d = S.events.get(sym); if (!d) return Infinity;
    if (d === day) return 0;
    let n = 0, x = day; for (let i = 0; i < 30 && x < d; i++) { x = this.cal ? this.cal.nextTradingDay(x) : new Date(Date.parse(x) + 86400e3).toISOString().slice(0, 10); n++; }
    return n;
  }
  sectorIndexOf(sym) {
    const S = this.st;
    if (!S.master) {
      const rows = readJson(this.dirs.master); S.master = new Map();
      for (const r of Array.isArray(rows) ? rows : []) if (r && r.nse_symbol) S.master.set(String(r.nse_symbol).toUpperCase(), { sector: r.sector || null, bank: r.in_niftybank === true || r.in_niftybank === 1 || r.in_niftybank === 'Y' || r.in_niftybank === 'yes' });
      this._in('stockMaster', S.master.size > 0, { rows: S.master.size });
    }
    const r = S.master.get(sym); if (!r) return { index: null, why: 'not in the stock master' };
    if (r.bank) return { index: 'BANKNIFTY', why: 'in NIFTY BANK' };
    if (/financ/i.test(r.sector || '')) return { index: 'FINNIFTY', why: `sector ${r.sector}` };
    return { index: null, why: `no sector index in the scanner for ${r.sector || 'this sector'}` };
  }
  dailyAtr(sym, day) {
    const S = this.st; if (S.daily.has(sym)) return S.daily.get(sym);
    const j = readJson(path.join(this.dirs.scanner, 'warm', `${String(sym).replace(/[^A-Za-z0-9_-]/g, '_')}.daily.json`));
    let v = null;
    if (j && Array.isArray(j.rows)) {
      const bars = j.rows.filter((r) => r && r.day < day && isNum(r.high) && isNum(r.low) && isNum(r.close)).map((r) => ({ h: r.high, l: r.low, c: r.close }));
      v = atrWilder(bars, 14);
    }
    S.daily.set(sym, v);
    return v;
  }
  probTable() {
    const S = this.st, f = path.join(this.dirs.alerts, 'prob-table.json');
    let s; try { s = fs.statSync(f); } catch (_) { this._in('probTable', false, { error: 'not built' }); return null; }
    if (S.prob && S.probMtime === s.mtimeMs) return S.prob;
    const t = readJson(f); S.prob = t && t.cells ? t : null; S.probMtime = s.mtimeMs;
    this._in('probTable', !!S.prob, S.prob ? { builtAt: S.prob.builtAt, cells: Object.keys(S.prob.cells).length } : { error: 'unreadable' });
    return S.prob;
  }
  measured(src, premium, m, dte, otm, cfg) {
    const t = this.probTable(); if (!t) return { measured: false, reason: 'probability table not built' };
    const lk = safe(() => require('./alerts-prob.js').lookup(t, { src, premium, minute: m, dte, otm }, { minN: cfg.stats.min_samples_for_pct }), null);
    if (!lk) return { measured: false, reason: 'lookup failed' };
    return { measured: lk.measured, n: lk.n, days: lk.days, clusters: lk.clusters, key: lk.key, p2: lk.prob[2] ?? null, p5: lk.prob[5] ?? null, p25: lk.prob[25] ?? null, reason: lk.measured ? null : (lk.reason || `n=${lk.n} < ${cfg.stats.min_samples_for_pct}`) };
  }
  sessionsTo(day, expiry) { return safe(() => require('./alerts-prob.js').sessionsBetween(day, expiry, this.cal)); }
  lotOf(sym, isIndex, boardLot) {
    if (isIndex) { const l = this.deps.registryLot ? this.deps.registryLot(sym) : (this.reg ? safe(() => this.reg.lotSize(sym)) : null); return { lot: pos(l), src: 'instrument registry' }; }
    if (pos(boardLot)) return { lot: pos(boardLot), src: 'EMA scanner (NSE lot file = Dhan master)' };
    const l = this.deps.lotOf ? this.deps.lotOf(sym) : safe(() => require('./nse-sources').lotOf(sym));
    return { lot: pos(l), src: 'NSE lot file' };
  }

  /* ── the chain of one underlying, normalised (stocks: the sweep; indices: the warehouse snapshot) ── */
  chainOf(sym, isIndex, day) {
    if (isIndex) { const s = this.readIndexChain(day, sym); return s.length ? s[s.length - 1] : null; }
    return this.st.sweep.bySym.get(sym) || null;
  }
  chainAgo(sym, isIndex, t, mins) {
    if (!isIndex) return null;
    const S = this.st.chain.get(sym); if (!S) return null;
    let best = null; for (const s of S.snaps) if (s.at <= t - mins * 60e3 && s.at >= t - (mins + 10) * 60e3) best = s;
    return best;
  }

  /* ════════════════════════════════════════════════════════════════════════════════════════════
     4. THE TABLE (Phase 1 + 1B per row)
     ════════════════════════════════════════════════════════════════════════════════════════════ */
  async gather(t = this.now()) {
    const cfg = this.cfg(), day = ymd(t), m = minIST(t);
    this._day(day);
    const board = await this.fetch('/api/ema-scanner/board');
    if (!board || !board.ok || !Array.isArray(board.rows)) throw new Error('EMA scanner board not available' + (board && board.error ? ': ' + board.error : ''));
    this._in('scannerBoard', true, { rows: board.rows.length, at: board.at });
    const syms = board.rows.filter((r) => r.warm).map((r) => r.symbol);
    const last = new Map(); let i = 0;
    const work = async () => {
      while (i < syms.length) {
        const s = syms[i++];
        try { const j = await this.fetch(`/api/ema-scanner/symbol/${encodeURIComponent(s)}`); if (j && j.ok) last.set(s, { tf: j.timeframes || {}, ageSec: num(j.ageSec) }); } catch (_) { /* that symbol shows "—" */ }
      }
    };
    await Promise.all(Array.from({ length: this.deps.concurrency || 6 }, work));
    this._in('scannerSymbols', last.size > 0, { read: last.size, of: syms.length });
    const X = { t, m, day, cfg, board, rows: new Map(board.rows.map((r) => [r.symbol, r])), last,
      cards: this.readCards(day), iv: this.readIv(day), sweep: this.readSweep(day), stock: this.readStockMinutes(day, cfg), index: this.readIndexMinutes(day, cfg),
      ivHist: this.ivHistory(), alerts: this.readAlerts(day), writing: null };
    for (const inst of ['NIFTY', 'BANKNIFTY', 'SENSEX', 'FINNIFTY', 'MIDCPNIFTY']) this.readIndexChain(day, inst);
    const W = this.wf();
    if (W) { try { const b = W.board({ tfs: [cfg.candles.main_tf], scope: 'last', upto: t }); X.writing = b && Array.isArray(b.rows) ? b.rows : []; this._in('writingFlow', true, { rows: X.writing.length }); } catch (e) { X.writing = null; this._in('writingFlow', false, { error: String(e.message).slice(0, 120) }); } }
    else this._in('writingFlow', false, { error: 'writing-flow not loaded' });
    return X;
  }

  /** minute index of `m` in the session arrays */
  _mi(m, cfg) { return m - hhmm(cfg.session.open); }
  /** last real value at or before index i (≤ 4 minutes back) */
  static lastAt(arr, i, back = 4) { if (!arr) return null; for (let k = Math.min(i, arr.length - 1); k >= 0 && k > i - back - 1; k--) if (isNum(arr[k]) && arr[k] > 0) return { v: arr[k], i: k }; return null; }
  /** OI at or before index i (OI may be 0) */
  static oiAt(arr, i, back = 4) { if (!arr) return null; for (let k = Math.min(i, arr.length - 1); k >= 0 && k > i - back - 1; k--) if (isNum(arr[k]) && arr[k] >= 0) return { v: arr[k], i: k }; return null; }

  /** the underlying's price at (or just before) time ms: stocks from the minute record, indices from the warehouse snapshots */
  spotAt(sym, isIndex, ms, X) {
    if (!isNum(ms)) return null;
    if (isIndex) { const st = this.st.chain.get(sym); if (!st) return null; let b = null; for (const s of st.snaps) if (s.at <= ms + 5 * 60e3 && ymd(s.at) === X.day) b = b || s; return b ? b.spot : null; }
    const c = X.stock && X.stock.c.get('S:' + sym); if (!c) return null;
    const i = this._mi(minIST(ms), X.cfg); const r = IvOiEma.lastAt(c.p, Math.max(0, i), 5); return r ? r.v : null;
  }
  /** a stock leg's minute series key in the blast-watch record */
  stockKey(sym, type, k, expiry) { return `${sym}|${type}|${k}|${expiry}`; }

  /** 5-min window volumes of a cumulative day-volume minute series up to index i → { last, avg20, n } */
  static windowVols(v, i, tf, n) {
    const out = [];
    for (let e = i; e - tf >= 0 && out.length < n + 1; e -= tf) {
      const a = IvOiEma.oiAt(v, e, 1), b = IvOiEma.oiAt(v, e - tf, 1);
      if (!a || !b) break;
      out.push(Math.max(0, a.v - b.v));
    }
    if (out.length < 2) return null;
    const lastW = out[0], prior = out.slice(1, n + 1);
    return { last: lastW, avg: prior.reduce((x, y) => x + y, 0) / prior.length, n: prior.length };
  }
  /** a premium's session VWAP from minute prices × minute volume increments */
  static sessionVwap(p, v, i) {
    let pv = 0, vv = 0, prev = null;
    for (let k = 0; k <= Math.min(i, p.length - 1); k++) {
      if (!isNum(v[k]) || Number.isNaN(v[k])) continue;
      const dv = prev === null ? v[k] : v[k] - prev; prev = v[k];
      if (dv > 0 && p[k] > 0) { pv += p[k] * dv; vv += dv; }
    }
    return vv > 0 ? pv / vv : null;
  }

  /** ATM ± n OI change over the window (contracts-agnostic %, units), per side, and the spot then */
  oiWindow(sym, isIndex, chain, atmK, X) {
    const cfg = X.cfg, n = SPEC_RULES.oi_atm_strikes, win = cfg.oi.window_min;
    if (!chain || !isNum(atmK)) return null;
    const ks = chain.strikes.map((s) => s.k), ai = ks.indexOf(atmK); if (ai < 0) return null;
    const below = ks.slice(Math.max(0, ai - n), ai + 1), above = ks.slice(ai, ai + n + 1);
    const sum = (getter, list) => { let s = 0, ok = 0; for (const k of list) { const v = getter(k); if (isNum(v)) { s += v; ok++; } } return ok === list.length ? s : null; };
    if (isIndex) {
      const then = this.chainAgo(sym, true, chain.at, win); if (!then) return { why: `no chain snapshot ${win} min earlier` };
      const at = (snap, k, side) => { const r = snap.strikes.find((s) => s.k === k); return r && r[side] ? r[side].oi : null; };
      return { ceNowAbove: sum((k) => at(chain, k, 'ce'), above), ceThenAbove: sum((k) => at(then, k, 'ce'), above), peNowBelow: sum((k) => at(chain, k, 'pe'), below), peThenBelow: sum((k) => at(then, k, 'pe'), below),
        ceNowAll: sum((k) => at(chain, k, 'ce'), [...new Set([...below, ...above])]), ceThenAll: sum((k) => at(then, k, 'ce'), [...new Set([...below, ...above])]),
        peNowAll: sum((k) => at(chain, k, 'pe'), [...new Set([...below, ...above])]), peThenAll: sum((k) => at(then, k, 'pe'), [...new Set([...below, ...above])]),
        spotNow: chain.spot, spotThen: then.spot, minutes: Math.round((chain.at - then.at) / 60e3), src: 'warehouse chain snapshots' };
    }
    const S = X.stock; if (!S || S.lastM === null) return { why: 'no blast-watch minutes' };
    const mi = this._mi(Math.min(X.m, S.lastM + 1), cfg) - 1, mt = mi - win;
    const exp = chain.expiry;
    const at = (k, type, i) => { const c = S.c.get(this.stockKey(sym, type, k, exp)); const r = c ? IvOiEma.oiAt(c.oi, i) : null; return r ? r.v : null; };
    const sp = S.c.get('S:' + sym);
    const all = [...new Set([...below, ...above])];
    return { ceNowAbove: sum((k) => at(k, 'CE', mi), above), ceThenAbove: sum((k) => at(k, 'CE', mt), above), peNowBelow: sum((k) => at(k, 'PE', mi), below), peThenBelow: sum((k) => at(k, 'PE', mt), below),
      ceNowAll: sum((k) => at(k, 'CE', mi), all), ceThenAll: sum((k) => at(k, 'CE', mt), all), peNowAll: sum((k) => at(k, 'PE', mi), all), peThenAll: sum((k) => at(k, 'PE', mt), all),
      spotNow: sp ? (IvOiEma.lastAt(sp.p, mi) || {}).v ?? null : null, spotThen: sp ? (IvOiEma.lastAt(sp.p, mt) || {}).v ?? null : null, minutes: win, src: 'blast-watch minutes (ladder ATM ±3)' };
  }

  /** one contract's live numbers: premium, bid/ask, IV, delta, theta, volume, OI */
  legOf(sym, isIndex, chain, k, type, X, boardOpt) {
    const out = { strike: k, type, premium: null, bid: null, ask: null, iv: null, delta: null, deltaSrc: null, thetaDay: null, vol: null, oi: null, prevClose: null, src: [], ageMin: null };
    if (!isNum(k)) return out;
    const row = chain ? chain.strikes.find((s) => s.k === k) : null, L = row ? row[type === 'CE' ? 'ce' : 'pe'] : null;
    if (L) { Object.assign(out, { premium: L.ltp, bid: L.bid, ask: L.ask, iv: L.iv, delta: L.delta, thetaDay: L.thetaDay, vol: L.vol, oi: L.oi, prevClose: L.prevClose }); out.src.push(chain.src); out.ageMin = r1((X.t - chain.at) / 60e3); if (isNum(L.delta)) out.deltaSrc = 'feed'; }
    /* fresher prices: the scanner's own ATM quote (board) and the per-minute record */
    if (boardOpt && boardOpt.strike === k) { const q = boardOpt[type === 'CE' ? 'ce' : 'pe']; if (q && pos(q.ltp)) { out.premium = pos(q.ltp); out.bid = pos(q.bid); out.ask = pos(q.ask); out.src.unshift('EMA scanner ATM quote'); out.ageMin = r1((X.t - Date.parse(X.board.at)) / 60e3); } }
    if (!isIndex && X.stock && chain) {
      const c = X.stock.c.get(this.stockKey(sym, type, k, chain.expiry));
      const mi = this._mi(X.m, X.cfg) - 1;
      if (c) { const p = IvOiEma.lastAt(c.p, mi), v = IvOiEma.oiAt(c.v, mi), oi = IvOiEma.oiAt(c.oi, mi); if (p && !(boardOpt && boardOpt.strike === k)) { out.premium = p.v; out.src.unshift('blast-watch minute'); out.ageMin = X.m - hhmm(X.cfg.session.open) - p.i - 1; } if (v) out.vol = v.v; if (oi) out.oi = oi.v; }
    }
    return out;
  }

  rowFor(sym, X) {
    const cfg = X.cfg, b = X.rows.get(sym); if (!b) return null;
    const isIndex = b.kind === 'index' || INDICES.has(sym);
    const L = X.last.get(sym) || { tf: {} }, mainTf = cfg.candles.main_tf, confTf = cfg.candles.confirm_tf;
    const l5 = (L.tf[mainTf] || {}).last || {}, l15 = (L.tf[confTf] || {}).last || {};
    const tf5 = (b.tf || {})[mainTf] || {}, tf15 = (b.tf || {})[confTf] || {};
    const spot = pos(b.ltp);
    const flags = [];
    if (isIndex) flags.push('[INDEX]');
    /* ── EMA cross: the scanner's stored event for the board's last 5-min cross ── */
    const cards = (X.cards.get(sym) || []).filter((c) => c.tf === mainTf);
    const lastCard = cards.length ? cards[cards.length - 1] : null;
    const crossCard = tf5.lastCrossEnd ? cards.find((c) => c.barEnd === tf5.lastCrossEnd) || null : null;
    const dirOf = (s) => (s === 'UP' ? 'CALL' : s === 'DOWN' ? 'PUT' : null);
    const dir = dirOf(tf5.side);
    const crossDir = dirOf(tf5.lastCross);
    const crossToday = !!(tf5.lastCrossEnd && ymd(tf5.lastCrossEnd - 1) === X.day);
    const gateOf = (c, id) => (c && Array.isArray(c.gates) ? c.gates.find((g) => g.id === id) || null : null);
    let emaCross = null, emaWhy = null;
    if (!dir) emaWhy = 'no 5-min EMA side';
    else if (!crossToday || crossDir !== dir) { emaCross = false; emaWhy = 'no cross today in the side direction'; }
    else if (!isNum(tf5.barsSince)) { emaCross = null; emaWhy = 'bars since cross unknown'; }
    else if (tf5.barsSince > cfg.ema.cross_lookback_bars) { emaCross = false; emaWhy = `cross ${tf5.barsSince} bars ago (> ${cfg.ema.cross_lookback_bars})`; }
    else if (!crossCard) { emaCross = null; emaWhy = 'cross not yet in the scanner ledger'; }
    else {
      const gg = gateOf(crossCard, 'crossGap'), gs = gateOf(crossCard, 'slowSlope');
      if (!gg || !gs || gg.pass === null || gs.pass === null) { emaCross = null; emaWhy = 'gap / slope unknown on the card'; }
      else { emaCross = !!(gg.pass && gs.pass); emaWhy = emaCross ? `cross ${tf5.barsSince} bar(s) ago, gap ≥ ${cfg.ema.min_gap_atr} ATR, EMA21 slope agrees` : `${gg.pass ? '' : gg.note + ' '}${gs.pass ? '' : gs.note}`.trim(); }
    }
    const crossPrice = crossCard ? crossCard.close : null;
    const sinceCross = isNum(crossPrice) && spot ? (spot - crossPrice) / crossPrice * 100 : null;
    /* ── IV: the scanner's point-in-time observations + the daily history ── */
    const ivs = X.iv.get(sym) || [];
    const ivNowO = ivs.length ? ivs[ivs.length - 1] : null, ivOpenO = ivs.length ? ivs[0] : null;
    let iv30 = null; for (const r of ivs) if (r.at <= X.t - 30 * 60e3) iv30 = r;
    const ivNow = ivNowO ? ivNowO.iv : null, ivOpen = ivOpenO ? ivOpenO.iv : null;
    const hist = (X.ivHist.get(sym) || []);
    const ivc = ivContext(hist, X.day, ivNow, cfg.iv.pctile_min_days);
    const ivDOpen = isNum(ivNow) && isNum(ivOpen) ? ivNow - ivOpen : null;
    const ivVs7 = isNum(ivNow) && isNum(ivc.avg7) ? ivNow - ivc.avg7 : null;
    /* T175: pct null with enough days and no IV now = no live IV (no chain captured), not a short history */
    const ivNoLive = !isNum(ivc.pct) && !isNum(ivNow) && isNum(ivc.pctDays) && isNum(ivc.pctMinDays) && ivc.pctDays >= ivc.pctMinDays;
    if (!isNum(ivc.pct)) flags.push(ivNoLive ? 'no live IV now' : 'IV history short');
    const ivRising = isNum(ivDOpen) && isNum(ivc.avg7) ? (ivDOpen >= cfg.iv.rising_points_vs_open && ivNow > ivc.avg7) : null;
    let ivLevel = null;
    if (isNum(ivc.pct)) ivLevel = ivc.pct > cfg.iv.pctile_too_high ? -1 : (ivc.pct >= cfg.iv.pctile_good_low && ivc.pct <= cfg.iv.pctile_good_high && isNum(ivDOpen) && ivDOpen > 0 ? 1 : 0);
    /* ── chain, walls, ATM / OTM1 ── */
    const chain = this.chainOf(sym, isIndex, X.day);
    const cspot = spot || (chain ? chain.spot : null);
    const ks = chain ? chain.strikes.map((s) => s.k) : [];
    const atmK = b.option && isNum(b.option.strike) ? b.option.strike : (ks.length && cspot ? ks.reduce((a, k) => (Math.abs(k - cspot) < Math.abs(a - cspot) ? k : a), ks[0]) : null);
    const expiry = (b.option && b.option.expiry) || (chain ? chain.expiry : null);
    const walls = chain && cspot ? wallsOf(chain, cspot) : { ce: [], pe: [] };
    const pcr = chain ? pcrOf(chain) : null;
    const ow = this.oiWindow(sym, isIndex, chain, atmK, X);
    const pctCh = (a, b2) => (isNum(a) && isNum(b2) && b2 > 0 ? (a - b2) / b2 * 100 : null);
    let oiImproving = null, oiBuild = null, oiD15 = null;
    if (ow && !ow.why) {
      const totNow = isNum(ow.ceNowAll) && isNum(ow.peNowAll) ? ow.ceNowAll + ow.peNowAll : null, totThen = isNum(ow.ceThenAll) && isNum(ow.peThenAll) ? ow.ceThenAll + ow.peThenAll : null;
      oiD15 = pctCh(totNow, totThen);
      const pUp = isNum(ow.spotNow) && isNum(ow.spotThen) ? Math.sign(ow.spotNow - ow.spotThen) : null, oUp = isNum(oiD15) ? Math.sign(oiD15) : null;
      if (pUp !== null && oUp !== null && pUp !== 0 && oUp !== 0) oiBuild = pUp > 0 ? (oUp > 0 ? 'Long buildup' : 'Short covering') : (oUp > 0 ? 'Short buildup' : 'Long unwinding');
      const peAdd = pctCh(ow.peNowBelow, ow.peThenBelow), ceAdd = pctCh(ow.ceNowAbove, ow.ceThenAbove);
      if (dir === 'CALL' && isNum(peAdd) && isNum(ceAdd)) oiImproving = peAdd >= cfg.oi.improve_min_pct && ceAdd < 0;
      if (dir === 'PUT' && isNum(peAdd) && isNum(ceAdd)) oiImproving = ceAdd >= cfg.oi.improve_min_pct && peAdd < 0;
    }
    /* ── market / sector / relative strength ── */
    const nifty = X.rows.get('NIFTY');
    const sideNum = dir === 'CALL' ? 1 : dir === 'PUT' ? -1 : 0;
    const sideOfRow = (r) => { const s = r && r.tf && r.tf[confTf] ? r.tf[confTf].side : null; return s === 'UP' ? 1 : s === 'DOWN' ? -1 : null; };
    const nS = sym === 'NIFTY' ? null : sideOfRow(nifty);
    const market = !dir || nS === null ? null : (nS === sideNum ? 1 : -1);
    const sec = isIndex ? { index: null, why: 'index row' } : this.sectorIndexOf(sym);
    const secS = sec.index ? sideOfRow(X.rows.get(sec.index)) : null;
    const sector = !dir || secS === null ? null : secS === sideNum;
    const rs = isNum(b.chgPct) && nifty && isNum(nifty.chgPct) && sym !== 'NIFTY' ? b.chgPct - nifty.chgPct : null;
    const rsOk = !dir || !isNum(rs) ? null : (dir === 'CALL' ? rs >= cfg.score.rel_strength_min_pct : rs <= -cfg.score.rel_strength_min_pct);
    /* ── volume / VWAP from the scanner's closed 5-min bar ── */
    const relVol = num(l5.relVol), vwap = num(l5.vwap), close5 = num(l5.close);
    const volume = isNum(relVol) ? relVol > cfg.indicators.vol_spike_x : null;
    const vwapOk = !dir || !isNum(vwap) || !isNum(close5) ? null : (dir === 'CALL' ? close5 > vwap : close5 < vwap);
    /* ── option legs (side type; a row without side shows CE) ── */
    const type = dir === 'PUT' ? 'PE' : 'CE';
    const ai = ks.indexOf(atmK);
    const otmK = ai >= 0 ? (type === 'CE' ? ks[ai + 1] : ks[ai - 1]) : null;
    const lotI = this.lotOf(sym, isIndex, b.option ? b.option.lot : null);
    const T = yearsToExpiry(X.t, expiry, cfg), tEnd = yearsToExpiry(Math.max(X.t, dayStart(X.day) + hhmm(cfg.session.square_off) * 60e3), expiry, cfg);
    const sessionsLeft = expiry ? this.sessionsTo(X.day, expiry) : null;
    const legs = {};
    for (const [name, k] of [['atm', atmK], ['otm1', isNum(otmK) ? otmK : null]]) {
      const g = this.legOf(sym, isIndex, chain, k, type, X, b.option);
      if (!isNum(g.iv) && name === 'atm' && isNum(ivNowO ? (type === 'CE' ? ivNowO.ce : ivNowO.pe) : null)) g.iv = type === 'CE' ? ivNowO.ce : ivNowO.pe;
      if (!isNum(g.delta) && isNum(T) && g.iv > 0 && cspot && isNum(k)) { const v = bs({ S: cspot, K: k, T, iv: g.iv, type }); if (v) { g.delta = v.delta; g.deltaSrc = 'BS (r = 0, assumption F3)'; if (!isNum(g.thetaDay)) g.thetaDay = v.thetaDay; } }
      if (!isNum(g.thetaDay) && isNum(T) && g.iv > 0 && cspot && isNum(k)) { const v = bs({ S: cspot, K: k, T, iv: g.iv, type }); if (v) g.thetaDay = v.thetaDay; }
      g.spreadPct = g.bid > 0 && g.ask > 0 && g.ask >= g.bid ? (g.ask - g.bid) / ((g.ask + g.bid) / 2) * 100 : null;
      g.lot = lotI.lot; g.lotSrc = lotI.src;
      g.plan = optionPlan({ premium: g.premium, lot: lotI.lot, cfg, charges: this.charges });
      if (g.plan.capitalTooLow) flags.push(`CAPITAL TOO LOW (${name.toUpperCase()})`);
      const sessH = (hhmm(cfg.session.close) - hhmm(cfg.session.open)) / 60;
      g.thetaRsHr = isNum(g.thetaDay) && lotI.lot ? g.thetaDay * lotI.lot / sessH : null;
      legs[name] = g;
    }
    const A = legs.atm;
    /* ── expected move, breakeven, gates ── */
    const atr15 = num(l15.atr), atrD = this.dailyAtr(sym, X.day), atr5 = num(l5.atr);
    const em = expectedMove({ atr15, atrDaily: atrD, bars: barsLeft(X.m, cfg) });
    const be = breakevenMove(A.premium, A.delta);
    const wall = dir === 'CALL' ? (walls.ce[0] ? walls.ce[0].k : null) : dir === 'PUT' ? (walls.pe[0] ? walls.pe[0].k : null) : null;
    const card0 = lastCard || cards[cards.length - 1] || ((X.cards.get(sym) || []).slice(-1)[0] || null);
    const banG = gateOf(card0, 'foBan'), evG = gateOf(card0, 'eventDay');
    const eventDays = isIndex ? Infinity : this.eventDays(sym, X.day);
    const news = card0 ? card0.news : null, nSign = newsSign(news);
    const newsAgainst = !!(dir && nSign !== null && nSign !== sideNum);
    if (newsAgainst) flags.push('NEWS AGAINST');
    /* ── Phase 1D link ── */
    const wr = X.writing ? X.writing.filter((r) => r.underlying === sym) : null;
    const near = (above) => { if (!cspot) return []; const l = above ? ks.filter((k) => k > cspot).slice(0, SPEC_RULES.writing_near_strikes) : ks.filter((k) => k < cspot).slice(-SPEC_RULES.writing_near_strikes); return l; };
    let writing = null, writingWhy = null;
    if (wr && dir && ks.length) {
      const zone = dir === 'CALL' ? near(true) : near(false), cls = dir === 'CALL' ? 'CW' : 'PW';
      const hit = wr.find((r) => r.type === cls && zone.includes(r.strike) && isNum(r.strength) && r.strength >= cfg.writing.alert_heavy_strength);
      writing = !!hit; writingWhy = hit ? `${cls} ${hit.strike} strength ${hit.strength} at ${hit.time}` : `no ${cls} ≥ ${cfg.writing.alert_heavy_strength} at ${zone.join(', ') || '—'}`;
    }
    /* ── option flow (stocks: per-minute record of the ATM leg) ── */
    let optFlow = null, optFlowWhy = isIndex ? 'index option minutes carry no volume' : 'ATM leg not in the minute record';
    let burst = null;
    if (!isIndex && X.stock && chain && isNum(atmK)) {
      const c = X.stock.c.get(this.stockKey(sym, type, atmK, chain.expiry)), mi = this._mi(X.m, cfg) - 1;
      if (c) {
        const vw = IvOiEma.sessionVwap(c.p, c.v, mi), w = IvOiEma.windowVols(c.v, mi, mainTf, cfg.indicators.vol_avg), p = IvOiEma.lastAt(c.p, mi);
        if (vw && w && p) {
          optFlow = p.v > vw && w.last > cfg.score.option_flow_vol_x * w.avg;
          optFlowWhy = `premium ${r2(p.v)} vs VWAP ${r2(vw)}, 5-min vol ${Math.round(w.last)} vs ${cfg.score.option_flow_vol_x}× avg ${Math.round(w.avg)} (n=${w.n})`;
          burst = w.last > cfg.multiplier.strike_vol_burst_x * w.avg && p.v <= vw * (1 + SPEC_RULES.potential_vwap_slack_pct / 100);
        } else optFlowWhy = 'not enough minutes for VWAP / 20 windows';
      }
    }
    /* ── score ── */
    const sc = scoreSide({ emaCross, confirm: dir && sideOfRow(b) !== null ? sideOfRow(b) === sideNum : null, ivRising, oiImproving, volume, vwap: vwapOk, ivLevel, market, sector, rs: rsOk, optFlow, writing }, cfg);
    const opp = dir ? scoreSide({ emaCross: false, confirm: sideOfRow(b) !== null ? sideOfRow(b) === -sideNum : null, ivRising, oiImproving: oiImproving === null ? null : !oiImproving, volume, vwap: vwapOk === null ? null : !vwapOk,
      ivLevel, market: market === null ? null : -market, sector: sector === null ? null : !sector, rs: null, optFlow: null, writing: null }, cfg) : null;
    const gates = [
      gateRoom({ side: dir, spot: cspot, wall, premium: A.premium, delta: A.delta }, cfg),
      gateExpMove({ em: em.value, be }),
      gateTime({ m: X.m, shown: sc.shown }, cfg),
      gateIv({ ivNow, avg7: ivc.avg7, pct: ivc.pct, pctDays: ivc.pctDays, eventDays }, cfg),
      gateSpread({ bid: A.bid, ask: A.ask }, cfg),
      gateVolume({ volUnits: A.vol, lot: lotI.lot }, cfg),
      gateBan({ banned: banG ? (banG.pass === false ? true : banG.pass === true ? false : null) : null, isIndex }, cfg),
      gateWindow({ m: X.m }, cfg),
      gateExpiry({ sessionsLeft }, cfg),
      gateEvent({ eventToday: isIndex ? false : (evG && evG.pass !== null ? !evG.pass : (eventDays === 0 ? true : eventDays === null ? null : false)), isIndex }, cfg),
    ];
    const ivg = gates.find((g) => g.id === 'ivHigh'); if (ivg && ivg.flag) flags.push('IV TOO HIGH');
    const decision = decideSide({ dir, shown: sc.shown, gates, newsAgainst }, cfg);
    /* ── 1B potential for ATM and OTM1 ── */
    const pot = {};
    for (const [name, g] of Object.entries(legs)) {
      const px1 = potentialX({ spot: cspot, strike: g.strike, type, iv: g.iv, tEnd, move: em.value, premium: g.premium });
      const px2 = potentialX({ spot: cspot, strike: g.strike, type, iv: g.iv, tEnd, move: isNum(em.value) ? 2 * em.value : null, premium: g.premium });
      const probAbs = isNum(g.delta) ? Math.abs(g.delta) : null;
      const bucket = potentialBucket(px1, probAbs, cfg);
      const otmPct = cspot && isNum(g.strike) ? (type === 'CE' ? (g.strike - cspot) / cspot * 100 : (cspot - g.strike) / cspot * 100) : null;
      pot[name] = { px1, px2, prob: probAbs, probLabel: 'approx (|delta|, risk-neutral)', bucket, bucketLabel: bucket ? BUCKET_LABEL[bucket] : null,
        otmPct, measured: g.premium > 0 ? this.measured(isIndex ? 'INDEX' : 'STOCK', g.premium, X.m, sessionsLeft, isNum(otmPct) ? otmPct / 100 : null, cfg) : { measured: false, reason: 'premium missing' },
        capital: capitalView({ premium: g.premium, lot: lotI.lot, cfg, charges: this.charges }) };
    }
    const wallNear = (() => {
      const wk = wall; if (!isNum(wk) || !(atr5 > 0) || !cspot) return { v: null, why: 'wall / ATR missing' };
      const nearW = Math.abs(wk - cspot) <= cfg.oi.wall_near_atr * atr5;
      const r = chain.strikes.find((s) => s.k === wk), leg = r ? r[dir === 'CALL' ? 'ce' : 'pe'] : null;
      const then = isIndex ? this.chainAgo(sym, true, chain.at, cfg.oi.window_min) : null;
      let unw = null;
      if (isIndex && then) { const r0 = then.strikes.find((s) => s.k === wk); const l0 = r0 ? r0[dir === 'CALL' ? 'ce' : 'pe'] : null; if (leg && l0 && isNum(leg.oi) && isNum(l0.oi)) unw = leg.oi < l0.oi; }
      if (!isIndex && X.stock && chain) { const c = X.stock.c.get(this.stockKey(sym, dir === 'CALL' ? 'CE' : 'PE', wk, chain.expiry)), mi = this._mi(X.m, cfg) - 1; if (c) { const a = IvOiEma.oiAt(c.oi, mi), z = IvOiEma.oiAt(c.oi, mi - cfg.oi.window_min); if (a && z) unw = a.v < z.v; } }
      if (unw === null) return { v: null, why: `wall ${wk}: OI ${cfg.oi.window_min} min ago unknown` };
      return { v: nearW && unw, why: `wall ${wk} ${nearW ? 'within' : 'beyond'} ${cfg.oi.wall_near_atr} ATR, OI ${unw ? 'unwinding' : 'not unwinding'}` };
    })();
    let covering = null, coveringWhy = 'writing-flow not available';
    if (wr && dir) {
      const cls = dir === 'CALL' ? 'CSC' : 'PSC';
      const hit = isNum(wall) ? wr.find((r) => r.type === cls && r.strike === wall && isNum(r.strength) && r.strength >= cfg.writing.alert_covering_strength) : null;
      covering = !!hit; coveringWhy = hit ? `${cls} at wall ${wall}, strength ${hit.strength}` : `no ${cls} ≥ ${cfg.writing.alert_covering_strength} at the nearest wall`;
    }
    const mism = X.alerts.filter((a) => MISMATCH_RULES.has(a.rule) && (a.subject === sym || (a.contract && a.contract.sym === sym) || String(a.subject || '').startsWith(sym + ' ')));
    const lastMism = mism.length ? mism[mism.length - 1] : null;
    const mismFav = lastMism ? mismatchFavours(lastMism) : null;
    const newsScore = news && isNum(Number(news.score)) ? Number(news.score) : null;
    const potChecks = [
      { key: 'emaCross', label: 'EMA 9/21 cross in the side direction', value: emaCross, why: emaWhy },
      { key: 'wallSqueeze', label: 'Spot near a big OI wall AND the wall unwinding', value: wallNear.v, why: wallNear.why },
      { key: 'volBurst', label: `Strike volume > ${cfg.multiplier.strike_vol_burst_x}× avg, premium ≤ VWAP + ${SPEC_RULES.potential_vwap_slack_pct}%`, value: burst, why: burst === null ? optFlowWhy : null },
      { key: 'ivFromLow', label: `IV rising from IV %ile < ${SPEC_RULES.potential_iv_pctile_below}`, value: isNum(ivc.pct) && isNum(ivDOpen) ? (ivDOpen > 0 && ivc.pct < SPEC_RULES.potential_iv_pctile_below) : null, why: isNum(ivc.pct) ? null : (ivNoLive ? 'no live IV now' : 'IV history short') },
      { key: 'futBuild', label: 'Futures OI buildup agrees', value: null, why: 'no futures feed in the bot (THE-ONE-DOCUMENT F3)' },
      { key: 'gamma', label: `Days to expiry ≤ ${cfg.multiplier.expiry_gamma_days} and near the money`, value: isNum(sessionsLeft) ? sessionsLeft <= cfg.multiplier.expiry_gamma_days : null, why: 'near-ATM strike = high gamma (definition, docs/212)' },
      { key: 'indexSame', label: 'Index / sector moving the same way', value: market === null && sector === null ? null : (market === 1 || sector === true) },
      { key: 'rangeBreak', label: 'Range compression then breakout', value: null, why: 'needs the bar series — shown on the chart, not scored in the table' },
      { key: 'news', label: `News-lane score ≥ ${SPEC_RULES.news_strong} the side's way`, value: newsScore === null || nSign === null || !dir ? null : (newsScore >= SPEC_RULES.news_strong && nSign === sideNum) },
      { key: 'mismatch', label: 'Favourable OI–price mismatch (1C)', value: lastMism && dir ? (mismFav === null ? null : mismFav === dir) : null, why: lastMism ? lastMism.title : 'no mismatch alert today' },
      { key: 'covering', label: 'Writers covering at the nearest wall (1D)', value: covering, weight: SPEC_RULES.writing_potential_bonus, why: coveringWhy },
    ];
    const ps = potentialScore(potChecks);
    for (const p of Object.values(pot)) if (p.bucket) flags.push(p.bucket === 'LOTTERY' ? 'LOTTERY' : `${p.bucket} candidate`);
    /* ── data age ── */
    const ageSec = num(b.ageSec);
    const stale = isNum(ageSec) ? ageSec > cfg.alerts.stale_after_min * 60 : null;
    if (stale) flags.push('STALE');
    const decided = isNum(tf5.lastCrossEnd) ? tf5.lastCrossEnd : null;
    const row = {
      symbol: sym, kind: isIndex ? 'index' : 'stock', tag: isIndex ? '[INDEX]' : '[STOCK]',
      time: hmOf(X.t), asOf: new Date(X.t).toISOString(), side: decision.side, dir, waitReasons: decision.reasons,
      score: { shown: sc.shown, sign: dir === 'CALL' ? '+' : dir === 'PUT' ? '−' : '', raw: sc.raw, rawMax: sc.rawMax, has: sc.has, of: sc.of, parts: sc.parts, opposite: opp ? { raw: opp.raw, shown: opp.shown } : null },
      ema: { cross: crossToday ? (tf5.lastCross === 'UP' ? 'BULL 9×21' : 'BEAR 9×21') : null, valid: emaCross, why: emaWhy, crossTime: crossToday ? hmOf(tf5.lastCrossEnd) : null, crossEnd: crossToday ? tf5.lastCrossEnd : null,
        crossBarT: crossCard ? crossCard.barT : (crossToday ? tf5.lastCrossEnd - mainTf * 60e3 : null), crossPrice, barsSince: crossToday ? num(tf5.barsSince) : null, sinceCrossPct: crossToday ? sinceCross : null,
        eventId: (tf5.pairs && tf5.pairs['9x21'] && tf5.pairs['9x21'].eventId) || (crossCard ? crossCard.id : null), cardState: crossCard ? crossCard.state : null, side15: tf15.side || null, emaFast: num(tf5.emaFast), emaSlow: num(tf5.emaSlow) },
      iv: { now: ivNow, ce: ivNowO ? ivNowO.ce : null, pe: ivNowO ? ivNowO.pe : null, at: ivNowO ? ivNowO.at : null, src: ivNowO ? ivNowO.src : null, dOpen: ivDOpen, d30: isNum(ivNow) && iv30 ? ivNow - iv30.iv : null, vs7: ivVs7, avg7: ivc.avg7,
        pct: ivc.pct, pctDays: ivc.pctDays, pctMinDays: ivc.pctMinDays, rising: ivRising, level: ivLevel, history: isNum(ivc.pct) ? null : ivNoLive ? `no live IV now (no chain captured; history ${ivc.pctDays}/${ivc.pctMinDays} days is enough)` : `IV history short (${ivc.pctDays}/${ivc.pctMinDays} days)` },
      oi: { buildup: oiBuild ? `${oiBuild} (ATM±${SPEC_RULES.oi_atm_strikes} options; no futures feed)` : null, d15Pct: oiD15, improving: oiImproving, window: ow && !ow.why ? `${ow.minutes} min, ${ow.src}` : (ow ? ow.why : 'chain missing'), pcr },
      volX: relVol, vwap: { value: vwap, close: close5, side: isNum(vwap) && isNum(close5) ? (close5 > vwap ? 'above' : close5 < vwap ? 'below' : 'at') : null, ok: vwapOk },
      nifty: { side: nS === 1 ? 'UP' : nS === -1 ? 'DOWN' : null, effect: market }, sector: { index: sec.index, why: sec.why, side: secS === 1 ? 'UP' : secS === -1 ? 'DOWN' : null, agrees: sector },
      rsPct: rs, optFlow: { ok: optFlow, why: optFlowWhy },
      roomPct: (gates[0].roomPct ?? null), expMove: { pts: em.value, pct: isNum(em.value) && cspot ? em.value / cspot * 100 : null, capped: em.capped, why: em.why, atr15, atrDaily: atrD },
      beMove: { pts: be, pct: isNum(be) && cspot ? be / cspot * 100 : null },
      thetaRsHr: A.thetaRsHr, potential: pot, potentialScore: ps,
      mismatch: lastMism ? { title: lastMism.title, hm: lastMism.hm, rule: lastMism.rule, favours: mismFav } : null,
      writingLink: { penalty: writing, why: writingWhy, covering, coveringWhy },
      legs, lot: lotI.lot, lotSrc: lotI.src, expiry, sessionsLeft, spot: cspot, chainAt: chain ? new Date(chain.at).toISOString() : null, chainSrc: chain ? chain.src : null,
      walls: { ce: walls.ce.slice(0, 3), pe: walls.pe.slice(0, 3) },
      news: news ? { score: newsScore, dir: news.dir || null, sign: nSign, title: news.title || null, against: newsAgainst } : null,
      gates, flags: [...new Set(flags)], ageSec, stale, decidedBarEnd: decided,
      exitPlan: decision.side === 'WAIT' ? null : exitPlanText(cfg),
      ivCheck: ivCheck7({ A, ivc, ivNow, ivOpen, ivOpenAt: ivOpenO ? ivOpenO.at : null, spot: cspot, spotOpen: this.spotAt(sym, isIndex, ivOpenO ? ivOpenO.at : null, X), be, T, sessionsLeft, eventDays, lot: lotI.lot, chain, type, cfg }),
      chart: chartLink(sym, mainTf, crossCard ? crossCard.barT : (crossToday ? tf5.lastCrossEnd - mainTf * 60e3 : null)),
    };
    return row;
  }

  async table({ type = null, side = null, minScore = null, force = false } = {}) {
    const t = this.now();
    const fresh = this.cache.table && t - this.cache.at < (this.deps.cacheMs || 60e3) && !force;
    if (!fresh) {
      if (!this.cache.building) {
        this.cache.building = (async () => {
          const t0 = Date.now();
          const X = await this.gather(t);
          const rows = [];
          for (const sym of X.rows.keys()) { try { const r = this.rowFor(sym, X); if (r) rows.push(r); } catch (e) { this.stats.lastError = `${sym}: ${String(e.message).slice(0, 160)}`; } }
          rows.sort((a, b) => (b.side !== 'WAIT') - (a.side !== 'WAIT') || b.score.shown - a.score.shown || b.score.raw - a.score.raw);
          this.cache = { table: { day: X.day, at: new Date(t).toISOString(), boardAt: X.board.at, market: X.board.market || null, rows }, at: t, building: null };
          this.stats.builds++; this.stats.lastBuildMs = Date.now() - t0;
          return this.cache.table;
        })().catch((e) => { this.cache.building = null; this.stats.lastError = String(e.message).slice(0, 200); throw e; });
      }
      await this.cache.building;
    }
    const T = this.cache.table; let rows = T.rows;
    if (type === 'stock' || type === 'index') rows = rows.filter((r) => r.kind === type);
    if (side === 'CALL' || side === 'PUT' || side === 'WAIT') rows = rows.filter((r) => r.side === side);
    if (isNum(minScore)) rows = rows.filter((r) => r.score.shown >= minScore);
    return { ok: true, ...T, bars: 'sampled', barsWhy: 'index premiums: data/opt-candles 1-min (REST chain samples); stock premiums: data/blast-watch/min (one last price a minute)', count: rows.length, rows, honesty: HONESTY, config: 'config/option-system.json (option-config.js)', columns: COLUMNS };
  }

  /* ════════════════════════════════════════════════════════════════════════════════════════════
     5. BOARDS (1A multiplier, mismatch, writing, lottery, reversal)
     ════════════════════════════════════════════════════════════════════════════════════════════ */
  async boardMultiplier({ limit = 300 } = {}) {
    const cfg = this.cfg(), t = this.now(), day = ymd(t), m = minIST(t);
    this._day(day);
    const S = this.readStockMinutes(day, cfg), I = this.readIndexMinutes(day, cfg), sw = this.readSweep(day), al = this.readAlerts(day);
    for (const inst of ['NIFTY', 'BANKNIFTY', 'SENSEX']) this.readIndexChain(day, inst);
    let tbl = null; try { tbl = await this.table(); } catch (_) { tbl = null; }
    const byRow = new Map(tbl ? tbl.rows.map((r) => [r.symbol, r]) : []);
    const W = this.wf(); let wrows = null; try { wrows = W ? W.board({ tfs: [cfg.candles.main_tf], scope: 'today', upto: t }).rows : null; } catch (_) { wrows = null; }
    const upto = Math.min(m, hhmm(cfg.session.close)) - hhmm(cfg.session.open) - 1;
    const out = [], ms = cfg.multiplier.milestones;
    const reasonFor = (sym, strike, type, px, row) => {
      const r = [];
      if (isNum(px.px1)) { const bk = potentialBucket(px.px1, px.prob, cfg); if (bk) r.push(`1B ${BUCKET_LABEL[bk]} (Potential ${r1(px.px1)}X, prob ${r2(px.prob)} approx)`); }
      const mm = al.filter((a) => MISMATCH_RULES.has(a.rule) && (a.subject === sym || String(a.subject || '').startsWith(sym + ' ') || (a.contract && a.contract.sym === sym)));
      if (mm.length) r.push(`1C ${mm[mm.length - 1].title} @ ${mm[mm.length - 1].hm}`);
      const w = wrows ? wrows.filter((x) => x.underlying === sym && x.strike === strike && x.side === type) : [];
      if (w.length) r.push(`1D ${w[0].typeName} ${w[0].strike} (strength ${w[0].strength ?? '—'}) @ ${w[0].time}`);
      return r.length ? r.join(' · ') : null;
    };
    const addRow = (o) => {
      const mo = multipleOf(o.p, upto, ms); if (!mo || !(mo.multLow >= ms[0])) return;
      const row = byRow.get(o.sym);
      const px = this.contractPotential(o, row, cfg, t);
      out.push({ contract: `${o.sym} ${o.strike} ${o.type}`, underlying: o.sym, src: o.src, tag: o.src === 'INDEX' ? '[INDEX]' : '[STOCK]', strike: o.strike, type: o.type, expiry: o.expiry,
        daysLeft: o.expiry ? this.sessionsTo(day, o.expiry) : null, low: mo.low, lowAt: hm(hhmm(cfg.session.open) + mo.lowI), now: mo.now, nowAt: hm(hhmm(cfg.session.open) + mo.nowI),
        multLow: mo.multLow, multOpen: mo.multOpen, multPrev: o.prevClose > 0 ? mo.now / o.prevClose : null, prevClose: o.prevClose || null,
        milestone: mo.milestone ? `${mo.milestone.k}X` : null, milestoneK: mo.milestone ? mo.milestone.k : null, minutesTaken: mo.milestone ? mo.milestone.mins : null,
        hits: mo.hits.map((h) => ({ k: h.k, at: hm(hhmm(cfg.session.open) + h.i), mins: h.mins })),
        delta: o.delta, deltaSrc: o.deltaSrc, iv: o.iv, oiChg: o.oiChg, oiChgSrc: o.oiChgSrc, volX: o.volX, potential: px,
        reason: reasonFor(o.sym, o.strike, o.type, px, row),
        chart: chartLink(o.sym, cfg.candles.main_tf, dayStart(day) + (hhmm(cfg.session.open) + (mo.milestone ? mo.lowI + mo.milestone.mins : mo.nowI)) * 60e3, { strike: o.strike, type: o.type, expiry: o.expiry }) });
    };
    /* stocks: the blast-watch ladder */
    for (const [k, c] of S.c) {
      if (k.startsWith('S:')) continue;
      const [sym, type, ks, expiry] = k.split('|'); const strike = Number(ks);
      const ch = sw.get(sym), r = ch ? ch.strikes.find((s) => s.k === strike) : null, L = r ? r[type === 'CE' ? 'ce' : 'pe'] : null;
      const spot = (IvOiEma.lastAt((S.c.get('S:' + sym) || {}).p, upto) || {}).v ?? null;
      const T = yearsToExpiry(t, expiry, cfg); const iv = L ? L.iv : null;
      const d = isNum(T) && iv > 0 && spot ? bs({ S: spot, K: strike, T, iv, type }) : null;
      const oiN = IvOiEma.oiAt(c.oi, upto), oi0 = (() => { for (let i = 0; i <= upto; i++) if (isNum(c.oi[i]) && c.oi[i] >= 0) return c.oi[i]; return null; })();
      const w = IvOiEma.windowVols(c.v, upto, cfg.candles.main_tf, cfg.indicators.vol_avg);
      addRow({ src: 'STOCK', sym, type, strike, expiry, p: c.p, spot, iv, delta: d ? d.delta : null, deltaSrc: d ? 'BS (r = 0)' : null, prevClose: null,
        oiChg: oiN && isNum(oi0) ? oiN.v - oi0 : null, oiChgSrc: 'since the first minute recorded today (units)', volX: w && w.avg > 0 ? w.last / w.avg : null });
    }
    /* indices: the polled strikes */
    for (const [, c] of I.c) {
      const snaps = this.st.chain.get(c.inst); const snap = snaps && snaps.snaps.length ? snaps.snaps[snaps.snaps.length - 1] : null;
      const r = snap ? snap.strikes.find((s) => s.k === c.strike) : null, L = r ? r[c.type === 'CE' ? 'ce' : 'pe'] : null;
      const expiry = (snap && snap.expiry) || safe(() => require('./alerts-prob.js').indexExpiry(c.inst, day, this.cal));
      let volX = null;
      if (snaps && snaps.snaps.length >= 3) {
        const vs = snaps.snaps.map((s) => { const q = s.strikes.find((x) => x.k === c.strike); const l = q ? q[c.type === 'CE' ? 'ce' : 'pe'] : null; return l ? l.vol : null; });
        const d = []; for (let i = 1; i < vs.length; i++) if (isNum(vs[i]) && isNum(vs[i - 1]) && vs[i] >= vs[i - 1] && ymd(snaps.snaps[i].at) === day) d.push(vs[i] - vs[i - 1]);
        if (d.length >= 2) { const lastD = d[d.length - 1], prior = d.slice(-21, -1); const avg = prior.reduce((a, b) => a + b, 0) / prior.length; volX = avg > 0 ? lastD / avg : null; }
      }
      const first = snaps ? snaps.snaps.find((s) => ymd(s.at) === day) : null, r0 = first ? first.strikes.find((s) => s.k === c.strike) : null, L0 = r0 ? r0[c.type === 'CE' ? 'ce' : 'pe'] : null;
      addRow({ src: 'INDEX', sym: c.inst, type: c.type, strike: c.strike, expiry, p: c.p, spot: snap ? snap.spot : null, iv: L ? L.iv : null, delta: L ? L.delta : null, deltaSrc: L && isNum(L.delta) ? 'feed' : null,
        prevClose: L ? L.prevClose : null, oiChg: L && L0 && isNum(L.oi) && isNum(L0.oi) ? L.oi - L0.oi : null, oiChgSrc: 'since the first warehouse snapshot today (units)', volX });
    }
    out.sort((a, b) => b.multLow - a.multLow);
    return { ok: true, name: 'multiplier', day, at: new Date(t).toISOString(), bars: 'sampled', barsWhy: 'index premiums: data/opt-candles 1-min (REST chain samples); stock premiums: data/blast-watch/min (one last price a minute)', count: out.length, rows: out.slice(0, limit), milestones: ms,
      note: 'A FACT, not a forecast: the premium is k× its lowest close today. Closes only (index: 1-min candles; stock: per-minute last price). Time taken = minutes from the day low to the first minute at k×.',
      columns: ['Contract', 'Underlying', 'Strike', 'CE/PE', 'Expiry', 'Days left', 'Low → Now', 'Multiple (low / open / prev close)', 'Milestone', 'Time taken', 'Delta', 'IV', 'OI Δ', 'Volume x', 'Reason (1B/1C/1D)'] };
  }
  /** Potential X of one arbitrary contract, from the underlying's expected move (table row) */
  contractPotential(o, row, cfg, t) {
    const em = row && row.expMove ? row.expMove.pts : null;
    if (!isNum(em) || !o.spot || !(o.iv > 0)) return { px1: null, px2: null, prob: isNum(o.delta) ? Math.abs(o.delta) : null, why: !isNum(em) ? 'expected move of the underlying unknown' : 'spot / IV missing' };
    const day = ymd(t), tEnd = yearsToExpiry(Math.max(t, dayStart(day) + hhmm(cfg.session.square_off) * 60e3), o.expiry, cfg);
    const ser = o.p; let prem = null; for (let i = ser.length - 1; i >= 0; i--) if (ser[i] > 0) { prem = ser[i]; break; }
    return { px1: potentialX({ spot: o.spot, strike: o.strike, type: o.type, iv: o.iv, tEnd, move: em, premium: prem }), px2: potentialX({ spot: o.spot, strike: o.strike, type: o.type, iv: o.iv, tEnd, move: 2 * em, premium: prem }),
      prob: isNum(o.delta) ? Math.abs(o.delta) : null, probLabel: 'approx (|delta|)' };
  }
  async boardLottery({ limit = 200 } = {}) {
    const cfg = this.cfg(), t = this.now(), day = ymd(t), m = minIST(t);
    let tbl; try { tbl = await this.table(); } catch (e) { return { ok: false, error: e.message }; }
    const out = [], cand = [];
    for (const row of tbl.rows) {
      const chain = this.chainOf(row.symbol, row.kind === 'index', day); if (!chain || !row.spot) continue;
      const em = row.expMove.pts; if (!isNum(em)) continue;
      const tEnd = yearsToExpiry(Math.max(t, dayStart(day) + hhmm(cfg.session.square_off) * 60e3), chain.expiry, cfg), T = yearsToExpiry(t, chain.expiry, cfg);
      const n = row.kind === 'index' ? cfg.universe.index_strikes_each_side : cfg.universe.stock_strikes_each_side;
      const ks = chain.strikes.map((s) => s.k); const ai = ks.reduce((bi, k, i) => (Math.abs(k - row.spot) < Math.abs(ks[bi] - row.spot) ? i : bi), 0);
      for (const s of chain.strikes.slice(Math.max(0, ai - n), ai + n + 1)) for (const type of ['CE', 'PE']) {
        const L = s[type === 'CE' ? 'ce' : 'pe']; if (!L || !(L.ltp > 0) || !(L.iv > 0)) continue;
        const delta = isNum(L.delta) ? L.delta : (isNum(T) ? (bs({ S: row.spot, K: s.k, T, iv: L.iv, type }) || {}).delta : null);
        const px1 = potentialX({ spot: row.spot, strike: s.k, type, iv: L.iv, tEnd, move: em, premium: L.ltp });
        const px2 = potentialX({ spot: row.spot, strike: s.k, type, iv: L.iv, tEnd, move: 2 * em, premium: L.ltp });
        const prob = isNum(delta) ? Math.abs(delta) : null, bucket = potentialBucket(px1, prob, cfg); if (!bucket) continue;
        const otm = type === 'CE' ? (s.k - row.spot) / row.spot * 100 : (row.spot - s.k) / row.spot * 100;
        const sess = this.sessionsTo(day, chain.expiry);
        const lot = row.lot;
        const r = { contract: `${row.symbol} ${s.k} ${type}`, underlying: row.symbol, tag: row.tag, strike: s.k, type, expiry: chain.expiry, daysLeft: sess, premium: L.ltp, iv: L.iv, delta, deltaSrc: isNum(L.delta) ? 'feed' : 'BS (r = 0)',
          px1, px2, prob, probLabel: 'approx (|delta|, risk-neutral)', bucket, bucketLabel: BUCKET_LABEL[bucket], side: bucket === 'LOTTERY' ? 'NO SIDE (LOTTERY)' : null,
          otmPct: otm, measured: this.measured(row.kind === 'index' ? 'INDEX' : 'STOCK', L.ltp, m, sess, otm / 100, cfg), capital: capitalView({ premium: L.ltp, lot, cfg, charges: this.charges }),
          chainAgeMin: r1((t - chain.at) / 60e3), chart: chartLink(row.symbol, cfg.candles.main_tf, null, { strike: s.k, type, expiry: chain.expiry }) };
        (bucket === 'LOTTERY' ? out : cand).push(r);
      }
    }
    out.sort((a, b) => b.px1 - a.px1); cand.sort((a, b) => b.px1 - a.px1);
    return { ok: true, name: 'lottery', day, at: new Date(t).toISOString(), title: 'LOTTERY — very low probability', count: out.length, rows: out.slice(0, limit), candidates: cand.slice(0, limit),
      rule: `Potential X ≥ ${cfg.multiplier.lottery_min_x} at 1× the expected move. Never given an automatic CALL/PUT. Prob = |delta| (risk-neutral, approx); the measured column is what happened in the bot's own recorded days (n ≥ ${cfg.stats.min_samples_for_pct} only).` };
  }
  boardMismatch() {
    const t = this.now(), day = ymd(t); this._day(day);
    const rows = this.readAlerts(day).filter((a) => MISMATCH_RULES.has(a.rule)).slice().reverse().map((a) => ({ time: a.hm, at: a.at, rule: a.rule, type: a.name, title: a.title, tag: a.tag,
      underlying: a.subject || (a.contract ? a.contract.sym : null), contract: a.contract, favours: mismatchFavours(a), detail: [...(a.fields.extra2 || []), ...(a.fields.extra3 || [])].join(' · ') || a.fields.oiWall || null,
      gu: a.gu || null, chart: a.chart || null, strength: num(a.fields.strength) }));
    return { ok: true, name: 'mismatch', day, count: rows.length, rows, source: 'alerts-engine log (rule #7 oi-mismatch and the wall / silent-build-up rules) — descriptive, docs/204 + docs/209 T3 FAIL' };
  }
  boardWriting({ limit = 500 } = {}) {
    const W = this.wf(); if (!W) return { ok: false, error: 'writing-flow not loaded' };
    const cfg = this.cfg();
    const b = W.board({ tfs: [cfg.candles.main_tf, cfg.candles.confirm_tf], scope: 'today', upto: this.now(), limit });
    const meaning = (r) => (r.type === 'CW' ? 'Resistance building' : r.type === 'PW' ? 'Support building' : r.type === 'CSC' ? 'Resistance breaking (call writers covering)' : r.type === 'PSC' ? 'Support breaking (put writers covering)' : r.typeName);
    /* OI now / Δ 15 min / Δ day per strike: writing-flow's own OI profile (contracts), one read per underlying */
    const prof = new Map();
    const profOf = (sym) => {
      if (prof.has(sym)) return prof.get(sym);
      let m = null; try { const c = W.chart(sym, cfg.candles.main_tf, this.now()); if (c && c.ok) m = new Map((c.profile || []).map((p) => [p.strike, p])); } catch (_) { m = null; }
      prof.set(sym, m); return m;
    };
    return { ...b, name: 'writing', rows: (b.rows || []).map((r) => {
      const p = profOf(r.underlying), x = p ? p.get(r.strike) : null, s = r.side === 'CE' ? 'ce' : 'pe';
      return { ...r, meaning: meaning(r), oiNow: x ? x[s + 'Oi'] : null, oiChg15: x ? x[s + 'Chg15'] : null, oiChgDay: x ? x[s + 'ChgDay'] : null };
    }) };
  }
  /**
   * Phase 1E rows from reversal-engine.js (built by the 1E agent). A past / today's day is read from recorded files
   * (measured ~9 s for 213 symbols, uncached) — so the real module runs in a worker thread and never blocks the
   * bot's event loop; the answer is cached reversal.cacheMs (5 min) per day. 'live' needs the ema-scanner mount
   * handle, which server.js does not keep: the engine's own "why" is returned as it is.
   * The family's walk-forward verdict is applied here: PF after costs < 1.3 → every row "NO SIDE" (spec Phase 4).
   */
  async boardReversal({ day = null } = {}) {
    const R = this.reversal;
    if (!R || typeof R.getReversalRows !== 'function') return { ok: false, pending: true, name: 'reversal', note: 'coming in Phase 1E — reversal-engine.js is not installed yet' };
    const today = ymd(this.now());
    const want = day === 'live' || /^\d{4}-\d{2}-\d{2}$/.test(String(day || '')) ? day : today;
    let out = await this._reversalRows(want);
    let fellBack = null;
    if (!day && (!out.ok || !out.count) && this.cal && this.cal.prevTradingDay) { fellBack = want; out = await this._reversalRows(this.cal.prevTradingDay(today)); }
    const st = this.reversalStats();
    const v = st.ok && st.stats.backtest ? st.stats.backtest.verdict : null;
    const blocked = !v || v.pass !== true;
    const rows = (Array.isArray(out) ? out : (out.rows || [])).map((r) => ({ ...r, engineSide: r.side, side: blocked && r.side !== 'WAIT' ? 'NO SIDE' : r.side, sym: r.sym || r.symbol }));
    return { ok: out.ok !== false, name: 'reversal', day: out.day || want, fellBackFrom: fellBack, count: rows.length, rows, why: out.why || null, skipped: out.skipped || null, columns: out.columns || null, notes: out.notes || null,
      verdict: v, verdictText: v ? v.text : 'no walk-forward result yet — no side, no live alert', live: false,
      rule: blocked ? 'Reversal family FAILED its walk-forward test after costs → rows are shown for study only: NO side, NO live alert.' : null,
      definitions: st.ok ? st.stats.definitions : null, paper: st.ok ? st.stats.paper : null };
  }
  async _reversalRows(day) {
    this._rev = this._rev || new Map();
    const c = this._rev.get(day), ttl = (this.deps.reversalCacheMs || 300e3);
    if (c && this.now() - c.at < ttl) return c.v;
    let v;
    const file = this.deps.reversal === undefined ? path.join(__dirname, 'reversal-engine.js') : null;
    if (file && this.deps.reversalWorker !== false) {
      v = await new Promise((resolve) => {
        let W; try {
          const { Worker } = require('worker_threads');
          W = new Worker(`const { parentPort, workerData } = require('worker_threads');
            try { const r = require(workerData.file).getReversalRows(workerData.day); parentPort.postMessage(JSON.parse(JSON.stringify(r))); }
            catch (e) { parentPort.postMessage({ ok: false, why: String(e && e.message || e).slice(0, 200) }); }`, { eval: true, workerData: { file, day } });
        } catch (e) { resolve({ ok: false, why: 'worker: ' + e.message }); return; }
        W.once('message', (m) => { resolve(m); W.terminate(); });
        W.once('error', (e) => resolve({ ok: false, why: 'worker: ' + String(e.message).slice(0, 160) }));
      });
    } else {
      try { v = this.reversal.getReversalRows(day); } catch (e) { v = { ok: false, why: String(e.message).slice(0, 200) }; }
    }
    this._rev.set(day, { at: this.now(), v });
    return v;
  }
  /** rows: true → backtest.realPrices.rows included (T70: omitted by default, ?rows=1 on the route) */
  reversalStats({ rows = false } = {}) {
    const R = this.reversal;
    if (!R || typeof R.getReversalStats !== 'function') return { ok: false, pending: true, note: 'coming in Phase 1E — reversal-engine.js is not installed yet' };
    try { const s = R.getReversalStats({ rows: !!rows }); const { lineFor, ...rest } = s || {}; void lineFor; return { ok: true, stats: rest }; } catch (e) { return { ok: false, error: String(e.message).slice(0, 200) }; }
  }
  /** T73 GET /api/iv-oi-ema/learning — read only: the files are read, nothing is written, nothing is applied. */
  learning() {
    const st = this.reversalStats();
    const file = path.join(this.dirs.alerts, 'learning.jsonl');
    let rows = [], bad = 0, why = null;
    try { for (const l of fs.readFileSync(file, 'utf8').split('\n')) { if (!l.trim()) continue; try { rows.push(JSON.parse(l)); } catch (_) { bad++; } } }
    catch (e) { if (e.code !== 'ENOENT') throw e; why = 'no learning log yet (data/alerts-engine/learning.jsonl — written by the 15:45 alerts summary)'; }
    return learningView({ reversal: st.ok ? st.stats : null, reversalWhy: st.ok ? null : (st.note || st.error || 'reversal stats unavailable'), learningRows: rows, learningBad: bad, learningWhy: why, now: this.now() });
  }

  /* ════════════════════════════════════════════════════════════════════════════════════════════
     6. CHART + OPTION views
     ════════════════════════════════════════════════════════════════════════════════════════════ */
  async chart(sym, { tf = 5, at = null } = {}) {
    const cfg = this.cfg(), t = this.now(), day = ymd(t);
    const S = String(sym).toUpperCase(), isIndex = INDICES.has(S);
    const j = await this.fetch(`/api/chart/candles?symbol=${encodeURIComponent(S)}&tf=${tf}`);
    if (!j || !j.ok || !Array.isArray(j.candles)) return { ok: false, symbol: S, tf, error: (j && (j.error || j.note)) || 'no candles', source: '/api/chart/candles' };
    const vol = new Map((j.volume || []).map((v) => [v.x, v.y]));
    let candles = j.candles.map((c) => ({ t: c[0], o: c[1], h: c[2], l: c[3], c: c[4], v: vol.has(c[0]) ? vol.get(c[0]) : null }));
    const formingDropped = candles.length && candles[candles.length - 1].t + tf * 60e3 > t;
    if (formingDropped) candles = candles.slice(0, -1);                 // closed candles only
    const closes = candles.map((c) => c.c);
    const e9 = emaSeries(closes, cfg.ema.fast, cfg.ema.seed), e21 = emaSeries(closes, cfg.ema.slow, cfg.ema.seed);
    const vb = vwapBands(candles, cfg.indicators.vwap_band_sd);
    /* today's crosses: the scanner's stored events for this tf (all states) */
    this._day(day); const cardsBy = this.readCards(day);
    const crosses = (cardsBy.get(S) || []).filter((c) => c.tf === tf).map((c) => ({ id: c.id, t: c.barT, end: c.barEnd, dir: c.cross === 'UP' ? 'BULL' : 'BEAR', price: c.close, emaFast: c.emaFast, emaSlow: c.emaSlow, state: c.state, late: c.late,
      label: `EMA 9×21 @ ${hmOf(c.barEnd)}, ₹${Number(c.close).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` }));
    const fi = at !== null ? focusIndex(candles, at, tf) : (crosses.length ? focusIndex(candles, Math.floor(crosses[crosses.length - 1].t / 1000), tf) : candles.length - 1);
    let info = null;
    if (fi !== null && fi >= 0 && candles[fi]) {
      const c = candles[fi], lastC = candles[candles.length - 1];
      const cr = crosses.find((x) => x.t === c.t) || null;
      info = { index: fi, t: c.t, time: hmOf(c.t + tf * 60e3), candleOpen: hmOf(c.t), price: cr ? cr.price : c.c, emaFast: e9[fi], emaSlow: e21[fi], barsSince: candles.length - 1 - fi,
        sincePct: lastC ? (lastC.c - c.c) / c.c * 100 : null, cross: cr, label: cr ? cr.label : `${hmOf(c.t + tf * 60e3)} close ₹${c.c}` };
    }
    /* OI walls (top 3) and writing layers */
    const chain = this.chainOf(S, isIndex, day) || (isIndex ? null : this.readSweep(day).get(S));
    const spot = chain ? chain.spot : (candles.length ? candles[candles.length - 1].c : null);
    const walls = chain && spot ? wallsOf(chain, spot) : { ce: [], pe: [] };
    let writing = null;
    const W = this.wf();
    if (W && [3, 5, 15].includes(Number(tf))) { try { const w = W.chart(S, Number(tf), t); writing = w && w.ok ? { zones: w.zones, walls: w.walls, events: w.events, sr: w.sr, label: w.label } : { ok: false, why: w && (w.why || w.error) }; } catch (e) { writing = { ok: false, why: e.message }; } }
    return { ok: true, symbol: S, kind: isIndex ? 'index' : 'stock', tag: isIndex ? '[INDEX]' : '[STOCK]', tf, day, at, focus: info, formingDropped: !!formingDropped,
      candles: candles.map((c, i) => ({ ...c, ema9: e9[i], ema21: e21[i], vwap: vb[i].vwap, vwapUp: vb[i].up, vwapDn: vb[i].dn })),
      crosses, oiWalls: { ce: walls.ce.slice(0, 3), pe: walls.pe.slice(0, 3), at: chain ? new Date(chain.at).toISOString() : null, src: chain ? chain.src : null }, writing,
      vwapNote: isIndex ? 'An index has zero volume (THE-ONE-DOCUMENT V1) — VWAP is not defined and is not drawn.' : `session VWAP (hlc3) ± ${cfg.indicators.vwap_band_sd} SD, volume weighted`,
      ema: { fast: cfg.ema.fast, slow: cfg.ema.slow, seed: cfg.ema.seed }, source: `candles: ${j.source || '/api/chart/candles'} (opened by a person — never polled); crosses: the EMA scanner ledger`,
      deepLink: `/iv-oi-ema.html?symbol=${encodeURIComponent(S)}&tf=${tf}${info ? `&at=${Math.floor(info.t / 1000)}` : ''}` };
  }
  async option(sym, { tf = null } = {}) {
    const cfg = this.cfg(), t = this.now(), day = ymd(t), S = String(sym).toUpperCase();
    let tbl; try { tbl = await this.table(); } catch (e) { return { ok: false, error: e.message }; }
    const row = tbl.rows.find((r) => r.symbol === S);
    if (!row) return { ok: false, symbol: S, error: `${S} is not in the scanner board` };
    const isIndex = row.kind === 'index', open = hhmm(cfg.session.open), tfm = tf || cfg.candles.main_tf;
    const ivs = (this.readIv(day).get(S) || []).map((r) => ({ t: r.at, iv: r.iv, ce: r.ce, pe: r.pe }));
    const series = {};
    const chain = this.chainOf(S, isIndex, day);
    for (const type of ['CE', 'PE']) {
      const k = row.legs.atm.strike; if (!isNum(k)) { series[type] = null; continue; }
      let p = null, oi = null;
      if (isIndex) { const c = this.readIndexMinutes(day, cfg).c.get(`${S}|${type}|${k}`); p = c ? c.p : null; }
      else { const X = this.readStockMinutes(day, cfg); const c = chain ? X.c.get(this.stockKey(S, type, k, chain.expiry)) : null; p = c ? c.p : null; oi = c ? c.oi : null; }
      const bars = [];
      if (p) for (let s = 0; s + tfm <= p.length; s += tfm) { let o = null, h = -Infinity, l = Infinity, c = null; for (let i = s; i < s + tfm; i++) { const v = p[i]; if (!(v > 0)) continue; if (o === null) o = v; h = Math.max(h, v); l = Math.min(l, v); c = v; } const tt = dayStart(day) + (open + s) * 60e3; if (c !== null && tt + tfm * 60e3 <= t) bars.push({ t: tt, o, h, l, c }); }
      const oiSer = [];
      if (oi) for (let i = 0; i < oi.length; i++) if (isNum(oi[i]) && oi[i] >= 0) oiSer.push({ t: dayStart(day) + (open + i) * 60e3, oi: oi[i] });
      if (isIndex) { const st = this.st.chain.get(S); if (st) for (const s of st.snaps) { if (ymd(s.at) !== day) continue; const r = s.strikes.find((x) => x.k === k); const l = r ? r[type === 'CE' ? 'ce' : 'pe'] : null; if (l && isNum(l.oi)) oiSer.push({ t: s.at, oi: l.oi }); } }
      const ref = row.legs.atm.type === type ? row.legs.atm.premium : (bars.length ? bars[bars.length - 1].c : null);
      const T = cfg.option_trade;
      series[type] = { strike: k, bars, oi: oiSer, lines: ref > 0 ? { entryRef: ref, sl: ref * (1 - T.sl_pct / 100), book: ref * (1 + T.partial_book_pct / 100), target: ref * (1 + T.target_pct / 100) } : null,
        src: isIndex ? 'data/opt-candles (1-min closes)' : 'data/blast-watch/min (per-minute last price)' };
    }
    return { ok: true, symbol: S, tag: row.tag, expiry: row.expiry, bars: 'sampled', barsWhy: 'index premiums: data/opt-candles 1-min (REST chain samples); stock premiums: data/blast-watch/min (one last price a minute)', legs: row.legs, ivSeries: ivs, series, thetaRsHr: row.thetaRsHr, potential: row.potential, ivCheck: row.ivCheck, exitPlan: exitPlanText(cfg),
      note: 'Premium pane = recorded minute closes aggregated to the chart timeframe (closed bars only). Lines: SL / +book / target from the current ATM premium.' };
  }
  status() { return { ok: true, builds: this.stats.builds, lastBuildMs: this.stats.lastBuildMs, lastError: this.stats.lastError, cachedAt: this.cache.at ? new Date(this.cache.at).toISOString() : null, inputs: this.stats.inputs, reversal: !!(this.reversal && this.reversal.getReversalRows), dirs: this.dirs }; }
}

/* ── helpers used by rows, boards and the chart ── */
const MISMATCH_RULES = new Set(['mismatch', 'silentBuildup', 'oiWallShift', 'oiWallSqueeze', 'squeezeBreakout', 'writersCovering']);
function mismatchFavours(a) {
  const s = String((a.fields && a.fields.side) || '').toUpperCase();
  if (/CALL/.test(s) && !/PUT/.test(s)) return 'CALL';
  if (/PUT/.test(s) && !/CALL/.test(s)) return 'PUT';
  return null;
}
/** CE walls = strikes above spot by CE OI (desc); PE walls = strikes below spot by PE OI (desc) */
function wallsOf(chain, spot) {
  const ce = chain.strikes.filter((s) => s.k > spot && s.ce && isNum(s.ce.oi) && s.ce.oi > 0).map((s) => ({ k: s.k, oi: s.ce.oi })).sort((a, b) => b.oi - a.oi);
  const pe = chain.strikes.filter((s) => s.k < spot && s.pe && isNum(s.pe.oi) && s.pe.oi > 0).map((s) => ({ k: s.k, oi: s.pe.oi })).sort((a, b) => b.oi - a.oi);
  return { ce, pe };
}
function pcrOf(chain) {
  let c = 0, p = 0, nc = 0, np = 0;
  for (const s of chain.strikes) { if (s.ce && isNum(s.ce.oi)) { c += s.ce.oi; nc++; } if (s.pe && isNum(s.pe.oi)) { p += s.pe.oi; np++; } }
  return nc && np && c > 0 ? p / c : null;
}
function chartLink(sym, tf, atMs, opt = null) {
  const q = [`symbol=${encodeURIComponent(sym)}`, `tf=${tf}`];
  if (isNum(atMs)) q.push(`at=${Math.floor(atMs / 1000)}`);
  if (opt && isNum(opt.strike)) q.push(`strike=${opt.strike}`, `type=${opt.type}`);
  if (opt && opt.expiry) q.push(`expiry=${opt.expiry}`);
  return `/iv-oi-ema.html?${q.join('&')}`;
}
/** the 7-point IV check — only what the data supports, else "—" */
function ivCheck7({ A, ivc, ivNow, ivOpen, ivOpenAt, spot, spotOpen, be, T, sessionsLeft, eventDays, lot, chain, type, cfg }) {
  const pts = [];
  const trend = ivc.trend.length >= 2 ? ivc.trend.map((r) => `${r.date.slice(5)} ${r.ce ?? '—'}/${r.pe ?? '—'}`).join(' · ') : null;
  pts.push({ n: 1, item: '7-day ATM CE/PE IV trend', value: trend || '—', why: trend ? null : `iv_history has ${ivc.trend.length} earlier day(s)` });
  const strNow = chain && isNum(A.strike) ? (() => { const r = chain.strikes.find((s) => s.k === A.strike); return r && r.ce && r.pe && r.ce.ltp > 0 && r.pe.ltp > 0 ? r.ce.ltp + r.pe.ltp : null; })() : null;
  pts.push({ n: 2, item: 'Straddle premium now vs 7 days ago', value: isNum(strNow) && isNum(ivc.straddle7) ? `${r2(strNow)} vs ${r2(ivc.straddle7)} (${ivc.straddle7Date})` : '—', why: isNum(ivc.straddle7) ? null : 'no straddle 7 days back in iv_history' });
  /* a MODEL split (Black-Scholes, r = 0): price = spot moved at the open's IV and time; IV = IV moved; time = the clock moved */
  let split = null, splitWhy = null;
  const expiry = chain ? chain.expiry : null, T0 = ivOpenAt ? yearsToExpiry(ivOpenAt, expiry, cfg) : null;
  if (isNum(ivOpen) && isNum(ivNow) && isNum(T) && isNum(T0) && spot > 0 && spotOpen > 0 && isNum(A.strike)) {
    const P = (S, T_, iv) => (bs({ S, K: A.strike, T: T_, iv, type }) || {}).price;
    const p0 = P(spotOpen, T0, ivOpen), p1 = P(spot, T0, ivOpen), p2 = P(spot, T0, ivNow), p3 = P(spot, T, ivNow);
    if ([p0, p1, p2, p3].every(isNum)) split = `price ${p1 - p0 >= 0 ? '+' : ''}${r2(p1 - p0)} · IV ${p2 - p1 >= 0 ? '+' : ''}${r2(p2 - p1)} · time ${r2(p3 - p2)} (BS model, r = 0)`;
  } else splitWhy = !(spotOpen > 0) ? 'spot at the first IV reading unknown' : 'IV at the open / now unknown';
  pts.push({ n: 3, item: 'Premium change split (price / IV / time)', value: split || '—', why: splitWhy });
  pts.push({ n: 4, item: 'Breakeven % move', value: isNum(be) && spot ? `${r2(be / spot * 100)}% (${r2(be)} pts)` : '—' });
  pts.push({ n: 5, item: 'Past event-day moves', value: '—', why: 'not computed in Phase 1 (catalyst-calendar measured ×2.5 big-move rate on meeting days — direction unknown)' });
  const crush = eventDays === null || eventDays === undefined ? '—' : (eventDays <= cfg.iv.event_block_days ? (isNum(ivc.pct) && ivc.pct > cfg.iv.pctile_too_high ? 'HIGH (event near, IV high)' : 'ELEVATED (event near)') : (isNum(ivc.pct) ? (ivc.pct > cfg.iv.pctile_too_high ? 'MEDIUM (IV high, no event)' : 'LOW') : 'LOW (no event; IV level unknown)'));
  pts.push({ n: 6, item: 'IV-crush risk', value: crush });
  pts.push({ n: 7, item: 'Days to expiry + daily theta', value: `${isNum(sessionsLeft) ? sessionsLeft + ' trading day(s)' : '—'} · theta ${isNum(A.thetaDay) && lot ? '₹' + Math.round(A.thetaDay * lot) + '/lot/day' : '—'}` });
  return pts;
}
const HONESTY = [
  'Paper only — no order is placed. Side CALL / PUT means every rule passed; it is not an order and nothing acts on it.',
  'The EMA family\'s own backtest is FAIL (docs/209 T1, PF 0.74 < 1.3): no live trade alert is sent for it.',
  'Prob beside a potential multiple is |delta| — risk-neutral, approx. The measured frequency is shown only where the bucket has n ≥ stats.min_samples_for_pct.',
  '"—" means the data was not available. It is never 0. A gate with missing input FAILS.',
  'Black-Scholes uses r = 0 (no futures feed, no observable rate — THE-ONE-DOCUMENT F3). Stock option delta is BS on the sweep IV; index delta is the feed\'s.',
  'Charges via charges.js, whose rates are UNKNOWN (THE-ONE-DOCUMENT E1): profit / loss ₹ are estimates.',
];
const COLUMNS = ['Time', 'Symbol', 'Side', 'Score x/10 ±', 'Raw /15', 'EMA Cross', 'Cross Time', 'Cross Price', 'Bars Since', '% Since Cross', 'IV Now', 'IV Δ Open', 'IV vs 7D', 'IV %ile',
  'OI Buildup', 'OI Δ 15m', 'PCR', 'Vol x', 'VWAP', 'NIFTY', 'Sector', 'RS %', 'Opt Flow', 'Room %', 'Exp Move %', 'BE Move %', 'Theta ₹/hr', 'Potential X', 'Prob', 'Mismatch',
  'ATM/OTM1 Premium', 'Lot', '1-Lot ₹', 'Lots', 'SL/Target', 'Loss/Profit ₹', 'News ±', 'Flags'];

/* ════════════════════════════════════════════════════════════════════════════════════════════
   T73 — LEARNING (spec Phase 5 "paper vs backtest gap (fill, slippage, win %); gap > 20% → investigate" and
   Phase 8 "after 200 outcomes … propose weight or gate changes with evidence. Never auto-apply").
   The numbers below are the spec's own (Phase 5: 20 %; §4 1E / §9: n < 30 → not enough data; Phase 8: 200).
   ════════════════════════════════════════════════════════════════════════════════════════════ */
const LEARN = Object.freeze({ gapLimitPct: 20, minN: 30, minOutcomes: 200 });
const LEARN_FILE = 'data/alerts-engine/learning.jsonl';
/** one side of a comparison; pct only when n ≥ minN (else "Not enough data (n=…)") */
function learnSide(n, k, src, extra = {}) {
  const enough = n >= LEARN.minN;
  return { n, fillPct: null, slipPct: null, winPct: enough && n > 0 ? Math.round((1000 * k) / n) / 10 : null, src, text: enough ? null : `Not enough data (n=${n})`, ...extra };
}
/** relative gap in % of the backtest value, signed (paper − backtest); null unless both sides are measured */
function relGap(p, b) { return isNum(p) && isNum(b) && b !== 0 ? Math.round((1000 * (p - b)) / b) / 10 : null; }
/**
 * → {ok, asOf, gapLimitPct, minN, minOutcomes, families[{id, label, paper, backtest, gapPct{fill,slip,win}, investigate,
 *     outcomes{n, src}, proposals[]}], notes[]}. Pure: the caller reads the files.
 */
function learningView({ reversal = null, reversalWhy = null, learningRows = [], learningBad = 0, learningWhy = null, now = Date.now() } = {}) {
  const fams = [];
  const notMeasured = 'not recorded: paper entries use the model / alert premium, so no fill or slippage is measured yet';
  /* 1. Reversal (Phase 1E): paper = rolling outcomes-*.jsonl, ATM option success; backtest = walk-forward OOS ATM */
  {
    const P = reversal && reversal.paper && reversal.paper.summary && reversal.paper.summary.ATM;
    const fam = reversal && reversal.backtest && reversal.backtest.families ? (reversal.backtest.families.SPEC || Object.values(reversal.backtest.families)[0]) : null;
    const B = fam && fam.oos && fam.oos.ATM;
    const paper = learnSide(P ? P.n : 0, P ? P.k : 0, `data/reversal/outcomes-*.jsonl (rolling ${reversal && reversal.paper ? reversal.paper.rollingDays : '—'} days; ${reversal && reversal.paper ? reversal.paper.days : 0} day files)`, { winDef: 'ATM premium +40% before −30%' });
    const backtest = B ? learnSide(B.n, B.k, 'bt-data/reversal-wf-result.json (walk-forward, out-of-sample only)', { winDef: 'ATM premium +40% before −30% (model price)' })
      : learnSide(0, 0, reversalWhy || (reversal && reversal.backtestWhy) || 'no walk-forward result');
    paper.fillWhy = notMeasured; backtest.fillWhy = 'backtest entry = model price + slippage ticks (no recorded ask)';
    const win = relGap(paper.winPct, backtest.winPct);
    fams.push({ id: 'reversal', label: 'Reversal TOP/BOTTOM (Phase 1E), ATM option', paper, backtest, gapPct: { fill: null, slip: null, win },
      investigate: win === null ? null : Math.abs(win) > LEARN.gapLimitPct, outcomes: { n: P ? P.n : 0, src: 'data/reversal/outcomes-*.jsonl' }, proposals: [] });
  }
  /* 2. Alert families: the learning log (one row per P1/P2 alert with a known outcome, written at 15:45) */
  const known = learningRows.filter((r) => r && r.rule && r.known === true);
  const byRule = new Map(); for (const r of known) { if (!byRule.has(r.rule)) byRule.set(r.rule, []); byRule.get(r.rule).push(r); }
  for (const [id, rs] of [...byRule.entries()].sort((a, b) => b[1].length - a[1].length)) {
    const withProb = rs.filter((r) => r.prob && isNum(r.prob.k) && isNum(r.prob.p));
    let paper, backtest, label;
    if (withProb.length === rs.length && rs.length) {
      /* measured-probability rules (2X / 5X / 25X): backtest = the probability the alert claimed (alerts-prob.js table
         over recorded history), paper = how many of those alerts really reached that multiple */
      const hit = withProb.filter((r) => isNum(r.maxMult) && r.maxMult >= r.prob.k).length;
      const claimed = withProb.reduce((s, r) => s + r.prob.p, 0) / withProb.length;
      paper = learnSide(withProb.length, hit, LEARN_FILE, { winDef: 'reached the alert\'s own k× (of minute closes) by the close' });
      backtest = { n: withProb.length, fillPct: null, slipPct: null, winPct: withProb.length >= LEARN.minN ? Math.round(1000 * claimed) / 10 : null, src: 'the measured probability carried on each alert (alerts-prob.js table)', text: withProb.length >= LEARN.minN ? null : `Not enough data (n=${withProb.length})`, winDef: 'mean claimed P(≥k×)' };
      label = `alert rule ${id} — claimed vs realised`;
    } else {
      const hit = rs.filter((r) => isNum(r.maxMult) && r.maxMult >= 1.4).length;
      paper = learnSide(rs.length, hit, LEARN_FILE, { winDef: 'premium reached +40% (of minute closes) after the alert' });
      backtest = { n: 0, fillPct: null, slipPct: null, winPct: null, src: 'no independent backtest of this alert rule (the alert scorecard replays the same live alerts)', text: 'no backtest', winDef: null };
      label = `alert rule ${id}`;
    }
    paper.fillWhy = notMeasured;
    const win = relGap(paper.winPct, backtest.winPct);
    fams.push({ id: `alert:${id}`, label, paper, backtest, gapPct: { fill: null, slip: null, win }, investigate: win === null ? null : Math.abs(win) > LEARN.gapLimitPct,
      outcomes: { n: rs.length, src: LEARN_FILE }, proposals: [] });
  }
  /* 3. Phase 8 proposals: only once the log holds ≥ minOutcomes outcomes, only from a measured gap; never applied */
  const total = known.length;
  if (total >= LEARN.minOutcomes) {
    for (const f of fams) {
      if (!f.investigate || !(f.paper.n >= LEARN.minN) || !(f.backtest.n >= LEARN.minN)) continue;
      f.proposals.push({ what: `${f.id}: recalibrate — the realised win rate differs from the backtest by ${f.gapPct.win}% (limit ±${LEARN.gapLimitPct}%)`, from: f.backtest.winPct, to: f.paper.winPct,
        evidence: `paper ${f.paper.winPct}% of n=${f.paper.n} (${f.paper.winDef}) vs backtest ${f.backtest.winPct}% of n=${f.backtest.n} (${f.backtest.src}); at the backtest rate ${Math.round(f.backtest.winPct * f.paper.n / 10) / 10} hits were expected, ${Math.round(f.paper.winPct * f.paper.n / 100)} happened${f.backtest.winPct * f.paper.n / 100 < 5 ? ' — fewer than 5 expected hits: weak evidence, a gap this size can be chance' : ''}`, n: f.paper.n, applied: false, approval: 'owner only (APPROVALS.md) — never auto-applied' });
    }
  }
  return {
    ok: true, asOf: new Date(now).toISOString(), readOnly: true, gapLimitPct: LEARN.gapLimitPct, minN: LEARN.minN, minOutcomes: LEARN.minOutcomes,
    learningLog: { file: LEARN_FILE, rows: learningRows.length, known: total, badLines: learningBad, why: learningWhy, proposalsUnlocked: total >= LEARN.minOutcomes },
    families: fams,
    notes: ['gapPct = (paper − backtest) ÷ backtest × 100, signed; null unless BOTH sides have n ≥ ' + LEARN.minN + '.', 'fill / slippage gaps are null: no paper engine records its fill against a quote yet (said per side in fillWhy).',
      'Proposals appear only after ' + LEARN.minOutcomes + ' known outcomes and only from a measured gap; none is ever applied — the owner decides.'],
  };
}

module.exports = {
  learningView, LEARN,
  IvOiEma, loadConfig, SPEC_RULES, HONESTY, COLUMNS, BUCKET_LABEL, MISMATCH_RULES,
  bs, normCdf, erf, yearsToExpiry, barsLeft, expectedMove, breakevenMove, atrWilder, emaSeries, vwapBands, focusIndex, multipleOf,
  sizing, optionPlan, capitalView, potentialX, potentialBucket, potentialScore, scoreSide,
  gateRoom, gateExpMove, gateTime, gateIv, gateSpread, gateVolume, gateBan, gateWindow, gateExpiry, gateEvent, decideSide, newsSign, ivContext,
  wallsOf, pcrOf, chartLink, mismatchFavours, exitPlanText, tailJsonl,
};
