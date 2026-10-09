'use strict';
/**
 * option-config — config/option-system.json, the owner's single source of numbers (docs/205 spec B,
 * docs/206-OPTION-SYSTEM-CONFIG.md).
 *
 * THE RULES IT ENFORCES
 *   - Every key in the file is known. An unknown key is an error that names the key (a typo such as
 *     "ema.fats" must not be silently ignored while the code keeps using its own number).
 *   - Every known key is present, with the right type and inside its range. A missing or bad key is an
 *     error naming the key. There are NO defaults in this file: a default written here would be exactly
 *     the hidden number the owner's rule forbids, and it would be used silently the day the JSON is
 *     edited wrong. A broken file therefore stops every module that reads it, loudly, at start.
 *   - set()/patch() validate the WHOLE candidate file before writing (all-or-nothing), write it
 *     atomically, append one line per changed key to data/option-system/changes.jsonl
 *     ({at, who, key, old, new}) and then tell every onChange() listener.
 *
 * WHO READS IT
 *   A module that takes a value from here registers itself with registerConsumer(name, entries):
 *   one entry per key it maps, with status 'wired' (the value is applied) or 'held' (the module has a
 *   home for the key but its own current value differs and the switch waits for an owner decision —
 *   the entry says why). A key no loaded module registered is reported as "no consumer yet"; PENDING
 *   below names keys another module is expected to read but does not yet. Nothing here claims a key
 *   is used because it is in the file.
 *
 * Paths: OPTION_SYSTEM_CONFIG overrides the file, OPTION_SYSTEM_CHANGES_FILE the change log (tests).
 * No broker call, no order code.
 */
const fs = require('fs');
const path = require('path');
const { dataPath } = require('./data-paths.js');
const { writeFileAtomicSync } = require('./safe-write');

const DEFAULT_FILE = path.join(__dirname, 'config', 'option-system.json');
const fileOf = () => process.env.OPTION_SYSTEM_CONFIG || DEFAULT_FILE;
const changesFileOf = () => dataPath(path.join('option-system', 'changes.jsonl'), 'OPTION_SYSTEM_CHANGES_FILE');

/* ── value kinds ─────────────────────────────────────────────────────────── */
const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const minOf = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

const int = (min, max, label, help) => ({ type: 'int', min, max, label, help });
const num = (min, max, label, help, gt) => ({ type: 'number', min, max, label, help, ...(gt ? { exclusiveMin: true } : {}) });
const bool = (label, help) => ({ type: 'bool', label, help });
const hhmm = (label, help) => ({ type: 'time', label, help });
const oneOf = (of, label, help) => ({ type: 'enum', of, label, help });
const listOf = (item, label, help, o = {}) => ({ type: 'list', item, label, help, minItems: o.minItems || 1, maxItems: o.maxItems || 50, unique: !!o.unique, increasing: !!o.increasing });

const INDICES = Object.freeze(['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX']);
const STRIKE_PICK = Object.freeze(['ITM2', 'ITM1', 'ATM', 'OTM1', 'OTM2', 'OTM3']);

