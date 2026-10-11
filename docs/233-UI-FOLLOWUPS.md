# 233 — UI follow-ups: virtual Watchlist, alert Sound/Enabled toggles, old pages

Date: 2026-10-11 · Session: S2 (UI) · Builds on docs/230 (design system), 231 (shared chart + tables) and
232 (UI upgrade report). This file is self-contained.

Files changed: `public/opt-watch.html`, `public/js/opt-watch-worker.js` (new), `public/alerts.html`,
`test/ui-qa.test.js`, `OLD-PAGES.md` (new, repo root). Backups are in `backups/ui-followups_2026-10-11/`.
No backend file, API or config was changed, and the bot was not restarted.

---

## 1. Watchlist (`/opt-watch.html`): a virtual list, with search and sort in a Web Worker

### Problem (measured)

The page is about 2,982 rows × 18 columns, and the reply is 1.1 MB of JSON. Every tick (3 s in a live market)
rebuilt every row with `innerHTML`, so the table held **72,094 DOM nodes**. Sorting blocked the main thread for
about **400 ms**. Long tasks after load added up to **1.3 s**. At 1440×900 the page itself also scrolled 85 px
(it did not use `/js/fit.js`).

### Why not `public/js/ui-table.js` virtualisation

The shared helper virtualises rows that **the page has already rendered**: it pools the `<tr>`s and swaps them
in and out. The Watchlist would still have built all 2,982 rows × 18 cells on every tick, and that build is the
cost. So the page got its own small virtual list, which builds only the rows on screen.

### What it does now

- **Virtual list.** Only the rows in view, plus 12 above and 12 below, are in the DOM, between two spacer rows
  sized `start × rowHeight` and `(n − end) × rowHeight`. The row height is measured from the first drawn row,
  not assumed. Column widths only ever grow, so columns do not jitter while you scroll. `aria-rowcount` and
  `aria-rowindex` keep the real size visible to assistive technology.
- **Worker** (`/js/opt-watch-worker.js`). The worker fetches `/api/opt-watch?list=…` (same API, same query),
  parses it, filters it and sorts it. The page gets back the rows plus an order as an `Int32Array`, which is
  transferred, not copied. A new search, side or sort sends only `{q, side, sort, dir}`, and only a new order
  comes back. The rules are the old `draw()` rules, unchanged: every word must match the name; CE/PE keeps
  that type plus STOCK rows; nulls sort last in both directions. Rows with equal values keep the API order.
- **Fallback.** Without Worker support, or if the worker errors, the same file loaded as a `<script>`
  exposes `window.OptWatchCore.filterSort`. The page then fetches and sorts inline with identical rules.
- **Live updates.** On a tick, rows whose LTP changed are noted. If the same rows are still on screen, their
  cells are **patched in place**: only the cells whose text changed are rewritten, and the LTP cell's
  `flu`/`fld` flash is restarted on the real element. If the visible set changed (for example, sorted by LTP),
  the window is rebuilt and the changed rows carry the flash class. Rows off screen get only their data
  updated. When you scroll to them they show the newest price, without a stale flash.
- **Fit.** The table region is `data-fit` (one region per page, as `test/ui-shell` requires). `fit.js` sets
  `overflow-x:hidden` inline, so `.tw[data-fit]{overflow:auto !important}` keeps the 18 columns scrollable
  sideways. On a phone (≤600 px), search, side and Refresh share one line, so the page does not scroll there
  either.
- Unchanged: element IDs (`q side ref note tabs hd tb foot kpi roll`), `/api/opt-watch` and `/api/expiry-roll`,
  the sort arrows and their localStorage keys, tab behaviour, links to chart-any, and the "View only — no
  orders" text. The footer now also says how many rows are drawn ("22 drawn on screen (virtual list)").

### Numbers (headless Edge 1440×900, localhost, median of 5 runs each, same conditions; market closed, so saved prices)

| Measure | Before | After |
|---|---|---|
| First contentful paint | 64 ms | 64 ms |
| **Rows painted** (data fetched, parsed, drawn) | 623 ms | **298 ms** |
| **DOM nodes** (whole page) | 72,094 | **1,203** |
| `<tr>` in the table | 2,982 | 30 (28 rows + 2 spacers) |
| Long tasks after load (sum) | 1,155 ms | 199 ms |
| Sort click → repainted | 376 ms | 18 ms |
| Search → repainted | 35 ms | 12 ms |
| Page scroll at 1440 / 390 (attempted) | 85 px / not measured | 0 / 0 |

Method: `puppeteer-core` + Edge. A fresh browser context per run. "Rows painted" is the first
`requestAnimationFrame` after `#tb` holds data rows. Scroll was measured by attempting `scrollTo(0, 1e5)`
(repo rule). Search and sort were timed from the event until the first drawn row matched, plus one frame.

---

## 2. Alert Center (`/alerts.html`): 🔔 Sound + Enabled per alert type

Location: **Settings → Alert types**. The old "On" column became two columns, **🔔 Sound** and **Enabled**.
The log bar has a new **"show disabled (audit)"** box.

### Contract — implemented by S1 (alerts-engine; docs/202 "Per-type mute")

The first version went live at S1's 11:53 restart (commit 5811acc1). The owner then changed the semantics
(below), and that version goes live at S1's restart after 12:36. The page is built for the **new** contract.

```
GET  /api/alerts-engine/mute
  → { ok: true,
      types: [ { type, name, priority, sound: bool, enabled: bool, lockedEnabled: bool, lockReason: string|null } ],
      updatedAt }
  type = the alert rule id (the same `rule` field feed rows carry); 34 types today

POST /api/alerts-engine/mute      body { type, sound?: bool, enabled?: bool, confirm?: true }
  → 200, the same object as GET (the whole list, after the change)
  → 400 { ok:false, error:'UNKNOWN_TYPE' | 'BAD_REQUEST', errors:[…] }
  → 400 { ok:false, error:'CONFIRM_REQUIRED' }   enabled:false sent without confirm:true
  → 409 { ok:false, error:'LOCKED', type, lockReason:'P3 always on (owner rule)' }   enabled:false on a P3 type
  gated like POST /api/alerts-engine/settings (loopback, or the control token from another device)

Sound OFF   : the alert is still SHOWN everywhere: feed, stream, toasts, inbox. It just plays no sound.
              Rows carry soundMuted: true. Sound can be turned off on P3 and critical P5 types too.
Enabled OFF : the alert is HIDDEN from feed, stream, inbox and toasts by default. It is still logged and
              measured (summary, outcome, probabilities).
              GET /api/alerts-engine/feed?includeMuted=1 returns those rows, carrying held: 'muted (owner)'.
Locks       : P3 Enabled is locked ON (409 LOCKED). Each P5 type has lockReason
              "critical P5 alerts are always delivered": the type can be disabled, but a single alert flagged
              critical: true is always delivered.
```

