# 108 — What a Stop Actually Fills At

Measured 2026-09-02. Script `bt-stop-slippage.js`, test `test/bt-stop-slippage.test.js`.
Answers item 1 of [107](107-NEXT-100-STEPS.md) and corrects [106](106-TAIL-TEST-STOPS.md).

Grades: **[MEASURED]** · **[VERIFIED]** · **[OPINION]** · **[UNKNOWN]**. Never merged.

---

## 1. THE QUESTION, AND WHY IT WAS THE ONLY ONE THAT MATTERED

docs/106 found that a stop at 100% of premium lifts the weekly expiry-day selling
t from **2.50 to 3.68**, raises the mean, and cuts the worst expiry by 38%. It
then said, in its own words:

> *"assumes the stop fills at its trigger. At 5% slippage the advantage is
> marginal; at 10% it is gone. Real fill slippage is UNMEASURED and is the binding
> question."*

It closed: *"the next task is not another backtest — it is measuring what a stop
actually fills at, because that single number decides whether any of this is
real."*

**It is not a single number.** That is the finding.

---

## 2. METHOD

Source: `data/opt-candles` — 1-minute option bars `[ms, o, h, l, c]` keyed by
`INST|STRIKE|TYPE`. **34 days, 21,769 contract-days, ~3.87 million bars**,
covering NIFTY, BANKNIFTY and SENSEX. [MEASURED]

For each contract-day: entry = the first captured bar's open; trigger
`T = entry × (1 + stop)`; find the first later bar whose **high** reaches `T` —
that is the minute the stop fired. Then ask what price was available:

| | |
|---|---|
| `worstInMinute` | `(high − T) / T` — the worst point inside that minute |
| `atClose` | `(close − T) / T` — where it stood a minute later |
| `nextOpen` | `(open' − T) / T` — a fill at the minute boundary |

Contracts under ₹5 and series under 30 bars are excluded: below that a percentage
move is arithmetic rather than a market.

---

## 3. THE RESULT

Slippage past the trigger, `worstInMinute`, all captured days: [MEASURED]

| stop | fired on | median | p75 | p90 | p95 |
|---|---|---|---|---|---|
| 25% | 14.4% | 2.59% | 6.67% | 14.99% | 23.94% |
| 50% | 7.2% | 3.22% | 10.44% | 23.40% | 41.95% |
| **100%** | **3.4%** | **3.92%** | **12.05%** | **26.96%** | **49.10%** |

Read against docs/106's own thresholds, at the 100% stop (n = 433):

| share of stops | slipping past | docs/106 says that means |
|---|---|---|
| **68%** | 2% | advantage holds (t 3.26 vs no-stop 2.50) |
| **45%** | 5% | marginal (t 2.66 vs 2.50) |
| **27%** | 10% | **WORSE than not stopping** (t 1.73) |

**More than one stop in four lands in the region where the stop is
counterproductive.** Fewer than a third land where docs/106's advantage clearly
holds.

---

## 4. THE OBVIOUS OBJECTION, TESTED

Capture does not start at 09:15 on most days — 2026-08-20 begins at **12:31**,
2026-08-21 at **11:00**. [MEASURED] So the sample misses the opening move, which
is the most violent premium move of the session and the one most likely to blow
through a stop. That should make these numbers *too kind*.

Restricting to the days that do begin at 09:15 (n = 252 triggers):

| | median | p75 | >2% | >5% | >10% |
|---|---|---|---|---|---|
| all captured days | 3.92% | 12.05% | 68% | 45% | 27% |
| **days from 09:15** | 3.83% | 10.29% | 69% | 44% | **25%** |

**The two populations agree.** The truncation does not explain the result, which
makes the result harder to dismiss rather than easier.

---

## 5. VERDICT

**[MEASURED]** A stop-loss on these options does not fill at its trigger. The
median fill is about **4%** past it, and the distribution is heavy-tailed:
**p90 = 27%, p95 = 49%**.

**[MEASURED]** docs/106's stop advantage survives at the median and fails in the
tail. Since the tail is the entire reason a stop exists, **the claim that a 100%
stop makes the twelve-year selling edge more fundable is withdrawn as stated.**

**[OPINION]** The honest position is now weaker and more useful than the one it
replaces: the strategy's twelve-year edge is real but thin (docs/104: weekly
t = 2.50), and the mechanism that appeared to strengthen it turns out to be the
mechanism most exposed to a cost nobody had measured. That is the second time in
this project a stop rule has looked better on paper than it is — docs/095 found
the same for buying, from the opposite direction.

**The general form, now measured twice:**

> **A stop is priced by how often it fires and how violently. It is cheapest
> exactly where it is least needed.**

The 25% stop fires on 14.4% of contract-days and slips a median 2.59%; the 100%
stop fires on 3.4% and slips 3.92%. Tighter stops slip less per event and fire far
more often — docs/106 measured that at 25% the strategy's mean collapses to 23.5.
There is no rung on this ladder that is both cheap and rare.

---

## 6. WHAT IS STILL UNKNOWN

- **[UNKNOWN]** The intra-minute path. `worstInMinute` is an upper bound within
  the minute; a real fill lands somewhere between the trigger and it. Tick data
  would settle it and this project has none.
- **[UNKNOWN]** Whether a **limit** exit rather than a market stop changes the
  answer. A limit at the trigger does not slip — it fails to fill, which is a
  different and possibly worse problem on the days that matter.
- **[UNKNOWN]** Whether paper fills in this system already reflect any of this.
  Item 7 of docs/107.
- **[UNKNOWN]** Expiry-day-only slippage. Only 18 NIFTY triggers fell on expiry
  days in this archive — far too few, and expiry day is precisely the population
  docs/106 traded.

---

## 7. WHAT TO DO WITH THIS

1. **Do not deploy a stop on the strength of docs/106.** Its numbers are correct
   and its assumption is not.
2. **Re-run the docs/106 ladder with the measured slippage DISTRIBUTION**, drawing
   a slippage per stopped trade rather than applying a constant. That is a small
   change and it produces the honest version of the table.
3. **Collect expiry-day candles deliberately.** 18 triggers is not a sample, and
   expiry day is the only day the strategy trades.
4. **Fix the 09:15 capture start** — item 37 of docs/107. Every question here gets
   sharper with the opening included.