/* ── the schema: dotted key → kind. Kept as data so the API, the page and the tests walk it. ── */
const SCHEMA = Object.freeze({
  'universe.stocks_from': oneOf(['dhan_master_OPTSTK'], 'Stock list source', "Stocks with options (OPTSTK) in Dhan's contract master"),
  'universe.indices': listOf(oneOf(INDICES), 'Indices', 'Index underlyings covered', { unique: true, maxItems: INDICES.length }),
  'universe.stock_strikes_each_side': int(1, 15, 'Stock strikes each side of ATM', 'ATM ± this many listed strikes per stock'),
  'universe.index_strikes_each_side': int(1, 30, 'Index strikes each side of ATM', 'ATM ± this many listed strikes per index'),
  'universe.include_next_expiry_if_days_left_le': int(0, 10, 'Add next expiry when days left ≤', 'Also cover the next expiry when the current one has this many days or fewer left'),
  'universe.min_stock_price': num(0, 100000, 'Minimum stock price (₹)', 'Stocks below this price are skipped'),

  'session.tz': oneOf(['Asia/Kolkata'], 'Time zone', 'Exchange time zone'),
  'session.open': hhmm('Market open'),
  'session.close': hhmm('Market close'),
  'session.entry_start': hhmm('First entry', 'No entry before this time'),
  'session.entry_end': hhmm('Last entry (outer bound)', 'No entry after this time, whatever the score'),
  'session.no_new_after': hhmm('No new trades after', 'From this time only a trade with score ≥ the exception score may open (until Last entry)'),
  'session.no_new_after_exception_score': int(0, 100, 'Exception score after the cut-off', 'Raw score (out of score.raw_max) that may still open after "No new trades after"'),
  'session.square_off': hhmm('Square-off time'),
  'session.reminder': hhmm('Square-off reminder'),

  'candles.main_tf': int(1, 75, 'Main timeframe (min)'),
  'candles.confirm_tf': int(1, 75, 'Confirmation timeframe (min)'),
  'candles.fast_tf': int(1, 75, 'Fast timeframe (min)'),
  'candles.warmup_bars': int(20, 2000, 'Warm-up bars', 'Closed bars needed before an indicator is shown'),
  'candles.close_grace_ms': int(0, 60000, 'Candle close grace (ms)', 'A bar counts as closed this long after its end'),

  'ema.fast': int(2, 500, 'Fast EMA'),
  'ema.slow': int(2, 500, 'Slow EMA'),
  'ema.trend': int(2, 500, 'Trend EMA'),
  'ema.seed': oneOf(['sma', 'first'], 'EMA seed', "'sma' = SMA of the first N closes (TradingView); 'first' = first close"),
  'ema.cross_lookback_bars': int(1, 20, 'Cross must be within the last N closed bars'),
  'ema.min_gap_atr': num(0, 5, 'Minimum EMA gap (× ATR)', '|fast − slow| on the cross bar must be at least this × ATR'),
  'ema.slope_bars': int(1, 50, 'Slow-EMA slope bars', 'Slow EMA now vs this many bars earlier must agree with the cross'),

  'indicators.atr': int(2, 200, 'ATR period'),
  'indicators.rsi': int(2, 200, 'RSI period'),
  'indicators.adx': int(2, 200, 'ADX period'),
  'indicators.adx_min': num(0, 100, 'ADX minimum'),
  'indicators.chop': int(2, 200, 'Choppiness period'),
  'indicators.chop_max': num(0, 100, 'Choppiness maximum'),
  'indicators.supertrend_period': int(2, 200, 'Supertrend ATR period'),
  'indicators.supertrend_mult': num(0, 20, 'Supertrend multiplier', '', true),
  'indicators.vol_avg': int(2, 200, 'Volume average period'),
  'indicators.vol_spike_x': num(0, 50, 'Volume spike (× average)', '', true),
  'indicators.bb_period': int(2, 200, 'Bollinger period'),
  'indicators.bb_sd': num(0, 10, 'Bollinger SD', '', true),
  'indicators.squeeze_pct': num(0, 100, 'Squeeze percentile', 'Band width at or below this percentile = squeeze'),
  'indicators.vwap_band_sd': num(0, 10, 'VWAP band SD', '', true),

  'iv.rising_points_vs_open': num(0, 50, 'IV rising (points vs open)'),
  'iv.spike_points_15m': num(0, 50, 'IV spike (points in 15 min)'),
  'iv.too_high_vs_7d_pct': num(0, 500, 'IV too high (% above 7-day mean)'),
  'iv.pctile_min_days': int(1, 500, 'IV percentile: minimum days of history', 'Fewer recorded sessions → the percentile is not used'),
  'iv.pctile_good_low': num(0, 100, 'IV percentile good range: low'),
  'iv.pctile_good_high': num(0, 100, 'IV percentile good range: high'),
  'iv.pctile_too_high': num(0, 100, 'IV percentile too high'),
  'iv.event_block_days': int(0, 30, 'Block days before an event'),
  'iv.snapshot_time': hhmm('Daily IV snapshot time'),

  'oi.window_min': int(1, 375, 'OI change window (min)'),
  'oi.improve_min_pct': num(0, 100, 'OI improving: minimum %'),
  'oi.silent_buildup_pct': num(0, 100, 'Silent build-up: OI rise %'),
  'oi.silent_buildup_max_move_atr': num(0, 10, 'Silent build-up: max price move (× ATR)'),
  'oi.wall_near_atr': num(0, 10, 'OI wall "near" distance (× ATR)'),
  'oi.wall_shift_strikes': int(1, 20, 'OI wall shift (strikes)'),

  'writing.snapshot_min': int(1, 60, 'Writing snapshot interval (min)'),
  'writing.oi_change_min_pct': num(0, 100, 'Writing: minimum OI change %'),
  'writing.premium_change_min_pct': num(0, 100, 'Writing: minimum premium change %'),
  'writing.marker_min_strength': int(1, 10, 'Chart marker: minimum strength (1-10)'),
  'writing.alert_heavy_strength': int(1, 10, 'Heavy writing alert: strength (1-10)'),
  'writing.alert_covering_strength': int(1, 10, 'Writers covering alert: strength (1-10)'),
  'writing.lines_top_n': int(1, 20, 'Writing lines drawn (top N)'),

  'mismatch.alert_min_strength': int(1, 10, 'OI-price mismatch alert: strength (1-10)'),
  'mismatch.absorption_vol_x': num(0, 50, 'Absorption: volume (× average)', '', true),
  'mismatch.absorption_max_move_atr': num(0, 10, 'Absorption: max price move (× ATR)'),

  'multiplier.milestones': listOf(num(1, 1000, 'milestone', '', true), 'Premium milestones (× day low)', 'Strictly increasing, each above 1', { increasing: true, maxItems: 12 }),
  'multiplier.base': oneOf(['day_low'], 'Milestone base', "Multiples are of the option's lowest price today"),
  'multiplier.candidate_2x_min_prob': num(0, 1, '2X candidate: minimum probability'),
  'multiplier.candidate_5x_min_prob': num(0, 1, '5X candidate: minimum probability'),
  'multiplier.lottery_min_x': num(1, 1000, 'Lottery from (×)', '', true),
  'multiplier.strike_vol_burst_x': num(0, 50, 'Strike volume burst (× average)', '', true),
  'multiplier.expiry_gamma_days': int(0, 30, 'Expiry gamma window (days)'),

  'gates.room_to_run_x': num(0, 20, 'Room to run (× risk)'),
  'gates.max_spread_pct': num(0, 100, 'Maximum bid-ask spread %', '', true),
  'gates.illiquid_spread_pct': num(0, 100, 'Illiquid at spread %', '', true),
  'gates.min_option_vol_contracts': int(0, 10000000, 'Minimum option volume (contracts)'),
  'gates.block_fo_ban': bool('Block F&O ban stocks'),
  'gates.block_event_day': bool('Block event days'),
  'gates.otm_block_expiry_week': bool('Block OTM in expiry week'),

  'score.raw_max': int(1, 100, 'Raw score maximum', 'Must equal the sum of the weights'),
  'score.trade_min': num(0, 100, 'Minimum score to trade'),
  'score.max_opposite': int(0, 100, 'Maximum opposite points'),
  'score.weights.ema_cross': num(0, 20, 'Weight: EMA cross'),
  'score.weights.confirm_tf': num(0, 20, 'Weight: confirmation timeframe'),
  'score.weights.iv_rising': num(0, 20, 'Weight: IV rising'),
  'score.weights.oi_improving': num(0, 20, 'Weight: OI improving'),
  'score.weights.volume': num(0, 20, 'Weight: volume'),
  'score.weights.vwap': num(0, 20, 'Weight: VWAP'),
  'score.weights.iv_level': num(0, 20, 'Weight: IV level'),
  'score.weights.market': num(0, 20, 'Weight: market'),
  'score.weights.sector': num(0, 20, 'Weight: sector'),
  'score.weights.rel_strength': num(0, 20, 'Weight: relative strength'),
  'score.weights.option_flow': num(0, 20, 'Weight: option flow'),
  'score.rel_strength_min_pct': num(0, 100, 'Relative strength: minimum %'),
  'score.option_flow_vol_x': num(0, 50, 'Option flow: volume (× average)', '', true),

  'reversal.vwap_stretch_atr': num(0, 20, 'Reversal: VWAP stretch (× ATR)'),
  'reversal.ema_stretch_atr': num(0, 20, 'Reversal: EMA stretch (× ATR)'),
  'reversal.wick_min_pct': num(0, 100, 'Reversal: minimum wick %'),
  'reversal.climax_vol_x': num(0, 50, 'Reversal: climax volume (× average)', '', true),
  'reversal.failed_breakout_bars': int(1, 50, 'Reversal: failed breakout bars'),
  'reversal.trade_min_score': num(0, 100, 'Reversal: minimum score'),
  'reversal.require_confirmation': bool('Reversal: require confirmation'),
  'reversal.block_after': hhmm('Reversal: no new after'),
  'reversal.success_stock_atr': num(0, 20, 'Reversal success: stock move (× ATR)'),
  'reversal.fail_stock_atr': num(0, 20, 'Reversal fail: stock move against (× ATR)'),
  'reversal.success_window_bars': int(1, 375, 'Reversal: success window (bars)'),

  'option_trade.capital_per_trade': num(1000, 100000000, 'Capital per trade (₹)'),
  'option_trade.strikes': listOf(oneOf(STRIKE_PICK), 'Strikes traded', 'Relative to ATM', { unique: true, maxItems: STRIKE_PICK.length }),
  'option_trade.sl_pct': num(0, 99, 'Stop-loss (% of premium)', '', true),
  'option_trade.target_pct': num(0, 1000, 'Target (% of premium)', '', true),
  'option_trade.partial_book_pct': num(0, 1000, 'Partial booking at (% gain)', '', true),
  'option_trade.partial_book_qty_pct': num(0, 100, 'Partial booking quantity %', '', true),
  'option_trade.trail': oneOf(['ema21_or_supertrend', 'ema21', 'supertrend', 'none'], 'Trailing exit'),
  'option_trade.entry_price': oneOf(['next_candle_ask'], 'Entry price', 'Live: the ask at the next candle. Backtests have no recorded ask: they use the close + slippage_ticks (docs/206)'),
  'option_trade.slippage_ticks': int(0, 50, 'Slippage (ticks)'),

  'risk.max_daily_loss_rs': num(0, 10000000, 'Maximum daily loss (₹)', '', true),
  'risk.max_open_trades': int(1, 50, 'Maximum open trades'),
  'risk.max_trades_per_day': int(1, 200, 'Maximum trades per day'),
  'risk.stop_after_consecutive_losses': int(0, 20, 'Stop after consecutive losses', '0 = never'),
  'risk.one_position_per_underlying': bool('One position per underlying'),

  'stats.min_samples_for_pct': int(1, 10000, 'Minimum samples before a % is shown'),
  'stats.ci': oneOf(['wilson95'], 'Confidence interval'),
  'stats.paper_rolling_days': int(1, 365, 'Paper rolling window (days)'),
  'stats.backtest_months': int(1, 240, 'Backtest length (months)'),
  'stats.wf_train_months': int(1, 120, 'Walk-forward train (months)'),
  'stats.wf_test_months': int(1, 60, 'Walk-forward test (months)'),
  'stats.learning_min_outcomes': int(1, 100000, 'Learning: minimum outcomes'),

  'alerts.dedupe_min': int(1, 240, 'Alert dedupe (min)'),
  'alerts.send_within_s': int(1, 600, 'Alert must be sent within (s)'),
  'alerts.telegram': oneOf([false], 'Telegram', 'Telegram was removed from the whole program on 2026-09-14; only false is valid'),
  'alerts.sound': bool('Alert sound'),
  'alerts.lottery_muted': bool('Mute lottery alerts'),
  'alerts.quiet_mode_p1_only': bool('Quiet mode (P1 only)'),
  'alerts.predigest_time': hhmm('Pre-market digest time'),
  'alerts.summary_time': hhmm('End-of-day summary time'),
  'alerts.stale_after_min': int(1, 120, 'Data stale after (min)'),

  'data.chain_min_interval_s': num(3, 600, 'Option chain: minimum interval (s)', 'Dhan allows one option-chain call per 3 s'),
  'data.ws_max_connections_this_bot': int(1, 5, 'WebSocket connections (this bot)'),
  'data.ws_batch': int(1, 100, 'WebSocket subscribe batch', 'Dhan accepts at most 100 instruments per subscribe message'),
  'data.ws_instrument_budget': int(1, 25000, 'WebSocket instrument budget', 'At most 5,000 per connection'),
});

