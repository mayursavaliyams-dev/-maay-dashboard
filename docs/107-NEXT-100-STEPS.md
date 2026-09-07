# 107 — The Next 100 Steps

Written 2026-09-02, grounded in what this session measured. Every claim below has
a document or a command behind it.

**Read §0 first.** A hundred-item list is an easy thing to write and a poor thing
to work from. The ordering is the content; the count is not.

---

## 0. IF YOU ONLY DO TEN

In this order. Items 1–3 decide whether items 11–100 are worth starting.

1. **Measure what a stop-loss actually fills at.** [docs/106]
2. **Wire `dte` into the live low-signal** so the base rate reaches production.
3. **Register the static IP with Upstox** so positions can be read at all.
4. **Stop the connector reporting `open/high/low` as `0`.**
5. **Run the 12-year expiry study on BANKNIFTY and SENSEX.**
6. **Add `completeness` to every stored chain snapshot.**
7. **Split routes out of `server.js`.**
8. **Ship the ASM/GSM surveillance connector.**
9. **Make a Greek with no source report `null`, not `0`.**
10. **Extend route smoke tests to POST routes with safe bodies.**

Everything after this is elaboration.

---

## BLOCK A — THE BINDING UNKNOWNS (1–10)

These are not improvements. They are questions whose answers change what the
project is.

1. **Stop-fill slippage.** docs/106 measured that a 100% stop lifts the weekly
   selling t from 2.50 to 3.68 — *assuming the stop fills at its trigger*. At 5%
   slippage the advantage is marginal; at 10% it is gone. **[UNKNOWN]** and it
   decides whether the best result in this repository is real. Measure it from
   paper fills, or from the option 1-minute candles by asking what price was
   available in the minute after a trigger was crossed.
2. **Does the low arrive early enough to trade?** docs/105's base rate is a
   ceiling because nobody can buy the day low in real time. The ~33 days of
   `data/opt-candles` can answer whether the low tends to come early or late.
3. **Vendor OI update cadence.** docs/096 flagged it: nothing knows how often
   Upstox actually moves `oi`, so nothing can say whether 5-minute capture is
   enough for OI research.
4. Whether the weekly selling edge decays — 2024 t 0.54, 2025 t 0.46, 2026 t 1.60
   (partial). Regulatory change or variance? **[UNKNOWN]**
5. Whether a portfolio-level stop beats per-contract stops. Daily bars cannot see
   the intraday aggregate path.
6. Whether `bid` on 100% of strikes is a real quote or a connector default
   (docs/096).
7. Real fill quality on the paper engines — are paper fills at mid, and how far
   is that from what a real order gets?
8. Margin per short leg. docs/104 refused to estimate return-on-capital because
   nothing here measures margin.
9. Whether ASM/GSM status materially changes option behaviour on the flagged
   underlying.
10. Whether the AI-agents probability can be recalibrated (isotonic/Platt) rather
    than abandoned — Brier 0.2969 against a coin flip's 0.25, n=121.

---

## BLOCK B — CLOSE WHAT IS HALF-BUILT (11–25)

Things built and measured that do not reach a user. **[VERIFIED]** each is
currently inert.

11. Pass `dte` from the opt-at-low caller into `LowSignal.tick()` — `baseRate` is
    `null` in production today.
12. Show the base rate on the page: *"expiry day: 56.6% of these closed at their
    low"* is the most useful sentence this feature can display.
13. Surface `deltaSrc`/`gammaSrc`/`thetaSrc`/`vegaSrc` in the chain UI so a model
    Greek is visibly not an observed one.
14. Show `expiry` and `securityId` on the chain page now that both are stored.
15. Display the calibration gate's measured numbers on the readiness page
    (`n`, Brier, per-bin) rather than only the verdict.
16. Wire `/api/watchlists/quotes` refresh cadence — deliberately absent; decide
    it rather than defaulting to `setInterval`.
17. ProPicks importer: run it against a real ProPicks export end to end.
18. Add the two Update-Log rows for the Excel workbook (INDIGRID feed correction,
    price cross-check) once the file is closed.
