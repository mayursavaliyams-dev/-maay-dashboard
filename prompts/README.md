# prompts/ — scheduled Claude Code run prompts (AUTO-START KIT)

Owner: **S1** (created by S2 on 2026-10-13 on the owner's order; S1 owns and edits these from now on —
S2/S3 ask S1 in MAILBOX.md for a change to their own prompt).

Each file is read by an unattended `claude -p` run started by Windows Task Scheduler through
`scripts/run-session.cmd <Sx> <prompt>`. The full design is in docs/246-AUTO-START-KIT.md.
The times below are defined in ONE place, `scripts/schedule.psd1`; the fixed-time jobs have priority
over the hourly loops, and a loop's prompt may get a "Hard stop at HH:MM" line appended (docs/246 §8-9).

| File | Session | When (IST) | Job |
|---|---|---|---|
| S1-LOOP.md | S1 | hourly :03, 07:03–23:03 | one TEAM-PROTOCOL §3 run loop |
| S2-LOOP.md | S2 | hourly :33, 07:33–23:33 | one run loop (UI) + latency watch |
| S3-LOOP.md | S3 | hourly :18, 16:18–08:18 + all day Sat/Sun | one run loop (backtest only) |
| S1-NOTE-0730.md | S1 | 07:30 daily | morning note / pre-market plan |
| S1-TOKEN-0815-CHECK.md | S1 | 08:15 Mon–Fri | read-only token health check |
| S2-PART-1650.md / S3-PART-1650.md | S2 / S3 | 16:50 daily | daily report part line in MAILBOX |
| S1-REPORT-1700.md | S1 | 17:00 daily | DAILY-REPORT.md (Gujarati, 8 sections) |
| S1-PUSHGATE-2100.md | S1 | 21:00 daily | the ONLY run allowed to `git push` (§5 rules) |
| S1-PLAN-2230.md | S1 | 22:30 daily | nightly plan: TASKS rows + ROADMAP |

Rules that apply to every prompt: keep it short and explicit; never weaken a TEAM-PROTOCOL §5 rule;
only S1-PUSHGATE-2100.md may push (run-session.ps1 blocks `git push` for every other prompt).
