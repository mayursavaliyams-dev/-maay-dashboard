# S3 global trials ledger

Rule: every evaluated decision row counts, sensitivities included. Deflated Sharpe of any S3 study uses N = the total at the time of its run.

**Total trials: 35**

| Study | Trials |
|---|---|
| ORB+EMA v1 | 6 |
| Squeeze A | 16 |
| H2 index | 9 |
| E1 earnings straddles | 2 |
| H2 stocks (T205) | 2 |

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
