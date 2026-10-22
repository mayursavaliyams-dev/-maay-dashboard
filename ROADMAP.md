# ROADMAP — next 7 days (Fri 2026-10-23 → Thu 2026-10-29)

Written by the S1 nightly plan job, Thu 2026-10-22 ~23:0x IST. Task IDs are rows in TASKS.md.
Goal every task serves: catch 2X/5X option moves early and honestly, with measured accuracy (PF after costs, n,
vs random), plus reliability, safety and clear UI.

Rules applied: 10-23 and 10-26..10-28 are trading days; 10-24/10-25 Sat/Sun closed.
09:15–15:30 = S1 monitoring / WAITING-MARKET / read-only GETs only (no restart unless P0, no risky refactor);
S2 builds UI but does not break live pages; S3 is backtest-only and fetches Dhan 16:00–08:00 only.
Dhan budget (owner 10-13): total ≤ 90,000/day = bot 50,000 · S1 tools 20,000 · S3 20,000.
Fixed slots: 08:30 pre-market · 10:20 live check (T127, every market day) · 15:35 reconcile · 15:45 opening-drive + IV task ·
16:00 PERF-DEBT batch + census/scorecard · 16:30 + 21:00 DAILY-REPORT · 22:30 nightly plan · Sunday 11:03 weekly research.

## What moved on Thu 22-10 (Measured)

| Area | Result |
|---|---|
| Trading day | 10-22 market day: Dhan 21:31 counter total 40,817 / 90,000 (no s3 key; S3 calls 0, refused 0); bot share under target; no P0 |
| Data explorer | T256 step 1 mount (data-explorer-mount.js, 5657ee56 + e5167750) committed at 10:00 and LIVE on the 10-22 12:04 boot: /api/lake/coverage 200, /api/discovery/d1 200 (972-row protocol shape), /api/big-move-watch 503 PENDING by design (step 2 unwired) — S2 T255 pages now read live, T257 unblocked |
| A20 | activation complete on the 12:04 boot (bootId 1792650841058); the 17:4x "restart" claim was wrong (launcher log = [skip] only) — corrected in MAILBOX 21:0x; no S1 restart owed 10-22 |
| Tests | full suite 434/438 at 17:40; 4 failures pre-existing in the working tree (catch-triage, dhan-feed, repo-integrity, ui-shell); repo-integrity PASSES at HEAD; re-verified 22:3x: 6 of 7 S1-area suites pass, repo-integrity still red on the working tree |
| NEW: untracked engine | a non-S1 session built + mounted `ema-vix-forward.js` (VIX>20 + EMA 9/21 daily cross → CE 20d paper forward-test, PAPER ONLY) + 12y EMA-SuperTrend study docs/tools + `public/ema-vix-forward.html`, all UNTRACKED → repo-integrity working-tree failure; new APPROVALS A27 + TASKS T271 (S1 review/commit) + T272 (S2 test+commit of the page) |
| Push gate | 21:00 SKIPPED at step 1: remote `mayursavaliyams-dev/-maay-dashboard` public + not the protocol's `ajaysavaliya8` → A25 still open; step 0 snapshot skipped (S3.lock 42.7 min) |
| S3 | E5 UNDERLYING done 10-22 (16/16 decision rows NOT PROMISING, 6a9f37d3); E5 OPTIONS + E7 WAITING-OWNER on A21/A24/A26; E5 options fetch code + calendar helper ready (3,110 requests, 0 Dhan spent) |
| Baseline debt | test/perf-debt-baseline.json lowered 10-15 (61/94/304 → 61/78/304) never committed → perf-budget ratchet RED on a clean checkout → new T273 |

## Day plan

