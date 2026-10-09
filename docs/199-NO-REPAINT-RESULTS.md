# 199 — No-repaint verification results (Phase 2 — VERIFY)

**PHASE 2 — FAIL** (pre-fix run, sections 0-10). **Fix round 1** (same day) is at the end of this file: the current code fails only X10 (IV/OI not yet inputs) plus 6 untestable items; the other remaining failures are historical ledger data written by the pre-fix code. **Fix round 2** (after fix round 1): X10 fixed — IV and OI are now point-in-time signal inputs; the current code fails **0** checks (guard 22/22), but **5 requirements remain NOT TESTABLE offline**, so under §44 the verdict is still **PHASE 2 — FAIL**.

Protocol: docs/198-NO-REPAINT-PROTOCOL.md (binding, zero tolerance). Scanner under test: the primary
scanner "IV + OI + EMA Cross" = `ema-scanner/` (EMA 9/21 on CLOSE, 5-minute main, 15-minute
confirmation; it also scans 3-minute). Run date 2026-10-09. Harness: `tools/no-repaint-verify.js`.
Machine-readable evidence: `docs/199-no-repaint-evidence.json`. Guard: `test/no-repaint.test.js`.

Evidence grades used below: **Measured** (counted on recorded data: the live ledger
`data/ema-scanner/cards-*.jsonl`, its reports/warm cache/tail files, or the Dhan reference
`bt-data/stock-1min/`), **Verified** (the scanner's own code driven on fixtures or replays and the
outcome observed), **Estimated** (depends on an assumption that is stated), **Unknown**.

## In one paragraph

The arithmetic is clean. EMA/ATR/VWAP/Supertrend match the textbook definitions exactly. They are
causal: 57,000 poison and truncation evaluations changed zero signal-level outputs. A full-day
batch replay and a point-in-time replay agree on all 1,010 events. Three replays are byte-identical.
The scanner fails in the **live plumbing around that arithmetic**:

- The live loop evaluates the **5-minute timeframe only at 15-minute boundaries**. Two of every
  three 5-minute candles are never evaluated live (Measured: 740 of 740 live 5m cards).
- It decides on candles that are **not final**. 28 live cards were decided on a close that differs
  from the final Dhan candle, and 156 cards came from quote-sampled bars after 15:15. On a market
  holiday it produced 176 cards, 60 of them ELIGIBLE.
- It evaluates only a **capped subset** of symbols per bar close (exactSkipped 13,122 on
  2026-10-05). A **restart** then adds the missed crosses retroactively.
- Its **board repaints**.
- Its candle **history mixes two vendors and sampled minutes**.
- The "IV + OI" parts are **not inputs of the signal at all**.

Under §44 every one of these is a failure, so profitability testing must not start.

---

## 0. What the scanner is (Step 1 — code map, Verified by reading)

| Question | Answer (file) |
|---|---|
| Candle source | Decisions: Dhan REST 1-minute bars, re-read for near-cross symbols at each bar close (`index.js onBarClose` → `hist.intraday(today)`). In between: the host `quoteBatch` every `live.pollSec` = 2 s builds the forming minute (`candles.js CandleBuilder.onTick`), stamped with the **PC poll time**, not the exchange time. Past days for warm-up: **Upstox** 1-min cut at 15:15 (`history.priorDaysSource = "upstox"`), else Dhan; cached in `data/ema-scanner/warm/`. Equity 15:15-15:29 "tail" minutes are built from quotes, saved to `data/ema-scanner/tail/` and loaded into later days' history. No raw ticks; no WebSocket opened by the scanner. |
| When a candle is closed | `candles.isClosed`: wall clock ≥ bar end + `candles.finalizeLagSec` (5 s). `closedBars()` is the only door. There is no FINAL flag and no freeze; a later REST read or quote can still change a minute. |
| When the live loop evaluates | `index.js tick()`: `lastEnd` advances on the **3-minute grid** (`smallest` signal tf); `closedTfs(lastEnd)` keeps a tf only if (end − 09:15) is a multiple of it. So 3m runs every 3 min, 15m every 15 min, and **5m only every 15 min** (finding G1). Only symbols within 0.5 ATR of a cross on SAMPLED bars are candidates, and at most `live.exactReadsPerBar` = 20 get the exact re-read and are evaluated. |
| EMA seed per module | `ema-scanner/indicators.ema`: SMA of the first N (config `emaSeed: "sma"`). The live loop, catch-up, last-session replay and backtest tools all use it, over the history held (15 calendar days; 3m/5m capped at 400 archived bars). `server.js _emaSeries` (→ `/api/chart/candles` → `chart-any.html`, the scanner's click-to-chart target): **first close** over a short window (5m: 5 calendar days), output **rounded to 2 dp**. `ema-x-engine.emaSeries`: SMA seed; signals after 105 bars. `ta.js` (ema-cross.js): SMA seed. |
| Cross definition | `signals.crossAt`: UP if EMA9[i−1] ≤ EMA21[i−1] and EMA9[i] > EMA21[i]; DOWN mirrored; both on closed bars; no tolerance. The `crossGap` gate (≥ 0.05 ATR) blocks touches but the card still exists (BLOCKED). |
| Cross timestamp | The card stores `barT` (slot start) and `barEnd` (close). The page shows `barEnd`, which matches §7. The verdict's evidence text says "on 5m bar 10:30" (the start time), so the text and the page disagree. |
| bars_since_cross | Not stored on cards. The board computes `barsSince = i − k` (0 = the cross bar) from the builder's bars, which are quote-sampled for symbols not re-read. `signals.barsSinceCross` (whipsaw) counts k ≥ 1 bars back. Not documented. |
| Signal id | `cardKey = symbol:tf:barT` (start time, no direction). Not stored as a field. |
| Persistence / restart | `cards-<day>.jsonl` is append-only (the pick is a second `_update` line). On restart today's cards are reloaded and the SignalEngine state is lost. It is rebuilt by a catch-up replay of **every** cross of today (`replayStock(..., 'today')`, nowMs = bar end + 5 s), and keys already in the file are skipped. |
| Alerting | SSE `card` push in `onResult`. No calc or emit timestamp is stored (`computedAt` lives only in the verdict, which is not saved). |
| IV / OI | Not in the signal. `futOi` is a "beside" field that the live loop never passes. IV is read only for the option pick (`ivMaxAgeMin` 20). News is "beside": current news, not point-in-time, never scored. |

No production code was changed. Every function the harness needs was already exported, and the
live mount is driven through its public factory with fake deps. The only edit to an existing file is
the containment allow-list in `test/ema-scanner.test.js`, which adds the two new files as the
scanner's own (79/79 still pass).

## Method

* **Reference data:** `bt-data/stock-1min/<SYM>.json.gz` holds 100 F&O stocks from 2025-10-07 to
  2026-10-07/08 (Dhan 1-minute bars).
* **Five sessions (§36).** No NIFTY 1-min series is in the reference. Market behaviour is therefore
  the equal-weight average of the 100 stocks (a breadth proxy):

  | Class | Day | Mean gap | Open→close | Range |
  |---|---|---|---|---|
  | gap / abnormal | 2026-02-03 | +4.60% | −1.40% | 4.44% |
  | high volatility | 2026-02-01 (Budget, Sunday special session) | −0.14% | −2.30% | 6.18% |
  | trend up | 2026-03-02 | −2.93% | +1.80% | 3.90% |
  | trend down | 2026-03-23 | −1.22% | −2.51% | 3.90% |
  | sideways | 2025-12-26 | +0.03% | −0.31% | 1.65% |

* **Symbols:** 24 liquid F&O stocks were used for the multi-symbol tests (RELIANCE, HDFCBANK,
  ICICIBANK, INFY, TCS, SBIN, AXISBANK, KOTAKBANK, LT, ITC, BHARTIARTL, HINDUNILVR, BAJFINANCE,
  MARUTI, SUNPHARMA, TATASTEEL, M&M, TITAN, NTPC, POWERGRID, ONGC, COALINDIA, HCLTECH, WIPRO).
  All 100 were used for the ledger and live-mount tests.
* **Live mount simulation:** the production `ema-scanner/index.js` runs with a fake broker over the
  reference bars for 2026-10-05, a live-ledger day. The fake broker follows Dhan's measured rules: a
  minute is served after it ends, and equity stops at 15:14. Quotes inside a minute move linearly
  from the open to the close; this quote path is a **model**. Settings: 100 symbols, 15-s ticks,
  config as shipped except the option-premium charts are off (they need option contracts the
  reference does not have, and they never feed the stock cards).
* **Fixtures:** synthetic sessions built in the harness: intrabar revert/survive, a gap, EMA
  equality, warm-up boundary, missing candle, single tick, late tick, stale evaluation.

---

## 1. Candle validation (§34) — FAIL

| Check | Result | Grade |
|---|---|---|
| Scanner `aggregate()` vs an independent bucket build, 24 sym × 5 sessions × 3/5/15 m | 27,000 slots, **0 mismatches** | Verified |
| Live candle SOURCE for past days (warm cache, Upstox) vs Dhan, 100 symbols, 336,960 minutes (2026-09-24..10-07) | OHLC within one tick (0.05): **71.98%**; volume within 2%: **93.83%**; all 100 symbols below 99% (worst ohlc 58.9% M&M, vol 90.0% ADANIPOWER) | Measured |
| Sampled 15:15-15:29 tail minutes folded into live EMA history | **11,680 minutes**, 213 symbols, 8 days; absent from every replay/backtest | Measured |
| Live decision candle vs final Dhan candle (same slot), live ledger | exact cards: 3,086 compared, 2,875 same close, **28 different**. Catch-up cards: 169 different. 29 of the 197 differences are the 09:15 bar. | Measured |
| Equity cards whose bar ends after 15:15 (no Dhan minute exists), labelled "dhan 1-min (exact)" | **156** | Measured |
| Cards on 2026-10-02 (NSE holiday) | **176 cards** (BLOCKED 101, WATCH 15, **ELIGIBLE 60**), all labelled exact | Measured |

Pass needs OHLC ≥ 99% within a tick and volume within 2% on 20 symbols. That fails: the history the
scanner decides on is stitched from Upstox minutes, Dhan minutes and quote samples.

## 2. EMA validation (§5, §6, §35) — FAIL

| Check (10 symbols × 3 timeframes × 5 sessions, every bar after 200) | Result |
|---|---|
| Scanner EMA9/EMA21 vs textbook (α = 2/(n+1), SMA seed) | max diff **0%** of price, 82,150 bars, **0 crosses on a different candle** |
| ATR14 / VWAP(hlc3) / Supertrend(10,3) vs textbook | max 8.8e-16% / 0% / 2.2e-14% — pass |
| `ta.js` ema, `ema-x-engine` emaSeries, same closes | identical, 0 cross mismatches |
| Seed "first" instead of "sma", same closes, after 200 bars | max 8.2e-9% of price, 0 cross mismatches (the seed is irrelevant after warm-up, as the config claims) |
| `server.js _emaSeries` (chart API), same closes | max 0.0017%, but **366 crosses on a different candle**: values are rounded to 2 dp before the lines are drawn, so near-ties move |
| Chart API as deployed (its own window, aggregator, seed) vs scanner, session day | 11,250 bars, 0 over 0.05%, **39 crosses on a different candle** (scanner 409, chart 410) |
| Warm-up | the `warm` gate needs 200 closed bars: a cross on bar #200 passes it, a cross on bar #199 is BLOCKED "warm" (fixture X3) |

The scanner's own engine passes. The protocol fails on §6 (one seed method everywhere, chart API
included) and §35 (every cross on the same candle). The click-to-chart target computes a second,
rounded EMA from a different seed and window.

