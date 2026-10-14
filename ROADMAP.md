# ROADMAP — next 7 days (Thu 2026-10-15 → Wed 2026-10-21)

Written by the S1 nightly plan job, Wed 2026-10-14 ~22:40 IST (replaces the 10-13 roadmap). Task IDs are rows in TASKS.md.
Goal every task serves: catch 2X/5X option moves early and honestly, with measured accuracy (PF after costs, n,
vs random), plus reliability, safety and clear UI.

Rules applied: 15–16 Oct, Mon 19 Oct and Wed 21 Oct are trading days; **Tue 20 Oct is a holiday (Dussehra)**; Sat/Sun closed.
09:15–15:30 = S1 monitoring / WAITING-MARKET / read-only GETs only (no restart unless P0, no risky refactor);
S2 builds UI but does not break live pages; S3 is backtest-only and fetches Dhan 16:00–08:00 only.
Dhan budget (owner 10-13): total ≤ 90,000/day = bot 50,000 · S1 tools 20,000 · S3 20,000.
Fixed slots: 08:30 pre-market · **10:20 live check (T127, every market day)** · 15:35 reconcile (automatic) · 15:45 opening-drive + IV task ·
**16:00 PERF-DEBT batch + census/scorecard** · 16:30 + 21:00 DAILY-REPORT · 22:30 nightly plan · **Sunday 11:03 weekly research**.

## What moved on Wed 14-10 (Measured)

