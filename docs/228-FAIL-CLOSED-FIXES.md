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

## T33 (first filed as T26) — AI agents condor (owner A3)

Owner approval A3 (2026-10-11): "implement fail-closed for the condor path (missing data / error /
flag absent → disabled, no orders, logged), with a test." This closes the follow-up listed above
("`agents-engine.rangeGate` still allows the condor when `regime == null` …"). Paper only: the
condor is a paper position in `data/ai-agents-open.json`; no broker call exists on this path.

**Characterization first (Verified).** `test/agents-condor-failclosed.test.js` stage 1 ran on the
unfixed code, 12 assertions passed. It is kept in
`backups/T26-condor-failclosed_2026-10-11/test/agents-condor-failclosed.characterization.test.js`
with its output in `characterization-run.txt`. What it pinned:

| Input to the condor decision | Before T26 | After T26 |
|---|---|---|
| flag true, regime SELL-ON, event risk, VIX all present | OPEN | OPEN (unchanged) |
| regime null / undefined (no `regimes` from the server) | **OPEN** | blocked `regime-missing` |
| event risk missing or NaN (was read as 0 = calm) | **OPEN** | blocked `event-risk-missing` |
| flag set to a truthy non-boolean (`'yes'`) at runtime | **OPEN** | blocked `flag-off` (needs exactly `true`) |
| error thrown while building / running the gate | **threw out of `tick()`** | blocked `gate-error`, `tick()` completes |
| regime UNKNOWN / `'n/a'` | blocked, no reason | blocked `regime-missing`, counted |
| VIX missing | blocked, no reason | blocked `vix-missing`, counted |
| flag absent (default `false` since Task 2b) | off, no reason | off `flag-off`, counted |
| regime REDUCE / STAND-DOWN (known, not SELL-ON) | blocked | blocked, not counted (a normal "no") |

**How.** `agents-engine.js`:
- `rangeGate` requires `regime === 'SELL-ON'` and a finite numeric event risk. It also returns
  `missing[]` from the new pure `condorMissingInputs(ctx)`, which is exported.
- `tick()` calls the new `_condorGate(inst, buildCtx, inMarketHours)` instead of calling
  `rangeGate` directly. It refuses when `sellEnabled !== true`. It catches any throw from the
  context or the gate. When any input is missing, it forces `go: false` and returns `blocked: <reason>`.
- `_noteCondorBlocked` counts each refused decision in `status().condorFailClosed.blockedReasons`,
  keeps the last detail per reason in `.last`, and writes a `console.warn` at most once per 15 min
  per reason (once per 24 h for `flag-off`). Counts last for the life of the process and are not
  persisted.
- Missing inputs are counted only in market hours. Outside hours the market-hours check already
  refuses, and the server does not compute regimes then, so counting would only add noise.

**Old test updated (owner approved).** `test/agents-engine.test.js` §6 pinned the fail-open design:
`regime null → GO ("falls back to IVP check")`, and `rangeGate(base)` with no regime → GO. Only
those assertions changed. Each change has a comment citing T26/A3. The GO case now passes
`regime: 'SELL-ON'`, and two assertions were added (regime undefined, event risk missing → no condor).

**Tests:** agents-condor-failclosed 74, agents-engine 104, fail-closed-t11 106,
order-path-characterization 74, catch-triage PASS, perf-budget 47 (63/110/322, unchanged),
repo-integrity 7, plus agents-plausible, agents-fossil-guard, ledger-safety,
no-test-writes-production, estate-boundary and module-contract, all green. `npm test`: 276/278 after
T26. `testing-rule` had gone red because the new unmarked `secret-scan.test.js` (75777442) raised the
legacy count to 36. `agents-engine.test.js` now declares `@test:unit @test:regression`, which puts the
count back to 35. Two failures are still open, and neither comes from T26:
- `fo-analyst` fails on S2's uncommitted `public/news-diagram.html`, which lacks the hidden-attribute guard.
- `secret-scan` flags the fixture strings inside its own test file.

**Not changed (scope):** the directional `riskGate` still reads a missing event risk as 0
(`(ctx.eventRisk || 0) < 70`). That needs its own task if the owner wants it closed.

**Restart:** needed. `agents-engine.js` is loaded at boot, so the running bot keeps the old
behaviour until S1's next allowed restart.

## T32 — SENSEX `GET /api/position`: same stale-stop defect as §4 (2026-10-11 22:20, S1)

**Evidence (Verified, stage-1 test).** `backups/loop-2215_2026-10-11/fail-closed-t32.characterization.test.js`
ran on the unfixed code at 22:18 IST: 11 assertions passed (output in `t32-characterization-run.txt`).
When the LTP read failed (`catch (_) { /* use last known */ }`), the route kept the stored price (400) and
still called `updateAutomaticMovingStop`: the peak ratcheted 260 to 400, the locked floor rose above 180,
and the response had no stale flag. A missing strike or an LTP of 0 behaved the same way.

