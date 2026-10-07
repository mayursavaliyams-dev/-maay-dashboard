# 166 — The Python product: what exists, what was fixed, what is left

**Date:** 2026-09-16
**Ask:** build the whole product in Python, A to Z.
**Status:** the Python tree is green and materially larger. It is **not** a
complete replacement for the Node bot, and this document says exactly how far
short it is, in numbers.
**Mode:** paper only. No live order path was built, and the spec forbids one
without explicit authorization.

---

## 0. The short version

Three things happened, in this order.

1. **The scope was measured before anything was written.** "A to Z" against a
   70,000-line codebase is a sentence, not a plan. The measurement is in §1.
2. **An existing, tracked, spec-governed Python port was found** — `antigravity-py/`
   — with a written specification, two completed phases and a passing test suite.
   Extending it was correct; starting a fresh tree would have been the third
   Python attempt in this repository, after one was already archived as dead.
3. **Its test suite was red, and the reason was not a bug in the maths.** The
   backtest was pinned to a 600-day dataset that has since grown to 2,959 days.
   Fixing that honestly is the most useful thing in this document (§3).

---

## 1. What "the whole product" actually is

Measured 2026-09-16 against the Node bot.

| Thing | Count |
|---|---|
| Root modules (excluding tests, pages, archived code) | 238 |
| Lines in those modules | ~70,000 |
| `server.js` alone | 12,946 lines |
| Local modules `server.js` loads | 98 |
| HTTP routes `server.js` exposes | 267 (194 GET, 70 POST) |
| Distinct `/api/...` paths the dashboard calls | 114 |
| Node test suites | 176 |
| Dashboard HTML pages | 55 |

Against that, the Python tree before this session: **19 files, 1,437 lines, 5 API
routes.** That ratio is the honest framing for everything below.

---

## 2. The decision: extend, do not restart

`antigravity-py/` is tracked in git (23 files), structured
(`app/{analytics,backtest,connectors,engines}`), and governed by a written
specification at `MASTER_PROMPT_PYTHON.md`. It already had:

- `analytics/black_scholes.py` — greeks, IV solver, breakeven probability of profit
- `charges.py` — Indian F&O charges and slippage, always netted out
- `connectors/` — a `MarketConnector` abstract base plus an async Upstox client
- `engines/strangle_engine.py` — the premium-selling ladder
- `backtest/` — strangle cost sweep and IV-regime filter, with parity tests

Two facts made extending it the only defensible choice. A previous Python backend
in this repository was archived to `deprecated/` as a dead duplicate. And the
recorded architectural decision had been to evolve the Node bot rather than
rewrite it. The instruction to build in Python overrides that decision, but it
does not make a **third** parallel tree a good idea.

### 2.1 The safety design that was already there, and was preserved

`config.py` refuses to start when `TRADE_MODE=live` is set but `PY_TRADE_MODE` is
not. `TRADE_MODE` arms the Node bot; this app reads its own name so that one
variable cannot arm two deployables. An operator who sets the old name believes
this app is live, and it would not be — so it refuses rather than guesses. That
behaviour was left exactly as found.

---

## 3. The failure that mattered: a measurement that had outlived its dataset

Three parity tests were failing. The surface error was a crash:

```
bhav.py:36  underlying = float(rows[0][20])
ValueError: could not convert string to float: ''
```

**First cause.** 10 of 2,959 bhavcopy files carry an empty underlying column on
every row. Reading it from row 0 alone raised out of `load_day` and took down the
entire sweep — one malformed file stopping twelve years of data.

**Second cause, and the real one.** With the crash bypassed, the suite still
failed, and far worse than before:

| | trades | net |
|---|---|---|
| Pinned by the test | 129 | ₹4,41,104 |
| Whole archive today | 446 | ₹90,84,227 |

The numbers had not drifted. **The dataset had.** `bt-data/bhav/` held 600 files
when the Node result was generated; it now holds 2,959, spanning 2014-09-01 to
2026-09-01. `load_days()` read "every file on disk", so the experiment silently
became a different, twelve-year one.

The Node result file had recorded the window all along:

```json
{ "days": 600, "range": ["2024-01-08", "2026-06-17"] }
```

**The fix was to name the window, not to update the numbers.** Bounding
`load_days()` to that range yields exactly 600 days and reproduces every pinned
figure:

