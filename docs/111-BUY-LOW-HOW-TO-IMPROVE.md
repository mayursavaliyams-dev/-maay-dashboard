# 111 — Buy Low → Sell High: what actually makes it better

Measured 2026-09-07 on 12 years of real NSE bhavcopy. Extends
[105](105-BUY-LOW-BASE-RATE.md). Run under the Quant Research charter, so the
no-skill control is included and the result is reported net of charges.

Grades: **[MEASURED]** · **[VERIFIED]** · **[OPINION]** · **[UNKNOWN]**. Never merged.

> **CORRECTION, 2026-09-08 — the unit of observation.**
>
> Every `n = 465,400` below is a count of **contract-days, and they are not
> independent**. Re-measured today: those rows fall across **2,949 days, about
> 158 rows per day**, and every near-ATM strike on a given day shares one
> underlying path. docs/104 states the rule this document should have followed —
> *"ten strikes on one day move together and are not ten observations"* — and
> reports its per-trade and per-expiry views side by side without merging them.
> This document did not, and published no t-statistic at all, so a very large n
> sat next to results implying a significance nobody had computed.
>
> `bt-buylow-slippage.js` now reports both units. On the NORMAL band:
>
> | unit | n | t |
> |---|---|---|
> | per day (**the honest unit**) | 2,949 | **54.0** |
> | per contract-day (**not a significance claim**) | 465,400 | 266 |
>
> The **measured** inflation is **4.9×**. (√158 = 12.6× is the upper bound, which
> would hold only if the rows within a day were perfectly correlated. They are
> not, and quoting the bound as the measurement would repeat in miniature the
> error being corrected.)
>
> **The means, medians and win rates below are unchanged** — clustering affects
> the standard error, not the central estimate. What changes is that they may not
> be read as significant on their sample size alone.
>
> And a per-day t of 54 is not evidence of skill either: **the entry is the day's
> low, which is knowable only afterwards.** A large t on a ceiling measures the
> ceiling. §1 is the answer to that, and it is the number that matters.

---

## 1. THE CONTROL FIRST — is the entry doing anything at all?

The charter requires a control before any claim of edge. Two entries, same exit
(the close), same charges, same universe (NIFTY near-ATM, premium ≥ ₹10):

| entry | n | mean | win% |
|---|---|---|---|
| **buy at the day LOW** (hindsight ceiling) | 465,400 | **+21.4%** | 95% |
| **buy at the OPEN** (no skill) | 465,400 | **+0.3%** | 43% |

**[MEASURED]** Being long a near-ATM option for a day is worth nothing after
costs — +0.3%, a coin flip. **The entire result is the entry timing.** That is
the honest form of the claim, and it is the first time this project has tested it
against a control.

---

## 2. THE ANSWER: HOW CLOSE TO THE LOW DO YOU HAVE TO BE?

Nobody can buy the exact low — it is only known once the day is over. So the
question that matters is how fast the edge decays as the entry drifts up.

Entry = day low + X%, exit = close, net of charges: [MEASURED]

| entry | n | mean | win% | share of the ceiling kept |
|---|---|---|---|---|
| low + 0% | 465,400 | +21.4% | 95% | 100% |
| **low + 2%** | 457,557 | **+19.4%** | 85% | **91%** |
| **low + 5%** | 445,184 | **+16.5%** | 69% | **77%** |
| low + 10% | 414,119 | +12.5% | 54% | 58% |
| low + 20% | 329,550 | +6.9% | 41% | 32% |
| **low + 40%** | 192,202 | **−0.2%** | 32% | **0%** |
| open (no skill) | 465,400 | +0.3% | 43% | — |

**Three readings that matter:**

1. **Precision is worth a lot, but perfection is not required.** At 5% above the
   low the rule still keeps **77%** of the ceiling. The edge does not live in the
   last tick.
2. **The edge dies around +35–40%.** Past that the entry is indistinguishable
   from buying at the open — the no-skill baseline.
