# Strategy matrix 2026-10-22 → 2026-11-18 (19 days)

Stock/futures: PF of the underlying trend trade (stop 0.5 daily ATR, exit 15:15, cost 0.06 %). PF (n).
Option: ESTIMATE — median % return and win % of the ATM option (delta 0.5, theta, 1 % cost, premium = previous-day NSE close).
"NIFTY day" is known only at the close (hindsight, for learning). "NIFTY by 10:00" is known at 10:00 (usable).

## 1. Overall
| Strategy | Stocks PF (n) | 1st / 2nd half | Stocks win % | Stock option est. median % | win % | Index PF (n) | Index option est. median % |
|---|---|---|---|---|---|---|---|
| EMA 9/21 (5m) | 0.91 (9633) | 0.8 / 1.04 | 49.8 | -3.4 | 40.7 | 0.85 (92) | -3.8 |
| EMA + NIFTY side | 0.99 (5007) | 0.8 / 1.28 | 52.8 | -2.4 | 43.7 | 1.56 (50) | 5.7 |
| EMA + RVOL ≥ 1.5 | 1.09 (1699) | 0.92 / 1.32 | 52.6 | -2.7 | 43.7 | — | null |
| STARTING | 1.09 (4131) | 1.07 / 1.12 | 51.7 | -2.6 | 44.6 | 0.69 (8) | -4.1 |
| STARTING 09:30–10:00 | 1.45 (1174) | 1.5 / 1.4 | 57.4 | -1.2 | 48.7 | 0.56 (4) | 8.3 |
| STARTING + RVOL ≥ 1.5 | 1.26 (1312) | 1.24 / 1.29 | 53.6 | -2.3 | 46 | — | null |
| RUNNING | 1.1 (2084) | 0.98 / 1.26 | 52.8 | -2.7 | 45.1 | — | null |
| ORB 15-min | 1.21 (3909) | 1.32 / 1.1 | 53.9 | -4.1 | 45.8 | 1.36 (38) | -1.9 |
| ORB + In-Play (RVOL ≥ 1.5) | 1.27 (1102) | 1.28 / 1.26 | 55 | -5 | 47 | — | null |
| Gap & Go | 1.12 (243) | 0.84 / 1.43 | 49.8 | -3.7 | 45.8 | 0.28 (3) | -11.4 |
| STARTING + EMA aligned | 1.07 (3750) | 1.03 / 1.1 | 51.3 | -2.8 | 44.5 | 0.82 (7) | -4.1 |
| ORB → STARTING ≤ 30 min | 1.21 (1438) | 1.29 / 1.12 | 54.9 | -3.8 | 46.5 | null (2) | 47.4 |
| ALERT RULE (09:30–10:00 or RVOL ≥ 1.5) | 1.26 (2020) | 1.3 / 1.23 | 54.4 | -2.5 | 46.1 | 0.56 (4) | 8.3 |

## 2. By NIFTY day (hindsight)
| Strategy (stocks) | UP | DOWN | FLAT |
|---|---|---|---|
| EMA 9/21 (5m) | 1.03 (3461) | 0.8 (451) | 0.83 (5721) |
| EMA + NIFTY side | 2.4 (1857) | 0.82 (186) | 0.52 (2964) |
| EMA + RVOL ≥ 1.5 | 1.13 (719) | 0.86 (119) | 1.1 (861) |
| STARTING | 1.51 (1553) | 1.45 (267) | 0.83 (2311) |
| STARTING 09:30–10:00 | 1.66 (448) | 3.85 (121) | 1.1 (605) |
| STARTING + RVOL ≥ 1.5 | 1.45 (580) | 1.89 (88) | 1.05 (644) |
| RUNNING | 1.66 (843) | 0.88 (218) | 0.81 (1023) |
| ORB 15-min | 1.67 (1407) | 4.01 (224) | 0.84 (2278) |
| ORB + In-Play (RVOL ≥ 1.5) | 1.57 (495) | 3.58 (80) | 0.86 (527) |
| Gap & Go | 1.92 (133) | 2.98 (7) | 0.39 (103) |
| STARTING + EMA aligned | 1.51 (1381) | 1.38 (242) | 0.8 (2127) |
| ORB → STARTING ≤ 30 min | 1.51 (543) | 2.34 (160) | 0.88 (735) |
| ALERT RULE (09:30–10:00 or RVOL ≥ 1.5) | 1.46 (816) | 2.41 (167) | 1.01 (1037) |

