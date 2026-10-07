# 157 — What exists for news monitoring, measured, and what I would build next

2026-09-15, evening. The owner asked: *what has been built for news monitoring —
think it through.* This is an inventory of the pipeline as it runs today, every
number taken from the live process (pid started 11:21:57 IST, on the code of
that morning) or from the 62-day archive, followed by the weaknesses the numbers
expose and a ranked proposal. **No code was changed for this document.**

Grades: **[VERIFIED]** observed on the live process or endpoint · **[MEASURED]**
counted over the archive · **[OPINION]** my judgement · **[UNKNOWN]** not
measurable from here. Never merged.

---

## 0. In one paragraph

Two streams feed one hourly gate. The **media stream** (five RSS feeds, every
5 minutes, 24×7) has run for 62 days and holds 22,731 items; it now names 207 of
210 F&O stocks in code, but the running process still uses the 46-name table.
The **primary stream** (NSE Reg-30 filings, SEBI, RBI, NSE deals, openFDA, BSE
per scrip) was added 2026-09-11 and works, but is thin: 20 filings per fetch,
half of today's NSE fetches failed, and 20 of today's 60 filing rows sit in an
unmapped worklist. Ten lanes score both streams 0–10; the alert bar is 8 for
lanes and 8.5 for the commander. **In this process the bar has been cleared 0
times and the inbox holds 0 rows.** The reading layer (nine model agents, one
analyst) is UNAVAILABLE without an API key, and its calibration ledger has 0 of
a minimum 30 scored. The one ledger that *has* scored news against price —
1,164 events — says direction was right 52% of the time, and it measures the
day after the reaction, not the reaction. The stock-moments detector
(docs/155) is in code, not in the process.

## 1. The pipeline as built

| stage | module | what it does | grade |
|---|---|---|---|
| ingest (media) | `news-engine.js` | 5 RSS feeds in parallel, 8 s timeout each, every `NEWS_REFRESH_SEC` (300 s), 24×7; sha1(link + title[0:60]) dedup; append to `data/news/news-<date>.jsonl`; 400 items kept in memory | VERIFIED |
| sentiment | `news-engine.js` | English keyword lexicon (≈50 bull, ≈60 bear words), negation within 40 chars, confidence 35–95 by formula; Claude batch-scoring only if `CLAUDE_AI_ENABLED` and a key are both set (neither is) | VERIFIED |
| attribution | `news-engine.js` `STOCKS` + `detectStocks` | alias table → `stocks[]`; sector keywords → `sectors[]`; 207/210 in code (docs/156), 46/210 in the running process | VERIFIED |
| impact | `news-engine.js` `impactScore` | 0–100 = sentiment strength 55 + confidence 15 + reach 20 + recency 10, × source weight | VERIFIED |
| ingest (primary) | `nse-announcements.js`, `primary-feeds.js`, `bse-announcements.js`, `feed-seen.js` | Reg-30 filings (cookie pattern), SEBI RSS (30-row window), RBI RSS (10), NSE bulk/block deals, openFDA India recalls, BSE per scrip; `ok:false` ≠ empty; seen-id store on disk | VERIFIED |
| classification | `agents-engine.js` `detectDealEvents` (media) · `filing-events.js` (filings) · `primary-feeds.toEvents` (feeds) | media: 5 keyword classes (M&A 1.0, ORDER 0.9, REGULATORY 0.85, CAPITAL 0.75, RESULTS 0.7), 24 h window; filings: exchange category → class, observed-only map, unmapped worklist; feeds: whole-name attribution, tier A1 | VERIFIED |
| gate + score | `fo-monitor.js` | F&O eligibility gate over `data/stock-universe.json`; materiality 0–10 = class 4 + impact 3 + source 1.5 + freshness 1.5, × focus (1 symbol 1.0, 2 → 0.88, ≥3 → 0.76) | VERIFIED |
| lanes | `fo-lanes.js` | 10 lanes, each LIVE / PARTIAL / NO_SOURCE with a `missing` note; minScore 8; commander 8.5, top 2 | VERIFIED |
| scan | `server.js` `_foScan` | on the 60 s tick, every 60 ticks (hourly), 08:00–17:00 IST any day; unions media + filings + feeds; lane 9 confirms with index quotes + per-stock chains (cap 12); BSE for candidate symbols (cap 8); pre-threshold event list for moments | VERIFIED |
| reading | `fo-agents.js` (9 prompts + deterministic agent 9), `fo-analyst.js` | commander top-2 only; gates from `fo-stockdata.js` (Yahoo price/volume) clamp the stance; UNAVAILABLE without a key | VERIFIED |
| alert | `alerts.js` | inbox only (Telegram removed 2026-09-14); one alert per (agent, candidate) id; unread never dropped; stale after 48 h | VERIFIED |
| ledgers | `fo-calibration.js` (`data/fo-calibration.json`) · impact history (`data/ai-agents-impact-history.json`) · AI-agents paper trades | forecasts resolved against live price; news direction vs next close; paper trades | VERIFIED |
| moments | `stock-options.js`, `stock-moments.js` | per-stock chain sweep + price / volume / options / catalyst lines (docs/155) — **in code only; `/api/stock-options/status` is 404 on the running process** | VERIFIED |
| pages | `public/fo-monitor.html` (`#cansee #top #inbox #delivery #sources #moments #lanes`), `public/agents.html` (impact parameters), `/api/intel` snapshot | one screen, 0 px scroll | VERIFIED |
| consumers | master-signal factor 4 `news` = `marketSentiment(12h)`; AI-agents pipeline (news scout → impact → fusion → risk gate → paper executor) | | VERIFIED |

