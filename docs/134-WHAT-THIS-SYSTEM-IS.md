# 134 — What this system is, measured

Taken 2026-09-11. Every number below was produced this session by running the
thing it describes. Nothing is recalled from an earlier document.

Grades: **[MEASURED]** counted this run · **[VERIFIED]** observed directly ·
**[UNKNOWN]** not established. Never merged.

---

## 0. IN ONE PARAGRAPH

ANTIGRAVITY PRO is a **paper-only** index-options platform: 177 JavaScript
modules, 56,271 lines, a 12,181-line server exposing 253 HTTP routes, 33 web
pages, 204 design documents, and 149 test suites that all pass. It carries 3.1 GB
of market data, including twelve years of daily NSE F&O history. It has eleven
trading engines, of which **four have ever opened a paper position**. Their
combined honest result is **−₹11,903**. It has never placed a real order.

The gap between what is built and what is measured is the single most important
fact about it, and everything below is that gap in detail.

---

## 1. THE SHAPE OF IT [MEASURED]

| | |
|---|---|
| JavaScript modules (root) | 177 |
| lines of JavaScript | 56,271 |
| `server.js` | 12,181 lines |
| HTTP routes | 253 |
| web pages | 33 |
| documents in `docs/` | 204 |
| test suites | **149 — all passing** |
| git commits | 256 |
| **uncommitted files** | **144** |
| `data/` | 2.2 GB |
| `bt-data/` | 900 MB |

**144 uncommitted files is not a detail.** Roughly a third of the work in this
tree has never been committed. A machine failure today loses it.

---

## 2. THE ENGINES, AND WHICH ONES HAVE EVER TRADED

Eleven engines are constructed at boot. Four have a ledger with rows in it.

`npm run audit:paper`, run just now: **[VERIFIED]**

| engine | trades | win% | net | PF | verdict |
|---|---|---|---|---|---|
| ai-agents | 137 | 40.1% | **withheld** | 4.39 | **UNTRUSTWORTHY** |
| strangle | 28 | 25% | −5,272 | 0.07 | MEASURED |
| trend-ride | 55 | 20% | −2,974 | 0.33 | MEASURED |
| gamma-blast | 10 | 30% | −3,657 | 0.36 | MEASURED |

**Three of four are trustworthy, and their combined total is −₹11,903.**

### The withheld number is the important one

A naive sum of `data/ai-agents-trades.json` gives **+₹390,353**. The auditor
refuses to report it, on four independent grounds:

- **38 of 128 rows share the same entry, strike, open-minutes and probability** —
  `100 | 24000 | 600 | 72` — **across 26 distinct days.** Four fields identical
  over weeks is one position reopened, not 38 trades. Those rows carry ₹415,508.
- entry price `100` occurs 38 times while 90 other prices occur exactly once. That
  is not a market distribution.
- 23 of 37 exits labelled `TARGET` booked at more than 1.5× the stated +40%
  target, median 2.79×, up to 6.92×. A row that says TARGET should book at target.
- 9 rows carry no usable P&L, entry or side.

This is the **fossil** — `docs/124`, `docs/127`. The profit is an artefact of the
test suite writing into the production ledger. **The single largest number this
system displays is not real**, and the only reason that is known is that something
was built to refuse it.

**Paper. No slippage, no queue, no partial fills. A paper profit is not an edge.**

---

## 3. WHAT IS SWITCHED ON, AND ONE THING THAT LIES

`data/config-overrides.json` holds twelve boolean switches. Eleven reach their
engine — most through the boot-apply block at server.js:12046, two
(`STRANGLE_FORCE_CONDOR`, `TREND_RIDE_ENABLED`) through the constructor, which
reads the same file as `_strangleCfg`.

**One does not. [VERIFIED]**

```
BUYLOW_ENGINE_ENABLED      true      NOT READ AT BOOT
```

server.js:4666 constructs it as `new BuyLowEngine({})` — empty config — so it
falls through to `process.env.BUYLOW_ENGINE_ENABLED`, which is **absent from
`.env`**, and defaults to `false`. It is named in neither the constructor route
nor the boot-apply route. Constructed exactly as the server does it:

```
enabled at boot : false
data/buylow-trades.json : DOES NOT EXIST
data/buylow-open.json   : DOES NOT EXIST
```

**The toggle reads ON. The engine is OFF. It has never opened a position.** It is
the only engine in the system with this defect.

---

## 4. THE DATA, AND WHAT IT IS WORTH

