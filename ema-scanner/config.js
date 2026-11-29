'use strict';
/**
 * ema-scanner/config — the one place the scanner's thresholds come from.
 *
 * The task's rule: "Every threshold in one config file (config/ema-scanner.json);
 * no magic numbers in code." This loader is what makes that rule hold. It does not
 * supply defaults. A key that is missing or has the wrong type stops the scanner
 * with a message naming the key, because a default written here would be exactly
 * the hidden number the rule forbids — and it would be silently used the day the
 * JSON is edited wrong.
 *
 * EMA_SCANNER_CONFIG overrides the path (tests use it to load a variant).
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DEFAULT_FILE = path.join(ROOT, 'config', 'ema-scanner.json');

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const SESSION_MIN = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/* The schema: dotted key → validator. Kept as data so a test can walk it. */
const posInt = (v) => Number.isInteger(v) && v > 0;
const posNum = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;
const nonNeg = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const hhmm = (v) => typeof v === 'string' && HHMM.test(v);
const intList = (v) => Array.isArray(v) && v.length > 0 && v.every(posInt);
const range01_100 = (v) => Array.isArray(v) && v.length === 2 && v.every((x) => nonNeg(x) && x <= 100) && v[0] < v[1];
/* The score components. Adding one means adding its weight to the JSON AND its rule
   to signals.js; a weight for a component the code does not know is refused. */
const SCORE_KEYS = Object.freeze(['trend15', 'dailyTrend', 'adx', 'supertrend', 'vwap', 'rsi', 'relVol', 'chop']);

