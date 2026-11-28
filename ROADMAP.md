# ROADMAP — week view (updated Sat 2026-11-28 22:3x IST, nightly plan)

Goal unchanged: catch 4–20 % stock/option moves early and honestly (PF after costs, n, vs random). Everything INFO_ONLY + paper.
New rule 28-11 (owner): TEAM-PROTOCOL §0 — any session may edit any file and restart when needed; safety rules unchanged.

## What moved Thu 26 – Sat 28-11
| Area | Result |
|---|---|
| S1 | T309 NSE participant OI + MWPL near-ban DONE (dfdc35ef9, 19:30 daily); strategies.json S3 verdicts fixed (025ccaa56); S3 Dhan all day on weekends/NSE holidays (c51b77281, 8f4fa78f7); T301 map dry run 210/210 (lot diff only TECHM). **Accident: 25726f8a5 committed the whole shared index (3,149 files) and rolled HEAD back for ~2,900 paths incl. server.js / api-calls.js** → T316 P0 |
| S2 | nse-positioning page, save-ai-key, AI summaries (247b5a93c), restored its 53 paths after the sweep (5f99b1b43); T291/T297/T304 REVIEW |
| S3 | E10 one-side V0/V1 OOS option PF 0.565 / 0.545 → NO EDGE; TRIALS 1,244; move8 98 news events; restored its 191 paths (fc49c7c4e); Dhan s3 share used 28-11 |
| Paper 25–27-11 | ONE-SIDE n 57 PF 1.20, LATE n 17 PF 0.70 — n small, S3 verdict NO EDGE, no edge claim |

## Next days
| Day | S1 | S2 | S3 |
|---|---|---|---|
| Sun 29-11 | **T316 P0 repo repair** (git commit -o, no revert/push); **T317** token (expires 12:43 IST) confirm renewal; T301 `--write` additive-merge test + backup | T319 stock-360 contract name fix | T286B weekly E12 rerun; T320 env-dependent s3 tests; Dhan all day allowed |
| Mon 30-11 (market) | T317 08:15 recheck → **T318** live checks 08:30 / 09:16 / 09:35 / 15:30+ / 15:40 (GET only in market) | live pass of REVIEW rows (T291/T297/T304) in s2-market worktree | night per queue; T284K-E9 backfill continues |
| Tue 1-12 – Fri 4-12 | standard slots; T299 EMA fast path continues after close | per queue | per queue |

Ready now (deps met): S1 T316, T317, T301 · S2 T319 · S3 T286B, T320.

## Waits on the owner
| Item | Needed | Safe default |
|---|---|---|
| T307 Gemini key / T310–T314 free-API keys | owner saves keys | rows wait, no key read |
| A33 Telegram rule | હા/ના | Telegram stays removed (T308 BLOCKED) |
| A31 numpy/duckdb · A32 OPTFLOW_RECORD · A30 RSS list · A29 tunnel | હા/ના | each "ના" |
| A25 / A28 push gate | private ajaysavaliya8 remote + tests | push stays blocked |

## Risks
1. HEAD is inconsistent with the working tree after 25726f8a5: a fresh clone would boot old server.js / api-calls.js (T316).
2. Dhan token expires Sun 12:43 IST; no renewal = no data Mon 09:15 (T317).
3. WS gate B still FAIL (27-11: option tf1 close-miss 11.99 %, stock tf5 4.95 % vs 0.5 %): WS switch stays NO.
4. All S3 strategies NO EDGE after costs (E10 latest): alerts stay INFO_ONLY.
5. Dhan bot share near 50,000 on trading days (27-11: 45,136); target < 35,000 not met.

---
# ROADMAP — week view (updated Wed 2026-11-25 22:3x IST, nightly plan)

Goal unchanged: catch 4–20 % stock/option moves early and honestly (PF after costs, n, vs random). Everything INFO_ONLY + paper.

## What moved on Wed 25-11 (first live day)
| Area | Result |
|---|---|
| S1 | Scoreboard route (/api/edge/scoreboard) + rolling20/LATE3 committed; /api/health/extras live; PC rebooted 15:44/16:30/16:41, watchdog restarted bot each time. WS gate B FAIL (option tf1 close-miss 32.55 %, stock tf5 5.42 % vs 0.5 %): WS switch stays NO. Dhan bot share 50,713/50,000 |
| S2 | Scoreboard UI done (db26b1a7c); T291 live check did not run (no market-hours run) |
| S3 | Nothing new; E17–E21 runners ready, run gated to ≥ 15:45, numpy missing (A31) |
| Paper 1 day | ONE-SIDE n=21 PF 1.48 (NO EDGE per S3), LATE ONE-SIDE n=7 PF 0.28; n too small to claim anything |

