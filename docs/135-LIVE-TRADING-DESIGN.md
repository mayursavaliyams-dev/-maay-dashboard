# 135 — The live trading system, and a stop that can be managed

2026-09-11. What a live-capable system has to look like here, what was built
today, and the order in which the remaining pieces have to land.

`TRADE_MODE` is `paper` and nothing in this document changes it. Everything
below is machinery. Arming it is a separate, deliberate act by the operator.

---

## 0. THE SHORTEST TRUE SUMMARY

The bot cannot trade live today, and that is not one missing feature. It is
four:

| | |
|---|---|
| **No broker can place an order** | Upstox `placeOrder` throws by design; Dhan returns 451 |
| **No stop ever reaches a broker** | Every payload is MARKET or LIMIT. Grep for a stop order type: nothing |
| **A fill is never confirmed** | An `orderId` is treated as a fill; `getOrders()` is called from nowhere |
| **A restart forgets open positions** | `server.js:3714-3725`, plain variables, no persistence, no restore |

Any one of those alone is a reason not to go live. Together they mean live
trading is a build, not a switch.

---

## 1. THE STOP, WHICH IS WHAT YOU ASKED ABOUT

### What is wrong with the stop today

`execution-engine.js:698-708` gets the price its stop is measured against like
this:

```js
let ltp = pos.currentPrice;
try   { ...fetch the chain, set ltp... }
catch (_) { /* use last known */ }
```

There is no timestamp anywhere on that price and no age is ever checked. If the
chain call fails — dead feed, expired token, rate limit, broker outage — `ltp`
stays at the last value that worked. `ltp <= pos.sl` is then compared against a
frozen number and can never become true.

**The stop does not fail loudly. It keeps reporting.** The position shows OPEN,
shows a P&L, shows a stop distance, and none of it is being measured against the
market. A control that keeps answering while it has stopped working is worse
than one that is missing, because the missing one gets noticed.

Two more, from doc 130:

- The stop lives only in this process, and this process does not persist open
  positions. A crash or a restart leaves the broker holding a trade that nothing
  is watching.
- `STOP_LOSS_PERCENT=5` is five percent of the option premium. That says nothing
  about money. The same 5% is ₹300 on one trade and ₹4,000 on another.

### What was built today — `stop-loss.js`, 92 assertions

**The stop follows the money, not a percentage.**

```
stop distance = allowed risk (₹) ÷ quantity
```

₹1,250 over 75 contracts is ₹16.67 a contract. That is the stop. Rounding to the
tick always moves *toward* entry, never away, so the realised risk is at or under
the amount approved and the report says what rounding cost.

**A stop inside the noise is refused, not adjusted.** If the risk budget only
allows a stop tighter than the noise floor (an ATR, or a floor percentage,
whichever is wider), the answer is not a smaller stop and not a bigger risk. It
is a refusal, and it comes with the quantity that *would* fit:

```
BELOW_NOISE_FLOOR — risk budget allows a 1.67 stop, but the noiseFloor is 6.00.
A stop inside the noise is not a stop. Reduce quantity or skip the trade.
maxQuantityAtThisFloor: 208
```

Same shape as the specification's *"if minimum available lot exceeds allowed
risk, SKIP THE TRADE"*.

**A stale price never yields HOLD.** `evaluate()` requires a price *and* the time
it was observed. Missing timestamp, price older than the limit, price dated in
the future — each returns `ESCALATE`, never `HOLD`. A stale price is not evidence
the stop was not hit; it is the absence of evidence either way.

**A healthy price on an unprotected position also escalates.** Not losing yet is
not the same as safe.

**Protection is what the broker holds, not what we sent.** `protectionState()`
distinguishes three answers that a boolean would flatten into one:

| answer | meaning |
|---|---|
| `UNKNOWN` | nobody asked the broker. Treated as UNPROTECTED, never as PROTECTED |
| `UNPROTECTED` | the broker was asked and holds nothing. Worse, and different |
| `PROTECTED` | the broker holds stop coverage for the **whole** quantity |

Partial coverage is `UNPROTECTED`. Stops covering 50 of 75 protect 50 and leave
25 naked, and calling that PROTECTED is true of the part that does not matter.

**The trail is a ratchet.** A stop may only move toward price. A proposal that
would loosen it returns the existing stop unchanged and says why. Rounding is not
a back door: a proposal one tick tighter can never round out to looser.

**`stopOrder()` builds the broker order no connector here can carry yet.**
`SL-M` by default, because a stop that is a LIMIT can be jumped in exactly the
move it exists for. The side is derived (`LONG` → `SELL`), never passed in,
because getting that backwards doubles the position instead of closing it. It
carries `reducesExposure: true` so the risk layer never holds up protection.

**`mayOpen()` refuses the entry when the stop cannot be made real.** If the
broker's stop capability is UNKNOWN, the entry is blocked — UNKNOWN is not YES.
This is the rule the current engine inverts with *"Min 1 lot — even if budget
< 1 lot, take it"*.

### What still has to happen for the stop to be real

`stop-loss.js` decides. It does not act, and it holds no broker handle. Three
things must be built around it, in this order:

1. **A connector that accepts a stop order type.** Angel One SmartAPI has
   `STOPLOSS_MARKET` with a trigger price; nothing in this repository does.
2. **The `UNPROTECTED → PROTECTED` transition, enforced.** Entry fill, then stop
   placed, then read back from the broker, then the position is PROTECTED. If it
   does not become PROTECTED within a bounded time, the position is flattened.
   Not warned about. Flattened.
