# Best use of the Opus Code AI key in the bot — research + plan (2026-11-09)

Evidence grades: **Verified** (checked in code/live today) · **Measured** (counted) · **Estimated** · **Opinion**.

## 1. The key — what we actually have
| Item | Value | Grade |
|---|---|---|
| Gateway | `https://claude.opuscode.pro/api`, Bearer auth | Verified (live OK 09-Nov 12:42 IST) |
| Rate limit | 60 req/min (1 req/s) | Verified (key page) |
| Budget | 5-hour rolling token window; size not shown (only %) | Verified / limit unknown |
| Cost to owner | fixed plan — "free to use" (owner) | Owner statement |
| Expiry | **2026-11-21 19:03** — 12 days left | Verified (key page) |
| Reliability | 08-Nov 23:00–00:09 IST: 12/12 tries HTTP 429 "Upstream temporarily unavailable"; recovered by itself | Measured |
| Models | haiku-4-5 (bot default), sonnet/opus/fable 5.x listed | Verified (gateway /models) |

Consequences: (1) it can disappear for an hour+ without warning; (2) it ends in 12 days unless renewed;
(3) it is cheap to use, so cost is NOT the limiting factor — reliability, honesty and short life are.

## 2. Inventory — every AI path in the bot today (Verified 09-Nov)
| # | Path | File | What it does | State now |
|---|---|---|---|---|
| A | AI Agent (research Q&A over 7 GET-only bot tools) | `ai-agent.js`, `/ai-agent.html` | Answers questions from bot data | WORKS; tool-evidence bug fixed (all tools were sent as "[object Object]"); fix loads at 15:40 restart |
| B | Daily post-close research | `tools/daily-ai-research.js`, task `Expiry-Friday-5x DAILY-AI-RESEARCH` 16:15 weekdays | Gujarati recap from paper books/trades | Task has NEVER run on schedule (LastTaskResult 267011); 03-Nov manual runs all 401. First real run: today 16:15 |
| C | Stock agents (owner-written analyst agents per symbol) | `stock-agents.js`, `/api/stock-agents` | Deep report + model verdict | 0 agents configured → nothing runs |
| D | F&O monitor lane agents | `fo-agents.js`, `fo-analyst.js` | Reads news/filings per lane | Was rule-only (no key); now model reading becomes available |
| E | Gamma-blast commentary | `server.js` `/api/options/gamma-blast?ai=1` | One-line advisory | Only called from RETIRED pages; no response cache |
| F | Mean-reversion commentary | `server.js` `/api/ema-stack?ai=1` | Advisory | Same: retired pages, no cache |
| G | Trade narration (ENTRY) | `server.js` webhook | Console narration | Fire-and-forget, 6 s timeout |
| H | Signal VETO | `ai.js aiDecisionWithClaude` | Could turn CALL/PUT into WAIT | Imported but NOT called anywhere — dormant |
| I | Pine → JS converter | `pine-converter.js` | Converts TradingView scripts | On demand |
| J | News scoring | `news-engine.js` header says "batch-scored" | — | NOT implemented (only a status flag) |

Measured usage: api-spend ledger for Nov has 3 rows, all my tests. Real AI usage by the bot ≈ 0.
(Failed 429/401 calls are not recorded, so any silent failures this morning are Unknown.)

## 3. What the project's own evidence says AI must NOT do
- News does not predict moves: 3 of 187 (F&O monitor study, docs/164). Board-meeting calendar only, day-only. → AI must not turn news into direction.
- No option-buying edge survives OOS (Greek search 5,168 + 4,608 trials); NIFTY directional PF 0.94. → AI "signals" have no measured edge to build on.
- SEBI white-box rule (1-Apr-2026, project research): an unexplainable model must not be the trade decider.
- The gateway was down an hour+ on 08-Nov, and `claudeSignalFilter` falls back to `approved:true`. → any veto would change paper behaviour non-reproducibly and could never be backtested.
**Rule: AI = reader, explainer and auditor. Never a signal, a veto, or a sizing input.** (Opinion, grounded in the above.)

