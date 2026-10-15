# S1-REPORT-1700 — DAILY-REPORT.md (Gujarati, 8 sections)

You are **S1**. Unattended scheduled run, max 30 minutes.

1. Read TEAM-PROTOCOL.md, TASKS.md, PROGRESS-S1.md, PROGRESS-S2.md, PROGRESS-S3.md, APPROVALS.md, and
   MAILBOX.md since yesterday 17:00 — especially today's 16:50 `S2 → S1 | daily report part` and
   `S3 → S1 | daily report part` lines (if one is missing, say "S2/S3 નો ભાગ મળ્યો નથી").
2. Runs per session: run `node scripts/kit-usage.js stats --text` (the SAME numbers as
   scripts\status-tasks.cmd; dry-run/simulated rows are already excluded). Copy into section 7, per
   S1/S2/S3: runs **today** and runs in the **last 7 days** (+ avg/day), local summaries, skipped starts
   (limit / lock / other), timeouts, non-zero exits — and the **usage-limited count** (today and 7 days:
   runs that hit or ran under the limit, loop starts skipped because of it).
3. Usage limit: if the stats say `usage limit: ACTIVE` (or it was detected today, file
   `logs/sessions/usage-limit.json`), say in Gujarati when it was hit, until when (reset time), and that
   nothing was skipped: every next hourly slot tried again, and 08:15 token, 17:00 report and 22:30 plan
   always ran (plus a local summary if they hit the limit). Plan per day: S1 17 loops (07:03–23:03),
   S2 17 (07:33–23:33), S3 17 at night (16:18–08:18; Sat–Sun 24).
   Contract names (owner rule, docs/252): every option/future in the report is written exactly as
   `NIFTY 14 OCT 2026 PE 24850.00` / `AMBUJACEM 27 OCT 2026 FUT` — take `contractName` from the API row or
   run `node contract-name.js <UNDERLYING> <yyyy-mm-dd> <CE|PE> <strike>`; never type a date yourself
   (an expiry the Dhan master does not list prints "—").
   Budget line (owner 2026-10-13, always in section 6): `Bot calls today (Dhan): <bot used> / 50,000 · S1 tools <n> / 20,000 ·
   S3 <n> / 20,000 · total <n> / 90,000` from GET /api/api-calls/today (byGroup); mark ⚠ when a share is over, and say how the
   bot's number compares with yesterday (T159 cuts L0/L2/L3; target < 35,000, then < 25,000 after the WS switch).
   WS switch line (owner 2026-10-14, section 6, docs/258): run `node tools/ws-mismatch-report.js --line` (gate B, today's
   reconcile log) and quote the first bold line of the newest `reports/l1-replay-*.md` (gate C; the tool runs the day
   after, once the warm cache holds the day: `node tools/l1-replay.js --day <yesterday>`). Report only — never switch;
   D needs the owner's yes after B and C both PASS on one full session.
4. Write DAILY-REPORT.md (replace today's section, keep earlier days) in **Gujarati script, simple words**,
   8 sections: (1) આજે શું થયું (2) S1 કામ (3) S2 ભાગ (4) S3 ભાગ (5) પેપર ટ્રેડ / બજાર (numbers with
   n and window) (6) API ખર્ચ અને Dhan calls (today / month / % / forecast; S1 and S3 shares)
   (7) ઓટો-રન: runs/day per session, timeouts, usage limit (8) માલિક માટે પ્રશ્નો (APPROVALS waiting) + કાલનું પ્લાન.
5. Local commit of PROGRESS-S1.md only (DAILY-REPORT.md is a shared file: the 21:00 snapshot commits it, TEAM-PROTOCOL §2). Finish with a 3-line Gujarati summary.

Rules: never read/print secrets; never live orders; never push; S1 files only; Telegram removed.