## Next days
| Day | S1 | S2 | S3 |
|---|---|---|---|
| Thu 26-11 | T293 P0 token check (expires 15:40 IST in market), after 15:30: T294, T295, T296 | T291 + T297 live checks after 09:30 (s2-market worktree) | T298 after 15:45 (A31 for numpy) |
| Fri 27-11 | standard slots; restart to load scoreboard changes only after close | fixes from T291 | per queue |
| Sun 29-11 | weekly research | buffer | T286B weekly E12 option rerun |

## Waits on the owner
| Item | Needed | Safe default |
|---|---|---|
| A31 numpy install | हा/ना | numpy-free parts only |
| A30 RSS feed list | OPML / list | 0 feeds |
| WS switch | after gate B passes | stays off |
| A25 / A28 push gate | private remote + tests | push stays blocked |
| Older A2–A27 | unchanged | safe defaults |

## Risks
1. Dhan token expiry 26-11 15:40 IST falls inside market hours: a missed renewal stops data (T293).
2. Dhan bot calls over the 50,000 share; enforcement off (T295).
3. PC reboots during market hours (3 on 25-11); watchdog recovers but gaps in data remain.
4. All S3 strategies NO EDGE after costs: alerts stay INFO_ONLY.
5. perf-budget catches over limit keeps the gate red.

---
# ROADMAP — week view (updated Tue 2026-11-24 22:3x IST, nightly plan)

Goal unchanged: catch 4–20 % stock/option moves early and honestly (PF after costs, n, vs random). Everything INFO_ONLY + paper.

