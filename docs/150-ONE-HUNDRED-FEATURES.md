# 150 — One hundred features that are not here yet

Researched 2026-09-15 against the running inventory: 33 pages, 254 routes, 160
test suites, 49 archived high/low days, 41 candle days, six primary sources,
eleven engines. Each feature names what is **absent** (checked against the route
and page inventory), the **measurement** that says it matters, a size
(S: hours, M: days, L: weeks), and what it **needs** before it can be built
(`none` = can be started without a decision).

Grades on the "why" column: **[MEASURED]** counted this or a recent session ·
**[VERIFIED]** observed in code or data · **[OPINION]** judgement. Never merged.

Started in this session: **#41, #82, #86** (marked ▶).

---

## A. Data truth — the prices the whole system stands on

1. **Tier badge on every price** — absent: chain page shows a low with no tier. why [VERIFIED]: `hl-resolve` computes it; nothing renders it. S · needs: operator (changes numbers on screen).
2. **Invented-price repair, applied** — absent: `--repair-invented --write` never run. why [MEASURED]: 145 archived lows are simulated prices. S · needs: operator.
3. **Tick-validity guard on ingest** — absent: no check that a price sits on the 0.05 tick. why [MEASURED]: 76 of 102 invented values were off-tick; ordinary bars 0.27%. S · none.
4. **Cross-sectional sanity in the live tracker** — absent: the calls-and-puts-same-direction rule runs only in the audit. why [MEASURED]: 15 invented events reached the tracker before the source was cut. M · none.
5. **Second-vendor quarantine** — absent: Sensibull prices can still be displayed beside broker prices. why [VERIFIED]: its fetcher says "last market close". S · operator.
6. **Null-not-zero lint** — absent: ratchet covers two functions only. why [MEASURED]: `|| 0` bit four layers. S · none.
7. **Per-leg data provenance object** — absent: legs carry Greek sources but not a price source. why [VERIFIED]: `_leg` and `normalizeLeg` know it; the JSON drops it. M · none.
8. **Raw-warehouse zero backfill marker** — absent: files before 2026-09-14 hold ltp 0 for "no trade" with no flag. why [MEASURED]: 6,139 such legs on one day. S · none (marker only; no rewrite).
9. **Chain snapshot at poll cadence** — absent: warehouse samples every 5 min. why [MEASURED]: 86 snapshots/day; one-minute events fall between. M · none.
10. **BANKNIFTY/NIFTY invented-price sweep** — absent: only SENSEX was tick-checked. why [UNKNOWN]: no events found, but not sampled. S · none.

## B. High/low and candles

11. **Exchange candle reconcile for every tracked leg, scheduled** — absent: runs on demand per strike. why [MEASURED]: 28.4% legs disagreed; 0 of 10,220 reconciles succeeded until the shim fix. M · needs: today's-candles check at 09:20.
12. **Intraday candle fetch for today, verified** — absent: unknown whether Upstox serves today's option candles in session. why [UNKNOWN]. S · needs: market hours.
13. **Low→High order flag from candles** — absent: "did the high come after the low" is judged inside one tracker. why [VERIFIED]: docs/130. M · none.
14. **Inversion auto-quarantine** — absent: `IMPOSSIBLE` rows are reported, not excluded from strategy inputs. why [MEASURED]: 66 remain. S · none.
15. **Expiry-day sampling boost** — absent: poll cadence is flat all day. why [MEASURED]: expiry-day disagreement 57.5% vs 6–9%. M · none.
16. **Persisted tier history per leg** — absent: only the current tier is written. why [VERIFIED]: a low that was SAMPLED then confirmed loses its story. S · none.
17. **Candle-vs-tracker daily report in the ops status** — absent: `npm run audit:hl` is manual. why [MEASURED]: the audit found the expiry defect; nobody ran it daily. S · none.
18. **Low-of-day time-of-day histogram** — absent. why [OPINION]: every strategy is built on the low; when it forms is unmeasured here. S · none.
19. **Restart-safe verifier state** — absent: `_hlVerifier` is memory-only; restore seeds it from candles. why [VERIFIED]: the desync of 2026-08-13 and 2026-09-11. M · none.
20. **Redis mirror integrity check** — absent: Redis restore is trusted after union. why [VERIFIED]: it was a blind set until 2026-09-11. S · none.

## C. Capture and coverage