/* Owner-approved resolutions of docs/205 §Conflicts (2026-10-09). Shown on the page and in the API. */
const RESOLUTIONS = Object.freeze({
  'ema.seed': { owner: 'first', value: 'sma', why: 'The live decision path (EMA cross gate), the chart and ta.js all seed with the SMA of the first N closes, and the no-repaint verification passed on it; docs/198 §6 requires ONE seed everywhere.' },
  'iv.pctile_min_days': { owner: 60, value: 20, why: 'The IV percentile gate already runs on 20 recorded sessions; 60 would keep it off for about 3 months of recording.' },
  'session.no_new_after': { owner: '14:00', value: '14:00', why: 'Kept, with the score-10 exception; session.entry_end 14:45 stays the outer bound (nothing opens after 14:45 whatever the score).' },
  'option_trade.entry_price': { owner: 'next_candle_ask', value: 'next_candle_ask', why: 'Live only. Historical bid/ask is not recorded, so backtests use the candle close + slippage_ticks.' },
  'universe.stock_strikes_each_side': { owner: 5, value: 5, why: 'Owner-approved 5 (was ±3 in the strike ladder). See the held note on the ladder consumer: measured 4,686 contracts at ±5 against the ladder brake of 3,600 and the 5,000-id feed.' },
});

