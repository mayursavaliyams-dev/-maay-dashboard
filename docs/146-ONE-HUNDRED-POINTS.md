# 146 — One hundred points: where ANTIGRAVITY PRO stands, and what comes next

Compiled 2026-09-14 (evening). Every point is graded. Grades never merge:
**[MEASURED]** counted this session · **[VERIFIED]** read in code, data or a live
call · **[OPINION]** judgement · **[UNKNOWN]** not established. A number with no
grade does not appear here.

Ten sections of ten. Within each section the order is severity, highest first.

---

## A. Option price truth

1. **[MEASURED]** 145 archived SENSEX day lows are invented prices from the
   simulated chain; `bt-hl-audit.js --repair-invented` lists them and writes
   nothing. Operator decision pending.
2. **[VERIFIED]** The invented chain came from `option-analyzer.js`
   `Math.max(5, … Math.random() …)`; every OTM leg was exactly 5.00.
3. **[MEASURED]** 76 of 102 non-5.00 invented values were off the 0.05 tick,
   against 0.27% of ordinary bars. They could not have traded.
4. **[VERIFIED]** As of today no route in `server.js` calls
   `optionAnalyzer.initialize` for a live answer; the one remaining call is the
   comment marker in the afternoon-engine note.
5. **[VERIFIED]** The SENSEX afternoon engine's gamma multiplier was fed from that
   random chain on every tick; it now receives `null` (multiplier 1.0).
6. **[MEASURED]** The live broker chain passed every structural check on 90 legs:
   no zero or null LTP, no crossed bid/ask, no negative OI, no duplicate strike.
7. **[MEASURED]** SENSEX carried 3 legs with no bid/ask and NIFTY 4 legs with IV
   outside 0–300; both are absent-data cases, not price errors.
8. **[VERIFIED]** `_leg` in the connector already returns null for missing
   intraday OHL; the rest of the pipeline is now aligned with it.
9. **[OPINION]** A second SENSEX vendor (Sensibull, "last market close") on one
   page beside the broker's live chain will confuse a reader; keep one for
   display, label the other.
10. **[UNKNOWN]** Whether BANKNIFTY or NIFTY ever carried invented prices via
    another path. No events were found in 41 days, but only SENSEX was sampled
    for tick validity.

## B. High/low mapping

11. **[MEASURED]** Inversions (high < low): 0 today, 0 on 2026-09-11 after the
    verifier-seed fix, 66 remaining on older days, all before 2026-09-04.
12. **[VERIFIED]** The seed fix runs in the restarted process; the ratchet in
    `hl-resolve.test.js` fails if a newer inverted day ever appears.
13. **[MEASURED]** 10,220 attempts to confirm a high/low against an exchange candle
    produced 0 successes before today's shim fix.
14. **[VERIFIED live]** Upstox returns one-minute candles for option keys on past
    days: 385 for `NSE_FO|47215`, 177 for `BSE_FO|888809` (2026-09-11).
15. **[UNKNOWN]** Whether Upstox returns *today's* option candles during market
    hours; the intraday endpoint was empty after the close.
16. **[VERIFIED]** `hl-resolve` now rates a candle-restored record `SAMPLED`, not
    `EXCHANGE_RECONCILED`; those candles were the tracker's own polls.
17. **[VERIFIED]** The tier of a high/low pair is the weaker side, so a confirmed
    high never launders an unconfirmed low.
18. **[MEASURED]** Redis restore used to overwrite the candle-derived range at every
    boot; it now takes the union and seeds the verifier.
19. **[VERIFIED]** `data/opthl` rows now carry a `tier` field; the 47 files written
    before 2026-09-11 do not.
20. **[OPINION]** Until point 15 is settled, no low should be described to the
    operator as exchange-confirmed.

## C. Candles, warehouse and capture

21. **[MEASURED]** `data/opt-candles` is built from polled LTP, not from the
    exchange; it is one source, not an independent check.
22. **[MEASURED]** Raw warehouse SENSEX 2026-09-10: 18,453 real LTPs, 6,139 zeros,
    4 nulls. Zeros were "no trade" stored as a price.
23. **[VERIFIED]** From the next restart the warehouse stores price columns of 0 as
    null; OI and volume keep a real 0.
24. **[VERIFIED]** Existing warehouse files are write-once and were not rewritten.
25. **[MEASURED]** The raw chain layer holds 86 snapshots a day (five-minute
    cadence); a one-minute event can fall between two of them.
26. **[MEASURED]** Capture success across 25 recorded days is 32.3% of attempted
    slots; one day exceeded 90%.
27. **[MEASURED]** The market open is missed by 118 minutes a day on average,
    against a ceiling of 115; the ratchet fails and was not raised.
