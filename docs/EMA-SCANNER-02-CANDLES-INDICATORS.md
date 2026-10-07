# EMA 9/21 CE/PE scanner — Step 2: candles, indicators, verification

Status: **code and offline tests done. The live gates (A and B) have not been run yet.** The owner runs them with the tool below, because this session has no shell on the PC.
Date: 2026-09-26. Nothing was committed or pushed. No existing file was changed.

## 1. What was added (new files only)

| File | What it does |
|---|---|
| `config/ema-scanner.json` | Holds every Step-2 threshold: session, timeframes, candles, warmup, indicators, orb, verify and stale. |
| `ema-scanner/config.js` | Loads and validates the config. There are **no defaults**: a missing or wrong key stops the scanner, and the error names every bad key. It also rejects a timeframe that does not divide the session, and it rejects emaFast >= emaSlow. |
| `ema-scanner/candles.js` | Turns 1-min bars into 3/5/15-min bars anchored to 09:15. A bar's `t` is the slot start. Also has `closedBars()` (the only door to signals), `orb()`, `warmupPlan()` and the live `CandleBuilder` (hybrid: REST 1-min is authoritative, ticks fill the forming minute). |
| `ema-scanner/indicators.js` | EMA 9/21/50 (seed `sma` or `first`), Wilder RSI, ATR, DMI/ADX, Supertrend(10,3), CHOP, session VWAP (hlc3) and relVol. Uses Pine definitions and returns series, with null during warmup. |
| `ema-scanner/verify.js` | Pure gate functions: `compareBars` (Gate A), `compareIndicators` (Gate B) and `replayCheck` (checks for look-ahead or repaint). |
| `tools/ema-scanner-verify.js` | Runs the live gates. It reads the existing Dhan token through dhan-auth and uses the paced `data` lane. It never places an order. |
| `test/ema-scanner.test.js` | 80 assertions. Markers: unit, integration, regression, performance, memory-leak, failure, rollback. |
| `test/fixtures/ema-scanner-pine-ref.json` | Reference series from a **separate** Python implementation of the Pine formulas. |

## 2. Differences from existing code

- **`candlestick-patterns.aggregate()`** has two behaviours that the scanner can't use. The test pins both.
  - It stamps a bar with the time of its **first arriving tick**: with 09:15 missing, the first 5-min bar is stamped 09:16.
  - It turns a missing volume into **0**.
  - Here, `t` is always the slot start, and a missing volume makes that bar's volume **null**.
- **`server.js _emaSeries`** seeds from the first close. This scanner defaults to the SMA seed, as TradingView does, and `indicators.emaSeed: "first"` is available if needed. After 200 bars the seed's leftover weight is about 5e-9 in EMA21 but 3e-4 in EMA50. So EMA50 can still differ by a few paise between the two seeds.
- **Memory:** 15-min warmup needs about 9 equity days. Rather than keeping 9 days of 1-min bars for 210 symbols, the `CandleBuilder` folds whole past days into their 3/5/15 bars and keeps only those (`maxBarsPerTf` = 400). A test checks that archive + live is **byte-identical** to aggregating all days at once.

## 3. Test results (in the cloud workspace, Node 22)

```
node --expose-gc test/ema-scanner.test.js   → 80 assertions passed
```

- **Against the independent Pine reference**, ATR, +DI/−DI, ADX, Supertrend line and direction (both flips), CHOP and EMA all match on all 40 bars (tolerance 1e-9).
- **Replay:** every indicator at bar i gives the same value whether it is computed from bars[0..i] or from the full series. Fed minute by minute, a 5-min bar never changed after it was returned as closed.
- **Performance:** 210 symbols × 3 TF × 10 days took about 2.8 s (bound: 30 s).
- **Memory:** after 11,250 minutes the builder still held the capped 2,250 bars. Heap grew 0.1 MB.
- **Offline smoke of the tool** used stubbed Dhan responses: Gate A PASS, exit 0. **This proves only that the tool runs. It is not evidence about real Dhan data.**
- **Not run here:** the full `npm test`. The workspace holds a partial copy of the repo, so suites that need other files fail there for that reason. Run `npm test` on the PC.

## 4. The two live gates — the owner runs these

```
node tools/ema-scanner-verify.js --day 2026-09-25
node tools/ema-scanner-verify.js --day 2026-09-25 --symbols NIFTY,RELIANCE,TCS --at 14:30 --tv tv.json
```

- It can be run on a weekend for a past session, but the Dhan token must be valid.
- **Gate A:** our 5/15-min bars (built from Dhan 1-min) vs Dhan's own 5/15-min bars. It passes when at least 99% of bars match on OHLC and have volume within 2%.
- **Gate B:** read EMA9/21, RSI, ADX and the other values off tv.dhan.co for the same bar **start** time and put them in `tv.json` (the format is in the tool header). The tolerance is 0.1%.
- **Output:** a report in `data/ema-scanner/verify-<day>.json`, plus exit code 0 (pass), 1 (fail) or 3 (not evaluated).

## 5. Found while building — needs a decision in Step 3

**Equity tail gap vs TradingView.**
- Dhan's equity intraday stops at 15:14 (measured in the dhan-history.js header). TradingView has the 15:15–15:30 bars. So for every past day our equity history lacks:
  - 1 fifteen-minute bar
  - 3 five-minute bars
  - 5 three-minute bars
- EMA9 forgets this within a few bars next morning. EMA21 and EMA50 carry a small offset.
- Gate B will **measure** the size of this. It is not guessed here.
- Proposed fix for Step 3: build the tail live from quotes and store each day's closed bars, so history is complete from then on.
- Indices are complete to 15:29 and are not affected.

**Index volume is 0.** Dhan's index series has no volume, so VWAP and relVol for NIFTY/BANKNIFTY show "—". The scanner won't estimate them. Futures volume would be the honest proxy, and that is in D8's scope.

## 6. Proposed one-line hunks (not applied — existing files)

1. `test/testing-rule.test.js` GOVERNED: `'ema-scanner': { suite: 'ema-scanner.test.js', kind: 'new' },`
2. `.gitignore`: `data/ema-scanner/` (for the verify reports, and the stored bars from Step 3).
