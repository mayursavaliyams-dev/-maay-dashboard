# 206 — Option System config: one file for every number (docs/205 spec B)

Built 2026-10-09. Paper/research software; this change places no order and adds no broker call.
Evidence grades: **Verified** (run here), **Measured** (counted on real files), **Opinion**.

## 1. What it is

`config/option-system.json` holds the owner's numbers — 18 sections, 141 keys, exactly the owner's pasted keys and
defaults except the resolutions in §3. `option-config.js` is its only reader:

| function | does |
|---|---|
| `load(file?)` | reads + validates + caches. **No defaults.** Unknown key, missing key, wrong type, out of range, broken relation → one error listing every problem, each naming its key. A broken file stops every module that reads it, loudly. |
| `get(section \| dotted?)` | frozen section / value / whole file; unknown → error |
| `set(key, value, who)` / `patch({...}, who)` | validate the WHOLE resulting file (all-or-nothing) → atomic write → one line per changed key in `data/option-system/changes.jsonl` `{at, who, key, old, new}` (if the log cannot be written the change is undone) → notify listeners. `who` is required. Same value = no-op, no log line. |
| `onChange(fn)` | `fn({key, old, new, who, at})` after each applied change; returns unsubscribe. A failing listener is counted (`listenerErrors`), never blocks the change. |
| `registerConsumer(name, entries)` | a module declares which keys it maps: `wired` (applied) or `held` (has a home, keeps its own value — note says why) |
| `describe()` / `mount(app)` | the API below |

Relations checked: `open ≤ entry_start < no_new_after ≤ entry_end < square_off ≤ close`, reminder before square-off,
timeframes divide the 375-min session and `fast < main < confirm`, EMA `fast < slow < trend`, IV percentile bands
ordered, `max_spread ≤ illiquid_spread`, score weights **sum to `raw_max`**, exception/trade/opposite scores ≤ raw_max,
partial book < target, trades/day ≥ open trades, walk-forward fits the backtest, feed budget ≤ 5,000 × connections.
`alerts.telegram` accepts only `false` (Telegram removed 2026-09-14).

**API** (server.js, guarded block right after the alerts-engine mount, before `app.listen`):
- `GET /api/option-system` — values, each key's kind/range/label/help, resolution, consumers + status; counts.
- `POST /api/option-system` — body `{ patch: {"ema.fast": 9, ...}, who }`. A mutating route registered after
  `installRouteGuard`, so it is gated exactly like `/api/alerts-engine/settings` (not on the allowlist). 400 with
  `errors[]` when invalid.
- `GET /api/option-system/changes?limit=N` — the change log, newest last.

**Page** `/option-system.html` (rail: Engines → "Option Settings"): grouped sections, English labels, the allowed range
beside every field, inline validation (red = invalid, amber = changed), Save/Discard, the change log, and for every
key who reads it: WIRED / HELD / PENDING / NO CONSUMER YET. rail.js + links.js + fit.js (one `data-fit`), no px
max-width (fluid), AG-ROOT-SCALE steps for the 2560 px panel.

**When a change takes effect:** modules read the file when they start. A wired change applies at the next bot
restart (the API answer says so). The scanner's config cache is dropped on change, so the next `load()` sees it.

## 2. Files

`config/option-system.json`, `config/option-system.md` (resolutions, sibling note), `option-config.js`,
`public/option-system.html`, `test/option-config.test.js`, `test/ema-scanner-option-system.test.js`;
edited: `ema-scanner/config.js` (precedence layer), `blast-ladder.js` (held keys + a crash fix, §6),
`server.js` (mount block), `public/js/rail.js` (one line).

## 3. Resolutions (owner-approved 2026-10-09, docs/205 §Conflicts)

| key | owner | file | reason |
|---|---|---|---|
| ema.seed | first | **sma** | scanner, chart and ta.js all seed with SMA and the no-repaint harness passed on it; docs/198 §6 = one seed |
| iv.pctile_min_days | 60 | **20** | the gate runs on 20 sessions; 60 = off for ~3 months |
| session.no_new_after | 14:00 | 14:00 | with the score-10 exception; entry_end 14:45 is the outer bound (validated) |
| option_trade.entry_price | next_candle_ask | same | live only; **backtests use close + slippage_ticks** (no recorded bid/ask) |
| universe.stock_strikes_each_side | 5 | 5 | stored; **held at the ladder** (§6) |

## 4. Every key → consumer (Verified: `describe()` after loading the scanner config and the ladder)

