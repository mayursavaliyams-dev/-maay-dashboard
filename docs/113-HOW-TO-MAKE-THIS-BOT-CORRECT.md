# 113 — How to make this bot correct

Deep research, 2026-09-07/08. HEAD `0eb5f16`, suite 119/119, `TRADE_MODE=paper`.

Every measurable claim in this document was **re-run against the working tree and the
running process on 2026-09-08**. Nothing is carried forward from an earlier audit
without being re-measured, and where a re-measurement contradicts an older document,
the older document is named and corrected.

Grades, never merged: **[VERIFIED]** (observed live) · **[MEASURED]** (computed from
real data) · **[ESTIMATED]** · **[HYPOTHESIS]** · **[OPINION]** · **[UNKNOWN]**.

---

## 0. THE ONE SENTENCE

**This bot is unusually honest about what it does not know, and almost nothing is
wired to find out.**

That is not a figure of speech. `server.js:384-393` sets `dayRealisedPnl: null` with
the comment *"a zero here would tell the day loss limit that nothing has been lost
today"* — which is exactly right, and exactly the discipline most retail systems lack.
And then no code path ever computes the real value. The limit is therefore permanently
UNEVALUABLE rather than permanently wrong, which is better, and is still not a limit.

Repeat that shape across the system and you have the entire finding. The components
are good. The joints are empty.

There is a second sentence, and it is the sharper one:

**The system is running five strategies it has not measured, and is not running the one
it has.**

> **UPDATE, later the same day.** "The one it has" is now weaker than that sentence
> claims. Routing `bt-expiry-buy-vs-sell.js` through the repository's own
> `bt-validate.js` — which no backtest had ever called — puts the twelve-year
> weekly selling result at **Deflated Sharpe 0.79 against a 0.95 bar: FAILS**.
> The t of 2.50 is unchanged; a t simply answers a narrower question than the
> phrase "measured edge" implied. It passes at ≤2 declared trials and fails from
> 5, and I declared 10 — so the verdict rests on a judgement, which is printed
> rather than hidden. See the addendum at the head of `docs/104`.
>
> The sentence should now read: **the system is running five strategies it has not
> measured, and is not running the one whose evidence is strongest — and that
> evidence does not clear the bar this repository set for itself.**

Neither of these is fixed by writing more code. Both are fixed by connecting code that
already exists and by turning off things that were never justified.

---

## 1. WHAT "CORRECT" MEANS HERE

The repository already defines it, in `docs/000` §11.3 — a six-criterion
institutional-readiness gate. That document scored **0 of 6** and said the score had
been unchanged across 32 audits. Re-measured today:

| # | Criterion | `docs/000` (2026-07) | **Re-measured 2026-09-08** | Moved? |
|---|---|---|---|---|
| 1 | Single capital owner | ✗ 3 writers | ✗ **11 independent position ledgers and 5 live capital figures** (§3.0) | worse-known |
| 2 | Single risk authority + global kill switch | ✗ per-engine | **partial** — `kill-switch.js`, `risk-manager.js`, `risk-guard.js` now exist and are well built; the kill switch's automatic triggers are **never called** (§3.1) | built, not wired |
| 3 | One broker door with a pre-trade gate | ✗ 3 sites | **partial** — `risk-guard.js` is a real chokepoint; **11 call sites**, and `modifyOrder`/`cancelOrder` bypass it entirely | built, leaks |
| 4 | Reproducible decisions (feature store + event log) | ✗ none | **split**: market data **yes** (982 MB raw journal, current); decisions **no** — `data/audit/audit.jsonl` holds **19 lines, all from 2026-07-09, none of them a trading decision** | half-moved |
| 5 | A validated, cost-net, forward-tested edge | ✗ invalidated | see §5 | — |
| 6 | Auth on every mutating route | ✗ "0/170" | **60 of 72 gated, 12 ungated** — see the correction at the head of §4; my first count here was wrong | mostly closed |

**The score is still 0 of 6, but the shape has changed.** In July the gap was
*missing capability*. Today the capability largely exists and is **not connected to
the thing it was built to protect**. That is a different problem with a different fix,
and it is cheaper.

### 1.1 The pattern, stated once

Eight times in this audit the same shape appeared (it was nine until `control-auth`
was struck from the list — see §4):

> A correct, well-reasoned, tested component exists. Nothing calls it.

- `KillSwitch.evaluate()` — day-loss, consecutive-loss and data-staleness triggers.
  **Zero callers in the repository.** [VERIFIED]
- `bt-validate.js` — Probabilistic Sharpe, **Deflated Sharpe**, walk-forward, purged
  k-fold with embargo. **None of the 24 `bt-*.js` backtests routes results through
  it.** [VERIFIED]
- `module-contract.js` — 11 service surfaces, 114 passing assertions.
  `grep -c mountAll server.js` → **0**. Every one of those routes is 404. [VERIFIED]
- `data-gate.js` — its `HOLD`/`FLATTEN` outage policy is read by no order path.
- `reconciliation.js` — correct, fail-closed, and its verdict is consumed by no order path.
- ~~`control-auth.js` — applied to 12 of 69 mutating routes.~~ **WITHDRAWN** — it is
  applied to 60 of 72; see the correction at the head of §4. It does not belong on
  this list at all: it is one of the things that IS wired.
- `ops-health.js` — computes a real `OK`/`ATTENTION` verdict that `/healthz` does not consult.
- `hl-alerts.js` — a good de-duplicating alert buffer; the transport is `const telegram = null`.
- `ecosystem.config.js` — starts 1 of the 5 processes the system needs.

**[OPINION]** Wiring is the highest-return work available in this repository, by a
wide margin. It requires no new research and no new capability.

---

## 2. THE MOST EXPENSIVE DEFECT — measured today

Everything else in this document can be fixed later. **An option chain that was never
captured is gone permanently**, and the stated purpose of the warehouse is a ten-year
archive.

Measured 2026-09-08 over `data/warehouse/L0_raw/chain/NIFTY` (weekend files excluded):

| | |
|---|---|
| Weekdays in the archive | **29** |
| Captured from the open (≤10 min) | **12 — 41%** |
| Started late | **17** |
| Minutes late — mean / median / worst | **147 / 122 / 595** |
| **Session-minutes never captured** | **2,274** (capped at one 375-min session per day) |
| **= full trading sessions lost, unrecoverable** | **6.1 of 29 — 21% of all available market time** |

Today, 2026-09-08, is one of them: first chain snapshot at **06:42 UTC = 177 minutes
after the open**. [MEASURED]

### 2.1 Root cause, verified live

```
Task                          LogonType     LastRun               LastResult
Antigravity-Bot-Auto-Start    Interactive   07-09-2026 11:43:50   0x800710E0  ← win32 4320
AntigravityBot-Server         Interactive   08-09-2026 12:06:40   0x00000000
AntigravityBot-Tunnel         Interactive   (Disabled)
```

`0x800710E0` is win32 **4320** — *"the operator or administrator has refused the
request."* The task is registered **Interactive only**: at 08:50 nobody is logged on,
so it does not run. What actually starts the bot is the **logon** trigger — today at
**12:06**, which is why 177 minutes are missing. [VERIFIED]

**A trap for the next reader:** `antigravity-autostart.xml` in the repo declares
`<UserId>S-1-5-18</UserId>` (SYSTEM) with `HighestAvailable` — which would *not* be
Interactive. **The registered task does not match the XML in the repo.** Anyone
reading the XML concludes this is already fixed. It is not. [VERIFIED]

`test/launcher.test.js` documents the incident in detail and cannot see it, because it
reads `start-bot.ps1` as a *string*. A source-text test cannot observe a Task Scheduler
principal.

### 2.2 The fix, and its one real cost

Re-register the task with "Run whether user is logged on or not". This requires storing
the account password in the Windows Credential Manager — which is why it was not done
(`docs/093:110-121`). **[OPINION]** That trade is worth taking: the alternative,
measured, is losing a fifth of the data the ten-year thesis depends on.

**This is a Tier-0 change to the operator's machine, not to the repo. It is yours to
make, not mine.**

---

## 3. MONEY AND RISK

