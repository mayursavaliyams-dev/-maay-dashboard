# 124 — The fossil: where the AI-agents profit came from

Traced 2026-09-09. `agents-engine.js` (the guard) ·
`test/agents-fossil-guard.test.js` (14 assertions).

Answers the first open question of [122](122-WHAT-THE-ENGINES-ACTUALLY-DID.md) §6.

Grades: **[MEASURED]** counted · **[VERIFIED]** observed · **[UNKNOWN]**.

---

## 0. THE ANSWER

**A NIFTY 24000 CE at entry ₹100 has been stuck in
`data/ai-agents-open.json` since July.** It is restored on every boot, managed
against the **live** chain — where that strike is now worth ₹10 — stopped out,
and written to the trades ledger. **Thirty-seven times.** [MEASURED]

Those 37 rows carried **+₹421,393**. The other 99 rows totalled **−₹25,156**.

**The engine looked profitable because of a position that no longer exists.**

---

## 1. HOW IT WAS TRACED

`docs/122` withheld the ledger's total because three plausibility checks failed.
This is what was behind them.

**Step 1 — the profit was in one cell.** [MEASURED]

| | trades | distinct entry prices | total ₹ |
|---|---|---|---|
| NIFTY CE | 61 | **25** | **+408,547** |
| everything else | 75 | all distinct | −12,310 |

**Step 2 — the cell was one position.** All 37 rows share **strike 24000, entry
100, probability 72, openMins 600**, across **27 different trading days**. Every
other row in the ledger has its own values. A probability identical to the digit
across 37 events is not a probability.

**Step 3 — a row contradicting itself.** The newest one, written today:

```
openedAt   2026-09-09T07:00:42Z   →  12:30 IST
openMins   600                    →  10:00 IST
entry 100 · peak 100 · factors null
```

`peak === entry` means the price never once traded above the entry — because the
entry was never real. And **21 of the 37 "opened" outside market hours**, one at
**23:59**. Of the other 90 rows, **none** did.

**Step 4 — the live chain.** [VERIFIED 2026-09-09]

```
live chain ATM      23,450
the stuck position  24,000     — 550 points away
24000 CE ltp now    10.1
recorded entry      100
```

In July, NIFTY was near 24,400: **24000 was the at-the-money strike and ₹100 was
its premium.** The position was real when it opened. The market left, and the
position did not.

**Step 5 — it is still live.** The file grew by one row between its backup and
now, and that row was another fossil close. `data/ai-agents-open.json` at the
time of writing still holds it, with `openedAt` restamped to today.

---

## 2. WHAT WAS AND WAS NOT ESTABLISHED

**Established:** the position is a fossil; it is being repeatedly managed and
closed against a chain from a different market; those closes are the ledger's
entire reported profit; it is still happening.

**[UNKNOWN]:** *why it reappears after each close.* `_ist()` computes `openMins`
from `Date.now()` and cannot return a constant 600, and the entry path is gated
on market hours and a live chain — so the row as written could not have come from
`_enter` today. Something re-creates or re-persists it, and **that step has not
been traced.** No cause is claimed here beyond what was measured.

That is also why the guard below quarantines rather than repairs: a fix aimed at
an untraced cause is a guess with a commit message.

---

## 3. THE GUARD

**A position is checked against the chain it is about to be managed against.** If
its strike is not in that chain, it is not stale data — it is data about a
different market, and managing it produces a fabricated P&L that looks exactly
like a real one.

```
[agents] ORPHANED POSITION — NIFTY CE 24000 @ 100 is not in the live chain
(atm 23450). It is NOT being managed and NOT being closed: closing it would
write a fabricated P&L to the ledger. Reconcile data/ai-agents-open.json by hand.
```

### The hard property: it does not close the position

Auto-closing a fossil is tidier, and it is the same act that produced all 37
rows. Closing writes a number to the ledger. So the position is **held,
quarantined, counted and reported** — and a human decides.

`test/agents-fossil-guard.test.js` §1 asserts that the ledger length does not
change, because that is the decision a later reader would most plausibly reverse.

### Three more properties, each with an assertion

- **It is a state, not a verdict.** Re-evaluated every tick; a chain that does
  contain the strike releases it. A strike outside today's window is not
  permanently wrong.
- **It does not swallow real positions.** A position whose strike *is* in the
  chain is managed normally — proved, or the guard would just be an off switch.
- **The same defect is closed from the other end.** `_enter` now returns `null`
  when the chain's own ATM is missing from its own rows. An entry at a price
  nobody quoted is where a fossil comes from.

`status()` carries `orphans` **even when empty**, because an absent field and an
empty list read the same and only one of them means *checked*.

---

## 4. WHAT ELSE THIS CONTAMINATED

`calibration.js:23` records: *"Measured on data/ai-agents-trades.json,
2026-09-01, 120 closed outcomes."* **The calibration gate has been reading this
ledger**, fossil rows included, and `/api/readiness` surfaces its verdict as the
*Recommendation calibration* check.

That is not re-derived here. It is flagged as the next thing to check, because a
calibration computed over 37 fabricated outcomes is not a calibration.

`bt-paper-audit.js` already withholds the ledger's total, which was the correct
response before the cause was known and remains correct now.

---

## 5. WHAT THE OPERATOR HAS TO DO

**Nothing has been deleted.** `data/ai-agents-open.json` is the user's data and
removing the fossil is a decision, not a cleanup:

1. **Restart the server** so the guard loads. Until then the fossil keeps closing
   into the ledger.
2. **Reconcile `data/ai-agents-open.json`** — the `directional` array holds one
   entry, `NIFTY CE 24000 @ 100`. Removing it is the fix; the guard only stops
   the bleeding.
3. **The 37 rows already in the ledger stay contaminated.** They cannot be
   repaired, only excluded. `npm run audit:paper` withholds the total for exactly
   that reason.

---

## 6. THE GENERAL LESSON, BECAUSE IT IS NOT ABOUT THIS ENGINE

A persisted position is a claim about the world made at a moment that has passed.
Every engine here that restores state from disk makes the same claim, and **none
of the others check it either.**

The specific shape is worth naming: the fossil did not produce an obviously
broken number. It produced **the best-looking number in the project** — 40% win
rate, +₹396,238, profit factor 4.63 — and it was the only figure in this
repository that suggested anything was working.

The thing most worth distrusting was the thing that looked best.
