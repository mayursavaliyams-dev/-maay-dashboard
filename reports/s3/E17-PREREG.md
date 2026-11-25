# E17 PRE-REGISTRATION (frozen 2026-11-25 09:5x IST, before any run) — S3, backtest only
Source: ORDER-20261125-0940 (S3). Underlying only, not option P&L. RUN only after 15:45 on 2026-11-25, BelowNormal, pauses itself 08:45. No re-tuning after results.
Why: 22-day data: avg best move 0.43-0.50 ATR but avg close only 0.09-0.13 ATR (entries see the move, 15:15 exit gives it back).
Entries FIXED (no change, same alert definitions/bans as E12b): E12-02 (STARTING+RVOL>=1.5, 09:30-10:00), E12-03 (RUNNING, 09:30-10:00), E12-11 (ONE-SIDE lane, news NONE).
Entry price/time, ATR14 (daily), cost 0.06 %, each alert = own trade, no look-ahead: as E12b/e14-run simTrade.
Exits (only these 4, 4 x 3 lanes = 12 cells, ALL 12 reported):
 X1 target +0.5 ATR / stop -0.5 ATR / else 15:15. Same 1-min bar touches both -> STOP counts first (conservative).
 X2 time exit 60 min after entry (stop -0.5 ATR; 15:15 if earlier).
 X3 trail: initial stop -0.5 ATR; after a favourable move >= +0.3 ATR (bar high/low) stop moves to entry; then trails 0.3 ATR behind the best price. Stop level updates at bar close, applied from the next bar (no same-bar look-ahead); exit at stop price or bar open if gapped.
 X4 exit at next 1-min open after the kit state of that symbol becomes TIRING or ENDED (stop -0.5 ATR; else 15:15).
Split: BUILD 2025-11-24..2026-05-22, DECIDE 2026-05-25..2026-11-23.
Gate (on DECIDE only): PF>=1.3 after costs, n>=100, PF > random p95 (1000 draws, same exit rule, seed 1417), >=70 % of months positive; AND BUILD PF>=1.1 (stability).
Multiple testing: 12 cells -> Bonferroni note in result (nominal p-level / 12); a single PASS is a hypothesis, not a strategy.
Output: reports/s3/E17-RESULT.md (Gujarati table like E12b) + E17-result.json. Trials ledger: +12 on run.
Runs only after the E12b/E16 night queue is idle; check night-job PID first.
