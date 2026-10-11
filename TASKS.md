# TASKS — S1 + S2 task board (TEAM-PROTOCOL.md §2)

Status: TODO → DOING → REVIEW → DONE, or BLOCKED / WAITING-OWNER / WAITING-MARKET.
Priority: P0 safety/data loss > P1 phase gates > P2 features > P3 polish.
Each session edits only its own rows (Owner column). Seeded by S1 2026-10-11 18:50 IST from §8; rows done today marked with commit ids.

| ID | Owner | Title | Depends on | Status | Priority | Est | Started | Done | Notes |
|---|---|---|---|---|---|---|---|---|---|
| T1 | S1 | Config strikes = 3 + validator + disk audit log | — | DONE | P0 | 20m | 10-11 13:00 | 10-11 13:30 | d928f359 · 3,840 instruments = 76.8% of 5,000 |
| T2 | S1 | POST /api/config/change + GET /api/config/changes | T1 | DONE | P1 | 10m | 10-11 13:00 | 10-11 14:40 | d928f359, dryRun dfe76a98 · live since 14:40 restart |
| T3 | S1 | Phase 4 backtest (config ±3) + decision table | T1 | DONE | P1 | 90m | 10-11 14:00 | 10-11 16:10 | 51a69470 + confirm 9c6e633c · 0 families pass → Phase 5 not started |
| T4 | S1 | Next Session Outlook backend + API | — | DONE | P2 | 60m | 10-11 13:00 | 10-11 13:36 | 5693d5ea, 23138016 · edge:false |
| T5 | S1 | PERF-DEBT batch 1 (order + risk) | — | DONE | P1 | 40m | 10-11 13:00 | 10-11 13:30 | d1df5ae4 · reads 112→110, catches 371→355 |
| T6 | S2 | UI tools read-only + 11:47 Save investigation | — | REVIEW | P0 | — | 10-11 | — | S2: answered "unknown, unlikely S2"; Save guard 22fab4ea — S2 to confirm read-only tools + mark DONE |
| T7 | S2 | Safe Save UI on option-system.html | T2 | REVIEW | P1 | — | 10-11 | — | 98be0f28 + dryRun 8ed92a2f — S2 to confirm |
| T8 | S2 | Retire old pages (command.html first), ami-heatmap ≥99% | — | REVIEW | P1 | — | 10-11 | — | 09fe12c9 "Retire six old pages, fix ami-heatmap…" — S2 to confirm ≥99% |
| T9 | S2 | signal-heatmap redesign + own PERF-DEBT items | — | REVIEW | P2 | — | 10-11 | — | 09fe12c9 (redesign); public/js PERF-DEBT items still open per PERF-DEBT.md — S2 to update |
| T10 | S2 | Outlook UI (Home card + outlook.html) | T4 | REVIEW | P2 | — | 10-11 | — | 98be0f28 — S2 to confirm |
| A1 | S1→Owner | Phase 5 paper: start for families that passed? | T3 | DONE | approval | — | — | 10-11 16:10 | Not needed: 0 families passed (T3) — Phase 5 stays WAIT |
| T11 | S1 | Fail-closed fixes for 5 hidden unsafe states found in PERF-DEBT batch 1 (non-JSON positions read as flat; regime sell-friendly on VIX/event failure; trend gate fails open; nifty stop on stale LTP without flag; failed expiry check = normal day) | T5 | TODO | P0 | 50m | — | — | bug fix with characterization tests first (§5); paper only |
| T12 | S1 | two-key-rule test prints ✗ for live-supervisor.js but exits 0 — make the finding visible/fixed (no order ever enabled) | — | TODO | P0 | 30m | — | — | safety test honesty; never weaken the test |
| T13 | S1 | Phase 4 data: TRENT/VEDL/LICI spot on a different scale than strikes (141 sessions) — corporate-action-aware spot loader | T3 | TODO | P1 | 45m | — | — | re-run Phase 4 after; decisions unchanged so far |
| T14 | S1 | PERF-DEBT batch 2 (alerts tier, 25 sites) | T5 | TODO | P1 | 40m | — | — | 16:00 Mon–Fri slot; counter must go down |
| T15 | S1 | API spend ledger + budget guard (₹4,500/month; data/api-spend/<YYYY-MM>.jsonl; 70/90/100% rules) | — | TODO | P1 | 45m | — | — | §5 owner decision; never read keys |
| T16 | S1 | Push gate tool: private-repo check + secret scan + tests, once/day after 21:00 | — | TODO | P1 | 30m | — | — | §5; never force |
| T17 | S1 | smart-money.js marketStructure() uses unconfirmed swings (look-ahead) | — | TODO | P2 | 30m | — | — | from docs/223 |
| T18 | S1 | stock-hl "open" outside the day's low–high range (46/213 on 10-09) | — | TODO | P2 | 30m | — | — | found by reels agent |
| T19 | S1 | move-watch marketOpen/prevWeekday ignore holidays | — | TODO | P2 | 20m | — | — | use market-calendar |
| T20 | S1 | PLAN-B option A: index-only re-cut of Phase 4 results (0 Dhan calls) | T3 | TODO | P2 | 30m | — | — | backtests allowed (§5) |
| T21 | S1 | Results-watch quality→direction backfill (~65 NSE requests over 3 capped runs) to measure Side | — | TODO | P2 | 20m/run | — | — | side stays WAIT until n ≥ 30 and CI > 50% |
| T22 | S1 | stock-quote-circuit-52w always fails: no Dhan shim for /v2/marketfeed/quote | — | TODO | P2 | 30m | — | — | market data only, within budget |
