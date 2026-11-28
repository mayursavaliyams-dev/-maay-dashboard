# Official NSE feeds + AI summaries ("legal hidden news") — 2026-11-09

Owner asks: "feeder add karay / subscription levay?" and "media news / khufiya kabar".
Answer given: no paid subscription yet; illegal insider tips (UPSI) refused; the LAWFUL, public, free equivalent built.

## Endpoints verified live (2026-11-09 16:1x IST, via `nse-sources.nseJson`, now exported)
| Feed | NSE API | Result |
|---|---|---|
| Corporate announcements | `/api/corporate-announcements` | ✅ 147 rows/day; 6,807 rows / 7 days; has `symbol` |
| Board meetings (next 14–21 d) | `/api/corporate-board-meetings` | ✅ 1,372 rows; 44 F&O |
| SAST Reg 29 (promoter / large holder) | `/api/corporate-sast-reg29` | ✅ 7 rows / 7 d; 3 F&O; has `symbol` |
| Insider PIT | `/api/corporates-pit` | ❌ 0 rows for every parameter → reported UNAVAILABLE |
| Pledge | `/api/corporate-pledgedata` | ❌ 0 rows → UNAVAILABLE |

7-day category counts that matter: News Verification 14 (company answers a media rumour), Spurt in Volume 8,
Price movement 7, SEBI Takeover disclosures 7, orders 32, litigation 15, regulator actions 29, insolvency 21.

## Module `nse-official-ai.js`
- Every 15 min 08–20 IST: announcements (last 2 days), F&O symbols only, mapped categories → kinds
  (RUMOUR_REPLY, VOLUME_QUERY, PRICE_QUERY, PROMOTER_DEAL, ORDER, LEGAL, REGULATOR, INSOLVENCY, MANAGEMENT,
  AUDITOR, RATING, DEAL, MATERIAL, BOARD_OUTCOME, RESULTS, CORP_ACTION). Board meetings + SAST hourly.
- AI (Sonnet, `AI_GU_MODEL`): ≤ 25-word Gujarati summary + importance 1–5, batches of 15, ≤ 3 calls/run.
  **Every number in the summary (incl. Gujarati digits ૦–૯) must occur in the filing text, else the summary is
  dropped** and the raw text shown. Symbol/category/time/URL always from NSE.
- Storage `data/nse-official/state.json`; announcements older than 10 days leave the live state.
- API: `/api/nse-official/{status,feed?kind&symbol,board-meetings?symbol,sast?symbol}`, `POST /api/nse-official/run`.
- Page: `/news-ai.html` gains 🏛️ official board meetings, 🕵️ NSE filings (kind filter), 👤 SAST tables.
- Tests: `test/nse-official-ai.test.js` 20/20.

## First live run (16:22 IST, boot 1794221497338)
announcements ok (111 rows today, 1 F&O kept: ORDER), board meetings ok (1,372 → 44 F&O), SAST ok (7 → 3 F&O),
AI 1 call, 1 summary kept, 0 dropped.

## Related fixes the same hour
- `tools/daily-ai-research.js`: `MODEL is not defined` crashed the 16:15 runner AFTER the AI answered (report
  exists in `data/ai-agent/tasks.json` t261109-vamh, real numbers). Fixed to `model: j.model || null`.
- Bot Health Audit live run: facts correct (fs bug ×16 RED, Dhan 429 ×10 AMBER, 1 invented item dropped) but
  haiku Gujarati was garbled → auditor and NSE summaries now use Sonnet (`claude-sonnet-4-6`). Loads at the
  next restart (≥ 17:23 IST, 1-hour rule).

## 16:29 restart (owner "start") — boot 1794221961826
- Sonnet confirmed in the spend ledger (`claude-sonnet-4-6`, 748 in / 662 out tokens, 8 summaries, 0 dropped).
- Gujarati still had invented coinages (NSE gives only a one-line description). Prompt v2: everyday Gujarati,
  legal/finance terms stay English, correct name grammar, "details not in filing" when the text is empty.
  `PROMPT_V = 2`: summaries written with an older prompt are re-written once (row kept, text replaced).
- Board meetings: NSE's duplicate "Intimation" + purpose rows merged per symbol+date (test 21/21).
- `ai-agent.js` new GET-only tool `nse-events` (board meetings + filings + SAST); the daily 16:15 report now
  uses it for its next-events line (`tools/daily-ai-research.js` TOOL_IDS 4 of cap 6).

## 16:40 IST — prompt v3
- `foreignScript()` guard: a summary with CJK/Devanagari/other script (seen once: `期の`) is re-asked on the next
  run (max 2 tries), then dropped. `PROMPT_V = 3`. Live: 9 summarised, 0 dropped, clean Gujarati.
- Daily 16:15 report re-run with `claude-sonnet-5-5` (`AI_DAILY_MODEL` overrides) and the `nse-events` tool:
  its next-events line now names Cochin Shipyard / Kalyan Jewellers / BAJFINANCE (10-Nov). Slips seen: it called
  10-Nov "Monday" (it is Tuesday) and said "6 engines" while listing 5 — model output stays INFO, not fact.
