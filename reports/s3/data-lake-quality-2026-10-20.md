# DATA LAKE quality — coverage (T252) — 2026-10-20

Generated 2026-10-20T18:59:27+05:30 by backtest-s3/lake/quality.js (read-only, 0 network, 0 Dhan calls). Same numbers as the .json next to this file (docs/261 §1 shape).

**PARTIAL — T250/T251 in progress: cm asked through 2014-08-29 of 2014-08-31; mto asked through 2014-08-29 of 2014-08-31**

Sessions = NIFTY daily (Dhan) ∪ days with an NSE fo file. A dataset is measured only from its start to the last day already asked / built; later days are "not fetched yet", not gaps. pct = days ÷ expected × 100; "—" = outside the dataset's measured span.

| Dataset | Layer | Through | 2012 | 2013 | 2014 | 2015 | 2016 | 2017 | 2018 | 2019 | 2020 | 2021 | 2022 | 2023 | 2024 | 2025 | 2026 |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| fo | raw | 2026-10-14 | 100 (251/251) | 99.6 (249/250) | 100 (244/244) | 100 (248/248) | 100 (247/247) | 100 (248/248) | 100 (246/246) | 100 (245/245) | 100 (252/252) | 99.6 (247/248) | 100 (248/248) | 100 (246/246) | 100 (249/249) | 100 (249/249) | 100 (194/194) |
| cm | raw | 2014-08-29 | 100 (251/251) | 100 (250/250) | 100 (164/164) | — | — | — | — | — | — | — | — | — | — | — | — |
| mto | raw | 2014-08-29 | 100 (251/251) | 100 (250/250) | 100 (164/164) | — | — | — | — | — | — | — | — | — | — | — | — |
| poi | raw | 2026-10-14 | 100 (251/251) | 99.6 (249/250) | 100 (244/244) | 100 (248/248) | 99.6 (246/247) | 100 (248/248) | 100 (246/246) | 100 (245/245) | 100 (252/252) | 100 (248/248) | 100 (248/248) | 100 (246/246) | 100 (249/249) | 100 (249/249) | 100 (194/194) |
| ban | raw | 2026-10-14 | 100 (251/251) | 100 (250/250) | 100 (244/244) | 100 (248/248) | 100 (247/247) | 100 (248/248) | 100 (246/246) | 100 (245/245) | 100 (252/252) | 100 (248/248) | 100 (248/248) | 100 (246/246) | 100 (249/249) | 99.6 (248/249) | 100 (194/194) |
| cash_daily | L1 | 2012-05-09 | 97.8 (88/90) | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| fut_daily | L1 | 2022-12-30 | 100 (251/251) | 99.6 (249/250) | 100 (244/244) | 100 (248/248) | 100 (247/247) | 100 (248/248) | 100 (246/246) | 100 (245/245) | 100 (252/252) | 99.6 (247/248) | 100 (248/248) | — | — | — | — |
| opt_daily | L1 | 2022-12-30 | 100 (251/251) | 99.6 (249/250) | 100 (244/244) | 100 (248/248) | 100 (247/247) | 100 (248/248) | 100 (246/246) | 100 (245/245) | 100 (252/252) | 99.6 (247/248) | 100 (248/248) | — | — | — | — |
| participant_oi | L1 | 2012-01-07 | 100 (6/6) | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| index_vix | L1 | 2026-10-09 | 100 (251/251) | 100 (250/250) | 100 (244/244) | 100 (248/248) | 100 (247/247) | 100 (248/248) | 100 (246/246) | 100 (245/245) | 100 (252/252) | 100 (248/248) | 100 (248/248) | 100 (246/246) | 100 (249/249) | 100 (249/249) | 100 (191/191) |

## Calendar check (inside the range both sources cover)

- fo file but no NIFTY daily bar: none
- NIFTY daily bar but no fo file: 2013-10-09, 2021-03-30

## Gaps (sessions without data, oldest first)

- **fo** (2): 2013-10-09 archive 404; 2021-03-30 archive 404
- **poi** (2): 2013-10-09 archive 404; 2016-02-10 archive 404
- **ban** (1): 2025-05-06 archive 404
- **cash_daily** (2): 2012-03-03 not asked (no file, no absent answer); 2012-04-28 not asked (no file, no absent answer)
- **fut_daily** (2): 2013-10-09 not asked (no file, no absent answer); 2021-03-30 not asked (no file, no absent answer)
- **opt_daily** (2): 2013-10-09 not asked (no file, no absent answer); 2021-03-30 not asked (no file, no absent answer)

Notes:

- "not asked" on a weekend session: fetch-archives.js asks cm / mto / poi / ban for a weekend date only when that day's fo file already exists; cm / mto ran BEFORE fo reached those dates → re-run `--kinds cm,mto` once fo is complete (resume-safe: only the unasked days are requested).
- index_vix is part of the session calendar (NIFTY daily) → 100 % by construction; it says nothing about other symbols in that table.
- Not in this report yet (DATA-LAKE.md §5, after T251 L2): outliers, adjustment check, UDiFF seam, survivorship.