### What the page does

- **Feature detection.** Every time Settings loads, the page calls `GET /api/alerts-engine/mute`. A 404 is
  remembered for 60 s.
- **API absent (404):**
  - 🔔 Sound is a disabled checkbox titled "backend mute API not available yet". It shows what the type plays
    (loud / normal / beep / none).
  - There is **no local mute** that pretends to silence the server.
  - Enabled is the rule switch `rules.<id>.on` in config/alerts.json, saved with **Save settings**, as before.
  - Locked are payload priority `P3`, plus a `P5` flagged `critical: true`. A locked type shows a disabled
    checkbox titled "Risk alerts cannot be disabled" and a 🔒.
- **API present:**
  - **Sound** saves at once, with no confirm. It is never locked.
  - **Enabled ON** saves at once.
  - **Enabled OFF:**
    - The page first shows a `confirm()` dialog explaining that the type's alerts will be hidden from the list,
      stream, inbox and toasts but still logged and measured.
    - Then it POSTs `{type, enabled:false, confirm:true}`.
    - Cancel sends nothing and puts the checkbox back.
    - A `400 CONFIRM_REQUIRED` is shown as the toast "Not disabled: <name> (confirmation required)".
    - A `409 LOCKED` is shown as the toast "Locked: <name>" with `lockReason`.
  - `lockedEnabled` disables Enabled, with `lockReason` as the tooltip.
  - A type that is not locked but has a `lockReason` (P5) shows that text under the toggle.
  - The old rule switch stays below as a small "evaluated" checkbox, saved with Save settings. It is locked
    for locked types.
- **Log:**
  - Rows with `held: 'muted (owner)'` are left out of the normal list. This also holds while an older backend
    still sends them.
  - "show disabled (audit)" reloads the feed with `&includeMuted=1`, and those rows appear greyed with the
    label in the Delivered column.
  - A `soundMuted` row shows 🔕 in Delivered, and its toast title starts with 🔕. The page never plays its
    sound, even when the page sound is on.
- **Log bar button** (when a type is chosen in the filter):
  - With the API, it is "Disable this type" or "Enable this type", and disabling goes through the same
    confirm.
  - Without the API, it keeps the old behaviour (muteLottery for 25X LOTTERY, otherwise the rule off).
  - It is disabled for locked types.

### Verified

- **Live API, first contract** (S1 11:53 build), headless Edge:
  - Sound OFF on `cand2x` → POST `{type:'cand2x', sound:false}` → 200, and GET showed `sound:false`.
  - Sound ON again → 200, and GET showed `sound:true`.
  - Forcing a click on locked `posPremium` Enabled → POST `{enabled:false}` → **409**, with the toast
    "Locked: … P3 always on (owner rule)".
  - **Final GET `types` was identical to the initial snapshot.** Only `updatedAt` moved. No other POST was
    allowed out: every non-mute POST was blocked by request interception.
- **New contract, mocked by request interception** (nothing reached the bot):
  - The normal log hid the `muted (owner)` row.
  - The audit box loaded `…&includeMuted=1` and showed it greyed.
  - The 🔕 row was shown in both views.
  - Dismissing the confirm sent nothing and the checkbox went back to checked.
  - Accepting sent `{enabled:false, confirm:true}`.
  - A mocked 400 CONFIRM_REQUIRED was toasted.
  - Sound OFF on P3 `posPremium` was sent with no confirm and saved.
- Re-verify against the live new contract after S1's restart after 12:36: not done yet at the time of writing
  unless §6 says otherwise.

## 3. `reports/ui/` is git-ignored

`git check-ignore -v reports/ui/` → `.gitignore:250:reports/ui/`. That also covers
`reports/ui/2026-10-11/followups/*.png`. Nothing to change.

## 4. Old pages

See `OLD-PAGES.md` at the repo root. It covers the nine rail "Old" pages: what each does, what replaces it,
inbound links, honesty problems and a recommendation. Nothing was deleted or moved.

## 5. Tests and screenshots

- `test/ui-qa.test.js` has 20 new assertions (ui-qa 64 → 84):
  - the worker parses, the page uses it, and there is an inline fallback
  - `filterSort` behaviour on a fixture: words, side, nulls last both ways
  - fit region, spacer rows, in-place flash patch, same IDs and APIs
  - mute feature-detection, no local fake mute, 409 lockReason toast
  - confirm + `confirm:true` on disable, no confirm on enable or Sound, CONFIRM_REQUIRED toast
  - audit box → `includeMuted=1`, disabled rows hidden by default, 🔕 on rows and toasts
  - lock logic run in a VM: P3 locked; P5 locked only when critical; lockReason as tooltip; P5 note
- Browser checks on top of the static tests (headless Edge, scripts kept out of the repo):
  - virtual list: scrolling to the top, middle and bottom draws the right rows (last index 2981)
  - a simulated tick patches row 0's LTP cell **in place**: same `<tr>` and `<td>` elements, class
    `up flu`
  - an off-screen row changed in the same tick shows its new price when scrolled into view, with no flash
- Screenshots of opt-watch and alerts at 1440 and 390, dark and light:
  `reports/ui/2026-10-11/followups/*-after.png` plus `after-summary.json`.
  - Scroll is v=0 h=0 in all 8 shots.
  - alerts has 0 console errors now that the route is live.
  - opt-watch logs one favicon.ico 404, as it did before.
- `npm test`: 266/269. The 3 failures are estate-boundary, perf-budget (both known) and option-config.
  option-config fails because `config/option-system.json` `universe.stock_strikes_each_side` is 5 → 7 in the
  working tree. That change was not made by S2, and the test has nothing to do with these files.

## 6. Live re-verification of the new mute contract

Pending S1's restart after 12:36. Do it the same way as the first contract: toggle once, check GET, restore,
and confirm the final GET `types` match the snapshot.

## T30 Auto Chart Pack toggles

Date 2026-10-11 (S2, task T30). Educational only: the drawings are not signals, never a CALL / PUT, never an order.

### What was built
A toggle bar inside the shared chart drawer (`public/js/ui-chart.js`, opened by `UIKit.openChart`). Every page
that opens the drawer gets it: home, alerts, writing-board, stock-hl, move-watch, the IV/OI/EMA scanner.

