# Entry-Timing (1-min execution) Study — Frozen Protocol (Day 2, queue item 4)

Question (owner's original target: +400–2500% option moves, 3-minute
timeframe, "chart study with testable entry/exit rules"): on the days the
12-year studies flag as high-probability (blast days / strong-up reaction
days), does an INTRADAY option entry beat the daily-close entry already
measured?

READ-ONLY over local 1-minute option caches. 0 Dhan, 0 network.
Output: `outputs/dr-entry-timing/result.json`.

## 1. Data (measured availability, 2026-11-16)

- `bt-data/one-side-1m/` — 872 files, 1-minute **underlying** stock bars
  13 Oct–12 Nov 2026 (21 sessions, 218 F&O stocks), fetched by
  tools/one-side-backtest.js. Option 1m for the SAME window: check
  `bt-data/stock-paper-1m-20261020` (5-year job, in progress, 31.2M bars
  so far) and `data/warehouse/L0_mirror/opt-candles` (148 premium files,
  auto-delete caveat per project memory — read-only use only, never
  delete). If option 1m bars are unavailable for a day, that day is
  UNDERLYING-ONLY and counted, not interpolated.
- No 12-year 1m option data exists locally (Dhan ~9-year 1m depth, 1-day
  cap since 2026-10-29 → multi-month backfill; NOT part of this queue).

## 2. Frozen rules

- Study window: ONLY the held 1m sessions (Oct 13–Nov 12 2026). It is a
  RECENT-WINDOW TIMING measurement, not a 12-year claim — say so in every
  table (n sessions, n stocks, exact dates).
- Signal set (no new signal invention): the V3 gated days already logged in
  `outputs/dr-watch-v3/log.jsonl` that fall inside the 1m window, PLUS the
  Study-C strong-reaction days inside the window. If fewer than 5 such
  days hold 1m option bars, the study reports its measured n and stops —
  no widening of the signal set.
- Entry rules tested (each a separate arm, all on the SAME days):
  - E0 (baseline): enter at the day's 15:14 close (the bot's known blind
    spot ends 15:14; enter at the first bar after, i.e. the settlement
    proxy), exit at T+5 day's 15:14.
  - E1: enter at the first 3-minute finalized bar AFTER the 09:36 one-side
    detector confirms the day's move direction (the existing 3m detector
    window, from docs/STOCK-PAPER-MOVEMENT.md), exit T+5 15:14.
  - E2: enter at VWAP-cross-up confirmation in the first 30 minutes
    (09:15–09:45 1m bars), exit T+5 15:14.
- Option contract: active nearest monthly ATM of the entry day (the 12y
  rule), premium from held 1m option bars where present, else E0/E1/E2 are
  scored on the underlying 1m return × option delta proxy is FORBIDDEN —
  underlying-only arms are labelled UNDERLYING_ONLY and kept separate.
- Costs: each arm prints PRE-COST and a 0.1% × round-trips costed column
  (labeled estimate, not a fill).
- Verdict rule (frozen): an intraday arm "beats" E0 iff its mean
  (pre-cost) exceeds E0's mean by ≥ 2pp on the SAME days AND its win% is
  not lower than E0's − 3pp AND n ≥ 10 days. Otherwise NO_TIMING_EDGE.

## 3. Integrity

- 1m caches are Dhan intraday (15:15 equity cut since Aug 2026 per project
  memory; option candles are premium-only). Missing minutes are gaps: an
  arm whose entry bar is missing for a day drops that day, counted.
- No forward-looking: entry rules use only bars ≤ the entry time.
- Small-sample honesty: with ~21 sessions this study can locate the best
  entry window, it cannot validate a strategy — forward logging via
  dr-watch-v3 remains the validator.