const SCHEMA = Object.freeze({
  'version': posInt,
  'session.tzOffsetMin': (v) => Number.isInteger(v),
  'session.openHHMM': hhmm,
  'session.closeHHMM': hhmm,
  'session.equityIntradayEndHHMM': hhmm,
  'timeframes.signalMin': intList,
  'timeframes.trendMin': posInt,
  'candles.finalizeLagSec': nonNeg,
  'candles.maxBars1mPerSymbol': posInt,
  'candles.maxBarsPerTf': posInt,
  'candles.wsCloseGraceMs': (v) => Number.isInteger(v) && v >= 0 && v <= 10000,
  'ws.enabled': (v) => typeof v === 'boolean',
  'ws.indexOptions': (v) => Array.isArray(v) && v.every((x) => typeof x === 'string'),
  'ws.indexStrikesEachSide': (v) => Number.isInteger(v) && v >= 0 && v <= 30,
  'ws.budgetPct': (v) => nonNeg(v) && v <= 100,
  'ws.perConnection': posInt,
  'ws.staleMs': posInt,
  'ws.wantEverySec': posNum,
  'ws.writeBars': (v) => typeof v === 'boolean',
  'warmup.minBars': posInt,
  'warmup.dailyBars': posInt,
  'warmup.calendarDaysPerTradingDay': posNum,
  'indicators.emaFast': posInt,
  'indicators.emaSlow': posInt,
  'indicators.emaTrend': posInt,
  'indicators.emaSeed': (v) => v === 'sma' || v === 'first',
  'indicators.rsiPeriod': posInt,
  'indicators.atrPeriod': posInt,
  'indicators.adxDiPeriod': posInt,
  'indicators.adxSmoothing': posInt,
  'indicators.supertrendAtrPeriod': posInt,
  'indicators.supertrendFactor': posNum,
  'indicators.chopPeriod': (v) => Number.isInteger(v) && v > 1,
  'indicators.volAvgPeriod': posInt,
  'indicators.vwapSource': (v) => v === 'hlc3' || v === 'close',
  'orb.startHHMM': hhmm,
  'orb.endHHMM': hhmm,
  'verify.compareTfMin': intList,
  'verify.ohlcMatchMinPct': (v) => nonNeg(v) && v <= 100,
  'verify.volumeTolPct': nonNeg,
  'verify.priceTolAbs': nonNeg,
  'verify.indicatorTolPct': nonNeg,
  'stale.quoteMaxAgeSec': posNum,
  'stale.candleMaxAgeSec': posNum,
  'signals.crossMinGapAtr': nonNeg,
  'signals.whipsawBars': posInt,
  'signals.cooldownBars': posInt,
  'signals.maxPerSymbolPerDay': posInt,
  'signals.maxBarsSinceCross': (v) => Number.isInteger(v) && v >= 0,
  'signals.slowSlopeBars': posInt,
  'score.weights': (v) => v && typeof v === 'object' && !Array.isArray(v)
    && SCORE_KEYS.every((k) => nonNeg(v[k])) && Object.keys(v).every((k) => SCORE_KEYS.includes(k))
    && SCORE_KEYS.reduce((a, k) => a + v[k], 0) > 0,
  'score.adxMin': nonNeg,
  'score.rsiCe': range01_100,
  'score.rsiPe': range01_100,
  'score.relVolMin': nonNeg,
  'score.chopTrendMax': nonNeg,
  'score.eligibleMin': (v) => nonNeg(v) && v <= 100,
  'score.minCoveragePct': (v) => nonNeg(v) && v <= 100,
  'gates.firstSignalHHMM': hhmm,
  'gates.lastSignalHHMM': hhmm,
  'gates.squareOffHHMM': hhmm,
  'gates.adxHardMin': nonNeg,
  'gates.chopHardMax': nonNeg,
  'gates.banListUnknown': (v) => v === 'block' || v === 'warn',
  'gates.eventDayUnknown': (v) => v === 'block' || v === 'warn',
  'gates.blockEventDay': (v) => typeof v === 'boolean',
  'context.futOiUnitVerified': (v) => typeof v === 'boolean',
  'context.futOiLookbackMin': posInt,
  'ivoi.enabled': (v) => typeof v === 'boolean',
  'ivoi.oi.windowMin': posInt,
  'ivoi.oi.maxAgeSec': posNum,
  'ivoi.oi.contradictPct': nonNeg,
  'ivoi.iv.maxAgeMin': posNum,
  'ivoi.iv.knownLagSec': nonNeg,
  'ivoi.iv.sampleSec': nonNeg,
  'ivoi.iv.agoMin': posInt,
  'ivoi.iv.absMax': posNum,
  'ivoi.iv.spikeMaxPts': posNum,
  'ivoi.iv.percentileMax': (v) => posNum(v) && v <= 100,
  'ivoi.iv.percentileMinDays': posInt,
  'ivoi.iv.avgDays': posInt,
  'option.strikeMode': (v) => ['ATM', '1ITM', '1OTM'].includes(v),
  'option.rollIfDaysLeft': (v) => Number.isInteger(v) && v >= 0,
  'option.maxSpreadPct': posNum,
  'option.minVolContracts': (v) => Number.isInteger(v) && v >= 0,
  'option.volumeUnit': (v) => v === 'shares' || v === 'contracts',
  'option.volumeUnitVerified': (v) => typeof v === 'boolean',
  'option.minPremium': nonNeg,
  'option.ivMaxAgeMin': posNum,
  'option.volProRata': (v) => typeof v === 'boolean',
  'option.volProRataMinPct': (v) => nonNeg(v) && v <= 100,
  'sizing.capitalPerTrade': posNum,
  'sizing.maxLots': posInt,
  'sizing.slPct': (v) => posNum(v) && v < 100,
  'sizing.tgtPct': posNum,
  'paper.maxOpen': posInt,
  'paper.onePerSymbol': (v) => typeof v === 'boolean',
  'paper.exitOnOppositeCross': (v) => typeof v === 'boolean',
  'live.enabled': (v) => typeof v === 'boolean',
  'live.pollSec': posNum,
  'live.nearCrossAtr': nonNeg,
  'live.indices': (v) => Array.isArray(v) && v.every((x) => typeof x === 'string'),
  'live.reportHHMM': hhmm,
  'live.sseHeartbeatSec': posNum,
  'live.boardSec': posNum,
  'live.backoffSec': posNum,
  'optionChart.enabled': (v) => typeof v === 'boolean',
  'optionChart.exactReadsPerBar': (v) => Number.isInteger(v) && v >= 0,
  'optionChart.minBars': posInt,
  'optionChart.thinTodayPct': (v) => nonNeg(v) && v <= 100,
  'optionChart.warmCalendarDays': posInt,
  'optionChart.repickSteps': posNum,
  'optionChart.repickMin': nonNeg,
  'optionChart.quoteSec': posNum,
  'optionChart.indexOtmSteps': (v) => Number.isInteger(v) && v >= 0 && v <= 5,
  'measure.horizonBars': intList,
});

