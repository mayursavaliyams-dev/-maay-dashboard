# 218 — Phase 4: honest backtest of every signal family on REAL option premiums

Date: 2026-10-09 (method §2 written 21:10 IST, BEFORE any result was seen) · results 2026-10-10 · Spec: PROMPT-OPTION-SYSTEM.md §4 Phase 4,
§9, §10, §11 + the owner's Phase 4 spec of 2026-10-09 (STEP 0-7) · Paper / research only: no order code, no live
trading path touched, nothing committed, nothing pushed. The live bot on :3000 was not stopped or restarted.

Evidence grades: **Measured** = computed here from recorded data; **Quoted** = a number stored by an earlier study;
**Estimated** = an inference stated with its reason; **Unknown** = not knowable from the data held.

## 1. Why this study

docs/208-216 judged every family on MODELLED option prices (Black-Scholes with the previous evening's IV, or bhavcopy
closes) and every family failed PF ≥ 1.3. docs/201 measured that the model is ~2 pp per trade optimistic. Dhan's
`/v2/charts/rollingoption` (docs/213) serves real 5-minute option candles WITH `iv` and `oi` for a year back, so the
families can now be replayed on the prices a buyer would actually have seen, and IV / OI can be evaluated point in
time. Question: does real-premium replay change any verdict?

## 2. Pre-registered method (frozen before the run)

Config: `config/option-system.json` as it stands (its SHA-1 is stored in the result file). No value is tuned. There is
no fitted threshold in any family, so the walk-forward "train" windows fit nothing; they exist only to define the
out-of-sample (OOS) windows and are never used for a decision.

| item | rule |
|---|---|
| window | 2025-10-10 → 2026-10-09 (246 NSE sessions; Muhurat 2025-10-21 is not a decision day) |
| walk-forward | train 6 months / test 2 months, rolled 3 times: tests 2026-04-10..06-09, 06-10..08-09, 08-10..10-09. Only the three test windows are reported (OOS = 2026-04-10 → 2026-10-09). |
| universe | 5 indices (NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY, SENSEX) + every F&O stock of the Dhan master OPTSTK (213) |
| coverage | a session counts when the spot has ≥ 300 one-minute bars AND the ATM CE and PE each have ≥ 40 five-minute candles; < 80 % of the 246 sessions → the underlying is EXCLUDED and listed |
| decision | **PAPER ON** = OOS PF after costs ≥ 1.3 AND n ≥ 30 AND beats B0 (PF higher AND ₹/trade higher) AND ≥ 30 distinct underlying-days; else **INFO ONLY**. The underlying-day floor is added here, before the run, because docs/214 showed one expiry day carrying 45 % of a family's result. |
| B0 (luck) | for every family trade: the same underlying, the same entry candle, the same moneyness (strikes from ATM), the SIDE drawn by a seeded coin (FNV-1a of family·symbol·day·time·strike, seed 218, mulberry32), 20 draws; the same simulator and exits. B0 PF / ₹ per trade are pooled over all draws. |
| unit | one trade per signal; F1 trades the ATM leg (the OTM1 leg is reported as a breakdown, not a second decision) |

### Families (STEP 2) — the live code, never a copy

