# S3 global trials ledger

Rule: every evaluated decision row counts, sensitivities included. Deflated Sharpe of any S3 study uses N = the total at the time of its run.

**Total trials: 1251**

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
| S3-E8 oneside | 10 |
| E14 EARLY 9:15 | 7 |
| S3-E12 oneside+news | 38 |
| S3-E13 strategy matrix | 13 |
| S3-E11 trend checks | 8 |
| S3-E15 early915 relaxed | 3 |
| S3-E16 late/side/top10 | 7 |
| S3-E17 exits | 12 |
| S3-E10 earlier EMA | 7 |
| S3-E18 ORB | 1 |
| S3-E19 noise band | 2 |
| S3-E20 NIFTY momentum | 1 |
| S3-E21 initial balance | 1 |
| S3-E23 repo rules | 4 |
| S3-E24 late threshold | 4 |
| S3-E25 alert buy window | 8 |
| S3-E26 index 09:20 direction | 3 |
| S3-E27 stock 09:20 direction | 1 |
| S3-E28 news big-day picker | 3 |

| Study | Run | Rows | Note | Logged |
|---|---|---|---|---|
| ORB+EMA v1 | interim-index-2026-10-13 underlying index | 6 | 6 variants (ORB 3/15/30 × A/B), index group | 2026-10-13 (seeded from the run folders) |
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
| E5 EMA stack + pullback | e5opt-2026-10-23-final options (8 variants × index group on the 4 index instruments; stock-group + SENSEX unmeasured by §1/§4 rule) | 16 | STRATEGY-S3-E5 §4/§5/§6, real Dhan rollingoption 1-min premiums (ro1 off 0 = the rolling ATM) | 2026-10-23 19:01 IST |
| E5 EMA stack + pullback | e5opt-2026-10-23 options (8 variants × index group on the 4 index instruments; stock-group + SENSEX unmeasured by §1/§4 rule) | 16 | STRATEGY-S3-E5 §4/§5/§6, real Dhan rollingoption 1-min premiums (ro1 off 0 = the rolling ATM); 22,445 measured / 26,773 index trades; PF 0.24–0.25 after costs, DSR ≈ 0, 0/7 WF OOS years positive → NOT PROMISING | 2026-10-23 19:03 IST |
| S3-E8 oneside | e8-oneside-2026-10-24-v2 (frozen spec 6eff70a8; re-runs on the wiped-then-restored 12y data, S3_DROP_MOCK=1, 0 Dhan; STRATEGY-S3-E8 v2) | 10 | One NEW reading: the 12y verdict (K3 EMA-stack 5m UP PF 1.433 n 2627 / DOWN 1.335 n 2480; K4 consecutive-tape UP 1.598 n 674 / DOWN 1.534 n 935; all test yrs 2024-26 positive; K1/K2 n below 30 not measurable; K5 NO_EDGE; prevalence NIFTY 0.04 % / BANKNIFTY 0.17 % / FINNIFTY 0.10 % / MIDCPNIFTY 0.11 % / SENSEX 0.25 % one-side days). The 6 e8 seq re-run ledger entries (seq 1,2,3,5,6,7, 10-24 14:58-15:09 UTC IST-epoch) were re-reads of the same frozen 10 rows, not new studies - deduped per the 10-23 e5opt rule (one run, one ledger row). 21:0x loop: 1,118 -> 1,158 was the sum of those 6 x10 (60) which double-counted; corrected total 1,138. | 2026-10-24 23:18x IST (dedup note; 1 ledger entry, 10 rows) |
| S3-E8 oneside | e8-oneside-2026-10-24-v2 (5 detectors x 2 sides, index group, 12y 1-min underlying, 0 Dhan; STRATEGY-S3-E8 v2 sha 6eff70a8…; IST-epoch bug of the v1 run fixed) | 0 | DEDUP: re-run of e8-oneside-2026-10-24-v2 (the first e8 run counted the 10 group rows; this re-run re-reads the same frozen data - no new study, rows:0 per the 10-24 dedup rule). Numbers re-checked: K1UP PF(all) 0.221 n 8 → —; K2UP PF(all) — n 0 → —; K3UP PF(all) 1.435 n 2630 → PROMISING; K4UP PF(all) 1.648 n 679 → PROMISING; K5UP PF(all) 1.076 n 47 → NO_EDGE; K1DOWN PF(all) — n 0 → —; K2DOWN PF(all) — n 0 → —; K3DOWN PF(all) 1.328 n 2482 → PROMISING; K4DOWN PF(all) 1.553 n 938 → PROMISING; K5DOWN PF(all) 2.199 n 67 → NO_EDGE | prevalence base: NIFTY 0.04%, BANKNIFTY 0.33%, FINNIFTY 0.2%, MIDCPNIFTY 0.23% | 2026-10-25T08:27:07.737Z |
| S3-E8 oneside | e8-oneside-2026-10-24-v2 CANONICAL-RERUN 10-26 (5 detectors x 2 sides, index group, 12y 1-min underlying, 0 Dhan; STRATEGY-S3-E8 v2 sha 6eff70a8…; S3_DROP_MOCK=1 (mock Saturdays dropped); NIFTY own-expiry-day excluded (NSE bhavcopy nifty-*.csv; SENSEX UNMEASURED); IST-epoch bug of the v1 run fixed) | 0 | DEDUP: re-run of e8-oneside-2026-10-24-v2 (the first e8 run counted the 10 group rows; this re-run re-reads the same frozen data - no new study, rows:0 per the 10-24 dedup rule). Numbers re-checked: K1UP PF(all) 0.258 n 7 → —; K2UP PF(all) — n 0 → —; K3UP PF(all) 1.433 n 2627 → PROMISING; K4UP PF(all) 1.598 n 674 → PROMISING; K5UP PF(all) 1.2 n 44 → NO_EDGE; K1DOWN PF(all) — n 0 → —; K2DOWN PF(all) — n 0 → —; K3DOWN PF(all) 1.335 n 2480 → PROMISING; K4DOWN PF(all) 1.534 n 935 → PROMISING; K5DOWN PF(all) 2.199 n 67 → NO_EDGE | prevalence base: NIFTY 0.04%, BANKNIFTY 0.17%, FINNIFTY 0.1%, MIDCPNIFTY 0.11% | 2026-10-27T04:21:45.580Z |
| S3-E8 oneside | e8-oneside-2026-10-24-v2 CANONICAL-RERUN 10-26 (5 detectors x 2 sides, index group, 12y 1-min underlying, 0 Dhan; STRATEGY-S3-E8 v2 sha 6eff70a8…; S3_DROP_MOCK=1 (mock Saturdays dropped); NIFTY own-expiry-day excluded (NSE bhavcopy nifty-*.csv; SENSEX UNMEASURED); IST-epoch bug of the v1 run fixed) | 0 | DEDUP: re-run of e8-oneside-2026-10-24-v2 (the first e8 run counted the 10 group rows; this re-run re-reads the same frozen data - no new study, rows:0 per the 10-24 dedup rule). Numbers re-checked: K1UP PF(all) 0.258 n 7 → —; K2UP PF(all) — n 0 → —; K3UP PF(all) 1.425 n 2430 → PROMISING; K4UP PF(all) 1.582 n 636 → PROMISING; K5UP PF(all) 1.179 n 43 → NO_EDGE; K1DOWN PF(all) — n 0 → —; K2DOWN PF(all) — n 0 → —; K3DOWN PF(all) 1.31 n 2282 → PROMISING; K4DOWN PF(all) 1.515 n 875 → PROMISING; K5DOWN PF(all) 2.102 n 62 → NO_EDGE | prevalence base: NIFTY 0.04%, BANKNIFTY 0.17%, FINNIFTY 0.1%, MIDCPNIFTY 0.11% | 2026-10-27T04:31:00.451Z |
| E14 EARLY 9:15 | e14-2026-11-24 T1 all WATCH | 1 | A1-A7+tabs+C1+C2(untested)+C3(partial) | 2026-11-24 00:05 IST |
| E14 EARLY 9:15 | e14-2026-11-24 T2 UP | 1 | T1 split | 2026-11-24 00:05 IST |
| E14 EARLY 9:15 | e14-2026-11-24 T3 DOWN | 1 | T1 split | 2026-11-24 00:05 IST |
| E14 EARLY 9:15 | e14-2026-11-24 T4 drop A5 RVOL | 1 | candidate without A5 | 2026-11-24 00:05 IST |
| E14 EARLY 9:15 | e14-2026-11-24 T5 drop A7 VWAP | 1 | candidate without A7 | 2026-11-24 00:05 IST |
| E14 EARLY 9:15 | e14-2026-11-24 T6 drop C1 buildup | 1 | T1 without C1 | 2026-11-24 00:05 IST |
| E14 EARLY 9:15 | e14-2026-11-24 T7 ONE-SIDE 09:30-10:00 | 1 | STARTING+RVOL>=1.5 or RUNNING | 2026-11-24 00:05 IST |
| S3-E12 oneside+news | e12-2026-11-24 pre-registered | 18 | INVALID-WINDOW (ran on 7 sessions, not the 6-month store; implementation error, rows kept, not evidence; re-run as E12b) | 18 sub-lanes frozen in STRATEGY-S3-E12.md (news BEFORE/AFTER/NONE, hours, TOP10 vs ALL) | 2026-11-24 11:56 IST |
| S3-E13 strategy matrix | prereg-2026-11-24 | 13 | 13 fixed kit strategies registered before run (STRATEGY-S3-E13.md) | 2026-11-24 12:08 IST |
| S3-E11 trend checks | prereg-2026-11-24 | 8 | 8 single-check ablations registered before run (STRATEGY-S3-E11.md) | 2026-11-24 12:21 IST |
| S3-E12 oneside+news | e12-addendum-expiry-2026-11-24 pre-registered | 2 | E12-19 ONE-SIDE expiry week (<=3 trading days) vs E12-20 normal; OOS 2025-11-24..2026-05-22 (hypothesis from E14 T7) | 2026-11-24 12:24 IST |
| S3-E15 early915 relaxed | prereg-2026-11-24 | 3 | V1 A1 tol 0.10%, V2 A4 cap 4.0%, V3 both; build 2025-11-24..2026-05-22, decide 2026-05-25..2026-11-23 (STRATEGY-S3-E15.md) | 2026-11-24 14:05 IST |
| S3-E12 oneside+news | e12b-2026-11-24 pre-registered | 18 | E12b = same 18 sub-lanes unchanged on the 6/12-month S3 store 2025-11-24..2026-11-23 (STRATEGY-S3-E12.md E12b) | 2026-11-24 14:17 IST |
| S3-E16 late/side/top10 | e16-2026-11-24 pre-registered | 7 | H1 11:00 LATE (1), H2 UP/DOWN (2), H3 ranks a-d (4); E16-PREREG.md cde6ea496 | 2026-11-25 00:03 IST |
| S3-E17 exits | e17-2026-11-25 pre-registered | 12 | X1-X4 exits x 3 fixed entry lanes (E12-02/03/11); E17-PREREG.md, E17-RESULT.md (ledger fix 2026-11-28: was missing from data-s3/trials.json) | 2026-11-28 14:21 IST |
| S3-E10 earlier EMA | prereg-2026-11-27 | 7 | V0-V6 registered before run (backtest-s3/STRATEGY-S3-E10.md); V0/V1 run 2026-11-28, reports/s3/E10-result.md (ledger fix 2026-11-28: was missing from data-s3/trials.json) | 2026-11-28 14:21 IST |
| S3-E18 ORB | e18 run | 1 | 1 gated cell per E18-PREREG.md; E18-RESULT.md (ledger fix 2026-11-28: was missing from data-s3/trials.json) | 2026-11-28 14:21 IST |
| S3-E19 noise band | e19 run | 2 | 2 cells per E19-PREREG.md; E19-RESULT.md (ledger fix 2026-11-28: was missing from data-s3/trials.json) | 2026-11-28 14:21 IST |
| S3-E20 NIFTY momentum | e20 run | 1 | 1 cell per E20-PREREG.md; E20-RESULT.md (ledger fix 2026-11-28: was missing from data-s3/trials.json) | 2026-11-28 14:21 IST |
| S3-E21 initial balance | e21 run | 1 | 1 filtered cell per E21-PREREG.md; E21-RESULT.md (ledger fix 2026-11-28: was missing from data-s3/trials.json) | 2026-11-28 14:21 IST |
| S3-E23 repo rules | e23 run R1-R4 | 4 | 4 rules, each own verdict per E23-PREREG.md; E23-RESULT.md (ledger fix 2026-11-28: was missing from data-s3/trials.json) | 2026-11-28 14:21 IST |
| S3-E24 late threshold | e24 run | 4 | V3/V2/V15/VRUN per E24-PREREG.md; E24-RESULT.md (ledger fix 2026-11-28: was missing from data-s3/trials.json) | 2026-11-28 14:21 IST |
| S3-E25 alert buy window | e25 run | 8 | 8 rule rows (6 milestones + cand2x/cand5x), descriptive; E25-RESULT.md (ledger fix 2026-11-28: was missing from data-s3/trials.json) | 2026-11-28 14:21 IST |
| S3-E26 index 09:20 direction | e26 prereg 2026-11-29 | 3 | H1 price, H2 ATM CE/PE flow, H3 both; E26-PREREG.md | 2026-11-29 19:16 IST |
| S3-E27 stock 09:20 direction | e27 prereg 2026-11-29 | 1 | E26 H1 unchanged on 220 F&O stocks; E27-PREREG.md | 2026-11-29 19:46 IST |
| S3-E28 news big-day picker | e28 prereg 2026-11-29 | 3 | H-A both, H-B gap, H-C first5; side ATM option 09:20 -> bhav close; E28-PREREG.md | 2026-11-29 20:21 IST |
| S3-E29 candle patterns | e29 prereg 2026-11-29 | 20 | 10 3-min candle patterns x (alone / RVOL>=2+VWAP side), gated exit 30 min; ORDER-20261129-2345 (asked E24, taken); E29-PREREG.md | 2026-11-29 23:55 IST |
