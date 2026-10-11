# 224 — Results watch: October results season, watched and verified

Date: 2026-10-10 (S1 night work order, step 8) · Mode: **paper / research only**. No order code, no broker
write, no token read. · Code: `results-watch.js`, `results-watch.mount.js`, `config/results-watch.json`,
`tools/results-watch.bat`, `tools/results-watch-enable.bat`, `tools/results-watch-install.ps1` ·
Tests: `test/results-watch.test.js` (190 assertions since §9) · Fixture: `test/fixtures/investing-earnings-calendar.HANDMADE.html`

## 1. What the owner asked, and what was built

> "October results watch: RESULTS-WATCH / EVENTS-PREOPEN / EVENTS-EOD jobs created (disabled until Monday
> 08:00), investing.com extraction dry run on saved pages only, NSE/BSE verification code + tests."

| Job | When (IST, Mon–Fri) | What it does | Output |
|---|---|---|---|
| RESULTS-WATCH | 08:40 | F&O stocks with a **results** board meeting in the next 5 sessions. Calendar = `bt-data/board-meetings.json` (12 years from NSE, frozen at its last build on 2026-10-08) plus a live refresh of the same NSE endpoint (today−3 … today+21). Each row carries the docs/193 lifts. | `data/results-watch/<day>-watch.json`, `calendar-live.json` |
| EVENTS-PREOPEN | 08:45 | Today's results meetings; today's **reaction** names (meetings held after the last close or on the weekend); other F&O board meetings; ex-dates; the F&O ban list; the expiry digest. | `<day>-preopen.json` + `<day>-preopen.gu.txt` (Gujarati) |
| EVENTS-EOD | 15:50, 18:30, 21:30 | Every F&O results meeting of the last 7 days is checked against the exchange filings: FILED / OUTCOME_FILED / POSTPONED / NOT_YET / MISSING / UNVERIFIABLE. For each filing it sets up a next-session reaction record and fills it when that session's prices exist. | `<day>-eod.json`, `<day>-eod-<HHMM>.gu.txt`, `reactions.json` |

Every job skips NSE holidays and weekends (`config/market-holidays.json` via `market-calendar.js`) and writes
nothing on a skipped day. A missed day is caught up by the next EOD run, which looks back 7 days.

## 2. The numbers it carries, and what they do NOT mean

From docs/193 §6 (S4, 2014-09 → 2026-10, NSE board meetings × F&O bhavcopy). Event E1 = an idiosyncratic move
`|r − mkt| ≥ 5%` close to close, where mkt = the median return of all F&O stocks that day (docs/191).

| Definition | Lift vs an ordinary day | Notes |
|---|---|---|
| Meeting day, when the meeting falls on a session | **2.91×** (IV-adjusted 1.66×; 2.15–4.17 by year) | pre-registered primary; PASS |
| First session after the meeting | **11.49×** (8.1–14.1 by year) | results mostly come after hours, so this is the day that reacts |

**Context, not a signal.** These numbers tell you WHEN a big move is more likely. They do not tell you how big
or which way. Buying the ATM straddle the evening before the reaction day loses −2.75% gross (median −9.3%).
On the meeting day itself it is +1.4% to +1.9% gross but −2.1% to −2.6% after a 4% round trip. Implied
volatility already prices the event. The honest use is risk: what not to sell into, and which names to watch.
These numbers live in `config/results-watch.json` → `measured`. The code refuses to run without that block,
so no number is ever guessed.

## 3. Verification states (EVENTS-EOD)

Sources: the bot's own NSE filings log (`data/nse-filings/<day>.jsonl`, which `nse-sources.js` writes once a
minute from 08:00 to 23:00), and, at 18:30 and 21:30 only, BSE per-scrip announcements for whatever NSE did not
settle (at most 10 per run, 3.5 s apart, through `bse-announcements.js`).

| State | Rule |
|---|---|
| FILED | An NSE or BSE filing of results for the symbol, on the meeting day or the day after. NSE: "Outcome of Board Meeting" whose summary names financial results, or "Integrated Filing- Financial". BSE: category "Result", or "Board Meeting / Outcome of Board Meeting" whose title names results. |
| OUTCOME_FILED | An outcome was filed but its one-line summary does not name results. The meeting was held; open the PDF. Not counted as FILED. |
| POSTPONED | The calendar marks the date cancelled or moved, or a change notice for this symbol names this meeting (parsed with `bt-board-meetings-history.js` `isChangeText` + `linkOfNotice`, the same parser that built the 12-year file). `movedTo` is set when the new date can be read. A notice naming a different date is a different meeting. A notice older than this meeting's intimation is ignored. |
| NOT_YET | Nothing yet, and the window (end of the meeting day + 9 h, i.e. 09:00 the next day) is still open. |
| MISSING | The window has closed, the filings log for those days exists, and no results filing is in it (nor in BSE, if BSE was asked). |
| UNVERIFIABLE | The window has closed but there is no filings log for those days (the bot was off) and BSE was not asked or failed. Unknown is not missing. |

