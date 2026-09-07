# 102 — Architectural Review: the SmartDelta AI Requirements Report

Reviewed 2026-09-02. This is a review of a plan for a **different system** from
ANTIGRAVITY PRO. Where the two are confused, this document says so.

Grades: **[MEASURED]** a number from a command run here · **[VERIFIED]** ran it
and read the output · **[UNVERIFIABLE]** claimed in the plan, cannot be checked
from this machine · **[OPINION]** judgement. Never merged.

---

## 0. THE SHORT VERSION

The plan is competent. Triple-barrier with embargo, ADWIN drift detection,
read-only restricted Postgres MCP, and *"LLM explains, the model predicts"* are
all correct calls that most retail projects get wrong.

It has one structural flaw and one omission, and both are load-bearing:

- **It builds the factory before assaying the ore.** Three to four months of
  infrastructure are scheduled before anyone knows whether the tick data contains
  edge. The historical data to answer that already exists.
- **There is no cost model anywhere in it.** Not in the labeling, not in the
  validation, not in the metrics. For an intraday tick strategy that is not a
  detail — it decides the sign of the answer.

Both are fixable by reordering, not by rebuilding.

---

## 1. WHAT I CANNOT VERIFY, AND WHY IT MATTERS MOST

Every row in the plan's §1.1 is marked ✅ Have. **None of it is checkable from
here** [VERIFIED]: this repository has no Postgres driver (deps are `cors,
dotenv, express, node-fetch, redis, ws, yahoo-finance2`), no depth ladder (leg
fields stop at `bid, ask, bidQty, askQty`), no `buy_vol`/`sell_vol`, and no tick
storage. SmartDelta is a separate system. **[UNVERIFIABLE]** for all of §1.1.

That is not a formality. The entire schedule rests on one unmeasured sentence:
*"Data layer 90% ready che."*

In ANTIGRAVITY, the same sentence would have been written a month ago, and every
part of it would have been wrong in a way that only measurement exposed
[all VERIFIED]:

- Raw response bytes were **never persisted** until 2026-08-12 — the capture
  called `r.json()` and discarded the original.
- The archive was **deleting itself**: a retention loop capped the option-candle
  store at 40 files and had been silently dropping the oldest.
- The first **~183 minutes of an average session were missing**, on 17 of 19
  measured days — a scheduled task that failed every morning with win32 4320.
- Not one stored row carried a **contract identity**: no expiry, no instrument
  key. Two live series were indistinguishable, permanently.

Every one of those looked like ✅ Have from the outside.

### The measurement that must happen before Phase 0

Cheap, and it either de-risks the plan or changes it:

1. **Rows per symbol per day**, and the distribution — not the total.
2. **Session coverage**: first and last tick per day against 09:15 and 15:30.
   Plot the gaps. A feed that starts at 09:35 has no opening auction.
3. **Gap census**: the largest inter-tick gap per symbol per day.
4. **Does `buy_vol + sell_vol` reconcile to total volume?** If it does not, the
   "true aggressor side, no Lee-Ready guessing" advantage is not what it looks
   like — and that claim is the plan's stated centrepiece.
5. **Is depth 5 levels on every tick, or only sometimes?** Partial depth silently
   breaks OFI and microprice.
6. **Are the Greeks vendor-supplied or computed?** If computed, by whom, with
   what rate and what time-to-expiry. A model output presented as an observation
   is the quietest lie a dataset can tell. ANTIGRAVITY has `ivSource` marking
   this for IV and *still* has no marker on delta/gamma/theta/vega.

Two days of work. It decides whether the other three months are worth starting.

---

## 2. THE STRUCTURAL FLAW: EDGE IS NEVER TESTED UNTIL MONTH THREE

Phases 1→5 are: ingestion, features, database, online learning, knowledge base,
LLM, production. **Every one is capability. None is validation.**

