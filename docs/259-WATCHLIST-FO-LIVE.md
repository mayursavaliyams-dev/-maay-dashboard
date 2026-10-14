# 259 — Watchlist F&O live feed (`/api/watchlist/fo-live`, WS `/ws/watchlist-fo`)

Status: built 2026-10-14 by S1 on the owner's order. Live after S1's after-close restart.

| | |
|---|---|
| Files | `watchlist-fo.js`, `watchlist-fo.mount.js` |
| Test | `test/watchlist-fo.test.js` (19 checks) |
| Other code touched | `contract-name.js` (`foStocks()`, `futureOf()`); `ema-scanner/index.js`, which gets two read-only views on its door: `board()` and `cards()` |
| Status | INFO_ONLY |

## 1. Universe

The universe is every **NSE OPTSTK underlying in the Dhan instrument master** (`contract-name.foStocks()`). The count comes from the master and is never hardcoded. It was 213 on 2026-10-14.

## 2. Row fields (null = no data, never 0)

| Field | Source |
|---|---|
| ltp, open, dayHigh, dayLow, prevClose, volume | the Dhan WebSocket quote packet of the stock (NSE_EQ); `ltp` falls back to the scanner board's live price |
| chgPct | ltp ÷ prevClose − 1 |
| volVsAvg20 | day volume so far ÷ the 20-session average day volume from `bt-data/bhav-equity` (a partial-day ratio during the session) |
| futOI, futOiChgPct | the near-month FUTSTK on the same feed (FULL mode carries OI) vs yesterday's bhavcopy `futOi` |
| atmStrike, atmCE, atmPE | nearest listed strike of the nearest NSE option expiry ≥ today (Dhan master); names in the owner format (docs/252) |
| scannerScore | newest EMA-scanner cross card of the stock today (5-min first): round(score ÷ 10), 1–10 |
| sign | that card's cross: UP `+`, DOWN `−`; no card → from emaStack: UP `+`, DOWN `−`, MIXED `±` |
| side | card state ELIGIBLE → CALL (CE leg) / PUT (PE leg); else WAIT. INFO_ONLY |
| emaStack | 5-min EMA 9 > 21 > 50 → UP; 9 < 21 < 50 → DOWN; else MIXED (scanner board) |
| runningStrikesCount | contracts of the stock in the latest Running Strikes slot with \|runScore\| ≥ 7; null = none of its contracts was scored |
| resultDate | `{date, when: today/next/last}` for a results board meeting within 3 sessions (results-watch) |
| banFlag | `nse-sources.banList()` (NSE file, cached 10 min); null until it was read |
| updatedAt | when any field of the row last changed |

## 3. Transport

- **Rebuild:** the table is rebuilt from memory every second. It takes about 1 ms; the first build of the day takes about 0.5 s while it reads the master and 20 bhav files.
- **WebSocket `/ws/watchlist-fo`:**
  - on connect: `hello` with the full table;
  - then `delta` messages `{type:'delta', ts, rows:[{symbol, <changed fields only>, updatedAt}]}`;
  - one batch per 500 ms at most, i.e. ≤ 2 a second;
  - heartbeat 25 s, at most 20 clients.
- **Polling fallback:** `GET /api/watchlist/fo-live?since=<ts>` returns only the rows changed after `ts`. Clients poll every 10 s when the WS is down. Without `since`, it returns the full table.
- **Status:** `GET /api/watchlist/fo-live/status` (rows, universe, ws clients, build stats).

## 4. Cost

**0 Dhan REST calls.** The module requires no Dhan REST module and makes no fetch; the test checks this statically.

It asks the existing feed to stream each stock (NSE_EQ) and its near-month future (NSE_FNO). Subscribing is free.

- **Load:** at most about 426 ids; most stocks are already on the feed for the scanner.
- **Budget:** that is +213 futures on top of the 3,422 measured on 2026-10-14. The total stays under the 90 % line of Dhan's 5,000 per connection.

## 5. Tests (`test/watchlist-fo.test.js`, 19)

- the row count equals the master count;
- price, volume and OI fields;
- the contract-name format;
- the score / sign / side / emaStack rules;
- a 0-packet stock → nulls;
- only changed fields are pushed;
- 50 changes in 5 s → 10 batches, max 2/s;
- `?since=`;
- HTTP and WebSocket hello + delta;
- the static no-Dhan check.

## T236 — prevClose after an after-close subscription (S1, 2026-10-14 23:1x)

**Measured (GET /api/watchlist/fo-live 23:0x + NSE bhav 10-13 / 10-14, 0 Dhan).** S2 saw chgPct 0 with ltp === prevClose
on 213/213 rows after the close. ltp was RIGHT (360ONE 1063 = bhav 10-14 close); prevClose was WRONG — today's close
(true 1077.5 = bhav 10-13 close; RELIANCE 1174.6 vs 1166.7, TCS 2304.9 vs 2269.3). prevClose comes only from the Dhan
code-6 PREV_CLOSE packet (dhan-tick-feed.js), and the bot subscribed at its 15:42 boot, after the close. Estimated: Dhan
has already rolled the session then, so code 6 = today's close (right for the NEXT session, wrong for the same evening).

**Fix.**
- dhan-tick-feed.js: the code-6 packet also stamps `q.prevCloseAt` (feed clock). Nothing else changes in the feed.
- watchlist-fo.js `rowOf`: when `prevCloseAt` is on the row's day at/after 15:30 IST, prevClose = the bhav close of the
  previous trading session (`market-calendar.prevTradingDay`), only if the newest bhav file before the day IS that
  session; otherwise `null` (chgPct `null`) — never today's close, never a 2-sessions-old close. Packets stamped before
  15:30 (pre-open / in-session subscriptions) and quotes without a stamp keep the old path unchanged.
- watchlist-fo.js `refs(day)`: re-lists the bhav dir at most every 5 min and rebuilds when a newer file before the day
  lands (bhav-daily at 20:00, T237) — before, the first build of the day froze the file list until the next day.
  `refs.lastBhav` (S2 T240 chip) follows.

Tests: test/watchlist-fo-prevclose-t236.test.js 9/9 (§2–§5 failed first, §1 characterization passed on the old code),
watchlist-fo 19, dhan-tick-feed 22, tick-archive 58, collect-depth-oi-iv 77, perf-budget 47; full suite 400/400
(2 shards, 23:13–23:19). NOT live until the next bot restart (a scheduled run never restarts — A20).