| Switch | Where the data comes from | Grade |
|---|---|---|
| EMA ribbon 9 / 21 / 50 / 200 | Computed in the browser from the chart's own closed bars: EMA(n) = c*k + prev*(1-k), k = 2/(n+1), seeded with the SMA of the first n closes. A period with fewer bars than n is not drawn, and the info line says so. | Verified: equal to the scanner's `ema-scanner/indicators.js ema()` within 1e-9 on 260 bars |
| Trendlines | `GET /api/autochart?layers=trendlines` (S1, docs/223). These are the same layer ids as the old "Auto: trendlines" chip, so the chip and the switch stay in step. | Verified live (NIFTY 5m: 19 lines) |
| Fib | `GET /api/autochart?layers=fib`: the ACTIVE fib of the last final swing leg | Verified live |
| Zones (supply / demand) | **No S1 API and no exact rule in any spec.** The switch is visible but DISABLED and shows "waiting for S1 API". It only draws from the fixture. | Unknown, until S1 adds it |

- New file `public/js/autochart-pack.js` holds the pure logic (`ema`, `ribbon`, `confirmedSwings`, `notAfter`,
  `checkFixture`, `availability`, `zoneLines`, `load`, `save`, `barHtml`, `legendHtml`).
- Each switch is a labelled `role="switch"` checkbox. The state is kept in localStorage key `ag.autochartPack.v1`.
  Every storage read and write is wrapped in try/catch and counted with `agCatch`; a blocked storage means the
  switches still work but are not remembered.
- If a deep link carries an explicit `layers=` list, that list decides trendlines and fib. The remembered state
  decides the ribbon and zones.
- A legend for whatever is switched on, plus the note "Drawings are not signals — INFO ONLY, never a CALL / PUT,
  never an order."
- On a phone (≤ 600 px) the switches scroll sideways inside their own row, and the legend and note each get a line
  of their own. The page itself never scrolls.

### No look-ahead (the no-repaint rule)
- `confirmedSwings(bars, 5, 5, upto)` uses the rule from config/autochart.json: high[c] strictly above each of the
  5 bars before it and ≥ each of the 5 bars after it. A swing at bar c is returned only after bar c+5 has closed.
  A prefix replay shows that adding bars never changes or removes a swing already returned.
- `notAfter()`: a trendline, fib or zone whose `confirmedAt` is later than the close of the last bar on screen is
  not drawn. In As-of mode this also drops drawings made after the focus candle.
- Every fixture anchor must be a confirmed swing of the fixture bars, confirmed no later than the drawing's
  `confirmedAt`. Anything else is dropped and reported in the info line.

### Fixture
`public/js/fixtures/autochart-pack.json` holds 150 synthetic 5-minute bars plus 2 trendlines, 1 fib and 2 zones,
every one anchored on a confirmed swing. It is used only when the host page has `?fixture=1`. The drawer then
shows a FIXTURE badge, the source line says "synthetic bars — not <SYMBOL>", and the live overlays are switched off.
The zone rule in the fixture is for the fixture only: the base candle of a confirmed swing (demand = low to body
bottom, supply = body top to high). It is not a live rule.

### Request to S1
MAILBOX.md 2026-10-11 21:15 asks for `layers.zones[]` on `GET /api/autochart`, with these fields: id, kind
DEMAND/SUPPLY, top, bottom, base{t,end,pivotId}, createdAt, confirmedAt, status, events, and the rule in
config/autochart.json. It also asks, optionally, for EMA 200 in `layers.ema.periods`.

### Tests
- `test/ui-autochart.test.js` has 42 checks: EMA against hand values and the scanner's ema, the 200-bar
  warm-up, causality, swing confirmation lag, ties, prefix replay, notAfter, fixture tamper checks, persistence
  (including blocked storage), the disabled state without the API, the fixture badge, the source wiring and
  the MAILBOX line.
- These suites also pass: every test/ui-*.test.js, test/no-repaint.test.js and test/perf-budget.test.js.
- Headless Edge test on home, alerts and writing-board, at 1366 and 390 px, live and with `?fixture=1`. Each run
  opened the drawer and switched every enabled switch. Result: 0 console errors from this work. The only error
  was a favicon.ico 404 on the first page load of a fresh profile. Zones were disabled in every live run and drew
  2 zones in every fixture run. The state survived a page reload. The drawer showed no sideways overflow.
  Screenshots are in `reports/ui/2026-10-11/t30-*.png` and the raw results in `t30-headless.json`.
- Found before this work and not caused by it (for T31): at 390 px, alerts.html scrolls 104 px and
  writing-board.html scrolls 589 px BEFORE the drawer is opened. The drawer code is not even loaded at that point.

### Backups
`backups/t30-autochart_2026-10-11/` holds ui-chart.js, app.css, MAILBOX.md, TASKS.md, PROGRESS-S2.md and this doc.

## T31 Phone pass

Done 2026-10-11 22:36 IST by S2. Not committed.

### What was measured
- **Pages:** all 61 live pages. That is every rail page that is not marked RETIRED (`data-retired`; the retired
  ones are chart, charts4, command, command-pro, health-dashboard and signals4), plus login.html.
- **How:** headless Edge with puppeteer-core, the same way as tools/ui-shots.js. Phone was 390x844 (isMobile,
  hasTouch), desktop was 1366x768. Dark scheme, a fresh profile, a 3.5 s settle, and the tab brought to front
  before measuring.
- **Scroll:** measured by trying it: scrollTo(0, 1e5), then read scrollY. scrollHeight is never trusted.
- **Overflow:** a visible element whose right edge is past the root client width and is not clipped by an
  ancestor. The page width (scrollWidth minus clientWidth) is also recorded.
  - Correction during the work: the first pass compared against innerWidth. In a phone viewport innerWidth grows
    with any content wider than the screen (buylow-research measured innerWidth 501 and innerHeight 1085 on a
    390x844 screen). That hid overflow and made fit.js size boxes taller than the screen. The measurement and
    fit.js now use `documentElement.clientWidth/clientHeight`. The "before" numbers were measured again with the
    corrected rule: the backups were served over the live APIs through request interception.
- **Cut text:** overflow-x hidden or clip, scrollWidth greater than clientWidth, no ellipsis and no title.
  sr-only elements are excluded.
- **Small tap target:** under 32 px in either direction. Counted: buttons, inputs, selects, textareas,
  summaries, `[role=button|tab]`, `[onclick]` and any link that is not inline. Inline links in running text are
  exempt. A checkbox counts as passing when its label is at least 32 px.

