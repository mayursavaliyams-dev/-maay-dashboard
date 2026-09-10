# 121 — Agent inventory: every agent in this repository, and which of them can actually run today

Counted 2026-09-08 from the code, not from memory. Every number below was
produced by loading the module or running its suite.

Grades: **[MEASURED]** counted · **[VERIFIED]** observed · **[UNKNOWN]**.

---

## 0. THE HEADLINE

**26 agents exist across five systems. 0 of them can produce a model-written
answer right now.** [MEASURED]

| | |
|---|---|
| agent definitions in code | **26** |
| covered by a passing test suite | **26** (350 assertions across five suites) |
| that need a language model | **10** |
| that can call one today | **0** — the key is set but returns HTTP 401 (`npm run preflight:creds`) |
| that can deliver an alert today | **0** — `TELEGRAM_ENABLED` is not set |
| running in the live process | **5** — the deterministic pipeline only; everything built today predates the running server |

Everything below is built and tested. **Nothing built in this session is live.**
That is one environment variable and one restart away, and it is stated here
rather than left to be discovered.

---

## 1. THE FIVE SYSTEMS

| # | system | agents | kind | state |
|---|---|---|---|---|
| 1 | `fo-agents.js` | **10** | 9 model + 1 computed | built today, **not live** |
| 2 | `fo-lanes.js` | **10** | detection lanes that feed system 1 | built, **not live** |
| 3 | `agents-engine.js` | **5** | deterministic pipeline | **running** (`AI_AGENTS_ENABLED: true`) |
| 4 | `stock-agents.js` | **0 created** | user-authored research | built, **empty** |
| 5 | `fo-analyst.js` | **1** | index-catalyst reader | built, **not live** |
| | **total** | **26** | | |

---

## 2. SYSTEM 1 — the ten F&O agents *(new today)*

`fo-agents.js` · `test/fo-agents.test.js` **82 assertions** · [docs/120](120-TEN-AGENTS-AND-THE-NUMBER.md)

Ten tasks of the big-movement design, **ten distinct questions and nine distinct
system prompts** — the design's own mistake list names copying one generic prompt
across all ten as a source of duplicates and noise.

| # | id | mode | the question it exists to answer |
|---|---|---|---|
| 1 | `reg30` | model | Binding corporate action, or an intention that may never happen? |
| 2 | `earnings` | model | Does the headline number survive what the rest of the item says? |
| 3 | `governance` | model | Which of the **five** enforcement stages is this, exactly? |
| 4 | `brokerage` | model | A real rating change with old **and** new, or a reiteration? |
| 5 | `pharma` | model | Which FDA classification, and is revenue exposure named? |
| 6 | `india-macro` | model | Decided, or a proposal / draft / consultation? |
| 7 | `global-macro` | model | **Name** the transmission channel to Indian equities |
| 8 | `flows` | model | Is the flow forced, and is its size derivable? |
| 9 | `confirm` | **computed** | Do price and volume support it, and has the move already happened? |
| 10 | `down-brief` | model | What would have to be **true** for this fall to continue? |

**Agent 9 has no prompt on purpose.** Its task is price, volume, OI, IV, PCR —
measurements. A model asked to interpret numbers it cannot check would print a
fluent opinion beside the numbers themselves.

**Two run per candidate, not ten.** `agentsFor()` routes an item to its own
lane's agent plus agent 10.

---

## 3. SYSTEM 2 — the ten detection lanes

`fo-lanes.js` · `test/fo-lanes.test.js` **44 assertions** · [docs/117](117-TEN-LANES.md)

These find the candidates the agents then read. **Four of the ten have a real
source.** [MEASURED]

| status | lanes |
|---|---|
| **LIVE** (4) | 1 reg30 · 2 earnings · 9 confirm · 10 commander |
| **PARTIAL** (5) | 3 governance · 5 pharma · 6 india-macro · 7 global-macro · 8 flows |
| **NO_SOURCE** (1) | 4 brokerage |

A quiet PARTIAL or NO_SOURCE lane means **"I cannot look"**, never *"nothing
happened"* — and it says so on every run. Coverage of the F&O universe is
**21.9%** (46 of 210 names).

**A blind lane starves the agent behind it.** Agent 4 `brokerage` has no source
at all, so however good its prompt is, it will never be asked anything.

---

## 4. SYSTEM 3 — the five-stage deal pipeline *(the only one running)*

`agents-engine.js` · `test/agents-engine.test.js` **102 assertions**

| # | stage | what it does |
|---|---|---|
| 1 | `detectDealEvents` | classify news into deal-class events |
| 2 | `computeImpact` | impact probability per event, **parameters disclosed** |
| 3 | `combineSignal` | fuse the master verdict with aggregated news bias per index |
| 4 | `riskGate` | every check listed; GO only when all pass |
| 4b | `rangeGate` | the validated edge — defined-risk premium selling |
| 5 | executor | paper only |

**This is the one agent system live in the running process** —
`AI_AGENTS_ENABLED: true` in `data/config-overrides.json`, 45-second tick, paper
ledger at `data/ai-agents-trades.json`.

It is deterministic arithmetic, not a language model, which is why it keeps
running while the Anthropic key is rejected. Nothing in this system needs one.

---

## 5. SYSTEM 4 — the research agents you write yourself