const get = (obj, dotted) => dotted.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);

function deepFreeze(o) {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const k of Object.keys(o)) deepFreeze(o[k]);
  }
  return o;
}

/**
 * Validate a parsed config object. Returns it frozen, with a derived `_derived`
 * block (session minutes) so callers never re-parse "09:15".
 * Throws an Error whose message lists EVERY bad key, not just the first.
 */
function validate(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('ema-scanner config: not an object');
  const bad = [];
  for (const [key, check] of Object.entries(SCHEMA)) {
    const v = get(raw, key);
    if (v === undefined) bad.push(`${key}: missing`);
    else if (!check(v)) bad.push(`${key}: invalid value ${JSON.stringify(v)}`);
  }
  if (!bad.length) {
    const open = SESSION_MIN(raw.session.openHHMM);
    const close = SESSION_MIN(raw.session.closeHHMM);
    const sessionLen = close - open;
    if (sessionLen <= 0) bad.push('session: closeHHMM must be after openHHMM');
    for (const tf of [...raw.timeframes.signalMin, raw.timeframes.trendMin, ...raw.verify.compareTfMin]) {
      if (sessionLen > 0 && sessionLen % tf !== 0) bad.push(`timeframe ${tf}m does not divide the ${sessionLen}-minute session`);
    }
    if (sessionLen > 0 && raw.candles.maxBars1mPerSymbol < sessionLen) bad.push(`candles.maxBars1mPerSymbol must hold at least one session (${sessionLen})`);
    if (raw.candles.maxBarsPerTf < raw.warmup.minBars) bad.push('candles.maxBarsPerTf must be >= warmup.minBars, or the warmup can never complete');
    if (raw.indicators.emaFast >= raw.indicators.emaSlow) bad.push('indicators: emaFast must be shorter than emaSlow');
    if (SESSION_MIN(raw.orb.endHHMM) <= SESSION_MIN(raw.orb.startHHMM)) bad.push('orb: endHHMM must be after startHHMM');
    const g = raw.gates;
    if (!(SESSION_MIN(g.firstSignalHHMM) < SESSION_MIN(g.lastSignalHHMM) && SESSION_MIN(g.lastSignalHHMM) < SESSION_MIN(g.squareOffHHMM)
      && SESSION_MIN(g.squareOffHHMM) <= close)) bad.push('gates: need firstSignal < lastSignal < squareOff <= session close');
    /* an OI observation is filed per minute and quoted every optionChart.quoteSec: a freshness
       limit below either would make every OI "too old" by construction */
    if (raw.ivoi.oi.maxAgeSec < Math.max(60, raw.optionChart.quoteSec)) bad.push('ivoi.oi.maxAgeSec must be >= 60 (one minute bucket) and >= optionChart.quoteSec');
  }
  if (raw.session && raw.session.equityIntradayEndFrom !== undefined) {
    const L = raw.session.equityIntradayEndFrom;
    const okRow = (r) => r && /^\d{4}-\d{2}-\d{2}$/.test(r.from || '') && hhmm(r.hhmm) && SESSION_MIN(r.hhmm) > SESSION_MIN(raw.session.openHHMM) && SESSION_MIN(r.hhmm) <= SESSION_MIN(raw.session.closeHHMM);
    if (!Array.isArray(L) || !L.every(okRow)) bad.push('session.equityIntradayEndFrom: must be [{from:"YYYY-MM-DD", hhmm:"HH:MM"}] inside the session');
  }
  if (raw.history !== undefined) {
    const h = raw.history || {};
    if (!['upstox', 'dhan'].includes(h.priorDaysSource)) bad.push(`history.priorDaysSource: must be "upstox" or "dhan", got ${JSON.stringify(h.priorDaysSource)}`);
    if (h.upstoxAuthRetryMin !== undefined && !(Number.isFinite(h.upstoxAuthRetryMin) && h.upstoxAuthRetryMin >= 1)) bad.push('history.upstoxAuthRetryMin: must be a number >= 1');
  }
  if (bad.length) throw new Error(`ema-scanner config invalid:\n  - ${bad.join('\n  - ')}`);

  const cfg = JSON.parse(JSON.stringify(raw));
  cfg._derived = {
    openMin: SESSION_MIN(cfg.session.openHHMM),
    closeMin: SESSION_MIN(cfg.session.closeHHMM),
    equityEndMin: SESSION_MIN(cfg.session.equityIntradayEndHHMM),
    /* dated changes of the equity intraday end (owner 29-11-2026: from 2026-12-07 SEBI's CAS review moves
       cash continuous trading to 15:30, so stock candles run to 15:30). Sorted; equityEndMinFor() picks one. */
    equityEndFrom: (cfg.session.equityIntradayEndFrom || []).map((r) => ({ from: r.from, min: SESSION_MIN(r.hhmm) }))
      .sort((a, b) => a.from.localeCompare(b.from)),
    orbStartMin: SESSION_MIN(cfg.orb.startHHMM),
    orbEndMin: SESSION_MIN(cfg.orb.endHHMM),
    tzOffsetMs: cfg.session.tzOffsetMin * 60e3,
    firstSignalMin: SESSION_MIN(cfg.gates.firstSignalHHMM),
    lastSignalMin: SESSION_MIN(cfg.gates.lastSignalHHMM),
    squareOffMin: SESSION_MIN(cfg.gates.squareOffHHMM),
    reportMin: SESSION_MIN(cfg.live.reportHHMM),
  };
  return deepFreeze(cfg);
}

