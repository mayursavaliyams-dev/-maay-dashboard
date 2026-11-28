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


## 8 November 2026: expiry-source correction (Step 14)

The current Dhan stock adapter supplies the selected expiry as `chain.expiry`.
The record now labels that field `dhan-chain.expiry`, instead of incorrectly
attributing it to Upstox. This does not claim the expiry was nearest, came from
one particular master/API, or has been independently verified: the Dhan adapter
can also be called with an explicit expiry. Explicit Upstox and legacy omitted
source responses retain their existing label; an unrecognized explicit source
uses `chain.expiry (source unverified)`.

This is a source-label-only correction. All expiry values, numerical indicators,
Greeks, quotes, archive columns, dates and sweep behavior are unchanged. Existing
historical rows retain their original labels; no rewrite or recovery was run.
A read-only audit found 13,133 Nov 2-6 rows with a Dhan spot label and the incorrect
Upstox expiry label, covering 208 observed symbols per day. This is not complete
F&O coverage or an independent verification of those contract dates.

Stock Greek coverage remains partial: buildRecord keeps IV/delta but drops the
adapter's gamma/theta/vega; the compact archive stores IV only; the stock-chain
table exposes IV, not full Greeks. The payoff engine is a separate modeled
calculation. No complete Greek-output correction is claimed by this label fix.
See BOT-STEP14-STOCK-SOURCE-2026-11-08.txt for tests and activation status.


## 8 November 2026: preserve broker Greeks through the stock detail API (Step 15)

This supersedes Step 14's preservation gaps in the record/archive/detail API,
not its statement that the stock screen and payoff model are separate.

Both CE/PE records now preserve finite delta, gamma, theta and vega from the
stock adapter. No Black-Scholes fallback, rescaling, lot multiplication or
historical reconstruction is performed. Signed values and real zero survive;
missing/nonfinite/blank/boolean/array values and explicitly modeled/unresolved
inputs are not promoted into broker Greeks. IV and non-Greek calculations are
unchanged. The pure helper is stock-option-greeks.js.

The compact archive appends ceDelta/ceGamma/ceTheta/ceVega and the four matching
PE columns after the original 19. Every new row keeps strikeCols. Restoration
uses named columns; older rows without those columns get null. Unnamed rows
use the frozen legacy layout, so unexplained trailing data is not promoted.
No old archive is rewritten, and no historical Greek is inferred from IV.

stock-option-table.chainOf exposes these four values per side and greekSources,
plus shared greeksEvidence. A broker marker means supplied by the identified
broker adapter, not directly measured by the exchange. Unknown or contradictory
provenance stays unverified. Bot-modeled payoff Greeks remain separate.

Timestamps have different meanings:
- recordAt preserves the sweep request-start clock already used by record.at.
- receivedAt is local successful adapter response processing. Cached Upstox
  responses retain their original completion time; a new read does not freshen it.
- providerAt is null because neither documented response supplies a Greek
  observation timestamp. Receipt time does not establish quote freshness.
- Older missing provenance has unknown provider/receipt and no inferred timing basis.

Units are provider-native and not normalized. Official Dhan documentation defines
delta per INR 1 underlying move and vega per 1% IV move, but does not establish
a complete theta-time/gamma-scaling contract. Upstox documents generic Greek
definitions without full normalization guarantees. Do not divide theta by 365,
vega by 100, or equate provider scales on this evidence. The API explicitly keeps
unitsVerified:false and providerAt:null.
Sources checked 8 November 2026:
- https://dhanhq.co/docs/v2/option-chain/
- https://upstox.com/developer/api-documentation/get-pc-option-chain/

This step changes the preservation/detail API path only. public/option-chains.html
and payoff-engine.js are unchanged. No live feed completeness or per-contract
freshness is established by fixture tests. Backend source is pending explicit
restart approval; see BOT-STEP15-STOCK-GREEKS-2026-11-08.txt for verification.


## 2026-11-08 Step16: stock detail Greek display

The Option Chains stock detail drawer now contains a separate CALL/PUT Delta, Gamma, Theta and Vega table. It reads the Step15 stock detail fields only; it neither fetches a second provider feed nor calculates modeled replacements. The original price/OI/IV table is unchanged. English and Gujarati labels explain missing/unrecorded data, unverified sources, provider-native unnormalized units, local receipt time and unavailable provider Greek observation time. No lot conversion is applied. Small nonzero values are not rounded to zero; the exact supplied number is available in the cell title. Unknown-source numbers carry a visible question mark; explicit modeled/unresolved markers suppress the value. Broker attribution requires consistent version1 provenance, recognized provider and the per-field broker marker.

A response-request identity also prevents a delayed previous stock request from appending data below the currently selected stock's heading, or after Close/Escape. The asynchronous history renderer and chart lifecycle are otherwise unchanged. The new table has a labelled, keyboard-focusable horizontal region on narrow screens.

Compatibility: static page/helper changes can be served on the next page load without a process restart. Older running backends/archives without Greek fields display unavailable and do not invent zeros, providers or times. Step15 backend source still requires separately approved activation; no restart is included here. Synthetic isolated browser checks do not establish live provider coverage, freshness, quote identity or normalized Greek units. Full-shell checks remain subject to existing unrelated navigation test debt. See docs/BOT-STEP16-STOCK-GREEK-UI-2026-11-08.txt for verification and exact scope.
