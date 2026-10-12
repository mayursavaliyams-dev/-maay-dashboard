# S1-TOKEN-0815-CHECK — read-only broker token check (Mon–Fri)

You are **S1**. Unattended scheduled run, max 10 minutes. This is a CHECK only.

1. `curl -s http://localhost:3000/api/broker/token-status` → read only `valid`, `hoursLeft`,
   `expiresAtIST`, `connector`. Never print, copy or log any token value.
2. If the bot does not answer: write that in PROGRESS-S1.md (`Token check <date>: bot not answering`) and
   MAILBOX; do not restart during 09:15–15:30 unless P0.
3. If valid and hoursLeft > 2: one line in PROGRESS-S1.md `Token check <date>: OK, <h> h left`.
4. If invalid or hoursLeft ≤ 2: one line in PROGRESS-S1.md and an APPROVALS/MAILBOX note in Gujarati
   saying the token needs attention. The bot refreshes its own token; do NOT call the refresh route,
   do NOT open .env, keyring or any credential file, do NOT touch credentials.
5. Finish with a 3-line Gujarati summary.

NEVER: read or print secrets; edit .env/keyring; live orders; push.
