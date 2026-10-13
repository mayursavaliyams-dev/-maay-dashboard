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

## 7. Owner budget decision + the first cuts (2026-10-13 evening, S1 owner session)

**Owner decision:** the budget is now 90,000 per day.

| Share | Calls |
|---|---|
| bot | 50,000 |
| S1 tools | 20,000 |
| S3 (16:00–08:00 only) | 20,000 |

The counter enforces every share except the bot's (docs/248 §12). Target: **bot under 35,000 a day.**

### BEFORE (2026-10-13, Measured)

Source: `data/data-panel/2026-10-13.jsonl`, lane counters with restarts summed.

| | Calls |
|---|---|
| Bot total | **52,448** (counter at 18:17: 51,163 — the counter starts at 02:57) |
| 09:15–15:30 | 43,250 (about 7,000 an hour) |
| Outside 09:15–15:30 | **9,198 (17 %)**: data ≈ 4,060 · quote ≈ 2,800 · chain ≈ 2,340 |
| Boot warm-ups | about 800–1,000 data calls per restart (3 restarts today) |

### What was done (commits fa9a6874, ee4c52d7, live since the 18:17 restart)

| # | Change | Measured / Estimated saving per day |
|---|---|---|
| L0 | dhan-connector reuses chain / index quote / basket quote for **10 min while the market is closed** (before 09:00, from 15:35, weekends, NSE holidays) | **Measured** 18:19–18:28: quote 1 and chain 1 call in 9 min, vs about 22 + 24 in the same span before (17:00 hour, boot excluded). About −95 %, ≈ **−4,900/day** (Estimated from the 5,140 off-hours quote + chain calls) |
| L3 | `_chartFetchCandles` keeps closed sessions per inst+date and skips NSE holidays. The regime's 15-day realized vol drops from 15 calls per read to 1 | 496 by 12:09 at 15 calls per read → ≈ **−1,000 to −1,500/day** (Estimated; test/regime-daily-closes-t159 measures 15 → 1) |
| L2 | a subscribed option id the feed never sent a packet for (= untraded, so its price cannot have moved) reuses its REST quote **60 s** instead of 5 s | **Unknown** until tomorrow: `/api/data-panel` connector stats `quoteSilentReused`. Estimated −2,000 to −6,000 |

### AFTER (projection, Estimated)

52.4k − 4.9k − 1.2k − (2k to 6k) ≈ **40,000–44,000/day.** That is under the 50,000 share, but **NOT under 35,000.**

### Still needed for < 35,000

| Item | Saving | Plan |
|---|---|---|
| **L1** — the scanner's per-boundary REST read | ≈ 8,000–10,000 (43 % of the data lane) | Skip the read when the WS builder holds the bar FINAL and covered. This changes the scanner's bar source (REST → WS), so first: replay one day with and without the skip and compare decisions (characterization), then implement. **Next S1 task (T159 L1), after tomorrow's close.** |
| Fewer restarts | each restart costs a ≈ 800–1,000-call warm-up | Restart at most once per evening |

Then `enforceBot` stays false until one market day is measured under the share.
