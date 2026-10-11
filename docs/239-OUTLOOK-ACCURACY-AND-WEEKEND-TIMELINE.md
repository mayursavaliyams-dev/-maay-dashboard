# 239 — Outlook page: accuracy vs baseline + weekend timeline (T29)

Date: 2026-10-11 · Session: S2 (UI) · Status: REVIEW (not committed) · Research / educational only — INFO ONLY.

Builds on docs/227 (Next Session Outlook backend) and docs/234 (the first outlook page). Everything docs/234
set up stays: the NO EDGE box with the measured numbers, the muted dashed CANDIDATE box, sectors labelled
UNMEASURED exposure, the INFO ONLY disclaimer, and no trade-side word or button anywhere.

## What was added

Two cards on `/outlook.html`, in the third column group, between "Forward accuracy" and "History".
The logic lives in a new pure module `public/js/outlook-view.js` (`window.OLView`; also `require`-able in node),
so it is unit-tested without a browser.

### 1. Accuracy vs baseline (inline SVG, no chart library)

| Element | Source (backend field, read as sent) |
|---|---|
| Points (hit rate, 0–100 %) | `GET /api/outlook/accuracy` → `series[]` if present; otherwise one "to date" point from `overallOnePerSession` (n, hits, hitRate, ci95) |
| n under each point | the point's `n` |
| Whisker / band | the point's `ci95` (Wilson 95 %, computed by the backend) |
| Baselines (dashed, full width) | `GET /api/outlook/model` → `editions[<edition of the latest outlook>].test.baselineSpxSign.hitRate` and `.baselineAlwaysUp.hitRate` (test years) |
| Short dashes per point | `series[i].baseline.spxSign.hitRate` (forward S&P-sign on the same sessions) — only when the backend sends it |

Rules (binding, tested):

- A point with `n < 30`, or with no `n`, is drawn **hollow** and labelled **"n<30"** instead of its n.
- No trend line and no confidence band is ever drawn through a hollow point. The line and the band are drawn
  only over consecutive runs of two or more `n ≥ 30` points; a hollow point in the middle splits the line.
- The page computes no rate, no CI and no baseline. With n 0 (today) the chart shows the two baselines and the
  note "n 0 — no graded outlook yet".

Live today: the backend's forward record is n 0 (two outlooks published, both waiting for Monday 2026-10-12),
so the live chart is the two baselines (evening edition: S&P-sign 69.9 %, always-up 63.1 %) and the n 0 note.

### 2. Weekend cycles — Sat → Sun → Mon outcome

One row per target session that follows a weekend (target on a Monday, or any target that has an outlook
published on a Saturday or Sunday), newest first, at most 6, from `GET /api/outlook/history?days=` rows:

| Step | Which published outlook |
|---|---|
| Sat | the last one published (IST) on a Saturday before the target |
| Sun | the last one published on a Sunday before the target (the 20:00 evening run) |
| Mon | the last one published on the target day before 09:15 IST (06:30 early / 08:45 morning editions) |
| Mon outcome | the backend's `actual` on those rows |

- A step whose lean differs from the previous present step is highlighted amber with "CHANGED from X".
- Outcome states: **pending** while `actual` is null or `actual.close` is null (the open may already be known —
  then the gap is shown next to "pending"); **no session** when `actual.noSession`; otherwise gap %, close %, and
  the hit of the final step's row exactly as the backend graded it (`actual.hit`; null → "—").
- Every null field renders "—". An absent step renders "—" with a tooltip saying why.
- Honest limit: the backend's Saturday 10:00 job re-measures and **publishes nothing**, so live the Sat step is
  always "—" today. The page does not invent one.

## Fixture and the API request

History and outcome fields are complete in the live API (`actual` with gapPct, gapDir, close, closeChgPct, hit,
noSession). The only missing field is a **per-week series** for the accuracy chart. A request was appended to
MAILBOX.md (2026-10-11 20:13, S2 → S1, "T29 API request"):

```
GET /api/outlook/accuracy → add series[] = [{ week:'YYYY-Www', from, to, weekN, weekHits,
  n, hits, hitRate, ci95:[lo,hi], cumulative:true,
  baseline:{ spxSign:{n,hits,hitRate}, alwaysUp:{n,hits,hitRate} } }]
cumulative to the end of each ISO week, ONE outlook per target session, Wilson CI,
baselines graded on the same sessions.
```

Cumulative, because a single week holds at most 5 sessions, so per-week points would be n<30 forever.

`public/js/fixtures/outlook-history.json` holds that shape (`accuracy.series`, 9 weeks, cumulative n 4 → 43:
six hollow points, three solid with a band and a trend line) and four weekend cycles in the live `/history`
shape (one CHANGED step, one pending, one flat gap → hit "—"). The fixture is used **only** with
`/outlook.html?fixture=1`; it replaces `/accuracy` and `/history` only (everything else stays live), and a
FIXTURE badge appears in the page header and on both new cards. The fixture includes one Saturday row purely
to exercise that step; the live backend never publishes on Saturday.

## Files

- `public/outlook.html` — CSS for the chart and timeline, two cards (`#cTrend`, `#cCycle`), script tag for
  outlook-view.js, `renderTrend` / `renderCycles` / `fixBadges`, `?fixture=1` path; the days selector re-renders
  the timeline too.
