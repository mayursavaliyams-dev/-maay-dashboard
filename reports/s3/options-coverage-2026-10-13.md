# S3 — index option premiums (Dhan rollingoption): what is missing and why — 2026-10-13 21:3x IST

Window: every file in data-s3/ro1 at 21:3x IST (3,631 files; the night chain is still adding tier-3 files).
Dhan calls for this note: 3 (s3-probe504, counted in data/api-calls/2026-10-13.json); everything else is local.

## 1. Empty answers (600 of 3,631 files) — the series did not exist on Dhan for that window

ATM (offset 0) CE/PE, first month with data vs months that came back empty:

| Index | Empty ATM months | First month with data | Reading |
|---|---|---|---|
| NIFTY | 2020-07 | 2020-08 | matches the measured rollingoption start (~2020-Q3) |
| BANKNIFTY | 2021-06, 2021-07 | 2021-08 | Dhan history starts 2021-08 |
| FINNIFTY | 2021-06, 2021-07 | 2021-08 | same |
| MIDCPNIFTY | 2021-12, 2022-01 (to the 25th) | 2022-01-26 | series listed 2022-01-24; also PE-only holes 2022-01-26 window, 2022-05, 2022-06 (CE has data) |
| SENSEX | every month 2021-06 → 2023-04 | 2023-05 | BSE relaunched SENSEX weekly options in May 2023 |

Empty answers are stored (never guessed around); a trade on those dates is reported as "unmeasured" by options.js,
not as a loss or a win. The MIDCPNIFTY PE-only holes (3 windows) are a Dhan gap, not a rule effect: Grade Measured
(the files), cause Unknown.

## 2. Failed requests (504) — fixed for the rest of tonight

166 tasks failed with HTTP 504 by 21:30, 0 recovered by a plain retry inside the pass. 136 of them are tier 1/2
(ATM/±1): NIFTY 29, BANKNIFTY 26, SENSEX 41, FINNIFTY 23, MIDCPNIFTY 17 — 122 of the 136 in 2025–2026 weekly months.

MEASURED (backtest-s3/probe-504.js, data-s3/probe-504-2026-10-13.json), NIFTY CE ATM, WEEK, 2026-03:

| Window | HTTP | Bars | Time |
|---|---|---|---|
| 2026-03-01 → 2026-03-31 (whole month) | 504 | 0 | 30.1 s (gateway timeout) |
| 2026-03-01 → 2026-03-15 | 200 | 3,375 | 3.7 s |
| 2026-03-16 → 2026-03-31 | 200 | 3,746 | 12.4 s |

Change (2812657b): on a 504, backtest-s3/fetch-options.js asks the two halves and stores ONE file under the same name
(field `split`), so every reader is unchanged. Cost per such task: 3 counted calls instead of 1. The running chain
spawns fetch-options.js fresh for each re-run, so the new code applies from its next re-run (after the current
tier-3 pass, Estimated ~22:30), with 3 re-runs allowed before 08:00. n = 1 probe: whether every failed month splits
cleanly is Unknown until the re-run logs (`504 → 2 halves OK`) are read.
