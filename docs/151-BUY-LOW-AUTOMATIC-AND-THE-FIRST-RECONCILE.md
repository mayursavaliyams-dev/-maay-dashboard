# 151 — Buy-low runs by itself now, tighter stops measured, and the first exchange reconcile

2026-09-15, market hours. The bot was restarted at 11:03:30 IST by the operator;
everything from 2026-09-14 is now running.

Grades: **[MEASURED]** counted · **[VERIFIED]** observed live. Never merged.

---

## 1. What the owner asked for

> Buy at the low; the charges and slippage eat it. When it is in profit the
> trailing stop must run, and the stop loss must be small. Automatic — nothing
> to start or stop.

The engine that does this exists (`buylow-engine.js`, docs/123): entry at a
lookback low, hard stop before profit, trailing stop once profit arms, one lot,
six trades a day, ₹3,000 daily loss cap, paper only. Two facts stood in the way.

### It had never run — fixed [VERIFIED]

`server.js` built it as `new BuyLowEngine({})`. The persisted switch
(`BUYLOW_ENGINE_ENABLED: true`) reached it by neither the constructor nor the
boot-apply block, the only engine with that defect. Both routes now carry it,
exactly as gamma-blast and trend-ride. After the restart:

```
/api/buylow/status → enabled true · mode PAPER · open 0 · skips { no-signal: 32 }
```

It is on, it is looking, and it has not found an entry yet. That is "automatic,
no start or stop": the switch is the persisted one, and it survives restarts.

### It loses money after costs — still true, and now measured with tighter stops [MEASURED]

The owner asked for a smaller stop. The original grid only varied the trail;
the hard stop was 25% in every row. Same archive (38 days, now 6,114 baseline
trades), same rule, stop and trail varied:

| variant | n | win% | gross ₹ | charges ₹ | net ₹ | net/trade | PF |
|---|---|---|---|---|---|---|---|
| hard 25 / trail 15 / arm 15 (baseline) | 6,114 | 35.3% | +145,687 | −348,241 | −202,553 | −33.1 | 0.93 |
| hard 15 / trail 15 / arm 15 | 7,408 | 31.8% | +211,138 | −420,087 | −208,948 | −28.2 | 0.93 |
| hard 10 / trail 15 / arm 15 | 8,913 | 28.4% | +334,693 | −505,012 | −170,318 | −19.1 | 0.94 |
| hard 10 / trail 10 / arm 10 | 10,037 | 33.0% | +388,115 | −570,455 | −182,340 | −18.2 | 0.94 |
| **hard 15 / trail 20 / arm 20** | 6,898 | 29.6% | +247,024 | −391,402 | **−144,378** | **−20.9** | **0.95** |

A tighter stop does what the owner expects on the gross side: it more than
doubles gross profit. It also raises the trade count and therefore the charges,
faster than the net improves. **Every row is negative before the spread is even
modelled.** The least bad is hard 15 / trail 20 / arm 20 at −₹20.9 a trade.

The number that actually decides this rule is brokerage: docs/123 measured the
same rule at **+₹14.7 a trade with ₹0 per order** and −₹33.5 at ₹20. Gross edge
is about ₹25 a trade; a round trip costs about ₹57.

**The engine's parameters were not changed.** They still match the backtest
defaults so the forward test stays comparable. The knobs are
`BUYLOW_STOP_PCT`, `BUYLOW_TRAIL_PCT`, `BUYLOW_ARM_PCT`; choosing the −20.9 row
is the operator's call, and it is still a losing row.

The sweep is recorded in `bt-buylow-trail.js` `measured().stopSweep`, so the
research page shows it.

---

## 2. What the restart proved, at 11:05 IST [VERIFIED]

`npm run preflight:open`:

| check | result |
|---|---|
| process runs current code | PASS |
| today's option candles from Upstox | **PASS — 104 one-minute candles** (docs/146 #15 resolved) |
| inverted high/low today | PASS — 0 of 362 |
| invented-chain events today | PASS — 0 |
| capture since the open | PASS — 41 attended of 42 (3 captured, 38 unchanged, 1 error) |
| exchange-candle reconcile | 0/0 two minutes after boot |

The reconcile runs per strike on demand. Opening one NIFTY strike produced:

```
hlReconcile: { day: 2026-09-15, ok: 2, failed: 0, firstOkAt: 05:36:33Z }
```

**The first exchange-candle reconcile in the log's history.** Before the shim
fix: 10,220 attempts, 0 successes.

One forced scan:

| source | works | rows |
|---|---|---|
| NSE announcements | yes | 20 → 3 tier-A1 events |
| SEBI | yes | 30, 4 recovery proceedings counted apart, 0 orders attributable |
| RBI | yes | 20 (macro, counted) |
| NSE deals | yes | 338 |
| openFDA | yes | 50, 0 attributable |
| BSE | not asked | no stock candidate this scan |

## 3. Two reads corrected

- The preflight counted only `captured` slots and called a healthy morning
  "3 of 42". `unchanged` is an attended slot; it now reports attended, captured,
  unchanged and error separately.
- `stock-chain.status()` had no `works` field, so the sources panel showed it
  as unknown. Added.

## 4. What is still the operator's

- Whether to set the −20.9 row's knobs, knowing it loses less rather than wins.
- Brokerage: the only lever that turned this rule positive in measurement.
- The rest of docs/146 §J: 08:50 task, `--repair-invented --write`,
  `CLAUDE_AI_ENABLED=false`, estate fixture, page readers, BSE scope, commit.
