# 117 — The ten monitoring lanes: what each one can actually see

Built 2026-09-08. `fo-lanes.js` (definitions), `fo-monitor.js` (runner),
`test/fo-lanes.test.js` (44 assertions). Suite **131/131**. Nothing committed, and
**nothing is live until the server restarts**.

Implements the ten tasks of *"INDIAN F&O BIG MOVEMENT"* (7 Sep 2026), researched
in [116](116-FO-MONITORING-RESEARCH.md).

Grades: **[MEASURED]** counted · **[VERIFIED]** observed · **[UNKNOWN]**. Never merged.

---

## 0. THE HEADLINE

**Four of the ten lanes have a real source.** [MEASURED]

| status | lanes |
|---|---|
| **LIVE** | 1 reg30 · 2 earnings · 9 confirm · 10 commander |
| **PARTIAL** | 3 governance · 5 pharma · 6 india-macro · 7 global-macro · 8 flows |
| **NO_SOURCE** | 4 brokerage |

This is not a defect in the build. It is what the sources allow, and the point of
the build is that **the system says so on every run** rather than presenting ten
lanes that all look alive.

### Why that matters more than the count

A monitoring system's most dangerous output is **silence that reads as "nothing
happened" when it means "I cannot look"**. It is indistinguishable from working,
and it is reassuring. So:

- a **NO_SOURCE** lane returns no candidate *and* sets `cannotLook: true`
- a **PARTIAL** lane says on every run that its silence proves nothing
- a **LIVE** lane with no news returns nothing and **does not** claim it was blind

That distinction is the whole design. `test/fo-lanes.test.js` §3 is the assertion
that keeps the two apart.

---

## 1. THE TEN, IN DETAIL

Pulled from `fo-lanes.js` — the code is the source of this table, not a copy of it.

### 1 · Reg-30 / corporate catalyst — **LIVE**
- **id** `reg30` · **threshold** 8/10
- **classes** M&A / STAKE · ORDER / DEAL · CAPITAL
- **sees** media headlines classified as M&A, order wins and capital actions
- **missing** NSE/BSE corporate announcements (Reg-30 filings). Without them this
  is discovery, not confirmation, and **a large order reported nowhere in the
  media is invisible.**

### 2 · Earnings / guidance / concall shock — **LIVE**
- **id** `earnings` · **threshold** 8/10 · **classes** RESULTS
- **sees** headlines classified as results, profit and guidance
- **missing** exchange-filed results, investor presentations, concall transcripts.
  A headline saying *"profit jumps"* **cannot tell a beat from a beat with weak
  guidance** — which is precisely the distinction the design asks for.

### 3 · Fraud / governance / regulatory / legal — **PARTIAL**
- **id** `governance` · **threshold** 8/10 · **classes** REGULATORY + 16 keywords
- **sees** enforcement-shaped words inside media headlines
- **missing** SEBI orders and circulars, NCLT/NCLAT filings, court orders. The
  design requires *allegation · investigation · show-cause · interim order · final
  finding* to be told apart. **A headline usually cannot, and this lane does not.**
- **note** REGULATORY is a shared class that also carries approvals, so this lane
  narrows by keyword. Test §4 proves it takes a SEBI probe and **not** an FDA
  Form 483 from the same class.

### 4 · Tier-1 brokerage rating & target — **NO_SOURCE**
- **id** `brokerage` · **sees** nothing
- **missing** broker research notes, or a wire reporting them with old/new rating
  and old/new target. **No feed here carries them.**
- **note** Defined on purpose, so the gap is countable and visible in
  `/api/fo-monitor/lanes`. It never returns a candidate, whatever the headline.

### 5 · Pharma / USFDA / global regulator — **PARTIAL**
- **id** `pharma` · **threshold** 8/10 · **classes** REGULATORY + 13 keywords
- **sees** FDA-shaped words inside media headlines
- **missing** the FDA inspection-classification and warning-letter databases. The
  design is explicit that **a Form 483 is not a final determination**; a headline
  rarely says which stage it is, and this lane cannot supply it.