/* ── option-system precedence layer (docs/206-OPTION-SYSTEM-CONFIG.md) ─────────────────────────
   config/option-system.json is the owner's single source of numbers (docs/205 spec B). Every key
   below that has a home here is mapped onto this file's key; for a 'wired' key the option-system
   value OVERRIDES config/ema-scanner.json. A 'held' key has a home here, but the scanner's current
   value differs from the owner's default; switching it changes live behaviour (and the no-repaint
   evidence of docs/199), so it waits for an owner decision and the scanner keeps its own value —
   the note says what differs. Everything else in config/ema-scanner.json stays scanner-own.
   load() applies the layer, then runs the same validate() as before: identical values give an
   identical config (test/ema-scanner-option-system.test.js proves it, with no-repaint). validate()
   itself is unchanged and pure — tools and tests that validate a raw object are not layered.
   A broken option-system file stops load() with that file's error: never a silent fallback. */
const OC = require('../option-config.js');
const TZ_OFFSET_MIN = Object.freeze({ 'Asia/Kolkata': 330 });
const OS_MAP = Object.freeze([
  /* [option-system key(s), scanner key, status, value from the option-system config, note] */
  ['session.tz', 'session.tzOffsetMin', 'wired', (s) => TZ_OFFSET_MIN[s.session.tz], 'time-zone name → minutes east of UTC'],
  ['session.open', 'session.openHHMM', 'wired', (s) => s.session.open],
  ['session.close', 'session.closeHHMM', 'wired', (s) => s.session.close],
  ['session.entry_start', 'gates.firstSignalHHMM', 'wired', (s) => s.session.entry_start],
  ['session.entry_end', 'gates.lastSignalHHMM', 'wired', (s) => s.session.entry_end, 'the outer bound; no_new_after (14:00 + score-10 exception) has no consumer here — this scanner has no 15-point raw score'],
  ['session.square_off', 'gates.squareOffHHMM', 'wired', (s) => s.session.square_off],
  [['candles.fast_tf', 'candles.main_tf', 'candles.confirm_tf'], 'timeframes.signalMin', 'wired', (s) => [...new Set([s.candles.fast_tf, s.candles.main_tf, s.candles.confirm_tf])].sort((a, b) => a - b), 'the scanner decides crosses on all three'],
  ['candles.confirm_tf', 'timeframes.trendMin', 'wired', (s) => s.candles.confirm_tf],
  ['candles.warmup_bars', 'warmup.minBars', 'wired', (s) => s.candles.warmup_bars],
  ['candles.close_grace_ms', 'candles.finalizeLagSec', 'held', (s) => s.candles.close_grace_ms / 1000, 'KEPT HELD by owner decision 2026-10-09 — FINAL-candle safety: Dhan can still revise a 1-min REST bar in the first seconds after the minute (docs/199), and the no-repaint evidence was taken at 5 s; scanner stays 5 s, owner value 1.5 s is stored only'],
  ['candles.close_grace_ms', 'candles.wsCloseGraceMs', 'wired', (s) => s.candles.close_grace_ms, 'T83 (owner 2026-10-12): the WebSocket-tick candle closes at the boundary + this grace; the REST door keeps finalizeLagSec'],
  ['universe.index_strikes_each_side', 'ws.indexStrikesEachSide', 'wired', (s) => s.universe.index_strikes_each_side, 'T84: index ATM ± this many strikes streamed on the WebSocket (option-config wsEstimate counts them)'],
  ['ema.fast', 'indicators.emaFast', 'wired', (s) => s.ema.fast],
  ['ema.slow', 'indicators.emaSlow', 'wired', (s) => s.ema.slow],
  ['ema.trend', 'indicators.emaTrend', 'wired', (s) => s.ema.trend],
  ['ema.seed', 'indicators.emaSeed', 'wired', (s) => s.ema.seed],
  ['ema.cross_lookback_bars', 'signals.maxBarsSinceCross', 'wired', (s) => s.ema.cross_lookback_bars - 1, '"within the last N closed bars" = at most N − 1 bars closed after the cross bar'],
  ['ema.min_gap_atr', 'signals.crossMinGapAtr', 'wired', (s) => s.ema.min_gap_atr],
  ['ema.slope_bars', 'signals.slowSlopeBars', 'wired', (s) => s.ema.slope_bars, 'slow EMA now vs N bars earlier must agree with the cross; owner 3 applied 2026-10-09 (was 1)'],
  ['indicators.atr', 'indicators.atrPeriod', 'wired', (s) => s.indicators.atr],
  ['indicators.rsi', 'indicators.rsiPeriod', 'wired', (s) => s.indicators.rsi],
  ['indicators.adx', 'indicators.adxDiPeriod', 'wired', (s) => s.indicators.adx],
  ['indicators.adx', 'indicators.adxSmoothing', 'wired', (s) => s.indicators.adx],
  ['indicators.adx_min', 'score.adxMin', 'wired', (s) => s.indicators.adx_min, 'the score component; gates.adxHardMin (15) stays scanner-own'],
  ['indicators.chop', 'indicators.chopPeriod', 'wired', (s) => s.indicators.chop],
  ['indicators.chop_max', 'score.chopTrendMax', 'wired', (s) => s.indicators.chop_max, 'the score component; gates.chopHardMax stays scanner-own'],
  ['indicators.supertrend_period', 'indicators.supertrendAtrPeriod', 'wired', (s) => s.indicators.supertrend_period],
  ['indicators.supertrend_mult', 'indicators.supertrendFactor', 'wired', (s) => s.indicators.supertrend_mult],
  ['indicators.vol_avg', 'indicators.volAvgPeriod', 'wired', (s) => s.indicators.vol_avg],
  ['indicators.vol_spike_x', 'score.relVolMin', 'wired', (s) => s.indicators.vol_spike_x],
  ['iv.pctile_min_days', 'ivoi.iv.percentileMinDays', 'wired', (s) => s.iv.pctile_min_days],
  ['iv.pctile_too_high', 'ivoi.iv.percentileMax', 'wired', (s) => s.iv.pctile_too_high, 'IV percentile at or above this blocks; owner 80 applied 2026-10-09 (was 95)'],
  ['oi.window_min', 'ivoi.oi.windowMin', 'wired', (s) => s.oi.window_min],
  ['gates.min_option_vol_contracts', 'option.minVolContracts', 'wired', (s) => s.gates.min_option_vol_contracts, 'pro-rated through the session by option.volProRata (scanner-own)'],
  ['gates.max_spread_pct', 'option.maxSpreadPct', 'wired', (s) => s.gates.max_spread_pct, 'a pick above this bid-ask spread is ILLIQUID (no paper entry); owner 2.5 % applied 2026-10-09 (was 5 %)'],
  ['gates.block_event_day', 'gates.blockEventDay', 'wired', (s) => s.gates.block_event_day],
  ['universe.indices', 'live.indices', 'wired', (s) => [...s.universe.indices]],
  ['option_trade.capital_per_trade', 'sizing.capitalPerTrade', 'wired', (s) => s.option_trade.capital_per_trade, 'paper sizing'],
  ['option_trade.sl_pct', 'sizing.slPct', 'wired', (s) => s.option_trade.sl_pct, 'on the option premium'],
  ['option_trade.target_pct', 'sizing.tgtPct', 'wired', (s) => s.option_trade.target_pct, 'on the option premium'],
  ['risk.one_position_per_underlying', 'paper.onePerSymbol', 'wired', (s) => s.risk.one_position_per_underlying],
  ['risk.max_open_trades', 'paper.maxOpen', 'wired', (s) => s.risk.max_open_trades, 'paper book size; owner 3 applied 2026-10-09 (was 5)'],
]);