| Day | S1 (backend) | S2 (UI) | S3 (backtest) |
|---|---|---|---|
| **Fri 23-10** (market) | 08:30 pre-market + 08:15 token · **morning: T273 baseline commit + T271 (if A27 = ક, the review is test-only) + T272 handoff** · 10:20 T127 · after 15:30: **T256 step 2 (~1.5 h: wire /api/big-move-watch live values from move-watch.js + D1 confirmed cells → the last T256 piece) → T134 (T147 part B) → T138 PERF batch 4 + census 10-22 + scorecard (≤ 400 Dhan)** · T244 step 2 measurement after any mid-day boot · T238 A23 if answered | T257 Home card (T256 step 1 is live — buildable today; live check once step 2 lands) · T272 (page test + commit, S2's own row) · T230/T239-type market-hours sweep · standing UI queue | per queue: E5 OPTIONS fetch ready (3,110 Dhan ≈ one night) if the owner answers A21/A24/A26 = (ખ); else safe default = keep waiting, 0 Dhan |
| **Sat 24-10** | T22 Dhan quote shim · T21 results backfill (capped) · T63 GIFT Nifty close decision · weekend T199 official-census legs if budget | buffer / phone spot-check | buffer |
| **Sun 25-10** | 11:03 weekly research: T135 follow-up official scorecard + census vs random · T154 weekly H1–H4 summary · T138 if not Fri · weekly AI-price re-check | buffer | buffer |
| **Mon 26-10** (market) | 08:30 + 10:20 + 16:00 standard · T244 measured warm-up from the next mid-day boot (if any) · 15:35 reconcile 10-23 · 15:45 opening-drive + IV task | standard | night fetch if a study needs it |
| **Tue 27-10** (market) | 08:30 + 10:20 + 16:00 standard · T199 census 10-26 | standard | per queue |
| **Wed 28-10** (market) | 08:30 + 10:20 + 16:00 standard | standard | per queue |
| **Thu 29-10** | 08:30 + 10:20 + 16:00 standard | standard | per queue |

Ready now (deps met): S1 **T273** (P2, commit-only, morning-safe), **T271** (P2, review/commit — owner-gated on A27; morning-safe as a test-only review until commit), **T256 step 2** after 15:30 Fri (~1.5 h, unblocks S2 T257 + T134 behind it) · S2 **T257** (once T256 step 1's live routes stand — they do — buildable now, live-check after step 2), **T272** (page test + commit) · S3 **nothing** before an A21/A24/A26 answer (safe default = keep waiting; the E5 options fetch + calendar helper are committed and ready for one night's run).

## Waits on the owner

| Item | What is needed | Safe default meanwhile |
|---|---|---|
| **A27** untracked ema-vix-forward engine + 12y study | allow S1 to review + commit (ક), or S2/owner commits (ખ) | stays untracked; repo-integrity working-tree FAIL accepted; a fresh clone would fail to boot the mounted engine (Estimated — stated, not run) |
| **A25** git remote | make `mayursavaliyams-dev/-maay-dashboard` private, or give the `ajaysavaliya8` private repo | push stays blocked (every 21:00 gate re-checks) |
| **A21 / A24 / A26** (S3) | define E4/E6, or allow the E5 options fetch now | E5 OPTIONS fetch (3,110 calls ready) + E7 not run; safe default = keep waiting |
| **A22** PC sleep | stop sleep on plugged-in power (you, or allow S1 `powercfg`, or a keep-awake feature) | nothing changed — **any market day can lose hours again**; each sleep is reported |
| **A23** subscription manager | turn LIVE on? | stays DRY-RUN |
| A2, A5, A7, A13–A15, A18 | Codex 11:47; `.env.example` values; AmiBroker key; heavyWriting; milestone INFO_ONLY; 1–3 d simulator; paid data | each stays at its safe default |

## Top 5 risks

| # | Risk | Evidence (grade) | Mitigation |
|---|---|---|---|
| 1 | Untracked ema-vix-forward engine + study sit in the tree: a fresh clone would fail to boot the mount, and the repo-integrity guard fails on the working tree | repo-integrity 10-22 17:40 + 22:3x (Measured); live route 200 with VIX 15.87 / 0 positions (Measured) | A27; until answered the file stays untracked (safe default) and the guard failure is re-reported, not hidden |
| 2 | Push never happens: public mismatch remote | 21:00 gate 10-21 + 10-22 SKIPPED at step 1, private:false + wrong remote (Measured, GitHub API) | A25; safe default = no push |
| 3 | PC sleeps in market hours and everything stops | 10-14 09:56→13:06 and 10-21 10:03–16:03 loop slots lost, cause Unknown (Verified, System/Operational logs) | A22 (owner); every loop reads Kernel-Power + run-session.log |
| 4 | Big-move-watch answers PENDING all day on the live pages until step 2 lands | /api/big-move-watch 503 PENDING by design (Measured 10-22 21:0x + 22:3x; step 2 = move-watch live values + D1 confirmed cells, ~1.5 h) | T256 step 2 after 15:30 Fri 10-23; S2 T257 live-checks then |
| 5 | The main goal fails on stocks: alerts lose money and miss stock 2X moves | official pooled PF 0.44, stock early recall 5.4 % < random; E5 underlying 16/16 NOT PROMISING (Measured) | T199 census/scorecard keep running; families stay INFO_ONLY; no re-tuning |

> Nightly plan 2026-10-22 23:0x: +3 rows (T271 P2 S1 WAITING-OWNER A27 untracked ema-vix-forward engine/study review-or-pending, T272 P3 S2 page test+commit, T273 P2 S1 commit the 10-15 perf-debt baseline).
> T256 re-pointed at step 2 (step 1 live on the 10-22 12:04 boot), T257 unblocked. IDEAS empty (nothing to triage).
> No restart (A20 already complete on the 10-22 12:04 boot — all required routes verified live this run), no push (A25 open).
