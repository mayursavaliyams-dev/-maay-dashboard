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
 *     ({at, who, key, old, new[, reason, auditId]}) and then tell every onChange() listener.
 *   - The 90% WebSocket rule (owner order 2026-10-11): a change whose estimated feed instrument count
 *     (wsEstimate) is above 90% of Dhan's 5,000 per connection is refused (code WS_BUDGET); a file
 *     already over it loads with a loud warning. POST /api/config/change is the safe Save (who + reason +
 *     confirm required, audited by control-auth's disk audit) — docs/206 §9, docs/226 §5.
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
/* T179 (2026-10-13): plain text and links. '' is a valid value of both (= not set). A url is https only, never
   carries user:pass@ or a login/session/token/key/password query or #fragment key (owner: no credential in config
   or URLs); a template must hold {TOKEN} or {SYMBOL}, and only those placeholders. */
const text = (maxLen, label, help) => ({ type: 'text', maxLen, label, help });
const url = (label, help, o = {}) => ({ type: 'url', maxLen: 300, template: !!o.template, label, help });
const URL_PLACEHOLDERS = Object.freeze(['{TOKEN}', '{SYMBOL}']);
const URL_SECRET_KEY_RE = /login|session|auth|token|jwt|key|password|passwd|pwd|secret|sig/i;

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

  /* T183 Running Strikes (owner 2026-10-13, docs/255): INFO_ONLY score of how cleanly a premium runs; ≥ h5_log_score logged as H5 */
  'running.enabled': bool('Running Strikes on', 'Score every WebSocket option contract at each closed candle (INFO ONLY)'),
  'running.tf_min': int(1, 15, 'Candle (min)', 'The score is evaluated on closed candles of this many minutes'),
  'running.min_bars': int(3, 120, 'Minimum traded 1-min bars', 'Fewer traded closed 1-min bars today → no score'),
  'running.continuity_window_min': int(5, 120, 'Continuity window (min)', 'It must have traded every minute of this window'),
  'running.r2_short_min': int(5, 120, 'Short regression (min)', 'R² and direction of the premium over this many minutes'),
  'running.r2_long_min': int(10, 240, 'Long regression (min)', 'R², higher lows and green candles over this many minutes'),
  'running.r2_good': num(0, 1, 'R² good', 'R² at or above this = a full point'),
  'running.r2_ok': num(0, 1, 'R² ok', 'R² at or above this = half a point'),
  'running.flow_window_min': int(3, 120, 'Flow window (min)', 'Premium and OI change over this many minutes → BUYING / SHORT_COVERING / WRITING / LONG_UNWINDING'),
  'running.vol_avg_bars': int(3, 100, 'Volume average (candles)', 'The last candle volume is compared with the average of this many candles before it'),
  'running.vol_ratio_min': num(0, 50, 'Volume ratio for a point', 'Last candle volume ≥ this × the average = a full point'),
  'running.max_spread_pct': num(0, 100, 'Maximum spread %', 'Liquidity is required: (ask − bid) / mid above this, or unknown, caps the score'),
  'running.illiquid_cap': int(0, 10, 'Score cap when illiquid', 'Spread above the maximum or unknown → |runScore| at most this'),
  'running.discontinuous_cap': int(0, 10, 'Score cap when not continuous', 'An untraded minute in the continuity window → |runScore| at most this'),
  'running.h5_log_score': int(1, 10, 'H5: log at runScore ≥', 'A contract reaching this score is logged once a day with its later outcome (hypothesis H5)'),
  'running.h5_target_x': num(1, 20, 'H5: target multiple', 'Outcome hit = a FINAL 1-min close at or above entry × this', true),
  'running.h5_stop_pct': num(1, 99, 'H5: stop (% below entry)', 'Outcome miss = a FINAL 1-min close at or below entry × (1 − this %)'),
  'running.h5_min_n': int(5, 10000, 'H5: judge at n ≥', 'H5 is judged against random contracts only from this many resolved events'),

  /* T179 (S2 T176, owner order "↗ Broker"): the broker chart a contract's button opens. '' = not set. Links only, no order code. */
  'brokerChart.broker': text(40, 'Broker name', "Shown on the ↗ Broker button; '' = not set"),
  'brokerChart.baseUrl': url('Broker chart page', "https only; '' = not set; user:pass@ and login/session/token/key/password keys are refused"),
  'brokerChart.symbolUrlTemplate': url('Contract chart link', "'' or an https link holding {TOKEN} (Dhan security id) or {SYMBOL} (the contract name); same refusals", { template: true }),
  /* owner 2026-10-14 (Angel One userscript, docs/253): how the ↗ Broker button opens the chart */
  'brokerChart.openMode': oneOf(['new-tab', 'hash-ef5x'], 'Open mode', "'new-tab' = base URL / template in a new tab; 'hash-ef5x' = baseUrl#ef5x=<contract name> in ONE named tab (the EF5X userscript switches the chart in place)"),
  'brokerChart.tabName': text(40, 'Named tab', "the window name reused by 'hash-ef5x' (letters, digits, - and _); '' = a new tab every click"),
});