const setDotted = (obj, dotted, v) => { const ks = dotted.split('.'); let o = obj; for (let i = 0; i < ks.length - 1; i++) o = o[ks[i]]; o[ks[ks.length - 1]] = v; };

/**
 * Lay the option-system values over a raw scanner object (a copy; the input is not touched).
 * → { raw, applied: [{ from, to, value, was }], held: [{ from, to, wanted, kept, note }] }
 */
function applyOptionSystem(raw, sys) {
  const out = JSON.parse(JSON.stringify(raw));
  const applied = [], held = [];
  for (const [from, to, status, fn, note] of OS_MAP) {
    const value = fn(sys);
    const was = get(raw, to);
    if (status === 'wired') {
      if (value === undefined) throw new Error(`option-system ${[].concat(from).join('+')}: no scanner value for ${JSON.stringify(sys.session.tz)}`);
      setDotted(out, to, value);
      applied.push({ from, to, value, was });
    } else held.push({ from, to, wanted: value, kept: was, note: note || '' });
  }
  return { raw: out, applied, held };
}

OC.registerConsumer('ema-scanner', OS_MAP.flatMap(([from, to, status, , note]) => [].concat(from).map((key) => ({
  key, target: `config/ema-scanner.json ${to}`, status, applies: 'restart', note: note || '' }))));

