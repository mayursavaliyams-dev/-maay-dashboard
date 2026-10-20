# DATA LAKE quality — coverage (T252) — 2026-10-20

Generated 2026-10-20T19:44:33+05:30 by backtest-s3/lake/quality.js (read-only, 0 network, 0 Dhan calls). Same numbers as the .json next to this file (docs/261 §1 shape).

**complete**

Sessions = NIFTY daily (Dhan) ∪ days with an NSE fo file. A dataset is measured only from its start to the last day already asked / built; later days are "not fetched yet", not gaps. pct = days ÷ expected × 100; "—" = outside the dataset's measured span.

| Dataset | Layer | Through | 2012 | 2013 | 2014 | 2015 | 2016 | 2017 | 2018 | 2019 | 2020 | 2021 | 2022 | 2023 | 2024 | 2025 | 2026 |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| fo | raw | 2026-10-14 | 100 (251/251) | 99.6 (249/250) | 100 (244/244) | 100 (248/248) | 100 (247/247) | 100 (248/248) | 100 (246/246) | 100 (245/245) | 100 (252/252) | 99.6 (247/248) | 100 (248/248) | 100 (246/246) | 100 (249/249) | 100 (249/249) | 100 (194/194) |
| cm | raw | 2014-08-29 | 100 (251/251) | 100 (250/250) | 100 (164/164) | — | — | — | — | — | — | — | — | — | — | — | — |
| mto | raw | 2014-08-29 | 100 (251/251) | 100 (250/250) | 100 (164/164) | — | — | — | — | — | — | — | — | — | — | — | — |
| poi | raw | 2026-10-14 | 100 (251/251) | 99.6 (249/250) | 100 (244/244) | 100 (248/248) | 99.6 (246/247) | 100 (248/248) | 100 (246/246) | 100 (245/245) | 100 (252/252) | 100 (248/248) | 100 (248/248) | 100 (246/246) | 100 (249/249) | 100 (249/249) | 100 (194/194) |
| ban | raw | 2026-10-14 | 100 (251/251) | 100 (250/250) | 100 (244/244) | 100 (248/248) | 100 (247/247) | 100 (248/248) | 100 (246/246) | 100 (245/245) | 100 (252/252) | 100 (248/248) | 100 (248/248) | 100 (246/246) | 100 (249/249) | 99.6 (248/249) | 100 (194/194) |
| cash_daily | L1 | 2026-10-19 | 100 (251/251) | 100 (250/250) | 100 (244/244) | 99.6 (247/248) | 99.6 (246/247) | 100 (248/248) | 100 (246/246) | 99.6 (244/245) | 99.2 (250/252) | 99.6 (247/248) | 100 (248/248) | 99.6 (245/246) | 98.8 (246/249) | 99.6 (248/249) | 99.5 (193/194) |
| fut_daily | L1 | 2026-10-14 | 100 (251/251) | 99.6 (249/250) | 100 (244/244) | 100 (248/248) | 100 (247/247) | 100 (248/248) | 100 (246/246) | 100 (245/245) | 100 (252/252) | 99.6 (247/248) | 100 (248/248) | 100 (246/246) | 100 (249/249) | 100 (249/249) | 100 (194/194) |
| opt_daily | L1 | 2026-10-14 | 100 (251/251) | 99.6 (249/250) | 100 (244/244) | 100 (248/248) | 100 (247/247) | 100 (248/248) | 100 (246/246) | 100 (245/245) | 100 (252/252) | 99.6 (247/248) | 100 (248/248) | 100 (246/246) | 100 (249/249) | 100 (249/249) | 100 (194/194) |
| participant_oi | L1 | 2026-10-14 | 100 (251/251) | 99.6 (249/250) | 100 (244/244) | 100 (248/248) | 99.6 (246/247) | 100 (248/248) | 100 (246/246) | 100 (245/245) | 100 (252/252) | 100 (248/248) | 100 (248/248) | 100 (246/246) | 100 (249/249) | 100 (249/249) | 100 (194/194) |
| index_vix | L1 | 2026-10-09 | 100 (251/251) | 100 (250/250) | 100 (244/244) | 100 (248/248) | 100 (247/247) | 100 (248/248) | 100 (246/246) | 100 (245/245) | 100 (252/252) | 100 (248/248) | 100 (248/248) | 100 (246/246) | 100 (249/249) | 100 (249/249) | 100 (191/191) |

## Calendar check (inside the range both sources cover)

- fo file but no NIFTY daily bar: none
- NIFTY daily bar but no fo file: 2013-10-09, 2021-03-30

## Gaps (sessions without data, oldest first)

