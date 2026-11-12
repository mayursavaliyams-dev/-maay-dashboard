# Anthropic gateway (reseller) base URL — 2026-11-08

## What changed
The owner bought an Anthropic-compatible reseller key (Opus Code, `sk-ant-opm-…`, "Max 20x Plan").
Such keys work only against the reseller gateway, not `api.anthropic.com`. Every Anthropic call
site now honours an optional env var:

```
ANTHROPIC_BASE_URL=https://claude.opuscode.pro/api
```

Gateway facts (from https://www.opuscode.pro/docs, collected 2026-11-08 22:25 IST):
- Messages endpoint: `POST {base}/v1/messages` → `https://claude.opuscode.pro/api/v1/messages`
- Auth: `x-api-key` or `Authorization: Bearer` — the existing `x-api-key` header works.
- Models: `GET {base}/v1/models` (no key needed). `claude-haiku-4-5-20251001` (the bot default) is served.

| File | Call | Behaviour |
|---|---|---|
| `claude-ai.js` | all trading-loop / `ask()` calls | host + `/…/v1/messages` from base URL |
| `ai-agent.js` | AI agent (anthropic provider only) | same |
| `pine-converter.js` | Pine conversion | same |
| `ai-keys.js` | key test (`/v1/models`) | same |
| `preflight-credentials.js` | preflight paid probe | same (guard-before-call order kept) |

Rules: unset → `api.anthropic.com` exactly as before; only `https:` URLs are accepted (a key is never
sent over plain http); malformed URL → default; trailing slash trimmed.

## Key limits (owner screenshot, 2026-11-08) — NOT unlimited
- 5-hour rolling token window (0.5% used at check time)
- 60 requests/min (1 req/s)
- Expires **2026-11-21 19:03** — AI calls will fail after that until a new key is set.

## Activation
- Owner put `ANTHROPIC_API_KEY`, `ANTHROPIC_BASE_URL`, `CLAUDE_AI_ENABLED=true` in `.env` themselves
  (the agent did not write or read the key).
- Owner-approved single restart 2026-11-08 22:35 IST: old server PID 22860 stopped, `start-bot.ps1` ran
  once → new PID 19748, boot 1794157551842, health ok. Warehouse helpers skipped (unchanged).
- After restart: `/api/claude-status` → `enabled:true, hasApiKey:true`; execution `paper:true,
  enabled:false, liveOrdersPossible:false`.
- NOT verified: a real round-trip through the gateway (the agent's test call was blocked by the
  harness permission classifier). Verify via the key-status page ("Last used" / "Last 24 hours"
  increasing) or by running `npm run preflight` style credential check.

## Tests
- New `test/anthropic-base-url.test.js`: 10 checks (default, gateway host/path, trailing slash,
  http rejected, malformed fallback, header, wiring in 4 other files). PASS.
- `test/api-spend.test.js` 51 PASS, `preflight-credentials` 31 PASS, `ui-ai-agent` 25 PASS,
  `monday-preflight` 57 PASS.
- `test/ai-keys.test.js` fails to PARSE (top-level `await` in a CommonJS file, line 71) — pre-existing,
  unrelated to this change; not fixed here.

## Governance notes
- The 2026-11-03 api-spend cap removal is unchanged: spend is still recorded to the ledger.
- No orders, no strategy/config change, no credential handled by the agent.

## Follow-up (same session)
- `ai-keys.js` key test: on a gateway, `/v1/models` is public ("No key required"), so a 200 would be a
  false pass. It now reports `UNVERIFIED` (gateway reachable, key not proven) instead of `OK`.
- `tools/save-ai-key.js` still checks `api.anthropic.com` only; a reseller key will be "NOT SAVED"
  there. Not needed — the key lives in `.env`. The key-status page puts the key in a URL query, so the
  bot deliberately does NOT call it.
- `tools/daily-ai-research.js` calls the local server (`/api/ai-agent/run`), so it uses the gateway
  through `ai-agent.js` automatically.

## Live try 22:42 IST — 401 "invalid x-api-key" → switch gateway auth to Bearer
- First real bot call (`POST /api/ai-agent/run`, read-only `paper-books` tool) → `HTTP_401: invalid x-api-key`,
  "nothing billed". `.env` has exactly one ANTHROPIC_API_KEY line (43 chars, no CR/space).
- The same key is in the Windows User env as `ANTHROPIC_AUTH_TOKEN` with `ANTHROPIC_BASE_URL` → Claude Code
  sends it as `Authorization: Bearer`, and that path is in use (key page: 56K requests). So on a gateway host
  all four call sites (claude-ai, ai-agent, pine-converter, preflight) now send `Authorization: Bearer <key>`
  and NOT `x-api-key`; direct `api.anthropic.com` keeps `x-api-key` unchanged.
- Test now 15/15 (adds Bearer/x-api-key header checks and an ai-agent behaviour check in a temp dir).
- Test-hygiene incident: the first version of the ai-agent check wrote one fake `ping` task to
  `data/ai-agent/tasks.json` (taskId t261108-si2y) and one 1-in/1-out row to `data/api-spend/2026-11.jsonl`
  (₹0.0006, at 2026-11-08T17:14:29Z). Not deleted (spend ledger is append-only by owner rule); they are
  test artefacts, not real calls. The test now uses a temp root/ledger and was re-verified: 0 new rows.
- Needs a restart to load; scheduled for after the 1-hour gate (boot 22:35 → ≥ 23:36 IST).

## 22:53–23:00 IST — real cause of the 401 found; gateway now reached
- With the host now in the error text, the bot reported `HTTP_401 … (host api.anthropic.com)`: the request
  was NOT going to the gateway.
- Cause: the bot was relaunched from a Claude Code shell. That shell exports its own
  `ANTHROPIC_BASE_URL=https://api.anthropic.com` (+ `ANTHROPIC_AUTH_TOKEN`, model vars). `start-bot.ps1`
  copies the launching shell's Process env into the server child (OpenAI-key branch), and dotenv 16 does
  not override an existing var, so `.env`'s gateway URL was ignored. The scheduled 08:50 / logon launches
  are not affected (User env already holds the gateway URL).
- RULE for any agent restarting the bot from a Claude Code shell: strip the Claude Code Anthropic vars:
  `env -u ANTHROPIC_BASE_URL -u ANTHROPIC_AUTH_TOKEN -u ANTHROPIC_MODEL -u ANTHROPIC_DEFAULT_OPUS_MODEL
  -u ANTHROPIC_DEFAULT_SONNET_MODEL -u ANTHROPIC_DEFAULT_HAIKU_MODEL -u ANTHROPIC_SMALL_FAST_MODEL
  powershell -NoProfile -ExecutionPolicy Bypass -File start-bot.ps1`
- After a clean relaunch the key is ACCEPTED by `claude.opuscode.pro` (no 401), but every model
  (haiku-4-5, sonnet-4-6, fable-5-1, opus-5-5, sonnet-5, haiku-5-5) answered
  `HTTP_429 Upstream temporarily unavailable` — a gateway-side upstream problem, not our quota (0.5% used).
- Not done, deliberately: making the bot imitate the Claude Code client (user-agent / beta headers /
  system prompt) to get through. That would be working around the provider's access control.
- Added: `ai-agent.js` bounded retry on 429/5xx (4 s, 12 s; stops on owner cancel). Loaded by restart
  boot 1794158942687 (22:59 IST), paper/execution off verified.
- A background probe retries a 1-line prompt through the bot every 5 min for up to 1 hour.
- Restarts this session (owner standing approval + explicit "restart"/"atiyare j"): 22:35, 22:51, 22:52,
  22:54, 22:59 IST — the 1-hour gate was waived by the owner's direct order; market closed (Sunday).

## Probe result 23:00 → 00:09 IST — 12/12 FAIL
Every 5–6 minutes for 69 minutes (each try with the new 2 retries) the gateway answered
`HTTP_429 Upstream temporarily unavailable (host claude.opuscode.pro)`. 0 successful answers. Persistent,
not transient. Most likely the reseller's upstream (a pooled "Max 20x" subscription) serves only Claude Code
clients, or the reseller's upstream is down. Owner action: ask the reseller whether this key may be used as a
plain Anthropic API from a bot. Until then the bot's AI paths fail closed (null / "nothing billed") and all
non-AI work is unaffected. No further probe scheduled.
