# 125 — Ten possible ways, ranked by what is already known

Compiled 2026-09-09 from the measurements in this repository. Every "what is
known" line below points at a file or a figure that exists.

Grades: **[MEASURED]** counted · **[VERIFIED]** observed · **[UNKNOWN]**.

---

## 0. WHERE THIS STARTS

**There is currently no measured edge in this repository.** Not "an uncertain
edge" — none that survives its own validation. [MEASURED]

`docs/042` already disposed of almost everything, before this session:

| artifact | claim | disposition |
|---|---|---|
| SHORT_STRANGLE (`bt-strategies`) | 88–89% win | **INVALIDATED** — look-ahead. Residual 59.4% / Sharpe 1.50 **fails deflation** |
| `bt-validate` strangle | 91.5%, DSR 0.9999 | **INVALIDATED** — now 51.2%, DSR 0.0008 |
| GAP_BUY | 2% win | **INVALIDATED** — and loses anyway |
| `bt-strangle-costs/-regime/-tailsafe/-trend` | variants | **INVALIDATED** — all read `day.underlying` |
| `bt-world-strategies` (VRP) | VRP thesis | **INVALIDATED as measured** |
| NIFTY multi-confirm directional | PF 1.31 | **HONESTLY INVALIDATED** — 1,200 trades, PF 0.94 |
| confluence-learner | AI weights | **INVALIDATED** — 33.8% correct |
| meta-label | AUC 0.685 | **INVALIDATED** — permutation p = 0.191 |

And it marked one row green:

> **Paper trading ledgers — REAL FORWARD EVIDENCE — VALID, the only
> uncontaminated evidence in the repository**

**That row is now wrong, and this session is why.** `docs/124`: the ai-agents
ledger carries 37 rows from a fossil position, worth +₹421,393 — the ledger's
entire reported profit. `docs/122`: of the four paper ledgers, one is
untrustworthy and the other three lose — **−₹10,117 over 87 trades** as of
2026-09-09 16:00 IST. These ledgers are LIVE, so the figure moves; `npm run
audit:paper` is the current answer and this document is a snapshot of it.

**So the correction that belongs in `docs/042` is: there is no uncontaminated
evidence class left.** What exists instead is two clean measurements, both built
this week, and both negative:

- `bt-condor-clean.js` — condor, no look-ahead: **−0.4 points per expiry**
- `bt-buylow-trail.js` — buy-low + trail, 4.29M candles: **−36.4 per trade**

That is the ground the ten ways stand on.

---

## THE TEN

Ranked by *what a day of work would settle*, not by appeal.

---

### 1 · Measure the short strangle without look-ahead — **the product's own thesis, never tested clean**

**Known:** every `bt-strangle-*` file still reads `day.underlying`, which is the
day's CLOSE (`bt-lib.js:22`). All four are marked VOID. `bt-condor-clean.js`
proved the fix — take the strike from the *prior* session — and is the only clean
backtest in the repository. **Nobody has applied that method to the plain
strangle.** [VERIFIED]

**The test:** one file, the `bt-condor-clean` pattern, on the bhavcopy archive.

**What would kill it:** it comes back negative, like the condor did. That is the
likely outcome and it is worth knowing for certain, because the whole product
rests on selling.

**Cost:** a day. **This is the highest-value item on the list** — it is the one
question whose answer changes what the bot is *for*.

---

### 2 · Measure the spread, and start archiving it

**Known:** `upstox-connector.js:352` reads `bid` and `ask` on every leg. The
archive stores `[ts, o, h, l, c]` and **drops them**. [VERIFIED]

So every cost figure in this repository — including the −36.4 that stopped the
buy-low engine — **excludes the largest cost a cheap option has.** No cost-net
claim here is trustworthy until this is measured.

**The test:** add bid/ask to the archived candle; after a week, re-run
`bt-buylow-trail` with a real spread.

**What it settles:** whether any of the *gross*-positive rules were ever close.
The buy-low gross edge is ₹21–25 a trade. If the ATM spread is ₹2 on a 65 lot,
that is ₹130 — five times the edge, and the question is closed permanently.

**Cost:** hours to archive; a week to accumulate.

---

### 3 · Re-price everything at zero brokerage

**Known:** brokerage is **₹40 of the ₹57** round trip. At ₹0 the buy-low rule
moves from −33.5 to **+14.7 a trade, PF 1.04, t\* 0.52.** [MEASURED, docs/123]

t\* 0.52 is not an edge. But brokerage is not a market fact — it is a vendor
choice, and it is the single largest term in every negative result here.

**The test:** `CHARGE_BROKERAGE_PER_ORDER=0` against every backtest, not just
buy-low. One environment variable, then re-read the whole shelf.

**What would kill it:** nothing flips. Then cost is not the binding constraint
and #7 is the only remaining lever.

**Cost:** an afternoon. **Highest ratio of information to work on this list.**

---

### 4 · Test whether VRP is real, directly

**Known:** the product thesis is *"selling is the edge because implied exceeds
realised."* `bt-world-strategies` tested it and is INVALIDATED by the same leak.
**The premise itself has never been measured cleanly in this repository.**

**The test:** implied vol at entry against realised vol to expiry, per expiry,
over the bhavcopy archive. No strategy, no costs — just: is implied above
realised, by how much, and how often?

