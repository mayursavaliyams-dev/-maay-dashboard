# A8 — liquid-25 F&O stocks, frozen BEFORE the out-of-sample re-cut

Frozen 2026-10-11 23:26 IST by tools/a8-liquid25.js freeze. 0 Dhan calls (cache only).
sha256 of the canonical list JSON: `344391a53184fcc56dfe94f2aeb2199ba1fb0b8eb03248dcbd8291cc07478b60` (bt-data/phase4/a8/liquid25.json; recut refuses a list whose hash differs).

Liquidity window: the 60 NSE sessions 2026-01-08 → 2026-04-09, immediately before the first test fold (2026-04-10). No test-window data used.
Rule (pre-registered): score = rank(median daily ATM CE+PE ₹ turnover, high first) + rank(share of ATM 5-min candles with volume 0, low first); top 25.
Spread: the cache has no bid/ask. The pipeline spread (route D) was measured 2026-09-17 → 2026-10-06, inside test fold 3 → shown for reference only, NOT used to rank (it would be look-ahead).
Left out before ranking: LICI, TRENT, VEDL (spot/strike scale defect); stocks with ATM data on < 48 of 60 sessions: 6.

| # | Stock | median daily ATM ₹ turnover (₹ cr) | median daily ATM volume (shares) | stale-candle share % | route D spread % (reference, test window) |
|---|---|---|---|---|---|
| 1 | RELIANCE | 38.22 | 1,66,30,250 | 0.2 | 0.69 |
| 2 | HDFCBANK | 21.58 | 1,35,15,975 | 0.1 | 0.76 |
| 3 | INFY | 27.64 | 1,15,16,200 | 0.3 | 0.68 |
| 4 | SBIN | 24.79 | 1,27,18,875 | 0.3 | 0.92 |
| 5 | BSE | 39.67 | 47,61,375 | 0.5 | 0.63 |
| 6 | ICICIBANK | 21.07 | 1,07,47,450 | 0.4 | 0.81 |
| 7 | DIXON | 19.93 | 6,08,425 | 0.5 | 0.93 |
| 8 | BEL | 18.32 | 1,69,29,000 | 0.5 | 1.63 |
| 9 | AXISBANK | 14.34 | 62,70,938 | 0.2 | 1 |
| 10 | MARUTI | 17.16 | 7,35,850 | 0.6 | 0.8 |
| 11 | ETERNAL | 19.54 | 2,90,05,425 | 1.2 | 1.47 |
| 12 | BHARTIARTL | 15.64 | 52,40,200 | 0.6 | 0.93 |
| 13 | HINDALCO | 15.47 | 66,53,850 | 0.8 | 1.23 |
| 14 | INDIGO | 16.51 | 13,82,475 | 1.3 | 1.08 |
| 15 | M&M | 12.97 | 18,76,800 | 1.1 | 0.82 |
| 16 | TCS | 17.34 | 31,30,225 | 2 | 0.66 |
| 17 | HAL | 16.00 | 15,73,950 | 1.8 | 0.85 |
| 18 | LT | 10.89 | 17,11,500 | 0.9 | 1.07 |
| 19 | TMPV | 8.45 | 1,01,90,000 | 0.4 | 1.35 |
| 20 | BAJFINANCE | 11.23 | 63,41,625 | 1.4 | 1.04 |
| 21 | MCX | 28.02 | 35,23,438 | 4.5 | 0.8 |
| 22 | COFORGE | 11.40 | 27,52,125 | 1.8 | 1 |
| 23 | ADANIPORTS | 10.62 | 29,44,525 | 1.7 | 1.24 |
| 24 | BAJAJ-AUTO | 9.28 | 5,27,025 | 1.6 | 1.3 |
| 25 | ADANIENT | 9.16 | 15,68,793 | 1.6 | 1.01 |

Ranked in total: 191 stocks. Next five (not in the list): PERSISTENT, SHRIRAMFIN, HINDZINC, HCLTECH, TATASTEEL.
