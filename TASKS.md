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
| T6 | S2 | UI tools read-only + 11:47 Save investigation | — | DONE | P0 | — | 10-11 | 10-11 13:10 | confirmed: tools/ui-shots.js + test/ui-smoke-headless.js never click/submit (read DOM only); 11:47 answer "unknown, unlikely S2"; Save guard 22fab4ea. Owner-ordered live mute check (12:37) clicked toggles and restored all 34 — from now any live click needs owner OK (§6) |
| T7 | S2 | Safe Save UI on option-system.html | T2 | DONE | P1 | — | 10-11 | 10-11 14:50 | 98be0f28 (/api/config/change + Reason + audit log) + 8ed92a2f (server dryRun before confirm); mocked 19/19; live dryRun ±4 → 409 WS_BUDGET, config unchanged |
| T8 | S2 | Retire old pages (command.html first), ami-heatmap ≥99% | — | DONE | P1 | — | 10-11 | 10-11 12:40 | 09fe12c9: 6 pages RETIRED (scripts not run, 0 /api), ami-heatmap PoP capped "≥99%" + "—" + feed state; ui-qa asserts no bare 100% |
| T9 | S2 | signal-heatmap redesign + own PERF-DEBT items | — | DONE | P2 | — | 10-11 | 10-11 12:40 | 09fe12c9: v2, N/11 live, UNKNOWN, PARTIAL→WAIT. PERF-DEBT public/js items split out to T23 |
| T10 | S2 | Outlook UI (Home card + outlook.html) | T4 | DONE | P2 | — | 10-11 | 10-11 14:05 | 98be0f28: NO EDGE box, CANDIDATE muted, sectors UNMEASURED, null reasons, INFO ONLY, no CALL/PUT |
| A1 | S1→Owner | Phase 5 paper: start for families that passed? | T3 | DONE | approval | — | — | 10-11 16:10 | Not needed: 0 families passed (T3) — Phase 5 stays WAIT |
| T11 | S1 | Fail-closed fixes for 5 hidden unsafe states found in PERF-DEBT batch 1 (non-JSON positions read as flat; regime sell-friendly on VIX/event failure; trend gate fails open; nifty stop on stale LTP without flag; failed expiry check = normal day) | T5 | DONE | P0 | 50m | 10-11 18:52 | 10-11 19:15 | bug fix with characterization tests first (§5); 23 pinned pre-fix, 106 post-fix; docs/228; LIVE after next restart; follow-ups: SENSEX /api/position same stale-stop pattern; agents condor allows trading on null regime (pinned by its own test → owner) |
| T12 | S1 | two-key-rule test prints ✗ for live-supervisor.js but exits 0 — make the finding visible/fixed (no order ever enabled) | — | DONE | P0 | 30m | 10-11 18:55 | 10-11 19:05 | false positive (2 comment lines); proven allow-list + suite exits 1 on any unexplained ✗; docs/229 |
| T13 | S1 | Phase 4 data: TRENT/VEDL/LICI spot on a different scale than strikes (141 sessions) — corporate-action-aware spot loader | T3 | TODO | P1 | 45m | — | — | re-run Phase 4 after; decisions unchanged so far |
| T14 | S1 | PERF-DEBT batch 2 (alerts tier, 25 sites) | T5 | TODO | P1 | 40m | — | — | 16:00 Mon–Fri slot; counter must go down |
| T15 | S1 | API spend ledger + budget guard (₹4,500/month; data/api-spend/<YYYY-MM>.jsonl; 70/90/100% rules) | — | TODO | P1 | 45m | — | — | §5 owner decision; never read keys |
| T16 | S1 | Push gate tool: private-repo check + secret scan + tests, once/day after 21:00 | — | BLOCKED | P1 | 30m | 10-11 19:20 | — | §5; never force · DONE: secret scan + pre-push hook (75777442) · BLOCKED: remote mismatch A4 + .env.example values A5 |
| T17 | S1 | smart-money.js marketStructure() uses unconfirmed swings (look-ahead) | — | TODO | P2 | 30m | — | — | from docs/223 |
| T18 | S1 | stock-hl "open" outside the day's low–high range (46/213 on 10-09) | — | TODO | P2 | 30m | — | — | found by reels agent |
| T19 | S1 | move-watch marketOpen/prevWeekday ignore holidays | — | TODO | P2 | 20m | — | — | use market-calendar |
| T20 | S1 | PLAN-B option A: index-only re-cut of Phase 4 results (0 Dhan calls) | T3 | TODO | P2 | 30m | — | — | backtests allowed (§5) |
| T21 | S1 | Results-watch quality→direction backfill (~65 NSE requests over 3 capped runs) to measure Side | — | TODO | P2 | 20m/run | — | — | side stays WAIT until n ≥ 30 and CI > 50% |
| T22 | S1 | stock-quote-circuit-52w always fails: no Dhan shim for /v2/marketfeed/quote | — | TODO | P2 | 30m | — | — | market data only, within budget |
| T23 | S2 | PERF-DEBT public/js silent catches (33 sites: gb2-alert ×4, notify ×1 in batch 1-2; agchart, export, iv-oi-ema-view, ui-chart, ui-kit… later batches) — log or explain each, ratchet down | — | REVIEW | P2 | 40m | 10-11 | 10-11 18:55 | PERF-DEBT.md; perf-budget is a lower-only ratchet; public/js 33→0 (catches 355→322), not committed; waiting S1 baseline lower (MAILBOX) |
| T24 | S1 | Dhan token single source: inventory of every reader, all via TokenManager, health shows one view, startup mismatch → P5 alert | — | DONE | P0 | 60m | 10-11 19:05 | 10-11 19:39 | owner order 10-11 19:04; owner removes DHAN_ACCESS_TOKEN from .env; restart only after owner confirm |
| T25 | S2 | News Diagram live-update UI (spec 7A, docs/220): in-place updates, NEW badge, Changes feed, Live/Pause, STALE banner; fixture if an API is missing, request it in MAILBOX | — | REVIEW | P1 | 60m | 10-11 19:07 | 10-11 19:30 | owner queue item "T24" (ID taken by S1); live API used (no field missing, no MAILBOX request); fixture only with ?fixture=1; docs/235; not committed |
| T26 | S2 | Rumour Radar polish: state chips, Source Reliability table, evidence drawer, dotted/dashed styles, UNVERIFIED everywhere | — | REVIEW | P1 | 45m | — | — | owner queue "T25" |
| T27 | S2 | Results Watch page: size-only rows (± WAIT "direction not measured") + reported rows from backend classification (INFO_ONLY) | — | REVIEW | P2 | 40m | 19:40 | 19:46 | owner queue "T26"; docs/237; Board split into "Upcoming · size only" / "Reported" tabs (quality label as sent, INFO_ONLY per row); test/ui-results-watch 42; live API has every field → no MAILBOX request, fixture behind ?fixture=1; not committed |
| T28 | S2 | Reels page: player + scene list + S3 bar race from reel-script API (fixture first) | — | TODO | P2 | 45m | — | — | owner queue "T27" |
| T29 | S2 | Outlook page polish: accuracy chart vs baseline, history timeline Sat→Sun→Mon | — | TODO | P2 | 40m | — | — | owner queue "T28" |
| T30 | S2 | Auto Chart Pack UI toggles (EMA ribbon, trendlines, fib, zones) — fixture until S1 API | — | TODO | P3 | 40m | — | — | owner queue "T29" |
| T31 | S2 | Phone pass: every page at 390 px, fix cut text/overflow; screenshots | — | TODO | P3 | 60m | — | — | owner queue "T30" |
| T32 | S1 | SENSEX /api/position: stop moved against stored price when LTP fails (same as T11 item 4) | T11 | TODO | P1 | 20m | — | — | found by T11 |
| T33 | S1 | AI agents condor: fail closed on null regime / missing event risk | A3 | DONE | P1 | 20m | 10-11 19:55 | 10-11 20:10 | owner A3 = હા; 12 characterization + 74 new tests; docs/228 §T26 (= T33); live after next restart (was S1 T26, renumbered: S2 owns T25–T31) |