/* Owner-approved resolutions of docs/205 §Conflicts (2026-10-09). Shown on the page and in the API. */
const RESOLUTIONS = Object.freeze({
  'ema.seed': { owner: 'first', value: 'sma', why: 'The live decision path (EMA cross gate), the chart and ta.js all seed with the SMA of the first N closes, and the no-repaint verification passed on it; docs/198 §6 requires ONE seed everywhere.' },
  'iv.pctile_min_days': { owner: 60, value: 20, why: 'The IV percentile gate already runs on 20 recorded sessions; 60 would keep it off for about 3 months of recording.' },
  'session.no_new_after': { owner: '14:00', value: '14:00', why: 'Kept, with the score-10 exception; session.entry_end 14:45 stays the outer bound (nothing opens after 14:45 whatever the score).' },
  'option_trade.entry_price': { owner: 'next_candle_ask', value: 'next_candle_ask', why: 'Live only. Historical bid/ask is not recorded, so backtests use the candle close + slippage_ticks.' },
  'universe.stock_strikes_each_side': { owner: 3, value: 3, why: 'Owner work order 2026-10-11 STEP 1: 3 = the strike ladder\'s held ATM ±3 (owner decision A, 2026-10-09). ±3 ≈ 3,840 WebSocket ids = 77% of Dhan\'s 5,000 per connection; ±5 ≈ 5,544 (111%) and the 11:47 value ±7 ≈ 7,248 (145%) are refused by the 90% rule (wsEstimate, docs/226 §5). History: 5 was approved 2026-10-09 while the ladder held 3; 5 → 7 at 11:47 IST 2026-10-11 by an unknown sender, reverted at 12:27.' },
});

/* ── the WebSocket budget estimate (docs/226 §2 + §5) ─────────────────────────────────────
   The Dhan feed (dhan-tick-feed.js) opens ONE connection for the whole process and Dhan allows
   5,000 instruments on it (MAX_PER_CONN). What would be subscribed if universe.stock_strikes_each_side
   were applied (Estimated, from the measurement of 2026-10-09/11):
     stock ladder = stocks × 2 (CE + PE) × (2·N + 1) strikes      — 213 × 2 × 7 = 2,982 at ±3 (plan() dry run: 2,982),
                                                                     ± 5 → 4,686 (dry run: 4,686), ±7 → 6,390 (6,390)
     + stocks (each underlying's own price)                        — 213
     + ids other modules hold (indices, watchlists, positions)     — 645 (upper end of the measured ~610-645)
     + index option ladder (T84, 2026-10-12, the scanner's ws-bars.js) — indexOptionIndices (NIFTY, BANKNIFTY, SENSEX) × 2 × (2·M + 1),
                                                                     M = universe.index_strikes_each_side: 3 × 2 × 21 = 126 at ±10
   (Until T84 index strikes were REST chain polls only and added 0.)
   The 90% rule (owner order 2026-10-11): a change whose estimate is above 90% of the per-connection limit
   (and of data.ws_instrument_budget when that is lower) is REFUSED (patch() throws code WS_BUDGET);
   a file already over it on disk loads with a loud warning (it does not stop the bot). */
