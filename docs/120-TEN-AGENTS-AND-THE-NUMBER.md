# 120 — Ten agents, three new gates, and one number that can be shown to be wrong

Built 2026-09-08. `fo-agents.js`, `fo-stockdata.js`, `fo-calibration.js`,
`test/fo-agents.test.js` (82 assertions), wired into `server.js` `_foScan`.
Suite **133/133**. Nothing committed, and **nothing is live until the server
restarts.**

Implements the ten tasks of *"INDIAN F&O BIG MOVEMENT — 10-Task 24×7 Monitoring
System"*, oriented at catching a **big DOWN move**. Builds on
[117](117-TEN-LANES.md) (the lanes), [118](118-BIG-MOVE-AGENT.md) (the clamp) and
[119](119-MONITOR-PAGE.md) (the page).

Grades: **[MEASURED]** counted · **[VERIFIED]** observed · **[ESTIMATED]** ·
**[OPINION]** written by a language model · **[UNKNOWN]**. Never merged.

---

## 0. THE DISAGREEMENT, STATED FIRST

The request was for **probability prompts**. The source document forbids exactly
that, in its own list of mistakes to avoid:

> *"no certainty language: direction probability / guaranteed signal → વાપરવું
> નહીં; scenario + invalidation વાપરો."*

And the project charter forbids stating an accuracy that no test produced.

Both rules are aimed at the same thing: **a number nobody ever checks.** A bare
*"72% chance it falls"* names no scenario, cannot be wrong, and is never scored.

What neither rule forbids is a number that is **falsifiable**. So every
likelihood in this build is emitted only as a triple, and never alone:

| field | example |
|---|---|
| `scenario` | *"closes at least 3% lower than today within 3 sessions"* |
| `likelihood` | `65` — degree of belief **in that scenario**, 0–100 |
| `invalidation` | *"the company clarifies the order names only an individual"* |

A reply missing the scenario or the invalidation is **MALFORMED**, not repaired.
A `likelihood` of `"high"`, `"70%"`, `null`, `-1` or `101` is **refused**, not
coerced — a fabricated figure would enter the calibration ledger and corrupt the
only honest measurement here. [VERIFIED — `test/fo-agents.test.js` §2]

And every triple is written to a ledger with the price it was made against and
the moment it can be checked. **That is the difference between the number the
design forbids and the number worth building: this one can be shown to be
wrong.**

---

## 1. TEN AGENTS, TEN QUESTIONS

The design's mistake list also says: *"10 tasks માટે same generic 'find big news'
prompt copy કરવો — duplicates અને noise."* Ten copies of one prompt produce ten
copies of one answer.

**Ten distinct questions, ten distinct system prompts.** [VERIFIED — §1]

| # | agent | the question it exists to answer |
|---|---|---|
| 1 | `reg30` | Binding corporate action, or an intention that may never happen? |
| 2 | `earnings` | Does the headline number survive what the rest of the item says? |
| 3 | `governance` | **Which of the five enforcement stages** is this, exactly? |
| 4 | `brokerage` | A real rating change with old **and** new, or a reiteration? |
| 5 | `pharma` | Which FDA classification, and is revenue exposure named? |
| 6 | `india-macro` | Decided, or a proposal / draft / consultation? |
| 7 | `global-macro` | **Name the transmission channel** to Indian equities |
| 8 | `flows` | Is the flow **forced**, and is its size derivable? |
| 9 | `confirm` | *(no prompt — measured, see below)* |
| 10 | `down-brief` | What would have to be **true** for this fall to continue? |

Each prompt carries its own domain rules. Agent 3 knows the five stages in order.
Agent 5 knows a Form 483 is not a final determination. Agent 7 rejects
*"sentiment"* and *"global cues"* **by name** as non-channels. Agent 8 knows a
pledge invocation is the strongest downside flow event on its list. Agent 2
refuses to read a profit rise as positive when the same item reports cut
guidance.

### Agent 9 has no prompt, on purpose