The chokepoint architecture is genuinely well built and unusually well argued.
`risk-guard.js:84-97` captures the connector's `placeOrder` and **replaces the
connector's own method with a thrower** (`RISK_BYPASS_ATTEMPT`), so a stray direct
call fails loudly. Approvals are **bound, single-use, and expire in 30 seconds**
(`risk-guard.js:169-206`). Reducing orders are correctly exempt from the kill switch
and breaker, with the reasoning written down (`risk-guard.js:126-146`). The guard is
constructed **before** every engine, deliberately (`server.js:236-248`).

The inputs to it are not wired.

### 3.0 Five different capital figures are live at once — [VERIFIED]

Measured today, from the running configuration:

| Source | Value | Role |
|---|---|---|
| `.env CAPITAL_TOTAL` | **₹25,00,000** | loses — overridden |
| `data/config-overrides.json CAPITAL_TOTAL` | **₹1,00,000** | **wins**, and is what the risk layer reads as equity, start-of-day equity *and* peak equity |
| `config-overrides STRANGLE_CAPITAL` | **₹7,00,000** | what the enabled selling engine sizes against |
| `data/equity-nifty.json` | **₹97,886** | compounded by the NIFTY engine |
| `data/equity-sensex.json` | **₹88,011** *(consecLosses 2)* | compounded by the SENSEX engine |

`server.js` itself carries three different fallbacks for the same key: `|| null`
(`:384`), `|| 500000` (`:3675`, `:3716`), `|| 100000` (`:3754`).

**The consequence is arithmetic:** the risk layer believes the account holds ₹1L while
the one enabled selling engine deploys against ₹7L. **Every percentage-of-capital limit
is computed from a base 7× smaller than the capital one engine is actually using.**
And per §3.5 the two `equity-*.json` figures are compounded from **gross** P&L, so they
drift upward by the charge amount on every round trip.

### 3.1 The kill switch's automatic triggers are dead code — [VERIFIED]

`KillSwitch.evaluate({ dayPnlPct, consecutiveLosses, dataAgeMs })` is defined at
`kill-switch.js:212`. Repository-wide, its callers are `scripts/replay-bad-day.js` and
`test/risk-layer.test.js`. **In `server.js` the switch is only ever `trip()`,
`status()` or `reset()`.**

So: **day-loss limit, consecutive-loss limit and data-staleness never fire the global
kill switch in the running system.** The only automatic trigger that works is the
broker-error-rate counter — which only exists once orders are already going out.

### 3.2 The risk layer measures a book that excludes every engine that can trade — [VERIFIED]

`server.js:376-382` builds the book from five sources; `positions-book.js:179` has
exactly five adapters: `strangle`, `bounce`, `gamma-blast`, `signal-paper`, `ai-agents`.

**Absent:** `execution-engine` (SENSEX + NIFTY), `afternoon-engine` (×2), `pop-seller`,
`trend-ride-engine`, `limit-order-engine`, manual `tradeHistory`, and the TradingView
webhook — *precisely the paths that can place an order.*

`maxDeployed`, `maxOpenPositions`, `maxLotsPerInstrument` and both concentration checks
are therefore evaluated against the wrong book. **The same five-source book is used for
broker reconciliation** (`server.js:10441-10447`), so reconciliation cannot see the
order-capable engines either.

### 3.3 Everything the risk layer needs is null, and one env var removes all of it

`server.js:384-393` feeds the layer a **static `CAPITAL_TOTAL` constant** as equity,
start-of-day equity *and* peak equity, with `greeks: null`, `consecutiveLosses: null`,
`isExpiryDay: null`. Consequences traced into `risk-manager.js`:

| Check | Behaviour today |
|---|---|
| `dayLossLimit` | **UNEVALUABLE, always** |
| `dayTrailingDrawdown` | peak == equity → **always exactly 0%**; cannot fire |
| 4 greek checks | **UNEVALUABLE, always** |
| `marginHeadroom` | `marginVerdict` never supplied → **UNEVALUABLE, always** |
| `expiryNoNewEntry` | `isExpiryDay: null` falls to the else branch → **reports PASS on every expiry day** ← fail-*open*, in the one place gamma makes it most dangerous |

Under the default `RISK_FAIL_MODE: 'BLOCK'`, UNEVALUABLE counts as failure, so the
layer **refuses 100% of entries**. An operator who goes live, sees nothing trade, and
sets the one documented escape — `RISK_FAIL_MODE=WARN` — turns **every one of those
checks into a warning simultaneously.**

**[OPINION]** This is the single most likely path from "safe today" to "unguarded live
system", and it is one environment variable. The fix is not to remove the escape; it is
to wire the inputs so the escape is never reached for.

### 3.4 No single global stop — [VERIFIED]

`/api/engine/halt-all` disables **four** engines and does not trip the kill switch.
`/api/risk/emergency-stop` covers **two**, sets `.autoEnabled = false` directly —
bypassing the durable-halt invariant at `execution-engine.js:826-834` — and does not
persist. Neither touches `strangle`, `gamma-blast`, `bounce`, `signal-paper`,
`ai-agents`, `trend-ride`, `limit-order`, the AmiBroker bridge, or the TradingView
webhook.

### 3.5 Live-order engines compound **gross** P&L into persisted equity — [VERIFIED]

`execution-engine.js` imports `roundTripCharges` and uses it **only** in the pre-trade
edge guard (`:584`). Realised P&L at `:807-808` is gross; `:817` feeds that gross figure
to `recordTradeResult`, which compounds it into `this.capital` and persists it
(`:235`). `afternoon-engine.js` repeats the pattern. `pop-seller`, `signal-paper` and
`bounce` apply no charges at all.

**The equity file drifts upward by the full charge amount on every round trip** — and
that equity is what sizing and the day-loss brake read.

### 3.6 Other confirmed defects on the money path

| ID | Finding | Severity |
|---|---|---|
| **F21** | `strangle-engine.js:314` — `Math.max(qtyPerLeg, recommendedLots)`. The sizer can only ever **increase** size; a sizer that cannot reduce is not a sizer | HIGH |
| **F22** | `position-sizer.js:44` — strangle margin ₹1,30,000 against a **measured** ₹1,80,959 (`server.js:6679-6683`). **28% low → ~1.4× oversizing.** The constant is unchanged since the measurement | HIGH |
| **F1** | `limit-order-engine.js:410` sends without ever requesting an approval → always `RISK_NO_APPROVAL`, caught and downgraded to `BROKER_ERROR`. A broken path advertised as working; the obvious "fix" is to route around the guard | HIGH |
| **F2** | `modifyOrder` / `cancelOrder` are proxied straight through (`risk-guard.js:106-111`) — no approval, no breaker, no kill switch — **and neither method exists on the connector**, so an amend would `TypeError` mid-ladder after a live place | HIGH |
| **F6** | The guard validates `lots`; the broker is sent `quantity`. `server.js:10240-10247` approves `1 lot` and sends `quantity: 1` — one contract, not one SENSEX lot of 20. **A unit error cannot be caught by the chokepoint** | HIGH |
| **F3** | `/api/webhook/tradingview` is a live order path whose shared secret defaults to the literal string `antigravity`, and it is deliberately allowlisted out of route-guard | HIGH |
| **F24** | `pop-seller.js:437-441` — `buildIronCondor()` returns **two naked shorts**, `maxLoss: null`. The module is honest in its fields and its own limitations list; the **name** is what the next caller will read | HIGH *(paper-gated)* |
| **F19** | Four live-order engines take `lotSize` from a **literal in `server.js`** (`:3843, 4012, 4150, 4213`), not from `instrument-registry`. Correct today; silently stale after any SEBI contract-size revision — and F6 means the guard cannot catch it | MEDIUM |
| **F27/F28** | `charges.js` is **not date-aware** — every multi-year backtest applies today's rate card to every historical bar. And `.env.example` ships `CHARGE_STT_SELL_PCT=0.0625` against a code default of `0.1`; `cp .env.example .env` silently cuts modelled cost by 5.7% | HIGH |

### 3.7 What is genuinely right, and must not regress

