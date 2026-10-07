# 145 — Code review of the staged work: what was found, fixed, and left open

2026-09-15. A nine-angle review of the staged diff (100 files, 10,312 insertions):
three line-by-line scans, removed-behaviour audit, cross-file caller tracing,
reuse, simplification, efficiency, and altitude. Every candidate below was
reproduced by hand before it was kept. Candidates that did not reproduce, or that
were opinions, were dropped.

Grades: **[FIXED]** changed in this pass with a regression test · **[OPEN]** real,
not changed — either another session's in-progress code or a design decision that
needs the operator · **[NOTE]** true, minor.

---

## 1. FIXED — nine, each with a test

### The stop-loss module, three defects

| | what | how it showed |
|---|---|---|
| **1** | `protectionState()` counted a REJECTED or CANCELLED stop order as coverage. When no order matched the pending pattern it fell back to counting *every* order for the security | position 75, one REJECTED order for 75 → `PROTECTED` |
| **2** | `evaluate()` defaulted `protection` to null, and null meant HOLD. A caller that never read the broker's stops was told the position was fine | `evaluate({stopPrice, price, priceAt})` → `HOLD` |
| **3** | `plan()` checked the noise floor on the *unrounded* distance, then tick rounding shrank it. A budget under one tick rounded to a stop **at the entry** with risk ₹0 and `ok: true` | SHORT 100, floor 0.08 → stop 0.05 away, `ok: true`; LONG with ₹1 budget → stop at 100.00 |

Now: only orders with a pending status count, and none is UNPROTECTED with the
statuses listed; a missing `protection` argument is UNKNOWN and escalates; the floor
is re-checked after rounding and a zero-distance stop is refused as `STOP_AT_ENTRY`.
Test §11 pins all three.

### Deflated Sharpe passed anything at one declared trial

`expectedMaxSharpe(1, v)` evaluated Φ⁻¹(1 − 1/1) = Φ⁻¹(0) = −∞, so the benchmark
was −∞ and the DSR was 1.0 — "PASS" — for any series. Reproduced: ten straight
losses, Sharpe −163, verdict `PASS (edge real @95%)`. Pre-existing in
`bt-validate.js`, exposed by this diff's ladders and copied into `validate.py`.

One trial is no selection; the expected maximum of a single null draw is 0, and the
DSR then equals the PSR. Fixed in both languages. The condor's weekly ladder rung
one moved from `1.00 ✓` to `0.71`, which is its PSR (docs/144 corrected).

### The BTST backtest under-charged brokerage by ₹200 a day

Six legs are twelve orders. `roundTripCharges` was called once on the basket's
average price, so twelve orders paid one pair of flat brokerage (₹40, not ₹240).
The Python port copied the call, so the parity test could not see it. Both fixed;
both re-run:

| 2% half-spread | before | after |
|---|---|---|
| profitable nights | 14.8% | **11.9%** |
| return on premium | −5.1% | **−6.1%** |
| hold to next close | 22.2% / −8.8% | **21.0% / −9.9%** |

Every conclusion in docs/140 stands and every number is worse. The document
carries the correction at the top.

### Inbox retention dropped unread rows

`read.slice(-room)` with `room` 0 is `slice(0)` — every read row kept — so the time
sort then dropped the oldest rows, which were the unread ones the comment promised
never to drop. Fixed; a test builds six unread plus one read under a cap of five
and checks the read row is the one that goes.

### The AmiBroker route was gated by the wrong key

The chokepoint's key 2 read `intent.liveFlag || 'ALLOW_LIVE'` and the bridge passed
no `liveFlag`, so AmiBroker orders needed the *options engine's* `ALLOW_LIVE`, while
`.env.example`, readiness and the bridge itself all speak of `AMIBROKER_ALLOW_LIVE`.
An operator following the documented setup would have been refused with a flag
name they had never seen; an operator arming the options engine would have armed
the AmiBroker route too. The bridge now passes its own key; the supervisor's table
says so; the chokepoint test reads the source to confirm it.

### A caller-declared exemption at the chokepoint — removed

`place-guarded.js` skipped key 2 for any order carrying `reducesExposure: true`.
The review found that no legitimate exit uses that door: flatten and the engine
exits call the guarded broker directly with a reducing approval. So the flag's only
possible effect was to let an *entry* payload skip the second key by asserting it.

My first fix went the wrong way — it also routed such orders through
`approveReducing`, skipping every entry limit on the same claim. The chokepoint
suite's allow-list of `approveReducing` callers fired on it, and it was right: that
is a risk decision, not a merge. Reverted. The exemption is gone, key 2 is
unconditional at the chokepoint, and a protective stop from `stop-loss.js` must take
the reducing path the exits use. The `stopOrder()` comment now says so.

