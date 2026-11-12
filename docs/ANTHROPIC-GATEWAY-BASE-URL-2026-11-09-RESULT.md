# Anthropic gateway — WORKING (2026-11-09 12:42 IST)

Same key, no change. The gateway's 429 "Upstream temporarily unavailable" (8 Nov 23:00–00:09 IST, 12/12
tries) cleared by itself. On 9 Nov ~12:42 IST, through the running bot (boot 1794158942687, no restart):
- `POST /api/ai-agent/run` "Reply with exactly: OK" → `ok:true, done, "OK"`.
- Real read-only task (tool `paper-books`, Gujarati summary) → `ok:true`, 779 input / 645 output tokens,
  ledger cost ₹0.376 (informational; plan is fixed-price, no cap).
- Host `claude.opuscode.pro`, Authorization: Bearer, default model claude-haiku-4-5-20251001.

Observations (not fixed):
- The `????` in the answer came from the test prompt: Gujarati sent via Git-Bash curl on Windows was
  mangled to `?` before reaching the bot. Not a bot/gateway fault; the UI path sends UTF-8 correctly.
- The model reported that the `paper-books` tool evidence was truncated/incomplete (no book list, no P&L).
  That is a separate tool-evidence issue in ai-agent's `paper-books` collector — worth a look.

Background: docs/ANTHROPIC-GATEWAY-BASE-URL-2026-11-08.md (base URL, Bearer, launch-env rule, retry).

## Fix: AI-agent tool evidence was "[object Object]" (2026-11-09 12:45 IST)
- Root cause: `collectEvidence` did `truncate(data, 5000)` and `truncate` does `String(data)`. Every tool
  returns parsed JSON (an object), so the model received the literal text `"[object Object]"` for ALL 7
  tools (master-trades, paper-books, oi-change, stock-moments, gamma-blast, pattern-signals, best-of-best).
  That is why the answer said the paper-books data was "incomplete". Every earlier AI-agent answer that
  used tools was based on no tool data at all.
- Fix (`ai-agent.js`): new `compactEvidence(data, cap)` sends real JSON. If too big it shrinks in steps
  (drop file-provenance `sources`, cut long strings with `…`, cut long arrays with "N more items cut"),
  never rounding or inventing numbers; a final hard cut is the last resort.
- Budget: evidence block 20k → 40k chars; per tool 12k (1–3 tools) down to 6k (6 tools). Plan is fixed-price.
- Live paper-books payload (14.7k chars): 12k cap → valid JSON, all 11 books + totals; 6k cap → valid JSON,
  totals + 5 books (rest marked cut).
- Tests: new `test/ai-agent-evidence.test.js` 14/14; anthropic-base-url 15/15; ui-ai-agent 25/25.
- Activation: needs a server restart; market was OPEN (Mon 12:44), so restart deferred to ≥ 15:40 IST,
  with the Claude-shell ANTHROPIC_* vars stripped.