`risk-manager.js:64-71` refuses to size any intent without a `stopDistance`, reasoning
that *"sizing from capital instead would silently change the risk per trade."*
`kill-switch.js:73-83` reads a corrupt state file as **TRIPPED**. `server.js:444-456`
returns `Number.MAX_SAFE_INTEGER` when the trade-count file is unreadable, because
`null >= 5` is false and would have removed the cap. `instrument-registry.js` fails
closed on an unknown lot. `live-connector.js:410-427` passes `retries: 0` with a
written rationale. The `UNKNOWN ≠ ZERO` discipline is applied correctly and
consistently across `positions-book.js`, `risk-state.js`, `broker-positions.js` and
`reconciliation.js`.

---

## 4. THE CONTROL SURFACE

> ### ⚠️ THIS SECTION WAS WRONG, AND IS REWRITTEN. 2026-09-08.
>
> The first version of §4 reported **"57 of 69 mutating routes ungated"** and named
> `/api/trade/execute`, `/api/execution/enable`, `/api/bot/start` and
> `/api/position/enter` among them. **That is false.** All four are gated.
>
> **The error:** I counted routes whose `app.post(...)` line literally contains
> `control(` and called every other one ungated. I missed
> `installRouteGuard(app, {...})` at **`server.js:298`**, which wraps *every*
> mutating route registered after it — 60 of them — leaving only an explicit,
> reasoned allowlist. Grepping for one spelling of a control and inferring the
> absence of the control is exactly the mistake this document criticises
> elsewhere: a source-text check standing in for a behavioural one.
>
> **What settles it:** each of the four returns **HTTP 401** to a request carrying a
> tunnel-like `x-forwarded-for`, probed live. A denial changes nothing, so the
> probe was safe. That test was available to me before I published the number and
> I ran it only on a route I had already classified as gated.

Re-measured, live, from the running server's own `/api/attestation`:

| Measure | Value | Evidence |
|---|---|---|
| Mutating routes | **72** | `/api/attestation` |
| **Gated** | **60** | — |
| **Ungated** | **12** | — |
| Bind address | `0.0.0.0` | `server.js:10506` |
| `AUTH_ENABLED` | unset → **false**; `requireRole` is a **no-op** | `auth.js:20, 105-106` |
| `CONTROL_TOKEN` | **unset** → control-auth drops to loopback-only (correct, fail-closed) | `control-auth.js:197-201` |

The twelve, in full, each carrying a written reason the install test requires to be
at least 30 characters long:

```
POST /api/amibroker/order      POST /api/auth/login       POST /api/pop/payoff
POST /api/amibroker/signal     POST /api/auth/logout      POST /api/screener/backtest
POST /api/amibroker/webhook    POST /api/engine/halt-all  POST /api/screener/run
POST /api/webhook/tradingview  POST /api/pop/close        POST /api/strategy/payoff
```

**This is a defensible list, not a gap.** Four carry their own shared secret; two are
the login pair, and requiring a credential to obtain a credential is a locked door
with the key inside; two only ever *reduce* exposure; four are pure computation.

### 4.1 What remains true, and it is narrower

- **The AmiBroker and TradingView secret defaults to the literal string
  `antigravity`** (`server.js`, and `.env` sets it to exactly that). Four of the
  twelve ungated routes are gated by it alone, and one of them — the TradingView
  webhook — is a live order path. **This is the real finding in §4.** It is F3 in
  §3.6 and it did not need the wrong number to justify it.
- **`AUTH_ENABLED` is off**, so `requireRole` is a no-op. That is a *different*
  control from the route guard, and it remains open.
- **`CONTROL_TOKEN` is unset**, so control-auth is in loopback-only mode. Correct
  and fail-closed — and it means the operator's phone cannot reach a control
  endpoint through the tunnel, which is a usability cost of a safe default, not a
  hole.

### 4.2 The tunnel — a second correction, made earlier the same day

On 2026-09-07 I reported live public exposure via the cloudflared tunnel
`algo.sareetex.in`. **Re-checked: `cloudflared` is not running, and the
`AntigravityBot-Tunnel` scheduled task is Disabled** (last run 2026-05-23).

The configuration is real — `~/.cloudflared/config.yml` maps that hostname *and a
catch-all for any hostname* to `localhost:3000`, and `start-all.bat` launches it —
so the exposure is **latent and one command away**. It was not active.

### 4.3 Why two corrections in one section is itself the finding

Both errors ran the same way: a **source-text inference published as a
measurement**, when the behavioural check was cheap and available. The tunnel
claim needed `Get-Process cloudflared`. The gating claim needed one `curl`. Neither
was run before the number was written down.

This document's entire argument is that the repository confuses what it has
checked with what it has assumed. §4 did it twice in one page, and it is left
here in full rather than quietly rewritten.

---

## 5. STRATEGY EVIDENCE

Enable-state resolves from `data/config-overrides.json`, applied **last** at boot
(`server.js:10531-10545`), so it beats both the code defaults and `.env`. That file is
the ground truth for what is running. Read today:

```json
{ "CAPITAL_TOTAL": 100000, "STRANGLE_ENGINE_ENABLED": true, "STRANGLE_CAPITAL": 700000,
  "STRANGLE_FORCE_CONDOR": true, "SENSEX_DIRECTIONAL_AUTO": true, "NIFTY_DIRECTIONAL_AUTO": false,
  "GAMMA_BLAST_ENGINE_ENABLED": true, "AI_AGENTS_ENABLED": true, "SENSEX_AFTERNOON_AUTO": true,
  "NIFTY_AFTERNOON_AUTO": true, "BOUNCE_ENGINE_ENABLED": true, "TREND_RIDE_ENABLED": true }
```

### 5.1 Engine × evidence

| Engine | Running? | Evidence grade |
|---|---|---|
| `execution-engine` (directional buying) | **SENSEX ON**, NIFTY off | **MEASURED — NEGATIVE.** PF 0.94 over 1,200 trades; that backtest itself carried look-ahead and no costs |
| `afternoon-engine` | **ON, both** | **UNKNOWN.** No afternoon backtest exists anywhere; no `bt-*.js` targets it |
| `strangle-engine` (forced **condor**, ₹7L) | **ON** | **VOID** for the strangle; the condor is now **MEASURED — NEGATIVE**: mean **−0.4 points/expiry** over 448 expiries, weekly t = 0.57 (docs/115). It was UNKNOWN when this table was written on the morning of 2026-09-08 |
| `agents-engine` | **ON** | **UNKNOWN.** No backtest. Ships a retracted 81% figure — §5.3 |
| `bounce-engine` | **ON** | **UNKNOWN.** Header claims validation; `:14` says *"Validated on a SINGLE day of data"* |
| `trend-ride-engine` | **ON** | **MEASURED on the underlying** (1,816 events, 70/30 OOS); **UNKNOWN as an option net of costs — and it says so** |
| `gamma-blast-engine` | **ON** | **MEASURED phenomenon, UNKNOWN edge — and it says so** (`:38-42`) |
| `low-signal` | ON (tracker) | **MEASURED AND EXPLICITLY NOT SIGNIFICANT** — best case t=1.99, n=96, ~30 variants tried. The best-evidenced item in the repo |
| `pop-seller` | paper-gated | **MEASURED — NEGATIVE.** *"IC backtest 0/26 wins"*, and displayed as such on the page |
| `candlestick-patterns` | display, always on | **UNKNOWN, and it claims otherwise** — §5.3 |

### 5.2 The asymmetry

**Five engines are enabled with no measured edge**, and in three cases the override
silently defeats a *safer* setting written in `.env`:

- `SENSEX_DIRECTIONAL_AUTO: true` overrides `.env:68 SENSEX_AUTO_ENABLED=false` —
  **turning on a strategy measured at PF 0.94.** The safer flag loses.
- `SENSEX_AFTERNOON_AUTO` / `NIFTY_AFTERNOON_AUTO: true` override
  `.env:141 AFTERNOON_ENABLED=false` — for a strategy with **zero** backtest.
