# 228 — Fail-closed fixes for five hidden unsafe states (T11, P0)

Date: 2026-10-11 · Session: S1 · Task: TASKS.md T11 · Mode: PAPER only, no broker calls, no orders.
Origin: PERF-DEBT batch 1 (commit d1df5ae4) turned eight silent catches on the order/risk path into
logged catches but deliberately kept every fallback unchanged. Five of those fallbacks were unsafe:
on a data failure they chose the *less* cautious answer. This document fixes all five so a failure
lands on the cautious side.

Method (TEAM-PROTOCOL §5: "characterization test first for order/risk"):

1. **Stage 1, characterization.** `test/fail-closed-t11.test.js` was first written to assert what the
   UNFIXED code did, and run at 18:54 IST: 23 assertions passed. That proves all five defects
   on the real code. The routes were sliced out of `server.js` and run with stub dependencies,
   because booting `server.js` would start the engines. The stage-1 file and its output are kept in
   `backups/T11-failclosed_2026-10-11/fail-closed-t11.characterization.test.js` and
   `characterization-run.txt`.
2. **Stage 2, fix.** The same test file now asserts the fail-closed behaviour and the paths that
   did not change. After the fix it passes with 106 assertions. Every "WAS:" comment in it quotes
   the behaviour pinned in stage 1.

Backups of every edited file: `backups/T11-failclosed_2026-10-11/`.

---

## 1. Dhan `getPositions` / `getOrders`: a non-JSON 2xx body read as an empty book

**Evidence (Verified, stage-1 test).** `_get` returns `null` when a 2xx body is not JSON, for
example a maintenance page. `getPositions()` then did `Array.isArray(j) ? j : (j && j.data) || []`
and returned `[]`. A flat account also returns `[]`, so a reconciler would read the failure as
"flat". `{}` and `{data:null}` returned `[]` the same way.

**Fix** (`dhan-connector.js`, `_bookOrUnknown`):
- The only accepted shapes are a list, or `{data: list}`. Any other shape now throws a typed error:
  - `code`: `BROKER_POSITIONS_UNAVAILABLE` or `BROKER_ORDERS_UNAVAILABLE`
  - `unknown: true`, `stale: true`
  - `lastKnown`: `{at, rows}` (a copy of the last book that did parse), or `null`
- The connector keeps the last good book per kind. Each failure is counted in `_stats.bookUnknown`.
- An HTTP or network failure still throws from `_get` exactly as before.

`broker-positions.js` already turned a throw into `UNAVAILABLE` with `positions: null`. It now also
passes on `unknown`, `stale` and `lastKnown`, so the operator can see the last good book. The last
good book is never used as the current one.

**Callers checked (grep):**
- `broker-positions.readBrokerPositions` is used by:
  - `GET /api/positions/broker` (through `RiskGuardedBroker`, which passes reads straight through)
  - `flatten.js` before/after reads. `UNAVAILABLE` gives `UNEVALUABLE`: no exit order is sent and the kill switch stays tripped.
  - `_runReconcile`. `reconciliation.reconcile` gives `UNAVAILABLE` with `blocking: true`.
- `getOrders` has no runtime caller (only tests).
- `live-connector.js` and `upstox-connector.js` were already fixed earlier (they throw on failure).

New entries while the book is unknown: the reconciliation verdict is `blocking: true`, and that is
what the live gate reads. No code reacts by placing or cancelling anything.

**Paper engines:** no change, because none of them reads the broker book.

## 2. `_computeRegime`: failed inputs made the regime more sell-friendly

**Evidence (Verified, stage-1 test).**
- Event-risk failure gave `eventRisk 0`, so the event score was 100.
- VIX failure gave a panic score of 100. A failed VIX scored safer than a real VIX of 25, which
  scores 0.
- Failed IVP, VRP and PCR inputs scored 50, 50 and 55.
- With every input failing, the raw score was 63, which is SELL-ON.
- The output did not say which inputs had failed.

**Fix** (`server.js` `_computeRegime`):
- **Risk vetoes (VIX, event risk).** If either cannot be read (a throw, a missing or non-positive
  VIX, or a non-numeric score), the verdict is `UNKNOWN` and the failed input scores 0. An UNKNOWN
  reading is not added to the 5-reading smoothing window.
