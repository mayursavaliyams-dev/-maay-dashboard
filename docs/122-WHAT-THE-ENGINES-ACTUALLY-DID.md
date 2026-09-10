# 122 — What the engines actually did

Measured 2026-09-09 from `data/`, with `npm run audit:paper`.
`bt-paper-audit.js` · `test/bt-paper-audit.test.js` (30 assertions).

Grades: **[MEASURED]** counted · **[VERIFIED]** observed · **[UNKNOWN]**.

---

## 0. WHY THIS EXISTS

The feedback was fair: after everything built this week, nothing had produced a
clear result. The system had become very good at saying *"I don't know"* —
`UNAVAILABLE`, `UNCALIBRATED`, `WAIT`, 0 of 13, 0 of 30 — and had never once said
anything useful.

But there was an answer available and nobody had asked for it. **221 closed paper
trades were sitting in `data/`, every one carrying a `pnl` and a `charges`, and
they had never been added up.**

Adding them up takes ten lines. What happened when they were added up is why the
tool is longer than ten lines.

---

## 1. THE ANSWER

| engine | trades | win % | total ₹ | mean ₹ | median ₹ | PF | verdict |
|---|---|---|---|---|---|---|---|
| `ai-agents` | 136 | 40.4% | **withheld** | +2,914 | −511 | 4.63 | **UNTRUSTWORTHY** |
| `strangle` | 27 | 25.9% | **−5,140** | −190 | −94 | 0.07 | MEASURED |
| `trend-ride` | 49 | 22.4% | **−2,518** | −51 | −61 | 0.37 | MEASURED |
| `gamma-blast` | 9 | 33.3% | **−2,294** | −255 | −535 | 0.47 | MEASURED |

**Three of the four engines are measurable, and all three lose money.**
Combined, they are **−₹9,952 over 85 paper trades.** [MEASURED]

The fourth appeared to have made **+₹396,238**. That total is **withheld**, and
the rest of this document is why.

---

## 2. WHY THE PROFITABLE ONE IS WITHHELD

`ai-agents`: mean **+2,914**, median **−511**.

A mean that far above the median means a handful of rows carry everything — and
those are the rows to distrust first, not last. Split by instrument and side:

| | trades | distinct entry prices | total ₹ |
|---|---|---|---|
| **NIFTY CE** | 61 | **25** | **+408,547** |
| everything else | 75 | all distinct | **−12,310** |

Every profit in the ledger is in one cell, and that cell is the only one where
entry prices repeat.

**Three checks fail:** [MEASURED]

1. **`repeated-entry-price`** — `entry` is exactly `100` in **37 of 127** rows
   that have one, while **90 other prices occur exactly once**. A repeated
   identical option premium is not a market distribution. Those 37 rows carry
   **+421,393**. Remove them and the other 99 trades total **−25,156**.
2. **`target-overshoot`** — **23 of 37** `TARGET` exits booked at more than 1.5×
   the engine's own stated **+40%** target. `exit/entry` runs from **1.40× to
   6.92×**, median **2.79×**. A row that says `TARGET` should have booked at the
   target. Those rows carry **+442,208**.
3. **`malformed-rows`** — 9 rows carry `side: undefined` and `entry: NaN`.

So the total is not reported. **A P&L computed from rows that cannot be real is
worse than no P&L: it is a number someone will act on.** The raw figure is still
computed and carried in the payload, but `reportedTotal` is `null` and the
verdict travels with it.

### What this does NOT say

It does not say the engine is fraudulent or that the data was fabricated by
anyone. The 37 rows are spread across **27 distinct trading days**, so they are
not a seeded block. The most likely reading is a defect in how the entry premium
was captured for NIFTY CE — but **that has not been traced, and no cause is
claimed here.** `agents-engine.js:570` reads `Number(row?.ce?.ltp || 0)` from the
live chain and refuses to open if it is not `> 0`, so the value did come from
somewhere; where, is [UNKNOWN].

---

## 3. A FALSE POSITIVE, CAUGHT ON THE FIRST RUN

The first version of `checkMalformed` required an `entry` and a `side` on every
row. **A condor has four legs and therefore neither** — they live per leg. So it
condemned all **27 strangle trades** and withheld the result of the one engine
with a claimed edge, for a reason that was mine and not the ledger's.

Ledgers now declare `legs: 'multi'`, and the exemption covers `entry` and `side`
only — a multi-leg row still needs a usable P&L. `test/bt-paper-audit.test.js` §3
pins all three halves of that, including that the same rows ARE malformed when
the ledger is declared single-leg, so the exemption cannot spread by accident.

---

## 4. FOUR VERDICTS, AND NONE OF THEM IS A ZERO

| verdict | meaning |
|---|---|
| `MEASURED` | the rows look like trades, and here is the total |
| `UNTRUSTWORTHY` | the rows contain an impossibility; the total is **withheld** |
| `EMPTY` | there is nothing to measure. **Not a zero P&L** |
| `UNREADABLE` | the file could not be read. **Not an empty ledger** |

**Concentration alone never withholds a total.** Five rows carrying most of the
profit is a *shape*, not an impossibility, and a convex payoff is allowed to look
like one. It is reported beside the number instead.

---

## 5. WHAT IS NOT CLAIMED

- **No edge is claimed for anything here, in either direction.** These are PAPER
  fills at the chain's LTP: no slippage, no queue position, no partial fills.
- **A paper loss is real evidence of a problem. A paper profit is not evidence of
  an edge.** The asymmetry is deliberate: a strategy that cannot make money
  without paying the spread certainly cannot with it.
- **The three losing engines have small samples** — 27, 49 and 9 trades. No
  t-statistic is quoted, because at n = 9 one would be theatre. What can be said
  is that none of the three has shown a profit, and two of the three
  (`trend-ride`, `gamma-blast`) are directional option *buying*, which
  `project_nifty_directional_no_edge` already measured as a net loser over 1,200
  trades.
- **`strangle` at PF 0.07 over 27 trades is the one worth attention**, because it
  is the strategy the whole product rests on. 27 trades is not a verdict on it.
  It is a reason to look.

---

## 6. THE NEXT QUESTION, AND IT IS ANSWERABLE

Two, in order:

1. **Where did the 37 entry-100 rows come from?** Until that is traced, the
   AI-agents engine has no measurable result at all — it has been running since
   July and produced 136 rows that cannot be totalled. `AI_AGENTS_ENABLED` is
   `true` in `data/config-overrides.json` and it is the only agent system live in
   the running process.
2. **Does the selling edge survive costs on the real archive?** The strangle
   engine's 27 paper trades say PF 0.07. `docs/115` measured the condor at −0.4
   points per expiry on clean data, and this session's own work recorded that
   weekly selling now fails the Deflated Sharpe test at 0.7918 against a 0.95
   threshold. Three independent measurements now point the same way, and none of
   them has been reconciled with the 89%-win backtest the product rests on.

That reconciliation is the thing that would change what to do tomorrow.