Task 9 is *"price, volume, OI, IV, PCR"* — measurements. Handing them to a
language model would produce a fluent opinion about numbers it cannot check,
printed beside the numbers themselves. `fo-stockdata.js` evaluates it in code.
**Nine agents read; one measures.** That is a decision, and the agent says so in
its own record.

### Not all ten run on every item

`agentsFor()` routes a candidate to **its own lane's agent plus agent 10** — two
model calls, not ten. Running every agent on every headline asks eight of them
about a domain the item is not in, which is the same shape of waste the design
warns against.

---

## 2. WHAT CHANGED UNDERNEATH: THREE GATES THAT COULD NOT BE EVALUATED BEFORE

`docs/117` §1 recorded that lane 9 could confirm nothing for a single stock. That
was true of **derivatives** and still is. It was **not** true of price and
volume: the repo already reaches Yahoo Finance for arbitrary NSE equities
(`stock-analyst.js`, `/api/watchlists/quotes`), and price, % change, volume and
10-day average volume all come back.

That closes three of the design's own gates — and they are exactly the three that
decide whether a big DOWN move is still catchable or already over:

| gate | design's words | what it returns |
|---|---|---|
| **already-priced** | *"stock has already moved X% and there is no new incremental information — do not chase"* | `PRICED` / `FRESH` / `UNEVALUABLE` |
| **contradiction** | *"strong headline but the stock moves the other way — trap / positioning / expectations"* | `CONTRADICTED` / `ALIGNED` / `NEUTRAL` / `UNEVALUABLE` |
| **confirmation** | *"price-volume-OI alignment before any call/put stance"* | `PRICE_VOLUME_ONLY` / `NOT_CONFIRMED` / `UNEVALUABLE` |

**The strongest verdict is `PRICE_VOLUME_ONLY`, never `CONFIRMED`.** The design
asks for price-volume-**OI**; there is no per-stock OI in this repository. A
verdict named after two of three inputs is a lie with a timestamp on it, so it is
named after what was actually measured.

### One deliberate refusal

`stock-analyst.js:519` reads `Number(r.regularMarketChangePercent) || 0`. A stock
with no quote therefore reports as **flat** — and "flat" is the single most
dangerous value here, because the already-priced gate would read it as *"has not
moved yet"* and wave a stale catalyst straight through.

`fo-stockdata.js` does not use that path. A real `0` and a missing value produce
**different statuses**. [VERIFIED — §5]

### A defect this file's own test caught

`contradiction()` first applied its threshold only to the disagreeing side: any
move at all in the catalyst's direction returned `ALIGNED`. So a stock down
**0.1%** on a negative catalyst reported that the tape agreed with the headline.
That is noise reported as agreement. The threshold now applies to both sides.
**The test was right and the code was wrong.**

---

## 3. THE CLAMP IS NOW THREE GATES, NOT ONE

`docs/118` established that the model proposes and the code disposes. With
per-stock data there is more to check, so the clamp is **stricter**:

A directional stance requires **all** of —

1. `confirmation === PRICE_VOLUME_ONLY` — price agrees **and** volume is above average
2. `alreadyPriced === FRESH` — the move has not already happened
3. `contradiction !== CONTRADICTED` — the tape is not saying the opposite

**Any `UNEVALUABLE` among them is a refusal, not a pass.** Two good gates never
carry a missing third. Even when all three pass, the published reason still says
this is *not* the design's full price-volume-OI confirmation.

`CANCEL` is never clamped away — it is the one stance that makes a reader do
**less**, and a gate that suppressed it would only ever add risk.

The model's proposal is kept as `proposedStance` with `clamped: true`, and the
override is printed on the face of the alert. [VERIFIED — §7]

---

## 4. A SINGLE-STOCK MOVE ONLY MATTERS HERE THROUGH THE INDEX

This bot trades **index options**. A RELIANCE crash is not directly tradeable
here, so the only number that could ever become a trade is how much of it reaches
the index:

