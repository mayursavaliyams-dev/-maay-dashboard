# 144 — Research layer v2: validation statistics and the running condor

2026-09-14. The second version of `research/` (docs/143). Two things were added,
and both were proved against the Node originals on the full archive before any
number was trusted:

1. **Statistical validation** — Sharpe, t, skew, kurtosis, the Probabilistic Sharpe
   Ratio, the Deflated Sharpe Ratio, and the report footer. Every research result
   can now carry them.
2. **The iron condor that `strangle-engine.js` actually runs**, measured against a
   naked strangle.

---

## 1. WHY THESE TWO

The condor is the structure the strangle engine is configured to run with ₹7L
(`STRANGLE_FORCE_CONDOR`, `STRANGLE_CAPITAL`). `bt-condor-clean.js` is the only valid
backtest of it: the strike comes from the prior session's close, which is the fix
that voided the earlier selling scripts.

A backtest number without its statistics is a point estimate. `bt-report.js` and
`bt-validate.js` are how the Node side states results to the project's standard, so
they were ported first and the condor was reported through them.

---

## 2. WHAT WAS ADDED

| module | ports | what it is |
|---|---|---|
| `validate.py` | `bt-validate.js` and `bt-report.js` | normal CDF and inverse, moments, Sharpe, PSR, expected-maximum Sharpe, DSR, t-statistic, and `report()` with the trial-count ladder and 200 symmetric draws |
| `expiry.py` | `loadExpiryData()` and `seriesOf()` | NIFTY expiry-day contracts and underlying; weekly or monthly classified from the data |
| `condor.py` | `bt-condor-clean.js` | the iron condor against the naked strangle, per expiry |
| `cli.py` | — | keeps the command-line reports from crashing on Windows |

`report()` requires the unit of one observation and the number of configurations
tried. There is no default for the trial count, because a default of 1 is the most
flattering value it can take. `None` means unknown, and then no verdict is given.

`bt-condor-clean.js` gained `--json`, so the two implementations are compared by
value.

---

## 3. THE RESULT, IDENTICAL IN BOTH LANGUAGES

448 NIFTY expiries, strikes from the prior close, entry at the open, exit at the
close, net of charges, in points per unit:

| structure | n | mean | median | win% | worst | best |
|---|---|---|---|---|---|---|
| naked strangle | 448 | 4.8 | 3.5 | 82% | −521 | 372 |
| iron condor | 444 | −0.4 | 0.2 | 53% | −162 | 130 |

The wings did what wings do: the worst expiry went from −521 to −162. They also took
the whole mean.

### The condor through the validation footer

| | weekly | monthly |
|---|---|---|
| n (expiries) | 302 | 142 |
| mean / sd | 0.791 / 24.257 | −2.804 / 22.460 |
| t | 0.57 | −1.49 |
| skew / kurtosis | −1.93 / 17.71 | −3.80 / 24.53 |
| PSR (SR > 0) | 0.7081 | 0.0297 |
| **Deflated Sharpe (4 trials)** | **0.3189** | **0.0006** |
| **verdict at 95%** | **FAILS** | **FAILS** |
| same mean/sd/n, symmetric — median of 200 | 0.3013 | 0.0048 |

Trial-count ladder, weekly: `1: 0.71  2: 0.52  5: 0.27  10: 0.16  25: 0.08  50: 0.05`.
It does not pass at any declared trial count.

> **Corrected 2026-09-15.** The first rung originally printed `1: 1.00 ✓`. A
> review found `expectedMaxSharpe` evaluated Φ⁻¹(1 − 1/1) = −∞ at one trial, so
> the Deflated Sharpe was 1.0 — a pass — for *any* series, including ten straight
> losses. One trial is no selection: the expected maximum of a single null draw
> is 0, and the DSR then equals the PSR. Fixed in `bt-validate.js` and
> `validate.py`; the rung now reads 0.71, which is the PSR.

The symmetric comparison fails too, so the verdict is not caused by the fat left
tail. **The Sharpe is too low to mean anything.**

These figures are unchanged from what the Node script reports. They are recorded
here because the Python port now reproduces them, not because anything new was
measured about the condor.

This result carries the same limits `bt-condor-clean.js` states: no stop, no
slippage, and daily bars. Each of those makes the result look better than it would
trade.

---

## 4. PARITY

| test | outcome |
|---|---|
| every `bt-validate.js` function, on six series, including zero variance, n = 3, n = 4, a short-premium shape and 500 random returns | identical |
| `report()` with 4 trials and with unknown trials, including the ladder and the symmetric-draw median | identical |
| `loadExpiryData()` over the full archive: dates, expiries, monthly count, settling rows, and the sum of underlying | identical |
| `bt-condor-clean.js --json` in full | **identical: counts exact, every float within 1e-9** |

JavaScript behaviours the port had to reproduce, in addition to the three in docs/143:

| behaviour | JavaScript | Python default |
|---|---|---|
| `x \|\| 1e-9` when x is NaN | NaN is falsy, so 1e-9 | NaN is truthy |
| `Math.sqrt(-1)` | NaN | raises `ValueError` |
| the symmetric-draw generator | `(seed * 1664525 + 1013904223) >>> 0` | needs `% 2**32` |
| `Math.max(0, NaN)` | NaN | `max(0, nan)` is 0 |

---

## 5. TWO DEFECTS FOUND, BOTH IN MY OWN TEST AND CLI CODE

### The parity tests were comparing the wrong strings

The first run failed on the verdict text: `FAILS DSR @95% — likely overfit` against
the same words with `�` in place of the dash.

Both source files hold the correct UTF-8 bytes, `e2 80 94`. The fault was in the tests.
`subprocess.run(text=True)` decodes Node's output with the Windows locale code page,
cp1252, which turns the UTF-8 dash into `â€"`. The terminal then showed the two strings
the wrong way round: **the corrupted one was Node's, not Python's.**

Every Node call in the tests now uses `encoding='utf-8'`. The BTST parity test had the
same latent bug and only passed because its output held no non-ASCII text.

### The command-line report crashed when redirected

`python -m research.condor > out.txt` exited 1 with `UnicodeEncodeError` on the `✓` in
the ladder. A redirected or piped stdout on Windows uses cp1252, which has no `✓`. A
real console uses UTF-8, which is why the manual run worked.

`research/cli.py` now sets the output error handler to `replace`, without changing the
encoding. Measured after the fix: exit 0, 53 lines, empty stderr, and `✓` written as
`?`. `test_cli.py` first proves a cp1252 stream really does crash, then proves the
helper stops it.

---

## 6. STATE

| | |
|---|---|
| Python tests | **42 of 42 passed**: 39 in the full suite, including four full-archive parity checks, plus 3 CLI tests |
| Node suite | **155 of 156**; the one failure is `capture-coverage` (the 08:50 task) |
| full Python run | about 3 minutes 20 seconds |

```
npm run research:test
python -m research.condor
python -m research.condor --json
```

---

## 7. WHAT IS NEXT FOR THE LAYER

Ports already bhavcopy-based and in reach: `bt-expiry-buy-vs-sell.js`, whose loader
is now ported, and which is behind docs/104's weekly-selling result (t = 2.50,
Deflated Sharpe 0.79 at 10 trials, FAILS).

The rule does not change. A port gets a `--json` on the Node side and a full-archive
parity test, and its numbers are not quoted until that test passes.
