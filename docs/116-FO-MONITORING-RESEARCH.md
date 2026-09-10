# 116 — The 10-task F&O monitoring system: research before building

Research phase, 2026-09-08. Input: *"INDIAN F&O BIG MOVEMENT — 10-Task 24×7
Monitoring System"* (7 Sep 2026), a design written for **ChatGPT Pro Scheduled
Tasks**. The ask: build it with Claude instead. **Research first, then updates.**

Nothing was built. No routine was created. This document is what was found.

Grades: **[VERIFIED]** observed · **[MEASURED]** counted · **[UNKNOWN]** not
established. Never merged.

---

## 0. THE SHORT VERSION

The design is sound and about **half of it already exists here** — including the
part the document treats as its hardest gate. What is missing is not detection
logic. It is two things:

1. **Nothing can tell the operator anything.** `server.js:54` reads
   `const telegram = null`, so every alert path in the main bot is dead code.
   A 24×7 monitoring system whose alerts go nowhere is not a monitoring system.
   **[VERIFIED]**
2. **The source hierarchy is inverted.** The document's rule is *official filings
   first, media as discovery only*. This repository ingests **five RSS feeds, all
   of them Tier B by that document's own definition**, and reads **zero** official
   corporate-filing sources. **[VERIFIED]**

And one architectural fact decides the whole shape of the build:

3. **A Claude cloud routine cannot reach this machine.** No local files, no
   `localhost:3000`, no `.env`, and this bot's own MCP server is not available to
   routines. So detection and confirmation cannot live in the same process, and
   the design has to be a split with a named join. **[VERIFIED]**

---

## 1. WHAT ALREADY EXISTS — and it is more than expected

### 1.1 The F&O gate: solved, and better than the document proposes

Every one of the ten tasks opens with the same first filter: *"Only cover Indian
stocks that are currently eligible for NSE equity derivatives (F&O), using the
latest official NSE underlyings list."*

That gate is already here. **[MEASURED]**

| | |
|---|---|
| F&O underlyings in `data/stock-universe.json` | **210** |
| source | **Upstox instrument master — broker contract data** |
| built | 2026-09-01 |
| git-tracked? | **yes** — so it travels to a cloud clone |

This is *better* than the document's own proposal. It asks for a scraped NSE web
list; the repository has the broker's contract master, which is the same data the
exchange gives the broker, and it is rebuilt by `scripts/build-stock-universe.js`
rather than parsed from a page that can change shape.

**It is also stale by a week**, and a monitoring system gated on a stale list will
silently ignore a newly-added underlying. That is a scheduling problem, not a data
problem.

### 1.2 News ingestion exists, at the wrong tier

`news-engine.js` polls five feeds:

| feed | document's tier |
|---|---|
| ET Markets | **B** |
| Moneycontrol | **B** |
| Business Standard | **B** |
| Mint Markets | **B** |
| ET Economy | **B** |

The document is explicit: Tier B is *"discovery-only; important claim must be
traced back to Tier A1/A2 where possible"*, and Tier A1 is NSE/BSE filings, SEBI
orders, RBI releases, company IR PDFs, US FDA, PIB, MSCI, the Fed.

**Nothing in this repository reads any Tier A1 source for corporate events.**
[VERIFIED] The three files that touch `nseindia.com` fetch **bhavcopy and the
option chain** — price data, not announcements.

So five of the ten tasks (1, 2, 3, 5, 8) have **no source at all** here today,
and the other feeds cannot substitute for them under the document's own rule.

### 1.3 The pieces that map cleanly

| Document's task | What exists | Gap |
|---|---|---|
| 1 Reg-30 / corporate | — | no filing source |
| 2 Earnings / guidance | — | no filing source |
| 3 Fraud / governance | — | no SEBI/court source |
| 4 Tier-1 brokerage | — | no source |
| 5 Pharma / USFDA | — | no FDA source |
| 6 India macro / policy | `event-engine.js` partial | no RBI/SEBI source |
| 7 Global macro / oil | `event-engine.js` partial | no Fed/EIA source |
| 8 Index / flows / blocks | — | no source |
| **9 Live derivatives confirmation** | **`option-analyzer`, live chain, OI, IV, PCR, max-pain** | **essentially complete** |
| 10 Commander / ranking | `agents-engine` pipeline shape | needs the other nine |

