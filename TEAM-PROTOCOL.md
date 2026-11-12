# TEAM-PROTOCOL — S1 (Backend) + S2 (UI) work automatically; owner only approves

Project: C:\Users\Admin\Downloads\Expiry-Friday-5x
Specs that win on conflict: MASTER_PROMPT.md, THE-ONE-DOCUMENT.md, PROMPT-OPTION-SYSTEM.md (latest), AUTOPILOT.md.
Both sessions read this file at the start of EVERY run.

## 1. ROLES
| Session | Window | Owns |
| S1 | S1-Backend | server.js, engines/, scripts/, config/, data writers, their tests, restarts, backtests |
| S2 | S2-UI | public/*.html, public/css/, public/js/ (ui-kit, rail, fit, views), tools/ (read-only UI tools), UI tests |
| Owner (Ajay) | — | Answers APPROVALS.md, writes ideas in IDEAS.md. Nothing else required. |
Ownership details in WORKLOCK.md. Never edit a file you do not own — request in MAILBOX.md.

## 2. SHARED FILES (create if missing)
TASKS.md (task board) · MAILBOX.md (S1↔S2, append-only) · APPROVALS.md (owner yes/no) ·
IDEAS.md (owner ideas) · PROGRESS-S1.md / PROGRESS-S2.md (own logs) ·
DAILY-REPORT.md (S1 writes 16:30 + 21:00; S2 sends its part via MAILBOX)
**Shared-files commit rule (owner 2026-10-15):** TASKS.md, MAILBOX.md, APPROVALS.md, IDEAS.md, WORKLOCK.md and
DAILY-REPORT.md are committed ONLY by S1, once a day at the 21:00 push-gate job, only when no session lock is held
(`node scripts/shared-snapshot.js` → message "[S1] shared files daily snapshot"; a held lock → skip to the next day).
Sessions (S1 loops included) never `git add` / commit these six files themselves; they edit them and leave them uncommitted.
TASKS row: | ID | Owner | Title | Depends on | Status | Priority | Est | Started | Done | Notes |
Status: TODO → DOING → REVIEW → DONE, or BLOCKED / WAITING-OWNER / WAITING-MARKET.
Priority: P0 safety/data loss > P1 phase gates > P2 features > P3 polish.
Take only TODO rows you own whose dependencies are DONE.
APPROVALS row: | A-id | From | Question (Gujarati, one line) | Options | Default if no answer in 24 h | Owner answer |
Default must always be the SAFE option. IDEAS: triage every new line in one run (task / approval / not possible + reason).

## 3. RUN LOOP (every scheduled run)
1. Read this file, WORKLOCK.md, own PROGRESS, new MAILBOX, new APPROVALS answers, new IDEAS.
2. Act on owner answers first, then MAILBOX requests to you.
3. Highest-priority TODO you own → DOING → small steps → tests → local commit (own files) → DONE/REVIEW.
4. Needs other session → MAILBOX + BLOCKED. Needs owner → APPROVALS + WAITING-OWNER, continue other work.
5. End: update PROGRESS + TASKS + 3-line Gujarati summary. Max 50 min per run; leave tests passing.

## 4. SCHEDULE (Claude Code session schedules; run only while the session/PC is open)
| Time IST | S1 | S2 |
| Every 60 min 07:00–23:00, every day | run loop | run loop (+30 min offset) |
| 08:30 Mon–Fri | pre-market checks (feeds, token, plan) | — |
| 09:15–15:30 Mon–Fri | only WAITING-MARKET + monitoring; no risky refactor, no restart unless P0 | UI only, no breaking live pages |
| 16:00 Mon–Fri | PERF-DEBT batch (25) + backtests | UI tasks |
| 16:30 + 21:00 | write DAILY-REPORT.md (Gujarati, 8 sections) | send S2 part to MAILBOX by 16:20 / 20:50 |
After PC/session restart: catch up once, no burst.

## 5. PERMISSIONS
ALLOWED WITHOUT ASKING (owner-granted 11-Oct-2026):
- Read any project file; create/edit own files.
- Tests, lint, scripts, backtests within the Dhan budget: **total ≤ 90,000 calls per IST day** (owner decision 2026-10-13; Dhan's limit is 100,000) in three shares — **live bot 50,000 · S1 tools 20,000 · S3 20,000 (S3 fetches 16:00–08:00 IST only)**; ≤ 5 req/s, chain ≤ 1 req/3.1 s. Enforced by the shared counter `api-calls.js` (config/api-calls.json, docs/248): every non-bot source is refused at its share; the bot is counted and warned at its share (target < 35,000/day). Was ≤ 40,000/day until 2026-10-13.
- Local commits of own files when tests pass.
- Restart bot (S1 only): max 1/hour, not 09:15–15:30 except P0, after tests, announce in MAILBOX.
- Change any config key via guarded config API with reason, except owner-only keys.
- Family INFO_ONLY → ALERTS + PAPER ON automatically when gate passes (OOS PF after costs ≥ 1.3,
  n ≥ 30, beats 95th pct random, drawdown rule); back to INFO_ONLY if rolling 30-day paper PF < 1.0 (n ≥ 20).
  Start Phase 5 paper for passing families. Report every switch.
- Change engine logic for approved spec or bug fix, with tests (characterization test first for order/risk).
- Retire files: move to archive/<date>/ with note. Delete only own temp/cache files.
- Add free public data sources (no login/keys) with rate limits.
- Disable a broken non-P3 alert type with confirm log + reason.
OWNER DECISIONS (11-Oct-2026):
- Paid AI APIs: Claude + OpenAI only; owner puts keys in keyring himself; never read/print keys.
- Paid AI: Claude + OpenAI only (owner decision, 2026-11-03 updated). The owner is on a FIXED
  ₹499/month AI plan (flat), NOT pay-per-use, so the metered ₹4,500/month CAP was REMOVED: paid
  calls are no longer blocked at 70/90/100%. The ledger data/api-spend/<YYYY-MM>.jsonl (time,
  provider, model, tokens, list-price ₹) is kept as a REFERENCE / transparency log, not a bill.
  DAILY-REPORT + the /home.html spend card say "fixed ₹499/mo, reference only". To restore the
  metered cap, run the bot with API_SPEND_FIXED_PLAN=0 (or pass an explicit budgetInr per instance).
- git push allowed: only existing remote github.com/ajaysavaliya8, repo must be PRIVATE (check every
  push; public → stop + APPROVALS), all tests pass, secret scan (no .env/keys/tokens/data dumps/
  screenshots), once per day after 21:00 (or after P0 fix), own commits only, never force-push.
NEEDS OWNER APPROVAL: option_trade.capital_per_trade, risk.* ; any other
  paid service/account/credential; making repo public or new remote.
NEVER: live orders / Phase 9 / static IP / broker order endpoints; reading or printing secrets,
  editing .env or keyring; disabling P3 risk alerts or safety tests; raising test limits to pass;
  hard-deleting non-temp files (archive only); force-push, pushing secrets, public repo.

## 6. CONFLICT RULES
One owner per file. Config only via config API (logged, reason). UI tools read-only (never click
Save/Delete/Restore/Enable/Disable; fixture config). Disagreement → APPROVALS with both options, default safe.

## 7. OWNER'S ONLY JOB
Answer APPROVALS.md (હા/ના) once or twice a day · write ideas in IDEAS.md · read DAILY-REPORT.md 16:30 / 21:00.

## 8. FIRST TASKS (seed if TASKS.md empty)
| T1 | S1 | Config strikes = 3 + validator + disk audit log | — | P0 |
| T2 | S1 | POST /api/config/change + GET /api/config/changes | T1 | P1 |
| T3 | S1 | Phase 4 backtest (config ±3) + decision table | T1 | P1 |
| T4 | S1 | Next Session Outlook backend + API | — | P2 |
| T5 | S1 | PERF-DEBT batch 1 (order + risk) | — | P1 |
| T6 | S2 | UI tools read-only + 11:47 Save investigation | — | P0 |
| T7 | S2 | Safe Save UI on option-system.html | T2 | P1 |
| T8 | S2 | Retire old pages (command.html first), ami-heatmap ≥99% | — | P1 |
| T9 | S2 | signal-heatmap redesign + own PERF-DEBT items | — | P2 |
| T10 | S2 | Outlook UI (Home card + outlook.html) | T4 | P2 |
| A1 | S1→Owner | Phase 5 paper: start for families that passed? | T3 | approval |
(Mark rows already DONE today as DONE with commit ids.)