## 2. Every source, as the live process saw it today [VERIFIED 2026-09-15 ~17:45 IST]

| source | tier | works | calls ok / total | rows per fetch | last error | note |
|---|---|---|---|---|---|---|
| ET Markets RSS | B | yes | — | 124 today | none | largest |
| Business Standard RSS | B | yes | — | 111 today | none | |
| Livemint RSS | B | yes | — | 67 today | none | |
| ET Economy RSS | B | yes | — | 64 today | none | macro |
| Moneycontrol RSS | B | yes | — | **15 today, and exactly 15 on every one of the last 7 days** | none | a fixed daily window — cause UNKNOWN |
| NSE Reg-30 filings | A1 | yes | **8 / 15** | 20 | none now | 47% of today's fetches failed; 20 latest rows only |
| SEBI RSS | A1 | yes | 6 / 6 | 30 | none | 0 attributable rows; 4 recovery notices counted apart |
| RBI RSS | A1 | yes | 6 / 6 | 20 | none | macro; never a symbol event |
| NSE bulk/block deals | A1 | yes | **3 / 6** | 338 | UNREACHABLE (timeout) | |
| openFDA India recalls | A1 | yes | 6 / 6 | 50 | none | 0 attributable today |
| BSE per scrip | A1 | not called | 0 | — | — | asked only for candidate symbols; there were none |
| Upstox stock chain | — | not called | 0 | — | — | same reason |

Media archive by source, 62 days: ET Markets 7,382 · Business Standard 7,189 ·
Livemint 3,708 · ET Economy 3,552 · Moneycontrol 900. [MEASURED]

## 3. What it produced

**Today, live process** [VERIFIED]: 6 scans · 72 events seen across the lanes ·
13 candidates, all from lanes 6 and 7 (macro, no symbol) · commander top **0** ·
delivered **0** · inbox **0 rows, ever, in this process** · coverage 38 of 210
detectable (18.1%) · filings: 60 rows seen → 2 mapped, 38 not-a-catalyst, 20
unmapped → **1 event** · feeds: 0 events · calibration 0 of 30.

**62-day archive** [MEASURED]: every trading day carried F&O news (docs/156).
Re-scored with the *current* alias table and best-case freshness (age 0 — the
case for anything published inside the hour before a scan):

| | value |
|---|---|
| F&O-attributed lane-class events | 2,357 (p50 34 per day) |
| score ≥ 8 (lane bar) | 647, on 61 of 62 days |
| score ≥ 8.5 (commander bar) | 236, on 56 of 62 days |
| best score seen | 9.8 |
| of the ≥ 8 rows, headlines that *report a move already made* ("shares jump 11%", "Share Price Live Updates", "falls 4%") | **430 of 647 = 66.5%** |
| same-day duplicate titles | 939 (4.1%), 55 of them across different outlets |
| items published outside 08:00–17:00 IST | 7,213 (31.7%) |

So the bar is reachable in principle and is reached by the wrong things: the
formula pays 3 points for sentiment strength, and the strongest sentiment in
Indian market media is a headline about a move that has already happened.

**The existing news → price ledger** [VERIFIED]: `/api/agents/impact-accuracy`,
1,164 events scored, 79 pending.

| slice | n | direction right |
|---|---|---|
| all | 1,164 | **52.0%** |
| UP calls | 674 | 56.1% |
| DOWN calls | 490 | 46.3% |
| RESULTS | 229 | 59.4% |
| ORDER / DEAL | 29 | 65.5% |
| REGULATORY | 647 | 49.0% |
| M&A / STAKE | 58 | 48.3% |
| mean \|expected − actual\| | | 1.81 pp, on an average \|actual\| of 1.08% |

