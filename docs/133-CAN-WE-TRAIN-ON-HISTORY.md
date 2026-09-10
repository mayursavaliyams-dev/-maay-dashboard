# 133 — Can we train this on history? What the data actually allows

Researched 2026-09-11. Measured against `bt-data/bhav` (2,959 files, 862 MB),
`data/opt-candles` (39 days, 163 MB), `bt-bhav-history.js`, `buylow-engine.js`,
`fo-calibration.js`.

Grades: **[MEASURED]** this run counted it · **[VERIFIED]** observed directly ·
**[UNKNOWN]** not established. Never merged.

---

## 0. THE THREE QUESTIONS

> *Start the training. If it day-trades daily and then buys orders, how would that
> be? If we train an LLM on everything, what possibility is there? And if you can
> get old data off the internet — 1,200 days, 1,200 expiries — is that possible?*

Short answers, each measured below:

1. **The daily history is already here** — 2,959 days, 12 years, free. More than
   the 1,200 asked for.
2. **The intraday history is not, and cannot be got free.** 39 days exist, at 61%
   median coverage. This is the binding constraint, and it is the one that decides
   the strategy.
3. **1,200 expiries do not exist.** 480 are on disk; weekly expiry only began in
   2019. The number cannot be reached by better fetching.
4. **An LLM cannot be trained on this to predict prices**, and the ledger that
   would prove or disprove any forecasting claim has **zero rows in it**.

---

## 1. WHAT IS ALREADY ON DISK [MEASURED]

| | |
|---|---|
| daily F&O bhavcopy files | **2,959** |
| span | 2014-09-01 → 2026-09-01 |
| size | 862 MB |
| distinct NIFTY option expiries | **480** |
| NIFTY option rows, 2022+ alone | 1,981,657 |
| intraday minute candles | **39 days**, 2026-07-06 → 2026-09-10 |

The fetcher is `bt-bhav-history.js`, pulling from `nsearchives.nseindia.com`. It
is free, it works, and it has already run. **Nothing needs to be bought to get
the daily history — it is downloaded.**

### The 1,200 expiries asked for do not exist

| era | expiries per year |
|---|---|
| 2014-2018 | 18 – 27 |
| 2019 onward | 68 – 83 |

Weekly NIFTY expiry started in **2019**. Before that there was one a month. So
twelve years of complete history yields **480**, not 1,200, and no amount of
fetching changes that — the contracts were never listed. A claim of 1,200 could
only be met by counting BANKNIFTY, FINNIFTY, MIDCPNIFTY and SENSEX together, and
those are different instruments with different behaviour, not more samples of the
same one.

### Most of the old archive is empty rows [MEASURED]

Fraction of NIFTY option rows that actually **traded** that day (volume > 0), and
the fraction that carry a real intraday range (high > low):

| year | traded | usable range |
|---|---|---|
| 2014 | 24.6% | 8.1% |
| 2017 | 24.2% | 8.2% |
| 2019 | 21.8% | 8.9% |
| 2021 | 39.5% | 26.8% |
| 2023 | 62.9% | 48.4% |
| 2025 | **72.9%** | **56.5%** |

**Twelve years of files is not twelve years of evidence.** Before 2020 roughly
three-quarters of listed contracts never traded on a given day, and their printed
open/high/low are `0` — which is a settlement artefact, not a price. Any study
that averages across the whole archive is mostly averaging rows where nothing
happened. The liquid era begins around 2022.

---

## 2. THE DECISIVE LIMIT: DAILY BARS CANNOT TEST THIS STRATEGY

The strategy asked for is: **buy near the low, trail the stop, book at 1.5.**
That is a statement about the *order of events inside a day*.

A bhavcopy row gives one open, high, low and close per contract per day. **It
says what the extremes were. It does not say which came first.** A day that fell
to the low at 09:30 and rose all afternoon, and a day that rose first and
collapsed into the close, produce the *identical* row.

