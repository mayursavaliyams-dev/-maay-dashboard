# 105 — Buy Low → Sell High: the base rate, measured over twelve years

Run 2026-09-02. Extends [095](095-LOW-SIGNAL-RESEARCH.md), which measured the
same rule on **43 sessions**. This measures the surrounding base rate on
**495,223 near-ATM NIFTY option contract-days, 2014-09 → 2026-09**.

Grades: **[MEASURED]** · **[VERIFIED]** · **[OPINION]** · **[UNKNOWN]**. Never merged.

---

## 1. WHAT WAS ALREADY KNOWN, AND WHAT WAS MISSING

`low-signal.js` buys a session low and holds to the close. docs/095 established:

- tightening the trailing exit made the return **monotonically worse** on all
  three indices, so the module holds to the close and refuses `trailPct < 1%`
- the entry has a consistent positive sign
- **it is not significant**: best case NIFTY t = 1.99 across 96 signals, from
  about thirty variants — the best of a pile of noise

What was missing was the **base rate**. The module knew its own edge was thin. It
did not know what a typical option day looks like, so it could not say whether a
signal was a good bet or a lottery ticket. That gap is what this closes.

---

## 2. THE MEASUREMENT

For every traded near-ATM contract-day (|strike − spot| ≤ 3%), one number:

> **`pos = (close − low) / (high − low)`** — where the close sat inside that day's
> own range. `pos = 0` means the option closed at its low and the buyer got
> nothing; `pos = 1` means it closed at its high.

**Mean position: 0.423** [MEASURED] — below the midpoint. Buying the low and
holding to the close captures, on average, **less than half** of the day's range.

### The shape is a barbell, not a bell [MEASURED]

| where the close sat | share of contract-days |
|---|---|
| **0.0 – 0.1 (at its low)** | **20.7%** ← largest single bucket |
| 0.1 – 0.2 | 15.3% |
| 0.2 – 0.3 | 9.4% |
| 0.3 – 0.4 | 7.4% |
| 0.4 – 0.5 | 6.7% |
| 0.5 – 0.6 | 6.7% |
| 0.6 – 0.7 | 6.9% |
| 0.7 – 0.8 | 8.0% |
| 0.8 – 0.9 | 10.2% |
| 0.9 – 1.0 | 8.6% |

One day in five, the option ends where it bottomed. The second peak is at the
high. The middle is hollow.

**[OPINION]** This explains a result docs/095 found but could not account for:
tightening the trailing stop made things monotonically worse. In a barbell, all
of the money is in the right tail, and a stop is a device for cutting tails.

### Low → close returns [MEASURED]

| p25 | median | p75 | mean |
|---|---|---|---|
| +4.4% | **+11.4%** | +27.1% | **+43.7%** |

The mean sits far above the 75th percentile. Anyone sizing to +43.7% is sizing to
a number that fewer than one day in four reaches.

Day range `(high − low) / low`: median **35.3%**, p90 **153.3%**.

---

## 3. THE SPLIT THAT MATTERS MOST: EXPIRY DAY IS A DIFFERENT TRADE

| days to expiry | n | mean pos | mean return | **closed at its low** |
|---|---|---|---|---|
| **0 (expiry)** | 18,394 | **0.232** | **+460.7%** | **56.6%** |
| 1–2 | 31,729 | 0.334 | +62.9% | 25.9% |
| 3–6 | 37,480 | 0.368 | +55.5% | 19.7% |
| 7–13 | 85,095 | 0.407 | +35.6% | 18.2% |
| 14+ | 322,525 | 0.453 | +18.9% | 19.0% |

**On expiry day, 56.6% of these options close at their own low** — against 19.0%
at 14+ days. The mean return of +460.7% comes from the surviving minority.

That is a lottery: a majority total loss funding a large, rare payoff. A 14-day
signal is a grind: 19% loss rate, +18.9% mean. **On screen they look identical.**

This also closes a standing **[UNKNOWN]** in this project. Hero-zero work was
previously blocked because the base rate was unmeasured — the one clean session
available (2026-07-08) was a single directional move with an effective n of about
1. The base rate is now 18,394 contract-days.

### By moneyness [MEASURED]

| | n | mean return | closed at its low |
|---|---|---|---|
| **ATM** | 92,093 | **+85.2%** | **18.6%** |
| ITM-ish | 114,366 | +28.5% | 22.1% |
| OTM-ish | 116,328 | +32.9% | 22.0% |

ATM is better on both counts, by a margin large enough to act on.

By side: CE mean pos 0.452 / 18.5% died; PE 0.394 / 23.0% died.

---

## 4. THE LIMIT THIS MEASUREMENT CANNOT ESCAPE

**Nobody can buy at the day's low in real time.** The low is only known once the
day is over. Every number above is therefore a **ceiling**, and the live rule —
which buys a *running* low that may not be the day's low — must do worse.

That asymmetry is still useful, in one direction only:

> **A bad ceiling is proof of a bad rule. A good ceiling proves nothing.**

56.6% dying at the low on expiry day is a bad ceiling, and it is decisive.

Also unavailable from daily bars: **whether the low came before the high**.
Sequencing needs intraday data, which exists for ~33 days in `data/opt-candles`
and not for the twelve years. **[UNKNOWN]**

---

## 5. WHAT CHANGED IN THE CODE

`low-signal.js` now carries `BASE_RATE` and `baseRateForDTE(dte)`, and every
`ENTRY` event ships the base rate for its own days-to-expiry — the same principle
under which docs/095 attached the t-statistic to every status response.

Four decisions worth stating:

1. **Per DTE bucket, not one number.** 56.6% and 19.0% are the same feature and
   not the same bet.
2. **A missing expiry returns `null`, never a default.** Falling back to the 14+
   bucket would attach the friendliest odds in the table to a signal nobody dated.
   The payload says *"unknown, not favourable."*
3. **`ceiling: true` is in the object**, so a consumer cannot read these as
   achievable returns without meeting the word.
4. **The mean/median gap ships as a warning string** beside the mean.

`tick()` takes `opts.dte` as an optional trailing argument, so every existing
caller keeps working and simply gets `baseRate: null` until it passes an expiry.

---

## 6. WHAT THIS DOES NOT DO

- It does not make the rule significant. docs/095's t = 1.99 across 96 signals is
  unchanged; this adds context, not evidence for the edge.
- It does not change the entry or the exit. **[OPINION]** the honest improvement
  here was not a better trigger — it was telling the reader the odds of the bet
  they are being shown.
- It does not measure BANKNIFTY or SENSEX. **[UNKNOWN]** — NIFTY only.
- It does not establish that ATM-only or non-expiry-only filtering *improves*
  live results. The base rates say where the odds are better; whether the live
  detector captures that is a forward test, not a backtest.

---

## 7. WHAT I WOULD DO NEXT

1. **Feed `dte` from the caller** so live signals actually carry their base rate.
   Until that is wired, the field is `null` in production.
2. **Show it on the page** beside the signal — "expiry day: 56.6% of these closed
   at their low" is the single most useful sentence this feature can display.
3. **Measure the sequencing** on the ~33 days of 1-minute option candles: does the
   low arrive early enough to be tradeable? That is the one question that decides
   whether the ceiling is approachable at all.
