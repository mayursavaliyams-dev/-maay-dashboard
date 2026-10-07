# 183 — One chart for a stock, an index, a call and a put

Date: 2026-09-25 · Status: built and verified against the live broker feed; **needs a restart to serve** · Orders: unaffected, still impossible.

## 1. What was missing

The bot could chart two things and refused everything else.

| | before | |
|---|---|---|
| index (NIFTY / BANKNIFTY / SENSEX) | `/api/chart-patterns` | works |
| index option (CE/PE) | `/api/strike-chart` | works |
| **a stock** | — | `Unknown instrument "RELIANCE"` |
| **a stock's call or put** | — | no route at all |

Both existing routes are index-shaped by construction: `/api/chart-patterns` checks the
name against a three-entry table, and `/api/strike-chart` finds its leg inside an *index*
option chain and asks the broker for an `OPTIDX` contract. Neither could be pointed at a
stock without changing what it means.

EMA was never the gap — `/chart.html` has drawn EMA 9/21/200 for a long time. The gap was
*which instruments could be drawn at all*.

## 2. `/api/chart/candles` — all four from one place

A new route resolves the instrument, fetches one-minute candles, aggregates to the asked
timeframe, and returns candles, volume and **EMA 9 / 21 / 50 / 200**.

```
GET /api/chart/candles?symbol=NIFTY&tf=5
GET /api/chart/candles?symbol=RELIANCE&tf=15
GET /api/chart/candles?symbol=NIFTY&strike=23200&type=PE&tf=5
GET /api/chart/candles?symbol=RELIANCE&strike=1220&type=CE&expiry=2026-09-29&tf=5
```

It goes through `dhan-history.js`, which already knows the three things about Dhan's chart
endpoints that are easy to get wrong (docs/182 §1): the daily `toDate` is exclusive, an
intraday range wider than about five days comes back as a **fake rate error**, and an
equity's intraday series stops at 15:15.

Option contracts are resolved from the broker's **contract master**, not from a live chain,
so any listed expiry works and a symbol the sweep has not reached yet still charts.
`dhan-history` gained `resolveOption()`, `expiries()` and `strikes()` for this.

Two refusals worth naming:

- **A strike that is not listed is refused.** The nearest listed strike is *not*
  substituted — a chart labelled 23200 PE that is really 23250 PE is worse than no chart.
  The reply carries the listed expiries and strikes so the caller can correct itself.
- **The segment is read from the contract, never assumed.** SENSEX and BANKEX options are
  `BSE_FNO`; everything else here is `NSE_FNO`. Asking BSE for an NSE security id returns
  somebody else's contract rather than an error, which is the worst kind of wrong.

### Verified against the live feed, before any restart

Five kinds, each producing well-formed bars with a real EMA:

| kind | symbol | segment | instrument | bars (5m) | last | EMA9 / EMA21 |
|---|---|---|---|---|---|---|
| index | NIFTY | IDX_I | INDEX | 343 | 23053 | 23069.76 / 23074.85 |
| equity | RELIANCE | NSE_EQ | EQUITY | 331 | 1217.10 | 1218.41 / 1219.24 |
| index option | NIFTY 23200 PE | NSE_FNO | OPTIDX | 343 | 164.20 | 154.93 / 153.12 |
| index option (BSE) | SENSEX 73600 CE | BSE_FNO | OPTIDX | 134 | 570.70 | 597.25 / 609.30 |
| **stock option** | RELIANCE 1220 CE | NSE_FNO | **OPTSTK** | 343 | 8.35 | 9.01 / 9.43 |

Timestamps strictly ascending and every OHLC finite in all five — the two things the
charting library needs and the two that silently produce a blank panel when wrong.

### The request budget is part of the design

Dhan serves about five days per intraday call, and the lane is shared with the 210-stock
sweep. The day range is therefore capped at 20, which is four calls at worst; 1m, 3m and
5m come back in **one**. The consequence is stated rather than hidden: on a 1-hour chart
20 days is roughly 130 bars, so **EMA200 does not appear there** — the same limit
`/chart.html` already carries. Drawing a shorter average and labelling it EMA200 would be
worse than leaving it out.

## 3. `/chart-any.html` — the page

Vendored TradingView Lightweight Charts v4.2.3 (Apache-2.0), served from this machine; the
rest of the app reaches for no CDN and a chart page is not the place to start.

- Spot / Call / Put, a symbol box listing every index and all 210 F&O stocks, and expiry
  and strike dropdowns filled from `/api/chart/universe`.
- 1m · 3m · 5m · 15m · 1h; EMA 9 / 21 / 50 / 200 each toggleable; volume; crosshair OHLC
  that also reads the EMA values under the cursor.
- Opens on the strike **nearest the money**. That price is read from the symbol's own spot
  chart, not from a field on the contract list, because the contract master carries no
  price and inventing one there would put a number on the page that nothing measured.
- `?inst=` is parsed by `links.js`, which owns it; `?q=`, `?strike=`, `?type=` and
  `?expiry=` are read here. So a click from the chain or the watchlist lands on the exact
  contract.
- When the feed has no bars the panel **says so in words** instead of drawing an empty grid,
  which reads like a flat market.
- On a stock it prints the 15:15 warning from docs/182 on the page itself, not only in the
  module that measured it.

## 4. "The Free Chart" — added, and labelled with what it cannot do

The request named **thefreechart.com**. It is embedded at `/freechart.html`, and it frames
cleanly: the site sends no `X-Frame-Options` and no `frame-ancestors` policy, which was
checked rather than hoped for.

What was also checked, because the request was for stock / index / call / put — its own
application bundle (761 KB, fetched 2026-09-25) was searched:

| string | occurrences |
|---|---|
| `NIFTY` | **0** |
| `BANKNIFTY` | **0** |
| `SENSEX` | **0** |
| `OANDA`, `binance` | present |

Its own page title is *"Real-time Forex, Crypto & Futures Charts"*. **It cannot draw a
NIFTY 23200 PE or a RELIANCE 1220 CE.** Putting it on a page labelled "options" would be
the kind of working-looking badge this codebase keeps deleting, so the page says on its
face what it covers and links to `/chart-any.html` for the Indian instruments. The frame is
third party and this bot sends it nothing — no symbol, no position, no credential.

## 5. Navigation

`rail.js` owns navigation, so both pages are registered there and appear everywhere:

```
CHARTS   📈 Chart      🕯️ Any Chart (CE/PE)     ▦ 4 Charts     🌐 Free Chart (FX)
```

`test/ui-shell.test.js` was run: neither new page adds a layout failure (the one that fails
is `orb-scanner.html`, and it failed before this work).

## 6. To make it serve

**A restart.** The route is code the running process has not loaded; the two pages are
static and are already served, but `/chart-any.html` will report *"could not reach the
server"* until the restart, and `/freechart.html` works now because it frames a third-party
site.