/* Keys another module is EXPECTED to read but does not yet (written to docs/206 for that module). */
/* 2026-10-09: the alerts engine now registers itself (alerts-engine.js OS_ALERTS) — nothing is pending.
   Keep the shape: a future expected reader is listed here until it registers. */
const PENDING = Object.freeze({});

/* ── helpers ─────────────────────────────────────────────────────────────── */
const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const getPath = (obj, dotted) => dotted.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
function setPath(obj, dotted, v) {
  const ks = dotted.split('.'); let o = obj;
  for (let i = 0; i < ks.length - 1; i++) { if (!isPlain(o[ks[i]])) o[ks[i]] = {}; o = o[ks[i]]; }
  o[ks[ks.length - 1]] = v;
}
const clone = (v) => JSON.parse(JSON.stringify(v));
function deepFreeze(o) {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const k of Object.keys(o)) deepFreeze(o[k]); }
  return o;
}
const SECTIONS = Object.freeze([...new Set(Object.keys(SCHEMA).map((k) => k.split('.')[0]))]);
/* every dotted prefix that is an object in the schema (e.g. 'score', 'score.weights') */
const BRANCHES = new Set(Object.keys(SCHEMA).flatMap((k) => { const p = k.split('.'); return p.slice(0, -1).map((_, i) => p.slice(0, i + 1).join('.')); }));

