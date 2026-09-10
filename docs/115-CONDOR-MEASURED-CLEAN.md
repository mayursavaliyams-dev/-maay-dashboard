# 115 — The iron condor, measured for the first time without look-ahead

Run 2026-09-08. `bt-condor-clean.js`, on the same 12-year NSE bhavcopy set as
[104](104-TWELVE-YEAR-EXPIRY-BACKTEST.md): 448 expiries, 2014-09 → 2026-09.

Grades: **[MEASURED]** · **[VERIFIED]** · **[OPINION]** · **[UNKNOWN]**. Never merged.

---

## 0. WHY THIS RUN HAD TO HAPPEN

`strangle-engine.js` is **enabled**, with `STRANGLE_FORCE_CONDOR: true` and
`STRANGLE_CAPITAL: 700000` in `data/config-overrides.json`. So the structure it
trades is an iron condor, on ₹7 lakh.

Behind that structure there was nothing. `docs/007` said *"no backtest of the
condor exists"*. `bt-strangle-tailsafe.js` looked like the exception — it is the
only script in the repository that prices wings — and a sweep on 2026-09-08 found
it carries the same look-ahead that voided `bt-strategies.js` and
`bt-strangle-costs.js`: strikes chosen from `atmStrike(day)`, which reads the
day's **closing** level, then opened at the same day's **open**.

**One line is the difference.** This run takes the strike from the **prior
session's** close — the only underlying a trader actually had before the open.
That is the same change that took the naked strangle from PF 7.41 to PF 0.55.

---

## 1. THE RESULT

448 expiries. Points per unit, net of `charges.js`. **[MEASURED]**

| structure | n | mean | median | win% | worst | best |
|---|---|---|---|---|---|---|
| NAKED strangle | 448 | **+4.8** | +3.5 | 82% | **−521** | +372 |
| **IRON CONDOR** | 444 | **−0.4** | +0.2 | 53% | **−162** | +130 |

### 1.1 The wings cost more than the edge

On the 444 expiries where both structures could be priced:

| | |
|---|---|
| credit given up to buy the wings | **6.1 points per unit** |
| mean P&L given up | **5.2 points per unit** |
| worst single expiry | **−521 → −162** |

**The naked mean is 4.8. The wings cost 5.2.** That is the whole finding in two
numbers: buying the protection costs more than the position earns, and the condor
lands at **−0.4 points per expiry** — a net loser.

The wings are not useless. They do precisely what they are for: the worst expiry
in twelve years goes from −521 to −162, and the tail is capped by construction
rather than by a stop that has to fill. **[MEASURED]** That is a real property and
it is worth paying for if −521 would end the account.

It is simply not an edge. It is insurance whose premium exceeds the expected
return of the thing being insured.

---

## 2. THE SIGNIFICANCE, THROUGH THE REPOSITORY'S OWN VALIDATOR

Weekly and monthly are never merged — `docs/104`'s rule, and the classifier is
imported from that script rather than re-derived.

| | weekly | monthly |
|---|---|---|
| n (expiries) | 302 | 142 |
| mean / expiry | **+0.79** | **−2.80** |
| t | **0.57** | −1.49 |
| Sharpe / expiry | 0.033 | −0.125 |
| skew / kurtosis | −1.93 / 17.71 | −3.80 / 24.53 |
| PSR (SR > 0) | 0.7081 | 0.0297 |
| **Deflated Sharpe (4 trials)** | **0.3189** | **0.0006** |
| verdict at 95% | **FAILS** | **FAILS** |

**t = 0.57 on the weekly leg is the number that matters**, and it does not need a
deflated Sharpe to interpret: a mean of +0.79 against a standard deviation of 24
is indistinguishable from zero. The condor fails at every declared trial count
above 1.

The tool's own check confirms this is not a skew artefact: a **symmetric** series
of the same mean, size and Sharpe would also fail (median DSR 0.30, p10–p90
0.04–0.85). **The Sharpe is simply too low.** That is a different failure from
`docs/104`'s naked weekly result, where the shape's contribution could not be
separated from the noise.

---

## 3. AND THIS IS THE FAVOURABLE READING

Three omissions, all of which flatter the number above:

- **No stop.** The engine carries `stopMult: 2.0`. It is not modelled here,
  because modelling it from daily bars means assuming a fill at exactly 2× — the
  assumption that made `docs/106` wrong. `docs/109` measured the stop as strictly
  worse in 400 of 400 seeded runs once real fill slippage is applied.
- **No slippage.** Entry at the open and exit at the close, both as printed. Four
  legs means four spreads to cross, twice.
- **Daily bars only.** Nothing here says what the position looked like at 11:00,
  or whether it would have been stopped out before the close it is credited with.

**A structure that returns −0.4 points before any of that does not become
profitable after it.**

---

## 3.1 A DEFECT IN THIS SCRIPT, FOUND BY ITS OWN TEST

`bt-condor-clean.js` was written on 2026-09-08, the same day as the sweep for
`null ≠ 0` defects elsewhere in the repository. It contained one:

```js
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
```

`Number('')` is **0**, and `Number.isFinite(0)` is **true**. So a blank CLOSE
cell would have been priced as zero — and a short leg whose close is zero keeps
the **entire premium**. A missing cell would have manufactured a maximum-profit
expiry.

`test/bt-condor-clean.test.js` §2 caught it before the result was used for
anything. The fix is explicit: empty string, null and undefined all return null
before any coercion.

**Re-run after the fix: every figure above is unchanged.** No expiry in this
twelve-year set has a blank close, so the defect was latent rather than active.
That is stated because it was checked, not assumed — the numbers were re-derived
and compared, not reasoned about.

---

## 4. WHAT THIS DOES AND DOES NOT SAY

- **[MEASURED]** On twelve years of NIFTY expiry days, the condor as configured —
  1.5% OTM shorts, 200-point wings, held to the close — has no detectable edge and
  a negative mean.
- **[MEASURED]** The wings cap the tail at roughly a third of the naked worst case.
- **[UNKNOWN]** Whether a different wing width, a different OTM%, or a
  non-expiry-day entry changes this. Nothing was swept — the parameters were read
  off the engine so that what is measured is what is running. Sweeping them would
  raise the declared trial count, which is exactly the trade the deflated Sharpe
  exists to price.
- **[UNKNOWN]** Whether the engine's `stopMult: 2.0` helps or hurts here. `docs/109`
  says it hurts on the naked structure. Untested on the condor.
- **[OPINION]** The honest description of this structure is *"a defined-risk
  position that pays for its definition with its expectancy."* Whether that trade
  is worth making is a decision about survivability, not about edge — and it
  should be made in those terms rather than by citing a backtest.

---

## 5. WHAT CHANGES ELSEWHERE

- `docs/007`'s *"no backtest of the condor exists"* is now **superseded**: one
  exists, and the answer is no edge.
- `docs/113` §5.1 graded the condor **UNKNOWN**. It is now **MEASURED — NEGATIVE**.
- `strangle-engine.js`'s header already carries the VOID banner for its old
  justification. It should now also point here, because "no valid backtest" and
  "a valid backtest showing no edge" are different states and the second one is
  actionable.
- Nothing here is a reason to switch the engine off *by itself* — it is paper, and
  a forward test of a structure with a capped tail is a reasonable thing to run.
  It is a reason to stop describing it as validated, and to decide deliberately
  whether ₹7 lakh of notional is what a no-edge paper experiment should carry.

Run it: `node bt-condor-clean.js`.