Known limit: NSE's announcements API returns only the latest ~20 rows, so the minute logger can miss a burst
(`nse-sources.js` counts `possibleGaps`). MISSING therefore means "not seen". The evening BSE pass exists to
catch exactly those cases.

**Reaction tracking.** The reaction session is the filing day if the filing landed before 15:30 on a trading
day; otherwise it is the next session. TCS filed at 15:40 on 08-Oct, so its reaction session was 09-Oct. A
record is `PENDING` until `bt-data/bhav-equity/eq-<session>.csv.gz` exists. It is then filled with r, mkt
(median), the idiosyncratic % and E1 (≥5%). That file is not produced daily by the bot: `node bt-bhav-equity.js`
after 18:00 adds it. Until then the record says what it is waiting for.

## 4. investing.com — saved pages only

- **No saved investing.com page existed in the repository on 2026-10-10.** The only investing.com data is
  `data/investing-propicks.json`, entered by hand from screenshots and pastes (`propicks-import.js`). Nothing
  fetched it, and nothing here does.
- The parser `parseInvestingEarnings(html)` was built against
  `test/fixtures/investing-earnings-calendar.HANDMADE.html`. This is a **hand-made fixture, not a captured
  page**, in the legacy earnings-calendar table layout (`#earningsCalendarData`, `td.theDay` date rows,
  `td.earnCalCompany` with the ticker, then EPS / forecast, revenue / forecast, market cap, and a time tooltip).
  Its numbers are invented and the fixture says so in its first lines.
- An unrecognised layout returns `ok:false, LAYOUT_NOT_RECOGNISED`, never an empty success. The first real saved
  page must be dry-run before anyone trusts the parser on it.
- Every extracted value starts as `UNVERIFIED`. `confirmEstimates()` upgrades only the date, and only from an
  exchange record:
  - `DATE_CONFIRMED`: an NSE or BSE results filing
  - `DATE_SCHEDULED_BY_NSE`: an NSE board-meeting intimation
  - `DATE_CONFLICT`: NSE says another date or a postponement

  `epsEst` and `revEst` are consensus estimates and are never exchange figures. Every confirmed row says so.
- Dry run on the fixture (2026-10-10, against the real NSE calendar and the real EOD of 09-Oct):
  - TCS 08-Oct: DATE_CONFIRMED (NSE filing 15:40:12)
  - HCLTECH 12-Oct and WIPRO 15-Oct: DATE_SCHEDULED_BY_NSE
  - INFY "15-Oct": DATE_CONFLICT, because NSE has 23-Oct
  - XYZSMALL: UNVERIFIED

  Usage: `node results-watch.js --extract-investing[=FILE|DIR]` (default dir `data/investing-saved/`). It
  prints only; `--write` saves `data/results-watch/investing-estimates.json`.

## 5. Verification smoke (2026-10-10 ~21:30 IST, 4 requests in total, ≥ 3.5 s apart)

`node results-watch.js --smoke --bse-symbol=HCLTECH` made 3 requests in 7.9 s: the NSE cookie page, the
board-meetings API, and one BSE scrip.
- NSE returned 279 meeting rows for 10-Oct … 17-Oct, 232 of them results. All 279 carry NSE's dissemination
  time.
- BSE (HCLTECH) returned 6 rows, none of them results (its meeting is 12-Oct). That is correct.

A 4th request (BSE, TCS) captured the real BSE shapes the classifier now uses:
- `Result | Financial Results | Financial Results For The Quarter …` was classed RESULTS.
- `Board Meeting | Outcome of Board Meeting | Board Meeting Outcome for Financial Results …` was missed by the
  first draft and fixed. The test covers it.

Offline dry runs on the real files:
- RESULTS-WATCH for Mon 12-Oct: 21 F&O results meetings in 5 sessions. They include DMART (Saturday meeting,
  reacts Monday), HCLTECH and RBLBANK (12-Oct), and WIPRO, TECHM, PERSISTENT, HDFCLIFE and NESTLEIND (15-Oct).
