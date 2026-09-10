# 132 — The high/low map: six paths, one record, no provenance

Measured 2026-09-11. `hl-resolve.js` (new) · `test/hl-resolve.test.js` (27
assertions) · two live defects fixed in `server.js`. Suite **148/148**.

Grades: **[MEASURED]** counted · **[VERIFIED]** observed · **[UNKNOWN]** not
established.

---

## 0. THE COMPLAINT, AND WHY IT WAS CORRECT

> *"Clean up the high/low mapping everywhere. It is not understandable at all.
> This is the one thing that has to be made perfect, so that taking trades later
> works properly."*

It was not understandable because there was nothing to understand. **Six
different code paths could set an option leg's high and low. All six wrote the
same record shape. That shape had no field saying which one had written it.**

So a leg reconciled against exchange candles, and a leg sampled once at 09:16 and
never looked at again, were byte-identical to every reader — the page, the Buy
Low entry zone, the sell ladder, the audit, and every historical claim.

`hl-verify.js` already requires the opposite. Its own **COND-2** reads: *"two
honesty tiers, never merged… the UI badge MUST say WHICH tier."* The record threw
the tier away, so no downstream reader could satisfy that requirement even if it
tried.

---

## 1. THE SIX PATHS

| # | path | when it runs | what it writes | seeds hl-verify? |
|---|---|---|---|---|
| 1 | `_updateOptHL` (server.js:943) | every poll, market hours | confirmation-gated extreme | yes |
| 2 | `_restoreOptCandles` (1131, called 1205) | module load | rebuild from `data/opt-candles`, **widens only** | yes (1191) |
| 3 | `_restoreFromRedis` (11623, awaited 11962) | startup, after #2 | **was a blind `.set()`** | **no** |
| 4 | `_backfillOptHLFromDhan` (1391) | **on demand, one strike** | 1-minute candle reconcile | yes (1481) |
| 5 | `_persistOptHLDay` (1031) | end of day | `data/opthl/<date>.json` | n/a — writes to disk |
| 6 | warehouse L2 | derive step | rebuild from mirrored candles | n/a |

Path **1** is a sampler. Path **4** is the only tier that has ever seen *inside* a
minute, and it is reached from **exactly one call site** — server.js:11229, inside
the route that returns the cards for **one strike at a time, on demand**. So most
legs are never reconciled at all. That is the mechanism behind `docs/130`: not
merely "sampling resolution", but a sampler plus an authoritative tier that only
runs for strikes somebody happens to open.

---

## 2. TWO OF THE SIX WERE WRONG

### 2a. The Redis restore destroyed the candle restore, on every boot [MEASURED]

Path #2 runs first, rebuilds the session extremes from the minute candles, widens
only — its own comment says *"a restore must only ever ADD what was lost"* — and
seeds the verifier.

Path #3 then ran, and did this:

```js
_optHL[inst].set(_optHLKey(Number(strike), type), {
  date: rec.date, high: rec.high, highAt: rec.highAt, low: rec.low, lowAt: rec.lowAt,
  ...
});
```

No comparison. No verifier seed. **Redis is a mirror of the sampled tracker.** So
every restart overwrote the wider, candle-derived range with the narrower sampled
one, and left `_optHL` and `hl-verify` holding different numbers for the same leg
— the exact desync the 2026-08-13 note at server.js:858 already records as a
defect.

**This was live, not theoretical.** Redis was probed on 127.0.0.1:6379 and
answered. [VERIFIED]

Fixed: the union is taken, the same rule `bt-hl-audit` uses, and the verifier is
seeded. A seed that fails is **counted and reported on the restore line**, not
swallowed — swallowing it would restore the bug while looking like the fix.

### 2b. The archive turned "never seen" into a price of zero [MEASURED]

```js
recs[key] = { high: +Number(rec.high || 0).toFixed(2), ... };
```

On an option, **0 is a price with a meaning**: it expired worthless. A leg nobody
observed and a leg that went to zero are different facts, and this file is what
every historical claim is read from.

**Across 47 files and 25,710 legs, not one holds a 0.** The `|| 0` never fired.
It is closed as a hazard, and **nothing is back-filled, because there is nothing
to repair.** Saying otherwise would be inventing a fix for a problem that did not
happen.

