# S3 data-quality audit — 2026-10-13 18:31 IST

Window: the files in data-s3/min1 and data-s3/ro1 at the time above (the night chain is still adding files; a file it is writing counts as `unreadable`). 0 Dhan calls. Nothing is changed or excluded by this audit.

Checks: bar with a price ≤ 0 or missing; OHLC broken (high < max(open, close), low > min(open, close)); bar start outside 09:15–15:29 IST; day with < 300 one-minute bars; one-minute move ≥ 10 %; the same minute in two raw files (conflict = different close); overnight gap ≥ 15 % (open ÷ previous close), marked with the nearest usual split/bonus ratio within 3 %.

## Underlying 1-min (raw files)

Symbols 57 · files 4,027 (empty 169, unreadable 0) · bars 2,63,94,297 · sessions 70,003

| Check | Count | Share |
|---|---|---|
| price ≤ 0 / missing | 0 | 0.00 % of bars |
| OHLC broken | 106 | 0.00 % of bars |
| before 09:15 | 1,03,776 | 0.39 % of bars |
| after 15:29 | 2,68,800 | 1.02 % of bars |
| one-minute move ≥ 10 % | 434 | 0.00 % of bars |
| short session (< 300 bars) | 594 | 0.85 % of sessions |
| same minute in 2 files | 18,72,945 | conflicts (different close) 0 |
| overnight gap ≥ 15 % (sessions ≤ 7 days apart) | 16 | at a usual split/bonus ratio: 11 |
| data hole (> 7 calendar days between sessions) | 14 | in 11 symbols |

Bars after 15:29: every consumer drops them — core.js buckets only 09:15–15:29; bt-squeeze-60d routeCandles gives 75 five-minute candles a day (checked with 405 minutes in); squeeze.js outcome / h2Events read minutes ≤ 15:29. MEASURED: squeeze study A re-run with those bars removed = identical n, PF, random percentile and DSR for all 4 rows (data-s3/out/squeeze-A-2026-10-13-session).

### Overnight gaps ≥ 15 % (16)

A gap at a usual ratio is most likely an UNADJUSTED split/bonus: price is not adjusted (data.js), and core.js carries EMA 9…200 and ATR across days, so that day and the next ~1–2 sessions see EMAs far from price. Other gaps can be real (results, events).

| Symbol | Date | Previous session | Prev close | Open | Ratio | Usual ratio |
|---|---|---|---|---|---|---|
| HCLTECH | 2019-12-05 | 2019-12-04 | 1125 | 563.8 | 0.5012 | 0.5 |
| HDFCBANK | 2019-09-19 | 2019-09-18 | 1094 | 549.95 | 0.5027 | 0.5 |
| HINDPETRO | 2017-07-11 | 2017-07-10 | 341.6 | 226.7 | 0.6636 | 0.667 |
| ICICIBANK | 2022-04-11 | 2022-04-09 | 649.95 | 752.3 | 1.1575 | — |
| INFY | 2018-09-04 | 2018-09-03 | 1436.2 | 722 | 0.5027 | 0.5 |
| LT | 2017-07-13 | 2017-07-12 | 1740.35 | 1165.1 | 0.6695 | 0.667 |
| M&M | 2017-12-21 | 2017-12-20 | 1534.2 | 767 | 0.4999 | 0.5 |
| RELIANCE | 2021-08-09 | 2021-08-07 | 1167.85 | 941.25 | 0.806 | 0.8 |
| TATAMOTORS | 2019-10-29 | 2019-10-25 | 126.25 | 151.9 | 1.2032 | — |
| TATAMOTORS | 2021-08-09 | 2021-08-07 | 375.05 | 300.55 | 0.8014 | 0.8 |
| TATAMOTORS | 2025-10-14 | 2025-10-13 | 664.9 | 400 | 0.6016 | — |
| TCS | 2018-05-31 | 2018-05-30 | 3507.5 | 1734 | 0.4944 | 0.5 |
| YESBANK | 2017-09-21 | 2017-09-20 | 1878.4 | 375.3 | 0.1998 | 0.2 |
| YESBANK | 2019-04-30 | 2019-04-24 | 238.55 | 176 | 0.7378 | — |
| YESBANK | 2020-03-27 | 2020-03-26 | 25.2 | 29.05 | 1.1528 | — |
| YESBANK | 2020-07-23 | 2020-07-22 | 18.35 | 14.6 | 0.7956 | 0.8 |

### Data holes > 7 calendar days (14)

Missing windows inside the range of a symbol (the chain may still be filling them, or Dhan returned empty). A price jump across a hole is NOT a split signal and is not listed above.