19. MCP: add `bot_backtest` exposing `bt-expiry-stops` output.
20. MCP: document the connection in the README.
21. Route smoke: extend to POST with safe, idempotent bodies where one exists.
22. hl-alerts: verify a full day of touch notifications end to end.
23. Gamma-blast engine: it has been forward-testing — report its record.
24. Strangle engine: same, and compare against docs/104's weekly numbers.
25. Retire or fix `/api/dhan/login` — it 502s because Dhan is not configured, and
    the project runs on Upstox.

---

## BLOCK C — DATA INTEGRITY (26–45)

The archive is the only asset here that cannot be rebuilt.

26. **Connector `open/high/low` hardcoded to `0`** — `upstox-connector.js:158,313`.
    The schema promises "unknown stays null" and this writes a number.
27. **`completeness` on every snapshot**: strike count, min/max strike, whether
    the vendor truncated. Zero mentions in `warehouse-capture.js` today.
28. **A Greek with no source should be `null`, not `0`** — flagged at the call
    site in `server.js`, deliberately deferred because it changes behaviour for
    every chart.
29. Exchange timestamps: find out whether the vendor supplies them at all.
30. Market depth beyond L1 — find out whether the plan includes it.
31. Backfill the 10 legacy days whose index close is missing from NSE.
32. Contract master + expiry calendar (docs/096 §7).
33. Corporate-action table — contract adjustments are invisible today.
34. Columnar warm tier (Parquet) for the 896 MB bhavcopy archive.
35. Retention policy for `data/raw-journal` — 3.7 MB/hour, ~31 GB/year.
36. A daily archive self-check: snapshot count, first/last timestamp, gaps.
37. Capture start at 09:15 — the scheduled task fails every morning (win32 4320).
38. Alert when a trading day's capture coverage falls below a threshold.
39. Verify `securityId` stability across days for the same contract.
40. Cross-check stored `spot` against the index close file, daily.
41. Detect and record vendor field renames — the "CNX Nifty" → "Nifty 50" class
    of defect cost 293 days silently.
42. Store the raw response bytes for chain snapshots (journal exists; confirm
    coverage).
43. Quarantine, do not delete, any snapshot that fails a quality rule.
44. Add the missing quality rules from docs/096 §11 (negative OI, `bid > ask`,
    IV discontinuity, strike/expiry mismatch).
45. Publish a one-page data dictionary generated from the code, not written by
    hand.

---

## BLOCK D — STRUCTURE AND SEAMS (46–60)

**Nine defects were found this week and all nine were in joints, none inside a
module.** [VERIFIED] This block is about the joints.

46. **Split routes out of `server.js`** (10,066 lines, 23% of the codebase). Do
    routes first — that alone creates the boundary smoke tests need.
47. Then engine wiring, then the snapshot builders.
48. A module-boundary test: no route file may import an engine directly.
49. Contract tests on each connector interface, not just the Upstox one.
50. Smoke-test POST/PATCH/DELETE routes against a disposable data directory.
51. Make `server.js` bootable with an injected data dir so tests can run a real
    instance without racing production files.
52. A startup self-check that fails loudly when a required file is missing.
53. Fail the build when a route is registered above the route guard.
54. Extend attestation to cover the running config, not only code.
55. A dependency review — 7 runtime deps; confirm each is still used.
56. Kill the duplicate stock-master (`stock-universe` vs
    `market-data/india_stock_master.json` disagreed on RELINFRA).
57. One clock. Several modules compute IST independently.
58. One cost model. `charges.js` is the production one; confirm no backtest
    reimplements it.
59. Delete `backups/` from the working tree — it is in git history already.
60. A `CONTRIBUTING`-style note recording the conventions this codebase actually
    follows (null vs zero, UNEVALUABLE vs BLOCKED, ratchets).

---

## BLOCK E — RISK BEFORE ANY LIVE PATH (61–75)