This is the same problem `docs/130` measured on the live tracker's Low→High truth
flag, and the same class of defect as the look-ahead in `bt-lib.js:22`, where
`day.underlying` is the day's **close** and was being used as if known in advance.
(That trap is live in this data too: bhavcopy column 20 is the day's closing
underlying. Every measurement below picks strikes from the **previous** day's
close for exactly that reason.)

**So the 12-year archive cannot validate a buy-the-low rule.** It can bound it.

---

## 3. WHAT THE DAILY ARCHIVE *CAN* ANSWER: THE CEILING [MEASURED]

If you bought at the exact daily low — which nobody can — and sold at the exact
daily high, how much would there be to take? Near-ATM (within 200 points of the
**prior** close), 2022 onward, restricted to the premium band the engine itself
trades (`minPremium` 20, `maxPremium` 400):

**86,969 option-days.**

| | daily high ÷ low |
|---|---|
| p25 | 1.26x |
| **median** | **1.44x** |
| p75 | 1.77x |
| p90 | 2.37x |
| p99 | 4.90x |

| target | share of days that reached it |
|---|---|
| 1.15x | 91.6% |
| 1.3x | 68.9% |
| **1.5x** | **43.4%** |
| 2.0x | 16.8% |

**The 1.5x booking target is reachable on 43.4% of near-ATM option-days — as an
absolute ceiling, with perfect foresight of the low.** That is the honest reading:
not an edge, a budget. Everything real comes out of it — you cannot buy at the
low, the trail gives back part of the move, and costs are subtracted last.

For context on how much of a ceiling gets kept: `docs/123` measured this rule on
38 days of real intraday data, 5,681 trades, and found five of six variants gross
profitable and **all six net negative at −₹36.4 per trade.** The ceiling is
generous. The floor, once costs are paid, was below zero.

**A note on the unfiltered number.** Without the premium band, the p99 ratio is
**675x**. That is real arithmetic on real rows — an expiry option whose low was
₹0.05 — and it is worthless, because nobody buys a lot at ₹0.05 and gets filled.
Reporting it as opportunity would be the same error as counting untraded rows as
history.

---

## 4. THE INTRADAY DATA IS THE BINDING CONSTRAINT

To test the entry rule you need the path inside the day, per strike. What exists:

| | |
|---|---|
| days of minute candles | **39** |
| span | 2026-07-06 → 2026-09-10 |
| **median coverage** | **230 of 375 market minutes — 61%** |
| days at 90%+ | 13 |
| days under 50% | 11 |
| worst day | 17 minutes |

**[VERIFIED]** The repository already reached this conclusion once and wrote it
down. `data/hist-options/README.txt` says, in the owner's own tree:

```
TRACK B — Options intraday 1-min CSV (drop purchased files here)
```

**Purchased.** NSE does not publish historical intraday option data, and the
brokers' historical APIs reach back weeks, not years, for individual option
contracts. This is not a fetcher that needs writing. It is a vendor invoice.

And the 39 days that do exist are **not clean**: at 61% median coverage, a "low"
in that file may simply be the lowest of the minutes that were captured. That is
the same sampling defect as `docs/130`, one level up.

### The one thing worth building before buying anything

The capture already runs. **Forty more sessions at 90%+ coverage costs nothing but
time**, and would give the first honestly measurable sample of this rule on data
that was not sampled through a hole. Buying history is the alternative, not the
prerequisite — and buying it does not fix the 61% in what we own.

---

## 5. THE LLM QUESTION, ANSWERED PLAINLY

**An LLM cannot be trained to predict option prices from this, and that is not a
funding problem.**

Three separate reasons, in order of how badly each one bites:

**It is the wrong instrument.** A language model predicts the next token. Price
forecasting from numeric series is a regression problem, and the tools for it —
gradient boosting, state-space models, plain logistic regression on engineered
features — are both stronger and testable. Nothing in the 2,959 files is text.

