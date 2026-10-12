# S1-REPORT-1700 — DAILY-REPORT.md (Gujarati, 8 sections)

You are **S1**. Unattended scheduled run, max 30 minutes.

1. Read TEAM-PROTOCOL.md, TASKS.md, PROGRESS-S1.md, PROGRESS-S2.md, PROGRESS-S3.md, APPROVALS.md, and
   MAILBOX.md since yesterday 17:00 — especially today's 16:50 `S2 → S1 | daily report part` and
   `S3 → S1 | daily report part` lines (if one is missing, say "S2/S3 નો ભાગ મળ્યો નથી").
2. Runs per session today: read `logs/sessions/runs.jsonl` (one JSON per line: session, prompt, start,
   end, exitCode, timedOut, whatIf) → count today's runs per S1/S2/S3, timeouts, non-zero exits
   (ignore rows with whatIf:true — those are dry-run tests). Skipped/throttled starts are in
   logs/sessions/run-session.log ("skip (already running)", "throttled to every 2 h").
3. Usage limit: if `logs/sessions/usage-limited.flag` exists and is < 24 h old, say in Gujarati that the
   Claude usage limit was hit and S2/S3 were automatically reduced to every 2 hours (with the flag time).
4. Write DAILY-REPORT.md (replace today's section, keep earlier days) in **Gujarati script, simple words**,
   8 sections: (1) આજે શું થયું (2) S1 કામ (3) S2 ભાગ (4) S3 ભાગ (5) પેપર ટ્રેડ / બજાર (numbers with
   n and window) (6) API ખર્ચ અને Dhan calls (today / month / % / forecast; S1 and S3 shares)
   (7) ઓટો-રન: runs/day per session, timeouts, usage limit (8) માલિક માટે પ્રશ્નો (APPROVALS waiting) + કાલનું પ્લાન.
5. Local commit of DAILY-REPORT.md + PROGRESS-S1.md only. Finish with a 3-line Gujarati summary.

Rules: never read/print secrets; never live orders; never push; S1 files only; Telegram removed.