- **Favourability inputs (IVP, VRP, PCR).** A failed input scores at its cautious end (0, 0 and 30).
  The verdict is then the more cautious of the smoothed verdict and the raw verdict. So four earlier
  good readings in the window cannot carry a SELL-ON across a data failure. The test shows a
  smoothed score of 62 or more turning into a non-SELL-ON verdict.
- The output carries `inputsOk` and `failedInputs: [{input, why}]`.

**What UNKNOWN means downstream:**
- `trade-planner.js` returns `NO_TRADE` with an explicit reason. It opens no credit spread and also
  no stand-down debit spread.
- `pop-seller.buildMarketProfile` treats any verdict outside REDUCE and SELL-ON as STAND_DOWN with
  `allowSelling: false`. That covers UNKNOWN, a missing regime (null) and `'n/a'`. Before the fix,
  all three fell through to BALANCED_PREMIUM with selling allowed.
- The agents `rangeGate` already sold only on SELL-ON, so UNKNOWN blocks the condor.
- `signal-paper-engine` exit logic is unchanged. UNKNOWN does not trigger the REGIME_FLIP exit, and
  open positions keep their target, stop and expiry.

**Callers:**
- `/api/pop/profile`
- `/api/pop/auto-paper`
- `/api/regime` and `/api/regime/:inst`
- `_assembleSignalContext`, which feeds `signalPaperTick` and the signal routes
- the agents tick (`deps.regimes`)

**Paper engines:**
- signal-paper opens nothing while the regime is UNKNOWN.
- pop auto-paper returns SKIP `market_profile_stand_down`.
- The agents condor stays shut.
- Partial input failures give REDUCE or STAND-DOWN more often than before.

**Watch item (Estimated).** IVP depends on Yahoo `^INDIAVIX` history (`event-engine.getVixHistory`).
If that history is down, IVP fails and the regime will mostly read REDUCE. That is intended, and it
is now visible in `failedInputs`.

