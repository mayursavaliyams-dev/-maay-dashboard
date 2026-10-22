# HANDOFF — S1 (backend) / S2 (UI) / S3 (backtest): new chat prompt

Owner order 2026-10-22: when opening a NEW chat session for S1/S2/S3, this file is the hand-off:
it tells the new chat who it is, what is currently where, and what to do next.
Everything below is checked against the repo on 2026-10-22 11:4x — verify the dates/IDs before relying on it.

## 0. First lines of the new chat (paste these verbatim, then the session's prompt file)

```
You are the S2 (UI) session for Antigravity Pro at C:\Users\Admin\Downloads\Expiry-Friday-5x.
Read HANDOFF-S1-S2-S3.md first (the live hand-off), then read prompts/S2-LOOP.md and follow it
exactly as one run loop.
```

For S1 replace `S2` with `S1` (backend) and `prompts/S1-LOOP.md`; for S3 replace with `S3`
and `prompts/S3-LOOP.md` (backtest-only rules in that file always apply).
Only ONE session type runs per chat; a chat must not mix S1/S2/S3 roles.
If you open a chat with no session named, ASK which of S1/S2/S3 it is before doing any work —
a new chat does not know it is S3 on its own (owner note 2026-10-22: "at least an S3 chat
is not being handed over").

## 1. Who is who (from TEAM-PROTOCOL.md §1 + WORKLOCK.md)

| Session | Owns (files) | Never touches |
|---|---|---|
| S1 | server.js, engines/, scripts/, config/, data writers, their tests, restarts, backtest plumbing | S2's public/* files, S3's backtest-s3/ etc. |
| S2 | public/*.html, public/css/, public/js/, UI tests, PROGRESS-S2.md | server.js / backend, config files, other sessions' files |
| S3 | backtest-only lane: backtest-s3/, data-s3/, reports/s3/, test/s3-* ; Dhan fetch 16:00–08:00 IST only | live bot, anything live |

One owner per file. Needing another session's file → write a MAILBOX line, never edit it.
Shared board files (TASKS.md, MAILBOX.md, APPROVALS.md, IDEAS.md, WORKLOCK.md, DAILY-REPORT.md)
are edited by everyone but committed ONLY by S1's 21:00 push-gate job (TEAM-PROTOCOL §2,
owner rule 2026-10-15).

## 2. What is live / running right now

- Bot: Node server on :3000 (paper only; it can NOT place a real order and must never get one).
- Task Scheduler: the EF5X-* jobs drive the loops via scripts/run-session (hidden wscript;
  S1 hourly :03, S2 :33, S3 :18 with schedule in scripts/schedule.psd1 — read it, don't guess).
  scripts/status-tasks.cmd shows state; scripts/remove-tasks.cmd stops everything.
- In-session crons (TaskCreate/CronCreate) are NOT used anymore — the Task Scheduler owns the schedule.
- Latency watch: S2's loop reads /api/orb-scanner/ema-cross latency; rule in prompts/S2-LOOP.md
  (alert the owner only when p90 > 5 s or any > 30 s with n ≥ 5, at most once per hour).
- Market-hours rule 09:15–15:30 IST Mon–Fri: only WAITING-MARKET + monitoring, no risky refactor,
  no restart unless P0.

## 3. State snapshot as of 2026-10-22 (verify against TASKS.md before acting)

- Latest commits (at 11:4x): S3 10-22 loop `3cf8fb75` (A21/A24 open, tests 19/19),
  S2 10-22 10:0x loop `77488bf9` (verification run, no new S2 code; latency OK n6 p90 1.37 s),
  S1 loop `bff99a27` (T267/T266/T268 DONE, T256 step 1 DONE).
- Open owner decisions (safe default = wait): A21, A24 — read APPROVALS.md for the exact questions.
- S1 open/recent: T256 step 1 DONE (lives on after the restart), T253 D1→REVIEW (discovery +
  confirmation JSON, 9 FILTER cells, INFO_ONLY). S2 open/recent: T264 (dashboard plan card
  "No plan — <why>" on failed /api/trade-plan, REVIEW), T230. S3: T250 DONE (NSE lake raw fetch),
  10-21 night: no ready TODO → safe default "keep waiting".
- Uncommitted shared files are NORMAL (six shared files stay uncommitted until the 21:00 S1 gate).

## 4. What the new chat does next (its very next commands)

1. Read this file, then TEAM-PROTOCOL.md, WORKLOCK.md, its own PROGRESS-Sx.md, new MAILBOX lines,
   APPROVALS.md (owner answers first), IDEAS.md (triage new lines), TASKS.md.
2. Act on owner answers first, then MAILBOX requests to you, then the highest-priority TODO you own
   whose dependencies are DONE. Mark it DOING, small steps, tests, local commit of your own files
   only (selective `git add <file>`), then DONE/REVIEW.
3. Need the other session → MAILBOX line + BLOCKED. Need the owner → APPROVALS row (Gujarati,
   one line, safe default) + WAITING-OWNER, keep working other safe things.
4. Stop starting new work before the run's hard stop; finish the current step, run tests, commit,
   write PROGRESS, then end with a 3-line Gujarati summary.
5. Never: live orders, Phase 9, reading/printing secrets, `git push` from a loop, touching
   .env/keyring, raising a test limit to pass, deleting non-temp files, adding Telegram.

## 5. Standing honesty/UI rules (S2 especially)

- Normal full-page scroll, NO inner scrollbars (fit.js crop rule is superseded, owner 2026-10-12).
- Contract names always in Dhan chart-search form, e.g. "AMBUJACEM 27 OCT 2026 CE 280.00"
  (UIKit.formatContract, CE green / PE red chip, Copy + ↗ Broker button, docs/233 §T173/§T176/§T210).
- null → "—" (never 0), PoP capped "≥99%" (never 100%), lot only from the registry,
  INFO ONLY where a study has no proven edge, Telegram removed from everywhere.
- UI tools read-only: never click Save/Enable/Delete live; fixture config.

## 6. Owner report style (all sessions)

Gujarati script, simple words; compact tables first (score 1–10, +/−/±, CALL/PUT/WAIT,
if-this-then-that), label missing data "ડેટા મળ્યો નથી", end with "આગળનું પગલું"
(AGENTS.md, owner 2026-10-16). 3-line Gujarati summary at the end of every loop.