/** null when `v` fits `spec`, else a short reason */
function checkValue(spec, v) {
  switch (spec.type) {
    case 'int':
      if (!Number.isInteger(v)) return `must be a whole number, got ${JSON.stringify(v)}`;
      if (v < spec.min || v > spec.max) return `must be ${spec.min}..${spec.max}, got ${v}`;
      return null;
    case 'number':
      if (!isNum(v)) return `must be a number, got ${JSON.stringify(v)}`;
      if (spec.exclusiveMin ? v <= spec.min : v < spec.min) return `must be ${spec.exclusiveMin ? 'above' : 'at least'} ${spec.min}, got ${v}`;
      if (v > spec.max) return `must be at most ${spec.max}, got ${v}`;
      return null;
    case 'bool': return typeof v === 'boolean' ? null : `must be true or false, got ${JSON.stringify(v)}`;
    case 'time': return typeof v === 'string' && HHMM_RE.test(v) ? null : `must be a time "HH:MM", got ${JSON.stringify(v)}`;
    case 'enum': return spec.of.includes(v) ? null : `must be one of ${spec.of.map((x) => JSON.stringify(x)).join(', ')}, got ${JSON.stringify(v)}`;
    case 'list': {
      if (!Array.isArray(v)) return `must be a list, got ${JSON.stringify(v)}`;
      if (v.length < spec.minItems || v.length > spec.maxItems) return `must have ${spec.minItems}..${spec.maxItems} items, got ${v.length}`;
      for (let i = 0; i < v.length; i++) { const e = checkValue(spec.item, v[i]); if (e) return `item ${i + 1} ${e}`; }
      if (spec.unique && new Set(v.map((x) => JSON.stringify(x))).size !== v.length) return 'must not repeat an item';
      if (spec.increasing && v.some((x, i) => i > 0 && !(x > v[i - 1]))) return 'must be strictly increasing';
      return null;
    }
    default: return `unknown kind ${spec.type}`;
  }
}