## 3. By NIFTY at 10:00 (usable live)
| Strategy (stocks) | UP | DOWN | FLAT |
|---|---|---|---|
| EMA 9/21 (5m) | 1.05 (4656) | 0.69 (2278) | 0.86 (2699) |
| EMA + NIFTY side | 1.8 (2388) | 0.32 (1184) | 0.81 (1435) |
| EMA + RVOL ≥ 1.5 | 1.27 (770) | 0.88 (391) | 1 (538) |
| STARTING | 1.34 (1976) | 0.97 (899) | 0.86 (1256) |
| STARTING 09:30–10:00 | 1.47 (596) | 1.94 (266) | 1.1 (312) |
| STARTING + RVOL ≥ 1.5 | 1.33 (590) | 1.25 (273) | 1.18 (449) |
| RUNNING | 1.46 (1006) | 0.87 (528) | 0.83 (550) |
| ORB 15-min | 1.41 (1817) | 1.28 (845) | 0.9 (1247) |
| ORB + In-Play (RVOL ≥ 1.5) | 1.48 (460) | 1.11 (250) | 1.13 (392) |
| Gap & Go | 0.76 (79) | 0.27 (63) | 4.72 (101) |
| STARTING + EMA aligned | 1.29 (1787) | 0.9 (817) | 0.9 (1146) |
| ORB → STARTING ≤ 30 min | 1.44 (698) | 1.4 (366) | 0.75 (374) |
| ALERT RULE (09:30–10:00 or RVOL ≥ 1.5) | 1.34 (959) | 1.45 (439) | 1.02 (622) |

## 4. Signal side vs NIFTY at signal time
| Strategy (stocks) | WITH | AGAINST |
|---|---|---|
| EMA 9/21 (5m) | 0.99 (5007) | 0.82 (4626) |
| EMA + NIFTY side | 0.99 (5007) | — |
| EMA + RVOL ≥ 1.5 | 1.34 (896) | 0.87 (803) |
| STARTING | 1.09 (2845) | 1.11 (1286) |
| STARTING 09:30–10:00 | 1.42 (893) | 1.55 (281) |
| STARTING + RVOL ≥ 1.5 | 1.29 (913) | 1.21 (399) |
| RUNNING | 1.08 (1588) | 1.18 (496) |
| ORB 15-min | 1.2 (2505) | 1.22 (1404) |
| ORB + In-Play (RVOL ≥ 1.5) | 1.31 (760) | 1.19 (342) |
| Gap & Go | 0.63 (154) | 3.09 (89) |
| STARTING + EMA aligned | 1.07 (2605) | 1.06 (1145) |
| ORB → STARTING ≤ 30 min | 1.22 (1084) | 1.16 (354) |
| ALERT RULE (09:30–10:00 or RVOL ≥ 1.5) | 1.25 (1456) | 1.3 (564) |

## 5. Expiry week (≤ 3 trading days to stock expiry) vs normal
| Strategy (stocks) | EXPIRY WEEK | NORMAL |
|---|---|---|
| EMA 9/21 (5m) | 0.85 (1538) | 0.92 (8095) |
| EMA + NIFTY side | 1.1 (770) | 0.97 (4237) |
| EMA + RVOL ≥ 1.5 | 0.96 (350) | 1.14 (1349) |
| STARTING | 1.09 (742) | 1.1 (3389) |
| STARTING 09:30–10:00 | 1.82 (238) | 1.37 (936) |
| STARTING + RVOL ≥ 1.5 | 1.28 (248) | 1.26 (1064) |
| RUNNING | 0.89 (462) | 1.18 (1622) |
| ORB 15-min | 1.88 (646) | 1.1 (3263) |
| ORB + In-Play (RVOL ≥ 1.5) | 1.87 (238) | 1.14 (864) |
| Gap & Go | 1.98 (24) | 1.06 (219) |
| STARTING + EMA aligned | 1.03 (674) | 1.08 (3076) |
| ORB → STARTING ≤ 30 min | 1.43 (364) | 1.14 (1074) |
| ALERT RULE (09:30–10:00 or RVOL ≥ 1.5) | 1.42 (384) | 1.23 (1636) |