**Not changed (follow-up):** `agents-engine.rangeGate` still allows the condor when `regime == null`
and when `eventRisk` is null. Its own test pins that as a design decision ("falls back to IVP
check"). Changing it needs an owner decision.

## 3. `execution-engine` trend gate: the entry went through when the gate errored

**Evidence (Verified, stage-1 test).** With `TREND_GATE_ENABLED=true` and the trend provider
throwing, the CALL entry went through un-gated. The gate failed open.

**Fix** (`execution-engine.js` `tick`): when the gate is ON and throws, the entry is blocked and
logged (`⛔ … trend gate is ON and failed`). The engine then:
- counts the error in `_trendGateErrors` and `_blockedByTrendGateErrorCount`
- records it in `_lastTrendGateError`
- sets `_lastSignal` so the same signal edge is not retried every tick (the same rule as a real
  trend block)

`tick()` still never crashes. With the gate OFF (the default) this code is not reached, and the test
shows nothing changes.

**Callers:** the SENSEX `engine` and `niftyEngine` (both `ExecutionEngine`, `setTrendProvider` →
`_computeTrendFromHL`).

**Paper engines:** no change unless `TREND_GATE_ENABLED=true`. If it is set, an entry whose gate
cannot run is skipped.

## 4. `/api/nifty/position`: the stop moved on a stale price, and nothing said so

**Evidence (Verified, stage-1 test).** When the LTP read failed, the route kept the stored price
(400) and still called `updateAutomaticMovingStop`:
- the peak ratcheted from 260 to 400
- the locked floor rose above 180
- the response had no stale flag

A missing strike or an LTP of 0 behaved the same way.

**Fix** (`server.js` route): the stop is only moved on a fresh LTP, and every fresh LTP stamps
`priceAt`. On a failed read (a throw, a missing strike, or LTP ≤ 0), nothing on the position moves
except `lastPriceError`. The response carries:
- `stale: true`
- `priceAgeMs` (null when the position has never been priced: unknown age, not 0)
- `lastGoodPriceAt`
- `staleReason`
- `status: 'PRICE_STALE'`

A fresh response now also carries `stale: false`.

**Callers:** `public/trade.html` (NIFTY `posApi`). The new fields are additive. S2 may want to show
`stale` and `priceAgeMs`.

**Paper engines:** `niftyEngine._monitorPosition` is unchanged. It already has its own freshness rule
(`stop-loss.freshness`, PRICE_STALE, FEED_STALE). The route can no longer ratchet the stop on a price
nobody observed.

**Not changed (follow-up):** the SENSEX twin `GET /api/position` has the same pattern
(`catch (_) { /* use last known */ }`). It was outside T11's list, and changing that silent catch
also moves the perf ratchet.

## 5. `/api/signal/:inst`: a failed expiry check planned a normal day

**Evidence (Verified, stage-1 test).** If the detector threw, or had no row for the instrument,
`isExpiry` became `false`. The result was a tradeable normal-day plan with a 60-minute hold.

**Decision: plan UNKNOWN, no entry.** Treating the day as an expiry day was rejected. The only
expiry rule in `signal-engine.buildPlan` is a shorter hold (×0.6), and that does not protect against
expiry-day gamma. Refusing does. A calendar fallback was also rejected: the registry's weekday rule
does not know holiday-shifted expiries, so it could produce a wrong "normal" day, which is the same
defect.

**Fix:**
- `server.js` passes a tri-state `isExpiry`. It is `true` or `false` only when the detector row
  names its `expiry` and `isExpiryToday` is a boolean. Otherwise it is `null`.
  - Why the `expiry` field is required: the detector computes `expiry === today`, so with no expiry
    it says `false` without knowing.
- `signal-engine.buildPlan` adds `expiryStatus`: `UNKNOWN`, `EXPIRY`, `NORMAL`, or `NOT_CHECKED`
  for a caller that never asked, which keeps the old behaviour.
- When `isExpiry === null`, it returns `NO TRADE` with `tradeable: false`.

**Callers:** none in-repo. The UI uses the different `GET /api/signal?inst=`, which is untouched.

**Paper engines:** none consume this plan. No change.

---

## Tests

| Suite | Result |
|---|---|
| test/fail-closed-t11.test.js (new) | 106 assertions passed. Stage 1 (pre-fix): 23 passed |
| order-path-characterization | 74 passed |
| order-path-chokepoint | 55 passed |
| live-positions | 41 passed |
| live-supervisor | 114 passed |
| two-key-rule | PASS |
| catch-triage | PASS |
| repo-integrity | 7 passed |
| signal-engine 17, pop-seller 126, agents-engine 102, trade-planner 34, broker-positions-d8, reconciliation, flatten 55, halt-invariant 15, engine-stale-price 12, dhan-feed 44, ledger-safety 67, engine-broker-wiring, risk-layer 106 | all pass |
| perf-budget | FAILS: "catches 322, below baseline 355" (see below) |
| npm test | 270/272 suites pass. The 2 failures (perf-budget, estate-boundary) are not caused by T11 (see below) |

**Perf ratchet: T11 adds nothing.** Writes, reads and silent catches in the 7 edited files are
identical to git HEAD (server.js 10/9/50, the others 0/0/0). The drop to 322 comes from S2's
uncommitted `public/js/*` edits, which paid down 33 catches. S2 must lower
`test/perf-debt-baseline.json` in the same commit as those edits. With only T11's files committed,
the count stays 63/110/355.

**estate-boundary** asserts something about the shared root `.env`. That is environmental and was
not touched (T11 never reads `.env`).

## Files changed

- `dhan-connector.js`
- `broker-positions.js`
- `server.js` (`_computeRegime`, `/api/nifty/position`, `/api/signal/:inst`)
- `trade-planner.js`
- `pop-seller.js`
- `execution-engine.js`
- `signal-engine.js`
- `test/fail-closed-t11.test.js` (new)
- `docs/228-FAIL-CLOSED-FIXES.md` (new)

## Restart

**A restart is needed.** Every change is in modules that `server.js` loads at boot. Under
TEAM-PROTOCOL §4/§5, S1 restarts only outside 09:15–15:30 Mon–Fri, at most once an hour, and after
the tests pass. Until the restart, the running bot keeps the old fail-open behaviour.
