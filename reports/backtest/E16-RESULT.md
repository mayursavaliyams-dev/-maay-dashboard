# E16 RESULT — LATE window / side split / phone top-10 (S3, backtest only)

Source of truth: `reports/s3/E16-RESULT.json` (commit c9907cd4f, run 2026-11-25 night job). Pre-registration: `reports/backtest/E16-PREREG.md` (frozen cde6ea496, before the run).
This Markdown is a rendering of that JSON written 2026-11-27 19:0x IST; no re-run, no re-tuning.

Window 2025-11-24 .. 2026-11-23 (247 sessions, 220 stocks), seed 1416. Trade model as E12b: next 1-min open, stop 0.5×ATR14, exit 15:15, cost 0.06 %. Underlying only.

## Verdicts
- H1: FAIL
- H2 UP: FAIL
- H2 DOWN: FAIL (PUT side NO EDGE)
- H3: FAIL (no rank passes)

## Table

| id | label | gated | n | win % | PF | random p95 | months + | verdict | gate fails |
|---|---|---|---|---|---|---|---|---|---|
| E16-H1 | LATE STARTING RVOL>=3, 11:00-15:00 | yes | 903 | 50.3 | 1.15 | 0.97 | 69 % | NO EDGE | PF<1.3, months<70% |
| E16-H1-ref | LATE STARTING RVOL>=3, 10:00-15:00 (current) | ref | 1345 | 48.7 | 1.05 | 0.97 | 46 % | NO EDGE | PF<1.3, months<70% |
| E16-H2-UP | ONE-SIDE lane UP | yes | 3289 | 44.8 | 1.06 | 0.96 | 69 % | NO EDGE | PF<1.3, months<70% |
| E16-H2-DOWN | ONE-SIDE lane DOWN | yes | 3057 | 46.8 | 1.04 | 0.99 | 46 % | NO EDGE | PF<1.3, months<70% |
| E16-H3-ALL | ONE-SIDE all alerts (reference) | ref | 6344 | 45.7 | 1.05 | 0.95 | 62 % | NO EDGE | PF<1.3, months<70% |
| E16-H3a | ONE-SIDE top-10/day rank (a) | yes | 2447 | 46.1 | 1.07 | 0.99 | 62 % | NO EDGE | PF<1.3, months<70% |
| E16-H3b | ONE-SIDE top-10/day rank (b) | yes | 2447 | 45.5 | 1.06 | 0.99 | 69 % | NO EDGE | PF<1.3, months<70% |
| E16-H3c | ONE-SIDE top-10/day rank (c) | yes | 2447 | 45.7 | 1.10 | 0.99 | 69 % | NO EDGE | PF<1.3, months<70% |
| E16-H3d | ONE-SIDE top-10/day rank (d) | yes | 2447 | 45.6 | 1.10 | 0.98 | 69 % | NO EDGE | PF<1.3, months<70% |

Skipped: noBars0915 2, noLevels 0, gapOver20 504, banUnknownDays 26, banned 274, noEntryBar 20.

Gate (pre-registered): PF ≥ 1.3, n ≥ 100, beats random p95, ≥ 70 % months positive. Every hypothesis FAILED → NO EDGE; no live rule change proposed.

Count note (traced 2026-11-27 19:0x from data-s3/ckpt/e16-2025-11-24_2026-11-23-r1000.jsonl, read-only): UP 3289 + DOWN 3057 = 6346 vs ALL 6344.
The "first alert per symbol per day" rule runs per set (e16-run.js lines 50-51). On 2 symbol-days a stock had a ONE-SIDE UP and a later
DOWN alert (2026-01-21 MUTHOOTFIN, 2026-10-23 SRF): ALL keeps only the first, UP and DOWN each keep theirs. Expected by design; no bug, verdicts unchanged.
