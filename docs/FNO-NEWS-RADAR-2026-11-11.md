# F&O News Radar (RSS feeder engine) — 2026-11-11

Source: Cowork-chat handoff (`NEWS-ENGINE-HANDOFF.md`), integrated by Claude Code (S1 lane).
Status: INFO_ONLY, paper only, no AI call, no Dhan call, no order path.

## What it does
Polls ~237 public RSS/Atom feeds itself (Feeder.co has no API on the Professional plan; it can only push),
matches each item to an NSE F&O symbol, scores it 1–10 (estimate), gives direction (+/−) and side
(CALL/PUT/WAIT), stores it, shows it on `/news-radar.html`, and writes a bot-inbox alert for score >= 8 and
fresh <= 30 min.

## Where it lives
| Piece | Path |
|---|---|
| Engine (no dependencies) | `news-engine/engines/news/{feeds,rss,match,score,store,poller,index}.js` |
| Config | `news-engine/config/news/` (2 OPML files, symbol-name CSV, aliases, negative-aliases, watchlist) |
| Page | `public/news-radar.html` (API base `/api/fno-news`), rail entry "News Radar" (stock group) |
| Server mount | `server.js`, block "F&O NEWS RADAR", guarded by try/catch, off with env `NEWS_RADAR=0` |
| Tests | `news-engine/test/news.test.js`, `news-engine/test/news-fixes.test.js` (11 pass) |
| Data | `news-engine/data/news/news-YYYYMMDD.jsonl`, `score-log.jsonl` (for the S3 accuracy study) |

The existing `/api/news*` routes and `data/news/news-YYYY-MM-DD.jsonl` files are NOT touched
(different route prefix, different file naming).

## APIs
- `GET /api/fno-news?symbol=&minScore=&side=&sinceH=` (max 500)
- `GET /api/fno-news/top?sinceH=&minScore=` (best item per symbol; `MARKET` = no F&O symbol matched)
- `GET /api/fno-news/health` (per feed: ok / blocked / error / pending)
- `POST /api/fno-news/feeder` — 404 unless env `FEEDER_WEBHOOK_SECRET` is set (APPROVALS A29: tunnel not approved)

## Scoring (keyword lanes, no AI)
fraud_governance 9(−) · regulator_action 8(−) · usfda_negative 8(−) · usfda_positive 7(+) · order_win 7(+) ·
mna 8(tone) · block_deal 6 · pledge 6(−) · results 7 · guidance 7 · rating 6 · mgmt_exit 6(−) ·
buyback_dividend 5(+) · fundraise 4 · price_move 5. Side = CALL/PUT only when score >= 6 and direction is clear.

## Fixes made during integration (all with tests)
1. Price move beats lane default: a stated move ("shares surged 20%", "upper circuit") in title OR description
   overrides a negative lane word (e.g. "NCLT"). Jyoti Structures case: 9 PUT -> 7 CALL.
2. Foreign / look-alike companies: `negative-aliases.json` (Siemens Energy AG, Siemens Gamesa, Siemens AG ...).
3. Customer mentions: "order from Power Grid", "order win from Power Grid" do not tag the customer.
4. Title that is only the company name ("Aurobindo Pharma Limited") is skipped (`NAME_ONLY`).
5. Router takes a `prefix` option; the page reads `window.NEWS_API`.

## Measured on this PC (11 Nov 2026, evening)
- ET Markets, Moneycontrol (2 feeds), Livemint, Business Standard: HTTP 200/304 (were 403 from the cloud IP).
- All Google News keyword/global feeds ok; NSE Announcements and Insider Trading ok; NSE Corporate Action
  timed out once (single sample, then ok).
- Tier B (218 stock feeds) is spread by the 30 requests/min cap: the first full pass takes ~8 minutes
  after a restart; "pending" means not yet fetched, not failed.

## Known limits
- `priceAtSeen` in the score log is `null`: the bot has no stock quote cache to read, and null is not 0.
- Scores are keyword estimates. Signals stay INFO_ONLY until S3's pre-registered study (2–4 weeks of
  `score-log.jsonl`, out-of-sample, random baseline) passes.
- Google News headlines can lag the original source; `publishedAt` can be missing (null).
- Feeder webhook disabled; needs owner decision A29 (public tunnel = new external service).

## Owner steps in Feeder.co (Ajay)
Import both OPML files; set update speed 1 min; enable duplicate filter; 3 AI rules (CALL-side, PUT-side,
results/guidance); push notifications only for those 3 folders; mute the 5 stock folders.

## Next
- S2: news column on scanner pages (API is live now).
- S3: score-band vs next 1h / EOD move study after enough `score-log.jsonl`.