| Symbol | Last session before | First session after | Calendar days |
|---|---|---|---|
| BANKBARODA | 2021-01-01 | 2021-12-15 | 348 |
| BPCL | 2022-12-30 | 2024-12-16 | 717 |
| COALINDIA | 2018-01-01 | 2022-12-15 | 1809 |
| DLF | 2021-01-01 | 2021-12-15 | 348 |
| HEROMOTOCO | 2019-01-01 | 2019-12-16 | 349 |
| HEROMOTOCO | 2021-12-31 | 2025-12-15 | 1445 |
| HINDALCO | 2020-01-01 | 2020-12-15 | 349 |
| LUPIN | 2020-01-01 | 2020-12-15 | 349 |
| ONGC | 2019-01-01 | 2022-12-15 | 1444 |
| ONGC | 2024-01-01 | 2024-12-16 | 350 |
| PNB | 2021-01-01 | 2021-12-15 | 348 |
| PNB | 2022-12-30 | 2023-12-15 | 350 |
| SENSEX | 2021-12-06 | 2022-06-06 | 182 |
| SUNPHARMA | 2025-01-01 | 2025-12-15 | 348 |

### Weekend sessions (21 dates: 14 mock / test, 7 real)

Real = a listed exchange special session (backtest-s3/calendar-s3.js: Budget days, DR-site sessions, Muhurat); every other weekend date is MOCK / test data (odd hours, prices that do not join the sessions around them). The frozen runs keep them; `S3_DROP_MOCK=1` drops them (sensitivity).

| Date | Day | Kind | Symbols | Hours seen (first–last bar) |
|---|---|---|---|---|
| 2020-02-01 | Sat | real — Union Budget (Saturday) | 27 | 09:15–15:29 |
| 2021-08-07 | Sat | MOCK | 27 | 11:18–15:29, 11:15–15:30, 10:00–16:46 (+11) |
| 2021-08-14 | Sat | MOCK | 1 | 17:12–19:14 |
| 2021-08-21 | Sat | MOCK | 4 | 10:21–11:16, 10:00–15:18 |
| 2021-09-18 | Sat | MOCK | 1 | 07:32–07:36 |
| 2021-09-25 | Sat | MOCK | 3 | 02:14–18:00, 02:15–18:00 |
| 2021-11-13 | Sat | MOCK | 4 | 07:59–15:35, 11:10–15:35 |
| 2021-11-20 | Sat | MOCK | 1 | 08:08–11:20 |
| 2021-11-27 | Sat | MOCK | 1 | 09:46–10:44 |
| 2022-01-08 | Sat | MOCK | 3 | 00:00–10:22 |
| 2022-01-22 | Sat | MOCK | 3 | 08:20–09:43 |
| 2022-02-05 | Sat | MOCK | 27 | 12:14–12:50, 12:11–12:50, 12:08–12:47 (+5) |
| 2022-04-09 | Sat | MOCK | 27 | 11:24–15:29, 11:22–15:29, 11:24–15:32 (+4) |
| 2022-04-23 | Sat | MOCK | 4 | 00:00–00:59 |
| 2022-04-30 | Sat | MOCK | 27 | 11:07–14:09, 11:21–13:58, 10:54–14:42 (+15) |
| 2023-11-12 | Sun | real — Diwali Muhurat (Sunday, 18:15–19:15) | 28 | 18:15–19:14, 18:15–19:15 |
| 2024-01-20 | Sat | real — special live session from the DR site (Saturday) | 27 | 09:15–15:29 |
| 2024-03-02 | Sat | real — special live session from the DR site (Saturday, 09:15–12:30) | 27 | 09:15–12:29, 09:15–12:30 |
| 2024-05-18 | Sat | real — special live session from the DR site (Saturday, 09:15–12:30) | 27 | 09:15–12:30 |
| 2025-02-01 | Sat | real — Union Budget (Saturday) | 38 | 09:15–15:29 |
| 2026-02-01 | Sun | real — Union Budget (Sunday) | 36 | 09:15–15:29 |

### Per symbol