3. **Durable positions.** A stop the broker holds survives a restart; a position
   this process forgot does not. Both halves are needed.

---

## 2. WHAT WAS ALSO FIXED TODAY

### Key 2 moved into the chokepoint

The estate's two-key model (`live-permission.js`) is good: KEY 1 says a component
may act, KEY 2 says it may reach a broker, and a refusal names which key was
missing. It was not universal. Three order paths — the AmiBroker order route, the
manual trade route and the TradingView webhook — checked `TRADE_MODE === 'live'`
and nothing else. `ALLOW_LIVE` appeared in neither `place-guarded.js` nor
`risk-guard.js`.

Measured before:

```
TRADE_MODE=live alone : ARMED — armed: amibroker-order-route,
                                manual-trade-route, tradingview-webhook
```

One variable armed three paths, one of them an unauthenticated external webhook
whose callers cannot be enumerated from source.

The fix was not to patch three call sites — that is how the gap appeared, each
new path having to remember the second key. `maySendLive()` is now evaluated
inside `place-guarded.js`, the one function six of the seven paths go through.
Orders carrying `reducesExposure: true` skip it deliberately.

Measured after:

```
TRADE_MODE=live alone : DISARMED — every path affirmatively disarmed
```

---

## 3. WHAT LIVE TRADING LOOKS LIKE WHEN IT IS FINISHED

```
MarketData ─▶ Strategy ─▶ Risk ─▶ OrderManager ─▶ BrokerAdapter ─▶ Broker
    │             │          │          │                │
 timestamped   no broker   two keys  fill confirmed   probed, not
 or refused    handle at   + limits  + protected      inspected
               all                   before OPEN
```

Six rules, each of which is a defect in the current system stated as a
requirement:

1. **Every price carries the time it was observed.** A price without one is
   refused, not used.
2. **A strategy never holds a broker handle.** It emits a signal; the
   `OrderManager` decides whether anything is sent.
3. **A position is not OPEN until the broker says it filled.** An `orderId` is a
   receipt for a request, not for a trade.
4. **A position is not allowed to exist unprotected.** The stop is placed and
   read back; failure to protect flattens.
5. **Both keys are checked in one place**, so a new path cannot forget one.
6. **State survives a restart**, or the process cannot be trusted to know what it
   holds.

---

## 4. THE ORDER OF WORK, AND THE GATES

Nothing here shortens into "turn it on". Each stage has an exit condition that is
a measurement, not an opinion.

| stage | build | gate to leave it |
|---|---|---|
| **A** | Core models, one config source of truth | The five capital figures and three day-loss numbers become one each |
| **B** | `OrderManager` + state machine + idempotency | An order sent twice with the same key reaches the broker once, proven in a test |
| **C** | Angel One adapter, **read-only first** — funds, positions, order book, instruments | `preflight:creds` grades Angel READY by spending a real request |
| **D** | Angel `placeOrder` + `STOPLOSS_MARKET`, in SHADOW | Every intent logged with the order that *would* have been sent, for 20 sessions |
| **E** | Durable positions + reconciliation that actually blocks | A restart mid-position recovers the book from the broker, proven by killing the process |
| **F** | Backtest the strategy on cost-net real data | See §5 — this gate is the one most likely to stop the whole thing |
| **G** | LIVE on one lot, one instrument, with the daily loss limit at ₹3,000 | Operator's decision, on evidence from D, E and F |

Stages C and D are where Angel One arrives, and D is written against a stop the
broker will hold — not retrofitted afterwards.

---

## 5. THE GATE THAT MATTERS MOST

The specification's strategy — 5-minute closed candles, EMA 9/21/50/80/200, VWAP,
RSI, volume, intraday directional, 1:3 R — has already been measured in this
repository on real data:

| | trades | win | **PF** |
|---|---|---|---|
| NIFTY | 1,200 | 32.3% | **0.94** |
| BANKNIFTY | 1,200 | 32.2% | **0.97** |
| SENSEX | 1,200 | 30.0% | **0.89** |

And `docs/009` records the trap: *"First-100 trades: +312 pts, PF 1.31. At 1,200:
PF 0.94. The early result was noise."*

A perfect execution layer on a negative-expectancy strategy loses money more
reliably than a broken one. **Everything in stages A to E is worth building
regardless** — it is capital protection, and it is what makes any future strategy
safe to run. But stage F is a real gate, and it is allowed to say no.

---

## 6. WHAT THE OPERATOR HAS TO DO

Nothing in this document requires a decision today. When stage C is reached:

- Angel One **Trading API** key, client code, MPIN and TOTP **secret** — typed
  into `.env` by your own hand, never pasted into a chat, which is stored on disk
  as plain text.
- One capital number, replacing the five in the code.
- Which instruments are in scope.

Still outstanding from earlier work: `ANTHROPIC_API_KEY` returns 401, the Telegram
variables are absent, and the 08:50 capture task is still set to *Interactive* and
still failing with `0x800710E0`.

---

## 7. WHAT EXISTS AFTER TODAY

| file | what it does | tests |
|---|---|---|
| `stop-loss.js` | the stop: plan, protect, trail, evaluate, entry gate | 92 |
| `live-supervisor.js` | watches all seven live paths, alerts on drift | 114 |
| `place-guarded.js` | now carries key 2 for the whole estate | 51 in its suite |

Full suite: **150/150**. `TRADE_MODE` is `paper`, `ALLOW_LIVE` is unset, and the
supervisor reports `DISARMED — every path affirmatively disarmed`.