- `STRANGLE_ENGINE_ENABLED: true` + `STRANGLE_FORCE_CONDOR: true` +
  `STRANGLE_CAPITAL: 700000` override a code default of *off, not-condor, ₹1L*. The
  justification in `strangle-engine.js:5-6` is a **naked-strangle** backtest that
  collapses from 88.4% / PF 7.41 to **46.5% / PF 0.55** once the day's-close look-ahead
  is removed — and the structure actually running, the condor, **has never been
  backtested at all.**

**And the inverse:** the one result in this repository with a measured positive edge —
**weekly expiry-day selling, no stop, t = 2.50 over 303 expiries** (docs/104, docs/109)
— **is implemented by no enabled engine.** `strangle-engine` runs a condor with
`stopMult: 2.0`, i.e. the stop that docs/109 measured as strictly worse.

**[OPINION]** This is the most consequential finding in the document after §2. The
system is running five things it has not measured and is not running the one thing it
has.

### 5.3 Numbers displayed to the user that are not measurements

| Where | What it shows | Reality |
|---|---|---|
| `agents-engine.js:768` → **`public/agents.html:293`, `public/quant.html:363`** | *"the condor play follows the backtested selling edge (**81% win**, defined risk)"* | The 81% traces to the backtest that `docs/REVIEW-selling-edge-invalidated.md` **rejects**. Rendered verbatim in the live UI while the engine is enabled. **[VERIFIED]** |
| `docs/056-USER-MANUAL.md:420-422` (and the shipped PDF) | *"**What is proven:** option selling has an edge across 600 days — 81% to 91% win rates"* | Same invalidated result, filed under "proven", in user documentation |
| `candlestick-patterns.js:344` → `public/pattern-signals.html:324` | `// TF reliability (backtest-grounded)` → displayed as **"reliability 100%"** | **There is no `bt-patterns.js` and no candlestick backtest anywhere in this repository.** [VERIFIED] Raised as P0 in six separate audit documents; still present |
| `candlestick-patterns.js:279` | `confidence = max(45, min(95, 50 + \|score\|*50))` → **"X% confidence"** | A rescaled heuristic, shown as a probability |
| `server.js:9339-9356` | *"adjusted probability ≥75%"* | Built by adding hardcoded integers (`+6, −14, −4, +8, −18`) to a base. Its companion gate `maxFromLowPct: 8` **is** measured on 465,400 contract-days — the two sit in the same object and read as equally grounded. `minProbability: 75` has no cited measurement |
| `server.js:2217-2218` | **"10X-50X"** payoff label | Emitted from a threshold on that unvalidated confidence score |
| `server.js:3691, 3727, 5857, 5860, 8716, 8772` | `winRate: 0, profitFactor: 0` when there are **no trades** | Unknown→Zero, which this project forbids everywhere else. The correct form exists 200 lines away at `server.js:8222` (`winRate: null`) |

For contrast, and these are the house standard: `public/pop.html:136` shows *"the
iron-condor backtest scored **0 wins in 26**"*; `low-signal.js` never lets the
expectation travel without its t-statistic; `public/capture.html:709` refuses to print
a percentage until the session gate opens; `public/greeks.html:509` says *"A model
probability, not a measured win rate."*

### 5.4 Backtest quality

- **Look-ahead is still live in two scripts.** `bt-lib.js:22` exposes `underlying` =
  UDiFF column 20 = **the day's close**, and `bt-strategies.js:32,94-95` and
  `bt-strangle-costs.js:45-47` centre a strangle on it and sell at the same day's open.
  `bt-strategies.js` is what produced the *"89% win"* quoted in `strangle-engine.js:5`,
  and it carries **no void marker**; `bt-strangle-costs.js:17-19` still calls itself
  *"the validated run."* The JSON artefacts were honestly renamed
  (`…-VOID-lookahead.json`); the scripts that generate them were not.
- **`bt-lib.js:16 LOT = 75`** — measured **wrong on 356 of 600 days (59.3%)**.
- **Clustering is handled correctly once and nowhere else.** docs/104 aggregates to the
  expiry — *"ten strikes on one day move together and are not ten observations"* — and
  reports per-trade (n=4,480) and per-expiry (n=448) side by side without merging them.
  **`bt-buylow-slippage.js` treats 465,400 contract-days as independent and reports no
  t-statistic at all.** docs/111's headline table inherits that. *(That script is mine,
  from 2026-09-07. The correct unit there is the day, not the contract-day.)*
- **A control exists in exactly two places** — docs/111 (buy-at-open = +0.3%) and
  docs/095 (random entry). Absent for strangle, condor, gamma-blast, afternoon, bounce
  and agents.
- **Seeds are fixed wherever randomness is used.** No unseeded `Math.random()` in any
  backtest.

### 5.5 What the buy-low and stop work actually established

- Buying a near-ATM option at the open and holding to the close is worth **+0.3%** over
  465,400 contract-days. **The entire measured result is entry timing**, not the option.
- The decay curve: low+2% keeps 91% of the ceiling, low+5% keeps 77%, **low+40% keeps
  zero** — indistinguishable from no skill. Win rate crosses 50% at about +10-12%.
- Expiry day is a different trade: **56.6%** of expiry-day near-ATM options close at
  their own low, against 19.0% at 14+ DTE. *"On screen they look identical."*
- The largest single filter is **tradeability, not signal**: without a ₹10 premium
  floor, expiry-day contracts return **−483.5%**, because ₹20 per leg does not shrink.
- **Every buy-low number is a ceiling** — the day's low is knowable only afterwards.
- **docs/106 is retracted.** It found a stop improved the twelve-year selling edge, and
  flagged its own single assumption: that a stopped trade fills at its trigger.
  docs/108 measured 3.87M one-minute bars: the median fill is **3.92% past the
  trigger**, p90 **26.96%**, p95 **49.10%**. docs/109 re-ran the ladder drawing
  slippage from that distribution, seeded, 400 runs: **the stop beat the no-stop
  baseline in 0 of 400.** *"The stop pays about 5 points of slippage for every 1 point
  of tail it saves."*
- docs/109 §6 states a residual bias **in the unfavourable direction and declines to
  correct it** — only 18 NIFTY expiry-day triggers exist, so the borrowed slippage
  distribution is *"very likely too kind."* That is the right way to leave a limitation.

---

## 6. VALIDATION STANDARDS — what the literature requires

External research for this document **largely failed**: of 106 research agents, 63 hit
a rate limit, and the synthesis step failed with them. **The India-specific strands —
STT/CTT rates including 2026 changes, exchange and SEBI charges, weekly-expiry
rationalisation, SPAN/exposure margin, and SEBI's retail algo-trading framework — did
not complete and are recorded here as [UNKNOWN], not filled in from memory.**

One strand did complete, verified 3-0 against the primary source
(Bailey & López de Prado, SSRN 2460551), and it lands directly on this repository:

1. **A backtest that does not disclose the number of trials attempted carries no
   evidential weight.** *"a backtest where the researcher has not controlled for the
   extent of the search involved in his or her finding is worthless, regardless of how
   excellent the reported performance might be … After a sufficient number of trials,
   it is guaranteed that a researcher will always find a misleadingly profitable
   strategy, a false positive."*

2. **Repeated hold-out is not out-of-sample.** *"If we apply the holdout method enough
   times (say 20 times for a 95% confidence level), false positives are no longer
   unlikely: They are expected."*

3. **The Deflated Sharpe Ratio deflates by five further quantities** — skewness,
   kurtosis, sample length, the variance of Sharpe across trials, and the number of
   independent trials — because the null is the *expected maximum* Sharpe, which is
   strictly greater than zero and rises with both.

4. In the paper's worked example an **annualised Sharpe of 2.5 over five years of daily
   data fails at 95%** once trials and non-Normality are accounted for.

### 6.1 What that means for this bot specifically

- **Short premium selling is exactly the skewed, fat-tailed case point 3 penalises.**
  Its negative skew means it must clear a **higher** Sharpe than a symmetric strategy
  to reach the same confidence. No result in this repository has been deflated.
- **Of 24 `bt-*.js` scripts: 2 compute a Sharpe, 1 reports a t-statistic, and none
  reports a trial count.** [MEASURED]
- `bt-validate.js` **already implements** PSR, DSR with the expected-max-Sharpe null,
  walk-forward and purged k-fold with embargo — and cites the same SSRN paper the
  external research independently surfaced. **No backtest routes through it.** [VERIFIED]
