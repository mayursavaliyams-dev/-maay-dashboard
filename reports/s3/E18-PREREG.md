# E18 PRE-REGISTRATION (frozen 2026-11-25 11:4x IST, before any run) — S3, backtest only
Source: ORDER-20261125-1140 (S3), research add-on "Stocks in Play ORB" (Zarattini/Barbon/Aziz). Underlying only, not option P&L. RUN only outside 09:00-15:40, after E17, BelowNormal, pauses 08:45. No re-tuning after results.
Universe: dated F&O stocks per day (same list/bans as E12b). Data: held 1-min bars (bt-data / data-s3 store), no new Dhan call needed.
Rank (09:20): RVOL = volume of first 5 min (09:15-09:19) / mean of the same window over the previous 14 sessions. Top 20 per day (ties: higher RVOL, then symbol A-Z). Fewer than 14 prior sessions -> stock skipped that day.
OR = high/low of 09:15-09:19 (5 bars). Signal: first 1-min CLOSE after 09:20 and until 10:30 that is > OR high (long) or < OR low (short); first break only, 1 trade/stock/day.
Entry: next 1-min open after the signal bar close. Stop = other side of OR, capped at 0.5 x daily ATR14 (tighter wins). Exit 15:15 (bar close) or stop; stop checked first if a bar touches both. Cost 0.06 % round trip.
Split: BUILD 2025-11-24..2026-05-22, DECIDE 2026-05-25..2026-11-23.
Gate (DECIDE only): PF>=1.3 after costs, n>=100, PF > random p95 (1000 draws, same stop/exit, random entry minute 09:20-10:30 same stocks, seed 1418), >=70 % months positive; AND BUILD PF>=1.1.
Cells: 1 (all), plus informational long-only / short-only (not gated). Trials ledger +1. Output reports/s3/E18-RESULT.md (Gujarati table like E12b) + E18-result.json.
