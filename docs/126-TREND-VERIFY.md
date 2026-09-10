# 126 — Trend Verify: the tab that asks whether the trend was ever right

Built 2026-09-09. `trend-verify.js`, `GET /api/trend-verify`, a seventh dashboard
tab, `test/trend-verify.test.js` (30 assertions). Suite **141/142** — the one
failure is the pre-existing capture ratchet (§7).

Grades: **[MEASURED]** counted from a file on disk · **[VERIFIED]** observed ·
**[UNKNOWN]**.

---

## 0. WHY THIS TAB IS ABOUT THE PAST

The request was a tab to *verify* market momentum and trend. Two deep searches
across the repository were run first, and they settled the shape of it before a
line was written.

**Every measurement of intraday directional / momentum trading in this
repository is negative.** Not one has shown positive expectancy on real data
that survives its own caveats. [MEASURED]

So a tab that displayed momentum readings without that record attached would be
advertising a signal the project has already tested and found wanting. The tab
asks the other question instead — *was it ever right?* — and puts what the
engines are saying now underneath the answer.

---

## 1. THE RECORD, COMPUTED FROM ARTEFACTS ON DISK

`/api/trend-verify` reads files. It hard-codes no figure, so nothing it prints
can drift from what the ledgers hold.

**Live paper forward test** — the two directional engines that are switched on:

| engine | trades | win | total | PF |
|---|---|---|---|---|
| `trend-ride` | 51 | 21.6% | **−₹2,683** | **0.35** |
| `gamma-blast` | 9 | *n<30* | −₹2,294 | 0.47 |

**Standing backtest** — multi-confirm intraday directional, real 1-minute index
bars, summarised from the trade arrays in `bt-data/result-intraday-*.json`:

| index | trades | win | net | PF |
|---|---|---|---|---|
| NIFTY | 1,200 | 32.3% | −703.1 pts | **0.94** |
| BANKNIFTY | 1,200 | 32.2% | −924.8 pts | **0.97** |
| SENSEX | 1,200 | 30.0% | −4,231.2 pts | **0.89** |

**Headline: 0 of 4 measured directional sets have a profit factor above 1.0** —
and the tab says, on its face, that 1.0 is break-even **before** brokerage,
spread and slippage. Those index-point figures carry no option premium, so no
theta and no spread: the live version is worse, not better.

---

## 2. THE 83% THAT IS FIVE OUT OF SIX

`/api/confirmed-signals` publishes a hit rate. On the live ledger today:
**[MEASURED]**

| | |
|---|---|
| stored | 43 |
| resolved | 41 |
| **of those, FLAT** — dropped from the denominator | **35** |
| left decided | **6** |
| correct | **5** |

The published figure is **83%**, and two of its per-instrument "100%" readings
are **1 of 1**. It has no minimum-sample gate, while `fo-calibration.js` uses 30
and `calibration.js` uses 200.

`trend-verify.js` uses 30 and returns `hitRate: null` below it. **The count is
still reported** — a count is a fact; a rate from six is not. The tab prints the
whole arithmetic and names the gap between what it will publish and what the
other route already does.

**A flat outcome is not a correct one.** The test asserts
`flat + decided === resolved`, which is the arithmetic the published rate skips.

---

## 3. THE FACTOR THE FUSION TRUSTS MOST IS THE ONE IT IS WORST AT

From `data/confluence-weights.json`, reading the weights and the scores together
— they live in the same file and were never compared: **[MEASURED]**

| index | trend right / seen | accuracy | trend weight | highest-weighted factor |
|---|---|---|---|---|
| NIFTY | 9 / 23 | **39.1%** | 16.98 | **trend** |
| SENSEX | 7 / 19 | **36.8%** | 17.72 | **trend** |
| BANKNIFTY | 0 / 0 | never scored | 17.28 | **trend** |

**Trend carries the largest weight on all three instruments**, and where it has
been scored it is right rather less than half the time.

---

## 4. THE MISTAKE THIS TAB NEARLY SHIPPED

The first draft put `/api/signal-health` in the hero: status DEGRADED, **69.8%
win rate**, expectancy **−₹145.06**, drift 85.7% → 54.5%, Brier 0.2163.

Every one of those figures is real. **All 43 of the outcomes behind them are
`IRON_CONDOR`** — a *selling* structure. They say nothing about direction.

A 69.8% win rate is the most flattering number in this system, and putting it at
the top of a page about momentum would have been the most convincing wrong thing
on the screen. The hero reads the directional ledgers instead, and
`test/trend-verify.test.js` §7 asserts the tab never fetches that route — while
keeping the comment that records why, because the reason is the part worth
keeping.

---

## 5. FOUR STATES WHERE THERE WAS ONE WORD

`/api/multiconfirm/:inst` answered `"warming up (need ~52 ticks)"` for three
different situations. Measured at **18:08 IST, two and a half hours after the
close**, both instruments read *warming up* when the truthful answer was *the
market is shut*. A reader waiting for it to warm up would have waited until
tomorrow.

It now returns a named `state` and a count:

| state | meaning |
|---|---|
| `MARKET_CLOSED` / `MARKET_CLOSED_WEEKEND` | the series will not grow again until the next session |
| `NO_TICKS` | **the series is filled from inside a request handler**, so it only grows while a page is polling — an unattended server collects nothing |
| `WARMING_UP` | genuinely warming: *n* of 52 |

That third state is the one nobody would guess, and it is why the panel can read
*warming up* all day on a server with no browser open.

---

## 6. WHAT THE TAB SHOWS NOW, AND WHAT IT SAYS ABOUT IT

The live vote grid (pattern · OI · early · ORB per index, with the agree count)
sits **under** the record, with one sentence attached:

> **Agreement is not accuracy.** Four engines agreeing means they read the same
> tape the same way, which is what correlated indicators do.

Measured: the tab holds **1.00 screens**, page scroll 0/0, nothing clipped
without a scrollbar. **[VERIFIED]**

---

## 7. WHAT IS STILL NOT TRUE

- **No edge is claimed in either direction.** These are paper fills and
  backtests. A paper loss is real evidence of a problem; a paper profit is not
  evidence of an edge. The caveat is in the payload and on the page.
- **Several indicators are not what their names say**, and this tab does not fix
  that: the repo's `ADX` is a single DX with no smoothing and no high/low, its
  `Supertrend` is a static ATR band around EMA21 with no flip state, its `ATR` is
  mean |Δclose|, its stochastic takes high/low from the *close* window, and
  `market-indicators.vwap` is an SMA because index volume is hard-coded 0. Those
  are recorded here so the next reader does not have to re-discover them.
- **`data/confirmed-signals.json` spans about two sessions.** Even the 6 decided
  calls are from a two-day window.
- **`capture-coverage.test.js` fails**, and it should: *"mean 118 minutes missed
  at the open, ceiling 117."* That measures the 08:50 scheduled task being
  `LogonType: Interactive`, not this code. **The ceiling was not raised.**
- **The running server predates `/api/trend-verify`.** Until it restarts the tab
  shows its own "route did not answer" state, which is correct behaviour and is
  all anyone will see.