### 6 · India macro / RBI / SEBI / policy — **PARTIAL**
- **id** `india-macro` · **threshold** 8/10 · 13 keywords · **sector lane**
- **sees** policy words in headlines, mapped to sectors rather than F&O symbols
- **missing** RBI press releases, SEBI circulars, PIB, the Finance Ministry
- **note** This lane is about indices and sectors, so **the F&O symbol gate does
  not apply** — and it says `NOT APPLICABLE` with the reason rather than quietly
  skipping it. A reader who knows every other lane is gated would assume this one
  is too. The design does not say what should gate it, and nothing is invented.

### 7 · Global macro / oil / FX / geopolitics — **PARTIAL**
- **id** `global-macro` · **threshold** 8/10 · 14 keywords · **sector lane**
- **sees** global keywords in Indian media headlines
- **missing** Fed releases, EIA/OPEC reports, **and a transmission model**. The
  design requires *"a credible transmission channel to Indian equities"* to be
  explained. Nothing here can explain one, so **this lane can flag but never
  argue.**

### 8 · Index / passive flow / ownership / block deals — **PARTIAL**
- **id** `flows` · **threshold** 8/10 · **classes** CAPITAL + 12 keywords
- **sees** flow-shaped words in media headlines
- **missing** MSCI and NSE index announcements, exchange block/bulk-deal
  disclosures, shareholding filings. **Estimated passive flow — the number that
  makes this lane actionable — is not derivable from any source here.**

### 9 · Live price + volume + derivatives confirmation — **LIVE**
- **id** `confirm` · **sees** the live chain, spot, OI, IV, volume for
  NIFTY / BANKNIFTY / SENSEX
- **missing** **per-stock derivatives.** The chain here is index-only, so a
  single-stock catalyst from lanes 1–8 **cannot be confirmed on its own futures or
  options** — which is the confirmation the design actually asks for.
- **This is the largest gap in the build**, and it sits in the one lane this
  repository is otherwise strongest at.

**Its verdicts, and why there is no CONFIRMED:**

| verdict | meaning |
|---|---|
| `UNEVALUABLE` | a single-stock catalyst, or no quote. **Not measured** — which is a different claim from *not confirmed* |
| `NOT_CONFIRMED` | an index catalyst, and the index has not moved materially |
| `MOVING` | the index moved. **Deliberately not called CONFIRMED** |

`MOVING` stops short of `CONFIRMED` because direction agreement is **not
computed**: the catalyst's direction is a media-derived sentiment, and pairing two
weak signals produces one confident-looking signal. That is the trade the design's
own §9 warns about (*"never create a CALL/PUT watch from news alone"*), taken one
step further.

### 10 · Big-movement commander / top-2 — **LIVE**
- **id** `commander` · **threshold 8.5/10**, per the design
- **sees** whatever lanes 1–8 produced this run
- **note** It can only rank what reached it, and **five of the eight feeding lanes
  are PARTIAL or NO_SOURCE**. So its output carries `field`: how many lanes ran,
  how many had a real source, and which could not look.

**An empty top-2 explicitly refuses to mean "nothing happened."** It says instead
that *n* lanes could not look.

---

## 2. THE GATE, AND WHAT IT ACTUALLY REMOVES

Every lane except 6, 7 and 9 passes symbols through the F&O gate — the filter the
design opens all ten of its tasks with. Measured against the 210-name broker
contract master: **[MEASURED]**

| | |
|---|---|
| names `news-engine` can recognise at all | **49** |
| F&O-eligible | **46** |
| **not F&O** — every alert is one the design says to reject | **1** · IRCTC (`f=0`) |
| **stale after a rename** | **2** · TATAMOTORS→TMPV, ZOMATO→ETERNAL |
| **F&O names invisible to the pipeline** | **164 of 210** |
| **coverage** | **21.9%** |