21. **Task registered "run whether logged on or not"** — absent. why [VERIFIED]: 0x800710E0 refusals; 118 min/day missed. S · operator.
22. **Capture watchdog alert into the inbox** — absent: coverage is a file, not an alert. why [MEASURED]: 32.3% slots captured, nobody was told. S · none.
23. **Morning preflight scheduled at 09:20** — absent: script exists, not scheduled. why [VERIFIED]: docs/149. S · operator.
24. **Coverage ratchet moved by evidence, not by hand** — absent: ceiling 115 is static. why [MEASURED]: drifted 116→118. S · none.
25. **Gap backfill from broker history at 15:35** — absent: missed minutes stay missed. why [VERIFIED]: Upstox serves past-day option candles (385/177). M · none.
26. **Recorder heartbeat on the dashboard** — absent. why [MEASURED]: two days at 0% capture went unnoticed. S · none.
27. **Weekend/holiday awareness in every poller** — absent: only the reconcile checks tradingDay. why [MEASURED]: 1,894 attempts for one Sunday. S · none.
28. **Exchange holiday calendar module** — absent: three ad-hoc holiday sets exist in backtests. why [VERIFIED]: `backtest-real/expiry-days.js`, `backtest-tv/run.js`. M · none.
29. **Capture SLA per instrument** — absent: coverage is global. why [OPINION]: SENSEX expiry days are where the loss is. S · none.
30. **opt-candles retention decision** — absent: 41 files over a cap of 40, deletion refused. why [VERIFIED]: log line every restart. S · operator.

## D. Primary sources and the F&O monitor

31. **SEBI orders → governance lane with a monthly attribution report** — built, unattributed 30/30 on one evening. why [UNKNOWN]: how often an F&O name appears. S · time.
32. **BSE category map, observed** — absent: rows surfaced, never classified. why [VERIFIED]: docs/148. M · data.
33. **BSE wider scope** — absent: candidate symbols only. S · operator.
34. **Filing-category worklist on the page** — absent: `mapping.unmapped` is JSON only. S · none.
35. **NSE deals → F&O gate report** — absent: how many of 257 deal events are F&O is not shown. S · none.
36. **openFDA firm ↔ symbol table** — absent: whole-name match only; pharma subsidiaries miss. why [MEASURED]: 0 of 50 attributed. M · data.
37. **RBI macro lane resolution** — absent: lane 6 has no symbol rule by design. L · design decision.
38. **Rate-limit ledger per host** — absent. why [UNKNOWN]: limits untested under hourly poll. S · none.
39. **Source freshness on lane cards** — absent: `lastOkAt` is in JSON only. S · none.
40. **Media-vs-filing lead time** — absent: docs/137 asked how much earlier filings arrive; never measured. M · data.

## E. Outcomes and calibration

▶41. **Honest calibration table for the buy-low call** — absent: bands only in a document. why [MEASURED]: stated 0–9% hit 75.8%. S · none. *(added: `/api/opt-at-low/calibration`)*
42. **Stop-before-target ordering in outcomes** — absent: "hit" is touch-only. why [UNKNOWN]. M · none.
43. **Fill realism on outcomes** — absent: no spread or slippage on the touch. why [MEASURED]: buy-low net −₹36.4/trade came from costs. M · none.
44. **First forecast row from an agent** — absent: 0 forecasts ever. why [VERIFIED]: model off. S · operator (model flag).
45. **Per-agent hit rates once ≥30** — built in `fo-calibration.report`, never reached. — · data.
46. **Outcome ledger retention by day, not 1,000 rows** — absent: cap is row-count. why [MEASURED]: 1,000 rows span two days. S · none.
47. **Signal-outcomes P&L beside its calibration** — absent: 70% calibrated and −₹1,295 shown on different screens. S · none.
48. **Confluence-weights post-mortem** — absent. why [MEASURED]: 28.6% win, −₹24,566, unexamined. M · none.
49. **Probability recalibration table lookup** — absent. why [MEASURED]: level off by 60–70 points; ordering right. M · needs 30 days.
50. **Outcome ledgers in the paper audit** — absent: `bt-paper-audit` covers four engines, not the signal ledgers. S · none.

## F. Strategy research