- EOD for 09-Oct: TCS FILED (NSE 15:40), ANANDRATHI FILED (NSE 17:49).

Nothing was written under `data/`; all dry runs wrote to the session scratchpad.

## 6. Scheduled tasks (registered 2026-10-10 by `tools/results-watch-install.ps1`)

| Task | State at install | Triggers (StartBoundary) | Action |
|---|---|---|---|
| `Expiry-Friday-5x RESULTS-WATCH` | **Disabled** | Mon–Fri 08:40 from 2026-10-12 | `tools\results-watch.bat watch` |
| `Expiry-Friday-5x EVENTS-PREOPEN` | **Disabled** | Mon–Fri 08:45 from 2026-10-12 | `tools\results-watch.bat preopen` |
| `Expiry-Friday-5x EVENTS-EOD` | **Disabled** | Mon–Fri 15:50, 18:30, 21:30 from 2026-10-12 | `tools\results-watch.bat eod` |
| `Expiry-Friday-5x results-watch-enable` | Ready | once, 2026-10-12 07:55 | `tools\results-watch-enable.bat` (`schtasks /Change /TN … /ENABLE` ×3) |

Three guards make sure nothing runs before Monday 08:00:
1. The jobs are registered disabled.
2. Every trigger starts on Monday, so even an early manual enable fires nothing earlier.
3. The enabler runs once at 07:55. `StartWhenAvailable` covers a PC that is off at 07:55.

The enable mechanism was probed on a throwaway disabled task. The probe went Disabled → Ready, and the task was
then deleted.

The bat files are CRLF and their backslashes were verified. Logs go to `bt-data\logs\results-watch.log`.

- Enable early by hand: `schtasks /Change /TN "Expiry-Friday-5x EVENTS-EOD" /ENABLE`
- Remove everything: `pwsh -File tools\results-watch-install.ps1 -Uninstall`

## 7. Routes (not mounted; server.js untouched)

`results-watch.mount.js` adds read-only GET routes:
- `/api/results-watch`
- `/api/results-watch/day?day=&kind=watch|preopen|eod`
- `/api/results-watch/reactions`
- `/api/results-watch/days`
- `/api/results-watch/board?days=5&from=` (added 2026-10-11, §9; the mount line is already in server.js, so it is live after the next restart)

To mount, S1 adds one line to `server.js` beside the other mounts (for example, next to `_src.mount(app)`):

```js
try { require('./results-watch.mount')(app); } catch (e) { console.log('[results-watch] mount failed: ' + e.message); }
```

## 8. Limits stated plainly

- The 12-year file is frozen on 2026-10-08. Without a successful live refresh (or one cached within 3 days),
  later intimations are missing. The watch output says so in `calendar.live.warning`.
- The F&O universe comes from the latest `bt-data/bhav-stocks` file (2026-10-07, 213 names). The fallback is
  `data/stock-universe.json` f=1.
- Index expiries come from the instrument registry, which does not know holidays. For example, NIFTY's Tuesday
  20-Oct is Dussehra. The digest shows the previous session (19-Oct) and tells the reader to confirm on the
  NSE circular.
- Ban list: `nse-sources.banList()` (nsearchives, a few requests). Ex-dates: catalyst-calendar
  `CorporateActions` (2 requests). A failure is reported as unavailable, never as an empty list.

## 9. Board (`/api/results-watch/board`) — side measurement PRE-REGISTERED (written 2026-10-11 before any run)

Rule fixed before any historical quality number was fetched:
- Point = a past results filing of an F&O stock whose filed numbers give a quality (rule in 9.x below,
  consolidated preferred, standalone labelled) and whose reaction session is in bt-data/bhav-equity.
- Reaction session = the first session strictly after the board-meeting date (the docs/193 S4 11.49x day).
- Direction = sign of the raw close-to-close return r of that session (what a CALL/PUT holder experiences);
  the idiosyncratic sign (r minus the median of all F&O stocks) is reported beside it, not used.
- NEUTRAL points are excluded. Hit = POSITIVE and r > 0, or NEGATIVE and r < 0. r = 0 counts as a miss.
- Pass = n >= 30 non-neutral points AND Wilson 95% lower bound of the hit rate > 50%.
  Pass -> side CALL for POSITIVE / PUT for NEGATIVE, INFO_ONLY, with n and CI. Anything else -> WAIT.