Counts (all modules loaded): **73 wired, 4 held, 0 pending, 64 no consumer yet** (141 keys; scanner 39, alerts engine 31, writing-flow its writing/universe/oi keys; a key counts as held only when no module wires it — e.g. universe.stock_strikes_each_side is held at the ladder but read by writing-flow).

**Wired — `ema-scanner` (config/ema-scanner.json key it overrides; every value is identical today):**
session.tz→session.tzOffsetMin (Asia/Kolkata→330) · session.open→session.openHHMM · session.close→session.closeHHMM ·
session.entry_start→gates.firstSignalHHMM · session.entry_end→gates.lastSignalHHMM · session.square_off→gates.squareOffHHMM ·
candles.fast_tf+main_tf+confirm_tf→timeframes.signalMin [3,5,15] · candles.confirm_tf→timeframes.trendMin ·
candles.warmup_bars→warmup.minBars · ema.fast/slow/trend/seed→indicators.emaFast/emaSlow/emaTrend/emaSeed ·
ema.cross_lookback_bars→signals.maxBarsSinceCross (= N − 1: "within the last 3 closed bars" = ≤ 2 bars after the cross bar) ·
ema.min_gap_atr→signals.crossMinGapAtr · indicators.atr→atrPeriod · rsi→rsiPeriod · adx→adxDiPeriod and adxSmoothing ·
adx_min→score.adxMin · chop→chopPeriod · chop_max→score.chopTrendMax · supertrend_period→supertrendAtrPeriod ·
supertrend_mult→supertrendFactor · vol_avg→volAvgPeriod · vol_spike_x→score.relVolMin ·
iv.pctile_min_days→ivoi.iv.percentileMinDays · oi.window_min→ivoi.oi.windowMin ·
gates.min_option_vol_contracts→option.minVolContracts · gates.block_event_day→gates.blockEventDay ·
universe.indices→live.indices · option_trade.capital_per_trade/sl_pct/target_pct→sizing.capitalPerTrade/slPct/tgtPct ·
risk.one_position_per_underlying→paper.onePerSymbol.
Scanner-own (no owner key): gates.adxHardMin 15, gates.chopHardMax, option.volProRata, ivoi.oi.contradictPct, etc.

**Applied by owner decision (session of 2026-10-09) — were held, now WIRED** (also written into
config/ema-scanner.json, so tools/tests that validate that file alone match the layered live config):
ema.slope_bars 3 → signals.slowSlopeBars (was 1) · iv.pctile_too_high 80 → ivoi.iv.percentileMax (was 95) ·
gates.max_spread_pct 2.5 → option.maxSpreadPct (was 5) · risk.max_open_trades 3 → paper.maxOpen (was 5).
So the scanner wires **39** mappings. Measured effect on a replayed day (2026-10-05):
- slope 3: the 100 reference symbols' 1-min bars replayed through the scanner's own loop (same as
  tools/no-repaint-verify.js batchReplay, synthetic IV/OI as the harness uses) → 1,059 cards either way; **92** gain
  `slowSlope` among their block reasons, **0 change state**, ELIGIBLE 28 → 28 (every one of the 92 was already
  BLOCKED by something else).
- spread 2.5 %: replay has no bid/ask, so the recorded 2026-10-05 ledger was used: 330 cards carried an option
  pick spread; 270 ≤ 2.5 %, 30 already > 5 %, **30 in (2.5, 5] now become ILLIQUID** (17 on ELIGIBLE cards = 17 paper
  entries that would not be opened; the card itself is unchanged). Same count on 10-08: 25 (9 ELIGIBLE); 10-09: 5 (5).
- Fixtures updated (test/ema-scanner-live.test.js): the pro-rata VOLUME check used a quote with a 2.62 % spread
  (passed only under the old 5 %) — bid 5.65 → 5.70 (1.74 %), because that check is about volume, not spread; the
  paper-book "6th position refused (maxOpen 5)" now reads maxOpen from cfg. No no-repaint fixture pinned slope 1:
  test/no-repaint.test.js stays **22/22**.

**Held — kept by owner decision:**

| key | owner | module keeps | why held |
|---|---|---|---|
| candles.close_grace_ms | 1,500 ms | scanner finalizeLagSec 5 s | FINAL-candle safety: Dhan can revise a 1-min REST bar in its first seconds after the minute (docs/199), and the no-repaint evidence was taken at 5 s |
| universe.stock_strikes_each_side | 5 | ladder n 3 | §6: ±5 = 4,686 contracts, over the 3,600 build cap and (with other modules) the 5,000-id feed |
| universe.include_next_expiry_if_days_left_le | 2 | ladder minSessionsLeft 0 | owner rule ADDS the next month; the ladder records one month through its expiry day (docs/203 §3); minSessionsLeft would roll, a different rule — not mapped |