`stock-agents.js` · `test/stock-agents.test.js` **36 assertions** · [docs/114](114-STOCK-RESEARCH-AGENTS.md)

**Zero agents currently exist.** [VERIFIED — `stock-agents.load()` returns
`agents: []`]

The panel, the storage, the citation verification and the three distinct
non-answers (`UNAVAILABLE` / `UNKNOWN` / `MALFORMED`) are all built. Nobody has
created an agent in it yet. It is an empty tool, not a broken one — worth saying
plainly, because a page that renders nothing looks identical to a page that is
failing.

Each agent you create picks from **8 data slices**: `quote`, `fundamentals`,
`technicals`, `momentum`, `news`, `headlines`, `peers`, `verdict`.

---

## 6. SYSTEM 5 — the index-catalyst reader

`fo-analyst.js` · `test/fo-analyst.test.js` **86 assertions** · [docs/118](118-BIG-MOVE-AGENT.md)

One reader, for the catalysts the ten agents cannot handle: a NIFTY-level macro
or sector item has no single stock to price-check, so it is confirmed against the
index chain instead.

The scan routes between them: **stock catalyst → system 1; index/sector catalyst
→ system 5.** They exist separately because they confirm against genuinely
different data.

---

## 7. THE RULE EVERY MODEL AGENT OBEYS

All 10 model-driven agents — the 9 prompted fo-agents plus fo-analyst — share the
same discipline. Anything created in stock-agents inherits it too:

- **The model proposes; the code disposes.** The gate differs by what each can
  actually measure, and the two are not interchangeable:

  | reader | a directional stance requires |
  |---|---|
  | the 9 fo-agents (stock catalysts) | **all three**: confirmation `PRICE_VOLUME_ONLY`, already-priced `FRESH`, contradiction not `CONTRADICTED` |
  | fo-analyst (index catalysts) | the index chain verdict is `MOVING` — the only verdict lane 9 will emit |

  In both, **any `UNEVALUABLE` is a refusal, not a pass**, and two passing gates
  never carry a missing third.
- **The proposal is kept and marked overruled**, and printed on the alert.
- **Four outcomes, none shaped like success**: `OK`, `UNKNOWN` (it read it and
  declined), `MALFORMED` (outside the closed vocabulary — never coerced),
  `UNAVAILABLE` (no answer obtained — **not** an all-clear).
- **Every model word is graded `[OPINION]`** and never merged with a computed
  figure.
- **No agent is told the score.** A model told "this scored 9.1/10" agrees with a
  number it cannot check, and that agreement reads afterwards as independent
  corroboration.

---

## 8. THE NUMBER, AND WHETHER IT HAS EVER BEEN CHECKED

`fo-calibration.js`

Every likelihood an agent states is recorded with its scenario, its anchor price
and the moment it can be checked, then resolved to `HIT` / `MISS` /
`UNRESOLVABLE` against real prices.

**Current state: `UNCALIBRATED`. 0 forecasts scored, of a minimum 30.**
[MEASURED]

No hit rate is published and none will be until that passes. **No win rate,
accuracy or edge is claimed for any agent in this document, because no test has
produced one.**

---

## 9. WHAT HAS TO HAPPEN FOR ANY OF THIS TO RUN

In order, and none of it is code:

1. **A WORKING `ANTHROPIC_API_KEY`.** `CLAUDE_AI_ENABLED` is already `true` and a
   key is already set — but it is 26 characters and a real request returns
   **HTTP 401, "API key is invalid."** [MEASURED 2026-09-08]

   This is the worst shape a credential failure can take here: `aiAvailable()`
   reports `reason: null`, so the health check says fine, while all 10 model
   agents read `UNAVAILABLE` — and a bad key, a timeout and a disabled
   integration are deliberately indistinguishable to a reader. Nothing would ever
   have pointed at the cause.

   `npm run preflight:creds` now spends one real request per service and reports
   READY / REJECTED / UNREACHABLE / ABSENT, printing no credential value.
   **Presence is not readiness.**
2. **`TELEGRAM_ENABLED` + `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID`** — without
   these every send returns `DISABLED` and is counted.
3. **Restart the server.** The running process started 12:06:58 today and
   predates every route and module in systems 1, 2 and 5.
4. **Fix the 08:50 scheduled task.** `Antigravity-Bot-Auto-Start` is
   `LogonType: Interactive` with last result `0x800710E0` (win32 4320). Capture
   currently begins when you log in — today that cost **09:15–12:00**, 45% of the
   session. Across 13 trading sessions, **35.3% of market minutes were lost.**

---

## 10. WHAT IS STILL NOT TRUE

- **[UNKNOWN] whether any agent is any good.** Zero forecasts resolved.
- **Six of the ten lanes are blind**, so six of the ten agents are fed by a
  source that cannot see their subject. Agent 4 has no source at all.
- **Every news source is Tier B** — media RSS. Nothing is traced to an exchange,
  SEBI, RBI or FDA filing.
- **Per-stock OI does not exist here**, so the design's full price-volume-OI
  confirmation can never be satisfied — only approximated, under a name that says
  so.
- **The thresholds are judgements, not measurements** (3% already-priced, 1%
  contradiction, 1.5× volume surge), printed with every response.
- **Index weights are hand-written and undated**, graded ESTIMATED, not traced to
  an NSE factsheet.
