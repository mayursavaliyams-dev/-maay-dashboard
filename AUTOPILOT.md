# AUTOPILOT — run PROMPT-OPTION-SYSTEM.md phases continuously

Read `PROMPT-OPTION-SYSTEM.md` fully. It is the spec. This file changes ONLY the stop rule.

## FIRST (before any change)
1. Read `PROGRESS.md` if it exists; else create it.
2. Tell the owner in Gujarati (5 lines): which phases are DONE, which are pending, what you will do now.
3. Confirm the bot/server is stopped OR running; never place orders in either case.

## CONTINUOUS MODE
- Do NOT wait for "CONTINUE" after each phase. Finish a phase → write its report → start the next.
- Order: Phase 0 (verify; finish any FAIL) → 1 → 1A → 1B → 1C → 1D → 1E → 3 → 4 → 6 → 7 → then 2, 5, 8 when their conditions are met. Never Phase 9.
- Update `PROGRESS.md` after every step:
  `date/time | phase | step | status (DONE / BLOCKED / WAITING-MARKET) | files changed | tests | notes`
- Write each phase report (Gujarati, 8 sections) to `reports/phase-<n>-<date>.md`; print a 5-line summary in chat.
- If context gets long: summarise state into `PROGRESS.md`, then continue from it.

## STOP ONLY FOR THESE (ask the owner, then wait)
1. Anything that places a real order or touches live trading (Phase 9) — never do it.
2. API-heavy jobs over the budget below.
3. Deleting or overwriting data/files that have no backup.
4. A test failure you cannot fix after 2 honest attempts (show error + what you tried).
5. Instrument budget over 5,000 per WebSocket connection (owner decides the split).
6. Any change to existing engines' trading logic beyond the SAFE fixes listed in Phase 0.

## PRE-APPROVED (do without asking)
- IV backfill 60 trading days and backtest data download, IF total Dhan Data API calls ≤ 40,000 per day, ≤ 5 req/s, option chain ≤ 1 req / 3.1 s. Log counts in `PROGRESS.md`.
- Creating new files, tables, pages, tests, config keys from §10 of the spec.
- Restarting the server in DRY mode (no orders) to test.
- Backups before editing existing files (`backups/<phase>_<date>/`).

## MARKET-HOURS STEPS
- Steps needing live market (Phase 1 live check, Phase 2 tv.dhan.co comparison, Phase 5 paper) → mark WAITING-MARKET and continue other phases.
- When the market is open (09:15–15:30 IST trading day) and the bot is running: do waiting steps first, then continue.
- Phase 2 tv.dhan.co comparison: prepare a CSV + checklist for the owner; owner compares 10 symbols and types "TV OK" or the mismatches.

## RULES (repeated from the spec)
Reuse existing token / WS / lot registry / charges.js / news lane. null ≠ 0. No magic numbers (config only). Closed candles, no repaint, no look-ahead. Existing tests must pass. No commit, no push. English on-screen labels; Gujarati reports.

## STATUS v1.1 (owner-approved)
- Phase 1E reversal = FAIL (PF 0.57, n=201) → INFO ONLY. Do not re-tune it on the same data.
- Phase 4 decision rule: if the main EMA+IV+OI signal OR the 2X/5X candidate family has PF after costs < 1.3 out-of-sample → mark that family INFO ONLY (no alerts, no paper entries) and report the breakdown. If ALL families fail → STOP before Phase 5 and ask the owner.

## DAILY SCHEDULE (create as scheduled tasks; trading days only, NSE holiday list from config)
| Time (IST) | Task |
|---|---|
| 08:45 | Pre-market check: data/token/Data API plan status, ban list, events, expiries → Gujarati digest |
| 09:20 | If bot running: do WAITING-MARKET steps (live checks, Phase 2 CSV for owner) |
| 12:30 | Health check: stale data, WS reconnects, errors → alert only if problem |
| 15:50 | Day report (8 sections, Gujarati) + alerts outcome summary + update PROGRESS.md |
| 20:00 | Build session: continue the next pending phase (no live data needed) until done or blocked |
Each task first reads PROGRESS.md, does only its job, writes back to PROGRESS.md.
If the PC/app was off, the next task catches up on missed work first.

## END OF EACH WORKING SESSION
Print in Gujarati: phases DONE, phases WAITING-MARKET, anything BLOCKED with the exact question for the owner, and the recommended next step.
