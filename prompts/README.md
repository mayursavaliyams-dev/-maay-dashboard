# prompts/ — scheduled Claude Code run prompts (AUTO-START KIT)

Owner: **S1** (created by S2 on 2026-10-13 on the owner's order; S1 owns and edits these from now on —
S2/S3 ask S1 in MAILBOX.md for a change to their own prompt).

Each file is read by an unattended `claude -p` run started by Windows Task Scheduler through
`scripts/run-session.cmd <Sx> <prompt>`. The full design is in docs/246-AUTO-START-KIT.md.
The times below are defined in ONE place, `scripts/schedule.psd1`; the fixed-time jobs have priority
over the loops, and every run gets a "Hard stop at HH:MM" line plus the unattended rules (never ask, no
background jobs) appended (docs/246 §8-9, §14). While Claude is usage-limited the loops are skipped;
TOKEN / REPORT / PLAN still run (as a local summary without Claude if the limit is still active).

| File | Session | When (IST) | Job |
|---|---|---|---|
| S1-LOOP.md | S1 | Mon–Fri hourly :03, 08:03–16:03 · Sat–Sun hourly 07:03–23:03 | one TEAM-PROTOCOL §3 run loop |
| S2-LOOP.md | S2 | Mon–Fri 08:33, 10:33, 12:33, 14:33, 16:33 · Sat–Sun hourly 07:33–23:33 | one run loop (UI) + latency watch |
| S3-LOOP.md | S3 | Mon–Fri 02:48 + 22:48 · Sat–Sun 02:48, 06:48, 18:48, 22:48 (60-min cap) | one run loop (backtest only) |
| S1-NOTE-0730.md | S1 | 07:30 daily | morning note / pre-market plan |
| S1-TOKEN-0815-CHECK.md | S1 | 08:15 Mon–Fri (never skipped) | read-only token health check |
| S2-PART-1650.md / S3-PART-1650.md | S2 / S3 | 16:50 daily | daily report part line in MAILBOX |
| S1-REPORT-1700.md | S1 | 17:00 daily (never skipped) | DAILY-REPORT.md (Gujarati, 8 sections) |
| S1-PUSHGATE-2100.md | S1 | 21:00 daily | the ONLY run allowed to `git push` (§5 rules) |
| S1-PLAN-2230.md | S1 | 22:30 daily (never skipped) | nightly plan: TASKS rows + ROADMAP |

Rules that apply to every prompt: keep it short and explicit; never weaken a TEAM-PROTOCOL §5 rule;
only S1-PUSHGATE-2100.md may push (run-session.ps1 blocks `git push` for every other prompt).
