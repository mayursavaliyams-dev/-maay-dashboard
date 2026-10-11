# 237 — Results Watch: size-only rows and reported rows (T27, S2)

Date: 2026-10-11 · Session: S2 (UI) · Status: REVIEW · Research / educational only — no order is placed from this page.

## 1. What changed

`/results-watch.html`, Board view. The single board table is now split into two tabs, decided by the backend's
own `status` field from `GET /api/results-watch/board` (docs/224 §9):

| Tab | Rows | What is shown |
|---|---|---|
| **Upcoming · size only** | every row whose `status` is not `REPORTED` (UPCOMING, NOT_YET, POSTPONED) | Stock, result date (+ reaction session), time slot, status (+ verifyState), **expected move size** = `expectedMoveX`× with `n` = `expectedMoveN`, `expectedMoveBasis` and the window = board `moveHistory.range`, score (size 1–10), **Direction = "± WAIT — direction not measured"** (fixed text), calendar link |
| **Reported** | `status === 'REPORTED'` | Stock + **INFO_ONLY badge on every row**, result date, time slot, **Classification = the backend's `quality` label exactly** (POSITIVE / NEGATIVE / NEUTRAL today; any future label is shown as sent), `qualityBasis`, PAT YoY and revenue YoY as sent, expected move size, calendar / filing / XBRL links |

Kept: the Board / Watch & filings views, the INFO_ONLY strip with the side-measurement status
("Side stays WAIT until … n ≥ 30 — now n 2, NOT_ENOUGH"), and the window note (`window from → to`, with the
weekend/holiday explanation). A note next to the tabs says, for the size tab, "size only … window … direction ± WAIT —
not measured", and for the Reported tab "**Not a trade signal.** Classification is the backend's label from the filed
numbers — INFO_ONLY on every row; this page derives no direction from it."

## 2. Rules (why)

- Direction is **not measured**: TASKS T21 (the quality→direction backfill) is not done; the backend's side
  measurement is n = 2 (needs 30, Wilson lower bound > 50%). So size-only rows never read the backend's `side` /
  `sign`; their direction cell is hard-coded to the WAIT text, even if a row someday carries CALL.
- Reported rows show the classification but the frontend never maps it to a direction (no CALL/PUT/up/down).
  PAT / revenue YoY are printed with their sign but **no colour**, because green/red would read as a direction.
- `null` / missing → "—" (never 0). Every API string is HTML-escaped; only `https://` links become anchors.

## 3. Files

| File | Change |
|---|---|
| `public/results-watch.html` | Board card: two row-type tabs, two tables (`#sTable`, `#rTable`), both sortable via `UIKit.table` (`sort:'dom'`, keys `results-size` / `results-reported`, own toolbars, row → daily chart); `?rt=rep` deep-links the Reported tab; `?fixture=1` mode; phone trims so the page stays one screen |
| `public/js/results-watch-view.js` (new) | pure row renderer (`window.RWView`, also `require`-able): `split`, `sizeRowHtml`, `reportedRowHtml`, `windowText`, `pctText`, `infoBadge`, `fixtureBadge`, `esc`, `dash` |
| `public/js/fixtures/results-watch.json` (new) | copy of S1's `test/fixtures/results-watch-board.sample.json` (exact live shape; 7 size-only + 2 reported rows) |
| `test/ui-results-watch.test.js` (new) | 42 assertions |
| backups | `backups/t27-results_2026-10-11/` (results-watch.html, TASKS.md, PROGRESS-S2.md) |

## 4. Data source and fixture

Every needed field already exists on the live route (`status`, `expectedMoveX/N/Basis/Why`, `moveHistory.range`,
`quality`, `qualityWhy`, `qualityBasis`, `patYoYPct`, `revYoYPct`, `info`, `source`). So **no MAILBOX API request** was
sent. Live today (2026-10-11 19:45 IST): 21 size-only rows, 0 reported — the quality fetch runs in the EVENTS-EOD job
from Monday. To see the Reported tab before then, open `/results-watch.html?fixture=1` (badged **FIXTURE** in the page
header and on the board heading; the fixture is never loaded without that parameter).

## 5. Verification

- `node test/ui-results-watch.test.js` → 42 passed: no CALL/PUT/BUY/SELL/up/down in size-only markup (incl. a row whose
  data wrongly says CALL), WAIT text once per size row, INFO_ONLY on every reported row, exact labels, null → "—",
  escaping (tags, attribute break-out, javascript:/http: links), FIXTURE badge and page wiring.
- Also passing: ui-qa 148, ui-shell 89, ui-chart-table 41, ui-links 70, ui-news-diagram 61, ui-rumour-radar 78,
  results-watch (S1 backend) 190, perf-budget 47.
- Headless Edge, 8 runs (1366×768 and 390×844 × live / fixture × size / reported tab): 0 console errors, 0 px page scroll
  (vertical and horizontal, measured by attempting to scroll). Size rows WAIT 21/21 (live) and 7/7 (fixture); reported
  INFO_ONLY 2/2. Screenshots: `reports/ui/2026-10-11/t27-{live,fixture}-{size,rep}-{1366,390}.png`, results
  `reports/ui/2026-10-11/t27-results-watch-headless.json`.

## 6. Open points

- When T21 measures a side (EDGE verdict), decide with the owner whether the Reported tab should show the backend's
  `side` (INFO_ONLY). Size-only rows stay WAIT by the backend's own rule (upcoming rows never get a side).
- Not committed (owner commits).
