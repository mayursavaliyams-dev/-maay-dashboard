# 181 — The market data feed moves from Upstox to Dhan

Date: 2026-09-24 · Status: built, tested against the live account, **live at the next restart** · Orders: off.

Follows docs/180 (the daily token). This is the feed itself.

## 1. What actually depended on Upstox

Sixteen files mention Upstox, but only three paths mattered for live data:

| Path | Was | Now |
|---|---|---|
| the 210-stock option chain sweep | `stock-chain.js` (Upstox) | **`dhan-chain.js`**, selected by `STOCK_CHAIN_SOURCE` |
| index prices and index option chains | `upstox-connector.js` | **`dhan-connector.js`**, selected by `LIVE_CONNECTOR` |
| the instrument identifiers | `instrument_key` in `data/stock-universe.json` | **`data/dhan/instrument-map.json`** |

**Stock quotes never came from the broker at all** — `fo-stockdata.js` reads Yahoo Finance. One less thing to move.

## 2. The identifier map: 210 of 210

`node tools/dhan-map-instruments.js --write` reads Dhan's published scrip master (35 MB) and matches our F&O universe to it.

| | |
|---|---|
| mapped | **210 of 210**, every one by **ISIN** (the strongest match) |
| unmapped | 0 |
| with option contracts | 210 |
| lot size vs our own master | **207 agree, 0 differ**, 3 not comparable |

Those 3 were the stocks whose lot size our master did not have at all — ATHERENERG (375), MAHABANK (6500), SAGILITY (12000). Dhan supplies them, which closes the gap docs/174 recorded in the rupee-cost column.

A symbol that could not be matched would be reported UNMAPPED, never approximated by a similar name: a chain fetched for the wrong company is worse than no chain.

## 3. Dhan against Upstox, on the same chains

`node tools/dhan-vs-upstox-chain.js POWERGRID RELIANCE`

| | Upstox | Dhan |
|---|---|---|
| POWERGRID strikes | 36 | **91** |
| RELIANCE strikes | 45 | **107** |
| spot price | 266.4 / 1219.2 | **identical** |
| last price within 1% | — | **149 of 149** |
| open interest identical | — | 136 of 149 |
| implied volatility | — | median gap 0.98–2.3 points |

- The OI differences are **one or two lots** (1900 vs 3800 with a lot of 1900), so the units agree and the gap is snapshot timing, not meaning.
- IV differing is expected: each broker computes it with its own model.
- Dhan also carries what Upstox did not: `previous_oi`, `previous_volume`, `previous_close_price`, `average_price`, and the full greeks — delta, **theta, gamma, vega**.

After dropping empty grid strikes (no price, no OI, no volume on either side), Dhan yields 39–50 usable strikes per stock, against Upstox's 36–45. The archive grows slightly, not 2.5×.

## 4. The rate limit is the design

Dhan allows **one option-chain request every 3 seconds**. Every chain call in the process goes through one queue with that floor, so callers cannot breach it by accident.

- The sweep reads 15 stocks per 60-second tick = one every **4 s**. It fits.
- A full 210-stock round takes **10.8 minutes** at the floor; the current cadence gives 14.
- **The expiry list costs nothing.** Asking Dhan per symbol would have burned a 3.1-second slot each — eleven minutes a day — so expiries come from the scrip master we already download. Measured: 0 expiry API calls.

### What a burst actually earns

Three single-index quote calls followed by one multi-index call — four requests in about four seconds — returned:

> `805: Too many requests. Further requests may result in the user being blocked.`

Each code path had its own spacing and neither knew about the other, which is not spacing at all. Quotes now share one queue too.

## 5. Nothing downstream was told

Both new modules answer in the **shape the old ones did**:

- `dhan-chain.getFull()` returns `rows[{ strike_price, underlying_spot_price, call_options:{market_data, option_greeks}, put_options:{…} }]` — so `stock-options.js`, every indicator, the archive format and all existing tests are untouched.
- `dhan-chain.get()` returns the same summary field set lane 9 reads.
- `dhan-connector` returns `{ spotPrice, atmStrike, strikes:[{strike, ce, pe}], timestamp, source, expiry }` with the same leg fields the engines read.

The only visible change is honest: a record now says `src: "dhan-chain.underlying_spot_price"` instead of `upstox-chain`, because the label names whichever broker answered.

## 6. Orders: two switches, and nothing behind them

`placeOrder` throws unless **both** `TRADE_MODE=live` and `DHAN_ORDERS_ENABLED=true`. With both on it throws again — there is no tested order path, and a half-built one is more dangerous than none.

`connector-select.js` accepts `dhan` again, with credential rules of its own: the numeric client id, plus **either** PIN and TOTP secret **or** a pasted token. It refuses the exact mistake that cost an hour this morning — an alphanumeric login code in place of the numeric client id.

### A bug this found in my own code

`orderCapability()` reads a connector's `placeOrder` **source text** to tell the status panel what it can do. Written as `const e = new Error(...); throw e`, the Dhan connector was reported **"live-capable"** — a panel would have said this bot could trade while every call in fact refuses. The throw is now inline and it reports `refuses`. A test asserts it.

## 7. Tests

