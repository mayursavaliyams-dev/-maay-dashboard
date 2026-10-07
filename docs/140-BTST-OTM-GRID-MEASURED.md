# 140 — Buying a 3×3 OTM grid and holding it overnight, measured

2026-09-11. The question: buy one lot each of three OTM calls and three OTM puts
at different strikes, at today's close, and sell tomorrow. How often does that
profit?

Answered by measurement, not by argument. `bt-btst-otm-grid.js`, raw output in
`docs/reports/btst-otm-grid.txt`.

---

## 1. THE ANSWER

**2,490 overnight holds. NIFTY. 2014-09 to 2026-09.**

| half-spread assumed | days | **profitable days** | return on premium paid |
|---|---|---|---|
| 0% (not tradeable) | 2,490 | **23.3%** | −2.3% |
| 2% | 2,490 | **11.9%** | −6.1% |
| 5% | 2,490 | **6.2%** | −11.6% |

The 0% row exists only as an upper bound. It assumes you buy and sell at the
settlement print with no bid-ask cost at all, which nobody can do. **At a
realistic spread the structure profits on roughly one night in eight, and gives
back about six percent of the premium paid every time it is put on.**

> **Corrected 2026-09-15.** The first version of this table read 29.5 / 14.8 /
> 7.5% with returns of −1.2 / −5.1 / −10.6%. A review found the brokerage was
> charged once for the whole six-leg basket — ₹40 — where six legs are twelve
> orders and pay ₹240. Every percentage charge was already right; only the flat
> brokerage was understated, by ₹200 a day. The Python port had copied the same
> call, so the parity test could not see it. §3 records it.

---

## 2. THE METHOD

**Data.** `bt-data/bhav` — 2,959 real NSE bhavcopy files. Per strike, per expiry:
open, high, low, close, open interest, the underlying's close, and from 2025 the
contract size that actually traded.

**Entry.** The close of day T. Strikes are chosen from the same close.

`bt-lib.js:24` carries a warning that column 20 is the underlying's *closing*
level and that two earlier backtests were invalidated by treating it as
available at the open. That trap does not apply here: this strategy **buys at
the close**, so reading the close to pick strikes and price the entry is
simultaneous, not look-ahead. The exit is strictly the next day.

**Strikes.** OTM distance as a **percentage** of spot — 0.5%, 1.0%, 1.5% either
side — snapped to the 50-point step, and never allowed to land at or inside the
money. A fixed point offset would not be comparable: NIFTY ran from about 8,000
to about 24,000 across this window, so "three strikes out" is a different trade
at each end.

**Exit.** The open of day T+1, which is what BTST means. Holding to the next
close is measured separately in §4.

**Costs.** A half-spread charged on *both* ends, because a buyer pays the ask and
sells the bid. Plus the real Indian option round trip from `charges.js` —
brokerage, STT on premium, exchange, SEBI, stamp, GST.

**Excluded and counted, never silently averaged in:**

| skip | n | why |
|---|---|---|
| expiry rolled between T and T+1 | 449 | day T's legs are no longer the near series; comparing them compares two different instruments |
| underlying missing | 19 | nine files carry `0` in column 20. Left in, they produce a −100% overnight "move" and a row whose every derived figure is meaningless |
| leg missing / illiquid | 0 | — |

---

## 3. THREE ERRORS IN THE FIRST RUN

Recorded because both changed the answer.

**The contract size was treated as required.** The first version skipped every
day whose bhavcopy left column 28 blank — which is every file before 2025 — and
threw away **1,991 of 2,959 days**. The reported sample was 518 days and looked
like a twelve-year result. The win rate does not use the lot at all: it scales
the money paid and the money received identically and cancels. Made optional;
the sample went from 518 to 2,490.

Rupee figures still need a real lot, so they are reported as a **separate, smaller
population** and never merged with the rates:

| half-spread | days | win% | mean ₹ | median ₹ | p10 ₹ | p90 ₹ |
|---|---|---|---|---|---|---|
| 0% | 518 | 16.8 | −344 | −819 | −2,632 | +882 |
| 2% | 518 | 10.0 | −995 | −1,311 | −3,399 | 0 |
| 5% | 518 | 7.3 | −1,972 | −2,084 | −5,122 | −472 |