How a hit is scored (`server.js`, the impact-history scorer): base = the last
close **on or before** the news date, outcome = the next session's close. For a
headline published at 11:00, the base is that same day's close, so **the
reaction day is excluded** and the ledger measures next-day drift. 52% on drift
is what a coin does; it is not yet a measurement of whether the reaction itself
is predictable here.

## 4. Findings

**F1 — The process is running last week's alias table.** [VERIFIED] 46 of 210
names, coverage 18.1%. The 207-name table, the pre-threshold catalysts and the
whole stock-options / moments structure exist only on disk. Nothing in this
document improves until the bot is restarted.

**F2 — The alert bar has never been cleared in this process, and what would
clear it is mostly the report of a move, not its cause.** [MEASURED] 0 alerts
today; 66.5% of would-be ≥ 8 rows are after-the-fact. The lane bar is not too
high; the score measures the wrong property (loudness and freshness), because
that is all a headline offers. A filing has the property that matters — it
comes *before* the move — and the filing path yields 1 event per scan. [OPINION]

**F3 — The filings window rolls past us.** [VERIFIED] NSE returns the latest 20
filings, market-wide; the scan asks hourly, with a 47% failure rate today. NSE
lists about 2,000 companies and the F&O 210 are a tenth of them. How many
filings per hour the exchange publishes is [UNKNOWN] from here, but 20 per hour
observed against that base means most F&O filings are never seen. `feed-seen`
protects SEBI's 30-row window, but nothing polls between 17:00 and 08:00, and
31.7% of media items publish in those hours.

**F4 — Two cadences that do not meet.** [VERIFIED] Media ingests every 5
minutes; the scan that classifies, scores and hands catalysts to the moment
detector runs hourly. A filing at 10:05 reaches the lanes at 11:00 and the
moment detector at the first sweep after that. Items that arrive overnight are
≥ 4 h old at the 08:00 scan (freshness × 0.4 or × 0.1) and cannot reach 8.

**F5 — No cross-outlet or cross-day dedup.** [MEASURED] The dedup key is link +
title; the same story from two outlets is two items, and the same story on three
days (the Adani QIP, Vedanta × 3, Bank of Baroda × 3 in the archive) is three
events. The impact analyst's "source count" parameter rewards exactly this.

**F6 — The reading layer is switched off by circumstance.** [VERIFIED] No API
key, so every fo-agent and fo-analyst call returns UNAVAILABLE; an alert would
carry "No reading was obtained"; the calibration ledger cannot fill. The
operator uses Claude by subscription; the honest setting is
`CLAUDE_AI_ENABLED=false` (docs/146). The deterministic parts — agent 9's
gates, the lanes, the moments — need no key.

**F7 — The one scored ledger says "coin flip", and it scores the wrong
window.** [VERIFIED] 52% direction accuracy on next-day drift, with the
reaction day excluded for intraday news. Re-scoring the same 1,164 rows on the
*same-session* window (news timestamp → that day's close; open → close for
overnight news) is a decision-free measurement and would be the first honest
answer to "does news predict the move here".

**F8 — Scheduled catalysts have no source.** [OPINION over VERIFIED gaps]
Results dates, board-meeting dates, record dates, index-rebalance dates, RBI and
Fed policy dates, expiry week — the catalysts known *in advance* — are tracked
nowhere in the news path (`event-engine` holds a hand-fed list via
`POST /api/events`). Lane 4 (brokerage) has no source at all. NSE's own move
detectors — ASM/GSM lists, price-band changes, "Spurt in Volume" filings (the
last is in NOT_A_CATALYST, correctly, because it is after the fact) — are not
read.

