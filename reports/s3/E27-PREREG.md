# E27 PRE-REGISTRATION — E26 H1 rule transferred unchanged to F&O STOCKS

Frozen 2026-11-29 before any E27 outcome is read. Owner order (chat 2026-11-29 "bane karo"): test the E26 H1 rule on stocks too. Offline, 0 Dhan calls (held 1-min cache data-s3/e14/m1, 220 F&O stocks).

Rule (identical to E26 H1, no new threshold): r5 = close of the 09:19 bar / open of the 09:15 bar − 1. UP if r5 ≥ +0.10 %, DOWN if r5 ≤ −0.10 %, else no trade. Enter 09:20 bar open, exit 15:15 bar open, signed by side, cost 0.06 % per round trip (stock, as E14). One trade per stock-day.
Exclusions: F&O-ban stock-days (data-s3/lake/raw/ban), days without a 09:15 bar, |gap| > 20 % (E14 rule).
Window: 2025-11-24 .. 2026-11-23. BUILD = .. 2026-05-22 (reference). DECIDE = 2026-05-25 .. (verdict).
Gate (DECIDE): PF ≥ 1.3 AND n ≥ 100 AND PF > random p95 (1,000 draws, same entries, random side, seed 2701) AND ≥ 70 % months positive. Also reported (not gated, lesson from E26): BUILD PF and day-level PF (mean net per day).
1 trial (ledger). No change after results. Underlying only; no option P&L (no all-day stock option 1-min held).
