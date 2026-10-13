# 197 — Move Watch page (`/move-watch.html`)

Date: 2026-10-09 · Module: `move-watch.js` · Routes: `GET /api/move-watch`, `GET /api/move-watch/:sym` ·
CLI: `node tools/move-watch-board.js [YYYY-MM-DD] [--json]` · Tests: `test/move-watch.test.js` (67 assertions)

## 1. What it answers

"Which F&O stock may make a BIG move in the next session, and what does AmiBroker say about it?"
It answers the first half with the only signals that were MEASURED over 12 years (docs/193), and shows the
second half as-is. It does **not** predict direction, and it is **not** a buy signal: buying the ATM CE+PE on
such names lost money on average over 12 years.

Owner's request (Gujarati): diagrams should update regularly and smoothly; clicking on data should open details.

## 2. Measured basis (nothing else is scored)

| signal | measured lift on a >=5% next-session move | source | score points |
|---|---|---|---|
| results board meeting, first session AFTER it (results come after hours) | 11.5x (8.1-14.1x by year) | docs/193 §6 | 5 |
| results meeting ON the session | 2.9x | docs/193 §6 | 3 |
| ATM IV top 10% / top 25% of the F&O universe | IV-only top-5 = 4.9x | docs/193 §3 | 2 / 1 |
| option OI change >= +10% on the day | ~2x beyond IV (IV-adjusted 2.05) | docs/193 §3 | 1 |
| news | does NOT lead moves (3 of 187) | docs/160-161 | 0 — context only |
| AmiBroker BUY/SELL | unmeasured | — | 0 — shown with its age |

Not tradable (docs/193): long ATM straddle on flagged names −2.4% gross, −6.4% after a 4% round trip; on the
results reaction day −2.75% gross. IV already prices the event. The page prints this on every detail panel.

## 3. Data sources (all read-only; no broker call from this code)

| source | use |
|---|---|
| `data/stock-options/<day>.jsonl` (`STOCK_OPTIONS_DIR`) | per-sweep ATM strike, CE/PE LTP, spreads, IV, OI, OI change. During market hours today's file (appended live by the server); otherwise the latest day on or before the session. Read **incrementally by byte offset** and cached — a 20 MB file is parsed once, then only new bytes. A half-written last line is never consumed. A truncated/replaced file resets the state. |
| `data/news-panel/<day>.jsonl` (`NEWS_PANEL_DIR`) | items naming the symbol, duplicates dropped; days = previous session, snapshot day, session, today. Only http(s) links are kept. |
| `bt-data/board-meetings.json` + `-symbol-map.json` | results meetings; cancelled/moved rows (`cancelledAt`) excluded; repeated intimations of one meeting merged; F&O symbol → board symbol via the map (`until`-segments, share-class parent). |
| `bt-data/bhav-equity/eq-*.csv.gz` | previous close (`close` column) from the latest bhavcopy strictly BEFORE the option snapshot day. In market hours that is "before the session"; after the close it keeps the change % meaning "today's change" instead of comparing a close with itself. The page shows which day's close is used. |
| `GET /api/ami-signals` (running bot, in-process `_stFetch`) | stock-segment rows; the newest signal per symbol leads, older timeframes listed; export age from `meta.updated` (IST). |

**Stale quotes:** if either ATM leg's bid/ask spread is > 5%, that symbol's IV is dropped (value null, marked
"stale") and it is excluded from the percentile population. On 2026-10-08 that removed 29 of 210 names
(e.g. IV 100-185 printed on 60-200% spreads). Per-sweep IV in the detail chart shows a gap for stale sweeps.

## 4. Reaction-session logic

Session watched = today on a weekday until 15:30 IST, else the next weekday. Previous session = previous weekday.
A results meeting with `previous session <= meetingDate < session` → "after-meeting" (this covers Saturday/Sunday
meetings: they move Monday). `meetingDate == session` → "meeting day". Upcoming strip: every results meeting whose
reaction session (next weekday after the meeting) is on/after the session and whose date is within 7 sessions.

## 5. The page