### Result (reports/ui/2026-10-11/t31-phone.json)
| 390x844 | before | after |
|---|---|---|
| pages that scroll | 41 (72,498 px in all) | 1 (dashboard, 1,711 px; owner decision, below) |
| pages wider than the screen | 5 (26 elements) | 0 |
| pages with cut text | 13 (16 elements) | 0 |
| pages with taps under 32 px | 60 (3,312) | 4 (719, almost all heat-map cells and diagram nodes) |
| pages with console errors | 4 | 3 (API 404/500 from the backend, unchanged by this work) |

- **1366x768:** no layout regression. Overflow 0, then 0. Cut text 5 pages, then 5. Small taps 3,016, then 3,008.
- **Scroll at 1366:** desktop pages that already scrolled are unchanged, because data-fit-phone does nothing on a
  desktop. master-task, news-panel and news-speed scroll 17-30 px more. That is live data growing between the
  two runs, not this change.
- **capture.html at 1366:** reads 0 → 51. Its "before" run caught the server mid-restart (2 errors). The first
  pass, made before any edit, also measured 51.
- **Reels stage at 1366x768:** 207x368 → 232x413.
- **Screenshots:** `reports/ui/2026-10-11/t31-<page>-<390|1366>-<before|after>.png` (244 files).

### What changed (phone width only unless stated)
- **public/js/fit.js**
  - New: a phone path gated on `(max-width:600px)`. A desktop takes exactly the old path.
  - New attribute `data-fit-phone`: the box is bounded on a phone and ignored on a desktop. Pages that are long
    documents on a desktop stay that way there.
  - When the region cannot keep its floor because the controls above it are taller than the screen allows,
    the bound moves up to the nearest ancestor that can keep it. The controls then scroll with the data inside
    that box. The page itself (rail, top bar, ticker) never scrolls.
  - The bounded box scrolls sideways (overflow-x auto) instead of clipping. This fixed most of the cut-text
    pages, where the clipping came from fit.js's own `overflow-x:hidden`.
  - A one-time self-correction of at most 160 px for each width.
  - For every page, desktop included: fit.js now also observes `<html>`. Without that, a body padding added later
    (by the ticker) moved a first-child region without re-fitting it: freechart scrolled 32 px.
- **public/js/ticker.js:** the strip is 32 px on a phone so the hide/show toggle is 32x32 (it was 26x30). It is
  30 px on a desktop, as before.
- **public/css/app.css** (new "PHONE PASS (T31)" block): a 32 px minimum for buttons, selects, text inputs,
  summaries, tab/chip/pill/btn links, sortable `th[onclick]`, clickable rows and range inputs. Labels around
  checkboxes are 32 px. A checkbox with no label is 32 px.
- **26 pages gained `data-fit-phone`** (and fit.js where it was missing): ai-report, ami-feed, ami-signals,
  big-multiplier, blast-watch, data-panel, ema-scanner, fno-2x, fno-table, gamma-blast, master-task,
  news-panel, news-speed, notifications, oi-panel, orb-scanner, readiness, two-side and watchlists (on
  `<main>`); chart-any, freechart, payoff and quant (on `.wrap`); heatmap (on `.main-layout`, so the controls stay
  on screen); strategy (on `main.layout`); screener (on `.region`).
  - oi.html had no single content box. Its three `.wrap` sections and the note now sit in one plain
    `<div data-fit-phone>`, which has no style on a desktop.
  - Honest limit: on document-style pages the bounded box is the whole `<main>`. The page headings scroll inside
    it on a phone, as they did before. What is gained is that the shell (rail opener, top bar, ticker, bottom
    nav) stays put and nothing runs sideways.
- **Page-level phone CSS** (each is a `<style>` block marked "T31 phone pass"):
  - help: the tab bar wraps.
  - trade: the spot pills wrap, and the watchlists scroll sideways.
  - oi: the control groups wrap, and the PCR table scrolls sideways.
  - dashboard: the H/L header wraps, the strike sides scroll sideways, the H/L alert box fits above the bottom
    nav, and the Expand button and the strike names are 32 px.
  - ami-signals: the segment control wraps.
  - pattern-signals: the table scrolls sideways.
  - ami-heatmap: the columns scroll sideways, and its buttons are 32 px (it does not load app.css).
  - freechart: buttons are 32 px.
  - stock-hl: the badges and the controls are one sideways row each. They were 584 px tall at 390 px.
  - buylow-research, news-diagram and signal-heatmap: the last small links and toggles are 32 px.
- **reels.html (desktop, as asked):** on wide and short windows (`min-width:901px and max-height:860px`), the
  options and the status line share one row, and the keyboard hint steps aside (it is also in the stage's
  aria-label). The stage takes that height.

### Still left, and why
- **dashboard.html scrolls on a phone (1,711 px).** The owner chose page scroll over panel scroll on
  2026-09-21 ("NO SCROLL INSIDE A PANEL", the last style block). It scrolls at 1366 too. Changing it needs the
  owner.
- **ami-heatmap: 604 heat-map cells under 32 px.** The density is the heat map's purpose. At 32 px a cell the
  grid would no longer show the whole chain.
- **system-map: 89 SVG diagram nodes 21 px tall.** They are part of a scaled diagram, and enlarging them changes
  the diagram.
- **stock-hl: 25 SVG bars.** Same reason.
- **chart-any: the TradingView attribution logo.** It is third-party markup.
- **Console errors on agents, dashboard, strategy and system-map.** These are 404/500 responses from APIs. They
  were also seen in the before run, or appeared during S1's restart. They are backend (S1) items, not layout.
