# 168 — The F&O Monitor Without a Model

**Lane status computed from its sources · rules instead of "could not assess" · the world outside India**

Date: 2026-09-17
Mode: paper only. No live orders. No API key added, replaced or enabled.
Evidence grades used throughout: **Verified** (checked against code or a live source today), **Measured** (counted from data, window named), **Estimated**, **Opinion** (a judgement, stated as one), **Unknown**.

---

## 1. What the operator saw

A screenshot of `/fo-monitor` — "The ten lanes, and what each is missing":

- **Eight lanes** carried a red line: *"could not assess — model ABSENT. This lane is model-driven; silence here is not 'nothing found'."*
- Lanes 3, 5, 6, 7, 8 showed **PARTIAL** with *"missing: SEBI orders and circulars…"*, *"missing: the FDA … databases"*, *"missing: RBI press releases, SEBI circulars…"*, *"missing: … exchange block/bulk-deal disclosures"*.
- Lane 4 showed **NO_SOURCE — cannot look**.
- The footer: *"4 of 10 lanes have a real source."*

The request: resolve the red lines, give every lane a verified source that updates regularly, fix every error of the monitor, and add world data.

---

## 2. Root causes — every one verified before anything was changed

### 2.1 The red line is a switched-off model, not a broken one — Verified

`GET /api/fo-monitor/agents`, 2026-09-17:

```
model: { enabled: false, state: "ABSENT", works: false,
         reason: "CLAUDE_AI_ENABLED is not true" }
agents: 1 reg30 model · 2 earnings model · 3 governance model · 4 brokerage model ·
        5 pharma model · 6 india-macro model · 7 global-macro model · 8 flows model ·
        9 confirm computed · 10 down-brief model
```

Nine of ten agents are language-model readers (`fo-agents.js`). The operator runs on a subscription with no API key, so `CLAUDE_AI_ENABLED=false` is the correct, deliberate setting. The page could not tell *off by setting* from *broken*, and painted both red.

The consequence was not cosmetic. With the model off, **every** stock candidate that reached the reading layer came back `UNAVAILABLE`. The lanes ran and read nothing.

**A key is not the fix.** The fix is that most of these lanes' questions do not need a model at all — the source already states the answer (§3.1).

### 2.2 Lane statuses were typed on 2026-09-11 and never moved — Verified

`fo-lanes.js` hardcoded each lane's `status` and `missing` sentence. Between 2026-09-11 and 2026-09-15 five primary feeds were built and wired (docs/139, docs/147). `GET /api/fo-monitor/sources` at ~08:55 IST on 2026-09-17:

| Source | Last OK | Rows |
|---|---|---|
| NSE filings RSS | 4.5 min ago | 185 |
| SEBI RSS | 4.5 min ago | 30 |
| RBI RSS | 4.5 min ago | 20 |
| NSE bulk/block deals | 4.5 min ago | 365 |
| openFDA recalls (India) | 4.5 min ago | 50 |
| NSE announcements API | 65 min ago (2 of 4 calls timed out) | 20 |

The page kept saying "missing: SEBI orders", "missing: RBI press releases" about feeds answering every scan.

### 2.3 RBI rows were fetched every scan and thrown away — Verified

`primary-feeds.toEvents` counted RBI rows (`rbi: n`) and never turned them into events: *"RBI rows are macro and are counted, not attributed."* Lane 6 — the lane that exists for RBI — never saw one.

### 2.4 Lane keywords matched fragments of words — Measured

`fo-monitor.laneMatches` used `String.includes`. Measured over the archive's 5,674 detector events (`data/news`, 64 day-files, 2026-07-01..2026-09-17), substring vs whole-word:

| Lane | Substring | Whole word | Admitted by accident | The fragments |
|---|---|---|---|---|
| 3 governance | 357 | 83 | **274 (77%)** | "ban" in IPO "price **ban**d" and "**ban**k"; "ed " after every past-tense verb |
| 7 global-macro | 147 | 36 | **111** | "war" in Stal**war**t, mal**war**e, **War**ren, Hexa**war**e |
| 6 india-macro | 211 | 158 | 53 | "pli" in a**ppli**cations, s**pli**t; "rbi" in Tu**rbi**ne |
| 5 pharma | 69 | 68 | 1 | "vai" in a**vai**ling |
| 8 flows | 98 | 97 | 1 | "ofs" in M**OFS**L |

