# 114 — Stock research agents: user-authored lenses over the deep report

Built 2026-09-08. `stock-agents.js`, five routes, one new tab on `stock.html`.
Suite green. Nothing committed, and **nothing is live until the server restarts**.

---

## 0. WHAT WAS ASKED FOR, AND WHAT IT MEANS

> *"stock deep report nu ek ai panel add karo — ahiya mare agent add karva che"*

Two readings differed enough to change the build, so they were settled before any
code: an **agent is a question the operator writes**, and the panel lives on
**`stock.html`**, where the deep report already is.

An agent is three things and nothing else:

```json
{ "name":     "Debt Watch",
  "question": "Is leverage rising, and is interest cover thin?",
  "sees":     ["fundamentals"] }
```

It runs against one stock and returns one verdict.

---

## 1. THE PROBLEM THIS FEATURE CREATES FOR ITSELF

Everything in `docs/113` says the same thing in different words: **this system's
failure mode is not being wrong, it is being confidently wrong in a format that
looks measured.** A fabricated 12% IV averaged into a summary. A missing delta
rendered as 100% probability of profit. A retracted 81% win rate quoted as
validation for two years.

A panel that asks a language model for opinions and prints them next to real
figures is the most direct way yet invented to reintroduce that. So the design is
mostly a set of refusals.

---

## 2. THE FOUR REFUSALS

### 2.1 Three non-answers, kept distinct

| | meaning |
|---|---|
| **UNAVAILABLE** | No answer was obtained — disabled, no key, error, timeout. **We do not know what it would have said.** |
| **UNKNOWN** | The model saw the data and says it does not support a call. **This is an answer**, and often the right one. |
| **MALFORMED** | It answered, but not in the required shape. The text is kept verbatim for a human and is *not* parsed into a verdict. |

Collapsing any of these into NEUTRAL would be `null ≠ 0` in a new costume: *"we
could not tell you"* rendered as *"nothing to worry about"*. The module never
produces NEUTRAL unless a model explicitly chose it, and
`test/stock-agents.test.js` §4 is what keeps that true.

On screen, all three are styled **off the green-to-red ramp** — dashed and
hatched. Every colour on that ramp is a claim; these are the absence of one. Same
reasoning as the PoP heatmap's unknown cell (`docs/113` §8.2).

### 2.2 An agent sees only what its question needs

`sees` is a whitelist of eight slices: `quote`, `fundamentals`, `technicals`,
`momentum`, `news`, `headlines`, `peers`, `verdict`.

This is not a convenience. **An agent handed the whole report can answer any
question plausibly**, and a plausible answer is exactly what this repository has
spent months learning not to trust. Handing it three fields and then checking
which three it cited turns *sounds right* into something falsifiable.

An agent with **no** slices is refused at creation, with the reason: it could not
answer, and it could not be checked either.

### 2.3 Citations are checked against what was actually sent

Every answer must list the field paths it used. `verifyCitations()` compares that
list against the keys in the payload, and any path that was **never supplied** is
reported as `uncited` and surfaced on the row:

> ⚠ cited 1 field(s) that were NOT supplied: `ownership.pledge` — a model naming
> data it was not given is the clearest sign an answer was generated rather than
> read.

The verdict is still shown. The reader decides. What is not allowed is for the
discrepancy to be invisible.

### 2.4 No score, ever

`runAll` returns **counts**, not an average. Averaging opinions into a number
would manufacture precisely the confident figure this panel exists to avoid — and
it is the same error as `docs/104`'s warning about merging weekly and monthly
expiries: *combining two things because they are both numbers invents a third
thing that was never measured.*

The report's own verdict is shown **beside** the opinions with an explicit note
that the two are not combined. One is computed from disclosed parameters; the
others are model output. Two things produced differently must not arrive wearing
the same name — the rule that put `ivSource` and the per-Greek `*Src` markers on
the option chain.

---

## 3. WHAT WAS TOUCHED

| File | Change |
|---|---|
| `stock-agents.js` | **new** — the store (pure mutators, one persistence point, like `watchlists.js`) and the runner |
| `claude-ai.js` | `ask()` and `aiAvailable()` exported. **Trading defaults unchanged** — the four in-loop callers still get haiku and the 6-second timeout; only the new caller passes 25s |
| `server.js` | five routes above the watchlists block |
| `public/stock.html` | an **AI Agents** tab: the list, the add form, the verdicts |
| `test/stock-agents.test.js` | **new**, 36 assertions |
| `test/run.js`, `.gitignore`, `test/data-path-overrides.test.js` | the store registered, ignored, and the ratchet lowered 49 → 48 |

### 3.1 Why the run route is a POST

It changes no state, so `GET` would be defensible. It spends money at a third
party — one model call per enabled agent, per press. An unauthenticated caller
should not be able to run up a bill, so it is a POST and therefore behind the
route guard.

**And a note on how that gating works**, because getting it wrong is what
produced the retracted claim in `docs/113` §4: these routes are gated *not*
because each writes `control()`, but because `installRouteGuard(app, …)` at
`server.js:298` wraps every mutating route registered after it. Sixty are gated
that way. Grepping for one spelling of a control and inferring the absence of the
control is how a wrong number gets published.

### 3.2 The store fails closed

An **absent** store is empty — the correct first run. An **unreadable** one
throws, and the route answers 500 with the reason rather than showing zero agents
and inviting the operator to retype their questions over a file that was fine.

Same contract as `watchlists.js`, and for the same reason: **nothing can
regenerate a question somebody typed.** Every other file under `data/` can be
rebuilt from the feed, the archive, or a backtest.

---

## 4. WHAT THIS DOES NOT DO, AND WILL NOT

- **It does not trade.** No agent output reaches any engine, sizing calculation
  or order path, and none is written to a ledger any strategy reads.
- **It does not run on a timer.** Each press costs one model call per enabled
  agent. A background poll would spend money with no reader — the same argument
  that keeps `?deep=1` off by default on the analyst route.
- **It does not remember its own verdicts.** Deliberate, for now: a stored series
  of model opinions would start to look like a track record, and a track record
  invites a hit rate. If that is ever wanted, it needs the same treatment as any
  other claim — a gate, a control, and an interval — not a counter.
- **It does not tell you the model is right.** `[OPINION]` is on every row, the
  source is named, and the fields it saw are listed so the reason can be checked
  against them.

---

## 5. THE HONEST LIMITS

- **[UNKNOWN] Whether the answers are any good.** Nothing here measures that, and
  nothing in this document claims it. What is guaranteed is narrower: an answer
  cannot cite data it was not given without saying so, and cannot be mistaken for
  a measurement.
- **[VERIFIED] The plumbing, by test.** Store, payload construction, citation
  checking and all three non-answer paths are exercised with a fake model — 36
  assertions, no network, no key.
- **[UNKNOWN] The live path.** The routes register and the page parses, but the
  running server holds pre-change code (`docs/113` §11B). The first real call
  happens after a restart.
- **`CLAUDE_AI_ENABLED` is `true` and a key is present** in `.env`, so the model
  should be reachable once restarted. If it is not, every verdict reads
  UNAVAILABLE and the page says why in a banner — which is the correct failure,
  and is why the availability check is reported *before* the operator writes an
  agent that could never answer.
