# S3 — stock corporate actions + price basis of the Dhan 1-min history (T194 / T195)

Run: 2026-10-13 19:18–19:4x IST, scheduled EF5X-S3-LOOP run. **0 Dhan calls** (local files only).
Window: the stock 1-min windows fetched so far (60 of 110 symbols have data, 55 complete; 2017-04 → 2026-10-12),
NSE stock-option bhavcopy `bt-data/bhav-stocks` (2014-09 → 2026-10-12, ±10 % strike band), NSE equity bhavcopy
`bt-data/bhav-equity` (raw closes). No strategy result is in this report; no published number changes (see §4).

## 1. Which overnight gaps are real splits / bonuses — exchange evidence (T194)

Rule (backtest-s3/corp-actions.js, written before looking at the verdicts): on an ex-date NSE re-prices every open stock
option — the strike ladder of an expiry that already traded the day before is multiplied by the adjustment factor and
the open interest carries over. A plain price move keeps the old strikes. Per gap ≥ 15 % from the data-quality audit:
previous real F&O session (so a mock Saturday is skipped), every expiry on both days. VERIFIED = ≥ 60 % of ex-date
strikes equal an old strike × f (±0.2 %), ≤ 30 % unchanged, ≥ 5 pairs, OI carried (within ×/÷ 3) on ≥ 50 %. A usual
split/bonus ratio wins when it matches ≥ 90 % as many strikes as the best free ratio (the ±10 % band shifts a fine new
ladder by one step — HDFCBANK 2019: 0.5046 matched 88, the true 0.5 matched 84).

| Symbol | Ex-date | Prev F&O day | Gap ratio | Verdict | Factor | Pairs | mF | m1 | OI kept | Board meeting (context) |
|---|---|---|---|---|---|---|---|---|---|---|
| HCLTECH | 2019-12-05 | 2019-12-04 | 0.5012 | VERIFIED | 0.5 | 44 | 1 | 0 | 1 | — |
| HDFCBANK | 2019-09-19 | 2019-09-18 | 0.5027 | VERIFIED | 0.5 | 84 | 0.955 | 0 | 0.983 | — |
| HINDPETRO | 2017-07-11 | 2017-07-10 | 0.6636 | VERIFIED | 0.6667 | 40 | 1 | 0 | 1 | — |
| INFY | 2018-09-04 | 2018-09-03 | 0.5027 | VERIFIED | 0.5 | 52 | 0.867 | 0 | 0.885 | — |
| LT | 2017-07-13 | 2017-07-12 | 0.6695 | VERIFIED | 0.6667 | 64 | 0.889 | 0 | 0.974 | — |
| M&M | 2017-12-21 | 2017-12-20 | 0.4999 | VERIFIED | 0.5 | 48 | 0.857 | 0 | 0.923 | 2017-11-10 Result/Bonus |
| TCS | 2018-05-31 | 2018-05-30 | 0.4944 | VERIFIED | 0.5 | 56 | 1 | 0 | 0.981 | — |
| YESBANK | 2017-09-21 | 2017-09-20 | 0.1998 | VERIFIED | 0.2 | 76 | 1 | 0 | 0.964 | 2017-07-26 Results/Stock Split |
| ICICIBANK | 2022-04-11 | 2022-04-08 | 1.1575 | NOT_ADJUSTED | — | 12 | 0.2 | 1 | — | — (mock Saturday 2022-04-09 before it) |
| RELIANCE | 2021-08-09 | 2021-08-06 | 0.806 | NOT_ADJUSTED | — | 8 | 0.095 | 0.952 | — | — (mock Saturday 2021-08-07) |
| TATAMOTORS | 2019-10-29 | 2019-10-25 | 1.2032 | NOT_ADJUSTED | — | 4 | 0.143 | 0 | — | — (real move) |
| TATAMOTORS | 2021-08-09 | 2021-08-06 | 0.8014 | NOT_ADJUSTED | — | 4 | 0.111 | 0.889 | — | — (mock Saturday 2021-08-07) |
| TATAMOTORS | 2025-10-14 | 2025-10-13 | 0.6016 | UNCLEAR | (0.6) | 12 | 0.375 | 0 | 0.364 | — (demerger; contracts not carried as a split) |
| YESBANK | 2019-04-30 | 2019-04-26 | 0.7378 | UNCLEAR | (0.75) | 4 | 0.5 | 0 | 0.5 | — (results crash; 1-min has a hole 04-25/26) |
| YESBANK | 2020-03-27 | 2020-03-26 | 1.1528 | NOT_ADJUSTED | — | 0 | 0 | 0.5 | — | — (reconstruction rally) |
| YESBANK | 2020-07-23 | 2020-07-22 | 0.7956 | NO_FO_DATA | — | — | — | — | — | — (FPO; stock out of F&O then) |