| Suite | Result |
|---|---|
| `dhan-feed` (new) | **37** ✓ |
| `dhan-auth` | 32 ✓ |
| `broker-connector` | 19 ✓ |
| `repo-integrity` | 7 ✓ |
| `stock-option-table` / `option-chain-timing-news` / `news-attribution` | 27 / 44 / 29 ✓ |

`dhan-feed` covers the translation field by field, null-not-zero on both sides, the queue holding its floor under three simultaneous callers, expiries costing no request, every refusal path, and the index-name resolution.

### The index-name bug, worth naming

`getIndexQuotes(['NIFTY','BANKNIFTY','FINNIFTY'])` returned **the Nifty's price for all three**. The resolver used `key.includes(name)`, and `"BANKNIFTY"` contains `"NIFTY"`. Dhan's reply was correct; the name matching was not. Resolution is now exact-first, then aliases, then longest-name-first — the same lesson as the sibling-brand fix in docs/178, in a different costume.

## 8. Found while working, not caused by it

`server.js` required **eight modules that were not in git** — `fno-2x`, `nse-sources`, `two-side`, `option-watchlist`, `fno-table`, `orb-scanner`, `spread-verdict`, `gamma-blast-v2` — plus their pages, all from concurrent work between 18 and 22 September. A fresh clone would have crashed at boot. They are now staged.

Two Dhan transport modules (`dhan-client.js`, `dhan-ws-feed.js`) were tracked but deleted from disk on 18 September, which made `test/repo-integrity.test.js` crash rather than fail. They are restored, and `live-supervisor-wiring.js` — which asked the unloadable old `live-connector.js` whether Dhan could trade, and reported "unknown" when the require threw — now asks the real connector, which answers "refuses".

Still red, and **not** from this work: `test/catch-triage.test.js` (server.js grew from 77 to 82 silent catches, 9 uncategorised), `test/ui-shell.test.js` (`orb-scanner.html` does not lift its width cap), and `test/connector-select.test.js` + `test/execution-layer.test.js`, which both assert that Upstox's `placeOrder` "refuses" — it gained a real TRADE_MODE-gated order path on 18 September, so it now reports `live-capable`. That is a deliberate change by someone; the tests encoding the old behaviour should be updated by whoever made it.

## 8b. Three faults the switch itself caused, all found on the morning of the 25th

**1. The bot would not start at all.** `connector-select` accepted the NAME "dhan" while `server.js` passed no CLASS for it, so the 08:26 scheduled start refused with `CONNECTOR_UNKNOWN` and the bot stayed down for 11 minutes. Worse, the `switch` that builds a connector had no `dhan` case, so it returned `{ name: "dhan", connector: undefined }` and called that success — a file whose whole purpose is refusing to guess had a path that returned nothing and reported a decision. Both fixed, and the switch now fails closed: an unconstructible name throws, and so does a class that yields no `placeOrder`.

**2. Every candle read would have thrown.** `server.js` calls `live.client._post('/v2/charts/intraday', …)` in seven places — the option high/low backfill, the last-session walk, the ORB and gamma paths. `DhanConnector` had no `.client`, so the first candle read after the open would have been "Cannot read properties of undefined". The shim is in, and the happy part: the request body those callers send is **Dhan's own shape**, and Dhan answers with exactly the six parallel arrays they read (375 one-minute candles for a full session). Upstox had needed a translation layer to fake it.

**3. The index price had the wrong shape.** `server.js` reads `Number((await live.getNiftyPrice()).price)`. The connector returned a bare number, so `.price` was undefined, every `p > 10000` check failed silently, and the watchlist showed a 276-row chain with **`spot: null`** beside it. Nothing threw. Fixed to return the same object Upstox returned, with the fields this feed does not carry as null rather than 0.

**And one the switch exposed rather than caused:** the market-data poll asks for SENSEX, NIFTY and BANKNIFTY separately every 15 seconds. Queued 1100 ms apart for Dhan's one-quote-per-second limit, the third started at 2200 ms — past the caller's 2500 ms patience — and the log filled with "BANKNIFTY quote timed out", fifteen times in a few minutes. Dhan takes up to 1000 instruments per quote request, so one call now fills all six indices and the other two callers are cache hits. Timeouts since: zero.

**What connects all four:** a connector is not one method, it is a *contract* — shapes, spacing and the little accessors callers reach for. Three of the four were invisible to a unit test and visible only by running the real server and reading its log before the open.

## 9. What is NOT switched yet

- **Historical candles.** `tools/resolve-news-flags.js` and the backtest fetchers still call Upstox's historical endpoint. Dhan has `/v2/charts/historical`; it is not wired.
- **Margin.** `getBasketMargin` throws `NOT_IMPLEMENTED` — the leg-to-order mapping it needs belongs with the order path.
- **Websocket ticks.** `DHAN_WS_ENABLED=false`; the REST path is proven, the socket is not.
- **The Instrument Registry** still verifies against Upstox in preflight. Dhan's master agrees with it on every comparable lot size, which is the evidence for pointing it at Dhan next.

## 10. To make it live

A restart. `.env` now says `LIVE_CONNECTOR=dhan` and `STOCK_CHAIN_SOURCE=dhan`, and on boot the server logs which broker answers the sweep. Roll back by setting either back to `upstox` — both code paths remain.
