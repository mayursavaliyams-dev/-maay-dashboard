# T241 — index option 1-min set: audit findings — 2026-10-15 08:1x IST

Tables: reports/s3/options-audit-2026-10-15.md (+ .json), made by `node backtest-s3/audit-options.js`.
Window: all 4,718 files in data-s3/ro1 (complete since 2026-10-14 19:55); underlying sessions from data.js minutes
(data-s3/min1 + bt-data index 1-min, ends 2026-10-12), weekend mock dates left out. 0 Dhan calls. No file was changed,
no frozen rule was changed.

## 1. Stitched 504 files (68) — clean

| Check | Result |
|---|---|
| pieces consecutive and covering from → to | 68 of 68 |
| a session missing inside a stitched file | 0 of 1,417 expected file-days |
| minutes out of order | 0 |

The 3-day / single-day piece fix (f6dbcb7b) joined its pieces with no gap. The duplicate minutes below are in
SENSEX September 2025 files, stitched and whole alike: they come from Dhan's answer, not from stitching.

## 2. SENSEX September 2025: two series in the same minute — NEW, Measured

All 14 SENSEX files for 2025-09 (at least 4 of them stitched) hold 4,736 duplicate minutes, all on 4 sessions: 2025-09-19,
09-23, 09-24, 09-25 (CE ATM: 500 / 469 / 457 / 421 bars instead of 375). 4,065 of these pairs carry different
strikes. 671 carry the SAME strike, and 664 of those have a different price. So Dhan's "nearest expiry" series
gives two contracts for one strike in one minute. Grade: Measured (the files). Which expiries they are: Unknown,
because the files do not carry the expiry. Estimated cause: the SENSEX weekly expiry-day change in September 2025.

Readers: options.js `loadYear` keys a minute by strike, and the last row wins. So on those 4 days a held strike can
jump between two contracts.

Effect on published numbers, measured by dropping those 4 SENSEX dates from the stored 10-14 result files:

| Study | Rows on the 4 dates | PF all → without |
|---|---|---|
| ORB+EMA index options (T190), 6 variants | 27 of 34,194 | ORB3-A 0.6968 → 0.6973 · ORB3-B 0.6307 → 0.6305 · ORB15-A 0.7219 → 0.7225 · ORB15-B 0.6750 → 0.6757 · ORB30-A 0.7475 → 0.7484 · ORB30-B 0.6707 → 0.6724 |
| squeeze options (T191), study A | 15 of 24,137 | SQZ-5 0.6616 → 0.6611 · SQZ-3 0.6656 → 0.6658 |
| H2 options (T192), study B | 0 | — |
| E2 expiry 5X (T213) | 0 (SENSEX is not in E2) | — |

The largest move is 0.0017 PF. Every verdict stays NO EDGE, and no published 2-decimal number changes, so by the
T241 rule there is no re-run. A future SENSEX option study should drop or de-duplicate these 4 dates. That would
be a new trials-ledger row, not a change to a frozen run.

## 3. Empty answers after a series started — wider than the 10-13 note

| Index | Empty files | Before the series' first bar | After it (HOLE) |
|---|---|---|---|
| NIFTY | 14 | 14 | 0 |
| BANKNIFTY | 28 | 28 | 0 |
| FINNIFTY | 30 | 28 | 2 (PE ATM+3, 2021-08 and 2021-09) |
| MIDCPNIFTY | 218 | 28 | 190 |
| SENSEX | 322 | 322 | 0 |

MIDCPNIFTY: the 10-13 note (reports/s3/options-coverage-2026-10-13.md) looked at ATM only and found the 3 PE-ATM
holes (2022-01-26 window, 2022-05, 2022-06). These are still there. In addition, ATM±1/±2/±3 are EMPTY for every
month from 2022-01 to 2023-04 (187 files, 15–16 per series). Before May 2023 Dhan has only the ATM series for
MIDCPNIFTY. The ORB/squeeze readers price only the strike that is ATM at entry, so this only matters when that
strike stops being ATM later in the trade.

## 4. Sessions with no option bar inside a non-empty file

| Index | Missing file-days | Where |
|---|---|---|
| NIFTY | 0 of 21,518 | — |
| BANKNIFTY | 14 of 18,018 | 2021-09-20, all 14 series (whole day missing on Dhan) |
| FINNIFTY | 1,144 of 17,978 | 2021-08 → 2022-09 (thin early series; 27 days with ≥ 12 of 14 series missing), 7 in 2026-08/09 |
| MIDCPNIFTY | 815 of 12,671 | 2022-02 → 2023-06; ATM CE/PE 245 + 242; 2023-05 has 17 days with ≥ 12 series missing |
| SENSEX | 29 of 11,872 | 2023-05 → 2023-07 (first weeks after the BSE relaunch) |

options.js reports a trade with no premium at the entry minute as `unmeasured`, never as a win or a loss. The stored
ORB options file already shows it: 2,137 of the 3,009 FINNIFTY (< 2022-10) and MIDCPNIFTY (< 2023-05) trades are
unmeasured. The published "measured" counts (25,168 of 37,941 in T190) already exclude them.

## 5. Option bars on a date with no underlying session

Every case is 2026-10-13 or 2026-10-14 (14–15 files per index). The option months were fetched on 10-13 and 10-14,
and the underlying 1-min set used by the studies ends 2026-10-12. This is not a data defect.

## Decision

T241 → REVIEW. Stitching: clean. New defect: SENSEX 2025-09 duplicate series on 4 days. It changes PF by ≤ 0.0017,
so the verdicts are unchanged and nothing is re-run. MIDCPNIFTY's non-ATM strikes do not exist before 2023-05, and
early FINNIFTY/MIDCPNIFTY days are thin. Both are already counted as unmeasured.
