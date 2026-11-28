# 249 — Hypotheses log (T150 H1–H3, T151 H4, T153 H3 fast lane, T154 daily study) — LOG-ONLY

Status: built 2026-10-13 (S1, owner order ~03:15 items 1, 2, 4, 5, 6a). **Paper / research only. Nothing in this
module delivers an alert** — no inbox, no toast, no sound, no notify call, no order code. It writes rows to
`data/hypotheses/<day>.jsonl` and serves `GET /api/hypotheses/status`. If a hypothesis ever PASSES, the only
allowed next step is an APPROVALS row (INFO_ONLY → alert family), and a separate after-cost PF test.

Number note: the owner's order named this file `docs/245-HYPOTHESES-LOG.md`, but 245 is already
`docs/245-STOCK-KNOWLEDGE-PROMPT.md` and `test/doc-numbering.test.js` forbids a new duplicate number, so it is 249
(next free after 248-API-CALL-COUNTER).

Files: `hypotheses.js` (rules, logger, evaluator) · `hypotheses.mount.js` (route + logger timer) ·
`tools/hypotheses-daily.js` (15:45 job) · `test/hypotheses.test.js` · `tools/miss-study.js` (extended:
`--since`, sampled-census fallback, `universeOf` exported) · `ema-cross.js` (label only, item 6a).

---

## 1. PRE-REGISTRATION (fixed 2026-10-13 ~03:30 IST, BEFORE any forward row exists)

Nothing below may be changed after 2026-10-16 09:00 IST. A change = a new hypothesis id (H1b, …) with its own
start date; the old one keeps its rows and verdict. The constants live in `hypotheses.js` `PREREG` (frozen) and are
copied into every evaluation file.

* **Logging starts 2026-10-13. Evaluation windows start 2026-10-16** (rows of 10-13 … 10-15 are kept but are a
  shake-down: never counted in a verdict).
