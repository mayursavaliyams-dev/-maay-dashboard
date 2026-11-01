# 3-Day Market-Closed: Restart + Full Testing Plan (owner-authorized 2026-10-30)

Owner: "next 3 day have market close che, tamare changes restart testing mate full times che."
Full access to Claude's changes granted. This plan is the sequence. All restarts: after-close
(no market day here at all), <= 1/hour, existing launcher (`start-bot.bat` / launcher), 0
orders. Claude (VM) verifies from data files; the PC (Windows) runs the restart command.

## Pre-restart blockers (measured 2026-10-30, 0 Dhan)

| Blocker | Status | Who | Action |
|---|---|---|---|
| catch-triage DRIFT (32 stale sidecar keys; T46's 10-25 server.js edits shifted catches) | FAIL | Claude (S1 file) | Re-derive on PC: `node scripts/catch-triage.js` → move each drifted key to `retired[]` with a one-line reason (FIXED/DRIFT — the documented mechanism, "never deleted"). Claude prepares the exact 32-entry patch; owner reviews + applies |
| estate-boundary: root `.env` still holds `DHAN_ACCESS_TOKEN` | FAIL | **Owner only** | Remove/relocate the value from the root `.env` (T24 single-source rule; Claude never touches credential files). Without this, restart-gate "all tests pass" can't be met |
| git-env-only suites (repo-integrity, perf-budget) | FAIL in VM only (E:/.git unreachable from the VM) | none | PASS on the PC — run the full `npm test` there; these are environment, not defects |
| A28's other 27 named suites | unknown since 10-24 | PC | The full `npm test` on the PC settles it; anything newly red is reported, not papered over |

## Day 1 — 2026-10-30 (tonight's 16:00–08:00 window)

1. Owner removes `DHAN_ACCESS_TOKEN` from the root `.env` (owner action, above).
2. Claude applies the catch-triage retired[] patch; PC: `node test/catch-triage.test.js` → must pass.
3. PC: `npm test` full suite (git available). Target: green, or only suites with a named reason.
4. PC restart #1 via the existing launcher (market-closed, >= 1 h since the last boot — today's boot was 08:50, so any time after 09:50; we are far past).
5. Claude verifies from disk: NEW bootId in `data/boot-log.jsonl`, `data/ops/health.json` ok:true, all previously "LIVE after next restart" routes now answering 200, `/api/stock-paper/movement` + alerts routes live, 0 "mount failed" since boot.
6. Backfill: start the long Windows worker (`node tools\stock-paper-backfill.js run --yes-call-dhan`) — it resumes from the checkpoint and mirrors to `/backfill-board.html` live.

## Day 2 — 2026-10-31

1. Backfill runs overnight (board page = live view; STOP marker to pause).
2. Claude, from held data only (0 Dhan): T42 Phase-8 learning report (5,398 lines of
   `data/alerts-engine/learning.jsonl` — trigger n ≥ 200 long met, per-day 2X/SL per factor,
   n<30 → "—", proposals → APPROVALS rows, 0 config changes); official scorecard + capture
   census extended through the last closed session.
3. If any Day-1 restart left a route stale → second restart (owner, after-close, >= 1 h gap).
4. SuperTrend/EMA alert INFO digest: day-2's match counts, direction mix, cancel-levels present.

## Day 3 — 2026-11-01

1. Full suite re-run on PC after Day-2 report commits (reports only, 0 config).
2. Event-study next step (extraction kickoff, protocol v1 frozen — measured state file, not "done").
3. Third restart only if Day-2/Day-3 changes need activation; otherwise none.
4. Closing report: what is live (new bootId + route checks), what is still pending + why,
   Dhan-call totals, next-trading-day readiness (pre-market checks 08:30).

## Restart safety rules (unchanged, from TEAM-PROTOCOL §5 / WORKLOCK)

- No restart during market hours (none expected, 3 closed days).
- Max one restart per hour; launcher = existing `start-bot.bat`/launcher (4 warehouse helpers retained).
- Tests passing is a pre-condition; a restart that loads known-failing work is never "safe."
- Claude's verification is file-based (boot-log, ops/health, route status); the owner's PC performs the restart.
- No push (A25/A28 still open), no new credentials, no budget raise, no STOP-marker deletion without owner say-so.
