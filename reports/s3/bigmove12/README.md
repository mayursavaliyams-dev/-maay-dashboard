# bigmove12 — 12-expiry big-move history (S3, descriptive only)

Work order "12-EXPIRY BIG MOVE HISTORY". No strategy, no score, no tuning, no live config, no orders, 0 Dhan calls.

Pipeline (re-run in order):
`python backtest-s3/bigmove12/fetch.py` → `fetch_news.py` → `build.py` → `analyze.py` → `render.py` → `node render.mjs` → `node check-extract.mjs` → `check.py`.
Test: `python test/s3/bigmove12_test.py`.

## Sources (NSE public, browser User-Agent)
- `sec_bhavdata_full_DDMMYYYY.csv`: close, PREV_CLOSE (exchange-adjusted), VWAP = AVG_PRICE, volume, DELIV_PER.
- `BhavCopy_NSE_FO_0_0_0_YYYYMMDD_F_0000.csv.zip`: STF/STO, OI, lot. Held lake copies were copied, not moved.
- `ind_close_all_DDMMYYYY.csv`: NIFTY 50 % and India VIX.
- NSE JSON: corporate actions, corporate announcements (exchange dissemination time), and board meetings.
- Weekend special sessions are included when NSE published files: Budget Sunday 2026-02-01 and Muhurat 2026-11-08.

## Definitions (fixed before reading results)
- **BIG MOVE:** |close-to-close| ≥ 4%, OR the best ATM±3 CE/PE of the nearest monthly expiry closes ≥ 2x its previous close.
  - The option must have a previous close ≥ ₹1 and ≥ 50 contracts traded on both days.
  - ATM = the strike nearest the previous close.
- **TECH:** an ex-date of a split, bonus, dividend, rights issue or demerger, or a day where NSE changed the previous close by more than 2%. Excluded from move counts.
  - Daily % uses NSE PREV_CLOSE, so split days are not fake −80% moves.
  - Volume and OI before a split or bonus are scaled by the share factor.
- **OI class:** price up + OI up = LONG BUILDUP · down + up = SHORT BUILDUP · up + down = SHORT COVER · down + down = LONG UNWIND.
  - OI = all futures expiries summed.
- **ONE-SIDE run:** 3+ sessions in the same direction with a compounded move ≥ 8%. A TECH day breaks a run.
- **Pre-move signal** (any one, within T-5..T-1):
  - RVOL ≥ 2x;
  - delivery ≥ 1.5x its 20-day average;
  - futures OI ≥ +10% on a day whose price moved in the later move's direction.
- **Follow-through:** compounded T+1..T+5 move ≥ +2% in the same direction. ≤ −2% is a reversal; anything in between is flat.
  - Past the data end the value is "—" with a reason.
- **News timing:**
  - BEFORE = disseminated before 09:15 on T, or during T before the 1-min bar where the day first reached half its move (`data-s3/e14/m1` cache).
  - AFTER = later than that.
  - UNCLEAR = during the session with no 1-min data.
  - Routine filings (trading window, newspaper ads, ESOP, …) are category `none` and do not count as news.
- **EVENING/WEEKEND:** first public 15:30–23:59, or on a weekend or holiday.
- **Tags:**
  - UNVERIFIED = no attachment.
  - OLD = public at or before the T-1 close.
  - OLD + NEW UPDATE = a same-category item from the same company in the previous 30 days.
  - NEW = otherwise.
- **SECTOR DAY:** ≥ 4 non-TECH BIG MOVES in one NSE industry (or the Adani group / insurers by company name), on the same day and in the same direction.
- **Universe:** that day's STF symbols (survivorship-free per day).
