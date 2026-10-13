# 250 — T170: a 4-second WebSocket reconnect made stock alerts 2–6 minutes late

Written 2026-10-13 11:1x IST by S1, during market hours, from read-only evidence (0 Dhan calls). Design only:
no code is changed until after 15:30, because this is the live alert path.

## 1. What happened (Measured)

| Evidence | Value |
|---|---|
| `data/orb-scanner/ema-cross-latency-2026-10-13.jsonl` | 165 stock alerts by 11:04; 161 within 2.4 s of the 5-min close |
| The 4 late ones | SIEMENS 96 s, ADANIGREEN 196 s, JSWSTEEL 337 s (10:30–10:35 bar, `src: rest`); PREMIERENE 120 s (10:35–10:40 bar, `src: ws`) |
| `/api/ema-scanner` → `health.ws.stats` | `breaks: 4`, `lastBreak: 05:03:06.6Z` (10:33:06 IST) `"feed not live"` |
| Tick archive, hour 10 (IDX_I + NSE_EQ, all instruments) | largest receive gaps 10:32:56 → 10:33:00 (3.8 s) and 10:33:01 → 10:33:05 (4.5 s); nothing else above 2.8 s |
| `/api/data-panel` Dhan feed | `lastDisconnect: null` → Dhan sent no disconnect code; the socket closed and `dhan-tick-feed.js` reconnected after its 2 s backoff |
| `/api/orb-scanner/ema-cross` `final.bySrc` | ws 4,260 · rest 213 decisions |

## 2. Why one short hole costs minutes (Verified in code)

1. `ema-scanner/ws-bars.js:269` — the minute job sees the feed not live and calls `breakAll()`: every route's WebSocket
   coverage interval is closed at that moment.
2. `ema-scanner/candles.js:382` `wsCovered(start, end)` — a bar is answered from the WebSocket only if ONE coverage
   interval spans the whole bar. A 4 s hole inside 10:30–10:35 makes that bar `UNCOVERED` for every stock.
3. `candles.js:170` → the REST door: the bar is decided only when the exchange 1-minute REST minutes for that slot
   have been fetched. Those come through the paced REST lane together with everything else, so the slot is
   decided 1.5–5.6 minutes after its close.
4. `candles.js:206-217` — the NEXT bar (10:35–10:40) is WebSocket-covered, but its history needs the 10:30 slot,
   so it waits for the same REST minutes ("HISTORY NOT FINAL") → PREMIERENE 120 s.

Nothing was lost or invented: the alerts fired on FINAL REST bars, late. The fault is latency, against the owner's
T83 limit of 30 s.

## 3. Options

| | Idea | Gain | Risk |
|---|---|---|---|
| A | When a break happens, ask the REST lane for the broken minute(s) of the ~218 alert underlyings FIRST (priority queue) | uses only exchange bars; small code change in the REST lane | 218 calls in a burst at ≤ 5 req/s ≈ 44 s → still over 30 s for the last ones; counts against the S1 25k/day share (A19: the bot is already over) |
| B | Bridge a SHORT hole from the WebSocket itself: keep the cumulative volume from before the break; on the reconnect baseline the difference is the exact traded volume inside the hole; the bar's CLOSE is exact whenever a trade arrives after the reconnect and before the bar end | 0 extra calls; the decision inputs (close for the EMAs, bar volume for volX) are exact | the open/high/low of the hole minute may miss trades → that minute is flagged `hole: {ms, hlPartial: true}`; never used for a decision that needs H/L |
| C | Do nothing; label the late alerts | none | keeps breaking the 30 s limit on every reconnect |

## 4. Recommendation: B, with A's flag as the fallback

- Bridge only when ALL hold: hole ≤ 10 s; break and reconnect inside the same exchange minute (otherwise the volume
  cannot be put in the right minute → stays UNCOVERED, REST door as today); cumulative volume after ≥ before
  (otherwise the stream was reset → UNCOVERED); index routes (no volume) are not bridged.
- A bridged minute carries `hole` and is checked by the 15:35 reconcile against REST like every WebSocket minute;
  a mismatch is reported, the alert stays (no repaint, docs/198).
- Every stock alert decided on a bridged bar says so (`bars.hole: true`) so the scorecard can count them apart.
- Acceptance (fixture replay, no live feed): a 4 s break at 10:33:01 → 10:30–10:35 is decided from the
  WebSocket at close + grace with the exact volume; a 70 s hole or a hole across a minute boundary still goes
  to the REST door; over30s after a single short reconnect = 0; ws-bars / candles / ema-cross tests green.

Grade: the cause is **Verified** (code + tick gaps + lastBreak agree); the fix's effect is **Estimated** until
the replay test and the next market-day live check.
