# 130 — Rebuild: PHASE 1 audit and PHASE 2 architecture report

2026-09-10. An audit of the existing system against a specification for a
broker-connected intraday platform on ₹4,00,000 with hard risk controls.

Grades: **[VERIFIED]** I ran it or read the line · **[AUDITED]** found by a
sub-agent and spot-checked · **[MEASURED]** counted.

---

## 0. THE ONE THING TO SAY BEFORE ANY ARCHITECTURE

The specification's own strategy baseline — closed 5-minute candles, EMA
9/21/50/80/200 stack, VWAP side, RSI, volume confirmation, intraday directional,
1:3 R — is the exact shape this repository has already measured on real data:

| | trades | win | net | **PF** |
|---|---|---|---|---|
| NIFTY | 1,200 | 32.3% | −703.1 pts | **0.94** |
| BANKNIFTY | 1,200 | 32.2% | −924.8 pts | **0.97** |
| SENSEX | 1,200 | 30.0% | −4,231.2 pts | **0.89** |

Real 1-minute index bars, 2025-09 → 2026-06. And `docs/009` records the trap:
*"First-100 trades: +312 pts, PF 1.31. At 1,200: PF 0.94. The early result was
noise."*

That is not a reason to stop. The spec says the goal is *"disciplined execution
and capital protection — not guaranteed profits"*, and **the execution and
protection half is worth building whatever the strategy turns out to be worth.**
It is a reason to treat PHASE 10 as the load-bearing phase rather than a
formality, and to build the risk layer so that it holds even when the strategy
does not.

---

## 1. SCALE [MEASURED]

| | |
|---|---|
| root modules | 174 |
| `server.js` alone | **11,997 lines** |
| total root + test JS | **84,070 lines** |
| test suites | 145 |
| pages · docs | 33 · 196 |
| structure | **flat** — no `src/`, `core/`, `brokers/` |
| database | **none.** `db/` holds one unused `.sql`; `data/trading.db/` is a directory of five 2-byte stubs |
| live feed | **REST polling.** The only WebSocket client belongs to the inactive broker |

---

## 2. THE TEN FINDINGS THAT DECIDE THE REBUILD

### F1 — The live broker cannot place an order [VERIFIED]

`upstox-connector.js:544` — `throw new Error('Upstox placeOrder not implemented
— paper mode only')`. `.env` selects `LIVE_CONNECTOR=upstox`. The only connector
with a working `placeOrder` is Dhan, which the vendor blocks with HTTP 451.

**The system is paper-only by accident, not by design.** Reaching LIVE at all
requires writing Upstox order placement, which does not exist.

### F2 — capability is decided by shape and by source text, never by trying [VERIFIED]

**Correction to an earlier draft of this section.** I wrote that nothing detects
a broker that cannot place an order. That was too strong. There are two
functions, and they are not equally blind:

- `broker-connector.js:30` `conforms()` checks **shape only**. Measured on the
  real Upstox connector, whose `placeOrder` throws unconditionally:
  `{ok: true, missing: [], core: 12, present: 12}`.
- `connector-select.js:150` `orderCapability()` is better — it reads the
  function's own source text and returns `refuses` for Upstox, `live-capable`
  for Dhan. Both measured. Credit where due.

But `orderCapability` decides by regular expression over
`Function.prototype.toString`. I built a connector that throws
`'SmartAPI session expired'` — a realistic Angel One failure — and it was graded
**`live-capable`**. Anything that fails for a reason other than the two phrases
`not implemented` / `paper mode only` reads as working, and any bundler that
rewrites source defeats the check entirely.

So the finding stands in narrowed form: **capability is inferred, never
attempted.** The fix is a probe against the broker — an order status read, a
funds read, or a cancel of a never-placed id — not a look at the code.

`CORE` is also missing `cancelOrder`, `modifyOrder`, `getOrderStatus`,
`getFunds`, `getInstruments` — the five the spec's order state machine and
reconciliation cannot be built without. `limit-order-engine.js:413/486/507`
already calls `modifyOrder`/`cancelOrder`, **which no connector implements.**

### F3 — A broker order id is treated as a fill [VERIFIED]

`execution-engine.js:640`:
```js
orderId = res.orderId || orderId;
```
then the position is booked with a **synthetic** entry: `filledEntry = ltp * (1 +
slipPct)`. Same at `afternoon-engine.js:624` and `stock/stock-engine.js:448`.

`getOrders()` is defined in three connectors and **called from nowhere in
application code.** There is no fill confirmation anywhere in the system.

A broker-level `REJECTED` in a 200 response becomes an open position in the local
book: `live-connector.js:429` returns `status: res?.orderStatus || 'SUBMITTED'`
and no caller reads `.status`.

### F4 — No protective stop ever reaches a broker [VERIFIED]

Every payload is `MARKET` or `LIMIT`. `triggerPrice` appears only as a
pass-through `0`. Grep for a stop order type across production code: **nothing.**

