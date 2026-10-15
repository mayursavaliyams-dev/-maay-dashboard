# Stock Paper and Gujarati News/OI reports

Owner-approved Codex implementation, 15 October 2026. Entry point: `/stock-paper.html` in the main rail. This feature runs in the existing bot and has no broker order adapter.

## Paper execution

Only current NSE OPTSTK CALL/PUT contracts are accepted, with every identity field checked against the current master. A click buys at the observed executable ask, capped by the ask the user saw, or creates an unchanged limit order. Full lots, tick size, ₹25,000 outlay, current calendar/eligibility/ban checks, 09:30–14:00 IST entry window and the shared paper risk gate apply at fill. Current defaults are 3 open positions, 6 daily entries, one position per underlying, ₹10,000 daily loss and two consecutive losses. The stricter configured spread limit applies.

Depth must belong to this feed connection and be no older than five seconds; OI and price packets cannot refresh its age. Sufficient top-of-book quantity is required. Selected/pending/open contracts request protection within the existing subscription budget. The manager's dry-run, disabled and kill-switch modes are respected: unavailable books show WAIT. No subscription budget or strategy auto-entry setting is raised.

Stops and targets use current configured 30%/60% thresholds. Closing uses a fresh executable bid, including Manual Close and 15:15 square-off. Missing bids remain EXIT_PENDING before close; at 15:30 they become UNRESOLVED with unknown P&L. A later executable exit retains its tracking gap. P&L is explicitly **gross before fees**. On restart pending limits are cancelled, durable positions restored, and gaps recorded. Request IDs are durable and conflicts are refused.

## Report evidence

Generate/Refresh starts an authenticated POST; saved status/result and Markdown GETs only read. Seven IST calendar dates include today. Saved collector attribution, official/media identity, publication and first-seen times, deduplication, details coverage and corrections remain visible. Missing saved news does not mean no news occurred.

Two previous trading sessions, plus their baseline, are read from exact-contract official NSE F&O archives. Today is always separate, including after close. The shared disposable archive cache downloads at most three required days per report build, without automatic retries. Same-expiry FUTSTK price and OI produce the buildup classification; all-expiry aggregate OI is separate. Options retain expiry/strike/CE/PE/lot, published OI units and roster coverage. Rollover, lot changes, absent baselines and stale independent OI/price observations suppress comparisons. Option OI does not prove buying or writing.

## OpenAI and cost

`openai-stock-report.js` uses Responses, `gpt-6.1-sol`, Standard processing (`service_tier: default`), low reasoning, `store:false`, strict JSON schema and no tools. Only the selected public evidence is sent. Existing `OPENAI_API_KEY` stays in the server environment; API state exposes a boolean. The Windows launcher passes the existing process/User key into its detached child in memory, never via a command argument, log or env file.

The model receives at most 20 deduplicated events, official before newest media, and bounded backend-calculated OI facts. Exact input-token preflight enforces 20,000 input tokens with explicitly reported truncation; output is capped at 8,000 tokens. Numeric OI facts use server-resolved labeled placeholders. Unknown sources/facts, unbound numeric literals, malformed schema, refusals and insufficient Gujarati text reject the AI portion. This validates references and numeric values; it is not proof of the semantic accuracy of every interpretation. Factual tables and source links remain available independently.

Before any paid request, the shared spend ledger locks and reserves its verified worst-case cost (currently $0.13). Reservations count toward the $5 per IST day feature limit and existing ₹4,500/month/P3 limit. Actual noncached/cached/output usage reconciles the reservation. Unknown costs after timeout/network failure remain reserved through restart. A request spanning IST midnight is charged to its reservation day, with completion time separately recorded. There is no automatic paid retry. Existing other AI callers retain their own guards and see these report reservations.

One durable report job runs at a time. Identical evidence/model/prompt version/key-availability reuses the saved result, including an unavailable result, without another paid call. Correcting key availability changes the cache context. A process interruption marks the report PARTIAL; no job is replayed automatically. Partial factual coverage remains PARTIAL even when Gujarati AI text is ready.

Key availability means a nonempty server environment value, not successful authentication. Replacing one nonempty key with another requires an operator to invalidate only the matching failed-auth evidence-cache entry after configuration, under the index lock and with no active generation. Keep the saved report, request mapping and spend ledger; use a new manual request ID. This preserves the no-automatic-retry rule. Unknown-cost failures must retain their reservations.

## Files and verification

- `data/stock-paper/state.json`: durable paper book (`STOCK_PAPER_DIR`).
- `data/stock-reports/`: local jobs/results (`STOCK_REPORTS_DIR`).
- `data/stock-report-data/tmp-archives/`: bounded validated public archive cache (`STOCK_REPORT_DATA_DIR`).
- `data/api-spend/`: actual token costs and persisted reservations (existing `API_SPEND_DIR`).
- `docs/STOCK-PAPER-CONTRACT.md`: API and module interfaces.
- `PROGRESS-CODEX.md`: integration, test results and activation evidence.

New tests inject temporary ledgers, clocks, market books, archive fixtures and HTTP transport. Browser QA uses a fixture-only server with desktop/mobile and print checks. No synthetic order is submitted to the production bot.

Official API references: [model/prices](https://developers.openai.com/api/docs/models/gpt-6.1-sol), [Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs?api-mode=responses), [input token counting](https://developers.openai.com/api/docs/guides/token-counting).