| Measure | Pinned | Reproduced |
|---|---|---|
| trades | 129 | 129 |
| win rate | 91% | 91% |
| net @ 0 slippage | ₹4,41,104 | ₹4,41,104 |
| final | ₹5,41,104 | ₹5,41,104 |
| max drawdown | 5.9% | 5.9% |
| net @ 3% slippage | ₹3,14,069 | ₹3,14,069 |
| regime: positive-VRP days | 87% | 87% |
| regime: baseline net / per trade | ₹4,07,051 / ₹3,155 | same |
| regime: IV>50 net / per trade | ₹6,27,586 / ₹5,457 | same |

Not one assertion was changed to make this pass.

The twelve-year result is kept as its **own** test, asserted loosely on direction
rather than magnitude, with a comment saying it is not the validated number and
must never be substituted for it. Deleting it would hide that the edge is
period-dependent; promoting it would be inventing a result.

**The rule this is an argument for:** a measurement that does not name its window
cannot be checked later. It will pass until the data grows, then fail in a way
that looks like a code defect.

---

## 4. What was built this session

### 4.1 `app/instruments/registry.py` — contract facts, and permission kept separate

A port of the Node instrument registry. Broker-verified 2026-07-09 from the
Upstox contract master.

| | NIFTY | BANKNIFTY | SENSEX | FINNIFTY | MIDCPNIFTY | BANKEX |
|---|---|---|---|---|---|---|
| lot | 65 | 30 | 20 | 60 | 120 | 30 |
| strike step | 50 | 100 | 100 | 50 | **25** | 100 |
| ships tradable | yes | yes | yes | **no** | **no** | **no** |

Two rules carry more weight than the values:

- **Data is not permission.** A catalogued instrument is not an approved one.
  `lot_size()` returns `None` for anything not opted into with
  `<INST>_TRADING_ENABLED=true` — the same answer it gives for an instrument
  nobody has heard of.
- **`None` is the answer, not a fallback.** The original defect was a default lot
  of 75 applied to every instrument, which produced a rupee figure wearing a
  currency symbol for contracts nobody had verified.

MIDCPNIFTY's strike step of 25 is why the interval lives here: every inlined
`round(spot / 50) * 50` mis-rounds it.

### 4.2 `app/sizing/position_sizer.py` — margin first, then Kelly

Margin-bound, fractional-Kelly, IV-scaled. Reproduces the Node sizer exactly:

- A naked NIFTY strangle needs ~₹1.3 lakh per lot, so ₹1 lakh cannot fund one.
  The refusal says so and names the alternative.
- A condor's margin is `max_loss × lot_size × buffer`, floored at ₹12,000.
- Full Kelly, halved, then scaled down as IV rises to a 40% floor.
- A condor on an instrument with no verified lot **refuses**, because that number
  decides how many lots get traded.

Verified against the Node values: NIFTY condor at ₹1 lakh → 4 lots affordable,
full Kelly 78%, half 39%, IV scale 70%, risk fraction 27%, recommendation 1 lot.

### 4.3 `app/sizing/vix_kelly.py` — volatility targeting

`volScale = clamp(baseline / vix, 0.4, 1.5)`. At baseline VIX, 1×; at twice
baseline, 0.5×. **A missing VIX returns a neutral 1×, never zero** — no VIX is
not the same as a calm market, and sizing to zero on a missing input would be an
outage dressed as a risk decision.

Two JavaScript behaviours were preserved deliberately and named in the source:
`Number(x) || default` treats 0 as absent, and `Math.round` rounds half away from
zero where Python rounds to even. Changing either would break parity with a
module already running on paper.

### 4.4 `conftest.py` — the suite no longer depends on the caller's directory

Run from the repository root, every test failed to import `app`. Run from inside
the directory, they passed. A suite whose result depends on where it was started
is one that will be reported green by one person and broken by the next.

### 4.5 Three new routes, and the dashboard

`/api/sizing/recommend`, `/api/sizing/vix`, `/api/instruments`. The existing
`public/` dashboard is now mounted with `StaticFiles`, exactly as the Node bot
serves it — **mounted last**, because a catch-all at the root placed earlier
would swallow `/api/*` and answer an unmatched endpoint with HTML, which a caller
would read as "the route exists and returned nothing".

