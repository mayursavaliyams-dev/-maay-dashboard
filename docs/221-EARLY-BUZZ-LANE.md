# 221 — Early Buzz Lane + Verification Tracker (owner's spec 7B)

Date: 2026-10-10 · Status: built, tested, NOT committed · Paper / research only — no order code, no buy/sell wording.

## 0. server.js mount (ONE guarded block, placed right after the news-diagram mount block)

Written here before it was added:

```js
/* >>> buzz-lane mount (docs/221-EARLY-BUZZ-LANE.md) — public sources only, UNVERIFIED until CONFIRMED, no order code >>> */
try { require('./buzz-lane.mount.js').mount(app, { fetch: (p) => _stFetch(p, 20000) }); console.log('[buzz-lane] mounted — /api/buzz/* (Rumour Radar on /news-diagram.html)'); }
catch (e) { console.error('[buzz-lane] mount failed:', e.message); }
/* <<< buzz-lane mount <<< */
```

Nothing else in server.js changes. It takes effect at the owner's next restart. `_stFetch` is used only for in-process GETs to the bot itself (`/api/chart/candles`, `/api/sources/oi-underlyings`) — read only.

## 1. What it is

The News Diagram (docs/220) shows news that is already public. The Early Buzz Lane watches **public** niche and social sources for talk about an F&O stock that is **not yet** in an exchange filing or a tier-1 newspaper, and follows each such item until it is **CONFIRMED**, **DENIED** or **EXPIRED**.

**Binding honesty rules**

- Every buzz item is labelled **UNVERIFIED** until CONFIRMED. While BUZZ / CORROBORATING it has **no score**, **no sign** (only an "expected ±" direction from the tone of the posts) and **side WAIT**. The lane never writes into a news-diagram row.
- A CONFIRMED item is simply the normal news item the News Panel already collected (filing / newspaper); it is scored by news-speed's existing fixed rule, untouched.
- Measured (docs/160, 161, 179): news did not lead the move in 184 of 187 big moves. Buzz is context, not a signal. Lead times and the "market moved before public news" flag are **descriptive** records, not an edge; nothing here has been backtested.

## 2. Sources (config/buzz-sources.json)

Only official APIs, public RSS, and public pages allowed by their terms. No login scraping, no private groups, no paid-tip channels.

| | Source | State on 2026-10-10 | Why |
|---|---|---|---|
| S1 | X (official API v2 recent search, `X_BEARER_TOKEN`) | **X n/a** | No key configured (the X API is paid; x.com needs a login, never used). The code is in place and switches on by itself if the owner adds a key. Untested live. |
| S2 | Reddit r/IndianStockMarket, r/IndiaInvestments, r/DalalStreetTalks (public JSON `…/new.json`, descriptive User-Agent, ≤ 1 request per subreddit per poll) | **BLOCKED (HTTP 403 "Blocked")** on the live smoke | Reddit refuses unauthenticated JSON from this machine. The lane stopped after the first refusal (1 request), backed off 60 min (Retry-After honoured, capped at 240 min), and raises one P5 at the 3rd blocked poll. Reddit's Data API terms expect a registered OAuth app; if the owner sets `REDDIT_CLIENT_ID` / `REDDIT_CLIENT_SECRET` (a free "script" app), app-only OAuth (`oauth.reddit.com`) is used instead. Untested live. |
| S3 | YouTube (Data API v3, uploads playlists = 1 quota unit per channel, `YOUTUBE_API_KEY` + `channelIds`) | **YouTube n/a** | No key; youtube.com is never scraped. |
| S4 | Google News RSS search per F&O symbol | **OK** (6 queries, 7 stock-naming items) | Public RSS. Google's feed notice: "for rendering … in a personal feed reader for personal, non-commercial use". This lane is the owner's personal research tool and never republishes items. |
| — | Google Trends | **Trends n/a** | No official public API; not scraped. |
| S5 | Smaller business portals (RSS) | **OK** (5 feeds, 65 stock-naming items incl. reused rows) | See §2.1 |
| S6 | Telegram media channels with the owner's own credentials | **Telegram n/a** | Needs an MTProto client library that is not installed; no credentials are read. (fast-news.js's separate t.me/s reading of the owner's channel list is unchanged.) **Removed by owner** (A16 2026-10-12): lane status REMOVED (not N/A), and fast-news's reader is removed too. |