> RELIANCE −5% at a 9% NIFTY weight ≈ **−0.45% of NIFTY** · **[ESTIMATED]**

Graded ESTIMATED, and the reason names what the arithmetic ignores — correlation,
sector spillover, and the rest of the index.

`agents-engine.js:85` defaults an unknown symbol to **0.5%**. That is an invented
weight, and it produces a fabricated index impact that looks computed. Here an
unknown symbol returns **UNKNOWN**. The weight table is now exported from
`agents-engine.js` so there is one table and not a second that drifts.

---

## 5. THE LEDGER, WHICH IS WHAT MAKES THE NUMBER LEGITIMATE

`fo-calibration.js`. Every forecast is recorded with its scenario, its anchor
price and its resolution moment, then resolved against real prices.

**Three resolutions, and the third is not a miss:**

- `HIT` — the scenario happened
- `MISS` — the horizon passed and it did not
- `UNRESOLVABLE` — no price at the horizon (delisted, halted, no quote)

Folding `UNRESOLVABLE` into `MISS` would make the hit rate depend on **feed
uptime**. They are counted separately.

**A forecast that cannot be scored is refused at the door** — no symbol, no
scenario, no anchor price, or a window with no horizon. Admitting one would
re-create the unfalsifiable number.

**Below 30 scored forecasts, `report()` publishes no hit rate at all**, and says
why: a percentage from a handful of cases is theatre, and publishing one would be
exactly the unverified accuracy claim this project forbids. Until then every
likelihood in the system is labelled **UNCALIBRATED — an unscored forecast**.

An **unreadable** ledger is not an empty one: `report()` returns `UNREADABLE` with
a null total, and `record()` **writes nothing**, because overwriting it would
destroy resolved outcomes. Writes go through `safe-write.js` — a half-written
ledger loses scored outcomes, and a forecast can be re-made where a scored
outcome cannot.

No Brier score and no reliability curve yet: those need a sample this ledger does
not have. When there is one, the arithmetic is four lines — the hard part was
never the arithmetic.

---

## 5A. THE HALF THAT WAS MISSING — added 2026-09-09

`record()` was wired on 2026-09-08. **`resolve()` was written the same day and
nothing ever called it.**

That was a defect in the *argument*, not only in the code. §0 above claims the
likelihood is legitimate — as against the bare direction probability the design
forbids — **because it can be shown to be wrong**. A forecast that is never scored
is never shown to be anything. Falsifiable in principle and never falsified in
practice is the same unfalsifiable number, one level up, wearing a ledger.

`_resolveForecasts()` now runs on the existing 60-second scan tick — **no new
timer, 16 before and 16 after**. Two properties are load-bearing:

- **It fetches nothing unless something is due.** Due rows are selected before any
  price is requested; with none due it returns having spent no quota. Pricing every
  open forecast each tick would cost more than the readings being scored.
- **A symbol it cannot price becomes `UNRESOLVABLE`, not "still pending".**
  Skipping it would leave it open forever and keep the failures out of the
  denominator, which flatters the ledger.

Exercised against a live server with a seeded ledger: **[VERIFIED 2026-09-09]**

```
HIT 1   MISS 0   UNRESOLVABLE 1   PENDING 1
status UNCALIBRATED     hitRate null
```

RELIANCE anchored at 1400 and now below it resolved HIT; a nonexistent symbol
resolved UNRESOLVABLE; a `LONGER` horizon stayed pending. **One HIT is not a 100%
hit rate**, and the report still refuses to publish one.

The scan runs 08:00–17:00 IST, so a forecast whose horizon passes outside that
window is scored at the next run. `resolvedAt` records when that was, and
`/api/fo-monitor/calibration` says so — the lag is visible rather than assumed
away.

---

## 6. WHAT IS WIRED

