# 123 — Buy an intraday low, trail the stop: measured, and not wired

Measured 2026-09-09. `bt-buylow-trail.js` · `test/bt-buylow-trail.test.js`
(32 assertions) · `public/buylow-research.html` · `GET /api/buylow-research`.

Grades: **[MEASURED]** counted · **[VERIFIED]** observed · **[UNKNOWN]**.

---

## 0. THE ANSWER

**The rule loses money. It is not wired to trade.** [MEASURED]

But the useful part is *how* it loses:

| variant | n | win % | gross ₹ | charges ₹ | net ₹ | PF |
|---|---|---|---|---|---|---|
| trail 20% / arm 20% | 5,256 | 32.6% | **+57,735** | −299,885 | −242,150 | 0.90 |
| trail 15% / arm 15% | 5,681 | 34.8% | **+117,224** | −323,852 | −206,628 | 0.92 |
| trail 30% / arm 30% | 4,862 | 30.8% | **+56,294** | −278,013 | −221,719 | 0.91 |
| trail 33% / arm 50% — *"1.5×, then trail"* | 4,760 | 30.7% | **+81,284** | −272,618 | −191,333 | 0.92 |
| trail 20% / arm 50% — *"1.5×, then tight"* | 4,897 | 31.1% | **+75,981** | −280,507 | −204,525 | 0.92 |
| **book at +50% flat — *"1.5× target"*** | 5,324 | 32.5% | **−388,848** | −303,406 | **−692,254** | 0.73 |

**Five of six variants make money before costs. Every one is destroyed by costs.**

That is a more useful finding than "it does not work". The signal finds
something — roughly **₹21–25 of gross edge per trade** — and a round trip costs
**₹57**. The rule is not wrong; it is too small and fires too often. 5,000 trades
over 38 days is **138 a day**.

---

## 1. THE DATA, AND WHY A TRAILING STOP NEEDED IT

`data/opt-candles/<date>.json` — **38 trading days, 23,907 option legs, 4.29
million one-minute OHLC candles**, keyed `INST|STRIKE|CE|PE`. [MEASURED]

A trailing stop cannot be evaluated from a day's high and low, because its
outcome depends on the **order** of the moves. This archive has the real intraday
path, which is the only reason the question was answerable at all.

**The rule, stated so it can be disagreed with:** a *low* is a minute whose close
is the lowest of the previous 30, **and** whose next minute closes higher (the
turn is confirmed — no knife-catching). Entry is the close of that confirming
minute. Premium band ₹20–400. Flat by 15:20 IST.

---

## 2. THE ARITHMETIC ERROR THAT NEARLY HID THE ANSWER

The first run reported this:

```
trail 20% / arm at 20%   26098  20.3%  -1639727   PF 0.24
trail 15% / arm at 15%   26098  20.3%  -1639727   PF 0.24
trail 30% / arm at 30%   26098  20.3%  -1639727   PF 0.24
...all six identical, to the rupee...
```

**Identical results across different parameters was the tell.** A backtest that
gives the same answer to every question is not answering the question.

`exitByMin` was written `15 * 20`, meaning 15:20. It is **300** — i.e. 05:00.
Every market minute (555–930) is greater than 300, so **every position exited on
its first minute**: 26,050 of 26,098 trades closed with reason `TIME`, median hold
**one minute**.

Had it been plausible-looking instead of identical, it would have shipped.
`test/bt-buylow-trail.test.js` §1 now **reproduces the defect** with the old value
rather than merely describing it.

---

## 3. THE TWO OBVIOUS LEVERS, BOTH CLOSED

### Tuning the trail does not help

Every variant lands between PF 0.90 and 0.92 except the flat target, which is
worse. There is no setting of the trailing stop that survives ₹57 a round trip.

**And the "1.5× target" reading is the worst of all, and the only one that is
gross NEGATIVE.** A hard take-profit caps the winners while keeping every loser —
precisely the wrong thing to do to a convex payoff. If one thing here is worth
taking away, it is that.

### Being more selective makes it worse

