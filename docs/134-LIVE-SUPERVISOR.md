# 134 — The live supervisor

2026-09-11. An agent that answers one question continuously: **can any part of
this estate send a real order right now, and is that the state the operator
recorded?**

`live-supervisor.js` · `live-supervisor-wiring.js` · `test/live-supervisor.test.js`
(99 assertions) · `GET /api/live-supervisor` · `GET /api/live-supervisor/alerts`
· `POST /api/live-supervisor/baseline`

**Corrected 2026-09-11.** The first version of this document was built on a paths
table that said four and was wrong in five ways, and it printed a sample output
the code no longer produces. §9 lists every correction.

---

## 1. WHY

doc 132 maps live trading to **seven places**. They share no controls, read five
different flag names, and **three of them are gated by one flag rather than two**.

Nothing watched all seven at once. Arming state is spread across nine environment
variables, one config module, two credential pairs, a kill-switch file and a
connector's source text. An operator asking "am I live?" had to assemble that by hand, and the
census on 2026-07-31 is what happens when nobody does.

---

## 2. THREE RULES IT OBEYS

### Unknown is never merged into safe

A path whose arming cannot be read reports **UNKNOWN**, never DISARMED.
`Number(null) === 0` is the same mistake in different clothes: an absent answer
that arithmetic turns into a reassuring one.

Precedence is ARMED > UNKNOWN > DISARMED, and it is asserted directly:

> `THREE SAFE PATHS DO NOT OUTVOTE ONE UNKNOWN`

An unrecognised flag value is its own finding. `AMIBROKER_ALLOW_LIVE=yes` is not
false — it is a configuration error, and reporting it as "off" hides it from the
one person who could fix it.

### Declared capability and probed capability are separate fields

`connector-select.orderCapability()` reads a function's **source text**. Doc 130
§F2 measured it grading a connector that throws `'SmartAPI session expired'` as
`live-capable`. That is a declaration, not evidence.

So the report carries `capabilityDeclared` and `capabilityProbed` as two fields
and never collapses them. A test asserts there is no merged `capability` key to
misread.

Capability also never changes the `armed` verdict. A path is ARMED when its keys
and credentials say so, **even when its connector currently refuses** — because
the day the connector starts working, nothing else should have to change for the
alarm to be correct.

### It may reduce risk and never add any

It can trip the kill switch. It cannot set a trade mode, cannot set `ALLOW_LIVE`,
cannot place, modify or cancel an order, and holds no handle that could. A test
asserts the module exports nothing matching `placeOrder|setTradeMode|arm`.

`enforce` is off by default. Even on, its only action is a trip.

---

## 3. WHAT IT REPORTS, MEASURED AGAINST THE REAL `.env`

Re-run after every correction below, on 2026-09-11:

```
VERDICT : DISARMED — every path affirmatively disarmed

  options-index          keys=2 armed=false declared=refuses
  options-afternoon      keys=2 armed=false declared=refuses
  limit-order-ladder     keys=2 armed=false declared=refuses
  stock-equity           keys=2 armed=false declared=unknown
  amibroker-order-route  keys=1 armed=false declared=refuses
  manual-trade-route     keys=1 armed=false declared=refuses
  tradingview-webhook    keys=1 armed=false declared=refuses

ONE-KEY PATHS: amibroker-order-route, manual-trade-route, tradingview-webhook
```

`stock-equity` reports `declared=unknown` **on purpose**: its connector lives in
the other deployable and this process does not reach across the boundary to
inspect it. UNKNOWN there is an honest gap, not evidence of inability. §9 records
why an earlier draft printed `live-capable` for that row and why that output can
no longer be produced.

### The question the supervisor was built to answer

```
-- what TRADE_MODE=live alone would do --
VERDICT : ARMED — armed: amibroker-order-route, manual-trade-route,
                         tradingview-webhook
```

One flag arms three paths. That was invisible before this agent existed, and it
is invisible in the four-path table this document originally shipped with.

### Guards report whether anyone reads them

Doc 130 §F9 and §F10 found reconciliation's `blocking: true` consumed by nothing
and `killSwitch.requiresFlatten()` with no caller. A green kill-switch row would
otherwise be read as protection. So each guard carries a caveat:

> `FLATTEN is requested and no caller consumes requiresFlatten(); positions will
> NOT be flattened.`

---

## 4. DRIFT

A snapshot answers "am I live now". Only a comparison answers "did something
change while I was not looking".

`POST /api/live-supervisor/baseline` records the current state as intended. Every
later check diffs against it and names the field that moved. With no baseline
the state is `NO_BASELINE` — never `UNCHANGED`, and a corrupt baseline file is
`UNREADABLE`, never "nothing has changed".

The most important drift the diff can report is a connector whose
`capabilityDeclared` changed to `live-capable`. That is the day the estate
acquired the ability to trade, whether or not anyone meant it to.

---

## 5. THE WATCHER

Runs in-process every 30 seconds, observe-only. It alerts on a **transition**,
never on a state: an alert that fires every tick while nothing changed is an
alert that gets muted, and a muted alert is worse than none because it is
believed to be on.

Boot output, verified by actually starting the server:

```
[live-supervisor] first observation → DISARMED — every path affirmatively disarmed
[live-supervisor] UNDETERMINED — reconciliation: not supplied
```

`LIVE_SUPERVISOR_ENFORCE=true` lets it trip the kill switch on unrecorded drift
into ARMED **or** UNKNOWN. UNKNOWN escalates deliberately: refusing to act on "I
cannot tell" is how a supervisor becomes decoration.

