# ROADMAP — next 7 days (Wed 2026-10-14 → Tue 2026-10-20)

Written by the S1 nightly plan job, Tue 2026-10-13 ~22:40 IST (replaces the 10-12 roadmap). Task IDs are rows in TASKS.md.
Goal every task serves: catch 2X/5X option moves early and honestly, with measured accuracy (PF after costs, n,
vs random), plus reliability, safety and clear UI.

Rules applied: 14–16 Oct and Mon 19 Oct are trading days; **Tue 20 Oct is a holiday (Dussehra)**; Sat/Sun closed.
09:15–15:30 = S1 monitoring / WAITING-MARKET / read-only GETs only (no restart unless P0, no risky refactor);
S2 builds UI but does not break live pages; S3 is backtest-only and fetches Dhan 16:00–08:00 only.
Dhan budget (owner 10-13 18:0x): total ≤ 90,000/day = bot 50,000 · S1 tools 20,000 · S3 20,000.
Fixed slots: **10:20 live check (T127, every market day)** · 15:35 reconcile (automatic) · **16:00 PERF-DEBT batch + census/scorecard** ·
16:30 + 21:00 DAILY-REPORT · 22:30 nightly plan · **Sunday 11:03 weekly research**.

## What moved on Tue 13-10 (Measured)

| Area | Result |
|---|---|
| Feed (T68/T127) | 0 outages all session (10-12: 96); chain age p90 ≤ 15 s; ticks 465 MB, 0 drops → PASS |
| Alert latency (T83/T170) | ema-cross p90 ~2 s, but **26 alerts > 30 s** from two WebSocket-close episodes (10:33, 13:53–14:01); close codes now logged (live 17:05) |
| Paper risk limits (T130, A17) | enforced from 09:15: 2 trades, 2 losses → no more entries; realised −₹1,096 (n 2 — no conclusion) |
| Phase 2 on WS-trade bars (T128) | **FAIL** — WS 1-min OHLC 31 % vs official; builder faithful; reconcile CLOSE differs 4.1 %; ema-cross repaint 0 of 478 |
| Backtests | PLAN-B index 0/14 pass (T20); S3 ORB+EMA NO EDGE (PF 0.97), squeeze PF 1.03 / OOS 0.96 NO EDGE, index H2 PF 1.04 NO EDGE |
| Price basis (T197, S3 T195) | Dhan stock 1-min is back-adjusted for LATER splits only → 3 S1 readers fixed; no verdict changed |
| Restarts | owner session 17:05 + 18:17; 63 commits (all sessions) since the 18:17 boot — **the S1 server fixes among them are NOT live** (T200, A20) |
| Dhan calls | 48,632 (bot only) — inside the new 50,000 bot share, above the 35,000 target (T159) |

## Day plan

