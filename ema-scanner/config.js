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
  'live.exactReadsPerBar': (v) => Number.isInteger(v) && v >= 0,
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

let _cache = null;
let _cacheFile = null;

/** Load (and cache) the config. `file` defaults to EMA_SCANNER_CONFIG or config/ema-scanner.json. */
function load(file) {
  const f = file || process.env.EMA_SCANNER_CONFIG || DEFAULT_FILE;
  if (_cache && _cacheFile === f) return _cache;
  let raw;
  try { raw = JSON.parse(fs.readFileSync(f, 'utf8')); }
  catch (e) { throw new Error(`ema-scanner config unreadable (${f}): ${e.message}`); }
  _cache = validate(raw);
  _cacheFile = f;
  return _cache;
}

/** Drop the cache — the next load() re-reads the file. */
function reset() { _cache = null; _cacheFile = null; }

module.exports = { load, validate, reset, SCHEMA, SCORE_KEYS, DEFAULT_FILE };