- **Desktop scroll on document pages (27 pages at 1366).** It is out of scope ("do not change desktop
  layouts"). Making them fit on a desktop would mean moving `data-fit-phone` to `data-fit`, page by page, with
  the owner's OK.

### Tests
- **test/ui-shell.test.js** (S2 file) has a new T31 section. It went from 89 to 104 assertions.
  - Every live page has a device-width viewport meta.
  - Every live page marks a fit region and loads fit.js. The exempt list may only shrink: login; ami-heatmap,
    market-data, option-watchlist and signal-heatmap (their own 100dvh shells, measured 0 px); and dashboard
    (owner decision).
  - The fit.js phone contract holds.
  - The app.css phone block has no min-width rule in it.
  - The ticker is 32 px on a phone only.
  - The reels rule is present.
  - The recorded 390 totals may only improve.
- **All suites pass:** every test/ui-*.test.js (autochart 42, chart-table 41, links 70, news-diagram 61,
  outlook 42, qa 148, reels 75, results-watch 42, rumour-radar 78, shell 104, tokens 13) and perf-budget 47. No
  catch was added.

### Backups
`backups/t31-phone_2026-10-11/` holds fit.js, ticker.js, app.css, ui-shell.test.js, every edited page as it was
before this task (including today's uncommitted S2 work), this doc, TASKS.md and PROGRESS-S2.md.

## T52 Feed honesty chips

**Problem (Verified, live 2026-10-11 23:11 IST).** `/api/buzz/status` reported `reddit` as `status: BACKOFF`,
`lastOkAt: null`, `blockedRuns: 17` of `requests: 17`, `error: "HTTP 403 (r/IndianStockMarket)"`. The Rumour Radar
source strip showed it as a plain red "BACKOFF" — which reads as "briefly paused", when the source has never worked once.
`gnews` was `OK` (371 requests, 0 blocked), `portals` `EMPTY`, x / youtube / trends / telegram `N/A`.

**Rule (one place: `public/js/feed-state.js`, `window.FeedState`, also `require`-able in node).**
- `lastOkAt` null AND `blockedRuns > 0` → red **BLOCKED** chip, "never succeeded", plus the last error (escaped).
  This wins over any backend status, even `OK`.
- older `lastOkAt` AND `blockedRuns > 0` AND the backend state is not `OK`/`EMPTY` → **BLOCKED**, "last OK <age> ago" + error.
- everything else keeps the backend's own state (`OK`, `EMPTY`, `N/A`, `STALE`, `WAITING` …). A cumulative failure
  count with a current `OK`/`EMPTY` state stays OK — the state is current, the count is history.
- `blockedRuns` is read from `s.blockedRuns`, or from `s.failed` when absent (news-panel source shape).
- API: `classify(s, now)` → `{state, raw, blocked, never, runs, note, error, cls, tone}`; `chipHtml(s, now, {label, short})`;
  `detail(f)` (plain text for tooltips — callers escape it); CSS injected once (`#fs-css`, tokens only).

**Render sites (all use the helper; the test fails if a page mentions `blockedRuns` / `/api/buzz/status` without it).**
1. `news-diagram.html` Rumour Radar source strip `#srcf` (`/api/buzz/view` `.sources`, same objects as `/api/buzz/status`).
   The tooltip now escapes `na`/`error` too.
2. `news-diagram.html` D5 feed-health collector column (`drawD5`) — the collector object carries no blocked count today,
   so it renders its state unchanged, but through the same chip.
3. `news-panel.html` source cards (`/api/news-panel` `.sources`: `state`, `lastOkAt`, `failed`, `error`). Live result:
   "NSE bulk / block deals" (state FAIL, failed > 0, last OK 12 min ago, `UNREACHABLE: timeout`) now shows BLOCKED "last OK 12 min ago".
Not changed (not per-source feed chips): `system-map.js` component tiles, `option-chains.html` filings line, `home.html` buzz card (counts only).

**news-panel layout.** The page already scrolled 491 px at 1366 before this task (measured on the backup); the cards made
it 543. On ≥ 700 px `main` is now a flex column of `100vh − --uik-top-h − --agtk-h`, the card strip scrolls inside itself
(`max-height: 24vh`) and the feed table takes the rest → 0 px page scroll at 1366 and 390. Added `<link rel="icon" href="data:,">`
(the only console error was the favicon 404).

**Fixture.** `public/js/fixtures/rumour-radar.json` reddit = BACKOFF, `lastOkAt: null`, 16 blocked runs, HTTP 403 → BLOCKED
"never succeeded"; gnews = OK with a `lastOkAt` → stays OK. `?fixture=1&tab=radar` shows it.

**Tests.** `test/ui-feed-state.test.js` (29): never-succeeded rule, last-OK-age variant, healthy unchanged, escaping,
every render site loads `feed-state.js` before its first inline script and calls `FeedState`, fixture case. All `test/ui-*.test.js`
and `perf-budget` pass. Headless Edge 1366 / 390 on news-diagram (diagram, radar live, radar fixture) and news-panel:
0 console errors, 0 page scroll; screenshots `reports/ui/2026-10-11/t52-*.png`.

**Backups.** `backups/t52-feeds_2026-10-11/` (news-diagram.html, news-panel.html, rumour-radar.json fixture, this doc,
TASKS.md, PROGRESS-S2.md).

## T58 Alert mute wording

Done 2026-10-11 23:21 IST by S2. Not committed. Only `public/alerts.html` and tests changed; no backend file touched,
no restart, nothing clicked or POSTed on the live server.

**What the page now says (Settings -> Alert types, spec section 8, docs/202 "Per-type mute").**
- **Sound off** = "Delivered silently — still in the inbox, the list and toasts, marked 🔕 — only the sound stops."
  The Sound cell of a sound-off type shows "🔕 Delivered silently — still in the inbox"; the Sound-on tooltip
  offers "click to deliver silently". Sound is never locked: a P3 or a critical P5 may be delivered silently.
- **Enabled off** = hidden from the list, stream, inbox and toasts, asks first (confirm:true), still logged and
  measured. A disabled type's cell says "hidden — still logged and measured".
- **P3** = the Enabled control is disabled, with "🔒 locked" and the reason from the API ("P3 always on (owner
  rule) · 409"); the tooltip says the server refuses a disable with 409 LOCKED. Without the API (404) P3 is still
  shown locked.
- **Critical P5** = "critical P5 alerts are always delivered" (the API's own lockReason; the type itself can still
  be disabled, a critical alert is delivered anyway).

**Mute log (who / when / what / old -> new / via, newest first).**
- Gap found (Verified): T45 did **not** add a read route for the log. alerts-engine writes every change to
  `data/alerts-engine/mute-changes.jsonl` (`{at, via, type, from, to, confirm, ip, origin}`; older lines `was/now`;
  settings saves `before/after`), but no GET serves it (`/api/alerts-engine/mute/changes` and `/mute/log` both
  404 on the live server; only config-guard reads the file). The file does not exist yet (no mute change so far).
- The page reads `GET /api/alerts-engine/mute/changes?limit=50` only when the Settings tab opens (and after a mute
  change), never on page load. On 404 it says "Mute log not available yet: the backend has no read route … the
  read route is requested from S1" — never an empty table. Other failures are shown in the note and counted with
  `agCatch('alerts.muteLog', …)` (not silent).
- **Request to S1 (hand-over):** add `GET /api/alerts-engine/mute/changes?limit=N` (read only, default 50, max 500)
  → `{ ok:true, order:"newest first", file:"data/alerts-engine/mute-changes.jsonl", changes:[ <jsonl rows as
  written> ] }`, missing file = `changes: []`. The page also accepts `rows` instead of `changes`, sorts by `at`
  itself, and renders all three row shapes. No page change is needed when the route goes live.
- Rendering: who = ip · origin (or a `who` field), what = the changed field(s), old -> new in words ("sound on,
  enabled on → sound on, enabled off"), via + "(confirmed)"; every value escaped, every null "—".

**Tests.** New `test/ui-alert-mute.test.js` (28): wording present, P3 locked (disabled + "locked" + 409), P5
"always delivered", Sound never locked, mute log newest-first + escaping (`<script>` type, `"><img onerror>`
origin) + "—" for nulls + old and settings row shapes + 404 note; and the whole page script run in node with a stub
DOM and a mocked fetch: page load = 4 GETs, 0 POST, no mute-log read; opening Settings = GETs only, reads the log.
`test/ui-qa.test.js`: the P5 check now expects "critical P5 alerts are always delivered" (was "critical alerts
always on"). All 14 `test/ui-*.test.js` and `perf-budget` pass.

**Browser.** Headless Edge, 1366x768 and 390x844 (mobile), non-GET requests aborted by interception (0 were
attempted). Load: scroll 0, horizontal overflow 0, 0 console errors from the page (one `favicon.ico` 404 at 1366,
browser-made, not page code). Settings tab: scroll 0; the only console line is the expected 404 of the missing
mute-log route. Screenshots `reports/ui/2026-10-11/t58-alerts-{log,settings,mutelog}-{1366,390}.png`,
`t58-alerts-p3-locked-1366.png`.

**Backups.** `backups/t58-mute_2026-10-11/` (alerts.html, ui-qa.test.js, this doc, TASKS.md, PROGRESS-S2.md).

## T59 Home restart card

**What.** The Feed health card on `/home.html` now has one more line under the health checks:
`Last restart: <HH:MM IST, D Mon> (<age> ago) · trigger: <startedBy>`, plus a collapsed "Last N boots of total"
list (up to 5 entries: time · trigger · whether the previous run exited cleanly). Hovering the line shows the same
entries and the `startedByBasis` (why the trigger was inferred) as a tooltip.

**Source.** `GET /api/boot-reasons?limit=5` (S1 task T36, `boot-reasons.js`, docs/228 "T36"), read only. Fields used:
`rows[]` newest first → `at`, `startedBy`, `startedByBasis`, `lastExitHint.clean/.signal`; `total`; `current.at`
when no row is written yet (the parent-process lookup is asynchronous at boot). The page computes nothing else.

**Rules.**
- A null field shows "—" (`startedBy` null → `trigger: —`; `at` null → time and age "—", no "ago").
- A 404, network error or `ok:false` shows **"restart info unavailable"** (tooltip = the error text) — never a time.
- `startedBy` is an inference unless its basis says env; the basis is in the tooltip, not hidden.
- Every API string is escaped before innerHTML (line, tooltip, list).
- The failure path reports through `window.agCatch('home.restart', …)`; only a 404 is marked expected (route not
  mounted until S1's next restart), any other error warns in the console.
- The line is clamped to two lines; the list is collapsed by default and capped at 76 px with its own scroll, so
  the page never grows a scrollbar.

**Files.** `public/js/home-restart.js` (new, pure functions → `window.HomeRestart`, node-testable),
`public/home.html` (slot `#restart` in `#cHealth`, CSS `.rsw/.rs/.rs-d/.rs-l`, `loadRestart()` in the refresh
cycle, header comment), `test/ui-home-restart.test.js` (new, 29 checks: format, age, null, 404 text, escaping,
wiring), `test/ui-qa.test.js` (home endpoint allowlist + `boot-reasons`).

**Live state at 2026-10-11 23:25 IST.** The route is in `server.js` (commit 5fafb97b) but the running bot predates
it, so `/api/boot-reasons` returns 404 and the card says "restart info unavailable". It fills in after S1's next
restart with no page change. No MAILBOX request was needed — the endpoint exists in code.

**Verification.** All 15 `test/ui-*.test.js` + `test/perf-budget.test.js` pass. Headless Chrome (puppeteer-core)
on `/home.html?tour=0` at 1366×768 and 390×844, live and with a mocked `/api/boot-reasons` (FIXTURE, includes
`<script>` / `<b>` strings): page scroll 0 / 0, horizontal 0, no console errors apart from the expected
boot-reasons 404 (live) and favicon. Escaped strings render as text. Measurements
`reports/ui/2026-10-11/t59-home-headless.json`; screenshots `t59-{live,fixture}-{1366,390}.png` and `-card.png`.

**Backups.** `backups/t59-home_2026-10-11/` (home.html, ui-qa.test.js, this doc, TASKS.md, PROGRESS-S2.md).

## T54 Alert scorecard

**What.** `/alerts.html` has a fifth tab, **Scorecard** (`?tab=scorecard` opens it). It reads
`GET /api/alerts-engine/scorecard` (S1 T37, `alert-scorecard.js` → `data/alerts-engine/scorecard.json`, commit
cb8e4368) when the tab opens (not on page load; re-read at most every 2 min) and shows one row per alert type in
`byRule[]` that had alerts in the window. The page computes no statistic; every number is a backend field as sent.

| Column | Backend field |
|---|---|
| Alert type · Pri | `key` · `priority` |
| n | `measuredPremium` (tooltip: `alerts`, `entryAlerts`, `unmeasured`) |
| 2X % · SL % | `pct2x` · `pctSL` (their n = `measuredPremium`) |
| PF after costs (trades) | `pf` (n = `trades`) |
| PF paired (n) · Random B0 · Random p95 | `random.pairedPF` · `random.b0` · `random.p95` (n = `paired`) |
| Gate (backend) | `verdict` {basis, n, beatsRandom, pf, b0, p95, pct} + `infoOnlyCandidates[]` |

The head states the window (`days[]`: day, alerts, "no session" when `tradingDay` is false), `builtAt`, the
all-types headline, and — in a collapsed "Cost model, exits, random baseline, caveats" — `method.costs`,
`capitalPerAlertRs`, `exits.slPct/targetPct`, `method.random`, `method.notEnough`, `method.entry`,
`method.underlying`, `method.caveats`. The backend gives a random baseline for PF only, and the footer says so
(no random 2X % / SL % is invented).

**Honesty rules.** A rate or PF whose own n is below `method.minN` (30) shows "— n<30", never a %. Null → "—"
(null ≠ 0). Green ("passes the backend gate") only when `verdict.beatsRandom === true` **and** its PF > 1;
beating random while PF < 1 reads "beats random … but PF < 1 — still loses after costs · not proven" in neutral
colour; `beatsRandom === false` → "not proven — PF vs random B0 / p95 (pct)"; `null` → "— n<30 not proven".
Every backend string is escaped. 404 → "Scorecard unavailable — the server answered 404 NOT_BUILT (note)"; other
HTTP errors and network failures say "Scorecard unavailable" with the reason and go through `agCatch`.
Sortable and CSV-able through `UIKit.table` (`sort: 'dom'`); phone cards show n, PF after costs and the Gate.
On this tab the (hidden) alert-log filter bar is `display:none`, so on a phone it does not push the table off
screen. No POST anywhere in the tab.

**Live at 2026-10-12 00:09 IST** (scorecard built 2026-10-11 18:06 UTC; window 2026-10-09 = 1,495 alerts, the
only session; 10-10 / 10-11 no session): all types n 933, 2X 0.1 %, SL 17.4 %, PF after costs 0.23 (740 trades),
random B0 0.21 / p95 0.25; 4 rules judged, 1 beats random. No row is green: milestone (n 706, PF 0.32, paired PF
0.43 > p95 0.40) beats random but still loses after costs; volBurst (PF 0.12), lottery (PF 0.00, SL 55.1 %) and
heavyWriting (underlying gross PF 1.08 vs p95 1.39) are "not proven" + INFO_ONLY candidates; emaCross (25 trades)
and every other type are "— n<30".

**Files.** `public/alerts.html` (tab button, `#pane-scorecard`, CSS `small.few/.sc-gate/.sc-pass/details.sc-m`,
scorecard block `scRows/scHead/scGate/loadScorecard`, header comment; T58 changes kept), `test/ui-alert-scorecard.test.js`
(new, 24 checks: n<30 rule, vs-random fields, gate-only green, escaping, 404 / 500 / network text, GET only).

**Verification.** All 16 `test/ui-*.test.js` + `test/perf-budget.test.js` pass. Headless Chrome (puppeteer-core,
non-GET requests aborted) on `/alerts.html?tab=scorecard` at 1366×768 and 390×844: page scroll 0 / 0, horizontal 0,
22 rows, console errors only the favicon 404. Screenshots `reports/ui/2026-10-12/t54-scorecard-{desktop-1366,phone-390}.png`.
The endpoint exists, so no MAILBOX request was sent.

**Backups.** `backups/t54-scorecard_2026-10-12/` (alerts.html, this doc, TASKS.md, PROGRESS-S2.md).

## T55 2X/5X capture panel

**Where and why.** A new **Capture** tab on `/alerts.html`, next to Scorecard (`/alerts.html?tab=capture`). The spec
(PROMPT-OPTION-SYSTEM §5) names no page for it; the T39 census measures whether *alerts* caught the 2X / 5X moves, so
it belongs beside the alert log and the alert scorecard (the scorecard asks "did alerted options pay?", this tab asks
"how many big moves had an alert in time?"). `capture.html` is an unrelated page (Buy Low → Sell High).

**Data.** `GET /api/alerts-engine/capture?day=YYYY-MM-DD` (no day = latest). **The route does not exist yet**: S1's T39
(commit 24df6d27) wrote `tools/capture-census.js` and `data/capture-census/<day>.json` but mounted no route — the live
bot answers 404. One MAILBOX line (2026-10-12 00:19, S2 → S1, "T55 API request") asks S1 to serve the census JSON as-is
with `ok:true`, plus a new lead-spread pair `summary.x2.*.leadMinP25 / leadMinP75`.

**What it shows (every number a backend field; the page computes no statistic).**

| Part | Source | Rule |
|---|---|---|
| Head | `day`, `definition.WINDOW_FROM_MIN/TO_MIN`, `summary.x2.all.{n,EARLY,LATE,MISSED,clusters,medianLateXAtAlert}`, `generatedAt`, `brokerCalls` | window as "2026-10-09 09:21–15:29 IST"; independent-group count shown because near strikes move together (desktop only — hidden ≤ 700 px to keep one screen) |
| Recall tiles 2X all / INDEX / STOCK | `summary.x2.<k>.{EARLY,n,recallEarly}` + `summary.random2x(.<k>).{mean,p95}` | "31 / 102 early" always; % only when n ≥ 30, else "— n<30" |
| 5X tile | `summary.x5.all` | n 0 → "— n<30" + "Unknown, not 0" |
| Lead tile | `summary.x2.all.medianLeadMin` (n = EARLY) | n < 30 → "— n<30"; spread from `leadMinP25/P75` — "spread — (not sent by the backend)" until then |
| Missed / Late list | `moves[]` with `capture.status` MISSED (default) or LATE, sorted by start | Start, Kind, Symbol, Strike / side (data only), Move (multiple, start → peak premium), 2X at, Why (`why` if sent; else "no matching alert before the start" / the late alert's rule, time, X at alert, minutes before 2X; plus `firstSign` "not an alert" or "nothing stored before the start"), chart link |
| Chart link | `agLinks.chartUrl(sym, {tf:1, at:start.t, type:side, strike, expiry})` — new builder in `public/js/links.js` | click → `UIKit.openChartLink` drawer on the start candle with markers "move start (day low)" and "2X reached"; Ctrl/middle-click → `/chart-any.html` |

null → "—" (never 0); every backend string escaped; 404 → "capture stats unavailable" (no empty table); other HTTP
errors and network failures → the same line with the reason, `agCatch('alerts.capture')`. No BUY / SELL wording — the
tab measures detection, not trades. The census is fetched when the tab opens (cached 2 min), not on page load.

**Live panel (2026-10-12 00:19).** "capture stats unavailable — the server answered 404" (route not mounted). With the
real `data/capture-census/2026-10-09.json` served through request interception it shows: 2X all 31 / 102 early =
30.4% (random 8.4%, p95 12.7%), INDEX 30 / 30 = 100.0%, STOCK 1 / 72 = 1.4% (below random 8.4%), 5X 0 / 0 "— n<30",
lead median 3.6 min (n 31), 23 independent groups, 42 missed rows each with a chart link.

**Tests.** `test/ui-capture.test.js` (new, 34): recall display, n<30 for rate / lead / 5X, null → "—", only MISSED rows
listed and one chart link per row with the right contract and start second, Late view, escaping (symbol, side, why,
URL-encoding), no BUY/SELL words in code / markup / output, 404 / 500 / network text, `?day=` passed. Mocked fetch only.

**Verification.** All 17 `test/ui-*.test.js` + `test/perf-budget.test.js` pass. Headless Edge (puppeteer-core) on
`/alerts.html?tab=capture` at 1366×768 and 390×844, live (404) and with the 10-09 census mocked: page scroll 0,
horizontal 0, console errors only the favicon and the known capture 404. Screenshots
`reports/ui/2026-10-12/t55-alerts-capture-{1366,390}-{live,census-1009}.png`. On a phone the list scrolls inside the
fitted region (header + first row visible under the tiles).

**Backups.** `backups/t55-capture_2026-10-12/` (alerts.html, links.js, this doc, TASKS.md, PROGRESS-S2.md, MAILBOX.md).

## T53 Contrast

**Problem.** docs/232 §11 gap 2: page × theme combos still failed the colour-contrast audit (WCAG AA: 4.5:1 normal
text, 3:1 large) on their own classes. The 2026-10-11 file `reports/ui/2026-10-11/a11y-final.json` listed 57; the
re-run on 2026-10-12 (more pages now carry data-ui="v2") measured **60 of 116** before any change.

**How it was measured.** `node test/ui-smoke-headless.js a11y` (the producer of a11y-final.json; Lighthouse-equivalent,
not Lighthouse) against the running bot, with `UI_OUT=reports/ui/2026-10-12 UI_LABEL=t53-before|t53-mid|t53-after`.
A scratch diagnostic printed, for every failing element, the composited text and background colour, ratio, size and
weight, so each fix targets the measured pair.

**Root causes (Verified, from the diagnostic).**
1. Light theme: words sit on TINTS (chips, ATM row, ITM cells), not white. red #dc2626 3.5–4.4, green #15803d
   3.7–4.5, amber #b45309 3.9–4.4, blue #2563eb 4.1–4.4, dim #6b7280 4.0–4.4, faint #7b8494 3.4–3.8, muted-2 #64748b 4.44.
2. Dark theme: `--dim2` #556274 (2.6–3.1) and `--faint` #4a5568 (2.3–2.5) used as text; table-sort arrows
   hard-coded #64748b (3.7–3.9) on 9 pages.
3. Page literals: #64748b / #6d7a92 / #71717a / #9ca3af / #475569 / #4a5670 / #5a6678 text; dark-theme leftovers
   of a mechanical conversion (light backgrounds #e9eff8 / #eef3ff under light text: news-speed buttons, dashboard
   alert toggle, quant badge edge); `--warn` (#f59e0b fill colour, 2.1:1 on white) used for words; words on a solid
   fill in the wrong polarity (white on bright #ff5470, dark on deep #15803d).
4. signal-heatmap: heat tints up to rgba .55 under coloured words.

**Fix (same hue, darker in light / lighter in dark — no meaning colour changed).**
- `public/css/tokens.css` light (both blocks): red #b91c1c, green #166534, blue #1d4ed8, amber + warn-text #92400e,
  dim/dim2 #596170, faint #5f6673, muted-2 #556377. Dark: dim2 and faint #7a8aa1 (= dim, the AA floor; the three
  steps now read the same in dark — legibility over a fourth grey). New token `--on-fill` (dark #070a10, light #fff)
  for words on a solid hue fill. `--warn`/`--warn-solid` unchanged (fills/dots only).
- `public/js/table-sort.js` arrows → `--muted` / `--text` / `--info-text`. `public/js/feed-state.js` BLOCKED chip → `--on-fill`.
- Pages, literals → tokens: agents, buylow-research, chart-any, dashboard, data-panel, master-task, news-panel,
  news-speed, screener, ema-scanner (links had no colour → browser #0000ee), help, market-data, quant, universe,
  watchlists; `--warn` words → `--warn-text`: pop, opt-watch, option-chains, strike-history, oi-panel; fill words →
  `--on-fill`: oi, fno-table, trade BUY buttons, gamma-blast, greeks + strategy ATM chip; orb-scanner tab → `--on-accent`;
  greeks/strategy ATM row words → `--muted-soft` / `--down-soft`; strategy OI cell → `--muted-soft`.
- signal-heatmap: PoP chips on the opaque `--up/--warn/--down-surface`; heat-cell words via page vars
  (dark: `--text-2`, `--info-soft`, `--warn-soft`; light: `--muted`, `--text-soft`, `--warn-text`); light theme caps the
  heat ladder at .28 (was .55; order and hue kept); next-best chip tint .2 → .12.

**Result (Measured).**

| | before (t53-before) | after (t53-after) |
|---|---|---|
| page × theme measured | 116 | 116 |
| failing the contrast audit | **60** | **0** |
| mean a11y score | 95.3 | **100.0** |
| min | 91 | 100 |

Nothing left to list. Files: `reports/ui/2026-10-12/a11y-t53-{before,mid,after}.json` + `.log`.

**Caveats (stated, not hidden).** The audit reads gradients by their first stop, and a `color-mix()` background is not
parsed (it computes to `color(srgb …)`), so such a layer counts as transparent — that is why the heatmap chips use
the solid surface tokens instead of color-mix. Light-theme reds/greens are visibly deeper than the owner's #dc2626 /
#16a34a on text; the owner hues remain in the tint tokens (`--red-dim`, `--green-dim`) and `--warn-solid`.

**Verification.** All 16 `test/ui-*.test.js` + `test/perf-budget.test.js` pass. Headless Edge spot check of
signal-heatmap, trade, greeks, dashboard, capture at 1366 and 390, dark + light (`reports/ui/2026-10-12/t53-spot.json`,
screenshots `t53-<page>-<w>-<theme>.png`): no page error; console errors only network ones that exist without this
change (favicon 404, signal-heatmap's 127.0.0.1:8091 option-chain service refused, dashboard `/api/opthl-archive`
404 — no archive for today); horizontal scroll 0 everywhere; vertical: signal-heatmap/trade/greeks 0, capture 51 px
at 1366, dashboard 239 px at 1366 / 1711 px at 390 — colour-only edits (no size, spacing or display property touched),
so these are the pages' existing heights, not a regression.

**Backups.** `backups/t53-contrast_2026-10-12/` (every edited public file, tokens.css, table-sort.js, feed-state.js,
this doc, TASKS.md, PROGRESS-S2.md).
