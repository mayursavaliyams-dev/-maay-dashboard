# 132 — Where live trading is actually built in this repository

2026-09-11, **substantially corrected the same day.** The question was simple:
where in this bot is live trading written?

The first version of this document said **four places** and named
`amibroker-bridge.js:27` as one of them. Line 27 is `this.allowLive = ...`, a
config read; the bridge places no order there. Re-derived by grepping every
`placeGuarded({` and every `.broker|.live.placeOrder(` in production code, the
answer is **seven**, and three of them are gated by one flag rather than two.
§7 lists what was wrong and what corrected it.

Measured by reading `.env` through `dotenv` and by calling each connector's
`placeOrder` locally. No real order was placed at any point.

---

## 1. THE SEVEN PLACES

| # | path | keys | order call | can it reach a broker today? |
|---|---|---|---|---|
| 1 | **options index engines** | 2 | `execution-engine.js:617` entry, `:804` exit | **No.** Upstox `placeOrder` throws by design |
| 2 | **afternoon engines** | 2 | `afternoon-engine.js:604` / `:799` | **No.** Same connector |
| 3 | **limit-order ladder** | 2 | `limit-order-engine.js:410` | **No.** Same connector |
| 4 | **stock bot** | 2 + own credentials | `stock/stock-engine.js:440` / `:561` | **The only implemented one.** Its Dhan connector really posts orders |
| 5 | **AmiBroker order route** | **1** | `amibroker-bridge.js:634` | No, but gated by `TRADE_MODE` alone |
| 6 | **manual trade route** | **1** | `server.js` `strategy: 'MANUAL'` | No, but gated by `TRADE_MODE` alone |
| 7 | **TradingView webhook** | **1** | `server.js` `strategy: 'TV_WEBHOOK'` | No, but gated by `TRADE_MODE` alone, and unauthenticated |

Two more call `placeOrder` and are **not** paths in this sense: `flatten.js:206`
(exempt from permission by design — an exit that needs permission is a position
that cannot be closed during the incident that made closing necessary) and
`place-guarded.js:67`, which is the chokepoint every path above except #4 goes
through.

**A trigger is not a path.** The AmiBroker *signal* route
(`executeAmiSignal`, `server.js:4415`) reaches no broker itself: it calls
`engine.forceEntry()`, so its order leaves through path 1. It is gated by the
engine's `paperMode` plus `AMIBROKER_ALLOW_LIVE`, with `AMIBROKER_AUTO_TRADE`
deciding whether a signal auto-executes at all. Counting it as a path would
double-count one broker reach; omitting it would hide a way to fire that reach.

## 2. THE ARMING STATE, AS MEASURED

```
OPTIONS BOT
  TRADE_MODE              paper
  ALLOW_LIVE              <UNSET>
  LIVE_CONNECTOR          upstox
  AUTO_TRADE_ENABLED      true

STOCK BOT
  STOCK_TRADE_MODE        <UNSET>
  STOCK_ALLOW_LIVE        <UNSET>
  STOCK_DHAN_CLIENT_ID    <UNSET>
  STOCK_DHAN_ACCESS_TOKEN <UNSET>

AMIBROKER BRIDGE
  AMIBROKER_BRIDGE        true
  AMIBROKER_AUTO_TRADE    true
  AMIBROKER_ALLOW_LIVE    <UNSET>
```

**Every live path is disarmed.** The options bot is doubly disarmed: paper mode
and no `ALLOW_LIVE`. The stock bot is triply disarmed: no mode flag, no live
flag, and no credentials of its own.

---

## 3. THE TWO-KEY MODEL — EXCELLENT, AND NOT UNIVERSAL

`live-permission.js` establishes that no single variable may arm anything:

```
KEY 1  capability  — this component may act at all       (TRADE_MODE)
KEY 2  permission  — it may reach a broker               (ALLOW_LIVE)
```

One key alone gives PAPER, not live. And the refusal names **which** key was
missing, because a refusal that does not say why is a refusal the operator will
work around.

The history recorded in `stock/arming.js` explains why this exists. A census on
2026-07-31 found that `stock/equity-connector.js` had a fully working Dhan order
path, that `stock/stock-engine.js` called it directly, and that it was gated by
**`TRADE_MODE` — the same variable the options bot reads**. The stock bot has no
`.env` of its own, so launched from the repository root it loaded the root file,
which held valid Dhan credentials.

> Setting `TRADE_MODE=live` — one variable, thinking about the options bot —
> would have armed a **second** bot with a working order path and none of the
> options bot's controls.

Two barriers were put in. The flag was namespaced to `STOCK_TRADE_MODE`. And the
credentials were namespaced too, so the stock bot will not go live on keys it
merely happened to find in a shared file.

The file's own conclusion is the right one: *"A flag is a delay; a credential it
does not hold is a barrier."*

### But it does not cover the estate

`execution-engine.js` states *"One key gives you PAPER, not live."* That is true
**there**. It is not true of the system.