Keys: the lane only checks whether an environment variable is set; a key is never logged, never put in a view, and was not inspected for this work (treated as absent).

### 2.1 S5 portals — which feeds exist (probed once each, 10-10-2026)

| Feed | Result | Used |
|---|---|---|
| Hindu BusinessLine markets + companies | already read every 2 min by the News Panel | **reused** from `data/news-panel/` (never fetched twice) |
| Business Today Markets `businesstoday.in/rssfeeds/?id=225346` | 200, 20 items | yes |
| NDTV Profit `feeds.feedburner.com/ndtvprofit-latest` | 200, 20 items | yes |
| Inc42 `inc42.com/feed/` (startups) | 200, 24 items | yes |
| MediaNama `medianama.com/feed/` (tech-policy trade journal) | 200, 10 items | yes |
| Mercom India `mercomindia.com/feed` (renewables trade journal) | 200, 10 items | yes |
| Amar Ujala Business (Hindi daily) | 200, 40 items | **disabled**: Devanagari headlines, the alias table has no Hindi names |
| Financial Express | 410 / HTML page | not found |
| Zee Business | 404 / HTML page | not found |
| Deccan Herald Business, Entrackr, Autocar Professional | 404 / HTML | not found |

ET, Mint, CNBC-TV18 and Business Standard are **tier 1** (evidence, not buzz) and come from the News Panel's own collectors; Moneycontrol and Reuters are recognised as tier 1 when they appear through Google News.

### 2.2 Cadence

Market hours (trading day 09:15–15:30): S1–S2 every 5 min, S3–S6 every 10 min. After hours: every 15 min. Tick every 30 s (only due sources run). Google News: **6 symbol queries per poll** — symbols with fresh talk from other sources and open BUZZ items first, then a round robin over the F&O list (≈ 36 queries/hour in market hours, a full pass of ~210 symbols in about 6 hours; 24 queries/hour after hours), 1.5 s apart. Never 200+ queries per poll.

## 3. Detection

- **Stock**: the news-engine alias table (names, short names, cross-company masking) + tickers (`$SBIN`, `NSE:WIPRO`, an exact upper-case F&O symbol of ≥ 4 letters). Ambiguous group names (Tata, Adani, Bajaj, JSW, …) or a post naming ≥ 3 stocks → **Unmapped** (shown on the radar footer, never counted). Hindi / Gujarati names: none present in the table (`aliasesExtra` can add them).
- **Event type**: the agents-engine / news-diagram category keywords (M&A / STAKE, ORDER / DEAL, REGULATORY, CAPITAL, RESULTS) else OTHER; buzz words ("sources say", "likely", "in talks", "set to", "reportedly", "exclusive", …). A post with type OTHER and no buzz word is not a candidate. An untyped "sources say" post joins the typed item of its stock.
- **BUZZ only if** (a) no NSE filing, company release or tier-1 newspaper has the same stock + event type in the last 24 h (checked against `data/news-panel/`, `data/nse-filings/` and tier-1 hits from Google News; an OTHER on either side counts as the same type — suppress liberally) **and** (b) ≥ 3 independent sources in 60 min **or** mention velocity ≥ 3× the stored 7-day baseline.
- **Independence** = unique handles (platform + public handle) or domains; a repost (same text) counts once (the earliest poster keeps it).
- **Promo filter**: tip / target / multibagger / buy now / join channel / WhatsApp / t.me links / phone numbers / paid-group words → the post is flagged PROMO, never counted; an item with more promo than real posts is PROMO-flagged and can never be CONFIRMED.

## 4. States

BUZZ → CORROBORATING (posts from ≥ 2 independent tiers: social, web, portal) → **CONFIRMED** (exchange filing, company release via press wire, or tier-1 newspaper — the evidence type must match the buzz type; an OTHER buzz is confirmed by any catalyst) / **DENIED** (NSE "News Verification" or "Rumour Verification - Regulation 30(11)" filing for the stock) / **EXPIRED** (48 h). Every change is written to `changes-<day>.jsonl` and the item's history with time, from → to, why, evidence link.

