# S3 global trials ledger

Rule: every evaluated decision row counts, sensitivities included. Deflated Sharpe of any S3 study uses N = the total at the time of its run.

**Total trials: 1158**

| Study | Trials |
|---|---|
| ORB+EMA v1 | 48 |
| Squeeze A | 20 |
| H2 index | 13 |
| E1 earnings straddles | 2 |
| H2 stocks (T205) | 2 |
| E2 expiry-day 5X | 3 |
| D1 discovery | 972 |
| D1 confirmation | 10 |
| E5 EMA stack + pullback | 48 |
| S3-E8 oneside | 40 |

| Study | Run | Rows | Note | Logged |
|---|---|---|---|---|
| ORB+EMA v1 | interim-index-2026-10-13 underlying index | 6 | 6 variants (ORB 3/15/30 × A/B), index group | 2026-10-13 (seeded from the run folders) |
| S3-E8 oneside | e8-oneside-2026-10-24-v2 (frozen spec 6eff70a8; re-runs on the wiped-then-restored 12y data, S3_DROP_MOCK=1, 0 Dhan; STRATEGY-S3-E8 v2) | 40 | 4 ledger entries of +10 (seq 1-4: the 15:03/15:05 0-coverage runs + the 21:0x re-run + this 21:0x x2 push = one study, no double-count of NEW readings — the re-runs re-read the same frozen 10 rows; total 1,118 -> 1,158; the 21:0x loop set seq 1 = 14:58 UTC as the 0-coverage run and this re-run is seq 3/4; K3/K4 PROMISING (n 2480-2627 / 674-935, PF 1.335-1.598, test yrs 2024-26 all positive), K1/K2 n below 30 not measurable, K5 NO_EDGE; prevalence base: NIFTY 0.04 % / BANKNIFTY 0.17 % / FINNIFTY 0.10 % / MIDCPNIFTY 0.11 % / SENSEX 0.25 % one-side days | 2026-10-24 21:0x (seq 1-4 in data-s3/trials.json; seq 5 = dedup note) |
| Squeeze A | squeeze-A-2026-10-13 underlying | 4 | tf 5 / tf 3 × 5 indices / live-3 subset | 2026-10-13 (seeded from the run folders) |
| Squeeze A | squeeze-A-2026-10-13 options | 4 | same rows, ATM options 2020+ (partial premiums) | 2026-10-13 (seeded from the run folders) |
| Squeeze A | squeeze-A-2026-10-13-nomock (sensitivity) | 4 | weekend mock sessions dropped | 2026-10-13 (seeded from the run folders) |
| Squeeze A | squeeze-A-2026-10-13-session (sensitivity) | 4 | whole-session events | 2026-10-13 (seeded from the run folders) |
| H2 index | squeeze-B-2026-10-13 underlying | 2 | 0.5 % × 5 indices / live-3 | 2026-10-13 (seeded from the run folders) |
| H2 index | squeeze-B-2026-10-13 options | 2 | partial premiums (n 7) | 2026-10-13 (seeded from the run folders) |
| H2 index | squeeze-B-2026-10-13 0.25 % sensitivity | 1 | pre-registered sensitivity, not decisive | 2026-10-13 (seeded from the run folders) |
| H2 index | squeeze-B-2026-10-13-cls (sensitivity) | 2 | scheduled-run sensitivity | 2026-10-13 (seeded from the run folders) |
| H2 index | squeeze-B-2026-10-13-nomock (sensitivity) | 2 | weekend mock sessions dropped | 2026-10-13 (seeded from the run folders) |
| E1 earnings straddles | e1-2026-10-13 (whole-study rule + cheap-list rule) | 2 | STRATEGY-S3-E §E1 | 2026-10-13 23:27 IST |
| H2 stocks (T205) | h2-stocks-nomock-2026-10-13 | 2 | H2-0.5 stocks group (§E, n 45,538, NO EDGE) + 0.25 % pre-registered sensitivity | 2026-10-13 23:33 IST |
| ORB+EMA v1 | final-2026-10-14 underlying index+stocks | 12 | T190 final: 6 variants x index + stocks (index rows re-looked, counted again) | 2026-10-14 09:03 IST |
| ORB+EMA v1 | final-2026-10-14 options | 6 | T190 final: ATM index options 2020+ (stock options n 0, not counted) | 2026-10-14 09:03 IST |
| Squeeze A | squeeze-A-2026-10-14-final options | 4 | T191 options re-run on ~99 % premiums (underlying rows unchanged data) | 2026-10-14 09:07 IST |
| H2 index | squeeze-B-2026-10-14-final options + class | 4 | T192 options PF + ATM 2x-by-10:20 class metric, 2 groups each | 2026-10-14 09:07 IST |
| E2 expiry-day 5X | e2-2026-10-14 (S1 IV jump, S2 volume burst, S3 OI unwinding) | 3 | STRATEGY-S3-E §E2 | 2026-10-14 09:11 IST |
| ORB+EMA v1 | final-2026-10-14-nomock (sensitivity) | 12 | S3_DROP_MOCK=1, PF moves <= 0.004 | 2026-10-14 09:27 IST |
| ORB+EMA v1 | final-2026-10-14-adjca (sensitivity) | 12 | S3_ADJUST_CA=1, PF moves <= 0.004 | 2026-10-14 09:27 IST |
| D1 discovery | d1-discovery-2026-10-21 | 972 | every tested (feature,bucket,label) cell, BH q 0.05, window 2012-2019 | 2026-10-21 09:21 IST |
| D1 confirmation | d1-confirm-2026-10-21 | 10 | frozen confirm list, date-cluster bootstrap 1000 seed 20261015, window 2020-01-01..2026-10-14 | 2026-10-21 09:28 IST |
| E5 EMA stack + pullback | e5-2026-10-22 underlying (8 variants × index/stocks) | 16 | STRATEGY-S3-E5 §5 | 2026-10-22 16:38 IST |
| E5 EMA stack + pullback | e5opt-2026-10-23 options (8 variants × index group on the 4 index instruments; stock-group + SENSEX unmeasured by §1/§4 rule; run 19:01 and 20:17 are the SAME study re-run — one ledger row) | 16 | STRATEGY-S3-E5 §4/§5/§6, real Dhan rollingoption 1-min premiums (ro1 off 0 = the rolling ATM) | 2026-10-23 19:01 IST |