**Task 9 is the one this repository is genuinely good at**, and it is the one a
cloud routine cannot do at all.

---

## 2. WHAT A CLAUDE CLOUD ROUTINE CAN AND CANNOT DO

Verified against the scheduling interface, not assumed. **[VERIFIED]**

| | |
|---|---|
| Minimum interval | **1 hour** — `*/30 * * * *` is rejected |
| Where it runs | **Anthropic's cloud**, isolated session per fire |
| Local files | **NO** |
| `localhost:3000` | **NO** |
| Local `.env` | **NO** |
| This bot's MCP server | **NO** — routines see only claude.ai connectors |
| Available connectors | Figma, Google-Drive. Nothing market-related |
| Git checkout | **YES** — it can clone a repo |

The hourly floor matches the document exactly — it says the same thing about
ChatGPT tasks, and draws the same conclusion: *"24×7 monitoring means hourly
checks, not an exchange tick-feed."* That constraint is identical on both
platforms and is not a reason to prefer either.

### 2.1 The unknown that decides whether any of this works

**[UNKNOWN] Whether a cloud routine can search the web.** The routine
configuration takes an `allowed_tools` list, and the documented example is
`["Bash","Read","Write","Edit","Glob","Grep"]` — **no `WebSearch`, no
`WebFetch`**. Every one of tasks 1–8 is a web-search task.

This is the single question that decides whether the cloud half is buildable, and
it is cheap to settle: **create one routine, allow `WebSearch`, have it fetch one
NSE announcements page, and read the run log.** That test should happen before any
design work, and it is the first recommendation in §5.

I did not run it, because the ask was research and creating a routine is an
outward-facing action.

---

## 3. THE BLOCKER, AND HOW CLOSE IT IS TO SOLVED

```js
// server.js:52-54
// Telegram integration removed. `telegram` stays null so every guarded
// `telegram?.enabled` call site throughout the file safely no-ops.
const telegram = null;
```

Every alert path in the main bot is dead: token expiry, data-source watchdog state
change, trade events. `hl-alerts.js` is a well-built de-duplicating ring buffer
whose own header says it *"hands them to whoever is listening"* — and nobody is
listening off-machine. **[VERIFIED, and previously recorded in `docs/113` §7.3]**

**But the transport exists.** `stock/telegram.js` is a complete, working 84-line
`TelegramAlerter` in the sibling stock bot:

- `sendAlert(title, body)`, HTML formatting, IST timestamps
- safe no-op when disabled, so callers never need a guard
- reads `TELEGRAM_ENABLED` / `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID`

The main bot does not require it. **[VERIFIED]** None of the three variables is
set in `.env`. **[VERIFIED — presence checked, values never read]**

**This is the highest-value single change available**, and it is not a monitoring
feature. It is the precondition for one.

---

## 4. THE ARCHITECTURE THE CONSTRAINTS FORCE

Not a preference. Each half sits where its capability lives.

```
   CLOUD ROUTINE (hourly, Anthropic cloud)      LOCAL BOT (this machine)
   ─────────────────────────────────────        ────────────────────────
   tasks 1-8: detection over public and         task 9: live chain, OI, IV,
   official sources                             PCR, relative volume
        │                                            │
        │ can clone the repo, so it can use          │ has the feed, the
        │ the 210-name F&O gate                      │ broker, the engines
        │                                            │
        └──────────────► the JOIN ◄──────────────────┘
```

### 4.1 The join, and the three candidates

**A. Telegram as the meeting point.** Both halves send to the same chat; the
operator is the join. Simplest, works today once §3 is done, and the document's own
workflow already assumes a human reads alerts and decides. **Weakness:** no
programmatic confirmation — the cloud alert cannot ask the local bot whether price
and OI agree, which is exactly what the document's Task 9 exists to do.

