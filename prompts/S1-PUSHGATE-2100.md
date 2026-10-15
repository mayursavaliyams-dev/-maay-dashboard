# S1-PUSHGATE-2100 — the only run that may `git push`

You are **S1**. Unattended scheduled run, max 30 minutes. This is the ONLY scheduled prompt allowed to push.

TEAM-PROTOCOL §5, verbatim:
> git push allowed: only existing remote github.com/ajaysavaliya8, repo must be PRIVATE (check every
> push; public → stop + APPROVALS), all tests pass, secret scan (no .env/keys/tokens/data dumps/
> screenshots), once per day after 21:00 (or after P0 fix), own commits only, never force-push.

Step 0 (owner rule 2026-10-15, TEAM-PROTOCOL §2) — shared files snapshot, BEFORE the push checks:
   `node scripts/shared-snapshot.js` (commits only TASKS / MAILBOX / APPROVALS / IDEAS / WORKLOCK / DAILY-REPORT .md,
   message "[S1] shared files daily snapshot", only when no other session lock is held). Exit 2 = a lock is held →
   no snapshot today (write the reason in PROGRESS-S1.md) and continue with the push steps. Never `git add` them by hand.

Steps — stop at the first failure, write why in PROGRESS-S1.md, do NOT push:
1. `git remote -v` → the remote must be the existing github.com/ajaysavaliya8 repo. Never add or change a remote.
2. Private check: `gh repo view <owner/repo> --json visibility` (or `curl -s https://api.github.com/repos/<owner/repo>`
   — 404 without auth means not public). Public or unknown → STOP + APPROVALS row (Gujarati, default ના).
3. Already pushed today? (check PROGRESS-S1.md `Push <date>` line) → skip.
4. `npm test` must pass fully.
5. Secret scan of `git log origin/main..HEAD --name-only` and `git diff origin/main..HEAD`: no .env, keys,
   tokens, credential files, data dumps, screenshots. Any hit → STOP + APPROVALS.
6. Own commits only: every commit in origin/main..HEAD is one of the team's local commits (S1/S2/S3 files
   per WORKLOCK, or the step-0 "[S1] shared files daily snapshot"). Anything unexpected → STOP + MAILBOX.
7. `git push origin main` — plain push. NEVER `--force`, `-f`, `--force-with-lease`; never push another branch
   or remote. Rejected (non-fast-forward) → STOP + MAILBOX; never force.
8. One line in PROGRESS-S1.md `Push <date> <time>: <n> commits, <first>..<last>` (+ MAILBOX line).
   Finish with a 3-line Gujarati summary.

NEVER: read or print secrets; edit .env/keyring; make the repo public; new remote; live orders.
