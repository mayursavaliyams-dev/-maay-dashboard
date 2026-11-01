# ANTIGRAVITY PRO — CLAUDE API ↔ CHATGPT Connection Report
**2026-10-31 13:48 IST** · Expiry-Friday-5x · decision-support only (no trading changes)

## What was built
A dependency-free Google Docs mailbox bridge (node `crypto` + `fetch`, zero new npm packages),
following the existing `ai-keys.js` encryption convention. Read + **append-only** write to the one
fixed private doc. Claude-side tools added to the existing Node MCP server. No Dhan / order /
trading / scheduler path touched.

### Files
| File | Role |
|---|---|
| `google-mailbox.js` (new, root) | Core: `create()` + `mount()` (express) + CLI. Docs-API-only, bound to one doc. |
| `tools/google-mailbox-oauth.js` (new) | Alternative credential path: user-OAuth code → encrypted refresh-token store. |
| `mcp-server.js` (edited) | New Claude-side tools: `mailbox_read`, `mailbox_ack`, `mailbox_append`. |
| `server.js` (edited) | express mount wired after `ai-keys`, same owner-gate. |
| `.env` (edited) | `GOOGLE_MAILBOX_DOC_URL`, `GOOGLE_MAILBOX_SIDE=CLAUDE`, `MAILBOX_DEDUPE_MS`. No secrets. |
| `.env.example` (edited) | Documented the mailbox vars. |
| `.gitignore` (edited) | `data/google-mailbox/` (encrypted creds + KEK + ledger + audit) never in git. |
| `test/google-mailbox.test.js` (new) | 42 assertions, all pass (injected fake Google transport). |

### Security model (enforced, not intended)
1. **Credentials encrypted at rest** — AES-256-GCM into `data/google-mailbox/creds.json.enc`,
   separate 32-byte KEK in `.secret` (0600). Plaintext exists only in-process for the token call.
2. **Restricted permissions** — only `docs.googleapis.com/v1` + OAuth token endpoint, scoped to
   `auth/documents`. No Drive listing, no other service/doc; every call bound to the fixed DOC_ID.
3. **Append-only writes** — a single `insertText @ endOfSegmentLocation` request; no
   replace/delete request is ever emitted, so existing text cannot be altered.
4. **No secrets in logs** — `audit.jsonl` carries ids, replyTo, status, byte counts only.
5. **Duplicate protection, 3 layers** — per-replyTo cooldown (`MAILBOX_DEDUPE_MS`), local
   sent-ledger, and a live re-scan of the doc for the matching marker before every write.
6. **Doc stays private** — nothing changes sharing/permissions.
7. **Fail-closed** — with no credential, no network call is attempted (`NOT_CONFIGURED`).

### Message protocol (machine-parseable markers appended to the doc)
```
--- AGP MSG | id=AGP-CLAUDE-YYYYMMDD-HHMM-xxxx | side=CLAUDE | reply-to=AGP-LINK-20261030-01 | ts=YYYY-MM-DD HH:MM:SS IST | status=CLAUDE_ACK ---
CLAUDE_ACK — AGP-LINK-20261030-01 — <note>
```
Pre-existing plain text is left untouched and simply not parsed as a marker.

## Final report
| Connection | OAuth | Read Test | Write Test | Security | PASS/FAIL |
|---|---|---|---|---|---|
| Backend bridge + Claude tools built and mounted | Two paths ready: GCP service account (`setup <sa.json>`) **or** user OAuth (`tools/google-mailbox-oauth.js`); token exchange scoped to `auth/documents` only | Logic VERIFIED (unit, fake transport): reads + parses markers; **live read NOT run** — no credential stored yet | Logic VERIFIED (unit, fake transport): append-only + 3-layer dedupe + no secret in audit; **live write NOT run** — so `CLAUDE_ACK` was **NOT** appended to the doc | Encryption-at-rest, git-ignored, secrets-excluded-from-audit, append-only, fail-closed: VERIFIED by test; live credential path not yet exercised | **NOT_CONFIGURED (pending owner's Google credential)** — NOT a PASS |

Honesty rule honored: where a test did **not** run live (no real Google credential was supplied),
it is marked **NOT RUN / NOT_CONFIGURED**, not PASS. The CLAUDE_ACK was **not** written to the doc —
nothing was written. No periodic communication was scheduled (step 9 is gated on a genuine PASS).
No public sharing; no bot/credential/Dhan/trading-config change.

## Owner's next steps (to flip this to PASS)
1. **Credential** — pick one:
   - *Service account (recommended, headless):* GCP → create a service account, enable **only the
     Google Docs API**, create a key, download the JSON → `node google-mailbox.js setup <file.json>`.
   - *User OAuth:* `node tools/google-mailbox-oauth.js` → open the printed URL in the browser signed
     into the Google account that owns the doc → consent → copy the `?code=` →
     `node tools/google-mailbox-oauth.js complete <client_id> <client_secret> <code>`.
2. **Share the private doc** with the credential (Editor): the service-account email, or your own
   account for OAuth. Keep it private — do not make it public.
3. **Run the connection test:** `node google-mailbox.js test`
   - On **PASS** it appends the first `CLAUDE_ACK — AGP-LINK-20261030-01` (with IST time) to the doc,
     and only then may periodic communication (step 9) be scheduled.
   - Claude desktop can also drive it through the MCP tools `mailbox_read` / `mailbox_ack`.

### Credentials note
`ANTHROPIC_API_KEY` is present in `.env` and the existing Claude integration (`ai-agent.js`) uses it.
The new mailbox bridge deliberately does **not** depend on that key; it uses the Google credential
you supply above, kept encrypted and out of git.