The first whole-word list **lost five genuine rows** in lane 8 — "Y Combinator sells Meesho shares … in block **deals**" — because it held only the singular. Plurals were added and re-measured (98 → 97, only MOFSL dropped). This is why the change was measured before it was made.

### 2.5 Smaller defects found on the way — Verified

| Defect | Where | Effect |
|---|---|---|
| Sector-lane hits stamped `tier: 'B'` | `fo-monitor.runLane` | An RBI direction or the Fed's FOMC statement would have been labelled "media headline" |
| An NSE bulk deal (CAPITAL) also matched lane 1 | `laneMatches` | A third party's trade read as the company's own corporate action |
| `/api/fo-monitor` said *"tier: B — every source is a media RSS feed"* | `server.js` | False since 2026-09-11 |
| Readiness check said *"every source is Tier B media"* | `server.js` | Same |
| `/api/fo-monitor` said readings are *"UNAVAILABLE without a key"* | `server.js` | Now answered by rules |

### 2.6 The two overnight SILENT alerts were false — Verified

```
news-silent:livemint    at 2026-09-16T20:17Z (01:47 IST) — 30 min quiet, median gap 10 min, fetches 80/80 ok
news-silent:et-markets  at 2026-09-16T21:17Z (02:47 IST) — 50 min quiet, median gap 25 min, fetches 92/92 ok
```

Every fetch succeeded, and by morning those were the day's two most active sources. `news-engine.silence()` compared against the **all-day** median gap with no notion of the hour. A flat night mute would be wrong too — Measured over 60 day-files (2026-07-04..2026-09-16), items per day in the 00:00 IST hour: **ET Economy 6.10**, Business Standard 0.02.

### 2.7 A date-dependent test that had silently stopped testing — Verified

`test/news-dedup-silence.test.js` failed today at its archive-file assertion with `ENOENT`. Cause: `news-engine._date()` named the day-file from `Date.now()` while everything else used the injected clock `this._now()`. **Proof it was pre-existing:** the unmodified `news-engine.js` taken from the git index, run in an isolated copy, failed at the same line. The silence assertions after that line had not run on any day other than the test's fixed clock.

---

## 3. What was built

### 3.1 `fo-rules.js` — each lane's question, answered from the source's own words

Eight readers, one per lane with an agent. Each returns:

```
{ lane, question, answer, matched: [phrases that decided], alsoMatched: [...],
  facts: {...extracted, null when absent}, missing: [...], grade: 'RULE', version, limits }
```