/** relations between keys; run only when every key is individually valid */
function crossCheck(c) {
  const bad = [];
  const s = c.session, m = (k) => minOf(s[k]);
  if (!(m('open') < m('close'))) bad.push('session: close must be after open');
  if (!(m('open') <= m('entry_start') && m('entry_start') < m('no_new_after') && m('no_new_after') <= m('entry_end') && m('entry_end') < m('square_off') && m('square_off') <= m('close')))
    bad.push('session: need open ≤ entry_start < no_new_after ≤ entry_end < square_off ≤ close');
  if (!(m('open') < m('reminder') && m('reminder') <= m('square_off'))) bad.push('session.reminder: must be after open and not after square_off');
  if (s.no_new_after_exception_score > c.score.raw_max) bad.push(`session.no_new_after_exception_score: ${s.no_new_after_exception_score} is above score.raw_max ${c.score.raw_max}`);
  const len = m('close') - m('open');
  for (const k of ['fast_tf', 'main_tf', 'confirm_tf']) if (len > 0 && len % c.candles[k] !== 0) bad.push(`candles.${k}: ${c.candles[k]} min does not divide the ${len}-minute session`);
  if (!(c.candles.fast_tf < c.candles.main_tf && c.candles.main_tf < c.candles.confirm_tf)) bad.push('candles: need fast_tf < main_tf < confirm_tf');
  if (!(c.ema.fast < c.ema.slow && c.ema.slow < c.ema.trend)) bad.push('ema: need fast < slow < trend');
  if (!(c.iv.pctile_good_low < c.iv.pctile_good_high && c.iv.pctile_good_high <= c.iv.pctile_too_high)) bad.push('iv: need pctile_good_low < pctile_good_high ≤ pctile_too_high');
  if (!(c.gates.max_spread_pct <= c.gates.illiquid_spread_pct)) bad.push('gates: max_spread_pct must not exceed illiquid_spread_pct');
  if (!(c.multiplier.lottery_min_x >= c.multiplier.milestones[0])) bad.push('multiplier.lottery_min_x: must be at least the first milestone');
  const wsum = Object.values(c.score.weights).reduce((a, b) => a + b, 0);
  if (Math.abs(wsum - c.score.raw_max) > 1e-9) bad.push(`score: the weights add up to ${wsum} but raw_max is ${c.score.raw_max} — they must be equal`);
  if (c.score.trade_min > c.score.raw_max) bad.push('score.trade_min: above score.raw_max');
  if (c.score.max_opposite > c.score.raw_max) bad.push('score.max_opposite: above score.raw_max');
  if (!(c.option_trade.partial_book_pct < c.option_trade.target_pct)) bad.push('option_trade: partial_book_pct must be below target_pct');
  if (c.risk.max_trades_per_day < c.risk.max_open_trades) bad.push('risk: max_trades_per_day must be at least max_open_trades');
  if (c.stats.wf_train_months + c.stats.wf_test_months > c.stats.backtest_months) bad.push('stats: wf_train_months + wf_test_months must fit inside backtest_months');
  if (c.data.ws_instrument_budget > 5000 * c.data.ws_max_connections_this_bot) bad.push(`data.ws_instrument_budget: ${c.data.ws_instrument_budget} is over 5,000 ids × ${c.data.ws_max_connections_this_bot} connection(s)`);
  return bad;
}

/**
 * Validate a parsed object. Returns a frozen deep copy. Throws an Error listing EVERY problem
 * (unknown keys, missing keys, wrong types/ranges, broken relations), each naming its key.
 */
function validate(raw, where = 'option-system config') {
  if (!isPlain(raw)) throw new Error(`${where}: not a JSON object`);
  const bad = [];
  const walk = (o, prefix) => {
    for (const k of Object.keys(o)) {
      const p = prefix ? `${prefix}.${k}` : k;
      if (SCHEMA[p]) continue;
      if (BRANCHES.has(p)) { if (isPlain(o[k])) walk(o[k], p); else bad.push(`${p}: must be an object of settings, got ${JSON.stringify(o[k])}`); continue; }
      bad.push(`${p}: unknown key`);
    }
  };
  walk(raw, '');
  for (const [k, spec] of Object.entries(SCHEMA)) {
    const v = getPath(raw, k);
    if (v === undefined) { bad.push(`${k}: missing`); continue; }
    const e = checkValue(spec, v);
    if (e) bad.push(`${k}: ${e}`);
  }
  if (!bad.length) bad.push(...crossCheck(raw));
  if (bad.length) throw new Error(`${where} invalid:\n  - ${bad.join('\n  - ')}`);
  return deepFreeze(clone(raw));
}

/* ── state ───────────────────────────────────────────────────────────────── */
let _cache = null, _cacheFile = null;
const listeners = new Set();
const consumers = new Map();          // name → [{ key, target, status, applies, note }]
const S = { listenerErrors: 0, lastListenerError: null };

