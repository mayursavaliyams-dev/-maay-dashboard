# Daily One-Side report + 6-month backtest (kit v1.0.1)
Same code for both: every day after market (report) and for any past range (backtest). INFO_ONLY.

## DATA STORE (the bot / S3 fills it; the tool only reads it)
<store>/bars1m/<SYMBOL>/<YYYY-MM-DD>.json   [{t: epoch ms bar START, o,h,l,c,v}] 09:15–15:29, one file per stock per day
<store>/bars1m/NIFTY/<YYYY-MM-DD>.json      NIFTY 50 index 1-min (for "with NIFTY side")
<store>/bhav/BhavCopy_NSE_FO_0_0_0_<YYYYMMDD>_F_0000.csv[.zip]   NSE F&O bhavcopy (fetch-bhav.js)
<store>/news/<YYYY-MM-DD>.jsonl             {sym, t: epoch ms, title, source} per line (live archive or fetch-nse-news.js)
<store>/opt1m/<YYYY-MM-DD>/<FinInstrmNm>.json  OPTIONAL option 1-min bars (bot recording) → "option at alert → high"
Needs 21 prior trading days in the store before the first report day (ATR14 + noise band + volume).
No-trade minute = v: 0 (never null).

## Commands
node tools/daily/fetch-bhav.js 2026-05-18 2026-11-19 <store>/bhav
node tools/daily/fetch-nse-news.js 2026-05-18 2026-11-19 <store>/news      (run on the PC; NSE blocks cloud IPs)
node tools/daily/run.js --data <store> --from 2026-11-19                    (today's report → reports/oneside/2026-11-19.md)
node tools/daily/run.js --data <store> --from 2026-05-18 --to 2026-11-19 --part 1/2   (and --part 2/2 in parallel)
node tools/daily/run.js --data <store> --from 2026-05-18 --to 2026-11-19 --summary-only   → SUMMARY-<from>_<to>.md/.json
node --test tools/daily/daily.test.js        (6 tests)
Speed: ~0.2 s per stock-day on one core (measured: 218 stocks × 19 days in ~7 min with 2 parts) → 6 months ≈ 1.5 h single core, ~45 min with --part 1/2 + 2/2.

## Rules inside
- Each alert (STARTING, RUNNING) is its own trade, entered at the NEXT 1-min open after its bar closes. Groups marked
  "(hindsight)" use later information and are for learning only.
- News tag: BEFORE = news for that stock between previous close (15:30) and the alert · AFTER = within 60 min after ·
  NONE. Shown per alert and as groups (with / without news).
- Option side = current-expiry ATM (strike nearest the entry price). Day OHLC from bhavcopy; price at alert only if opt1m exists.
- Verify column: store close vs NSE UndrlygPric; > 0.1 % → CHECK.
