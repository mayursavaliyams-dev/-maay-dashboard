# One-Side backtest 2026-10-22 → 2026-11-18 (19 days, 217 stocks)

Entry = next 1-min open after the alert bar closes · trend trade: stop 0.5 daily ATR, exit 15:15 · cost 0.06 % · INFO_ONLY.

## Groups (all days; "(hindsight)" rows use later information — not tradable)
| Group | n | Closed in profit % | Avg at close (ATR) | Avg best move (ATR) | Trend PF |
|---|---|---|---|---|---|
| STARTING alert | 4131 | 51.7 | 0.04 | 0.34 | 1.09 |
| RUNNING alert (entry at RUNNING) | 2084 | 52.8 | 0.06 | 0.37 | 1.1 |
| STARTING + no news | 4131 | 51.7 | 0.04 | 0.34 | 1.09 |
| RUNNING + no news | 2084 | 52.8 | 0.06 | 0.37 | 1.1 |
| STARTING + RVOL ≥ 1.5 | 1312 | 53.6 | 0.07 | 0.43 | 1.26 |
| STARTING 09:30–10:00 | 1174 | 57.4 | 0.11 | 0.5 | 1.45 |
| STARTING 10:00–12:00 | 1395 | 49.7 | 0 | 0.34 | 0.91 |
| STARTING 12:00–13:30 | 812 | 49.5 | 0.02 | 0.26 | 0.94 |
| STARTING 13:30–15:15 | 750 | 48.7 | 0.02 | 0.17 | 0.89 |
| STARTING score ≥ 8 | 1302 | 54 | 0.06 | 0.43 | 1.2 |
| STARTING with NIFTY side | 2845 | 53.6 | 0.06 | 0.35 | 1.09 |
| STARTING against NIFTY | 1286 | 47.4 | 0 | 0.32 | 1.11 |
| STARTING UP | 2363 | 58.4 | 0.11 | 0.37 | 1.26 |
| STARTING DOWN | 1768 | 42.8 | -0.06 | 0.29 | 0.86 |
| (hindsight) STARTING that later reached RUNNING | 2084 | 67.1 | 0.19 | 0.5 | 2.44 |
| (hindsight) STARTING that never reached RUNNING | 2047 | 36 | -0.11 | 0.18 | 0.31 |
| RANDOM (same exits) | 12369 | 50.5 | 0.01 | — | 0.91 |

## By month (Trend PF) — stability check
| Group | 2026-10 | 2026-11 |
|---|---|---|
| STARTING alert | 1.07 (n 1592) | 1.11 (n 2539) |
| RUNNING alert (entry at RUNNING) | 0.98 (n 895) | 1.21 (n 1189) |
| STARTING + news before | — | — |
| STARTING + news only after | — | — |
| STARTING + no news | 1.07 (n 1592) | 1.11 (n 2539) |
| RUNNING + news before | — | — |
| RUNNING + no news | 0.98 (n 895) | 1.21 (n 1189) |
| STARTING + RVOL ≥ 1.5 | 1.28 (n 480) | 1.25 (n 832) |
| STARTING 09:30–10:00 | 1.61 (n 430) | 1.36 (n 744) |
| RANDOM | 0.94 | 0.89 |
