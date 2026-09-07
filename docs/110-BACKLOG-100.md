# 110 — Ranked Backlog of 100 Changes

Written 2026-09-02 after inspecting `git status`, `pop-seller.js` (733 lines),
`public/pop.html` (694), `strangle-engine.js` (541), `execution-engine.js` (856),
`risk-guard.js` (263), `server.js` (10,117) and the existing tests.

**Nothing has been edited.** This is the proposal.

Grades: **[VERIFIED]** inspected and confirmed · **[MEASURED]** a number from a
command · **[OPINION]** judgement. Never merged.

---

## 0. WHAT THE INSPECTION FOUND

Four findings that reorder the backlog. Each was read in the source, not assumed.

### F1 — Auto paper can duplicate an open structure [VERIFIED]

`/api/pop/auto-paper` builds a deterministic `autoKey`
(`alertId` or `day|inst|legKey`), passes it to `sellPoP()`, and `sellPoP()` stores
it — **and nothing ever checks it.** `sellPoP` ends in an unconditional
`_book.push(pos)`. Re-firing the same Pine alert opens the same structure again.

This is the stated first priority and it is currently unenforced.

### F2 — A refused leg leaves earlier legs open, and reports BLOCKED [VERIFIED]

`/api/pop/auto-paper` opens legs in a loop:

```
for (const leg of structure.legs) {
  const result = popSeller.sellPoP({...});
  if (!result.ok) return res.status(403).json({ ok:false, action:'BLOCKED', ... });
  positions.push(result.position);
}
```

If leg 1 opens and leg 2 is refused, **leg 1 stays in the book and the caller is
told `BLOCKED`**. A two-leg strangle becomes a naked short while the response says
nothing happened. The project already holds the opposite discipline elsewhere —
`test/execution-layer.test.js` asserts *"one failed leg makes the whole run
PARTIAL, not a success with a footnote"*. This is that defect inverted, and it is
more dangerous.

### F3 — Paper-only IS enforced on the auto path [VERIFIED]

`/api/pop/auto-paper` hardcodes `tradeMode: 'paper'`, and `sellPoP` refuses live
without both `POP_LIVE_ENABLED` and `confirmLive`. Covered by
`test/pop-seller.test.js` (124 assertions). **No change needed** — it is on the
list only to be pinned harder.

### F4 — The recorded fields are nearly complete, with one real gap [VERIFIED]

A position records `source`, `auto`, `autoKey`, `inst`, `lot`, `lotSource`,
`premium`, `pop`, `creditCollected`, `mode`, `status`, `openAt`. The gap is
**`legs`**: `sellPoP` opens one leg at a time, so a two-leg structure becomes two
independent rows with no field saying they belong together. `autoKey` is the only
thread, and it is not indexed or validated.

---

## BATCH 1 — SAFETY (1–12) · start here

1. **Refuse a duplicate `autoKey` while any position under it is OPEN.** Return
   `action: 'DUPLICATE'` with the existing ids. (F1)
2. **Make the auto-paper route atomic**: validate every leg before opening any,
   then open them together. (F2)
3. If an open still fails mid-way, **unwind what opened** and report
   `action: 'PARTIAL_UNWOUND'` naming each leg — never `BLOCKED`.
4. Add `structureId` to every position opened by one auto call, so the legs of a
   structure are joinable without parsing `autoKey`. (F4)
5. Add `legIndex` and `legCount` so a half-open structure is visible in the book
   itself, not only by counting rows.
6. Refuse an auto call whose `structure.legs` is empty or has one leg where the
   named structure implies two.
7. Cap auto-paper opens per `autoKey` per day at one, counted from the book.
8. Cap total open auto structures per instrument; refuse past it with a reason.
9. Assert `tradeMode: 'paper'` at the route in a test that fails if the literal
   is ever changed. (F3, pin harder)
10. Refuse an auto open when the instrument registry has no verified lot — already
    done in `sellPoP`; assert it at the route.
11. Reject an `autoKey` longer than the stored slice (currently truncated to 200
    silently — two different alerts can truncate to the same key).
12. Log every refusal with its reason to the paper ledger, not only to the
    response.

## BATCH 2 — PAPER LEDGER INTEGRITY (13–24)

13. Never let `_saveBook()` write fewer rows than it read without saying so.
14. A book that fails to parse must refuse to save over itself (the
    `watchlists.js` pattern).
15. Record `closedBy` — manual, auto, expiry, unwind.
16. Record `exitReason` on every close.
17. `pnl` must record the lot it used, not just the number.
18. Add a ledger integrity check: every OPEN position has a verified lot and a
    non-null premium.
19. Refuse a close whose `exitPremium` is negative.
20. Distinguish a genuinely empty book from an unreadable one in `getBook()`.
21. Daily ledger snapshot to `data/` with a date-stamped filename.
22. A ledger reconciliation report: open rows vs structures vs autoKeys.
23. Never renumber `id` on load — an id that changes breaks every stored
    reference.
24. Assert the book survives a process restart with identical ids.

## BATCH 3 — POP SELLER (25–38)

25. Show the PoP that was used at open, beside the PoP now.
26. Record the `marketProfile` and `effectiveMinPoP` on the position, not just in
    the response.
27. Refuse an auto open when the measured PoP is below `effectiveMinPoP`.
28. Record the spot at open.
29. Record time-to-expiry at open, so a position can be aged correctly.
30. Flag any position whose short leg is uncovered as `definedRisk: false` in the
    data, not only in the UI. (see Batch 5)
31. Surface `lotSource` on screen — caller-supplied vs registry is a trust
    difference.