The plan's Phase 2 includes triple-barrier labeling and walk-forward — good — but
they arrive after the WebSocket layer, the TimescaleDB restructure and the
streaming feature engine. That ordering assumes the answer.

**The historical data already exists.** An offline study needs no WebSocket, no
TimescaleDB, no Redis, no MCP, no LLM, and no GPU.

### Proposed Phase −1: the assay (2 weeks)

- One symbol family, one horizon, stored data only.
- Triple-barrier labels set in **net** terms (see §3).
- **One** LightGBM. No online learning, no meta-labeling, no drift detection —
  those add trials, and trials are the thing being counted.
- Purged walk-forward with embargo.
- Report: net expectancy, hit rate, **and the number of configurations tried**.

If it clears, the rest of the plan is justified and better targeted. If it does
not, three months were saved.

### Why this is not pessimism — it is measured

From ANTIGRAVITY, on **real NSE bhavcopy, 128 expiries, 1,280 trades**
[all MEASURED]:

| Finding | Number |
|---|---|
| Option **buying**, expiry day | 28.6% win, PF 0.73, **−₹8.01 L** |
| Option **selling**, same trades | 71.0% win, PF 1.30, +₹6.58 L |
| Selling's t-statistic on the **correct unit** (128 expiries, not 1,280 trades) | **2.04** |
| What a naive per-trade t-test would have reported | **~6.5** |
| Share of profit from the best 10 of 128 expiries | **77%** |
| Given back in the 5 worst expiries | **61% of everything** |
| Cost drag on the selling side | **9.8% of gross** |
| Inflation from a **one-line** look-ahead in strike selection | **639%** |
| Brier score of the platform's displayed probabilities | **0.2969** (coin flip = 0.25) |

The last row is the one to sit with. A live system displaying confident
probabilities scored **worse than a coin flip**, and nothing in the product said
so until a gate was built that measured it.

**[OPINION]** More sophisticated machinery on the same market does not create
edge. It creates more convincing ways to find noise. LightGBM plus River plus an
LLM is a great deal more machinery.

---

## 3. THE OMISSION: NO COST MODEL

Searched the plan: brokerage, STT, exchange transaction charge, stamp duty, GST,
slippage, and market impact appear **nowhere**. Not in labeling, not in
validation, not in the success metric.

This is fatal for a tick-horizon strategy, because costs scale with trade count
and tick strategies trade most.

- ANTIGRAVITY measured **9.8% of gross** eaten by statutory charges alone on a
  *daily* option strategy — before slippage, which it does not model either.
- STT falls on the **sell side only**. On a short, that is the *entry*. Applying
  it to the exit understates seller costs precisely when the seller is winning —
  a mistake made and caught in that codebase this week.

**What to change:** the triple barrier must be set in net terms. If the take
barrier is 0.4% gross and round-trip cost is 0.15%, the label is describing a
trade that does not exist. Every metric downstream inherits it.

**Also missing: multiple-testing discipline.** Walk-forward + a wide feature set
+ online learning + drift-triggered retraining is a large, mostly implicit
number of trials. There is no mention of counting them, of a deflated Sharpe, or
of probability of backtest overfitting. The measured lesson from ANTIGRAVITY: a
t of 1.99 chosen from ~30 attempts is the best of a pile of noise, not a finding.

---

## 4. THE ROADMAP CONTRADICTS ITS OWN WARNING

Critical Warning #4 says: *"kill switch vagar self-learning system na chalavo"*.

The roadmap puts online learning with ADWIN in **Phase 2** and the kill switch
and monitoring in **Phase 5** — roughly three months apart.

**[OPINION]** The kill switch is not a production feature. It is part of the
first online model, and it ships in the same commit. A system that learns from
its own output and has no detector is exactly the thing the warning describes.
Nothing about that changes because the phase label says "Phase 2".

The same applies to the accuracy monitor: an online learner without live scoring
is not measurable, and an unmeasurable learner cannot be said to be working.

---