Paths 5, 6 and 7 are gated by `TRADE_MODE === 'live'` and nothing else. Grepped:
the string `ALLOW_LIVE` appears in neither `place-guarded.js` nor
`risk-guard.js`, so the chokepoint does not supply the missing key either.

Measured by asking the supervisor what a single flag would do:

```
-- what TRADE_MODE=live alone would do --
VERDICT : ARMED — armed: amibroker-order-route, manual-trade-route,
                         tradingview-webhook
```

**One variable arms three paths, one of them an unauthenticated external
webhook.** This is the same shape of defect the 2026-07-31 census found and
fixed for the stock bot — one flag reaching further than the person setting it
would expect — surviving in three places nobody re-checked, this document's
first version included.

---

## 4. WHAT ARMING DOES NOT DO

Arming decides whether a path **may run**. It does not decide whether a
particular order **should be sent**. Those are different questions.

| control | options engines (1,2,3) | stock bot (4) | one-key routes (5,6,7) |
|---|---|---|---|
| two-key arming | yes | yes | **no — one key** |
| risk-manager approval | yes, but inside `if (!this.paperMode)` | **no** | yes, via `placeGuarded` |
| bound single-use intent | yes, same branch | **no** | yes |
| circuit breaker | yes, same branch | **no** | yes |
| broker-side stop-loss | **no** | **no** | **no** |
| fill confirmed from broker | **no** | **no** | **no** |

Two findings, not one.

The **stock bot** has a real order implementation and the fewest post-arming
controls: it holds its own raw connector rather than the guarded one, so no
approval, no bound intent and no breaker stand between its signal and Dhan. It is
safe today because it cannot log in, not because an order it sent would be
checked.

The **one-key routes** are the mirror image. They are risk-evaluated in full —
they go through the chokepoint — but they are *armed* by a single flag. Good
controls behind a weak door.

And the last two rows are true of every column. No broker-side stop exists
anywhere, and no path confirms a fill.

And the options bot's row hides the defect from doc 130 §F6: its controls live
inside `execution-engine.js:612`, `if (!this.paperMode && _perm.allowed && ...)`.
In paper mode — the mode that is running — **none of them evaluate.** They have
never been exercised by the system as it actually runs.

---

## 5. WHAT THIS MEANS FOR THE ANGEL ONE WORK

There is no eighth place to add. Angel One must not become an eighth path with an
eighth set of flags.

The map above is the argument for the rebuild's shape: **one** `OrderManager`
that every strategy goes through, **one** arming model applied to all of it, and
the risk layer moved **out** of the `!paperMode` branch so that paper mode
exercises exactly the code live mode would run. A control that has never executed
is not a control.

And a specific, cheap fix that should land before any of that: put the second key
in the chokepoint. `place-guarded.js` is the one function paths 1, 2, 3, 5, 6 and
7 all pass through. `maySendLive()` evaluated **there** would give the whole
estate two keys in one place, instead of six call sites each remembering.

Angel One's contribution is the broker-side `STOPLOSS_MARKET` order, which is the
one row in §4 that is `no` for every column and cannot be fixed in software.

---

## 6. CORRECTIONS TO DOC 130

Two claims in the PHASE 2 report were too strong, and this measurement pass
disproved them:

1. I wrote that `stock/stock-engine.js` calls a raw connector with **no guard**.
   It has a two-key arming gate at `:431` and its own credential requirement.
   What it lacks is the post-arming risk layer.
2. I wrote that nothing detects a broker that cannot place an order.
   `connector-select.js:150` `orderCapability()` does, by reading the function's
   source text. It is defeated by any failure phrased differently, but it exists.

Both corrections are now written into doc 130 at the points where the original
claims were made.

---

## 7. WHAT THIS DOCUMENT GOT WRONG

Written the same day as the first version, from re-measurement.

1. **"Four places."** There are seven. `limit-order-engine.js:410`, the manual
   trade route and the TradingView webhook were all missing.
2. **`amibroker-bridge.js:27` named as an order call site.** It is
   `this.allowLive = ...`, a config read. The bridge's real order call is at
   `:634`, and it goes through the chokepoint.
3. **AmiBroker's capability key given as `AMIBROKER_AUTO_TRADE`.** The order
   route reads `deps.getTradeMode()`. `AMIBROKER_AUTO_TRADE` gates the *signal*
   route, which is a trigger into path 1, not a path.
4. **`execution-engine.js:804` presented as the order call site.** It is the
   exit. The entry is `placeGuarded` at `:617`. Same for the afternoon engine.
5. **The two-key model described as universal.** Three paths have one key. The
   original §3 praised the model without checking whether it reached everything,
   which is the same error as trusting a connector's shape instead of probing it.

All five were found by grepping for the call sites instead of trusting the
earlier table — the same method that produced the correct answer for the stock
bot in §3, applied to the rest of the estate at last.
