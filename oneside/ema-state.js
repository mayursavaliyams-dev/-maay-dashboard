'use strict';
// MASTER-PROMPT STEP 3b parts 1-3 (library only, NOT wired into server.js yet).
//  1. buildState(): per stock x timeframe, from official CLOSED candles -> last EMA9/21/50, ATR14 (Wilder),
//     volume average per minute-of-day. save()/load() -> data/ema-state/<date>.json (load at 09:00, no warm-up fetch).
//  2. EmaTracker: O(1) incremental update on each closed bar (K.Ema) + K.crossTrigger price after each bar.
//  3. Stage helpers: PROVISIONAL (live LTP crosses trigger inside the candle, watch only),
//     CONFIRMED (candle closes beyond trigger), VERIFIED / REJECTED (REST candle for that stock agrees within tol).
// INFO_ONLY. No Dhan call here; no strategy rule change (EMA 9/21 cross only, speed + verification).
const fs = require('fs');
const path = require('path');
const K = require('../vendor/oneside-kit');

const TFS = [3, 5, 15];

function emaBatch(n, closes) {
  const e = new K.Ema(n);
  for (const c of closes) e.update(c);
  return e.value;
}

// Wilder ATR14 over candles [{h,l,c}] (oldest first). Null when fewer than n+1 candles.
function atrWilder(candles, n = 14) {
  if (!Array.isArray(candles) || candles.length < n + 1) return null;
  const tr = [];
  for (let i = 1; i < candles.length; i++) {
    const { h, l } = candles[i];
    const pc = candles[i - 1].c;
    tr.push(Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)));
  }
  let atr = tr.slice(0, n).reduce((s, x) => s + x, 0) / n;
  for (let i = n; i < tr.length; i++) atr = (atr * (n - 1) + tr[i]) / n;
  return atr;
}

// minute-of-day key "HH:MM" from candle.t (ms epoch, IST shown via fixed +05:30 offset).
function minuteKey(t) {
  const d = new Date(t + 5.5 * 3600e3);
  return String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0');
}

function volAvgByMinute(candles) {
  const sum = {}, cnt = {};
  for (const k of candles) {
    if (!Number.isFinite(k.v)) continue;
    const m = minuteKey(k.t);
    sum[m] = (sum[m] || 0) + k.v;
    cnt[m] = (cnt[m] || 0) + 1;
  }
  const out = {};
  for (const m of Object.keys(sum)) out[m] = sum[m] / cnt[m];
  return out;
}

// candles: CLOSED official candles of ONE stock x ONE timeframe, oldest first, {t,o,h,l,c,v}.
function buildTfState(candles) {
  const ok = Array.isArray(candles) && candles.length > 0 &&
    candles.every(k => k && Number.isFinite(k.c) && Number.isFinite(k.h) && Number.isFinite(k.l) && Number.isFinite(k.t));
  if (!ok) return null; // fail closed: never invent values
  const closes = candles.map(k => k.c);
  return {
    lastT: candles[candles.length - 1].t,
    bars: candles.length,
    ema9: emaBatch(9, closes),
    ema21: emaBatch(21, closes),
    ema50: emaBatch(50, closes),
    atr14: atrWilder(candles, 14),
    volAvgByMinute: volAvgByMinute(candles),
  };
}

// bySymbol: { SYM: { 3: candles[], 5: candles[], 15: candles[] } }
function buildState(day, bySymbol) {
  const symbols = {};
  for (const [sym, tfs] of Object.entries(bySymbol || {})) {
    symbols[sym] = {};
    for (const tf of TFS) symbols[sym][tf] = buildTfState(tfs && tfs[tf]);
  }
  return { version: 1, day, builtFrom: 'official-closed-candles', symbols };
}

function statePath(root, day) { return path.join(root, 'data', 'ema-state', `${day}.json`); }

function save(root, state) {
  const p = statePath(root, state.day);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  // atomic via the shared helper (temp -> fsync -> rename with Windows retry); perf-budget "All writes atomic"
  require('../safe-write').writeFileAtomicSync(p, JSON.stringify(state));
  return p;
}