**Fix** (`server.js`, the route only): identical to §4. The stop moves only on a fresh LTP, which stamps
`priceAt`. On a failed read nothing on the position moves except `lastPriceError`; the response carries
`stale: true`, `priceAgeMs` (null when never priced), `lastGoodPriceAt`, `staleReason`,
`status: 'PRICE_STALE'`. A fresh response carries `stale: false`. The catch is now counted
(`_noteCatch('sensex-position-ltp ...')`), so `catch-triage.json` retires key `c3a7efc83def#0` (with a
reason, not deleted) and `test/perf-debt-baseline.json` catches goes 322 to 321 (lower only).

**Tests:** `test/fail-closed-t32.test.js` (new) 31 assertions; the stage-1 file now fails on the fixed
code, as it should. fail-closed-t11 106, order-path-characterization 74, catch-triage PASS,
perf-budget 47 (63/110/321).

## T36 — who restarted the bot at 21:05 on 2026-10-11, and a boot-reason row on every start

**Cause (Verified).** The owner's PC was shut down or restarted from the Windows Start menu six times
between 20:16 and 20:57 IST. Windows System log, event 1074, every time: "StartMenuExperienceHost.exe has
initiated the power off/restart of computer DP545 on behalf of user DP545\Admin", at 20:16:02, 20:21:06,
20:28:54 (restart), 20:32:35 (restart), 20:35:48, 20:52:49 and 20:57:19. The last boot was 21:04:15
(`LastBootUpTime`, Kernel-General 12), and the user logged on at 21:05:00 (Winlogon 7001).
`start-bot.ps1` wrote `LAUNCH 2026-10-11 21:05:20` 20 s later and started all five components (none were
running, consistent with a fresh boot). Each shutdown appears in `server.log` as
`[shutdown] SIGHUP received`: Windows closes the console at logoff. The launches at 20:27, 20:30, 20:34,
20:52 and 20:56 each follow a logon in the same way.

**Which task (Estimated, high).** The only logon-triggered entry is `AntigravityBot-Server`
(MSFT_TaskLogonTrigger, user DP545\Admin, runs `start-bot.bat`). The other candidates are ruled out:
- `Antigravity-Bot-Auto-Start` is weekdays 08:50 (last run 2026-10-09).
- The watchdog log has no entry after 20:19:20.
- `data/bot-stopped-by-owner.flag` is absent.

It is not Verified because the Task Scheduler Operational log is **disabled** on this PC
(`IsEnabled: False`), and `LastRunTime` now shows 22:15:30, the S1 restart.

Side note (Unknown): the 20:18:57 logon produced no LAUNCH. The watchdog saw no server at 20:19:20, and
the PC was powered off again at 20:21.

**Boot-reason record (new `boot-reasons.js`, mounted from one guarded block in `server.js`).**
- **On every start**, `recordBoot()` appends one JSON line to `data/logs/boot-reasons.jsonl` with these fields:
  - `at`, `bootId`, `pid`, `ppid`
  - `parentName`, `grandparentName`: one async PowerShell CIM query, 5 s timeout, so boot is not slowed. On failure the names are null and `parentLookupError` is set.
  - `startedBy`, `startedByBasis`: the env var `ANTIGRAVITY_STARTED_BY` if set. Otherwise an inference that names its basis, for example "grandparent WmiPrvSE.exe = start-bot.ps1 detached start" or "machine uptime 65 s → at-logon task (Estimated)". Unknown stays null.
  - `machineUptimeSec`, `machineBootAt`
  - `launcherBanner`: the last `LAUNCH` line of `launcher.log` and whether it is within 3 min.
  - `lastExitHint`
- **The append** is a single `appendFileSync` line, since `safe-write.js` has no append helper. A torn line is counted by the reader, never thrown.
- **On a graceful shutdown**, `_gracefulShutdown` now writes `data/logs/last-shutdown.json` through
  `safe-write.writeJsonSync`: `{at, signal, pid, bootId, uptimeSec}`. The next boot consumes it once:
  - `lastExitHint.clean: true` plus the signal when the marker is there.
  - `clean: false` when it is missing or already used. That means the previous run was killed (taskkill /F, crash, power loss).
- **`GET /api/boot-reasons?limit=N`** (default 20, max 500) is read only and returns rows newest first, plus `total`, `invalidLines`, `current` and recent `errors`.
- **Not done (T36 acceptance mentions it):** `/api/health` `lastBoot`. S2's T59 can read `/api/boot-reasons?limit=1` instead.