| filter | n | win % | gross/trade | net/trade |
|---|---|---|---|---|
| lookback 30 · premium 20–400 | 5,681 | 34.8% | **+21.2** | −35.8 |
| lookback 60 · premium 20–400 | 4,207 | 35.9% | **+23.8** | −33.5 |
| lookback 90 · premium 20–400 | 3,174 | 38.2% | +8.4 | −49.1 |
| lookback 90 · premium 80–400 | 1,934 | 41.9% | **−18.4** | −80.3 |
| lookback 120 · premium 100–400 | 1,381 | **43.8%** | **−80.3** | −143.4 |

The win rate climbs from **34.8% to 43.8%** while the gross edge per trade falls
from **+21.2 to −80.3**. A rising win rate with a falling result is the signature
of losers growing faster than winners — which is what buying a more expensive
option does.

**A higher win rate here is a worse strategy.** That is worth stating on its own,
because a win rate is the number a dashboard shows.

---

## 4. THE ONE LEVER THAT MOVES IT, AND WHY IT STILL IS NOT ENOUGH

Brokerage is **₹40 of the ₹57**. Re-run with `CHARGE_BROKERAGE_PER_ORDER=0`,
every statutory charge intact: [MEASURED]

| | ₹20 / order | ₹0 / order |
|---|---|---|
| n | 4,207 | 4,207 |
| gross / trade | +24.9 | +24.9 |
| cost / trade | 57.4 | **10.2** |
| **net / trade** | **−33.5** | **+14.7** |
| profit factor | 0.92 | **1.04** |
| t\* | −1.55 | **0.52** |

It flips positive. **And PF 1.04 with t\* 0.52 is not a weak edge — it is no
evidence.**

**`t*` is a per-trade t-statistic that IGNORES clustering.** These 4,207 trades
share days and underlyings, so the true standard error is larger and t\* is an
**upper bound** on the evidence. An upper bound of 0.52 is a coin flip.

---

## 5. WHAT WAS DELIBERATELY MADE PESSIMISTIC

- **Within a minute the tick order is unknown**, so the **stop is always assumed
  to hit first**. Assuming the favourable order manufactures profit out of data
  that does not exist. §2 of the test constructs a minute containing both a 2×
  high and a stop, and asserts it resolves as a loss.
- **Entry is the close of the confirming minute, not the low.** Nobody gets the low.
- **A stop fills at the stop level**, which flatters slightly — a real stop in a
  fast option gaps through.
- **The spread is not modelled at all.** On a ₹20–50 option it is the largest cost
  there is, so the real result is **worse** than every figure above.
- **Contract sizes come from the instrument registry**; a leg whose instrument is
  unknown is skipped, never sized by a guess.

---

## 6. WHY NO ENGINE WAS WIRED

The request was for a live buy-low engine on the panel. What is on the panel is
the **measurement**, because wiring the engine would place trades this
measurement says lose **₹33.5 each**, roughly **138 times a day**.

That is not a refusal of the request; it is the request's own research step
returning an answer. `public/buylow-research.html` shows every variant, the
gross/cost split, the selectivity sweep and the zero-brokerage scenario, and
`public/capture.html` — the page someone would actually act from — carries a
one-line verdict and a link to it.

**What would change the answer**, stated so it is testable rather than
aspirational:

1. A rule whose **gross edge per trade is several times ₹57**, not ₹25. Tuning
   the trail does not produce that, and neither does being pickier.
2. **Far fewer, far larger trades.** 138 a day at ₹25 gross cannot pay ₹57.
3. **A real zero-brokerage account** — which turns a clear loss into a coin flip,
   not into an edge.

---

## 7. WHERE THIS SITS

This is the **fifth** independent measurement of option *buying* in this
repository, and the fifth to come out negative: [MEASURED]

| | result |
|---|---|
| `trend-ride` (docs/122) | 49 trades, PF 0.37, −2,518 |
| `gamma-blast` (docs/122) | 9 trades, PF 0.47, −2,294 |
| `ai-agents` DIR (docs/122) | 99 usable trades, −25,156 |
| NIFTY intraday directional | 1,200 trades, PF 0.94, net loser |
| **buy-low + trail (this)** | **5,681 trades, PF 0.92, −206,628** |

The five differ in rule, in instrument and in holding period. They agree on the
cost.

**No edge is claimed here in either direction.** A negative result under
pessimistic fills is negative. A positive one would have been a hypothesis.
