# Dhan feed pool: up to 5 WebSocket connections (2026-11-26)

On 26-11 the owner decided the bot should use several Dhan WebSocket connections, up to 5 × 5,000 = 25,000 instruments, so that data arrives on time.

**Status: built and tested offline, DORMANT.** The live bot is unchanged until `feedPool.enabled` is set to true and the bot is restarted.

## Design
- **`dhan-feed-pool.js` → `DhanFeedPool`**
  - It runs N `DhanTickFeed` shards (N is 2..5).
  - It exposes the same surface every consumer already uses: `want/unwant/setFull/quote/snapshot/take/status/live/stop`.
  - It also exposes `last/wanted/sent/seen/full/sentMode`. These are read-only unions over the shards' Maps and Sets.
  - It exposes `stats`, `lastMsgAt`, `connectionId`, `tap`, `tokenProvider` and the `tick/open/close` events.
- **Routing**
  - Every `SEG:id` is owned by exactly one shard.
  - Shard 0 is today's primary connection and it fills first, up to `perShardCap`. `perShardCap` = perConnection × budgetPct / 100 = 4,500.
  - A new id goes to the active shard with the most free room.
  - Ownership is stable: an id never moves to another shard while it is wanted.
  - If every shard is full, the id is refused and counted in `refused`. No socket can hold more than `perShardCap`, and the hard ceiling is 5,000.
- **Staggered open**
  - Shard i (i > 0) connects only after shard i−1 is open, and only once `staggerMs` (at least 3 s) has passed since shard i−1 opened.
  - The check is a `_gate` hook in `DhanTickFeed._connect()`. It is re-checked after the token is read. The single feed has no gate.
- **805 safety (Dhan's connection limit)**
  - Dhan allows 5 market-feed sockets per user. A 6th socket makes Dhan evict the OLDEST one with code 805.
  - If an 805 arrives on ANY shard while extra shards are active, the pool stops the NEWEST active extra shard for the session and marks itself `DEGRADED`.
  - That shard's ids become `unplaced`. They are reported, not silently moved to another socket. An `alert` event is emitted, plus a `close` event naming that shard.
  - Shard 0 keeps the single feed's own 805 pause of 60 s.
  - A stopped shard never reconnects (its gate returns Infinity).
- **Close handling**
  - A shard's `close` event carries `{ shard, keys }`.
  - `ema-scanner/ws-bars.js` then breaks only that shard's candles (`breakKeys`).
  - The single feed's bare `close` still breaks every candle, as before.
- **Per-key connection**
  - `connectionIdOf(key)` returns the owner shard's current connection, or null if that shard is closed or stopped.
  - `feed-quality.js` and `session-feed-quality.js` use it when it exists.
  - Note: both files are uncommitted work by another session. The edit is in place on disk but is not committed here.

## Switch and capacity
- `config/subscriptions.json` holds `feedPool: { enabled: false, connections: 5, staggerMs: 3000 }`.
  - `dhan-tick-feed.shared()` reads it once, when the feed is created. So a change needs a restart.
  - Disabled, missing, or fewer than 2 connections → the single `DhanTickFeed`, byte-for-byte the same behaviour as before.
- `subscription-manager.js` budget and flush capacity = perShardCap × the number of active pool shards (1 without the pool).
  - `/api/subscriptions/status` returns `connections[]` with one row per shard, plus `pool`.
  - The "connection N% full" alert uses the fullest shard.
- `nextMonth: { enabled: false, strikesEachSide: 5 }` (default off, a live config change with no restart):
  - Every F&O stock also streams the next expiry at ± strikesEachSide. The current month keeps `stockStrikesEachSide`.
  - Budget trims narrow both expiries.
- Stock futures were **not** added. ws-bars registers options only, so futures need their own route.

## Rough capacity

| Item | Instruments |
|---|---|
| Today: indices ±10, 218 stocks ±3 current month, underlyings | ≈ 4,000 |
| + next month ±5 (218 × 11 × 2) | ≈ 4,800 |
| + current month widened to ±10 (218 × 21 × 2) | ≈ 9,200 |

All three rows together fit in 3–4 shards.

## Activation checklist (owner OK needed for each step)
1. The owner confirms that **no other Dhan API WebSocket client** uses this Dhan account. This means other software, another PC, or Codex tools.
   - Measured 26-11 at 19:5x: this PC has exactly 1 socket to api-feed.dhan.co (server.js).
   - Dhan's web and app front-ends are not API sockets, but this is NOT verified.
2. Only after the market close: set `feedPool.enabled: true, connections: 2` and restart. Check `/api/subscriptions/status`: 2 shards open, `pool.state` OK, `refused` 0, `unplaced` 0, no 805 in `stats.lastDisconnect`.
3. Watch the next session from 09:15 to 10:00:
   - missing required = 0
   - trims = 0
   - coverage ≥ 99 %
   - alert delay p50/p90 not worse
   - ws-bars breaks only on real closes
4. Then 3 connections, then 5 (one restart each, after the close). Then optionally `nextMonth.enabled: true` (no restart).
5. **Rollback:** `feedPool.enabled: false` + restart → the single feed exactly as before.

## Not verified
- Real Dhan behaviour with more than one socket from this account: actual per-account limits, 805 timing, and whether the web/app front-ends count.
- Live throughput and latency with N sockets in one Node process (one event loop parses every shard).
- Account-wide socket inventory: there is no Dhan API for it. The 805 handler reacts only after an eviction, so step 1 (the owner's confirmation) is the real guard.
- `option-config.js` still estimates `connections: 1` in its own budget note. It is informational only and unchanged.

## Tests
- `test/dhan-feed-pool.test.js`: 41 checks. It uses a fake in-process WebSocket and a controlled clock, with 0 network. It covers:
  - routing, cap and refuse, stable ownership
  - union views, staggered open
  - tick re-emit and quote/take routing, `connectionIdOf`
  - shard close with keys
  - 805 → newest stopped, DEGRADED, unplaced, alert, shard 0 untouched
  - setFull before routing, tap propagation
  - subscription-manager budget doubles on 2 shards, status per shard
  - nextMonth on/off
  - ws-bars breakKeys vs breakAll
  - config switch, hard ceilings
- All feed and subscription suites give the same results before and after. Two failures are pre-existing and unchanged:
  - `collect-depth-oi-iv`: frozen A8 list
  - `ema-scanner`: `stock-weekly-backtest.html` registration ratchet
