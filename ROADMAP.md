# ROADMAP — next 7 days (Mon 2026-10-12 → Sun 2026-10-18)

Written by the S1 nightly plan job (first run, 2026-10-11 ~22:00 IST). Task IDs are rows in TASKS.md.
Goal every task serves: catch 2X/5X option moves early and honestly, with measured accuracy (PF after costs, n,
vs random), plus reliability, safety and clear UI.

Rules applied: 12–16 Oct are trading days (config/market-holidays.json; next holiday 2026-10-20).
09:15–15:30 = monitoring / WAITING-MARKET / read-only work only (no restart unless P0, no risky refactor,
S2 does not break live pages). 16:00 Mon–Fri = PERF-DEBT batch slot. Sunday 11:00 = weekly research.
PROPOSED rows (T61–T65) start only after an owner "હા" in APPROVALS (A8–A12; default ના).

## Day plan

| Day | S1 (backend) | S2 (UI) |
|---|---|---|
| Mon 12-10 (market) | 08:15 token check (new) · 08:30 pre-market · market: monitoring + T36 read-only log check · **after 15:30 top priority: T37 alert scorecard → T39 2X/5X caught vs missed → T38 silence alerts not better than random** · then T47, 16:00 slot moves after these · alert noise cap live after evening restart | market: T49 (fo-analyst fix + commit T23, T25–T30), T52 · evening T50, T51 (after S1 restart), T31 |
| Tue 13-10 (market) | market: T48 check graded gap, monitoring · after close T37 scorecard · 16:00 T46 PERF batch 3 · evening T39 capture census | market: T53 contrast · evening T54 (after T37), T31 |
| Wed 14-10 (market) | market: monitoring, collect T37/T39 day 2 · after close T45 mute deliver-only (characterization first) · 16:00 next PERF batch (row added by nightly) · evening T41 Reddit | T55 (after T39), T58 (after T45), T31 |
| Thu 15-10 (market) | market: monitoring · after close T38 quiet alerts (needs T37 n ≥ 30 per rule) · 16:00 PERF batch · evening T13 spot scale, then T20 PLAN-B A | T54 finish, T53 finish, T31 finish |
| Fri 16-10 (market) | market: monitoring · after close T42 Phase 8 report · 16:00 PERF batch · evening T43, T44, T15 | T56 (after T43), T57 (after T44), T60 (after T15) |
| Sat 17-10 | T17, T18, T19, T22, T21 (capped run), T36 boot log code · 20:57 re-create session crons (7-day expiry) | T59 (after T36), review / phone screenshots |
| Sun 18-10 | 11:00 weekly research: 5-session alert scorecard + capture recall (T37/T39), T20 result, decide next PERF tier · T16 only if A5/A6 answered | buffer: finish REVIEW rows, ui tests |

## Top 5 risks

| # | Risk | Evidence (grade) | Mitigation |
|---|---|---|---|
| 1 | Alerts are mostly noise and misses are not measured — the owner may trust alerts that do not catch 2X moves | 10-09: 1,290 alerts, 913 with outcome, **1** reached 2X, 122 hit −30% SL; 6 P1/P2 rules have 0 outcomes; Phase 4: 0 families pass, best PF 0.81 (Measured) | T37, T39, T38, T42, T20 |
| 2 | Bot restarts by an unknown cause (and token expires 10:27 on Monday) | restart ~21:05 10-11 not by S1 (PROGRESS-S1 21:10); /api/health hoursLeft 12.9 at 21:3x (Measured) | T36, 08:30 pre-market check |
| 3 | Public GitHub repo + repo-default AmiBroker key | A6: GitHub API private:false; A7 key fingerprint = default (Verified) | owner A5/A6/A7; T16 stays BLOCKED (no push) |
| 4 | Slow routes make live pages stale during market hours | /api/regime 6.7 s, /api/event-filter 6.7 s, /api/confirmed-signals 6.1 s, /api/gex/nifty 3.1 s on an idle Sunday bot; route-smoke flaky (Measured) | T40 |
| 5 | Uncommitted UI work and 2 red suites block the perf ratchet | T23, T25–T30 uncommitted; npm 279/281: fo-analyst (news-diagram.html guard) + ema-scanner (ui-autochart test reference) FAIL; baseline 322 not committed (Measured) | T49, then S1 baseline commit |

Also watched: TRENT/VEDL/LICI spot on a different scale (141 sessions, T13); SENSEX stop moved on stale LTP (T32);
Reddit lane 16/16 blocked (T41); outlook edge:false (T48).


> Owner change 2026-10-11 21:45: T37/T39/T38 moved to Monday after 15:30 (top priority after T36); P2 trade-alert cap 30/day (score ≥ 9 above) built tonight; Phase 4 table goes into the 07:30 note; 08:15 token check added. A8/A12 = TODO (backtest first, INFO_ONLY); A10 conditional; A9/A11 = ના.

> Nightly plan 22:55 (delta run, first full run 21:35): T32, T36, T45 DONE tonight; T59 unblocked (/api/boot-reasons); T58 likely closable. No new PROPOSED (today already 6 approval rows A8–A13). Queue: S1 23 TODO, S2 10 TODO (≥ 5 each). Monday S1 order unchanged: 08:15 token check → 08:30 pre-market → market monitoring → after 15:30 T37 → T39 → T38 → 16:00 slot T14.
