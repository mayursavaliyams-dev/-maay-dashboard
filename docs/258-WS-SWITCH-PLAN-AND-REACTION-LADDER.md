# 258 — The WebSocket switch plan (L1 + WS), < 25,000 calls a day, and the results-day reaction ladder

Written 2026-10-13 23:2x IST by S1 (owner session), on the owner's order:

> Approved: do L1 tomorrow after 15:30 with full-day replay (signals must match 100 % before switching). Root cause check:
> .env has DHAN_WS_ENABLED=false (REST polling). Plan the WS switch: shadow mode, mismatch < 0.5 % → switch, REST fallback
> > 60 s, estimate (target < 25,000), budget line in the 17:00 report, ICICIGI reaction-day options from 09:15.

## 1. Root-cause check: the WebSocket is already ON (Verified)

`DHAN_WS_ENABLED` is read only by `live-connector.js`. **server.js does not load that file.** Its header says the
file is "still on disk but nothing requires them any more". The bot runs `dhan-connector.js` + `dhan-tick-feed.js`, which
read **`DHAN_WS_FEED`** (default ON; off only for `0 / false / off / no`).

Evidence: `data/data-panel/2026-10-13.jsonl` shows the Dhan WebSocket feed **live in 375 of 375 market-minute samples, with average coverage
97.9 %**.

**So `DHAN_WS_ENABLED=false` in .env changes nothing, and the owner does NOT need to touch .env.** (S1 did not read .env;
this follows from the code.)

A shadow mode also already exists. Since T83/T84 (2026-10-12), `ema-scanner/ws-bars.js` builds 1-min and 5-min candles from
the WebSocket packets **in parallel** with REST. Decisions still come from REST. After 15:35 it reconciles them against the official REST
minutes (`data/ema-scanner/ws-bars/<day>-reconcile.jsonl`).

## 2. The shadow result of 2026-10-13 (Measured)

**From the reconcile log (660,804 mismatch rows) and 414,740 WS FINAL 1-min option bars:**
- **351,263** "official minute with no WS trade" rows are REST bars with **volume 0**. REST fills untraded minutes, so these
  are a comparison artifact, not misses.
- **Real misses** (REST shows a trade that WS did not see): 21,236 ≈ **5.1 %** of minutes.
- Option 1-min close differs: **3.4 %**. Stock 5-min close differs: **3.8 %**, and the open differs in 24 % of them.

**From T128 (docs/256, separate check on 42 legs against official bars):** close matches 72.3 % and OHLC 31 %.
**Phase 2 FAIL.** The probable cause (Opinion) is that Dhan's WebSocket sends LTP **snapshots**, not every trade, so the
first trade and the high/low inside a minute fall between packets. Late ticks also land in the wrong minute.

**Verdict:** far above the owner's 0.5 % line. **Not ready — no switch.** Decisions stay on REST bars.

## 3. Plan

| Step | When | What | Pass line |
|---|---|---|---|
| A. Shadow report | 14-Oct after 15:35 (S1) | `tools/ws-mismatch-report.js` (new). Per kind / tf / field: real misses vs zero-volume fills vs late ticks vs open-only. Classified on the reconcile log plus the official cache. One line in the 17:00 report. | — |
| B. Fix the bar build | after A | Use the exchange time `ltt` for the minute (not receive time); count late ticks into their own minute until the seal; take O/H/L from the official 1-min REST once at reconcile (WS = live close + volume only) | close ≥ 99.5 % and real misses ≤ 0.5 % on one full session |
| C. L1 replay | 14-Oct after 15:30 (approved) | Replay the full day's scanner decisions twice: (a) REST bars as today, (b) the sweep skips the REST read when the WS builder holds the closed bar FINAL + covered. **Signals must match 100 %** (every cross, every WAIT reason). Any difference → L1 stays off and the difference is listed. | 100 % |
| D. Switch | only after B and C pass on one full session | scanner + quotes read WS; REST only for reconcile, backfill, and while the WS has been silent > 60 s (fallback; the existing `breakAll` after `ws.staleMs` already marks those bars UNCOVERED → REST door) | owner says go |

The budget warnings stay on: the counter warns the bot at its share (docs/248 §12), and the 17:00 report carries the line
`Bot calls today (Dhan): <bot> / 50,000 · S1 tools · S3 · total` (prompt + local summary, test/auto-start-kit).

## 4. Calls a day — estimate (Estimated, from the 2026-10-13 lanes)

| Step | Bot calls / day |
|---|---|
| Before (2026-10-13) | 52,448 (market 43,250 + off-hours 9,198) |
| After L0 + L2 + L3 (live since 18:17) | ≈ 40,000–44,000 (off-hours quote + chain measured −95 %) |
| + L1 (scanner sweep REST reads, 43 % of the data lane) | ≈ 31,000–35,000 |
| + option 1-min candles from WS instead of REST (option-orb exactRead, orb-scanner, warmLegs / onLegBarClose ≈ 30 % of the data lane) | ≈ 26,000–29,000 |
| + index chain poll 15 s → 60 s, with WS (FULL mode) LTP + OI for the ±10 ladder in between | ≈ **21,000–25,000** |

**< 25,000 is reachable only with all of the above, and the last three depend on WS bars passing step B.** Until
then, the honest number is ≈ 40,000.

## 5. ICICIGI reaction day — `reaction-ladder.js` (new, live after tonight's restart)

The board meeting (results) is on Wed 14-Oct and the reaction session on **Thu 15-Oct** (results-watch: `reactionSession 2026-10-15`).