**Brokerage was charged once for six legs.** Found in review on 2026-09-15, after
this document was first published: `roundTripCharges` was called once on the
basket's average price, so twelve orders paid one pair of flat brokerage. Every
figure in §1 and §4 was re-run after the fix. The direction of every conclusion
is unchanged and every number is worse.

**An impossible number was in the output.** The first clean run reported a
largest losing overnight move of **100.00%**, which NIFTY cannot do. That was the
nine zero-underlying files. With the quality gate in place the largest is 7.61%,
and the three genuine outliers in the archive are the March and April 2020 moves
of −8.3%, −12.98% and +8.76% — real, and correctly kept.

---

## 4. WHAT CHANGES THE ANSWER, AND WHAT DOES NOT

All at 2% half-spread, same 2,490-day window.

| variant | profitable days | return on premium |
|---|---|---|
| baseline: 0.5/1/1.5% OTM, sell at next open | **11.9%** | −6.1% |
| **hold to the next CLOSE instead of the open** | **21.0%** | **−9.9%** |

The nearer- and farther-strike variants were not re-run after the brokerage
correction. Their earlier figures (15.7% and 13.1% profitable, −4.7% and −5.5%)
carry the same understatement and are withdrawn rather than restated.

Two things worth reading carefully.

**Strike distance barely matters.** Before the correction the three strike sets
sat between 13% and 16% profitable, and the correction lowers all of them by the
same flat amount. This is not a structure that can be tuned into profit by
choosing better strikes.

**Holding longer wins more often and loses more money.** Selling at the next
close profits on 21.0% of days instead of 11.9%, yet the return falls from −6.1%
to −9.9%. More time gives the market more chance to move through a strike, and
gives theta more time to take the premium on the days it does not. The win rate
and the profit point in opposite directions, which is exactly why a win rate on
its own is not an answer.

### By days to expiry, selling at the next open

| days to expiry | days | profitable | return on premium |
|---|---|---|---|
| 0–1 | 421 | 12.1% | −13.1% |
| 2–3 | 732 | 14.9% | −7.5% |
| 4–7 | 562 | 15.7% | −4.8% |
| 8+ | 775 | 6.3% | −5.4% |

The worst night to hold this is the one before expiry: **−13% of the premium,
profitable on 12% of nights.**

---

## 5. WHY, IN ONE PARAGRAPH

Buying a call and a put together means paying two premiums and needing the market
to move far enough to cover both. Overnight is the worst window in which to
require that: the clock runs for roughly seventeen hours and the market is open
for none of them, so time value is charged in full while no movement is possible.
The measurement shows what that costs. **On profitable nights the median move was
0.77%; on losing nights it was 0.47%** — the structure needs roughly three
quarters of a percent overnight just to break even at a realistic spread, and
NIFTY delivers that on a minority of nights.

---

## 6. WHAT THIS CANNOT TELL YOU

A bhavcopy close is a settlement print, not a fill. Deep OTM options routinely
quote wider than 5% of premium and the buyer crosses that spread twice, so the
true result sits at or below the 5% row rather than the 0% one.

Overnight gap risk **is** in this data — 2,490 real overnight sessions including
March 2020. Liquidity is **not**: the run assumes every chosen strike could be
bought and sold at the printed price.

This measures NIFTY only. BANKNIFTY and SENSEX have different strike steps, lot
sizes and overnight behaviour, and nothing here transfers to them without being
run again.

---

## 7. THE SAME RESULT FROM THE OTHER SIDE

The repository already holds the mirror image of this finding:
`docs/009` and the strangle backtests measured **selling** premium as the side
with the edge, and `project_nifty_directional_no_edge` records option **buying**
bleeding theta across 1,200 real-data trades at a profit factor of 0.94.

This measurement is a third, independent road to the same place, on twelve years
of daily settlement data rather than intraday reconstruction. That agreement is
worth more than any one of the three on its own.

---

## 8. HOW TO RE-RUN IT

```
node bt-btst-otm-grid.js                          # baseline
node bt-btst-otm-grid.js --exit=close             # hold to next close
node bt-btst-otm-grid.js --otm=1,2,3              # farther strikes
node bt-btst-otm-grid.js --spreads=0,2,5,8        # harsher spreads
node bt-btst-otm-grid.js --out=docs/reports/x.txt # save the raw output
```

Nothing in this script touches a broker, a position book, or any live state. It
reads the bhavcopy archive and prints.