| Symbol | First | Last | Sessions | Bars | Short sessions | After 15:29 | Broken OHLC | Conflicts | Gaps ≥ 15 % | Holes |
|---|---|---|---|---|---|---|---|---|---|---|
| ADANIGREEN | 2024-12-16 | 2026-01-01 | 261 | 97,560 | 1 | 0 | 0 | 0 | 0 | 0 |
| ADANIPORTS | 2017-04-03 | 2018-04-09 | 251 | 93,572 | 2 | 0 | 0 | 0 | 0 | 0 |
| ANGELONE | 2024-12-16 | 2026-01-01 | 261 | 97,560 | 1 | 0 | 0 | 0 | 0 | 0 |
| AUROPHARMA | 2017-04-03 | 2021-12-31 | 1,173 | 4,38,147 | 11 | 2,582 | 0 | 0 | 0 | 0 |
| AXISBANK | 2017-04-03 | 2026-10-09 | 2,359 | 8,83,354 | 18 | 5,773 | 0 | 0 | 0 | 0 |
| BAJAJ-AUTO | 2024-12-16 | 2026-10-09 | 451 | 1,68,090 | 1 | 0 | 0 | 0 | 0 | 0 |
| BANKBARODA | 2017-04-03 | 2026-01-01 | 1,934 | 7,24,900 | 13 | 3,481 | 0 | 0 | 0 | 1 |
| BANKNIFTY | 2021-08-04 | 2025-09-01 | 1,022 | 4,39,215 | 15 | 36,686 | 4 | 0 | 0 | 0 |
| BEL | 2024-12-16 | 2026-10-09 | 451 | 1,68,090 | 1 | 0 | 0 | 0 | 0 | 0 |
| BPCL | 2017-04-03 | 2026-01-01 | 1,685 | 6,32,035 | 16 | 5,706 | 0 | 0 | 0 | 1 |
| CDSL | 2024-12-16 | 2026-10-09 | 451 | 1,68,090 | 1 | 0 | 0 | 0 | 0 | 0 |
| COALINDIA | 2017-04-03 | 2026-01-01 | 943 | 3,51,662 | 7 | 179 | 0 | 0 | 0 | 1 |
| COFORGE | 2025-12-15 | 2026-10-09 | 203 | 75,405 | 0 | 0 | 0 | 0 | 0 | 0 |
| DIXON | 2024-12-16 | 2026-10-09 | 451 | 1,68,090 | 1 | 0 | 0 | 0 | 0 | 0 |
| DLF | 2017-04-03 | 2024-01-01 | 1,436 | 5,38,783 | 9 | 3,053 | 0 | 0 | 0 | 1 |
| ETERNAL | 2025-12-15 | 2026-10-09 | 203 | 75,405 | 0 | 0 | 0 | 0 | 0 | 0 |
| FINNIFTY | 2021-08-04 | 2025-09-01 | 1,022 | 4,39,685 | 14 | 36,821 | 8 | 0 | 0 | 0 |
| HCLTECH | 2017-04-03 | 2026-10-09 | 2,359 | 8,82,235 | 22 | 5,656 | 0 | 0 | 1 | 0 |
| HDFCBANK | 2017-04-03 | 2026-10-09 | 2,359 | 8,83,098 | 20 | 5,920 | 0 | 0 | 1 | 0 |
| HEROMOTOCO | 2017-04-03 | 2026-10-09 | 1,145 | 4,26,193 | 18 | 2,455 | 0 | 0 | 0 | 2 |
| HINDALCO | 2017-04-03 | 2026-10-09 | 2,121 | 7,93,182 | 21 | 5,710 | 0 | 0 | 0 | 1 |
| HINDPETRO | 2017-04-03 | 2021-01-01 | 925 | 3,44,678 | 7 | 0 | 0 | 0 | 1 | 0 |
| HINDUNILVR | 2017-04-03 | 2026-10-09 | 2,359 | 8,82,273 | 21 | 5,643 | 1 | 0 | 0 | 0 |
| ICICIBANK | 2017-04-03 | 2026-10-09 | 2,359 | 8,82,712 | 21 | 5,886 | 0 | 0 | 1 | 0 |
| INDUSINDBK | 2017-04-03 | 2026-10-09 | 2,359 | 8,81,988 | 21 | 5,605 | 0 | 0 | 0 | 0 |
| INDUSTOWER | 2024-12-16 | 2026-01-01 | 261 | 97,560 | 1 | 0 | 0 | 0 | 0 | 0 |
| INFY | 2017-04-03 | 2026-10-09 | 2,359 | 8,82,710 | 21 | 5,898 | 0 | 0 | 1 | 0 |
| ITC | 2017-04-03 | 2026-10-09 | 2,359 | 8,82,067 | 24 | 6,109 | 0 | 0 | 0 | 0 |
| JIOFIN | 2024-12-16 | 2026-10-09 | 451 | 1,68,090 | 1 | 0 | 0 | 0 | 0 | 0 |
| KAYNES | 2025-12-15 | 2026-10-09 | 203 | 75,405 | 0 | 0 | 0 | 0 | 0 | 0 |
| LT | 2017-04-03 | 2026-10-09 | 2,358 | 8,81,080 | 24 | 5,604 | 0 | 0 | 1 | 0 |
| LUPIN | 2017-04-03 | 2021-12-31 | 934 | 3,47,207 | 21 | 2,537 | 0 | 0 | 0 | 1 |
| M&M | 2017-04-03 | 2026-10-09 | 2,358 | 8,81,188 | 24 | 5,451 | 0 | 0 | 1 | 0 |
| MARUTI | 2017-04-03 | 2026-10-09 | 2,358 | 8,80,776 | 25 | 5,348 | 0 | 0 | 0 | 0 |
| MAZDOCK | 2025-12-15 | 2026-10-09 | 203 | 75,405 | 0 | 0 | 0 | 0 | 0 | 0 |
| MCX | 2025-12-15 | 2026-10-09 | 203 | 75,405 | 0 | 0 | 0 | 0 | 0 | 0 |
| MIDCPNIFTY | 2022-01-31 | 2025-09-01 | 894 | 3,57,939 | 9 | 14,607 | 17 | 0 | 0 | 0 |
| NIFTY | 2017-04-03 | 2025-09-01 | 2,092 | 8,44,286 | 13 | 36,816 | 12 | 0 | 0 | 0 |
| ONGC | 2017-04-03 | 2026-01-01 | 951 | 3,54,398 | 8 | 60 | 0 | 0 | 0 | 2 |
| PAYTM | 2024-12-16 | 2025-11-10 | 224 | 83,685 | 1 | 0 | 0 | 0 | 0 | 0 |
| PNB | 2017-04-03 | 2026-01-01 | 1,698 | 6,35,394 | 18 | 3,488 | 0 | 0 | 0 | 2 |
| RELIANCE | 2017-04-03 | 2026-10-09 | 2,358 | 8,82,996 | 21 | 6,083 | 0 | 0 | 1 | 0 |
| SBIN | 2017-04-03 | 2026-10-09 | 2,356 | 8,83,374 | 16 | 6,124 | 0 | 0 | 0 | 0 |
| SENSEX | 2021-08-04 | 2025-09-01 | 896 | 3,49,615 | 12 | 10,343 | 64 | 0 | 0 | 1 |
| SHRIRAMFIN | 2025-12-15 | 2026-10-09 | 203 | 75,405 | 0 | 0 | 0 | 0 | 0 | 0 |
| SUNPHARMA | 2017-04-03 | 2026-10-09 | 2,120 | 7,93,645 | 20 | 5,306 | 0 | 0 | 0 | 1 |
| SUZLON | 2025-12-15 | 2026-10-09 | 203 | 75,405 | 0 | 0 | 0 | 0 | 0 | 0 |
| SWIGGY | 2025-12-15 | 2026-10-09 | 203 | 75,405 | 0 | 0 | 0 | 0 | 0 | 0 |
| TATAMOTORS | 2017-04-03 | 2026-01-01 | 2,166 | 8,12,654 | 17 | 6,148 | 0 | 0 | 3 | 0 |
| TATASTEEL | 2017-04-03 | 2026-10-09 | 2,356 | 8,83,156 | 17 | 5,997 | 0 | 0 | 0 | 0 |
| TCS | 2017-04-03 | 2026-10-09 | 2,355 | 8,82,620 | 17 | 5,937 | 0 | 0 | 1 | 0 |
| TMPV | 2025-12-15 | 2026-10-09 | 203 | 75,405 | 0 | 0 | 0 | 0 | 0 | 0 |
| TRENT | 2024-12-16 | 2026-10-09 | 451 | 1,68,090 | 1 | 0 | 0 | 0 | 0 | 0 |
| VBL | 2025-12-15 | 2026-10-09 | 203 | 75,405 | 0 | 0 | 0 | 0 | 0 | 0 |
| VEDL | 2017-04-03 | 2026-10-09 | 2,356 | 8,82,123 | 18 | 5,788 | 0 | 0 | 0 | 0 |
| WAAREEENER | 2025-12-15 | 2026-10-09 | 203 | 75,405 | 0 | 0 | 0 | 0 | 0 | 0 |
| YESBANK | 2017-04-03 | 2021-01-01 | 922 | 3,44,997 | 3 | 0 | 0 | 0 | 4 | 0 |

## Index options 1-min (rollingoption ATM±3, raw files)

| Index | Files | Empty | Unreadable | Bars | Price ≤ 0 | Broken OHLC | Outside session | Dup minute | No spot | No strike | Strike > 5 % from spot |
|---|---|---|---|---|---|---|---|---|---|---|---|
| BANKNIFTY | 368 | 12 | 0 | 25,54,382 | 0 | 0 | 4,093 | 0 | 0 | 0 | 0 |
| NIFTY | 467 | 14 | 0 | 35,09,556 | 0 | 0 | 4,087 | 0 | 0 | 0 | 0 |