| family | live code driven | signal |
|---|---|---|
| F1 EMA 9/21 + IV + OI | ema-scanner (config + CandleBuilder + computeAll + SignalEngine, the bt-ema-scanner-12m.js replay) for the crosses; **iv-oi-ema.js `IvOiEma.prototype.rowFor`** — the live row builder — for the 0-15 score, the ten gates and Side | first closed 5-min candle where Side = CALL / PUT (shown score ≥ `score.trade_min` 8, every gate PASS, no news against) for that cross |
| F2 2X candidate | iv-oi-ema `potentialX` / `potentialBucket` (the `boardLottery` loop) with row.expMove from rowFor | Potential X ≥ 2 and \|delta\| ≥ 0.30, once per contract per day |
| F3 5X candidate | same | ≥ 5 and ≥ 0.10 |
| F4 mismatch 1-9 | oi-mismatch.js `MismatchDetector` (live), one chain snapshot per 5-min candle | strength ≥ `mismatch.alert_min_strength` (7); each type separately; side = the detection's `expect` (type 5 has none → counted, not traded) |
| F5 writers covering | writing-flow.js `WritingFlow.detections()` (live) on the same snapshots + 1-min spot | kind `covering`: CSC / PSC strength ≥ `writing.alert_covering_strength` (7) within `oi.wall_near_atr` × ATR of spot; CSC → CE, PSC → PE; one per class·strike per 15 min |
| F6 High-Low zones | — | **pending: not built** |
| F7 25X lottery | as F2 | Potential X ≥ 25 → measured only (max multiple, % reaching 2X / 5X), never a decision |

What the live code reads is replaced by point-in-time readers of the historical data (the instance's `chainOf`,
`chainAgo`, `dailyAtr`, `lotOf`, `sessionsTo`, `eventDays`, `spotAt`, `measured`; `oiWindow` is forced to its chain
branch on the fetched strikes). The rule code is the live code.

### Simulation (STEP 3) — `bt-phase4-sim.js`, tested in `test/phase4-sim.test.js`

- Entry: the candle after the signal candle. No historical bid/ask exists, so the buy fill = the signal candle's CLOSE
  + half the measured spread + `option_trade.slippage_ticks` (2) ticks, rounded up to the 0.05 tick.
- Half spread: stocks — route D (docs/196, `bt-data/spread-map-result.json`, 14 sessions of the bot's own chain
  sweep with bid/ask): the stock's own median ATM spread excluding the expiry day and the day before, × the measured
  ratio of the days-to-expiry bucket (0-1 / 2-7 / 8-14 / 15+ calendar days) to the all-stock median, × the measured
  OTM-to-ATM ratio for strikes ≥ 1 step out of the money; a stock missing from route D takes the all-stock median.
  Indices — `tools/phase4-index-spreads.js` over the bot's Dhan chain captures (`data/warehouse/L0_raw/chain`, 28-29
  sessions, 09:30-15:15): median spread by moneyness 0-10 and day type (expiry day + the day before vs the rest).
  NIFTY ATM ≈ 0.23 %, BANKNIFTY 0.29 %, SENSEX 0.23 %. FINNIFTY / MIDCPNIFTY are not captured → the worst of the
  three (stated, not measured).
- Size: lots = floor(₹25,000 / (fill × lot)); 0 lots → skipped and counted. Lot = the exchange lot valid THAT day
  (stocks: NSE bhav-stocks lot column; NSE indices: NSE bhav-multi lot column — e.g. NIFTY 75 → 65 in Jan 2026;
  SENSEX: the instrument registry value, no BSE file held).