- No threshold of the quality rule is changed after seeing the result.

### 9.1 What was built (2026-10-11, S1)

`GET /api/results-watch/board?days=5&from=YYYY-MM-DD` (in `results-watch.mount.js`; from defaults to today IST,
days 1..15, default 5). Read-only: it fetches nothing and writes nothing. Code: the BOARD section of
`results-watch.js` (`assembleBoard`, `boardFromDisk`). The board code sits in results-watch.js and not in a new file
on purpose: a new required file fails `test/repo-integrity.test.js` until it is committed.

Response: `{ ok, asOf, info:'INFO_ONLY', from, days, window, sessions, count, rows[], sideMeasurement, moveHistory,
rules, definitions, calendar, universe, paperOnly }`. Each row: `sym, resultDate, weekday, reactionSession,
timeSlot, timeSlotSource, status, verifyState, movedTo, expectedMoveX, expectedMoveN, expectedMoveBasis,
expectedMoveStock{x,n}, expectedMoveUniverse{x,n}, expectedMoveWhy, score, sign, side, sideWhy, quality,
qualityWhy, qualityRule, qualityBasis, patYoYPct, revYoYPct, info, source{calendar, filing, numbers}`.
`definitions` explains every column and carries the tooltip texts (`tooltips.upcomingSide` = "Direction not
measured — size only"). Fixture for the page: `test/fixtures/results-watch-board.sample.json` (labelled FIXTURE).

| Column | Rule (fixed in `BOARD_RULES`, frozen, not in config) |
|---|---|
| status | UPCOMING = meeting today or later, nothing filed; REPORTED = an NSE/BSE RESULTS filing was seen (verifyEntry, plus a BSE-found FILED from the EOD files); POSTPONED = moved/cancelled; NOT_YET = the date passed and no results filing was seen (`verifyState` says NOT_YET / MISSING / UNVERIFIABLE / OUTCOME_FILED). A filing logged after `asOf` is ignored. |
| timeSlot | REPORTED: IST time of the first RESULTS filing: before 09:15 PRE; 09:15 to 15:29:59 MKT; 15:30 or later AFTER; a weekend/holiday filing is AFTER. Others: only if the notice states a meeting time (meeting start, not the filing time), else null with "time not announced". The 12-year history file keeps no notice text, so in practice only live-refresh rows can carry one. |
| expectedMoveX | Per past results meeting: \|return of the first session strictly after the meeting\| / median \|daily return\| of the 60 sessions before the meeting (at least 40 valid). The median of those ratios over the stock's meetings whose reaction session is before the row's date. Stock basis when n >= 8; otherwise the universe median of every F&O results reaction before that date, with its n. Raw NSE prevClose; a split/bonus ex-date (price ratio within 3% of a share ratio AND futures OI jumped by the same factor ±15%, or within 1% with no OI) is dropped. Weekday Muhurat sessions are skipped. |
| score | floor(2 × expectedMoveX), clamped to 1..10. Each 0.5× of a normal day is one point; 5× or more is 10. Chosen before looking at the distribution. |
| quality | REPORTED only. From the filed numbers, not the price: NSE XBRL of this quarter vs the same quarter one year earlier, same statement (consolidated preferred, standalone labelled). Loss → NEGATIVE; PAT YoY ≤ −10% → NEGATIVE; PAT YoY ≥ +10% and revenue YoY ≥ 0% → POSITIVE; else NEUTRAL; previous-year PAT ≤ 0 with a profit now → NEUTRAL. PAT = owners' share (consolidated) or profit for the period, and the same tag must exist in both filings. Revenue = RevenueFromOperations (else Income). YoY rounded to 1e-6 before the thresholds, so 900/1000 is exactly −10%. |
| sign / side | '±' / 'WAIT' unless `sideMeasurement.verdict === 'EDGE'` (n ≥ 30 and Wilson lower bound > 50%). Only then does a POSITIVE row get CALL / '+' and a NEGATIVE row PUT / '−' (INFO_ONLY). Upcoming, NOT_YET, POSTPONED and NEUTRAL rows never get a side. |

### 9.2 Data and coverage

- `bt-data/results-move-history.json` (`node results-watch.js --build-move-history`, 2 s):
  - range 2014-09-01 .. 2026-10-07
  - 8,444 reaction events over 343 symbols, 252 of them with ≥ 8
  - universe median 2.08×
  - dropped: 8 corporate-action reactions, 226 thin baselines, 2,588 cancelled meetings; 133 corporate-action days are listed in the file
- Current F&O universe (213 names, as of 12-Oct): 150 have their own basis (n 9..; median n 46); 63 use the
  universe 2.08× (n 8,444). Most of the 63 are recent F&O entrants or feed holes (docs/193: MCX and ABBOTINDIA have
  no rows; NESTLEIND none before 2023-10).
- Score distribution on 12-Oct: 2:20, 3:47, 4:101, 5:31, 6:4, 7:9, 10:1.

### 9.3 Filed numbers: what the exchange serves (probed 2026-10-11, 24 requests of a 30 budget, 3.5 s apart)

| Source | Result |
|---|---|
| `api/corporates-financial-results` with a date window | 0 rows (the windowed form returns nothing), 5 requests |
| `api/corporates-financial-results?period=Quarterly&symbol=` | works, but **ends at the Dec-2024 quarter** (NSE moved to Integrated Filing in 2025). XBRL links back to ~2019. |
| `api/integrated-filing-results?index=equities&type=Integrated%20Filing-%20Financials&symbol=` | works: every quarter from Mar-2025 with XBRL + iXBRL links and broadcast time. TCS Sep-2026 XBRL broadcast at 22:07, while the results PDF was filed at 15:40, so the time slot uses the filings log and not the XBRL time. |
| results XBRL (nsearchives) | Quarter = context `OneD`, half-year = `FourD`. **No prior-year comparative inside**, so YoY needs two files per quarter. Namespaces: `in-bse-fin` (legacy) and `in-capmkt` (integrated). |

Live check (into the S1 scratchpad, not `data/`):
- TCS 08-Oct: **POSITIVE**. PAT YoY +14.98% (₹13,884 cr vs ₹12,075 cr); revenue YoY +11.23%; consolidated.
- ANANDRATHI 09-Oct: **NEGATIVE**. PAT YoY −10.46% (₹89 cr vs ₹99.4 cr); revenue YoY +15.68%; consolidated.

The scheduled EVENTS-EOD job now runs `fillQuality` at 18:30 and 21:30. It is off before 18:00, capped at 20
requests per run (`config/results-watch.json` → `board.qualityFetch`), and writes
`data/results-watch/quality.json`. A settled quality is never fetched again. Before Monday's 18:30 run, the live
route shows these REPORTED rows with quality null and "filed numbers not fetched yet".

Manual run: `node results-watch.js --fetch-quality [--day=] [--max-requests=N] [--out=DIR]`

### 9.4 Side measurement: result

`node results-watch.js --backfill-side --syms=TCS --max-requests=8` cost 8 requests, plus 3 cached from the probes.

- **6 points**: 4 NEUTRAL, 1 POSITIVE (next-session r −2.5%), 1 NEGATIVE (r +0.9%).
- **n = 2 non-neutral, hits 0**, Wilson CI 0–65.8%. Verdict **NOT_ENOUGH**.
- Every row's side is **WAIT**, with `sideWhy` "quality→direction not measured (n=2, needs 30)".

The cost is two XBRL files per point plus listings, so n ≥ 30 needs about 65+ requests. The test cannot be
completed inside a 30-request day. `backfillSide` is resumable: its cache is in
`bt-data/results-side-history.json`, and the board reads `measurement` from that file. Finishing it takes about
three capped runs (`--syms=` a list of F&O names). The rule above stays as written whatever the result.

### 9.5 Tests

`test/results-watch.test.js`, 190 assertions (115 before):
- §10 covers:
  - the fixed score table
  - time-slot boundaries: 09:14:59 PRE, 09:15 MKT, 15:29:59 MKT, 15:30 AFTER, weekend and holiday AFTER, UTC to IST
  - notice time
  - quality rule cases: inclusive boundaries, loss, turnaround, missing PAT or revenue, same-tag rule
  - the XBRL parser in both namespaces (OneD, not FourD)
  - listing pairing (consolidated, then standalone)
  - Wilson and the side gate (20/30 NO_EDGE, 25/30 EDGE, 29/29 NOT_ENOUGH)
  - the corporate-action guard
  - the point-in-time poison test
  - buildMoveHistory on synthetic files
  - assembleBoard statuses and the side gate
  - fixture shape
- §10b covers:
  - the route (400s, defaults, a real-file run)
  - fillQuality with an injected fetch (4 requests, settled once, budget hard stop, 403 → null)
  - the EOD hook: no quality without the network
