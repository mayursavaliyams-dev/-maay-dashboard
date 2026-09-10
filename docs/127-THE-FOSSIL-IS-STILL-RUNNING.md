# 127 — The fossil is still running, and the guard was looking at the wrong thing

Built 2026-09-09. `bt-paper-audit.js` (two new checks), `agents-engine.js` (a
refusal at the write), `test/ledger-impossible.test.js` (19 assertions).
Suite **142/143** — the one failure is the capture ratchet, unrelated.

Follows [124](124-THE-FOSSIL.md), which found this and fixed the wrong invariant.

Grades: **[MEASURED]** counted from the live file · **[VERIFIED]** observed.

---

## 0. IT NEVER STOPPED

`docs/124` traced a NIFTY 24000 CE at entry ₹100 stuck in the AI-agents book,
reopened and closed 37 times, carrying the engine's entire apparent profit. A
guard was added. Measured again today: **[MEASURED]**

| | |
|---|---|
| closed rows in `data/ai-agents-trades.json` | **136** |
| rows sharing entry `100`, strike `24000`, openMins `600`, probability `72` | **37** |
| distinct days they span | **25** |
| **P&L those 37 carry** | **+₹4,21,393** |
| **P&L the other 99 carry** | **−₹25,156** |
| **written today** | **2** |

The engine's headline profit **is** the cluster. Remove it and the engine is a
loser. And it is not history: two more were written today.

---

## 1. WHY THE EXISTING GUARD PASSED IT

`agents-engine.js` already quarantines a position whose strike is absent from the
live chain:

```js
const known = (chain.rows || []).some(r => Number(r.strike) === Number(pos.strike));
```

**NIFTY 24000 is not absent.** Spot is 23,431 and the ATM is 23,450; a strike 550
points away sits comfortably inside the chain. So the guard passes, the position
is managed against a live quote of ₹16.5 against an entry of ₹100, and the close
is written.

**Presence in the chain was the wrong invariant.** The fossil was never a missing
strike — it was a *stale entry price* on a strike that still exists.

---

## 2. THE INVARIANT THAT DOES CATCH IT

Four fields identical across a large share of a ledger, over weeks:

> `entry`, `strike`, `openMins`, `probability` — all four the same on 37 of 127
> rows, across 25 distinct days.

One repeated entry price can be a round number in a thin book. Four fields frozen
for five weeks is **one position reopened, not thirty-seven trades**, and
`checkFrozenFields` says exactly that rather than calling it an anomaly.

It is a *shape* check, so it needs a share of the ledger and a spread of days
before it will speak — a handful of identical rows on one morning is a busy
morning. Asserted both ways: a ledger of genuinely different trades is not
flagged, and five rows are not enough.

---

## 3. THE CHECK THAT CORRECTED ME

While investigating, the cluster's timestamps read as *"opened 18:31, closed
09:31"* and *"opened 23:15, closed 09:41"* — an exit before its own entry, which
would have been a second and more damning finding.

**That reading was wrong.** It compared the time of day and dropped the date.
Those are overnight holds: forward in time, and perfectly ordinary.

`checkTimeOrder` compares whole timestamps and **finds nothing in this ledger**,
which is the correct answer. It is kept anyway — the impossibility is real, the
repository had no check for it, and it is asserted against synthetic rows so it is
not a check that can never fire. The comment above it records the correction
rather than the claim I nearly published.

---

## 4. REFUSED AT THE WRITE, NOT REPAIRED IN A REPORT

A report can only describe a ledger it has already been handed. So the causality
check also sits in `agents-engine._close`, where the record is made:

- a close whose `exitAt` does not follow `openedAt` is **refused** — nothing is
  written
- the position is **quarantined**, not deleted, so a human sees it
- it stays **open**: deleting it would hide the thing that needs reconciling

It is refused rather than corrected because a close with an impossible timestamp
cannot be repaired into a real one — the P&L attached to it is as unexplained as
the timestamp. That is the same choice `docs/124`'s guard made, for the same
reason: an automatic fix here writes a number nobody can trace.

---

## 5. WHAT THIS DOES NOT DO

- **It does not clean the 136 rows.** The 37 are still in
  `data/ai-agents-trades.json` and still in every total computed from it.
  `npm run` audit surfaces them with the P&L they carry; removing them is a
  decision about someone's records, not a bug fix, and it is the owner's.
- **It does not stop the position being reopened.** The frozen-field check is an
  audit over a written ledger; the causality check only fires on an impossible
  timestamp, which this cluster does not have. **The mechanism that reopens it is
  still unexplained** — `_enter` computes strike and entry from the live chain and
  cannot produce 24000/100, and `_close` copies `openedAt` from the position
  unchanged. Where the frozen fields survive a restart is the next thing to find.
- **`calibration.js` still reads the contaminated ledger.** `docs/124` §
  flagged that its "120 closed outcomes, predicted ~68%, observed 42.5%, Brier
  0.2969" was computed over these rows. That has not been re-derived.
- **No edge is claimed or denied by this document.** It is about whether a number
  describes something that happened.