/** Load (and cache) the file. Throws, naming the file and every bad key, when it is unreadable or invalid. */
function load(file) {
  const f = file || fileOf();
  if (_cache && _cacheFile === f) return _cache;
  let raw;
  try { raw = JSON.parse(fs.readFileSync(f, 'utf8')); }
  catch (e) { throw new Error(`option-system config unreadable (${f}): ${e.message}`); }
  _cache = validate(raw, `option-system config (${f})`);
  _cacheFile = f;
  return _cache;
}
/** Drop the cache — the next load() re-reads the file. */
function reset() { _cache = null; _cacheFile = null; }

/** One section (or a dotted path, or the whole file with no argument), frozen. Unknown → throws. */
function get(section) {
  const c = load();
  if (section === undefined) return c;
  const v = getPath(c, String(section));
  if (v === undefined) throw new Error(`option-system: unknown section or key "${section}"`);
  return v;
}

/** flatten { a: { b: 1 } } or { 'a.b': 1 } to [['a.b', 1]] — down to schema leaves only */
function flatten(patchObj) {
  if (!isPlain(patchObj)) throw new Error('option-system: a patch must be an object');
  const out = [], unknown = [];
  const walk = (o, prefix) => {
    for (const k of Object.keys(o)) {
      const p = prefix ? `${prefix}.${k}` : k;
      if (SCHEMA[p]) out.push([p, o[k]]);
      else if (BRANCHES.has(p) && isPlain(o[k])) walk(o[k], p);
      else unknown.push(`${p}: unknown key`);
    }
  };
  walk(patchObj, '');
  if (unknown.length) throw new Error(`option-system change refused:\n  - ${unknown.join('\n  - ')}`);
  return out;
}

/**
 * Apply several keys at once, all-or-nothing. → { ok, changed: [{key, old, new}], at }
 * Throws (nothing written, nothing logged) when any key is unknown or the resulting file is invalid.
 */
function patch(patchObj, who) {
  if (typeof who !== 'string' || !who.trim() || who.length > 80) throw new Error('option-system: who (1-80 characters) is required for every change');
  const pairs = flatten(patchObj);
  if (!pairs.length) throw new Error('option-system: empty patch');
  const f = fileOf();
  const cur = load(f);
  const next = clone(cur);
  for (const [k, v] of pairs) setPath(next, k, v);
  validate(next, 'option-system change');
  const at = new Date().toISOString();
  const changed = pairs.filter(([k]) => JSON.stringify(getPath(cur, k)) !== JSON.stringify(getPath(next, k)))
    .map(([k]) => ({ key: k, old: getPath(cur, k), new: getPath(next, k) }));
  if (!changed.length) return { ok: true, changed: [], at };
  const before = fs.readFileSync(f, 'utf8');
  writeFileAtomicSync(f, JSON.stringify(next, null, 2) + '\n');
  try {
    const lf = changesFileOf();
    fs.mkdirSync(path.dirname(lf), { recursive: true });
    fs.appendFileSync(lf, changed.map((c) => JSON.stringify({ at, who: who.trim(), key: c.key, old: c.old, new: c.new })).join('\n') + '\n');
  } catch (e) {
    writeFileAtomicSync(f, before);                     // an unlogged change is not allowed: undo it
    throw new Error(`option-system: change log not writable (${e.message}) — change undone`);
  }
  _cache = deepFreeze(next); _cacheFile = f;
  for (const c of changed) for (const fn of [...listeners]) {
    try { fn({ ...c, who: who.trim(), at }); }
    catch (e) { S.listenerErrors++; S.lastListenerError = `${c.key}: ${e.message}`; console.error('[option-config] onChange listener failed:', e.message); }
  }
  return { ok: true, changed, at };
}

/** Set one dotted key. Same validation, log and notification as patch(). */
function set(dotted, value, who) {
  if (!SCHEMA[dotted]) throw new Error(`option-system: ${dotted}: unknown key`);
  return patch({ [dotted]: value }, who);
}

