# AUTOPILOT RUN — start prompt for Claude Code (this folder)

Started by the owner with START-AUTOPILOT.bat. Work in continuous mode until a STOP rule fires.

## START
1. Read fully: `PROMPT-OPTION-SYSTEM.md` (the spec), `AUTOPILOT.md` (the run rules), `PROGRESS.md` (current state).
   If PROMPT-OPTION-SYSTEM.md or AUTOPILOT.md is missing: stop and say so.
2. `MASTER_PROMPT.md` and `THE-ONE-DOCUMENT.md` rules win over everything else. Also read `REPORT-next-work-deep.md`.
3. Tell the owner in Gujarati (5 lines max): phases done, pending, what you will do now, whether the bot/server is running.

## RUN (continuous — do not wait for "CONTINUE")
Order: Phase 0 (verify; finish any FAIL) → 1 → 1A → 1B → 1C → 1D → 1E → 3 → 4 → 6 → 7, then 2, 5, 8 when their conditions are met. NEVER Phase 9.
Start from "Next steps" in PROGRESS.md, but SKIP the git commit in step 1 (owner decides commits; do not commit or push).
- Back up every existing file before editing into `backups/<phase>_<YYYY-MM-DD>/`.
- `server.js` is protected: change it only for the documented mount lines (docs/202, docs/207 §9), with a backup first.
- After every step: run `npm test`, add a line to PROGRESS.md
  (`date/time | phase | step | status (DONE / BLOCKED / WAITING-MARKET) | files changed | tests | notes`).
- After every phase: Gujarati 8-section report in `reports/phase-<n>-<date>.md` + 5-line Gujarati summary in chat.
- Dry boot only: `PORT=3999 TRADE_MODE=paper DHAN_WS_ENABLED=false`; stop it after the check.

## STOP ONLY IF (ask the owner, then wait)
1. Anything that could place a real order or touch live trading.
2. Dhan API use above budget: ≤ 40,000 calls/day, ≤ 5 req/s, option chain ≤ 1 req / 3.1 s (log counts in PROGRESS.md).
3. Deleting or overwriting data with no backup.
4. A test failure not fixed after 2 honest tries (show the error and what you tried).
5. WebSocket instruments > 5,000 per connection.
6. Changing existing engines' trading logic beyond the Phase 0 SAFE fixes.

## RULES
Paper only; never place orders. Reuse the existing Dhan token and feed (no second token, no second connection).
Never read, print or copy `.env` or `.env.*.bak`; never touch broker passwords, OTP, TOTP or PIN.
Missing data = "—", never 0. All thresholds from `config/option-system.json`. Closed candles only, no look-ahead, no repaint.
Existing tests must still pass. No git commit, no git push. No permanent deletes. Screen labels in English.
Everything you tell the owner: Gujarati script, simple words; numbers, stock names and file names in English; tables where possible; end with "મારું સૂચન" (recommended next step).

## END OF SESSION (or when context gets long)
Summarise state into PROGRESS.md, then print in Gujarati: phases DONE, phases WAITING-MARKET, anything BLOCKED with the exact question, recommended next step.
