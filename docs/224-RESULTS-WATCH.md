# 224 — Results watch: October results season, watched and verified

Date: 2026-10-10 (S1 night work order, step 8) · Mode: **paper / research only**. No order code, no broker
write, no token read. · Code: `results-watch.js`, `results-watch.mount.js`, `config/results-watch.json`,
`tools/results-watch.bat`, `tools/results-watch-enable.bat`, `tools/results-watch-install.ps1` ·
Tests: `test/results-watch.test.js` (115 assertions) · Fixture: `test/fixtures/investing-earnings-calendar.HANDMADE.html`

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