| Area | Result |
|---|---|
| PC sleep | the PC **slept 09:56 → 13:06** in market hours (Windows Kernel-Power 42) — bot, alerts, ticks and every loop off for 3 h; the 10:20 live check never ran (A22 open) |
| Tick archive (T225, P0) | nothing archived 09:55 → 15:42 (Windows reused the old bot's pid → the 13:06 boot thought the lock was held); fixed + **live since 15:42** (writer:true, 0 drops, 3.1 M rows) |
| Live check 13:12 / 13:18 (T127) | outages 0, chain p90 ≤ 12.8 s PASS; filings p95 441 ms then one 3,013 ms (T168 not closed); 5 ema-cross alerts via REST right after the wake (T226); 202s = first read of a cold snapshot (T227 fix committed, not live) |
| New live features (15:42 restart) | Watchlist F&O LIVE (213 rows + WebSocket deltas) and the subscription manager in **DRY-RUN**; S2 page T229 + Data Panel card T231 |
| 15:45 task (T137) | killed by Ctrl+C / console close at 191 of 213 (who: Unknown); IV + B3 forward finished by hand; bat now runs the IV line first. B3 forward 7 of 30 sessions — gate not reached |
| T199 official scorecard | 10-13 plan built (1,612 contracts, 0 calls); fetch not started — order + cap decided tonight (own → mirror → census, ≤ 1,000/day) |
| S3 | **T162 data complete** (4,718 index-option files) + T221; T190 ORB+EMA **CLOSED, NO EDGE** (stocks PF 0.71–0.73, index options 0.67–0.75); T213 E2 expiry 5X NO EDGE (PF 0.60 / 0.73); squeeze / H2 options 0.66 / 0.65 NO EDGE |
| Dhan calls | 27,417 total (bot 25,567 with 3 h asleep, S3 1,633, tools 217), refused 0 |
| Missed | no DAILY-REPORT for 10-14 (T235); bhav files stop at 10-12 — no job runs bhav-daily (T237) |

## Day plan

| Day | S1 (backend) | S2 (UI) | S3 (backtest) |
|---|---|---|---|
| **Thu 15-10** (market, SENSEX expiry) | before 08:30: **T235** 10-14 recap · **T237** bhav catch-up (0 Dhan) · T199 fetch 10-13 (07:00–08:45 window, own legs first) · 08:30 **T234** (what waits on a restart + /plan state flag) · **10:20 T127** (+ T226 ws latency, T168 filings, T227 first read if restarted, T170 close codes) · after 15:30: **T238** dry-run report → APPROVALS · **T236** after-close ltp · T168 refresh-start fix · T137 close after the 15:45 log · 16:00 T133 + T46 · T199 10-14 | after 09:20: **T239** market sweep + **T230** F&O LIVE deltas · after: T240 · REVIEW closes · S2 part of DAILY-REPORT by 16:20 / 20:50 | **T241** option-set audit (0 Dhan) · T163 close-out vs the T190 report · 16:00+ fetches only if a study needs them |
| **Fri 16-10** (market) | 10:20 T127 (last of the week → DONE) · **T150 H1–H3 forward scoring starts** · after close: T134 alert latency basis (unblocks S2 T147 B) · evening **T42** Phase 8 learning report (proposals → APPROVALS only) · T170 step 2 decision (docs/250) from 3 days of close codes | T149 (after T137) · REVIEW closes | T191/T192 close-out · per STRATEGY-S3 queue |
| **Sat 17-10** | T136 retire /api/options/analytics (410 + 4 suites) · T159 L1 scanner REST sweep · T22 quote shim · T21 results backfill (capped) · T63 GIFT Nifty (free no-login source, else close as ના) | T148 (after T136) · weekly phone/visual spot-check | per STRATEGY-S3 queue |
| **Sun 18-10** | **11:03 weekly research**: T135 follow-up = 5-session official scorecard + census (10-09, 10-12…10-16) vs random; T154 weekly H1–H4 summary · T138 PERF batch 4 · weekly AI-price re-check | buffer | buffer |
| **Mon 19-10** (market) | 08:30 pre-market · 10:20 live-check · 16:00 census/scorecard + PERF batch · evening: note Tue 20 holiday | REVIEW closes | night fetch (16:00–08:00) if needed |
| **Tue 20-10** | **holiday** — no market jobs; move-watch skips it (T19 live) | — | backtests only |
| **Wed 21-10** (market) | 10:20 live-check · T42 follow-up answers | — | — |

Ready now (deps met): S1 **T235, T237, T234** (morning, market-safe), T199 fetch (window) · S2 **T239, T230** (after 09:20), T240 · S3 **T241**, T163 close-out.

## Waits on the owner

| Item | What is needed | Safe default meanwhile |
|---|---|---|
| **A22** PC sleep | stop sleep on plugged-in power (you, or allow S1 `powercfg`, or a keep-awake feature) | nothing changed — **any market day can lose hours again**; each sleep is reported |
| **A20** restart | restart the bot before 09:15, or allow S1 runs to restart after close | T227 + T233 wait; the 10-15 dry-run report is flagged (T234) |
| Subscriptions | after 15:30 Thu: turn the subscription manager LIVE? (T238 writes the APPROVALS row) | stays DRY-RUN |
| A21 (S3) | define E4, or allow E5 now | E5 not run (T220, T222 wait) |
| A4 / A6 / A5 / A7 | which remote; repo private; `.env.example` values; new AmiBroker key | no push (T16 BLOCKED) |
| A2, A13, A14, A15, A18, A19 | Codex at 11:47; heavyWriting strength; milestone INFO_ONLY; 1–3 day simulator; paid 2014–17 data; A19 overtaken | each stays at its safe default |

## Top 5 risks

| # | Risk | Evidence (grade) | Mitigation |
|---|---|---|---|
| 1 | The PC sleeps in market hours and everything stops | 10-14 09:56 → 13:06 asleep, 3 h of alerts / ticks / loops lost (Verified, Windows System log) | A22 (owner); every loop reads Kernel-Power events |
| 2 | The main goal fails on stocks: alerts lose money and miss stock 2X moves | official bars PF 0.54 after costs; STOCK early recall 5.4 % < random ~14 % (Measured 10-09 + 10-12) | T199, T42, T150 forward test, T38 automatic INFO_ONLY |
| 3 | Live bars are not exchange-true | Phase 2 WS 1-min OHLC 31 % vs official (Measured 10-13) | official bars decide every measurement (T199); T128 rest |
| 4 | Fixes sit unused because no one restarts the bot | T227 + T233 committed after the 15:42 boot (Verified) | A20, T234 |
| 5 | Every BUY idea tested so far has no edge | Phase 4 0 pass, PLAN-B 0/14, S3 ORB / squeeze / H2 / E1 / E2 NO EDGE (Measured, 12 years) | keep all INFO_ONLY; only forward tests (T150) and pre-registered studies — no re-tuning |

> Nightly plan 2026-10-14 22:4x: +6 S1 rows (T233 REVIEW = the 20:05 commit that had no row, T234 P1, T235 P2, T236 P2, T237 P1,
> T238 P2), +2 S2 rows (T239 P2, T240 P3), +1 S3 row (T241 P2). T199 fetch order/cap decided (own → mirror → census, ≤ 1,000/day).
> IDEAS empty (nothing to triage). No owner answer since 10-13.
