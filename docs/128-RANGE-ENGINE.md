# 128 — The Range Intelligence Engine: 100 modules, declared, built in the spec's own order

Started 2026-09-09. `range-bars.js`, `range-modules.js`, `range-detect.js`,
`test/range-engine.test.js` (37 assertions), two routes. Suite **142/144** — the
two failures are the pre-existing capture ratchet and the concurrent route probe,
both unrelated.

Grades: **[MEASURED]** counted from live vendor data · **[VERIFIED]** observed.

---

## 0. THE SPEC ARGUES WITH ITSELF, AND RESOLVES IT

The request is for 100 modules. Its own closing rule says:

> *"Do not use indicator quantity as a substitute for quality. The model must
> avoid overfitting. If an indicator does not materially improve out-of-sample
> performance, remove it."*

And it settles the tension itself:

> **DATA QUALITY > RANGE ACCURACY > OUT-OF-SAMPLE VALIDATION > FALSE SIGNAL
> REDUCTION > RISK MANAGEMENT > TRADE OPPORTUNITY**

This repository has already paid for ignoring that order. `docs/009`:

> *"First-100 trades: +312 pts, PF 1.31. At 1,200: **PF 0.94**. The early result
> was noise, and **nine knobs** are what let noise look like signal."*

**Nine knobs overfit a 1,200-trade sample. A hundred is not nine.** So all 100 are
declared and none is quietly dropped — but they are built in the spec's order, and
each carries the data it needs.

---

## 1. THERE WAS NO EXISTING SYSTEM

The request says *"add to the existing Indian Stock Historical Range Deep Research
system"*. Searched: **it does not exist.** [VERIFIED]

| candidate | what it actually is |
|---|---|
| `buylow-engine.js` | buys an **index option** at an intraday premium low. No OHLC, no zones, no stocks |
| `smart-money.js` | the only structural-range code — swings, BOS/CHOCH, order blocks — and its route is hard-restricted to `nifty|sensex` |
| `candlestick-patterns.orbSignal` | a session opening range on **index** 1-minute candles |
| `stock-technicals.range` | 52-week high/low and a linear position between them. A **scalar**, not a zone |
| `screener-fields` "Range position" | that scalar, exposed as a filter |

Repo-wide there are **no** matches for *swing high*, *pivot high/low*, *demand
zone*, *supply zone*, *donchian*, *range-bound*. This is greenfield.

---

## 2. WHAT THE DATA ACTUALLY ALLOWS — MEASURED, NOT ASSUMED

Until today this repository had used exactly **one** of `yahoo-finance2`'s
thirteen intervals: `'1d'`. Measured on RELIANCE.NS: **[MEASURED]**

| interval | usable window | bars |
|---|---|---|
| 5m | 59 days | 3,165 |
| 15m | 59 days | 1,071 |
| 30m | 59 days | 555 |
| 1h | 700 days | 3,292 |
| 1d | 10 years | **2,473** |
| 1wk | 10 years | 523 |
| 1mo | 10 years | 121 |

**All seven timeframes of module 1 are reachable.** Asking for a *wider* window
does not return a shorter series — the vendor refuses the whole request — which is
why `range-bars.js` enforces the caps rather than hoping.

### Where the data runs out

| module | needs | why it cannot be built |
|---|---|---|
| 31, 32 Delivery analysis | delivery % | published in the **cash-segment** bhavcopy; this repo fetches the **F&O** bhavcopy only, and the price vendor does not carry it |
| 33 Institutional proxy | delivery + deals | every input is absent; building it from volume alone would be a volume module wearing an institutional name |
| 34 Block deals | block deals | no feed, no file, no route. The only occurrence of "block deal" in the repo is a news keyword |
| 35 Bulk deals | bulk deals | same |
| 36 FII/DII | fii-dii | `data/fii-dii.json` is literally `[]`, ingest is a manual POST, and the shape is **market-wide**, never per stock |

**These six are `NO_DATA` permanently, not a backlog.** `assertNoFabrication()`
refuses any result that reports a value for one of them.

Seven more are `PARTIAL` (25–30, 98): value area, POC and anchored VWAP need
volume at price, which exists for **59 days only** — so they can be computed for a
recent range and **not** for a multi-year one, and the two must never be mixed.

---

## 3. THE FLOOR: DATA QUALITY

`range-bars.js` will not hand out a series it cannot vouch for. Four separate
failures, reported separately because each has a different fix:

