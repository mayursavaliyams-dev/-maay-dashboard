# E19 PRE-REGISTRATION (frozen 2026-11-25 11:4x IST, before any run) — S3, backtest only
Source: ORDER-20261125-1140 (S3), "Noise-area break" (Zarattini/Aziz/Barbon). Underlying only. RUN only outside 09:00-15:40, after E17/E18. No re-tuning.
Universe/data: as E18 (dated F&O stocks, held 1-min bars).
Band at minute m: upper = open + N(m), lower = open - N(m); open = 09:15 bar open; N(m) = mean over previous 14 sessions of |close(m) - open_that_day| at the same minute m. <14 prior sessions -> skip.
Signal: 1-min CLOSE outside the band, 09:45-14:30, first signal only, max 1 trade/stock/day. Direction = side of break.
Entry: next 1-min open. Cost 0.06 % round trip. Hard exit 15:15. Stop: none other than the exit rules below (as in the paper).
Exit A: VWAP cross (day VWAP from 09:15 of that stock; exit next 1-min open after close crosses VWAP against the trade).
Exit B: close back inside the band (next 1-min open after the bar close).
2 cells (A, B), both reported; both gated.
Split: BUILD 2025-11-24..2026-05-22, DECIDE 2026-05-25..2026-11-23.
Gate (DECIDE only): PF>=1.3 after costs, n>=100, PF > random p95 (1000 draws, same exit rule, random minute 09:45-14:30, seed 1419), >=70 % months positive; AND BUILD PF>=1.1. Bonferroni note for 2 cells. Trials ledger +2.
Output reports/s3/E19-RESULT.md (Gujarati table) + E19-result.json.
