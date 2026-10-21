# ROADMAP — next 7 days (Thu 2026-10-22 → Wed 2026-10-28)

Written by the S1 nightly plan job, Wed 2026-10-21 ~23:2x IST (replaces the 10-14 roadmap). Task IDs are rows in TASKS.md.
Goal every task serves: catch 2X/5X option moves early and honestly, with measured accuracy (PF after costs, n,
vs random), plus reliability, safety and clear UI.

Rules applied: 10-22..10-23 and 10-26..10-28 are trading days; 10-24/10-25 Sat/Sun closed.
09:15–15:30 = S1 monitoring / WAITING-MARKET / read-only GETs only (no restart unless P0, no risky refactor);
S2 builds UI but does not break live pages; S3 is backtest-only and fetches Dhan 16:00–08:00 only.
Dhan budget (owner 10-13): total ≤ 90,000/day = bot 50,000 · S1 tools 20,000 · S3 20,000.
Fixed slots: 08:30 pre-market · 10:20 live check (T127, every market day) · 15:35 reconcile · 15:45 opening-drive + IV task ·
16:00 PERF-DEBT batch + census/scorecard · 16:30 + 21:00 DAILY-REPORT · 22:30 nightly plan · Sunday 11:03 weekly research.

## What moved on Wed 21-10 (Measured)