| | |
|---|---|
| `fo-stockdata.js` | per-stock quotes (strict nulls) + the three gates + index transmission |
| `fo-agents.js` | the ten agents, the closed vocabulary, the three-gate clamp |
| `fo-calibration.js` | the forecast ledger |
| `server.js` `_foScan` | **routes**: stock catalyst → ten agents + per-stock gates; index/sector catalyst → the index reader of `docs/118` |
| `GET /api/fo-monitor/agents` | the ten, their questions, the last run, the clamp rule in words |
| `GET /api/fo-monitor/calibration` | whether any number here has ever been checked |

The two readers exist because a single-stock catalyst and an index catalyst
confirm against **different data**. Per-stock price cannot confirm a NIFTY-level
macro item; the index chain cannot confirm a RELIANCE item.

**No new timer.** Still folded into the existing 60-second tick.
Both a reading cache (14h, matched to the alert dedupe window) and a quote cache
(60s) exist so an unchanged headline and the same three symbols are not
re-fetched every minute all session.

`test/fo-agents.test.js` §9 pins that agents 1–8 are **not** told the score and
**not** told the price — a model told the stock is already down writes a confident
bearish reading of a neutral headline, and that agreement reads afterwards as
independent corroboration. **Agent 10 alone is given the measured facts**,
because its question is about them, and it is told not to restate them as its own
derivation.

---

## 7. ONE TEST NARROWED, WITH THE PROOF

`test/fo-analyst.test.js` §8 asserted `!/reading\.stance/` over the whole of
`server.js`. Wiring the agents added:

```js
foAgents.clampStance(hit.row.reading.stance, gates)
```

— a cached reading re-clamped against fresh gates, which publishes `re.stance`.
**The assertion failed on the exact mechanism it exists to guarantee.** Its intent
was about what a notification *shows*; its implementation forbade the correct
code.

It now scans the **delivery titles** rather than the file, and the narrowed scan
is exercised against a synthetic offending title to prove it is not merely a
weaker assertion. The proof is in the test, beside the change.

---

## 8. WHAT IS STILL NOT TRUE

- **[UNKNOWN] Whether any of this is any good.** Not one forecast has been
  resolved. The ledger reports `UNCALIBRATED` and will keep doing so until 30
  have been scored. **No win rate, accuracy or edge is claimed anywhere, because
  no test has produced one.**
- **The thresholds are judgements, not measurements.** 3% for already-priced, 1%
  for contradiction, 1.5× for a volume surge. They are printed in every response
  next to a note saying no test has produced a false-positive rate for any of
  them.
- **Index weights are hand-written and undated**, not traced to an NSE index
  factsheet. Graded ESTIMATED.
- **Every news source is still Tier B.** A model reading a media headline more
  carefully is still reading a media headline. Six of the ten lanes still have no
  primary source.
- **Per-stock OI still does not exist here**, so the design's full confirmation
  gate can never be satisfied — only approximated, under a name that says so.
- **Quotes come from Yahoo, not the broker.** The Upstox equity instrument keys
  are sitting unused in `data/stock-universe.json` under the `k` field.
- **CORRECTED 2026-09-08 — the model is enabled; its KEY is invalid.** An
  earlier version of this document said `CLAUDE_AI_ENABLED` is not true. That was
  wrong: it was measured with `node -e` without loading `.env`, and `server.js`
  loads dotenv on line 3. Under the server's real startup `aiAvailable()` returns
  `{ enabled: true, keyPresent: true, reason: null }`.

  What is actually wrong is worse. `ANTHROPIC_API_KEY` is present and **26
  characters**, and a real request returns **HTTP 401, "API key is invalid."**
  So the health check says the credential is fine while every call fails — and
  because a bad key, a timeout and a disabled integration are deliberately
  indistinguishable to a reader, all ten agents would have read `UNAVAILABLE`
  forever with nothing pointing at the cause.

  `npm run preflight:creds` now spends one real request per service and reports
  READY / REJECTED / UNREACHABLE / ABSENT. **Presence is not readiness.**
- **Nothing is live until the server restarts.**