- **Denial mapping**: the clarification text (and the News Panel's full-text read of the PDF, when available) is checked: deny words → DENIED; explicit confirmation ("we confirm", "board approved") → CONFIRMED; otherwise → DENIED with the basis stated ("text not machine-read — DENIED per the spec, open the filing"). BSE filings are not collected broadly by the bot, so BSE-only clarifications are missed.
- **Lead time** = confirmedAt (the evidence's own publish time) − firstBuzzAt (the earliest counted post). **Price %** = close of the 5-min candle at each time (`/api/chart/candles`), null outside stored candles. **FUT OI %** = NSE "OI spurts – underlyings" `latestOI` snapshotted when the buzz opened and when the confirmation was seen — this is all-derivative OI (futures + options) because a futures-only OI series is not stored; null when NSE's snapshot is not today's.
- **"+1 early"**: confirmed by a raw NSE filing before any tier-1 newspaper. **DENIED** rows are struck through, with "−1" shown only when a scored news row exists. Both are shown on the radar only; the diagram's score stays the fixed rule (deviation stated: changing news-speed's rule would also change the 05:40 report).

## 5. Reliability, strength

Per source / handle / outlet over resolved items: count, confirmed %, denied %, median lead, Wilson 95 % interval; "rated" badge at n ≥ 20; **auto-mute** when confirmed < 30 % with n ≥ 20 (listed, "re-enable" button → `POST /api/buzz/reliability`). Followers are never read.

Strength 1–10 = independent sources (1 each, ≤ 4) + velocity (log2 of the ratio, ≤ 3) + 1 for ≥ 2 tiers + reliability (≤ 2, rated sources only). Stated guard (deviation): the velocity path also needs ≥ 2 independent sources and ≥ 3 mentions, and ≥ 3 days of stored baseline (floor 0.25 mentions/hour), so one account cannot open a buzz alone.

## 6. Panel (`/news-diagram.html`)

- Header: tabs **Diagram | RUMOUR RADAR** and the chip "Open buzz: n · Confirmed today: n · Denied today: n" (click → radar).
- D1: a "Buzz (unverified)" source with **dotted** links; only CORROBORATING (and CONFIRMED) flow to a drawn stock; BUZZ items (and corroborated stocks outside the drawn top N) sit in a side box.
- D2: a top **Buzz** lane of dashed dots at the first buzz; a confirmation draws a line with "+NN min lead".
- D3: a grey dashed ring on stocks with open buzz.
- RUMOUR RADAR: Time | Stock | Buzz | Type | Expected ± | Strength | Independent sources | State | Age | Lead (min) | Price % since buzz | FUT OI % since buzz | Evidence links; filters state / strength / stock / source; row click → drawer with the posts (snippet ≤ 200, author / outlet, time, link), the verification timeline and "Chart at first buzz" (`/chart-any.html?q=SYM&tf=5&at=…`). Source Reliability table + per-source status (S1–S6, n/a reasons on hover).
- Logic in `public/js/buzz-logic.js` (testable in node); the page polls `GET /api/buzz/view` every 60 s.

## 7. Alerts (alerts-engine.js rules 30–34, config/alerts.json)

| Rule | P | Fires on |
|---|---|---|
| 30 buzzCorroborating | P4 | CORROBORATING with strength ≥ `minStrength` (7): "[BUZZ][UNVERIFIED] STOCK — type — n sources in m min — CORROBORATING — not confirmed" |
| 31 buzzConfirmed | P2 | CONFIRMED: the news alert shape with "first buzz NN min earlier" |
| 32 buzzDenied | P4 | DENIED |
| 33 buzzPreMove | P4 | price ≥ 2 % or OI ≥ 3 % since the first buzz, before confirmation (config `preMove`) — "market moved before public news" |
| 34 buzzHealth | P5 | a source BLOCKED 3 polls in a row (backed off) |

Input `data/buzz/events-<day>.jsonl`, read incrementally; once per item.

## 8. Privacy and files

A stored post = id, public author handle / outlet domain, time, snippet ≤ 200 chars, link (+ derived stock / type / tier / promo flags). Posts naming no F&O stock are never stored. Retention 90 days: items older are not loaded and posts / changes / events files past 90 days are deleted (count kept in `state.json pruned`).

`data/buzz/` (`BUZZ_DIR` overrides): `items.json`, `state.json` (safe-write, `.bak`), `posts-<day>.jsonl`, `changes-<day>.jsonl`, `events-<day>.jsonl`.

API: `GET /api/buzz/view`, `GET /api/buzz/item/:id`, `GET /api/buzz/status`, `POST /api/buzz/reliability` (this PC / same Wi-Fi).

## 9. Files

| File | |
|---|---|
| `buzz-lane.js` | collectors, detection, state machine, reliability, views |
| `buzz-lane.mount.js` | HTTP surface + 30 s tick |
| `config/buzz-sources.json` | every source, cadence and number |
| `public/js/buzz-logic.js` | drawing rules |
| `public/news-diagram.html` (edited) | tabs, chip, D1/D2/D3 buzz marks, RUMOUR RADAR, reliability, drawer |
| `alerts-engine.js`, `config/alerts.json`, `test/alerts-engine.test.js` (edited) | rules 30–34, registry 29 → 34 |
| `server.js` (edited) | the block in §0 |
| `test/buzz.test.js` | spec 7B §J |

Backups: `backups/buzz_2026-10-10/`.

## 10. Verification (2026-10-10, Saturday)

- `test/buzz.test.js`: 49 assertions pass (independence, promo, alias + ambiguity, state machine, denial mapping, lead-time math, Wilson, auto-mute, rendering, no score / side while unverified, blocked back-off, privacy, retention). `test/alerts-engine.test.js` 109 pass. `npm test`: 242/262, the 20 failures are all on the known list (repo-integrity only because the new files are untracked). `node --check server.js` OK.
- Live smoke (one poll each): Reddit 403 → backed off; Google News 6 queries OK; 5 portal feeds OK; X / YouTube / Trends / Telegram n/a. No real buzz item formed (Saturday).
- Headless Edge against a throwaway server on :3192 (public/ + both mounts, outputs to the scratch folder, real panel files read only; stopped by PID afterwards), with a clearly synthetic demo set (`demo|…` ids, scratch store only): 1440×900 and 2560×1330 both scroll 0 px; D1 dotted links, D2 Buzz lane, D3 rings, the radar (3 rows) and the drawer render; no page errors. Demo note: GAIL, CONCOR and PNB demo talk was correctly suppressed because those stocks already had public news of a matching / unknown type in the last 24 h.

## 11. Honest limits

- Today only Google News and the portals answer; social coverage is effectively nil until the owner adds a Reddit OAuth app or an X / YouTube key.
- Type matching is keyword-based; two posts about the same story with different keywords can split.
- Confirmation is stock + type, not story identity; a different filing of the same type can "confirm" a rumour.
- News does not predict moves (docs/160, 161). Buzz lead times are a record to measure, not an edge.

## §T41 — Reddit lane stops asking after it never worked (S1, 2026-10-13 22:07)

**Measured:** data/buzz/state.json at 22:07: reddit runs 64, blockedRuns 64, requests 64, lastOkAt null, last error
"HTTP 403 (r/IndianStockMarket)". The public JSON route has never answered once; the OAuth route needs a login,
which the owner declined (A11 = no). The lane kept asking once an hour forever (BACKOFF, then again).
**Change (buzz-lane.js sourceDefs):** a source with lastOkAt null and blockedRuns >= `reddit.giveUpRuns`
(default 12 in code; 0 = never give up) is `on: false`, status N/A, with the reason in `na`
("refused on all N blocked runs, never OK (last: …); no login route — stopped asking"). The counters live in
state.json, so a restart does not reset it → 0 Reddit requests/day. One OK answer ever (lastOkAt set) means this
rule never applies. To try again: set `reddit.giveUpRuns` higher (guarded config) or clear the reddit entry in
state.json (backup first).
**Test:** test/buzz.test.js — 12 blocked runs → N/A + reason; a forced tick after that does not run the source
(failed first on the old code: BACKOFF, na null). buzz 51, ratchets green. Backup backups/s1-t41-2207_2026-10-13/.
**Live:** after the next restart (the live state already has 64 blocked runs → N/A at once). RSS was not tried:
a new outside source needs its own measurement first.