**B. The repository as a message bus.** The cloud routine commits a JSON alert
under `data/alerts/`; the local bot pulls and confirms. Real, auditable, and
already half-built — `data/stock-universe.json` is tracked, so the gate already
travels this way. **Weakness:** latency measured in pulls, and it puts machine
writes into a git history that is currently all human.

**C. Re-enable the tunnel and let the cloud routine POST.** `algo.sareetex.in`
exists in `~/.cloudflared/config.yml` and is currently **not running**
(`docs/113` §4.2). **Weakness:** this is the option that converts a latent
exposure into a live one, and `docs/113` §4.1 measured the surface it would open.
**[OPINION] Do not choose C to save engineering effort.**

**[OPINION]** A is right for the first version and B is right for the second. A
proves the pipeline end to end with one day's work; B is what makes Task 9's
confirmation automatic rather than manual.

---

## 5. WHAT I RECOMMEND, IN ORDER

1. **Settle §2.1 first.** One throwaway routine, `WebSearch` allowed, one NSE page,
   read the log. If cloud routines cannot search the web, the entire cloud half is
   dead and the design changes completely. **Nothing else should be built before
   this answer.**
2. **Wire the transport.** `stock/telegram.js` into the main bot, `TELEGRAM_*` in
   `.env`, and one test alert. Until this works, nothing built afterwards can be
   observed working.
3. **Refresh the F&O gate on a schedule.** The list is a week old and every task
   depends on it.
4. **Build ONE task, not ten.** Task 1 (Reg-30 / corporate catalyst) — highest
   materiality, clearest official source, easiest to judge false-positive rate.
   Run it for a week and count what it sends.
5. **Then decide about the other nine**, from that week's false-positive rate
   rather than from the document's table.

### 5.1 What I would not do

- **Not ten routines on day one.** Ten hourly routines is **240 cloud sessions a
  day**. The document's own warning applies — *"10 tasksમાં same generic prompt
  copy ન કરવો — duplicates અને noise વધશે"* — and the cost is real.
- **Not Task 9 in the cloud.** It needs the live chain. It belongs here, where the
  chain already is.
- **Not an accuracy claim.** The document is careful about this and the repository
  is stricter still: a materiality score of 8/10 is a judgement, not a measurement,
  and it must never be rendered as one. The `[OPINION]` grading built for the
  stock-research agents (`docs/114`) is the pattern to reuse.

---

## 5A. WHAT WAS BUILT — later the same day

Suite **130/130**. Nothing committed. **Nothing is live until the server restarts.**

Recommendations 2, 3 and 4 from §5, in that order. Recommendation 1 — the
`WebSearch`-in-a-cloud-routine question — is **still open**, deliberately:
settling it means creating a cloud resource, and none of what follows depends on
the answer.

### The transport — §3's blocker, closed

`alerts.js`. `server.js` no longer reads `const telegram = null`, and the **fifteen**
dead call sites now reach a real transport.

It does **not** reuse `stock/telegram.js`, for two reasons. There is not one
main→`stock/` require today and `test/estate-boundary.test.js` exists because
those two deployables once leaked into each other; the first such require will not
be mine. And it carries the defect that must not be copied — *"every method is a
safe no-op when disabled, so callers never need to guard"*, which is an absence
shaped exactly like success.

So every send returns what happened. Six outcomes, none of them shaped like
delivery: `DISABLED`, `NOT_CONFIGURED`, `DUPLICATE`, `RATE_LIMITED`,
`TRANSPORT_ERROR`, `NO_ID`. De-duplication over 14 hours, a cap of 30/hour that
**warns once**, and an unreadable ledger that turns de-duplication off and says so
rather than re-sending a day of alerts. The token appears nowhere — not in
`status()`, the ledger, on disk, or in a transport error. `test/alerts.test.js`,
43 assertions.

