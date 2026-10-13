# PLAN-B — what to do now that no BUY family passed Phase 4

Written 2026-10-10 by S1 (backend session) under the owner's 10-hour work order, step 2.
**Refreshed 2026-10-11** with the numbers of the ±3 re-run (owner's 4-hour work order, STEP 2; reports/phase-4-2026-10-11.md).
The 2026-10-10 version is kept at `backups/phase-4_2026-10-11/PLAN-B.md`.
**Confirmed 2026-10-11 16:10 IST on the complete train cache (213 / 213 stocks, config sha256 `335c500f…6e57053` unchanged): 0 families pass** — every trade identical to the 14:25 run; only F1's IV gate counts moved and F1 still has 0 signals (`bt-data/phase4/result-2026-10-11-confirm.json`, reports/phase-4-2026-10-11.md "ખાતરી run").
**No code is written for any option in this file.** The owner picks one (or none) first.

## ગુજરાતી સાર (ટૂંકમાં)

- 2026-10-11 ના ફરી run (config ±3, hash `335c500f…`) માં પણ **એક પણ BUY family પાસ નથી** (સૌથી સારો PF 0.81, જરૂર 1.3). Phase 5 શરૂ નથી કર્યો.
- નવું: F2 / F3 ની **side સિક્કા કરતાં સાચે સારી છે** (luck bootstrap માં 100મો percentile) — પણ ખર્ચ + SL પછી PF 0.55 / 0.35. એટલે મુશ્કેલી "દિશા" કરતાં વધારે **ખરીદીનો ખર્ચ અને SL** છે.
- નવું: TRENT / VEDL / LICI ના 141 session માં spot અને strike જુદા સ્કેલ પર (ડેટા ભૂલ) — નિર્ણય પર અસર નથી, પણ કોઈ પણ રસ્તો ચલાવતાં પહેલાં એ session બાકાત કરવા.
- નીચે 3 પ્રમાણિક રસ્તા છે: **A = ફક્ત index**, **B = ઓછા stock**, **C = લાંબો timeframe**.
- <u>મારી ભલામણ: A પહેલાં (0 Dhan call, ડેટા disk પર). સાચું કહું તો પાસ થવાની શક્યતા ઓછી છે.</u>

## 1. Where we stand (Verified, reports/phase-4-2026-10-11.md, docs/218 §8)

Out-of-sample 2026-04-10 → 2026-10-09, real Dhan rollingoption premiums, costs charges.js + spread + 2 ticks, ₹25,000 per trade.
Config `config/option-system.json` sha256 `335c500f822cc9905607e5e938f4dfe80a3104f19e06ef61586ddaa946e57053`, `universe.stock_strikes_each_side` = 3.

| Family | n | PF | Luck B0 PF | Percentile of PF among random-side portfolios | Verdict | vs 2026-10-10 |
|---|---|---|---|---|---|---|
| F1 EMA 9/21 + IV + OI, score ≥ 8 | 0 | — | — | — | INFO ONLY (no signal) | same |
| F2 2X candidate | 34,585 | 0.55 | 0.52 | 100.0 | INFO ONLY | same (6 trades swapped by the band) |
| F3 5X candidate | 6,369 | 0.35 | 0.30 | 100.0 | INFO ONLY | was 6,605 / 0.37 |
| F4 mismatch types 1-9 | 0-626 each | 0.35-0.81 | 0.36-0.63 | 11-99 | INFO ONLY | same |
| F5 writers covering | 3,982 | 0.44 | 0.44 | 50.8 | INFO ONLY (= luck) | same |
| F6 High-Low zones (gated) | 0 | — | — | — | INFO ONLY (built 2026-10-10, docs/222) | same |
| F6 High-Low ungated (context) | 720 | 0.58 | 0.57 | 44.3 | context only | same |
| F7 25X lottery | 1,554 | 0.07 | 0.10 | 0.0 | MEASURE ONLY | was 1,645 / 0.08 |

The pass gate is PF ≥ 1.3, n ≥ 30, better than B0 (PF and ₹/trade), and ≥ 30 underlying-days. Nothing comes close.
Bonferroni over the 14 decision families: "beats luck" needs the 99.64th percentile — only F2 and F3 reach it, and both lose money.

What the ±3 re-run changed (Measured): 59,148 trades identical to the rupee. The band removed 673 trades and added 8.
Every removed F3 (521) and F7 (129) trade sits on a TRENT / VEDL / LICI session whose spot is on a different price scale
than its strikes (a corporate-action-adjusted spot against as-traded strikes; 141 sessions,
`bt-data/phase4/spot-strike-check-2026-10-11.json`). On clean data the band changed only F2 (22 out, 8 in).

Earlier independent evidence points the same way:
- NIFTY intraday directional over 1,200 trades: PF 0.94.
- Greek-based buy search, 4,608 index trials over 12 years and 5,168 stock trials: no buy survived out-of-sample.
- BTST failed the 10-year holdout.

## 2. Option A — index only (NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY, SENSEX)

**Why it might work:** index options are the most liquid, and spread and slippage eat most stock results. In the out-of-sample rows (unchanged on 2026-10-11), index is always the better half:

| Family | Index n | Index PF | Stock n | Stock PF |
|---|---|---|---|---|
| F2 2X candidate | 4,283 | 0.84 | 30,302 | 0.52 |
| F5 writers covering | 352 | 0.94 | 3,630 | 0.40 |
| F4 mismatch type 9 | 23 | 0.92 | 20 | 0.70 |

**Why it probably won't:** better is not passing. 0.84 and 0.94 are still losers after costs. The 12-year index Greek search and the 1,200-trade NIFTY study already failed on the same ground.

**What a test would be:**
- Re-cut the existing Phase 4 result (`bt-data/phase4/out/`, run of 2026-10-11) to index rows only.
- Pre-register before looking: the same thresholds, the same exits, and no new filters.
- Cost: **0 Dhan calls, about 30 minutes.**
- Gate: unchanged (PF ≥ 1.3, n ≥ 30, beats B0, ≥ 30 underlying-days) plus the B0-percentile line with the Bonferroni count raised by the extra cut.

**Chance of passing (Opinion):** low, under 10%.

**Result (Measured, 2026-10-13 12:04 IST, T20, 0 Dhan calls):** `node tools/plan-b-a-index.js` on the confirm run
(`bt-data/phase4/out-2026-10-11-confirm`, 5 indices) → **0 of 14 families pass**. F2 n 4,283 PF 0.84 (B0 0.79, 97.2nd pct,
fold 3 alone 1.04), F3 n 482 PF 0.82 (B0 0.69, 98.1st pct), F5 n 352 PF 0.94 (= luck, 61.6th pct), every F4 type n ≤ 27
(below 30), F1 / F7 n 0. The side beats a coin for F2 / F3 but not the 99.93rd-pct Bonferroni line (70 trials), and both
lose money after costs. All stay INFO ONLY. Report: `reports/plan-b-a-index-2026-10-13.md`; result `bt-data/phase4/plan-b-a/result-index.json`.

## 3. Option B — fewer stocks (a liquid core)

**Why it might work:** many stock trades sit on strikes with wide spreads. A small, liquid core (for example the 20-30 stocks with the tightest ATM spread and the highest option volume) removes most of that cost drag. The 2026-10-11 percentile says the F2 / F3 side call is better than a coin; what kills it is cost and the stop.

**The trap:** picking the stocks that did best in the test window is selection bias. It would "pass" for the wrong reason. The list must be chosen **only by liquidity measured in the TRAIN window** (spread, volume, OI), frozen in writing before any result is seen.

**What a test would be:**
- Take the liquidity rank from train-window candles. At 14:07 IST on 2026-10-11 the cache held the train months complete for 152 of 213 stocks, partial for 61 (`node tools/phase4-train-coverage.js`); the fetch is due to finish around 16:30 IST. Top N = 25, fixed in advance.
- Leave out the 141 spot/strike-mismatched sessions (TRENT, VEDL, LICI) before ranking — a data rule, not a result rule.
- Re-cut the out-of-sample rows to those 25.
- Cost: **0 Dhan calls once the fetch is done**, about 1 hour.
- Gate: unchanged. Note that stock-level n gets small.

**Chance of passing (Opinion):** low, around 10%. Stock F2 is 0.52 overall; removing the worst spreads helps the cost line, not the stop.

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
- Read the F2 / F3 100th percentile as an edge. It says the side is better than a coin; the money result is still PF 0.55 / 0.35.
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
| B — liquid 25 stocks, chosen by train-window liquidity | 0 calls after the fetch, ~1 h | small re-cut script | ~10% |
| C — 15-min/1-h, hold 1-3 days | 5,000-15,000 calls, ~1 day | new simulator | < 5% |
| None — keep all BUY families INFO ONLY | 0 | 0 | — |

**Recommendation:** run A (free, fast). If A fails, keep BUY families INFO ONLY and put the effort into the alerts and data quality that the owner uses every day — starting with the TRENT / VEDL / LICI spot-scale defect, which also touches the live board if its spot source is adjusted.