**There is no training signal in it anyway.** Section 2 is the point: the daily
rows do not contain the ordering that the rule turns on. A model trained on rows
that cannot distinguish "fell then rose" from "rose then fell" will not learn to
distinguish them. More parameters do not add information that is absent from the
input.

**The sample is small, and its own tests already failed.** 480 expiries, of which
maybe 300 are in the liquid era. `docs/104` put a *far* simpler claim — sell on
expiry day, t = 2.50 on 303 weekly expiries — through the Deflated Sharpe harness
and it **failed at 0.79 against a 0.95 bar**, because the test accounts for how
many variants were tried. A model with thousands of free parameters searching the
same 300 expiries would fail that bar by a wider margin, not a narrower one.

### What the model IS good for here, and what would have to be true first

Reading unstructured text — filings, orders, news — and turning it into a
*falsifiable* statement: scenario, likelihood, and what would invalidate it. That
is what `fo-agents.js` and `fo-calibration.js` were built to do, and the
architecture is right: the model proposes, `clampStance()` disposes, and the
forecast is written to a ledger to be scored later.

**Two things must be fixed before any of it means anything.** [MEASURED]

- `ANTHROPIC_API_KEY` is **26 characters** and returns **HTTP 401**. Every agent
  currently reads `UNAVAILABLE`. This has been true since 2026-09-09.
- The calibration ledger has **no file on disk at all** —
  `data/fo-calibration.json` and `data/fo-forecasts.json` are both **ABSENT**.
  **Not one forecast has ever been recorded, so not one has ever been scored.**
  `MIN_RESOLVED` is 30; the honest report is `UNCALIBRATED`, and it will stay
  `UNCALIBRATED` until thirty forecasts have been made *and resolved*.

Until a scored ledger exists, any claim about what the model adds is
**[UNKNOWN]** — including a claim that it adds nothing.

---

## 6. WHAT I RECOMMEND, AND WHAT IT COSTS

In order. Each step's result decides whether the next one is worth doing.

**1 — Fix the wiring that is already broken (minutes).** `BUYLOW_ENGINE_ENABLED`
is `true` in `data/config-overrides.json` and is **never read at boot**; the
engine constructs with `{}` and defaults to `false`. The toggle shows on, the
engine is off, and both ledger files have never been created. Whatever is decided
about the strategy, the switch should mean what it says.

**2 — Run the capture to 40 clean sessions (weeks, free).** 90%+ coverage,
measured per day, not assumed. This is the only route to an honest intraday
sample, and it is already built.

**3 — Re-run the buy-low measurement on that sample (hours, free).** `docs/123`
said −₹36.4 per trade on data that was 61% complete. The number deserves a second
reading on data that is not.

**4 — Only then consider buying intraday history (₹, unknown amount).** If step 3
is still negative on clean data, the vendor invoice buys a more precise negative.
If it turns positive, purchased history is how you find out whether that survives
a regime it was not fitted to.

**5 — The model track is independent of all four.** Replace the key, let the
agents write forecasts, and revisit at 30 resolved rows. That is the cheapest
honest experiment in this document and it has not been started.

---

## 7. WHAT THIS DOCUMENT DOES NOT ESTABLISH

- **[UNKNOWN] Whether the buy-low rule is profitable on clean intraday data.** The
  only measurement, `docs/123`, ran on a 61%-covered sample and said no.
- **[UNKNOWN] Whether the 43.4% ceiling is achievable to any degree.** It is an
  upper bound computed with perfect foresight. The gap between it and reality is
  precisely what step 3 measures.
- **[UNKNOWN] What intraday option history costs**, or which vendors carry NIFTY
  per-strike minute data back twelve years. Not priced here.
- **Nothing about SENSEX or BANKNIFTY.** Every number above is NIFTY. The archive
  holds the others; they were not measured, and assuming they behave the same is
  the error `project_instrument_registry` already records once.
