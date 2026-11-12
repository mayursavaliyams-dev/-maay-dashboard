# News → Stock (AI) auto-detect — 2026-11-09

Owner request: "news connecting · adding stock · important next news details · autodetect".

## Problem (Measured 2026-11-09 ~13:00 IST)
- Of 200 live news items (`/api/news`), 98 carried a stock tag (news-engine keyword matcher), 102 none —
  including F&O names (HFCL, IRB Infra, Nuvama).
- Upcoming event dates were in the text ("board meeting scheduled for November 14") but never extracted.
- The project's own study: board-meeting calendar is the one news-type input with value (2.50×, that day only);
  news itself does not predict direction (3 of 187, docs/164).

## What was built
| File | Role |
|---|---|
| `news-ai-tagger.js` | Batches 12 untagged items per AI call (≤ 4 calls / run, every 10 min, first run 90 s after boot) |
| `server.js` (mount block after all-stock-news) | Feeds `newsEngine.items` + F&O list (latest `data/fo-eligibility/*.json`, 218) + names (`stock-universe.json`) |
| `public/news-ai.html` + rail entry "News → Stock (AI)" | Upcoming-events table + latest news→stock table, filters, "AI હમણાં ચલાવો" |
| `test/news-ai-tagger.test.js` | 20 checks, fake AI, no network |

API: `GET /api/news-ai/status | upcoming[?all=1] | latest?limit&min&fo=1 | stock/:sym`, `POST /api/news-ai/run`.
Storage: `data/news-ai/tags.json` (merged, never deleted; atomic write).

## Validation (anti-hallucination) — every model claim checked
- Symbol kept only if in today's F&O eligibility list **and** its `mention` appears verbatim in title+summary.
- Company names kept only if verbatim in the text.
- `eventDate` kept only if valid ISO, within −7..+120 days, **and** its `dateText` appears verbatim; else null + `dateRejected`.
- Importance clamped to integer 1–5; unknown event type → OTHER.
- No direction/sentiment field from the model, ever. Output is INFO_ONLY; no order/signal/size path (test-enforced).

## Failure behaviour
- AI off / key missing → `AI_UNAVAILABLE`, no call. F&O list missing → `NO_FO_LIST`, no call (fail closed).
- Gateway 429/down → batch left untagged, retried next run (never marked done).
- Dry-run on live news with a fake AI: universe 218, 146 pending, prompt ≈ 10.7k chars (~3k tokens) per call.

## Activation
Needs a server restart (market open at build time → deferred to ≥ 15:40 IST, restart from a Claude shell must strip
`ANTHROPIC_*` vars). Static page is already served; its APIs return 404 until restart.

## Known limits
- Model reading quality is not measured yet. Measure: sample 30 tagged items, check symbol/date by hand.
- Official sources (NSE board-meeting calendar, Results Watch) beat a news-extracted date; this page is a finder.
- `test/ui-shell.test.js` stops at a pre-existing assertion (3 old unlinked pages), so its later checks did not run.

## First live run — 2026-11-09 15:19 IST (boot 1794217684190, restart ordered by owner at 15:17, market open;
## checked first: no in-memory open paper positions — strangle [] and trend-ride []; disk books persist)
- Run 1: 4 calls, 0 failed batches, 48 items tagged; 18 with an F&O symbol (8 new links keyword missed),
  2 validated future dates (10-Nov holiday item, 14-Nov board meeting), 1 date rejected (2027 > +120 days), 0 symbols dropped.
- Hand check of the 18 F&O tags: 17 correct (e.g. Airtel→BHARTIARTL, IOCL→IOC, PSU-bank list); 1 wrong —
  "Is stock market closed tomorrow… NSE, BSE" tagged the company BSE (exchange named as a market). ≈ 94% on n=18 (small sample).
- AI beat the keyword matcher once: "Sun Pharma Advanced Research" — keyword tagged SUNPHARMA (wrong), AI did not.
- Prompt tightened after the check (exchange-vs-company, similar names). Loads at the next restart; the running
  boot uses the first prompt. Test 20/20 still passes.