## 6. Time of signal
| Strategy (stocks) | 09:30–10:00 | 10:00–12:00 | 12:00–13:30 | 13:30–15:15 |
|---|---|---|---|---|
| EMA 9/21 (5m) | 1.12 (886) | 0.9 (3059) | 0.99 (2874) | 0.67 (2814) |
| EMA + NIFTY side | 1.05 (577) | 0.97 (1439) | 1.15 (1558) | 0.75 (1433) |
| EMA + RVOL ≥ 1.5 | 1.4 (156) | 1.08 (463) | 1.33 (577) | 0.65 (503) |
| STARTING | 1.45 (1174) | 0.91 (1395) | 0.94 (812) | 0.89 (750) |
| STARTING 09:30–10:00 | 1.45 (1174) | — | — | — |
| STARTING + RVOL ≥ 1.5 | 1.73 (466) | 0.86 (411) | 1.07 (221) | 1.44 (214) |
| RUNNING | 1.66 (464) | 0.88 (766) | 1.03 (411) | 0.91 (443) |
| ORB 15-min | 1.33 (2901) | 0.87 (1008) | — | — |
| ORB + In-Play (RVOL ≥ 1.5) | 1.42 (791) | 0.91 (311) | — | — |
| Gap & Go | 1.12 (243) | — | — | — |
| STARTING + EMA aligned | 1.44 (975) | 0.88 (1283) | 0.97 (788) | 0.85 (704) |
| ORB → STARTING ≤ 30 min | 1.46 (829) | 0.89 (609) | — | — |
| ALERT RULE (09:30–10:00 or RVOL ≥ 1.5) | 1.45 (1174) | 0.86 (411) | 1.07 (221) | 1.44 (214) |

Days: 2026-10-22, 2026-10-23, 2026-10-26, 2026-10-27, 2026-10-28, 2026-10-29, 2026-10-30, 2026-11-02, 2026-11-03, 2026-11-04, 2026-11-05, 2026-11-06, 2026-11-09, 2026-11-11, 2026-11-12, 2026-11-13, 2026-11-16, 2026-11-17, 2026-11-18
NIFTY day counts: UP 7 · DOWN 1 · FLAT 11

## 7. Stock options — ESTIMATE (mean % per trade, option PF), all day vs signals before 10:00
| Strategy | All day: n · mean % · PF | Before 10:00: n · mean % · PF |
|---|---|---|
| EMA 9/21 | 8,835 · −5.3 · 0.59 | 846 · −5.8 · 0.70 |
| STARTING | 3,863 · −5.3 · 0.78 | 1,120 · +5.1 · 1.21 |
| STARTING + RVOL ≥ 1.5 | 1,234 · −1.8 · 0.94 | 442 · +11.8 · 1.40 |
| RUNNING | 1,944 · −8.0 · 0.76 | 445 · +20.9 · 1.72 |
| ORB + In-Play | 1,000 · +1.3 · 1.05 | 734 · +2.1 · 1.07 |
| Gap & Go | 216 · +5.2 · 1.18 | 216 · +5.2 · 1.18 |
| STARTING + EMA aligned | 3,506 · −5.6 · 0.77 | 928 · +6.6 · 1.25 |
Index (NIFTY + BANKNIFTY): ≤ 80 signals in 19 days — too few to judge (EMA + NIFTY side: n 39, mean +7 %, PF 1.99).
Limits: 19 days (UP 7, DOWN 1, FLAT 11), 13 strategies × many splits → some cells are luck; option = model, not real fills.
Tool: tools/daily/strategies.js (same store as run.js).

## 8. Moves after 10:00 (STARTING, stocks, trend PF, 19 days)
| Start hour | n | PF | 1st / 2nd half |
|---|---|---|---|
| 10–11 | 871 | 0.85 | 0.92 / 0.75 |
| 11–12 | 524 | 1.05 | 0.98 / 1.11 |
| 12–13 | 568 | 0.85 | 0.61 / 1.10 |
| 13–14 | 474 | 1.26 | 1.32 / 1.21 |
| 14–15:15 | 515 | 0.72 | 0.53 / 0.97 |
| All after 10:00 | 2,957 | 0.91 | 0.86 / 0.97 |
| After 10:00 + RVOL ≥ 2 | 462 | 0.92 | 0.81 / 1.02 |
| After 10:00 + RVOL ≥ 2 + NIFTY side | 296 | 0.94 | 0.67 / 1.27 |
| **After 10:00 + RVOL ≥ 3** | 163 | **1.31** | 1.29 / 1.33 |
79 of the 216 signals that later ran ≥ 1 daily ATR started after 10:00. 5 filters tried here → RVOL ≥ 3 may be partly luck.