- `public/js/outlook-view.js` (new) — `pointsOf`, `baselinesOf`, `accuracySvg`, `cycles`, `timelineHtml`, `esc`,
  `fixtureBadge`.
- `public/js/fixtures/outlook-history.json` (new) — FIXTURE.
- `test/ui-outlook.test.js` (new) — 42 assertions: n<30 hollow + "n<30", no trend/band through hollow points,
  baselines drawn with the backend numbers, timeline states (pending / outcome / no session / "—"), CHANGED,
  escaping of every API string, FIXTURE badge and page wiring, no CALL / PUT / BUY / SELL, docs/234 honesty kept.
- Backups: `backups/t29-outlook_2026-10-11/` (outlook.html, MAILBOX.md, TASKS.md, PROGRESS-S2.md).

## Verification (2026-10-11 20:12 IST)

- `node test/ui-outlook.test.js` 42 passed; ui-qa 148, ui-shell 89, ui-chart-table 41, ui-links 70,
  ui-tokens 13, ui-news-diagram 61, ui-rumour-radar 78, ui-results-watch 42, ui-reels 75; S1's
  `test/outlook.test.js` 69; perf-budget 47 — all pass.
- Headless Edge against the running server, live and `?fixture=1`, at 1366×768 and 390×844: 0 console errors,
  0 px page scroll (measured by attempting to scroll), 0 px horizontal overflow, FIXTURE badge ×3 in fixture
  mode. Screenshots: `reports/ui/2026-10-11/t29-{live,fixture}-{1366,390}.png` and `…-panels.png`
  (the fit region scrolled to the new cards); raw results `t29-outlook-headless.json`.

## Not done / next

- When S1 adds `series[]`, the live chart switches automatically (no page change needed).
- Not committed (owner commits).

## T51 (2026-10-11 23:00 IST) — accuracy chart from the live series[] (T35)

**What changed.** S1's T35 added `series[]` to `GET /api/outlook/accuracy` (docs/227 §12): one point per ISO week,
cumulative `n / hits / hitRate / ci95`, that week's `weekN / weekHits`, and per point
`baseline.spxSign` / `baseline.alwaysUp` graded on exactly the same sessions (same n).

- `public/js/outlook-view.js`
  - `pointsOf` keeps one point per series entry (label = ISO week, x label `W41`), adds `weekHits`. When
    `series` is present but `[]`, there are **zero points** — no "to date" point is invented from
    `overallOnePerSession`. Only a backend with no `series` field at all falls back to the single point.
  - New `seriesBaselines(points)`: both baselines read from the series points. Drawn as a short tick at every
    week (that week's own value), joined by a dashed line **only over runs of n ≥ 30 weeks** (the same runs as the
    trend line and CI band), labelled at the right with the last week's value. With series points, the
    `/api/outlook/model` test-year baselines are **not** drawn (one source per chart).
  - Series empty → text "nothing graded yet" and the `/model` test-year baselines drawn as flat reference lines
    (`data-src="model"`), so the chart still shows what the forward record will be compared against.
  - n < 30 rule unchanged: hollow point + "n<30" label; no trend line, band or baseline line through it.
  - Tooltip per week: from–to dates, cumulative hits of n, CI, this week's hits of weekN, both baselines.
- `public/outlook.html`: subtitle "cumulative per ISO week · N weeks · baselines on the same sessions" or
  "nothing graded yet · baselines: <edition> edition, test years"; legend says "(same sessions)" or
  "(test years)"; empty-series note shows records / pending from the API; CSS for `bline` / `btick`;
  script `?v=2026101151`. Fixture still only behind `?fixture=1` with the FIXTURE badge (header + both cards).
- `test/ui-outlook.test.js` 42 → 57: one point per ISO week in order, week x labels, baselines = series values
  (per-week ticks, last-week labels, no model lines), baseline lines skip hollow weeks, all-small series = ticks
  only, `series []` → "nothing graded yet" + model baselines, `series []` beats `overallOnePerSession`, page wiring.

**Live series today (23:00 IST).** `series: []` — 2 records, both pending (target 2026-10-12, evening edition,
lean UP, score +0.233), `overallOnePerSession.n = 0`. So the live chart shows "nothing graded yet" with the
backtest baselines S&P-sign 69.9% / always-up 63.1% (evening, test years). First graded week expected after
Monday 2026-10-12's open is graded.

**Verification.** All `test/ui-*.test.js` pass (autochart 42, chart-table 41, links 70, news-diagram 61, outlook 57,
qa 148, reels 89, results-watch 42, rumour-radar 78, shell 104, tokens 13); perf-budget 47. Headless Edge,
live and `?fixture=1`, 1366×768 and 390×844: 0 console errors, 0 px page scroll (by attempting to scroll),
0 px horizontal; fixture: 9 weeks, 6 hollow / 3 solid, 1 trend, 1 band, 2 baseline lines, FIXTURE ×3.
Screenshots `reports/ui/2026-10-11/t51-{live,fixture}-{1366,390}{,-panel}.png`; raw `t51-outlook-headless.json`.
Backups `backups/t51-outlook_2026-10-11/`. Not committed.