const WS = Object.freeze({
  perConnection: 5000,         // dhan-tick-feed.js MAX_PER_CONN
  connections: 1,              // dhan-tick-feed.js: ONE connection for the whole process
  refusePct: 90,
  stocks: 213,                 // F&O stocks on the ladder list, measured 2026-10-09 (docs/226 §2)
  otherIds: 645,               // ids held by other modules, measured ~610-645 (docs/226 §2), upper end
  indexOptionIndices: 3,       // T84: ws-bars streams NIFTY, BANKNIFTY, SENSEX ATM ± index_strikes_each_side (the scanner config's ws.indexOptions)
  grade: 'Estimated',
  source: 'docs/226 §2 (measured 2026-10-09/11) and §5 (formula)',
});
/* the keys the estimate reads — a change to any of them must land under the line */
const WS_KEYS = Object.freeze(['universe.stock_strikes_each_side', 'universe.index_strikes_each_side', 'data.ws_instrument_budget', 'data.ws_max_connections_this_bot']);
const fmtN = (x) => Number(x).toLocaleString('en-IN');
/** the estimated WebSocket instrument count of a config (validated or raw-but-typed) */
function wsEstimate(c, o = {}) {
  const W = { ...WS, ...o };
  const n = c.universe.stock_strikes_each_side;
  const strikes = 2 * n + 1;
  const ladder = W.stocks * 2 * strikes;
  const mIdx = c.universe.index_strikes_each_side;
  const indexOpts = Number.isInteger(mIdx) && mIdx >= 0 ? W.indexOptionIndices * 2 * (2 * mIdx + 1) : 0;   // T84
  const total = ladder + W.stocks + W.otherIds + indexOpts;
  const budget = c.data && Number.isFinite(c.data.ws_instrument_budget) ? c.data.ws_instrument_budget : W.perConnection;
  const capacity = Math.min(W.perConnection * W.connections, budget);
  const limit = Math.floor(capacity * W.refusePct / 100);
  const pct = Math.round(total / capacity * 1000) / 10;
  let maxN = 0;
  for (let k = 1; k <= 15; k++) if (W.stocks * 2 * (2 * k + 1) + W.stocks + W.otherIds + indexOpts <= limit) maxN = k;
  return {
    stockStrikesEachSide: n, count: total, capacity, limit, refusePct: W.refusePct, pct, over: total > limit,
    connections: W.connections, perConnectionLimit: W.perConnection, maxStockStrikesEachSide: maxN,
    breakdown: { stockLadder: { stocks: W.stocks, sides: 2, strikes, contracts: ladder }, stockPrices: W.stocks, otherIds: W.otherIds, indexStrikesOnWs: indexOpts,
      indexLadder: { indices: W.indexOptionIndices, sides: 2, strikesEachSide: Number.isInteger(mIdx) ? mIdx : null, contracts: indexOpts } },
    grade: W.grade, source: W.source,
  };
}
/** one line for an error or a warning */
function wsMessage(e) {
  const b = e.breakdown;
  return `WS_BUDGET: universe.stock_strikes_each_side ${e.stockStrikesEachSide} → estimated ${fmtN(e.count)} WebSocket instruments on ${e.connections} connection = ${e.pct}% of ${fmtN(e.capacity)}`
    + ` (limit ${e.refusePct}% = ${fmtN(e.limit)}). Breakdown: stock ladder ${b.stockLadder.stocks} stocks × 2 (CE+PE) × ${b.stockLadder.strikes} strikes = ${fmtN(b.stockLadder.contracts)}`
    + ` + ${b.stockPrices} stock prices + ~${b.otherIds} other ids + index ladder ${b.indexLadder ? `${b.indexLadder.indices} indices × 2 × ${2 * (b.indexLadder.strikesEachSide || 0) + 1} strikes = ` : ''}${fmtN(b.indexStrikesOnWs || 0)}. Largest allowed: ±${e.maxStockStrikesEachSide}. ${e.grade}, ${e.source}.`;
}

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
    case 'text':
      if (typeof v !== 'string') return `must be text, got ${JSON.stringify(v)}`;
      if (v.length > spec.maxLen) return `must be at most ${spec.maxLen} characters, got ${v.length}`;
      if (/[\u0000-\u001f\u007f]/.test(v)) return 'must not contain control characters';
      return null;
    case 'url': return checkUrl(spec, v);
    default: return `unknown kind ${spec.type}`;
  }
}