## 3. Closed-candle test (§1-2, §22-24, §10-11) — FAIL

| Check | Result | Grade |
|---|---|---|
| F1 `build()` at 7-s steps 09:15-11:00 with a quote-built forming minute (2,700 builds) | 0 forming bars returned | Verified |
| F2 intrabar UP cross on the forming 10:40-10:45 candle that reverts by the close | no card (live mount and batch) | Verified |
| F3 intrabar cross that survives | one UP card, bar 10:40-10:45, cross time 10:45, first emitted 10:45:05 | Verified |
| F4 a later reversal | new DOWN events (3m 11:12, 15m 11:45); the 10:45 card is unchanged | Verified |
| F5 15m confirmation | the closed 10:30-10:45 candle (independently recomputed) | Verified |
| F6 no retroactive rewrite after the next 15m close | ledger lines unchanged | Verified |
| X4 15m context at every 3/5/15 close (incl. 10:30, 10:35, 10:36) | always the latest CLOSED 15m candle, 0 violations | Verified |
| **F12** the protocol's own example: a cross that survives on the **10:30-10:35** candle | batch finds 5m crosses at 09:35, 10:35, 11:10; **the live loop reports none**, because the 5m bar ending 10:35 is never evaluated (G1) | Verified |
| **G1** live 5m cards on a 15-min boundary | **740 of 740**; restart catch-ups produced 3,372 of 4,234 5m cards off the boundary | Measured |
| Decisions on non-final candles | C4 (28 measured), C5 (156), C6 (176); simulation with Dhan serving a minute 20 s late: **700 of 791** cards decided on a candle whose last minute was a quote sample, and 688 cards changed vs a punctual source | Measured / Estimated (20 s is an assumption) |

The door function is correct. What reaches it is wrong in three ways: the 5m timeframe is evaluated
on the wrong grid, a candle counts as "closed" by wall clock rather than by the source, and sampled
minutes are evaluated as if they were exchange candles.

## 4. Replay test (§18-21, §26) — FAIL

| Check | Result | Grade |
|---|---|---|
| Pure batch (replayStock loop) vs point-in-time (live-loop calls), 24 sym × 5 sessions | 1,010 = 1,010 events, **0** only-batch, **0** only-event, **0** changed | Verified |
| Same session 3× (pure, both paths) | identical | Verified |
| Live mount 3× on 2026-10-05 (100 symbols) | ledger files **byte-identical** (2.7 MB) | Verified |
| **Live mount vs production batch replay, same day** | live 816, batch 1,059: matched 799, **259 missing live** (5m off-grid and capped exact reads; exactSkipped 4,526), **16 live-only** (3m bars after 15:15 built from quotes), **1 changed** (IDEA 5m 10:15: the batch adds a `cooldown` block, because engine state differs once a cross was skipped) | Verified |
| **Live ledger vs Dhan replay, 2026-09-28..10-08, 100 symbols** | 6,524 live cards: 5,954 matched, **570 live-only, 531 replay-only**, 0 direction flips on matched; EMA level diff up to 0.44% of price (95 cards > 0.05%); 2026-09-30 worst (247/239) | Measured (mixes vendor differences with skipped evaluations) |

The engine is deterministic and has no look-ahead. The live run does not equal the replay.

## 5. Look-ahead test (§12-17, §27-28) — PASS on the arithmetic; the protocol items without inputs FAIL

