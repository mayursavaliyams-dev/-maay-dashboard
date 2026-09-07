# 112 — Low/High Statistics: the next 10 steps

Written 2026-09-07 under the Quant Research charter. Ranked, and every item names
the measurement that justifies it or the one it would produce.

Grades: **[MEASURED]** · **[VERIFIED]** · **[OPINION]** · **[UNKNOWN]**. Never merged.

---

## WHERE THIS STANDS TODAY

| | |
|---|---|
| H/L accuracy vs an independent source | **VERIFIED** — 153/153 strikes agree with the candles [MEASURED] |
| Restart no longer narrows the day's range | **VERIFIED** — 122 disagreements → 0 after a mid-session restart [MEASURED] |
| Signal accuracy, re-resolved off the ledger | **built**, and gated: 3 sessions of 20 [MEASURED] |
| The old forward-test ledger | **BACKTEST INVALID** — id carried the signal, 55 records split [VERIFIED] |
| Buy-low edge decay curve | **MEASURED** on 465,400 contract-days |
| Live entry distance from the low | **MEASURED** — START median +5.8%, p90 7.5% |
| Whether the START gate adds value | **UNKNOWN** — n=15 over 3 days |

---

## THE TEN

### 1. Let 20 clean sessions accumulate — and change nothing while they do
The ledger bias is fixed as of today, so the count starts at 1, not 3. Every
parameter change resets the sample. **[OPINION]** this is the single highest-value
step and it consists of not touching anything. The gate is already in the payload
(`20 sessions, 30 per class`) and the badge refuses a percentage until then.

### 2. Record the entry's distance from the low ON the outcome row
`fromLowPct` exists on the live row and is dropped when the outcome is written.
Storing it makes the decay curve in docs/111 testable against reality per signal,
instead of only in aggregate. One field, and it cannot be backfilled.

### 3. Slice accuracy by DTE
docs/105 measured 56.6% of expiry-day near-ATM options closing at their own low
against 19.0% at 14+ days. The accuracy endpoint does not slice by DTE, so a
lottery and a grind are being averaged into one number.

### 4. Add a random-entry control to the accuracy endpoint
The charter requires it and it is not there. Same stops, same targets, same
costs, entry at a random minute in the session. **If the START gate cannot beat
that, the entry has no edge** — and "no edge" is an acceptable finding.

### 5. Report a confidence interval, not a point estimate
`27%` from 15 signals and `27%` from 500 are different claims. A Wilson interval
beside every rate, and the badge showing the interval rather than the midpoint
once the gate opens.

### 6. Measure how often a START *becomes* something else
The new `signalHistory` field records it from today. A gate whose calls migrate
to AVOID within minutes is a gate that fires early, and that is a different
problem from one that fires wrongly.

### 7. Extend verification to BANKNIFTY and SENSEX
Everything measured so far is NIFTY. **[UNKNOWN]** for the other two, and the
verify endpoint already takes an `inst` parameter — only the badge is single-
instrument.

### 8. Run the slippage ladder on the buy-low rule
ZERO / LOW / NORMAL / HIGH / STRESS, per the charter. docs/108 measured stop-fill
slippage at a median 3.9% with a p90 of 27% on options; nothing has applied that
to this rule's entry, and its stop sits inside the noise band anyway (docs/111).

### 9. Alert when the verify badge turns MISMATCH during a session
Today it must be looked at. A disagreement between the tracker and the candles is
exactly the class of defect that ran unnoticed for weeks, and it should page
rather than wait to be noticed.

### 10. Publish the decay curve on the page
docs/111 measured that entering 5% above the low keeps 77% of the edge and 40%
above keeps none. Every row already carries `fromLowPct`; showing where it sits on
that curve turns a number into a judgement the reader can make.

---

## DELIBERATELY NOT ON THIS LIST

- **Changing the gate thresholds.** `maxFromLowPct: 8` is now backed by 465,400
  contract-days (docs/111). Moving it before 20 sessions exist would reset the
  sample to measure a hunch.
- **A tighter stop.** Measured twice as worse — docs/095 on buying, docs/109 on
  selling.
- **More signal classes.** Four already split a 15-signal sample four ways.
- **Anything live.** The gates read 0 of 6 and the entry has no demonstrated edge.

---

## THE ONE SENTENCE

The statistics are now *honest* — verified against a second source, gated against
thin samples, and no longer read off a ledger that abandoned its own successes.
**They are not yet informative, and the only thing that fixes that is time.**
