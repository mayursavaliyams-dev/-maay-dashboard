# 251 — T159: where the bot's Dhan REST calls go (by caller), 2026-10-13 market hours

Written 2026-10-13 12:1x IST by S1 (scheduled loop, market hours → measurement only, no code change, 0 Dhan calls).
Owner decision still open: APPROVALS A19 (default ખ = cut polling, bot not enforced). This doc is the measurement half of T159.

## 1. Problem

The shared counter (docs/248) shows the bot alone at **22,774 Dhan REST calls by 12:08 IST** today (0 refused, bot count-only).
Rate since 11:09: 6,971 calls in 59 min ≈ **118 / min** → ≈ **46.6k projected by 15:30** (Estimated, linear) vs the 40,000/day
budget and the T159 target of ≤ 34,000 on a market day. Same picture as 10-08 / 10-09 / 10-12 (44k / 60k / 59k, docs/248).

## 2. Evidence (Measured)

Source: `GET /api/data-panel` → `now.lanes[*].byCaller` — dhan-rate.js already counts every lane job against the first stack
frame outside the Dhan plumbing (counts since the 03:08 boot; top 12 per lane only). Read 12:09 IST.

| Lane | Calls since boot | Top callers (calls, share of lane) |
|---|---|---|
| data (candles) | 10,878 | **ema-scanner sweep → readAndDecide 4,701 (43.2 %)** · option-orb exactRead 1,057 (9.7 %) · orb-scanner candles1m/exact 1,034 (9.5 %) · ema-scanner onLegBarClose 800 (7.4 %) · ema-scanner warmLegs 660 (6.1 %) · option-atl refresh 547 (5.0 %) · server:6711 528 (4.9 %) · **regime _dailyCloses 496 (4.6 %)** · SMC _psFetchCandles 277 · ema-scanner warmOne 218 · orb-scanner loadPrev 213 · server:6843 184 |
| quote | 7,917 | **ema-scanner pollQuotes 2,366 (29.9 %)** · **ema-cross quoteAll 1,647 (20.8 %)** · **option-orb quoteAll 1,187 (15.0 %)** · _refreshIndexSnapshot 443 · ema-scanner refreshBoard 317 · _pollMarketDataIndicators getLivePrice 314 · _probeDataHealth 271 · getLivePrice (timer) 232 · regime getLive*Price 350 (3 rows) · master-signal NIFTY 95 |
| chain | 4,031 | bot index-chain loop ("unknown" frame) 3,144 (78 %) · stock-options refresh 884 (21.9 %) |

Lane totals 22,826 ≈ counter 22,774 (the counter starts at 02:57, the lanes at the 03:08 boot) — the two sources agree.
Same minute: Dhan WebSocket feed live, coverage 97.6 % (data-panel feeds[0]); ws-bars + T83 WS candles are live.

## 3. Root cause (Verified for the scanner, Unknown for the quote pollers)

- **Scanner sweep (Verified, ema-scanner/index.js:844-893):** `needsRead()` asks for one exact REST 1-min read of today's bars for
  **every** symbol at **every** signal-timeframe boundary (plus a retry each minute while a bar is not final). It does not ask
  whether the WebSocket builder already holds that bar FINAL and covered — the T83 ema-cross path already trusts those bars.
  With WS coverage ~97 %, most of these reads re-fetch bars the bot already has.
- **Quote pollers (split):** ema-cross quoteAll is **already WS-first (Verified, ema-cross.js:337-372)**: Upstox → Dhan WS →
  5paisa, and REST only for ids no feed had a packet for, at most once a minute per id, batched ≤ 1,000 ids per call — so its
  1,647 calls are that once-a-minute "untraded ids" refresh per segment. option-orb quoteAll and ema-scanner pollQuotes:
  Unknown whether they read the WS feeds first — to check after 15:30.
- **Regime daily closes (Verified by name only):** `_computeRegime → _dailyCloses → _chartFetchCandles` fetches daily candles
  ~500 times by noon; previous sessions' daily closes cannot change intraday.

## 4. Options (Estimated savings per full market day, 09:15-15:30 ≈ 375 min, from the per-minute rate since 09:15)

| # | Lever | Est. calls saved / day | Risk |
|---|---|---|---|
| L1 | Scanner: skip the REST read when the WS builder holds the closed bar FINAL + covered; REST only for UNCOVERED / not-final bars and the 15:35 reconcile | 8,000-10,000 | signal must not change → characterization first (replay a day: same decisions with and without the skip) |
| L2 | Quotes: scanner pollQuotes + option-orb read the WS feeds first like ema-cross (if they do not yet); ema-cross untraded-id refresh 1/min → 1/5 min | 3,000-8,000 (depends on the Unknown above) | stale LTP → fail-closed rule must stay (age stamped) |
| L3 | Regime: cache past-session daily closes once per IST day (only today's bar live), skip holidays (market-calendar) | ~1,000 | none (daily history is immutable intraday); test/regime-daily-closes-t159 pins today's cost |
| L4 | Cut nothing, raise the budget (A19 ક) | 0 | needs Dhan's real limit checked |

L1 + L2 + L3 ≈ 12k-19k → ≈ 28k-35k / day (Estimated) — the 34k target is reached only if L1 delivers its upper half; L1 is the lever that matters.

## 5. Recommendation

Do L3 first (zero behaviour risk), then L1 with a replay characterization test, then L2 after measuring which quote
instruments are on WS. Each after 15:30, one restart, then re-read `/api/data-panel` byCaller the next market day.
Turn `enforceBot` on only after one market day ≤ 34k. Owner: A19 (no new question — this doc is the evidence for ખ).

## 6. Severity / grade

P1 (phase gate: budget). Evidence: §2 Measured, §3 scanner Verified / quotes Unknown, §4 Estimated, §5 Opinion.
