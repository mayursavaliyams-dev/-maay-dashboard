# 106 — The Tail Test: does the twelve-year selling edge survive a stop?

> **RETRACTED, 2026-09-02. Read [108](108-STOP-SLIPPAGE-MEASURED.md) and
> [109](109-STOPS-WITH-MEASURED-SLIPPAGE.md) instead.**
>
> §6 concluded that a 100% stop makes the strategy *more* fundable. The slippage
> this page called UNKNOWN has since been measured (docs/108) and the backtest
> re-run drawing a slippage per stopped trade from that measured distribution
> (docs/109). The result reverses:
>
> | | mean | t |
> |---|---|---|
> | no stop | 60.7 | **2.50** |
> | fills at trigger (this page) | 67.7 | 3.68 |
> | measured slippage | ~33 | **~1.6** |
>
> **The stop beat the no-stop baseline in 0 of 400 runs.** The advantage reported
> here was an artifact of the fill assumption, not a property of the strategy. The
> measurements on this page are still correct; the conclusion drawn from them is
> withdrawn.

Run 2026-09-02. Script `bt-expiry-stops.js`, test `test/bt-expiry-stops.test.js`.
Answers the open question left by [104](104-TWELVE-YEAR-EXPIRY-BACKTEST.md).

Grades: **[MEASURED]** · **[VERIFIED]** · **[OPINION]** · **[UNKNOWN]**. Never merged.

---

## 1. THE QUESTION

docs/104 measured expiry-day selling over 448 expiries and concluded:

> the best 10 of 448 expiries produce **53%** of all selling profit; the worst
> single expiry is **−2,689** points against a mean of **+40.9**; and every short
> is carried from open to close with **no stop**, so the run by construction
> never lets the tail happen.

If the edge only exists because the backtest never closes a losing position, it
is not an edge. This is that test.

---

## 2. THE ANSWER: IT SURVIVES, AND IT IMPROVES

Weekly series, 303 expiries, 3,030 contract-trades. Per **expiry**. [MEASURED]

| stop | mean | **t** | win% | worst expiry | top-10 share | trades stopped |
|---|---|---|---|---|---|---|
| 25% | 23.5 | 2.29 | 52% | −485 | 75% | 69.4% |
| **50%** | 53.6 | **3.76** | 58% | **−837** | 48% | 51.2% |
| 75% | 61.4 | 3.72 | 61% | −1,258 | 44% | 38.5% |
| **100%** | **67.7** | 3.68 | 64% | −1,680 | 44% | 29.2% |
| 150% | 66.5 | 3.22 | 64% | −2,369 | 45% | 19.0% |
| 200% | 58.1 | 2.64 | 63% | −2,700 | 52% | 13.9% |
| **none** (docs/104) | 60.7 | 2.50 | 69% | −2,689 | 52% | 0% |

A stop at 100% of the premium collected — "the option doubled against us" —
**beats the no-stop baseline on every measure that matters**: higher mean (+67.7
vs +60.7), higher significance (t 3.68 vs 2.50), and a worst day **38% less bad**
(−1,680 vs −2,689). Concentration also falls, 52% → 44%.

### Why this is the opposite of the buying result, and why that makes sense

docs/095 measured the *buy-the-low* rule and found every tightening of the
trailing stop made it **monotonically worse**. This finding runs the other way,
and the two are consistent once the payoff shape is considered:

- **Buying** a low is a barbell — 20.7% of option-days close at their own low,
  and all the money sits in a right tail (docs/105). A stop cuts tails, so it
  cuts the profit.
- **Selling** is the mirror — a steady collection with the danger in the left
  tail. A stop cuts the left tail, which is the whole risk.

**[OPINION]** A stop is not good or bad in itself. It removes a tail, and whether
that helps depends entirely on which tail holds your money.

---

## 3. THE CATCH, AND IT IS THE IMPORTANT PART

**A stopped trade is assumed to fill exactly at its trigger.** A real stop order
fills at market, at or worse. This is the only bias in the file, it runs one way,
and it favours stops.

So: how much slippage kills the gain? [MEASURED]

| slippage on the stop fill | stop 50% | stop 100% | no stop |
|---|---|---|---|
| 0% | 53.6 / t 3.76 | 67.7 / t 3.68 | 60.7 / t 2.50 |
| 2% | 43.5 / t 3.00 | 61.1 / t 3.26 | 60.7 / t 2.50 |
| **5%** | 28.4 / **t 1.90** | 51.2 / **t 2.66** | 60.7 / t 2.50 |
| 10% | 3.1 / t 0.20 | 34.6 / t 1.73 | 60.7 / t 2.50 |
| 20% | −47.5 / t −2.77 | 1.6 / t 0.07 | 60.7 / t 2.50 |

**The 50% stop has the best number on paper and is a slippage trap.** By 5%
slippage its t (1.90) has fallen *below* the no-stop baseline (2.50). The 100%
stop still beats the baseline at 5% and stays positive at 10%.

### The mechanism, stated plainly

> **Stop frequency is assumption exposure.**

A 25% stop fires on **69.4%** of trades; a 100% stop fires on **29.2%**. The
tighter the stop, the more of the result rests on a fill price nobody has
measured. The tight stops are not better — they are *more dependent on being
right about something unknown*.

**[OPINION]** This is the general lesson and it outlives this strategy: when a
parameter improves a backtest by making an unverified assumption apply more
often, the improvement is in the assumption, not the strategy.

---

## 4. WHAT DAILY BARS CAN AND CANNOT SETTLE

**Can** [VERIFIED]: whether a stop was touched. For a short the adverse direction
is up, so the day's HIGH is the worst point the position ever saw. `high >=
entry × (1 + stop)` is exact, not inferred. The test pins this — a day that
spiked to 260 and settled at 40 is a **stopped loss**, while the same day with no
stop is a **winner**, and that difference is the entire subject of this document.

**Cannot**: *when* it was hit, or the order of events inside the day. That is why
no profit target is modelled — with both a stop and a target you cannot tell
which came first, and guessing would decide the result. A pure stop has no such
ambiguity.

**Cannot**: the fill. See §3.

---

## 5. WHAT IS STILL UNKNOWN

- **[UNKNOWN] The real slippage on an option stop-loss at these strikes.** This is
  now the binding question for the whole strategy: at 2% it is comfortably
  better, at 5% marginally better, at 10% worse than doing nothing. Nothing in
  this repository has measured it.
- **[UNKNOWN]** Whether a portfolio-level stop (halt the whole ten-leg book on
  aggregate loss) beats per-contract stops. Daily bars cannot see the intraday
  aggregate path.
- **[UNKNOWN]** BANKNIFTY and SENSEX — NIFTY only.
- Monthly series still has no edge to protect: docs/104 measured t = −0.02 over
  145 expiries, and a stop does not create an edge where none exists.

---

## 6. VERDICT

**[MEASURED]** The twelve-year weekly expiry-day selling edge survives a stop and
is improved by one. A stop at 100% of premium raises the per-expiry t from 2.50
to 3.68, raises the mean, and cuts the worst expiry by 38%.

**[MEASURED]** That conclusion holds at 2% slippage on the stop fill and is
marginal at 5%. It does not hold at 10%.

**[OPINION]** This is the first result in this project that makes a strategy look
*more* fundable after scrutiny rather than less. It should not be over-read: it
is one instrument, one entry rule, no intraday path, and it rests on an unmeasured
fill. The next task is not another backtest — it is **measuring what a stop
actually fills at**, because that single number decides whether any of this is
real.
