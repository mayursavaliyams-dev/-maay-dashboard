# ROADMAP — next 7 days (Tue 2026-10-13 → Mon 2026-10-19)

Written by the S1 nightly plan job, Mon 2026-10-12 ~23:55 IST (replaces the 10-11 roadmap). Task IDs are rows in TASKS.md.
Goal every task serves: catch 2X/5X option moves early and honestly, with measured accuracy (PF after costs, n,
vs random), plus reliability, safety and clear UI.

Rules applied: 13–16 Oct and Mon 19 Oct are trading days; Tue 20 Oct is a holiday (config/market-holidays.json).
09:15–15:30 = S1 monitoring / WAITING-MARKET / read-only GETs only (no restart unless P0, no risky refactor);
S2 builds UI but does not break live pages. Fixed slots: **10:20 live check (T127, every market day)** ·
15:35 reconcile (automatic) · **16:00 PERF-DEBT batch + census/scorecard** · 16:30 + 21:00 DAILY-REPORT ·
22:30 nightly plan · **Sunday 11:03 weekly research**. One S1 restart per evening after the batch lands.
PROPOSED T130 starts only after owner "હા" on A17 (default ના). Still open from before: A2, A4–A7, A13–A15.

## Where we stand (Measured, 10-09 + 10-12)

| What | Number |
|---|---|
| P1/P2 trade alerts, PF after costs | 0.53 (n 1,698 trades, −₹21.7 L) · random 0.36–0.40 → beats luck, still loses |
| 2X moves caught early | all 28.7 % (random ~12.3 %) · INDEX 71 % from 2 squeeze alerts · **STOCK 5.0 % < random 13.8 %, delivered 0** |
| Phase 4 BUY families | 0 pass (best PF 0.81) → Phase 5 WAIT, all INFO_ONLY |
| Phase 2 (sampled bars) | FAIL — first WS-trade verify on 10-13 (T128) |
| npm test / perf-debt | 333/333 at 23:4x · 61 / 94 / 304 (hard limits 10 / 13 / 112) |

## Day plan

| Day | S1 (backend) | S2 (UI) |
|---|---|---|
| **Tue 13-10** (market) | 07:30 note · 08:15 token (expires 07:27, bot mints at ≤ 3 h) · 08:30 pre-market · market: monitoring + **10:20 T127** (first live T68/T83/T85 numbers) · 15:35 reconcile · after 15:30: **T129** risk-module mount · **16:00 T133** index extend → census + scorecard, **T46** PERF batch 3 (+ regenerate PERF-DEBT.md) · after 15:45 **T128** WS-bar Phase 2 verify · evening T131 bhav catch-up · one restart | market-safe: **T139** feed card, **T140** tick card, **T141** SAMPLED chips · evening **T142** SENSEX states, **T143** cached-route age |
| **Wed 14-10** (market) | 10:20 T127 day 2 · after close: **T132** scorecard/census on official bars (needs T128) · 16:00 census/scorecard + T138 PERF batch 4 · evening **T134** alert latency, **T137** FINNIFTY/MIDCPNIFTY IV · T48 close | **T144** risk panel live (after T129) · **T145** Phase 2 panel (after T128) · **T146** levels as-of (after T131) |
| **Thu 15-10** (market) | 10:20 T127 · 16:00 census/scorecard + next PERF batch · evening **T136** retire /api/options/analytics, **T41** Reddit (RSS or N/A), T17 smart-money look-ahead | **T147** scorecard latency/bars (after T132+T134) · **T148** smoke-routes · **T149** index IV |
| **Fri 16-10** (market) | 10:20 T127 · 16:00 census/scorecard + PERF batch · evening **T42** Phase 8 learning report (≥ 200 outcomes, proposals → APPROVALS only) · T18 stock-hl open range | buffer: close REVIEW rows, ui tests, T53 a11y leftovers |
| **Sat 17-10** | T19 holidays in move-watch · T22 quote shim · T20 PLAN-B A index re-cut · T21 results backfill (capped) · T63 GIFT Nifty (only a free no-login source, else close) | phone/visual spot-check of the week's new cards (1366/390) |
| **Sun 18-10** | **11:03 weekly research**: T135 stock 2X miss study (6 sessions: 10-09, 10-12…10-16, pre-registered, holdout after 10-16) · 5-session scorecard + census on official bars (T132) vs random · decide next PERF tier · weekly AI-price re-check · 20:57 re-create session crons (7-day expiry) | buffer |
| **Mon 19-10** (market) | 08:15 token · 08:30 pre-market · 10:20 T127 · 16:00 census/scorecard + PERF batch · evening: act on T135 result (APPROVALS rows only) · note Tue 20 holiday in the evening plan | whatever T132/T135 adds; else REVIEW closes |

## Top 5 risks

| # | Risk | Evidence (grade) | Mitigation |
|---|---|---|---|
| 1 | The main goal fails on stocks: alerts lose money and do not catch stock 2X moves early | PF 0.53 after costs (n 1,698, −₹21.7 L); stock early 5.0 % < random 13.8 %; delivered rules caught 0 stock moves early; milestone PF 0.77 still losing (Measured, 2 sessions) | T135, T132, T42, T38 (automatic INFO_ONLY), A14 open |
| 2 | Our accuracy numbers themselves may be wrong because they are measured on sampled bars | /api/alerts-engine/scorecard bars:"sampled"; Phase 2 10-12: sampled index-option OHLC 0–0.6 % match, ema-cross 25/124 changed (Measured) | T128, T132, T141 |
| 3 | Six new live pieces meet their first market day untested (T68 feed, T83/T84 WS candles, T85 ticks, T86–T88 SENSEX Dhan chain) | 10-12: 96 feed outages, gap median 253 s; ema-cross live latency n 0; tick archive only after-hours rows; SENSEX gamma-blast 503 by design after hours (Measured / Unknown in market) | T127 (10:20 daily), T128, T139, T140, T142 |
| 4 | Paper results ignore the account risk rules | GET /api/risk-module/status 404; paper 10-12: 37 open vs limit 3, 39 trades/day vs 6, 2/2 consecutive losses (Measured by S2 11:19) | T129, T144, T130 (A17) |
| 5 | Stale reference data feeds levels, IV and buzz silently | bhav equity + F&O end 10-07; OI walls end 10-09; IV job has no FINNIFTY/MIDCPNIFTY; Reddit 42/42 HTTP 403, lastOkAt null (Measured) | T131, T146, T137, T149, T41 |

Also watched: repo public + .env.example values → push stays blocked (A4–A7, T16); perf-debt 61/94/304 far above hard
limits (T46, T138); route timings only measured on an idle bot (T127); /api/options/analytics still Sensibull (T136).

> Nightly plan 2026-10-12 23:55: +12 S1 rows (T127–T138, T130 PROPOSED = A17) and +11 S2 rows (T139–T149). TASKS.md
> header line repaired (a stray "| DOING |…" prefix was committed on line 1). TODO now S1 22, S2 11 (S2 TODO with
> dependencies DONE on Tue: T139–T143 = 5).

> Owner change 2026-10-13 00:30: Tuesday 13 order = 10:20 T127 → T131 bhavcopy → T132 scorecard/census on official bars → T135 2X-miss study (P0, not Sunday). NO new alert feature until T132 and T135 are DONE. A17 = હા → T130 paper risk limits (3 open / 6 per day, account scope), old paper stats archived as pre-limits, recomputed post-limits.