| Check | Result |
|---|---|
| FUTURE-DATA POISON: 24 symbols × 5 sessions × every 3/5/15 close; everything after T changed (prices ×0.61/×1.37, volume ×40, a phantom minute, next sessions, daily bars ≥ today ×3) | **57,000 evaluations, 0 signal-level changes** (EMA9/21/50, ATR, VWAP, RSI, ADX/DI, Supertrend, CHOP, relVol, cross, score of both sides, gates, state, 15m candle, daily EMA50) |
| TRUNCATION: data ends at T vs the full day plus later sessions | **0 signal-level changes**. In 36,240 evaluations only the closed-bar COUNT (and floats up to 1.4e-10 relative) differ. Memory trimming folds whole days into a 400-bar archive, so how much history is held depends on how much later data is in memory. This is bookkeeping, not a signal. |
| Fixture poison / truncation (F9, F10), 360 points | 0 signal-level changes |
| Daily context | uses sessions strictly before the signal day (poisoning today's and later daily bars changed nothing) |
| ATR, VWAP, volume avg20 | closed bars only; VWAP resets per day; relVol uses the previous 20 bars (not the current one) |
| OI Δ15m, IV now/30m/open/7-day/percentile, news | **not inputs of the signal** (X10). Nothing point-in-time can be verified, and the required WAIT reasons do not exist. FAIL. |
| Last-session replay ban list | uses the ban list "readable now" for yesterday's bars, as its own note discloses; that list is published after yesterday's close. A display-only look-ahead, listed under C/§17. |

## 6. Restart test (§25) — FAIL

| Scenario (live mount, 2026-10-05, 100 symbols) | Result |
|---|---|
| Stop 11:02:20, restart immediately | 816 original cards all present and unchanged, 0 duplicate lines, but **68 extra cards** that the uninterrupted run never had (catch-up evaluates every 5m bar and has no exact-read cap) |
| Stop 11:02:20, restart 12:31:05 | **127 extra cards**; 299 cards emitted more than 2 min after their bar closed (catch-up) |
| Board (EMA side / last cross / barsSince) at the end of the day, restarted vs uninterrupted | 600 compared, 0 differ |
| Fixture F7 (restart 10:46:02) | 1 extra card (5m 09:30-09:35, off-grid) |
| Exact re-read failing 11:00-11:30 (no restart) | 200 failed reads, **61 crosses never evaluated**, with no WAIT and no reason |
| Same outage, then restart at 13:00 | **195 cards appear retroactively** (e.g. APOLLOHOSP 5m 09:15-09:20, emitted 13:00:05) |
| Live ledger | catch-up wrote 8,282 cards; **every one** claims "bar closed 5 s ago" (synthetic age) |

## 7. Edge cases (§37, §38)

| Case | Result |
|---|---|
| Large gap (8% open), fixture X1 | batch = point-in-time; first 5m cross 14:30 — PASS |
| **EMA9 == EMA21** (X2) | FAIL (LOW): in a flat series the two EMAs are exactly equal in real arithmetic, but float rounding makes EMA21 = 499.99999999999994 at bar 21. That registers as an UP cross on a 5.7e-14 difference, instead of the real cross at bar 240. `crossGap` does not stop it when ATR = 0, e.g. stale holiday quotes. |
| Cross on the first post-warm-up bar (X3) | bar #200 passes `warm`; bar #199 is BLOCKED "warm" — PASS |
| Near open (X5) | cross on the 09:20-09:25 bar → BLOCKED by the time gate — PASS |
| Near close | equity bars after 15:15 are quote samples and are still evaluated and labelled exact (C5, 156 measured) — FAIL |
| 15m boundary (X4) | PASS |
| **No ticks in a candle** (X7) | FAIL: a missing 5m slot is simply absent; the next bar is evaluated with no gap flag and no WAIT |
| Single-tick candle (X8) | o=h=l=c, volume null (VWAP null for the rest of the day by design); not returned until closed — PASS |
| **Late / out-of-order tick** (X9) | FAIL: a quote stamped 10:34:30 that arrives after the 10:30-10:35 bar closed changes its low/close (1000/1001 → 990/990) with no LATE_TICK log. Live quotes are stamped with the PC clock. |
| Duplicate tick | NOT TESTABLE (no tick stream) |
| **Missing IV / missing OI** (X10) | FAIL: no IV or OI input, no "IV DATA MISSING" / "OI DATA MISSING" |
| Stale data, evaluated 120 s after the close (X6) | BLOCKED by `fresh`: "bar closed 120 s ago (max 90)" — PASS |
| Stale option data | the option pick drops IV older than 20 min; the signal itself has no option input — n/a |
| Restart | see §6 — FAIL |
| WebSocket reconnect | NOT TESTABLE |
| Data pause (exact read failing) | crosses silently lost; retroactive after a restart — FAIL |
| Fail-safe reasons (§38) | Present: WARMUP INCOMPLETE (`warm`), STALE DATA (`fresh`). **Absent:** CANDLE NOT FINAL, 15M NOT CLOSED, OI DATA MISSING, IV DATA MISSING — FAIL (K1) |

## 8. FINAL STATUS

**PHASE 2 — FAIL** — 25 failures (6 CRITICAL, 11 HIGH, 7 MEDIUM, 1 LOW) and 6 requirements NOT
TESTABLE. Under §44 an untestable requirement counts as a blocker, not a pass.

| Section | Status |
|---|---|
| 1 Candle engine | FAIL |
| 2 EMA engine | scanner engine PASS; protocol FAIL (chart API seed/rounding, §6/§35) |
| 3 No-repaint / closed candle | FAIL |
| 4 Replay (3× identical / live = replay) | 3× PASS; live = replay FAIL |
| 5 Look-ahead | arithmetic PASS; IV/OI/news FAIL (no inputs) |
| 6 Restart | FAIL |
| 7 Edge cases | FAIL (X2, X7, X9, X10, near-close, data pause) |

## 9. Blockers — every failure (§44)

Columns: id · protocol · symbol / timestamp · expected → actual · likely cause · module · severity
· fix. The full text, with examples, is in `docs/199-no-repaint-evidence.json → failures`.

| id | § | where | expected → actual | cause | module | sev | fix |
|---|---|---|---|---|---|---|---|
| **G1** | 1, 21, 25, 26 | every symbol; 5m bars ending :05 :10 :20 :25 … | every 5m candle evaluated at its close → only those ending on a 15-min boundary are (740/740 live) | `lastEnd` steps on the 3-min grid; `closedTfs` needs (end−09:15) % tf = 0 | ema-scanner/index.js `tick()`, `closedTfs()` | CRITICAL | step the bar-close job every minute; evaluate each tf whose bar ends there; test that every 5m end is evaluated |
| **C4** | 1-4, 8 | 28 live cards (e.g. ADANIPORTS 2026-09-29 3m 09:15-09:18: decided 1742.5, final 1741.2) | decided on the final candle → decided on a close that later changed | close = end + 5 s by wall clock; a minute Dhan has not served (or later revises; often 09:15) stays a quote sample; no FINAL flag, no revision log | index.js `onBarClose`, candles.js `CandleBuilder` | CRITICAL | decide only when every minute of the bar is REST-served (n = tf, src = rest); else WAIT "CANDLE NOT FINAL" and retry; log revisions (LATE_TICK) and re-evaluate as a NEW event |
| **N1** | 1-4, 8 | simulation 2026-10-05, Dhan 20 s late | same ledger as with a punctual source → 700 of 791 cards on a quote-sampled last minute, 688 changed | as C4 | index.js `tick/onBarClose`, `candles.finalizeLagSec` | CRITICAL | as C4 |
| **R3** | 21, 26 | live ledger 2026-09-28..10-08, 100 symbols | live = replay → 570 live-only, 531 replay-only of 6,524 | capped near-cross evaluation (20 per bar; exactSkipped 13,122 on 10-05, 9,283 on 10-08), restarts, vendor mix | index.js live loop, warm-up | CRITICAL | evaluate EVERY symbol at every close on final candles (one batched read or the WS bar stream); one vendor for the whole history |
| **M1** | 21, 26 | simulation 2026-10-05 | live = batch → 259 missing live, 16 extra (post-15:15 samples), 1 changed state (IDEA 5m 10:15 cooldown) | as G1 + R3 | index.js `onBarClose` vs `replayStock` | CRITICAL | as G1/R3 |
| **F12** | 23, 26 | fixture, 5m 10:30-10:35 | cross reported at 10:35 → never reported | G1 | index.js | CRITICAL | G1 |
| **C1** | 34 | 100/100 symbols, 2026-09-24..10-07 | OHLC ≥ 99% within a tick, vol ≤ 2% → 71.98% / 93.83% | past days from Upstox, today from Dhan | index.js `rangeRows`, upstox-history.js | HIGH | warm on Dhan (`priorDaysSource: "dhan"`) or prove per-minute parity and refuse symbols that fail |
| **C6** | 1, 38 | 2026-10-02 (holiday), 176 cards, 60 ELIGIBLE | no market → WAIT → cards from stale quotes, labelled exact | evaluation of whatever bars exist; the holiday guard was added the same day, the rule is unchanged | index.js `onBarClose` | HIGH | a bar with no REST minute is never evaluated (WAIT "STALE DATA"), independent of the calendar |
| **O2** | 1, 38 | simulation: Dhan returns no minute for today | no signal → 313 cards from samples, labelled exact | as C6 | index.js | HIGH | as C6 |
| **O1** | 11, 37, 38 | simulation 11:00-11:30 re-read outage | WAIT then late NEW events → 61 crosses silently lost; after a restart 195 appear retroactively | failed re-read → `continue`, bar abandoned | index.js `onBarClose`, `warmOne` catch-up | HIGH | per-symbol queue of undecided closed bars; retry; emit late decisions flagged LATE with the real time |
| **S1** | 25 | restart 11:02:20 (immediate / to 12:31:05) | identical ledger → +68 / +127 cards | catch-up evaluates every cross with no cap and nowMs = end + 5 s; engine state not persisted | index.js `replayStock('today')`, SignalEngine | HIGH | one evaluation path for live and catch-up; persist engine state (lastSignal, todayCount, seen) |
| **F7** | 25 | fixture restart 10:46:02 | identical → +1 card (5m 09:30-09:35) | G1 + S1 | index.js | HIGH | G1, S1 |
| **B1** | 8, 30 | SUZLON 5m, 11:30:05 (simulation) | a shown cross never moves → board "last cross" 11:25 DOWN became 11:20 DOWN | the board computes crosses itself on quote-sampled bars; a later exact re-read replaces them | index.js `sideOf/refreshBoard` | HIGH | the board shows the stored canonical events and closed REST candles only |
| **D1** | 33, 8 | 2026-09-30, 110 duplicate keys (HCLTECH 3m 09:15: score 60 and 50) | unique ids, immutable → duplicates, one conflicting | two scanner processes appended to the same file at once (interleaved lines) | index.js `saveCard` | HIGH | single-writer lock on data/ema-scanner; write-once id; reject and log a second write |
| **T1** | 32 | all cards | close ≤ calc start ≤ end ≤ emit, recorded → no timestamp stored; 8,282 catch-up cards claim "closed 5 s ago" | `computedAt` not saved; catch-up passes nowMs = end + 5 s | index.js `onResult/saveCard`, `replayStock` | HIGH | store calcStartAt, calcEndAt, emittedAt (real clock); mark catch-up cards LATE |
| **X10** | 15, 16, 38 | all | IV and OI(Δ15m) point-in-time with WAIT reasons → not inputs at all | the "IV + OI" parts were never wired into the signal | signals.js gates, index.js ctx | HIGH | add point-in-time IV and OI inputs with "IV DATA MISSING" / "OI DATA MISSING"; until then it is an EMA scanner only |
| **K1** | 2, 4, 38 | all | FINAL by source, frozen, six WAIT reasons → wall clock + 5 s, no freeze, only `warm` and `fresh` | design | candles.js `isClosed`, config | HIGH | FINAL flag set by the source; freeze; add CANDLE NOT FINAL, 15M NOT CLOSED, OI/IV DATA MISSING |
| **C2** | 6, 21, 34 | 213 symbols, 8 days, 11,680 minutes | same candles live and replay → sampled tail minutes only in live history | `loadTails/saveTail` | index.js | MEDIUM | keep the tail for display only, or load it in every replay/backtest |
| **C5** | 1, 3, 38 | 156 equity cards after 15:15 (e.g. ADANIPORTS 2026-09-28 3m 15:21) | no card without an exchange candle; true source label → sampled bars labelled "dhan 1-min (exact)" | no REST minutes after 15:14 | index.js `onBarClose/onResult` | MEDIUM | refuse bars with no REST minute; label the source per bar |
| **E2** | 6, 30, 35 | chart API, 39 cross-candle mismatches on the session day (e.g. HDFCBANK 3m 2026-02-03 14:39) | one seed method, same cross candle, deep link to the stored candle → seed first, 2-dp rounding, own window; `LK.chart(sym)` carries no tf / cross time | second EMA implementation | server.js `_emaSeries`, `/api/chart/candles`, public/js/links.js | MEDIUM | chart uses `indicators.ema` (config seed) over the scanner's window, or serves the scanner's series; link with tf + barEnd |
| **D2** | 8, 29, 33 | all | id SYM_5M_<close time>_<DIR>, bars_since_cross stored and documented → key `symbol:tf:barT` (start, no direction, not stored); no bars_since_cross | card log, not an event store | index.js `cardKey`, signals.js card | MEDIUM | add `id` and `barsSinceCross` (0 = cross bar) to every card; write-once |
| **P1** | 9 | all | gap ≥ 0.10 ATR, EMA21-slope gate, 15m-trend gate, cross within 3 candles → 0.05 ATR, no slope gate, 15m only a score component, cards only on the cross bar | specified before docs/198 | config `signals.crossMinGapAtr`, signals.js | MEDIUM | align the gates, or the owner amends §9 |
| **X7** | 37, 38 | fixture, 11:00-11:05 slot missing | WAIT "DATA GAP / CANDLE NOT FINAL" → evaluated straight across | no gap flag | candles.js `aggregate`, signals.js | MEDIUM | flag n < tf or a missing previous slot; WAIT |
| **X9** | 3, 37 | fixture, 10:34:30 quote after close | frozen bar + LATE_TICK log → bar mutated silently; PC-clock stamps | `onTick` buckets by poll time | candles.js `onTick`, index.js `pollQuotes` | MEDIUM | bucket by exchange LTT; refuse/log updates to FINAL bars |
| **X2** | 7, 37 | fixture, flat series bar 21 | cross at the first real EMA9 > EMA21 → cross on 5.7e-14 float noise | no tolerance in `crossAt`; `crossGap` passes when ATR = 0 | signals.js `crossAt` | LOW | treat \|EMA9 − EMA21\| ≤ 1e-9 × price as equal; block when ATR is 0 or null |

### NOT TESTABLE (each one is a blocker under §44)

1. **§3 late / duplicate / out-of-order ticks by exchange timestamp.** No raw tick stream is recorded:
   the scanner polls quotes every 2 s and stamps them with the PC clock, and the Dhan WebSocket
   feed is not persisted. Only the builder-level behaviour could be shown (X9, which fails).
2. **§37 WebSocket reconnect.** The scanner opens no WebSocket. The host's shared feed reconnects
   are not recorded.
3. **§2/§4 the source's "final" marker and the real REST publication latency.** Neither is recorded.
   The simulation assumed 0 s and 20 s. The live ledger shows the effect (C4) but not the latency.
4. **§30 click-to-chart in the browser.** Shown by code reading only: `LK.chart(sym)` →
   `chart-any.html?q=SYM` carries no timeframe and no cross time. Counted as FAIL (E2), not as
   untested.
5. **§12-17 OI, IV, news point-in-time.** They are not inputs of the signal (X10), so there is
   nothing to replay.
6. **§21 live = replay with identical inputs on the live days.** The live warm-up used Upstox
   minutes and sampled tails that are not in the Dhan reference, so R3 mixes a vendor difference
   with skipped evaluations. The live-mount simulation (M1) isolates the loop, and it fails too.

## 10. Next step

**Fix first; no profitability testing, no IV history work, no backtest until this protocol
passes.** Suggested order (each step re-run with `node tools/no-repaint-verify.js`; the guard
`node test/no-repaint.test.js` must turn green):

1. **G1** — evaluate every timeframe at its own bar end (one-minute job grid). This alone removes
   most of M1/S1/F7/F12 and a large part of R3.
2. **FINAL candles (C4, N1, C5, C6, O2, K1)** — a bar is decided only when all its minutes are
   REST-served. Otherwise WAIT "CANDLE NOT FINAL" and retry. Freeze FINAL bars and log revisions
   as LATE_TICK.
3. **No cap, no subset (R3, M1)** — every symbol is evaluated at every close. One evaluation path
   for live, catch-up and replay, with the engine state persisted (S1, O1). Late decisions are new
   events flagged LATE with real timestamps (T1).
4. **Event store (D1, D2, T1)** — single-writer lock, write-once `id` =
   `SYMBOL_5M_<close ISO>_<BULL|BEAR>`, stored `barsSinceCross`, `calcStartAt`, `calcEndAt`,
   `emittedAt`.
5. **One candle history (C1, C2)** — one vendor for the EMA history; sampled tails for display only.
6. **Board and chart (B1, E2)** — the board shows stored events only. The chart uses the scanner's
   EMA and window, and the deep link opens the stored candle.
7. **IV + OI (X10, P1)** — wire point-in-time IV and OI(Δ15m) with their WAIT reasons, align the
   §9 gates (or the owner amends §9).
8. **Edge cases (X2, X7, X9)** — equality tolerance, gap flag, exchange-time bucketing.

Then re-run Phase 2 in full. Only a "PHASE 2 — PASS" opens Phase 3.

## How to reproduce

```
node tools/no-repaint-verify.js            # full run, ≈ 19 min; writes docs/199-no-repaint-evidence.json
node tools/no-repaint-verify.js --quick    # fixtures only, ≈ 8 s
node test/no-repaint.test.js               # the guard (currently FAILS: F7, F12, X2, X7, X9, X10)
```

The harness reads `bt-data/` and `data/ema-scanner/` read-only and writes only its evidence file
and OS temp directories (removed after each run). It makes no broker call and contains no order
code.

---

## Fix round 1 (2026-10-09) — what changed, re-run numbers, new verdict

The owner said "FIX". Steps 1-8 of the order below were implemented in the production scanner
(`ema-scanner/`), each with tests. IV/OI as signal inputs (X10) was kept out of this round.
Nothing was committed. The running bot still has the OLD code until the owner restarts it.

### What changed (file by file)

| Step | Finding(s) | Change | Where |
|---|---|---|---|
| 1 | G1, R3, M1, F12 | Bar-close work runs on a **one-minute grid**. Every timeframe is decided at its own bar ends: 3m at multiples of 3, 5m at every 5-minute close, 15m at every 15-minute close. **Every symbol** is read and decided. The near-cross screen and `live.exactReadsPerBar = 20` are gone (key removed from config + schema). | `index.js` `lastBoundary()`, `needsRead()`, `sweep()`, `decideSymbol()` |
| 1 | rate budget | One exact Dhan read per symbol per pass serves 3m, 5m and 15m together. The sweep runs continuously, oldest read first, on dhan-rate's shared data lane through the scanner's high-priority `dhan-history`. When ordinary callers are queued, the sweep leaves one lane slot (1.1 s) to them after each of its reads. Rate math is below. | `index.js` `sweep()`, `yieldLane()`; config `live._sweep` |
| 2 | C4, N1, C5, C6, O2, K1, X7 | **FINAL candles.** A bar is decided only when every minute is a REST minute. Such a minute was read at least `finalizeLagSec` after it ended (`upsert1m(rows, { settledBy })`). Otherwise the answer is WAIT "CANDLE NOT FINAL" (or "STALE DATA" when no REST minute exists for the day), and the symbol is read again the next minute. A bar whose slot has a hole, once the source has moved past it, is decided as WAIT "DATA GAP" with no signal (`gapBefore` / `n < tf`). Quote-sampled minutes never decide anything; they are for display only. | `candles.js` `finality()`, `aggregate()` (`sampled`, `gapBefore`), `upsert1m` |
| 2 | X9, §3 | **Frozen bars.** A decided bar's minutes are frozen (`freezeThrough`). A later REST revision, a quote for a frozen minute, or an out-of-order quote is not applied. It is logged **once** as LATE_TICK to `data/ema-scanner/late-ticks-<day>.jsonl` with: symbol, minute, old/new minute values, every target candle (3/5/15m) with old/new OHLCV, the event ids on that candle (`signalAffected`) and the reason. | `candles.js` `upsert1m`/`onTick`, `index.js` `lateTick()` |
| 3 | S1, F7, O1, T1 | **One decision path.** Live bars, bars that closed while the scanner was down, and bars retried after an outage all go through `decideSymbol()`, using the real clock. `replayStock('today')` (the old catch-up that invented "bar closed 5 s ago") is deleted. After each event the SignalEngine state (`seen`, `lastSignal`, `todayCount`) and the last decided bar per symbol+tf are saved to `engine-<day>.json`, and they are reloaded on restart. A decision made after the cross bar stopped being the newest closed bar carries `late: true`. A bar that closed before the process started also carries `catchUp: true`. | `index.js`, `signals.js` `SignalEngine.toJSON/load/markSeen` |
| 4 | D1, D2, T1 | **Event store.** `scanner.lock` (pid + heartbeat; stale after 3 min or when the pid is dead) means a second writer, in another process or another mount in the same process, refuses to write the ledger, engine state, late-tick log, report or tail. Every card stores `id = SYMBOL_<TF>M_<cross close ISO IST>_<BULL|BEAR>` (e.g. `RELIANCE_5M_2026-10-09T10:35:00+05:30_BULL`). It also stores `barsSinceCross` (**0 = decided while the cross bar was the newest closed bar of its timeframe**; 1 = one more bar had closed; …), `calcStartAt`, `calcEndAt`, `emittedAt` and `decisionLagSec`. Ids are write-once: a second event line for an id is refused and counted (`health.duplicateRefused`). On load, the first event line wins and an `_update` line only adds the option pick. | `index.js` `takeLock()`, `saveCard()`, `loadCards()`, `onResult()` |
| 5 | C5, C6, O2, K1 | No signal from a bar that ends after 15:15. Such bars are answered WAIT "SESSION END" for every symbol. No decision is made on an NSE holiday (`config/market-holidays.json` via `market-calendar.js`) or on a weekend. A frozen-spot detector (every price unchanged for `stale.quoteMaxAgeSec`) is shown in status. It cannot make a signal, because decisions need REST minutes. The §38 reasons now present: CANDLE NOT FINAL, STALE DATA, 15M NOT CLOSED, WARMUP INCOMPLETE, DATA GAP, SESSION END. They appear on cards (`waitReasons`), in `health.waits` and in `status.decisions` (`waitingNow`, `recentWaits`). | `index.js`, `signals.js` |
| 6 | C1, C2 | **One vendor.** `history.priorDaysSource` is now `"dhan"`. The warm cache moves to format v2 with a `vendor` field, so every pre-fix v1 file (Upstox past days) is ignored and re-read from Dhan. The quote-sampled 15:15-15:29 tail files are still saved for display but **never loaded** into EMA history (`loadTails` deleted). At a day change, yesterday's quote samples are purged, and the archive folds REST minutes only. | `index.js`, `candles.js` `purgeSamples`, `_trim` |
| 7 | P1, X2 | §9 gates on closed data. `crossMinGapAtr` is **0.10** (was 0.05). ATR 0 or missing blocks. New gate **slowSlope**: EMA21 now vs `slowSlopeBars` (1) bars ago must agree with the direction. New gate **trend15**: the 15m EMA9/21 + close vs EMA50 rule is a gate (it stays a score part too). Null means WAIT "15M NOT CLOSED". The **fresh** gate is now "cross within the last 3 closed candles" (`maxBarsSinceCross` = 2) instead of "≤ 90 s". EMA9 == EMA21 within 1e-9 × price counts as equal in `crossAt` (X2). `ENGINE_VERSION` is 0.4.0. | `signals.js`, `config/ema-scanner.json` |
| 8 | E2, B1, §30 | `server.js _emaSeries` (used by `/api/chart/candles`) now uses the SMA seed with the same arithmetic as `indicators.ema('sma')`. It returns **unrounded** values. The default window for 3/5/15m is the scanner's 15 calendar days. The board computes EMA sides and "last cross" from **decided (final, frozen) bars only**, and the 9×21 last cross carries the stored `eventId`. A card's time cell links to `chart-any.html?q=SYM&tf=<tf>&at=<cross candle open, epoch s>`, and `chart-any.html` marks that candle. (Note: `?tf=`/`?at=` with the marker was added to chart-any.html at the same time by another work stream, alerts-engine. The scanner page uses it; chart-any.html was not edited in this round.) | `server.js`, `index.js` `sideOf()`, `public/ema-scanner.html` |

**Rate math (step 1).** Dhan's data lane allows one call per 1.1 s for the whole account (`DATA_GAP_MS`, measured 2026-09-25), which is 54.5 calls/min. The universe is about 215 symbols (210 F&O stocks + 5 indices).

- Reading every symbol at every 3-minute close needs 215 / 3 = 71.7 calls/min, so it does not fit even with the lane to ourselves.
- One read returns all of today's minutes, so one read per symbol per pass serves all three timeframes. A full pass is 215 × 1.1 s = 237 s alone on the lane. When other modules queue, the sweep alternates with them, which makes a pass up to about 474 s.
- Each bar is therefore decided at the symbol's first read after the bar closed. That is typically 0-4 min after the close, and up to about 8 min under full contention (Estimated).
- A 3m cross decided 4 min late has `barsSinceCross` 1 (still valid). The §9 window (2 bars) holds unless the lane is contended for more than about 9 min. Beyond that the cross is decided as STALE DATA, flagged late, and nothing is lost.
- Calls per day: at most about 375 × 54.5 ≈ 20,000 when the scanner has the lane alone. Dhan's documented daily data-API allowance is believed to be 100,000 (Unknown — not measured here).
- Warm-up after the vendor switch: about 215 × 4 calls (three 5-day intraday windows + daily) ≈ 860 calls ≈ 16 min, plus about 440 option legs × 1 call ≈ 8 min. **Start the bot by 08:45** so the stocks are warm before 09:15.
- A same-day restart afterwards costs 1 call per symbol (the warm cache).

Step 6 also covers dhan-history's own fallback. When Dhan refuses, `dhan-history` normally answers 1-minute calls from Upstox or 5paisa. The scanner's own instances now set `noUpstoxFallback`, so a refused read is a WAIT ("STALE DATA") and is retried. A refused read never puts a different vendor's minute into the history.

### Tests

| Suite | Before | After | Note |
|---|---|---|---|
| test/ema-scanner-live.test.js | 154 pass | **170 pass** | One pinned label changed: `source === 'dhan 1-min (exact)'` became `'dhan 1-min REST (final)'`. The warm-cache assertion changed from "fewer calls" (the fake answers any range in one call) to "every call after the restart asks for today only". There are **16 new assertions** for fix round 1: every symbol × tf decided up to 15:15; 5m crosses at off-15-minute closes; WAIT "SESSION END"; id format, uniqueness and one event line per id; barsSinceCross; close ≤ calcStartAt ≤ calcEndAt ≤ emittedAt; REST 20 s late → WAIT "CANDLE NOT FINAL" with 0 cards on a non-final close; LATE_TICK logged once and not applied; a second **process** on the same directory refuses to write; restart at 10:46:05 restores the engine state and leaves an identical ledger. |
| test/ema-scanner-signals.test.js | 59 pass | **66 pass** | The model input's EMA21 now rises into the cross, because the new slowSlope gate would otherwise block every fixture. The "stale" test pinned the old 90-second rule and now checks the §9 window: 1 bar later is valid, 3 bars later is STALE DATA. New checks: slope gate, trend15 gate, 15M NOT CLOSED, ATR 0, EMA-equality tolerance. |
| test/ema-scanner-ta-parity.test.js | 8 pass | 8 pass | |
| test/ema-scanner.test.js | 79 pass | 78/79 | The one failure is the containment check. It flags `alerts-engine.js`, a new untracked file from the parallel alerts-engine work stream that mentions `data/ema-scanner`. It is not a scanner change. |
| test/no-repaint.test.js (guard) | 16/22 | **21/22** | F7, F12, X2, X7, X9 now pass. X6 was re-stated to §9 (see the harness note). X10 still fails (IV/OI out of scope). |
| `npm test` | 20 known failures | 22 failures = the same 20 + ema-scanner.test.js (alerts-engine.js containment) + no-repaint.test.js (X10) | 223/245 suites pass. |

### Harness changes (tools/no-repaint-verify.js)

The harness now judges the CURRENT code by measurement, where it used to emit the G1/D2/T1/P1/K1 failures unconditionally.

- **G1**: every symbol × timeframe fully decided in the mount simulation, and 5m cards off the 15-minute grid.
- **D2/T1**: the stored event fields of the simulated ledger.
- **P1**: config + gates.
- **K1**: the WAIT reasons and finality/freeze exist.
- **S1**: after a gap, differences are allowed only on events flagged `late` and on later events of the same symbol+tf, whose cooldown / whipsaw / day cap follow the late decision. Everything else fails.
- **O1**: no cross lost, WAIT "STALE DATA" recorded, and every decision made more than 15 min after its close is flagged late.

Findings measured on data that the **pre-fix code wrote** (the cards ledger up to 2026-10-08, the v1 warm cache, the tail files) are kept and marked `scope: 'historical'`. A re-run cannot change those files, so they no longer decide the verdict of the current code.

X6 was re-stated: "too late" is now §9's 3-candle window, not 90 s. X7 and X9 now describe their passing state truthfully. The chart window mirror (`chartDaysParam`) follows the server. The new evidence is in `docs/199-no-repaint-evidence-fix1.json`. The pre-fix evidence file is kept unchanged.

### Re-run numbers (full run, 1,507 s; the same sections as the pre-fix run)

| Section | Pre-fix | Fix round 1 | Status |
|---|---|---|---|
| 1 Candle engine: aggregate vs independent | 27,000 slots, 0 mismatches | 27,000, 0 | PASS |
| 1 Candle source (warm cache vs Dhan) | 71.98% OHLC / 93.83% vol | The same files, **historical**: 100 of 100 cache files are pre-fix v1 (Upstox) and the new code ignores them. Config is now `dhan`, and v2 caches are written at the next warm-up. | current code: PASS by construction (one vendor, no fallback); to be re-measured on the first live day |
| 1 Tail minutes in EMA history | 11,680 minutes loaded | 11,680 on disk, **loadedIntoEmaHistory: false** | PASS (historical files only) |
| 1 Decision candle ≠ final (C4), cards after 15:15 (C5), holiday cards (C6) | 28 / 156 / 176 | historical (pre-fix ledger). Simulation: cards on a non-final candle **0**; with REST 20 s late **0**; no REST today → **0 cards** (O2) | PASS |
| 2 EMA engine vs textbook | 0%, 0 cross mismatches | 0%, 0 | PASS |
| 2 Chart API (`_emaSeries`) | 366 crosses on another candle (same closes); 39 on the session day | **0 and 0** (11,250 bars, max diff 0%, scanner 409 crosses = chart 409) | PASS |
| 3 Closed candle F1-F6, F12, X4 | F12 FAIL | all PASS | PASS |
| 3 G1 (every 5m close decided) | 740/740 live 5m cards on the 15-minute grid | simulation: **300 of 300** symbol×tf series decided to the 15:15 bar; 355 5m cards, **244 off the 15-minute grid**; 16,800 exact reads, 21,600 decisions, no skip | PASS |
| 4 Replay: batch vs point-in-time | 1,010 = 1,010 | 1,010 = 1,010, 0 changed | PASS |
| 4 Live mount vs production batch replay | 259 missing, 16 extra, 1 changed | **1,059 = 1,059, 0 / 0 / 0** | PASS |
| 4 Live ×3 byte-identical | yes | yes (3.51 MB) | PASS |
| 4 Live ledger vs Dhan replay (R3) | 570 / 531 | unchanged — **historical** (pre-fix ledger) | re-measure on live days |
| 5 Poison / truncation | 57,000, 0 / 0 | 57,000, 0 / 0 | PASS |
| 5 IV / OI / news point-in-time | not inputs | not inputs (X10) | FAIL (out of scope) |
| 6 Restart immediate | +68 cards | **0 missing, 0 extra, 0 changed, 0 duplicates**; board 600 compared, 0 differ | PASS |
| 6 Restart after 89 min | +127 cards | 0 missing, 0 extra, 0 duplicates. 250 bars decided after the restart, **all 250 flagged late with real timestamps**. 208 changed, all explained by those late decisions (unexplained **0**) | PASS (by the rule above) |
| 6 Exact-read outage 11:00-11:30 | 61 crosses lost; 195 retroactive after a restart | 3,000 failed reads → WAIT "STALE DATA" 300, **0 lost**, 86 late decisions. With a restart: 0 lost, 0 duplicates, 57 decided > 15 min after close, **0 not flagged late** | PASS |
| 6 Board repaint (B1) | 1 (SUZLON) | **0** of 300 tracked | PASS |
| 7 Edge cases X1-X9 | X2, X7, X9 FAIL | all PASS | PASS |
| 7 X10 missing IV/OI | FAIL | FAIL | out of scope |
| §32 timing | no timestamps; 8,282 synthetic "5 s ago" | 1,059 of 1,059 with close ≤ calcStartAt ≤ calcEndAt ≤ emittedAt; emitted 5 s after close in the punctual simulation | PASS |
| §33 ids | key without direction, not stored | 1,059 of 1,059 with id, matching fields, unique; barsSinceCross on all | PASS |
| §9 gates (P1) | 0.05 ATR, no slope, 15m score only | 0.10 ATR, slowSlope, trend15 gate, 3-candle window | PASS |

### New verdict

**PHASE 2 — FAIL**, now for a narrow reason. The current code fails exactly one check, **X10** (IV and OI are still not inputs of the signal). The **6 NOT-TESTABLE** items also remain, and §44 counts each of them as a blocker:

1. exchange-timestamp ticks
2. WebSocket reconnect
3. Dhan's real REST latency and revision rate
4. click-to-chart in a browser
5. IV/OI/news point-in-time
6. live = replay on live days of the new code

The 8 failures listed as historical (C1, C2, C4, C5, C6, R3, D1, G1-ledger) are the pre-fix ledger and caches. They stay in the evidence, and the first live days of the new code must re-measure C1, C4 and R3.

### What remains (fix round 2)

1. **X10** — point-in-time IV and OI(Δ15m) as signal inputs, with WAIT "IV DATA MISSING" / "OI DATA MISSING". Or the owner renames the scanner "EMA 9/21" and drops "IV + OI" from §15-16.
2. **Live re-measurement** after the restart:
   - the C1 vendor parity on v2 caches;
   - the C4 decision close vs the final Dhan close;
   - R3 live vs replay;
   - the LATE_TICK rate (how often Dhan revises a served minute);
   - the real decision lag per bar (`decisionLagSec`, `barsSinceCross`).
3. **§3 exchange-time ticks**: quotes are display-only now, but they are still stamped with the PC clock. Recording the Dhan WebSocket ticks would make §3/§37 testable.
4. **Click-to-chart** in a headless browser (the link carries `tf` + `at`, and chart-any.html marks the candle).
5. Option-premium chart crosses (`optionChart`, display only) still use their near-cross budget (`exactReadsPerBar` 10). They are not stock signals, but they are not under this protocol yet.

### For the owner

- **Restart by about 08:45.** The vendor switch invalidates every warm-cache file (they held Upstox minutes). The first warm-up reads about 860 Dhan calls for the stocks (about 16 min) and about 440 for the option legs (about 8 min).
- **Expect "late" cards.** One read per symbol per pass (rate math above) means a 3-minute cross can be decided 1-2 bars after its close. It is then still valid under §9, and the page marks it "late". Beyond 2 bars it is STALE DATA and BLOCKED.
- **A decision for you:** whether that latency is acceptable, or whether the Dhan WebSocket bar stream should become the source in round 2.

---

## Fix round 2 (2026-10-09) — X10: IV and OI as point-in-time inputs

**Verdict: PHASE 2 — FAIL.** The current code fails **0** checks (guard 22/22; full harness: 0 current-code failures). The verdict is still FAIL because **5 requirements cannot be tested offline**, and §44 counts each one as a blocker (section 9 below). The 8 historical failures (C1, C2, C4, C5, C6, R3, D1, G1-ledger) are files the pre-fix code wrote. A re-run cannot change them.

Nothing was committed. The running bot still has the old code until the owner restarts it.

### What the scanner now reads (Verified by reading the code)

| Input | Source (already collected by the bot — no new broker endpoint) | Timestamp used |
|---|---|---|
| **OI** | The Dhan quote, field `oi`, of **one CE and one PE per symbol**. Both use the current expiry and the listed strike nearest the **previous session's close**, and they are fixed for the day. The two contracts are added to the leg quote the scanner already makes (`optionChart.quoteSec` 20 s; every 2 s while the WebSocket feed is live). | The time the quote answer arrived, filed under the **end of its minute** (the last answer of a minute wins). |
| **IV** | ATM IV = the mean of ATM call and put IV from the vendor chain. **Stocks:** the bot's 210-stock chain sweep (`stock-options.js`, read from memory). **Indices:** the connector's NIFTY / BANKNIFTY / SENSEX chain cache. FINNIFTY and MIDCPNIFTY have no chain → always IV DATA MISSING. | **Stocks:** the sweep stamp + `knownLagSec` (60 s), or the scanner's first sight if that is later. **Indices:** the moment the chain arrived. |
| Futures OI | Not collected anywhere in the bot → not used. | — |

Why the OI does **not** come from the chain sweep. Since the Dhan chain lane (2026-09-28), the sweep reads each stock only every **~42 min** (Measured on 2026-10-05: p50 42.1 min, p90 44.6 min). A 15-minute change cannot be formed from that.

Why the OI contract is **fixed for the day** rather than the moving ATM. The option-chart legs re-pick their strike when the stock moves. An OI series that followed them would depend on *when* the re-pick happened. A restart re-picks at a different moment, so the restart test failed until the contract was fixed (F7: 3 cards changed). The cost of fixing it: on a big-move day the contract drifts away from the money. The card names the strike, so the owner can see this.

### The point-in-time rule (one rule for live, restart, last-session replay and every test)

A decision on a bar uses only observations **known at or before the bar's close** (T = barEnd). This holds however late the decision itself is computed: a bar decided 4 minutes late uses exactly the same inputs as one decided on time. Nothing is interpolated, and a gap is never filled from a later value.

- **OI Δ15m** (per side): `now` = the newest minute ≤ T, at most `maxAgeSec` (120 s) old. `prev` = the **same contract**'s newest minute ≤ T − 15 min, at most 120 s before that time, on the same day.
  `tilt = (ΔCE − ΔPE) / (CE + PE OI now) × 100`.
- **IV:** `now` must be known by T and at most `maxAgeMin` (45) old. The card also stores:
  - IV 30 min ago and IV at the session open;
  - the 7-session mean of closing IV;
  - the **percentile** against closing IVs of sessions strictly before the decision day.
- **Missing or too old** → WAIT **"OI DATA MISSING"** / **"IV DATA MISSING"**: gate pass = null, blocks, the reason is on the card. The scanner never guesses a value.
- **Stored on every card:**
  - `ivoi`: the whole snapshot, with `asOf` = the close and every value with its time;
  - `ivAt`, `ivKnownAt`, `oiAt`, `oiPrevAt`.

  Replay can therefore verify each one.
- **Persisted** (writes only by the ledger-lock holder) to `data/ema-scanner/iv-history/`:
  - `iv-<day>.jsonl`
  - `oi-<day>.jsonl`
  - `close-<day>.json` (the percentile cache)

  A restart reloads today's files. The last-session replay reads that day's files.

### Gates and defaults — chosen by the scanner author; THE OWNER MAY TUNE (config `ivoi`)

The owner's spec gives no IV/OI thresholds. These defaults are conservative: each one blocks only a measured tail.

| Gate | Rule | Default | Why this number (Measured) |
|---|---|---|---|
| `oi` | An UP cross (CE) is blocked when call OI built faster than put OI (call writing against the move): tilt > +X%. DOWN (PE) is the mirror: tilt < −X%. | X = **4** | ATM strike, 26,168 sweep pairs of ~14 min, 2026-09-17..25: tilt p05 −3.90%, p95 +4.04% → blocks about the 5% most contradicting windows per side. |
| `iv` (IV EXTREME) | Blocks on any of: ATM IV ≥ `absMax`; IV rose ≥ `spikeMaxPts` points in 30 min; IV percentile ≥ `percentileMax`. | 80 / 10 / 95 | 0.62% of 44,852 sweep IVs (2026-09-17..10-08) are ≥ 80. 1.45% of 30-min pairs rose ≥ 10 points. |
| percentile | Needs `percentileMinDays` (20) sessions in iv-history. Until then it is null; it is stated on the card and **does not block**. | 20 | The store starts empty on the first day the new code runs. |
| `oi.windowMin` / `oi.maxAgeSec` / `iv.maxAgeMin` | — | 15 / 120 / 45 | 45 min because of the 42-min sweep cadence. With 20 min, about 2 of every 3 stock crosses would WAIT. |

`ivoi.enabled: false` restores the round-1 behaviour (both gates n/a). The score weights are unchanged: IV and OI are gates, not score points. `ENGINE_VERSION` 0.5.0.

### Files

| File | Change |
|---|---|
| `ema-scanner/ivoi.js` (new) | Pure `snapshot(src, T)` and `judge()`. `IvOiStore`: observe, minute-bucket, persist, reload, prior-day closes. |
| `ema-scanner/signals.js` | Gates `oi` and `iv`. WAIT reasons OI DATA MISSING / IV DATA MISSING. Card fields `ivoi`, `ivAt`, `ivKnownAt`, `oiAt`, `oiPrevAt`. |
| `ema-scanner/index.js` | The store. `oiLegsOf()` (the fixed OI contracts). Those contracts are quoted in the existing leg call. Host IV is read every tick. Restart backfill comes from the host's day series (`backfilled: true`). `decideSymbol` and the last-session replay pass the snapshot **as of barEnd**. `status.ivoi`. |
| `ema-scanner/config.js`, `config/ema-scanner.json` | The `ivoi` section and its schema. Validation: `maxAgeSec ≥ max(60, quoteSec)`. |
| `server.js` (mount block only) | New deps `optionSnap(sym)`: stock → sweep record, index → connector chain cache. `optionSeries(sym)`: today's sweep reads for a restart. Memory reads only. `node --check` passes. The extracted lambdas were run on fake stores (stock, index, missing). The scanner mounts with fake deps and reports `status.ivoi`. |
| `tools/no-repaint-verify.js` | X10 is now behavioural (it used to grep for a gate name). Poison/truncation, batch-vs-event and every mount simulation now carry IV/OI. The S1 rule also explains an OI window that reaches into the downtime. |
| tests | `ema-scanner-signals` 66 → **89** (23 new IV/OI checks). `ema-scanner-live` 170 → **175**. `no-repaint` 21/22 → **22/22**. `ema-scanner` 79/79. `ta-parity` 8/8. |

### The §45 report (fix round 2, full run 1,632 s; evidence `docs/199-no-repaint-evidence-fix2.json`)

**1 Candle validation — PASS for the current code.**
- Aggregate vs an independent build: 27,000 slots, 0 mismatches.
- Simulation:
  - 0 cards decided on a non-final candle;
  - REST 20 s late → 0 changed;
  - no REST minutes for today → 0 cards.
- C1, C2, C4, C5 and C6 are historical (the pre-fix ledger and caches). C1, C4 and R3 must be re-measured on the first live days.

**2 EMA validation — PASS.**
- Scanner vs textbook: 0% difference, 0 crosses on a different candle.
- Chart API vs scanner: 11,250 bars, max diff 0%, crosses 409 = 409.

**3 Closed-candle test — PASS.**
- F1-F6, F12 and X4 pass. The fixture mounts now also carry IV/OI.
- G1: 300 of 300 symbol×tf series decided up to 15:15. 355 5m cards, 244 of them off the 15-minute grid.

**4 Replay test — PASS** (offline).

| Check | Result |
|---|---|
| Batch vs point-in-time | 1,010 = 1,010, 0 changed. 926 events had both IV and OI; the event path received only the observations that existed at T. |
| Determinism | 3× identical (pure). Mount ledgers 3× byte-identical (4.68 MB). |
| Live mount vs production last-session replay | 1,059 = 1,059, 0 changed. IV/OI in the comparison; the replay reads the persisted `iv-history`. |

The IV in the 2026-10-05 mount is **REAL**: 881 archived sweep records of 100 symbols. The OI is a **model**, because no OI history is recorded anywhere.

**5 Look-ahead test — PASS.**
- 57,000 poison + truncation evaluations, 0 signal-level changes. 53,880 of them carried both IV and OI. After T, the poison multiplied future IV by 3 (plus 40) and future OI by 50, and added two phantoms:
  - an IV stamped before T but known after it;
  - an OI one millisecond after T.
- X10, all seven parts pass:

  | Part | Result |
  |---|---|
  | (a) | 375 minutes poisoned or cut after T → 0 snapshots changed. |
  | (b) | OI outage 11:00-11:20 → 34 OI DATA MISSING, exactly where the window needed the gap (0 wrong). 0 interpolated values. |
  | (c) | Every card of the fixture mount has its inputs as of its close. |
  | (d) | Mount poisoned after 11:00 → 6 of 6 earlier cards identical; the poison shows on 3 later cards. |
  | (e) | Mount cut after 11:00 → identical up to 11:00; later cards WAIT. |
  | (f) | No IV, no OI, or no host → every card WAITs with the reason. |
  | (g) | News changes no decision (it is beside the card only). |

- On the 100-symbol mount, all 1,059 cards have `asOf` = the close and every stored input time ≤ the close (OI prev ≤ close − 15 min):

  | Count | Cards |
  |---|---|
  | IV present | 998 |
  | OI present | 996 |
  | WAIT IV | 61 |
  | WAIT OI | 63 |
  | Blocked by the OI rule | 52 |
  | Blocked by the IV rule | 9 |

**6 Restart test — PASS.**

| Scenario | Result |
|---|---|
| Fixture F7 | Identical, including the IV/OI values and their times. Requires the fixed contract and minute filing. |
| Immediate restart | 1,059 = 1,059, 0 changed, 0 duplicates. |
| Restart after 89 min | 0 missing, 0 extra, 0 duplicates. 288 changed, all explained, 0 unexplained. Two causes: 351 decisions are late (flagged), and 101 bars whose 15-min OI window reaches into the downtime correctly WAIT "OI DATA MISSING" (the stopped process could not quote). |
| Board | 0 of 600 differ. |
| Read outage | 0 lost. With a restart, 0 not flagged late. |

**7 Edge cases — PASS** for X1-X10. Missing IV, missing OI and stale option data (too old → WAIT) now pass. Duplicate ticks and WebSocket reconnect: see 9.

**8 FINAL STATUS — PHASE 2 — FAIL.**
- 0 current-code failures.
- 8 historical failures (data written by the pre-fix code).
- 5 requirements NOT TESTABLE. Under §44 each one is a blocker, so the verdict cannot be PASS.

**9 Blockers (NOT TESTABLE offline)**

1. **§3 exchange-timestamp ticks.** No raw tick stream is recorded. Quotes are display-only, and they are still stamped with the PC clock.
2. **§37 WebSocket reconnect.** It is not recorded.
3. **§2/§4 Dhan's real "final" moment, REST latency and revision rate.** Only the first live days' LATE_TICK log can show them.
4. **§30 click-to-chart in a browser.** It has not been run headless.
5. **§21 live = replay on live days.** It needs days recorded by the fixed code.

New risks from round 2 that only live days can measure (Estimated, not failures):
- **The 60-s IV `knownLagSec` assumption.** `status.ivoi.lagExceeded` counts the records the scanner saw later than 60 s after their stamp.
- **OI fresher than a minute.** Exchange OI updates every few minutes, so a 15-minute change may often be 0.
- **No real OI history.** Every OI number in the simulations is a model.

**10 Next step — fix first, no profitability testing.**
1. Restart the bot before 08:45 (the vendor switch and warm cache from round 1 still apply).
2. Run 3-5 live sessions, then re-measure:
   - C1, C4 and R3 (live = replay with the persisted iv-history);
   - the LATE_TICK rate;
   - `lagExceeded`;
   - how often each WAIT reason appears.
3. Record the Dhan WebSocket ticks so §3 and §37 become testable.
4. Run the click-to-chart check headless.

Only a run with **0 failures and 0 NOT TESTABLE** may be called **PHASE 2 — PASS**.

**For the owner, in one line each:**
- IV and OI now decide.
- A missing value says WAIT, never guesses.
- The first ~15 minutes after the open and after a restart are WAIT "OI DATA MISSING" by design.
- FINNIFTY and MIDCPNIFTY always WAIT for IV, because the bot reads no chain for them.
- The IV percentile switches on after 20 recorded sessions.

```
node tools/no-repaint-verify.js --out docs/199-no-repaint-evidence-fix2.json   # full, ≈ 27 min
node test/no-repaint.test.js                                                   # guard, 22/22, ≈ 30 s
```