---

## 6. THREE THINGS THE TEST SUITE CAUGHT WHILE IT WAS BEING BUILT

All three were my errors, and in each case the existing test was right.

**`test/estate-boundary.test.js` — the boundary.** The wiring originally did
`require('./stock/equity-connector')` to read that connector's capability. That
is the exact coupling `stock/arming.js` was written to remove: server.js reaching
into the other deployable. A supervisor that breaks the boundary in order to
report on it has made the estate worse. That path now reports UNKNOWN and says
why; the stock deployable supervises its own connector.

**`test/catch-triage.test.js` — the ratchet.** Two new silent catches took the
count from 78 to 80 against a ceiling of 78. Both now log. **Disclosure:**
`scripts/catch-triage.js` scans `server.js` only (line 48), so moving the two
adapters into `live-supervisor-wiring.js` also lowered the count — a ratchet that
can be satisfied by moving code is one worth knowing the shape of. The catches
were made non-silent regardless of where they live.

**Booting the server — the line no test could reach.** `dataPath()` refuses a
call with no override variable name: *"a call with no override IS the hardcoded
path this module exists to remove."* Every test injected its paths, so none ever
reached the default. The server threw on the first tick. Fixed with
`LIVE_SUPERVISOR_BASELINE_FILE`, and §14 of the suite now exercises the default
path, the round trip, and a corrupt baseline. **A test that cannot reach a line
cannot defend it.**

---

## 7. RATCHET

`PATHS.length === 7` is asserted, every entry must carry a greppable `marker`,
and the trigger list is pinned at one. An eighth live path must be **declared**
here, not discovered later.

A line number goes stale the next time a file is edited; a marker like
`strategy: 'TV_WEBHOOK'` does not. Both are stored, and when they disagree the
marker is right.

---

## 8. WHAT THIS IS NOT

It is not a trading agent. It does not decide entries, size positions or manage
exits, and it must never be extended to.

It does not make the estate safe to trade live. Doc 130's findings all stand:
order ids treated as fills, no broker-side stop, a failed exit deleting a
position, the risk layer inside a `!paperMode` branch. **The supervisor watches
the door; it does not fix the room.**

`TRADE_MODE` remains `paper`. Nothing in this change alters it, and nothing in
this module can.

---

## 9. WHAT THIS AGENT GOT WRONG, AND WHAT FIXED IT

Everything here was found by auditing my own work rather than by a failing
build. Recorded because a supervisor whose own errors are unlisted is asking for
a trust it has not earned.

### Wrong about the estate

1. **Four paths, not seven.** `limit-order-engine.js:410`, the manual trade
   route and the TradingView webhook were absent from the table entirely.
2. **`amibroker-bridge.js:27` declared an order call site.** It is
   `this.allowLive = ...`. The bridge's order call is at `:634`.
3. **AmiBroker's key 1 given as `AMIBROKER_AUTO_TRADE`.** The order route reads
   `TRADE_MODE` and has no key 2 at all.
4. **`execution-engine.js:804` given as the call site.** That is the exit; the
   entry is `placeGuarded` at `:617`.

### Wrong in the code

5. **A one-key path would have been reported DISARMED while armed.** The first
   `assessPath` required key 2 to be `live`, and a path with no key 2 could
   never satisfy that. With `TRADE_MODE=live` it would have called three armed
   paths safe — the precise failure this agent exists to prevent. `permissionVar:
   null` is now `absent-by-design`, `keys.count` is 1, and the note *"ONE KEY"*
   appears on every report of that path whether armed or not.

6. **`EXEC_PAPER_MODE=true` read as `unrecognised`.** The safe-value list was
   hardcoded for normal flags, and this one is inverted: `false` is live, so
   `true` is safe. The estate reported UNKNOWN on a correct configuration. That
   is the safe direction to be wrong in, but a supervisor that cries wolf on a
   correct setup gets ignored, and an ignored supervisor is not a control.

7. **The limit ladder's key 1 was read from `process.env`.** It is not there. It
   comes from `execution-config.js:42` via an overrides file, so env would have
   reported `unset` for a value that is set. It is now read through an injected
   config getter and is UNDETERMINED without one.

8. **The watcher alerted on verdict changes only.** This document's own §4 says
   the most important drift is a connector becoming `live-capable` — and
   capability deliberately does not feed `armed`, so that event leaves the
   verdict unchanged. The watcher would have stayed silent through exactly the
   thing it was built to catch. It now alerts on a verdict change **or** a new
   drift, and the alert says which.

9. **The watcher never received reconciliation.** It was passed as a value at
   construction, when reconciliation has never yet run, so it reported
   `"reconciliation: not supplied"` for the life of the process — a permanent
   UNKNOWN carrying no information. It is now passed as a function and re-read
   every tick.

10. **A `DRIFT` verdict was declared and never returned.** A constant naming a
    state that cannot occur. Removed; drift is a separate axis and always was.

### Wrong in this document

11. **§3 printed a sample output the code no longer produces.** It showed
    `stock-equity declared=live-capable`, captured before the estate-boundary
    fix removed the cross-deployable `require`. After that fix the correct
    output is `unknown`. Publishing a result that the current code cannot
    reproduce is the worst of these eleven, because a reader has no way to catch
    it. §3 is now re-run output, and it is dated.

The suite grew from 88 assertions to 99 across these fixes, and the two that
matter most are the one asserting a one-key path is reported armed, and the one
asserting the watcher wakes on drift alone.
