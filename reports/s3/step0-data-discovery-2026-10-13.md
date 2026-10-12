# S3 STEP 0 — Data discovery for the ORB + High/Low + EMA backtest (2026-10-13, 01:00–02:10 IST)

Session S3 (backtest only). Read only on every existing file. Dhan calls used: **13** (all counted in
`bt-data/phase4/calls/2026-10-13-s3-probe.jsonl`, outside the live window). Evidence grade per line:
**Measured** = counted/decoded here or in a cited doc; **Estimated** = arithmetic from measured numbers.

## 1. Answer in one paragraph

12 years of honest 3-minute history does **not** exist for free. The longest honest intraday history is
**Dhan 1-minute from mid-2017 (~9.3 years)** for indices and stocks. Real **expired-option 1-minute premiums
exist from ~Aug–Oct 2020 (~6 years)** via Dhan `rollingoption`. This was measured tonight, and it corrects the
old note "an expired option is unreachable": that note was about the scrip master; `rollingoption` serves expired
contracts relative to ATM. Daily data (needed for previous-day/week levels, CPR and the daily EMA 50/200 filter)
goes back 20+ years. The missing 2014–2017 intraday years need a paid vendor → APPROVALS row A18.

## 2. Source table

| # | Source | Symbols | Timeframe | From → To | Gaps / quirks | Licence / notes | Grade |
|---|---|---|---|---|---|---|---|
| 1 | Dhan `/v2/charts/intraday` | 5 indices + all NSE equities | 1-min (90 days/request) | **mid-2017 (Mar–Jun) → today** | Equity days end 15:15 from Aug 2026 (360 bars, index complete); nothing sub-daily before 2017 | Broker account, existing token | Measured (docs/184) |
| 2 | Dhan `/v2/charts/rollingoption` | Index + stock options, strike relative to ATM (ATM±10 index, ATM±3 stocks), CE/PE, WEEK/MONTH, expiryCode | 1-min (tested), 5-min (Phase 4) | **NIFTY: 2020-10-12 OK, 2020-07-13 / 04 / 01 and 2019 / 2017 = 0 bars** → start between 2020-07-17 and 2020-10-12 | Two 504s (2024-10-07, 2018-10-08) — transient, 2024-10-14 retry OK; bars carry `spot`, `strike`, `iv`, `oi` | Same | Measured (tonight, `data-s3/probe-depth-2026-10-13*.json`) |
| 3 | Dhan `/v2/charts/historical` | Indices, equities | Daily | NIFTY/BANKNIFTY 2006-01-02; RELIANCE 2002 | Index vendor cut-off Jan 2006 | Same | Measured (docs/184) |
| 4 | Project `bt-data/<index>-1min.json` | NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY, SENSEX | 1-min | 2025-09-01 → 2026-10-12 (276 days, 374 bars/day) | Volume 0 in the main file (separate `index-1min-volume/`) | Dhan, already fetched | Measured |
| 5 | Project `bt-data/stock-1min/` | 100 stocks | 1-min | ~2025-10-07 → 2026-10-07 (248 days) | — | Dhan, already fetched | Measured |
| 6 | Project `bt-data/od-forward-1min/` | 213 stocks | 1-min | 2026-09-03 → 2026-10-12 (26 days) | 360 bars/day (15:15 cut) | Dhan | Measured |
| 7 | Project `bt-data/phase4/cache/ro` | 5 indices ATM±10, 213 stocks ATM±1..3 | 5-min options | 2025-10-10 → 2026-10-09 | Stock train months partly queued (docs/218) | Dhan rollingoption | Measured |
| 8 | Project `bt-data/bhav` (F&O bhavcopy) + `bhav-equity` | Whole F&O + cash market | Daily | **2014-09-01 → 2026-10-12** (2,986 files each) | — | NSE public archive | Measured |
| 9 | Project `bt-data/index/` | NSE indices | Daily CSV | 2014-09-01 → … | — | NSE public | Measured |
| 10 | AmiBroker `MyNewData` (owner, 499 MB, ~10,600 symbols + option strikes) | NSE stocks, indices, continuous futures (`NSE_NIFTY1!`) | **Daily** + a short 1-min tail | Daily: HDFCBANK 1995, RELIANCE 1994, BANKNIFTY 2000, NIFTY1! 2007 → 2026-10. **1-min only 2026** (27–86 days) | Native `BROKDAt5` files, decoded here (header 1,184 B, 40-B bars, packed date) | Owner's local database (TradingView-style import) | Measured |
| 11 | AmiBroker `C:\AFFeed\Amibroker\AmiData` (1.5 GB, 2,144 symbols) | NSE stocks, index options, MCX | 1-min | **2026-03-27 → 2026-09-23** (~122 days) | Feed import stopped 09-23 | Owner's feed (AFFeed) | Measured |
| 12 | AmiBroker `Data` (3 MB) | Few symbols | Daily + short 1-min tail | NIFTY1! daily 2000; 1-min Feb–Mar 2026 | Old demo-size DB | Owner | Measured |
| 13 | Paid vendors (GDFL / TrueData historical 1-min) | Indices + stocks + options | 1-min | Typically 2008/2010 → now | Cost unknown | **Paid → owner decides (A18)** | Unknown (not checked) |

