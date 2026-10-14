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