51. **Buy-low re-run on clean capture** — absent: measured on 61% coverage. M · needs 40 clean sessions.
52. **Expiry-day OTM collapse base rate** — absent: docs/130 sampled two expiries. S · data.
53. **Selling-side evidence re-checked with DSR** — partly (docs/104). S · none.
54. **Regime split for every backtest** — absent. why [OPINION]: memory `project_strategy_research`. M · none.
55. **Cost model as one module** — absent: costs are per-backtest constants. S · none.
56. **Look-ahead lint across `bt-*.js`** — partly (`bt-lookahead-sweep`). S · none.
57. **Paper-ledger plausibility as a live guard** — absent: the fossil was found by an audit, not blocked at write. M · none.
58. **Trade-size sanity (Math.max(1) lot)** — absent: memory says sizing forces ≥1 lot. S · none.
59. **Strategy retirement rule** — absent: losing engines stay ON. why [MEASURED]: three ledgers negative, all enabled. — · operator.
60. **Single-stock chain in backtests** — absent: stock chains are live-only. L · data purchase.

## G. Risk, execution, live readiness

61. **Static-IP registration** — absent. why [VERIFIED]: every account API 401. — · operator.
62. **Broker position reconciliation** — blocked on 61. M.
63. **Stop measured against a timestamped price** — memory `project_live_trading_readiness`. M · none.
64. **Live gate scorecard on the readiness page** — absent as a single number. S · none.
65. **Order-path chokepoint count on dashboard** — absent: test-only. S · none.
66. **Kill-switch drill log** — absent. S · none.
67. **Margin model vs broker margin** — blocked on 61.
68. **AmiBroker bridge auth** — absent: default key. why [VERIFIED]: memory. S · operator (key).
69. **Paper→live promotion checklist as code** — absent. M · none.
70. **Daily loss cap across engines, unified** — absent: per-engine only. M · none.

## H. Operator surfaces

71. **Data-truth dashboard tab** — absent: tiers, inversions, invented events, capture in one place. M · none.
72. **Sources panel on the monitor page** ▶ *(added, compact)*. S.
73. **"What changed since restart" panel** — absent: fixes in code vs running are invisible. S · none.
74. **Inbox unread badge on the rail** — absent. S · none.
75. **Lane detail shows attribution counts** — absent. S · none.
76. **Chain page `hlTier` badge** — needs #1.
77. **Preflight results page** — absent: CLI only. S · none.
78. **Doc index page** — absent: 219 docs, 10 colliding numbers. S · none.
79. **Mobile-safe read-only status page** — absent. M · opinion.
80. **Per-page "last data at" stamp** — absent on most pages. S · none.

## I. Tests, ratchets, repository

81. **Doc-number collision ratchet** ▶ *(added)*. why [MEASURED]: ten numbers used twice, three of them this week.
82. **Unvalidated-JSON-read ratchet to zero** — 13 remain (server.js 10). M · none.
83. **Raw-write ratchet to zero** — 10 remain. M · none.
84. **Silent-catch ratchet to zero** — 112 remain. L · none.
85. **Comment-aware pattern tests** — partly. S · none.
86. **Fixture-drift check** (a fixture must match the real file's shape) — absent. M · none.
87. **Live-probe tests marked UNEVALUABLE offline** — done for four; extend. S · none.
88. **Ratchet baseline argued in-file** — convention, not enforced. S · none.
89. **Estate CRLF fixture** — operator.
90. **Commit cadence** — 95+ files uncommitted. — · operator.

## J. Operations and observability

91. **First-success log for every reconcile-like path** — done for hl-reconcile; extend to feeds. S · none.
92. **Structured log lines (JSON) for the truth events** — absent. M · none.
93. **Restart marker in every ledger** — absent: a restart is invisible in data. S · none.
94. **Process start time on the status route** — absent. S · none.
95. **Scheduled-task health on the readiness page** — absent: docs/149 found two failing tasks by hand. S · none.
96. **Redis reachability on status** — absent. S · none.
97. **Disk growth per data dir** — absent: 2.2 GB and rising. S · none.
98. **Config-override drift check** — partly (`server-config-overrides.test`). S · none.
99. **Backup/restore drill** — absent. M · operator.
100. **A single `npm run truth`** — absent: hl audit, paper audit, preflight, ratchets are separate commands. S · none.

---

## What this list is not

It is not a promise and not a ranking by value. Sixty-one items need no
decision and could start tomorrow; the rest wait on the operator actions listed
in docs/146 §J or on data that only time produces. The three marked ▶ were built
in the same session as this document.