/** a 'url' kind value: null when fine, else a short reason (the value itself is never echoed — it may hold a secret) */
function checkUrl(spec, v) {
  if (typeof v !== 'string') return `must be a link (text), got ${v === null ? 'null' : typeof v}`;
  if (v === '') return null;
  if (v.length > spec.maxLen) return `must be at most ${spec.maxLen} characters, got ${v.length}`;
  if (/[\s\u0000-\u001f\u007f]/.test(v)) return 'must not contain spaces or control characters';
  const braces = v.match(/\{[^}]*\}/g) || [];
  if (braces.some((b) => !URL_PLACEHOLDERS.includes(b)) || /[{}]/.test(v.replace(/\{(TOKEN|SYMBOL)\}/g, ''))) return `only the placeholders ${URL_PLACEHOLDERS.join(' and ')} are allowed`;
  if (spec.template && !braces.length) return `a template must contain ${URL_PLACEHOLDERS.join(' or ')}`;
  if (!spec.template && braces.length) return 'a page link has no placeholders (use the template key for that)';
  let u;
  try { u = new URL(v.replace(/\{(TOKEN|SYMBOL)\}/g, 'X')); } catch (_) { return 'is not a valid link'; }
  if (u.protocol !== 'https:') return `must start with https:// (got ${u.protocol})`;
  if (u.username || u.password || /^https:\/\/[^/?#]*@/i.test(v)) return 'must not carry a user name or password (user:pass@)';
  const keys = [...u.searchParams.keys(), ...new URLSearchParams(u.hash.replace(/^#/, '')).keys()];
  const bad = keys.filter((k) => URL_SECRET_KEY_RE.test(k));
  if (bad.length) return `must not carry a login/session/token/key/password parameter (${bad.map((k) => JSON.stringify(k.slice(0, 30))).join(', ')})`;
  return null;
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
 * opts.ws (default true): also apply the 90% WebSocket rule (wsEstimate). load() passes false and
 * warns instead — a file over the line on disk must not stop the bot; patch() checks it separately
 * so the refusal carries code WS_BUDGET.
 */
function validate(raw, where = 'option-system config', opts = {}) {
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
  if (!bad.length && opts.ws !== false) { const e = wsEstimate(raw); if (e.over) bad.push(wsMessage(e)); }
  if (bad.length) throw new Error(`${where} invalid:\n  - ${bad.join('\n  - ')}`);
  return deepFreeze(clone(raw));
}

/* ── state ───────────────────────────────────────────────────────────────── */
let _cache = null, _cacheFile = null;
const listeners = new Set();
const consumers = new Map();          // name → [{ key, target, status, applies, note }]
const S = { listenerErrors: 0, lastListenerError: null, wsWarning: null };

/** read + validate the file from disk (no cache). The 90% WS rule only WARNS here (see validate opts.ws). */
function readValidated(f) {
  let raw;
  try { raw = JSON.parse(fs.readFileSync(f, 'utf8')); }
  catch (e) { throw new Error(`option-system config unreadable (${f}): ${e.message}`); }
  const v = validate(raw, `option-system config (${f})`, { ws: false });
  const e = wsEstimate(v);
  const again = !!(e.over && S.wsWarning && S.wsWarning.file === f && S.wsWarning.message === wsMessage(e));
  S.wsWarning = e.over ? { at: again ? S.wsWarning.at : new Date().toISOString(), file: f, message: wsMessage(e), estimate: e } : null;
  if (e.over && !again) console.warn(`[option-config] WARNING — ${f} is OVER the 90% WebSocket rule: ${wsMessage(e)} The file is loaded (the bot keeps running); a change through the API is refused until universe.stock_strikes_each_side is ≤ ${e.maxStockStrikesEachSide}.`);
  return v;
}

/** Load (and cache) the file. Throws, naming the file and every bad key, when it is unreadable or invalid. */
function load(file) {
  const f = file || fileOf();
  if (_cache && _cacheFile === f) return _cache;
  _cache = readValidated(f);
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
 * Apply several keys at once, all-or-nothing. → { ok, changed: [{key, old, new}], at, wsEstimate }
 * Throws (nothing written, nothing logged) when any key is unknown or the resulting file is invalid;
 * the 90% WebSocket rule throws an Error with code 'WS_BUDGET' and .wsEstimate.
 * meta: { reason, auditId } — written into each change-log row when given (POST /api/config/change).
 *
 * 2026-10-11: the CURRENT values are re-read from disk, not taken from the cache. With the cache, a process
 * whose cache was older than the file (another process — a script, a test, a second bot — changed it) wrote
 * its stale copy back: every key it did not touch silently returned to its old value with no log row.
 */
function patch(patchObj, who, meta = {}) {
  if (typeof who !== 'string' || !who.trim() || who.length > 80) throw new Error('option-system: who (1-80 characters) is required for every change');
  const reason = meta && typeof meta.reason === 'string' && meta.reason.trim() ? meta.reason.trim().slice(0, 300) : null;
  const auditId = meta && typeof meta.auditId === 'string' && meta.auditId ? meta.auditId.slice(0, 40) : null;
  const pairs = flatten(patchObj);
  if (!pairs.length) throw new Error('option-system: empty patch');
  const f = fileOf();
  const cur = readValidated(f);
  const next = clone(cur);
  for (const [k, v] of pairs) setPath(next, k, v);
  validate(next, 'option-system change', { ws: false });
  /* the 90% rule: a change to a key the estimate reads must land at or under the line. A change to any OTHER key
     while the file is already over (a hand edit) is not held hostage — lowering a risk limit must stay possible —
     and its result carries wsWarning so the page can say the file is still over. */
  const ws = wsEstimate(next);
  const touchesWs = pairs.some(([k]) => WS_KEYS.includes(k));
  if (ws.over && touchesWs) { const err = new Error(`option-system change refused:\n  - ${wsMessage(ws)}`); err.code = 'WS_BUDGET'; err.wsEstimate = ws; throw err; }
  const at = new Date().toISOString();
  const changed = pairs.filter(([k]) => JSON.stringify(getPath(cur, k)) !== JSON.stringify(getPath(next, k)))
    .map(([k]) => ({ key: k, old: getPath(cur, k), new: getPath(next, k) }));
  if (meta && meta.dryRun === true) return { ok: true, dryRun: true, changed, at, wsEstimate: ws, ...(ws.over ? { wsWarning: wsMessage(ws) } : {}) };   // preview: nothing written, nothing logged
  if (!changed.length) { _cache = cur; _cacheFile = f; return { ok: true, changed: [], at, wsEstimate: ws }; }
  const before = fs.readFileSync(f, 'utf8');
  writeFileAtomicSync(f, JSON.stringify(next, null, 2) + '\n');
  try {
    const lf = changesFileOf();
    fs.mkdirSync(path.dirname(lf), { recursive: true });
    fs.appendFileSync(lf, changed.map((c) => JSON.stringify({ at, who: who.trim(), key: c.key, old: c.old, new: c.new, ...(reason ? { reason } : {}), ...(auditId ? { auditId } : {}) })).join('\n') + '\n');
  } catch (e) {
    writeFileAtomicSync(f, before);                     // an unlogged change is not allowed: undo it
    throw new Error(`option-system: change log not writable (${e.message}) — change undone`);
  }
  _cache = deepFreeze(next); _cacheFile = f;
  for (const c of changed) for (const fn of [...listeners]) {
    try { fn({ ...c, who: who.trim(), at, reason, auditId }); }
    catch (e) { S.listenerErrors++; S.lastListenerError = `${c.key}: ${e.message}`; console.error('[option-config] onChange listener failed:', e.message); }
  }
  return { ok: true, changed, at, wsEstimate: ws, ...(ws.over ? { wsWarning: wsMessage(ws) } : {}) };
}

/** Set one dotted key. Same validation, log and notification as patch(). */
function set(dotted, value, who, meta) {
  if (!SCHEMA[dotted]) throw new Error(`option-system: ${dotted}: unknown key`);
  return patch({ [dotted]: value }, who, meta);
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
    wsEstimate: values ? wsEstimate(values) : null, wsWarning: S.wsWarning,
    listenerErrors: S.listenerErrors, lastListenerError: S.lastListenerError };
}

/* ── POST /api/config/change (owner work order 2026-10-11 STEP 5, docs/206 §9) ──────────── */
const CHANGE_FILES = Object.freeze(['option-system']);
const BAD_WHO = /^settings page$/i;
/** the request checks of the safe-Save API, in order. → null when fine, else { status, code, error } */
function checkChangeRequest(body) {
  const b = isPlain(body) ? body : {};
  if (b.dryRun === true) {   // preview for the confirm dialog: the server's own old → new + WS estimate, nothing written
    if (!CHANGE_FILES.includes(b.file)) return { status: 400, code: 'VALIDATION', error: `file must be one of ${CHANGE_FILES.map((x) => `'${x}'`).join(', ')}`, errors: [`file: ${JSON.stringify(b.file)} is not a changeable config file`] };
    if (!isPlain(b.patch) || !Object.keys(b.patch).length) return { status: 400, code: 'VALIDATION', error: 'patch must be a non-empty object { "section.key": value, ... }', errors: ['patch: missing or empty'] };
    return null;
  }
  const who = typeof b.who === 'string' ? b.who.trim() : '';
  if (who.length < 2 || who.length > 80 || BAD_WHO.test(who)) return { status: 400, code: 'WHO_REQUIRED', error: 'who is required: the name of the person making the change, typed (2-80 characters; "settings page" is refused)' };
  const reason = typeof b.reason === 'string' ? b.reason.trim() : '';
  if (reason.length < 5 || reason.length > 300) return { status: 400, code: 'REASON_REQUIRED', error: 'reason is required: why this change (5-300 characters)' };
  if (b.confirm !== true) return { status: 400, code: 'CONFIRM_REQUIRED', error: 'confirm:true is required (the page shows every old → new value and the person confirms it)' };
  if (!CHANGE_FILES.includes(b.file)) return { status: 400, code: 'VALIDATION', error: `file must be one of ${CHANGE_FILES.map((x) => `'${x}'`).join(', ')}`, errors: [`file: ${JSON.stringify(b.file)} is not a changeable config file`] };
  if (!isPlain(b.patch) || !Object.keys(b.patch).length) return { status: 400, code: 'VALIDATION', error: 'patch must be a non-empty object { "section.key": value, ... }', errors: ['patch: missing or empty'] };
  return null;
}
const errorLines = (msg) => String(msg).split('\n').map((x) => x.replace(/^\s*-\s*/, '')).filter((x) => x && !/(refused|invalid):$/.test(x));

/** the change log newest first, each row with reason/auditId (null for rows written before 2026-10-11) */
function changesNewestFirst(limit = 100) {
  const lim = Math.max(1, Math.min(5000, Number(limit) || 100));
  return changes({ limit: lim }).reverse().map((r) => (r.unreadable ? r : {
    at: r.at, who: r.who, reason: r.reason || null, key: r.key, old: r.old, new: r.new, auditId: r.auditId || null,
    audit: r.auditId ? `/api/config/audit?id=${encodeURIComponent(r.auditId)}` : null,
  }));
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
  const RESTART = 'Modules read these values when they start; a wired key takes effect at the next bot restart (docs/206).';
  /* the OLD route — still called by /option-system.html. Kept as it was (400 + errors[]), plus: the change is audited
     (control-auth disk audit; req.auditChanges gives it old → new) and a WS_BUDGET refusal carries code + wsEstimate. */
  const post = (req, res) => {
    const body = req.body || {};
    const who = typeof body.who === 'string' && body.who.trim() ? body.who.trim().slice(0, 80) : 'settings page';
    const p = isPlain(body.patch) ? body.patch : null;
    if (!p) { req.auditResult = 'VALIDATION'; return res.status(400).json({ ok: false, errors: ['body must be { patch: { "section.key": value, ... }, who }'] }); }
    try {
      const r = patch(p, who, { auditId: req.auditId || null });
      req.auditChanges = r.changed; req.auditResult = 'OK';
      res.json({ ...r, auditId: req.auditId || null, restart: RESTART });
    } catch (e) {
      req.auditResult = e.code || 'VALIDATION';
      res.status(400).json({ ok: false, ...(e.code ? { code: e.code, wsEstimate: e.wsEstimate } : {}), errors: errorLines(e.message) });
    }
  };
  if (json) app.post('/api/option-system', json, post); else app.post('/api/option-system', post);

  /* STEP 5 — the safe Save. Gated exactly like POST /api/option-system: registered after server.js's route guard,
     not on its allowlist, so the same control-auth gate (and its disk audit, which sets req.auditId) runs first. */
  const postChange = (req, res) => {
    const body = req.body || {};
    const bad = checkChangeRequest(body);
    if (bad) { req.auditResult = bad.code; return res.status(bad.status).json({ ok: false, code: bad.code, error: bad.error, errors: bad.errors || [bad.error], auditId: req.auditId || null }); }
    try {
      if (body.dryRun === true) {
        const d = patch(body.patch, 'dry-run preview', { dryRun: true });
        req.auditResult = 'DRY_RUN';
        return res.json({ ok: true, dryRun: true, file: body.file, changed: d.changed, wsEstimate: d.wsEstimate, ...(d.wsWarning ? { wsWarning: d.wsWarning } : {}), auditId: req.auditId || null });
      }
      const r = patch(body.patch, body.who.trim(), { reason: body.reason.trim(), auditId: req.auditId || null });
      req.auditChanges = r.changed; req.auditResult = r.changed.length ? 'OK' : 'NO_CHANGE';
      res.json({ ok: true, file: body.file, changed: r.changed, wsEstimate: r.wsEstimate, at: r.at, auditId: req.auditId || null, restart: RESTART });
    } catch (e) {
      const ws = e.code === 'WS_BUDGET';
      req.auditResult = ws ? 'WS_BUDGET' : 'VALIDATION';
      const lines = errorLines(e.message);
      res.status(ws ? 409 : 400).json({ ok: false, code: ws ? 'WS_BUDGET' : 'VALIDATION', error: lines.join(' | '), errors: lines, ...(ws ? { wsEstimate: e.wsEstimate } : {}), auditId: req.auditId || null });
    }
  };
  if (json) app.post('/api/config/change', json, postChange); else app.post('/api/config/change', postChange);

  app.get('/api/config/changes', (req, res) => {
    const q = req.query || {};
    const file = q.file === undefined ? 'option-system' : String(q.file);
    if (!CHANGE_FILES.includes(file)) return res.status(400).json({ ok: false, code: 'VALIDATION', error: `file must be one of ${CHANGE_FILES.join(', ')}` });
    try {
      let current = null; try { current = wsEstimate(load()); } catch (e) { current = { error: e.message }; }
      res.json({ ok: true, file, changesFile: changesFileOf(), order: 'newest first', wsEstimate: current, changes: changesNewestFirst(q.limit) });
    } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });
  /* the disk audit record(s) of one auditId (control-auth.js) — the link target of each change row */
  app.get('/api/config/audit', (req, res) => {
    const id = String((req.query && req.query.id) || '');
    try {
      const rows = require('./control-auth.js').readAudit(id);
      if (!rows.length) return res.status(404).json({ ok: false, code: 'NOT_FOUND', error: `no audit record for ${JSON.stringify(id.slice(0, 60))}` });
      res.json({ ok: true, auditId: id, records: rows });
    } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });
}

module.exports = {
  load, reset, validate, get, set, patch, onChange, changes, registerConsumer, keyMap, describe, mount,
  wsEstimate, wsMessage, checkChangeRequest, changesNewestFirst, WS, WS_KEYS, CHANGE_FILES,
  SCHEMA, RESOLUTIONS, PENDING, SECTIONS, DEFAULT_FILE, checkValue, _consumers: consumers,
};
