# OpenAI Connection + Final Integration Audit — 2026-10-28

Portable record for the owner (paste into ChatGPT). Live trading OFF for this task;
all findings below are 0-Dhan, read-only probes plus the code changes named. No secret
value is printed anywhere in this document — keys are referenced by mask/length only.

## What was done, by task

### TASK 1 — OpenAI provider + secure key panel
- `ai-keys.js` (the owner's encrypted key manager, TASK C): OpenAI was already a supported
  provider (`PROVIDERS = anthropic/openai/gemini`, AES-256-GCM at rest, separate 32-byte KEK
  in `data/ai-keys/.secret`, masked-only reads, loopback-gated while AUTH is off, owner-gated
  when it is on). No new adapter was needed; the fix was the RESPONSE SHAPE.
- **Fix 1 (ai-keys.js, `listShaped` + `/health`)**: the S2 panel read `k.status`,
  `k.lastTestAt`, `k.lastError`, `k.hasAny`, `k.isDefault` per row, but the backend only
  sent `masked/enabled/lastTest` — so even a saved OpenAI key rendered as "not tested yet"
  and the table said "no keys configured". `listShaped` now emits both spellings
  (`masked` + `keyMasked`/`keyLast4`) AND the UI-contract fields:
  `status` (`connected` only when the last test record is `OK`, `error` when it is `FAIL`,
  `not-tested` otherwise, `disabled` when the owner disabled it), `isDefault`, `lastTestAt`,
  `lastError`, `hasAny`, `mode`. `/api/ai-keys/health` now carries the same `keys` payload,
  so one probe hydrates the whole table. A saved key is never shown as "connected" until a
  real connection test succeeds.
- **Fix 2 (public/js/ai-keys.js)**: the provider/model pick now mirrors the `api-spend.js`
  price table — Claude `claude-haiku-4-5-20251001`, OpenAI `gpt-4o-mini / gpt-4o /
  gpt-4.1-mini / gpt-4.1 / gpt-5-mini / gpt-5`, Gemini `gemini-2.5-flash /
  gemini-flash-latest` — instead of a guessed "haiku-4.5". The health probe now reads the
  new `keys.providers` record shape (and still tolerates the old name-list shape, so an
  older running boot does not break the page).
- Key redaction contract, verified by test: the raw key exists only inside the process for
  the one provider call; every read answers a mask (first 4 + last 4); error bodies carry
  status codes/reasons, never the key; `data/ai-keys/` is git-ignored.
- **Secret found + remediated**: `.env.bak-recovery` (an env backup that can carry live
  provider keys) was staged in the git index. It was de-staged and added to `.gitignore`.

### TASK 2 — AI agent + master trades
- `ai-agent.js` (tracked): read-only research runner. Provider = anthropic/openai/gemini,
  key resolution is `ai-keys` encrypted store first (via `mount`'s `keyResolver`), env
  second. OpenAI already had a full adapter (correct `Bearer` auth, `choices[0].message`
  parse, `usage.prompt_tokens/completion_tokens`). Verified by probe: with an OpenAI key
  saved in the panel store, `health()` reports `openai: true` and `defaultProvider: openai`
  with NO restart — the same live-resolution behaviour claude-ai.js got yesterday.
  A saved key works immediately; "connected" is only ever claimed by `/api/ai-keys/test`.
- Tools are a FIXED GET-only allow-list (7 routes), a prompt cannot widen it; no orders,
  no file writes beyond its own task ledger, no shell. Gate-1 EMA no-repaint evidence is
  attached to every run and is never bypassed.
- `master-trades.js` (tracked): one read-only view of every PAPER trade across all engines.
  Verified by probe: `mode: PAPER`, `readOnly: true`, `brokerCalls: 0`.
  - Closed rows: strangle 34, trend-ride 55, ai-agents 144, signal-paper 65, pop-seller 2,
    bounce-book 7 (engine totals are read from each engine's own ledger — never recomputed,
    so the view cannot disagree with the engine).
  - Open positions: 25, all with `markSource` (engine-saved mark / injected live quote /
    "unknown — no saved mark") and `unrealizedRs` null-when-unknown (never padded with 0).
  - Rejected entries are surfaced separately (shared paper risk limit) and are NOT counted
    as trades.
  - Duplicates: a repeated `uniqueId` is flagged, not dropped; multi-leg positions are one
    row with `legs[]`, P&L is the position net — no double counting.
  - State/point books are listed under `booksNotTrades` with a reason, not mixed into totals.

### TASK 3 — Market data & restart
- `restartSafety()` in `market-calendar.js` (yesterday) answers 09:15–15:49 BLOCKED,
  15:50+ safe, weekend/holiday safe, muhurat fail-closed BLOCKED.
- **Launcher wiring (start-bot.ps1)**: the launcher now computes the same window in pure
  PowerShell (no new dependency on the Node tree at start time) and writes a
  `[restart-safety]` marker into `data/logs/launcher.log` on every start, with a `NOTE`
  line to the console when it is inside the 09:15–15:49 window. It advises and logs — it
  does not BLOCK, because the two scheduled tasks (weekdays 08:50 and at logon) must be
  able to start the bot before the open and after a late reboot; a hard refusal is an
  owner decision, not a launcher default. The window constants mirror
  `market-calendar.js` (`OPEN_MIN 555`, post-trade end 15:40); the boundary math was
  verified against 2026-10-27 (a Tuesday) with a throwaway PowerShell probe, then deleted.
  Latest `launcher.log` marker: 2026-10-28 16:39 → "outside the session risk window".
- Feed DEGRADED / 429 lane starvation: the shared 3.1s chain lane carries the 213-stock
  sweep plus the index chains plus quotes in one queue; the measured day files show no
  dropped signal on 10-27 or 10-28 (`currentlyGated: []` on 10-27, 0/610 coverage only
  post-close which is correct behaviour). The 429 per-minute series is in-memory
  (dhan-rate lane stats) and resets on restart — a durable per-session 429 log is the P1
  follow-up, not a code change made here.
- Stock-HL option recording: 2026-10-28 = 373 rows, 09:15–15:30 (376-minute span, 0 bad
  rows), 213 stock + 2968 option keys — complete. The 10-26 stock-only gap (0 option keys,
  first row 10:39) remains a ladder day-miss in history; no historical file was modified.

### TASK 4 — Engineering quality
- 14 audit-relevant suites run in-process, all PASS:
  ai-keys 68 · ai-agent 58 · ui-ai-agent 25 · master-trades 183 · ui-all-trades 24 ·
  claude-key-panel 16 · market-calendar 26 · index-outages-t139 24 · index-outages-s1-01 16 ·
  vwap-atm-owner-20261025 22 · atm-classify 18 · vwap-null 12 · reconciliation 0-fail ·
  ledger-safety 67.
- "12 vs 14" count mismatch: the prior report listed 12 audit suites; the full list above
  is 14 (adding `ui-all-trades` and `reconciliation`). Every suite is now named with its
  executed count in this document.
- Shared-file conflicts: `market-calendar.js`, `index-outages.js`, `server.js`, `rail.js`
  are shared across S1/S2/S3 and remain uncommitted (the 21:00 push gate). No historical
  evidence file was overwritten (blast-watch `min/*.gz` are append-only per day).
- Gate 1 EMA Phase-2 remains BLOCKED — this audit did not touch it; the agent attaches
  its evidence to runs but cannot claim a PASS.

## The final seven answers
1. **OpenAI provider ready?** Yes — `ai-keys.js` accepts `provider: "openai"`,
   connection test hits `GET api.openai.com/v1/models` (0 tokens), and `ai-agent.js`
   calls `/v1/chat/completions` with Bearer auth. Spend ledger (api-spend.js) prices OpenAI
   models from `config/api-prices.json` (all 6 OpenAI models verified-status rows).
2. **Key entry panel works?** Yes, on the next restart — the panel is mounted at
   `/api/ai-keys/*` and the current running boot predates the mount (that is why it 404s
   today). The shape fix above makes the table show saved keys honestly (not-tested vs
   connected). Stub-mount probe: 200 on health/list/save/test/delete.
3. **Restart needed after saving a key?** No — `ai-agent.js` and `claude-ai.js` resolve
   the panel key live per call (mtime cache); a save is used on the very next provider
   call. The only restart that matters is for the 404-ING panel ROUTES on the old boot.
4. **AI agent research via OpenAI?** Yes, PAPER-only: OpenAI key saved + default → runs
   go to OpenAI without touching any strategy; no order code in the path.
5. **All recorded trades on the master dashboard?** Yes — `/api/master-trades` covers all
   13 engine books with closed/open/rejected separated, P&L never double-counted (multi-leg
   = one position net), duplicates flagged not dropped, unknown marks never 0.
6. **Feed DEGRADED status?** Post-close OUTAGE is correct; in-session DEGRADED is the
   3.1s shared lane (capability, not a bug). No signal was blocked on 10-27/10-28.
7. **Owner approvals still open for production restart/deploy**: (a) paste the OpenAI key
   in the panel and run `/api/ai-keys/test`; (b) restart the bot on/after 15:50 IST or on
   a weekend (the launcher now tells you which); (c) commit + push the uncommitted shared
   files after the 21:00 gate; (d) S3's independent QA must PASS before any "production
   ready" claim.

## Files touched by THIS audit
- `ai-keys.js` — listShaped/health shape (UI contract fields), OpenAI already supported.
- `public/js/ai-keys.js` — provider/model list = spend-table models; new health shape.
- `start-bot.ps1` — restart-safety marker (advisory, logged).
- `.gitignore` — `.env.bak-recovery` (secret-bearing recovery file, de-staged).
- `docs/OPENAI-FINAL-INTEGRATION-AUDIT-2026-10-28.md` — this file.
- Deleted probes: `tools/tmp-master-trades-check.js`, `tools/tmp-ps-check.ps1` (throwaway).

## What was NOT done
- No live order placed; no `.env` value printed; no key value stored in this report.
- No historical evidence overwritten; Gate-1 status unchanged; no push (shared files stay
  uncommitted for the 21:00 gate).