To wire a held key: change its status in `OS_MAP` (ema-scanner/config.js) or `OS_LADDER` (blast-ladder.js) to
`wired`, re-run test/no-repaint.test.js and the scanner suites.

**Alerts engine:** wired since the handover — §5.

**No consumer yet (validated and stored only — never claimed as wired):** universe.stocks_from,
index_strikes_each_side, min_stock_price · session.no_new_after, no_new_after_exception_score, reminder ·
indicators.bb_period, bb_sd, squeeze_pct, vwap_band_sd · iv.rising_points_vs_open, spike_points_15m,
too_high_vs_7d_pct, pctile_good_low/high, event_block_days, snapshot_time · oi.improve_min_pct, silent_buildup_pct,
silent_buildup_max_move_atr, wall_near_atr, wall_shift_strikes · all 7 writing.* (Phase 1D, the other agent's
module) · gates.room_to_run_x, illiquid_spread_pct, block_fo_ban, otm_block_expiry_week · all 16 score.* (the
scanner's score is 0-100 with its own 8 components; the owner's 15-point score does not exist yet) · all 11
reversal.* · option_trade.strikes, partial_book_pct, partial_book_qty_pct, trail, entry_price, slippage_ticks ·
risk.max_daily_loss_rs, max_trades_per_day, stop_after_consecutive_losses · all 7 stats.* · all 4 data.*.
Homes that exist but were NOT wired this round (broker connector, live-critical): data.chain_min_interval_s =
`DHAN_CHAIN_MIN_GAP_MS` default 3100 in dhan-chain.js and dhan-connector.js; data.ws_instrument_budget =
`MAX_PER_CONN` 5000 and data.ws_batch = `SUB_CHUNK` 100 in dhan-tick-feed.js (same values today).

## 5. Alerts engine — WIRED (2026-10-09, after the Phase 1D handover)

alerts-engine.js registers as consumer 'alerts-engine' and lays 31 option-system values over config/alerts.json
(`OS_ALERTS`); **option-system wins** for those, config/alerts.json keeps everything else (budgetRs, prob.*, rule
on/off, lookbacks, minHist, telegramPriorities, publicBaseUrl…). The result is re-validated, so the owner-spec floors
(2X prob ≥ 0.30, 5X ≥ 0.10, strength 1-10) still hold; a broken option-system file stops the engine at construction.
Read at engine construction (bot start): a change on /option-system.html applies at the next restart.

| option-system key | alerts config path | value |
|---|---|---|
| alerts.dedupe_min | dedupeMin | 15 |
| alerts.quiet_mode_p1_only | quiet | false |
| alerts.lottery_muted | muteLottery | true |
| alerts.sound | channels.sound | true |
| alerts.telegram | channels.telegram + channels.telegramDigest | **false** (owner; was true in alerts.json) |
| alerts.predigest_time / summary_time | schedule.digestAt / summaryAt | 09:00 / 15:45 |
| alerts.stale_after_min | rules.dataHealth.staleMin | 5 |
| multiplier.milestones | rules.milestone.levels | 1.5,2,3,5,10,25 |
| multiplier.candidate_2x/5x_min_prob | rules.cand2x.prob / cand5x.prob | 0.30 / 0.10 |
| multiplier.strike_vol_burst_x | rules.volBurst.mult | 3 |
| mismatch.alert_min_strength | rules.oiPriceMismatch.minStrength | 7 |
| oi.silent_buildup_pct / wall_near_atr / wall_shift_strikes | silentBuildup.oiUpPct / oiWallSqueeze.atrMult / oiWallShift.minStrikes | 3 / 0.5 / 1 |
| iv.spike_points_15m / event_block_days | ivSpike.points / events.days | 3 / 3 |
| indicators.bb_period / bb_sd / squeeze_pct | squeezeBreakout.bbLen / bbStd / pctile | 20 / 2 / 20 |
| indicators.supertrend_period / mult | trailExit.stLen / stMult | 10 / 3 |
| option_trade.partial_book_pct / target_pct / sl_pct | posPremium.bookPct / targetPct / slPct (negated) | 40 / 60 / −30 |
| session.reminder / square_off | eodReminder.reminderAt / squareOffAt | 15:00 / 15:15 |
| risk.max_daily_loss_rs | rules.dayStop.dailyLossRs | **10,000** (owner; was 3,000) |
| risk.stop_after_consecutive_losses | rules.dayStop.consecutiveLosses | 2 |