**Nothing is sent today.** `TELEGRAM_ENABLED` is unset, so every send returns
`DISABLED` and is counted. `GET /api/alerts/status` says in one sentence whether
anything would arrive; `POST /api/alerts/test` proves it without waiting.

### Task 1 — and it is mostly wiring, as §1.3 predicted

`fo-monitor.js` writes no detector. `agents-engine.detectDealEvents` already
classifies M&A, order wins, regulatory, capital and results with weights;
`news-engine` already scores. What was missing was the gate every task in the
document opens with, and a channel.

**The gate is not cosmetic.** Measured against the 210-name universe:

| | |
|---|---|
| names `news-engine` can recognise | **49** |
| F&O-eligible | **46** |
| genuinely not F&O | **1** — IRCTC (`f=0`) |
| **stale after a rename** | **2** — TATAMOTORS→TMPV, ZOMATO→ETERNAL, both F&O-eligible |
| **F&O names it can never see** | **164 of 210** |

**Coverage: 21.9%.** Printed on every run and returned by `/api/fo-monitor`,
because a coverage number nobody prints is a coverage number nobody improves.

`UNKNOWN` is kept separate from `NOT_FO` on purpose: a rename is fixable and an
ineligibility is not, and merging them would hide the fixable one inside a
correct-looking rejection. The two stale aliases are worse than false positives —
the detector alerts under a dead symbol *and* is blind to the live one.

Every alert carries `tier: 'B'` and says it is a media headline not traced to a
filing. The score says it is a heuristic, not a measured probability, and
publishes its parts so a reader can disagree with the weighting rather than with a
number.

### Two deliberate departures from the document

- **One lane, not ten.** §5's recommendation. Ten hourly routines is 240 sessions
  a day and nobody has measured the false-positive rate of even one.
- **08:00–17:00 IST, not 24×7.** An alert nobody can act on at 03:00 trains the
  operator to ignore the channel. This is a departure and is argued rather than
  assumed.

No new timer: folded into the existing 60-second tick with a counter, because the
timer count is ratcheted and fourteen independent clocks is already more than
anyone can reason about.

### A defect found on the way

Three `npm test` runs were found alive at once, started hours apart, each stopped
at `mcp-server.test.js` after printing its results. They had been accumulating on
the machine and the only symptom was "the suite seems slow".

`test/run.js` had **no timeout at all**, so one suite could stop the whole run
forever. It now kills at 300s and reports **HUNG** as its own outcome — *"it
asserted something false"* and *"it never came back"* need different fixes. That
net caught the same suite again on its very next run, which is how the first fix
was discovered to be insufficient.

**The race itself was not established.** A probe reproducing the spawn, the kill
and the pipe teardown shows no lingering handle and exits cleanly. The fix is an
explicit `process.exit(0)` — what every other suite in that directory already does
— and the race is recorded as unexplained rather than described as understood.

---

## 6. HONEST LIMITS OF THIS RESEARCH

- **[UNKNOWN] Web search in a cloud routine.** §2.1. The one question that matters
  most, and the one I did not settle, because settling it means creating a routine.
- **[UNKNOWN] Whether official Indian filing sources are machine-readable at an
  hourly cadence.** NSE and BSE announcement endpoints are known to be
  session-guarded and to change shape; the repository's own `free-chain.js` carries
  a comment about that fight on the option-chain endpoint. Nothing here has tested
  the announcements endpoints.
- **[UNKNOWN] The false-positive rate of any of the ten prompts.** The document
  gives thresholds (≥8/10, ≥8.5/10 for the commander) but no measured base rate,
  and neither do I. That is what recommendation 4 is for.
- **This session's work is uncommitted** — roughly 55 files — and the remote is one
  commit behind. **A cloud routine cloning this repo today would get a tree that
  predates everything in `docs/113`–`115`.** That has to be resolved before option
  B is possible at all.
- **The external deep-research run earlier today failed on rate limits** (63 of 106
  agents), which is a live reminder that the "manual Deep Research after an 8.5/10
  alert" step in the document has a real, non-zero failure rate.