28. **[VERIFIED]** The 08:50 scheduled task runs only while the user is logged on
    (`docs/113` §2). Operator action.
29. **[MEASURED]** `data/opt-candles` holds 41 files against a cap of 40; deletion
    is refused by policy, so nothing is lost, and the log says so.
30. **[OPINION]** Capture is the single prerequisite no purchase can replace; every
    strategy here is built on the day's low, and the low forms in the morning.

## D. Strategy evidence

31. **[MEASURED]** Three trustworthy paper ledgers total −₹11,881: strangle −5,272,
    trend-ride −2,952, gamma-blast −3,657.
32. **[MEASURED]** The AI-agents ledger is withheld: 38 of 128 rows share entry,
    strike, minutes and probability across 26 days. That is the fossil.
33. **[MEASURED]** Buy-low + trail: −₹36.4 a trade over 5,681 backtested trades;
    five of six variants gross-positive, all six net-negative.
34. **[MEASURED]** NIFTY directional: PF 0.94 over 1,200 real-data trades.
35. **[MEASURED]** The weekly expiry-sell result fails the Deflated Sharpe bar
    (0.79 against 0.95) once ten trials are declared.
36. **[MEASURED]** The buy-low ceiling on 86,969 near-ATM option-days: 1.5x reached
    on 43.4% with perfect foresight of the low.
37. **[MEASURED]** `signal-outcomes` is well calibrated (stated 60–79%, observed
    71–73%) and still net −₹1,295 over 47 rows.
38. **[MEASURED]** `confluence-weights`: 26 wins, 65 losses, net −₹24,566.
39. **[VERIFIED]** `BUYLOW_ENGINE_ENABLED` is true in overrides and read by no boot
    path; both ledgers are still absent. It has never traded.
40. **[OPINION]** No strategy here has evidence for live trading, and the measured
    ones argue against option buying.

## E. Outcome ledgers and calibration

41. **[MEASURED]** `opt-low-outcomes`: 1,000 rows, 678 pending, 56 now marked
    NOT_A_TEST since the resolver fix went live.
42. **[MEASURED]** Before the fix, 292 of 394 resolved rows were "hits" whose entry
    was already past target1 when written.
43. **[MEASURED]** On the 102 genuine tests the stated probability is ordered
    correctly and understated by 60–70 points.
44. **[MEASURED]** 98 of those 102 were labelled AVOID; 84% reached target1.
45. **[MEASURED]** The ledger covers two days; its own test fails on purpose at 30
    days to force a real calibration check.
46. **[VERIFIED]** The F&O forecast ledger files do not exist; no forecast has ever
    been recorded or scored.
47. **[VERIFIED]** The F&O scan runs hourly on the 60-second tick (`FO_SCAN_EVERY_TICKS`, server.js). This point and `docs/137` task 2 originally said it had no timer; that was wrong, and was corrected on 2026-09-14 evening.
48. **[UNKNOWN]** Whether "hit target1" survives execution: fills and stop-first
    ordering are not resolved.
49. **[OPINION]** Thirty resolved days is the minimum before any probability is
    shown as a number to the operator.
50. **[OPINION]** Recalibration should be a table lookup on observed rates, not a
    change to the model.

## F. F&O monitor and primary sources

51. **[MEASURED]** All ten lanes read Tier-B media: 21,820 items over 60 days from
    five outlets.
52. **[VERIFIED live]** NSE corporate announcements work (20 filings, 11 symbols);
    the connector is built and feeds the lanes with tier A1.
53. **[VERIFIED live]** SEBI RSS (30 items), RBI RSS (10 + 10), NSE bulk/block
    deals (123 + 2 + 92), NSE circulars (268), openFDA India recalls (280) all work
    without an account.
54. **[VERIFIED live]** BSE announcements work only per scrip; market-wide returns
    two bytes.
55. **[MEASURED]** SEBI's feed is a rolling window of 30 and RBI's of 10; a nightly
    batch will silently lose events. Needs a seen-id store.
56. **[VERIFIED live]** Single-stock option chains work on the existing Upstox
    subscription (RELIANCE 40 strikes, TCS 44, ABCAPITAL 26, 360ONE 21); lane 9's
    "largest gap" was a three-entry table.
57. **[VERIFIED]** Filing categories are mapped only where observed; unknown ones
    become a counted worklist, never a guessed class.
58. **[MEASURED]** The NSE session cookie can hang instead of refusing; it is now
    dropped on every failure.
59. **[UNKNOWN]** Rate limits on any of these hosts under a market-hours poll.
60. **[OPINION]** The primary-source connectors are worth more than any new lane;
    build SEBI with the seen-id store next.

