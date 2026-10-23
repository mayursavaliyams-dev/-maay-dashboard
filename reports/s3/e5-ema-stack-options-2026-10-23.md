# E5 — EMA stack + pullback, OPTIONS part, run 2026-10-23 18:5x

**Status: T222 E5 OPTIONS part run under APPROVALS A26 safe default (A21/A24 open 11+ days, safe default =
run the ready part now; the E5 UNDERLYING part already ran 2026-10-22 under the same default, commit 6a9f37d3).
0 Dhan calls — the sim reads local files only (ro1 T162 real premiums + the E5 underlying trades.csv).
The e5opt rollingoption MONTH fetch (3,110 files, all stored 10-23 by the A26 data-prep path) was completed
overnight but the sim uses ro1 off 0 (the rolling ATM) for the option leg, as frozen in §4 of the spec;
the e5opt set is the code-1/code-2 nearest-monthly record, kept as a data artifact.**

## Rules (STRATEGY-S3-E5.md v1 §4/§5/§6, frozen 2026-10-14 00:30; strategySha1 in result.json)

Option leg: the E5 underlying trade's entry minute, on the 4 index instruments (SENSEX out of the decision
groups, §1). LONG = the CE option, SHORT = the PE option, the rolling ATM strike at the entry minute (ro1
off 0 = the rollingoption ATM series, re-centred every minute). Fill = 1-min open + 1 % slippage. Exits:
SL −30 % (the full remainder at the 0.7 × fill level, gaps at the open), 50 % booked at +40 %, the REST
exits at the close of the first later 1-min bar that closes through the underlying EMA21 against the
position (the §4 trail, "the trail applies after the partial only"; a trail minute without a premium print
waits for the next print; no trail close by 15:15 → the rest squares off at 15:15). ₹25,000 premium per
trade, charges.js on premium turnover + 1 % slippage per side (the options.js cost model, frozen rule).

Stock-group E5 trades: no option part (§4: the option sim is the index instruments; Dhan has no rolling
stock-option series) → counted unmeasured, never guessed. SENSEX (descriptive-only) → unmeasured by the
same rule.

## Window (a measurement names its window)

| Item | Value |
|---|---|
| Underlying trades file | `data-s3/out/e5-2026-10-22/trades.csv` (the T220 UNDERLYING run, 6a9f37d3) |
| Premiums | ro1 T162 set (4,718 files, ~99 % real, NIFTY 2020-07 → 2026-10-14, BANKNIFTY/FINNIFTY 2021-08 →, MIDCPNIFTY 2022-02 →) |
| E5 underlying window | index 2017-04/2021-08/2021-08/2022-01 → 2026-10-21; the option sim covers the months WITH premiums only |
| Pre-horizon unmeasured | NIFTY CE 2017 (985) / 2018 (1,210), NIFTY PE 2018 (172) / 2019 (219), NIFTY CE 2019 (942) = 3,528 trades, no Dhan offer before the measured series start — counted, never filled |
| 1,000 random sims / group, seed 20261014 | random day = a random other session of the same (sym, type, year) with a premium at the entry minute, the same exits WITHOUT the EMA21 trail (stated: no underlying indicator on a random day; the rest squares off at 15:15) |

## Result (PF after costs on ₹25,000 premium per trade, net of 1 % slippage per side + charges.js)

All 8 variants, index group, decision rows:

| Variant | n (measured) | PF after costs | Random pctl | Years positive (WF OOS) | DSR | Decision |
|---|---|---|---|---|---|---|
| E5-3m-15-21-ema9 | 3,135 | 0.245 | 100 | 0 | ≈ 0 | NOT PROMISING |
| E5-3m-15-21-prevHigh | 2,855 | 0.254 | 100 | 0 | ≈ 0 | NOT PROMISING |
| E5-3m-9-15-ema9 | 3,662 | 0.251 | 100 | 0 | ≈ 0 | NOT PROMISING |
| E5-3m-9-15-prevHigh | 3,160 | 0.245 | 100 | 0 | ≈ 0 | NOT PROMISING |
| E5-5m-15-21-ema9 | 2,319 | 0.239 | 100 | 0 | ≈ 0 | NOT PROMISING |
| E5-5m-15-21-prevHigh | 2,040 | 0.251 | 100 | 0 | ≈ 0 | NOT PROMISING |
| E5-5m-9-15-ema9 | 2,925 | 0.236 | 100 | 0 | ≈ 0 | NOT PROMISING |
| E5-5m-9-15-prevHigh | 2,349 | 0.246 | 100 | 0 | ≈ 0 | NOT PROMISING |

Walk-forward OOS PF (test years 2021–2026, 3-year train, §6): 2021 0.369, 2022 0.271, 2023 0.322, 2024
0.137, 2025 0.143, 2026 0.114 — **0 of 6 test years positive**, PBO 1.0 (every walk-forward pick ranks in
the bottom half of that year's OOS variants, i.e. the train-year selector is not usable). The random
baseline PF (no trail, 15:15 square-off) = 0.139 — the option PF (0.24) sits ABOVE the random PF, i.e. the
E5 signal adds value over a random ATM entry, but both are deeply below the 1.3 PROMISING threshold. The
option leg cannot rescue the underlying's edge: the underlying PF was 0.78–0.83 (index), and the option
costs (premium turnover charges + 1 % slippage per side + the −30 % SL) eat the rest.

## ટૂંકમાં (plain words)

- E5 OPTIONS: 8 variants × index = 8 decision rows, **બધા NOT PROMISING**. PF 0.24–0.25 after costs, random
  baseline PF 0.14 (random ATM entry પણ જુદું પેલું નફો નિવેદાય, પણ E5 ને 0.24 છે = random કરતાં સારું,
  હોઈએ તેમ PROMISING 1.3 નથી પહોંચતું).
- Walk-forward 2021–26: 0/6 વરસ positive, PBO 1.0 → વાર્ષિક selector પણ નફો નથી આપતું.
- E5 UNDERLYING (10-22, 6a9f37d3) + E5 OPTIONS (10-23, આ run) બંને = **E5 whole-study NO EDGE, CLOSED**.
  T254 E7 stays WAITING-OWNER on E6 (the owner's One-Side EARLY definition); T222 → DONE, T220 → the
  option part is now closed on this run.
- No new Dhan calls needed for E5: the ro1 T162 set + the e5opt 3,110-file fetch (all stored) are both
  on disk; the sim reads ro1 off 0 only (frozen §4: ATM CE/PE at the entry minute).

## Files

- Result + per-year + trades + equity: `data-s3/out/e5opt-2026-10-23-final/` (result.json, equity.csv,
  trades-options.csv; the e5opt-2026-10-23 dir is the earlier first-run, same numbers, both kept)
- Trials ledger: the global ledger stands at **1,118** (reports/s3/TRIALS.md "Total trials: 1118" =
  data-s3/trials.json Σrows = result.json gaps.globalTrials; cross-checked 2026-10-23 19:4x, S3 loop).
  This study added the e5opt rows (16 × 2 ledger entries: the 19:01 tagged run and the 20:17 run); the
  "1,102" figure in this report was the ledger state at the time of writing and is superseded by 1,118
  (1,102 + 16 = the 20:17 entry; no other S3 study has since run — measured, not a trial)
- 0 Dhan calls by this run; the e5opt fetch (T269) was the A26 data-prep path, now complete (3,110/3,110
  files stored, all verified present vs the plan's fileOf naming)
