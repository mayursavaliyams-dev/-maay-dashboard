# E20 PRE-REGISTRATION (frozen 2026-11-25 11:4x IST, before any run) — S3, backtest only
Source: ORDER-20261125-1140 (S3), "NIFTY intraday momentum" (Gao/Han/Li/Zhou). NIFTY underlying/futures proxy only (spot index 1-min bars if no futures bars held; label the proxy). RUN only outside 09:00-15:40. No re-tuning.
Signal: sign of NIFTY return from 09:15 open to 09:45 close (close of the 09:44 bar). Zero -> no trade.
Trade: same direction, entry 15:00 bar open, exit 15:30 (last bar close available; if data ends 15:29 use that close and state it). 1 trade/day. Cost: 0.03 % round trip (index, stated; sensitivity run at 0.06 %).
Informational cell: high-VIX days only (VIX close of prior day above its trailing 250-day median; report "VIX not held" if absent). Main cell gated; VIX cell informational.
Split: BUILD 2025-11-24..2026-05-22, DECIDE 2026-05-25..2026-11-23 (expected n ~ 247 total, ~125 DECIDE).
Gate (DECIDE only): PF>=1.3 after costs, n>=100, PF > random p95 (1000 draws, random sign, same window, seed 1420), >=70 % months positive; AND BUILD PF>=1.1. Trials ledger +1.
Output reports/s3/E20-RESULT.md (Gujarati table) + E20-result.json.