| Day | S1 (backend) | S2 (UI) | S3 (backtest) |
|---|---|---|---|
| **Wed 14-10** (market) | 07:30 note · 08:15 token · 08:30 pre-market + **T200** list (restart needs owner) · **10:20 T127** (+ T170 close codes, T168 filings p95 < 2 s) · market: T201 test flake (test-only) · after 15:30: **T199** official scorecard/census 10-13 + 10-14 · **T137** FINNIFTY/MIDCPNIFTY IV (characterization first) · **T134** alert latency basis · 16:00 T133 + T46 · T177 rest | morning (market-safe): **T202** fo-analyst guard (P1, 10 min) · **T204** market-hours sweep · after restart: **T203** live check | 08:00 chain stops · 08:18 **T190** final run (`final.js --deadline 09:00`) · 16:18 fetch resumes (504 halves) · **T205** stock H2 study (spec frozen first) |
| **Thu 15-10** (market) | 10:20 T127 · after close: T199 for 10-15 · T134 finish · **T159 L1** scanner REST sweep (bot target < 35,000) · T128 missed-alert direction · T138 PERF batch 4 | T147 part B (after T134) · T149 (after T137) · REVIEW closes | T163 full report once T162 is done · T191/T192 options part via final.js |
| **Fri 16-10** (market) | 10:20 T127 (last of the week → T127 DONE) · **T150 H1–H3 forward scoring starts** · evening **T42** Phase 8 learning report (proposals → APPROVALS only) · T170 step 2 decision (bridge ≤ 10 s hole, docs/250) from 3 days of close codes | buffer: REVIEW rows, ui tests | T190 CLOSE + T205 report |
| **Sat 17-10** | T136 retire /api/options/analytics · T22 quote shim · T21 results backfill (capped) · T63 GIFT Nifty (free no-login source, else close as ના) | T148 (after T136) · phone/visual spot-check of the week's cards | per STRATEGY-S3 queue |
| **Sun 18-10** | **11:03 weekly research**: T135 follow-up = 5-session official scorecard + census (10-09, 10-12…10-16) vs random; T154 weekly H1–H4 summary · next PERF tier · weekly AI-price re-check · re-create session crons | buffer | buffer |
| **Mon 19-10** (market) | 08:15 token · 10:20 T127-style check · 16:00 census/scorecard + PERF batch · evening: note Tue 20 holiday in the plan | REVIEW closes | night fetch (16:00–08:00) |
| **Tue 20-10** | **holiday** — no market jobs; T19 move-watch already skips it (live after restart) | — | backtests only |

## Waits on the owner

| Item | What is needed | Safe default meanwhile |
|---|---|---|
| **A20 / T200** | restart the bot before 09:15 Wed (or allow S1 runs to restart after close) | bot keeps the 18:17 code; the evening fixes wait |
| A19 | **overtaken** by the 18:0x budget decision (bot 50,000 share) — owner may close it | T159 continues as normal work toward < 35,000 |
| A4 / A6 / A5 / A7 | which remote; repo private; `.env.example` values; new AmiBroker key | no push (T16 BLOCKED) |
| A2, A13, A14, A15, A18 | Codex at 11:47; heavyWriting strength; milestone INFO_ONLY; 1–3 day simulator; paid 2014–17 data | each stays at its safe default |

## Top 5 risks

| # | Risk | Evidence (grade) | Mitigation |
|---|---|---|---|
| 1 | The main goal fails on stocks: alerts lose money and do not catch stock 2X moves early | official bars: PF 0.54 after costs; STOCK early recall 5.4 % < random ~14 % (Measured, 10-09 + 10-12) | T199, T42, T150 forward test, T38 automatic INFO_ONLY |
| 2 | Live bars are not exchange-true, so live signals can differ from what we measured | Phase 2 WS 1-min OHLC 31 % (Measured 10-13); NSE packets outside the official range at minute edges (cause class known, side Unknown) | official bars decide every measurement (T199); T128 rest |
| 3 | Short WebSocket closes make stock alerts minutes late | 26 alerts > 30 s, max 511 s (Measured 10-13); cause of the closes Unknown until close codes are read | T127 reads lastClose 10-14…10-16 → T170 step 2 |
| 4 | Fixes sit unused because no one restarts the bot | S1 server fixes committed after the 18:17 boot not live; scheduled runs may not start a server (Verified) | T200 + A20 |
| 5 | Every BUY idea tested so far has no edge | Phase 4 0 pass, PLAN-B 0/14, S3 ORB / squeeze / H2 NO EDGE (Measured) | keep all INFO_ONLY; only forward tests (T150) and pre-registered studies (T205) — no re-tuning |

> Nightly plan 2026-10-13 22:4x: +3 S1 rows (T199 P1, T200 P1 WAITING-OWNER, T201 P3), +3 S2 rows (T202 P1, T203, T204),
> +1 S3 row (T205). T159 WAITING-OWNER → TODO (A19 overtaken). IDEAS empty (nothing to triage). Ready now (deps met,
> market-safe Wed morning): S1 T201 · S2 T202, T204 · S3 T190, T205.
