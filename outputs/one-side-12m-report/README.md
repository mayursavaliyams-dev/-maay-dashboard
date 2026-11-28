# One-side tracking — 12-month out-of-sample test (Claude, 2026-11-15 night)

Engine: the LIVE detector (stock-paper-movement.js via tools/stock-weekly-replay.js), replayed month by month by
tools/one-side-12m-validate.js on bt-data/ema-st-12m (20 large F&O stocks, Dhan 1-min). Usable sessions: Mar–13 Nov 2026
(2025 is not covered by config/market-holidays.json, and Jan–Feb lacked warm-up history). Analysis: backtest/claude_one_side_analysis.py.

Rule tested (fixed 2026-11-13 by tools/one-side-study.js, BEFORE this replay):
  ONE_SIDE_TRANSITION, fromOpen > 1.82 %, six-candle move > 0.76 %, within 69 min of 09:15.
Clean out-of-sample = sessions before 2026-10-13. Outcome = stock move next-minute open -> 15:14, signed, minus 0.08 % cost.

Result (OOS, first signal per stock-day):
  all one-side signals  n 2,706  right 48.7 %  mean net -0.105 %  (t = -6.0)
  the rule              n    58  right 44.8 %  mean net -0.143 %  95 % CI -0.55..+0.28
  rule lands on a >=2 % day in its direction 53 % of the time, but it enters after ~2.3 % is already done (median 09:54)
  -> it RECOGNISES one-side days, it does not catch them early enough to profit.
  learn (Mar–Jun) / test (Jul–12 Oct) search for an earlier rule: best learn combo had only 4 test signals, mean -0.65 %.
Verdict: not tradable as-is. INFO_ONLY tag on the live panel stays correct. Stock price only — not option P&L.
Files: one_side_rule_test.csv, one_side_rule_by_month.csv, one_side_rule_by_stock.csv, one_side_rule_signals.csv, one_side_learn_grid.csv