The archive now also records the **tier**.

---

## 3. THE 66 IMPOSSIBLE ROWS [MEASURED]

66 archived legs hold **`high < low`**, which ticks cannot produce.

| date | instrument | legs |
|---|---|---|
| 2026-07-28 | SENSEX | 17 |
| 2026-08-17 | SENSEX | 12 |
| 2026-07-31 | SENSEX | 9 |
| 2026-07-27 | BANKNIFTY | 6 |
| …14 more dates | | 22 |

Real example: `SENSEX 67700 PE`, high 3.45, low 3.80.

**The newest is 2026-09-03 — the day the candle-restore fix landed. None in the
five trading days since.** That is consistent with the fix having closed it, and
five days is not proof. `test/hl-resolve.test.js` §6 turns it into a **ratchet**:
if a date newer than 2026-09-03 ever appears here, the restore has regressed.

They are **not repaired**. A swapped pair looks perfectly trustworthy, and these
records are known to be half-written — repairing them would delete the only
signal that says so.

---

## 4. THE ONE RESOLVER

`hl-resolve.js` answers one question — *what were this leg's high and low, and
how sure are we?* — so that "how sure are we" stops being re-derived, differently,
at each call site. It fetches nothing and decides no policy.

**Four tiers, ordered, and a merge may only move up the list:**

```
NONE                  nothing observed — this is NOT a low of zero
SAMPLED_UNCONFIRMED   one poll saw it, never confirmed
FEED_VALIDATED        a second tick confirmed it; still blind between polls
EXCHANGE_RECONCILED   agreed with a 1-minute exchange candle
```

### Three rules

**`null` is not zero.** A leg never observed resolves to `null` on both sides.
`Number(null)` is `0`, and that single coercion has bitten this codebase at four
separate layers.

**Never narrow.** Two real observations are combined by taking the lower low and
the higher high. The tracker polls faster than one candle a minute, so a tracker
low *below* every candle is finer resolution, not an error — the distinction
`docs/130` §4 turns on. Neither source is discarded.

**The tier is the weaker side.** If the high came from an exchange candle and the
surviving low from an unconfirmed poll, the pair is reported
`SAMPLED_UNCONFIRMED`. Reporting the best tier present would let one confirmed
side launder an unconfirmed one — and **the low is the number the Buy Low page is
built on.**

And one side alone is not a range. `usable: false`, because the entry zone, the
distance-above-low and the sell ladder all need both, and half a range silently
produces a plausible number for all three.

---

## 5. WHAT THIS DOES NOT DO

- **It does not close the 28.4% expiry gap.** `docs/130` measured 6,441 of 22,641
  legs disagreeing, concentrated on SENSEX expiry. The cause is path #4 running
  only on demand. **Making it run for every tracked leg on a schedule and at end
  of day is the candidate fix. It is not built, and whether it would close the gap
  is [UNKNOWN] until measured.**
- **It does not change what the pages display.** The resolver exists and is
  tested; the read sites (server.js:10227, 10271, 10712, 10935) still each read
  the raw record. Routing them through it is the next step, and it will change
  numbers on screen, so it is a decision rather than a cleanup.
- **It does not rewrite the archive.** `bt-hl-audit.js --reconcile` still dry-runs
  by default. 3,085 lows and 4,862 highs would move.
- **It does not make Buy Low profitable.** `docs/123`: −₹36.4 a trade over 5,681
  backtested trades. An honest low makes the page truthful, not the strategy good.

---

## 6. A NOTE ON DAMAGE DONE AND UNDONE

While measuring, I ran `git stash` / `git stash pop` to compare a ratchet against
its baseline. With `core.autocrlf = true`, the pop rewrote **128 modified working
files from LF to CRLF**. Nothing in their content changed, but
`test/bt-lookahead-sweep.js` searches for `'====\n'` to find the end of a VOID
banner, and against CRLF that search returns −1, so the suite reported that six
look-ahead banners had lost their text.

The endings were converted back, and the suite returned to **148/148**. Recorded
here because the charter says preserve the owner's working tree, and for a few
minutes I did not.