**What it settles:** whether selling has a *reason*. If VRP is negative or
inconsistent in Indian index options over this window, then every selling
strategy is a bet on something that is not there, and #1 will find that the hard
way.

**Cost:** a day. Do it *before* #1 if you want the cheaper answer first.

---

### 5 · Look for a rule with a large per-trade edge, not a better filter

**Known:** buy-low's gross edge is **₹21–25 a trade** against **₹57** of cost.
Being more selective makes it **worse**: win rate rises 34.8% → 43.8% while gross
per trade falls +21.2 → **−80.3**. [MEASURED, docs/123]

So "tune it" and "be pickier" are both closed. What is open is a *different shape
of trade*: fewer, larger, held longer.

**The test:** on the same 4.29M-candle archive, sweep holding period and entry
type for gross edge per trade, ignoring costs entirely at first. Anything under
~₹150 gross is dead on arrival at ₹57 of cost plus spread.

**What would kill it:** nothing in the sweep clears ₹150 gross. Then intraday
option buying is finished here, on evidence, and can be retired rather than
re-attempted.

**Cost:** two days.

---

### 6 · Fix the capture gap — 35% of market minutes are missing

**Known:** across 13 trading sessions, **639 of 988 five-minute slots captured =
64.7%.** [MEASURED] Today capture began at 11:48; yesterday at 12:07. Cause:
`Antigravity-Bot-Auto-Start` is `LogonType: Interactive`, last result
`0x800710E0`. Capture starts when you log in.

**Why it is on this list:** every measurement above is built on this archive. A
rule tested on data that is missing the first three hours of half its sessions is
a rule tested on afternoons.

**The test:** re-register the task "run whether user is logged on or not", then
compare a month of full sessions against the holed ones.

**Cost:** minutes of work, a month of waiting. **Nothing else on this list gets
more trustworthy until this is done.**

---

### 7 · Archive per-minute OI, not just premium

**Known:** the archive stores premium OHLC only. The design's confirmation gate
wants **price-volume-OI**, and `fo-stockdata.js` can only ever return
`PRICE_VOLUME_ONLY` — never the design's full confirmation. [VERIFIED, docs/120]

**What it unlocks:** OI is the only input here that says what other participants
*did* rather than what price *was*. Every strategy above is a price rule; none of
them can currently be conditioned on positioning.

**Cost:** hours to archive, a month to accumulate.

---

### 8 · Trace why the fossil reappears, then re-derive calibration

**Known:** the fossil is quarantined but **[UNKNOWN] why it is re-created after
each close.** `_ist()` cannot return a constant `openMins: 600`, and the entry
path is gated on market hours and a live chain — so the row as written could not
have come from `_enter`. [docs/124]

**And it contaminated something else:** `calibration.js:23` records *"Measured on
data/ai-agents-trades.json, 120 closed outcomes"*. **The calibration gate has
been reading the fossil rows**, and `/api/readiness` publishes its verdict.

**The test:** trace the writer; then re-run calibration excluding the 37 rows and
compare.

**Cost:** half a day. Not an edge — but a gate that says "calibrated" on
fabricated outcomes is worse than one that says nothing.

---

### 9 · Get per-stock derivatives

**Known:** this repository has an **index option chain only**. Lane 9 returns
`UNEVALUABLE` for every single-stock catalyst, which is why every one of them
clamps to WAIT. `docs/117` called it the largest gap in the F&O build.

**What it unlocks:** the ten agents currently produce a stance nothing can
confirm. With per-stock OI and futures they could.

**What is honest about it:** this makes the *monitoring* work. It does not make
the *bot* trade — the bot trades index options, and a RELIANCE catalyst reaches
NIFTY only through a 9% weight, which `fo-stockdata.indexTransmission` already
computes and grades ESTIMATED.

**Cost:** a vendor decision, then days.

---

### 10 · Add NSE/BSE corporate announcements

**Known:** **6 of 10 lanes are blind**; coverage of the F&O universe is
**21.9%** (46 of 210 names). One source — exchange announcements — upgrades lanes
**1, 2 and 8 at once**, and it is item 1 in `docs/117` §6's build order because it
is the cheapest.

**What is honest about it:** it improves *discovery*, not *edge*. Ten agents
reading a better feed still produce `[OPINION]`, and 0 of 30 forecasts have been
scored.

**Cost:** days.

---

## WHAT THE RANKING SAYS

**The first four are the only ones that could produce an edge.** 5 could retire a
category on evidence. 6, 7 and 8 make every other number trustworthy. 9 and 10
make the monitoring work, which is a different product from the trading.

If only one thing gets done: **#3, then #1.** Zero-brokerage re-pricing is an
afternoon and re-prices the entire shelf; the clean strangle is the question the
product exists to answer and has never been asked properly.

If the honest answer matters more than the hopeful one: **#4 first.** If VRP is
not there, #1 will be negative and so will everything built on it, and knowing
that costs a day instead of a quarter.

---

## WHAT IS NOT ON THIS LIST, AND WHY

- **More strategies.** Five independent measurements say option buying loses
  here; a sixth variant is not information.
- **More AI.** The ten agents are built, the key is dead, and 0 of 30 forecasts
  have been scored. Adding an eleventh agent does not score the first thirty.
- **Live trading.** Nothing in this repository has a measured edge. `TRADE_MODE`
  stays `paper`.
