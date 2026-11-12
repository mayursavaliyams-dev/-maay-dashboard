# Daily AI Research Task (owner order 2026-11-03)

Portable record. The owner asked: "Bot ne Claude API kevi riri use kari shake, eno
BEST USE — bot mate research karine task ready karine scheduled kari do."
Deliverable: one scheduled **post-close research recap** task, fail-closed, paper-only,
**no new monthly spend cap** (owner correction: record spend, never cap it).

## What was built

| Piece | File | What it does |
|---|---|---|
| Runner | `tools/daily-ai-research.js` | Weekend + exchange-holiday skip (reads `config/market-holidays.json`, the bot's one list); POSTs the fixed research question to the RUNNING bot's `POST /api/ai-agent/run` (the read-only research agent, mounted at `server.js:15534`); appends ONE honest line to `data/daily-research-log.jsonl` |
| Prompt | `config/daily-ai-research-prompt.md` | The owner-editable research question (Gujarati, ≤ 15 lines): market direction, top OI movers, notable moments, engine P&L, data-quality gaps, next-day setup, one suggested step. Runner reads it from this file — no second copy in code |
| Task .bat | `tools/daily-ai-research.bat` | Task-Scheduler entry point; writes the runner's stdout to `data/logs/daily-ai-research.log` |
| Installer | `tools/daily-ai-research-install.ps1` | Registers the task "Expiry-Friday-5x DAILY-AI-RESEARCH", weekdays 16:15 IST; `-Uninstall` to remove; matches the discipline of `tools/results-watch-install.ps1` |
| Test | (7 cases, passed 2026-11-03) | DONE / BOT_DOWN / ROUTES_MISSING (404) / KEY_INVALID (401, ₹0) / SKIP_HOLIDAY / TIMEOUT / prompt-from-config |

## Fail-closed contract (the safety, since there is no monthly cap)

| Condition | Log status | Billed | Retry |
|---|---|---|---|
| Weekend | `SKIP_WEEKEND` | 0 | — |
| Exchange holiday | `SKIP_HOLIDAY` | 0 | — |
| Bot not running | `BOT_DOWN` | 0 | next day |
| Agent route 404 (boot predates the mount) | `ROUTES_MISSING` + "restart needed" | 0 | after restart |
| No valid key / 401 | `KEY_INVALID` | **0** | never (a dead key does not become a busy loop) |
| Provider timeout (90 s) | `TIMEOUT` | the agent's existing estimate (api-spend behaviour, stated) | next day |
| api-spend guard refuses | `BUDGET_BLOCKED` | per the guard | next day |
| Run OK | `DONE` + taskId + tokens + billed ₹ | real figure | — |

Every case exits 0: a scheduled job must not crash-loop.

## Cost (ESTIMATE until the first billed run; then the ledger is the truth)

- Model: `claude-haiku-4-5-20251001`. Price (bot's own verified table,
  `config/api-prices.json`, status=verified, checked 2026-10-12): **$1/M input,
  $5/M output**.
- One run ≈ 4k input + ~1k output tokens ≈ **$0.005 ≈ under ₹1** (22 weekday runs a
  month ≈ well inside the owner's ₹4,500 monthly figure even at a 10× error on the
  estimate). The number is an ESTIMATE — the agent's task ledger
  (`data/ai-agent/tasks.json`) records the ACTUAL billed ₹ per run, and the runner's
  log line carries `costInr`.
- Web research for external cost-management practices could NOT produce claims this
  session (the fan-out fetches came back empty); no external figures are asserted.
  Sizing above uses ONLY the repo's verified price row + the owner's budget statement.

## Measured 2026-11-03

- Live end-to-end run: `KEY_INVALID` — the `.env` key returns **401 invalid x-api-key**,
  and the encrypted panel store (`data/ai-keys`) is empty. Log line:
  `{"day":"2026-11-03","status":"KEY_INVALID","costInr":0,"note":"HTTP_401: invalid x-api-key"}`.
  This is the expected fail-closed result, not a failure of the task.
- `GET /api/ai-agent/health` (bot running): `anthropic: true, openai: true, default: anthropic`
  — the route is live; only a valid key is missing.

## Owner's remaining steps

1. **Save a valid key once** (the one missing input):
   `POST /api/ai-keys {provider:"anthropic", key, makeDefault:true}` →
   `GET /api/ai-keys/test?provider=anthropic` must say 200/OK. No bot restart needed —
   the agent resolves the panel key live per call.
2. **Register the schedule** (PC-side): `powershell -ExecutionPolicy Bypass -File tools\daily-ai-research-install.ps1`
3. **First billed run**: `schtasks /Run /TN "Expiry-Friday-5x DAILY-AI-RESEARCH"` —
   expect a `DONE` line with a real `costInr`.

## What is NOT in scope here

No live orders (paper-only project rule), no restart of the bot, no change to
`api-spend.js`'s guard, no new cap, no secrets in logs (the log carries status +
taskId + billed ₹, never a key).
