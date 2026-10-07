# 143 — A Python research layer beside the Node bot

2026-09-14. The operator asked about converting the project to Python. The
recommendation was not to rewrite the bot, and to add Python where it helps most:
research and backtesting. The operator chose that option. This document records
what was built and what it proved.

---

## 1. WHY NOT A REWRITE

| | |
|---|---|
| production JS | 241 files, 67,063 lines |
| `server.js` alone | 12,286 lines |
| test suites | 155, 31,129 lines |
| pages | 55 |

A rewrite would replace the code and its safety net at the same time. It has also
been tried on a small scale here already. `deprecated/backend/` is about 1,000 lines
of Python FastAPI that was archived on 2026-06-27: the Node server already did the
same job, the dashboard never called it, and the two copies drifted apart.

Changing the language would also leave every real blocker to live trading in place:
no static IP, no confirmed fills, no broker-side stop, and no proven strategy edge.

---

## 2. WHAT WAS BUILT — `research/`

The bot stays in Node. `research/` only **reads** `bt-data/` and `data/`. It never
writes to them, never contacts a broker, and never imports the bot's runtime.

| module | what it is |
|---|---|
| `bhav.py` | the bhavcopy loader, with the same filters as `bt-lib.js` |
| `charges.py` | Indian option round-trip costs, identical to `charges.js` |
| `btst_otm_grid.py` | the docs/140 BTST 3×3 OTM measurement, ported |
| `frames.py` | pandas DataFrames: bhavcopy option rows and the NIFTY daily index |
| `jsnum.py` | the JavaScript number rules the ports need |

```
npm run research:test                       # all Python tests, parity included
python -m research.btst_otm_grid            # the report
python -m research.btst_otm_grid --json     # the same JSON the Node script prints
```

`bt-btst-otm-grid.js` gained a `--json` flag so the two implementations can be
compared by value rather than by printed text.

---

## 3. THE PARITY RULE, AND WHAT IT TOOK

A port is a draft until a test runs it and the Node original over the real data,
and gets identical counts and totals.

Exact parity needed three JavaScript rules that Python does not follow by default:

| rule | JavaScript | Python default |
|---|---|---|
| empty CSV field to a number | `+''` is `0` | `float('')` raises |
| rounding a half | `Math.round(2.5)` is `3`, `toFixed` rounds half up | `round(2.5)` is `2` |
| adding many floats | plain left-to-right | `sum()` has compensated for float error since Python 3.12 |

The third one is the easiest to miss. `sum()` is *more* accurate, and therefore gives
a different total from `Array.reduce`. The ports accumulate in a plain loop.

### Result

| test | outcome |
|---|---|
| `charges.py` against `charges.js`, nine inputs including a negative premium and a zero exit | identical, breakdown included |
| `bhav.py` against `loadDay()` on real files, including a zero-underlying day | identical |
| `btst_otm_grid.py` against `bt-btst-otm-grid.js --json`, default run, 2,959 files | **identical counts; totals equal to the 6th decimal** |
| the same, selling at the next close | **identical** |

The parity runs took 62 and 88 seconds.

---

## 4. A BUG FOUND BY MEASURING, IN MY OWN CODE, BEFORE IT SHIPPED

To use `frames.index_frame()` for real, I compared the NSE index closes against
the bhavcopy's underlying close on every day both sources cover.

The first result was 2,288 matching days out of 2,289. The one mismatch was
2023-10-04: the index said 17,624.05 and the bhavcopy said 19,436.1.

The raw file `bt-data/index/20231004.csv` actually says **19,436.1**, which agrees
with the bhavcopy. The value 17,624.05 belongs to **10 April 2023**. Counting the
date formats across the whole archive explained it:

| date format in the file | files |
|---|---|
| `dd-mm-yyyy` | 2,244 |
| `dd/mm/yyyy` | 47 |

Three files write the date **month-first**: `20230406.csv` says `04-06-2023`,
`20230410.csv` says `04-10-2023`, and `20230411.csv` says `04-11-2023`. My parser
read every date day-first, so 10 April became 4 October.

The finding is not a wrong price in the data, and not only a parser bug. The archive
is inconsistent, and a day-first parser silently moved a row by six months.

Fixed:

- The date now comes from the **filename**. The field is still read, and every file
  whose field disagrees with its name is reported in `df.attrs['warnings']`.
- Duplicate dates are reported.
- A regression test pins 2023-04-10 at 17,624.05 and 2023-10-04 at 19,436.1.
- A second test requires the index close to equal the bhavcopy underlying on every
  shared day. It now passes on all of them.

It was also found that `frames.py` merged two different things into one list: files
that produced **no** row, and rows that were **kept** but carry a note. Those are now
`problems` and `warnings`, and they are never merged.

---

## 5. THE DATA RULES `frames.py` KEEPS

- **Null is not zero.** `bhav.py` keeps JavaScript's `'' → 0` so that it can match
  Node. `frames.py` turns that 0 back into NaN before anyone averages it. A missing
  lot is `<NA>` in a nullable integer column, never a guessed 75.
- **Nothing is dropped silently.** Every index file ends up either as exactly one row
  or in `problems`. The test asserts that rows plus problems equals files seen.

---

## 6. STATE

| | |
|---|---|
| Python tests | 21: 19 fast plus 2 full-archive parity, all passing |
| Node suite | 154 of 155; the one failure is `capture-coverage` (the 08:50 task) |
| requirements | `research/requirements.txt` asks for `pandas>=2.2`, because the root `requirements.txt` pins pandas below 3.0 for the API |
| `npm test` | does not run the Python tests. They need Python and take minutes; `npm run research:test` runs them |

---

## 7. HOW TO ADD THE NEXT PORT

1. Give the Node script a `--json` output of its counts and totals.
2. Port it using `bhav.py`, `charges.py` and `jsnum.py`, not new parsers.
3. Write a parity test like `test_btst_parity.py`.
4. Treat the port as a draft until that test passes on the full archive.