Stops are software, evaluated in a polling loop (`execution-engine.js:767`). If
the process dies, hangs, or the feed stalls, **the position has no protection at
the broker at all.** There is no `UNPROTECTED`/`PROTECTED` state — the spec's
central safety idea has no counterpart here.

### F5 — A failed exit deletes the position and books a P&L [AUDITED]

`execution-engine.js:819-821` catches an exit-order failure, logs it, and
execution **falls through** to `:853-869`, which books the closed position, calls
`setOpenPosition(null)` and records the result. Identical at
`afternoon-engine.js:814` and `stock/stock-engine.js:570`.

The broker may still hold the position. The bot no longer believes it does.

### F6 — The risk engine is skipped in the mode that is running [VERIFIED]

`execution-engine.js:612`:
```js
if (!this.paperMode && _perm.allowed && securityId) {
```
`placeGuarded` — and therefore all of `risk-manager.js` — is **inside** that
branch. `.env` has `TRADE_MODE=paper` and no `ALLOW_LIVE`.

**Every limit in `risk-config.js` is decorative in the current configuration**:
day loss 3%, trailing DD 2%, per-trade 1%, max positions 8, Kelly cap,
`BELOW_MIN_SIZE`. None of it evaluates.

### F7 — Sizing takes one lot even when the budget cannot fund it [VERIFIED]

`execution-engine.js:571`:
```js
// Min 1 lot — even if budget < 1 lot, take it
const lots = Math.max(1, Math.floor(riskAmount / (ltp * this.lotSize)));
```

This is the **direct opposite** of the specification's rule *"If minimum
available lot exceeds allowed risk, SKIP THE TRADE"* — and of the repo's own
`risk-manager.js:102` `BELOW_MIN_SIZE` refusal, which is in the dead path.

It is also **premium-budget sizing, not risk sizing**: the divisor is the option
premium, not the stop distance. The spec requires `allowed ₹ risk ÷ stop risk per
unit`.

### F8 — A fix was applied to two call sites and five were left [VERIFIED]

`server.js:578` states the defect: *"Was `parseInt(process.env.MAX_TRADES_PER_DAY
|| 2)` at two call sites"*, and `:584` builds a hardened reader.

**Recounted 2026-09-11 — the first count said five and was one short.** Raw
`parseInt(process.env.MAX_TRADES_PER_DAY || 2)` survives at **six** sites:
2658, 2802, **4096**, **4371**, 9884 and 11710. The two in bold are the live
engine constructions. The hardened reader is consumed only through
`_maxTradesPerDay()` (server.js:586), called at 2668 and 11604.

Line numbers throughout this document are as of 2026-09-11 and drift whenever
server.js is edited. The greppable string is the durable reference.

`MAX_TRADES_PER_DAY=abc` still makes `count >= NaN` false forever on the path
that trades.

### F9 — Reconciliation runs, and nothing listens [AUDITED]

`reconciliation.js` is well-built: `AGREED | MISMATCH | UNAVAILABLE`, refuses to
read an unverifiable empty as agreement, refuses a stale heartbeat. It sets
`blocking: true` on a mismatch.

**`blocking` is never read.** The only consumers are a readiness snapshot and a
GET route. A `MISMATCH` halts no engine, trips no switch and refuses no order.
There is **no post-reconnect reconciliation** at all.

**Correction.** An earlier draft placed the position book at `server.js:3697`
and called it the F&O book. Line 3697 is a database-stats route. The real
statement is narrower and still holds: the options engines' open positions are
plain module-level variables at **`server.js:3714-3725`** — `openPosition`,
`niftyOpenPosition`, `afternoonOpenPosition` and their NIFTY twin. Grepped: no
restore, no load, no file. Other subsystems do persist theirs
(`data/gamma-blast-open.json`, `data/ai-agents-open.json`,
`data/signal-paper-positions.json`); the directional engines do not. After a
restart the process believes it is flat, and nothing corrects it.

### F10 — The kill switch's FLATTEN action flattens nothing [AUDITED]

`kill-switch.js:110` defines `requiresFlatten()`. **It has no caller.** A switch
tripped with `action: 'FLATTEN'` does nothing beyond blocking entries.

The automatic triggers are observe-only: `server.js:11762` requires
`RISK_KILL_AUTO_ENFORCE=true`, which is not set, so day-loss, consecutive-loss
and staleness limits **log "would have tripped" and halt nothing.**

### And one outside the net

**Correction.** I wrote that `stock/stock-engine.js:440` and `:561` call
`placeOrder` with no guard at all. That is wrong and unfair to the file. Read at
`:431`, the entry is behind a two-key arming gate — `STOCK_TRADE_MODE` plus
`STOCK_ALLOW_LIVE` — and `stock/arming.js` additionally requires the deployable's
**own** credentials, refusing to inherit the root `.env`'s Dhan keys. It also
refuses to start if the old shared `TRADE_MODE=live` is set without the new flag,
rather than silently falling back. That is careful work, and it is why this path
is the most thoroughly disarmed of the three.

What it genuinely lacks is the layer *after* arming: no risk-manager approval, no
bound single-use intent, no circuit breaker, no chokepoint. Arming decides
whether the path may run; none of those decide whether a particular order should.
And
`stock/equity-connector.js:200` posts orders through a client whose default is
`retries = 3`, so one intent against a 5xx-after-acceptance can place **four**
positions. `live-connector.js:418` documents that exact hazard and sets
`retries: 0`; the equity path never got the fix.

---

## 3. WHAT IS WORTH KEEPING

The spec says preserve only what is correct, useful, tested and necessary. By
that test:

| module | why it survives |
|---|---|
| `safe-write.js` | atomic write, fsync, `.bak` recovery, re-parses before rename. Correct, and used widely |
| `instrument-registry.js` | broker-verified lot/tick/step/expiry, fail-closed to `null`, provenance stamped. **Missing freeze quantity** |
| `charges.js` | all six Indian charge heads on premium turnover, options rates, env-overridable |
| `reconciliation.js` | the comparison logic is right; only its consumer is missing |
| `flatten.js` | reads actual broker positions first, refuses on `UNAVAILABLE`, re-reads after, refuses to call a partial exit a success. **The best-built piece of the order layer** |
| `kill-switch.js` | persisted, human-only reset, corrupt file reads as TRIPPED |
| `risk-manager.js` + `risk-guard.js` | fail-closed, single-use bound approvals, an audit trail. **Correct and unreachable** |
| `limits.js` | refuses malformed config instead of defaulting |
| `data-paths.js`, `broker-positions.js`, `positions-book.js` | small, pure, tested |
| `range-bars/detect/structure`, `fo-*`, `trend-verify` | this week's work; measurement layers, not execution |

**Not worth keeping:** the three duplicated entry/exit paths in
`execution-engine`, `afternoon-engine` and `stock/stock-engine` — same defects
copied three times. They are replaced by one `OrderManager`, not ported.

---

## 4. THE TARGET ARCHITECTURE

The spec's flow, with the gaps named:

```
MarketData ─▶ Strategy ─▶ Risk ─▶ OrderManager ─▶ BrokerAdapter ─▶ Broker
   REST         exists    exists     MISSING        advisory        Upstox
   only         (3 copies) (skipped)                (no capability   (no
   no WS                   in paper)                 check)          placeOrder)
