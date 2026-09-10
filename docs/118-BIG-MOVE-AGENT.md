# 118 — The big-movement agent: what it reads, and the one thing it is not allowed to do

Built 2026-09-08. `fo-analyst.js`, `test/fo-analyst.test.js` (67 assertions),
wired into `server.js` `_foScan`. Suite **132/132**. Nothing committed, and
**nothing is live until the server restarts.**

This is the AI layer over the ten lanes of [117](117-TEN-LANES.md), which
implement the ten tasks of *"INDIAN F&O BIG MOVEMENT — 10-Task 24×7 Monitoring
System"* (7 Sep 2026), researched in [116](116-FO-MONITORING-RESEARCH.md).

Grades: **[MEASURED]** counted · **[VERIFIED]** observed · **[OPINION]** written
by a language model · **[UNKNOWN]**. Never merged.

---

## 0. THE HEADLINE

**The model proposes. The code disposes.** [VERIFIED — `test/fo-analyst.test.js` §1]

The design's task 9 says, in its own words: *"Never create a CALL/PUT watch from
news alone."*

A language model handed a dramatic headline and asked for a stance will produce
one. It is agreeable, and `WAIT` is the least satisfying of the three answers
available to it. Writing *"only say CALL WATCH when confirmed"* into the prompt
moves that guarantee into a string, and **a string is not a guarantee.**

So the model's stance is read as a **proposal**, and `clampStance()` decides what
is published, against the computed derivatives verdict from lane 9:

| lane 9 verdict | published stance |
|---|---|
| `MOVING` | whatever the model proposed |
| `NOT_CONFIRMED` | **WAIT** |
| `UNEVALUABLE` | **WAIT** |
| not run / null / anything else | **WAIT** |

Exactly one verdict permits a directional watch. `STANCE_PERMITTING.length === 1`
is itself an assertion, so widening it is an argument someone has to make in a
diff rather than a value someone can quietly append to.

**The proposal is kept and marked as overruled** — `proposedStance` and
`clamped: true` — and the override is printed on the face of the alert. Invisible
disagreement between a model and the system publishing under its name is the
precise failure this whole mechanism exists to prevent.

### The consequence, stated plainly

This repository carries an **index option chain only**. So lane 9 returns
`UNEVALUABLE` for every single-stock catalyst, and **every single-stock catalyst
clamps to WAIT.** [VERIFIED]

That is not a defect in this file. It is the honest cost of not having per-stock
derivatives — the same gap `117` §1 called *the largest in the build*. It is now
counted on every run as `clampedToWait` and printed to the console, so the cost
of the missing feed appears as a number rather than as a paragraph in a document
nobody re-reads.

---

## 1. WHY A MODEL AT ALL

Lanes 1–8 match keywords and score with a disclosed heuristic. That finds
*candidates*. It cannot do the three things the design actually asks for, because
all three are judgements about language:

| design task | what it demands | why keywords cannot |
|---|---|---|
| **3 · governance** | tell an *allegation* from an *investigation* from a *show-cause* from an *interim order* from a *final finding* | all five contain the same words |
| **2 · earnings** | do not read *"profit jumps 40%"* as bullish when guidance was cut | the two clauses are in one sentence |
| **7 · global macro** | name a *credible transmission channel* to Indian equities | a channel is an argument, not a token |

A model can attempt these. So it is asked, in a fixed shape, and every word it
returns is graded `[OPINION]`.

---

## 2. FOUR OUTCOMES, AND NONE OF THEM IS SHAPED LIKE SUCCESS

| outcome | meaning |
|---|---|
| `OK` | the model answered in the required shape |
| `UNKNOWN` | it **read** the headline and says it does not support a reading |
| `MALFORMED` | it answered outside the closed vocabulary. Its text is kept, not guessed at |
| `UNAVAILABLE` | **no answer was obtained** — disabled, keyless, errored, or timed out |

`UNKNOWN` and `UNAVAILABLE` are deliberately different outcomes. *"It saw nothing
alarming"* and *"it was never asked"* must never collapse into one value, because
the second will eventually be read as the first — the same failure `117` §0
identified for a blind lane, one layer up.

An alert with no reading prints, in words: **`This is NOT "nothing to report". No
reading was obtained.`**

### The closed vocabulary is not coerced

`direction`, `stage`, `window`, `stance` and `confidence` each have a fixed set
of legal values. Anything else — including a **missing** field — is `MALFORMED`.

`"CAUTIOUSLY BULLISH"` is the worked example in the test. A downstream
`=== 'POSITIVE'` reads it as **false** while a human reads it as **true**, and
that gap is exactly where a wrong alert lives. **A silently defaulted field is a
fabricated answer wearing the shape of a real one**, so nothing is defaulted.

Every `MALFORMED` and every `UNAVAILABLE` path publishes `WAIT`. An unreadable
reply is not a stance.

---

## 3. WHAT THE MODEL IS AND IS NOT TOLD

**It gets:** the lane, the symbols, the keyword-detector's event class, the
source name with *"media report, not an exchange or regulator filing"* attached,
the timestamp, and the headline.

**It does not get the score, the threshold, the rank, or the fact that it reached
the commander at all.** [VERIFIED — `test/fo-analyst.test.js` §5]

A model told *"this scored 9.1/10"* will agree with a number it cannot check, and
that agreement reads afterwards as **independent corroboration**. It is not. The
heuristic would then be confirming itself through a second voice, which is worse
than having no second voice.

The prompt itself is a single reviewable constant, and it forbids, in order:

1. stating **any** number not in the text it was given — it has no prices, no OI,
   no IV, no guidance figures, and must not produce something that looks like it did