**F9 — Nothing measures the sources' own health over time.** [VERIFIED]
`/api/fo-monitor/sources` shows last-ok and counters for this process only; no
alarm fires when a feed goes quiet (docs/150 #39); the publish → ingest lag is
not recorded (no `capturedAt` on an item) [UNKNOWN]; Moneycontrol's fixed 15 a
day is visible only because someone counted; `data/news` (16 MB, 62 days) has
no retention rule.

**F10 — Sentiment is a keyword count in English.** [VERIFIED] No entity-level
sentiment: "X falls as Y rises" gives X and Y the same score; no Hindi; no
measured accuracy for the lexicon at all. It feeds master-signal factor 4 and
the impact analyst's probability.

## 5. What I would build next, ranked [OPINION]

Ordered by truth gained per hour of work, not by size. **A** needs nothing from
the owner beyond "start"; **B** needs a decision.

| # | item | class | why here |
|---|---|---|---|
| 1 | Restart the bot | B (operator) | F1: everything built since 09-11 is on disk only |
| 2 | Re-score the 1,164 impact rows on the same-session window; publish beside the 52% | A | F7: the only honest "does news move price here" number, from data already held |
| 3 | Cross-outlet / cross-day dedup key (normalised title, first 8 words, 48 h), counted as `duplicates`, never dropped | A | F5: stops one QIP being three catalysts |
| 4 | Record `capturedAt` per item; per-source freshness and a silence alarm into the inbox (feed quiet > 2× its median gap) | A | F9: a dead feed must not read as a quiet day |
| 5 | Moments ledger: write every MOMENT / WATCH row with its catalyst line to `data/stock-moments/<date>.jsonl`; resolve at that session's close and the next | A (approved in principle, docs/155 §5) | turns "UNEXPLAINED" into a base rate |
| 6 | Map the 11 unmapped NSE categories. Proposal: *Change in Management* and *Resignation of Director/KMP/SMP* → REGULATORY 0.6 (governance); *Reply to Clarification – Financial results* → NOT_A_CATALYST (a reply, not a result); the rest stay unmapped with counts | B (each row is a judgement; the argument goes inline) | F2/F3: the filings path is the only pre-move stream and it maps 2 of 60 |
| 7 | Poll NSE filings **per F&O symbol** in bounded batches (the endpoint takes `?symbol=`; [UNKNOWN] until probed whether it answers outside the market-wide window); 30 symbols an hour on the cookie pattern already built | B (rate + probe) | F3: the 20-row window is the ceiling of the whole primary path |
| 8 | Run the primary-feed fetch (SEBI / RBI / deals / FDA with the seen-store) every 30 min, 24×7, apart from the hourly scan; media ingest unchanged | B (a cadence decision: docs/116 argued 24×7, `_foScan` argued market hours) | F3/F4: the 30-row SEBI window and the 31.7% overnight items |
| 9 | `FO_SCAN_EVERY_TICKS` 60 → 15 in market hours (already an env knob), so moments get catalysts within 15 min | B (load: lane 9 chain fetches × 4) | F4 |
| 10 | Keep the 0–10 materiality but add a `lagging` flag when the headline reports a move (the pattern in §3), and keep lagging rows out of the commander | A | F2: the bar stops being cleared by yesterday's move |
| 11 | Scheduled-catalyst calendar: probe NSE board-meeting and corporate-action endpoints; if they answer, `data/catalyst-calendar.json` and a "known event today" line on moments | B (probe first; availability [UNKNOWN]) | F8 |
| 12 | Retention rule for `data/news` (keep everything; compress files older than 90 days) and an archive-integrity check in `npm run truth` | A | F9 |

Not proposed: lowering the 8/10 bar (F2 says the bar is not the problem);
Telegram (removed at the owner's request); paying for a news API before items 2
and 5 say whether news predicts anything here; an LLM sentiment pass (no key,
and F7 comes first).

## 6. Decisions requested

1. Restart (item 1).
2. "Start" for the A items — 2, 3, 4, 5, 10, 12 — which contain no design
   choices.
3. Item 6: the three category mappings above, yes or no per row.
4. Items 7, 8, 9: the rates and cadences — proposal 30 symbols an hour, 30 min
   24×7, and 15 ticks in market hours.
5. Item 11: whether to spend a probe on the calendar endpoints.

## 7. Recommendation [OPINION, stated as a decision]

**Do not build another source, change a threshold, or buy anything until two
measurements say news moves price here.** Today the news path is *context*
(a sentiment factor, a catalyst line), not *signal*, and nothing measured above
contradicts that.

In this order:

1. **Restart tonight.** Market is closed; every fix since 09-11 is on disk only.
2. **Measure before building** — items 2 and 5 from §5, both decision-free:
   re-score the 1,164 impact rows on the same-session window, and start the
   moments ledger. Run 10 trading sessions.
3. **Hygiene in parallel** — items 3, 4, 10, 12: dedup as a count, source
   silence alarm, the `lagging` flag, retention. None changes a number on a page.
4. **Only the primary stream can be pre-move**, so the two builds worth doing
   are on it: map the three filing categories (item 6, needs a yes per row) and
   probe per-symbol NSE filings (item 7 — the probe is read-only; the polling
   rate is the decision).
5. **Kill criterion, set now:** after 10 sessions, if same-session direction
   accuracy for tier-A1 (filing) events is under 55% on n ≥ 30, and moments
   with a catalyst do not move more than moments without one, then news stays
   context — the sentiment factor and the catalyst line remain, and the effort
   goes back to the H/L map and the stock-options data.

Not now: scan cadence (item 9) until item 7 shows rows to scan; the calendar
probe (item 11) until the kill criterion has run; the alert bar; an LLM
sentiment pass; Telegram.
