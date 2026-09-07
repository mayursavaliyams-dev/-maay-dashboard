# 103 — Review: the SmartDelta Architecture Deep-Dive (brokers, storage, online learning)

Reviewed 2026-09-02. Companion to [102](102-SMARTDELTA-PLAN-REVIEW.md), which
reviewed the first requirements report.

Grades: **[MEASURED]** a number from a command run here · **[VERIFIED]** ran it
and read the output · **[ESTIMATED]** arithmetic, assumptions shown ·
**[OPINION]** judgement · **[UNKNOWN]** not established. Never merged.

---

## 0. THIS REPORT IS A LARGE STEP UP

It cites sources, distrusts vendor benchmarks, names its own weak spots, and
reaches conclusions that cut against convenience — that continuous learning is
probably *not* better than periodic retraining, that Feast is overkill, that the
GPU is nearly useless for the stack it recommends. Those are the marks of
research done rather than research performed.

Take its recommendations seriously. Two things need settling first.

---

## 1. THE TWO REPORTS CONTRADICT EACH OTHER ON THE CENTREPIECE

| | Report 1 (requirements) | Report 2 (deep-dive) |
|---|---|---|
| `buy_vol` / `sell_vol` | ✅ **Have** — *"**Critical** — true aggressor side, no Lee-Ready guessing needed"* | *"**no mainstream Indian retail broker gives you true aggressor-side buy/sell volume** — you must infer it"* |

Both cannot be true. And this is not a footnote — Report 1 builds its verdict
(*"Data layer 90% ready"*) largely on this field, and Report 2's caveats say any
strategy leaning on order-flow imbalance is *"built on an approximation."*

### What I can measure from here [VERIFIED]

ANTIGRAVITY runs on Upstox. There is **no aggressor-side volume anywhere in it**.
The connector reads `bid_qty` and `ask_qty` — **level-1 order-book quantities,
not executed volume by side**. The word "aggressor" appears exactly once in the
codebase, in a comment about queue position.

That is one broker, one codebase — it does not settle SmartDelta's database. But
it is consistent with Report 2 and inconsistent with Report 1.

### The likely explanation, and it is a trap worth naming

Several Indian broker feeds expose `total_buy_quantity` and
`total_sell_quantity`. Those are the **summed pending BUY and SELL orders resting
in the book** — order-book pressure. They are *not* traded volume classified by
aggressor.

**[HYPOTHESIS]** SmartDelta's stored `buy_vol` / `sell_vol` are these fields.
The names are nearly identical; the meanings are not related.

### The five-line test that settles it

Run this on one liquid symbol, one stored day:

1. **Monotonicity.** Cumulative aggressor volume can only ever **increase**
   through a session. Order-book totals go **up and down** every tick.
   → If your series ever decreases, it is book pressure, not traded volume.
2. **Reconciliation.** `buy_vol + sell_vol` should track cumulative traded volume
   (`volume` / `atp × qty`). If the sum has no stable relationship to traded
   volume, it is not traded volume.
3. **Magnitude.** Book totals typically dwarf per-interval traded volume.

**This is two hours of work and it decides whether an entire feature family means
what the modeller thinks it means.** Do it before Stage 1.

### If Report 2 is right — what actually changes

- Cumulative delta, OFI, and every order-flow feature become **inferred**, with a
  known misclassification rate.
- Those features must be **graded as derived, not observed**, everywhere they
  appear. This is the same discipline ANTIGRAVITY applies with `ivSource` for IV
  — and still fails to apply to delta/gamma/theta/vega, which are model outputs
  wearing observation names. [VERIFIED]
- Report 2's own instruction is the right one: *"if inferred buy/sell volume
  correlates poorly with realized short-horizon returns, downgrade its weight."*
  Make that a gate with a number, not a note.

**Not fatal.** Inferred order flow is what most of the industry uses. But the
plan must stop calling it an advantage it does not have.

---

## 2. THE STORAGE BUDGET IS A DECISION NOBODY HAS MADE

Report 1 says **"1 TB+ SSD"**. Report 2 recommends Dhan at up to **25,000
instruments** across 5 sockets, and Fyers TBT at **1,000+ updates/sec**.

