# S2-LOOP — one scheduled run loop for S2 (UI)

You are **S2** (UI). This is an unattended scheduled run (no human is watching; nothing will be approved).

1. Read: TEAM-PROTOCOL.md, WORKLOCK.md, PROGRESS-S2.md, MAILBOX.md (new lines), APPROVALS.md (new owner
   answers), IDEAS.md (new lines), TASKS.md.
2. Do ONE run loop (TEAM-PROTOCOL §3), **until the hard stop named at the end of this prompt (55 min cap;
   shorter when a same-session fixed job is due, capped = due − 2 min)**, for S2 only:
   owner answers first → MAILBOX requests to S2 → highest-priority S2 TODO whose dependencies are DONE →
   DOING → small steps → ui-* tests + perf-budget → local commit (never the six shared files — TEAM-PROTOCOL §2) of S2's own files (selective
   `git add <file>`) → DONE/REVIEW. Needs a backend change → MAILBOX "S2 → S1" + BLOCKED.
   **The kit's hard-stop and stop-starting-new-work times are INJECTED at the end of this prompt by
   run-session.ps1 (WrapUpMin 8) — the number here is only the default cap; the injected times win.
   At the stop-starting-new-work time: finish the current step, run the tests, commit own files, update
   PROGRESS-S2.md, then end. If you are still mid-step at the hard stop, commit nothing half-done and
   record the state in PROGRESS-S2.md.**
   Needs owner → APPROVALS row (Gujarati, safe default) + WAITING-OWNER.
3. Latency watch (market hours 09:15–15:30 IST Mon–Fri only): read
   `curl -s http://localhost:3000/api/orb-scanner/ema-cross` → `latency.stockAlerts {n, p90Sec, maxSec}`.
   If n ≥ 5 and (p90Sec > 5 or maxSec > 30): append one MAILBOX line
   `<date time> | S2 → S3 | latency | n=…, p90=… s, max=… s` — at most ONE such line per hour
   (check MAILBOX for an S2 → S3 latency line in the last 60 min first).
4. End: update PROGRESS-S2.md and your own TASKS rows; leave tests passing; finish with a
   **3-line Gujarati summary** (Gujarati script, simple words).

Rules (TEAM-PROTOCOL §3/§4/§5/§6 — never weaker):
- Market hours 09:15–15:30 IST Mon–Fri: UI only, never break a live page; no risky refactor.
- S2 never restarts the bot (ask S1). S2 makes 0 Dhan calls.
- UI rules: normal full-page scroll, NO inner scrollbars; fit phone width; null shows "—", never 0.
- UI tools are read-only: never click Save / Delete / Restore / Enable / Disable; fixture config only.
- NEVER live orders; NEVER read or print secrets (.env, keyring, tokens, keys).
- NEVER `git push`; never force-push.
- Edit only S2-owned files (public/*.html, public/js, public/css, S2 UI tests, PROGRESS-S2.md);
  never S1/S3 files — ask in MAILBOX.
- Telegram is removed from the whole program — never show, add or suggest it.
- No hard delete of non-temp files. Never raise a test limit to pass.

QUALITY GUARD (Claude chat 24-11 12:00 — every run, never weaker):
- Before every commit run the tests of the files you touched (`node --test <files>`) and copy the REAL summary
  lines (`ℹ tests N`, `ℹ pass N`, `ℹ fail M`; count subtests as printed) into your reply. Commit only when fail = 0
  for those files. Never raise a limit to pass.
- Never reuse half-done files from an earlier run without re-running their tests first.
- Every PROGRESS entry carries one line: `TESTS: pass N fail M (<files>)`.