function load(root, day) {
  const p = statePath(root, day);
  // validated read (missing -> null; corrupt -> .bak recovery or a clear error), perf-budget "All reads validated"
  const s = require('../safe-write').readJsonSync(p, { fallback: null });
  return s && s.version === 1 && s.symbols ? s : null;
}

// Incremental tracker for ONE stock x timeframe, seeded from a saved tf state.
class EmaTracker {
  constructor(tfState) {
    const s = tfState || {};
    this.e9 = new K.Ema(9, Number.isFinite(s.ema9) ? s.ema9 : null);
    this.e21 = new K.Ema(21, Number.isFinite(s.ema21) ? s.ema21 : null);
    this.e50 = new K.Ema(50, Number.isFinite(s.ema50) ? s.ema50 : null);
    this.lastT = s.lastT ?? null;
    this.trigger = K.crossTrigger(this.e9, this.e21);
  }
  // Closed bar only. Returns { cross: 'UP'|'DOWN'|null, trigger } ; duplicate/old bars are ignored.
  onClosedBar(bar) {
    if (!bar || !Number.isFinite(bar.c) || !Number.isFinite(bar.t)) return { cross: null, trigger: this.trigger, ignored: true };
    if (this.lastT !== null && bar.t <= this.lastT) return { cross: null, trigger: this.trigger, ignored: true };
    const before = this.e9.value !== null && this.e21.value !== null ? Math.sign(this.e9.value - this.e21.value) : null;
    this.e9.update(bar.c); this.e21.update(bar.c); this.e50.update(bar.c);
    this.lastT = bar.t;
    const after = Math.sign(this.e9.value - this.e21.value);
    let cross = null;
    if (before !== null && before <= 0 && after > 0) cross = 'UP';
    else if (before !== null && before >= 0 && after < 0) cross = 'DOWN';
    this.trigger = K.crossTrigger(this.e9, this.e21);
    return { cross, trigger: this.trigger };
  }
  snapshot() {
    return { lastT: this.lastT, ema9: this.e9.value, ema21: this.e21.value, ema50: this.e50.value, trigger: this.trigger };
  }
}

// Stage 1: live LTP inside the open candle. PROVISIONAL is a watch row only (no alert, no CALL/PUT).
function provisional(trigger, ltp) {
  if (!trigger || !trigger.side || !Number.isFinite(ltp)) return null;
  if (trigger.side === 'UP' && ltp > trigger.price) return { stage: 'PROVISIONAL', side: 'UP' };
  if (trigger.side === 'DOWN' && ltp < trigger.price) return { stage: 'PROVISIONAL', side: 'DOWN' };
  return null;
}

// Stage 2: WS candle close vs the trigger computed BEFORE that candle.
function confirmed(trigger, close) {
  const p = provisional(trigger, close);
  return p ? { stage: 'CONFIRMED', side: p.side } : null;
}

// Stage 3: REST candle of that stock only. Agree within tol (fraction of price) and still beyond trigger.
function verify(trigger, wsClose, restClose, tol = 0.0005) {
  if (!Number.isFinite(restClose)) return { stage: 'REJECTED', reason: 'REST_NO_CANDLE' };
  if (!Number.isFinite(wsClose) || Math.abs(restClose - wsClose) > tol * Math.abs(wsClose)) {
    return { stage: 'REJECTED', reason: 'REST_DISAGREES', wsClose, restClose };
  }
  const c = confirmed(trigger, restClose);
  if (!c) return { stage: 'REJECTED', reason: 'REST_NOT_BEYOND_TRIGGER', restClose, trigger: trigger && trigger.price };
  return { stage: 'VERIFIED', side: c.side };
}

module.exports = { TFS, emaBatch, atrWilder, minuteKey, volAvgByMinute, buildTfState, buildState, statePath, save, load, EmaTracker, provisional, confirmed, verify };
