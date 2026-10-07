# 136 — Does the "will it go up" number mean anything?

Measured 2026-09-11 against `data/opt-low-outcomes.json` (1,000 rows),
`data/signal-outcomes.json` (47), `data/confluence-weights.json` (91). One defect
fixed in `server.js`; `test/opt-low-outcome.test.js` (12 assertions). Suite
**151/151**.

Grades: **[MEASURED]** counted this run · **[VERIFIED]** observed ·
**[UNKNOWN]** not established. Never merged.

---

## 0. THE INSTRUCTION

> *Check the status first. Make it clear to yourself, then move ahead. Then fetch
> the data. If the data matches, then take the buy decision. First I want the
> full, complete data.*

That is the correct order, and this document is step one of it: **what does the
up/down probability actually show, and has it ever been checked against what
happened?**

The short answer: **it has been recorded and it has been resolved — and
three-quarters of the resolutions were measuring nothing.** That is now fixed for
everything written from here. The data is **not** complete, so by the owner's own
rule we do not proceed to the buy decision.

---

## 1. THERE ARE THREE LEDGERS, AND THEY DISAGREE

| ledger | rows | what it says |
|---|---|---|
| `opt-low-outcomes.json` | 1,000 | the buy-the-low call, per option leg |
| `signal-outcomes.json` | 47 | a stated probability and whether it won |
| `confluence-weights.json` | 91 | a fused score and the trade result |

**This is better than expected.** The machinery to answer the question exists and
has been running. What was missing was anybody reading it.

---

## 2. THE BIG LEDGER WAS MEASURING A RACE THAT WAS ALREADY WON

`opt-low-outcomes.json` holds 1,000 recorded calls; 394 had resolved; **378 of
those "hit a target" — 95.9%.** [MEASURED]

A 95.9% success rate should stop a reader rather than please one.

**The targets are a recovery toward the day's HIGH.** So a leg recorded while it
is *already* high in its own range is given a target1 that sits **below the price
it was recorded at**, and the next poll dutifully reports *"last price reached
target1"*.

| | rows | hit rate |
|---|---|---|
| entry **already at/above** target1 when written | **292 (74.1%)** | **100.0%** |
| entry genuinely below target1 | 102 | **84.3%** |

A real example from the file: entry ₹24, day low ₹11.80, day high ₹24, target1
₹16.68. The leg was recorded at its own high. It had already "hit".

### Fixed, in the resolver

`_resolveOptLowOutcome` now returns **`NOT_A_TEST`** for such a row, checked
**before** the target branches and **before** the stop branch, so it is folded
into neither hits nor misses. It is neither: nothing was risked and nothing was
forecast.

**Nothing on disk was rewritten.** The 292 rows still carry the hit they should
not have. Rewriting the owner's ledger is a decision, not a cleanup, and the test
asserts the debt rather than hiding it.

---

## 3. ON THE ROWS THAT WERE REAL TESTS, THE NUMBER IS ORDERED BUT WRONG

The 102 genuine setups, bucketed by the probability the system stated:

| stated probability | n | actually hit |
|---|---|---|
| 0 – 9% | 33 | **75.8%** |
| 10 – 19% | 16 | 87.5% |
| 20 – 29% | 23 | 82.6% |
| 30 – 39% | 15 | 86.7% |
| 40 – 49% | 8 | 100.0% |
| 50 – 59% | 7 | 100.0% |

**The ordering is right — higher stated, higher actual — and the level is wrong by
sixty to seventy points.** The system is not confused about which setups are
better. It is drastically underconfident about all of them.

And the consequence is visible in the labels: **98 of the 102 genuine setups were
labelled `AVOID`**, and 84% of them reached their first target. Across the whole
file, 946 of 1,000 calls are `AVOID`.

**Two cautions, and they matter more than the table.** [UNKNOWN]

- *"Hit"* means the polled price touched target1. Whether a real trade would have
  been filled there, and whether the stop was touched first inside the same
  minute, is not established — the same sampling limit as `docs/130`.
- **The ledger covers two days.** 2026-09-09 and 2026-09-10. Two days is an
  anecdote. The test asserts this and is written to **fail on purpose** once
  enough days exist that a proper calibration check has to be written.

---

## 4. THE OTHER TWO LEDGERS: ONE CALIBRATED, ONE NOT, BOTH LOSING

### `signal-outcomes.json` — 47 rows [MEASURED]

| stated | n | actually won |
|---|---|---|
| 50 – 59% | 3 | 33.3% |
| 60 – 69% | 30 | **73.3%** |
| 70 – 79% | 14 | **71.4%** |

**This one is genuinely well calibrated.** Say 70%, get 71%. That is rarer than it
sounds and it is the best evidence in this repository that the scoring machinery
works.

**And it still lost money: net −₹1,295 over 47 rows.**

Winning 70% of the time and losing overall means the losses are larger than the
wins. That is the classic short-premium shape, and it is exactly what the
Deflated Sharpe test in `docs/104` penalised hardest.

### `confluence-weights.json` — 91 rows [MEASURED]

26 wins, 65 losses — **28.6%** — and **net −₹24,566.** Not calibrated, not
profitable, and the largest single measured loss in the system.

---

## 5. SO WHERE DOES THAT LEAVE THE QUESTION

**Does the up/down number mean anything?**

- **Yes, as an ordering.** Higher stated probability really does mean higher
  observed success, in both ledgers that can be checked.
- **No, as a number.** In the low ledger it understates by 60-70 points. A 5%
  reading meant 76%.
- **And ordering is not profit.** The one ledger that is well calibrated still
  lost money, because being right often says nothing about being right *big*.

**None of it is decision-grade yet**, and the reason is not the model. It is that
the ledger covers two days and, until today, three-quarters of what it recorded
was not a test.

---

## 6. WHAT HAS TO BE TRUE BEFORE THE BUY DECISION

In the owner's own order — full data first, then decide.

1. **The resolver defect is fixed.** Done. Every row written from now is either a
   real test or is marked as not one. Without this, waiting produces 74% noise.
2. **The capture has to reach 90%.** It is at 32.3% of attempted slots across 25
   days; one day has exceeded 90% (`docs/134`). A "low" measured through a
   two-thirds-empty recorder is not the low, and every one of these calls is
   built on the low.
3. **Thirty resolved days, not two.** At roughly 50 genuine tests a day this is
   weeks, not months, and it costs nothing but leaving the machine running.
4. **Then re-read this table.** If the ordering survives and the level can be
   recalibrated, the number becomes usable. If it does not, we will know that too,
   and cheaply.

**Only after 2 and 3 does the buy decision have anything to stand on.** Everything
measured so far — buy-low at −₹36.4 a trade, confluence at −₹24,566, signals at
−₹1,295 despite 70% accuracy — points the same way, and none of it is strong
enough to be final on this much data.

---

## 7. WHAT THIS DOCUMENT DOES NOT ESTABLISH

- **[UNKNOWN] Whether the 84.3% survives execution.** Touching a price is not
  being filled at it, and stop-before-target ordering is not resolved.
- **[UNKNOWN] Whether two days generalise.** Both were SENSEX-heavy and one was an
  expiry, the worst day for the underlying high/low data (`docs/130`).
- **[UNKNOWN] Why the probability understates so badly.** The model was not
  inspected here; only its output was scored.
- **The 292 rows already on disk are still wrong.** Left deliberately.
