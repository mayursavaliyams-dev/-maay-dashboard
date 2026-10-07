# 139 — The ten "missing" sources, probed for real

Probed 2026-09-11 by live HTTP request. One connector built and shipped:
`nse-announcements.js` + `test/nse-announcements.test.js` (25 assertions) +
`GET /api/fo-monitor/filings`.

Grades: **[VERIFIED]** I made the request and read the response ·
**[MEASURED]** counted · **[UNKNOWN]** not established. Never merged.

Verdicts are four, never merged: **WORKS** (returned parseable rows) ·
**REACHABLE-BUT-EMPTY** (HTTP 200, no rows) · **BLOCKED** (401/403/503) ·
**UNREACHABLE**.

---

## 0. WHAT "MISSING" MEANS

Each of the ten lanes in `fo-lanes.js` carries a `missing` field naming the
**primary source it does not have**. It is not a complaint; it is a declaration
written so the gap can be counted. Lane 1's, verbatim:

> *"NSE/BSE corporate announcements (Reg-30 filings). Without them this is
> discovery, not confirmation, and a large order reported nowhere in the media is
> invisible."*

**All ten lanes declare one.** Until today every lane read only Tier-B media:
21,820 items over 60 days from five outlets, no exchange filing anywhere.

The question this document answers is the one nobody had asked: **are those
sources actually obtainable?**

---

## 1. THE ANSWER: MOST OF THEM ARE, AND THEY ARE FREE

Every row below was requested from this machine and the response read. Byte
counts are from the actual responses.

| source | lane | verdict | evidence |
|---|---|---|---|
| **NSE corporate announcements** | reg30 | **WORKS** | 200, 20 filings, 11 symbols |
| **SEBI RSS** (orders + circulars) | governance | **WORKS** | 200, 15,672 B, **30 items** |
| **RBI press releases RSS** | india-macro | **WORKS** | 200, 73,113 B, 10 items |
| **RBI notifications RSS** | india-macro | **WORKS** | 200, 45,642 B, 10 items |
| **NSE bulk/block/short deals** | flows | **WORKS** | 200, **123 bulk + 2 block + 92 short** |
| **NSE circulars** | flows | **WORKS** | 200, 268 rows |
| **openFDA drug enforcement** | pharma | **WORKS** | 200, **280 India recalls all-time**, 45 in 2026 |
| **FDA warning letters** | pharma | **WORKS** | 200, 5 rows of 3,679 |
| **BSE announcements, per scrip** | reg30 | **WORKS** | 200, 4,544 B, 4 rows |
| BSE announcements, market-wide | reg30 | REACHABLE-BUT-EMPTY | 200, **2 bytes**, every window tried |
| NSE historical bulk/block deals | flows | **BLOCKED** | 503 |
| niftyindices press releases | flows | REACHABLE-BUT-EMPTY | 200, HTML only, 0 rows |
| FDA inspection classifications | pharma | **BLOCKED** | **401 Not Authorized** — needs an FDA account |
| SEBI `sebirss_circulars.xml` | governance | UNREACHABLE | 404 |

**Independently re-verified.** Five of these were probed a second time, by me,
after the survey came back. SEBI 30 items, RBI 10 items, openFDA total 280, NSE
123 bulk deals, BSE 4 rows — every count reproduced. **[VERIFIED]**

**Six of the eight lanes that were blind have a free, structured source.** That
was not the expected answer.

---

## 2. THE THREE FINDINGS THAT CHANGE THE DESIGN

### 2a. BSE cannot be polled market-wide

The market-wide call is not broken and it is not blocked. With `strScrip` empty
it returns **HTTP 200 and two bytes** — `{}` — on every date window tried, going
back two years.

**BSE must be polled per watchlist scrip.** That is a different shape of
integration from NSE's one-call-gets-everything, and it changes what the feature
costs to run: one request per symbol, per poll.

### 2b. Two lanes would silently lose events

SEBI's feed is a **rolling window of 30 items**; RBI's is **10**.

On a busy evening — and SEBI's enforcement output is bursty — a daily batch job
will read the window after it has already rolled past events it never saw, and
will report success. **Those two lanes need a poll cadence and a seen-id store,
not a nightly fetch.** Getting this wrong produces the worst failure this system
has: a lane that is quiet and looks healthy.

### 2c. The pharma lane's best source is not the one it asked for

`fo-lanes.js` asks for *"the FDA inspection-classification and warning-letter
databases"*. Measured:

- inspection classifications: **401**, an FDA account required. The schema is
  discoverable, the data is not.
- warning letters: **WORKS**, but the rows carry **no country field**, so Indian
  companies can only be found by matching names against a watchlist.
- **openFDA drug enforcement**: WORKS, is country-filterable, and returned **280
  India recalls** with the recalling firm named — `Somerset Therapeutics Private
  Limited`, `Annora Pharma Private Limited`, `Wizcure Pharmaa Private Limited`.

**The lane should ask for openFDA enforcement instead.** The `missing` sentence
was written from the document, before anyone checked what exists.

---

## 3. WHAT WAS ACTUALLY BUILT TODAY

`nse-announcements.js` — the first primary source any lane in this repository has
ever had.

**[VERIFIED] live, twice:** HTTP 200, 20 filings, 11 symbols, including
`3IINFOLTD — Bagging/Receiving of orders/contracts`. That is precisely the case
lane 1 said would otherwise be invisible.

Its one rule: **"could not look" and "looked, nothing there" are different
answers and are never merged.** A refusal returns `ok:false` with the status in
the reason; a genuinely empty exchange response returns `ok:true` with zero rows.
HTTP 200 carrying HTML is `NOT_JSON`, not an empty day — that is the most likely
way this endpoint fails and it arrives with a 200.

A filing whose timestamp cannot be parsed is **kept**, with `at:null` and the raw
string preserved. Dropping it would hide a real filing; dating it would
misrepresent one. The exchange stamps IST with no zone, so 5h30m is subtracted —
reading it as UTC would make this morning's filing look like last night's, and
freshness is the entire point of a Reg-30 feed.

Three simultaneous callers produce one request, and the coalescing is counted.

### It is NOT wired into lane 1

`GET /api/fo-monitor/filings` returns `feedsLane: false` and says so in words.
Connecting it changes what the monitor tells the operator, and that is a decision
rather than a connection.

---

## 4. WHAT THIS DOES NOT ESTABLISH

- **[UNKNOWN] Whether any of this improves a single call.** No lane consumes
  these yet, and no forecast has ever been scored (`docs/137` Task 4). A source
  that works is not a source that helps.
- **[UNKNOWN] The rate limits.** A handful of polite requests were made. What
  these hosts do to a process polling every minute, all day, is untested.
- **[UNKNOWN] Coverage.** SEBI returned 30 items on one evening, of which 27 were
  recovery proceedings and **one** was a circular. Whether that is typical is a
  sample of one.
- **The `brokerage` lane is still unsolved.** It was never probed, because broker
  research notes are a paid product. That lane remains `NO_SOURCE` by design,
  existing so the gap stays countable.
- **The `confirm` lane's gap is unchanged**, and it is the one the lane itself
  calls the largest in the design: the option chain here is index-only, so a
  single-stock catalyst cannot be confirmed on its own derivatives. None of the
  sources above fixes that.
