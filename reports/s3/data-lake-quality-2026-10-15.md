# DATA LAKE quality — coverage (T252) — 2026-10-15

Generated 2026-10-15T18:21:14+05:30 by backtest-s3/lake/quality.js (read-only, 0 network, 0 Dhan calls). Same numbers as the .json next to this file (docs/261 §1 shape).

**PARTIAL — T250/T251 in progress: fo asked through 2012-09-09 of 2026-10-14; cm asked through 2014-08-29 of 2014-08-31; mto asked through 2014-08-29 of 2014-08-31; poi asked through 2012-09-08 of 2026-10-14; ban asked through 2012-09-08 of 2026-10-14**

Sessions = NIFTY daily (Dhan) ∪ days with an NSE fo file. A dataset is measured only from its start to the last day already asked / built; later days are "not fetched yet", not gaps. pct = days ÷ expected × 100; "—" = outside the dataset's measured span.

| Dataset | Layer | Through | 2012 | 2013 | 2014 | 2015 | 2016 | 2017 | 2018 | 2019 | 2020 | 2021 | 2022 | 2023 | 2024 | 2025 | 2026 |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| fo | raw | 2012-09-09 | 100 (176/176) | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| cm | raw | 2014-08-29 | 98.8 (248/251) | 99.2 (248/250) | 99.4 (163/164) | — | — | — | — | — | — | — | — | — | — | — | — |
| mto | raw | 2014-08-29 | 98.8 (248/251) | 99.2 (248/250) | 99.4 (163/164) | — | — | — | — | — | — | — | — | — | — | — | — |
| poi | raw | 2012-09-08 | 100 (176/176) | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ban | raw | 2012-09-08 | 100 (176/176) | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| cash_daily | L1 | 2012-05-09 | 97.8 (88/90) | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| fut_daily | L1 | 2012-01-07 | 100 (6/6) | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| opt_daily | L1 | 2012-01-07 | 100 (6/6) | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| participant_oi | L1 | 2012-01-07 | 100 (6/6) | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| index_vix | L1 | 2026-10-09 | 100 (251/251) | 100 (250/250) | 100 (244/244) | 100 (248/248) | 100 (247/247) | 100 (248/248) | 100 (246/246) | 100 (245/245) | 100 (252/252) | 100 (248/248) | 100 (248/248) | 100 (246/246) | 100 (249/249) | 100 (249/249) | 100 (191/191) |

## Calendar check (inside the range both sources cover)

- fo file but no NIFTY daily bar: none
- NIFTY daily bar but no fo file: none

## Gaps (sessions without data, oldest first)

- **cm** (6): 2012-03-03 not asked (no file, no absent answer); 2012-04-28 not asked (no file, no absent answer); 2012-09-08 not asked (no file, no absent answer); 2013-05-11 not asked (no file, no absent answer); 2013-11-03 not asked (no file, no absent answer); 2014-03-22 not asked (no file, no absent answer)
- **mto** (6): 2012-03-03 not asked (no file, no absent answer); 2012-04-28 not asked (no file, no absent answer); 2012-09-08 not asked (no file, no absent answer); 2013-05-11 not asked (no file, no absent answer); 2013-11-03 not asked (no file, no absent answer); 2014-03-22 not asked (no file, no absent answer)
- **cash_daily** (2): 2012-03-03 not asked (no file, no absent answer); 2012-04-28 not asked (no file, no absent answer)

Notes:

- "not asked" on a weekend session: fetch-archives.js asks cm / mto / poi / ban for a weekend date only when that day's fo file already exists; cm / mto ran BEFORE fo reached those dates → re-run `--kinds cm,mto` once fo is complete (resume-safe: only the unasked days are requested).
- index_vix is part of the session calendar (NIFTY daily) → 100 % by construction; it says nothing about other symbols in that table.
- Not in this report yet (DATA-LAKE.md §5, after T251 L2): outliers, adjustment check, UDiFF seam, survivorship.