Result: exactly the 8 gaps the audit called "true splits/bonuses" are VERIFIED, each at the usual factor; the FPO, the
three mock-Saturday gaps and the real moves are not. The board-meeting file names only 2 of the 8 (purpose text there
is often just "Results"), so it is context, not evidence. Output: `data-s3/corp-actions.json`.

## 2. Price basis of the Dhan stock 1-min history (T195, NEW finding)

`backtest-s3/price-basis.js --all --every 20`: 1-min last close ÷ NSE equity bhav close on every 20th session.
**47 of 60 stocks are raw (ratio 1 ± 2 %); 13 are on a MIXED basis** — Dhan back-adjusted some later corporate
actions over the whole history and left older ones raw (the 8 gaps of §1 are exactly the raw ones):

| Symbol | 1-min ÷ exchange close (segments) |
|---|---|
| ANGELONE | 2024-12-16 → 2026-01-01 ×0.0999 |
| BPCL | 2017-04-03 → 2017-06-30 ×0.3341 · 2017-07-28 → 2022-12-27 ×0.4983 · 2025-01-08 → ×0.9984 |
| DRREDDY | 2017-04-03 → 2024-10-21 ×0.1996 · 2024-11-19 → ×1 |
| HDFCBANK | 2017-04-03 → 2025-08-25 ×0.4992 · 2025-09-23 → ×1.0013 |
| HINDPETRO | 2017-04-03 → 2021-01-01 ×0.6671 (and the 2017-07 bonus left raw = the §1 gap) |
| IBULHSGFIN | 2017-04-03 → 2022-12-30 ×0.8911 |
| KOTAKBANK | 2017-04-03 → 2025-12-19 ×0.1996 · 2026-01-20 → ×1.0017 |
| MCX | 2025-12-15 ×0.1999 · 2026-01-13 → ×1 |
| RELIANCE | 2017-04-03 → 2017-08-29 ×0.2259 · 2017-09-26 → 2023-06-23 ×0.4518 · 2023-07-24 → 2024-10-08 ×0.5001 · 2024-11-05 → ×1.0014 |
| TATAMOTORS | ×1.0009 throughout (one sample 2019-10-17 ×1.0219 = last-bar vs official close noise) |
| TATASTEEL | 2017-04-03 → 2022-07-07 ×0.1 · 2022-08-04 → ×0.9986 |
| TRENT | 2024-12-16 → 2026-06-02 ×0.6664 · 2026-07-01 → ×0.9984 |
| VEDL | 2017-04-03 → 2026-04-24 ×0.3746 · 2026-05-25 → ×1.0023 |

Log: `data-s3/logs/price-basis-2026-10-13.log`, data `data-s3/price-basis.json`. The other 50 stocks are measured after
the night fetch (re-run the same command).

## 3. Bug this exposed in run.js (fixed, T195) — MEASURED