Nothing in this block is optional before an order is ever sent.

61. Register the static IP with Upstox — reconciliation is permanently
    `UNAVAILABLE` without it, and a kill switch that cannot read positions is a
    button, not a switch.
62. Implement `placeOrder` behind both keys — it currently throws, which is the
    last accidental protection in the system.
63. A hard daily-loss kill switch that flattens and refuses new entries.
64. An order-rate limiter below SEBI's 10/second registration threshold.
65. Confirm the broker tags an exchange Algo-ID (mandatory from 2026-04-01).
66. Pre-trade margin check against measured margin, not an assumption.
67. A dry-run mode that produces the exact order payload without sending it.
68. Reconciliation must run before every entry, not on a timer.
69. Position-limit enforcement per instrument and in aggregate.
70. An audit log of every order decision with its inputs.
71. A "flat everything" command reachable without a credential (`flatten.js`
    already follows this rule — extend it).
72. Alert on any disagreement between internal book and broker book.
73. Test the kill switch by firing it, on paper, monthly.
74. A staged rollout: one lot, one instrument, one strategy.
75. A written stop condition — what result makes you turn it off.

---

## BLOCK F — RESEARCH (76–90)

76. **BANKNIFTY and SENSEX** through the 12-year expiry study.
77. The stop ladder on those two.
78. Entry timing: is the open the right entry, or is 09:30 / 10:00 better?
79. A volatility-regime filter — which expiries to sit out.
80. Test whether ATM-only improves the weekly selling result.
81. Delta-based strike selection instead of fixed offsets.
82. Multi-day holds versus the single expiry-day trade.
83. Deflated significance across every variant tried, counted honestly.
84. Walk-forward the stop parameter rather than choosing it in hindsight.
85. Combinatorially purged CV on the expiry study.
86. Recalibrate the AI-agents probability and re-measure Brier.
87. Measure whether the low-signal entry beats a random entry with the same exit,
    on 12 years rather than 43 sessions.
88. Test the barbell finding on the sell side — is selling's payoff the mirror?
89. Cost sensitivity: at what brokerage does the weekly edge vanish?
90. Publish every negative result. The buying result (t = −3.27) is the most
    valuable number in the project.

---

## BLOCK G — PRODUCT AND OPS (91–100)

91. Show base rates and significance beside every displayed signal — the
    calibration blocker exists because a 0.94-profit-factor strategy stayed
    enabled for months while showing only its wins.
92. A single "what does the data say" page fed by `bot_research`.
93. Rewrite recommendation wording to research-signal language (SEBI IA/RA).
94. ASM/GSM flags on the watchlist and chain pages.
95. Daily EOD summary: what fired, what it would have made, what was skipped.
96. Alerting that distinguishes NEVER from STALE from UNKNOWN.
97. Backup and restore drill for `data/` — restore, do not just copy.
98. A second machine that can run capture if this one is down.
99. Monthly review of every ratchet in the test suite.
100. Re-run this document quarterly and delete what stopped mattering.

---

## WHAT I WOULD DELIBERATELY NOT DO

Stated because a roadmap without exclusions is a wish list.

- **More strategies or engines.** Fifteen engine modules exist; the measured
  edges are thin and mostly negative. Another engine adds surface, not edge.
- **A second broker.** Nothing is blocked by having one.
- **Paid tick data.** 896 MB of real bhavcopy is on disk and the edge question is
  not yet settled with it.
- **Live trading before Block E.** Not a schedule opinion — the gates measure
  0 of 6 passable today.
- **An LLM that predicts.** It may explain, and the numbers must come from
  measured models.
- **Tightening any stop below 50%.** docs/106: stop frequency is assumption
  exposure, and the tight rungs are the fragile ones.

---

## THE ONE SENTENCE

**The project's constraint is not features — it is that nine of nine defects this
week lived in the joints between well-tested modules, and that the single number
deciding whether its best strategy is real (stop-fill slippage) has never been
measured.** Items 1 and 46 address those two. The other 98 are downstream.