- **too few bars** — a floor per timeframe (120 daily, 52 weekly, 24 monthly).
  Below it, `sufficient: false`, and the detector is **not run at all**.
- **a corporate action** — any 25%+ one-bar move is flagged. *A range drawn across
  an unadjusted split is not a range.* On RELIANCE monthly this correctly fires on
  the 2017 bonus.
- **calendar gaps** — a fortnight missing from a daily series is not "fewer bars";
  a range built over the hole counts touches that never happened.
- **impossible OHLC** — high below low makes the series `UNUSABLE`, which is a
  different state from thin.

A bar missing a price is **dropped, never patched** with the previous close: that
would invent a doji the market did not print.

---

## 4. THE RANGE ITSELF, AND WHY NOT A HIGH/LOW

`stock-technicals` already gives the 52-week high and low. That cannot say where
price **congregated** — a 52-week high can be one spike nobody traded at.

So boundaries come from a **distribution**, not from extremes:

1. a histogram of closes, bins scaled as `√n` so 120 bars and 2,000 bars get the
   same bars-per-bin
2. grow outward from the busiest bin until the band holds 70% of closes — the
   value-area construction, and honest about being one
3. each edge is then the **25th/75th percentile of the prices that actually
   touched it**, and the spread of those touches becomes the confidence interval

**Module 17 had to come first, because module 19 depends on it.** An edge eleven
bars agreed on to within 0.2% is a different object from one they agreed on to
within 4% — hard versus soft — and a single price hides that.

A touch is measured in **ATR**, not percent, so a ₹90 stock and a ₹9,000 stock
face the same test. An edge with fewer than **5** touches scores `null` — never a
weak number.

### Measured on two real stocks

```
RELIANCE · daily · 250 bars
  band 1255.18 — 1450.60   support 100   resistance 25   HARD
  touches: low 6 (rej 3, broke 0) · high 9 (rej 6, broke 68)
  CAVEAT: 68 of 250 closes are outside the band — this may be a trend
          being described as a range

INFY · daily · 250 bars
  support null   (1 touch, below the minimum of 5)
  CAVEAT: an edge with fewer than 5 touches is not scored, and is
          reported null rather than as a weak score
```

**That is the module working.** RELIANCE's upper edge was touched 9 times and
*broken 68* — not a boundary, a level price left behind — and it scored 25. INFY's
lower edge has one touch and scores nothing at all.

> **A range engine that cannot say *"this is not a range"* is a trend follower
> with a confusing name.**

---

## 5. WHAT IS BUILT, AND WHAT IS NEXT

| tier | modules | built |
|---|---|---|
| DATA QUALITY | 1 | the floor, in `range-bars.js` |
| RANGE ACCURACY | 46 | **1, 5–13, 17–24, 26, 77, 79** in `range-detect.js` |
| OUT-OF-SAMPLE VALIDATION | 15 | — |
| FALSE SIGNAL REDUCTION | 18 | — |
| RISK MANAGEMENT | 13 | — |
| TRADE OPPORTUNITY | 7 | — |

`GET /api/range/modules` lists all 100 with status and the next 20 in build order.
`GET /api/range/:symbol?tf=1d,1wk,1mo` returns bars, quality and the detected
range per timeframe — and **does not run the detector on a timeframe that failed
its quality gate**.

**Next, in the spec's order:** 14 (gap handling, the last DATA item), then 2, 3, 4
— daily/weekly confirmation, monthly structure, nested ranges — then the
validation tier, because modules 49, 55, 75, 76, 78 and 80 all state *rates* and
none of them may be printed before module 96's walk-forward split exists.

---

## 6. WHAT IS NOT TRUE YET

- **Nothing here predicts anything.** Every detection carries the sentence that it
  is where price traded, not where it will go. `range-detect.js` states no
  probability, no expectancy and no win rate — the test asserts the source
  contains none of those words outside comments.
- **The hierarchy thresholds are a naming convention**, labelled as such in the
  payload, not a measured boundary.
- **No backtest has been run.** Modules 96–99 are the point at which this becomes
  evidence rather than description, and until then the spec's own ranking says
  trade opportunity comes last for a reason.
- **The intraday tier is 59 days deep.** Any module that wants volume at price is
  bounded by that, and says so rather than substituting daily bars.

---

## 7. SECOND PASS — modules 14, 2, 3, 4 (2026-09-10)

**24 of 100 built.** The DATA QUALITY tier is now complete, which the spec's own
priority order required before anything else could be trusted.

