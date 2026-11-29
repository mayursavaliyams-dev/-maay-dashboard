# E29-CANDLE PRE-REGISTRATION (frozen 2026-11-29 23:5x IST, before any run) — S3, backtest only, 0 Dhan, offline
Source: ORDER-20261129-2345 "## S3" (Copilot T14 spec, reports/claude-chat/outbox/copilot-patches/t14-e23-blocked.md). The order said "E24-CANDLE (new ID; E23 is taken)", but S3-E24 is ALSO taken (late threshold, E24-PREREG.md) and E25..E28 too, so the unique ID is **S3-E29**. Underlying-only outcome; no option P&L, no orders.

DATA: held bt-data/one-side-1m 1-min stock bars, same window and split as E24: 2025-11-24..2026-11-23 (held sessions only), BUILD < 2026-05-26 <= DECIDE. Universe = the symbols of the current 218-stock eligibility snapshot that exist in that cache (216 expected); ACUTAAS and APARINDS are listed as MISSING (not fetched). Daily ATR14 from bt-data/bhav-stocks prior sessions only (no look-ahead). Costs = E12b/E14 cost model unchanged. Survivorship caveat (current F&O list). Runs only outside 09:00-15:40 IST.

PATTERNS (on 3-min bars built from 1-min, finalized bar only; body = |C-O|, range = H-L, range > 0):
1 BULL_ENGULF (UP): prev bar red, this green, O <= prev C and C >= prev O, body > prev body.
2 BEAR_ENGULF (DOWN): mirror of 1.
3 HAMMER (UP): lower wick >= 2x body, upper wick <= 0.5x body, body >= 0.1x range, close in top third, prior 3 bars net down.
4 SHOOTING_STAR (DOWN): mirror of 3 (upper wick, close in bottom third, prior 3 bars net up).
5 MORNING_STAR (UP): bar1 red body >= 0.6 range; bar2 body <= 0.3x bar1 body; bar3 green closing above bar1 midpoint.
6 EVENING_STAR (DOWN): mirror of 5.
7 THREE_WHITE (UP): 3 green bars, each close > prev close, each open inside prev body, each body >= 0.5 range.
8 THREE_BLACK (DOWN): mirror of 7.
9 BULL_MARUBOZU (UP): green, body >= 0.9 range, range >= 0.05x ATR14 (ignore tiny bars).
10 BEAR_MARUBOZU (DOWN): mirror of 9.
Window: pattern bar closes 09:30..14:15. First event per stock per day per pattern.

VARIANTS: A = pattern alone; B = pattern + context (RVOL >= 2 using the E12b RVOL definition AND VWAP side: UP needs close > session VWAP, DOWN close < VWAP). 10 x 2 = 20 gated trials; trials ledger +20.

TRADE: entry = next 1-min bar OPEN after the pattern bar closes. Stop = 0.5 x ATR14 against. Exits reported at 15 / 30 / 60 min or 15:15 (whichever first) — the GATED exit is 30 min (frozen now, to avoid 3x testing); 15 and 60 are descriptive only. HIT = +0.5 ATR14 in direction before the stop, within 15 min (descriptive).

CONTROL: per trial 1000 random (stock, time 09:30..14:15, direction) draws, same n, seed 2901, same exits and costs -> PF p95.
GATE per trial (same as E23): DECIDE PF >= 1.3 after costs, n >= 100, PF > random p95, >= 70 % months positive, BUILD PF >= 1.1. Variant B must also beat its own variant A PF in DECIDE. Otherwise NO EDGE / INSUFFICIENT_N. No re-tuning after seeing results; any change = new PREREG.

Output: reports/s3/E29-RESULT.md (Gujarati table, one row per trial) + E29-result.json. Runner backtest-s3/e29-run.js + test/s3/e29-run.test.js (not yet written; next run).

## ADDENDUM 1 (2026-11-30 00:5x IST, written BEFORE any E29 run, before any outcome was seen) - data-source corrections only
Found while writing the runner. Pattern logic, variants, trade rules, exits, gate, seed and trial count are UNCHANGED.
- DATA: bt-data/one-side-1m holds only 2026-10-07..2026-11-13 (872 files), so it cannot cover 2025-11-24..2026-11-23. The runner uses the held 1-min cache that does cover the window: data-s3/e14/m1 (220 symbol folders, from 2025-10-13; loader e12b-run.loadM1). Window and split unchanged.
- ATR14: bt-data/bhav-stocks is the OPTION bhavcopy (underlying close only, no underlying high/low), so a true ATR14 cannot be built from it. ATR14 = simple mean true range of the 14 prior held sessions, daily H/L/C aggregated from the same 1-min cache (prior sessions only, no look-ahead).
- RVOL (E12b = vendor/oneside-kit lib/features.js relVolume): cumulative volume today up to the pattern bar close / mean same-time cumulative volume of the 20 prior held sessions; fewer than 20 prior sessions -> RVOL missing -> variant B false.
- RANDOM CONTROL: one shared pool of random (stock, day, entry time 09:30..14:15, direction) trades with the same 30-min exit/stop/costs (seed 2901); each of the 1000 runs samples the trial's DECIDE n from that pool. Same control, sampled for CPU.
