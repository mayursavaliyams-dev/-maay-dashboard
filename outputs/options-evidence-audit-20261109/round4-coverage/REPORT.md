# Round 4 Q14: bounded offline held-cache coverage

Scope: four symbol-days frozen by filenames before parsing cache contents. No provider calls or returns computation.

Frozen 2026-11-09T08:39:14.139172+00:00; manifest SHA-256 54696d00e02e40b0e4b1fd23e35f2a2bf5b36eeaf4000b06bd3ec89f0aaedf6f.
Current inventory: 148 symbol directories; 146 have at least one complete seven-offset single-day CE filename set after 2026-10-06. This replaces the stale four-symbol inventory assumption.

## Per-case and pooled held-strike coverage

| Case | Observed strikes | Labels present/possible | Full 9m / all-grid starts | Full 9m / entry-present starts | Full 18m / all-grid starts | Full 18m / entry-present starts |
|---|---:|---:|---:|---:|---:|---:|
| 360ONE 2026-10-07 | 6 | 2151/2250 (95.6000%) | 2097/2196 (95.4918%) | 2097/2097 (100.0000%) | 2043/2142 (95.3782%) | 2043/2043 (100.0000%) |
| ABB 2026-10-08 | 7 | 1766/2625 (67.2762%) | 1678/2562 (65.4957%) | 1678/1721 (97.5015%) | 1615/2499 (64.6259%) | 1615/1676 (96.3604%) |
| ABCAPITAL 2026-10-09 | 9 | 2522/3375 (74.7259%) | 2353/3294 (71.4329%) | 2353/2459 (95.6893%) | 2234/3213 (69.5300%) | 2234/2396 (93.2387%) |
| ADANIENSOL 2026-10-12 | 8 | 2053/3000 (68.4333%) | 1954/2928 (66.7350%) | 1954/1999 (97.7489%) | 1882/2856 (65.8964%) | 1882/1945 (96.7609%) |
| Pooled | 30 | 8492/11250 (75.4844%) | 8082/10980 (73.6066%) | 8082/8276 (97.6559%) | 7774/10710 (72.5864%) | 7774/8060 (96.4516%) |

## Every returned strike: regular-grid presence

| Symbol | Date | Returned strike | Present/375 | Percent |
|---|---|---:|---:|---:|
| 360ONE | 2026-10-07 | 1000 | 329/375 | 87.7333% |
| 360ONE | 2026-10-07 | 1040 | 359/375 | 95.7333% |
| 360ONE | 2026-10-07 | 1060 | 374/375 | 99.7333% |
| 360ONE | 2026-10-07 | 1080 | 374/375 | 99.7333% |
| 360ONE | 2026-10-07 | 1100 | 372/375 | 99.2000% |
| 360ONE | 2026-10-07 | 1120 | 343/375 | 91.4667% |
| ABB | 2026-10-08 | 6700 | 224/375 | 59.7333% |
| ABB | 2026-10-08 | 6800 | 220/375 | 58.6667% |
| ABB | 2026-10-08 | 6900 | 358/375 | 95.4667% |
| ABB | 2026-10-08 | 7000 | 375/375 | 100.0000% |
| ABB | 2026-10-08 | 7100 | 373/375 | 99.4667% |
| ABB | 2026-10-08 | 7200 | 178/375 | 47.4667% |
| ABB | 2026-10-08 | 7300 | 38/375 | 10.1333% |
| ABCAPITAL | 2026-10-09 | 360 | 28/375 | 7.4667% |
| ABCAPITAL | 2026-10-09 | 365 | 206/375 | 54.9333% |
| ABCAPITAL | 2026-10-09 | 370 | 374/375 | 99.7333% |
| ABCAPITAL | 2026-10-09 | 375 | 375/375 | 100.0000% |
| ABCAPITAL | 2026-10-09 | 380 | 374/375 | 99.7333% |
| ABCAPITAL | 2026-10-09 | 385 | 367/375 | 97.8667% |
| ABCAPITAL | 2026-10-09 | 390 | 366/375 | 97.6000% |
| ABCAPITAL | 2026-10-09 | 395 | 323/375 | 86.1333% |
| ABCAPITAL | 2026-10-09 | 400 | 109/375 | 29.0667% |
| ADANIENSOL | 2026-10-12 | 1200 | 12/375 | 3.2000% |
| ADANIENSOL | 2026-10-12 | 1240 | 185/375 | 49.3333% |
| ADANIENSOL | 2026-10-12 | 1260 | 372/375 | 99.2000% |
| ADANIENSOL | 2026-10-12 | 1280 | 374/375 | 99.7333% |
| ADANIENSOL | 2026-10-12 | 1300 | 375/375 | 100.0000% |
| ADANIENSOL | 2026-10-12 | 1320 | 373/375 | 99.4667% |
| ADANIENSOL | 2026-10-12 | 1340 | 356/375 | 94.9333% |
| ADANIENSOL | 2026-10-12 | 1360 | 6/375 | 1.6000% |

