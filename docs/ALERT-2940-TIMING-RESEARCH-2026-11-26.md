# 2940 alerts research — are they on time, and what each alert should show — 2026-11-26

The owner asked whether the 2940-contract alerts come on time. They also want each alert to show:
- the time it fired, and until when a buy still makes sense;
- a click that opens the chart and the strike (option chain);
- how the stock is moving: one-side or not, up or down, the move's track, and above or below VWAP.

## What the "2940 alerts" are (measured, 26-11)
They come from `alerts-engine.js`, which watches the 2940 watchlist contracts. Today's log `data/alerts-engine/alerts-2026-11-26.jsonl` has 3,378 rows:

| Rule | Sent | Held (log only) |
|---|---|---|
| milestone ("2X / 5X from day low") | 178 | 460 |
| cand2x | 37 | — |
| cand5x | 61 | — |
| oiPriceMismatch | 85 | — |
| silentBuildup | 33 | — |
| writersCovering | 20 | — |
| lottery | 0 | 1,522 |
| heavyWriting | 0 | 616 |
| volBurst | 0 | 270 |

Each row already carries the contract, its premium and a chart link `/chart-any.html?q=…&type=…&strike=…&expiry=…`.

## Timeliness: are they on time? — NO, milestone alerts are late
Method: for every sent milestone whose contract was on the WebSocket (52 of 178), I found the first tick where the premium reached k × its tick day-low, then compared that with the alert time.

| | Value |
|---|---|
| Delay p50 | **158 s (2.6 min)** |
| Delay p90 | **3,660 s (61 min)** |
| Delay max | 12,503 s |
| Alerts within 60 s | only 12 of 52 |

Examples of when the tick crossed vs when the alert fired:

| Contract | Level | Tick crossed | Alert | Delay |
|---|---|---|---|---|
| APLAPOLLO 1440PE | 2X | 10:08:19 | 10:09:27 | 68 s |
| CROMPTON 212.5CE | 2X | 10:29:51 | 10:30:27 | 37 s |
| NIFTY 26300CE | 2X | 10:43:59 | 10:46:28 | 149 s |
| WIPRO 197.5CE | 2X | 09:17:30 | 10:00:26 | 43 min |

Causes, read from the code:
1. **Minute sampling.** The engine runs once a minute on a per-minute sampled series (`evMilestones`: `s.p[i]` per minute, `bars:"sampled"`). A cross inside a minute waits for the next cycle, so even a perfect case is 30–90 s late.
2. **The day low is the sampled low, not the tick low.** The true intraday low is often missed, so the multiple is computed against a higher low and k× is reached later in the engine's eyes. This explains the 40–70 min cases. It also means my "delay" partly mixes two definitions.
3. **126 of 178 sent milestones were not on the WebSocket at all.** Their prices come from slower polling, so they are probably even later. From 27-11 the 5-socket pool and the ATM ±10 plan should cover far more of them.
4. Options themselves arrive late upstream for illiquid strikes (separate research: p90 8.6 s; liquidity-driven, not our load).

## What each alert card should show (design)

| Field | Source (already in the bot) | Note |
|---|---|---|
| ⏱ **Event time** (tick that crossed) | tick feed / tick-archive | new: `eventAt` |
| 🔔 **Alert time** + **delay (s)** | alert `at` | colour: ≤10 s green, ≤60 s amber, >60 s red "LATE — do not chase" |
| 🛒 **Buy window / chase guard** | premium now vs at event; measured hold time | new: "valid until hh:mm" = event + N min (N from measured history per rule); hidden once the premium is >X % above the event price |
| 📈 Click **contract** → chart | `chart` link (chart-any) | already there |
| ⛓ Click **strike** → option chain | `/option-chains.html?q=SYM` (q param supported) | new link |
| 📊 **Stock track** | one-side board: state (STARTING / RUNNING / TIRING), dir, since, score, moveATR | new: one line, e.g. "RUNNING ▲ since 10:21 · score 8.1" |
| ↕ **Up/down path** | last 6–10 closed 3-min stock candles | mini sparkline or ▲▲▼▲ string |
| 〰 **VWAP** | board `vwapSidePct` + stock VWAP | "above VWAP 92 % of bars" / "below" |
| ✅ **Same direction?** | option side vs stock direction | CE + stock ▲ = aligned; CE + stock ▼ = "against the stock" warning |

## Steps

| Step | Work | Live risk |
|---|---|---|
| 1 | Add `eventAt` / `delaySec` / stock context (one-side state, dir, since, VWAP side, last-N path, aligned flag) / option-chain link to every 2940 alert record. Behaviour otherwise unchanged. | none (additive) |
| 2 | alerts.html card: time chips with the delay colour, buy window / chase guard, click → chart + chain (two tabs), track line + sparkline + VWAP chip | static UI |
| 3 | **Speed:** event-driven milestone checking on WebSocket ticks (tick low and tick cross, debounced) next to the minute engine; behind a config flag, first in shadow mode (log only) to compare delays | flag, shadow first |
| 4 | Daily timeliness report: p50/p90 delay per rule, % on WebSocket; target p90 ≤ 10 s for streamed contracts | none |
| 5 | Buy window N per rule from measured history: after an alert, how long until the premium falls back below the event price (S3, offline) | none |

INFO_ONLY throughout. The bot remains paper only, and an alert is never an order.
