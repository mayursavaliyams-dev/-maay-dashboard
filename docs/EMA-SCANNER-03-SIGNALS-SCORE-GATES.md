# EMA 9/21 CE/PE scanner — Step 3: signals, score, gates

Status: **code and offline tests are done. It has not been run on real Dhan data yet.** The owner runs `tools/ema-scanner-verify.js --signals` for a past day.
Date: 2026-09-26. Nothing was committed or pushed. No existing file was changed.

## 1. What was added

| File | Change |
|---|---|
| `ema-scanner/signals.js` | **new.** Contains `crossAt`, `scoreSetup`, `evaluate`, `trendContext`, `dailyContext` and `SignalEngine`. |
| `config/ema-scanner.json` | new sections: `signals`, `score`, `gates`, `context`. |
| `ema-scanner/config.js` | schema extended. It refuses a score weight for a component the code does not know, and it requires firstSignal < lastSignal < squareOff. |
| `tools/ema-scanner-verify.js` | new `--signals` flag: replays a past day bar by bar and prints every cross with its state. |
| `test/ema-scanner-signals.test.js` | **new**: 59 assertions, markers unit / integration / regression / performance / memory-leak / failure / rollback. |

## 2. What a signal is

- A **cross** happens at a **closed** bar i when EMA9 goes from <= EMA21 (bar i−1) to > EMA21 (bar i), or the mirror.
  - Both values must exist.
  - The gap on bar i must be at least `crossMinGapAtr` × ATR14. Two lines that only touch do not count.
- Nothing reads bar i+1. The integration test replays 10 synthetic days bar by bar:
  - All 27 crosses in the full series were reported exactly once each.
  - None changed afterwards.
- 15-min trend uses only 15-min bars that had **closed** when the signal bar closed.
- Daily EMA50 uses sessions **before** the signal day. Both rules are tested.

## 3. Output — EngineVerdict, no BUY/SELL

- **The verdict** follows `engine-verdict.js`.
  - `score` is signed, from −1 to +1. The sign gives the direction and the size is the share of checklist points earned.
  - `reliability: null` → `weightOf() = 0`: **veto-only until the paper book measures it.**
  - Blocked → `status: 'abstain'`, `score: null`, `abstainReason: "BLOCKED:<gates>"`.
  - The verdict has no `side` / `signal` / `action` key and no BUY/SELL verb (tested).
- **The card**, for the page, carries:
  - `leg` (CE for an UP cross, PE for DOWN)
  - `state`: ELIGIBLE / WATCH / BLOCKED
  - every score component and every gate, each with pass / fail / unknown
  - `beside`: news score, futures OI and ORB. These are shown next to the score and never counted in it.

## 4. Score (weights in config, total 100)

| Component | Weight | CE rule (PE is the mirror) |
|---|---|---|
| trend15 | 20 | 15-min EMA9 > EMA21 and close > EMA50 |
| dailyTrend | 10 | price > daily EMA50 (up to yesterday) |
| adx | 15 | ADX ≥ 20 and +DI > −DI |
| supertrend | 15 | Supertrend(10,3) direction up |
| vwap | 15 | close > session VWAP |
| rsi | 10 | RSI in 50–70 (PE: 30–50) |
| relVol | 10 | volume ≥ 1.5 × average of the previous 20 bars |
| chop | 5 | CHOP < 61.8 |

- **Missing data** earns nothing and is dropped from the denominator.
  - `coverage` shows how much of the weight had data, and it is gated at 70%.
  - Example: an index has no volume, so its coverage is 75% and it passes.
- **States:** ELIGIBLE needs score ≥ 60. Below that the state is WATCH: it is still reported, but it is not a pick.

## 5. Gates (any one blocks)

| Gate | Blocks when |
|---|---|
| warm | fewer than 200 closed bars |
| fresh | the bar closed more than 90 s ago |
| time | the bar closes before 09:30 or after 14:45 |
| crossGap | the lines only touched |
| whipsaw | an opposite cross happened within the last 6 bars |
| cooldown | a same-direction signal happened within the last 3 bars |
| dayCap | a 5th ELIGIBLE signal on one symbol + timeframe in a day |
| adxFloor / chopCeiling | ADX < 15 / CHOP > 61.8 (also blocks when the value is missing) |
| foBan | the stock is in the F&O ban list — **the list being unknown also blocks** (ADR-003) |
| eventDay | results or board meeting today — **unknown also blocks** |
| coverage | less than 70% of the score weight had data |

Indices: foBan and eventDay are **n/a**, not unknown.

## 6. Honest notes

1. **The original prompt text for Step 3 was not available in this session**, because the conversation was compacted. The numbers above are my defaults, chosen from the repo's precedent: ORB's 1.5× volume, 09:15–09:18 range and 15:15 square-off. **All of them are in config.** If the prompt said something different, give me the numbers and it's a JSON change.
2. The score is a checklist count, **not a probability**. No edge is measured: directional option buying has PF 0.94 (MASTER_PROMPT §2). The verdict states this in `limitations` and `assumptions`.
3. Futures OI is shown beside the score as "UNVERIFIED unit" until F4 is measured (`context.futOiUnitVerified: false`).
4. In a past-day replay (`--signals`), the ban list and calendar are unknown. The tool runs those two gates in `warn` mode and says so. The live engine blocks on unknown.

## 7. Tests (cloud workspace, Node 22)

```
node test/ema-scanner-signals.test.js  → 59 passed
node test/ema-scanner.test.js          → 79 passed (80 with --expose-gc)
```

The offline smoke of `--signals` used stubbed data: 12 crosses printed with states and gates. This only shows that the tool runs.

## 8. For the owner to run

```
node tools/ema-scanner-verify.js --day 2026-09-25 --symbols NIFTY,RELIANCE,HDFCBANK --signals
npm test
```

Hold the printed cross times against tv.dhan.co (EMA 9 and 21 on the same timeframe).

## 9. Proposed one-line hunk (not applied)

`test/testing-rule.test.js` GOVERNED: `'ema-scanner-signals': { suite: 'ema-scanner-signals.test.js', kind: 'new' },`