| Area | Result |
|---|---|
| Trading day | NIFTY −2.0 % intraday (high 23,120.90 → low 22,649.90, close 22,811.35); paper n 3 condors all STOP, −₹1,746.47 (incl. charges 633.72) |
| Loops 10:03–16:03 | S1 ×7 + S2 ×6 slots never started (run-session.log gap 09:56 → 16:18; cause Unknown, TaskScheduler/Operational log disabled) — reported 17:0x; no scheduler change (not allowed in that run) |
| Restart | PC restarted 16:28:46 / 16:29:18 (who: Unknown; no 1074 event); launcher booted the bot 16:29:55 (bootId 1792580398671) → T263 NO_QUOTE now live on that boot; later boot 11:41:11 (bootId 1792582871847, starter Unknown) — A20 already complete 10-15 17:13, no S1 restart owed |
| 21:00 push gate | SKIPPED at step 1: remote `mayursavaliyams-dev/-maay-dashboard` (public, private:false) ≠ protocol's `ajaysavaliya8` (private) → new APPROVALS A25 |
| S3 | D1 study (T253) → REVIEW: discovery + confirmation done (0 Dhan; 9 FILTER cells, INFO_ONLY; parity 96/96 + 127/127) → S1 close-out + T256 can start |
| Dhan calls | 45,050 total at 17:04 (bot 44,634 / 50,000 — +21.5 % vs 10-19's 36,727, over the 35,000 target, share not over; tools 416, S3 0), refused 0 |
| Test red (S2 MAILBOX 22:01) | index-extend-1600 (new S1 test, stale vs the tool) + testing-rule (36 unmarked suites vs limit 35) — both S1 area → T266 / T267 |

## Day plan

| Day | S1 (backend) | S2 (UI) | S3 (backtest) |
|---|---|---|---|
| **Thu 22-10** (market) | 08:30 pre-market + 08:15 token (expires 10-22 10:15 IST, bot mints at ≤ 3 h) · **morning: T267 + T266 (test-only, market-hours safe)** · 10:20 T127 live check · after 15:30: **T268 close T253 → T256 (P2, ~3 h: /api/lake/coverage + /api/discovery/d1 + /api/big-move-watch, S2 T255/T257 unblock)** · 16:00 T133 + census 10-21 + scorecard · T134 latency basis | T230/T239-type sweeps when ready (S2 decides own queue) · T257 Home card once T256 is live · T263/T264 live no-quote check queued | 00:00+ if the owner answered A21/A24 between 23:35 and 00:00: T269 foreground E5 fetch chunks; else keep waiting (A21/A24) |
| **Fri 23-10** (market) | 10:20 T127 · T134 continuation if needed · T244 steps 2–3 (warm-order) · T138 PERF batch 4 · 16:00 census + scorecard · T159 bot-calls 44.6 k (per lane/route) after 15:30 | standing UI queue · T255 pages live-check after T256 restart | per STRATEGY-S3 queue |
| **Sat 24-10** | T22 Dhan quote shim · T21 results backfill (capped) · T63 GIFT Nifty close decision · weekend T199 official-census legs if budget | buffer / phone spot-check | buffer |
| **Sun 25-10** | 11:03 weekly research: T135 follow-up official scorecard + census vs random · T154 weekly H1–H4 summary · T138 if not Fri · weekly AI-price re-check | buffer | buffer |
| **Mon 26-10** (market) | 08:30 + 10:20 + 16:00 standard · T244 measured warm-up from the next mid-day boot (if any) | standard | night fetch if a study needs it |
| **Tue 27-10** (market) | 08:30 + 10:20 + 16:00 standard · T199 census 10-26 | standard | per queue |
| **Wed 28-10** (market) | 08:30 + 10:20 + 16:00 standard | standard | per queue |

Ready now (deps met): S1 **T267** (P1, test-only), **T266** (P2, test-only), **T268** (P2, marks T253 DONE → **T256** ~3 h) · S3 **nothing** before an A21/A24 answer (T269).

## Waits on the owner

| Item | What is needed | Safe default meanwhile |
|---|---|---|
| **A25** git remote | make `mayursavaliyams-dev/-maay-dashboard` private, or give the `ajaysavaliya8` private repo | push stays blocked (every 21:00 gate re-checks) |
| **A21 / A24** (S3) | define E4, or allow E5 now (E5 data T221 is ready) | E5/E7 not run; fetch waits |
| **A22** PC sleep | stop sleep on plugged-in power (you, or allow S1 `powercfg`, or a keep-awake feature) | nothing changed — **any market day can lose hours again**; each sleep is reported |
| **A23** subscription manager | turn LIVE on? | stays DRY-RUN |
| A2, A5, A7, A13–A15, A18 | Codex 11:47; `.env.example` values; AmiBroker key; heavyWriting; milestone INFO_ONLY; 1–3 d simulator; paid data | each stays at its safe default |

## Top 5 risks

| # | Risk | Evidence (grade) | Mitigation |
|---|---|---|---|
| 1 | PC sleeps in market hours and everything stops | 10-14 09:56→13:06 and 10-21 10:03–16:03 loop slots lost, cause Unknown (Verified, System/Operational logs) | A22 (owner); every loop reads Kernel-Power + run-session.log |
| 2 | Push never happens: public mismatch remote | 21:00 gate 10-21 SKIPPED at step 1, private:false + wrong remote (Measured, GitHub API) | A25; safe default = no push |
| 3 | The main goal fails on stocks: alerts lose money and miss stock 2X moves | official pooled PF 0.44, 10-13+10-14 PF 0.08, stock early recall 5.4 % < random (Measured) | T199 census/scorecard keep running; families stay INFO_ONLY; no re-tuning |
| 4 | D1 study stays untested until it is served | T253 REVIEW / T256 not started; S2 pages run on fixtures by design (Verified) | T268 + T256 on Thu 10-22 after 15:30 |
| 5 | Tests quietly red in the shared tree (S2 22:01 finding) | 2 S1-area suites failing (index-extend-1600 stale, testing-rule 36>35) (Verified, S2 MAILBOX 10-21) | T267 morning + T266, both test-only |

> Nightly plan 2026-10-21 23:2x: +4 rows (T266 P2 S1 test index-extend-1600 repair/delete, T267 P1 S1 testing-rule
> marker pass, T268 P2 S1 T253 close-out → T256, T269 P2 S3 E5 fetch pending A21/A24). IDEAS empty (nothing to triage).
> No new APPROVALS row needed (A25 already covers the push gate; A21/A24 already open).
