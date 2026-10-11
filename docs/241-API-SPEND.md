# 241 — Paid AI API spend ledger + budget guard (T15)

Built 2026-10-12 00:xx IST by S1 (autopilot loop 0000). Paper only. Not committed. No restart: the route goes
live at the next allowed restart (outside 09:15–15:30, coordinator decides).

## Owner rule (TEAM-PROTOCOL §5, 11-Oct-2026)

- Paid AI APIs: **Claude + OpenAI only**. Keys are put in the keyring by the owner; this code never reads or prints them.
- Budget **₹4,500 / month** (IST calendar month). Raising it needs owner approval — so it is a constant
  (`BUDGET_INR` in `api-spend.js`), not a config key.
- Guard before every call: **≥70 % → P4 note; ≥90 % → P2 note and only P0/P1 may use AI; ≥100 % → no paid
  calls until next month.**

## Where the bot calls a paid AI API today (Verified by grep, 2026-10-12)

| # | Site | Provider / model | Priority given | When it can run |
|---|---|---|---|---|
| 1 | `claude-ai.js` `_claude()` — the one HTTPS client for: `claudeSignalFilter` (P2), `claudeTradeNarration` (P4), `claudeGammaBlast` (P3), `claudeMeanReversion` (P3), `ask()` (default P3; callers: `fo-agents.js`, `fo-analyst.js`, `stock-agents.js`, via `ai.js`/`server.js`) | Anthropic, `claude-haiku-4-5-20251001` (default) | per function, above | only if `CLAUDE_AI_ENABLED=true` **and** `ANTHROPIC_API_KEY` set |
| 2 | `pine-converter.js` `convert()` | Anthropic, `claude-opus-4-7` | P3 | only if the key is set (owner-initiated Pine conversion) |
| 3 | `preflight-credentials.js` `anthropic()` probe (`max_tokens: 4`) | Anthropic, `CLAUDE_MODEL` or haiku | P2 | only if key set and `CLAUDE_AI_ENABLED=true` |

Not paid calls: `news-engine.js` (only reads the flag; no request code), `news-finder.js` / `fo-rules.js`
(local model, no key by design), `tools/secret-scan.js` (pattern only). **No OpenAI call site exists.**
Memory: the owner has no Anthropic API key today and `CLAUDE_AI_ENABLED` should be false — so today all three
sites return before the guard; the ledger stays empty until a key exists. (Unknown: the live `.env` value; not read.)

## api-spend.js

- `record(provider, model, inputTokens, outputTokens, {priority, purpose, cacheWriteTokens, cacheReadTokens, estimated})`
  → appends one row to `data/api-spend/<YYYY-MM>.jsonl` (IST month) under the `safe-write` lock:
  `{at, provider, model, inputTokens, outputTokens, usd, inr, usdInr, priceKnown, priceEvidence, pricesAsOf, priority, purpose, tokensEstimated}`.
  A provider other than `anthropic` / `openai` throws.
- Tokens come from the provider response (`usage.input_tokens` / `output_tokens`, cache tokens at 1.25× / 0.1×
  of the input price). A **timed-out** Claude request is recorded conservatively (input ≈ body chars ÷ 4,
  output = `max_tokens`, `tokensEstimated:true`), because it may still be billed.
- `guard(priority)` → `{allowed, level:'ok'|'70'|'90'|'100', reason, pct, monthInr, budgetInr}`:

  | month spend | level | allowed | note (once per month per level) |
  |---|---|---|---|
  | < 70 % | ok | all | — |
  | ≥ 70 % | 70 | all | P4 |
  | ≥ 90 % | 90 | P0, P1 only | P2 |
  | ≥ 100 % | 100 | none | P2 |

- **Fail-closed:** bad/missing priority, missing or broken `config/api-prices.json`, an unreadable month file,
  or a corrupt ledger line → `allowed:false`. Every site treats "not allowed" or a thrown guard as **no call**
  (claude-ai returns `null`, which every caller already handles as "no answer"; pine-converter returns
  `{ok:false}`; the probe reports "not probed"). A corrupt line (e.g. a crash mid-append) blocks paid calls
  until the line is moved to `archive/` — deliberate: an unreadable ledger could hide spend.
- `summary()` → `{month, today, budgetInr, todayInr, todayCalls, monthInr, monthCalls, pct, forecastInr, forecastPct,
  elapsedDays, daysInMonth, level, byModel}`. **Forecast = month-to-date ÷ elapsed IST days (day of month) × days in month.**

## Prices — `config/api-prices.json` (Estimated)

USD per 1M tokens per model, `usdInr` with its date. Anthropic: from the Claude API model table (cached
2026-10-06) — haiku-4-5 $1/$5, opus-4-7 $5/$25, sonnet-4-6 $3/$15, etc. OpenAI: recalled list prices
(gpt-4o-mini $0.15/$0.60, …) — not fetched tonight. USD→INR **88.0, Estimated** (not fetched; round figure set
slightly high). An unknown model is priced at its provider's most expensive model (`priceKnown:false`).
**Every rupee figure is Estimated until the owner checks the price pages and the rate.**

## API

`GET /api/api-spend` (read only; mounted from `alerts-engine.mount.js`, no server.js change) → `summary()` +
`notes` (last 10, newest first). Unreadable ledger → 500 with the reason.

## Notices / DAILY-REPORT

No existing alert rule fits a budget notice and no new rule was added tonight. The 70/90/100 notices are
written once per month per level to `data/api-spend/notes.jsonl` (`{at, month, level, priority, pct, monthInr, text}`)
and to the console. DAILY-REPORT should show `today / month / % / forecast` from `GET /api/api-spend` plus any
new line of `notes.jsonl` (T60 is the UI card).

## Tests

`test/api-spend.test.js` (31): cost maths (₹ at a fixed rate, dated model ids, cache multipliers, unknown model),
guard levels 70/90/100 and the P0/P1 rule, note once per month, IST month roll-over (23:59 vs 00:01 IST),
fail-closed (bad priority, corrupt line, missing prices, unreadable ledger), the route, wiring order in all three
sites, and claude-ai making **no** HTTPS request when the guard refuses or throws. `test/run.js` redirects
`API_SPEND_DIR` to a temp folder so no suite can write the owner's ledger.

## Rollback

Backups in `backups/loop-0000_2026-10-12/` (`claude-ai.js`, `pine-converter.js`, `preflight-credentials.js`,
`alerts-engine.mount.js`, `test/run.js`). Copy back and delete `api-spend.js`, `config/api-prices.json`,
`test/api-spend.test.js`.