---

## 2. OPEN — real, not changed here

### In this session's own work

- **`stop-loss.js` is not wired to anything.** `execution-engine._monitorPosition`
  still measures the stop against a price with no timestamp. The module exists; the
  defect it was written for is unchanged in production. This is stage-3 work in
  docs/135 and was always going to be.
- **The live-supervisor test no longer proves the three routes reach the
  chokepoint.** Added this pass to the chokepoint suite instead: it reads
  `amibroker-bridge.js` and the two `server.js` routes for a `placeGuarded({` call.
- **A stale `data/live-supervisor-baseline.json` would drift forever** after the
  fingerprint schema changed. There is no such file today, so nothing to migrate.
  Recording a baseline writes the new schema.
- **Python parity tests skip, not fail, without `bt-data/bhav`** — which is
  git-ignored. On a clean clone the port-versus-Node contract reports `s`. Deliberate
  for a developer machine; a CI job must fetch the archive or set the tests to fail.
- **`btst_otm_grid.py` raises where the JS degrades** if a price is ever
  non-numeric. Zero such rows in the archive; the JS's `charges = 0` fallback is
  arguably the worse behaviour.

### In another session's in-progress code, same staged tree

- **`_resolveOptLowOutcome` rewrites resolved rows.** Its new `NOT_A_TEST` early
  return compares the recorded entry against `target1` from the *current* poll's
  plan, runs before the stop check, and the caller writes `rec.status`
  unconditionally — so a recorded `STOP_OR_FAILED_LOW` can become `NOT_A_TEST` on
  the next poll, contrary to its own comment. The 74.1% measurement's denominator
  is being edited under it.
- **`_psFetchAnalytics` ignores `resp.ok`.** The analytics route now answers 503
  `{ok:false, optionChain:[]}`; this consumer normalises that into a valid-looking
  object, caches it, and pattern-signals reports `oiAvailable: true` over zero rows.
- **No unattended writer of SENSEX option H/L remains.** The analytics route was set
  to `{ write: false }` citing a chain-poll replacement that does not exist. Every
  surviving SENSEX writer is request-driven, so a session with no page open records
  nothing for SENSEX.
- **`test/opt-low-outcome.test.js` reads the production ledger** and asserts it holds
  fewer than 30 days and still contains the defect. It passes today and will fail
  by itself in about six weeks, or the moment the ledger is repaired.
- **Feed timestamps depend on the host time zone.** `Date.parse` on a zone-less RSS
  date resolves in the process's local zone; on a UTC container every SEBI/RBI/NSE
  timestamp lands 5.5 hours late.
- **`works: ok > 0` latches true forever** in all three fetchers after one success.
- **The preflight's "reconciled today" check never reads `day`**, so yesterday's
  counts pass today until the first reconcile of the session.
- **`stock-chain.js` captures the Upstox token at boot** and never sees a refresh.
- **`_foScan` runs up to 20 broker/exchange lookups serially** with 20-second
  timeouts, no re-entrancy guard, and an unguarded `POST /scan` that awaits it.

### Design-level, for the operator

- **The chokepoint is not the only door.** Key 2 lives in `placeGuarded`, but the
  engine exits and `flatten.js` reach the guarded broker without it, by design. The
  supervisor's `permissionEnforcedAt` is a table, and a route rewired around the
  chokepoint would keep reporting green. The altitude review's recommendation is
  to evaluate key 2 inside `RiskGuardedBroker.placeOrder` and exempt on the
  approval's own `why === 'REDUCING'`, deleting the caller flag entirely. That is the
  right end state and was not done in a review pass.
- **Four hand-copied definitions of the 09:15–15:30 session**, none holiday-aware.

---

## 3. NOTES

Duplicated helpers (`num` now has seven copies; `Feed`, the NSE cookie dance and the
RSS parser each exist twice; `_sum`/`_col` twice in `research/`), a timer that is
never cleared in `/api/fo-monitor/filings`, regexes compiled per RSS item, two
inbox parses per status request, and `sendAlert()` kept alive only by its own test.
All true; none changes a number.

---

## 4. STATE AFTER THE PASS

| | |
|---|---|
| Node suite | **160 of 161**; the one failure is `capture-coverage` (the 08:50 task) |
| Python suite | re-run after the two-sided charges and DSR changes; parity held |
| files changed by the fixes | `stop-loss.js`, `place-guarded.js`, `bt-validate.js`, `alerts.js`, `amibroker-bridge.js`, `live-supervisor.js`, `bt-btst-otm-grid.js`, `research/validate.py`, `research/btst_otm_grid.py`, five test suites, docs 140 and 144 |

Nothing is committed.