- **fo** (2): 2013-10-09 archive 404; 2021-03-30 archive 404
- **poi** (2): 2013-10-09 archive 404; 2016-02-10 archive 404
- **ban** (1): 2025-05-06 archive 404
- **cash_daily** (12): 2015-02-28 no L1 row — no bt-data/bhav-equity file that day; 2016-10-30 no L1 row — no bt-data/bhav-equity file that day; 2019-10-27 no L1 row — no bt-data/bhav-equity file that day; 2020-02-01 no L1 row — no bt-data/bhav-equity file that day; 2020-11-14 no L1 row — no bt-data/bhav-equity file that day; 2021-03-30 no L1 row — no bt-data/bhav-equity file that day; 2023-11-12 no L1 row — no bt-data/bhav-equity file that day; 2024-01-20 no L1 row — no bt-data/bhav-equity file that day; 2024-03-02 no L1 row — no bt-data/bhav-equity file that day; 2024-05-18 no L1 row — no bt-data/bhav-equity file that day; 2025-02-01 no L1 row — no bt-data/bhav-equity file that day; 2026-02-01 no L1 row — no bt-data/bhav-equity file that day
- **fut_daily** (2): 2013-10-09 no L1 row — raw fo archive 404; 2021-03-30 no L1 row — raw fo archive 404
- **opt_daily** (2): 2013-10-09 no L1 row — raw fo archive 404; 2021-03-30 no L1 row — raw fo archive 404
- **participant_oi** (2): 2013-10-09 no L1 row — raw poi archive 404; 2016-02-10 no L1 row — raw poi archive 404

## L2 checks (seam, survivorship, outliers — backtest-s3/lake/l2_checks.py)

**Legacy → UDiFF seam** (2024-07-05 vs 2024-07-08): FUTSTK symbols on both days 181, only legacy 0, only UDiFF 0; rows fut_daily 557 → 557, opt_daily 33373 → 33833; near-future close move median 1.07 %, max 4.79 %.
Lot: legacy lot is INFERRED (value ÷ contracts × settle), UDiFF lot is STATED — same on 157 of 181 stocks; differ: ABCAPITAL 5425→5400, ABFRL 2625→2600, ASHOKLEY 4975→5000, ASTRAL 366→367, BANKBARODA 2900→2925, BERGEPAINT 1325→1320, BIOCON 2475→2500, CANBK 6725→6750, FEDERALBNK 4950→5000, GAIL 4550→4575, GMRINFRA 11275→11250, GUJGASLTD 1225→1250, HINDCOPPER 2625→2650, IDEA 40225→40000, IDFCFIRSTB 7525→7500, INDUSTOWER 3425→3400, LAURUSLABS 1675→1700, LTF 4425→4462, MOTHERSON 7075→7100, NATIONALUM 3725→3750 …. → an inferred lot is close, not exact: use it for size only, never as a key.

**Survivorship** (fo_membership to 2026-10-14): 450 stocks were ever in F&O; 237 LEFT (kept for their F&O dates, never dropped), 213 still in. A renamed symbol (e.g. MCDOWELL-N → UNITDSPR) counts as one left + one new — no rename map yet. Per year: 2012 230, 2013 157, 2014 148, 2015 166, 2016 179, 2017 218, 2018 211, 2019 202, 2020 153, 2021 197, 2022 203, 2023 192, 2024 231, 2025 258, 2026 225.

**Outliers** (|close / previous own close - 1| >= 25 %, F&O stock-days, raw prices, previous close <= 5 calendar days back): 264 of 651534 stock-days (201 down, 63 up); 55 jumps not compared (previous close > 5 days back = stock re-entered F&O). Flagged only, never fixed; explained 121 of 264 (a VERIFIED L2 corp_actions row that day (option re-pricing)); unexplained down 80 = real moves or actions the rule could not verify; real moves are in the list too. Full list in the .json (checks.outliers.rows).

**corp_actions (L2)** (raw close moved >= 15 %; option ladder re-priced by the factor with OI carried (corp-actions.js judge)): 828 candidates → NOT_ADJUSTED 687, VERIFIED 131, UNCLEAR 10; VERIFIED factors: 0.5 ×55, 0.2 ×22, 0.6667 ×17, 0.1 ×12, 0.3333 ×8, 0.75 ×7, 0.8 ×4, 0.8145 ×1, 0.25 ×1, 0.7501 ×1, 0.4 ×1, 0.7692 ×1, 0.8333 ×1. kind (split / bonus) is NULL — a factor alone cannot tell them apart.

**Adjustment check** (cash_adjusted = cash_daily × the VERIFIED factors after each date; ex-date open inside [previous low x 0.9, previous high x 1.1]): 131 verified actions — inside with RAW previous prices 0, with ADJUSTED 131.

Notes:

- "not asked" on a weekend session: fetch-archives.js asks cm / mto / poi / ban for a weekend date only when that day's fo file already exists (the 6 cm / mto weekend sessions 2012–2014 were asked 2026-10-19).
- An archive 404 can be asked once more with `fetch-archives.js --kinds <k> --from D --to D --reask` (a file then → stored, absent row removed).
- cash_daily has TWO universes: 2012-01 → 2014-08 raw cm = every EQ symbol (~1,400 a day); 2014-09 → = bt-data/bhav-equity, S1's parse = F&O stocks only (~140–220 a day). Fine for F&O-stock studies; a count across all listed stocks is not comparable across the seam. Its post-2014 gaps are sessions with no bhav-equity file (weekend special sessions: budget / muhurat / DR drills).
- index_vix is part of the session calendar (NIFTY daily) → 100 % by construction; it says nothing about other symbols in that table.
- Not in this report yet (DATA-LAKE.md §5): the adjustment check and "explained" outliers — both need L2 corp_actions (verified by option re-pricing on opt_daily) and cash_adjusted, not built yet.
