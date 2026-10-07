# 162 — The stock-option monitor: what moved, and what is scheduled to

2026-09-16. The owner asked for an F&O monitor built around **stock options**:
one view that shows which single-stock option has had movement, with its full
detail, and which one is *about to*. This is what was built, what it is allowed
to claim, and the one thing that stops it working today.

Grades: **[MEASURED]** counted · **[VERIFIED]** asserted by a test or observed ·
**[OPINION]** a disclosed judgement · **[UNKNOWN]** not establishable here.
Never merged.

---

## 1. Two questions, answered by different evidence, never merged

| | MOVED | COMING |
|---|---|---|
| asks | which option has already moved | which stock has a catalyst scheduled |
| evidence | two readings of the **same contract** | the exchange's board-meeting filings |
| is it a prediction? | no, it is arithmetic | it is a likelihood of the **day** |
| basis | the option chain, swept every ~15 min | measured **2.50×** lift, 95% CI 1.71×–3.68× (corrected 2026-09-16; docs/160 first published 4.4×/6.3σ in-sample) |
| says the size? | yes, it is the measurement | **no** — median meeting day moves 1.33% |
| says the side? | yes, per leg | **no** — 9 up / 6 down of 15 |

They sit side by side and are never added together. A symbol can appear in both,
and the row says so.

## 2. MOVED — ranked on the premium, not on the stock

`stock-moments.js` already answered "is this STOCK having its moment" from
price, volume and chain confirmation. That is a different question. A stock up
2% can leave its call up 60% or down 10% depending on where the strike sits and
what implied volatility did. **The owner trades the option, so the list is
ranked on the option.**

Per symbol the monitor reports, each with its source:

- ATM call and put **premium**, and the change since the day's first sweep and
  since the previous sweep
- the **bid-ask spread** on both ATM legs
- ATM chain open-interest change, ATM implied-volatility change
- the underlying's own move, marked as context
- lot size, PCR, max pain, and the F&O ban flag

### What had to be added first [VERIFIED]

The chain record carried open interest, volume and implied volatility deltas but
**not the premium** — so "the option moved" could not be said at all, only "open
interest moved". Two additions:

- `atmCeLtp`, `atmPeLtp`, `atmCeSpreadPct`, `atmPeSpreadPct` on every record.
- `dayFirst`: the store kept only the newest record, so the only comparison
  available was "since the previous sweep", which is ~15 minutes and misses the
  move. The first good record of each day is now retained.

## 3. The five rules that keep it honest [VERIFIED by `test/stock-option-movers.test.js`, 25 assertions]

**3.1 A strike roll is not a price move.** When the spot crosses to the next
strike the ATM moves with it, and "20 → 40" is then two different contracts. No
holder of either one saw that. The percentage is **null**, and the row states
`the ATM strike moved 1000 -> 1100, so these are two different contracts`.

**3.2 A percentage on a tiny premium is noise.** 0.40 → 1.20 is +200% on a
contract nobody can exit at size. Premiums under the floor (default 2) get no
percentage, and the floor is named on the row.

**3.3 The spread travels with the move.** A 25% move on a 30%-wide quote is not
a 25% gain. Both ATM spreads are carried beside the move with that rule stated.

**3.4 "No sweep has run" is printed as itself.** The store fills only inside the
live server during market hours. A process that has just started has read no
chain at all, so the panel says *"The option chain has not been read even once
in this process, so this is not 'nothing moved'."*

**3.5 An unreadable chain is UNEVALUABLE, not QUIET.** A symbol whose chain
failed carries the broker's own reason and is counted apart.

Thresholds — 20% since the day's first sweep, 10% since the previous one,
premium floor 2 — are **judgements, disclosed on every response**, with no
measured false-positive rate. [OPINION]

## 4. COMING — one measurement, and what it refuses to say

From `catalyst-calendar.js` (docs/160): NSE board-meeting intimations for F&O
names, with the notice each gave. Measured 2026-07-01 → 09-16:

| | symbol-days | moved ≥5% | |
|---|---|---|---|
| board-meeting days | 213 | 15 | **7.04%** |
| every other stock, same dates | 7,426 | 119 | **1.60%** |

> **CORRECTED 2026-09-16.** The table above is the in-sample window only. On a
> 2026-04-01..06-30 holdout the same method gave 5.12% vs 3.07% = 1.67× at
> 1.7σ, not significant. Pooled, the honest figure is **2.50× (95% CI
> 1.71×–3.68×, z = 4.76)**. Derive it with `node bt-calendar-lift.js`.

**2.50× lift, z = 4.76**, controlled against the same dates so it is not
measuring results season. Every row carries those numbers — passed through from
the calendar rather than restated, so a corrected constant reaches the panel —
and the sentence *"the DAY is more likely to be big. Not the size and not the
side."*

The notice problem is stated on the panel: of 95 forward rows, **69 gave 0–2
days of notice**. This is a two-day alarm, not a quarterly map, so an empty list
usually means "nothing filed yet", and the panel says that rather than implying
a quiet week.

## 5. Where it appears

- **`GET /api/stock-options/movers`** — `{ moved, coming, sweep, quotes }`, with
  `limit`, `days`, `verdict` and threshold overrides as query parameters.
- **`public/fo-monitor.html`** — a card in the left column, two lists side by
  side, five rows each, with the thresholds and the measured basis printed
  underneath. Measured at 2560×1330: **no vertical scroll, no horizontal
  scroll, no clipped region**. [VERIFIED, `tools/ui-measure.js`]
- Nothing new polls. The movers list is computed from the store on demand, so it
  is never staler than the last sweep, and no timer was added.

## 6. The one thing stopping it working today

**`data/stock-options/` has never been written and the store is empty.** The
sweep runs only inside the live server process, and the bot has not been
restarted since it was wired on 2026-09-15. Until it is restarted:

- MOVED will correctly report "no sweep has run" and list nothing.
- COMING will work as soon as the hourly F&O scan refreshes the calendar.

This is also true of three live defects fixed on 2026-09-16 (docs/161 §2): the
`'ban'` substring, alias rows matching without word boundaries, and the
lagging-headline rule. **A restart is the single action that turns all of this
on.**

## 7. State

Suite **171/171**. `test/stock-option-movers.test.js` 25 assertions,
`test/stock-options.test.js` 29, `test/catalyst-calendar.test.js` 42. Page
measured clean. 168 files staged, **nothing committed**.
