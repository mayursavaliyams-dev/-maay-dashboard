# 241 — Paid AI API spend ledger + (reference) guard (T15)

> **2026-11-03 OWNER UPDATE — metered ₹4,500 cap REMOVED.** The owner is on a **flat ₹499/month**
> AI plan, not pay-per-use, so the 70/90/100 % cap that BLOCKED paid calls is off by default.
> `api-spend.js` now: `FIXED_PLAN` (env `API_SPEND_FIXED_PLAN !== '0'`) → `capEnabled=false` on the
> default live-bot instance; `guard()` returns `allowed:true` (level `ok`) regardless of monthInr and
> only logs the reference ₹. The ledger is kept as a **list-price reference / transparency log, not a
> bill.** `summary()` and the UI card carry `capEnabled`; the card shows a neutral "FIXED ₹499/mo"
> pill instead of a blocking meter. Restore the metered cap with `API_SPEND_FIXED_PLAN=0` or by
> passing an explicit `budgetInr` (tests / future metered instances still keep it).
> Everything below is the original T15 design (still valid for metered instances).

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
  `{at, provider, model, inputTokens, outputTokens, usd, inr, usdInr, rateSource, rateDate, estimated, priceKnown, priceVerified, priceCheckedAt, priceEvidence, pricesAsOf, priority, purpose, tokensEstimated}` (`estimated` = the ₹/$ rate; `tokensEstimated` = the token counts).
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

## Prices — `config/api-prices.json` (Verified 2026-10-12, T66)

Every model row is `{inputPerM, outputPerM, cacheWritePerM?, cacheReadPerM?, longPrompt?, status, sourceUrl, checkedAt}`
(USD per 1M tokens, first-party standard tier). `status:'verified'` = read on the provider's official page at
`checkedAt`; `'unverified'` = not found there — old numbers kept and every row priced with it says
`priceVerified:false` / `priceEvidence:'Unverified'`. Never guessed.

| Source (fetched 2026-10-12 10:09 UTC) | Result |
|---|---|
| Anthropic: docs.anthropic.com/…/pricing → **platform.claude.com/docs/en/about-claude/pricing**, cross-checked anthropic.com/pricing → **claude.com/pricing** | all 10 models **verified**: haiku-4-5 $1/$5, haiku-5-5 $0.10/$0.50 (prompt > 100K tokens: $0.50/$2.50 for the whole request), sonnet-4-6 $3/$15, sonnet-5 $2/$10 (intro price made standard; the planned $3/$15 rise will not occur), sonnet-5-5 $2/$10, opus-4-6/4-7/4-8/5 $5/$25, opus-5-5 $4/$20 |
| OpenAI: openai.com/api/pricing → **HTTP 403**; platform.openai.com/docs/pricing → **developers.openai.com/api/docs/pricing** (Standard, short context) | all 7 **verified**: gpt-4o-mini $0.15/$0.60, gpt-4o $2.50/$10, gpt-4.1-nano $0.10/$0.40, gpt-4.1-mini $0.40/$1.60, gpt-4.1 $2/$8, gpt-5-mini $0.25/$2, gpt-5 $1.25/$10 |

Cache prices come from the model row when present (Opus 5.5 / Sonnet 5.5 cache hits are 0.05× input, not 0.1×;
5m writes 1.25×); otherwise the table multipliers 1.25× / 0.1×. Not modelled: batch (−50 %), 1h cache writes (2×),
US-only inference (1.1×) — the bot uses none of them. Note from the page: Claude 4.7+ uses a tokenizer that makes
~30 % more tokens for the same text; the ledger counts the provider's own token numbers, so this is already in ₹.
An unknown model is priced at its provider's most expensive model (`priceKnown:false`).

## USD → INR (T66)

`createRateResolver` picks the rate for each call's IST day, and every ledger row carries
`{usdInr, rateSource, rateDate, estimated}`:

1. **The bot's own USDINR series** — `data/outlook/cache/usdinr.json` (Yahoo `INR=X`, daily, refreshed by outlook.js):
   the latest close dated on or before the IST day. `estimated:false` if that close is ≤ 5 days old, else
   `estimated:true` (stale, logged). Parsed once per file change (mtime memo), not once per call.
