# 185 — Option at low (today, and since listing), as a panel on the EMA scanner

> **Read this first — the request was clarified the same day.** The owner then wrote:
> *"ALL TIME LOW MINS TODAY LOW NI NAZIK PRICE HOY TYARE E PANAL ADD KARVANU CHE"* — by
> "all time low" they meant **an option whose price is near TODAY's low**. That is what the
> repo already computes for INDEX options as `/api/opt-at-low` (shown on `capture.html`);
> what was missing was the same thing for **stock** options. So the panel now opens on
> **Near TODAY's low** (§0 below), and the lifetime low described in §1–§8 is its second mode.

## 0. Near TODAY's low — the default view

Same definitions as `/api/opt-at-low`, so the words mean one thing on every page:

| | |
|---|---|
| position | `(LTP − today's low) ÷ (today's high − today's low) × 100`, clamped 0–100 — **0 = at the low** |
| above low | `(LTP − low) ÷ low × 100` |
| day range | `(high − low) ÷ low × 100` |
| at low now | `LTP ≤ today's low` |
| near low | bottom **12%** of the range **and** within **8%** of the low — the index page's own buy-start gate (`_buyStartForLowLeg`); 5/3 and 25/15 offered too |
| excluded | never traded today (volume 0), no range (high ≤ low), under the price floor, thinner range than asked |

**One deliberate difference:** the index default price floor is ₹10; here it is **₹2**. Stock
option premiums are small — INOXWIND's ATM traded at ₹2.60 — and at ₹1 a single 0.05 tick
is already 5%, so "% above low" would be measuring the tick, not the move. ₹1/₹5/₹10 are
selectable.

**Low seen at** — a quote carries the low but not its time, so each 15-second poll compares
the low with the previous one and stamps a lower one with the poll's time. It is honest to
one poll, and only from when the server started watching; a low made earlier shows "—",
never a time nobody observed.

This view needs **no history**: it is one quote request for every contract at once, so it
answers the moment the server is up, while the lifetime history is still filling.

### Measured, 2026-10-06 12:22 IST, real quotes

| | |
|---|---|
| contracts (ATM CE + PE, 210 stocks + 5 indices) | 430, **all quoted in one request** |
| traded today and ≥ ₹2 | 410 |
| **at today's low right now** | **21** — e.g. AMBUJACEM 365 PE, APLAPOLLO 2140 PE, COALINDIA 415 CE, HDFCBANK 710 PE |
| near the low (index rule) | 92 |
| no trade today | 9 |

AMBUJACEM 365 PE is "at its low" on a day range of 0.5% — one tick. That is exactly why the
"day range ≥ 5 / 10 / 20%" filter exists: a leg that sat still is not at a low in any useful
sense. The default is "any range", matching the index endpoint.

Run in headless Chrome with that real payload: tab label `Option at low · stock + index (21)`,
cards 430 / 21 / 92 / 9, 92 rows under "Near low", both modes render, **no script error**.

`test/option-atl.test.js` grew to **26 assertions** (§6 covers this view: the index formulas,
at-low, the floor boundary, zero volume today, no range, the "seen at" stamp, and that the view
answers with no history loaded).

---

The rest of this document describes the second mode, the lowest price since listing.

Date: 2026-10-06 · Status: built, unit-tested, run against live data and a real browser; **the route needs a restart to serve** · Orders: none, anywhere.

Owner: *"ALL TIME LOW - STOCK OPTION PAN ADD KARO / PANAL ADD KARO"* — add the all-time low for
stock options too, as a panel. Shown on the `F&O EMA watch list` page.

## 1. What "all-time low" can honestly mean for an option

An option contract is born when the exchange lists it and dies at expiry: about three months
for a monthly stock option, sometimes days for a strike added because the stock moved. Its
all-time low is the **lowest price it ever traded at in that life**. Dhan serves a live
contract's daily bars from its listing day (docs/184 §4), so the whole life is one request.

Three rules, each one learned somewhere else in this repo first:

1. **Only days that traded count.** A daily bar with volume 0 is a settlement print. In
   docs/184 one contract had 34 such bars out of 56; in docs/182 the same prints inflated
   MIDCPNIFTY's backtest edge by 97%. When a settlement print sits below every real trade it
   is flagged (`settl. print skipped`) and never used.
2. **Today comes from the live quote.** History stops at yesterday, because during the
   session today's daily bar is partial. Today's low is the quote's own OHLC low, and only
   when today's volume is above zero.
3. **A contract with almost no life has no meaningful all-time low.** A strike listed
   yesterday is "at its all-time low" by definition. Fewer than 5 traded days is marked
   **THIN**; a contract that never traded is **NO_TRADE** with no low at all, never a
   settlement number.

## 2. Which contracts

Today's **ATM CE and ATM PE** for every underlying the EMA scanner reads (210 stocks + 5
indices = up to 430 contracts). They come from the scanner's own board, the same strike and
expiry as its "ATM strike" column, so two panels on one page cannot disagree about which
contract a row means. The board is read through the route in-process (the `_stFetch`
pattern), not by reaching into the scanner's internals.

## 3. What it costs

| | |
|---|---|
| history | one daily-chart request per contract per day, through the shared chart lane |
| cold fill | ~430 requests, one every ~1.5 s → about 11 minutes, in the background |
| after that | only contracts that are new today (the ATM strike moved) |
| live prices | one quote request per exchange segment, for all contracts at once, cached 15 s |
| cache | `data/option-atl/<securityId>.json`, gitignored, override `OPTION_ATL_DIR` |