## Provenance and anomalies

Selected files: 28; missing: 0; invalid scope: 0; duplicate keys: 0; extra duplicate rows: 0; conflicting keys: 0.

| Case | Statuses | Excluded rows | Source fetchedAt range (UTC) |
|---|---|---|---|
| 360ONE 2026-10-07 | {"DATA": 6, "EMPTY": 1} | {"atOrAfter1530": 60} | 2026-10-29T13:13:09.930Z to 2026-10-29T15:01:24.768Z |
| ABB 2026-10-08 | {"EMPTY": 1, "DATA": 6} | {"atOrAfter1530": 50} | 2026-10-29T15:03:32.771Z to 2026-10-30T12:43:31.064Z |
| ABCAPITAL 2026-10-09 | {"DATA": 7} | {"atOrAfter1530": 70} | 2026-10-30T12:45:11.009Z to 2026-10-30T12:53:12.526Z |
| ADANIENSOL 2026-10-12 | {"DATA": 7} | {"atOrAfter1530": 60} | 2026-10-30T12:55:09.106Z to 2026-10-30T13:03:00.432Z |

Exact per-file fetchedAt, hashes and counts: source-files.csv and result.json. All 28 source hashes match the pre-parsing manifest after analysis. The cache field droppedOutsideWindow belongs to the original collector and is separately preserved, not added to this analysis's off-grid exclusions.

## Interpretation and restrictions

- Small nonrandom filename-selected convenience sample; not representative of the full cache, stock universe, strategy entries or live trading.
- Earlier four-symbol inventory was stale; this frozen cohort uses the declared rule on the current 148-directory inventory. None of these four symbols is earlier Q7 HDFCBANK. Five symbol-days when discussed alongside Q7 still do not constitute independent or random evidence.
- Strikes enter the denominator if observed at least once on the regular grid. Never-observed strikes cannot be enumerated and are not assigned fabricated zero coverage.
- Pooled all-grid estimate weights every observed-strike/start equally, not every stock-day equally. Conditional rate pools entry-present starts; it removes starts with missing entry observations.
- 9/18 elapsed-minute holds require all 10/19 labels including entry and terminal, leaving 366/357 regular-grid starts per observed strike. Presence does not prove valid fills, liquidity or executable prices.
- Matching uses returned strike and exact timestamp only within fixed symbol/CE/monthly-nearest scope. No price continuity, filling, interpolation, offset stitching as identity, return-based selection or contract-expiry inference.
- Cache identity is ROLLING_MONTH_NEAREST_NOT_EXACT_EXPIRY. No blanket G2, exact-expiry validation, executable replay or option P&L claim follows.
- No provider/network/auth calls, live bot modules, bot/config/source edits, orders, restart or schedule changes; only isolated offline output artifacts.

## Reproduce

From this folder run: python analyze.py, then node verify.js. freeze_selection.py is the original pre-parsing selection step and intentionally refuses to overwrite the existing manifest.