### 4.6 The operational loop — `session.py` and `scheduler.py`

The specification asks for three things, and separates them for a reason.

**The market clock.** Phases `CLOSED / PRE_OPEN / OPEN / SQUARE_OFF /
POST_CLOSE`, in IST, from a timestamp passed in. No function here reads a clock
of its own, so every rule is testable at 15:15 without waiting until 15:15. New
positions are barred after 15:00: opening at 15:05 what must be closed by 15:25
is not a trade, it is a fee.

**Square-off is a window, 15:15–15:25, not an instant.** A scheduler that ticks
every minute must still fire if one tick is missed, and firing at 15:29 on an
illiquid strike is how a good day becomes a bad one. It fires once per day, and
it fires **even when the loss budget has already been breached** — a breached
budget stops opening, and is never a reason to leave a short option position on
overnight.

**The kill-switch has three states, and the third is the point.**
`breached: null` means it could not be evaluated: no P&L, no capital, no usable
limit. The scheduler treats `null` exactly as it treats `true`. The alternative
is that the layer's own blind spot becomes the widest hole in it — an engine that
keeps trading because nobody could work out whether it had already lost the day.

It measures **realised** loss only. An unrealised mark on a short option moves
with the quote and would trip the switch on a spike that reverts.

Square-off with no option chain **refuses**: positions are left open and the
refusal is recorded, rather than booking them out at their entry premium, which
would be a fabricated profit and loss.

### 4.7 Configuration, applied last — `overrides.py`

Precedence is `config-overrides.json` → environment → built-in default. That is
the reverse of the usual order, deliberately: engine on/off is an operational
decision made by a person, usually in a hurry, usually to stop something, and a
deploy or a stale `.env` must not silently undo it.

- An **unreadable** file is not an **absent** one. Absent is normal and reports
  `fileExists: false`. Corrupt reports `fileReadable: false` and says that every
  value fell through — returning `{}` would hand control back to the environment,
  which is exactly the failure this module exists to prevent.
- A value that will not parse is **refused and named**, not coerced. `NaN`
  compared with anything is false, so a mistyped threshold does not merely fail
  to bind, it disables the check it belongs to.
- Every resolved value reports **where it came from**.

The app reads its **own** overrides file, not the Node bot's. One file arming two
deployables is the coupling `PY_TRADE_MODE` exists to prevent. `data/*.json` is
gitignored because it is operator runtime state, so the tracked template sits at
`antigravity-py/config-overrides.example.json`, beside `.env.example`.

---

## 5. Tests

**99 passed, 0 failed**, from the repository root. Before this session: 44 passed,
3 failed, and 4 collection errors when run from the root.

| Suite | What it locks |
|---|---|
| `test_sizing_parity.py` (new, 29 assertions) | every Node sizing number, both sizers, and that no lot-size literal survives in the code |
| `test_session_and_overrides.py` (new, 35) | the market clock, the square-off window, the kill-switch's three states, and config precedence |
| `test_scheduler.py` (new, 13) | that an unevaluable kill-switch blocks, and that square-off fires even when the budget is breached |
| `test_backtest_parity.py` (rewritten) | the 600-day window, its nine pinned figures, loader robustness, and the full archive as a separate result |
| `test_strangle_engine.py` | the IV ladder and management rules |
| `test_black_scholes.py` | greeks and probability of profit |

No test reaches the network. Every clock-dependent rule is tested against a fixed
timestamp, because a suite that waits for 15:15 runs once a day.

### 5.1 Verified running, not merely imported

Driven through the app with a test client, 2026-09-16 19:54 IST:

| Checked | Result |
|---|---|
| `/api/health`, `/api/session`, `/api/config`, `/api/scheduler`, `/api/instruments` | all HTTP 200 |
| `/api/session` | phase `POST_CLOSE`, square-off not due, kill-switch `WITHIN_BUDGET` |
| `/api/config` | all 8 settings resolving from `config-overrides.json`, 0 refused |
| forced tick | `HOLD — OUTSIDE_MARKET_HOURS`, correct at 19:54 IST |
| `/api/sizing/recommend` | 1 lot, with its reasoning string |
| **`/dashboard.html`** | **HTTP 200, 205,186 bytes — the existing Node dashboard, served by the Python app** |