/** fn({ key, old, new, who, at }) after every applied change. Returns an unsubscribe function. */
function onChange(fn) {
  if (typeof fn !== 'function') throw new Error('option-system: onChange needs a function');
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** The change log, newest last. */
function changes({ limit = 200 } = {}) {
  let text = '';
  try { text = fs.readFileSync(changesFileOf(), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  const rows = [];
  for (const line of text.split('\n')) { if (!line.trim()) continue; try { rows.push(JSON.parse(line)); } catch (_) { rows.push({ unreadable: line.slice(0, 200) }); } }
  return rows.slice(-Math.max(1, Math.min(5000, Number(limit) || 200)));
}

/**
 * A module declares which keys it maps. entries: [{ key, target, status: 'wired'|'held', applies, note }].
 * Re-registering replaces the module's earlier entries.
 */
function registerConsumer(name, entries) {
  if (typeof name !== 'string' || !name) throw new Error('option-system: consumer name required');
  for (const e of entries) {
    if (!SCHEMA[e.key]) throw new Error(`option-system: consumer ${name} maps unknown key ${e.key}`);
    if (!['wired', 'held'].includes(e.status)) throw new Error(`option-system: consumer ${name} ${e.key}: status must be wired or held`);
  }
  consumers.set(name, entries.map((e) => Object.freeze({ ...e })));
}

/** key → [{ consumer, status, target, applies, note }] for every key (empty list = no consumer yet) */
function keyMap() {
  const out = {};
  for (const k of Object.keys(SCHEMA)) out[k] = [];
  for (const [name, entries] of consumers) for (const e of entries) out[e.key].push({ consumer: name, status: e.status, target: e.target, applies: e.applies || 'restart', note: e.note || '' });
  for (const [name, keys] of Object.entries(PENDING)) for (const k of keys) out[k].push({ consumer: name, status: 'pending', target: '', applies: '', note: 'expected reader; not reading this file yet' });
  return out;
}

/** What the API and the page show: values, kinds, ranges, labels, resolutions, consumers. */
function describe() {
  let values = null, error = null;
  try { values = load(); } catch (e) { error = e.message; }
  const km = keyMap();
  const keys = Object.entries(SCHEMA).map(([k, spec]) => ({
    key: k, section: k.split('.')[0], ...spec, item: spec.item ? { type: spec.item.type, of: spec.item.of, min: spec.item.min, max: spec.item.max } : undefined,
    value: values ? getPath(values, k) : null,
    resolution: RESOLUTIONS[k] || null,
    consumers: km[k],
  }));
  const counts = { keys: keys.length, wired: 0, held: 0, pending: 0, none: 0 };
  for (const k of keys) {
    if (k.consumers.some((c) => c.status === 'wired')) counts.wired++;
    else if (k.consumers.some((c) => c.status === 'held')) counts.held++;
    else if (k.consumers.some((c) => c.status === 'pending')) counts.pending++;
    else counts.none++;
  }
  return { ok: !error, error, file: fileOf(), changesFile: changesFileOf(), sections: SECTIONS, counts, keys, values,
    listenerErrors: S.listenerErrors, lastListenerError: S.lastListenerError };
}

/**
 * Express routes. GET is read-only; POST is a mutating route, so the server's route guard
 * (route-guard.js, installed before every route) gates it like /api/alerts-engine/settings.
 */
function mount(app, deps = {}) {
  const json = deps.json || null;
  app.get('/api/option-system', (_req, res) => { try { res.json(describe()); } catch (e) { res.status(500).json({ ok: false, error: e.message }); } });
  app.get('/api/option-system/changes', (req, res) => {
    try { res.json({ ok: true, file: changesFileOf(), changes: changes({ limit: req.query && req.query.limit }) }); }
    catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });
  const post = (req, res) => {
    const body = req.body || {};
    const who = typeof body.who === 'string' && body.who.trim() ? body.who.trim().slice(0, 80) : 'settings page';
    const p = isPlain(body.patch) ? body.patch : null;
    if (!p) return res.status(400).json({ ok: false, errors: ['body must be { patch: { "section.key": value, ... }, who }'] });
    try { const r = patch(p, who); res.json({ ...r, restart: 'Modules read these values when they start; a wired key takes effect at the next bot restart (docs/206).' }); }
    catch (e) { res.status(400).json({ ok: false, errors: String(e.message).split('\n').map((x) => x.replace(/^\s*-\s*/, '')).filter((x) => x && !/(refused|invalid):$/.test(x)) }); }
  };
  if (json) app.post('/api/option-system', json, post); else app.post('/api/option-system', post);
}

module.exports = {
  load, reset, validate, get, set, patch, onChange, changes, registerConsumer, keyMap, describe, mount,
  SCHEMA, RESOLUTIONS, PENDING, SECTIONS, DEFAULT_FILE, checkValue, _consumers: consumers,
};