* **Time of a row** = the moment ALL its features were observable (the last input's own stored timestamp),
  never the time the logger ran. Every feature is read "as of" that time; a poison test proves that changing any
  stored value after that time cannot change the row (`test/hypotheses.test.js`).
* **Moves** (the outcome) = 2X option moves of the T132/T135 capture census (`data/capture-census/official/<day>.json`,
  Dhan official 1-min bars; if the official file is missing for a day the sampled census is used and the day is
  marked `bars: sampled` in the evaluation). Same definition as T135: best low → later high ≥ 2X, start 09:21–15:29.
* **Hit** = a 2X move on the same stock + side (CE/PE) STARTS within **60 min** after the row time (strictly after).
* **Cluster** = day + stock + side (neighbouring strikes ride one price move, so n is counted in clusters too).

### Pass rule (identical for H1, H2, H3; H4 mapping in §1.4)

Per hypothesis, over evaluation days (≥ 2026-10-16):

| check | threshold |
|---|---|
| moves in the hypothesis' class | **n ≥ 30** |
| clusters among those moves | **≥ 10** |
| recall (moves preceded by a row within 60 min) | **> random p95 of BOTH shuffles** — TIME (same cluster, uniform time 09:15–15:30) and CLUSTER (same time, random stock + side of the day's tracked universe); 1,000 draws, seed 150 |
| precision lift = precision ÷ time-matched base rate | **Wilson 95 % lower bound ÷ base > 1** |
| precision | **≥ 2 × base rate** |

Verdict: `COLLECTING` while n < 30 or clusters < 10 (or no row yet); else `PASS` when every check passes,
otherwise `FAIL`. A FAIL is final for that id (no re-tuning). Precision / base / recall code is T135's
(`tools/miss-study.js` `precisionOf`, `recallGroups`, `bucketise`) — one 5-min bucket per cluster.

### 1.1 H1 — cheap option + heavy writing (same stock, same type)

* Trigger: a `heavyWriting` row in the alerts log (`data/alerts-engine/alerts-<day>.jsonl`; INFO_ONLY rows count —
  the rule is logged, not delivered) on a **STOCK** (not an index), `fields.writing.strength ≥ 8`, type CE or PE.
* Condition: on the SAME stock and the SAME type, a contract within **±2 strike steps** of the alert strike (any
  expiry the bot samples) whose last sampled LTP at or before the alert time (`data/blast-watch/min`) is
  **0 < LTP < ₹5**.
* Prediction: a 2X move on that stock + type starts within 60 min. Row time = alert time.
* Class (recall denominator): STOCK 2X moves whose start premium is **< ₹5**.

### 1.2 H2 — open drive 09:15–09:20

* Inputs observable by **09:20:59** only (the last blast-watch minute snapshot stamped before 09:21:00).
* Stock move s = last stock LTP before 09:21 ÷ the day's open (the quote's `o`; else the first snapshot) − 1.
  **s ≥ +0.5 % → CE side; s ≤ −0.5 % → PE side.**
* A contract of that stock + side qualifies when its cumulative day volume at that snapshot is **≥ 25 % of its own
  previous-trading-day volume** (F&O bhavcopy `bt-data/bhav-stocks/stk-<prev>.csv.gz`, contracts × lot = units;
  prior volume must be > 0). One row per stock + side with ≥ 1 qualifying contract. Row time = that snapshot's time.
* Class: STOCK 2X moves starting **09:21–10:20** (the 60-min horizon of a 09:21 row).

### 1.3 H3 — material NSE filings only (+ fast lane)

* Source: `data/nse-filings/<day>.jsonl` (the bot's 60-s NSE corporate-announcements logger). Row time = OUR receive
  time (`seenAt`), never the exchange time (that would be look-ahead). Received after 15:30 or on a holiday →
  the next trading session at 09:15; received before 09:15 on a session day → 09:15.
* Stock must be in the F&O list of the day (`data/fo-eligibility/<latest ≤ day>.json`).
* **Material categories** (regexes in `PREREG.H3.CATEGORIES`, everything else ignored):
  * RESULTS — subject `Financial Result` / `Integrated Filing- Financial`, or subject `Outcome of Board Meeting`
    whose detail mentions financial result(s);
  * ORDER — subject `Bagging/Receiving of orders/contracts` or `Awarding of order(s)/contract(s)`, or a detail
    saying an order/contract was received / bagged / secured / won / awarded;
  * MA — subject Acquisition, Amalgamation/Merger, Scheme of Arrangement, Open Offer / Takeover, Sale or disposal,
    Demerger;
  * REGULATOR — subject "Action(s) taken or orders passed …", "Pendency of Litigation …", or a detail naming
    penalty / show cause / adjudication / search and seizure / Enforcement Directorate, or SEBI / RBI / NCLT / CCI /
    a regulator / tribunal within 6 words of order / action / notice / direction.
  * The exchange's SUBJECT decides first (RESULTS → ORDER → MA → REGULATOR); the detail text is read only when no
    subject matched. **Excluded subjects** (routine, not events): Certificate under SEBI (Depositories …), newspaper
    copies, trading window, structural digital database, statement of deviation, investor presentation, analyst meet,
    shareholders meeting, ESOP, record date, credit rating, delisting, trading plan, SAST "Disclosure under SEBI
    Takeover Regulations". (The classifier was checked against the 10-09 … 10-12 filing SUBJECTS only — 311 SEBI
    depository certificates had matched a bare "SEBI" word — never against outcomes, before the first forward row.)
* Prediction: a 2X move on that stock starts within 60 min — the filing has no side, so the row predicts BOTH CE and
  PE (as T135's news events did). Class: all STOCK 2X moves.
* **FAST LANE (T153), outcome fields of every H3 row**:
  * `filingAt` = the exchange timestamp of the filing (NSE `time`, IST); `receivedAt` = our `seenAt`;
    `receiveLagSec` = received − filed.
  * `firstMove` = the first 1-minute stock bar, from the filing time (09:15 if filed outside the session) to 15:30 of
    the row's session, whose |return| ≥ **k = 0.5 %** (return = this minute's close ÷ the previous minute's close − 1;
    the 09:15 bar uses the previous session's close, so an overnight filing's gap counts as a move at 09:15).
    Fields: time, minutes from filing, minutes from receive, direction, return, `beforeReceive` (true = the
    price moved before we had the filing). Bars: official stock 1-min (`bt-data/stock-1min`) when it holds the day,
    else the sampled minute LTP of `data/blast-watch/min` (`bars` field says which). No move → `firstMove: null`
    with `why`.
  * `media` = the earliest MEDIA item of `data/news-panel/<day>.jsonl` tagged with the same stock whose title/text
    matches the category's keyword regex and that WE stored between 15 min before and 24 h after the filing time
    → `mediaDelayMin` = media stored − filing time (negative = media first). No such item → `media: null`
    (UNMEASURED, never 0).

### 1.4 H4 — pre-open imbalance (owner, new) → 09:15–09:45 direction

* Source: NSE public pre-open JSON, `https://www.nseindia.com/api/market-data-pre-open?key=FO` (F&O stocks), after the
  cookie handshake from `https://www.nseindia.com/` — public, no login. **Polite: ≥ 1.5 s between requests, ≤ 200
  requests per IST day for this module (persisted counter), one snapshot attempt per 15 s between 09:08:15 and 09:11.**
  The repo had no pre-open fetcher before this module.
* Features per stock (from the 09:08 snapshot, `lastUpdateTime` must be ≥ 09:07): `gap` = IEP ÷ previous close − 1;
  `imb` = (total buy qty − total sell qty) ÷ (buy + sell); `preVol` = final (equilibrium) quantity; `volRatio` =
  preVol ÷ mean preVol of the previous **20 stored pre-open days** of that stock — `null` + `UNMEASURED` until 20 days
  of `data/hypotheses/preopen/<day>.json` exist (collection starts 2026-10-13).
* **Rule H4 (primary)**: predict **UP** when gap ≥ +0.5 % AND imb ≥ +0.20; **DOWN** when gap ≤ −0.5 % AND
  imb ≤ −0.20; otherwise no prediction. **H4V (volume-confirmed variant)**: H4 AND volRatio ≥ 1.5 — status
  `UNMEASURED` until 20 days of pre-open history exist; only rows with a measured volRatio count.
* Predictions are written at ~09:08 (before the outcome exists). Outcome at **09:45**: r = price at 09:45 ÷ the
  day's open (09:15) − 1, from one NSE snapshot `api/equity-stockIndices?index=SECURITIES%20IN%20F%26O` taken
  09:45:05–09:50 (stored as `preopen/<day>-0945.json`), else the blast-watch minute LTP ≤ 09:45:59 and the quote open.
* **Move (type UP / DOWN)** = an F&O stock with r ≥ +1.0 % (UP) / r ≤ −1.0 % (DOWN). Pass rule per type:
  n moves ≥ 30; clusters = distinct DAYS among those moves ≥ 10 (all stocks move together on a gap day, so a day is
  one cluster); recall = share of type-d moves that had a d prediction, > p95 of BOTH shuffles (SYMBOL: the day's
  predictions re-assigned to random stocks of that day's pre-open universe; DIRECTION: each prediction keeps its stock,
  direction redrawn with the day's UP share; 1,000 draws, seed 151); precision = share of d predictions that became a
  type-d move; base = share of the day's universe with a type-d move (averaged over the predictions); Wilson lower
  ÷ base > 1 and precision ≥ 2 × base. **H4 PASSES only when UP and DOWN both pass**; one FAIL → FAIL; else COLLECTING.
  Also shown (information, not a gate): sign accuracy vs 50 %.

---

## 2. Row format (`data/hypotheses/<day>.jsonl`, one JSON per line)

```
{ id, hypothesis:'H1'|'H2'|'H3'|'H4', day, time:'HH:MM:SS', t:<ms>, symbol, contract?:[…]|null, sides:['CE'|'PE'…],
  prediction:'…text…', features:{…}, loggedAt:<ms>, loggedBy:'live'|'eod-rederive',
  outcome:null | { filledAt, hit2x?, firstStart?, … H3 firstMove / media … H4 r, move, correct … }, info:'LOG_ONLY' }
```
`id` is deterministic (`H1|day|alertId`, `H2|day|SYM|CE`, `H3|day|SYM|exchangeTime|subject`, `H4|day|SYM`), so a
re-run never duplicates a row. Predictions are never edited; only `outcome` is filled (atomic rewrite by the 15:45
job; H4 outcome by the logger at 09:45). The live logger stops appending to a day's file at 15:31; filings received
later go to the NEXT session's file. Rows the live logger missed (server down, restart) are re-derived at 15:45 from
the same stored files with the same as-of rule and carry `loggedBy:'eod-rederive'` (counted, shown in the status).

Side files: `preopen/<day>.json` (every F&O stock's pre-open features — the 20-day history and the H4 base),
`preopen/<day>-0945.json` (09:45 open/last), `state-<day>.json` (NSE request counter, job marks),
`eval-latest.json` (the last evaluation), `miss-study-forward.json` (T135 study on the growing sample).

## 3. API (log-only, read-only)

`GET /api/hypotheses/status` → `{ ok, info:'LOG_ONLY', evalFrom, prereg, today:{ day, rows per hypothesis, late,
nseCalls, h4:{predictedAt, outcomeAt, lastError} }, evaluation:{ generatedAt, days, H1…H4:{ verdict, n, clusters,
recall, randomP95:{time|symbol, cluster|direction}, precision, base, lift, liftLo, checks:{…} } } }`.
`GET /api/hypotheses/day?day=YYYY-MM-DD` → that day's rows. Nothing is computed with randomness in the route (the
1,000-draw shuffles run in the 15:45 job), so the route stays well under 50 ms.

server.js mount line (coordinator; beside the other mount blocks):

```
try { require('./hypotheses.mount.js').mount(app); console.log('[hypotheses] mounted — /api/hypotheses/status, /api/hypotheses/day (LOG-ONLY)'); } catch (e) { console.error('[hypotheses] mount failed:', e.message); }
```

The mount starts the logger timer (20 s, `unref`). `HYPOTHESES_LOGGER=off` disables the timer (route stays).
* `hypotheses.js` + `hypotheses.mount.js` must be git-tracked before the mount line goes in (`test/repo-integrity`
  fails on an untracked required file).
* H4 needs the bot up before **09:08:15**; a start after 09:11 logs no H4 prediction that day (the pre-open snapshot
  is still collected once for the 20-day history, marked `late`).
* A (re)start mid-session reads the day's blast-watch file once (~1 s); after that each tick reads only the new
  minute (incremental gzip-member / line tails). Rows the live logger could not make are re-derived at 15:45.

## 4. Daily 15:45 job (T154)

```
node tools/hypotheses-daily.js                     today (IST); skips a non-trading day
node tools/hypotheses-daily.js --day 2026-10-16    a given session
   --fetch-official [--max 1500]   first fetch Dhan official option 1-min bars for the day (tools/official-option-bars.js,
                                   governed lane, ≤ max calls) so the census can use official bars
   --no-miss-study                 skip the T135 study re-run
```
Steps: (1) optional official fetch; (2) `tools/capture-census.js` for the day — `--bars official` when
`bt-data/official-opt-1min/<day>.json.gz` exists, else sampled; (3) `tools/miss-study.js --since 2026-10-16`
(growing sample; written to `data/hypotheses/miss-study-forward.json`); (4) re-derive missed rows for H1–H3, fill
outcomes (2X hits, H3 fast lane, H4 fallback); (5) evaluate H1–H4 → `eval-latest.json`; (6) on Sundays (or
`--weekly`) write `reports/miss-study-weekly-<ISO week>.md`. The CLI exits with code 1 if any step fails;
other independent steps still run, and each step's status is printed. Successful skips (such as no official
bars or a non-trading day) are not failures. Imported `run()` still returns step results without changing
the host process exit code. No Task Scheduler entry is created by this module.

Census publication now uses the shared price-input guard. Missing, corrupt or partial observed session
inputs are diagnostic previews, not publishable reports. Complete observed minute unions do not prove
every contract, lot size or volume unit is verified. Selective official coverage remains a labelled lower
bound. Existing census files are preserved: publication refuses an occupied destination. If either census
publication step fails, step4 leaves derived outcomes unchanged; independent evaluation may still run.
No scheduler is installed or restarted by these checks.

Alert capture requires a nonempty clean log whose every row has an object envelope, nonblank rule,
exact target day and finite timestamp inside that IST day. Unparsable, invalid or wrong-day rows,
including mixed logs, leave capture, random recall and acceptance unknown (null), with alertInputs
diagnostics. Independent price base rates and price publication guards are unchanged. Valid ops-only
or nonmatching alert logs can still yield MISSED. This validates the alert envelope, not nested contract
identity, collection completeness or delivery. Partial logs do not supply alert-derived signs or expiry.


## 5. Item 6a — stock EMA cross alerts stay INFO_ONLY

* `config/alerts.json` `rules.emaCross.on` = **false** (verified 2026-10-13; the alerts engine does not deliver EMA
  cross alerts).
* `ema-cross.js` `/api/orb-scanner/ema-cross`: every `stockAlerts[]` and `early[]` (fast stock alert) row now carries
  `info: 'INFO_ONLY'`, plus top-level `stockAlertsInfo: 'INFO_ONLY'`. Label only — no rule, timing or delivery change.

## 6. Limits (read before trusting a number)

* Moves come from the census: official 2X counts are a LOWER bound (contracts whose sampled best was < 1.5X were not
  fetched, T132). Stock bars for H2 / H3 / H4-fallback are sampled minute LTPs unless official stock bars exist.
* H1 depends on the heavyWriting rule staying logged (it is `on`, `infoOnly`); if it is switched off, H1 stays
  COLLECTING and the status says why.
* H2 needs the previous session's F&O bhavcopy before 09:21; if it is not there live, the 15:45 job re-derives
  (prior-day data is not look-ahead).
* H4 depends on NSE's public endpoint shape; a changed shape gives `parse_failed` (never "no imbalance").