- Header: title, last-updated time (hh:mm:ss IST), countdown ring to the next refresh, manual refresh.
- Flow diagram (inline SVG): result meeting → next-day move 11.5x · ATM IV high 4-5x · OI change ~2x · news ✗.
- KPI cards: session, option snapshot time (+live flag, stale-IV count), candidates, AmiBroker export age —
  red card with an underlined warning when older than 1 day or unavailable.
- Upcoming-results timeline: meeting date → reaction session, clickable stock chips (amber border = IV top 25%).
- Candidate table (the single `data-fit` region): score bar, reasons (Gujarati tags), price + change %, today's
  spot sparkline (dashed = previous close), ATM + CE/PE LTP (spreads on hover), IV value + percentile bar,
  OI change bar, news count, AmiBroker side/timeframe/age.
- Click a row or chip (or Enter) → right-hand detail drawer (no navigation): honest note, key numbers, three SVG
  charts across today's sweeps (spot vs previous close; ATM CE and PE LTP, with a note when the ATM strike changed;
  ATM IV with stale gaps) each with crosshair tooltip, AmiBroker signal + export age, last 10 news (links open
  in a new tab), board meetings (last 4 + upcoming), measured facts with sources, buttons to Stock View
  (`agLinks.stockUrl`) and `chart-any.html?q=SYM`. Esc, ✕ or a click outside closes it.
- Language: simple Gujarati; numbers in English digits; English only for OI, IV, CE/PE, ATM.

## 6. Refresh behaviour

- Poll `/api/move-watch` every 30 s during 09:15-15:30 IST (weekdays), every 5 min otherwise; paused while the
  tab is hidden, caught up when it becomes visible.
- The server builds the board at most once per 30 s (cache), so many open tabs cost one build.
- Rows are keyed by symbol and **updated in place**: existing `<tr>` nodes are reused and moved, a cell is written
  only when its value changed, and a changed cell flashes briefly; bars animate with a CSS transform transition.
  Verified in headless Edge: the same row node survives a refresh.
- The open drawer re-fetches its symbol on each poll and redraws only when the series/news/AmiBroker changed,
  keeping its scroll position.

## 7. Verified (2026-10-09, headless Edge, own server on :3199 with the real data)

Page scroll attempted at 1440x900, 1920x1080, 2560x1330 — 0 px both axes, with and without the drawer open; the
table fits its width (scrollWidth = clientWidth); no console errors from the page (only 404s for
`/api/indices` and `/api/market-calendar`, which the shared ticker calls and the throwaway server did not serve).

## 8. Limits (honest)

- Weekday calendar only: exchange holidays are not known, so a meeting before a holiday names the wrong reaction day.
- Direction is not predicted; the AmiBroker column is unmeasured, and on 2026-10-09 its export was 3.4 days old.
- News tagging is the news-panel's own (noisy; e.g. a Cognizant item tagged TCS). Context only.
- Intraday: 13 sessions of live archive cannot validate anything intraday (docs/193 §7); the charts are description.
- Previous close depends on the bhavcopy job; if it lags, the page states the older close date it used.
- The routes are live only after the bot is restarted (owner approves restarts).


## T19 (2026-10-13 21:1x, S1): exchange holidays

move-watch.js dates now step over exchange holidays (config/market-holidays.json via market-calendar.js), not only
weekends: the watched session, marketOpen, the reaction day of a meeting, the session before (meetingRelation) and the
7-session upcoming horizon. Real case: Dussehra Tue 2026-10-20 — after Monday's 15:30 close the page watches Wed
10-21 (it used to watch the holiday), a Monday-evening meeting reacts on 10-21. A year with no holiday list falls back
to weekdays (market-calendar's own rule). Special weekend sessions (Budget / Muhurat) are still not sessions here.
Test test/move-watch-holidays-t19.test.js 11/11 (failed first on the old code); test/move-watch.test.js boundary
fixture moved one trading day (FFF 10-22 = 7th session in, GGG 10-23 = 8th out) because 10-20 is no longer counted.
Backup backups/s1-t19-2118_2026-10-13/move-watch.js. Live after the next restart.