32. Auto-close paper positions at expiry rather than leaving them OPEN forever.
33. A staleness marker when a position's premium has not updated.
34. Per-structure P&L, not only per-leg.
35. Max adverse excursion per position, from the H/L tracker.
36. Refuse to open when the same strike/type is already short under a different
    autoKey.
37. Warn when total short delta crosses a threshold.
38. Record the `source` string on the structure as well as the leg.

## BATCH 4 — WEBHOOK / PINE (39–46)

39. Reject a webhook payload with no `alertId` — the fallback key
    (`day|inst|legKey`) collides across a re-alert on the same legs.
40. Rate-limit the auto-paper route per `autoKey`.
41. Record the raw webhook body, hashed, for audit.
42. Validate every numeric field before it reaches `sellPoP`.
43. Reject a payload whose instrument is not in the registry.
44. Version the payload schema and refuse unknown versions.
45. A replay endpoint that shows what a payload *would* do, opening nothing.
46. Assert the webhook cannot reach any live path, by route inspection.

## BATCH 5 — DASHBOARD (47–60)

47. **One AUTO PAPER status chip with the five states**: `ARMED`, `OPEN`, `DONE`,
    `WAIT`, `BLOCKED`. The vocabulary exists in `public/pop.html`
    (ARMED×3, OPEN×3, DONE×3, WAIT×2, BLOCKED×1) but is not one component with
    one source of truth. [MEASURED]
48. Show `DUPLICATE` distinctly from `BLOCKED` once (1) lands.
49. Show which `autoKey` is currently armed.
50. Group legs by `structureId` in the positions table.
51. Show a half-open structure in red, with the missing leg named.
52. Keep the existing UNDEFINED RISK banner and extend it to the auto path —
    it exists at `pop.html:398`, `:560`, `:651` and covers manual structures.
53. Show `lotSource` and `definedRisk` per row.
54. Show the ledger's last write time.
55. Distinguish "no positions" from "book unreadable" on screen.
56. Sortable columns, following the `capture.html` pattern added 2026-09-02.
57. A one-line "why is nothing opening" explainer driven by the refusal reasons.
58. Show effective vs configured `minPoP`.
59. Keep the page inside one screen — `tools/ui-measure.js scroll pop.html`.
60. No colour-only status; every state carries a word.

## BATCH 6 — DATA CAPTURE (61–72)

61. Fix the 09:15 capture start (scheduled task fails win32 4320).
62. `completeness` on every stored chain snapshot.
63. Stop the connector writing `open/high/low: 0` — `upstox-connector.js:158,313`.
64. A Greek with no source should be `null`, not `0`.
65. Collect expiry-day option candles deliberately — only 18 NIFTY stop triggers
    exist on expiry days. [MEASURED, docs/108]
66. Daily archive self-check: snapshot count, first/last timestamp, gaps.
67. Alert when a day's capture coverage falls below a threshold.
68. Detect vendor field renames (the "CNX Nifty" → "Nifty 50" class).
69. Cross-check stored spot against the index close file daily.
70. Retention policy for `data/raw-journal` (~31 GB/year).
71. Backfill the 10 legacy days with no index close.
72. Quarantine rather than delete anything failing a quality rule.

## BATCH 7 — RISK CONTROLS (73–82)

73. A daily paper-loss limit that halts new auto opens.
74. Per-instrument open-structure cap enforced in `risk-guard.js`.
75. Total short-premium cap.
76. Refuse auto opens within N minutes of the close.
77. Refuse auto opens on a day flagged by the event-risk filter.
78. A kill switch for auto paper alone, separate from the engines.
79. Record every risk refusal with its rule id.
80. Assert the risk guard is consulted before `sellPoP`, not after.
81. Surface which rule blocked, on screen.
82. Monthly kill-switch drill, on paper.

## BATCH 8 — TESTS (83–92)

83. Duplicate `autoKey` is refused while open. (1)
84. A refused second leg unwinds the first. (2, 3)
85. Legs of one call share a `structureId`. (4)
86. The route's `tradeMode: 'paper'` literal is pinned. (9)
87. Truncated `autoKey` collision is refused. (11)
88. A corrupt book is not overwritten. (14)
89. Ids survive a restart. (24)
90. The five dashboard states each render. (47)
91. `pop.html` does not scroll. (59)
92. Route smoke extended to POST with safe bodies.

## BATCH 9 — DOCS / EVIDENCE (93–100)

93. Record the forward-test rules for auto paper before it runs.
94. A weekly forward-test report: opened, refused, and why.
95. Publish the refusal-reason taxonomy.
96. Document `autoKey` construction and its collision modes.
97. Keep docs/104–109 cross-linked as one evidence chain.
98. A page listing every retracted claim (docs/106 is the first).
99. A README section on what "paper" guarantees and does not.
100. Re-run this backlog monthly and delete what stopped mattering.

---

## THE FIRST TEN, AND WHY THESE TEN

Items **1, 2, 3, 4, 5, 9, 11, 83, 84, 85** — Batch 1 plus their tests.

They are the ten because F1 and F2 are the only findings where **the system can
currently do something it is not supposed to do**: open a duplicate structure, and
leave a naked leg open while reporting that nothing happened. Everything else on
this list is an improvement; these two are defects.

They are also the safest ten: all confined to one route and one function, all
paper-only, none touching a live path, engines, capture or the archive.

**Not in the first ten, deliberately:** anything in Batches 6 and 7. Data capture
and risk limits matter more in the long run, but they touch running processes and
shared files, and doing them first would mix a defect fix with a behaviour change.

---

## WHAT I WILL NOT DO IN THIS WORK

- Enable live trading or change `TRADE_MODE`.
- Place a broker order.
- Touch the 15 files already modified in the working tree for unrelated work.
- Rewrite `server.js` structure while fixing a defect inside it.
- Change a test to make a change pass.