```

Four things do not exist and must be built rather than refactored:

1. **`OrderManager` + `OrderStateMachine`** — the spec's states, fill
   confirmation from `getOrderStatus`, idempotency keys persisted *before* a
   send, and no blind resubmission after a timeout.
2. **`StopLossManager`** — a real broker SL, and the `UNPROTECTED → PROTECTED`
   transition that F4 shows has no counterpart today.
3. **A capability-checked `BrokerAdapter`** — `conforms()` must probe, not
   inspect, and `CORE` must carry the five missing methods.
4. **Durable position state** — the only book that can hold a real position is
   the only one not persisted.

Three exist and need re-wiring, not rewriting: the risk layer (make it
unconditional, not live-only), reconciliation (consume `blocking`), and the kill
switch (connect `requiresFlatten` and arm the automatic triggers).

### Folder structure (PHASE 3)

```
core/        domain models, config, ids, clock
brokers/     BrokerAdapter, capability probe, upstox/, dhan/
market/      feed, candle builder, freshness, indicators
strategy/    signal only — never touches a broker
risk/        limits, sizing, approvals, kill switch
execution/   OrderManager, state machine, SL/target/trailing, reconciliation
persist/     durable store, audit log
report/      charges, P&L, backtest, metrics
api/         dashboard routes
```

---

## 5. RISK RULES: WHAT EXISTS TODAY vs WHAT THE SPEC REQUIRES

| spec rule | today |
|---|---|
| ₹1,250 per trade / ₹1,500 A+ | **absent** — percentages only, and three different ones (2 / 3 / 5) |
| daily ₹3,000 | percentage-based, three conflicting values, and skipped in paper |
| **weekly ₹9,000** | **does not exist** |
| **monthly ₹18,000** | **does not exist** |
| emergency DD ₹20,000 | percentage DD 20% exists in the engine |
| max 2 trades/day | config says **100**; and F8 |
| max 1 concurrent position | per engine per instrument, not system-wide |
| skip if min lot > allowed risk | **inverted** — F7 |
| no averaging / martingale | **clean.** Searched explicitly: no such logic anywhere |
| freeze quantity | **not modelled at all** |

Capital is worse than inconsistent: **five different figures** feed percentage
limits in different modules — `.env` 2,500,000, overrides 100,000, strangle
700,000, and two equity files near 90,000. `server.js:504` knows and warns.

---

## 6. NEXT

PHASE 4 — core domain models and one configuration source of truth, because
every finding above that is not a missing feature is a **disagreement between two
sources**: three day-loss numbers, five capitals, two sizing formulas, two
max-trades readers, a registry the live engines do not consult.

Nothing is deleted in PHASE 4. The new core is built beside the old and proved
against it before anything is switched over.
