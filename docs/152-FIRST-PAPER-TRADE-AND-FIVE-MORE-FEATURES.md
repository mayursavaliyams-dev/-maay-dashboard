# 152 — The first buy-low paper trade, a second restart, and five more features

2026-09-15, 11:20–12:00 IST, market open. Features from `docs/150`: #3, #22,
#46, #94, #100. New: `truth.js` (`npm run truth`), `test/tick-guard.test.js`.
Nothing committed; nothing on disk rewritten.

Grades: **[MEASURED]** counted · **[VERIFIED]** observed live. Never merged.

---

## 1. The engine took its first trade [VERIFIED]

`/api/buylow/status`, 11:22 IST:

```
NIFTY 23200 CE · entry 163.80 at 11:07:14 · last 149.65 · peak 170.00
qty 1 lot (65, from the instrument registry) · not armed
rule: low(30) + confirm · trail 15% armed at +15% · hard stop 25%
```

The first position the buy-low engine has ever opened, in paper, by itself,
four minutes after the restart that let its switch through. At 11:22 it was
8.6% under water with the hard stop at 122.85. Whatever it closes at will be the
first forward-test row in `data/buylow-trades.json`.

## 2. A second restart, and what it erased [VERIFIED]

The bot was restarted at 11:03:30 and again at **11:21:57**. The exchange-candle
reconcile counter lives in memory; it read `ok 2` at 11:06 and `0/0` after the
second restart. The preflight called that a FAIL. It now says UNEVALUABLE — *no
attempt yet in this process* — and only ok 0 **with** failures is a FAIL.
`/api/ops/health` now carries `bootAt` and `pid` (#94), so a reader can see
which process a number came from.

## 3. The five features

| # | feature | what it does |
|---|---|---|
| 3 | tick-validity guard | `_updateOptHL` refuses a price not on the 0.05 tick before it can become a candle or a low; counted on `/api/fo-monitor/sources` as `offTickRefused`. Tolerates the vendor's float noise. |
| 22 | capture watchdog | six consecutive error slots inside the session raise one inbox alert per day; recovery raises one more. Coverage was a file nobody read. |
| 46 | outcome-ledger retention by day | the buy-low outcome ledger kept 1,000 rows, two days' worth, so the calibration table could never reach 30 days. It now keeps 45 days with a 20,000-row ceiling. |
| 94 | boot time on health | `bootAt`, `pid`. |
| 100 | `npm run truth` | one command: paper audit, high/low archive audit, invented-low dry run, market-open preflight, and five ratchets. Each PASS / FAIL / UNEVALUABLE; UNEVALUABLE never counted as PASS. |

### `npm run truth`, first run [MEASURED]

7 PASS · 2 FAIL. Both FAILs are real:

- **paper-ledger audit** — exits non-zero because the AI-agents ledger is still
  UNTRUSTWORTHY: the fossil rows (38 identical entries across 26 days) are still
  on disk. Clearing them is the operator's decision (docs/124).
- **market-open preflight** — the reconcile 0/0 after the second restart, now
  corrected to UNEVALUABLE as above.

## 4. One test updated, with the argument inline

`test/opt-at-low.test.js` asserted the literal `slice(-1000)`. The property it
guards — bounded, paper-only — is unchanged; the bound's shape is. The assertion
now checks the 45-day / 20,000-row bound and says why.

## 5. Operator

The list in docs/151 §4 stands. One addition: **avoid restarting twice in a
session** — every restart resets the in-memory reconcile counter and the
buy-low engine's day counters, and the first trade above survived only because
the open position is persisted to `data/buylow-open.json`.