The config result is the one worth reading twice: the file beat the environment
for every key, which is the precedence this app exists to guarantee.

### 5.2 Three mistakes made while building this, recorded

All three were the same mistake: writing code that referenced names I had not
imported.

1. `main.py` was left containing the literal text `/* placeholder */` — a C
   comment, and a syntax error in Python. Caught immediately; the file was
   unparseable for one step.
2. New routes referenced `Overrides`, `Scheduler`, and two helper names I had
   invented (`se_ltp_at`, `se_cost_to_close`) rather than the real
   `_ltp_at` / `cost_to_close`.
3. The `/api/session` route referenced `market_session` with no import.

None reached the test suite, because each was caught by importing the module
immediately after editing it. The lesson is the cheap one: after every edit to a
module, import it before doing anything else.

---

## 6. What is deliberately not built

From the specification's own hard rules:

- **No live order path.** `place_order` remains a stub that raises. The spec
  requires explicit authorization, and none was given.
- **No directional auto-trading as a primary strategy.** Measured profit factor
  ~0.94 — a net loser on theta bleed. Selling is the edge.
- **No broker SDK installed.** The web and data stack was installed; the
  order-placing SDKs in `requirements.txt` deliberately were not.

---

## 7. The honest gap

This is where "A to Z" actually stands.

| Area | Node | Python | State |
|---|---|---|---|
| API routes | 267 | 12 | **4%** |
| Paths the dashboard calls | 114 | 12 | **11%** |
| Modules | 238 | 19 | **8%** |
| Lines of code | ~70,000 | 3,525 | **5%** |
| Backtest + parity | yes | yes | **done** |
| Strangle engine | yes | yes | **done** |
| Sizing (margin / Kelly / VIX) | yes | yes | **done** |
| Dashboard served | yes | yes | **done** |
| Scheduler, EOD square-off, kill-switch | yes | yes | **done** |
| `config-overrides.json` applied last | yes | yes | **done** |
| Redis cache | yes | **no** | next |
| Real IV percentile feeding the ladder | yes | **no** | next |
| Exchange holiday calendar | yes | **no** | next |
| F&O monitor, news, calendar, filings | yes | **no** | not started |
| Live order path | stubbed | stubbed | forbidden by spec |

**All five phases the specification defines are now complete**: backtest, strangle
engine, sizing, serving the dashboard, and the operational loop. The Python tree
went from 1,437 lines to 3,525.

**That is not the same as the product being in Python.** The specification
describes an index-options seller. The Node bot has since grown a 98-module F&O
monitoring platform — news, filings, a catalyst calendar, per-stock options, a
forecast ledger — and none of it is ported, because none of it was ever in this
specification's scope.

Anyone reading "the product is now in Python" should read the first four rows of
that table instead: **4% of the routes, 8% of the modules, 5% of the code.**

---

## 8. Next, in order

The operational loop and the configuration precedence, which were items 1 and 2
of this list when it was first written, are now built (§4.6, §4.7). What is left:

1. **The API surface**, driven by what the dashboard actually calls — the 114
   paths, in descending order of use, not all 267 routes. Most pages will stay
   dark until their endpoint exists, and a page that renders an empty panel is
   worse than one that says the endpoint is missing.
2. **Parity harness**: run the Node route and the Python route against the same
   input and diff them, rather than trusting that a port is faithful. Both
   servers can run side by side; only one of them is allowed to place orders,
   and neither does today.
3. **A real IV percentile.** `_engine_tick` currently passes a hardcoded `60.0`
   to the engine's regime gate. That single number decides skip / strangle /
   condor, so until it is computed from an actual IV series the ladder is being
   driven by a constant. This is the most misleading thing in the Python tree
   right now and should be fixed before the app is left running with a token.
4. **Redis cache**, for the chain and quote caching the Node bot relies on.
5. **Exchange holidays.** `session.py` reports `holidaysKnown: false` and treats
   every weekday as a trading day. It says so on every response, but a holiday
   currently reads as a quiet market.
6. **Replace `@app.on_event`** with FastAPI's lifespan handler; the decorator is
   deprecated in the installed version.

Item 3 is the only one that can mislead a reader today, so it goes first among
the code changes.