2. **Last known** — `data/api-spend/usdinr-last.json` (written by step 1 via safe-write) → `estimated:true`.
3. **The table** — `config/api-prices.json` `usdInr` (96.8233, the 2026-10-09 close) → `estimated:true`.

global-market.js keeps its USD/INR quote in memory only (no disk series), so it is not a source. The RBI reference
rate archive (rbi.org.in ReferenceRateArchive.aspx) shows no rate on the page — it is an ASP.NET postback form — so
it is **not scraped** (fragile; the reference rate is published by FBIL since 2018). Value on 2026-10-12:
**₹96.8233 / $, close of 2026-10-09, outlook cache, estimated:false.**

## DAILY-REPORT line (T66)

`dailyReportLine(at)` (module export and per instance) →
`AI ખર્ચ: આજે ₹X · મહિને ₹Y / ₹4,500 (Z%) · key: none|Claude|OpenAI|Claude+OpenAI`
(Indian digit grouping). **key = presence only**, as booleans the owning modules already report — Claude:
`claude-ai.js aiAvailable().keyPresent`; OpenAI: no module reports an OpenAI key (no OpenAI call site), so it is
false until one exists. This file never reads a key or `.env`. claude-ai reads the environment at load, so the
answer is the answer **of the process that calls it** (the bot loads .env; a bare `node -e` does not). An unreadable
ledger gives "ledger વંચાતું નથી … paid AI બંધ (fail-closed)", never ₹0. If claude-ai cannot be loaded → `key: unknown`.

On 2026-10-12 15:4x IST: the running bot's `/api/claude-status` reports `hasApiKey: true, enabled: false`, so
the line from inside the bot is **`AI ખર્ચ: આજે ₹0 · મહિને ₹0 / ₹4,500 (0%) · key: Claude`** (from a bare
node process it says `key: none`). The ledger is empty: `CLAUDE_AI_ENABLED` is false, so no paid call is made.
Wiring the line into DAILY-REPORT is the report writer's job (not done here).

## API

`GET /api/api-spend` (read only; mounted from `alerts-engine.mount.js`, no server.js change) → `summary()` +
`notes` (last 10, newest first). Unreadable ledger → 500 with the reason.

## Notices / DAILY-REPORT

No existing alert rule fits a budget notice and no new rule was added tonight. The 70/90/100 notices are
written once per month per level to `data/api-spend/notes.jsonl` (`{at, month, level, priority, pct, monthInr, text}`)
and to the console. DAILY-REPORT should show `today / month / % / forecast` from `GET /api/api-spend` plus any
new line of `notes.jsonl` (T60 is the UI card).

## Tests

`test/api-spend.test.js` (51; T66 added 20 — price row shape + verified default, unverified flag, per-model cache prices, Haiku 5.5 long-prompt tier, rate resolver order/staleness/fallbacks, row rate fields, dailyReportLine for none/Claude/OpenAI/both + corrupt ledger): cost maths (₹ at a fixed rate, dated model ids, cache multipliers, unknown model),
guard levels 70/90/100 and the P0/P1 rule, note once per month, IST month roll-over (23:59 vs 00:01 IST),
fail-closed (bad priority, corrupt line, missing prices, unreadable ledger), the route, wiring order in all three
sites, and claude-ai making **no** HTTPS request when the guard refuses or throws. `test/run.js` redirects
`API_SPEND_DIR` to a temp folder so no suite can write the owner's ledger.

## Rollback

T66: backups in `backups/T66_2026-10-12/` (`api-spend.js`, `config/api-prices.json`, `test/api-spend.test.js`,
`docs/241-API-SPEND.md`); copy back and delete `data/api-spend/usdinr-last.json`.

T15:

Backups in `backups/loop-0000_2026-10-12/` (`claude-ai.js`, `pine-converter.js`, `preflight-credentials.js`,
`alerts-engine.mount.js`, `test/run.js`). Copy back and delete `api-spend.js`, `config/api-prices.json`,
`test/api-spend.test.js`.