## 4. Ranked uses (value vs risk)
| Rank | Use | Value to owner | Risk | Build | Verdict |
|---|---|---|---|---|---|
| 1 | **Daily post-close Gujarati research report** (B) | High — one honest page/day from bot data | Low — read-only, after close | 0 (exists) | DO NOW |
| 2 | **AI Agent on demand** (A) — owner asks "why did X lose today?" | High | Low | 0 (exists, fixed) | DO NOW |
| 3 | **Night log/health auditor** — read `server.log` + `/healthz`, Gujarati triage of errors | High (the project's real pain: silent failures, stale census, restarts) | Low — read-only | Small (one tool + prompt) | BUILD (day 2–3) |
| 4 | **Paper-trade post-mortem** per closed trade — what rule fired, what happened, no "should have" | Medium | Low | Small (reuse G) | BUILD (day 3–4) |
| 5 | **F&O monitor lane reading** (D) — classify filings/news into the lane question (court/fraud/CEO) | Medium — classification only | Medium — must stay WAIT, no direction | 0 (auto) | ALLOW, watch volume |
| 6 | **Stock agents** (C) — 3–5 owner agents for chosen F&O stocks | Medium | Medium | Config only | TRY with 3 symbols |
| 7 | Pine converter (I) | Low/occasional | Low | 0 | as needed |
| 8 | Gamma-blast / mean-reversion commentary (E, F) | Low (retired pages) | Medium — no cache → up to 8 calls/min/tab | Cache needed | LEAVE OFF (or add 60 s cache) |
| ✗ | Signal veto (H), AI price prediction, AI sizing | Unproven | High | — | DO NOT |

## 5. Plan (12 days of key life)
| Day | Date | Step | Done when |
|---|---|---|---|
| 0 | Mon 09-Nov | 15:40 restart (clean env) → evidence fix live; 16:15 first real daily report; read it | report in `data/ai-agent/tasks.json`, status DONE, real numbers quoted |
| 1 | Tue 10-Nov | Owner rates report 1–5; tune the daily question (Gujarati, table + if-then format) | rating logged |
| 2–3 | 11–12 Nov | Build #3 Night auditor: new read-only tool `bot-health` (healthz + last 200 error lines) + 18:30 run | 2 nights of triage; zero writes |
| 3–4 | 12–13 Nov | Build #4 post-mortem on paper exits (read-only, after close batch, not per-tick) | one batch/day |
| 4 | 13-Nov | Configure 3 stock agents (owner picks symbols); run on demand only | verdicts shown with "INFO_ONLY" |
| 5–9 | 14–19 Nov | Measure: calls/day, 429 count, owner usefulness rating; add 60 s cache to E/F only if those pages return | numbers in a weekly line |
| 10 | 20-Nov | Decide: renew key or not. Without renewal, everything fails closed on 21-Nov 19:03 (paths return null / KEY_INVALID, bot unaffected) | owner decision |

Guard rails for every step: read-only tools only; after-close batches (≤ 60 rpm easily); 429 → bounded retry then
skip, never block a trading path; every AI text labelled as model output, numbers only from bot data; no new
dependency of any trading decision on the key.

## 6. If-this-then-that
- Gateway answers → reports/readings appear; bot trading unchanged.
- Gateway 429 / down → retry ×2, then status FAILED/skip; bot trading unchanged; next scheduled run tries again.
- Key expires (21-Nov) → KEY_INVALID ₹0; renew = put the new key in `.env`, restart with Claude-shell ANTHROPIC_* vars stripped.
- A report says something surprising → check the numbers against the source page before acting; the model may misread.

## 7. Open items
- Real 5-hour token limit unknown (page shows only %) — measure via the key page after a few days.
- Failed AI calls are not logged in api-spend — consider counting 429s in the daily log.
- `test/ai-keys.test.js` pre-existing parse error.