STRATEGY-S3 v1 levels (prev-day / prev-week high-low, CPR) for stocks came from bhav-equity (raw) while the
intraday bars are Dhan 1-min (mixed basis). For the 13 stocks above the levels were 2–10× away from price for years.
Check (session open within 10 % of the previous day's range, every 1-min session so far):

| Symbol | levels from raw bhav (before) | levels rebased (after) |
|---|---|---|
| HDFCBANK | 11.8 % of 2,346 | 100.0 % of 2,346 |
| KOTAKBANK | 7.7 % of 2,346 | 100.0 % of 2,346 |
| TATASTEEL | 44.1 % of 2,343 | 100.0 % of 2,343 |
| RELIANCE | 20.5 % of 2,345 | 100.0 % of 2,345 |
| TCS (raw basis, control) | 100.0 % of 2,342 | 100.0 % of 2,342 (0 rows rebased) |

All 61 stock folders fetched so far (19:31): **78,822 stock-days, raw levels 81.79 % → rebased 99.96 %**; no stock
got worse, none below 99.5 % after the fix (the rest = real overnight gaps incl. the 8 raw splits/bonuses of §1).

End-to-end smoke after the fix (NOT a result; `run.js --only HDFCBANK,TCS --sims 50 --tag smoke-rebase-2026-10-13`,
data-s3/out/smoke-rebase-2026-10-13): runs clean, gaps.rebasedDaily = HDFCBANK 2,708 rows; share of trades without a
level target before 2025: HDFCBANK 23.0 % (2,230 / 9,702) vs TCS (raw control) 20.8 % (1,919 / 9,223) — same order
now that both are on one scale.

Fix: `data.js rebaseDaily(daily, days)` puts each daily row on the 1-min basis of the same day (median of
1-min-close ÷ bhav-close over ±10 sessions, snapped to 1 within 1 %); `run.js` applies it to stocks only and lists the
rebased symbols in the run's gaps. Indices are untouched (index daily is Dhan daily, no corporate actions).
This is a units fix, not a rule change: the frozen rule says "previous day high/low of the instrument" — the same
instrument on the same price scale.

## 4. What changes

- Published numbers: **none**. Every S3 result so far is index-only (ORB+EMA interim, squeeze, H2); the stock path ran
  only as a smoke test on RELIANCE (labelled "not a result") — that smoke used wrong levels, so it is void.
- T190 (final stock run, `backtest-s3/final.js`): now runs `corpActions` right after the audit (same day's JSON) and an
  extra last sensitivity step `adjcaRun` (`S3_ADJUST_CA=1`: bars before each VERIFIED ex-date × factor, volume ÷
  factor). The primary run keeps Dhan's bars as fetched (with rebased levels).
- Slippage for stocks is 2 ticks in rupees from today's scrip master; on a back-adjusted era (e.g. KOTAKBANK ×0.2) that
  is 5× too large relative to price. Effect Estimated small (2 ticks vs an R of about one ATR) and in the conservative
  direction (lower PF); the T190 report will state it.

## Grades

Verified: §1 verdicts and factors (exchange strike ladders), §2 segments for 60 stocks, §3 before/after counts.
Estimated: slippage effect (§4). Unknown: basis of the 50 stocks not yet fetched; Dhan's rule for which actions it
adjusts (2017 RELIANCE bonus adjusted, 2018 TCS bonus not).
Tests: test/s3 suites 7 + corp-actions 18 (123 total with final 12).

## 5. Re-check on 76 fetched stocks (20:2x run, 0 Dhan calls)

`backtest-s3/rebase-check.js` (new, tested; also a `final.js` step `rebaseCheck` after `priceBasis`). Rule, named so
it can be repeated: the 1-min session open lies inside [prev-day low x 0.9, prev-day high x 1.1], prev day = the
previous bhav-equity row. Window: every 1-min session of every stock folder in data-s3/min1 at 20:20 IST
(the running chain was still writing; 0 folders failed to read).

| Set | stocks | stock-days | raw bhav levels | rebased levels | worse after | below 99.5 % |
|---|---|---|---|---|---|---|
| all fetched 20:20 | 76 | 94,068 | 79.66 % | **99.98 %** | 0 | 0 |
| folders unchanged since 19:31 | 58 | 73,625 | 80.50 % | 99.98 % | 0 | 0 |

17 of 76 stocks get rebased rows: ANGELONE, ASHOKLEY, BAJFINANCE, BPCL, CANBK, DRREDDY, HDFCBANK, HINDPETRO,
IBULHSGFIN, JUBLFOOD, KOTAKBANK, MCX, POWERGRID, RELIANCE, TATASTEEL, TRENT, VEDL. Lowest after the fix: MCX 99.50 %
(n 202; S1 measured MCX r 0.20 independently, docs/257). The 19:31 line (81.79 % -> 99.96 % of 78,822) used the
19:3x one-off check, whose exact rule was not written down; this section's rule is the one to repeat.
S1's LICI note (r 0.50, 2025-10-30 -> 2026-05-29): LICI is not in the S3 universe (no year's top 50), so no S3 result
uses it.
Grade: Measured (this rule, this window). Tests test/s3 126.

## 6. All 110 stocks fetched — full re-check (21:18 run, 0 Dhan calls)

The night chain finished the stock 1-min fetch at 20:55 IST (110 of 110 stocks, 5,782 windows, 0 failed).
Window: every file in data-s3/min1 at 21:2x IST, 2017-04-03 -> 2026-10-09.

| Check (same rule as §5 / §1) | Result |
|---|---|
| rebase-check (open inside [prev-day low x0.9, high x1.1]) | 110 stocks, 1,12,019 stock-days: raw bhav levels 80.78 % -> rebased **99.98 %**, 0 stocks worse, 0 below 99.5 % (lowest MCX 99.50 %, n 202) |
| stocks that get rebased rows (data.js rebaseDaily) | 24: ANGELONE, ASHOKLEY, BAJAJFINSV, BAJFINANCE, BPCL, BSE, CANBK, DRREDDY, HDFCBANK, HINDPETRO, IBULHSGFIN, JUBLFOOD, KOTAKBANK, MCX, NAUKRI, NESTLEIND, PERSISTENT, POWERGRID, RELIANCE, SRTRANSFIN, TATASTEEL, TRENT, VEDL, WIPRO |
| price-basis.js --all --every 20 | 110 stocks: raw 82, mixed 28 (the 4 extra over the 24 above — IDEA, JINDALSTEL, PCJEWELLER, TATAMOTORS — are sampled ratios within ~3 % of 1, i.e. noise, not a basis step) |
| audit gaps >= 15 % (reports/s3/data-quality-2026-10-13-stocks110.md) | 21 gaps; 12 VERIFIED by NSE option re-pricing (data-s3/corp-actions-stocks110.json) — the 8 of §1 plus 4 new: EICHERMOT 2020-08-24 x0.1, GAIL 2018-03-27 x0.75, GAIL 2019-07-09 x0.5, IOC 2018-03-15 x0.5 |
| gaps measured FROM a mock Saturday | 3 (ICICIBANK 2022-04-11 from 2022-04-09; RELIANCE and TATAMOTORS 2021-08-09 from 2021-08-07) — two of them sit at the usual ratio 0.8, so a mechanical ratio rule would have "adjusted" them; the option-ladder test says NOT_ADJUSTED. audit-data.js now marks such gaps `mockPrev` and prints "(MOCK)" (test/s3/audit 30/30) |
| TATAMOTORS 2025-10-14 x0.60 | the commercial-vehicle demerger; option test UNCLEAR (not a split/bonus ladder) — left unadjusted, correct for a demerger |

What changes: nothing published. The 08:18 final run (final.js steps audit -> corpActions -> priceBasis -> rebaseCheck)
regenerates the same files on the final window; this run only shows they will pass. The adjca sensitivity will use 12
verified events instead of 8.

Runtime (for the 08:18 deadline, MEASURED on a smoke run that is NOT a result — data-s3/out/smoke-timing-2026-10-13,
not read): run.js on 5 full-history stocks (11,785 sessions, 1,000 sims) = 45 s -> ~3.8 ms per session. Estimated
whole run.js (1,19,309 sessions incl. indices) ~8-10 min; three run.js passes (run, nomockRun, adjcaRun) ~30 min. If
final.js hits --deadline 09:05 it prints the --from step; the weekday 16:18 run resumes it.

Grade: Measured (rules and window above); runtime Estimated.