- Point 2 bears directly on the 20-session gate in `docs/112`. Twenty sessions used as
  twenty successive hold-outs, with any threshold adjusted between them, is not
  evidence — it is the exact procedure the paper says manufactures a false positive.
  **The gate is only valid if nothing is tuned while it fills.** That constraint is
  already written into `docs/112` step 1; this is independent confirmation of why.

### 6.2 The lesson this repository already learned, in its own words

`test/bt-validate-lookahead.test.js` records that the validator itself once contained
look-ahead — it chose strikes from the day's *close* and sold them at the same day's
*open* — and printed:

```
Trades: 129 | Win% 91.5 | Sharpe 0.846
Deflated Sharpe (12 trials): DSR=0.9999 → PASS (edge real @95%)
VERDICT: Edge survives Deflated-Sharpe + walk-forward + purged k-fold
```

The test's own summary is the best sentence in this repository, and it is the reason
§6 sits below §2 and §3 in priority:

> *"Purged k-fold defends against overfitting. Deflated Sharpe defends against
> selection bias. PSR defends against luck. NONE of them defends against look-ahead.
> Feed a leaky strategy into a perfect validator and you get a rigorously computed,
> statistically confident, completely wrong answer."*

---

## 7. TESTS AND OPERATIONS

### 7.1 A test is deleting a live ledger — [VERIFIED]

`test/confirmed-signals.test.js:9` builds a path into the **real** `data/` directory
and `:13` unlinks it, called four times including as the file's last statement.
`confirmed-signals.js:20` hardcodes the same path with **no environment override**, so
the file cannot be redirected.

This is the same defect that destroyed the operator's paper ledger on 2026-09-02. The
fix was written as a general mechanism — `test/run.js:26-30`, *"Redirecting here fixes
every suite at once, including ones written later that nobody remembers to check"* —
and the map it built has **exactly one entry**, `POP_BOOK_FILE`.

Measured scope of what that mechanism can protect:

| | |
|---|---|
| Production modules holding a hardcoded `data/` path | **27** |
| Hardcoded `data/` paths in those modules | **51** |
| Modules accepting an environment override | **1** (`pop-seller.js`) |

**The runner can redirect 1 of 51 paths.** The mechanism is right; it was never
extended to the modules it needs to cover. `data/confirmed-signals.json` exists on disk
right now, so nothing is currently lost — but the mechanism is unchanged. [VERIFIED]