## 4. Measured on live data, 2026-10-06 ~12:05

Ten real contracts from the live board, fetched by the module itself (14 seconds):

| contract | LTP | all-time low | made on | above low | traded / life days | |
|---|---|---|---|---|---|---|
| TATASTEEL 180 CE | 5.17 | 4.11 | 2026-10-06 | +25.8% | 38 / 42 | **new low today** |
| INOXWIND 70 CE | 2.60 | 1.56 | 2026-10-06 | +66.7% | 14 / 27 | **new low today** |
| HDFCBANK 710 CE | 17.20 | 14.20 | 2026-10-05 | +21.1% | 27 / 27 | |
| RELIANCE 1220 CE | 27.10 | 12.35 | 2026-10-01 | +119.4% | 16 / 37 | |
| NIFTY 22700 PE | 155.30 | 28.50 | 2026-09-23 | +444.9% | 17 / 17 | |
| RELIANCE 1220 PE | 26.55 | 3.70 | 2026-09-04 | +617.6% | 38 / 46 | |

`RELIANCE 1220 CE` traded on only 16 of the 37 days it existed — the rest were settlement
prints. The column is shown on purpose: it is how much evidence the word "all-time" stands on.

## 5. The panel

A fifth tab, **All-time low · options**, on `public/ema-scanner.html`:

- CE / PE / both; stocks / index; All · New low today · Near its low · Thin / no trade.
- "Near" threshold 5 / 10 / 25 / 50% above the low; sort by closest to low, furthest above
  (×), newest low, or A–Z. Rows with no number sort last under every numeric sort — never as
  if they were zero.
- Columns: ATM option (links to its own chart), expiry, LTP, today's low, all-time low, the
  day it was made, % above, × above, listed day, traded/life days, status.
- CSV download of the rows shown. Refreshes every 20 s while the tab is open.

**Checked in a real headless browser** against the running server, with the route answered by
a fixture: tab opens, cards count correctly, the LOADING row sorts last, the "New low today"
filter returns exactly the one new-low row, and the page raises **no script error**. (The two
404s on that load were `/api/option-atl` itself — not served until the restart — and
`favicon.ico`, which was missing before this work.)

## 6. What it does not say

An option loses value every day it is not in the money. Late in its life an out-of-the-money
option is **usually** near its all-time low — that is theta, not an opportunity. The panel
describes where the price is. It is not a buy signal, and the note under the table says so.

## 7. Tests

`test/option-atl.test.js` — **16 assertions**, fixtures only: the traded-only low, the
settlement print that would have been lower and is flagged instead, a partial today-dated
daily bar that is dropped, a new low made today, a zero-volume quote low that is ignored,
THIN / NO_TRADE / UNLISTED, the one-request-per-contract-per-day cache, and input hygiene.

Full suite: 220 of 241. None of the 21 failures comes from this work — checked one by one:
the data-path ratchet does not list `option-atl` (it takes an override), the new server.js
block adds no silent catch, and the rest are other sessions' (e.g. `testing-rule` on
`ema-scanner-live`).

## 8. Files

| | |
|---|---|
| `option-atl.js` | new — the module |
| `test/option-atl.test.js` | new |
| `server.js` | mounts it after the EMA scanner; `GET /api/option-atl` |
| `public/ema-scanner.html` | the new tab — note this page belongs to the EMA-scanner work, which is still untracked |
| `.gitignore` | `data/option-atl/` |

---

## 9. A fault in this module, found live on 2026-10-07 — and fixed

**What was seen.** At 20:43 the panel was serving 436 contracts, but the lifetime history had
loaded only **108 of 436**, and `status.failed` read **2,045**. Every failure was the same
contract: `HYUNDAI 1940 CE`, for which Dhan answers

    400 "System is unable to fetch data due to incorrect parameters or no data present"

for every range — to yesterday and to today. The contract has no daily bars at all.

**Two faults, both mine.**

1. *An answer treated as a failure.* The security id comes from the broker's own contract
   master, so the parameters are right; "no data present" means **no history**, which is a
   valid state (it reads NO_TRADE or THIN). It was thrown as an error instead.
2. *Head-of-line blocking.* The background loop always took the FIRST stale contract. A
   contract that always fails therefore stayed first forever: 2,045 requests in 51 minutes on
   one contract while 327 waited behind it — spending the shared chart-lane budget on nothing.
   After midnight every cached contract turns stale again, so unattended this would have spun
   into the next session on the same account the live feed uses.

**Fix.** "no data present" is cached as an empty history for the day. Any other failure backs
that contract off — 1, 5, 15, then 60 minutes — and the loop picks the first stale contract
that is **not** backing off (`_nextToFetch`). When nothing is fetchable the loop waits a
minute instead of 1.5 s. `status` shows `backingOff` and `noHistory`.

**Proved both ways.** `test/option-atl.test.js` §7 (7 assertions, 33 in all): run against the
code before the fix it fails with the production error word for word; against the fix, 33/33.

**Until the restart that loads the fix:** the running server still has the old loop. The empty
record the fixed code would write for `HYUNDAI 1940 CE` was written by hand
(`data/option-atl/100206.json`, with a note saying so); the loop moved on at once (failures
frozen at 2,132; history 109 → 152 in a minute), and a watcher writes the same record for any
further "no data present" contract it gets stuck on. That holds only until midnight — **the
restart must happen before the next open.**
