# 255 — Running Strikes (runScore) + hypothesis H5

Status: built 2026-10-13 by S1 (owner order; T183 step 2 on top of step 1 fd70cbf4). **INFO_ONLY** score. Contracts reaching runScore ≥ 7 are logged **LOG-ONLY** as H5.

Files:

| File | Role |
|---|---|
| `running-strikes.js` | Pure scorer |
| `running-strikes.mount.js` | Live minute job, H5 and API |
| `config/option-system.json` "running" + `option-config.js` SCHEMA | The 18 numbers |
| `tools/running-strikes-replay.js` | Replay of a saved session |
| `test/running-strikes-t183.test.js` | Pure scorer, 20 checks |
| `test/running-strikes-live.test.js` | A whole simulated session, 21 checks |

## 1. What it scores

**Which contracts:** every option contract the Dhan WebSocket router (`ema-scanner/ws-bars.js`) carries. That is the stock ladder ATM ±3 (ema-cross) and NIFTY / BANKNIFTY / SENSEX ATM ±10.

**When:** on **closed 3-min candles**, built from FINAL 1-min bars.
- Those bars are built from WebSocket trades. A minute is sealed at its end + close grace, and a late trade is LATE_TICK only.
- The candles are aligned to 09:15. The first is evaluated at 09:18, the last at 15:30: 125 a day.

### Inputs

| Part | Measure | Source |
|---|---|---|
| Continuity | every minute of the last 30 min traded (no NO_TRADE / uncovered minute) | FINAL 1-min bars |
| Trend | R² + slope of the premium over 30 and 60 min; higher lows (down: lower highs) and % green (down: % red) of the 3-min candles in the last 60 min; EMA 9 vs EMA 21 on the 3-min closes; premium vs session VWAP | bars; VWAP = the exchange's atp from the feed, else computed from the bars (`vwapSource`) |
| Flow | premium change and OI change over 30 min: ↑↑ BUYING, ↑↓ SHORT_COVERING, ↓↑ WRITING, ↓↓ LONG_UNWINDING; last candle volume ÷ the 20 candles before | the feed's OI, snapshotted at every minute close |
| Liquidity | spread % = (ask − bid) / mid, **≤ 2.5 % required** | best bid / ask from the feed (FULL mode), snapshot within 2 min of the close |

### Score

Points out of 10:

| Part | Points |
|---|---|
| continuity | 1 |
| R² 30 min | 1.5 |
| R² 60 min | 1 |
| higher lows | 1 |
| green candles | 1 |
| EMA | 1 |
| VWAP | 1 |
| flow | 1 |
| volume | 1 |
| ≥ 1.5× from the day low | 0.5 |

The R² and percentage thresholds come from config; the line-by-line rule is in `build().rule`.

- **Formula:** `runScore = direction × round(points)`, where direction is the sign of the 30-min slope. A run is at least 1; flat is 0.
- **Caps:**
  - not continuous → at most 4;
  - spread above 2.5 % **or unknown** → at most 6.
- So a score of 7 or more always means continuous AND liquid.

### Outputs

- `runScore`
- `runningSinceMinutes` (since the day low; down: since the day high)
- `multipleFromDayLow`
- `contractName` (docs/252)
- every input and the points that made the score

Step-1 field names are kept for S2 T182: `runningSinceMin`, `xFromDayLow`, `volX`, `spreadPct`, `flags`.

## 2. No repaint

1. **Windows anchored to the minute:** every window is anchored to the last minute boundary, never to the clock. The same bars give the same answer at 10:45:00 or 10:45:40. The test caught the clock-anchored version; it is fixed.
2. **Frozen slots:** a slot's answer is frozen when its candle closes. Later minutes never change it. In the test, 125 slots compared at the end of the day were unchanged.
3. **Replay equals live:** every slot recomputed from the FULL day's bars, with now = the slot end, equals the live answer (test, 125 of 125).

## 3. H5 (LOG-ONLY hypothesis)

**When it logs:** a contract reaching runScore ≥ 7 (`running.h5_log_score`) is logged once a day.
- **Entry** = that candle's close.
- **Control:** one random contract scored below the line at the same slot, picked by a hash of slot + key so it is reproducible. It gets the same rule.

**Outcome**, from FINAL 1-min closes:

| Outcome | Condition |
|---|---|
| TARGET | a close ≥ 2× entry |
| STOP | a close ≤ −30 % |
| EOD | still open at 15:30; counted as a miss |

**Storage:** `data/running-strikes/h5.jsonl`, with open and close rows. After a restart, today's open events are tracked again (`resumed`). Minutes while the bot was down are not seen.

**Verdict:** PENDING until 30 resolved events. After that:
- **PASS** needs the events' Wilson 95 % lower bound above the controls' rate, with at least 10 resolved controls;
- otherwise **FAIL**.

## 4. API (live after S1's restart)

- `GET /api/running-strikes?minScore=1&type=stock|index&dir=up|down`
  - Returns the latest closed slot. `minScore` filters on |runScore|; with `dir`, it filters by sign.
  - The answer carries: `info: 'INFO_ONLY'`, `rule`, `slot`, `tf`, `bars: 'ws-trades'`, `universe` {contracts, withBars, scored, skipped, skippedWhy}, `rows`, and the `h5` summary.
  - With no slot yet, it returns 200 with no rows and a `why`.
- `GET /api/running-strikes/h5`: the events and the verdict.
- `GET /api/running-strikes/slots`: today's frozen slots, counts only.
- `GET /api/running-strikes/status`: timer, last run, errors.

## 5. Measured on real data (replay of 2026-10-13, `tools/running-strikes-replay.js`)

**Scale and cost:** 2,849 contracts × 125 slots took 6.2 s in total, about 50 ms per slot. The live minute job also reads each newly closed minute once per contract.

**Limits of the replay:** the saved file has no OI, atp or bid/ask. So the replay has no flow, a computed VWAP, and every score capped at 6.

**Before the caps, 882 of 2,849 contracts (31 %) reach ≥ 7 points at some time of the day.** The trend part alone is generous. In live, the 2.5 % spread and the 30-minute continuity rules decide how many reach 7. H5 then tells whether 7 means anything. Nothing here is an edge claim.
