# 101 — What This System Is, What It Should Become, and What It Actually Needs

Measured 2026-09-02 against the repository **and the running process**. Every
number below has the command that produced it.

Grades: **[MEASURED]** a number from a command · **[VERIFIED]** ran it and read
the output · **[ESTIMATED]** reasoned, assumptions shown · **[OPINION]**
judgement · **[UNKNOWN]** not established. Never merged.

---

## 0. THE ONE-SENTENCE ANSWER

**The modules are well tested; the joints between them are not — and every real
defect found this week lived in a joint.** More features will not fix that. A
test that crosses a boundary will.

---

## 1. WHAT WE HAVE [MEASURED]

| | |
|---|---|
| Root JS modules | **145** |
| Lines of code | **43,984** |
| `server.js` alone | **10,066 lines — 23% of the codebase in one file** |
| Test suites | **113 files, 112 pass** |
| UI pages | **31** |
| API routes registered | **196** (`203` distinct `/api` paths in source) |
| Engine modules | **15** |
| Connector modules | **5** |
| Runtime dependencies | **7** — cors, dotenv, express, node-fetch, redis, ws, yahoo-finance2 |
| Data on disk | **~1.8 GB** — `data/` 1,604 MB, `bt-data/` 195 MB, `market-data/` 18 MB |

**External sources actually called** [MEASURED]: `api.upstox.com` (broker feed),
`yahoo-finance2` (equities), `web.sensibull.com`, `www.nseindia.com`,
`nsearchives.nseindia.com`, `auth.dhan.co`, `in.investing.com`,
`economictimes.indiatimes.com`, `api.telegram.org`.

**Live gate state, read from the running process 2026-09-02** [VERIFIED]:

```
overall NOT_READY   realTrade BLOCKED   recommendation RESEARCH_ONLY
  blocked      broker-place-order   refuses
  paper        trade-mode           paper
  blocked      generic-live-key     ALLOW_LIVE not set
  blocked      options-live-key     OPTIONS_ALLOW_LIVE not set
  blocked      amibroker-live-key   AMIBROKER_ALLOW_LIVE not set
  ready        heartbeat            all expected components fresh
  UNAVAILABLE  reconciliation       broker book unavailable (Upstox static-IP 401)
  UNEVALUABLE  calibration          120 outcomes; gate needs 200. Brier 0.2969
  blocked      compliance           SEBI IA/RA review required
```

This is a **substantial, honest, paper-only research platform**. It is not a
prototype. It knows what it does not know, which most systems this size do not.

---

## 2. THE REAL WEAKNESS, WITH THE EVIDENCE

### 2.1 The seam gap [MEASURED — this is the headline]

- `/api` paths in `server.js`: **203**
- Distinct `/api` paths mentioned anywhere in `test/`: **64**
- **~139 routes are never touched by any test.**

What that costs, measured today: `/api/readiness` was returning **HTTP 500 with
`ReferenceError: path is not defined`** while the full suite reported
**112/112 green**. [VERIFIED] The route had been dead since the calibration
change was made. The suite could not see it because the wiring test *greps
`server.js` for the route string* — it proves registration, never execution.

That is not a one-off. Every defect found this week was a joint, not a module:

| Defect | The joint |
|---|---|
| `expiry` computed for Black-Scholes, dropped at the same function's `return` | module → API |
| `securityId` present in the response, dropped by `legRow()` | API → archive |
| Every symbol hardcoded to `.NS`; INDIGRID priced 20% under truth | app → vendor |
| `path` undefined inside a route handler | module → route |
| HTTP 404 rendered as "store could not be read" | API → UI |
| Chain fingerprint ignored expiry, so a series rollover wrote nothing | producer → store |
| `afternoon-engine` guard passed in and never assigned | caller → engine |

Seven defects. **Seven joints. Zero module internals.** [VERIFIED]

### 2.2 `server.js` is 10,066 lines [MEASURED]

23% of the codebase, holding routes, engine wiring, snapshot builders and
scheduling. It is the reason the joints are hard to test: there is no boundary to
test *at*. Every new feature this week had to be threaded into it by hand.

### 2.3 One broker, and it cannot do two of the three things a broker is for [VERIFIED]

Upstox provides **market data** (works). It cannot **place orders**
(`placeOrder` throws — deliberately, and it is the last accidental protection in
the system). It cannot **report positions** (401, the API is restricted to a
static IP not registered for this machine), so reconciliation is permanently
`UNAVAILABLE`.

### 2.4 Single-source data, with no cross-check [VERIFIED]

INDIGRID's NSE feed reported ₹140.06 while reporting its own 52-week low as
₹161.01. Nothing structural caught it — it was caught because a number happened
to be compared against its own range. Until yesterday no such check existed.

### 2.5 Coverage of the questions the operator actually asks [VERIFIED]

Yesterday's spreadsheet task needed: credit ratings and rating actions, ASM /
GSM / ESM status, analyst coverage and targets, quarterly results, auditor
qualifications, regulatory actions, promoter pledge. **The system has a source
for none of them.** The operator had to gather all of it by hand.

---

## 3. WHAT WE SHOULD PROVIDE