| Lane | Question | Answers |
|---|---|---|
| 1 reg30 | Binding, or an intention? | `CANCELLED` · `INTENTION` · `BINDING` · `UNCLEAR` (+ order value, execution period) |
| 2 earnings | Does the headline survive? | `NOT_EARNINGS` · `PREVIEW_NOT_RESULT` · `GUIDANCE_CUT` · `GUIDANCE_RAISED` · `GUIDANCE_CHANGED_DIRECTION_NOT_STATED` · `ONE_OFF_FLAGGED` · `BOTH_SIDES_STATED` · `ONE_SIDED` · `UNCLEAR` |
| 3 governance | Which stage? | `NOT_ENFORCEMENT` · `APPEAL` · `CLOSED` · `FINAL_ORDER` · `INTERIM_ORDER` · `SHOW_CAUSE` · `INVESTIGATION` · `ALLEGATION` · `APPROVAL_OR_FILING_NOT_ENFORCEMENT` · `UNCLEAR` (+ who is affected) |
| 4 brokerage | A change, or a reiteration? | `CHANGE_RATING` · `INITIATION` · `CHANGE_TARGET` · `NOT_A_CHANGE` · `UNCLEAR` (+ broker, old/new rating, old/new target) |
| 5 pharma | Which classification? | `IMPORT_ALERT` · `WARNING_LETTER` · `OAI` · `NO_OBSERVATIONS` · `FORM_483` · `VAI` · `EIR_CLOSURE` · `RECALL_CLASS_I/II/III` · `APPROVAL` · `INSPECTION_OUTCOME_NOT_STATED` · `NOT_PHARMA` |
| 6 india-macro | Decided, or proposed? | `ROUTINE_NOT_POLICY` · `COMPANY_ACTION_NOT_POLICY` · `PROPOSED` · `DECIDED` · `UNCLEAR` (+ sectors) |
| 7 global-macro | Name the channel | `CRUDE` · `GAS` · `US_RATES` · `GLOBAL_RATES` · `USD_INR` · `TRADE` · `NO_CHANNEL` (+ where it lands, and the FRED driver's size and date) |
| 8 flows | Forced, and is the size derivable? | `FORCED` · `LOCK_IN_EXPIRY` · `DISCRETIONARY` · `UNCLEAR` (+ value, % equity, shares; NSE deal value computed from quantity × price) |

**What a rule reading never contains:** a direction, a stance, or a likelihood. docs/164 forbids predicting direction from the event class (59.4% against a 53.1% null on 32 rows), and a phrase list *is* an event-class reader. `test/fo-rules.test.js §1` asserts no reading from any lane carries those fields.

**Where the source states the answer, the source decides:** openFDA's `classification` field beats any phrase; an RBI `notification` is `DECIDED` by what it is; an NSE deal's value is arithmetic on the exchange's own quantity and price.

**The traps that shaped the phrase lists** — every one real, from the archive or the live feeds:

| Headline | A naive rule says | Correct | How |
|---|---|---|---|
| "Sebi drops Rs 3,912 crore probe against Max Financial" | INVESTIGATION ("probe") | **CLOSED** | the regulator must be the subject of "drops" |
| "Supriya Lifescience drops after customs probe…" | CLOSED ("drops … probe") | **INVESTIGATION** | "drops after" is a share price |
| "SEBI — Appeal No. 7053 of 2026 filed by Prince Pravin Naiya" | an SEBI order | **NOT_ENFORCEMENT** | RTI appeals: 8 of 15 order rows on 2026-09-17 |
| "SAT sets aside Sebi order against Karvy" | APPEAL ("SAT") | **CLOSED** | a tribunal's name is not a stage |
| "Sebi imposes ₹1 crore penalty on CDSL for alleged lapses" | ALLEGATION | **FINAL_ORDER** | "imposes … penalty" with words between |
| "Crisil Ratings upgrades LT ratings of Skipper" | a broker upgrade | **not lane 4** | credit rating agencies excluded |
| "why is MOFSL betting on Nifty's top gainer?" | an OFS | **UNCLEAR** | whole-word match |
| "Yen … despite Tokyo's support pledges" | a share pledge | **UNCLEAR** | "pledge" needs share context |
| "ICICI Bank sets initial guidance for first dollar bond" | earnings guidance | **NOT_EARNINGS** | bond price guidance |
| "SBI Q1 profit beats estimates on strong loan growth" | NOT_EARNINGS ("loan") | earnings | "loan" removed from the bond list |
| "Paytm calls off its first-ever bonus issue proposal" | INTENTION ("proposal") | **CANCELLED** | cancellation phrases first |
| "PM GatiShakti … recommended for approval" | an FDA approval | **NOT_PHARMA** | drug-regulator context required |
| "Rubicon Research receives **two** procedural observations" | no stage | **FORM_483** | numbers written as words |
| "BOE — Chancellor announces Bank of England appointments" | GLOBAL_RATES (the name) | **NO_CHANNEL** | a central bank's name counts only beside a rate or policy word — before this, 10 of 10 macro items became lane events |
| "JSW Dulux Q1 Results … board approves stock split" | DECIDED policy | **COMPANY_ACTION_NOT_POLICY** | a company's own approval is not policy |

**Honest limit — Unknown.** The phrase lists were checked against 42 labelled trap headlines (42/42) and spot-read against samples of every answer over the archive. They have **not** been scored against an independently labelled set, so their precision and recall are **unknown**. They answer a narrow, stated question and show the phrases that decided it, so a reader can check any single answer by eye.

### 3.2 Lane status computed from the sources — `fo-lanes.laneStatusNow`

Each lane now declares `sources`; each source has a tier (`fo-lanes.SOURCES`). At every scan, `server.js` builds the health of each source from **that scan's own fetch** and computes:

- any **A1** source of the lane answered → **LIVE**
- else media answered → **PARTIAL**
- else → **NO_SOURCE**

A declared-but-failing source leads the `missingNow` sentence with its reason (`NOT READING NOW — SEBI RSS: HTTP_503 · …`), and the lane is flagged `degraded`. Before the first scan the declared status is shown and marked **NOT EVALUATED**.

| Lane | Declared | Sources | Why |
|---|---|---|---|
| 1 reg30 | LIVE | NSE filings, media | Reg-30 filings in the mapped categories |
| 2 earnings | **PARTIAL** | media | NSE's results category has not been observed or mapped in `filing-events.js`; calling it LIVE because the NSE feed works would be an over-claim |
| 3 governance | LIVE | SEBI, media | SEBI titles its orders with their stage |
| 4 brokerage | **PARTIAL** (was NO_SOURCE) | media | Measured: "target price" in 70 unique headlines, "upgrade" 53, Jefferies 84, Nomura 70. The first automated count said 0 and was wrong; a direct search corrected it |
| 5 pharma | LIVE | openFDA, media | inspection classifications still HTTP 401 |
| 6 india-macro | LIVE | RBI, SEBI press releases, media | PIB is Hindi with no publication time |
| 7 global-macro | LIVE | Fed/ECB/BoE, EIA, FRED, media | OPEC and IMF refuse (403) |
| 8 flows | LIVE | NSE deals, media | index-change documents and shareholding filings still missing |

### 3.3 Sources state their own lane — `laneHint`

SEBI orders → governance; openFDA recalls → pharma; NSE deals → flows (no longer lane 1); RBI directions and SEBI press releases → India macro; Fed/ECB/BoE/EIA releases → global macro; broker headlines → brokerage. Lane 4 is `hintOnly`: with no types and no keywords it would otherwise match everything.

### 3.4 RBI and SEBI policy reach lane 6

RBI rows and SEBI non-order rows go through the India-macro reader. `DECIDED` and `PROPOSED` become tier-A1 sector events; everything else is counted in `lastScan.feeds.macroSkipped`. On 2026-09-17, 10 of RBI's 10 press releases were market operations (money market operations, VRRR auctions, T-bill results) — plumbing, not policy — and are counted, not sent.

### 3.5 World data — `world-data.js`

Probed live from this machine on 2026-09-17, keyless:

| Source | Result | Used |
|---|---|---|
| FRED `fredgraph.csv` — Brent, WTI, Henry Hub gas, broad dollar index, USD/INR, US 10y, US 2y, Fed funds, VIX, S&P 500, Nasdaq, Dow | **12 of 12 HTTP 200** | yes |
| Federal Reserve press RSS | 200, 20 items | yes |
| ECB press RSS | 200, 15 items | yes |
| Bank of England news RSS | 200, 50 items | yes |
| US EIA press + Today in Energy RSS | 200, 11 + 16 items | yes |
| Federal Reserve FOMC calendar page | 200, 57 meetings parsed | yes |
| OPEC press | **403** | no |
| IMF news | **403** | no |
| Bank of Japan | 200, 0 items, 16 s | no |
| PIB RSS | 200, Hindi, no publication time | no |

**Not live — stated on every value.** FRED publishes daily closes. Live run 2026-09-17: Brent **130.80, close of 2026-09-15, lag 2 days**; USD/INR **95.55, close of 2026-09-11, lag 6 days**; S&P 500 **7,551.81, close of 2026-09-16**. Each value carries its observation date and lag; FRED's "." holiday marker is skipped, never read as 0.

**FOMC** — last decision 2026-09-16 (statement 23:30 IST, with projections); next **2026-10-28, statement 23:30 IST**. Statement times use New York's own DST rule (`Intl`), so January reads 00:30 IST the next day. The page lists years out of order (2027, 2026, 2021…); the first parse returned December 2021 as "the last meeting" until meetings were sorted in time.

**Lane 7 events** — only releases whose title names a channel. Live 2026-09-17: 10 releases in 72 h → **3 events** (the FOMC statement, the Fed's economic projections, an EIA LNG report); 7 counted `NO_CHANNEL` (BoE appointments, ECB speeches). Each lane-7 reading carries the FRED driver: the FOMC statement reads `US_RATES → FPI flows into Indian equities and the rupee`, driver US 10-year yield 5.00%, close of 2026-09-15.

**Regular updates without a new clock.** `server.js`'s `setInterval` count is ratcheted at 16 (`test/fo-monitor.test.js`). World data rides the existing 5-minute news tick; each feed enforces its own gap — RSS 15 min, FRED 60 min, FOMC calendar 12 h. The F&O scan cadence (hourly, 08:00–17:00 IST) is unchanged. A daily snapshot is written to `data/world/world-YYYY-MM-DD.json`. New route: `GET /api/world`.

### 3.6 Lane 4 — broker headlines

`fo-rules.brokerageEvents` turns media items that name a broker (or "brokerage") and a rating/target action into lane-4 events, excluding credit rating agencies, within 48 h. Their `eventWeight` is **Opinion, stated in the code**: a stated rating change weighs 0.75 — the same as an NSE deal disclosure, a named party's stated action — so it can reach the same 8/10 bar and no lower one; target change 0.5, initiation 0.4, reiteration 0.2. The 8/10 lane bar and the 8.5 commander bar are unchanged.

### 3.7 Agents with the model off — `fo-agents.runAgent`

When the model is unavailable and the agent's lane has a reader, the row is `RULE_READ` (or `RULE_UNCLEAR`) with `grade: 'RULE'`, the rule reading attached, `reading: null`, `stance: 'WAIT'`, no likelihood — so nothing reaches the calibration ledger. The lane's own reading (which has source fields such as openFDA's classification) is used when present. Agent 10 (down-brief) has no reader and stays `UNAVAILABLE`. With a working model, the rule reading is attached beside the model's, so disagreement is visible. Rule rows are not cached (a 14-hour cache would stop a model switched on later from reading). The inbox alert body prints a `RULE READING` block instead of "No reading was obtained".

### 3.8 Silence judged against the hour — `news-engine`

`hourlyProfile()` builds items per source per **IST hour** over the last 60 day-files, rebuilt once per IST day. A source is `SILENT` only when the old rule holds **and** its own history expects **at least 3 items** in the silent span. Seeing zero when 3 are expected happens by chance e⁻³ ≈ 5% of the time. Below that the status is `QUIET_HOURS` — stated, never alerted. With under 7 days of history the hour test is skipped and the old rule stands.

Replayed against the real archive:

| Case | Expected items | Status |
|---|---|---|
| Mint, the real alert, 01:16–01:47 IST | 0.22 | **QUIET_HOURS** (not alerted) |
| ET Markets, the real alert, 01:56–02:47 IST | 0.11 | **QUIET_HOURS** (not alerted) |
| Mint dead 11:00–12:00 IST | 4.13 | SILENT |
| Business Standard dead 10:00–11:30 IST | 14.79 | SILENT |
| ET Economy dead 00:00–01:00 IST | 6.10 | **SILENT** — a flat night mute would have hidden this |

**A bug caught by the new test before it shipped:** India is UTC+5:30, a half-hour offset. The first version aligned hour buckets to UTC, so every span was read against the wrong hour for half its length; a desk dead for 40 minutes at 10:00 IST was credited 2 expected items instead of 8 and read `QUIET_HOURS` — the fix for a false alarm hiding a real one. Buckets are now IST hours. The ET Economy figure (6.10) matching the profile's per-day count exactly is the check.

The clock fix of §2.7 (`_date()` uses `this._now()`) is in the same file; in production `_now` is `Date.now`, so nothing changes there.

### 3.9 The page — `public/fo-monitor.html`

- A lane read by rules shows a **blue** line: *"read by rules — model off by setting (CLAUDE_AI_ENABLED is not true). Answers the lane's question from the source's own words; never a direction or stance. Read N: …"*. Red *"could not assess"* is kept only for a lane with no reader.
- Status pill and colour are the **computed** status; `degraded` and `not yet evaluated` are shown.
- The count shows events read below the bar.
- `missing` is `missingNow` — failing sources first.
- The detail panel lists each source with tier and whether it answered, the rule tally, the agent's reading mode, and this run's A1/B event counts (it used to say "B — media RSS" for every lane).
- A **World** card: 12 FRED tiles, each with its close date and lag; the latest releases that name a channel; the next FOMC decision. Changes are shown in neutral colour — a world price moving is a fact, not a direction for an Indian stock.

### 3.10 Routes changed

| Route | Change |
|---|---|
| `GET /api/fo-monitor` | `lanes` computed; `tier` and `spec.reading` text corrected |
| `GET /api/fo-monitor/lanes` | per lane: computed `status`, `declared`, `evaluated`, `degraded`, `why`, `sources`, `missingNow`, `rules` |
| `GET /api/fo-monitor/agents` | per agent `rules`, `readingMode` (model / rules / computed / none); `modelOffBySetting` |
| `GET /api/fo-monitor/sources` | `worldFred`, `worldRss`, `fomcCalendar`; `laneHealth`; registry includes world feeds; `lastScan.feeds.macro`, `macroSkipped`, `world`, `brokerage` |
| `GET /api/world` | **new** |
| `GET /api/news/silence` | rows carry `expectedInSpan`; `QUIET_HOURS` status; `profile` |
| readiness `fo-source-coverage` | computed summary; names the blind lanes |

---

## 4. What was deliberately NOT done

- **No model enabled, no API key added or replaced.** `CLAUDE_AI_ENABLED` untouched.
- **No direction, stance or likelihood from rules.** Nothing new reaches the calibration ledger.
- **No threshold lowered.** Lane bar 8/10, commander 8.5 — unchanged.
- **No new timer.** `setInterval` count in `server.js` still 16; F&O scan still hourly.
- **No paid source.** Every source is official and free; OPEC and IMF, which refuse, are not scraped around.
- **No live order, no commit, no push.**

## 5. What remains missing — the build order

| Lane | Still missing |
|---|---|
| 1 | BSE market-wide announcements (BSE answers only per scrip); unmapped NSE categories |
| 2 | Exchange-filed results (NSE results category not yet observed/mapped); concall transcripts |
| 3 | NCLT/NCLAT, court orders; SEBI orders against persons are not attributed |
| 4 | The broker notes themselves |
| 5 | FDA inspection classifications (HTTP 401 without an account); warning letters / import alerts as documents |
| 6 | PIB and Finance Ministry in a timed, English feed |
| 7 | OPEC, IMF (403); live intraday world prices; US CPI/payroll documents |
| 8 | MSCI/FTSE/NSE index-change documents; shareholding and pledge filings; estimated passive flow |
| agents | Agent 10 (down-brief) needs a model; rule-reader precision is **unknown** until scored against a labelled set |

## 6. Tests

| Suite | Result |
|---|---|
| `test/fo-rules.test.js` (new) | 85 / 85 |
| `test/world-data.test.js` (new, no network) | 24 / 24 |
| `test/news-silence-hours.test.js` (new) | 9 / 9 |
| `test/fo-lanes.test.js` (§3, §5 changed with inline proof; §10–§12 new) | 70 / 70 |
| `test/fo-agents.test.js` (§8 changed with inline proof) | 85 / 85 |
| `test/news-dedup-silence.test.js` (now runs past the date-dependent line) | 16 / 16 |
| `test/primary-feeds.test.js` | 36 / 36 |
| `test/fo-monitor.test.js` · `fo-analyst` · `fo-brief` · `fo-watch` · `ui-shell` · `capture-live` | 35 · 109 · 25 · 80 · 85 · 40 — all pass |
| Full suite `node test/run.js` | see §7 |

**Two existing assertions were changed, each with the proof written beside it:** `fo-lanes §3/§5` (brokerage is PARTIAL on measured evidence, so the NO_SOURCE guarantee is now tested on a computed NO_SOURCE; lane 3 is LIVE, so the PARTIAL fixture is lane 2), and `fo-agents §8` (a reg30 agent with the model off now reads by rules; the guarantee is split — an agent with no reader is still UNAVAILABLE, and a rule reading is never shaped like a model reading).

## 7. Full suite and live verification

**Full suite, first run: 177/179.** Both failures were real and caused by this work:

- `fo-analyst §9` — the lane detail panel interpolated `l.why` unescaped; `why` carries a failing source's own error text from a remote server. Fixed so it is escaped exactly once (it goes into `pt()`'s note, which escapes; escaping inline as well rendered `&` as `&amp;amp;`). A hostile `<script>` in `why` now renders as text.
- `repo-integrity` — `fo-rules.js` and `world-data.js` were untracked, so a fresh clone could not boot. The new files were `git add`-ed (staged, **not committed**).

**Full suite, second run: 179/179.**

**Restart, 2026-09-17 ~09:57 IST.** Only `node server.js` (pid 14488) was stopped, by pid; port 3000 confirmed free; relaunched with `start-bot.ps1`, which skipped the four running warehouse helpers. New pid 37876. One scan forced through `POST /api/fo-monitor/scan`.

Live, after the scan:

| Check | Result |
|---|---|
| Lane summary | **8 of 10** lanes with a primary source answering (was "4 of 10") |
| Agents | 1–8 `readingMode: rules`, 9 `computed`, 10 `none`; `modelOffBySetting: true` |
| Lane 1 | LIVE · 35 events (2 A1, 33 B) · rules: 7 BINDING, 28 UNCLEAR |
| Lane 2 | PARTIAL · 2 events · 2 ONE_SIDED |
| Lane 4 | PARTIAL · 1 broker event · CHANGE_RATING |
| Lane 7 | LIVE · 3 A1 events (FOMC statement, Fed projections, EIA LNG) · 2 US_RATES, 1 GAS |
| Lane 8 | LIVE · 226 events (225 A1 NSE deals) · 226 DISCRETIONARY |
| RBI | 10 of 10 press releases counted `ROUTINE_NOT_POLICY`, none sent to lane 6 |
| World | FRED **9 of 12** series — WTI, broad dollar index and US 2-year **timed out** (25 s) on this refresh and are reported as `partial` in `worldFred.lastError`; FRED is retried on its 60-minute gap. Central banks, energy and the FOMC calendar answered. Next FOMC 2026-10-28, statement 23:30 IST |
| Forecast ledger | unchanged — 3 PENDING (FEDERALBNK resolves 15:45 IST today), ivBefore 0 |
| Page (headless Edge screenshot) | no red "could not assess" on any lane; blue "read by rules" with each lane's tally; World card with dates and lags |

Two small page defects seen in that screenshot and fixed (static HTML, no restart): the lane footer printed its silence sentence twice, and a source that had **never been called** (BSE, asked only for candidates) was listed under "Cannot see" as if dead — it now reads "Not called yet".

**Not changed and still true:** the 2026-09-17 03:37Z SILENT alert for Business Standard in the inbox was raised by the old process before the restart; under the new rule a 40-minute gap at 08:27–09:07 IST is judged against that source's own history for those hours.

---

## 8. Addendum, 10:15 IST — the IV before-picture connected to live data

Asked to connect the monitor to live data, the pre-event IV capture (docs/164 item 5) was checked against the live option sweep. It had never captured anything, and two defects were behind it.

**1. It could not work on live data at all — Verified.** `FoWatch.ivRow` read the record time with `Date.parse(rec.at)`. The test fixtures wrote `at` as an ISO string; the live store (`stock-options.js`, `at: now`) writes epoch milliseconds. `Date.parse(1789619873826)` is NaN and `new Date(NaN).toISOString()` throws. Measured on the first in-hours scan with live records: `errors: ["FEDERALBNK|2026-09-17: Invalid time value", "POWERGRID|…", "VEDL|…"]`, `ivBefore: 0`. Overnight the record simply did not exist, so the defect never showed. Both shapes are now read; an unreadable time is a stated skip. A new test uses the live shape and the old line is shown to throw.

**2. It kept the first reading, not the last — Verified.** The comment promised "the last in-hours scan before the event"; the code kept the first one forever. Now each scan on a day before the meeting replaces the before-picture with the newer reading (every reading still appended, `supersedes` naming the one replaced). A reading taken on the meeting day itself is flagged `sameDayAsEvent`, never replaces an earlier-day one, and its PAIR carries `beforeSameDay`; `targets.ivPairs.sameDayBefore` counts them apart.

**Live result after restart (10:14 IST) and one forced scan — Measured:**

| Symbol | Meeting | ATM IV | Straddle % of spot | Days to expiry | Same day |
|---|---|---|---|---|---|
| POWERGRID | 2026-09-18 | 17.58 | 2.58 | 12 | no |
| VEDL | 2026-09-18 | 32.72 | 4.84 | 12 | no |
| FEDERALBNK | 2026-09-17 | 20.51 | 3.02 | 12 | **yes — measure apart** |

`ivBefore: 3`, `errors: []`. The hourly scans refresh POWERGRID and VEDL until the close; the AFTER readings are taken on the first in-hours scan after each meeting day. Tests: `fo-watch` 88/88; full suite 179/179 before the restart.