*(One adjacent case, checked and cleared: `test/calibration.test.js:120` **reads** real
`data/ai-agents-trades.json` and writes only to a temp dir. Safe — though it does mean
a suite's verdict depends on live operator data.)*

### 7.2 "119/119 passed" overstates what was checked

`test/run.js:38-41` counts a suite as passing on **exit code 0**. Four suites exit 0
after explicitly announcing they verified nothing when no server is listening:
`route-smoke`, `capture-wiring` (§3), `route-guard-install` (§3), `greek-provenance`.

These files are unusually honest in their *output* — `route-smoke` prints *"{n} routes
were NOT checked. This is not a pass; it is an absence of evidence."* — and the exit
code says PASS anyway. **On any machine where `npm test` runs with the bot stopped, the
suite built specifically to catch dead routes checks zero routes and is counted green.**

**18 suites never execute a line of production code**; several assert on comment prose.
`test/stock-fundamentals.test.js:69` asserts that the string `unknown, not zero` appears
in the source. `test/readiness.test.js` — the suite for the route that returned HTTP 500
while it passed — is still 100% regex over `server.js` and would still pass if the
handler body were `throw new Error()`.

**Two ratchets cannot fail:**

- `test/route-guard.test.js:153-162`, labelled *"THE RATCHET"*, asserts
  `ALLOW.length === 2` against a **local literal it declares three lines above**. It
  never reads `server.js`. The real allowlist has 12 entries. This asserts `2 === 2`.
  *(The genuine check does exist, at `test/route-guard-install.test.js:85-98`.)*
- `test/capture-coverage.test.js:150-155`, labelled *"a RATCHET on a measured fact"*,
  asserts that a subset is no larger than its superset and that a mean of non-negative
  values is non-negative. It **prints** the real capture numbers from §2 and asserts
  none of them. Capture could regress to zero days from the open and it stays green.

Route coverage, measured: **161 GET `/api` routes and 69 mutating routes registered;
~70 `/api` paths mentioned anywhere in `test/`, mostly inside a regex.**

### 7.3 Nothing tells a human anything — [VERIFIED]

```js
// server.js:52-54
// Telegram integration removed. `telegram` stays null so every guarded
// `telegram?.enabled` call site throughout the file safely no-ops.
const telegram = null;
```

Every alert path in the file is dead code: token expiry, data-source watchdog state
change, generic events. No other transport exists anywhere in the tree — no SMTP, no
Twilio, no Slack, no outbound webhook.

`/healthz` returns `status: 'ok'` unconditionally and knows nothing about halted
engines, corrupt ledgers or a stale feed — **a health check that cannot fail is not a
health check.** `ops-health.js` computes a real `OK`/`ATTENTION` verdict and `/healthz`
does not consult it. Nothing polls either one.

The sharpest version: **the data-source watchdog correctly detects HEALTHY → DEGRADED →
DOWN and its only escalation is a `console.log` plus the dead `telegram` branch — and
`start-bot.ps1:59` launches the server with `-WindowStyle Minimized`.** The system
detects its own failure and has no way to say so.

### 7.4 On crash, nothing restarts it

Three mutually-unaware start paths exist: `start-bot.ps1` (five processes, with a
"already running?" guard added after a double-launch caused an Upstox rate limit),
`START.bat` (server only), and `ecosystem.config.js` / pm2 (**server only**).

**The live process is not under pm2** — it was launched by `start-bot.ps1` via
`cmd /c`. So `autorestart: true` supervises nothing, and `npm run pm2:start` would
start 1 of the 5 processes the system needs. `STOP.bat` kills only what listens on
port 3000, leaving four warehouse helpers polling the broker.

### 7.5 Credentials

Broker tokens live in plaintext in `.env` (gitignored, and excluded from the Docker
context by a test that re-implements Docker's ignore semantics — good work). **Refresh
is manual**: `refresh-token.bat` opens a browser for Dhan OAuth. The expiry warning
fires once daily at 08:30 into a minimised console and the dead telegram branch.
**Upstox has no refresh path at all** — the token is read once at startup and the
connector simply refuses to connect when it is gone.

`server.js:2692` still rewrites the entire `.env` file — credentials included — from an
HTTP callback, non-atomically. `safe-write.js` exists and solves exactly this.
[VERIFIED, unchanged since the July audit]

---

## 8. DATA INTEGRITY

### 8.1 The `null ≠ 0` fix was applied one layer too late — [VERIFIED]

This is the most important technical finding in the document, because it means work
already done did not achieve what it was believed to achieve.

`upstox-connector.js:303-321` — the function that builds every option leg — contains
**fifteen `Number(x || 0)` coercions on exactly the fields the defect class targets**:

```js
306:  const oi = Number(md.oi || 0), prevOi = Number(md.prev_oi || 0);
310:  oi, changeOI: prevOi ? (oi - prevOi) : 0,
312:  iv: Number(g.iv || 0),
317:  delta: Number(g.delta || 0), gamma: Number(g.gamma || 0),
318:  theta: Number(g.theta || 0), vega: Number(g.vega || 0),
```

`g = o.option_greeks || {}` — when the vendor omits the whole Greeks object, all five
Greeks become `0`, not absent.

**The same file defines the correct helper at line 20** — `const num = (v) => … ? null
: Number(v)`, commented *"null, never 0"* — and uses it in `getBasketMargin` and
`getIndexQuotes`. `_leg` does not. Same file, two standards; **the market-data path got
the wrong one.**

Now the trace that makes this severe. `server.js:773-789` documents the previous
incidence of this bug and adds `_numOrNull` as the fix, with the correct diagnosis:

> *"`_updateOptHL` guards its OI write with `if (Number.isFinite(Number(oi)))` … but
> every caller wrote `Number(leg.oi || 0)`, which is finite whether or not the feed
> supplied anything. The guard was correct and every caller disarmed it."*

The caller was repaired — `server.js:2923` now reads `_numOrNull(leg.oi)`. **But
`leg.oi` arrived from `upstox-connector.js:306` already converted to `0`.**
`_numOrNull(0)` returns `0`, which is finite, so `server.js:813` writes `rec.oi = 0`
exactly as before. **The 2026-09-02 fix repaired the second launderer while the first
one, one function upstream, was left in place.**

A consequence worth stating plainly: the Greek-provenance measurement added in the same
commit (`server.js:2952-2965`) tests "did the vendor supply this?" as
`Number.isFinite(v) && v !== 0`. That test is only meaningful *because* the connector
turned absences into zeros, and it is wrong in the other direction — **a genuine delta
of exactly 0 on a far-OTM leg is labelled `model` or `null` rather than `feed`.** The
"91 of 166 legs had all four from the vendor" figure was measured on already-laundered
data.

`changeOI` is worse in kind: `prevOi ? (oi - prevOi) : 0` emits *"I don't know
yesterday's OI"* as *"OI did not change"*, and that feeds the OI-buildup analytics.

### 8.2 A leg with no delta renders as 100% probability of profit — [VERIFIED]

`public/ami-heatmap.html:498`:

```js
function pop(delta){ return Math.max(0,Math.min(100,(1-Math.abs(Number(delta)||0))*100)); }
```

Traced end to end: vendor omits Greeks → `delta: 0` → `metric('delta')` returns `0` and
ships `deltaSrc: null` alongside it, **specifically so a consumer can detect this** →
`ami-heatmap.html` fetches that endpoint and **never reads `deltaSrc`** → `pop(0)` =
`(1-0)*100` = **100** → painted bright green as the highest-confidence cell on the page.

**A strike the vendor knows nothing about is displayed as the safest one, precisely
because nothing is known about it.** The provenance marker that would prevent this is
computed, shipped to the page, and ignored.

### 8.3 A fabricated 12% IV, averaged and reported as a measurement — [VERIFIED]

`server.js:3308, 3348`: `iv: s.ce.iv || 12`. These two endpoints call the connector
**directly**, bypassing `normalizeLeg`, so there is no Black-Scholes recovery — when
Greeks are absent `s.ce.iv` is `0` and `0 || 12` substitutes a **made-up 12% implied
volatility**. That number is then averaged (`server.js:3324`) and published as
`ivSummary: { overallIV: avgIV, ivPercentile: 50 }` — where **`ivPercentile: 50` is a
hardcoded literal with no computation anywhere behind it.**

On a session where the vendor withholds Greeks, the panel reports *"Overall IV 12.0%,
percentile 50"* with no error and no null. Every value on it is manufactured.

### 8.4 The rest of the null-laundering chain

- **`server.js:2910`** — `Number(chain?.atmStrike || Math.round(spot / meta.step) * meta.step)`.
  `strike-resolver.js:33-37` returns `null` **on purpose** when spot is unusable, and
  the connector comments *"null (not a fabricated 0)"*. The caller `||`-s it back:
  `null || Math.round(0/50)*50` → **`0`**. Downstream, `isATM` is false on every row,
  ATM volumes stay 0, `pcrATM` = 0, and max-pain falls back to strike 0.
- **`server.js:8674`** — `parseFloat(t.finalPnlAbs || 0)`: a trade whose P&L was never
  written books as ₹0 and counts as neither a win nor a loss, silently inflating the
  trade count.

### 8.5 The DataGate is consulted by nothing — [VERIFIED]

`data-quality.js`, `feed-health.js` and `data-gate.js` are careful modules that
correctly return `null` for undecidable freshness. Every reference to `dataGate` outside
the module is **read-only reporting** — status endpoints, a debug route, an aggregator,
attestation. **`dataGate.checkStrategy` has zero call sites outside its own test.** No
engine calls it. `DQ_BLOCK_ON_STALE: true` is a setting that cannot block anything.

And the system already says so, in a form that reads as benign: `attestation.js:284-287`
reports `active: null, note: 'data gate exists but no consumers supplied — unevaluable'`
because `server.js:10496-10501` supplies `orderConsumers` and `killConsumers` but **not
`dataConsumers`**. "Unevaluable" is literally true and indistinguishable from the actual
state, which is "no consumer holds it".

### 8.6 A 5-minute-old quote is reported *fresh* after every restart

`data-quality.js:234-236`: the staleness threshold is the **median inter-tick gap × a
multiple**, but the median is `null` until 5 price *changes* have been observed — and
until then the only bound is `DQ_STALE_CEILING_MS: 900000`, **15 minutes**.

So `freshness()` returns a confident `priceStale: false` for any instrument with fewer
than 5 observed changes, up to a quote age of 15 minutes. Two populations hit this:
**every instrument after every restart** (the map is not persisted), and **illiquid
far-OTM strikes permanently** — the module's own data records 19 of 186 strike-sides
untraded on a live NIFTY chain, which are exactly the legs most likely to be genuinely
stale. The `null`-when-undecidable discipline is applied to `lastPriceAt` and not to the
median.

**Two flags can never fire.** `server.js:6653` passes `exchangeTs` = `snap.timestamp`,
which `server.js:3044` sets to **the server's own receive time**. So `CLOCK_SKEW`
(`|now − exTs|` ≈ 0) and `TIMESTAMP_REGRESSION` are **comparing the clock against
itself.**

**And nothing watches for the poller dying.** `feed-health.js` opens an outage only from
*inside* `notePoll()`. If the polling timer stops firing, `notePoll` is never called and
no outage is ever opened — **silence is invisible to the silence detector.**
`heartbeat.js` would catch it and `server.js` registers exactly **one** beat
(`reconcile`); the chain poller, the feed and the capture loop have none.

### 8.7 Open paper positions vanish on restart, and are erased from the ledger

Three engines hold open positions in module-instance `Map`s with **no persistence**:
`low-signal.js:143-144`, `gamma-blast-engine.js:86`, `bounce-engine.js:35-36`.

`gamma-blast-engine` is the clearest case. The trade record is appended to the ledger
**only on close**; entry writes nothing. So a restart with an open position means the
position is not resumed, not closed, and **never appears in the ledger at all**. Every
win-rate and expectancy computed from that ledger is therefore drawn from the subset of
trades that happened to close before a restart — and **restarts are not random with
respect to outcome** (a crash mid-move, a redeploy after a bad session). That is
survivorship bias, not noise, and it is the same defect class as the outcome-ledger bias
fixed on 2026-09-07.

The correct pattern exists in the same codebase: `agents-engine.js:275` —
`this._loadOpen(); // condors hold across days → survive restarts`.

Also volatile and unrestored: `hl-verify.js`'s `_log` — **the audit trail recording why
every high/low was accepted or rejected**, which exists only in memory with no writer.

### 8.8 `catch` blocks where "failed" and "empty" are the same answer

`upstox-connector.js:438-446` is the consequential one:

```js
} catch (_) { candles = []; }   // graceful — caller handles empty
```

The comment is the defect. A 429, a timeout, an expired token and *"that date was a
market holiday"* all produce an identical empty result, across **nine** call sites —
including the last-session H/L walk-back, which steps backwards day by day looking for a
session with data. **A transient auth failure on the correct day reads as "no trading
that day", and the walk-back silently attributes the previous session's high and low to
the wrong date.**

`option-warehouse.js:122` and `warehouse-derive.js:112` do the same at directory level:
an `EACCES` or a broken mount returns `{days:0, written:0, error:0}` — **`error` stays
0**, so a monitor watching the error count sees a clean run while nothing was mirrored.
The correct pattern is four lines below the wrong one, at `option-warehouse.js:126-129`.

### 8.9 Time — mostly right, one real exposure

The dominant idiom is correct and TZ-independent, and expiry parsing uses an explicit
`+05:30` offset that cannot shift a day. **The exception is `server.js:8654-8670`, the
P&L calendar**, which builds day keys from **local** time — and there is no `TZ` set in
`Dockerfile`, `docker-compose.yml`, `ecosystem.config.js` or `.env`, so a Linux
container runs at UTC. The totals happen to survive today only because the 5.5-hour
shift is smaller than the gap between market close and the next open. **Any deployment
west of UTC breaks it immediately.**

### 8.10 The pattern underneath §8

Every item above has the same shape, and it is not carelessness — it is **the repair
being applied one layer too late**:

- `upstox-connector.js` defines `num()` with the right doctrine and does not use it in `_leg`.
- `server.js:782` adds `_numOrNull` and fixes the caller — the value was already zeroed upstream.
- `server.js:2985` ships `deltaSrc` so the UI can tell absence from measurement — the page never reads it.
- `strike-resolver.js:36` returns `null` on purpose — `server.js:2910` `||`-s it back to 0.
- `data-gate.js` is correct in every detail — no consumer calls it.

**[OPINION]** The missing rule is one sentence: *a `null` that a module produced
deliberately may not be `||`-ed or `??`-ed away by anyone downstream.* It is mechanically
checkable, and the one mechanism that would check it — `attestation.js`'s
`consumersHolding` — is simply not being given a `dataConsumers` list.

---

## 9. WHAT TO DO, IN ORDER

Ranked by **(damage prevented) ÷ (effort)**. Tier 0/1 items are proposals only; nothing
below has been done.

### Now — loss that cannot be undone

1. **Re-register the scheduled task as "run whether user is logged on or not."**
   *(Tier 0 — the operator's machine, not the repo.)* Costs one stored credential;
   stops the loss measured in §2 at **21% of all available market time**. Also fix or
   delete `antigravity-autostart.xml`, which currently describes a task that is not the
   one registered.
2. **Give `confirmed-signals.js` an env override and add it to `LEDGER_ENV`** — then
   extend the same to the other 49 unprotected `data/` paths. The mechanism at
   `test/run.js:26-30` was written to cover everything and covers 1 of 51.

### Now — statements to the user that are false

3. **Remove the "81% win" from `agents-engine.js:768`** and from
   `docs/056-USER-MANUAL.md:420-422`. It is a retracted look-ahead result, rendered in
   two live pages and in shipped documentation as *"what is proven"*.
4. **Remove "backtest-grounded" from `candlestick-patterns.js:344`**, or stop
   displaying it as *"reliability 100%"*. There is no candlestick backtest in this
   repository. This has been filed as P0 in six audit documents and is still shipping.
5. **Replace the six `winRate: 0 / profitFactor: 0`-on-no-trades sites with `null`.**
   The correct form already exists at `server.js:8222`.

### Next — turn off what has not been measured

6. **Reconsider `data/config-overrides.json`.** Five engines are enabled with no
   measured edge, and three of those overrides silently defeat a *safer* value written
   in `.env` — including turning on a strategy measured at **PF 0.94**. Whatever is kept
   on should be kept on deliberately, not by a file that outranks `.env` without saying
   so. **[OPINION]** At minimum, `SENSEX_DIRECTIONAL_AUTO` and both `*_AFTERNOON_AUTO`
   should go off until something measures them.
7. **Decide what to do about the one measured edge that nothing implements** —
   docs/104's weekly expiry-day selling, no stop, t = 2.50 over 303 expiries. Either
   build it or write down why not.

### Next — wiring, not new capability

8. **Fix `upstox-connector.js:_leg` to use the `num()` helper defined at line 20 of its
   own file.** This is the highest-leverage change in the document: it is the upstream
   source of §8.1, §8.2 and §8.3, and the fixes already made downstream cannot work
   until it lands.
9. **Call `KillSwitch.evaluate()` on the existing poll tick.** The function, its
   thresholds and its tests all exist. Largest safety gain per line in the repository.
10. **Add `positions-book` adapters for the seven order-capable engines**, so the risk
    layer and reconciliation measure the book that can actually lose money.
11. **Wire real equity, realised P&L and expiry-day into `_riskStateNow()`**, and
    resolve the five capital figures in §3.0 to one. Fix `expiryNoNewEntry`, which today
    reports PASS *on expiry day*. **Until this is done, treat `RISK_FAIL_MODE=WARN` as
    forbidden** — it converts every permanently-UNEVALUABLE check into a warning at once.
12. **Apply `charges.js` where P&L is persisted**, not only in the pre-trade guard.
13. **One global stop** that covers every engine, trips the kill switch, and persists.
14. **Give `dataGate` a consumer** — and pass `dataConsumers` to attestation, so the
    attestation stops reporting "unevaluable" for a control that is simply unused.
15. **Persist open positions in `gamma-blast`, `low-signal` and `bounce`**, following
    `agents-engine.js:275`. Until then, every statistic from those ledgers is
    survivorship-biased by restart.

### Then — honesty of the test suite

16. **Make an UNEVALUABLE suite exit non-zero**, or have the runner report UNEVALUABLE
    as its own category beside PASS and FAIL. Merging them is the exact thing this
    project forbids everywhere else — and it is why "119/119" overstates what was
    checked.
17. **Delete or repair the two tautological ratchets.** One asserts `2 === 2` against a
    literal it declares itself; the other asserts that a subset is no larger than its
    superset. A fake ratchet is worse than none: it occupies the name.
18. **Route the backtests through `bt-validate.js` and record a trial count.** Both
    already exist; neither is used. Add a t-statistic and a clustering unit to
    `bt-buylow-slippage.js`, which currently treats 465,400 clustered contract-days as
    independent.
19. **Mark `bt-strategies.js` and `bt-strangle-costs.js` VOID in the source**, as their
    JSON outputs already are. `bt-strangle-costs.js:17-19` still calls itself *"the
    validated run."*

### Standing — do not disturb

20. **`docs/112` step 1: let 20 clean sessions accumulate, changing no threshold.**
    §6 is independent, external confirmation of why: twenty sessions used as twenty
    successive hold-outs, with anything tuned between them, is the exact procedure that
    manufactures a false positive at 95%.

---

## 10. WHAT I WOULD NOT DO

- **Add a strategy.** Nothing in §3 or §7 is a strategy problem.
- **Enable live trading.** 0 of 6, and §3.3 means the layer either blocks everything or,
  with one variable, almost nothing.
- **Fix `server.js:2692` by hand under time pressure.** It is the credential file;
  `safe-write.js` is the fix, and it deserves its own change and its own test.
- **Raise a ratchet to make a change fit.** Two are already fictional; a third would
  end the mechanism.

---

## 11A. WHAT WAS ACTUALLY DONE — 2026-09-08

Suite **124/124**. Nothing committed. **Nothing is live** — see 11B.

| § | Item | State |
|---|---|---|
| 1 | Scheduled task re-registered | **NOT DONE — yours.** Tier 0, your machine, and it needs a stored credential. `antigravity-autostart.xml` still describes a task that is not the one registered |
| 2 | `data/` paths a test can destroy | **1 of 51 fixed** (`confirmed-signals`), and `data-paths.js` + a ratchet at 49 make the rest cheap. The repaired test now redirects **itself** before requiring the module, so no invocation of it can reach `data/` |
| 3 | The retracted **81%** | Gone from `agents-engine`, `strangle-engine`, `server.js`, `docs/056`, `docs/MODULE-AI-AGENTS` — each with the reason in place |
| 4 | Candlestick *"backtest-grounded"* | Gone; the UI now reads *"agreement score N/100"* and *"weight 1.0 (assumed, not backtested)"* |
| 5 | Unknown→Zero | 5 sites → `null`. Every consumer in `public/` already tested `!= null` |
| 6 | `config-overrides.json` | **NOT DONE — yours.** §5.2 is the argument; which engines run is your decision, not mine |
| 7 | The measured edge nothing implements | **NOT DONE.** Needs a decision: build docs/104's rule, or write down why not |
| 8 | `upstox-connector._leg` | Done — and it found **four more launderers** downstream, including `oi: Number(leg.oi \|\| 0)` in the object `normalizeLeg` **returns**. `_fx()` added so formatting cannot resurrect a zero |
| 9 | `KillSwitch.evaluate()` | **Wired, OBSERVE-ONLY.** Reason in §11C |
| 10 | `positions-book` adapters | Done — and the real cause was **duplication**: the same five-engine literal in three places. Now one `_positionsBookAll()`, used by the risk state, `/api/positions-book` and the reconciler |
| 11 | Real risk inputs | `dayRealisedPnl`, `consecutiveLosses` (worst engine, not mean), `isExpiryDay` (from the registry), `minutesToClose`. **Equity still contested** — §3.0's five figures are now counted, published and warned about rather than silently resolved |
| 12 | Charges at persistence | Both engines. Also the **mark** on an open position, which my own test caught as a second site |
| 13 | One global stop | 11 engines + kill switch + persistence, per-engine result, `ok:false`/HTTP 500 if anything is still armed. `emergency-stop` delegates to it instead of being a weaker duplicate |
| 14 | `dataGate` | **Half.** Not wired to the order path (a money-path behaviour change). The attestation now names its consumers, so it reports *"0 of 5 hold the data gate"* instead of *"unevaluable"* |
| 15 | Open positions across restart | `gamma-blast`, `bounce`, `low-signal`. Persistence is **opt-in** — see §11D |
| 16 | UNEVALUABLE ≠ PASS | Exit code **3**, counted separately, never in the passed total. `REQUIRE_EVALUABLE=true` makes it fatal. Proven by `test/runner-outcomes.test.js`, which drives the real runner |
| 17 | The two fake ratchets | Both replaced with real ones. `route-guard` now reads the **12** entries out of `server.js`; `capture-coverage` pins from-open ≥ 10 and mean-missed ≤ 117 |
| 18 | Route backtests through the validator | `bt-report.js` built; `bt-buylow-slippage` is the first consumer. Clustering fixed: n = 2,949 **days**, not 465,400 contract-days |
| 19 | VOID markers | On `bt-strategies.js` and `bt-strangle-costs.js`, as the first thing a reader sees |
| 20 | 20 clean sessions | Standing. Untouched |

**New tests, all executing code rather than reading it:** `leg-absence` (43), `pnl-net-of-charges` (33), `bt-report` (26), `runner-outcomes` (19), `data-path-overrides` (10).

### 11A-2. LATER THE SAME DAY — items 14 and 18, and what 18 turned up

Suite **127/127**.

| § | Item | State |
|---|---|---|
| 14 | `dataGate` on the order path | **Done, observe-only.** Consulted in `RiskGuardedBroker.placeOrder` — the one place every order passes, rather than in five engines that each have to remember. Exits are exempt even when armed. `DQ_BLOCK_ON_ORDER=true` arms it. `test/risk-guard-data-gate.test.js`, 26 assertions |
| 18 | The validator, applied to the result that matters | **Done, and it changed the answer.** `bt-expiry-buy-vs-sell.js` — the twelve-year run behind docs/104 — now reports through `bt-report`. **Weekly selling: DSR 0.79 against a 0.95 bar, FAILS.** See the addendum at the head of docs/104 |
| — | A sweep nobody had done | **Four more backtests carry the same look-ahead**, unmarked. Two are live evidence: the only condor backtest (the structure `strangle-engine` runs at ₹7L) and the IVP ≥ 50 filter (live in `agents-engine.js:259`). All four marked; the two docs citing the IVP result corrected |
| — | `test/bt-lookahead-sweep.test.js` | **new**, 24 assertions. Any `bt-*` script reading the day's close for strike selection must be marked VOID or use the prior session. The hand sweep is now the suite's job |

**The §9 ordering was wrong a second time.** Item 18 was filed under "honesty of
the test suite" — a tidying task. It was not: running the validator over the
headline result withdrew the project's strongest evidence claim, and the sweep it
prompted found that the two engines currently enabled rest on void backtests. That
belonged near the top.

**A correction to my own detector.** The first sweep also flagged `bt-real.js`.
It is a false positive: that script uses `day.underlying` as the *next* day's
reference (`prevClose = day.underlying`), which is correct. Left in the list, it
would have voided a sound script.

### 11B. NONE OF THIS IS RUNNING

The live process started **2026-09-08 14:40 IST** and holds the **pre-change** code.
Verified: `/api/risk/kill-eval` returns **404**, and `/api/attestation` still reports
the data gate as *"no consumers supplied — unevaluable"*.

A restart is the operator's call, and it is not free: `warehouse-capture`,
`bounce` and `low-signal` hold in-memory state that the persistence added today
would protect — **but only from the next restart onward.** Restarting now loses
this session's state one last time.

### 11C. WHERE §9's ORDER WAS WRONG

§9 put "call `KillSwitch.evaluate()`" (item 9) above "wire the risk inputs"
(item 11). Reading `kill-switch.js:212` shows that is backwards: under
`RISK_FAIL_MODE=BLOCK` a **missing** metric trips the switch as UNEVALUABLE, and
a trip is sticky until a human resets it. Wiring evaluate() first would have
tripped it permanently on the first tick.

It ships observe-only for a further reason that is specific and measured:
`RISK_KILL_DATA_STALENESS_MS` is **15,000**. Outside market hours the feed stops,
so an enforcing switch would trip within seconds of every close. Gating on market
hours fixes that; a single in-session poll hiccup still latches everything. The
thing being protected is a paper book, and the cost of a false trip is a day of
forward-test data — the scarcest thing this project has.

`docs/000` prescribes exactly this for the risk singleton: *read-only for two
weeks, then may block*. `RISK_KILL_AUTO_ENFORCE=true` arms it.

Checked against today's live values: max `consecLosses` 2 against a threshold of
4, and no trade closed today, so day-loss is 0%. **Armed today it would not have
tripped** on anything but staleness.

### 11D. A MISTAKE I MADE AND HAD TO UNDO

The first version of the persistence work defaulted every engine to the standard
`data/` path. Production has one instance of each, so sharing a file is right
there — and `low-signal.test.js` builds several in one process, where the second
restored the first's open position. Nine assertions failed immediately, and the
output said so: `restored 1 open / 0 closed from today`.

**The test was correct. I had added hidden shared state.** Teaching the test
about the file — or redirecting it — would have hidden the symptom. Persistence
is now **opt-in**: a caller that wants durability names it, `server.js` does, and
an engine without a `bookFile` keeps everything in memory and reports
`persisted: false` rather than looking durable and not being.

---

## 11. HONEST LIMITS OF THIS DOCUMENT

- **§6's India-specific half does not exist.** Costs and STT/CTT rates including any
  2026 change, SEBI's retail algo-trading framework, weekly-expiry rationalisation,
  contract-size revisions and SPAN/exposure margin were all researched and **the
  research failed on rate limits**. They are recorded as **[UNKNOWN]**, not filled from
  memory. Every statement this project makes about Indian charges therefore still rests
  on `charges.js`'s own undated constants — see F27/F28, which is itself a finding.
- **I corrected myself once, in §4.1.** The public tunnel exposure I reported on
  2026-09-07 is **latent, not live**: `cloudflared` is not running and its task is
  disabled. I gave it a higher severity than the facts supported.
- **One finding was about my own work, and is now fixed.** `bt-buylow-slippage.js`,
  written 2026-09-07, treated 465,400 clustered contract-days as independent
  observations (§5.4). Re-measured: they fall across **2,949 days, ~158 per day**, and
  the **measured** inflation of t is **4.9×** (t/row 266 vs t/day 54). docs/111 now
  carries the correction. While writing that fix I printed √158 = 12.6× as though it
  were the inflation; it is the **upper bound**, assuming perfect within-day
  correlation, and quoting a bound as a measurement is the same error one level down.
  Both are now printed, labelled.
- **Two claims are structurally certain but not observed firing.** I can prove from
  source that `test/confirmed-signals.test.js` deletes a real ledger, and that
  `upstox-connector.js:_leg` cannot distinguish an absent field from a zero. I did not
  run either to watch it happen — running the first would destroy operator data, and
  confirming the second needs one session of raw vendor payloads logged and counted.
- **Not verified:** whether Upstox has actually been observed omitting `market_data.oi`,
  as opposed to always sending it. The Greeks omission **is** confirmed by this repo's
  own measurements; the OI case is structural.
- **Nothing here was fixed.** No production file was modified in producing this
  document, and nothing has been committed.