**Tests:** `test/boot-reasons.test.js` (new) has 46 assertions: one row per boot, marker clean/consumed,
lookup failure, inference rules, the launcher banner in IST, a torn line, the read-only API, and the
server.js wiring. `repo-integrity` fails only because `boot-reasons.js` is untracked. It passes once the
file is committed.

**Restart:** needed for both T32 and T36. The first row is written at the next start.

## T87 — SENSEX `GET /api/position`: the paper stop moved on Sensibull last-close data (2026-10-12 21:5x, S1)

**Evidence (Verified, stage-1 test).** `backups/T87_2026-10-12/sensex-position-t87.characterization.test.js`
ran on the unfixed code at 21:53 IST: 10 assertions passed (output in `characterization-before.txt`). The route
read the SENSEX option LTP from `sensibull-fetcher.js getChainAroundATM` (header: "last market close") after a
`getLivePrice()` quote read. The LTP came through as a STRING ("300"). The stop moved on it (peak 260 to 300, floor
above 180, TARGET_HIT). `live.peekChain` was never called, and the vendor's age was never checked: a chain 6 h old
answered `stale:false, priceAgeMs:0, source:'sensibull-last-close'`. T86 (docs/198 §61) found this; it only added the label.

**Fix** (`server.js`, this route only). The price is now the Dhan SENSEX chain the bot loop already fetched:
`live.peekChain('SENSEX')`, a cache read with no fetch and no await, so there are 0 extra broker calls. The
`getLivePrice()` quote read is gone too. The chain's arrival time (`chainAt`) is the price's time.
- Fresh means `chainAt` is set and at most 60 s old (`SENSEX_POSITION_MAX_AGE_MS`, the same 60 s as T86), the strike
  is in the chain, and the leg LTP is a finite number > 0. Then the stop moves exactly as before: same
  `updateAutomaticMovingStop`, same floor arithmetic. `priceAt` = `chainAt` (when the price arrived, not the request
  time), and `priceAgeMs` is the real age (it was always 0).
- Anything else means the T32 fail-closed path: no chain held, undated, older than 60 s, no `peekChain` on the
  connector, strike missing, LTP 0 or null, or `peekChain` throwing (a counted `_noteCatch`, same tag as T32). The stop,
  peak and floor are NOT moved and `priceAt` is not re-stamped. The response is `stale:true`, `status:'PRICE_STALE'`,
  with `priceAgeMs` (null when never priced), `lastGoodPriceAt` and `staleReason`.
- Both responses carry `source:'dhan-chain', fetched:false, chainAt, chainAgeSec, maxAgeSec:60`.
- Sensibull is never consulted here, not even as a fallback. `getChainAroundATM` stays imported for
  `/api/options/analytics` and `/api/options/gamma-blast`, which are still labelled `sensibull-last-close`.
- The WebSocket tick for the contract is NOT used (Opinion: the chain is refreshed by the bot loop; a second price
  source on a risk path needs its own test). Possible follow-up.

**Expected effect (Estimated).** In market hours the bot loop reads the SENSEX chain about every 4.5 s (docs/198 §61),
so the route should be fresh. After the close, or whenever no SENSEX chain arrives for 60 s, the route answers
PRICE_STALE and the stop does not move. Before T87 it kept moving on Sensibull's last-close price. **Risk:** if the bot
loop is stopped, only the 60 s oi-snap read refreshes the SENSEX cache, so the route may flap between fresh and
PRICE_STALE. That is the fail-closed side by design. **Unknown:** the position does not record its expiry. The Dhan chain
is the nearest expiry ≥ today, so on a position held past its expiry the strike row belongs to the next expiry. This is
not new: the Sensibull path had the same gap.

**Tests:**
- `test/sensex-position-dhan-t87.test.js` (new), 151 assertions:
  - a fresh 10 s price moves the stop as before; the PE leg is used for a PE position
  - the boundary: 59 s fresh, 61 s stale
  - stale (10 min), missing, undated (4 forms), no-cache connector, strike missing / LTP 0 / LTP null, and a throw
    all leave the stop where it was
  - Sensibull and the quote are never called in any of those cases; the route source names neither; there is no
    `await` before the stop move
- `test/fail-closed-t32.test.js`: the stub now feeds `live.peekChain`; a fresh `priceAgeMs` is the real age. Still 31.
- `test/alerts-sensex-chain.test.js`: `/api/position` comes off the Sensibull-label list, plus a check that it reads
  `peekChain('SENSEX')`. Now 23.
- The stage-1 file now FAILS on the fixed code (3 of 3), as it should: `characterization-after-fix.txt`.
- Other suites: fail-closed-t11 106, order-path-characterization 74, order-path-chokepoint 55, catch-triage PASS,
  perf-budget 47 (61/94/304 unchanged), repo-integrity 7/7, npm 330/330.

**Backups:** `backups/T87_2026-10-12/`. **Restart:** needed (coordinator). Not committed.