**The gap:** the ema-cross ladder already carries ICICIGI ATM ±3 of 27 OCT 2026 (13-Oct: CE 1620–1740, PE 1620–1700 traded). But that
ladder is centred ONCE on the last price before the session, so a results gap at the open can leave the new ATM outside it.

**The fix:** `config/reaction-ladder.json` → ICICIGI, 14-Oct and 15-Oct, expiry 2026-10-27, ±3.
- **Every minute 09:15–15:30:** the stock's live price (its own Dhan feed packet) → the nearest listed strike (Dhan master, `contract-name.contractsOf`) = ATM.
- **Missing contracts:** every CE/PE of ATM ±3 that ws-bars does not hold is registered with `src: 'STOCK'` (same key `ICICIGI|CE|1800|2026-10-27`). WS candles and alerts-engine's stock option rules (which read every `src: 'STOCK'` WS contract) then cover it.
- **Only adds, never removes** during the day.
- **Self-healing:** a restart's ladder re-registration (`replace: 'STOCK'`) drops added contracts; the next minute re-adds them.
- **Status:** `GET /api/reaction-ladder/status`.
- **Test:** `test/reaction-ladder.test.js`, 9 checks: a +6 % gap → 10 new contracts, a fall back keeps them, restart healing, no price → nothing, the shipped config.
- **Next results day:** add a row to the config.

**Auto rule (owner 2026-10-13, "after 15 Oct make it a general rule"):** `config/reaction-ladder.json` `auto: { enabled: true, from: 2026-10-16, strikesEachSide: 3 }`. From 16-Oct every F&O stock with RESULTS today (results-watch `meetingDate` = today) or yesterday (`reactionSession` = today) gets the same ladder automatically — source `data/results-watch/<day>-watch.json` (newest file ≤ 7 days back), POSTPONED / CANCELLED / MOVED skipped, expiry = the nearest NSE option expiry ≥ today in the Dhan master (BSE stock-option expiries ignored), explicit config rows win. Only adds, never removes. Preview from the 13-Oct watch file: 16-Oct = 20 stocks (360ONE, ANGELONE, HDFCAMC, HDFCLIFE, INDIANB, IRFC, JIOFIN, LTF, NESTLEIND, PERSISTENT, POLYCAB, TECHM, WIPRO, CROMPTON, DLF, FEDERALBNK, LTM, OBEROIRLTY, PNB, UJJIVANSFB), all 27-Oct. Most of their ATM ±3 is already on the ema-cross ladder; the rule adds only what a gap moved out of it (≤ 14 ids per stock per re-centre, under the 90 % WebSocket rule). Test: test/reaction-ladder.test.js 14 checks.

## 6. Steps A and C run on 2026-10-13 (Measured, 14-Oct evening)

Tools (read-only, no broker call):
- `tools/ws-mismatch-report.js --day <d>` → `reports/ws-mismatch-<d>.{json,md}`; `--line` prints the one line for the 17:00 report.
- `tools/l1-replay.js --day <d> [--lenient]` → `reports/l1-replay-<d>[-lenient].{json,md}`. Runs the day after (the warm cache holds day d only from the next boot).
- Test: `test/ws-switch-gates.test.js` (12 checks).

**Gate B (step A) — FAIL.**

| Day | Option 1-min: close differs | Option 1-min: real miss | Stock 5-min: close differs |
|---|---|---|---|
| 2026-10-13 | 10.68 % | 7.81 % | 3.79 % |
| 2026-10-14 (PC asleep 09:56–13:06) | 13.24 % | 0.97 % | 1.76 % |

Limit: ≤ 0.5 % each. On 13-Oct, 351,263 of the "official-only" option minutes were volume-0 vendor fills (not trades); 21,236 were real misses. Stock 5-min bars differ mostly in the open (24 % of bars) and high/low (7.6 %).

**Gate C (step C) — FAIL. L1 stays OFF.**

The 13-Oct WS stock minutes were rebuilt from the tick archive through `CandleBuilder.wsTick`. Check: they equal the live builder's logged 5-min bars **5,762 / 5,762**, so the replay is faithful. The day was decided twice through the replayStock path (211 stocks, 3/5/15 min).

| Variant | Decisions identical |
|---|---|
| strict (a covered minute with no WS trade = no minute → DATA GAP) | 1,812 / 2,527 = **71.71 %** |
| lenient (that minute takes the REST minute) | 1,826 / 2,105 = **86.75 %** |

Of the 279 lenient differences:
- **155:** a cross moved to another bar or vanished. This is close-driven: the WS close differs from REST in 3,747 of 75,763 minutes, 4.9 %.
- **124:** the same cross, but different blocking gates (adxFloor 59, crossGap 28, slowSlope 15, chopCeiling 15, whipsaw 9, trend15 4). These are high/low-driven.

Context held identical in both legs: ban / event / news set to null or false, and IV/OI set to null (so every card shows `oi,iv` blocked). This hides no bar difference.

**Why (Opinion, from the numbers):**
- Dhan's feed sends snapshots, not every trade. So a minute's first trade (the open), its extremes (high/low) and sometimes its last trade (the close) can fall between packets.
- Step B's fix list (exchange-time minutes, late ticks into their minute, O/H/L from REST at reconcile) cannot make the live decision bar equal REST before the reconcile.
- L1 as designed (skip the REST read when WS holds the bar) therefore cannot reach 100 %.
- The < 25,000 path in §4 that depends on L1 is not reachable this way. The honest projection stays ≈ 40,000.

Options for the owner:
- (a) Keep REST for decisions and cut other lanes.
- (b) Accept a measured non-100 % decision match. That is a rule change only the owner can make.
