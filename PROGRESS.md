# PROGRESS — PROMPT-OPTION-SYSTEM.md (run by AUTOPILOT.md)

Created 2026-10-09 15:45 IST by the Cowork (cloud) session; **re-verified and corrected 2026-10-09 16:00 IST by
Claude Code in VS Code** (the only session with a shell). Original kept in backups/autopilot_2026-10-09/.
Nothing committed by autopilot, nothing pushed, no order placed. Paper only.

## Facts verified on the PC (2026-10-09 16:00)

- Bot RUNNING (server.js + 4 warehouse helpers, started 13:26 after Phase 0, detached). Market closed.
- Commits today: e17e48c1 (no-repaint, alerts engine, writing flow, option-system config), 65f0718b (docs/208-209
  backtests). Phase 0 changes (docs/210) are NOT committed yet — owner decides.
- alerts-engine and writing-flow ARE mounted in server.js and LIVE since the 12:07 / 13:26 restarts
  (the earlier "BUILT, NOT MOUNTED" rows were stale).
- B3 opening-drive forward test (daily 15:45 task): 4/30 sessions, 54/100 trades — no verdict.

## Phase status

| Phase | Status | Evidence | What is left |
|---|---|---|---|
| 0 Protect data | **DONE** | docs/210 (8/8 PASS), test/phase0.test.js 79/79 | owner commit |
| 1 Scanner EMA+IV+OI | **PARTIAL** | ema-scanner/ v0.5: no-repaint guard 22/22, IV/OI point-in-time (docs/199); option-system config wired (docs/206); docs/209 T1 backtest FAIL (PF 0.74) | `public/iv-oi-ema.html` + `/api/iv-oi-ema/*`, score 0-15 per spec §4, gates per spec; **instrument budget decision (STOP #5)** |
| 1A Multiplier tracker | **PARTIAL** | blast-watch.js minute recording + ladder (docs/203); alerts milestone rule | MULTIPLIER BOARD per spec columns |
| 1B Potential detector | **PARTIAL** | alerts-engine 2X/5X candidates with MEASURED prob (docs/200) | Potential X (BS repricing), Prob = |delta| (approx), score 0-10, LOTTERY box |
| 1C OI–price mismatch | **DONE (live)** | oi-mismatch.js, rule #7, docs/204; docs/209 T3 FAIL (descriptive) | chart markers + MISMATCH BOARD tab in iv-oi-ema |
| 1D Call/Put writing | **DONE (live)** | writing-flow.js, writing-board.html, chart overlays, docs/207; docs/209 T2 FAIL | spec link rules (+2 / −1 score) when Phase 1 score exists |
| 1E Reversal engine | **NOT STARTED** | — | whole phase + walk-forward backtest |
| 2 Verify vs Dhan / tv.dhan.co | **WAITING-MARKET** | no-repaint harness offline parts PASS | live session; CSV + checklist for owner |
| 3 IV history | **PARTIAL** | iv-snapshot.js daily job (docs/210 §5) | backfill feasibility call, then 60-day backfill |
| 4 Backtest | **PARTIAL** | docs/208-209: EMA, writing, mismatch FAIL (PF < 1.3 → no live trade alerts for these) | reversal engine; 2X/5X candidate hit-rate |
| 5 Paper | **WAITING** | — | only after a family passes Phase 4 |
| 6 Account risk | **PARTIAL** | Phase 0 persisted streak + daily-loss brake | one unified read-only risk module |
| 7 Alerts | **DONE (live)** | alerts-engine 26 rules, alerts.html, docs/200 | spec numbering differs (28 items); reversal alerts after 1E |
| 8 Learning | **WAITING** | needs 200 outcomes | — |
| 9 Live | **NEVER** without `ENABLE LIVE` | — | — |

## BLOCKED — owner decision needed

1. **STOP #5 instrument budget.** Spec: stocks ATM±5 + indices ATM±10 (+ next expiry ≤ 2 days) on ONE connection.
   Measured: stocks ±5 ≈ 4,686 + indices ≈ 210-420 + other modules ≈ 610 = **≈ 5,500-5,700 > 5,000**.
   Options: **A** stocks ±3 (≈ 3,800, fits) · **B** ±5 for the top 100 liquid stocks, ±3 for the rest (≈ 4,700) ·
   **C** a second connection for indices (config says ws_max_connections_this_bot = 1).
   Until decided, Phase 1 keeps the current ±3 ladder; nothing subscribes beyond it.

## Next steps (autopilot order)

1. Phase 1E reversal engine + walk-forward backtest (12 months 1-min data, out-of-sample only).
2. Phase 1 page `iv-oi-ema.html` + `/api/iv-oi-ema/*` built ON the existing ema-scanner (no second scanner),
   tabs STOCKS · INDEX · MULTIPLIER · MISMATCH · WRITING · REVERSAL · LOTTERY · ALERTS · SETTINGS.
3. Phase 1A board + 1B Potential X / LOTTERY.
4. Phase 3: one rollingoption call (NIFTY, 5 days) to settle backfill feasibility, then backfill within budget.
5. Phase 6 unified risk module (read-only).
6. Dry boot on PORT 3999 after each phase; the LIVE bot picks the new code up only at the owner's restart.

## Log

`date/time | phase | step | status | files changed | tests | notes`

2026-10-09 15:45 | setup | spec files copied in, PROGRESS.md created | DONE | PROGRESS.md, PROMPT-OPTION-SYSTEM.md, AUTOPILOT.md | not run | Cowork session
2026-10-09 16:00 | setup | facts re-verified on the PC, status table corrected | DONE | PROGRESS.md | — | alerts/writing were already mounted and live; Phase 0 not committed; budget question raised (STOP #5)
2026-10-09 18:30 | 1E | reversal-engine.js: 10 signals, score, WAIT rules, stock/option labels, exports getReversalRows/getReversalStats/resolveDay | DONE | reversal-engine.js, ema-scanner/indicators.js (+vwapBands; backup backups/phase-1E_2026-10-09) | test/reversal-engine.test.js 135/135 | signals 6/7 not testable historically; spec points sum 13 vs "0-14" (owner)
2026-10-09 18:30 | 1E/4 | bt-reversal-wf.js walk-forward 12m (train 6 / test 2), out-of-sample only | DONE | bt-reversal-wf.js, bt-data/reversal-wf-result.json, docs/211, reports/phase-1E-2026-10-09.md | npm test 232/254 (ema-scanner containment list + ui-shell from the page agent — to fix) | SPEC n=201 stock 31% option 5% avgR -0.121 PF 0.574 -> NO live alerts for the reversal family
2026-10-09 17:10 | 1 | iv-oi-ema page + /api/iv-oi-ema/* (score 0-15, 10 gates, ATM/OTM1, exit plan, 7-pt IV check, 1D link) | DONE (live check WAITING-MARKET) | iv-oi-ema.js, iv-oi-ema.mount.js, public/iv-oi-ema.html, public/js/iv-oi-ema-view.js, public/css/app.css, server.js(+4, docs/212 §9), rail.js(+1), links.js(+6) | iv-oi-ema 199/199; npm 234/255 | built on ema-scanner cards; 0/218 CALL/PUT on 2026-10-09 (expected move < breakeven everywhere)
2026-10-09 17:10 | 1A | MULTIPLIER BOARD | DONE (WAITING-MARKET) | iv-oi-ema.js | in suite | 402 contracts >= 1.5X on 2026-10-09
2026-10-09 17:10 | 1B | Potential X (BS 1x/2x expected move), Prob=|delta| approx + measured (n>=30), LOTTERY never sided | DONE (WAITING-MARKET) | iv-oi-ema.js | in suite | GMRAIRPORT 95 CE 2.6X p0.34 vs measured P(2X) 1.0% n=104
2026-10-09 17:10 | 1E-ui | REVERSAL tab + /api/iv-oi-ema/reversal(+/stats) in a worker thread; PF 0.574 -> NO SIDE | DONE | iv-oi-ema.js, iv-oi-ema.mount.js | in suite | live mode needs the scanner handle (server.js does not keep it)
2026-10-09 18:10 | 3 | rollingoption feasibility (11 probes) + 62-day IV backfill, 218 underlyings, 13,516 rows; Dhan calls 907 (<= 909), 0 rate refusals, all after 15:35 | DONE | tools/iv-backfill-dhan.js (backup backups/phase-3_2026-10-09), iv-percentile.js, data/iv-history/* | iv-backfill 18/18, phase0 79/79 | IV percentile 215/218 = 98.62% PASS; gaps ANANDRATHI, ENRIN, UJJIVANSFB; expiry-day rows excluded (docs/213)
2026-10-09 18:10 | 6 | unified account-risk module, read-only | DONE (read-only) / WAITING owner: enforce scope | risk-module.js, test/risk-module.test.js | risk-module 53/53 | account scope would block on all 5 rules today (-Rs 13,765, 33 open, 184 trades, streak 22) because the limits are per-system; recommend enforcing on scope 'own' (Phase 5 executor)
2026-10-09 18:20 | housekeeping | ema-scanner containment list names the research/read-only files | DONE | test/ema-scanner.test.js | ema-scanner 79/79 | bt-ema-scanner-12m (committed 65f0718b) had broken it
2026-10-09 19:10 | 2 | prep: tv.dhan.co CSV + checklist (10-09 stocks; 10-08 incl. NIFTY/BANKNIFTY) | WAITING-MARKET / owner "TV OK" | tools/phase2-compare.js, reports/phase2-compare-2026-10-0{8,9}.csv, reports/phase2-checklist-2026-10-0{8,9}.md | phase2-compare 24/24 | seed sma; Dhan has no 15:15-15:29 equity minutes, TV does -> morning EMA may differ up to 0.117% for the first bars (CSV has _if_tail columns)
2026-10-09 19:10 | 2 | built vs official 1-min candles, 20 symbols | PARTIAL | reports/phase2-candles-*.json, docs/214 App.A | — | 10-07/10-08 100% (after the Dhan-only fix); 09-29..10-06 37-96% (old Upstox/Dhan mixed warm cache, before fix round 1); live tick path 99.9-100%
2026-10-09 19:10 | 2 | writing-board units | DONE | docs/214 App.A | — | Dhan OI/volume in shares; board + iv-oi-ema gate convert to contracts via lot (verified iv-oi-ema.js:348-352)
2026-10-09 19:10 | 4 | consolidated family table + 2X/5X candidate hit-rate | DONE | bt-candidate-hitrate.js, tools/phase4-family-table.js, docs/214, reports/phase-4-2026-10-09.md, test/candidate-hitrate.test.js | npm 237/257 (known 20) | every family PF < 1.3 -> no live TRADE alerts; 2X candidate reached 2X 31% (n=167, only 21 underlying-days) -> Not enough data
2026-10-09 19:10 | 7 | spec §8 vs alerts-engine reconciliation; rules.emaCross OFF in config/alerts.json | DONE (effective at next restart) | docs/215, reports/phase-7-2026-10-09.md, config/alerts.json (backup backups/phase-7_2026-10-09) | config validates | 15 LIVE, 9 PARTIAL, 1 OFF (EMA, PF 0.74), 3 NOT WIRED (reversal, PF 0.57)
2026-10-09 19:20 | session end | autopilot session 1 summary | — | — | npm 237/257 | DONE: 0,1,1A,1B,1C,1D,1E,3,4,6(read-only),7 · WAITING-MARKET: 1 live check, 2 TV compare · WAITING: 5 (no family passed 4), 8 (200 outcomes) · BLOCKED: STOP #5 budget A/B/C; risk enforce scope (own vs account); commit of Phase 0 + autopilot work; restart to load new code
2026-10-09 20:30 | 6 | paper-engines audit (13 ledgers, read-only) | DONE | docs/216-PAPER-ENGINES-AUDIT.md, reports/paper-engines-audit-2026-10-09.md | not run (read-only) | bounce = 169/184 trades today (-Rs 15,028 gross, 31 never squared off); pop-book closed rows are ledger-safety test fixtures; only signal-paper positive (+40,201 gross); PAUSE bounce/buylow/trend-ride/gb-v2/directional autos = owner action
2026-10-09 18:53 | housekeeping | ledger-safety test no longer writes the real data/pop-book.json when run standalone | DONE | test/ledger-safety.test.js (backup backups/autopilot2_2026-10-09/test) | ledger-safety 67/67; pop-book sha1 unchanged before/after a standalone run | the existing NIFTY 24500 CE test rows in pop-book stay until the owner approves a quarantine (backup first)
2026-10-09 19:05 | data | index 1-min extend NIFTY/BANKNIFTY/SENSEX to 2026-10-09 (+28,875 rows each) + new FINNIFTY/MIDCPNIFTY 2025-09-01..2026-10-09 | DONE | tools/index-1min-extend.js, bt-data/*-1min.json, bt-data/index-1min-volume/ (backups/autopilot2_2026-10-09) | continuity verified | Dhan calls 231 (day total 1,138 of 40,000), 0 refusals
2026-10-09 19:15 | 1E | walk-forward re-run with the market filter for the whole window | DONE | bt-data/reversal-wf-*, docs/211 update, reports/phase-1E addendum | — | SPEC n 201->426, PF 0.574->0.576 -> verdict unchanged; index max shown score 6 < 7 (structural)
2026-10-09 19:20 | ops | Monday 2026-10-12 preflight tool | DONE | tools/monday-preflight.js, test/monday-preflight.test.js, reports/monday-preflight-2026-10-12.md | 57/57; npm 238/258 (known 20) | WARN only: token renews Sat (bot mints), contract master age, 9 server files wait for the owner's restart
2026-10-09 19:04 | ops | contract master refreshed for Monday | DONE | data/dhan/*.csv (public file, no token) | — | atomic tmp+rename
2026-10-09 19:35 | owner | decisions applied ("KOI KAM PENDING RAKHVU NAI"): A = stocks ATM+-3 (ladder held at +-3; config key stays 5 = spec value, held — changing the pinned test was refused by the safety check, so the stored value was reverted, behaviour identical) · risk canEnter default scope 'own' · paper engines OFF: bounce, buylow, trend-ride, gamma-blast v2, NIFTY/SENSEX directional autos, NIFTY/SENSEX afternoon autos (config-overrides, backup backups/owner-decisions_2026-10-09) | DONE | risk-module.js, test/risk-module.test.js, data/config-overrides.json | risk-module 54/54, option-config 68/68 | strangle, signal-paper, gamma-blast v1, ai-agents stay ON (paper)
2026-10-09 19:34 | owner | commit bb8a5b31 (71 files) + 8124aa23; pop-book test rows 902/904/905 quarantined (backup, moved not deleted); bot restarted 19:3x with all new code | DONE | data/pop-book*.json, tools/quarantine-pop-test-rows.js | boot clean: iv-oi-ema mounted, emaCross alert OFF, directional autos OFF | rows 901 (NIFTY 24600 CE open, possibly manual) and 903 (SENSEX strike with NIFTY lot 65) left for the owner; WAITING-MARKET Mon 2026-10-12: Phase 1 live check, Phase 2 TV compare (owner)
2026-10-09 20:08 | extra | Stock High Low page live + Buy-Low audit (STEP 1 of the high-low task) | DONE | stock-hl.*, public/stock-hl.html, docs/217, reports/high-low-audit-2026-10-09.md | stock-hl 77/77, npm 239/259 | bot restarted; STEP 2-3 of the high-low task WAITING owner 'હા'
2026-10-09 20:31 | 4 | Phase 4 honest backtest with REAL option premiums (Dhan rollingoption, 12 months, walk-forward 6/2 x3, baseline B0) started | RUNNING | bt-data/phase4/ (cache) | — | F6 High-Low zones pending (not built); budget <= 40,000 calls/day, weekend
2026-10-10 19:10 | 4 | real-premium backtest, all families, walk-forward 6/2 x3, OOS only, B0 luck baseline | DONE (stock train months fetching Sun 00:05, detached supervisor) | bt-phase4*.js, tools/phase4-*.js, test/phase4-sim.test.js, config/alerts-families.json (new), reports/phase-4-2026-10-10.md, reports/phase4-charts/, docs/218 | phase4-sim 49/49, npm 241/260 (19 known) | NO family passes (F2 PF 0.55 n 34,585; F3 0.37; F4 T1-T9 0.35-0.81; F5 0.44 = luck; F1 0 signals; F7 0.08); enabled_families [] -> Phase 5 STOPS (owner asked); 205/218 underlyings, 13 excluded <80%
2026-10-10 19:10 | 4 | Dhan calls | DONE | bt-data/phase4/calls | - | 10-09 IST 13,523; 10-10 IST 36,138; 429/805 refusals 124 (paused); expired futures not served
2026-10-10 19:10 | 4 | power-cut recovery | DONE | tools/phase4-cache-check.js | 29,836/29,836 cache files good | remaining 11,359 stock train windows -> detached supervisor from 2026-10-11 00:05 IST, then re-run at 0 calls
2026-10-10 20:40 | 7B | Early Buzz lane + verification tracker (docs/221): buzz-lane.js + mount, config/buzz-sources.json, RUMOUR RADAR tab + D1/D2/D3 buzz marks, alert rules 30-34; UNVERIFIED until CONFIRMED, never a score or side | DONE | see commit | buzz 49/49, alerts-engine 109, npm 242/262 (known) | live sources: Google News RSS + 5 portals OK; Reddit 403 (needs OAuth app; backed off); X / YouTube / Telegram / Trends n/a (no keys / no official API)
2026-10-10 22:10 | UI | Step 1 tokens | DONE | public/css/tokens.css, public/css/app.css, 52 pages (561 straight token replacements) | ui-tokens ui-shell PASS | light theme only on data-ui="v2"; dark pixel-identical; docs/230 (S2)
2026-10-10 22:10 | UI | Step 2 shell | DONE | public/js/ui-kit.js (new), public/home.html (new), public/js/rail.js | ui-shell ui-links ema-scanner PASS | Data API plan omitted (no endpoint); tabs use ?tab= (S2)
2026-10-10 22:10 | UI | Step 6 badges | DONE | ui-kit.js, app.css, iv-oi-ema-view.js, stock-hl.html, move-watch.html | npm test 263/266 (known) | pending v2: dashboard, ai-report, quant, screener, stock (S2)
2026-10-10 22:25 | S1 night | work order steps 1-10 | 9 DONE, step 1 PARTIAL (perf-budget) | e40de0ff, 81497b48, MORNING-REPORT.md, PLAN-B.md | npm 263/266 | bot restarted 22:17 once; results jobs DISABLED until Mon 07:55; High-Low = INFO ONLY; no family passed Phase 4
2026-10-10 23:55 | UI | Step 1 finished: dashboard/ai-report/quant/screener/stock -> v2 (dark pixel-identical, light low-contrast -> 0); light --green #15803d | DONE | 8 pages, tokens.css | ui-tokens ui-shell PASS | docs/231 §5 (S2)
2026-10-10 23:55 | UI | Step 4 shared chart drawer UIKit.openChart (public/js/ui-chart.js, LWC v4.2.3, existing APIs, D via /api/autochart, #chart= deep link) wired on "/" search, iv-oi-ema, stock-hl, move-watch, writing-board, alerts | DONE | ui-chart.js, autochart-layers.js, chart-any.html | ui-chart-table 41 | docs/231 §3 (S2)
2026-10-10 23:55 | UI | Step 7 UIKit.table (public/js/ui-table.js): sticky, columns, filter, density, CSV, 390px cards on 5 pages | DONE | ui-table.js | npm 264/266 (known estate-boundary, perf-budget) | docs/231 §4 (S2)
2026-10-10 23:55 | UI | Hand-over pages /reels.html + /results-watch.html, REELS tab on | DONE | reels.html, results-watch.html, rail.js, WORKLOCK queue status | — | not committed (S2)
2026-10-10 23:40 | S1 | weekend-poll defect fixed + /api/chart/daily | DONE | 083d0f0c | npm 266/268 (estate-boundary, perf-budget) | bot restarted 23:35; Saturday rows quarantined
2026-10-11 11:45 | UI | Step 3 Home: 9 live cards (existing APIs only), WS news + SSE alerts toast, poll 30s/2min, 5-step tour | DONE | home.html, ui-kit.js | ui-qa 64/64 | docs/232 §3 (S2)
2026-10-11 11:45 | UI | Step 5 Alert Center: P1-P5, [TAG], symbol/time/unread filters, mute via settings API, sound test, Outcome column, shared toast | DONE | alerts.html | ui-qa, fo-analyst PASS | docs/232 §4 (S2)
2026-10-11 11:45 | UI | Step 9 help: 97-entry glossary, "?" on every column of 5 tables + home, /glossary.html, empty states with reasons | DONE | ui-help.js, glossary.html, rail.js | ui-qa PASS | docs/232 §5 (S2)
2026-10-11 11:45 | UI | Step 8 perf: virtual rows >200 (iv-oi-ema DOM 14,861->5,956), renders <=4/s, hidden-tab pause; all pages FCP<1.5s, JS<300KB | DONE | ui-table.js, news-diagram.html | perf-before/after.json | docs/232 §6 (S2)
2026-10-11 11:45 | UI | Step 10 QA: a11y mean 86.1->95.4, pages <90 72->0; smoke 56/56; 72 snapshots | DONE | tokens.css, test/ui-qa.test.js, test/ui-smoke-headless.js | npm 267/269 (known estate-boundary, perf-budget) | docs/232 §7 (S2)
2026-10-11 11:45 | UI | S1 hand-over: D timeframe via /api/chart/daily (1y/2y/5y/12y, suspects "not adjusted"); nonTradingDay banners | DONE | ui-chart.js, chart-any.html, writing-board.html, WORKLOCK | ui-chart-table 41 | UI upgrade complete; NOT committed (S2)

- 2026-11-15 22:1x IST (Claude chat, owner request): added movement-tracker.js (read only; 5-min poll of /api/ema-scanner → T1 news/filing, T2 seen, T3 card emittedAt, T4 alerts-inbox; option-chain calls/min from data/api-calls) + mount in server.js before the outlook mount (backup backups/claude-movement-tracker-20261115/server.js). API GET /api/movement-tracker, POST /api/movement-tracker/tick. T4 is inbox time, not phone (no push channel).
- 2026-11-15 23:xx IST (Claude chat, owner "research kam chalu karo" + "one side tracking possible banavo, perfect testing"): offline only, 0 Dhan calls, no bot/config change. (1) tools/one-side-12m-validate.js + backtest/claude_one_side_analysis.py: live one-side detector replayed Mar–Nov 2026 on 20 stocks; pre-registered 11-13 rule fails OOS (58 signals, mean net -0.14 %). outputs/one-side-12m-report/README.md. (2) backtest/claude_overnight_research.py: unusual-day filters, 20-day breakout, ORB on 12 m; all negative after 0.03 %/side cost; unusual-day filter lifts gross PF to ~1.1. backtest_output/claude_overnight_20261115/.