### Twelve years of daily history — real, free, already downloaded [MEASURED]

2,959 NSE F&O bhavcopy files, 2014-09-01 → 2026-09-01, 862 MB, **480 distinct
NIFTY option expiries**, 1.98 million option rows in the 2022+ era alone.

But **twelve years of files is not twelve years of evidence.** Share of NIFTY
option rows that actually traded:

| 2014 | 2019 | 2023 | 2025 |
|---|---|---|---|
| 24.6% | 21.8% | 62.9% | **72.9%** |

Before 2020 roughly three-quarters of listed contracts never traded on a given
day, and their printed open/high/low is `0` — a settlement artefact, not a price.
The usable era begins around 2022.

### Intraday history — the binding constraint [MEASURED]

39 days of minute candles, 2026-07-06 → 2026-09-10, 163 MB.

And the recorder's own log is worse than the candle files suggest. Across 25
recorded days, **3,475 capture slots attempted, 1,124 captured — 32.3%.**

| | |
|---|---|
| days at 90%+ | **1** (2026-08-14, 97.5%) |
| days at 0% | 2 |
| days under 10% | 6 |
| best recent day | 2026-09-10, 44.1% |

**This is the number that decides everything downstream.** A "low" measured
through a two-thirds-empty recorder is not the day's low, and every strategy here
is built on lows. It is also the same defect one level up from `docs/130`, where
28.4% of legs disagreed with the candles.

---

## 5. THE MODEL LAYER

Ten agents exist. Their gate logic, their clamp, and their forecast ledger are
built and tested.

**None of it is running. [MEASURED]**

- `ANTHROPIC_API_KEY` is **26 characters** and returns **HTTP 401**. Every agent
  reads `UNAVAILABLE`. True since 2026-09-09.
- `data/fo-calibration.json` and `data/fo-forecasts.json` are **both ABSENT.**
  **Not one forecast has ever been recorded, so not one has ever been scored.**
  `MIN_RESOLVED` is 30, so the honest report is `UNCALIBRATED` and will remain so.

Whether the model adds anything here is **[UNKNOWN]** — including whether it adds
nothing.

---

## 6. WHAT THIS SYSTEM IS ACTUALLY GOOD AT

Not trading. It has never made money and has never placed an order.

What it does, better than most of what it was modelled on, is **refuse to state
things it cannot support**:

- the paper auditor **withheld** a ₹390,353 profit rather than print it
- `docs/104` put its own headline result through a Deflated Sharpe test and
  published the **failure** — 0.79 against a 0.95 bar
- `bt-hl-audit` distinguishes a tracker that is *wrong* from one that is merely
  *finer-grained*, and never sums the second into the headline
- `hl-resolve` reports the tier of the **weaker** side of a high/low pair, so a
  confirmed high cannot launder an unconfirmed low
- 149 test suites, several of which are **ratchets** — counts that may only move
  one way, so a regression has to be argued rather than merged

That is the asset. The strategies are, so far, the liability.

---

## 7. THE FOUR THINGS THAT ARE TRUE AND UNCOMFORTABLE

1. **Every measured strategy loses money.** −₹11,903 across three honest ledgers.
   Buy-low measured at −₹36.4 a trade over 5,681 backtested trades (`docs/123`).
   NIFTY directional measured at PF 0.94 over 1,200 trades. The one positive
   result is the one the auditor refuses to report.
2. **The data that would settle it does not exist.** 32.3% capture, 39 days.
   Intraday option history must be purchased; the tree already says so, in
   `data/hist-options/README.txt`.
3. **The model layer has produced exactly zero scored forecasts** and cannot
   until a working key is installed.
4. **144 files are uncommitted.**

None of these needs a new module. Three of the four need an operator action that
takes minutes.

---

## 8. WHAT I WOULD DO NEXT, IN ORDER

1. **Commit the tree.** 144 files, one machine.
2. **Fix the buy-low switch** so it means what it displays. Minutes. Whether to
   then turn it *on* is a separate decision, and the measured evidence says no.
3. **Fix the capture to 90%+.** This is the only prerequisite that no purchase can
   replace, and at 32.3% nothing measured on top of it can be trusted.
4. **Replace the API key** and let the agents start writing forecasts. Revisit at
   30 resolved rows. Cheapest honest experiment available.
5. **Re-measure buy-low on clean data** once step 3 has produced 40 sessions.

Steps 1, 2 and 4 are operator actions. Step 3 runs itself. Step 5 is the only one
that produces a trading answer, and it is last on purpose.
