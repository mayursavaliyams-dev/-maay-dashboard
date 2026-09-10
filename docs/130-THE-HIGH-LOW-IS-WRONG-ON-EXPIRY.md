# 130 — The high/low is wrong, and it is worst exactly where it matters

Measured 2026-09-10. `bt-hl-audit.js` · `test/bt-hl-audit.test.js` (21
assertions) · `npm run audit:hl`. Suite **146/146**.

Grades: **[MEASURED]** counted · **[VERIFIED]** observed.

---

## 0. THE ANSWER

**6,441 of 22,641 legs disagree — 28.4%.** [MEASURED]

The owner was right. And the shape of the error is the finding, not the number:

| date | weekday | legs disagreeing |
|---|---|---|
| 2026-09-02 | Wed | 9.6% |
| **2026-09-03** | **Thu** | **57.5%** |
| 2026-09-07 | Mon | 6.3% |
| 2026-09-08 | Tue | 8.8% |
| 2026-09-09 | Wed | 7.3% |
| **2026-09-10** | **Thu** | **21.8%** |

**Thursday is SENSEX weekly expiry.** And on 2026-09-10, split by instrument:

| instrument | legs | wrong |
|---|---|---|
| **SENSEX** (expiring) | 216 | **95 — 44%** |
| NIFTY | 156 | **0** |
| BANKNIFTY | 196 | **0** |

Three hundred and fifty-two non-expiring legs, zero disagreements. Every single
error is in the instrument that expired that day.

---

## 1. HOW IT WAS CHECKED

The page's own TRUTH column **cannot** check this. It asks whether a high arrived
after the low *inside the same tracker* — so a tracker holding a wrong low
answers that question happily, and consistently.

`data/opt-candles/<date>.json` is written by the warehouse capture, on its own
timer, and holds per-minute OHLC for every leg. Two paths, one question. That is
the only kind of check worth having.

**A disagreement says one of them is wrong. It does not say which**, and the
first job was to find out.

---

## 2. WHICH SIDE IS WRONG, AND WHY

The tracker. And not because its arithmetic is broken.

Take the leg that started the trace, `SENSEX 76200 CE` on 2026-09-10: **87 bars,
median low 2.9, and exactly ONE bar at 0.10 — at 15:29.** [VERIFIED]

That is not a bad print. 2026-09-10 is a Thursday, SENSEX expiry, and at 15:29
every out-of-the-money option goes to nothing. The pattern across the book:

- **56%** of SENSEX legs have their minimum in the last **two** bars
- **33%** have a minimum under half their own 10th percentile
- `SENSEX 73900 PE` — 375 bars, 10th percentile **4.95**, minimum **0.20** at 15:29
- `SENSEX 74100 PE` — 10th percentile **9.40**, minimum **0.20** at 15:29

And the tracker had timestamps running to 15:29 as well, so it was awake. It
simply did not see it:

> **The tracker SAMPLES the chain on a poll. The candle file AGGREGATES every
> tick inside a minute.**

A sampler cannot see between its own samples. It asked at 15:29:05 and got 4.95;
the collapse to 0.20 happened at 15:29:50. On an ordinary day the two agree to
within a rupee, because prices do not move 25× in a minute. On expiry they do.

**That is a resolution limit, not a bug — and the number the page prints is wrong
all the same.** Everything derived from that low is wrong with it: how far above
the low a leg is, the entry zone, the sell ladder, the Low→High truth flag.

---

## 3. WHAT WAS BUILT

### `npm run audit:hl` — the check

Compares the live tracker against today's candles. Today, before any fix:
**142/142 AGREE.** That is a real result and it is also why the problem was
invisible: on a non-expiry day with full capture, the tracker is fine.

### `node bt-hl-audit.js --archive` — every day on disk

The same check against `data/opthl/<date>.json`, the persisted record every
historical claim is read from. This is the one that can cover a day the live
tracker can never be asked about.

### `node bt-hl-audit.js --reconcile [--write]` — the re-map

Both sources are real observations, so the reconciled extreme is **the lower low
and the higher high**. Nothing is invented; nothing is discarded — every changed
leg keeps what it said before in `wasLow` / `wasHigh`.

**Dry run across every day on disk: 3,085 lows and 4,862 highs would move.**

---

## 4. THE DISTINCTION THE WHOLE AUDIT TURNS ON

The tracker frequently holds a low **below** every candle. That is the same
sampling difference working the other way — a tick between two candle closes —
and it is **finer resolution, not an error**.

If those were counted as mismatches the audit would flag roughly half the book
every single day and be switched off within a week. So they are a separate
verdict, `LOW_BELOW_ARCHIVE`, and they are never summed into the headline.
`test/bt-hl-audit.test.js` §1 exists for exactly that, and §5 asserts the
reconcile can only ever **widen** a range — it can never narrow one, so it cannot
destroy a real observation the candles happened to miss.

---

## 5. NOTHING HAS BEEN REWRITTEN

`--reconcile` **dry runs by default**, and the dry run is proved to leave the
file byte-identical. `data/opthl/` is the owner's record of what the market did;
rewriting 3,085 lows is a decision, not a cleanup.

To apply it: `node bt-hl-audit.js --reconcile --write`. Every touched leg keeps
its previous value, the file records `reconciledAt` and the rule used, and a
second run does not overwrite the original reading with the already-reconciled
one.

---

## 6. WHAT THIS DOES NOT FIX

- **The live tracker still samples.** Tomorrow's expiry will produce the same gap
  in the same place until either the poll runs faster in the closing minutes or
  the page reads the candle extreme once the day is done.
- **It does not make the Buy Low page profitable.** `docs/123` measured that rule
  at −₹36.4 a trade over 5,681 backtested trades. A more accurate low makes the
  page *honest*, not the strategy *good* — and on expiry legs the true low is
  often 0.20, which is not a price anyone was going to buy a lot at.
- **Only eight days are on disk.** The 28.4% is across those. Whether expiry days
  are always this bad is [UNKNOWN] on a sample of two.