## 5. WHERE THE PLAN IS RIGHT, AND SHOULD NOT BE WATERED DOWN

Credit where it is due — these are the calls most projects get wrong:

- **`buy_vol` / `sell_vol` per tick.** If it reconciles (§1, item 4), it is a
  genuine structural advantage. Lee-Ready misclassifies a meaningful share of
  trades, and every order-flow feature inherits that error.
- **Triple-barrier with embargo.** Correct, and the embargo is the part people
  omit.
- **ADWIN / River for drift.** Right tool for a regime that visibly changes.
- **Postgres MCP `--access-mode=restricted`, read-only user, never production.**
  Correct, and the warning is well placed.
- **Custom MCP tools with the same names and signatures as the fine-tuning
  examples.** This is the sharpest insight in the document. Tool-name drift
  between training and serving is a real and under-discussed failure.
- **"LLM ne numeric prediction mate na vaparo — LightGBM/River j prediction kare,
  LLM fakt explain kare."** The single best line in the report. Hold it.
- **Cost realism.** Correct that time, not money, is the constraint.

---

## 6. SMALLER FLAGS

| Claim | Comment |
|---|---|
| Base model "**Qwen3.6 8B**" | **[UNKNOWN]** — I am not aware of a model by that version number. Verify the exact identifier before planning around it; the plan should not depend on a name nobody has checked. |
| 8 GB GPU for 8B QLoRA | Feasible in 4-bit, but **sequence length will bind before parameter count does**. Checklist reasoning examples are long. Measure token lengths of 10 real examples before fixing the model size. |
| "50-200 fine-tuning examples" | Low for tool-calling reliability. **[OPINION]** the count is less important than whether every tool in §4.2 appears in the set with its exact signature. |
| "ML gap — 3-5 weeks" | **[OPINION]** enough to build a walk-forward, not enough to know when one is lying. Purging, embargo and leakage are where the time actually goes. Have the first study reviewed by someone who has broken one before. |
| Per-symbol table sprawl → TimescaleDB | Correct direction. Do it **after** the assay — a schema migration for data that may not be used is pure cost. |
| Dash frontend "polling-based, needs fixes" | Fine. It is not on the critical path. |

---

## 7. WHAT I WOULD DO, IN ORDER

1. **Assay the data (2 days).** The six measurements in §1. Publish the numbers,
   including the ugly ones.
2. **Offline edge study (2 weeks).** Stored data, net-of-cost labels, one model,
   purged walk-forward, trial count reported. **Go / no-go.**
3. Only then: ingestion, `SymbolState`, TimescaleDB — now built for a target
   that is known to exist.
4. **Online learner and kill switch together.** Never apart.
5. pgvector knowledge base.
6. **Postgres MCP read-only** — install now if it helps exploration; it is cheap
   and carries no commitment.
7. **Custom SmartDelta MCP — after step 2**, for the same reason ANTIGRAVITY's
   MCP was deferred: wrapping an unvalidated system in a better interface
   spreads the unvalidated surface rather than shrinking it.
8. LLM assistant last, as the plan already has it. Correct.

---

## 8. THE ONE THING TO CARRY OVER FROM ANTIGRAVITY

Not a technique — a habit.

Every defect found in that system this week lived in a **joint**, not a module:
a value computed and dropped at a return; a field present in a response and
discarded on write; a symbol suffixed to the wrong exchange; a variable
undefined inside a route while the whole suite reported green. Seven defects,
seven joints, zero module internals. [VERIFIED]

SmartDelta's plan has more joints than ANTIGRAVITY has: broker WebSocket →
queue → `SymbolState` → TimescaleDB → feature builder → LightGBM → River →
pgvector → MCP → LLM. **Ten hand-offs.** Unit tests on each stage will pass while
the pipeline as a whole is wrong.

Build the end-to-end path with one symbol and one day of data **before** any
stage is finished properly. A thin thread that runs all the way through is worth
more than three finished stages that have never met.