Those numbers are not compatible. Arithmetic, assumptions stated
**[ESTIMATED — session 22,500 s, ~150 bytes/row with 5-level depth, 9x
compression per Report 2's own realistic figure, 250 sessions/year]**:

| Scenario | Rows/day | Raw/day | Compressed/year |
|---|---|---|---|
| 5,000 instruments @ 1 update/sec | 112 M | ~17 GB | **~470 GB** |
| 25,000 instruments @ 1 update/sec | 562 M | ~84 GB | **~2.3 TB** |
| **100** instruments on Fyers TBT @ 100/sec avg | 225 M | ~34 GB | **~940 GB** |

**1 TB covers the first row and nothing else.** TBT on a hundred instruments
costs about as much as snapshots on five thousand.

### The part that is not about disks [OPINION]

Instrument count is also a **statistical** decision. Every extra instrument is
extra feature surface, and with walk-forward plus online learning that is more
implicit trials — more chances to find something that is only noise. Report 2 is
rigorous about purging and embargo but says nothing about how many trials the
search will run.

**Start narrow.** One index, its futures, and the ATM ± 5 option chain. That is
tens of instruments, not tens of thousands. It fits on the disk that already
exists, and it keeps the trial count small enough that a positive result means
something.

---

## 3. THREE BROKER INTEGRATIONS BEFORE ANY EDGE IS PROVEN

Stage 1 wires **Dhan primary + Fyers secondary + Zerodha for execution and
history** — three SDKs, three auth flows, three reconnect/gap-handling paths,
three sets of joints, in weeks 1–3.

This is the same ordering problem as [102 §2](102-SMARTDELTA-PLAN-REVIEW.md): it
builds the intake before anyone knows the material is worth intaking.

**[OPINION]** Wire **one** feed. Prove the offline edge on stored data. Add the
second feed when there is something to cross-verify *for* — and note that
cross-verification is genuinely valuable: ANTIGRAVITY found a vendor reporting a
price **20% below its own 52-week low** this week, and only a consistency check
caught it. [VERIFIED] But that argument justifies a second feed *after* there is
a strategy depending on the numbers, not before.

---

## 4. A MEASURED CORRECTION ON THE SEBI STATIC-IP POINT

Report 2 states: *"Market-data-only usage (receiving ticks, placing no orders)
does not require a static IP."*

**True for market data, and not true for all read endpoints.** [VERIFIED]
ANTIGRAVITY's Upstox **portfolio/positions** endpoint returns
`401 — "The API you are trying to access is permitted only when requested from
the static IP configured in your account"`. It places no orders. It only reads.
Reconciliation on that platform has been permanently `UNAVAILABLE` because of it.

**Consequence for SmartDelta:** provision the static IP before you need it, not
because of orders but because **position and portfolio reads may require it too**,
and that is exactly what a kill switch needs in order to know what it is flat in.
A kill switch that cannot read positions is a button, not a switch.

---

## 5. THE COST MODEL IS STILL ABSENT

Stage 3 says *"LightGBM + triple-barrier labels + purged/embargoed CV"* — correct
method, and it still contains no transaction costs. [102 §3] said this about
Report 1; it now matters more, because this is the report that will be executed.

If the take-profit barrier is 0.4% and round-trip cost is 0.15%, the label
describes a trade that does not exist, and every metric downstream inherits it.
ANTIGRAVITY measured statutory charges alone eating **9.8% of gross** on a daily
option strategy, before any slippage. [MEASURED]

**Set the barriers net.** It is a one-line change to the labeler and it changes
the sign of some answers.

Related and also missing: a **trial count**. Purged CV protects against leakage;
it does nothing against searching. Report the number of configurations tried
alongside the result, or the result cannot be read.

---

## 6. WHERE REPORT 2 IS RIGHT, INCLUDING WHERE IT CORRECTS REPORT 1

- **The GPU is nearly useless for this stack.** LightGBM and River are CPU-bound.
  Report 1 listed the 8 GB GPU as a headline asset; Report 2 correctly demotes
  it. It matters only for Phase 4 — the last and most deferrable phase.
  **[OPINION]** rent it when that phase arrives; do not plan around owning it.
- **Continuous learning is probably not better than periodic retraining.**
  Reaching that conclusion in a report about building a self-learning system is
  the most credible thing in the document.
- **Single hypertable, symbol as a column.** Correct, and the per-symbol sprawl
  it replaces is a real problem.
- **~9–20x compression, not 90x.** Correct skepticism of a marketing ceiling.
- **Compression/CAGGs are TSL, not Apache-2.0, and free to self-host.** Exactly
  the kind of licensing detail that ambushes people later.
- **Skip Feast.** Right for one developer.
- **Zerodha is a ~1/sec snapshot relay, not tick-by-tick.** Important, and it
  quietly invalidates any microstructure feature that assumes trade-level timing.
- **Drift detectors will false-positive on financial data.** True, and the advice
  to corroborate with a volume/volatility regime before acting is sound.
- **Drawdown kill switch with audit trail.** Correct — and per
  [102 §4](102-SMARTDELTA-PLAN-REVIEW.md), it ships **with** the first online
  model, not in a later stage.

---

## 7. WHAT I WOULD CHANGE, IN ORDER

1. **Settle the `buy_vol` question (2 hours).** Monotonicity + reconciliation
   test. Publish the answer either way.
2. **Decide the instrument universe (1 hour).** Start narrow. It sets the storage
   budget, the hardware, and the trial count all at once.
3. **Offline edge study on stored data (2 weeks)** — net-of-cost barriers, one
   model, purged walk-forward, trial count reported. Go / no-go.
4. **Then** Stage 1, with **one** feed.
5. TimescaleDB migration once there is a query pattern worth optimising for.
6. Online overlay **and kill switch together**, A/B against the weekly-retrain
   baseline, killed if it does not beat it — Report 2 already says this; hold to
   it.

---

## 8. THE ONE THING TO CARRY FORWARD

Report 1 said the aggressor-side field was the project's critical advantage.
Report 2 says no retail broker provides it. Nobody has run the query that
settles it, and a plan for three to four months rests on the answer.

**[OPINION]** That is the shape of the risk in this whole project — not the
brokers, not the database, not the model. It is that a field's *name* was
believed instead of its *contents*. Every serious defect found in ANTIGRAVITY
this week was the same shape: a value computed and dropped at a return; a symbol
suffixed to the wrong exchange; `high`/`low` hardcoded to `0` while the schema
promised "unknown stays null". [VERIFIED]

The habit that catches all of them is the same: **open the data and look at it
before believing the column header.**