**[OPINION]** The product is not "signals". Every honest measurement in this
repository says the same thing: option *buying* loses (28.6% win, PF 0.73 over
1,280 real trades), option *selling* has a thin edge (t = 2.04 on 128 expiries,
77% of profit from 10 days), and displayed probabilities are worse than a coin
flip (Brier 0.2969 vs 0.25).

A system that says that out loud is rarer and more valuable than one more engine.
So the thing to provide is **a research platform that can be trusted about its
own limits** — with three properties:

1. **Every number carries its provenance.** Observed vs calculated vs assumed,
   never merged. `ivSource` already does this for one field; Greeks still do not.
2. **Every gate is measured, not asserted.** The calibration blocker was a
   hardcoded string until yesterday. Now it reports `n=120, Brier 0.2969` and can
   actually change.
3. **Every claim has a test that would fail if it stopped being true.**

---

## 4. DO WE NEED MCP?

**[OPINION] Useful, cheap, and not urgent. Build it third, not first.**

There is **no `mcp/` directory in this project** [VERIFIED] — the MCP processes
visible on this machine belong to other tools.

**What it would give.** Today, every question about the live system requires a
hand-written `node -e` fetch. An MCP server would expose the system's own reads
as first-class tools, so questions like *"what is blocking live trading"* or
*"show me the chain for BANKNIFTY"* are answered directly against the running
process.

**Why it is not first.** MCP is an *interface*, not a capability. It would be a
thin wrapper over 203 HTTP routes — **139 of which no test has ever executed**.
Wrapping an untested surface in a nicer interface spreads the untested surface;
it does not shrink it. Fix the seams, then expose them.

**When it becomes right.** Once routes have smoke coverage, an MCP server is
maybe 300 lines and reuses everything. Scope it to **reads only** at first —
`readiness`, `chain`, `positions`, `backtest`, `watchlists`. Writes go through
the same route guard as everything else, and a language model should not be the
thing that decides to mutate a watchlist, let alone an order.

---

## 5. CONNECTORS — WHAT EXISTS, WHAT IS MISSING

**Present** [MEASURED]: `upstox-connector.js` (primary), `kotak-neo-connector.js`,
`live-connector.js`, `broker-connector.js`, `connector-select.js`, plus
`yahoo-finance2` for equities.

**[OPINION] The gap is not more brokers.** It is that whole *categories* of data
have no connector at all, and those categories are exactly what the operator
needed yesterday.

| Priority | Connector | Why | Difficulty |
|---|---|---|---|
| **1** | **Fix Upstox positions** — register the static IP | Unblocks reconciliation, which gates everything on the live path. Not code; an account setting. | Operator action |
| **2** | **A second price source, structurally** | One feed is one point of failure, and INDIGRID proved it fails silently. The 52-week consistency check is a patch; two sources compared is the fix. | Low — Yahoo NSE+BSE already both work |
| **3** | **NSE/BSE surveillance (ASM / GSM / ESM)** | Published as files by the exchanges. Directly answers "is this stock restricted", which changes what may be traded. | Low — public downloads |
| **4** | **Corporate actions & announcements** | Dividends, splits, board meetings. Also fixes a known archive gap: contract adjustments are invisible today. | Medium |
| **5** | **Fundamentals / results** | Quarterly revenue, PAT, ratios. The workbook's numbers come from screener.in by hand. | Medium |
| **6** | **Credit ratings** | CRISIL / ICRA / CARE / India Ratings publish actions. Highest-signal risk data the system currently ignores. | Medium — no clean API |
| — | **More brokers** | Nothing is blocked by having one broker. Adding Dhan or Kotak now is work with no consumer. | Skip for now |

---

## 6. THE ORDER TO BUILD IN

1. **Route smoke tests.** Boot the app, hit every registered `/api` GET, assert
   none returns 500. Would have caught today's dead readiness route in seconds,
   and covers 139 untested routes at once. *Highest value per hour in the entire
   list.* [OPINION]
2. **Provenance on Greeks**, the way `ivSource` already marks IV. Model output
   presented as observation is the quietest lie in the system.
3. **Second price source, compared not substituted** — disagreement is a finding,
   not something to average away.
4. **Split `server.js`.** Routes out first — that alone creates the boundary the
   smoke tests need.
5. **Surveillance connector** (ASM/GSM/ESM).
6. **MCP server, reads only.**
7. **Corporate actions, fundamentals, credit ratings** — in that order.

**Deliberately not on this list**: more engines, more strategies, live order
placement, a second broker. Nothing measured in this repository suggests any of
them is the constraint.

---

## 7. WHAT THIS DOCUMENT DOES NOT CLAIM

- **[UNKNOWN]** Whether route smoke tests would find defects beyond the one
  already found. The 139 uncovered routes have not been checked.
- **[UNKNOWN]** Whether a second price source disagrees often enough to be worth
  the calls. One symbol, one day, is one data point.
- **[UNKNOWN]** Whether ASM/GSM files are downloadable without a session. Not
  attempted.
- **[UNKNOWN]** The cost of splitting `server.js`. 10,066 lines with no measured
  import graph for the route layer.
- No claim is made that any strategy here is profitable. The measured position is
  the opposite: buying loses outright, selling's edge is thin and concentrated.
