# PLAN-B — what to do now that no BUY family passed Phase 4

Written 2026-10-10 by S1 (backend session) under the owner's 10-hour work order, step 2.
**No code is written for any option in this file.** The owner picks one (or none) first.

## ગુજરાતી સાર (ટૂંકમાં)

- Phase 4 માં **એક પણ BUY family પાસ નથી** (સૌથી સારો PF 0.81, જરૂર 1.3). એટલે Phase 5 શરૂ નથી કર્યો.
- નીચે 3 પ્રમાણિક રસ્તા છે: **A = ફક્ત index**, **B = ઓછા stock**, **C = લાંબો timeframe**.
- દરેક રસ્તામાં: પહેલેથી શું માપેલું છે, શું ફરીથી ચકાસવું પડે, અને પાસ થવાની શક્યતા કેટલી છે (મારો અંદાજ, માપ નહીં).
- <u>મારી ભલામણ: A પહેલાં, કારણ કે ડેટા disk પર છે અને 0 Dhan call લાગે છે. પણ સાચું કહું તો પાસ થવાની શક્યતા ઓછી છે.</u>

## 1. Where we stand (Verified, reports/phase-4-2026-10-10.md, docs/218)

Out-of-sample 2026-04-10 → 2026-10-09, real Dhan rollingoption premiums, costs charges.js + spread + 2 ticks, ₹25,000 per trade.

| Family | n | PF | Luck B0 PF | Verdict |
|---|---|---|---|---|
| F1 EMA 9/21 + IV + OI, score ≥ 8 | 0 | — | — | no signal reached score 8 (max 9/10 seen 6 times) |
| F2 2X candidate | 34,585 | 0.55 | 0.52 | INFO ONLY |
| F3 5X candidate | 6,605 | 0.37 | 0.31 | INFO ONLY |
| F4 mismatch types 1-9 | 0-626 each | 0.35-0.81 | 0.36-0.63 | INFO ONLY |
| F5 writers covering | 3,982 | 0.44 | 0.44 | INFO ONLY (= luck) |
| F6 High-Low zones | — | — | — | being built tonight (step 5) |
| F7 25X lottery | 1,645 | 0.08 | 0.11 | MEASURE ONLY |

The pass gate is PF ≥ 1.3, n ≥ 30, better than B0, and ≥ 30 underlying-days. Nothing comes close.

Earlier independent evidence points the same way:
- NIFTY intraday directional over 1,200 trades: PF 0.94.
- Greek-based buy search, 4,608 index trials over 12 years and 5,168 stock trials: no buy survived out-of-sample.
- BTST failed the 10-year holdout.

## 2. Option A — index only (NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY, SENSEX)

**Why it might work:** index options are the most liquid, and spread and slippage eat most stock results. In the existing out-of-sample rows, index is always the better half:

| Family | Index n | Index PF | Stock n | Stock PF |
|---|---|---|---|---|
| F2 2X candidate | 4,283 | 0.84 | 30,302 | 0.52 |
| F4 mismatch type 9 | 23 | 0.92 | 20 | 0.70 |

**Why it probably won't:** better is not passing. 0.84 is still a loser after costs. The 12-year index Greek search and the 1,200-trade NIFTY study already failed on the same ground.

**What a test would be:**
- Re-cut the existing Phase 4 result JSON to index rows only.
- Pre-register before looking: the same thresholds, the same exits, and no new filters.
- Cost: **0 Dhan calls, about 30 minutes.**
- Gate: unchanged (PF ≥ 1.3, n ≥ 30, beats B0).
- Count the extra trials in the deflated Sharpe: 7 families × 1 cut.

**Chance of passing (Opinion):** low, under 10%.

## 3. Option B — fewer stocks (a liquid core)

**Why it might work:** many stock trades sit on strikes with wide spreads. A small, liquid core (for example the 20-30 stocks with the tightest ATM spread and the highest option volume) removes most of that cost drag.

**The trap:** picking the stocks that did best in the test window is selection bias. It would "pass" for the wrong reason. The list must be chosen **only by liquidity measured in the TRAIN window** (spread, volume, OI), frozen in writing before any result is seen.

**What a test would be:**
- Take the liquidity rank from train-window candles, which are already in bt-data/phase4/ once Sunday's train-month fetch completes. Top N = 25, fixed in advance.
- Re-cut the out-of-sample rows to those 25.
- Cost: **0-2,000 Dhan calls** (only if a train month is missing), about 1 hour.
- Gate: unchanged. Note that stock-level n gets small (the top-10 tables already show no stock with n ≥ 30 for F4.9).

**Chance of passing (Opinion):** low, around 10%. Stock F2 is 0.52 overall; removing the worst spreads helps the cost line, not the direction call.

## 4. Option C — longer timeframe (15-min / 1-hour signals, hold 1-3 days)

**Why it might work:** 5-minute signals pay the spread on every small move. Fewer, larger moves on 15-min or 1-hour closes spread the fixed cost over a bigger move.

**Why it is the hardest for a buyer:** holding overnight costs theta every day. The measured evidence is against it:
- BTST failed the 10-year holdout.
- Pre-move detection found big moves are 4.4× more likely the evening before, but straddles still lost.
- The one bright cell, F4.9 with 2-3 days to expiry at PF 5.08, has **n = 7**. That is noise, not a lead.

**What a test would be:**
- Rebuild the families on 15-min and 1-hour FINAL candles, with the no-repaint rules.
- Pre-register ONE timeframe and ONE holding rule, then run the same walk-forward 6/2 × 3.
- Cost: **new simulation code (not allowed until approved) plus 5,000-15,000 Dhan calls** for multi-day premium paths. About one working day.

**Chance of passing (Opinion):** lowest, under 5%. It fights theta directly.

## 5. What I would NOT do

- Lower the PF gate, or raise the score threshold until something passes. Both are tuning on test data.
- Treat a sub-group with n < 30 (for example "09:30-11:00, PF 1.41, n 31") as a finding. The more slices we cut, the more of these appear by chance.
- Start paper trading a family that failed "to see". Paper results are a much smaller sample than the backtest that already said no.

## 6. Honest context the owner already knows

- The only edge the repo has measured is **selling**. Naked short strangles pass the deflated-Sharpe gate over 1,229 expiries.
- Defined-risk condors on contracts tradable today reach PF 1.06, which does not pass.
- The owner's Phase 5 decision is **WAIT**. This file does not change that.
- PROPOSAL-SELL.md is waiting for approval and no code has been written for it.

## 7. Decision needed from the owner

| Choice | Cost | Code | Chance (Opinion) |
|---|---|---|---|
| A — index only | 0 calls, ~30 min | none (re-cut of existing results) | < 10% |
| B — liquid 25 stocks, chosen by train-window liquidity | 0-2,000 calls, ~1 h | small re-cut script | ~10% |
| C — 15-min/1-h, hold 1-3 days | 5,000-15,000 calls, ~1 day | new simulator | < 5% |
| None — keep all BUY families INFO ONLY | 0 | 0 | — |

**Recommendation:** run A (free, fast). If A fails, keep BUY families INFO ONLY and put the effort into the alerts and data quality that the owner uses every day.