2. reading a vague headline confidently — `UNCLEAR` is a correct answer
3. collapsing the five enforcement stages
4. calling good profit positive when guidance is weak
5. calling a global event directional without naming the transmission channel
6. treating its own stance as final — it is told plainly that the stance is a
   proposal checked against data it cannot see. **The clamp is not a trick played
   on it.**

---

## 4. ONE READING PER CANDIDATE, NOT ONE PER TICK

The scan runs on the existing 60-second tick. A candidate survives for hours.
Without a cache, the same unchanged headline goes to the model **every minute for
the rest of the session** — a cost with no ceiling, for no new information.

`readTop` takes a cache keyed by candidate id, with a 14-hour horizon matched to
the alert dedupe window in `alerts.js`, bounded at 500 entries.

Two things about it are load-bearing:

- **A cached row says `cached: true` and carries `readAt`.** A stance published
  under today's timestamp from a reading taken this morning is exactly the quiet
  staleness this codebase keeps finding.
- **The clamp is re-applied, not replayed.** The confirmation is recomputed from
  live quotes every tick. A reading is durable; a verdict is not. So a cached
  reading that was refused a directional stance at 10:02 publishes one at 10:03
  if the index moves — and clamps back when the move fades. The permission is
  **not sticky.** [VERIFIED — §7]
- **`UNAVAILABLE` is never cached.** Caching it would turn one transient timeout
  into a whole session of silence.

---

## 5. THE ALERT

The design's Universal Alert Format, rendered by `formatAlert()`. The two halves
are in separate blocks with the boundary printed between them, measured first:

```
RELIANCE — SEBI issues interim order against promoter fund diversion

MEASURED
  F&O                ELIGIBLE (gated against the broker contract master)
  score              9.1/10 — heuristic over disclosed parts
  source tier        B — media report, not a filing
  derivatives        UNEVALUABLE

READING [OPINION — language model, not measured]
  direction          NEGATIVE
  stage              INTERIM_ORDER
  what changed       ...
  reaction window    IMMEDIATE
  needs              ...
  invalidated if     ...
  confidence         MEDIUM

STANCE  WAIT
  the model proposed PUT WATCH; confirmation is UNEVALUABLE, not MOVING. The design
  forbids a CALL/PUT watch from news alone, so this is WAIT.
  (the model proposed PUT WATCH and was overruled)
```

The **stance leads the notification title**, because it is the only line a phone
reliably shows, and `WAIT` is the honest common case here.

Below the alert, the commander's field is attached: how many lanes had a real
source, and which were blind — *"their silence is not evidence."*

---

## 6. WHAT IS WIRED

| | |
|---|---|
| `fo-analyst.js` | the reading layer |
| `test/fo-analyst.test.js` | 67 assertions |
| `server.js` `_foScan` | reads the commander's top-2 only, delivers via `formatAlert` |
| `GET /api/fo-monitor/analyst` | rows, tally, `modelCalls`, `reusedReadings`, `clampedToWait`, cache size, and the clamp rule in words |
| `GET /api/fo-monitor` | unchanged, now carrying `analyst` |

**No new timer.** Still folded into the existing 60-second tick.
**[VERIFIED — 16 before, 16 after]**

`test/fo-analyst.test.js` §8 checks the wiring against `server.js` source, the
same way `test/fo-lanes.test.js` §9 does — that check caught two invented symbols
yesterday. It caught one today: **`claudeAi.` is not a bound identifier in
`server.js`**, and the route I first wrote referencing it would have thrown only
when someone finally opened it.

---

## 7. WHAT IS STILL NOT TRUE

- **[UNKNOWN] Whether any of this improves anything.** No reading has been
  compared against a subsequent price move. The false-positive rate of a lane is
  unmeasured (`117` §6), and adding a model on top does not measure it. **No win
  rate, accuracy, or edge is claimed here, because no test has produced one.**
- **CORRECTED 2026-09-08 — the model is enabled; its KEY is invalid.** An
  earlier version of this document said `CLAUDE_AI_ENABLED` is not true. That was
  wrong: it was measured with `node -e` without loading `.env`, and `server.js`
  loads dotenv on line 3. Under the server's real startup `aiAvailable()` returns
  `{ enabled: true, keyPresent: true, reason: null }`.

  What is actually wrong is worse. `ANTHROPIC_API_KEY` is present and **26
  characters**, and a real request returns **HTTP 401, "API key is invalid."**
  So the health check says the credential is fine while every call fails — and
  because a bad key, a timeout and a disabled integration are deliberately
  indistinguishable to a reader, all ten agents would have read `UNAVAILABLE`
  forever with nothing pointing at the cause.

  `npm run preflight:creds` now spends one real request per service and reports
  READY / REJECTED / UNREACHABLE / ABSENT. **Presence is not readiness.**
- **Every source is still Tier B.** A model reading a media headline more
  carefully is still reading a media headline. This changes nothing about
  `117` §6's build order, where per-stock derivatives remains item 4 and the one
  that makes the design work as written rather than as built.
- **Nothing is delivered.** `TELEGRAM_ENABLED` is unset, so every send returns
  `DISABLED` and is counted.
- **Nothing is live until the server restarts.**

### To turn it on

1. `CLAUDE_AI_ENABLED=true` and `ANTHROPIC_API_KEY` — otherwise `UNAVAILABLE`
2. `TELEGRAM_ENABLED`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` — otherwise `DISABLED`
3. restart the server

Cost ceiling, if enabled: at most **2 model calls per new candidate**, not per
tick, capped by the commander's top-2 and the 14-hour cache. `modelCalls` and
`reusedReadings` are on `/api/fo-monitor/analyst` so the actual rate is
observable rather than estimated.