HELD (registered, fixed meaning): multiplier.base (the milestone rule always measures from the day low — the only
accepted value) and multiplier.lottery_min_x (the measured table holds P≥2X/5X/25X only; another multiple needs the
table rebuilt). No home (no consumer): alerts.send_within_s (a latency target), multiplier.expiry_gamma_days,
mismatch.absorption_vol_x / absorption_max_move_atr (no absorption rule in oi-mismatch.js). Not mapped on purpose:
silentBuildup.flatPct is % of price, oi.silent_buildup_max_move_atr is × ATR — different units.
The writing.* keys are read by writing-flow.js (registered by the Phase 1D agent), which rules 25-26 use.

Also changed: config/alerts.json channels.telegram / telegramDigest → false and dayStop.dailyLossRs → 10000 (the file
now agrees with what runs); the engine's built-in defaults likewise. POST /api/alerts-engine/settings refuses an edit
to an option-system-owned key with "set by config/option-system.json <key> — change it on /option-system.html";
public/alerts.html greys those fields out, lists them, and its "Alert types (N)" heading now takes N from the
engine's registry (was a hard-coded 24 while 26 were registered). Tests updated in test/alerts-engine.test.js
(100 ✓): Telegram-stub delivery checks now count the inbox (Telegram is off by owner value); the day-stop fixture
losses went −1,800/−1,500 → −6,000/−5,000 to cross the ₹10,000 limit, plus a below-limit case; "POST quiet" became
a refusal check and the applied edit uses budgetRs.

## 6. Found while building it

1. **The strike ladder never ran** (Verified). `blast-ladder.js` called `dataPath('btst')` with no override name;
   data-paths.js throws on that, so `create()` threw for every caller without `btstDir` — ema-cross caught it and ran
   with `ladder = null`. Its tests always passed `btstDir`. Fixed: `dataPath('btst', 'BTST_DIR')`, with a regression
   test. Takes effect at the owner's restart (the running bot has the older code).
2. **±5 stock strikes does not fit** (Measured 2026-10-09, `plan()` on the real list + the Dhan master on disk, no
   broker call): ATM ±3 = 2,982 contracts, ATM ±5 = **4,686**. The ladder refuses any build over 3,600 (old list
   kept), and the live feed wants 3,807 ids now → ~5,511 at ±5, over Dhan's 5,000 per connection with
   `ws_max_connections_this_bot = 1`; the overflow (~510) would fall to REST quotes. docs/205's "within 5,000"
   left out the ~610 ids other modules hold. Owner decision needed: raise the brake + accept REST overflow, a
   second connection, or fewer stocks/strikes.
3. `ema.slope_bars` 3 vs the scanner's 1 was a conflict docs/205 did not list (now applied, §4).

## 7. Tests (Verified 2026-10-09)

- `test/option-config.test.js` 67 ✓ — exact owner keys; unknown/missing/type/range/enum/list/relation errors;
  all problems in one error; unreadable/invalid file stops load; set+log+onChange; patch all-or-nothing; consumer
  bookkeeping; API (fake app) + route-guard placement; ladder held keys, crash fix, broken file stops it.
- `test/ema-scanner-option-system.test.js` 16 ✓ — shipped files: layered config **deep-equal** to the scanner file
  alone, indicators on 400 bars byte-identical; a changed option-system value = the same edit in
  config/ema-scanner.json (deep-equal, identical indicators); held keys move nothing; broken file stops the
  scanner; the remaining held key moves nothing and the four applied keys reach the scanner; a saved change drops the cache. (Kept in the scanner's own suites so a scanner rollback removes it.)
- Unchanged and green: test/ema-scanner*.test.js (live 178 after the fixture update, signals 89, ta-parity 8, scanner 79),
  test/no-repaint.test.js **22/22**, test/blast-watch-ladder.test.js 34, test/ui-shell.test.js 89.
  `node --check server.js` passes.

## 8. Rollback

Delete `option-config.js`, the two config files, the page, the two tests; remove the server.js block between
`>>> option-system mount` and `<<< option-system mount`, the rail line, the layer block in ema-scanner/config.js
(restore `load()` to `validate(raw)`), and the OC lines in blast-ladder.js (keep the `BTST_DIR` fix).
