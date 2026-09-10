# 119 — The monitor page: giving the ten reports a face, without laundering blindness into calm

Built 2026-09-08. `public/fo-monitor.html`, one rail entry, 16 new assertions in
`test/fo-analyst.test.js` §9. Suite **132/132**. Nothing committed, and
**nothing is live until the server restarts.**

The surface for the ten lanes of [117](117-TEN-LANES.md) and the reading layer of
[118](118-BIG-MOVE-AGENT.md).

Grades: **[MEASURED]** counted · **[VERIFIED]** observed · **[OPINION]** ·
**[UNKNOWN]**. Never merged.

---

## 0. THE PROBLEM THIS PAGE HAD TO SOLVE

Before today the whole monitoring build had **no face**. Everything lived in
`/api/fo-monitor` JSON and in Telegram messages, and `TELEGRAM_ENABLED` is unset,
so in practice nothing was visible to anyone at all.

But a page is not a neutral improvement here. `docs/117` §0 established that a
monitoring system's most dangerous output is **silence that reads as "nothing
happened" when it means "I cannot look"** — and **a UI commits that failure more
easily than an API does.** Ten cards in a tidy grid read as *all fine* before
anyone has read a single word. JSON at least forces you to read the field.

Six of the ten lanes are blind: five PARTIAL, one with no source at all.

So the page has one rule, and everything else follows from it:

> **A lane's colour is set by whether it HAS a source — never by whether it found
> something.**

`NO_SOURCE` is never green. A LIVE lane with nothing to report is the **only**
card allowed to be quiet *and* calm. [VERIFIED — `test/fo-analyst.test.js` §9]

| lane state | what the card says |
|---|---|
| LIVE, found something | `n found` — green |
| **LIVE, nothing** | `nothing this run` — calm, and honestly so |
| **PARTIAL, nothing** | `quiet — but blind` — amber |
| **NO_SOURCE** | `cannot look` — red, whatever the news was |
| scan never ran | `not run` — **not** a zero |

---

## 1. FOUR STATES THAT MUST NOT LOOK ALIKE

The page distinguishes, visibly, four things that all produce an empty screen:

1. **The scan has not run.** Renders *"This is not 'nothing was found' — nothing
   has been looked at."* The running server predates this build, so this is the
   state a reader will actually meet first.
2. **It ran and nothing cleared 8.5/10.** Renders the commander's own refusal
   note — *"this is not evidence that nothing happened"* — rather than an empty
   list.
3. **A reading was not obtained.** `UNAVAILABLE` prints *"This is **not**
   'nothing to report'. No reading was obtained."*
4. **The API did not answer.** The page **blanks** — the four banner figures go
   to `?`, not to `0`. *"This page shows nothing rather than showing zeros — a
   zero here would be indistinguishable from a quiet market."*

`numOr()` renders `null` as a dash and never as `0`. That is the same `null ≠ 0`
defect this repository has now found at four separate layers, arriving in the
view layer where it is easiest to commit and hardest to notice.

---

## 2. THE ALERT: TWO HALVES THAT NEVER MERGE

An alert card is split into a **MEASURED** block and a **READING [OPINION]**
block, on different backgrounds, with a printed dashed rule between them.

- **MEASURED** — F&O gate, the heuristic score with its basis spelled out
  (*"not a probability"*), the source tier, the derivatives verdict with its reason.
- **READING [OPINION — written by a language model, not measured]** — direction,
  enforcement stage, what changed, reaction window, what it would need, what would
  invalidate it, confidence.
- **The stance sits in the header**, and if the model was overruled the card
  carries a red band: *"Overruled: the model proposed PUT WATCH…"*

The label is on the page in full, not only in an API field nobody opens. A reader
must never have to guess which half of an alert was measured — and the override,
which is the entire point of the clamp in `118` §0, is worthless if it lives only
in JSON.

---

## 3. MEASURED, NOT ASSERTED

Every UI claim in this repository is measured with `tools/ui-measure.js` against
a running server, by **attempting to scroll** rather than trusting `scrollHeight`.

Measured on the owner's **2560×1330** panel against a fully populated stub — ten
lane cards and two alert cards, one of them clamped and one of them
`UNAVAILABLE`, because the empty page is not the state that matters:
**[MEASURED]**

| | |
|---|---|
| vertical scroll | **none** |
| horizontal scroll | **none** |
| clipped regions (not `sr-only`) | **0** |
| dominant type | **13px** |
| elements under 12px | **2 of 126** |