- Exits (the spec's exit plan): hard SL −30 % of the fill; book 50 % of the lots at +40 %; the rest at +60 %, or on the
  trail = a 5-min close of the UNDERLYING against its EMA21 or a Supertrend(10,3) flip against (checked only after the
  partial), or at the close of the 15:10-15:15 candle (square-off 15:15). Same candle SL + profit level → SL first
  (owner). A candle that opens through the SL exits at its open. A single lot cannot be split: +40 % then only arms
  the trail. Sell fill = reference − half spread − 2 ticks, down to the tick, never below 0.
- Costs: `charges.js` round trip per sell leg; the duplicate buy brokerage of a two-leg exit is removed.
- R = net ₹ ÷ (fill × qty × 30 %). F2/F3/F7 also record the max multiple (highest high ÷ fill up to 15:15) and the
  minutes from the signal candle's close to the END of the first candle whose high is ≥ 2× / 5× the fill.
- A contract that leaves the fetched strike band has no candle of its own: such 5-min slots are filled by
  Black-Scholes (r = 0, iv-oi-ema `bs`) on the underlying's candle with the contract's last real IV, each COUNTED;
  every family is also reported without the trades that needed one.

## 3. Data (STEP 1) — Measured

**Option candles** (`tools/phase4-fetch.js`, Dhan `/v2/charts/rollingoption`, 5-min, expiryCode 1):

| set | strikes | windows | cached | state 2026-10-10 19:00 IST |
|---|---|---|---|---|
| indices (5) | ATM-10 … ATM+10, CE + PE | ≤ 15 trading days | 3,570 / 3,570 | complete, 12 months |
| stocks (213) base | ATM-1, ATM, ATM+1, CE + PE | ≤ 15 trading days | 14,912 / 21,726 | complete from 2026-03-10; the train months 2025-10-10 → 2026-03-09 are queued |
| stocks ITM tracking | CE ATM-2/-3, PE ATM+2/+3 | ≤ 15 trading days | 9,939 / 14,484 | as above |
| spot 1-min (113 stocks without a local file) | — | ≤ 31 calendar days | 1,469 / 1,469 | complete |

The stock train months (option data only) did not fit the daily budget: the job stopped itself at 36,000 calls on
2026-10-10 (the owner's 40,000 minus room for the live bot). They are fetched by `tools/phase4-fetch-supervisor.js`,
started DETACHED (`tools/phase4-fetch-detached.ps1`, Win32_Process.Create — survives a closed session) to begin
2026-10-11 00:05 IST, resumable after any crash (cache-aware). No threshold is fitted in the train months, so the
out-of-sample (OOS) numbers below can change only through the depth of the IV history (percentile / 7-day average);
re-run with `node bt-phase4-run.js run --force && node bt-phase4-run.js report` (0 Dhan calls) once they land.

**This run** simulated 2026-03-10 → 2026-10-09 (one month of IV / mismatch warm-up + the three OOS test folds);
coverage % is computed over that window. **205 of 218 underlyings included**; excluded (< 80 % covered sessions,
mostly options listed during the year or illiquid): ANANDRATHI 2.8, ATHERENERG 20.7, BAJAJHLDNG 55.9, ENRIN 3.4,
GODFRYPHLP 67.6, GVT&D 62.8, MAHABANK 20.7, RADICO 57.2, SAGILITY 20.7, SAIL 51.0, SHREECEM 77.2, UJJIVANSFB 4.8,
VMM 63.4 (%). Indices 95-100 %.

**Dhan calls** (every request written to `bt-data/phase4/calls/<IST day>-<worker>.jsonl` BEFORE it was sent):
2026-10-09 IST 13,523 (+ 10 counted as possibly in flight at a restart) · 2026-10-10 IST 36,138 · total 49,661.
Outcomes: 429/805 rate refusals 124 (0.25 %; each one rested that worker 60 s), HTTP 5xx 1,617 (gateway 504 at 30 s
on 15-day stock windows; retried as two halves), network errors 72 (retried later). Rate: ≤ 5 request starts per
second across all processes, enforced by 200-ms slots per worker (`tools/phase4-dhan.js`); measured average ≈ 1.2 /s.
No token was minted (stored token only; `ensureValid` replaced in-process so no fundlimit call per request).

**Measured on the way** (each changed how the data is read, stated here):
1. Stock strikes beyond ATM±3 are not served (ATM+5 → empty series). Expired futures are not served (one call).
2. Server cost ≈ 1 s per trading day of 5-min stock candles; the gateway answers 504 at 30 s.
3. **ATM-roll contamination:** when the ATM roll moves a new strike into an offset series inside a candle, that
   candle's open/high/low mix the old strike's ticks (ABCAPITAL CE 2025-10-10 09:30: strike 295 o 13.60 = strike
   290's price, close 9.80 = 295's). Such "switch" candles (≈ 8 % of stock candles) are replaced by a clean candle of
   another series where one exists, else their o/h/l are rebuilt from closes.
4. Beyond that, ~0.4-1.6 % of candles show an open jumping > 15 % and closing back within 5 % (NIFTY 1.63 %,
   BANKNIFTY 0.37 %, RELIANCE 1.25 %) — bad prints or genuine expiry gamma; the CLOSE-only sensitivity covers them.
5. Dhan forward-fills untraded candles (volume 0, OHLC = last price): ~25 % of illiquid ATM±1 stock candles. An
   entry needs volume on the signal candle.
6. Cache integrity after the 2026-10-10 18:42 IST power cut: 29,836 / 29,836 files gunzip, parse, have equal-length
   arrays and bars inside their window (`tools/phase4-cache-check.js`); nothing quarantined (no fetch was running).

## 4. Results — out of sample only (2026-04-10 → 2026-10-09), ₹25,000 per trade, after costs

| Family | n | Win % (Wilson 95 %) | Avg R | ₹/trade | PF | B0 PF / ₹ | Close-only PF | Decision |
|---|---|---|---|---|---|---|---|---|
| F1 EMA 9/21 + IV + OI (ATM) | 0 | — | — | — | — | — | — | INFO ONLY (no signal) |
| F2 2X candidate | 34,585 | 35.6 (35.1-36.1) | −0.34 | −2,166 | 0.55 | 0.52 / −2,320 | 0.47 | INFO ONLY |
| F3 5X candidate | 6,605 | 33.7 (32.6-34.8) | −0.65 | −4,752 | 0.37 | 0.31 / −5,394 | 0.32 | INFO ONLY |
| F4 mismatch T1 | 118 | 30.5 (22.9-39.3) | −0.37 | −2,114 | 0.43 | 0.45 / −1,989 | 0.52 | INFO ONLY |
| F4 T2 | 91 | 37.4 | −0.25 | −1,615 | 0.51 | 0.53 / −1,673 | 0.59 | INFO ONLY |
| F4 T3 | 626 | 37.4 | −0.40 | −2,563 | 0.47 | 0.41 / −2,934 | 0.35 | INFO ONLY |
| F4 T4 | 233 | 31.8 | −0.58 | −3,870 | 0.35 | 0.36 / −3,486 | 0.24 | INFO ONLY |
| F4 T5 (no side) | 7,046 events | — | — | — | — | — | — | not traded |
| F4 T6 | 242 | 33.1 | −0.55 | −3,657 | 0.36 | 0.37 / −3,353 | 0.32 | INFO ONLY |
| F4 T7 | 151 | 31.1 | −0.46 | −2,901 | 0.43 | 0.42 / −2,796 | 0.32 | INFO ONLY |
| F4 T8 | 587 | 31.2 | −0.43 | −2,644 | 0.37 | 0.42 / −2,226 | 0.34 | INFO ONLY |
| F4 T9 | 43 | 39.5 (26.4-54.4) | −0.08 | −582 | 0.81 | 0.63 / −1,428 | 0.63 | INFO ONLY |
| F5 writers covering | 3,982 | 31.6 (30.1-33.0) | −0.31 | −1,968 | 0.44 | 0.44 / −1,911 | 0.42 | INFO ONLY |
| F6 High-Low zones | — | — | — | — | — | — | — | PENDING (not built) |
| F7 25X lottery | 1,645 | 18.5 | −2.07 | −15,526 | 0.08 | 0.11 / −12,523 | 0.12 | MEASURE ONLY |

Reach (on candle closes): F2 2X 12.7 %, 5X 0.6 %, median 145 min to 2X; F3 2X 40.9 %, 5X 12.1 %, 70 min; F7 2X 60.6 %,
5X 39.6 %, 25 min (expiry-day gamma — and still PF 0.08: the SL hits first, and 2 ticks + spread on a ₹0.10-1 option
is 30-150 % of the premium). Walk-forward folds are consistent (F2 PF 0.53 / 0.53 / 0.59; F5 0.41 / 0.44 / 0.47).
Max DD / longest losing streak per family are in the Gujarati report and `result-2026-10-10.json`.

**No family passes. `config/alerts-families.json` → `enabled_families: []`.** Phase 5 (paper) does not start.

Breakdowns (OOS, full tables in the report): index is better than stock everywhere but still < 1 — F2 index 0.84
(n 4,283) vs stock 0.52; F5 index 0.94 (n 352) vs stock 0.40; F4 T3 index 1.27 (n 27) vs stock 0.45. Expiry day and
the day before is the worst bucket in every family (F2 0.43, F3 0.33, F7 0.05).

**F1 produced no signal.** 57,260 OOS 5-min rows had a valid EMA cross; the live row builder scored them 1-7 except
43 rows at 8-9, and every one of those 43 failed a gate (expected move < breakeven in 52,939 rows, option volume
29,870, room to run 28,914, spread 13,993, IV too high 10,189). For indices the score cannot reach 8 at all
(no volume / VWAP / sector / relative-strength inputs → raw ≤ 11 → shown ≤ 7), as docs/211 found for reversals.

**A post-hoc subgroup that is NOT an edge:** F3 / F7 trades ≥ 2 sessions before expiry show PF 2.6 / 3.8 — but only
in trades that needed Black-Scholes-filled candles; on real candles only, F3 is PF 0.76 (n 216). It is a model
artifact in a subgroup chosen after seeing results, recorded so nobody rediscovers it as a signal.

## 5. Did real premiums change any verdict? (vs docs/214)

| Family | docs/214 (modelled / recorded) | now (real premium, OOS) | verdict changed? |
|---|---|---|---|
| F1 EMA + IV + OI | T1 option BS model n 808, PF 0.67 (IV/OI gate off) | 0 signals with IV / OI scored point in time | no — still no trade alert (now: no signal at all) |
| F2 2X candidate | recorded minutes, 21 underlying-days, PF 1.75 "Not enough data" | n 34,585 / 7,552 underlying-days, PF 0.55 | **yes — the hopeful 1.75 was small-sample; on 12 months it is a clear FAIL** |
| F3 5X candidate | 0 / 28 events, "Not enough data" | n 6,605, PF 0.37 | resolved: FAIL |
| F4 mismatch 1-9 | daily bhavcopy, all FAIL (T1 near-miss) | intraday real premiums, all PF 0.35-0.81, none beats luck clearly | no |
| F5 writing | daily, mean < 0 | intraday covering, PF 0.44 = B0 0.44 | no |
| reversal | PF 0.574 (docs/211) | not part of this run | — |

Real premiums changed no FAIL into a PASS. They removed the one open question (2X candidate) — and they show the
modelled tests were, if anything, optimistic: costs on real fills (spread + ticks) are large on cheap options.

## 6. Deviations from the live system (all stated)

1. Bid/ask is modelled from measured spreads (§2); live reads the quote.
2. F&O ban: no historical ban list is held → no stock is treated as banned (as docs/209 T1).
3. News: null (live shows the news lane beside the score; F1 is WAIT on news-against only).
4. Futures OI: not available — Dhan serves no intraday candles for an expired future (one call, NIFTY-Sep2026-FUT
   68407, 2026-09-01..05 → 200 with 0 bars) and the scrip master holds no older expired ids; the live bot has no
   futures feed either. The F1 OI factor is the ATM ± 2 OPTION OI window (the live code's own chain branch).
5. Stocks: Dhan serves strikes ATM-3 … ATM+3 only. Fetched: CE ATM-3 … ATM+1, PE ATM-1 … ATM+3. The live sweep
   reads ±5. OI walls for the room gate use the fetched strikes' intraday OI plus the PREVIOUS session's end-of-day
   OI (NSE bhav) for the other strikes. A contract that leaves the band is filled by Black-Scholes (counted; F2 31 %,
   F3 38 %, F5 6.5 % of trades have ≥ 1 such candle; results without them are in the result file).
6. The scanner's own IV/OI gate (`ivoi`) is off as in docs/209: iv-oi-ema scores IV and OI itself.
7. IV history (percentile, 7-day average) is built from the same series' 15:00 candle, prior days only — in this run
   from 2025-10-10 for indices and from 2026-03-10 for stocks (§3).
8. Mismatch on stocks uses the option-chain source for all nine types (live: the 42-min sweep + NSE OI spurts); with
   ±1 strikes on both sides many stock windows lack the 3 common strikes the detector needs.
9. Entry needs volume on the signal candle (a 0-volume candle repeats an old price) — stricter than the earlier
   "traded today" rule of bt-candidate-hitrate.js.
10. Switch candles (ATM-roll contamination, §3) are de-duplicated / rebuilt from closes.
11. The decision rule adds "≥ 30 underlying-days" (pre-registered in §2); close-only PF is a reported sensitivity,
    not part of the rule — the decision is the same under it.

## 7. Files

New: `bt-phase4.js` (harness: drives ema-scanner, iv-oi-ema rowFor, oi-mismatch, writing-flow), `bt-phase4-sim.js`
(simulator), `bt-phase4-data.js` (data layer), `bt-phase4-run.js` (parallel run, statistics, CSV, charts, decision),
`bt-phase4-report.js` (Gujarati report), `tools/phase4-dhan.js` (counted, rate-slotted Dhan door), `tools/phase4-fetch.js`
(fetch + cache, adaptive split, priority order), `tools/phase4-fetch-supervisor.js` + `tools/phase4-fetch-detached.ps1`
(unattended resumable fetch), `tools/phase4-index-spreads.js`, `tools/phase4-cache-check.js`, `test/phase4-sim.test.js`
(49 assertions: fills/ticks, lots + 0-lot skip, SL-first, gap-through, partial booking, 1-lot rule, trail only after
the partial, square-off candle, reach timing, no look-ahead helpers, B0 seeding, Wilson / PF / drawdown, decision).
Edited: `test/ema-scanner.test.js` (SITES + 'bt-phase4.js': 6, backup `backups/phase-4_2026-10-09/test/`).
Outputs: `bt-data/phase4/result-2026-10-10.json`, `bt-data/phase4/backtest_trades_2026-10-10.csv` (59,822 trades, all
folds), `bt-data/phase4/backtest_b0_2026-10-10.csv.gz` (1,196,440 B0 draws), `bt-data/phase4/index-spreads.json`,
`reports/phase4-charts/*-equity.svg` (15), `reports/phase-4-2026-10-10.md`, `config/alerts-families.json` (new).
Cache: `bt-data/phase4/cache/` (29,8xx files, ~620 MB) — a re-run costs 0 calls.

npm test: 241 / 260 suites pass; the 19 failures are all on the known list (repo-integrity passed);
`data-path-overrides` unchanged at 58; `test/phase4-sim.test.js` 49 / 49; `test/ema-scanner.test.js` 79 / 79.

## 8. Re-run 2026-10-11 — config ±3 (owner's 4-hour work order, STEP 2)

Report: `reports/phase-4-2026-10-11.md` (Gujarati, owner's table). Result: `bt-data/phase4/result-2026-10-11.json`.

**Config at run start and end (identical):** `config/option-system.json` sha256 `335c500f…6e57053` (sha1 `f82271c6…`;
the 2026-10-10 run had sha1 `e39744bc…` — the only difference is `universe.stock_strikes_each_side` 5 → 3, logged
13:07 IST); `config/highlow.json` sha256 `b275df64…ae9a2` (unchanged).

**Harness changes (all stated; nothing fitted):**
1. `bt-phase4.js` — F2 / F3 / F7 follow the live `boardLottery` strike band: only listed strikes within ATM ±
   `universe.stock_strikes_each_side` (stocks) / `index_strikes_each_side` (indices), ATM = the strike nearest the spot,
   distance in positions of the day's strike ladder. A candidate outside the band is not traded and not marked seen.
   Exclusions are counted per family (events, contract-days, distance) in `out.band` → `result.strikeBand`. F1 (ATM /
   OTM1 legs), F4 / F5 (ATM) and High-Low (ATM / OTM1) are inside ±3 by construction — verified trade by trade: 0 changed.
2. `bt-phase4-data.js loadOptions` — optional `PHASE4_CACHE_ASOF` (ISO): only cache files with mtime ≤ that moment are
   read; later files are counted (`coverage.newerThanAsOf`). This run used `2026-10-10T13:25:00Z` = exactly the cache of
   the 2026-10-10 run (last file before it 13:24:22Z, first after 2026-10-11 05:00Z), so it is reproducible while the
   train-month fetch runs and the diff against 2026-10-10 isolates the band. 8,597 newer files (168 underlyings) left out.
3. `bt-phase4-run.js report` — "vs random" percentile: each family trade carries its 20 B0 draws (aligned by position:
   addTrade pushes the trade, then exactly 20 B0 rows — checked for all 205 files); 2,000 seeded bootstrap portfolios
   (one draw per trade); pct = share with PF below the family's. Bonferroni over 14 decision families → 99.64th
   percentile. Also `configSha256`, `strikeBand`, `cacheAsOf`, `b0Align`, and `PHASE4_TAG` (output date tag).
4. New read-only tools: `tools/phase4-owner-table.js` (owner's table, High-Low percentile from its out dir),
   `tools/phase4-train-coverage.js`, `tools/phase4-spot-strike-check.js`, `tools/phase4-sensitivity.js`.

**Result:** no family passes (same as 2026-10-10). 59,148 trades identical to the rupee; the band removed 673 (F2 23,
F3 521, F7 129) and added 8 (F2). OOS: F3 6,605 → 6,369 (PF 0.367 → 0.350), F7 1,645 → 1,554 (0.081 → 0.070), F2 n
unchanged (6 simulated trades out, 6 in). F2 and F3 sit at the 100th B0 percentile (the side beats a coin) with PF
0.55 / 0.35. High-Low re-run (`bt-highlow.js`, same as-of) identical to 2026-10-10: HL n 0, HLC PF 0.579 vs B0 0.570.

**Data defect found (Measured):** for LICI (52 sessions to 2026-05-27), TRENT (56, to 06-03) and VEDL (33, to 04-20)
the 1-minute spot is on a different price scale than the strikes (TRENT 2026-03-16 spot 2,288 vs Dhan ATM 3,450) — a
corporate-action-adjusted spot against as-traded strikes. Rule, fixed before its effect was seen: median over the day
of |spot ÷ ATM − 1| > 10 % (30,557 sessions checked; normal ≈ 1-3 %). Every removed F3 / F7 trade, and 1 of 23 F2,
sits on such a session: on clean data the ±3 band changed only F2. Sensitivity without the 141 sessions (204 OOS
trades): F3 0.34, F7 0.05, F4 T1 0.44; nothing else moves; no decision changes. The spot loader is NOT fixed yet.

**Train months:** at the as-of moment 19 of 213 stocks had complete train-month option data, 194 partial, 0 none;
at 14:07 IST 2026-10-11, 152 complete, 61 partial. They feed only the stock IV history (F1's IV factor and gate, the
IV-percentile breakdown); F2/F3/F7 selection uses an ATR expected move, F4/F5 read no IV, High-Low fixes stock IV
from 2026-03-10. This run's per-underlying output is kept in `bt-data/phase4/out-2026-10-11-asof/` (and 2026-10-10's in `out-2026-10-10/`), so the re-run may overwrite `out/`. **Confirmation re-run** once the fetch completes (0 calls):
`PHASE4_FROM=2026-03-10 PHASE4_TAG=2026-10-11-confirm node bt-phase4-run.js run --jobs 4 --force` then `report` with the
same env (no `PHASE4_CACHE_ASOF`).

Tests: `test/phase4-sim.test.js` 49 / 49, `test/ema-scanner.test.js` 79 / 79, `test/perf-budget.test.js` ratchet
unchanged (63 / 110 / 355), `test/data-path-overrides.test.js` 28 / 28, `test/repo-integrity.test.js` 7 / 7.
