# 155 — Stock options: the full structure, and the "moment" line by line

Designed and first built 2026-09-15. Modules: `stock-options.js`,
`stock-moments.js`, `test/stock-options.test.js`. Wired into the F&O monitor
(see §5). Nothing here is live-tested across all 210 symbols yet; §6 says what
was measured and what remains UNKNOWN.

Grades: **[MEASURED]** counted · **[VERIFIED]** observed live · **[OPINION]**
judgement · **[UNKNOWN]** not established. Never merged.

---

## 0. What was asked

> For every stock option, add the complete data. Build the structure for stock
> options fully. Put one into the F&O monitor, ready. Make the *moment* — when
> it comes, why, for what, from which news — clear line by line. Complete every
> indicator, and prepare the source for every piece of data it comes from.

## 1. The universe and the source

- **Symbols:** the 210 F&O-eligible stocks in `data/stock-universe.json`
  (`f === 1`), each with its Upstox instrument key. [MEASURED]
- **Chain:** Upstox `/option/contract` (nearest expiry) then `/option/chain`,
  through `stock-chain.js`. Verified live on RELIANCE, TCS, ABCAPITAL, 360ONE on
  the existing subscription (docs/139). Every row carries
  `underlying_spot_price`, per-side `ltp, oi, prev_oi, volume, bid, ask` and
  greeks `iv, delta, gamma, theta, vega, pop`. [VERIFIED]
- **Context:** `market-data/india_stock_master.json` — sector, industry, lot
  size, market cap, 22-day average volume, annualised volatility, F&O ban flag,
  and the date it was built (2026-08-11). [VERIFIED]
- **Price and volume:** `fo-stockdata.js` (Yahoo quote): change %, volume,
  10-day average volume, market state.
- **Catalysts:** the F&O monitor's scan — NSE Reg-30 filings (tier A1), SEBI,
  RBI, NSE bulk/block deals, openFDA, BSE per scrip, and Tier-B media — each
  event already carrying its symbol, tier, source and time.

## 2. The record — one per stock per sweep

```
{ symbol, at, day, ok, reason,
  ind: {  spot, expiry, strikes,
          ceOi, peOi, ceVol, peVol, pcrOi, pcrVol,
          ceOiChgDay, peOiChgDay,             // vs the vendor's prev_oi
          atmStrike, atmIvCe, atmIvPe, atmIv,
          maxPain, maxPainDistPct },          // each { v, src }
  delta: { sinceMs, ceOi, peOi, ceOiPct, peOiPct, ceVol, peVol, atmIv, src } | null,
  strikes: [ { k, ce:{ltp,oi,prevOi,vol,bid,ask,iv,delta}, pe:{...} } ],
  master: { sector, industry, lot, mcapCr, avgVol22d, annVolPct, banToday, asOf, src } }
```

**Every indicator is `{ v, src }`.** The `src` is the formula and the fields it
used, e.g. `pcrOi.src = "peOi / ceOi"`, `maxPain.src = "argmin over strikes of
intrinsic value owed, N strike(s) skipped for null OI"`. A number without a
source is not published.

Rules the record keeps:

- **null is not zero.** An OI the vendor did not send stays null; a strike with
  OI 0 is a real 0; a total over an all-null side is null; a PCR over zero call
  OI is null, not Infinity.
- **No spot, no ATM.** ATM, max-pain distance and IV all need the underlying
  price. Without it they are null, never "the middle row".
- **A delta needs two records from the same day.** The first sweep of a day has
  `delta: null`, and the moment detector reports the options line as
  UNEVALUABLE rather than "unchanged".
- **A failed refresh never erases the last good record.** It is noted beside it
  (`lastAttemptFailed`).

Storage: `data/stock-options/<date>.jsonl`, one line per record, append-only.
Retention is a policy decision, not a loop; nothing deletes.

## 3. The sweep

All 210 symbols, `perTick` (default 15) per 60-second tick, inside market hours
only. A full sweep is ~14 ticks, so each stock is refreshed about every
15 minutes. Two broker calls per symbol on first sight, then the chain call is
cached per symbol for 60 s by `stock-chain.js`.

**[UNKNOWN] Upstox's rate limit under this load.** 15 symbols a minute is
~30 requests a minute at the start of a sweep. The connector's index path has
adaptive back-off; the stock path does not yet. §6 records the first
measurement.

## 4. The moment — what it is, line by line

A moment is **three measured things that happened together**, each written as
a line with its source, plus a catalyst line:

| line | measured from | rule (disclosed, not tuned) |
|---|---|---|
| price | Yahoo quote `regularMarketChangePercent` | \|change\| ≥ 3% today |
| volume | Yahoo `regularMarketVolume / averageDailyVolume10Day` | ≥ 1.5× |
| options | this stock's own chain, this sweep vs the previous | ΔOI or Δoption-volume ≥ 10%, or ΔATM IV ≥ 3 pts |
| catalyst | the scan's events for this symbol within 24 h | FOUND with tier and source, or **UNEXPLAINED** |

Verdicts, never merged: **MOMENT** (all three HIT) · **WATCH** (price and volume
HIT, options did not confirm) · **WATCH_UNCONFIRMED** (price and volume HIT,
options could not be evaluated) · **UNEVALUABLE** (price or volume missing) ·
**NONE**.

When no filing, regulator item, deal or headline exists for the symbol in the
window, the catalyst line says **UNEXPLAINED** in those words. The detector
does not invent a reason, and it does not promote a media headline to a
filing: the line carries the event's own tier.

Every threshold is a judgement and is written on the record. **No
false-positive rate has been measured for any of them.** That is what the
moments ledger exists to produce, once it has days in it.

## 5. In the F&O monitor

- `GET /api/stock-options/status` — sweep progress, records held, write errors.
- `GET /api/stock-options/symbol?s=RELIANCE` — the full record with every
  `{ v, src }` and every strike.
- `GET /api/stock-moments` — every symbol's assessment, MOMENT first, each with
  its lines.
- The monitor page shows the current moments (compact) beside the alerts.

## 6. What was measured, and what was not

- [VERIFIED] the record and moment rules on injected chains (33 assertions).
- [MEASURED] the sweep on live symbols, 2026-09-15 12:10 IST: **20 symbols in
  2,335 ms (117 ms/symbol), 0 failures, 40 broker calls, 0 records with a null
  ATM IV.** Sample: 360ONE spot 1052.10, 21 strikes, PCR(OI) 0.63, ATM 1060,
  ATM IV 31.31, max pain 1140 (+8.35%), day CE OI change +132,500.
- [MEASURED] a full record was ~7 KB on disk; at 210 symbols and 15-minute
  sweeps that is ~37 MB a day. Strikes are now written as fixed-column arrays
  (`strikeCols`), which cuts it to roughly a quarter. Retention is still a
  decision, not a loop.
- [UNKNOWN] rate limits, IV coverage across all 210, and how often an F&O
  stock's moment is explained by a filing rather than by media. Each is a
  count the ledger will produce.

## 7. What this does not claim

It does not say a moment is tradable. It says three things moved together and
names what the system knows about why. Whether moments precede anything is a
question for the outcome ledger, after enough days, under the same
calibration rules as `fo-calibration.js`.