The first draft measured **15 of 126** under 12px, and the smallest text was the
**lane status pill** — the single element carrying the page's entire argument.
Seven type sizes were raised and the page was re-measured: still no scroll, and
2 of 126. For comparison: `dashboard.html` 4 of 105, `readiness.html` 2 of 34,
`oi.html` 27 of 45.

The stub is in the session scratchpad, not the repo. The running server on :3000
is the **old build** and cannot produce this state.

---

## 4. ONE THING THE MEASUREMENT COULD NOT SEE

Headlines come from RSS feeds, so every one of them is untrusted text arriving in
a template string.

`test/fo-analyst.test.js` §9 pulls all **52** interpolations out of the page and
asserts that every field which can carry RSS-derived text — `title`, `symbols`,
`reason`, `detail`, `why`, `missing`, `invalidation`, `source`, `name` — passes
through `esc()`.

The check was proved non-vacuous rather than assumed to work: removing `esc()`
from one interpolation makes it flag exactly that one. **[VERIFIED]** Two numeric
interpolations that rendered straight from JSON were routed through `numOr()`
during this pass.

---

## 5. WHERE IT LIVES

One line in `public/js/rail.js` under **Engines**, labelled `Tier B`:
`/fo-monitor.html`. `test/ui-shell.test.js` fails on any page the rail does not
list — an unreachable page is the defect that file was written for, and two pages
shipped that way once.

The page mounts the shared shell (`rail.js`, `fit.js`, one `data-fit` region)
rather than inventing its own. **63/63 ui-shell assertions still pass.**

---

## 6. WHAT IS STILL NOT TRUE

- **The page is not live.** The server on :3000 predates every route it reads. It
  currently renders its own API-failure state, which is correct behaviour and is
  also all anyone will see until a restart.
- **Everything on it is still Tier B**, and six of the ten lanes are still blind.
  A page does not add a source. `117` §6's build order is unchanged, and
  per-stock derivatives is still the item that makes the design work as written
  rather than as built.
- **[UNKNOWN] Whether any of this improves anything.** No reading has been
  compared against a subsequent price move. No win rate, accuracy or edge is
  claimed, because no test has produced one.
- **Not measured below 1100px.** The layout has a single-column breakpoint but it
  was not run through `ui-measure`. The owner's panel is the stated target and
  that is what was measured.

---

## 7. THE PANEL THAT WAS NEVER HIDDEN — found 2026-09-09

The detail panel shipped **visible from page load**: an empty sheet with the
placeholder title covering the whole viewport, swallowing every click on the
cards underneath. The operator saw a large blank dark panel with a Close button
and nothing in it.

Measured in a real browser against the live server: **[MEASURED]**

| | |
|---|---|
| `#detail.hidden` — the property | `true` |
| computed `display` | **`flex`** |
| bounding box | **2378 x 1505** — the whole viewport |
| `elementFromPoint(centre)` | **`dbody`** — on top of everything |

**Cause.** `[hidden]{display:none}` comes from the **user-agent** stylesheet, so
any author rule that sets `display` outranks it. `.detail{display:flex}` did. The
scrim was unaffected only because it never set `display`.

**Why the tests missed it.** The browser check asserted
`document.getElementById('detail').hidden` — the *property*, which was `true`.
That is the same error this repository already had a rule against: `docs/UI` and
`tools/ui-measure.js` exist because scroll must be measured **by attempting to
scroll**, never by trusting `scrollHeight`. Asking the DOM what it intends
instead of what it renders fails the same way twice.

**Fix.** `[hidden]{display:none!important}`, declared first.
`public/dashboard.html` already carried `[hidden]{ display:none; }` — the
convention existed in this repo and this page omitted it. It is now asserted for
**every** page that toggles the attribute, as a ratchet.

**Verified after the fix**, by computed style rather than by property: hidden on
load (`display:none`, 0x0 box), opens on click with the right title and 8 points,
`Esc` closes it, page scroll 0/0 throughout.

### A 1%-per-run flake, found in the same pass

`test/fo-analyst.test.js` asserted `!/9\.1/.test(user)` to prove the heuristic
score is never sent to the model. The only dot in an ISO timestamp is `SS.mmm`,
so a candidate timestamped at `...59.123Z` contains `9.1`. Measured collision
rate over 200,000 timestamps: **1,998 — exactly 1.00%**.

The suite failed once and passed on a re-run. **A flaky test is worse than a
failing one, because it teaches you to press the button again.** `9\.1`
rejects `59.123` and still catches `score 9.1/10`: **0 collisions in 200,000**.
The same pattern in `test/fo-agents.test.js` was fixed with it.