let _cache = null;
let _cacheFile = null;
let _layer = null;

/** Load (and cache) the config. `file` defaults to EMA_SCANNER_CONFIG or config/ema-scanner.json.
    The option-system layer is applied on top (wired keys override), then the whole is validated. */
function load(file) {
  const f = file || process.env.EMA_SCANNER_CONFIG || DEFAULT_FILE;
  if (_cache && _cacheFile === f) return _cache;
  let raw;
  try { raw = require('../safe-write').readJsonSync(f, { fallback: null }); }
  catch (e) { throw new Error(`ema-scanner config unreadable (${f}): ${e.message}`); }
  let layer;
  try { layer = applyOptionSystem(raw, OC.load()); }
  catch (e) { throw new Error(`ema-scanner config: option-system layer refused — ${e.message}`); }
  _cache = validate(layer.raw);
  _cacheFile = f;
  _layer = { applied: layer.applied, held: layer.held, differs: layer.applied.filter((a) => JSON.stringify(a.value) !== JSON.stringify(a.was)) };
  return _cache;
}

/** Drop the cache — the next load() re-reads the file. */
function reset() { _cache = null; _cacheFile = null; _layer = null; }

/** What the option-system layer did on the last load(): applied, held, and applied values that differ from config/ema-scanner.json. */
function optionSystemLayer() { return _layer; }

/* A change saved through /api/option-system drops the cache, so the NEXT load() sees it. The running
   scanner keeps the config it mounted with: a wired change takes effect at the next restart. */
OC.onChange(() => { reset(); });

/** the equity intraday end (minute of day) in force on `day` (YYYY-MM-DD): the latest dated row whose
    from <= day, else session.equityIntradayEndHHMM. A missing/invalid day keeps the base value. */
function equityEndMinFor(cfg, day) {
  const D = cfg && cfg._derived; if (!D) return null;
  let m = D.equityEndMin;
  if (typeof day === 'string' && /^\d{4}-\d{2}-\d{2}/.test(day)) for (const r of D.equityEndFrom || []) if (r.from <= day.slice(0, 10)) m = r.min;
  return m;
}

module.exports = { equityEndMinFor, load, validate, reset, SCHEMA, SCORE_KEYS, DEFAULT_FILE, applyOptionSystem, optionSystemLayer, OS_MAP };