### Module 14 — gap handling is a data problem, not a pattern

The obvious reading is a taxonomy: breakaway, exhaustion, runaway. That is an
interpretation and this tier is not the place for one.

The data problem is sharper: **a gap leaves a price band inside the range where
no trading happened.** A stock that closes at 100 and opens at 108 leaves 100–108
with no bars in it — and every acceptance and value-area module will count that
band as part of a range price was supposedly comfortable in.

So `gaps()` returns the **untraded bands** so they can be subtracted. Measured:
RELIANCE 14 gaps / 1 unfilled, TCS 17 / 1, over 400 daily bars at a 0.5-ATR floor.
An open away from the previous close is *not* a gap while the two bars still
overlap — there is no untraded band.

### Module 2 — overlap is two fractions, never one

A daily range wholly inside a wide weekly one is **100% of itself and 20% of the
other**. Reporting one "overlap %" merges containment with agreement, so both are
reported and the relationship is **named**: `AGREEING`, `NESTED`, `PARTIAL`,
`MARGINAL`, `DISJOINT`. Only `AGREEING` and `NESTED` confirm.

A missing timeframe returns `UNEVALUABLE` — not a disagreement, and the two must
not be scored the same.

### Module 3 — the lookback was a hidden knob, and it is gone

The same detector over the same monthly bars gives, purely from the window
chosen: **[MEASURED]**

| | 121 months | 60 | 36 |
|---|---|---|---|
| RELIANCE | 180.6% wide | 36.8% | 21.3% |
| ITC | 117.3% | 63.0% | 31.5% |
| HDFCBANK | 87.5% | 26.9% | 40.0% |

A hand-picked lookback picks the answer, and a reader shown *"zone 1155–1581"*
cannot tell whether it came from five years or ten. **The spec's closing rule is
about exactly this.**

So the window is **searched, not set**: the widest monthly span that still
organises into a band is the zone, and the span is reported with it.

### And width alone was not enough — the test caught it

A first version accepted any band under 60% wide. A 120-bar series rising 8 a bar,
cut to its last 36, gives a **27.2%-wide band with no trend caveat and exactly ONE
full traversal**. One traversal is what a trend does: low edge to high edge, once,
never returning.

**A range is where price comes back.** A zone now needs the band to be tight
enough, free of the trend caveat, *and* traversed at least **twice**. Measured
after: **[MEASURED]**

| | window | zone | width | traversals |
|---|---|---|---|---|
| RELIANCE | 60 months | 1155.67–1581.15 | 36.8% | **3** |
| HDFCBANK | 72 months | 672.13–860.35 | 28.0% | **2** |
| INFY | 72 months | 1245.50–1790.40 | 43.8% | **4** |
| ITC | — | **NOT_A_ZONE** | — | never came back twice |
| TCS | — | **NOT_A_ZONE** | — | — |

Three of five have a structural zone and two do not. **A module that always
refuses is as useless as one that always passes**, and this one discriminates.

The trend caveat is kept as an extra reject but is *not* relied on: on the same
synthetic it fired at 120, 72, 60 and 48 months and **not** at 96 or 36, which is
not a property to build on.

### Module 4 — nesting, and the case that is not a failure

Walks widest to narrowest and reports containment depth. An inner range **wider**
than its outer is reported as `inverted` rather than as a failed nesting: the two
were measured over spans that do not correspond, which is more useful than
`nested: false`.

---

## 8. ONE UNRELATED DEFECT, FIXED IN PASSING

`test/opt-at-low.test.js` went red. Not from this work: another session merged two
columns in `public/capture.html` and kept only the accuracy **reason** in a
tooltip — while `server.js:10805` still computed and sent `lowHighAccuracyPct`. **A
field shipped to the client that nothing rendered.**

The column merge is kept; the number is back beside the state, because `TRUE` and
`TRUE · 100%` answer different questions and only the second says what that row
put into the denominator.

**Suite: 144/145.** The remaining failure is `route-smoke`, which times out on 16
option routes when it probes them concurrently against the live server; probed
individually, `/api/options/chain` answers in 47ms.

`capture-coverage` now **passes** at mean 115 minutes missed against a ceiling of
117 — but the cause is unchanged: the 08:50 task is still `LogonType: Interactive`
and still returned `0x800710E0` today. The mean improved because the operator
logged in at 09:14, near the open. That is luck, not a fix.