3. **Win rate is the more sensitive measure.** 95% → 85% → 69% → 54%: it crosses
   the coin flip at roughly **+10 to +12%** above the low, well before the mean
   does. A rule judged on win rate will look broken sooner than one judged on
   expectancy.

**[OPINION]** So "make it better" has one concrete answer above all others:
**enter closer to the low.** Every 5 percentage points closer is worth roughly
4–5 points of mean return. Nothing else measured here moves the number as much.

---

## 3. THE EXISTING GATE IS VALIDATED, NOT GUESSED

`buyStartGate` on the live page carries `maxFromLowPct: 8`.

Against this curve, 8% sits between the +5% row (keeps 77%) and the +10% row
(keeps 58%) — **inside the zone where the edge is still clearly positive and the
win rate is still above the coin flip.** [MEASURED]

That threshold was previously a judgement. It now has 465,400 contract-days
behind it. **[OPINION]** it should not be loosened past ~12% without a reason,
because that is where the win rate crosses 50%.

---

## 4. THE OTHER LEVERS, RANKED BY WHAT THEY ACTUALLY MOVE

All net of charges, premium ≥ ₹10, buy-at-low entry: [MEASURED]

| lever | effect |
|---|---|
| **Premium floor** | Without a ₹10 floor the whole-universe mean is **+6.0%**; with it, **+21.4%**. The single largest change of any filter tested — and it is a *tradeability* filter, not a signal one. |
| **Days to expiry** | 0 DTE **+79.2%** · 1–2 **+51.5%** · 3–6 **+42.1%** · 7–13 **+29.0%** · 14+ **+13.9%**. Shorter is 5.7× more headroom. |
| **Moneyness** | ATM **+24.3%** · near **+23.4%** · far **+18.5%**. Real but modest. |

### The premium floor deserves its own sentence

Without it, expiry-day contracts returned a mean of **−483.5%**. That is not a
bug: a ₹0.05 option carrying ~₹0.30 of round-trip charges loses six times its own
premium. It is the charter's own warning — *cheap premium is expensive, because
₹20 a leg does not shrink* — measured. **[MEASURED]**

### And the DTE lever comes with a warning

0 DTE has the most headroom **and** the worst failure rate: docs/105 measured
**56.6% of expiry-day near-ATM options close at their own low**, against 19.0%
at 14+ days. Higher ceiling, higher floor-through. That is a barbell, and sizing
for the mean there would be wrong.

---

## 5. WHAT THIS DOES NOT SAY

- **[VERIFIED]** Every entry here assumes the day's low is known. In real time
  only the *running* low is known, and it is not the same number. These figures
  remain a ceiling; the live rule must do worse.
- **[UNKNOWN]** How far the live detector's entry sits above the true low in
  practice. That is the one measurement that would convert this table into a
  forecast, and it needs intraday data the archive has for only ~34 days.
- No stop is modelled. docs/095 measured every trailing width from 0.15% to 1% as
  monotonically worse, so the base rule holds to the close.
- NIFTY only. BANKNIFTY and SENSEX are **[UNKNOWN]**.
- Slippage is not modelled here — the charter's ladder has not been run on this
  rule.

---

## 6. WHAT TO DO, IN ORDER

1. **Keep `maxFromLowPct` at or under 12.** It is now evidence-backed. Below 8 is
   better; above 12 the win rate is under the coin flip.
2. **Keep the ₹10 premium floor and never lower it silently.** It is worth more
   than any signal filter tested.
3. **Measure where the live entry actually lands** relative to the day's low —
   the `fromLowPct` already on every row is exactly that number, and nobody has
   aggregated it. That closes the gap between this ceiling and reality, and it
   needs no new data.
4. **Treat 0 DTE as a different instrument**, not a better one — docs/105.
5. Run the slippage ladder before any of this is called a strategy.

**Status under the charter: RESEARCH ONLY.** The control is passed and the decay
curve is measured, but the entry has never been tested at the price a live
detector actually gets.
