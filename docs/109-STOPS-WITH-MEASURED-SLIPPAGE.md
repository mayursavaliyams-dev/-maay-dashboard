# 109 — The Stop Ladder, Re-run With Measured Slippage

Run 2026-09-02. Script `bt-expiry-stops-slipped.js`, test
`test/bt-expiry-stops-slipped.test.js`. Completes the correction to
[106](106-TAIL-TEST-STOPS.md) begun in [108](108-STOP-SLIPPAGE-MEASURED.md).

Grades: **[MEASURED]** · **[VERIFIED]** · **[OPINION]** · **[UNKNOWN]**. Never merged.

---

## 1. THE RESULT

Weekly expiry-day short, 3,030 trades across 303 expiries, 100% stop.
Slippage **drawn per stopped trade** from the docs/108 distribution (433 measured
samples), 400 seeded runs. [MEASURED]

| assumption | mean per expiry | t | worst expiry |
|---|---|---|---|
| **no stop** (docs/104) | 60.7 | **2.50** | −2,689 |
| fills at trigger (docs/106) | 67.7 | 3.68 | −1,680 |
| **drawn: close of the minute** | 34.8 | **1.71** *(p05 1.43 · p95 1.95)* | — |
| **drawn: worst of the minute** | 32.4 | **1.59** *(p05 1.32 · p95 1.82)* | — |

**The stop beat the no-stop baseline in 0 of 400 runs, at both ends of the
bracket.** [MEASURED]

The bracket matters: a real fill lands somewhere between the trigger and the
worst point of that minute, and tick data to locate it does not exist here. Both
ends give the same answer, so **the missing tick data does not change the
conclusion.**

---

## 2. THE ARITHMETIC OF WHY

At a perfect fill the stop is worth **+7 points** per expiry (60.7 → 67.7): it
genuinely does cut the tail, and the worst expiry improves from −2,689 to −1,680.

With measured slippage the mean falls to about **33** — a loss of roughly **28
points** against the no-stop baseline.

> **The stop pays about 5 points of slippage for every 1 point of tail it saves.**

The mechanism is not that the stop fails to work. It works. It costs about five
times what it is worth, because it fires on 29.2% of trades and the fill is a
median 3.9% past the trigger with a p90 of 27%.

---

## 3. WHAT THIS SAYS ABOUT THE STRATEGY

**[MEASURED]** The best available version of the twelve-year weekly expiry-day
selling rule is the one docs/104 already described: **no stop, t = 2.50, mean
+60.7 points per expiry, worst expiry −2,689.** Every stop rung tested makes it
worse once fills are priced from data.

**[OPINION]** That is an uncomfortable answer and it should not be softened. A
strategy whose risk control costs five times its benefit does not have a risk
control problem that a better parameter fixes — it has an execution-cost problem,
and the honest options are different ones: a cheaper exit mechanism, a smaller
position so the untamed tail is survivable, or not trading it.

---

## 4. THE SECOND TIME THIS PATTERN HAS APPEARED

docs/095 measured trailing stops on the *buying* rule and found the result got
monotonically worse the tighter the stop. This is the same shape from the
opposite direction — and together they give a general statement this project can
now make from evidence rather than intuition:

> **On this instrument, a stop is priced by how often it fires. It is cheapest
> exactly where it is least needed, and every rung that fires often enough to
> protect you costs more than the protection.**

docs/108 measured the ladder that makes this concrete: a 25% stop fires on 14.4%
of contract-days and slips a median 2.59%; a 100% stop fires on 3.4% and slips
3.92%. There is no rung that is both cheap and rare.

---

## 5. HOW THE MEASUREMENT IS KEPT HONEST

- **Slippage is drawn per trade, not averaged.** Applying one number was exactly
  the error in docs/106.
- **A negative draw is floored at zero.** Price sometimes comes back inside the
  minute, and taking that at face value would mean the stop paying you for
  firing. Pinned by a test.
- **The generator is seeded** (`20260902`), so the numbers on this page reproduce
  exactly.
- **Both ends of the fill bracket are run**, so the answer does not depend on
  which end is chosen.
- **400 runs**, and the distribution of t is reported, not just its middle.

---

## 6. THE BIAS THAT REMAINS, AND ITS DIRECTION

**[VERIFIED]** The slippage samples come from **all** captured days. The trades
are **expiry-day only**. docs/108 found just **18** NIFTY triggers on expiry days
in the candle archive — far too few to build a distribution from.

Expiry days move harder than average days. So the borrowed distribution is very
likely **too kind**, and the true result is worse than the table in §1.

That bias runs one way. It is not corrected, because correcting it would require
a number nothing here has measured — which is precisely the mistake this document
exists to undo.

---

## 7. WHAT WOULD CHANGE THE ANSWER

- **[UNKNOWN]** A **limit** exit instead of a market stop. A limit does not slip;
  it fails to fill, which is a different problem and possibly a worse one on
  exactly the days that matter. Testable only with intraday depth.
- **[UNKNOWN]** A stop on the **underlying** rather than the premium. The index
  is far more liquid, and its slippage is likely a fraction of the option's.
  **[OPINION]** this is the most promising untested variant.
- **[UNKNOWN]** Expiry-day-specific slippage, once enough expiry-day candles have
  been collected. That is docs/108 §7 item 3 and it is now the binding data gap.
- **[UNKNOWN]** Whether a smaller position with no stop is preferable to a
  stopped one. That is a capital question and this project has never measured
  margin.