Three outcomes, and the third earns its place:

- `ELIGIBLE` — passes
- `NOT_FO` — listed, not F&O. Rejected, as the design requires
- `UNKNOWN` — **not in the instrument master at all**

`UNKNOWN` is kept separate because **a rename is fixable and an ineligibility is
not**. Folding them together would hide a fixable defect inside a correct-looking
rejection. And the two stale aliases are worse than false positives: the detector
alerts under a **dead** symbol *and* is blind to the **live** one.

**Coverage is printed on every run** and returned by `/api/fo-monitor`. A coverage
number nobody prints is a coverage number nobody improves.

---

## 3. WHAT IS HONEST ON EVERY ALERT

- `tier: 'B'` — **every** source is a media RSS feed. Nothing here is traced to an
  exchange, SEBI, RBI or FDA document. The design calls Tier B discovery-only.
- `basis` — the score is *"a heuristic over disclosed parts, NOT a measured
  probability of a move"*, and the parts are published so a reader can disagree
  with the **weighting** rather than with a number.
- the **field** — how many lanes could see anything when this was ranked.

---

## 4. TWO DELIBERATE DEPARTURES FROM THE DESIGN

**One lane at a time, not ten at once.** `docs/116` §5: ten hourly routines is 240
sessions a day, and nobody has measured the false-positive rate of even one. All
ten are *defined*; what runs is one scan producing one ranked top-2.

**08:00–17:00 IST, not 24×7.** An alert nobody can act on at 03:00 trains the
operator to ignore the channel. This is a departure and it is argued rather than
assumed.

**No new timer.** Folded into the existing 60-second tick with a counter — the
timer count is ratcheted, and fourteen independent clocks is already more than
anyone can reason about. **[VERIFIED — 16 before, 16 after]**

---

## 5. TWO INVENTED SYMBOLS, CAUGHT BEFORE THEY SHIPPED

While wiring lane 9 I wrote two plausible-looking things that do not exist:

- **`_lastIndexQuotes`** — a variable in no file in this repository
- **`getMeta(inst).underlyingKey`** — `getMeta` returns a curated trading-surface
  subset and **does not carry** `underlyingKey`

Either would have produced **a lane 9 that looked wired and was permanently
UNEVALUABLE**. Both were caught by checking rather than by reasoning, and
`test/fo-lanes.test.js` §9 now pins both — including the negative assertion that
`getMeta` does *not* carry the field, so nobody returns to it.

The real path is `instrumentRegistry.INSTRUMENTS[inst].underlyingKey`, verified to
resolve for all three indices.

---

## 6. WHAT IS STILL OPEN

- **[UNKNOWN] Whether a Claude cloud routine can search the web.** `docs/116` §2.1.
  This decides whether lanes 3–8 can ever get their Tier A1 sources by that route.
  Settling it means creating a cloud resource, so it waits for a decision.
- **[UNKNOWN] The false-positive rate of any lane.** The 8/10 and 8.5/10
  thresholds come from the design and are judgements. `docs/116` §5's
  recommendation stands: run one lane for a week and **count what it sends**.
- **Nothing is delivered today.** `TELEGRAM_ENABLED` is unset, so every send
  returns `DISABLED` and is counted (`docs/116` §5A).
- **Nothing is live until the server restarts.** The running process predates all
  of this.

### The build order, if sources are added

Straight from the `missing` field of each lane, cheapest first:

1. **NSE/BSE corporate announcements** → upgrades lanes 1, 2 and 8 at once
2. **SEBI orders/circulars** → lane 3, and the allegation-vs-final-order
   distinction the design demands
3. **FDA inspection classifications** → lane 5, and the Form-483 stage
4. **Per-stock derivatives** → lane 9, and this is the one that makes the whole
   design work as written rather than as built
5. **RBI / PIB, Fed / EIA** → lanes 6 and 7
6. **Broker notes** → lane 4, the only lane with nothing at all