## G. Model layer

61. **[VERIFIED]** The operator has no Anthropic API key; the correct setting is
    `CLAUDE_AI_ENABLED=false`. Earlier advice to "replace the key" was wrong.
62. **[VERIFIED]** With the flag true, every model-driven lane reports a 401, not
    "disabled".
63. **[VERIFIED]** The clamp is sound: the model proposes, `clampStance` disposes,
    and CANCEL is never clamped away.
64. **[VERIFIED]** Agent 9 is computed, not model-driven, by design.
65. **[MEASURED]** Model calls this run: 0. Readings reused: 0.
66. **[OPINION]** Numeric forecasting is not a job for a language model; the daily
    archive does not even contain intraday ordering to learn from.
67. **[OPINION]** The model's real use here is turning text into falsifiable
    statements with an invalidation condition.
68. **[UNKNOWN]** Whether any lane's stance would change outcomes; nothing has
    been scored.
69. **[VERIFIED]** The calibration gate refuses to publish a hit rate below 30
    resolved rows.
70. **[OPINION]** Keep it off until a forecast ledger exists; a dead key reported
    as "on" cost two days of misreading.

## H. Broker, orders and live readiness

71. **[VERIFIED]** `TRADE_MODE=paper`; the bot has never placed a real order.
72. **[VERIFIED]** Upstox market-data endpoints return 200; account endpoints
    return 401 because of a static-IP restriction. Do not replace the token.
73. **[VERIFIED]** Seven order paths exist; the live-supervisor inventories them
    and the chokepoint test counts controlled and uncontrolled ones.
74. **[MEASURED]** The estate test finds five order-capable credentials in `.env`
    and records only presence and length.
75. **[VERIFIED]** `.env` is now LF; the estate test's CRLF precondition fails for
    that reason alone. The scanner itself works on the current file.
76. **[VERIFIED]** The AmiBroker bridge accepts signals with the default key and
    `forceEntry` ignores auto-enabled (memory: `project_amibroker_bridge_gaps`).
77. **[UNKNOWN]** Broker-side reconciliation of positions, blocked on the static IP.
78. **[OPINION]** No strategy clears a live gate; live readiness is a governance
    question before it is a code question.
79. **[OPINION]** The estate test should use a synthetic CRLF fixture; it needs
    approval because it is a security test.
80. **[OPINION]** Stop-loss timestamps must be measured against a price with a
    time before any live discussion.

## I. Tests, ratchets and repository hygiene

81. **[MEASURED]** Suite: 156 files, 155 pass; the one failure is capture coverage.
82. **[MEASURED]** Four suites read UNEVALUABLE when no server is running; they
    are never counted as passing.
83. **[VERIFIED]** The test runner redirects runtime ledgers; the
    `no-test-writes-production` guard passes at 17 assertions.
84. **[MEASURED]** `data/alerts-inbox.json` now holds 0 rows; the 20 test rows
    seen on 2026-09-11 are gone. Who cleared it is not recorded.
85. **[MEASURED]** Two silent catches were added and then made to speak today; the
    silent-catch ratchet holds.
86. **[VERIFIED]** Three of my own assertions were proven wrong today and corrected
    with the proof inline (comment counting, route call count, ratchet ceiling).
87. **[MEASURED]** 88 files are uncommitted since commit `06a2220`.
88. **[VERIFIED]** Doc numbers 125, 128, 130, 132 and 134 each exist twice, from
    two sessions numbering independently.
89. **[VERIFIED]** `git stash` on this machine converts LF to CRLF
    (`core.autocrlf=true`); it broke six banner tests once and was reversed.
90. **[OPINION]** Every fix this week that mattered was found by a ratchet or a
    live probe, not by reading code; keep adding both.

## J. Operator actions and next work

91. **Restart the bot.** Ten fixes are in code, none in the running process.
92. **Decide on `--repair-invented --write`** for the 145 lows; `wasLow` is kept.
93. **Re-register the 08:50 task** to run whether or not the user is logged on.
94. **Set `CLAUDE_AI_ENABLED=false`** until a forecast ledger exists.
95. **Approve the estate-test CRLF fixture** change.
96. **Approve routing the four page readers through `hl-resolve`;** it changes
    numbers on screen.
97. **Choose BSE scope:** all 210 symbols, a watchlist, or NSE-hit symbols only.
98. **Build the SEBI connector with a seen-id store** (my next step if approved).
99. **Check the option-candle reconcile during market hours** and record the
    first EXCHANGE_RECONCILED leg in the log.
100. **Commit the tree** once the restart has been observed working; 88 files sit
     on one machine.
