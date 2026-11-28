# Integration guide (main chat — backend part)

The kit is pure functions + one class. the live bot uses it; the backtest imports the SAME code
read-only for backtests, so live and backtest numbers match by construction.

## 1. Install
1. Copy the folder to `vendor/oneside-kit/` (do not edit files inside; changes = new kit version).
2. Run `node --test vendor/oneside-kit/test/kit.test.js` → must show 20/20 pass.
3. `const K = require('./vendor/oneside-kit');` — check `K.VERSION`.

## 2. Pre-market (09:00, once per day, per F&O stock)
```js
const prior = loadPriorSessions(symbol, 20);          // array of 1-min bar arrays, oldest first
const ctx = {
  atr: K.atrWilder(loadPriorDaily(symbol, 15)),       // prior days only
  sigma: K.noiseSigma(prior, 14),
  priorSessions: prior,
  sectorShare: null,                                  // filled live from sector counts
};
const sm = new K.ContinuousState(symbol);
```
If `atr` or `sigma` is null (new listing, missing history) the symbol shows DATA_GAP all day.

## 3. On every closed 1-min bar
- A minute with no trades = `v: 0` (valid). `v: null` means missing data → that stock is DATA_GAP for the day.
```js
const f = K.computeFeatures(todayBars, ctx);          // todayBars = closed bars since 09:15
const r = sm.step(f, K.istHHMM(f.t));                 // { state, score, components, event }
if (r.event) { appendJsonl(`data/continuous/${date}.jsonl`, r.event); emitAlert(r.event); }
```
- Alerts: CONT_STARTING / CONT_RUNNING / CONT_TIRING / CONT_ENDED, P4, INFO_ONLY, cooldown 15 min/symbol.
- Sector alert when ≥ 5 stocks of one sector are RUNNING the same side.
- Performance: computeFeatures is O(n) per call; for ~200 stocks × 375 bars it is fast enough,
  but cache `bars3` and VWAP incrementally if the board recompute exceeds 1 s.

## 4. Options
- Trade-side contract: `K.atmStrike(spot, strikes)`; name via `K.contractName(...)`.
- `K.multipleFromLow(optBars)` for "X from day low".
- `K.optionsConfirm(optBars, priorOptSessions)` → used by C3.

## 5. Combos (signals logged INFO_ONLY; side stays WAIT until S3 says PROMISING)
- 09:20: `K.inPlayTop(universe, 20)` → C1 watch list; then `K.c1Signal(todayBars, niftyFirstDir)` each bar.
- C3: `K.c3Signal({ state: r.state, dir: f.dir, relVolume: f.relVolume, optConfirm, t: f.t })`.
- Log every signal to `data/combos/<date>.jsonl` with kit version → S3 compares with backtest.

## 6. Verifier (separate code path)
```js
const v = K.verifier.verifyRow(row, raw);              // raw from the data store, not from the producer
row.verified = v.verified; row.checks = v.checks;
```
UNVERIFIED rows never show CALL/PUT. `K.verifier.panelStats(results)` feeds /api/edge/verify/stats.

## 7. Strategy Board label
`K.stats.strategyLabel({ n20, pf20, randomPct, s3Status })` → WORKING / HOT-UNPROVEN / COLD / OFF.
No manual override.

## 8. Tests the main chat must add on the bot side
- Replay one recorded day: incremental (live path) events == batch replay events (exact).
- Board recompute ≤ 1 s for the full universe.
- API shape matches docs/API.yaml; nulls stay null.