## What moved on Tue 24-11 (NSE holiday)
| Area | Result |
|---|---|
| S1 | oneside-kit installed; /api/edge/*, /api/oneside/report, /api/continuous/*, tracker MVP-2, token-expiry alert, WS subscription tiers LIVE (dryRun false), RSS feeds API; restarts 10:3x/11:32/12:33 healthy |
| S2 | EARLY 9:15 page, LIVE EDGE tabs T283K + T285A-G, RSS Feeds page: all REVIEW, waiting for real market payloads |
| S3 | E14 EARLY 9:15 NO EDGE; E12 one-side+news NO EDGE; expiry-week rule rejected; E13 13/13 NO EDGE. Nothing to wire live; EARLY 9:15 stays INFO_ONLY |

## Next days
| Day | S1 | S2 | S3 |
|---|---|---|---|
| Wed 25-11 (first live day) | T287 checks 08:30/09:16/09:20/09:35; T288 15:40 tracker + 18:30 token; T290 perf catches after 15:30 | T291 live check after 09:30 (s2-market worktree only until 15:40) | night 16:00–08:00 only; T292 housekeeping |
| Thu 26 – Fri 27-11 | standard slots; T127-style 10:20 live check | fixes from T291 | per queue |
| Sun 29-11 | weekly research | buffer | T286B first weekly E12 option rerun |

## Waits on the owner
| Item | Needed | Safe default |
|---|---|---|
| A30 RSS feed list | OPML / list | 0 feeds |
| ORDER-1905 restart | owner click | no restart in market hours |
| A25 / A28 push gate | private remote + tests | push stays blocked |
| Older A2–A27 | unchanged | each at its safe default |

## Risks
1. perf-budget catches 269 > 247 (pre-existing, other files) keeps the gate red.
2. All S3 strategies (E8 index rows aside) NO EDGE after costs: alerts must stay INFO_ONLY.
3. Subscriptions LIVE for the first time on 25-11: verify count ≤ 4,500 and missingRequired 0; rollback = dryRun true.
4. No Dhan token auto-renew confirmation yet (18:30 check).

---
(Older plan below, history)

# ROADMAP — next 7 days (Sat 2026-10-24 → Fri 2026-10-30)

Written by the S1 nightly plan job, Sat 2026-10-24 ~22:3x IST. Task IDs are rows in TASKS.md.
Goal every task serves: catch 2X/5X option moves early and honestly, with measured accuracy (PF after costs, n,
vs random), plus reliability, safety and clear UI.

Rules applied: 10-26..10-30 are trading days; 10-24/10-25 Sat/Sun closed.
09:15–15:30 = S1 monitoring / WAITING-MARKET / read-only GETs only (no restart unless P0, no risky refactor);
S2 builds UI but does not break live pages; S3 is backtest-only and fetches Dhan 16:00–08:00 only.
Dhan budget (owner 10-13): total ≤ 90,000/day = bot 50,000 · S1 tools 20,000 · S3 20,000.
Fixed slots: 08:30 pre-market · 10:20 live check (T127, every market day) · 15:35 reconcile · 15:45 opening-drive + IV task ·
16:00 PERF-DEBT batch + census/scorecard · 16:30 + 21:00 DAILY-REPORT · 22:30 nightly plan · Sunday 11:03 weekly research.

## What moved on Sat 24-10 (Measured)

| Area | Result |
|---|---|
| Live bot | bootId 1792848141057 (uptime 13,152 s ≈ Sat 01:0x start) answers /healthz 200 at 22:3x; weekend 0 market sessions |
| Dhan counter | 2026-10-24 total 2,930 / 90,000 (bot 2,381 · s3 549 · refused 0) — s3 549 = the 20:5x E8-refetch chunk (all 5 index quarters + bridges stored) |
| S3 | E8 12-year verdict PUBLISHED (e59c63828 + 6787a4ee0): K3 EMA-stack 5m UP PF 1.433 / DOWN 1.335, K4 consecutive-tape UP 1.598 / DOWN 1.534 (4 of 10 rows PROMISING, all 2024–26 test years positive); trials ledger deduped 1,178→1,128 (9c8e5f49); test/s3 25/26 (e5opt = pre-existing lake-raw wipe fail, not new) |
| S3 | New Dhan defect MEASURED: /v2/charts/intraday serves only 90-day windows (91-day quarters → 400 "90 days at a time"); e8-refetch.js now falls back to 90-day pieces (b95182fc9) — FYI for any S1 quarterly fetcher |
| BEST OF BEST | S1 API layer DONE (T278, new best-of-best.mount.js, 3 read-only GET routes over S3 report JSON, test 43/43) — goes live at the next after-close restart; S2 builds T279 (the three cards) |
| Push gate | 10-24 21:0x BLOCKED: remote ≠ ajaysavaliya8 (A25 open) + repo public + npm test 407/438 with 31 suites FAIL → new A28 row (safe default: push stays blocked) |
| A27/T271 | still open: ema-vix-forward engine stays UNTRACKED (repo-integrity working-tree FAIL); S2 committed the UI half at fba5652c (T272 REVIEW) — owner answer still missing |

## Day plan

| Day | S1 (backend) | S2 (UI) | S3 (backtest) |
|---|---|---|---|
| **Sat 24-10** (rest of night) | — planning done (this run); nothing runs until Sun | buffer | 0 new Dhan; K3/K4 option re-runs only if the owner answers A21/A24/A26 |
| **Sun 25-10** | 11:03 weekly research: T135 official scorecard + census vs random · T154 weekly H1–H4 summary · weekly AI-price re-check | buffer | buffer (no Dhan 11:03 slot needed; queue empty unless the owner answers) |
| **Mon 26-10** (market) | 08:30 + 08:15 token + 10:20 T127 + 15:35 reconcile 10-26 · **after 15:30: T138 PERF batch 4 → census 10-26 ≤ 400 Dhan** · T22 quote shim · T21 results backfill (capped) · restart owed: none until then (A20 rules) | standard · **T279 build now (Sun/Mon buffer) so the /api/best-of-best cards work on the Mon boot** · standing sweep queue | night 16:00–08:00: E8 remaining (other-symbol pieces if any) / K3 K4 options re-run if the owner answers; else safe default = wait, 0 Dhan |
| **Tue 27-10** (market) | 08:30 + 10:20 + 16:00 standard · 15:35 reconcile 10-27 | standard | per queue |
| **Wed 28-10** (market) | 08:30 + 10:20 + 16:00 standard | standard | per queue |
| **Thu 29-10** (market) | 08:30 + 10:20 + 16:00 standard | standard | per queue |
| **Fri 30-10** (market) | 08:30 + 10:20 + 16:00 standard · T63 GIFT Nifty close decision if still open | standard | per queue |

Ready now (deps met): S1 **T138** (P2, 16:00 slot Mon, no deps left: T46 DONE), **T22** + **T21** (market-data-only, weekend-safe but Mon slots keep them simple) ·
S2 **T279** (build any night — data source /api/best-of-best/* is already done, fixture = the current reports/s3 JSON shapes) ·
S3 **nothing new** (T222/T254/T269 WAITING-OWNER; the E8 data + verdict are DONE and committed).

## Waits on the owner

| Item | What is needed | Safe default meanwhile |
|---|---|---|
| **A28** npm test 31 suites FAIL at the 10-24 21:0x push-gate | fix-all-then-re-gate, or explicitly allow the push with failing tests | push stays blocked (safe); every 21:00 gate re-checks |
| **A25** git remote | make `mayursavaliyams-dev/-maay-dashboard` private, or give the `ajaysavaliya8` private repo | push stays blocked |
| **A27** untracked ema-vix-forward engine + 12y study | allow S1 to review + commit (ક), or S2/owner commits (ખ) | stays untracked; repo-integrity working-tree FAIL accepted; a fresh clone would fail to boot the mounted engine (Estimated — stated, not run) |
| **A21 / A24 / A26** (S3) | define E4/E6, or allow the E5/E7 option re-runs | T222/T254/T269 wait; E8 K3/K4 option legs not run; 0 new Dhan (safe) |
| **A22** PC sleep | stop sleep on plugged-in power (you, or allow S1 `powercfg`, or a keep-awake feature) | nothing changed — **any market day can lose hours again**; each sleep is reported |
| **A23** subscription manager | turn LIVE on? | stays DRY-RUN |
| A2, A5, A7, A13–A15, A18 | Codex 11:47; `.env.example` values; AmiBroker key; heavyWriting; milestone INFO_ONLY; 1–3 d simulator; paid data | each stays at its safe default |

## Top 5 risks

| # | Risk | Evidence (grade) | Mitigation |
|---|---|---|---|
| 1 | 31 test suites FAIL in the full npm test (407/438) at the 10-24 21:0x gate — includes best-of-best.mount, perf-budget, estate-boundary | 21:0x run measured (Measured); suites named in A28 | A28 owner decision; no push meanwhile (safe); S1 does NOT fix-by-test-limit-raising (NEVER rule) |
| 2 | Untracked ema-vix-forward engine + study sit in the tree: a fresh clone would fail to boot the mount; repo-integrity fails on the working tree | 10-22 + 10-24 gates (Measured); engine live since the 10-22 boot | A27; safe default = stays untracked, failure re-reported not hidden |
| 3 | Push never happens: public mismatch remote | 21:00 gate 10-21/22/24 SKIPPED/BLOCKED at step 1 (Measured, GitHub API) | A25; safe default = no push |
| 4 | PC sleeps in market hours and everything stops | 10-14 09:56→13:06 and 10-21 10:03–16:03 loop slots lost (Verified, System/Operational logs) | A22 (owner); every loop reads Kernel-Power + run-session.log |
| 5 | The main goal fails on stocks: alerts lose money and miss stock 2X moves | official pooled PF 0.44–0.54, stock early recall 5.4 % < random; E5 underlying+options 16/16 + 8/8 NOT PROMISING; NEW E8: K3/K4 index rows PROMISING (index-only edge, 4 of 10) | T199 census/scorecard keep running; families stay INFO_ONLY; no re-tuning; index-edge rows are not a stock-signal |

> Nightly plan 2026-10-24 22:3x: +2 rows T278 (S1 DONE — BEST OF BEST API layer, 3 read-only GET routes, test 43/43, live at next restart) + T279 (S2 P2 — UI build for the three cards).
> T257 = DONE by S2 (cc0ea2b10, 10-24 01:3x — big-move-watch live since 10-23). T134 + T138 re-sequenced to Mon 26-10 after-15:30 / 16:00. IDEAS empty (nothing to triage).
> No restart this plan run (planning only; bot bootId 1792848141057 healthy). No push (A25 + A28 open). 0 Dhan calls by S1 this run (total 10-24 = 2,930/90,000, refused 0).