Not found anywhere: CSV/Parquet intraday older than 2025 in the project; no `quantlab` folder on C:.

## 3. What this means for the 12-year target

| Layer of the strategy | Honest depth now | Years | Grade |
|---|---|---|---|
| Underlying 3-min (from 1-min, aligned 09:15) — signals, ORB, VWAP, EMA, ATR | mid-2017 → now | ~9.3 | Measured |
| Daily levels (prev-day H/L/C, prev-week H/L, CPR, daily EMA 50/200) | 2006 (Dhan) / 2014 (bhav) / 1994+ (AmiBroker) | 12+ | Measured |
| Real option premium 1-min (option exits −30 % / +40 % / +60 %) | ~Aug–Oct 2020 → now | ~6 (NIFTY; other symbols to be measured) | Measured for NIFTY |
| 2014-09 → 2017 intraday | none free | 0 | Measured (absence) |

So the report will be split and labelled: **2017–2020 = underlying-only results**; **2020-Q4 → 2026 = underlying +
real option premium**. 2014–2017 only if the owner buys a vendor dataset (A18).

## 4. Universe, lot size and expiry per date (survivorship)

- **F&O list per date:** from the F&O bhavcopy of that date (2014-09 → today, on disk). A stock is in the
  universe only on days it has option rows. This is exact for "was it in F&O", not for "was it liquid".
- **Lot size per date:** new-format (UDiFF) bhavcopy carries the lot; old-format files do not → older lots from
  NSE lot-size circulars or `instrument-registry` history. Approximation will be listed per year.
- **Expiry per date:** the nearest expiry listed in that day's bhavcopy (handles holidays, Thursday→Tuesday
  moves, BANKNIFTY/FINNIFTY/MIDCPNIFTY weekly removal Nov 2024, SENSEX weekly relaunch 2023). Not rule-derived.
- **Liquid F&O stocks:** a per-year list chosen by the previous year's option turnover in bhavcopy (no
  look-ahead), top 50. Defined in STRATEGY-S3.md before any test.

## 5. Fetch plan (Estimated, not started)

| Item | Calls (Estimated) | Window |
|---|---|---|
| 5 indices 1-min, 2017 → 2025-08 (90 days/request) | ~170 | 16:00–08:00 IST |
| 50 liquid stocks (by year) 1-min, 2017 → 2025-10 | ~1,800 | same |
| Option ATM CE+PE 1-min, 5 indices, 2020-Q3 → 2025-10 (5-day windows) | ~2,600 | same |
| Option ATM CE+PE 1-min, 50 stocks, same span (5-day windows) | ~26,000 → 2 nights | same |
| **Total** | **~30,600** → 3 nights at ≤ 15,000/night (S3 share) | resume-safe, checkpoint per file |

Calls go through `tools/phase4-dhan.js` (counted before sending, shared day ledger), worker names `s3-*`.
S3 adds its own stop: only 16:00–08:00 IST and ≤ 15,000 `s3-*` calls per IST day.

## 6. Open items

1. The owner's prompt was cut at "One trade per side per instrument per day; no trades after" — the rest of
   STEP 1 and every later step is missing. STRATEGY-S3.md is a DRAFT until the full text arrives.
2. TEAM-PROTOCOL.md has no S3 row and no "API split" yet; S3 wrote its lane in WORKLOCK.md and uses 15,000/day.
3. A18 (paid 12-year data) — owner decision; default = no purchase, run on 2017→now.
