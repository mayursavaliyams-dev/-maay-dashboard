# research/ — Python analysis beside the Node bot

The trading bot stays in Node. This folder is where research is done in Python:
backtests, statistics, and pandas views of the same data the bot uses.

## What it may and may not do

- It **reads** `bt-data/` and `data/`. It never writes to them.
- It never talks to a broker, never places an order, and never imports the bot's
  runtime.
- It does not replace a Node script until it has **proved** it gives the same
  answer.

## The parity rule

A port of an existing Node script is a draft until a test runs both over the real
data and gets identical counts and totals. For the first port:

```
research/btst_otm_grid.py   ⇄   bt-btst-otm-grid.js --json
research/condor.py          ⇄   bt-condor-clean.js --json
research/bhav.py            ⇄   bt-lib.js loadDay() / leg()
research/expiry.py          ⇄   bt-expiry-buy-vs-sell.js loadExpiryData() / seriesOf()
research/validate.py        ⇄   bt-validate.js (PSR, DSR, moments) + bt-report.js report()
research/charges.py         ⇄   charges.js roundTripCharges()
```

Every research result should be reported through `validate.report()`, not as a bare
win rate. It requires the unit of one observation and the number of configurations
tried, and it prints the Deflated Sharpe verdict with the trial-count ladder.

Exact parity needs JavaScript's number rules, and three of them differ from
Python's by default. `research/jsnum.py` holds them:

| rule | JavaScript | Python default |
|---|---|---|
| empty string to number | `+''` is `0` | `float('')` raises |
| rounding a half | `Math.round(2.5)` is `3` | `round(2.5)` is `2` |
| adding many floats | plain left-to-right | `sum()` compensates since Python 3.12 |

## Modules

| module | what it is |
|---|---|
| `bhav.py` | the bhavcopy loader, identical filters to `bt-lib.js` |
| `charges.py` | Indian option round-trip costs, identical to `charges.js` |
| `btst_otm_grid.py` | docs/140's BTST 3×3 OTM measurement |
| `expiry.py` | NIFTY expiry-day loader: settling contracts and the underlying |
| `condor.py` | the iron condor strangle-engine.js runs, vs the naked strangle |
| `validate.py` | Sharpe, t, skew, kurtosis, PSR, Deflated Sharpe, and the report footer |
| `frames.py` | pandas DataFrames of bhavcopy option rows and the NIFTY daily index |
| `jsnum.py` | the JavaScript number rules the ports depend on |

`frames.py` follows the project's two data rules: a missing value is NaN, never 0,
and every file that could not be used is listed in `df.attrs['problems']`.

## Run

```
npm run research:test                          # all Python tests, parity included
python -m research.btst_otm_grid               # the BTST report
python -m research.btst_otm_grid --json        # same JSON as the Node --json
```

```python
from research.frames import bhav_frame, index_frame
opts = bhav_frame(start='2026-01-01', near_only=True)
nifty = index_frame()
```

`bt-data/bhav` is git-ignored. Tests that need it skip with a stated reason when it
is absent, instead of passing without checking anything.
