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

## T60 API spend card

Built 2026-10-12 08:0x IST by S2. Depends on S1 T15 (`api-spend.js`, docs/241, commit 55cb6a9b). Paper only; the card
only reads. Not committed.

**What.** A new "API spend" card on `/home.html` (last row, between Next session outlook and Trust badges; Trust badges
went from 2 columns to 1 so the row still fills). Source: `GET /api/api-spend` (read only) →
`summary()` + `notes`. Logic lives in `public/js/home-spend.js` (pure functions, `window.HomeSpend`, node-testable),
the page only fetches and paints.

| Row | Field (backend) | Rule |
|---|---|---|
| Today | `todayInr` | "₹1,234.56", English digits, Indian grouping, 2 decimals; null → "—" |
| Month to date | `monthInr` | same |
| % of ₹4,500 | `pct` (budget label from `budgetInr`, owner ₹4,500 if absent) | one decimal; if `pct` is missing, month ÷ budget |
| Month-end forecast | `forecastInr` | labelled "backend forecast"; only if the backend sends none, the page computes month ÷ elapsed IST days × days in month and labels it **"linear estimate"** |
| State pill + line | `level` `ok` / `70` / `90` / `100` | UNDER 70% (green) · 70% AMBER ("calls allowed, P4 note written") · 90% RED ("only P0/P1 may use paid AI") · BLOCKED ("paid calls blocked until next month"). Taken from the backend `level` only — never re-derived from %; unknown/null → "—" |
| Meter | `pct` | capped at 100 %, faint ticks at 70 % and 90 %, colour = state |
| Footer | `month`, `notes[0].text` | plain text (textContent) + "Estimated prices" (docs/241: every ₹ is Estimated) |

**Failure text.** 404 or network error or `ok:false` / HTTP 500 (unreadable ledger) → "spend data unavailable" with the
reason in the tooltip — never ₹0. The catch calls `agCatch('home.spend', …)` (silent-counted only for the expected 404).

**Live state (Measured 08:07 IST).** `GET /api/api-spend` returns **404** on the running bot: the route is mounted
from `alerts-engine.mount.js` and is newer than the running process, so the live card shows
"UNAVAILABLE · spend data unavailable". It fills by itself after S1's next allowed restart; no restart was done.

**Tests.** `test/ui-spend.test.js` (40): formatting, % and the four states (state follows `level`, not %), forecast
label backend vs linear (IST day roll-over), nulls → "—" and no ₹0, 404 text, escaping, page wiring (module loaded,
card ids, read-only GET, agCatch, textContent footer, in the refresh). `test/ui-qa.test.js`: `api-spend` added to the
home endpoint allow-list. All 17 `test/ui-*.test.js` + `test/perf-budget.test.js` pass.

**Headless (Chrome, 1366×768 and 390×844).** Page scroll 0 / 0 (vertical and horizontal) at both widths, live and with
a mocked 200 body; console errors only the favicon 404 and the known `/api/api-spend` 404; no page error; card body not
clipped. Screenshots `reports/ui/2026-10-12/t60-home-{1366,390}.png` + `t60-home-1366-card.png` (live, unavailable),
`t60-home-mock70-*` and `t60-home-mock100-*` (mocked 70 % / BLOCKED bodies, request interception only).
`t60-card-*-390.png` are an early element crop of the inner-scroll grid (overlapping cards) — ignore them.

**Files / backups.** `public/home.html`, `public/js/home-spend.js` (new), `test/ui-spend.test.js` (new),
`test/ui-qa.test.js`, this doc, TASKS.md T60 row, PROGRESS-S2.md. Backups `backups/t60-spend_2026-10-12/`.
Rollback: copy the backups back and delete `home-spend.js` + `ui-spend.test.js`.

---

## T68 opt-watch virtual table

Date: 2026-10-12 · Session: S2 (UI) · Spec: docs/232 §11 gap 1 and §12 ("put `opt-watch.html` on `UIKit.table`, virtual rows").

**What the spec got wrong (Verified).** Gap 1 says the Watchlist "renders 2,982 rows (72 k DOM nodes)". That was true
before 2026-10-11. Section 1 of this doc had already replaced it with the page's own virtual list (about 1,150 nodes).
So the real gap was smaller. The page did not use the shared helper, which meant no column chooser, no density
toggle, no CSV and no phone cards. It also kept a second, private copy of the windowing code. Its scroll handling
rebuilt the band on almost every frame, because the band had no slack (hysteresis).

**Why the helper needed a new mode.** The helper's virtual mode (Step 8, docs/231) pools `<tr>` elements that the
page has **already rendered**. The Watchlist would still have built about 3,000 rows × 18 cells on every 3-second tick,
and that build is the cost. So `public/js/ui-table.js` got a **data-source virtual mode**: `UIKit.table(el, { source })`.
In this mode the page never renders rows. The helper draws only the rows near the viewport, straight from the page's
data:

| `source.` | Meaning |
|---|---|
| `count()` | number of rows in the page's current order (search, side and sort already applied over the full list) |
| `key(i)` | stable id; decides whether a tick can patch in place |
| `row(i)` | the `<td>` HTML of row i (the page escapes its own values) |
| `patch(tr, i)` | optional: update a drawn row in place on a tick (the LTP flash restarts on the real cell) |
| `csv(i)` | optional: cell texts. CSV then covers **every** row of the current search and sort, not only the drawn ones, and the file says so |
| `empty()` | text shown for zero rows (escaped) |
| `overscan` | rows drawn beyond each edge (opt-watch: 15) |

The page calls `T.refresh('order')` after a new search or sort (the view goes back to the top). It calls
`T.refresh('data')` after a tick: the drawn rows are patched in place if they are still the same rows, otherwise the
band is rebuilt. The rows on screen are found from **every clipping ancestor** plus a capture-phase scroll listener.
This matters because `/js/fit.js` bounds the table box on a desktop but bounds `<main>` on a phone (its T31 "climb").
The row height is measured once per layout (width, card or table, density), so the spacers do not move under the
reader's finger. Column widths only ever grow. The helper's quick filter is hidden in this mode, because the page's
own search already runs over all rows. Sticky header, sticky first column, column chooser, density, CSV and cards
work as in the other modes. Pool mode (stock-hl and the other pages) is unchanged; it was smoke-tested on 5 pages
with 0 errors.

**Page (`public/opt-watch.html`).** Same 18 columns. Same cell markup, from the unchanged `cells()`. Same worker and
inline fallback. Same search, side, sort arrows and localStorage keys, tabs, chart-any links, flash, and the stale
rule (grey time and "no new price for N min"). Same element IDs. Same APIs (`/api/opt-watch`, `/api/expiry-roll`).
Footer still says "N rows shown · M drawn on screen (virtual list)". New:
- Toolbar (Columns · Density · CSV) on the search bar.
- Phone cards: title, plus LTP, Change % and OI as the three key numbers; a chevron opens all 18 columns.
- A phone-only **Sort** select. Card view hides the header row, so this select replaces the ▲/▼ arrows and drives the
  same `SORT`/`DIR`.
- On a phone, the search bar stays pinned while the cards scroll.
- `esc` now also escapes `'`, and the Time cell's title is escaped.
- Every catch goes through `agCatch` (the 4 silent ones are gone: localStorage ×2, worker creation, expiry-roll).

**Numbers (Measured, headless Edge, live market 09:17–09:19 IST, 3,006 rows, median of 3 fresh contexts each).**
"Before" is the backed-up page, served through request interception under the same live data.

| Measure | 1366×768 before → after | 390×844 before → after |
|---|---|---|
| Rows painted (ms from navigation) | 384 → **337** | 245 → **201** |
| DOM nodes, whole page | 1,135 → 1,096 | 1,159 → 1,146 |
| DOM nodes after a long scroll | 1,375 → 1,671 (bounded; overscan 15 + card chevron per row) | 1,375 → 1,496 |
| Programmatic scroll, 149 frames at 80 px per frame: frames > 25 ms | 114 → **6** | 116 → **0** |
| Mean / worst frame | 27.3 / 62.5 ms → **8.5 / 27.9 ms** | 28.1 / 55.5 ms → **7.4 / 20.9 ms** |
| JS heap (`page.metrics`) | 4.0 → 4.7 MB | 4.0 → 6.7 MB (ui-table.js + card styles) |
| Page scroll (attempted) | 0 → 0 | 0 → 0 |
| Console errors | favicon 404 only | none |

Compared with the original state before 2026-10-11 (72,094 nodes, docs/233 §1), the page holds about 1,100–1,700
nodes. The frame numbers are headless (rAF is not tied to a display), so read them as relative, not as fps on a phone.
Live checks in the same run:
- Sort LTP ▼: the first row = the API maximum (3,523.15).
- Scrolling to the end shows the last of 3,006 rows with 25 rows drawn.
- Search "RELIANCE" gives 14 of 14 matches from the full list.
- Hiding Bid hides the cell, and the CSV has 3,006 rows without Bid.
- Phone sort OI ▼: the first card = the API maximum (IDEA OCT 14 CE); the chevron opens 18 cells.
- One 10-second live window: 56 flashes, 0 band rebuilds, the same `<tr>` elements kept.

**Tests.** `test/ui-optwatch.test.js` (new, 28 checks):
- wiring (`UIKit.table` with `source`, no own row drawing, same columns, IDs and APIs, no silent catch);
- `swin()` on a stub DOM with 3,000 rows: at most 46 rows drawn at any scroll position, the band always covers the
  visible rows, a scroll inside the band writes nothing, a tick with the same rows patches in place, changed rows
  rebuild, `order` always rebuilds, the empty text is escaped;
- worker `filterSort` over the full 3,000 rows (sort puts the last API row first and the null last; search plus side
  match 500);
- escaping of the page's cell HTML, plus the stale title and CSV text.

`test/ui-qa.test.js`: the opt-watch windowing assertion now points to the helper. All 18 `test/ui-*.test.js` and
`test/perf-budget.test.js` pass.

**Screenshots** (`reports/ui/2026-10-12/`):
- `t68-before-{1366,390}.png`: before, market closed.
- `t68-before-live-*`: before, live.
- `t68-after-{1366,390}.png`: after a scroll.
- `t68-sorted-ltp-1366.png`
- `t68-card-open-390.png`
- JSON: `t68-before.json`, `t68-before-live.json`, `t68-after.json`.

**Files / backups.** Changed: `public/opt-watch.html`, `public/js/ui-table.js`, `test/ui-qa.test.js`, this doc,
the TASKS.md T68 row and PROGRESS-S2.md. New: `test/ui-optwatch.test.js`. Backups are in
`backups/t68-optwatch_2026-10-12/` (mirror paths). To roll back, copy the backups back and delete
`ui-optwatch.test.js`. No backend file was touched, there was no restart, and nothing was committed.

## T69 Reversal stats

**Spec.** PROMPT-OPTION-SYSTEM.md §1E, last line ("Page REVERSAL STATS: summary cards, all breakdowns, paper equity
curve, best/worst setups"), and §5 (tab REVERSAL on `public/iv-oi-ema.html`). Data: `GET /api/iv-oi-ema/reversal/stats`
(reversal-engine.js `getReversalStats` + the bt-reversal-wf.js result), read only.

**Gap check (live, 2026-10-12 09:25).** The REVERSAL tab already showed today's signal rows plus the verdict line.
None of the stats page existed: no summary cards, no breakdowns, no equity curve, no best/worst list. No page called
`/reversal/stats`. The API already returned everything except a per-trade paper list.

**What was built.** The REVERSAL tab now has a toggle: `Signals today | REVERSAL STATS`. Deep link:
`/iv-oi-ema.html?tab=reversal&view=stats`. The stats view sits inside the page's one `data-fit` region (internal
scroll), and the main table is hidden while it shows. The HTML comes from `public/js/reversal-stats.js`
(pure, no DOM, `window.RVStats`). The page computes no rate; it formats, sorts and adds paper R in order.

1. **Verdict banner first.** It shows the backend verdict for the chosen family: "NO EDGE — gate not passed", the
   verdict text, OOS n, PF after costs and the bias-adjusted PF, plus "INFO ONLY · paper". Green is used only when
   that family's `verdict.pass === true`. This applies to the banner, every card, table cell, best/worst value and the
   curve line. Live today every family fails (PF after costs: SPEC 0.576, AVAIL 0.698, CONFIRMED 0.754,
   TRAINSEL 0.51), so the page shows 0 green elements (measured).
2. **Summary cards** for each family (SPEC / AVAIL / CONFIRMED / TRAINSEL) and leg (ATM / OTM1): OOS signals
   (n, days, folds), stock success % (Wilson range, before costs), option win %, avg R after costs (+ bias-adjusted),
   PF after costs (+ adj / stress), total R / max drawdown, and paper (rolling 30 days).
3. **Breakdowns** from the backend: signal combination, score bucket, time of day, TOP / BOTTOM (the side of the
   extreme; no CALL/PUT words), index vs stock, timeframe, symbol, and walk-forward fold (`perFold`). Columns: n,
   days, stock success, leg win %, leg avg R, leg PF, PF adj. A cell whose own n < 30 (or `enough:false`) shows "—",
   with "n=… < 30" in the tooltip.
4. **Paper equity curve.** A plain SVG of cumulative R, drawn only from `stats.paper.trades[]`. That field does not
   exist yet, and paper n is 0 (0 of 30 days). The panel says so. **Requested from S1** in MAILBOX (2026-10-12 09:29):
   `paper.trades[]` = the outcomes-*.jsonl rows in decision order `{id, day, time, sym, kind, tf, type, shown, combo,
   decisionMs, opt:{ATM:{outcome,R}, OTM1:{outcome,R}}}`. An optional second item: move `realPrices.rows` out of this
   response (it is most of the 733 KB).
5. **Best / worst setups.** Signal combinations with leg n ≥ 30 only, ranked by avg R after costs (top/bottom 3). With
   fewer than 2 qualifying combinations it shows "Not enough data". Live SPEC has 1, so it shows that message;
   CONFIRMED has 37. If every qualifying setup loses, it says "Even the best setup loses after costs". A selection-bias
   note quotes the TRAINSEL out-of-sample PF (what picking combos on the train window gave later: 0.51).

**Tests.** `test/ui-reversal-stats.test.js` (new, 34 checks) covers:
- the n<30 rule in rows, folds and best/worst;
- verdict shown before the cards;
- no `up` class or pass banner without the backend gate, and both allowed with `pass:true`;
- the equity curve built from data (unresolved trades skipped, end R exact, no list means no curve);
- escaping (combo key, verdict, definitions);
- no trade-direction words;
- wiring (script order, pane, endpoint, agCatch, deep link, no try/catch in the pure module).

All 19 `test/ui-*.test.js`, `test/perf-budget.test.js` (47) and `test/iv-oi-ema.test.js` (199) pass.

**Browser (headless Edge, live bot).** At 1366×768 and 390×844 the attempted page scroll is 0, and the only console
error is the favicon 404. Switching family/dimension and going back to Signals restores the table. Screenshots:
`reports/ui/2026-10-12/t69-stats-1366.png`, `t69-stats-390.png`, `t69-stats-confirmed-tod-1366.png`. Measurements are
in `t69-measure.json`.

**Files / backups.** New: `public/js/reversal-stats.js`, `test/ui-reversal-stats.test.js`. Changed:
`public/iv-oi-ema.html`, `public/js/iv-oi-ema-view.js`, this doc, the TASKS.md T69 row, PROGRESS-S2.md and MAILBOX.md
(one line). Backups are in `backups/t69-reversal_2026-10-12/`. To roll back, copy them back and delete the two new
files. No backend file was touched, there was no restart, and nothing was committed.

## T70 iv-oi-ema chart gaps

**What this is.** The owner's spec (PROMPT-OPTION-SYSTEM.md §5, "Chart") lists what the chart on `/iv-oi-ema.html`
must show. Every click on that page (symbol, EMA Cross cell, any board row) opens the shared chart drawer
(`public/js/ui-chart.js`, docs/231). So the gaps were measured in that drawer, live, in headless Edge
(2026-10-12 09:36–10:24 IST, market open, MCX — a stock with a 9×21 cross at 09:20 today), not by reading code.

**Gap table (before → after).**

| Spec bullet | Before (measured live) | After |
|---|---|---|
| Opens on click of EMA Cross cell / symbol / board row; URL `?symbol=&tf=5&at=` | Present. URL became `?symbol=MCX&tf=5&at=1791776700` | Unchanged |
| 5-min candles, EMA 9 + EMA 21, VWAP (+ ±2SD), volume | **Partial.** Candles, EMAs, volume drawn; VWAP said "unavailable — timeout" on every tf (see cause below) | VWAP + ±2SD drawn on 3m/5m/15m |
| Auto-zoom to the candle, ▲/▼ marker "EMA 9×21 @ 10:35, ₹1,234.50", price line, info box (time, price, EMA values, bars since, % since) | **Partial.** Zoom and a "here" marker yes; no cross label (crosses failed to load); info box had only time + close | Cross marked ▲/▼ with the backend label; price line titled "EMA 9×21" at the cross price; info box adds the label, EMA 9 / EMA 21, bars since, % since — all from the backend's `focus` |
| Writing layers from 1D; CE/PE OI wall lines | Present (walls fell back to the writing board because the scanner call failed) | Walls now come from the chain (scanner) as intended |
| Tabs 3m / 5m / 15m with all of today's crosses marked | **Partial.** Tabs yes; 0 crosses marked on any tf | 5m: 1 cross, 3m: 1 cross (+ writing events), 15m: none today (scanner stored none) — the candle stays in focus on every switch |
| Second pane: ATM CE/PE premium with SL / +40% / target lines and IV line | **Partial.** Pane drawn; lines labelled "+book"; SL 87.5 / target 200 sat off the pane's scale (premium ~115), so they were not visible; the fallback contract path never said it had no lines | Labels SL / +40% / target (the % read off the backend's book ÷ entryRef); the scale stretches to keep them visible; on the fallback path the backend lines are used only if strike + expiry match, else none + the reason; a missing IV series says so |
| Filters, sort, data age; stale > 5 min → grey "STALE" | **Partial.** Table: filters, sort, "N s ago" yes; no STALE badge when the table build itself is old. Drawer: no data age, no STALE | Table: STALE badge + grey table when the build is older than `alerts.stale_after_min` (read from `/api/option-system`, default 5) while the market is open. Drawer: "Data age: newest bar HH:MM (forming) · fetched HH:MM" in the footer; STALE badge + grey charts when the next bar is more than the limit overdue |

**Cause of the missing crosses / VWAP (a real bug, fixed in the page).** The drawer called `/api/chart/candles`
and `/api/iv-oi-ema/chart/:symbol` at the same moment. The second one reads `/api/chart/candles` itself, and when
that symbol was not cached both reads waited on the broker; the inner one timed out and the route answered
HTTP 500 `{"error":"timeout"}`. Measured: TCS 3m candles took 51 s cold, then iv-oi-ema/chart took 0.26 s. The
drawer now asks for the scanner layer after the candles arrive. Before: 4 × HTTP 500 in the console. After: none.

**Rules kept.**
- No look-ahead: an event marker never sits on the forming candle (the candles route sends it); the info line
  counts any held back. The backend's crosses come from closed candles only.
- Premium lines are drawn only from the backend values (`series.CE|PE.lines.sl / book / target`). Nothing is
  computed; a missing value means no line.
- STALE rule for the chart: `/api/chart/candles` sends the forming bar (measured: at 09:52 the newest 5m bar was
  09:50), so the next bar is due at newest-open + tf. STALE = more than the limit past that, and only while the
  market is open (yesterday's last bar after the close is not "stale data").

**API request (MAILBOX, one line).** `/api/iv-oi-ema/table` does not carry the stale limit; asked S1 for
`staleAfterMin`. Until then the page reads it from `/api/option-system` (`alerts.stale_after_min` = 5 today).

**Tests.** New `test/ui-ivoiema-chart.test.js` (39 checks): runs `ui-chart.js` in a node vm and calls its rules —
deep links with `at=`, tf switching keeps the candle and refetches that tf's crosses, the forming-bar rule, STALE
edges (exactly 5 min = not stale, 301 s = stale, closed market = never), premium lines only from backend values
and only on the right contract, escaping of backend text. All 20 `test/ui-*.test.js`, `perf-budget`,
`iv-oi-ema.test.js` and `no-repaint.test.js` pass.

**Live check (headless Edge, against the running bot).** 1366×768 and 390×844: open MCX from the table, then
5m → 3m → 15m → 5m. Page scroll 0 at both widths. Console: only the favicon 404. A second run with the browser
clock moved 20 min ahead showed the STALE badge on the table and in the drawer, with the charts grey.
Screenshots: `reports/ui/2026-10-12/t70-before-1366-*.png`, `t70-after-1366-*.png`, `t70-after-390-*.png`,
`t70-final-1366-*.png`, `t70-stale-1366-5m.png`.

**Not done / limits.** VWAP and its ±2SD bands are one toggle ("VWAP ±bands"), not two. The IV line appears only
when the scanner recorded IV for the ATM legs. The old modal in `iv-oi-ema.html` (used only if the kit fails to
load) was not upgraded. The drawer is shared, so the forming-bar rule, the data age and STALE also apply on the
other pages that open it. That is intended.

**Files / backups.** New: `test/ui-ivoiema-chart.test.js`. Changed: `public/js/ui-chart.js`,
`public/js/iv-oi-ema-view.js` (also 4 silent catches now go through agCatch), `public/iv-oi-ema.html`,
`public/css/app.css`, this doc, the TASKS.md T70 row, PROGRESS-S2.md, MAILBOX.md (one line). Backups (taken before
any edit, so the T69 work is kept) are in `backups/t70-chart_2026-10-12/`. No backend file was touched, there was
no restart, and nothing was committed.

## T103 iv-oi-ema tabs

2026-10-12 10:41 IST, S2. Task: check every tab of `/iv-oi-ema.html` against PROMPT-OPTION-SYSTEM §5 (tabs) and the
phase sections that define each board (§1A multiplier, §1C mismatch, §1D writing, §1E reversal, §8 alerts,
§10 config). Build only the missing or partial pieces the API supports honestly.

**Method.** The gap check was done live in headless Edge against the running bot (1366x768 and 390x844), clicking
every tab and reading the rendered header, rows, verdict text, console and page scroll. Every non-GET request was
blocked and counted (0 seen). Code reading was used only to explain what the browser showed.

**Gap table (before -> after).**

| Tab | Before (live) | Gap | After |
|---|---|---|---|
| STOCKS | present: 38 spec columns, EMA FAIL line (PF 0.74) in the note | none | unchanged; measured 2X chip now also needs n >= 30 |
| INDEX | present (5 indices) | none | unchanged |
| MULTIPLIER BOARD | present: all 15 §1A columns + Potential X; row -> chart at the milestone | partial: no INFO ONLY box | box with the backend note "A FACT, not a forecast"; no FAIL invented |
| MISMATCH BOARD | partial: Time/Type/Title/Favours/Detail; FAIL only inside the small note | §1C strength 1-10 column missing; verdict not visible | Strength column ("—" when null; null for all 18 rows today); red FAIL box from the backend source text (docs/209 T3 FAIL) |
| WRITING BOARD | present: all 12 §1D columns | partial: no verdict shown | red box from the backend note ("measured no edge", docs/204 §0) |
| REVERSAL | partial: one merged "Success % (n)" column | §1E wants Stock Success % (n), Option Success % (n), Avg R | three columns; text split at " \| " (no rate computed); Avg R "—" when n < 30; FAIL box from verdict.pass === false (PF 0.576) |
| LOTTERY | present | n < 30 relied on the backend flag only | "—" when n < stats.min_samples_for_pct, with n in the tooltip; INFO ONLY + no CALL / PUT advice |
| ALERTS | present: P-level, tag, chart link | partial: no INFO ONLY wording | box: a rule firing, not advice; points to the FAIL verdicts |
| SETTINGS | UNSAFE: in-page Save POSTed /api/option-system directly, no reason, no dry run, no confirm | must use the safe path | read only here; link to option-system.html (who + reason + server dry run + confirm); recent changes via GET /api/config/changes. The old POST code is removed |

**Rules kept.** The page computes no rate and no verdict. A box is red only when the backend says so: `verdict.pass
=== false`, or (until a structured field exists) the backend's own text names FAIL / no edge. n below
`stats.min_samples_for_pct` (30, read from /api/option-system) shows "—". Every board row with a chart link opens the
shared drawer with `?symbol=&tf=&at=`; a row without a link opens nothing.

**API request (MAILBOX, one line).** Structured `verdict{pass,pf,n,text}` for /boards/mismatch and /boards/writing,
`rows[].strength` for every mismatch rule, split success fields for reversal rows (`stockPct, stockN, stockLo,
stockHi, optionPct, optionN, optionLo, optionHi`), and `emaVerdict` on /table. The page already prefers `verdict`
when it is present.

**Tests.** New `test/ui-ivoiema-tabs.test.js` (67 checks): runs the page script in a node vm with a fake DOM and
recorded board shapes, clicks every tab: 9 spec tabs in order, a verdict box per board (FAIL for mismatch, writing,
reversal; none invented for multiplier), spec columns per board, n < 30 -> "—" (reversal Avg R, lottery measured),
row -> chart with symbol / tf / at (multiplier, mismatch, writing, alerts), no request other than GET on any tab,
no POST anywhere in the script, settings read only with the safe-Save link, escaping of backend text. All 21
`test/ui-*.test.js`, `perf-budget` and `iv-oi-ema.test.js` pass.

**Live check.** Headless Edge, both widths, all 9 tabs: page scroll 0, 0 POST, console only the favicon 404.
Screenshots `reports/ui/2026-10-12/t103-<tab>-1366.png` and `t103-<tab>-390.png`.

**Not done / limits.** Mismatch strength stays "—" until the backend sends it. The verdict for mismatch and writing
comes from text, not a number, until S1 adds the fields. The §1D chart layers and §1C chart markers were not part
of this task (T70 covers the chart). Alert on/off, mute LOTTERY and quiet mode are edited on alerts.html /
option-system.html, not here.

**Files / backups.** New: `test/ui-ivoiema-tabs.test.js`. Changed: `public/js/iv-oi-ema-view.js`,
`public/iv-oi-ema.html` (CSS only), this doc, the TASKS.md T103 row, PROGRESS-S2.md, MAILBOX.md (one line).
Backups taken before any edit (T101/T102 work kept) in `backups/t103-tabs_2026-10-12/`. No backend file touched,
no restart, nothing committed.


## T104 iv-oi-ema columns

**Task.** PROMPT-OPTION-SYSTEM.md §5 "Main table columns" (38 columns) vs the STOCKS / INDEX main table of
`/iv-oi-ema.html`, checked against the LIVE `GET /api/iv-oi-ema/table` payload of 2026-10-12 10:42 IST
(218 rows: 213 stock, 5 index; the payload's own `columns[]` = the spec list, 38). Then: show every column the
backend supports, "—" + tooltip for a field the server does not send, a column picker with a readable default.

### Gap table

Shown = rendered in the main table. "Rows with a value" counts non-null values in the live payload (stock /
index). A null value is NOT a missing field: the key is sent and the cell shows "—" with the backend's own reason
(e.g. `sector.why`, `optFlow.why`, `ema.why`).

| # | Spec column | Payload field | Status | Rows with a value (stock 213 / index 5) |
|---|---|---|---|---|
| 1 | Time | `time` | shown | 213 / 5 |
| 2 | Symbol | `symbol` | shown | 213 / 5 |
| 3 | Side | `side` | shown | 213 / 5 |
| 4 | Score x/10 ± | `score.shown`, `score.sign` | shown | 213 / 5 |
| 5 | Raw /15 | `score.raw`, `rawMax` | shown | 213 / 5 |
| 6 | EMA Cross | `ema.cross`, `ema.valid` | shown | 135 / 4 (no cross today → `ema.why`) |
| 7 | Cross Time | `ema.crossTime` | shown | 135 / 4 |
| 8 | Cross Price | `ema.crossPrice` | shown | 135 / 4 |
| 9 | Bars Since | `ema.barsSince` | shown | 135 / 4 |
| 10 | % Since Cross | `ema.sinceCrossPct` | shown | 135 / 4 |
| 11 | IV Now | `iv.now` | shown | 210 / 3 |
| 12 | IV Δ Open | `iv.dOpen` | shown | 210 / 3 |
| 13 | IV vs 7D | `iv.vs7` (+ `avg7`) | shown | 210 / 3 |
| 14 | IV %ile | `iv.pct` (+ `pctDays`/`pctMinDays`) | shown | 210 / 3 |
| 15 | OI Buildup | `oi.buildup` | shown | 162 / 3 |
| 16 | OI Δ 15m | `oi.d15Pct` | shown | 168 / 3 |
| 17 | PCR | `oi.pcr` | shown | 210 / 3 |
| 18 | Vol x | `volX` | shown | 213 / 1 |
| 19 | VWAP | `vwap.side` (+ `value`) | shown | 213 / 1 |
| 20 | NIFTY | `nifty.side`, `effect` | shown | 213 / 4 |
| 21 | Sector | `sector.index`, `side` | shown | 55 / 0 (no sector index mapped → `sector.why`) |
| 22 | RS % | `rsPct` | shown | 213 / 4 |
| 23 | Opt Flow | `optFlow.ok` (+ `why`) | shown | 202 / 0 |
| 24 | Room % | `roomPct` | shown | 209 / 3 |
| 25 | Exp Move % | `expMove.pct` | shown | 213 / 5 |
| 26 | BE Move % | `beMove.pct` | shown | 209 / 3 |
| 27 | Theta ₹/hr | `thetaRsHr` | shown | 210 / 3 |
| 28 | Potential X | `potential.atm.px1` / `px2` | shown | 209 / 3 |
| 29 | Prob | `potential.atm.prob` (+ `measured`) | shown | 210 / 3 |
| 30 | Mismatch | `mismatch.title`, `hm` | shown | 5 / 3 (no alert today = null) |
| 31 | ATM/OTM1 Premium | `legs.atm.premium`, `legs.otm1.premium` | shown | 212 / 5 |
| 32 | Lot | `lot` (+ `lotSrc`) | shown | 213 / 3 (MIDCPNIFTY, FINNIFTY: registry has no lot → "—") |
| 33 | 1-Lot ₹ | `legs.atm.plan.oneLot` | shown | 212 / 3 |
| 34 | Lots | `legs.atm.plan.lots` | shown | 212 / 3 |
| 35 | SL/Target | `legs.atm.plan.sl`, `target` | shown | 212 / 3 |
| 36 | Loss/Profit ₹ | `legs.atm.plan.lossRs`, `profitRs` | shown | 190 / 3 |
| 37 | News ± | `news.score`, `sign`, `title` | shown | 17 / 0 |
| 38 | Flags | `flags[]` | shown | 100 / 5 (non-empty) |

**Counts: shown 38 · backend has the field but not shown 0 · backend lacks the field 0.** No MAILBOX request
was needed. The table already rendered all 38 columns (docs/212); T104 hardens and organises it.

Observations, not requests: `news.sign` / `news.dir` arrive null on the sampled rows (the cell then shows the
score without a ±); `mismatch` carries `favours: null` and no strength (the MISMATCH BOARD already asks S1 for
strength, T103 MAILBOX line).

### What changed

* **Absent field → "—" + tooltip.** `PATH` maps each spec column to its payload field. If the key is ABSENT from
  a row (not null — not sent at all), the cell is `<span class="mut miss" title="not provided by the server yet">—</span>`
  and the column sorts it last. Null keeps the column's own "—" + reason. Nothing is computed in the page.
* **Lot** comes only from `r.lot` (instrument registry / NSE lot file via the backend). Null → "—" with
  "no lot from <lotSrc> — the page never assumes one". No lot size anywhere in the page script (test-checked).
* **Column picker** — the shared `UIKit.table` "Columns" chooser (lists every header label, so all 38).
  `public/js/ui-table.js` gained `defaultHidden` (used until the viewer chooses; a stored list, even `[]`, wins),
  a "Default" button next to "Show all", and `T.view(name, defaults)`: one stored hidden list per view of the
  same `<table>`. The page uses view `main` for STOCKS + INDEX (localStorage `ag-uit-iv-oi-ema-main-hide`) and
  one view per board (nothing hidden by default) — hiding "Lots" in the main table no longer hides the REVERSAL
  board's "Lots". Storage goes through the helper's try/catch `store()` (blocked storage → the default, counted
  by agCatch). Density stays on the old key.
* **Default set (17 of 38):** Time · Symbol · Side · Score x/10 ± · EMA Cross · Cross Time · % Since Cross · IV Now ·
  IV %ile · OI Buildup · Exp Move % · BE Move % · Potential X · ATM/OTM1 Premium · Lot · 1-Lot ₹ · Flags.
  Hidden by default (one tick away): Raw /15, Cross Price, Bars Since, IV Δ Open, IV vs 7D, OI Δ 15m, PCR, Vol x,
  VWAP, NIFTY, Sector, RS %, Opt Flow, Room %, Theta ₹/hr, Prob, Mismatch, Lots, SL/Target, Loss/Profit ₹, News ±
  (most are also in the row's side panel / score parts).
* **Phone cards** (≤ 600 px): Symbol title, Score chip, Side chip + EMA Cross · IV Now · Potential X; the chevron
  unfolds the other visible columns.
* Picker opens rightwards (`#bar .uit-cols{left:0;right:auto}`) — at 1366 it used to open leftwards over the rail.
* `legPrem` / `plan` no longer throw when `legs.otm1` / `legs.atm.plan` is absent.

### Verification

* `test/ui-ivoiema-cols.test.js` (new, 48): the 38 headers read from the spec file are rendered in order and
  exposed as `window.ivOiEma.columns`; 9 absent fields → "—" + "not provided by the server yet", a full row shows
  none; Lot 777 shown as sent, null → "—" with source; no index→number map / lot literal in the script; default set
  readable and keeps the key columns; main vs board views; ui-table persistence (store, reload, per-view, Show all
  `[]` wins, Default restores, blocked storage → default + agCatch); escaping of symbol / news / mismatch / flag.
* All 23 `test/ui-*.test.js` + `test/perf-budget.test.js` + `test/iv-oi-ema.test.js` pass.
* Headless Edge against the live :3000, 1366×768 and 390×844: 38 picker entries, 17 visible headers, page scroll 0
  (attempted, x and y) on STOCKS, with the picker open, and on INDEX; console: only the known favicon 404.
  Screenshots `reports/ui/2026-10-12/t104-stocks-*.png`, `t104-picker-*.png`, `t104-index-*.png` (1366 / 390).

**Files / backups.** New: `test/ui-ivoiema-cols.test.js`. Changed: `public/js/iv-oi-ema-view.js`,
`public/js/ui-table.js`, `public/iv-oi-ema.html` (CSS only), this doc, the TASKS.md T104 row, PROGRESS-S2.md.
Backups before any edit (T101-T103 work kept) in `backups/t104-cols_2026-10-12/`. No backend file touched, no
restart, nothing committed.

## T105 Alert Center vs §8

**Task.** Check `/alerts.html` against PROMPT-OPTION-SYSTEM.md §8 ALERTS (final) and build only the missing or
partial UI the backend already supports. The program has no Telegram (removed at the owner's request): the inbox
and this page are the only alert channels, so the page never shows, mentions or configures it.

**How it was checked (2026-10-12 ~11:05 IST, market open).** Read-only GETs of `/api/alerts-engine/status`,
`/settings`, `/summary`, `/feed?limit=2000` and `config/alerts.json`; headless Edge against the live :3000 at
1366x768 and 390x844 on the log, summary and settings tabs (before), then on every tab (after). Nothing was
clicked or POSTed live (no mute, enable or settings save).

**Gap table (before T105).**

| §8 item | Before | Evidence | After |
|---|---|---|---|
| 28 types grouped P1-P5 | partial | Settings listed the engine's 37 rules by its own numbering, no §8 grouping; 3 §8 types have no engine rule | Types (§8) tab: 28 rows by P1-P5, engine rule(s), LIVE/PARTIAL, live on/off, threshold values; read only. 16 present / 9 partial / 3 missing |
| [STOCK]/[INDEX] tag on every alert | present (log) / missing (summary) | all 500 feed rows carry `tag`; summary table had no Tag column | `tagCell` on log, summary and digest rows; anything not STOCK/INDEX renders "[—]" |
| Priority on every alert | present | P1-P5 chip in log and summary | unchanged |
| Chart deep-link to the exact candle | partial | 497 of 500 feed rows have `chart` with `at=`; 3 (digest, rateLimit, dataHealth) have none; summary rows have no `chart` | `chartCell`: the backend URL (local `/*.html?` only), else "no candle" with the reason; summary joins the feed by id (all 546-556 rows linked live) |
| No duplicates | present (backend) | engine dedupe `dedupeMin` 15; page dedupes by id | dedupe minutes shown in the Types header |
| 09:00 pre-open digest (P4) | missing | digest was one row in the log | Pre-open digest tab: digest text + the day's P4 alerts marked in / after digest; "not built yet" before 09:00 |
| 15:45 day summary (P1/P2 + outcome) | partial | summary tab existed; null time-to-2X showed "no"; final/not-final in small text | NOT FINAL banner until the backend says `saved`; Tag + Chart columns; every null "—" |
| Settings: each type on/off, thresholds, mute LOTTERY | present | Settings tab (T58 Sound/Enabled kept) | unchanged |
| Quiet mode (P1 only) | partial | state only in a small header text that also said "Telegram off" | header chip "Quiet mode off — all priorities · LOTTERY muted" (amber when quiet) |
| No Telegram | violated | header text + 5 Settings fields + option-system key list mentioned it | removed from source and from everything rendered (delivery list, option-system list and inputs filtered) |

**What changed in `public/alerts.html`.**

* Tabs `Types (§8)` and `Pre-open digest` (pane-types, pane-digest). On a phone the tab buttons sit in one
  horizontally scrolling row (`.tabbtns`), so the pane is not pushed down by a third row of tabs.
* The §8 → engine-rule map is the page's reading of the spec (`S8`, 28 entries); a backend `rules[].spec8` field
  wins when it appears. Engine types beyond §8 (11: news diagram, buzz, config/token/restart checks) are listed in
  a collapsed line under the header.
* Day summary: `sumHeadHtml` / `sumRowHtml`; final only when `/summary` says `saved`.
* Settings keeps all fields except the removed channel ones; `collect()` still copies the full config, so a save does
  not drop the config keys the page no longer shows.
* Kept: T54 Scorecard, T55 Capture, T58 mute wording, Sound / Enabled toggles, unread state, filters.

**API request (MAILBOX 2026-10-12 11:15, S2 → S1).** `/settings rules[].spec8`; `/summary rows[].chart` + `at`;
§8 #6 (squeeze reversal at an OI wall), #8 (Reversal TOP/BOTTOM with success % and n) and #19 (reversal against an
open trade, "Exit warning") have no engine rule and are shown "missing".

**Tests / checks.**

* `test/ui-alerts-s8.test.js` (new, 44): 28 types numbered 1-28 in P1-P5 order (6/9/6/5/2); live on/off and
  thresholds from config; missing type kept; spec8 override; read-only catalogue; tag + candle link (or "no
  candle") on log, summary and digest rows; javascript: / off-site chart URLs not linked; NOT FINAL before 15:45,
  still not final unsaved after it, final when saved; nulls "—"; no "Telegram" in the source or in any rendered
  output; whole page script in a stub DOM: no POST on load or on opening all 8 tabs; escaping.
* `test/ui-qa.test.js`: the tag assertion now checks `tagCell`.
* All 24 `test/ui-*.test.js`, `test/perf-budget.test.js` (47) and `test/alerts-engine.test.js` (171) pass.
* Headless Edge, live, 1366x768 and 390x844: page scroll 0 (attempted, x and y) on log, types, digest, summary
  and settings; 0 non-GET requests; console only the favicon 404 and the known `GET /api/alerts-engine/mute/changes`
  404 (route not mounted on the running bot yet; the Settings note already says so). Screenshots
  `reports/ui/2026-10-12/t105-{log,types,digest,summary,settings}-{1366,390}.png` (`-before` for the old page; live
  toasts hidden in the screenshot only).

**Files / backups.** New: `test/ui-alerts-s8.test.js`. Changed: `public/alerts.html`, `test/ui-qa.test.js`, this
doc, the TASKS.md T105 row, PROGRESS-S2.md, MAILBOX.md (one line). Backups in `backups/t105-alerts_2026-10-12/`.
No backend file touched, no restart, nothing committed.

## T106 Account risk panel

**Spec.** PROMPT-OPTION-SYSTEM.md Phase 6: one risk module — max daily loss ₹, max open trades, max trades/day,
stop after 2 consecutive losses, one position per underlying; persisted; read-only first. Paper only.

**Gap check (2026-10-12).** No page showed the Phase 6 risk module. `home.html` ("Risk limits used") and
`command-pro.html` read `/api/risk`, which covers only the SENSEX/NIFTY directional engines (capital × daily-loss
%, engine streak, env MAX_TRADES_PER_DAY) — not the five `risk.*` rules, not the 13 paper books, not
one-per-underlying. `/api/risk/status` is the risk guard / kill switch config. `readiness.html` is broker/live
gates. `risk-module.js` (status / canEnter) is **not mounted** on the server (`/api/risk-module/status` → 404;
system-map.js already says "Not mounted").

**Where.** `/option-system.html`, right column, above the change log — the five limits are the `risk.*` settings
edited on that same page, and canEnter's default scope `own` is the option system's own trades. On a phone (≤1100
px, one column) the card is first, the settings table and change log follow.

**What it shows** (`public/js/risk-panel.js`, pure functions + a small browser loader):

* Four numeric rules: value / limit, bar, state. Daily loss reads `₹-893 / ₹-10,000` (₹, English digits, Indian
  grouping, sign before digits); counts read `37 / 3`.
* **HIT** = the backend's `rules[k].wouldBlock === true` only. **NEAR** = not HIT and ≥ 70 % of the backend
  limit (daily loss: −current ÷ limit; a profit day = 0 %). **OK** below. `current` or `limit` null → "—", no bar.
  (NEAR is the one page-side calculation; the 70 % line is not a backend field.)
* One per underlying: on/off from the limit, the open underlyings with counts (`BANKNIFTY ×1, NIFTY ×34, …`),
  HIT from wouldBlock; empty map → "no open underlying".
* Would block new entry: only from a canEnter answer (`allow` false → yes + reasons). Without the route:
  "— canEnter not exposed". `status.anyWouldBlock` is shown separately and labelled as such.
* Scope: COMPLETE / **PARTIAL** + every book from `perSource` (`*` = open positions not persisted, tooltip has
  closed/open per book). PARTIAL when scope = own (other books not counted), `openUnknown` non-empty, daily-loss
  `partial`, or an unreadable ledger — each reason printed. Never summed silently.
* "not enforced — display only" from `enforced:false`; asOf; config source. Scope select (account | own) and the
  underlying select for canEnter are GET view choices only.
* Endpoint missing / non-JSON → "risk data unavailable" + the HTTP status + a note that home's card is the
  SENSEX/NIFTY-only `/api/risk`. `ok:false` → the backend error. canEnter is asked only when status exists (one
  404 per 60 s poll, not two).
* No POST, no method, no order, no enable control; catches through `agCatch`; every API string escaped.
* `?riskFixture=1` renders `public/js/fixtures/risk-module-status.json` (captured 11:19 IST with
  `node risk-module.js`, read-only) with a FIXTURE badge — for screenshots/review only.

**Live today.** "risk data unavailable — GET /api/risk-module/status answered HTTP 404". The fixture (real
ledgers, 11:19) shows: daily loss ₹-893 / ₹-10,000 OK; open 37 / 3 HIT; trades 39 / 6 HIT; losses in a row
2 / 2 HIT; one-per-underlying HIT (NIFTY ×34, SENSEX ×2, BANKNIFTY ×1); PARTIAL (strangle-engine, trend-ride-engine
open not persisted). Scope `own`: all 0, nothing blocked.

**API request (MAILBOX 2026-10-12 11:22, S2 → S1).** `GET /api/risk-module/status?scope=account|own` → status()
verbatim; `GET /api/risk-module/can-enter?underlying=U&scope=own` → canEnter with `record:false` (a GET must not
write the decision counters).

**Tests / checks.**

* `test/ui-risk.test.js` (new, 43): ₹ / count formatting; NEAR at exactly 70 %, OK at 69.98 %, HIT only from
  wouldBlock (9 / 6 without it = NEAR); null → "—"; PARTIAL for own / openUnknown / partial / unreadable,
  COMPLETE otherwise; fixture panel values; canEnter yes / no / "—" / not exposed; unavailable + error text;
  escaping; source has no POST / method / order / enable, catches via agCatch; page wiring.
* All 25 `test/ui-*.test.js`, `test/perf-budget.test.js` (47), `test/risk-module.test.js` (81) pass.
* Headless Chrome/Edge, live + fixture, 1366x768 and 390x844: page scroll 0 (attempted); 0 non-GET requests;
  console only the favicon 404 and the expected `/api/risk-module/status` 404 (live). Screenshots
  `reports/ui/2026-10-12/t106-{live,fixture}-{1366,390}.png`.

**Files / backups.** New: `public/js/risk-panel.js`, `public/js/fixtures/risk-module-status.json`,
`test/ui-risk.test.js`. Changed: `public/option-system.html`, this doc, TASKS.md T106 row, PROGRESS-S2.md,
MAILBOX.md (one line). Backups in `backups/t106-risk_2026-10-12/`. No backend file touched, no restart, nothing
committed.

## T107 Paper vs backtest + learning

**Spec.** PROMPT-OPTION-SYSTEM.md Phase 5 (paper vs backtest gap reported for fill, slippage and win %; a gap
over 20 % means investigate), Phase 8 (after 200 outcomes: win rate / avg R per factor, score bucket and signal
family; weight or gate changes are proposed with evidence, never auto-applied, the owner approves), section 6
Learning log.

**Gap check (before building).**

| Page | What it has | Paper vs backtest? | Learning progress? |
|---|---|---|---|
| readiness.html | live-trade / reco gates from /api/readiness | no | no |
| iv-oi-ema.html | 9 spec tabs; REVERSAL STATS = backtest + rolling paper for the reversal family only | reversal only, no fill / slippage gap | no |
| quant.html | /api/quant metrics | no | no |
| strategy.html | chain + PoP seller | no | no |
| option-system.html | settings + account risk (T106) | no | no |
| alerts.html | day summary (outcomes per rule, today only), scorecard (backtest of alerts) | no paper side | no cumulative n |
| dashboard.html | "Has this ever worked?" (paper and backtest per engine, different engines) | no fill / slippage gap per family | no |

Backend (read only): no endpoint compares paper with backtest, and no endpoint aggregates the learning log.
alerts-engine writes `data/alerts-engine/learning.jsonl` (913 rows on 2026-10-12, per rule: maxMult,
minutesTo2x, hitSL30) but serves only one day's summary. validation-harness.js has a paper-vs-backtest Sharpe
check, not mounted and not per family. `/api/signal-paper/status` is a different engine (index credit spreads).

**Where.** `/iv-oi-ema.html`, new tab **LEARNING** after the nine §5 tabs (deep link `?tab=learning`). This is
the option system's own page, and its tab area already scrolls inside the frame, so the page itself does not scroll.

**What it shows (public/js/learning-panel.js, read only).**

1. *Paper vs backtest per signal family*: n paper / backtest, then for each of Fill, Slippage and Win % the
   value "paper / backtest" and the gap. The gap is the backend's `gapPct[metric]`. The page subtracts nothing.
   A missing gap shows "—" with the tooltip "backend sent no gap". A gap over `gapLimitPct` (default 20) is red,
   and the row gets a red **investigate** chip, which sits next to the family name so it stays visible when the
   table scrolls sideways. Exactly 20 is not flagged. A side with n < `minN` (30) shows "—", and so does that
   metric's gap, with no flag.
2. *Learning progress*: one card per family with outcomes n / `minOutcomes` (200) and a bar. Below 200 the card
   says "no weight proposal until 200 outcomes". Proposals the backend sends early are **not drawn**, only counted
   ("1 sent, not shown before 200"). At 200 or more, each backend proposal is listed with the label
   "proposal — owner approves, never auto-applied", plus what, from → to, evidence and n.

The view has no button, input, form or select, and no POST. It also has no apply, approve or enable control.
Every API string is escaped.

**Live (2026-10-12 11:31).** `GET /api/iv-oi-ema/learning` returns 404, so both sections show **unavailable**
and name the endpoint that was asked for. Nothing is guessed. `?tab=learning&fixture=1` loads
`/js/fixtures/learning.json`, a hand-made sample that is NOT live, and shows a FIXTURE badge. In the sample, the
EMA row is flagged (win −26.4 %, slippage +29.2 %), reversal paper n=12 shows "—", mismatch has no gap, and
2X/5X is at 233/200 with one proposal.

**API request (MAILBOX 2026-10-12 11:30, S2 → S1).** `GET /api/iv-oi-ema/learning` →
`{ok, asOf, gapLimitPct, minN, minOutcomes, families[]{id, label, paper{n, fillPct, slipPct, winPct, src},
backtest{n, fillPct, slipPct, winPct, src}, gapPct{fill, slip, win}, investigate?, outcomes{n, src},
proposals[]{what, from, to, evidence, n}}}`.

**Tests / checks.**

* `test/ui-learning.test.js` (new, 43). Covers: the defaults; a gap over 20 % flagged, 20 % not, 20.1 % flagged;
  no backend gap → "—"; the script never subtracts; n < 30 on either side → "—" with no flag (even with a 150 %
  gap); n = 30 shown; 118/200 withholds proposals, 200 shows them; the fixture rows; unavailable (404, error,
  null); escaping of label, id, src, asOf and the proposal fields; no control and no POST; agCatch; page wiring;
  load() fixture switch, 404 and network error.
* `test/ui-ivoiema-tabs.test.js`: the nine spec tabs stay first and in order, and LEARNING is the only extra
  tab (68 pass).
* All 26 `test/ui-*.test.js`, `test/perf-budget.test.js` (47) and `test/iv-oi-ema.test.js` (199) pass.
* Headless Edge, live and fixture, at 1366x768 and 390x844: page scroll 0 (attempted, both axes). 0 non-GET
  requests. The console shows only the favicon 404 and the expected `/api/iv-oi-ema/learning` 404 (live).
  Screenshots: `reports/ui/2026-10-12/t107-{live,fixture}-{1366,390}.png`.

**Files / backups.** New files: `public/js/learning-panel.js`, `public/js/fixtures/learning.json`,
`test/ui-learning.test.js`. Changed: `public/iv-oi-ema.html` (tab, `#lnPanel`, CSS, script tag),
`public/js/iv-oi-ema-view.js` (renderLearning, lnPane; LEARNING never calls `/boards/learning`),
`test/ui-ivoiema-tabs.test.js`, this doc, the TASKS.md T107 row, PROGRESS-S2.md and MAILBOX.md (one line).
Backups are in `backups/t107-learning_2026-10-12/`. No backend file was touched, there was no restart, and
nothing was committed.

## T108 strategy.html vs its prompt

2026-10-12 12:03–12:17, S2. Spec: `PROMPT-strategy-ui-redesign.md` (all of it) plus `PROMPT-FULL-UI-UPDATE.md`
Part B (honesty) and Part C (strategy row). That prompt is older than the current UI kit, so the page keeps using
`tokens.css`/`app.css`/`ui-kit.js`/`fit.js`/`rail.js` and no new design system was made. Its "commit", "server.js"
and Telegram instructions were ignored. Edited files: only `public/strategy.html` and the new
`test/ui-strategy.test.js`.

**How the gap was checked.** Each item was checked live in headless Edge (`puppeteer-core`, :3000) at 1366x768
and 390x844, in both dark and light. The check tried to scroll the page, read the computed tokens and contrast,
pressed Enter and ↓ on the ATM premium, loaded each preset, and recorded every console error, every HTTP ≥ 400
and every non-GET request. Before screenshots: `reports/ui/2026-10-12/t108-before-{dark,light}-{1366,390}.png`.

**API errors (T31 note).** None were seen today. `/api/options/chain?instrument=NIFTY|SENSEX|BANKNIFTY` and
`/api/nifty|banknifty|sensex` all returned 200. BANKNIFTY's chain was slow (3.1 s) and `/api/nifty` took 1.2 s.
The only error on the page is `/favicon.ico` 404, which every page shows. The 404/500s T31 saw were backend
(S1), either around the restart or transient, and not the page. No API request was needed, so MAILBOX has no line.

**Gap table** (P = present, ½ = partial, M = missing; "now" = after T108)

| Requirement (prompt §) | Before | Now | Evidence / what changed |
|---|---|---|---|
| §2 14 contract IDs, 3 endpoints, pop/sell payload, state model | P | P | test: all 14 IDs, 22 other IDs, the only `/api/` strings and the payload regex |
| §2 lot only from `instLot`; null → EXECUTE disabled + `—` | P | P | `__lotRuleSelfCheck()` live: pass, every cell "—", button disabled |
| §3.1 contrast ≥ 4.5 / 3 : 1, light scheme | P | P | live: label 5.77:1, text 15.65:1 (dark); 7.56 / 17.74 (light); tokens.css theme |
| §3.1 type scale, tabular numbers, buy/sell paired with ▲▼ words | P | P | — |
| §3.1 focus ring | ½ | P | the page used `outline/border-color: var(--focus)`, but `--focus` is a box-shadow, so those rules were invalid. Now `box-shadow: var(--focus)` and the hover border uses `--blue` |
| §3.2 three zones, payoff hero, sticky summary | ½ | P | at 1366 the page scrolled **322 px**, PAPER EXECUTE was at y 958–1006 (off screen), and the payoff column was ~270 px wide. Now `main` is the `data-fit` region (page scroll 0), Payoff and Chain stay pinned while the Build column scrolls inside, and the columns are 270–290 / 1fr / 330–360 at 1280–1599 |
| §3.2 phone: stack, collapsible chain, bottom summary | ½ | P | ui-kit's 58 px bottom nav **covered** the summary's 2nd row (BE, R:R, Lots). The bar now sits above the nav and is compact; its height is kept free as `main` margin (`reserveSummary`). Hide/Show chain button (`aria-expanded`), phone only |
| §3.3 ghost example before the first leg | P | P | "EXAMPLE — a short straddle", no ₹ axis |
| §3.3 BE / max P / max L / spot marked, shaded zones, ₹ tooltip | ½ | P | the x-range was a fixed ±7 % of spot, so at 1366 a 400-pt condor was a 1-px spike with labels on top of each other. It now spans strikes + spot + BEs with padding. BE labels are staggered. A max line is drawn only if it lies inside the drawn range |
| §3.3 unbounded said, not clipped | ½ | P | **bug:** a net-SHORT call showed *Max Profit "Unbounded ⚠"* (short straddle/strangle/synthetic bear), when that profit is capped at the premium and the *loss* is what is unbounded. A long call's real unbounded profit showed as a clipped ₹ figure. A short put's max loss was the ±7 % scan value. Now `exactShape()` gets the exact extremes and BEs at 0, each strike and the last ray (the `pnlAt` formula is unchanged). The summary shows "Unbounded ▲" (profit) / "Unbounded ⚠" (loss) / "−₹14,46,250 @0" (short put, with a tooltip). R:R is "—" when one side is unbounded and "<0.01×" for a tiny ratio. The banner names the drawn range and the worst case at index 0 |
| §3.4 sticky header, ATM chip, auto-scroll + Jump to ATM, OI aria, missing OI `—` | P | P | live: header `sticky`, ATM row visible on load. At 330–360 px the chip now sits under the strike instead of over the PE premium |
| §3.4 large taps, add animates, selected stays highlighted | P | P | `.ltp-btn` 38 px, `legIn`, `.selected` + BUY/SELL tag |
| §3.5 legs: toggle action/type, lots live, remove + undo, duplicate | P | P | — |
| §3.5 presets + plain-language risk line | P | P | a preset that drops a leg because it has no premium now **names** that leg (a condor without a wing is a naked strangle) |
| §3.5 feedback: summary flash, "last change" line | P | P | — |
| §3.5 styled loading / error / empty states | ½ | P | the paper result was an `alert()`. It is now an inline, escaped read-out under the button and stays until a leg changes. A chain failure shows the HTTP status |
| §3.6 keyboard: Enter adds, ↑/↓ move, Esc clears | ½ | P | live: after Enter, focus fell to `<body>`, so ↓ did nothing. `renderChain` now puts focus back on the same premium (and does the same after the 15 s refresh) |
| §3.6 aria labels, chart text summary, reduced motion | P | P | — |
| §3.6 Lighthouse ≥ 90 | ? | ? | **Unknown.** Lighthouse was not run (there is no Lighthouse in the repo) |
| Part B 1 null ≠ 0 (premium) | ½ | P | a missing one-sided LTP showed **"₹0.0"** and added a ₹0 leg. Manual add with a blank premium added a ₹0 leg (`prem||0`). Now the chain cell shows "—" and is disabled, `clickLeg` refuses, and manual add refuses |
| Part B 4/5 no GEX, no synthetic bid/ask | P | P | the page shows neither |
| Part B 9 paper everywhere | P | P | one non-GET (`/api/pop/sell`), PAPER EXECUTE (₹0 risk), PAPER ONLY chip |
| Escaping, no silent catch | M | P | `e.message` and the server's `reason` used to go raw into innerHTML. Now `esc()` is used. `.catch(()=>null)` was replaced by `agCatch` (5 tags) |

Summary: 23 items. Before: 13 P, 8 ½, 1 M, 1 Unknown. After: 22 P and 1 Unknown (Lighthouse).

**Not done, on purpose.** The 0.5/1/2-day horizons stay disabled ("not modelled"), because modelling time decay
would change the payoff math and that is out of scope. No new endpoint was added, no IV is shown (so there is no
ESTIMATED flag to show), and no order or execute action was added.

**Tests / checks.**
* `test/ui-strategy.test.js` (new, 51). It cuts the page's own `pnlAt` / `riskShape` / `exactShape` / `ltpOf` /
  `ltpBtn` / `oiCell` / `esc` out of the inline script and runs them in a vm. Exact extremes are checked against a
  brute-force scan of the same `pnlAt` (straddle, strangle, bull spread, condor, long call, short put, synthetic
  bear). It also checks null "—", escaping, the IDs, the 3 endpoints, the one POST and its payload, no order
  action, no `|| 75`, no alert, no silent catch, data-fit, the phone bar, the chain fold, focus, and the payoff window.
* All 27 `test/ui-*.test.js` pass, as do `test/perf-budget.test.js` (47) and `test/dashboard-rule.test.js` (54).
* Headless Edge after the change, at 1366 and 390, dark and light: page scroll 0 on both axes (it was 322 px at
  1366). Nothing overlaps the nav. The payoff canvas ends at 638 px, inside `main` (which ends at 722). 0 non-GET
  requests. The console shows only the favicon 404. Screenshots: `reports/ui/2026-10-12/t108-after-{dark,light}-{1366,390}.png`.

**Files / backups.** Changed: `public/strategy.html`. New: `test/ui-strategy.test.js`. Also updated: this doc,
the TASKS.md T108 row and PROGRESS-S2.md. Backups are in `backups/t108-strategy_2026-10-12/`. There was no
restart and nothing was committed.

## T109 pop.html vs its prompt

Spec: `PROMPT-pop-seller-ui-sensibull.md`, plus `PROMPT-FULL-UI-UPDATE.md` Part B (honesty) and Part C (the pop row).
The older prompt was written before the current UI kit, so the kit (tokens.css, app.css, ui-kit.js, fit.js, rail.js)
was kept. Its instructions to commit or to touch server.js were ignored. Each item was checked live in headless Edge
at 1366 and 390, in dark and light. Every POST except `/api/pop/payoff` (a pure calculation) was **blocked**, and
auto-paper was forced off, so no paper position was created.

Key: P = present · ½ = partial · M = missing · ? = unknown

| # | Requirement | Before | After | Note |
|---|---|---|---|---|
| 1 | §1.1 a 2-leg structure is not called "Iron Condor"; amber SHORT STRANGLE banner | P | P | — |
| 2 | §1.2 Max Loss row is required; UNBOUNDED when undefined | ½ | P | before, any `maxLoss` number the engine sent was printed even for uncovered legs, and a defined structure with no number read "UNBOUNDED". Now (`maxLossCell`): undefined risk is always UNBOUNDED (an engine number shows as ✗), defined risk shows the engine number or **NOT SENT** (amber) |
| 3 | §1.3 unbounded tails drawn leaving the plot | ½ | P | two arrows were always drawn from the window minimum. Now one arrow per **uncovered side** (calls to the right, puts to the left), starting from the curve's end, with the label "no max loss — loss continues" |
| 4 | §1.4 0/26 backtest warning is prominent | P | P | — |
| 5 | Defined-risk test counts wings per side | M (**math bug**) | P | `classify` used "any 2 longs + 2 shorts = defined", so 2 shorts + 2 bought **puts** was called an iron condor while its call side was naked. This is the same class of bug T108 found. Now a short CE is covered only by a long CE, and a short PE only by a long PE |
| 6 | §2 the 13 contract IDs | P | P | — |
| 7 | §2 endpoints unchanged | P | P | the prompt says the curve comes back as `{underlying,pnl}`. The server actually sends `{spot,pnl}`, and the page reads `spot`, which is correct |
| 8 | §2 engine numbers verbatim; reconcile only | ½ | P | the engine now sends `structureType`, `definedRisk` and `riskNote`, and the page ignored them. Now `riskNote` is shown verbatim (escaped). If `definedRisk` disagrees with the legs, a ✗ row says so and the page follows the legs |
| 9 | §3.1 tokens, both themes, tabular nums | ½ | P | the canvas did not redraw when the top-bar (ui-kit) theme toggle was used. A MutationObserver on `data-theme` now redraws it |
| 10 | §3.2 two columns; structure first on a phone | P | P | — |
| 11 | §3.2 sticky context strip | P | P | — |
| 12 | §3.2 compact positions summary on a phone | M | P | the `#ctxBook` chip in the sticky strip shows "3 · ₹6,474 gross" |
| 13 | §3.3 sortable columns | M | P | header buttons with `aria-sort`. Missing values sort last in either direction. The Sort select still works and takes priority again when changed |
| 14 | §3.3 PoP slider with a live count | ½ | P | `scanInfo` showed the engine's total. It now shows "N of 40 candidates ≥ 75% PoP, ≥ ₹20", plus the engine's own floor (`effectiveMinPoP` 78%) |
| 15 | §3.3 helpful empty state | P | P | it now names the cause: "40 strike(s) pass the PoP floor but pay less than ₹20". Live at 12:20 the default min premium of ₹20 hid all 40 candidates (premiums ₹0.5–15 the evening before expiry). The default was left unchanged because it is the owner's choice |
| 16 | §3.3 PoP heat scale | M | M | skipped: cosmetic, and colour alone carries no fact |
| 17 | §3.3 Sell tap target + confirmation | ½ | P | the button now reads "✓ sent" or "blocked", and the reason appears in the inline `#popMsg`. `alert()` was removed. The button carries a row index instead of raw JSON in an attribute |
| 18 | §3.3 styled scanning / error states with retry | ½ | P | there was no retry and the error text went raw into innerHTML. Also, the 5 s refresh wiped the table back to "Scanning…" every time, so rows flickered and a tap could miss. Now "Scanning…" shows only on first load or when the instrument changes |
| 19 | §3.4 rows: legs, credit, max P/L, PoP, BEs, R:R, lot | P | P | credit is per unit, so it now says "/ unit". R:R for undefined risk reads "— (risk unbounded)". Lot is checked ✓/✗ against `instLot` (the registry). DTE comes from the engine |
| 20 | §3.4 one-line verdict | ½ | P | there was no "Defined risk — max loss ₹X". The undefined text said "lose far more than the **₹21.7** credit", but that figure is per unit, so it understated the stake 65×. It now uses the engine's ₹ collected (`maxProfit`, e.g. ₹1,414) |
| 21 | §3.4 confirm step for undefined risk | P | P | the wording now includes "I understand this can lose more than the credit" |
| 22 | §3.5 profit/loss zones, BE guides, spot marker | P | P | — |
| 23 | §3.5 max-profit / max-loss guides with ₹ labels | M | P | MAX +₹ is drawn at the engine's maxProfit. MAX −₹ is drawn only for defined risk; if the level is outside the ±4% window, the chart says so instead of moving it |
| 24 | §3.5 hover P&L in ₹ and % | ½ | P | the % is "of the credit collected" (engine maxProfit). There is no % when maxProfit is missing |
| 25 | §3.5 T+0 vs expiry, labelled | ½ | P | the API has no T+0 curve, so the chart is labelled "expiry only (no T+0 from the API)" and no T+0 line is faked |
| 26 | §3.5 screen-reader text summary | ½ | P | `.sr-only` is not defined in tokens.css or app.css, so the summary and the table caption printed on screen. The page now defines it |
| 27 | §3.6 position card with paper CLOSE | ½ (**math bug**) | P | CLOSE sent `exitPremium: 0`, so the server booked (entry − 0) × qty: **the whole credit as profit** on every manual close, at any market price. The page now asks for the exit premium; a blank cancels. The payload shape is unchanged. The result is shown with "gross, charges not applied" |
| 28 | §3.6 undo after CLOSE | M | M | the API has no reopen, so it was not built |
| 29 | §3.6 credit at risk + naked-short flag | ½ | P | an aggregate amber banner "N undefined-risk open position(s)". A book row whose `lotSource` is not the registry gets a badge (live: 2 rows are `caller-supplied`, one of them a SENSEX 23,600 CE at lot 65) |
| 30 | §3.6 "gross" P&L label | P | P | — |
| 31 | §3.7 keyboard, focus ring, aria, reduced motion | P | P | — |
| 32 | §3.7 Lighthouse ≥ 90 | ? | ? | not run (there is no Lighthouse in the repo) |
| 33 | Part B1 null ≠ 0 | ½ | P | a null PoP or premium used to fail the filter by accident. It is now excluded explicitly and sorts last. A missing lot shows "—" |
| 34 | Part B2 PoP "≥99%", never a bare 100% | ½ | P | the slider's max was 100, so the label read a bare "**100%**". Max is now 99, labelled "≥99%" |
| 35 | Part B6 lot from the registry | ½ | P | the page uses the engine's lot (taken from the registry server-side), checks it against `instrument-meta.js` and shows ✓/✗. There is no literal lot |
| 36 | Expiry from the backend, no hardcoded weekday | P | P | only `daysToExpiry` from the engine. No weekday name in the code (tested) |
| 37 | Part B9 paper only | P | P | no new action; both sell payloads keep `paperOnly: true` |
| 38 | escaping, no silent catch | M | P | `esc()` is applied to every server or exception string. 10 `catch(_){}` were replaced by `agCatch('pop.*')` |
| 39 | current value per open position | M | M | the API sends no LTP. Requested from S1 in MAILBOX 12:30 (`/api/pop/status` ltp/ltpAt/mtm; optional payoff `curveT0`) |
| 40 | No page scroll at 1366 / 390 | P | P | page scroll 0 on both axes, in both themes |

Summary: 40 items. Before: 15 P, 16 ½, 8 M, 1 Unknown. After: 36 P, 3 M (heat scale and undo skipped on purpose, LTP
waiting for the API) and 1 Unknown (Lighthouse).

**Not changed, on purpose.** AUTO PAPER defaults to ON. Opening the page can therefore place an auto paper structure
(it is de-duplicated per day and skipped while that instrument has an open position). This behaviour existed before
T109 and the task forbids changing actions, so it is flagged here for the owner instead. The engine's
`buildIronCondor` still returns two legs, and P&L is still gross. Both are engine fixes and need separate approval.

**Tests / checks.**
* `test/ui-pop.test.js` (new, 49). It cuts the page's own `classify` / `maxLossCell` / `lotCheck` / `popTxt` /
  `sliderTxt` / `pfPct` / `cmpBy` / `esc` out of the inline script and runs them in a vm. It checks: the strangle is
  UNBOUNDED; the 4-leg condor shows the engine's max loss; wrong-side wings count as UNDEFINED; a lying engine
  maxLoss gets a ✗; no bare 100%; registry lot ✓/✗; no weekday; IDs; the 5 endpoints; paperOnly; no
  `exitPremium: 0`; no alert; no silent catch; null "—"; escaping.
* All 28 `test/ui-*.test.js` pass, as do `test/perf-budget.test.js` (47) and `test/dashboard-rule.test.js` (54).
* Headless Edge at 1366 and 390, dark and light: scroll 0/0, all 13 IDs present, 0 bare "100%". The console shows
  only the favicon 404 and no `[caught]` warnings. 0 non-GET requests other than payoff. The in-page 4-leg and
  wrong-wing payloads render as described above. Screenshots: `reports/ui/2026-10-12/t109-{before,after}-{dark,light}-{1366,390}.png`,
  `t109-after-*-1366-{table,payoff}.png`, `t109-after-ic4-dark-1366.png`, `t109-after-wrongwings-dark-1366.png`.

**Files / backups.** Changed: `public/pop.html`. New: `test/ui-pop.test.js`. Also updated: this doc, the TASKS.md
T109 row, PROGRESS-S2.md and MAILBOX.md (one line). Backups are in `backups/t109-pop_2026-10-12/`. There was no
restart and nothing was committed.

## T110 greeks.html vs its prompt

Spec: `PROMPT-greeks-tab-v2.md` (context: `PROMPT-greeks-pnl-tab.md`), plus `PROMPT-FULL-UI-UPDATE.md` Part B (honesty) and
Part C (the greeks row). The older prompt predates the current UI kit, so the kit (tokens.css, app.css, ui-kit.js,
rail.js, fit.js) was kept; its instructions to commit, touch server.js or add a hand-written nav were ignored (rail.js
already lists "Greeks → P&L"). Each item was checked live in headless Edge at 1366 and 390, dark and light, against the
running bot. The only POST the page makes is `/api/strategy/payoff`, a pure calculation; no order action exists.

Key: P = present · ½ = partial · M = missing · ? = unknown

| # | Requirement | Before | After | Note |
|---|---|---|---|---|
| 1 | §1 single page, instrument-meta.js, reachable from nav | P | P | rail.js entry `/greeks.html` |
| 2 | §1/§7 no order / execute / sell action | P | P | test: no `/api/pop/sell` or `/api/pop/close`, one POST only |
| 3 | §2 endpoints: chain, prefill, payoff, pop/status, vix; never the hardcoded-delta analytics | P | P | `/greeks-matrix` is listed in the prompt but not needed (the chain carries the same per-strike Greeks); not added |
| 4 | §2 TD-2 sequenced fetches | P | P | — |
| 5 | §3.1 bsm / 15.00 / 14.00 / 12.00 IV flagged ESTIMATED | ½ | P | IV **0** (live: prefill 22000 CE) counted as a feed reading; now NO IV + estimated |
| 6 | §3.2 vega single-sourced, unit stated | P | P | board = engine ₹ per +1 vol point; chain = per unit /1.00 vol, never summed |
| 7 | §3.3 theta per day, sign verified on a known long | P | P | test: engine long call θ < 0, short θ > 0 |
| 8 | §3.4 unresolved zero Greeks → "—" | ½ | P | rule only fired at ltp ≤ 0.5; live NIFTY 20050 CE (ltp ₹2,589, deep ITM) came back 0/0/0/0 and printed Δ 0.00. Now all-four-zero = unknown at any premium |
| 9 | §3.5 no ivPercentile / ivRank | P | P | — |
| 10 | §3.6 no GEX / gamma wall / dealer gamma | P | P | — |
| 11 | §3.7 lot from registry only | ½ (**math bug**) | P | the page never SENT the lot; the server fell back to `meta.lotSize || 1`, so ₹ Greeks could silently be per-unit while the strip said "lot 65". Now `lotSize` is sent and an engine/registry mismatch blocks the ₹ board (✗) |
| 12 | §3.8 VIX real or "unavailable" | P | P | — |
| 13 | §4.1 net Greeks with ₹ meaning, theta green/red | P | P | — |
| 14 | units labelled per-unit vs position | ½ | P | board says "position totals (per-unit × side × lots × lot)"; legs header "Premium ₹/unit"; chain says "per unit, LONG-option convention — selling flips the sign" |
| 15 | short-leg Greek signs | P | P | engine: SELL multiplies by −1 × lots × lot (short call Δ < 0, short θ > 0, ν < 0). Added a per-leg "Δ pos ₹/pt" column (chain Δ × side × lots × lot) so the short sign is visible |
| 16 | §4.1 verdict wording | ½ (**sign bug**) | P | "a rise in IV costs **+₹8**" and "costs about **−₹8**" (sign on a cost); "direction-neutral" compared ₹/point with ₹/day. Now unsigned costs, and neutral = a 0.5 % move via Δ is less than one day of θ |
| 17 | §4.1 estimated input → verdict says so and **stops** | ½ | P | it said so, then gave the full seller/buyer reading anyway |
| 18 | gamma display | ½ | P | `toLocaleString` capped at 3 decimals (−0.0010 → −0.001, 0.0004 → 0); fixed 4 dp |
| 19 | §4.2 scenario grid, estimate labelled, no heatmap of mined outcomes | P | P | — |
| 20 | §4.2 cell basis | ½ | P | Today/+1 day are Taylor **change from now**, before charges; At expiry is vs the leg premiums with charges subtracted (`costsApplied`). Both now labelled |
| 21 | §4.2 "IV does not rise more than Y" | M | P | θ ÷ \|ν\| = vol points that erase one day of decay (live: 23.8) |
| 22 | missing premium → "—" | M (**math bug**) | P | chain ltp null/0 printed "₹0.0" and added a ₹0 leg; a book row with no premium became 0 (`Number(p.premium)||0`), and the engine prices 0 → full-intrinsic curve, net premium, PoP all wrong. Now premium = null → NO PREMIUM badge, net premium/max P/L/PoP/At-expiry column/breakevens/curve read "—" or "withheld"; Greeks stay (premium-independent) |
| 23 | §4.3 chain table, IV + source badge, ATM anchored, decay-rich label | P | P | — |
| 24 | §4.4 payoff, BE, spot, unbounded tails off-plot | P | P | — |
| 25 | §4.4 max-profit / max-loss guides | M | P | at the engine's number, bounded side only; outside the window it is stated, not moved |
| 26 | §4.4 explainer | P | P | — |
| 27 | §5 both themes; canvas follows the top-bar toggle | ½ | P | MutationObserver on `data-theme` (same gap as T109) |
| 28 | §5 loading / error / empty explicit | ½ | P | a failed request looked like "Chain unavailable"; now "request failed (HTTP n) — Refresh" for chain, book and payoff |
| 29 | §6.7 naked short shows UNBOUNDED | P | P | — |
| 30 | B.2 PoP never a bare 100 % | ½ | P | live showed 99.9 %; now "≥99%" |
| 31 | escaping of server strings | ½ | P | `reason`, `maxLossLabel`, `netType`, `ivSource` (was pasted into an `onclick`); the chain button now passes only strike + type |
| 32 | no silent catch | M | P | 5 `catch(_)` → agCatch (theme storage ones carry a `why`) |
| 33 | book qty not a whole number of registry lots | M | P | QTY badge with lotSource (live SENSEX row is `caller-supplied` lot 65) |
| 34 | no page scroll at 1366 / 390 | P | P | scroll 0/0 in all four runs |
| 35 | §5 Lighthouse ≥ 90 | ? | ? | not run |

Summary: 35 items — before 18 P / 11 ½ / 5 M / 1 ? → after 34 P / 1 ? (Lighthouse).

**Math bugs found (same classes as T108/T109).** (1) Missing premium priced as ₹0 (chain and book). (2) Lot not sent →
server `|| 1` fallback could put every ₹ Greek on a per-unit scale. (3) Sign text on costs, and a ₹/pt vs ₹/day
comparison. The engine's Greek signs themselves are correct (BUY +1, SELL −1, × lots × lot).

**API request (MAILBOX 12:47).** Exact scenario cells instead of a Taylor estimate, and per-leg engine Greeks with an
`ivAssumed` flag (the engine silently uses IV 12 when a leg has none).

**Tests / checks.** `test/ui-greeks.test.js` (new, 58): page functions cut from the inline script run in a vm on a stub
DOM, fed by the real `payoff-engine.buildPayoff` — short-leg signs (engine and rendered), legPosGreek and 2-lot / lot-65
scaling, missing premium "—" everywhere, units, all-zero/IV-0/placeholder flags, ≥99 %, lot mismatch, escaping, 20 IDs,
endpoints, one POST, no silent catch, no literal lot. All `test/ui-*.test.js`, `perf-budget` (47), `dashboard-rule`,
`greek-provenance` and `payoff-engine` pass. Headless Edge 1366/390 dark+light: scroll 0/0, console only the known
favicon 404, 0 `[caught]`. Screenshots: `reports/ui/2026-10-12/t110-{before,after}-{1366,390}-{dark,light}.png`,
`t110-scenario-1366-{dark,light}.png`, `t110-nopremium-1366-dark.png`, `t110-nopremium-390-light.png`.

**Files / backups.** Changed: `public/greeks.html`. New: `test/ui-greeks.test.js`. Also updated: this doc, the TASKS.md
T110 row, PROGRESS-S2.md, MAILBOX.md (one line). Backups: `backups/t110-greeks_2026-10-12/`. No restart, nothing committed.

## T111 Money-math audit

2026-10-12 13:02–13:30, S2. This audit checked every other public page that computes or shows money for the bug
classes T108/T109/T110 found. It also checked two more things: P&L sums that skip a null book without saying
PARTIAL, and order or close POSTs that send a 0 or a guessed price.

**How it was checked.**
* The code paths were read for every page under `public/` that matches premium, pnl, P&L, maxLoss, breakeven, lot or ₹
  (35 pages, three of them retired).
* The live engines were probed. `POST /api/strategy/payoff` was called with a short straddle, a long call, a short
  put, wrong-side wings and a ₹0 leg. `/api/strangle/status`, `/api/quant`, `/api/agents(/trades)`,
  `/api/nifty/position` and `/api/payoff/prefill` were read.
* Each changed page was opened in headless Edge at 1366 and 390. **Every non-GET was aborted** except the pure
  calculation `/api/strategy/payoff`.
* The BUY and EXIT POST bodies were verified in the page with a mocked `fetch`. No live order, close or enable control
  was clicked.

Key: **clean** = no instance found (or the class does not apply) · **fixed** = page fixed in T111 · **backend** = the
wrong value comes from the API, so the page shows "—" or a warning and S1 got a MAILBOX line.
Columns: A = net-short profit shown unbounded, or a long call's profit clipped · B = missing premium/price as ₹0 ·
C = POST with a 0/stale/guessed price · D = defined risk not judged per side · E = a number printed as max loss
for a naked short · F = per-unit shown as position ₹ · G = guessed lot (`||1`, literal) · H = bare 100 % PoP ·
I = sum skips a null book without PARTIAL · J = silent catch on money data.

| Page | A | B | C | D | E | F | G | H | I | J |
|---|---|---|---|---|---|---|---|---|---|---|
| payoff.html | **fixed** + backend | **fixed** + backend | clean | **fixed** | **fixed** | clean | **fixed** | **fixed** | clean | **fixed** |
| trade.html | clean | **fixed** | **fixed** + backend | **fixed** | **fixed** | **fixed** | clean | clean | **fixed** | **fixed** |
| dashboard.html | clean | **fixed** | **fixed** + backend | clean | clean | **fixed** | **fixed** | **fixed** | **fixed** + backend | **fixed** |
| quant.html | clean | **fixed** | clean | clean | clean (null shown "—") | clean | clean | **fixed** | **fixed** + backend | **fixed** |
| strangle-monitor.html | clean | **fixed** | clean | **fixed** | **fixed** | **fixed** | clean | clean | **fixed** (legacy rows flagged) | **fixed** |
| home.html | clean | **fixed** | clean | clean | clean | clean | clean | clean | **fixed** | clean |
| agents.html | clean | **fixed** | clean | clean | clean | **fixed** | clean | clean | clean | **fixed** |
| pattern-signals.html | clean | clean | clean | **fixed** | **fixed** | clean | backend | clean | clean | clean |
| heatmap.html | clean | **fixed** | clean | clean | clean | clean | clean | **fixed** (conf 0 %) | clean | clean |
| signal-heatmap.html | clean | **fixed** | clean | clean | clean | clean | clean | **fixed** (tooltip) | clean | clean |
| fno-2x.html | clean | **fixed** (InfinityX) | clean | clean | clean | clean | clean | clean | clean | clean |
| gamma-blast.html | clean | clean | clean (enable only) | clean | clean (long option) | clean | clean | clean | clean | **fixed** |
| strike-history.html | clean | clean | clean | clean | clean | clean | clean | clean | clean | **fixed** |
| big-multiplier.html | clean | **fixed** (null %) | clean | clean | clean | clean | clean | clean | clean | clean |
| buylow-research.html | clean | **fixed** (hard "+" sign) | clean | clean | clean | clean | clean | clean | clean | clean |
| ami-heatmap.html | clean | **fixed** (−100 % from a missing mult) | clean | clean | clean | clean | clean | clean | clean | clean |
| two-side.html | clean | clean | clean | clean | clean | clean | clean | clean | clean | clean (no catch at all; noted) |
| capture, ai-report, ami-signals, option-watchlist, orb-scanner, ema-scanner, stock, alerts, others | clean | clean | clean | clean | clean | clean | clean | clean (capture `bouncePoP` is clamped to 5–85 server-side) | clean | clean |
| command.html, command-pro.html, chart.html, signals4.html | retired (`type="text/plain"`, never run); not changed |

**What was wrong, page by page (the money bugs).**
* **payoff.html.**
  * A missing LTP was `leg.ltp || 0`, so the leg was priced as a free ₹0 leg. It is now null: the cell shows
    "— no premium" and every ₹ figure is withheld, with the reason given in words. A typed blank or 0 premium is
    also unknown.
  * When the prefill failed, the page guessed **lot 65** (and DTE 3). Both are now null and nothing is priced.
  * A long call's profit was printed as the engine's +35 % curve edge, **₹5,02,695**. It now reads "UNBOUNDED ▲".
  * The max loss is now also judged per side from the legs: net short calls or net short puts give UNBOUNDED, even
    when the engine says bounded. Net long puts show "≥ ₹X".
  * PoP is shown as ≥99% / ≤1%. R:R is "—" when a side is unbounded. Margin and Greeks show "—", not "₹NaN".
* **trade.html.**
  * A missing current price fell back to the **entry** price, which printed a confident +0.0 % and ₹0. SL and trail
    fell back to 0, and the target to a guessed entry × 2.5. All three now show "—".
  * When the server says `stale:true`, the card shows STALE and its age. EXIT then **asks for the exit premium**;
    a blank or 0 cancels. Before this, the server silently booked its stored, stale price. When the price is fresh,
    the body stays `{reason}`.
  * Strangle panel: `credit ₹124.9 · maxLoss ₹75.1 · 1 lot` were per-unit numbers. They now read "credit ₹3,747
    (₹124.9/unit × 1 lot × 30) · max loss ₹2,253".
  * A naked strangle used to print no risk line. It now prints "max loss UNBOUNDED". A condor counts as defined
    only when it has both wings.
  * `netPnl || 0` became "₹—".
* **dashboard.html.**
  * Watchlist BUY:
    * It posted `entryPrice: parseFloat(r.ltp)||0`, so a buy could go in **@ ₹0**.
    * It sent **BANKNIFTY to the SENSEX book** (`/api/position/enter`).
    * It sent and printed `lots: 1`, but both routes ignore that field. The NIFTY route sizes 1–25 lots itself.
    * It now refuses a missing LTP, a quote older than 15 s and any index other than NIFTY or SENSEX. It drops
      `lots`, and the confirm text says the server sizes the position.
  * `MQ_LOT = lotSize || 1` turned "per lot" into a per-unit figure. It now shows "—".
  * Closed-trade check: `t.exit||0`, `t.lot||1` and `t.pnl||0` let a trade with **nothing recorded** pass as
    ₹0 = ₹0 with a green ✓. A null pnl also counted as ₹0 in the total. Now an incomplete row shows "? incomplete",
    and a null pnl makes the total PARTIAL.
  * A failed `/api/agents/trades` read used to show "0 trades, ₹0, MISMATCH". It now shows **UNAVAILABLE**.
  * Condor rows are now checked as a short credit. They were the false "math MISMATCH".
  * When the list is not the headline's set (100 fetched against 131), the page shows PARTIAL and "not the same set".
    Live, it read Σ +₹2,99,130 against a headline of −₹20,000. That is a backend problem (see MAILBOX).
  * PoP shows ≥99%. Signal-paper mtm and net, and the giveback net, show "₹—" when null.
* **quant.html.**
  * Null money printed "+₹0" or "+₹NaN". The hero animated ₹0 under "● LIVE" when a read failed. A failed read now
    shows **STALE**.
  * The "Net P&L" row in the biggest-win card was the all-time total. It is now labelled "All-time net (all engines)".
  * The PAPER-VERIFIED badge now reads **MIXED UNITS** while the strangle book is `calc.mixed`.
* **strangle-monitor.html.**
  * Net credit was printed per unit as if it were position rupees. It is now ₹3,747 with (₹124.90/unit) beside it.
  * A max loss row was added: UNBOUNDED for a naked strangle, ₹2,253 for the condor. An unrealized row was added
    (the engine's number or its reason).
  * A null leg LTP used to throw and blank the page. It now shows "— no LTP".
  * The IV percentile 98 was shown as **9800 %**. The margin read a field that does not exist (`marginRequired`)
    and showed **~₹0**.
  * Legacy (calcVersion ≠ 2) trades carry a "LEGACY ×lot missing" flag.
* **home.html.** Today's total was `(spToday||0)+(riskToday||0)`. It now names the missing book and says
  **PARTIAL**. A signal-paper trade with no pnl is counted as missing, not as ₹0.
* **agents.html.** A null `lastCost` booked the **whole credit as profit**. That figure is now null. Credit and cost
  are labelled /unit. Every money `|| 0` is gone. A failed load now says the numbers are stale.
* **pattern-signals.html.** A naked SELL leg, or the neutral short-strangle pair, showed only "Credit ×lot". It now
  shows **Max loss UNBOUNDED** unless a bought option of the same type covers it.

**Backend findings (MAILBOX 13:30, 4 lines).** These were not patched in the UI.
1. `/api/agents/trades` is capped at 100 rows. It includes the 39 entry-100 rows that the headline leaves out, with
   no flag on them, so it cannot reconcile.
2. `/api/quant` `score.netPnl` adds the strangle book, which is mixed-unit. `positions[].risk` is null for a
   defined-risk condor.
3. The manual `/exit` routes book the stored price when it is stale. The SENSEX manual book records no lot, so
   `/api/pnl` counts those trades as ₹0. `body.lots` is ignored, and NIFTY falls back to `lotSize||65`.
4. `/api/strategy/payoff` reports a clipped maxProfit for a long call, because `unbounded` only describes losses.
   It accepts a ₹0 premium leg, and its straddle label is wrong. `/api/pattern-signals` takes its lot from env with
   a 65/30/20 fallback.

**Tests / checks.**
* `test/ui-money-math.test.js` is new and has 71 checks. It cuts each page's own functions out of the inline
  script and runs them in a vm, using the live engine replies as fixtures:
  * payoff: straddle, long call, wrong wings, condor, short put, PoP, null premium.
  * trade: price state, the exit body, strangle ₹ / UNBOUNDED.
  * dashboard: the BUY plan, the trade check (including the condor row), reconcile UNAVAILABLE / PARTIAL / count gap.
  * quant, strangle-monitor, home, agents, pattern-signals and fno-2x.
  * Two static checks over all of `public/`: no POST body with `exitPrice|exitPremium|entryPrice|premium: 0`, and no
    bare PoP `+ '%'` concatenation.
* All 30 `test/ui-*.test.js` pass, as do `perf-budget` (47) and `dashboard-rule` (54).
* Headless Edge: 0 non-GET requests reached the server, 0 `pageerror`, 0 `[caught]`. The console showed only the
  known favicon 404, the home `/api/api-spend` 404 (S1 route not live yet) and the signal-heatmap AmiBroker
  connection refused. All three are the same as before T111.
* Page scroll: every changed page scrolls 0 at 390. At 1366, payoff (733 vs 714 before), dashboard (812 = 812),
  quant, agents, fno-2x, gamma-blast, big-multiplier and buylow-research **already scrolled before T111**. This was
  measured on the backup copies, so it is not new, and it is left for a layout task.
* Mocked POSTs:
  * dashboard: BANKNIFTY, ₹0 and a 60 s-old quote were refused with 0 POSTs. A fresh quote sent
    `{inst,strike,type,side,entryPrice:80,source}`.
  * trade: a stale price with a blank or 0 answer sent 0 POSTs. "55.5" sent `{reason,exitPrice:55.5}`. A fresh price
    sent `{reason}`.
* Screenshots are in `reports/ui/2026-10-12/`:
  * `t111-<page>-{1366,390}.png` for the 16 pages
  * `t111-payoff-nopremium-1366.png`, `t111-payoff-straddle-1366.png`
  * `t111-trade-strangle-1366.png`, `t111-strangle-monitor-open-1366.png`

**Files / backups.**
* Changed: `public/payoff.html`, `trade.html`, `dashboard.html`, `quant.html`, `strangle-monitor.html`, `home.html`,
  `agents.html`, `pattern-signals.html`, `heatmap.html`, `signal-heatmap.html`, `fno-2x.html`, `gamma-blast.html`,
  `strike-history.html`, `big-multiplier.html`, `buylow-research.html`, `ami-heatmap.html`.
* New: `test/ui-money-math.test.js`.
* Also updated: this doc, the TASKS.md T111 row, PROGRESS-S2.md and MAILBOX.md (4 lines).
* Backups of every touched page are in `backups/t111-money_2026-10-12/`.
* No restart, nothing committed.

---

## T112 ami-heatmap vs its prompt

Date 2026-10-12, S2. Spec: `PROMPT-ami-heatmap-ui.md` plus the ami-heatmap row of `PROMPT-FULL-UI-UPDATE.md` Parts B and C.
The prompt is older than the current UI kit, so the kit was used (tokens.css, app.css, ui-kit.js, fit.js, rail.js).
The prompt's "commit" and "server.js" instructions were ignored. The earlier uncommitted work on this page (T8 ≥99% cap,
T53 contrast, T111 multiplier) is kept.

### Gap table

Checked live in headless Edge at 1366×768 and 390×844, in dark and light, before any change.
Before = before T112. After = after T112.

| # | Prompt requirement | Before | After |
|---|---|---|---|
| 1 | PoP never a bare 100%; "≥99%"; risk-neutral label + tooltip | present (T8) | present |
| 2 | Missing LTP/delta → "—", never ₹0.0/Δ0.00 | **partial**: 152–273 "Δ0.00" on screen. The feed sends delta 0 with gamma/theta/vega all 0 on illiquid strikes, even deep ITM calls (live: NIFTY 20050 CE, LTP 2589.8), so those cells also showed PoP ≥99% in the greenest colour. A tiny real delta (0.00146) also printed "Δ0.00". | all-zero Greeks → unknown (Δ—, PoP —, flat grey); a tiny delta → "Δ<0.01"; a real 0 with any non-zero Greek stays 0 |
| 3 | A side with no quote greyed "no data" | missing | `.nodata` hatched and dimmed |
| 4 | Stale AMI feed shows amber/stale; no fabricated signal | present (badge) | present, and the signals box border turns amber too |
| 5 | No GEX/exposure from OI | present | present (tested) |
| 6 | Kill page-level `overflow:hidden` | **missing**. Its side effect: at 1366 the feeds pushed the bottom ~150 px of every ladder out of sight. | gone. The page is a flex column sized to the space left by the rail, ticker and top bar. It scrolls 0 at 1366 and 390; ladders scroll inside. |
| 7 | Focus model: collapse two, focus one | missing. At 390, three ladders were 130 px each and unreadable. | "All 3 / NIFTY / SENSEX / BANKNIFTY" buttons (saved per browser). A phone defaults to one instrument at full width, which is also the T31 phone alternative: cells stay dense and the ladder is readable. |
| 8 | ATM anchor: highlight, "ATM" chip, auto-scroll, jump control | partial (★ only; the ladder opened at the top strike) | ATM chip, a larger ATM strike, auto-scroll once per instrument, and an "ATM ⌖" button per panel (`jump-{INST}`) |
| 9 | Soft ITM/OTM shading | missing | a 3 px inset marker on the strike cell (CE ITM green on the left, PE ITM red on the right) plus a title. The cell colour still means PoP only. |
| 10 | Light theme | missing (no `data-ui="v2"`) | v2: app.css + ui-kit shell. Light heat ladder capped at .28 (the signal-heatmap T53 rule). The light pin is dark. |
| 11 | tabular-nums | missing | on every price, OI, delta and time |
| 12 | Type hierarchy: ATM row and signal largest | partial | ATM strike .84rem, AMI pill .82rem. Cell type is unchanged (9.4 px at 1366). Enlarging it breaks the map (T31). |
| 13 | OI bar accessible (title/aria with the real number) | missing | `role="img"` and an aria-label/title such as "CE OI 2.1Cr — 85% of the largest CE OI on this chain" |
| 14 | Tooltip: units; missing → "—" | partial (IV "--") | IV "—"; a non-feed IV is "(ESTIMATED · bsm)" (Part B #3). The ltp view marks it "est." |
| 15 | Feeds: newest first, honest empty, each row has time/inst/side/strike/conf/target | partial: the target showed "₹2" for a 2× multiplier, and an absent confidence was blank | target uses the detail card's rule (<10 → ×); confidence "—"; pushed text escaped |
| 16 | Explicit loading/error/empty/stale per fetch | **missing**: "No data" for all three; silent catches; the panel time was the redraw time | "Loading chain…" / "Chain unavailable (HTTP n at hh:mm)" / "snapshot has no strikes" / a note "last refresh failed — showing chain from hh:mm". The panel time is the snapshot's own time and turns STALE (amber) after 60 s or on a failed refresh. Signals feed: "feed unreachable — list kept". |
| 17 | Low/High Alerts feed honest | **broken**: `/api/hl-alerts` is registered twice in server.js and the index-event route wins. The reply has no `alerts`, so the page printed "no H/L breaks yet" all day while 114 events had fired. | a reply without `alerts` → UNAVAILABLE with "—" counts and a plain reason. Unreachable → says so. Index events are NOT relabelled as option breaks. Backend: MAILBOX 13:44. |
| 18 | Changed-cell highlight, respects reduced motion | missing | a one-shot yellow flash on a changed LTP; a static outline under `prefers-reduced-motion` |
| 19 | Keyboard path, focus rings, aria-labels, SR summary | missing | roving tabindex (one Tab stop per ladder, on the ATM CE). ↑/↓ move by strike, ←/→ switch CE/PE, A jumps to ATM, Enter opens the strategy builder (same as a click, no order). Focus shows the tooltip and survives the 5-s redraw. `:focus-visible` rings. aria-label on every cell, jump button and the modal close (now a `<button>`). A screen-reader summary per instrument (`sr-{INST}`). Signal cards are keyboard buttons. |
| 20 | Null "—" in the strips/cards | partial ("--"; VWAP "0.00" shown as a value) | spot/ATM/PCR/MaxPain/ORB/VWAP/AMI card read "—". VWAP 0 = no data. |
| 21 | IDs and endpoints preserved; no order action | present | present: all 70 contract IDs and the 6 endpoints, no new endpoint, no POST (tested). New IDs: `jump-{INST}`, `sr-{INST}`, `focusSeg`, `afState`, `hlState`. |
| 22 | No silent catch | missing (7 silent sites) | all go through `agCatch('amiheat.*')` |
| 23 | Lighthouse a11y ≥ 90 | unknown | unknown (not run) |

### Not done, and why
- The heat-cell font is still 9.4 px at 1366. A bigger font means fewer strikes on screen. The phone focus view is
  where readability was fixed.
- The cell's H/L line can print "+-7.7" when the LTP is outside the session H/L (seen only with mocked data). This
  is the shared `hlBlock` contract with signal-heatmap and was left unchanged.
- NIFTY/SENSEX snapshots took 6.4 s / 9.3 s at 13:40, so those panels show "Loading chain…" for that long. That is
  a backend item (MAILBOX 13:44).

### Tests / checks
- `test/ui-ami-heatmap.test.js` is new and has 52 checks. It runs the page's whole inline script in a vm against a
  stub DOM and checks:
  - PoP and delta: ≥99%, all-zero Greeks, Δ<0.01, ESTIMATED IV.
  - A rendered ladder: no bare 100%, no Δ0.00/₹0.0, ATM chip, one Tab stop, nodata, chg flash.
  - Loading/error/empty states, the snapshot time and STALE, VWAP 0 → "—".
  - H/L: the shadowed shape → UNAVAILABLE, unreachable, and the option shape escaped.
  - The AMI feed: escaping, ×-target and an unreachable feed.
  - Source checks: 70 IDs, 6 endpoints, no POST, no silent catch, the v2 shell, no GEX.
- All 31 `test/ui-*.test.js` pass, and so do `leg-absence` (43) and `perf-budget` (47).
- Headless Edge at 1366 and 390, dark and light: page scroll 0 (both axes), 0 Δ0.00, 0 bare 100%, ATM row visible
  in its ladder, 0 non-GET requests, 0 pageerror. The console shows only the known favicon 404.
- A mocked run (hostile signal text, all-zero Greeks, bsm IV) confirmed the keyboard path: ATM → ↓ → → → focus kept
  after the redraw → ↑. Nothing was injected.
- Screenshots: `reports/ui/2026-10-12/t112-{before,final}-{1366,390}-{dark,light}.png`. The `t112-after-*` files
  are from an intermediate run.

**Files.** Changed `public/ami-heatmap.html`. New `test/ui-ami-heatmap.test.js`. Also updated: this doc, the
TASKS T112 row, PROGRESS-S2.md and MAILBOX.md (1 line). Backup in `backups/t112-amiheat_2026-10-12/`. No restart,
nothing committed.

## T113 oi.html vs Part C

2026-10-12, S2. Spec: PROMPT-FULL-UI-UPDATE.md Part B (honesty standard) and the oi.html row of Part C.
Checked live in headless Edge at 1366×768 and 390×844, dark and light, before any change
(reports/ui/2026-10-12/t113-oi-before-*.png) and after (t113-oi-after-*.png).

**Gap table (before → after).**

| # | Requirement | Before | After |
|---|---|---|---|
| C1 | Keep `/api/oi-change`, `/api/oi-signals`; IDs `pcrGauge`, `buyList`, `sellList`, `hpVal` | present | present (no new endpoint; test checks) |
| C2 | Server `fallback` flag as a visible "estimated data" banner | missing (only " · vs prev close" in the small update text) | `#oiBasis` banner: FALLBACK · ESTIMATED BASIS (Full Day, info), FALLBACK · ESTIMATED (intraday with no snapshot, amber), PARTIAL FALLBACK (N of M strikes), SHORTER WINDOW (oldest snapshot younger than the window asked), SNAPSHOT DIFF, NO CHAIN |
| C3 | "—" for missing ΔOI | missing (`Number(x)\|\|0`, old line 215/230) | missing ΔOI draws no bar and a "—" mark; totals sum only existing values; all-missing → "—" |
| C4 | PCR gauge readable | partial (bar only, no numbers, "--" placeholder, a fake 50/50 bar when no OI) | value + bias + Put %/Call % + dashed 0.8 / 1.2 marks + aria-label; no OI → "—", hatched empty bar |
| C5 | Do not turn OI into GEX | present | present; footnote says OI is a magnitude only (unit unverified) |
| B1 | null ≠ 0 (OI, ΔOI, PCR) | missing | hpVal / gauge / summary / PCR table use "—"; PCR from a zero or missing total is "—" |
| B5 | changeOI 0-as-unknown labelled | missing | banner says "the feed sends 0 for a value it does not have, so a 0 bar can mean unknown" |
| B7 | partial inputs disclosed | partial (static paragraph only) | `#sigBasis`: PREMIUM NOT READ when the reply has `premiumAware:false` (every OI rise read as writing) |
| B8 | stale feed looks stale | missing (LED only; an error wiped the status) | `#oiFresh`: FRESH / SLOW CHAIN n s / STALE nm (> 3 min, the server's CHAIN_FRESH_MS) / STALE · read failed (last data kept, greyed, time shown) / NO DATA / CLOSED |
| B9 | no action looks like an order | partial ("BUY 22350 CE / SELL 22350 PE" text, no label) | INFO ONLY · no order badge + per-idea "not an order" tooltip; no order code on the page |
| — | escaping of server text | missing (buildup, action, type, net label raw into innerHTML) | escaped |
| — | no silent catch | missing (`loadSignals` `catch(e){}`; not-ok left "loading…" forever) | agCatch `oi.load` / `oi.signals`; "signals unavailable — reason" |
| — | no page scroll at 1366/390 | 1366: page scrolled 653 px; 390: 0 | 0 / 0 (region is `data-fit` on desktop too; it scrolls inside itself) |
| B2/B3/B6 | PoP, IV, lot | not applicable (page shows none) | — |

**Honest limits.** The API does not say when the chain itself arrived, so STALE ages the page's own last good
read, and the badge tooltip says so. The server coerces missing values to 0 (`Number(x || 0)`, server.js ≈1617),
so today a missing ΔOI still arrives as 0; the page renders null as "—" once it is sent. Both asked of S1 in
MAILBOX.md (2026-10-12 13:57, T113 API request: `chainAt` / `chainAgeSec`, nullable `changeOI`/`oi`/`volume`/`oiChg`).
Measured: chain reads took 5.6–12.9 s (SENSEX, BANKNIFTY, NIFTY) around 13:50 — the page shows SLOW CHAIN.
Also fixed: a request that returns after the user switched index/window no longer overwrites the newer view;
the footnote no longer says "Spot from Upstox" (retired).

**Tests.** New `test/ui-oi.test.js` (46): banner per basis, null "—" not 0 in chart/hpVal/gauge/summary/table,
real 0 stays 0, STALE/SLOW/read-failed/CLOSED, escaping, signals not-ok/failure, IDs/endpoints kept, no order,
no silent catch, no `Number(x)||0`, no GEX, v2 shell, data-fit. All 31 `test/ui-*.test.js` and perf-budget (47) pass.
Headless 1366/390 dark+light: page scroll 0, no page errors; console only the pre-existing favicon.ico 404.

**Files.** Changed `public/oi.html`. New `test/ui-oi.test.js`. Also updated: this doc, the TASKS T113 row,
PROGRESS-S2.md, MAILBOX.md (1 line). Backup in `backups/t113-oi_2026-10-12/`. No restart, nothing committed.

## T114 dashboard + trade vs Part C

2026-10-12 14:02–14:30, S2. Spec: PROMPT-FULL-UI-UPDATE.md Part B (honesty standard) and the dashboard.html and
trade.html rows of Part C. The current UI kit was used. The prompt's "commit" and "server.js" instructions were ignored.
The uncommitted T111 money-math fixes on both pages are all kept and re-tested: dashboard BUY ₹0/stale guard,
BANKNIFTY refused, PARTIAL totals; trade stale-price EXIT asks for a price, strangle UNBOUNDED.
Checked live in headless Edge at 1366×768 and 390×844, dark and light, before any change
(`reports/ui/2026-10-12/t114-before-*`) and after (`t114-final-*`). Every non-GET was aborted.

**Gap table: dashboard.html (before → after).**

| # | Requirement | Before | After |
|---|---|---|---|
| C1 | Keep panels, IDs, `/api/*` | present | present: all 122 IDs and 43 endpoints of git HEAD (tested). New IDs `posPartial`, `indLive`. |
| C2 | Contrast | present (T53 tokens; v2 light block) | present; new amber states use `--amber` (light #92400e) |
| C3 | Hierarchy | **partial**: the linked readout ran together, e.g. "SPOT22350 CE ₹92.9522350 PE ₹74.1dte" | spaced readouts |
| C4 | ATM anchor | present: ATM row highlighted in chain and quotes, ATM chip in the linked bar | present |
| C5 | Calm overview | present (tabbed; owner chose page scroll 2026-09-21) | kept scrolling; no layout rewrite |
| B1 | null ≠ 0 | **partial**: 11 "--" placeholders on screen (ORB, trade-signal levels, Greeks); "₹null" possible in the linked readout; closed trades showed **"BANKNIFTY undefined undefined"** for condor rows; the open-book **Total P&L showed a bare ₹0 / ₹330 in green with 1 of 4 positions priced** | "—" everywhere (0 "--" on screen); condor rows read "BANKNIFTY CONDOR 57500/57700PE · 58100/58300CE"; the total is amber and tagged "PARTIAL · 1 of 4 priced" |
| B2 | PoP ≥99% | present (T111 `popPct`) | present |
| B3 | Estimated IV flagged | **missing in API**: `/api/option-strike-history` sends `iv` with no `ivSource` | not built (MAILBOX request) |
| B4 | No GEX from OI | **partial**: the trade-plan line printed "GEX <label> skew <n>" | relabelled "OI-positioning <label> · skew" with a tooltip that it is not a dealer-gamma number |
| B5 | Synthetic bid/ask | present: checked server.js; bid/ask come from the feed and are null when absent | present |
| B6 | Lot from registry | present (T111) | present |
| B7 | Partial confluence disclosed | **missing**: the 13-indicator panel showed "VWAP flat", "Volume —", "OBV falling" while the feed sent `vwap:null` and `volume.ratio:0` | a factor with no input is an amber hatched **UNKNOWN** card; the header reads "WAIT · 4/8 aligned · **10 of 13 live**", plus "partial inputs" when a non-WAIT signal rests on dark factors |
| B8 | Stale looks stale | partial (server stale banner, AMI chip). A failed bot-status read left "bot running" on screen. | a failed read shows "bot ? (status read failed)" |
| B9 | Paper everywhere | **partial**: a "● LIVE" chip (the bot process) sat next to "● PAPER" | chip reads "● ON / ○ OFF" with a tooltip; PAPER badge kept |
| — | Escaping | partial (open-book inst/structure/engine/entryAt raw) | escaped (`escH`) |
| — | No silent catch | 5 sites (sparks, bot, bootId, wh/days, Notification) | all go through `agCatch` |

**Gap table: trade.html (before → after).**

| # | Requirement | Before | After |
|---|---|---|---|
| C1 | IDs, endpoints | present | all 26 IDs and 7 endpoints of git HEAD; still exactly 3 POSTs (enter, exit, strangle enable) |
| A | No private nav block | partial (dead `.topnav` CSS) | removed |
| B1 | null ≠ 0 | **partial**: `fmtOI` did `Number(n)\|\|0`, so a missing OI printed "0"; "--" placeholders; `%Chg` "--%"; the strangle config could print "ATM±undefined%"; sizing guessed capital ₹1L | "—"; config "—"; "Sizing @ ₹— (capital not sent)"; assumed rung thresholds labelled |
| B5 | Quotes not presented as real when they are not | **missing**: 39 of 216 NIFTY rows (all ≥1000 pts from ATM) carry the **previous close** as `ltp` (volume 0, no day H/L, e.g. 20050 CE 2589.8). They had an enabled BUY that would post that price. | dimmed, "PREV" tag, %Chg "—", BUY disabled with the reason |
| B8 | Stale feed looks stale | **missing**: no chain time; a failed read showed the raw error unescaped; `r.ok` was not checked; BUY could post from an old read | the ATM label shows "read hh:mm:ss" and turns amber STALE after 15 s or a failed read (rows kept); BUY refuses a read older than 15 s (same limit as the dashboard); the strangle box goes amber STALE on a failed read; the engine's `ledgerCorrupt` / `lastSaveError` are printed |
| B9 | Paper / mode honest | partial: a failed or empty `/api/health` left "PAPER" | "MODE ?" (amber) when the mode is unknown |
| — | Order honesty | the strangle Enable toast said ENABLED even when the server refused | checks `r.ok`; says "NOT changed — HTTP n" |
| — | Escaping | partial (position type raw) | escaped; chain row type normalised to CE/PE |
| — | No page scroll | present (0 at 1366/390) | present |
| B2/B3/B4/B6 | PoP, IV, GEX, lot | not shown on this page | — |

**Not built (no honest API).** IV source on the strike timeline, the chain quote time, and a per-row "traded today"
flag. The page infers no-trade from volume 0 plus no H/L, and ages its own last read. The indicator `missing[]`
is also inferred from nulls. All three are in MAILBOX.md (2026-10-12 14:28, T114 API request).
Seen but left alone: at 390 the dashboard's High/Low levels pane overlaps the strike timeline. The before
screenshot shows the same, so it is pre-existing and left for a layout task. The open book shows pop-seller
"SHORT OPTION" rows whose leg is marked B (buy); that is server data.

**Tests / checks.**
* `test/ui-dash-trade.test.js` is new and has 60 checks. It runs each page's own functions in a vm and covers:
  * trade: `fmt`/`fmtOI` null, `rowState` and `buyCheck` against the live previous-close row, and `renderChain`
    with hostile type text.
  * dashboard: `legPx`, `indUnknown` on the live multiconfirm reply (10 of 13), `tradeLabel` for condors and
    escaping, and `bookTotalLabel` PARTIAL.
  * Both pages: the T111 guards still hold; IDs and endpoints are preserved against git HEAD; no silent catch;
    no new POST.
* All 32 `test/ui-*.test.js`, perf-budget (47), dashboard-rule, dashboard-overview, hl-map-pane, trend-verify and
  dashboard-data pass.
* Headless 1366/390 in both themes:
  * 0 "--", 0 NaN/undefined, 0 bare 100 %, 0 page errors, 0 non-GET requests.
  * The console shows only the known favicon 404.
  * trade.html page scroll is 0 everywhere. dashboard still scrolls; it measures 0 now and then in a background
    tab because of fit.js timing, and a re-run gave 2094.
* Mocked BUY on trade.html with `fetch` wrapped and non-GETs aborted:
  * A fresh live row sent `{type,strike,entryPrice}`.
  * A previous-close row was refused, and so was a 60 s old read.
  * 0 requests reached the server.
* Screenshots are in `reports/ui/2026-10-12/`:
  * `t114-{before,final}-{dashboard,trade}-{1366,390}-{dark,light}.png`
  * `t114-dash-{cmdbar,indicators,openbook}-{dark,light}.png`
  * `t114-trade-{header,nifty-chain,strangle}-dark.png`
  * `t114-after-*` and `t114-recheck-*` are from intermediate runs.

**Files.** Changed `public/dashboard.html` and `public/trade.html`. New `test/ui-dash-trade.test.js`. Also updated:
this doc, the TASKS T114 row, PROGRESS-S2.md and MAILBOX.md (1 line). Backup in `backups/t114-dash_2026-10-12/`.
No restart, nothing committed.

## T115 strike-history, heatmap, pattern-signals vs Part C

2026-10-12 14:30–15:02, S2. Spec: PROMPT-FULL-UI-UPDATE.md Part B (honesty standard) and the
"command / trade / strike-history / heatmap / pattern-signals / health" row of Part C (apply Part A + Part B;
no `Math.random` demo data). The prompt's commit / server.js / Telegram instructions were ignored.
Owner rule received mid-task (14:40): **no inner scrollbars — every page is a normal full-length page**. So
these three pages lost their `data-fit` / `data-fit-phone` regions and inner scroll boxes instead of being
fitted to one screen; fit.js and test/ui-shell.test.js were not touched (T117 owns them).
Checked live in headless Edge at 1366×768 and 390×844, dark and light, before (`reports/ui/2026-10-12/t115-before-*`)
and after (`t115-final-*`, plus `t115-after-strike-cecard-dark.png`, `t115-after-strike-hindsight-dark.png`).
Every non-GET was aborted. The T111 guards on all three pages are kept and tested.

**Gap table: heatmap.html (before → after).**

| # | Requirement | Before | After |
|---|---|---|---|
| A | v2 shell, tokens | present | present |
| B1 | null ≠ 0 | **partial**: `ce.oi \|\| 0`, `changeOI \|\| 0`, `volume \|\| 0`, `parseFloat(iv) \|\| 0`; 12 "--" placeholders; live `/api/nifty` sends `vwap:'0.00'` and `orbHigh:'--'`, shown as "0.00" / "--"; net ΔOI summed missing as 0 and **lost the minus sign** (`fmtOI` takes `Math.abs`) | `num()` keeps null; missing OI/ΔOI/vol/IV print "—" and draw no bar or heat; real 0 stays 0; ORB/VWAP "—"; net ΔOI sums only sent legs, tags "PARTIAL n/m", prints "-" for negative |
| B3 | ESTIMATED IV | **missing** (snapshot carries per-leg `ivSource`, page ignored it) | IV cell amber with "E" + tooltip when `ivSource !== 'feed'` or value is 15/14/12; strip item "IV source": "feed · 200 legs" or "n of m ESTIMATED". Live today every leg is `feed` (388 SENSEX, 216 NIFTY) |
| B4 | No GEX from OI | present | present; OI header tooltip: magnitude only, unit unverified, never summed into GEX |
| B5 | changeOI 0 may be unknown | missing | ΔOI% header tooltip says so |
| B8 | Stale looks stale | **missing**: `lastUpd` was the render clock; a failed read set `chainData = null` and left the old table up with no mark; two `.catch(() => null)` silent catches | `lastUpd` = "read hh:mm:ss · chain Ns old" from the snapshot `timestamp`; STALE after 3 min in market hours; "STALE · read failed" keeps the last table dimmed; agCatch on every catch; a late reply after an index switch is dropped |
| B9 | Paper / not an order | partial (CALL/PUT pill unlabelled) | "INFO ONLY" on the Signal chip ("not an order, not a measured edge"); Confidence tooltip "not a measured win rate" |
| — | No inner scroll | `.main-layout` fixed height + `.chain-side` overflow-y auto + `data-fit-phone` | full-length page; `min-height` keeps the ticker subtraction; only the wide table scrolls sideways at ≤700 px |
| B2/B6 | PoP, lot | not shown | — |

**Gap table: strike-history.html (before → after).**

| # | Requirement | Before | After |
|---|---|---|---|
| A | v2 shell | present | present |
| B1 | null ≠ 0 | **partial**: formatters returned "--"; `fmtPrice(null)` printed **0.00** (`Number(null)` is 0); "IV --%"; capture % 0 with no price | "—" everywhere; null price "—"; "IV —"; capture % "—" |
| B3 | ESTIMATED IV | **missing in API** (`/api/option-strike-history` sends `iv` with no source) | built from the chain the page already used (`/api/options/chain`, per-leg `ivSource`, every 30 s): "IV 14.02% · feed", "ESTIMATED" (bsm or 15/14/12), or "source ?" before the chain is read |
| B5 | Synthetic quotes | bid/ask from the feed (T114 checked) — present; changeOI labelled "Live option chain" | "feed · 0 may be unknown"; a 0 reads "0 (may be unknown)" |
| B8 | Stale looks stale | **missing**: no badge; first read took up to 15.0 s with "Spot --" and no loading text; raw `err.message` into innerHTML; `catch (_) {}` on the ATM lookup | `#shFresh` LOADING / FRESH / STALE nm / STALE · read failed (cards dimmed, last good time named) / CLOSED; loading text says the read can take 10–15 s; error escaped; agCatch |
| B9 | No action looks like an order | **partial**: chart markers "BUY CE / SELL CE" and a "+38.0%" box computed from the whole session | box tagged **HINDSIGHT**, "gross, no costs — not a signal"; markers read LOW / HIGH with a hindsight tooltip |
| — | No inner scroll | three 340 px scroll lists per card (server keeps up to 500 ticks), `data-fit` | newest 12 rows + a "show all N" button that expands in the page |

**Gap table: pattern-signals.html (before → after).**

| # | Requirement | Before | After |
|---|---|---|---|
| A | No private nav block | partial (dead `nav{}` CSS) | removed |
| R | Research verdicts and n shown | **missing** (only "assumed, not backtested" under the bar) | `#psEvidence` banner: candlestick patterns **UNMEASURED, n = 0** (no backtest in the repo, docs/001-D R-10); ORB/afternoon option buying **1,200 trades / 197 days, PF 0.94** (docs/064); Greek-filtered buys **4,608 trials, none survive OOS** (docs/188). Header badges PAPER · EDUCATIONAL and UNMEASURED · n = 0; each card "untested" + "n = 0"; ORB idea tagged "related: PF 0.94 · n 1,200" |
| R2 | No unproven BUY/SELL as an edge | **partial**: legs read "BUY 22350 PE"; table column "Conf 95%"; the 12-day ORB test printed "✓ … a mild edge" for any positive total | legs read "BUY idea" ("untested idea, not an order"); column "Agree /100" ("95/100"); ORB verdict shows n trades, "spot points, no option prices, no costs", "too few days to show an edge" and the 197-day PF 0.94; today's ORB outcome labelled "in-sample" |
| B1 | null ≠ 0 | partial (`money` "--"; `+null` read as 0 for confidence / agreeN / tfRel) | "—"; `fin()` keeps null |
| B6 | Lot from registry | **backend**: lot from env with a 65/30/20 fallback (T111) | ₹ = LTP × `window.instLot(inst)` (instrument-meta.js added); no registry lot → "—"; a differing server lot is flagged |
| B8 | Stale looks stale | **missing**: no `r.ok` check; a failure replaced the cards but left the table; ORB `catch(e){}` silent | "STALE · read failed" + last good time, last cards/table dimmed; "built hh:mm:ss" from `generatedAt`; ORB failure shown; agCatch |
| — | Escaping | **missing** (pattern names, labels, idea, ORB reason raw into innerHTML) | `escH` on every server string |
| — | Wording | "real Upstox OHLC" (retired) | "broker OHLC", "assumed weights, never backtested" |
| — | No inner scroll | `data-fit` wrapper | removed; the table scrolls sideways on phone only |
| B2/B3/B4 | PoP, IV, GEX | not shown | — |

**Not built (no honest API).** Per-signal evidence fields, the registry lot server-side, null ORB/VWAP from
the index endpoints, and option P&L net of costs in the ORB backtest: MAILBOX.md 2026-10-12 15:02 (1 line).
The strike-history `ivSource` field was already asked in T114 (14:28 b); the page now reads it from the chain.
Seen, left alone: the server's `reco.sell.note` says "defined cap" for a naked short CE (the page does not
print `note`; it prints Max loss UNBOUNDED). `/api/option-strike-history` and `/api/strike-chart` took 8–15 s
per read at 14:3x.

**Tests / checks.**
* New `test/ui-three-pages.test.js` (98 checks). Each page's own functions run in a vm against live reply
  shapes: null "—" / real 0, ESTIMATED IV rules, chain-age STALE, PARTIAL net ΔOI with sign, ORB/VWAP "—",
  freshness states, hindsight labels, registry lot, Agree /100, escaping of hostile pattern text, ORB verdict
  wording. Plus: T111 guards, IDs and endpoints of git HEAD preserved, no new non-GET, no silent catch,
  no `data-fit`, no vertical inner scroll region.
* All `test/ui-*.test.js` pass except `ui-shell.test.js`, which fails on the fit.js contract ("region is made a
  containing block"): public/js/fit.js is being changed by T117 and was not touched here. perf-budget: 47 pass.
* Headless 1366/390 dark+light: 0 "--", 0 NaN/undefined/null, 0 bare 100 %, 0 page errors, 0 non-GET. The only
  scrolling elements are the shell's (rail, tabs, ticker) and, at 390, the heatmap / signals table sideways.
  The pages now scroll with the browser (owner rule).

**Files.** Changed `public/strike-history.html`, `public/heatmap.html`, `public/pattern-signals.html`. New
`test/ui-three-pages.test.js`. Also updated: this doc, the TASKS T115 row, PROGRESS-S2.md, MAILBOX.md (1 line).
Backup in `backups/t115-pages_2026-10-12/`. No restart, nothing committed.

## Owner rule 2026-10-12: full-page scroll

**Task:** T117 (S2). **Owner order (2026-10-12 14:40, Gujarati, about a screenshot of /news-panel.html with
scrollbars inside the source cards and the table):** *"design ma scroll bar nai joie, normal full pages show
thavu joie, to sarkhu read kari shakay"* — no scrollbars inside the design; pages show normally at full length
so everything can be read properly.

**What it supersedes.** The one-screen rule of docs/052 (2026-07-28) and the T31 phone path (this doc, "T31
Phone pass"): `public/js/fit.js` measured the space under a page's `[data-fit]` region (`[data-fit-phone]` on a
phone), wrote an inline `max-height` on it and made it scroll inside itself, so the page never scrolled.
docs/052 now carries a "SUPERSEDED 2026-10-12" note at the top.

### The rule as built

1. **The page scrolls; nothing inside it scrolls up/down.** No height cap and no `overflow-y:auto/scroll` on page
   content; no one-screen shells (`height:100vh` / `calc(100vh …)` with the content scrolling inside); no
   `html/body{overflow:hidden}`.
2. **Tables show every row.** A table that fits the width keeps its normal CSS sticky header. A table WIDER than
   the screen sits in a box that scrolls **sideways only** (`overflow-x:auto; overflow-y:hidden` — with the height
   = content, `overflow-y:hidden` cuts nothing). CSS `position:sticky` cannot stick a header to the page from
   inside a sideways-scrolling box, so `fit.js` does it (below).
3. **Overlays may scroll inside themselves** (the shared chart drawer / `UIKit.openChart`, the evidence drawer,
   modals, dropdowns) — they cover the page and are closed with ✕ / Esc.

### fit.js, now (public/js/fit.js — kept, ~57 pages include it)

- **No cropping.** It writes no `max-height` and no inner overflow. `release()` clears any inline cap an older
  copy left behind. `[data-fit]` / `[data-fit-phone]` stay in the markup as plain markers (several backend tests
  owned by S1 assert the marker), but nothing reads them for layout.
- **Sticky header for sideways boxes (`stickHead`).** For every `<table>` with a `<thead>` whose nearest scrolling
  ancestor scrolls sideways but not up/down (and is not inside a `position:fixed` overlay), while the table passes
  under the fixed top bar + ticker (`--workspace-offset`, falling back to `--uik-top-h`), the `<thead>` is moved
  down with `transform: translateY(d)` by exactly the distance it has gone under (clamped so it never leaves the
  table). A transform re-lays nothing out. One `requestAnimationFrame` per scroll; the table list is re-scanned
  (debounced 250 ms) when the DOM changes or the window resizes.
- **One sideways bar at the window foot (`hbar`).** A sideways box's own bar sits at the bottom of the table —
  120,000 px down on opt-watch. While such a box is wider than its content area and its bottom edge is below the
  window, one thin fixed bar (`#agfit-hbar`, 16 px, above the phone bottom nav `--uik-bottom-h`) is shown with the
  box's left/width and kept in step with the box (compare-and-set both ways, so it cannot loop). Horizontal only.
- **Phone (≤600 px).** A `[data-fit]` / `[data-fit-phone]` region scrolls sideways only (what T31's bounded box
  did, minus the height cap), so a wide table does not stretch a 390 px page. The region is made a containing
  block (`:where([data-fit]){position:relative}`, zero specificity so a page's own `position` wins): a static
  sideways box does not clip absolutely positioned descendants — without it greeks.html's sr-only captions zoomed
  the 390 px page out to 469-565 px (measured, A/B against the old script).
- No `setInterval`, no silent catch (routes through `agCatch`), `window.agFit = { mode:'full-page', refit, release }`.

`public/js/ui-table.js` fix: `scroller()` called `document.contains(window)` once a table had no scrolling
ancestor — it threw "parameter 1 is not of type 'Node'" on alerts.html and writing-board.html as soon as their
boxes stopped scrolling. Now `this.sc === window || document.contains(this.sc)`.

### Pages changed (each backed up to `backups/fullscroll_2026-10-12/`)

| Page | Before | After |
|---|---|---|
| news-panel.html | main = 100vh flex column (T52), source cards in a 24vh scrolling strip, feed table `max-height:calc(100vh-290px)`, full text `max-height:420px` | all removed: every source card, every row, every full text at full length; table sideways-only box. **Telegram:** the subtitle said "your Telegram" and the source card "Your Telegram / pasted" (backend name, news-panel.js — S1). Telegram was removed from the program 2026-09-14; the feed today carries only what the owner pastes on the News Speed page (fast-news `tip` rows; `config/fast-news.json` with channels does not exist). The page now shows **"Pasted by you (manual, News Speed page)"** (mapped by source key `your-source`, and any name containing "telegram"), subtitle "…global origins, and items you paste by hand on the News Speed page". |
| ami-signals.html | `.tablewrap` max-height 70vh | sideways-only (1,240 px table) |
| big-multiplier.html, blast-watch.html | `.tw` max-height 520/560 px + six inline `style="max-height:…"` | caps removed, sideways-only |
| oi-panel.html | `.tw` max-height calc(100vh-300px) | removed, sideways-only |
| news-speed.html | four inline `max-height` on `.tw`, `details.ft pre` max-height 320 px | removed |
| greeks.html, strategy.html | `#chainScroll` max-height min(58-62vh, 520-560px) (52vh phone); strategy's payoff + chain zones `position:sticky` | every strike shows; zones `position:static` (a pinned chain taller than the screen would hide its lower strikes); the old "centre the ATM row in the box" step has nothing to scroll and does not jump the page |
| ami-heatmap.html | `.page` = calc(100vh …) shell, each ladder `.hm-scroll{overflow-y:auto}` | page grows to the longest ladder; the A key now scrolls the PAGE to the ATM row; the automatic anchor no longer moves anything |
| signal-heatmap.html | `html{overflow:hidden}`, `.page` 100vh shell, `.hm-wrap` and `.ind-panel` scrolling | override block: ladder then analysis at full height; the "scroll the signal strike into view" step now runs only when the signal strike CHANGES after the first draw (it used to run on every refresh — with page scroll that would yank the reader back every poll) |
| news-diagram.html | `body{overflow:hidden}`, `.grid{height:100dvh}`, every pane body `overflow:auto` | override block: lists at full length; D1/D3 drawings get a fixed box `clamp(340px,56vh,640px)` (their SVG is sized from the box — an auto height would feed back into the drawing) |
| stock.html | `body{overflow:hidden}`, `.app` 100vh shell, `.body{overflow-y:auto}`, `.ag-list` max-height calc(100vh-340px) | normal page, list at full length |
| screener.html | `.wrap` height calc(100vh…), `.region{flex:1;overflow:auto}`, query `textarea` max-height 52 px | min-height instead of height; region sideways-only; textarea `field-sizing:content` (grows with the query) |
| opt-watch.html | `.tw[data-fit]{overflow:auto !important}` — the bounded box was the virtual list's scroller | `.tw{overflow-x:auto;overflow-y:hidden}`; ~3,000 rows still virtual (T68 data-source mode) but driven by the WINDOW scroll (ui-table.js `band()` already reads the window ∩ clipping ancestors): measured 3,006 rows, 52 drawn after scrolling to 30,000 px. A tab change scrolls the page back to the table top only if the reader is past it (was `tw.scrollTop = 0`). |
| option-chains.html | `.split[data-fit]{overflow:hidden !important}` with table and news pane each scrolling | both panes full length; table sideways-only; news heading sticks under the top bar |
| option-system.html | `.scroll{overflow:auto}`, risk panel `max-height:58%` | full length, sideways-only |
| reels.html | `.main` rows `minmax(0,1fr)`, each column `overflow:auto`; `sizeStage()` pinned `<main>` to the screen height | columns full length; the 9:16 stage is still sized to one screen (a player you can see whole) but `<main>` is not pinned |
| universe.html, ema-scanner.html, home.html, iv-oi-ema.html, watchlists.html | `.body{overflow-y:auto}`; `.chlist` 78vh; `.rs-l` 76 px; `.rv-bd-t` 300 px; `.lists` 46vh + `.wrap` 52vh | caps removed |
| ami-feed, master-task, notifications, writing-board | `.tw{overflow:auto}` | sideways-only (sticky header via fit.js) |
| css/app.css | phone `.ag-note{max-height:4.4em;overflow:hidden}` cut iv-oi-ema's note at 390 px | clamp removed |

Not edited here: strike-history.html, heatmap.html, pattern-signals.html (T115 converted them under the same rule
at the same time; only fit.js-level effects reach them, and they measure 0). dashboard.html was already page-scroll
since the owner's 2026-09-21 "NO SCROLL INSIDE A PANEL" override block; untouched.

### Exceptions kept (and why)

| Exception | Why |
|---|---|
| Overlays: shared chart drawer (`.uic-drawer`, `.uic-side`), evidence drawers (news-diagram `#drawer .db`, move-watch `.dr-body`, fo-monitor/option-chains `.detail .dbody`), modals (ami-heatmap `.ami-card2`, dashboard high/low record modal `.stkscroll`, `.ag-modal`), dropdowns (stock `.ac` autocomplete, ui-kit search results `.uik-res`, column picker `.uit-cols`, export menu), notify drawer (`#agn-drawer`, signal-heatmap `.notif-drawer .nd-list`) | They cover the page and close with ✕ / Esc; the owner order allows them. |
| news-diagram `.bzside` | A small floating buzz legend positioned inside the fixed-size D1 drawing; only appears when buzz exists. |
| Wide tables scroll sideways | 18-column opt-watch (1,666 px in 1,056), oi-panel (1,501), option-chains (1,581), news-panel (1,251), big-multiplier, blast-watch, writing-board, alerts: wider than a 1366 screen once the 276 px rail is taken. Sideways only, with the header kept under the top bar and a bar at the window foot (fit.js). On a phone every wide region scrolls sideways. |
| opt-watch virtual rows | ~3,000 rows stay virtual (rendering all would freeze the page), but there is no inner scrollbar: the page scrolls and the rows follow the window. |
| chart-any `#chart`, freechart iframe, system-map | Drawings sized to the window (a chart canvas, a third-party embed, the system diagram) — not scroll boxes. system-map: measured, nothing scrolls and nothing is cut. |
| The rail (`.agrail`) | Navigation, not page content; it may scroll as a rail (rail.js header, 2026-08-24). |
| orb-scanner.html | Was already page-scroll on a desktop (`data-fit-phone` only); its 4,267-row table makes the page ~295,000 px tall at 1366 — unchanged by this task, now the same on a phone. A virtual table there would be a separate job. |

### Measured (headless Edge, `reports/ui/2026-10-12/fullscroll.json`)

Method: every live page (60; login and the six retired pages excluded), 1366×768 and 390×844 (mobile), dark and
light, 3.5 s after load. An element counts as an inner scroll region when `overflow-y` is auto/scroll, it is
visible, and `scrollHeight > clientHeight + 2` (the rail excluded). "Clip" = an `overflow-y:hidden` box holding
text with `scrollHeight > clientHeight + 4`, or html/body hidden with content taller than the window.

| Viewport / theme | Inner scroll regions before → after | Pages with one | Clip before → after |
|---|---|---|---|
| 1366 dark | 62 → **0** | 32 → 0 | 1 → 0 |
| 1366 light | 64 → **0** | 31 → 0 | 1 → 0 |
| 390 dark | 91 → **0** | 49 → 0 | 1 → 0 |
| 390 light | 93 → **0** | 51 → 0 | 2 → 0 |

Known, pre-existing, not caused by this task: alerts.html is 120 px too wide at 390 (234 px before) and 17 px at
1366 — an absolutely positioned element; chart-any's price panel intermittently clips its own absolutely positioned
layers (not text). orb-scanner's full probe times out on its 139k-element DOM; a container-only probe measured 0 at
both widths. news-speed.html still names "Telegram" in its own text (out of this order's scope — the owner asked
about news-panel; listed for a follow-up).

Screenshots: `reports/ui/2026-10-12/fullscroll-news-panel-before-{1366,390}-dark.png` (one screen, scrollbars
inside) and `fullscroll-news-panel-after-{1366-dark,1366-light,390-dark}.png` (full page, 12,185 px at 1366);
`fullscroll-*-after-scrolled-1366-dark.png` for oi-panel, opt-watch and news-panel scrolled 1,600 px — the column
header sits under the top bar; `fullscroll-opt-watch-before-1366-dark.png`.

### Tests

- `test/ui-shell.test.js` — the ratchet is inverted. Removed: the old "fit contract" (cap never cleared, unchanged
  height writes nothing, `if (!region()) return`), the T31 phone-path regexes and "every live page marks a fit
  region", and the "scrolling ≤ 2" part of the recorded T31 phone figure. Added (block "OWNER RULE 2026-10-12"):
  fit.js writes no cap/inner overflow; release(); containing block; phone sideways-only; sticky-head + foot bar;
  overlays and up/down boxes left alone; rAF + debounced re-scan; no setInterval; no silent catch; **no live page
  has `max-height` + `overflow auto/scroll` in one rule or an inline `max-height`** (named overlay allowlist);
  **no live page is pinned to one screen** (a 100vh shell must be undone by a later `height:auto`; drawings
  allowlisted); **no html/body `overflow:hidden`** unless undone later; ui-table follows the window and survives
  `window` as scroller; the recorded fullscroll.json "after" total is 0. 108 → 109 assertions.
- Assertions elsewhere that encoded the old rule: `ui-qa` (opt-watch: was "the table is the fit region (no page
  scroll)" + `.tw[data-fit]{overflow:auto !important}` → sideways-only box), `ui-strategy` (was "payoff and chain
  stay pinned while the build column scrolls inside main" → zones static, no chain cap); message-only updates in
  `ui-alerts-s8`, `ui-dash-trade`, `ui-oi`, `ui-outlook`, `ui-pop`, `ui-results-watch` (they assert the data-fit
  marker, which stays; their text said "one screen / no page scroll").
- Run: all 33 `test/ui-*.test.js` pass, `perf-budget` 47 pass, and the S1 tests that assert a data-fit marker
  (alerts-engine, bt-buylow-trail, fo-analyst, iv-oi-ema, move-watch, option-chain-timing-news, stock-view-ui) pass
  unchanged.

**Rollback.** Copy the files from `backups/fullscroll_2026-10-12/` back (pages, `js/fit.js`, `js/ui-table.js`,
`app.css`, tests, docs). No server restart is needed for any of it (static files). Nothing was committed.

## T118 phone width

**Task:** T118 (S2), 2026-10-12. **Problem:** /alerts.html was wider than a 390 px phone, so the whole page slid
sideways (reported as ~120 px; measured 234 px today — the amount depends on the longest alert-type name of the day).

**How it was measured.** Headless Chrome/Edge (puppeteer-core) on the live :3000 pages, viewport 390x844 and 1366x768,
dark and light theme (set through `ag-theme` + `prefers-color-scheme`). Page-level overflow = `window.scrollTo(10000,0)`
then read `scrollX` (a number, not `scrollWidth`). The offender = the widest element whose right edge passes the
viewport and is not inside a box that clips or scrolls sideways or inside a fixed overlay.

**Cause (Verified).** `select#fRule` (alert type, inside the filter bar `#logBar`) took the width of its longest option,
596 px, inside a 390 px window; the bar also carried an inline `margin-left:12px`. Flex-wrap could not help because a
single item was wider than the row.

**Fix (CSS only, public/alerts.html).**
- `.bar select, .bar input:not([type=checkbox]):not([type=radio]) { max-width:100%; min-width:0 }` — a control never
  grows wider than its row; a long option name is cut inside the closed select (the open list still shows it whole).
- `#logBar { margin-left:12px; min-width:0; max-width:100% }` — the indent moved from inline style to CSS;
  `@media (max-width:700px) { #logBar { margin-left:0 } .bar label { white-space:normal } }`.
- No inner up/down scroll and no height cap were added (owner rule 2026-10-12 kept). The view-tab row keeps its
  existing phone behaviour (one row that slides sideways, allowed).

**Result (Measured, reports/ui/2026-10-12/t118-width.json).**

| | before | after |
|---|---|---|
| alerts.html 390x844 | 234 px sideways | 0 px (dark + light; every tab: log, settings, types, digest, summary, prob, scorecard, capture) |
| all 58 live pages (rail list minus Old, plus login) × 390/1366 × dark/light | only alerts.html overflowed | 0 of 232 checks scroll sideways |

orb-scanner.html is too heavy for the per-element offender scan (timed out); it was measured with `scrollX` only: 0.

**Tests.** New `test/ui-width.test.js` (8): asserts the alerts CSS above, that the bar's indent is not inline, that the
T118 rules add no `overflow auto/scroll` and no `max-height`, and that the recorded runs show 0 overflow. All 34
`test/ui-*.test.js` + `perf-budget` (47) pass. Screenshots: `reports/ui/2026-10-12/t118-before-alerts-390-dark.png`
(old CSS re-injected), `t118-after-alerts-{390,1366}-{dark,light}.png`.

**Rollback.** Copy `backups/t118-width_2026-10-12/alerts.html` back to `public/` and delete `test/ui-width.test.js`.
Static file, no restart. Nothing committed.

## T119 Telegram removed from UI

**Owner decision.** 14-Sep-2026, re-confirmed 2026-10-12 ("A16 = no"): Telegram is removed from the whole
program. S1 removes it from config and fetchers (T81); S2 removes it from every page (this task).

**Before.** `grep -rni telegram public` = 20 hits in 9 files: news-speed.html (sub text, the "Your public
Telegram channels" card with a t.me channel list + Save button that POSTed /api/fast-news/channels, the
"N Telegram · M pasted" split), orb-scanner.html (a Telegram column in the stock-alert and writer-trap tables,
"Telegram: on/off" in the health bar), master-task.html (two live checks reading `/api/orb-scanner/health`
.telegram and the channel list), blast-watch.html (sub text, "Telegram" under Alerts today), news-panel.html
(a label mapper that matched the word), js/export.js (the word in the action-name filter), js/system-map.js
("no Telegram" in a node description), ema-scanner.html and js/gb2-alert.js (comments only).

**After.** 0 hits outside comments (test/ui-no-telegram.test.js). Per page:

| Page | Change |
|---|---|
| news-speed.html | Channel card, its Save handler and the channel POST removed. Section 0 = paste only. Every "who was first" number is re-made in the page from pasted rows only (kind 'tip', source not the removed channel): items, You first / Bot first / Never, median lead, the by-source table, the latest list. The "From" dropdown drops that option. Chain / speed / sources / origin rows that name the channel are hidden. A backend error that names it shows "[removed channel]" instead. |
| orb-scanner.html | Telegram column dropped from both alert tables (colspans 17→16, 15→14); "Telegram: on/off" dropped from the health bar. |
| master-task.html | The two Telegram live checks deleted. Tasks from master-task.js whose check the page no longer runs, or open tasks about the channel, are hidden; other task text has the phrase cut (e.g. "AMI × Bot, Telegram at 8+" → "AMI × Bot"). |
| blast-watch.html | Sub text says "an alert (listed on this page) at 7+"; card subline "listed below". |
| news-panel.html | Label mapper keeps its behaviour (key 'your-source', or any name naming the channel → "Pasted by you"), comment shortened. |
| js/export.js, js/system-map.js | Word removed from the action filter ('send' still covers it) and from the node text. |

**Backend fields still telegram-named (for S1, ignored by the UI):** `/api/orb-scanner/health` .telegram
{enabled, tokenSet, chatSet, sent, failed}; orb-scanner alert rows .telegram (stockAlerts[], writerTraps[]);
`/api/news-speed` .fast.telegram (REMOVED marker), .fast.leads.telegramPosts, .fast.channels, chain row
key 'telegram', fast-news FROM_LIST still lists "Telegram", rows kind 'telegram'; master-task.js tasks
'telegram', 'tg-channels', 'news-tg' and the phrase in 'exp-week' / 'd-ami'.

**Found while testing.** At 2026-10-12 17:03 the LIVE `/api/news-speed` answers `{ok:false, error:"(cfg(...).telegram || []).map is not a function"}`:
S1's edited config/fast-news.json is read by the not-yet-restarted old fast-news.js. The page now shows that
as a red "news-speed backend error" line; it clears when S1 restarts with the new code. perf-budget also
fails right now on S1's in-flight fast-news.js (writes 62 → 61, baseline must be lowered by S1 in its commit);
it is not touched by this task (public/ has no writeFileSync).

**Tests.** New test/ui-no-telegram.test.js (8 checks: stripper control cases + 67 pages / 37 scripts clean).
All 36 test/ui-*.test.js pass; testing-rule passes. Headless Edge at 1366 and 390 on news-speed, orb-scanner,
master-task, blast-watch, news-panel, ema-scanner, system-map, gamma-blast: no page error, body text has no
"Telegram" (only console error = favicon 404). news-speed was also rendered with a mocked payload full of
channel rows: KPIs, by-source, From list and latest list show only pasted items. No inner scrollbars added.

**Rollback.** Copy `backups/t119-telegram_2026-10-12/*.html` to `public/` and `backups/t119-telegram_2026-10-12/js/*.js`
to `public/js/`; delete `test/ui-no-telegram.test.js`. Static files, no restart.

## T116 live payload check

**What.** Several pages were built on 2026-10-11/12 against a 404 or a hand-made fixture. S1 restarted at 16:18 IST
on 2026-10-12 and its APIs went live (MAILBOX 16:20). At ~17:05 IST every API was read with a plain GET from
:3000, every page was loaded in headless Chrome/Edge at 1366 and 390 px with **every non-GET request blocked**
(nothing was posted: greeks.html's own payoff POST was blocked too), and what the page shows was compared with the
payload field by field.

**Method.** (1) GET each API, save it. (2) Load the page, open the tab, read the rendered text: no `undefined`,
`NaN`, `[object Object]`; no sideways page scroll; no new inner scrollbar (only the existing rail). (3) Compare each
shown value with the payload. (4) Fix the page. (5) Save a trimmed copy of the real payload under
`test/fixtures/ui-live-2026-10-12/` and add checks to that page's own `test/ui-*.test.js`.

| Page / part | API (live 2026-10-12 ~17:05) | Status | What was wrong / what was checked |
|---|---|---|---|
| alerts.html Capture (T55) | GET /api/alerts-engine/capture (+ /capture/days) — 200 | **fixed** | Fields matched, but the live census sends `clusters` per segment: INDEX = 60 2X moves from only **4** independent groups, so "56.7%" rested on n≈4. Rates now gate on the group count (`clusters.n`), the lead median (and its new p25–p75 spread) on `clusters.EARLY` (5 → "— n<30"), the late-alert median on `clusters.LATE` (14 → "—"). Counts stay visible with "· N groups". 2X all (31 groups) still shows 27.5% vs random 15.0%. |
| alerts.html Settings mute log (T58) | GET /api/alerts-engine/mute/changes — 200 | **fixed** | The page expected `type` + `from/to`; the route sends one row per field `{rule, field, old, new, reason, who}` → every row showed "— → —" and type "—". Now type = `rule`, what = `field`, old → new in words, `reason` shown after Via when sent. |
| alerts.html Types §8 (T105) | GET /api/alerts-engine/settings — 200 | **fixed** | `rules[].spec8` present (wins over the page map; #6/#8/#19 now map to squeezeReversal / reversalTopBottom / revAgainstOpen). Added: `infoOnly:true` → "INFO ONLY" badge; `partial` reason as the PARTIAL tooltip. The settings payload still carries a `telegram` status key — never rendered (ui-no-telegram passes). |
| alerts.html Day summary (T105) | GET /api/alerts-engine/summary — 200 | **fixed** | `chart` + `at` per row are used (exact candle). 854 of 1,929 rows have `infoOnly:true` and were shown with no label → now "INFO ONLY" after the title. Head counts as sent; `saved:true` → "final". |
| home.html API spend (T60) | GET /api/api-spend — 200 | OK | Today/month ₹0.00 is the backend's measured 0 (not a null), level `ok` → UNDER 70%, backend forecast. |
| home.html Last restart (T59) | GET /api/boot-reasons — 200 | OK | "16:17 IST, 12 Oct", startedBy as sent, 2 boots, previous run "not a clean exit", basis in the tooltip. |
| iv-oi-ema.html REVERSAL STATS equity (T101/T69) | GET /api/iv-oi-ema/reversal/stats — 200 | OK | `paper.trades[]` now exists (shape `{opt:{ATM:{outcome,R}}}` matches the page) but is empty: "No resolved paper trade for ATM yet", no curve; verdict NO EDGE (PF 0.576) so never green. |
| iv-oi-ema.html LEARNING (T107) | GET /api/iv-oi-ema/learning — 200 | **fixed** | Values/units matched (win % already in percent). The backend gates proposals on the whole log (`learningLog.proposalsUnlocked`, 2,101 known outcomes); the page gated per family, so the lottery proposal (family n 69) was hidden as "not shown before 200". Now the backend boolean decides; the section says "learning log 2101 known outcomes · proposals unlocked"; proposal `approval` text and `notes[]` shown; per-side `text` / `winDef` / `fillWhy` in the family tooltip; `applied:true` would show red. |
| option-system.html Account risk (T106) | GET /api/risk-module/status (and ?scope=account) — **404** (Express "Cannot GET") | still unavailable | Not mounted by S1. The panel says "risk data unavailable — HTTP 404"; no figure is invented. |
| oi.html (T113) | GET /api/oi-change, /api/oi-signals — 200 | **fixed** | Both now send `chainAt` (ms) + `chainAgeSec`; the page still aged its own read. Freshness now uses the CHAIN's age when `chainAt` is sent (a future/bad stamp is ignored and the tooltip says it fell back to the read time). `changeOI`/`oi`/`volume` still arrive as 0 for missing values on far strikes (not null) — the banner already says "a 0 bar can mean unknown". |
| greeks.html payoff scenarios (T110) | POST /api/strategy/payoff `scenarios[]` (S1 T74) | **fixed** | Not POSTed live (rule). Shape taken from the same `payoff-engine.buildPayoff` the route runs, on the real spot. The page now sends `scenarios` (5 moves × 3 IV × {today, +1 day} = 30 ≤ 50) and fills Today / +1 day with the Black-Scholes re-price, shown as change from now (`row.pnl − scenarioBasisGap`), labelled MODEL. A row with `pnl:null` (leg without premium) or an older server → the Taylor estimate, labelled EST as before. |
| reels.html (T50) | GET /api/reels/types, /api/reels/script — 200 | OK | Types/facts/langs from the live list; 4 scenes, omitted scenes listed, disclaimer always shown. |
| outlook.html (T51) | GET /api/outlook/latest (+ history/accuracy/indicators/sectors/model) — 200 | OK | Lean UP, score +0.155 from 8 inputs, confidence "55.1% of 497 [50.7–59.5%]", NO EDGE badge + edgeWhy, CANDIDATE box muted, INFO ONLY. |

**Layout.** All 12 page/tab views at 1366 and 390: no sideways scroll, no new inner scrollbar (only the existing
rail), no page error.

**Tests.** Real-shape checks added to ui-capture (6), ui-alert-mute (4), ui-alerts-s8 (8), ui-home-restart (2),
ui-spend (3), ui-reversal-stats (4), ui-learning (8), ui-risk (2), ui-oi (6), ui-greeks (8). Fixtures (trimmed real
samples, no tokens; the Telegram status key dropped): `test/fixtures/ui-live-2026-10-12/` — alerts-capture,
alerts-capture-days, alerts-mute-changes, alerts-settings, alerts-summary, api-spend, boot-reasons,
iv-oi-ema-reversal-stats, iv-oi-ema-learning, risk-module-status.404, oi-change, oi-signals,
strategy-payoff.engine (generated locally from the engine, labelled so). All 35 test/ui-*.test.js pass;
perf-budget passes (47; writes 61 = baseline).

**Files.** public/alerts.html, public/oi.html, public/greeks.html, public/js/learning-panel.js; the ten tests above;
the fixtures folder; this section.

**Rollback.** Copy `backups/t116-live_2026-10-12/*.html` to `public/`, `backups/t116-live_2026-10-12/learning-panel.js`
to `public/js/`, the `ui-*.test.js` copies to `test/`; delete `test/fixtures/ui-live-2026-10-12/`. Static files, no restart.

## T120 removed lanes hidden

**Problem.** Owner A16 = no (Telegram removed everywhere). After S1's 17:19 restart the buzz lane S6 still comes back
from `/api/buzz/status` and `/api/buzz/view` as `{key:'telegram', s:'S6', status:'REMOVED', removed:true}`. The
rumour-radar lane strip on news-diagram drew it as an amber "S6 telegram: REMOVED" chip. T119's source scan
(test/ui-no-telegram.test.js) could not see it because the word arrives in API data, not in page source.

**Rule (one place, `public/js/feed-state.js`).** `FeedState.isRemoved(s)` = `s.removed === true` or `status`/`state`
equal to `REMOVED` (any case). `FeedState.visible(list)` drops those. A removed source/lane is **not shown**: no chip,
no row, no card, and it is not counted in any total or "N of M". `FeedState.stripHtml(sources, now, tipFn)` renders the
lane strip (visible lanes only) so node can render it in a test.

**Render sites changed.**
- news-diagram.html rumour-radar lane strip (`#srcf`) → `FeedState.stripHtml` (was an inline map over every lane).
- news-diagram.html D5 feed health → `FeedState.visible(S.sources)` (row count and "N sources" exclude removed).
- news-panel.html source cards → `FeedState.visible(j.sources)`.
- home.html Buzz card "Sources on N of M" → the same rule inline (home does not load feed-state.js): live now
  "3 of 6", was "3 of 7".
- option-system.html: the setting `alerts.telegram` (label, help and consumer "→ Telegram (REMOVED)") came from
  `/api/option-system`. A key whose every consumer is marked REMOVED (target "(REMOVED)", note starting "REMOVED",
  or status removed) or that carries `removed:true` is not shown and comes off the chips (live: 141→140 keys,
  HELD 2→1). Its stored value is never sent: Save patches only edited keys.
- Checked, nothing to change: rumour-radar.js (no source list), ui-help.js (text only), news-speed.html (the "From"
  list already drops the removed channel via `gone()`; no channel input left — T119 confirmed live: inputs are
  symbol, day, paste text, From, time, symbols, replay day).

**Tests.** test/ui-no-telegram.test.js +7: isRemoved cases, visible() count, and a RENDERED check — `stripHtml` with
the fixture `{id:'S6', name:'Telegram', status:'REMOVED', removed:true}` plus an OK and a BLOCKED lane produces no
forbidden word anywhere in the HTML (text, tips, classes), no REMOVED chip, no S6, and the other two lanes still
render. test/ui-feed-state.test.js: each render site must call `FeedState.visible(`/`stripHtml(` first.
All 36 test/ui-*.test.js pass; perf-budget passes (47).

**Headless pass (Edge, 1366×768, live :3000, 6 s settle, every page in rail.js = 66).** `document.body.innerText`
plus every `data-tip`/`title` checked for the word (case-insensitive). Before the option-system fix: 1 page
(option-system.html, the `alerts.telegram` row). After: **0 of 66**. news-diagram lane strip live:
"S1 x n/a · S2 reddit BLOCKED · S3 youtube n/a · S4 gnews OK · S4 trends n/a · S5 portals EMPTY". No page error.

**For S1 (T82).** The UI now hides it, but the backend still sends it: `/api/option-system` key `alerts.telegram`
(label/help/consumer text) and buzz lane S6 (`/api/buzz/status`, `/api/buzz/view`). Dropping them backend-side is
safe for the UI (every site handles their absence).

**Files.** public/js/feed-state.js, public/news-diagram.html, public/news-panel.html, public/home.html,
public/option-system.html, test/ui-no-telegram.test.js, test/ui-feed-state.test.js, this section.

**Rollback.** Copy `backups/t120-lanes_2026-10-12/*` back (feed-state.js → public/js/, *.html → public/,
*.test.js → test/, 233-UI-FOLLOWUPS.md → docs/). Static files, no restart.

## T121 EMA-cross latency + WS formula

**Source.** S1 MAILBOX 2026-10-12 18:02 (T77: stock alerts only on FINAL 5-min bars, options no intraday alerts) and
18:53 (T83/T84: WebSocket-trade candles, latency + reconcile fields, health.ws, wsEstimate index-strike term).

**What changed (frontend only).**
- New `public/js/ema-latency.js` (pure renderers, no fetch, no catch): `latencyNote`, `latencyNoteHtml`,
  `reconcileLine`, `reconcileTag`, `alertTags`, `isFlagged`, `wsHealthHtml`. Node-testable.
- `orb-scanner.html` EMA Cross 5m tab: a one-line note under the stock-alert rule built ONLY from
  `/api/orb-scanner/ema-cross` `latency` ("Stock alerts arrive p50 X s / p90 Y s after the 5-min close (n=N, max,
  over 30 s, ws/rest split) — FINAL 5-min bars only; options: no intraday alerts"); absent → "not reported yet",
  n=0 → says so. A reconcile line from `reconcile` ("not run yet (runs after 15:35)" until then). Stock-alert table
  gets a "Src · after close · reconcile" column (src ws/rest, seconds after close — amber over 30 s — and the
  reconcile tag). MISMATCH = red "⚠ MISMATCH <fields>" badge (tooltip: WebSocket vs official values, "kept as
  emitted") plus a red left bar on the row; UNVERIFIABLE = neutral dashed tag; MATCH / OFFICIAL = quiet "✓".
  The alert row is never hidden; the raw-alert filter does not look at reconcile. Raw STOCK rows get the same tags.
  CSV adds src, latencyMs, reconcile.
- `ema-scanner.html`: read-only "WebSocket bars — health" cards from `/api/ema-scanner` `health.ws`: Subscription
  (wanted / limit, refused, config estimate), Coverage % (= routes.covering ÷ routes.total, + feed with-data),
  Late ticks (+ close grace), Index ladder (legs, expiries, reason), Reconcile (underlyings / options / index).
  Absent → "not reported yet"; disabled → "off". Cards wrap — no inner scrollbar.
- `option-system.html` WS preview: page formula now = stock ladder + stock prices + other ids + **index ladder**
  (`breakdown.indexStrikesOnWs` from the server when sent; a patched `universe.index_strikes_each_side`, or a server
  without the term, → indices (3) × 2 × (2·M+1) from the config value). `universe.index_strikes_each_side` added to
  the page's WS keys. The WS box and BOTH confirm-dialog variants (server dry run / page preview) print a
  "Breakdown: …" line from the estimate's own breakdown. ±3 = 2,982 + 213 + 645 + 126 = 3,966 (79.3%); ±4 = 4,818
  (over 4,500). Save path unchanged (no new POST).

**Live vs fixture (checked 2026-10-12 19:10, before S1's restart).** Live: `/api/orb-scanner/ema-cross` has no
`latency`/`reconcile` and stock alerts carry no `src`/`latencyMs`/`reconcile` → page shows "not reported yet" and
"—". `/api/ema-scanner` `health.ws` absent → "not reported yet". `/api/config/changes` `wsEstimate.breakdown`
already has `indexStrikesOnWs: 0` (count 3,840) → the page uses the server's 0. Everything else tested with
fixtures shaped like `ema-cross.js latencyView()/reconcileDay()`, `ws-bars.js status()`, `option-config.js wsEstimate()`.

**Tests.** New `test/ui-ema-latency.test.js` (38): note follows the fixture numbers (two fixtures, no hardcoded
number in the page), MISMATCH flag + tooltip, the page's own row template rendered with 4 fixture alerts (all 4
rows, only the MISMATCH row flagged, 17 cells), filter never uses reconcile, health.ws cards + pre-day "—",
WS preview ±3 = 3,966 / ±4 = 4,818 over / fallback from config / index edit re-computes, breakdown in the dialog.
`test/ui-qa.test.js` fixture/assertions 3,840 → 3,966 (79.3%), 4,692 → 4,818. All 36 test/ui-*.test.js pass;
perf-budget 47 pass.

**Headless (Edge, live :3000, non-GET blocked, backup vs new).** orb-scanner, ema-scanner, option-system at 1366 and
390: 0 new console errors (option-system's 1 error is pre-existing in the backup too), no horizontal scroll, no inner
scroll. Fixture pass (live API + S1's fields injected): orb-scanner note "p50 1.7 s / p90 2.4 s … (n=12 …)", 1
MISMATCH flag, 124 alert rows all shown; ema-scanner WS cards rendered.

**Files.** public/js/ema-latency.js (new), public/orb-scanner.html, public/ema-scanner.html, public/option-system.html,
test/ui-ema-latency.test.js (new), test/ui-qa.test.js, this section.

**Rollback.** Copy `backups/t121-latency_2026-10-12/*` back (*.html → public/, ui-qa.test.js → test/,
233-UI-FOLLOWUPS.md → docs/) and delete public/js/ema-latency.js + test/ui-ema-latency.test.js. Static files, no restart.

## T123 Sector from NSE

**Problem.** The /iv-oi-ema.html main table's Sector column was filled for 55 of 213 F&O stocks: the backend
(`/api/iv-oi-ema/table`) sends `sector.index = null` when the scanner has no sector index for the stock
(e.g. "no sector index in the scanner for Fast Moving Consumer Goods").

**Source (official only).** NSE Indices Ltd (an NSE subsidiary) index constituent lists, which carry an `Industry` column:
- https://www.niftyindices.com/IndexConstituent/ind_niftytotalmarket_list.csv (750 stocks)
- https://www.niftyindices.com/IndexConstituent/ind_nifty500list.csv (500 stocks; no conflicts with the first)

Two public GETs, browser User-Agent, no login/keys. HTTP Last-Modified of both: Mon, 12 Oct 2026 12:00 GMT → `asOf 2026-10-12`.
Raw files kept as untrusted data in `bt-data/nse-sector/2026-10-12/` (with response headers); parsed by a scratchpad
node script (own CSV parser, nothing executed from the folder). The repo's `market-data/india_stock_master.csv`
`nse_industry` column (derived, 2026-08-11) was not used: the raw official file is fresher and auditable.

**Output.** `public/data/sector-map.json` = `{ source[], publisher, asOf, asOfBasis, fetchedAt, field: "Industry", rawCache,
universe, covered, map: { SYMBOL: Industry }, missing: [] }`. Universe = the 213 stock rows of the live table at fetch time.
Coverage: **213 / 213**, missing = none. Values are copied exactly as published (e.g. "Fast Moving Consumer Goods",
"Capital Goods", "Financial Services"); nothing is invented or guessed.

**UI rule (public/js/iv-oi-ema-view.js `sectorCell`).**
1. backend `sector.index` present → shown as before (`INDEX side`) — **backend always wins**;
2. backend null and the symbol is in the map → `Industry` + a small `NSE` chip, tooltip
   "Industry from NSE Indices list, as of <asOf> — backend sent none";
3. neither → "—" with the backend's `why` as tooltip.
Sorting uses the same value. The map is fetched once (`/data/sector-map.json`); a failure goes to `agCatch('iv-oi-ema.sector-map')`
and the column falls back to backend-only. Note the two kinds of value differ: backend = sector INDEX + side (market data),
map = NSE Industry label (static classification) — the tag keeps them apart.

**Measured (headless Edge, live :3000, 19:31 IST).** 1366 px: Sector filled 55 → 213 of 213 rows (158 with NSE tag),
0 console errors, no horizontal scroll. 390 px (rendered cards so far): 17/62 → 89/89. Column is still in the default-hidden
set of the Columns picker (unchanged).

**Hand-off.** MAILBOX → S1: the map may be loaded server-side so the API sends the industry itself.
Refresh: re-download the two CSVs into a new dated `bt-data/nse-sector/<date>/` and rebuild the map (on index rebalance).

**Tests.** test/ui-sector.test.js (17): map has source/publisher/asOf/field; every value equals the raw CSV Industry for that
symbol; backend wins; null map → "—"; NSE tag only on map values; escaping; agCatch wiring. All test/ui-*.test.js,
test/iv-oi-ema.test.js and test/perf-budget.test.js pass.

**Files.** public/data/sector-map.json (new), public/js/iv-oi-ema-view.js, test/ui-sector.test.js (new), this section.

**Rollback.** Copy `backups/t123-sector_2026-10-12/iv-oi-ema-view.js` → public/js/ and delete public/data/sector-map.json
+ test/ui-sector.test.js. Static files, no restart.

## T122 sources count + latency box

Owner order 2026-10-12 evening (S2, TASKS T122).

**1. Source totals exclude removed lanes.** Home's Buzz card read "Sources on 3 of 6". Live `/api/buzz/view` sends 7
rows: S1 x, S2 reddit, S3 youtube, S4 gnews, S4 trends, S5 portals, S6 telegram (`removed:true`, status REMOVED).
T120 already dropped the removed row, but the count was per ROW, so S4's two rows made the total 6. New helper
`FeedState.laneCount(sources)` (public/js/feed-state.js) counts LANES: rows grouped by lane id `s`; a lane whose rows
are all removed is not in the total; a lane is "on" when any visible row in it is on. home.html now loads
feed-state.js and uses it; the value carries a tooltip listing each counted lane. Other "N of M sources" sites
(master-task newsPanel, system-map news-panel node) now filter removed sources before counting (same rule as
`FeedState.isRemoved`); news-diagram "N sources" and news-panel cards already used `FeedState.visible`.

Live check, headless Edge 1366 and 390 (before → after):

| Page | Before | After |
|---|---|---|
| home.html Buzz card | Sources on 3 of 6 | Sources on 3 of 5 |
| master-task.html News panel row | 20 of 21 sources OK | 20 of 21 sources OK (no removed news source today) |
| system-map.html News panel node | 19 of 21 sources OK | 19 of 21 sources OK (same) |
| news-diagram.html source diagram | 21 sources | 21 sources (already filtered, T120) |
| news-diagram rumour radar strip | no Telegram | no Telegram |

**2. orb-scanner "Today's alert latency" box.** `#ex_today_lat` above the T121 note on the EMA-cross tab, rendered by
`EmaLatency.todayBoxHtml(j.latency, j.day)` (public/js/ema-latency.js). Data source: S1 exposes no JSON daily-report
endpoint (grep of server.js / *.mount.js: only `/api/restart-notes`; DAILY-REPORT.md is markdown and is not parsed),
so the box reads `/api/orb-scanner/ema-cross` → `latency.stockAlerts {n, p50Sec, p90Sec, maxSec}` + `latency.over30s`.
Headline "p50 X · p90 Y"; line below "n · max · over 30 s" (over 30 s > 0 amber; missing → "—"). No latency object or
n = 0 → "— · fills when S1's daily latency data arrives". n < 30 → values with an amber "n<30 — early" tag. The T121
note and the per-alert column are unchanged (not duplicated). Live today: the server has not sent `latency` yet, so
the box shows the empty text at 1366 and 390. If S1 later adds a daily-report JSON endpoint, point the box at it.

**Checks.** test/ui-feed-state.test.js (+8: 3 of 5 on the live shape, all-removed lane, removed row never "on",
home/master-task/system-map source checks) and test/ui-ema-latency.test.js (+13: empty states, values from fields,
n<30 tag, over30s "—", page wiring, note not duplicated). All test/ui-*.test.js pass; perf-budget 47 passed. Headless
Edge 1366/390: no horizontal scroll, no new console errors (only the pre-existing /favicon.ico 404 on home).

**Files.** public/js/feed-state.js, public/home.html, public/master-task.html, public/js/system-map.js,
public/js/ema-latency.js, public/orb-scanner.html, test/ui-feed-state.test.js, test/ui-ema-latency.test.js, this section.

**Rollback.** Copy the files from `backups/t122_2026-10-12/` back. Static files, no restart.

---

## T57 Paper books card

2026-10-12 20:03–20:10 IST, S2. Spec: docs/232 gap 3 ("Paper P&L does not sum strangle / gamma-blast / AI-agents
books"). Depends on S1 T44 (`GET /api/paper/books`, docs/242, commit 7f9e1765). Paper only, read only, no controls.

**What.** A new "Paper books" card on `/home.html` (`#cBooks`, two columns wide, right after "Paper P&L today").
Logic is in `public/js/home-books.js` (pure functions, `window.HomeBooks`, node-testable); the page only fetches
and paints. **The page never computes a total.** Every total and every status is the backend's own.

| Part | Backend field | Rule |
|---|---|---|
| Chip | `totals.status` | COMPLETE (green) / PARTIAL (amber) exactly as sent, tooltip = `totals.statusRule`; 404, network error, HTTP error, `ok:false` or no `totals` → **UNAVAILABLE**; any other value → "—" |
| Realized today / this week / all the ledgers hold | `totals.todayRealizedRs` / `weekRealizedRs` / `totalRealizedRs` `.value` | "+₹3,19,312.62" / "−₹893.30" / "₹0.00", English digits, Indian grouping, sign shown; null → "—" |
| Unrealized | `totals.todayUnrealizedRs.value` | same; labelled "open, last saved mark" |
| Open positions | `totals.openPositions.value` | count; null → "—" |
| Measure tag | each measure's own `status` + `missing[]` | PARTIAL pill on that line; a full-width line "… PARTIAL — not counted: <book names>", the backend reasons in the tooltip (same T111 rule: a skipped book is named, never silently ₹0) |
| Unreadable | `totals.unreadable[]`, book `status` UNREADABLE / BAD_SHAPE / RECOVERED_FROM_BAK | row Status "— unreadable: <reason>", numbers "—"; a red line under the totals names them |
| Book table | `books[]` with `inTotal:true` | name, today realized, today unrealized, open, status; ABSENT → "not running today" with "—" numbers; null open / unrealized carry the backend `openNote` / `unrealizedNote` as a tooltip; `pnlMissingN > 0` → amber "OK · n trade(s) with no ₹ P&L" |
| Not in the total | `totals.notInTotal[]` (incl. `stateBooks`) | own list "Not in the total (listed, never added)" with each reason (random-entry control twin, index-% book, capital-only state files) |
| Footer | `mode`, `readOnly`, `brokerCalls`, `generatedAt`, `cached` | "/api/paper/books · paper, read only · broker calls 0 · generated hh:mm IST" |

The "Paper P&L today" card keeps its T111 PARTIAL logic unchanged; only its footnote changed from "Not summed here:
strangle, gamma-blast and AI-agents…" to point at the new card. The catch calls `agCatch('home.books', …)`.

**dashboard.html: not changed.** Its "Total P&L" is the open-position mark-to-market from `/api/positions`
(positions-book.js, T114 `posPartial` guard), not a sum of paper ledgers, so it is a different number and keeps its
own source. No dashboard panel sums paper books.

**Live (Measured 20:08 IST).** Chip COMPLETE; realized today −₹893.30 (9 books; all strangle), unrealized ₹0.00
PARTIAL (5 books; strangle, trend-ride, pop-seller, bounce not counted), open 34 PARTIAL (7 books; strangle and
trend-ride keep positions in memory only), week −₹893.30, all ledgers +₹3,19,312.62; 11 books in the table, 2 "not
running today" (gb2-stocks, ema-scanner-paper); 5 not in the total.

**Tests.** `test/ui-paper-books.test.js` (47) on the real payload `test/fixtures/ui-live-2026-10-12/paper-books.json`
(trimmed: `sources`/`notes` dropped): formatting and sign, chip from `totals.status` only (never re-derived),
measure PARTIAL tags, ABSENT/unreadable/notInTotal rendering, **changing book rows never changes the shown total**
(no page sum; the module has no reduce), the fixture's in-total rows sum to the backend total, null → "—", UNAVAILABLE
with no ₹ figure, escaping, page wiring, no inner-scroll CSS. `test/ui-qa.test.js`: `paper/books` added to the home
endpoint allow-list. `test/ui-spend.test.js`: the refresh regex now allows a load after `loadSpend()`. All
`test/ui-*.test.js` + `test/perf-budget.test.js` pass.

**Headless (Edge, 1366×768 and 390×844, every non-GET aborted).** Card filled; horizontal page scroll 0; inner scroll 0
(card and body); console errors only the known favicon 404 at 1366, none at 390. Screenshots
`reports/ui/2026-10-12/t57-home-{1366,390}.png`, `t57-card-{1366,390}.png`.

**Files.** public/home.html, public/js/home-books.js (new), test/ui-paper-books.test.js (new),
test/fixtures/ui-live-2026-10-12/paper-books.json (new), test/ui-qa.test.js, test/ui-spend.test.js, this section.

**Rollback.** Copy the files from `backups/t57-books_2026-10-12/` back and delete the three new files. Static files,
no restart.

## T56 High-Low zones layer

Date 2026-10-12 (S2, task T56; depends on S1 T43 `GET /api/highlow/zones`, docs/222 §8). Educational only: the zones
are context, never a CALL / PUT, never an order. Telegram is not rendered anywhere.

**What was built.** A fifth switch in the shared chart drawer's Auto pack bar (every `UIKit.openChart` page gets it):
**High-Low zones**. Default OFF; remembered with the other four switches under `ag.autochartPack.v1` (storage
failures go through agCatch, never silent).

- **Data, not computation.** The drawer asks `/api/highlow/zones?symbol=<sym>&day=<IST day of the last bar shown>&at=<HH:MM
  close of that bar>` (daily charts: day only). It draws each payload zone exactly as sent: `lo = hi` → one dotted edge,
  `lo < hi` → its two edges (Lightweight Charts v4 has no rectangles), broken (`broken.at` ≤ cut) → dashed + "(broken)".
  Labels come from the payload `types` (e.g. `HL ORBL+PDH`). Nothing is computed in the browser.
- **No look-ahead.** A zone whose `confirmedAt` is after the close of the last bar shown (As-of cut included) is not
  drawn, and one without `confirmedAt` is never drawn. Each edge starts on the first bar that opens at or after its
  `confirmedAt`, so today's PDH is not painted across last week's candles; a zone confirmed inside the last bar is
  drawn once a bar opens after it (said in the info line). A break after the cut is not shown.
- **INFO ONLY badge.** While the layer is on, an amber badge shows the payload's `verdict` verbatim (live:
  "INFO ONLY — backtest PF 0.58 = luck (random 0.57)"); its tooltip carries `notASignal`, `backtest.reading`, n 720,
  window and source from the payload. If `verdict` were missing the badge is built from `backtest.ungated.pf` /
  `backtest.random.pf`; if those are missing too it says so. 0.58 / 0.57 appear in no executable code (tested).
- **Legend.** "High-Low zone edge" (solid) and "High-Low single level / broken" (dashed), violet.
- **States.** Payload has zones → enabled. `zones: []` → disabled "no zones" (`zonesNote` in the tooltip). Any 4xx/5xx or
  no server (e.g. 404 NO_SPOT, 404 NOT_A_TRADING_DAY, 409, 500) → disabled "unavailable" with the code/error in the
  tooltip. Chart itself failed → "unavailable". Option-contract chart → "no zones" (zones are underlying prices).
  Fixture mode (`?fixture=1`) → disabled (live zones are never drawn over synthetic bars).
- **Footer.** "High-Low zones: /api/highlow/zones NIFTY 2026-10-12 as of 15:30 IST · 6 drawn · levels missing (reason in
  the API): VWAP_UP, … · INFO ONLY, never a side".

**The T30 "Zones — waiting for S1 API" switch is left as it is.** docs/222 never mentions supply / demand: its zones
are clusters of known levels (PDH / PDL / PWH / PWL / ORB / CPR / VWAP bands / OI walls) merged within `mergeDist`,
not supply / demand bases built from a swing and its departure candle (the T30 fixture's shape: `kind:
DEMAND|SUPPLY`, `base`, `top`, `bottom`). Wiring /api/highlow/zones into that switch would label level clusters as
supply / demand, which they are not. So the High-Low layer is its own switch and the T30 switch still waits for a
supply / demand API.

**Measured (headless Edge, live :3000, 2026-10-12 ~20:18 IST)** — `reports/ui/2026-10-12/t56-headless.json`, shots
`t56-*.png` (gitignored like other reports/ui):

| Page / width / symbol | before toggle | after | drawn | badge | new console errors |
|---|---|---|---|---|---|
| alerts 1366 NIFTY | enabled | on | 6 | payload verdict | 0 |
| alerts 1366 RELIANCE | enabled | on | 1 (2 VWAP zones confirmed 15:15, inside the last 15:10 bar — said) | payload verdict | 0 |
| alerts 390 NIFTY | enabled | on | 6 | payload verdict | 0 |
| writing-board 1366 / 390 NIFTY | enabled | on | 6 | payload verdict | 0 |
| alerts 1366 NIFTY, zones API forced 500 (request interception) | "unavailable" | off | 0 | hidden | 1 = the browser's own "Failed to load resource 500" line for the forced response |
| alerts 1366 NIFTY, forced `zones: []` | "no zones" | off | 0 | hidden | 0 |
| alerts 1366 ZZZZT56 (unknown) | "unavailable" | off | — | hidden | 1 = the existing candles 404 (not T56) |

The drawer's phone-width horizontal chip row (`.uic-layers` overflow-x:auto at ≤ 600 px) is unchanged and identical
with the switch off and on; the badge wraps (`white-space: normal`), adding no width. Page scroll unchanged.

**Tests.** `test/ui-autochart.test.js` 80 ✓ (42 before + 38 for T56): zones drawn only from the payload (real trimmed fixture
`test/fixtures/ui-live-2026-10-12/highlow-zones-NIFTY.json`), confirmedAt guard (09:16 cut drops the two 09:18 ORB zones;
future / missing confirmedAt dropped; break after cut hidden), segments start at confirmedAt, badge text from the
payload (a changed verdict changes the badge), default OFF, unavailable / no-zones / loading states, legend.
`test/ui-chart-table.test.js`: `highlow/zones` added to the drawer's allowed endpoints. All `test/ui-*.test.js`,
`test/perf-budget.test.js`, `test/no-repaint.test.js` pass.

**Files.** public/js/autochart-pack.js, public/js/ui-chart.js, public/css/app.css (`.uic-hl-badge`),
test/ui-autochart.test.js, test/ui-chart-table.test.js, test/fixtures/ui-live-2026-10-12/highlow-zones-NIFTY.json (new),
this section.

**Rollback.** Copy the files from `backups/t56-zones_2026-10-12/` back and delete the fixture. Static files, no restart.

---

## T124 live check of T121/T122

S2, TASKS T124, 2026-10-12 21:05-21:12 IST, after S1's 20:02 restart (S1 MAILBOX 18:53 + 20:05). Read-only GETs only; the
WS preview was checked with the page's own preview functions on the live GET answer — no Save, no POST, no dry run needed.

**Live payloads (market closed, so the in-session counters are zero).**
- `/api/orb-scanner/ema-cross` `latency` = `{rule, stockAlerts{n 0, p50Sec/p90Sec/maxSec null}, over30s 0, bySource{ws,rest}, decisions, file}` — seconds (`…Sec`). `reconcile` = `{day, at 14:32Z, stocks 0, bars 0, match 0, mismatch 0, unverifiable 0, alertsChecked 0, alertsFlagged 0, alertsOfficial 0}`. The 124 stock alerts are from the last session (before the restart): none carry `src` / `latencyMs` / `reconcile` (they keep the old `lagSec`).
- `/api/ema-scanner` `health.ws` = `{enabled true, closeGraceMs 1500, feed{live true, wanted 436, subscribed 436, withData 429, overLimit 0, lastMsgAgeSec ~5}, attached true, feedAgeMs, routes{total 218, underlyings 218, options 0, armed 0, covering 0}, trades 0, lateTicks 0, subscription{lastWantAt 0, wanted 0, refused 0, limit 4500, estimate{3966, 79.3%}}, indexLadder{day null, built false, reason null, legs 0}, reconcile{…all 0, underlyings.at 14:32Z}, stats{…, lastBreak null, errors 0}}`. No coverage field and no stale threshold is sent.
- `/api/config/changes?file=option-system` `wsEstimate.breakdown.indexStrikesOnWs` = **126** (indexLadder 3 × 2 × 21 at ±10), count **3,966** (79.3%). The server sends the term now (it sent 0 at T121 time).

**Shown vs payload (before → after).**

| Page / item | Before (T121/T122 code on live data) | Problem | After |
|---|---|---|---|
| orb-scanner "Today's alert latency" box | "— · fills when S1's daily latency data arrives" | data has arrived; n=0 means no alerts yet; rule text not shown | n=0 → "— · no alerts yet today" + "Rule: alert time − 5-min candle close; target ≤ 5 s, limit ≤ 30 s (owner T83)" (the server's `latency.rule`); no latency object → "— · not reported by the server yet" |
| orb-scanner latency note | "no live stock alert measured yet today (n=0)" | OK (no "0 s") | "no alerts yet today (n=0, nothing measured)"; rule stays a tooltip (printed once, in the box) |
| orb-scanner reconcile line | "0 bars on 0 stocks — 0 match, 0 mismatch …" | reads as a clean result; nothing was checked | bars 0 → "Reconcile 2026-10-12 ran 20:02 IST: 0 bars to compare — nothing checked yet." |
| orb-scanner per-alert column | "— —" | OK (live alerts have no new fields) | unchanged |
| ema-scanner Subscription card | "0 / 4,500" | `lastWantAt 0` = ws-bars has not asked yet | "not requested yet · limit 4,500 · config estimate 3,966 (79.3%)" |
| ema-scanner Coverage card | "0%" amber (routes.covering 0 ÷ 218) | headline used bars-being-built-now, 0 at night | Coverage = feed.withData ÷ feed.subscribed = 429 / 436 = **98.4%**; routes covering 0 of 218 is the detail line |
| ema-scanner feed / stale state | only "feed live" inside Coverage | lastMsgAgeSec not shown, no down state | new **Feed** card: live / down (red) / not attached, "last message 4.9 s ago" from `lastMsgAgeSec`, the server's own `stats.lastBreak` (time + reason) amber, `stats.errors` + lastError. No age threshold invented — the server breaks coverage after its `ws.staleMs` and reports it as lastBreak |
| ema-scanner Index ladder | "not built —" | silent reason | "not built · no day yet · the server sent no reason" |
| ema-scanner Reconcile card | "no mismatch" | 0 bars checked | "nothing checked (ran 20:02 IST)" |
| option-system WS preview | ±3 = 3,966 (79.3%), ±4 = 4,818 OVER, breakdown "… + index ladder 3 × 2 × 21 = 126 = 3,966" | none | unchanged (checked in Edge with the page's own functions on the live GET) |

**Files.** public/js/ema-latency.js (renderers above; still no catch), public/orb-scanner.html + public/ema-scanner.html
(cache tag `ema-latency.js?v=20261012t124` only), test/ui-ema-latency.test.js (now on live samples; 65 ✓), new trimmed real
fixtures test/fixtures/ui-live-2026-10-12/orb-ema-cross.json, ema-scanner-health.json, option-system-ws.json. In-session
cases (n>0, MISMATCH, built ladder, stale feed) are the live sample with named fields overridden, marked DERIVED in the test.
option-system.html not changed.

**Checks.** All 38 test/ui-*.test.js pass; perf-budget 47 passed; S1's ema-scanner guard test passes (ema-latency.js 2
lines, ui-ema-latency.test.js 4 lines — unchanged counts). Headless Edge 1366 and 390 against live :3000, non-GET blocked,
backup vs new: 0 new console errors (option-system's pre-existing `/api/risk-module/status` 404 is in both), no horizontal
scroll, no inner scroll, no Telegram text.

**Rollback.** Copy `backups/t124_2026-10-12/*` back (ema-latency.js → public/js/, *.html → public/, ui-ema-latency.test.js →
test/, 233-UI-FOLLOWUPS.md → docs/) and delete the three new fixtures. Static files, no restart.

## T125 visual QA

S2, TASKS T125, 2026-10-12 22:03-22:50 IST. After today's full-page-scroll change (T117) and ~20 other S2 commits, the
automated checks were green but nobody had looked at the pages. Method: every live page (60 = the rail list minus
the six retired pages and login; signal-heatmap, ami-heatmap and freechart included because they are not retired),
full-page screenshots in headless Edge against live :3000 at 1366x768 and 390x844 (mobile), dark and light
(`ag-theme` in localStorage + emulated prefers-color-scheme, so v2 pages set `data-theme` the way the kit does),
240 images in `reports/ui/2026-10-12/t125/<page>-<w>-<theme>.png` (git-ignored; pages taller than 9,000 px are cut
at 9,000). Every page was looked at (both themes side by side at 1366; the phone strip for the risky layouts).
Programmatic flags per shot (`flags.json` next to the images): elements of height 0 holding visible text (0 found);
canvas / chart containers under 50 px tall (only chart-any's 28 px time-scale strips and 72 px axis corner of the
lightweight-charts canvas — by design, the main canvas is full size; the other hits were text labels whose id
contains "chart"); every `position:sticky` element checked after scrolling its container under the app bar
(covered = sticks above the bar's bottom edge; notSticking = scrolled away). Only GET requests; nothing clicked.

| Page | Defect found | Fixed / left (why) |
|---|---|---|
| alerts, results-watch, news-diagram (D5) | table header `th{position:sticky;top:0}` stuck at y=0, BEHIND the fixed app bar + ticker (74 px) — the header vanished while reading the rows | **Fixed (fit.js `pinPageHead`)**: a table with no scrolling ancestor gets its sticky header cells moved to the bar's bottom edge (`--workspace-offset`, else `--uik-top-h`); only a sticky top above the bar is touched; tables with header cells but no `<thead>` (news-diagram D5) included. Re-measured: th@74 |
| capture | sideways-box header shift stopped 21 px short of the bar (the `<caption>` offset); rows showed above the header | **Fixed (fit.js)**: the shift subtracts where the thead sits inside the table, measured from rects minus the shift already applied (offsetTop flipped every frame once the thead became position:relative). Re-measured: header at 74.75 |
| capture, greeks, heatmap, pop, stock-hl, strategy, trade | the page's own top bar / header was `position:sticky;top:0` → stuck under the fixed app bar, invisible | **Fixed**: those bars are `position:static` (the app bar above already carries the context; the page title scrolls with the page). pop's context strip `top:53px` → `top:var(--workspace-offset)` |
| option-chains | news pane heading `.nhd` sticky at top:0 → under the app bar | **Fixed**: sticks at `--workspace-offset` |
| dashboard (Command) | `.cmdbar` sticky at top:0 → under the app bar | **Fixed**: `top:var(--workspace-offset)` |
| dashboard, High/Low tab | the `.hlm` metric-grid rule (display:grid, 3 columns) also matched the H/L-mapping TABLE (`class="chain mq hlm"`): thead and tbody side by side, rows spilled over the Strike timeline pane | **Fixed**: `table.chain.hlm{display:table}` |
| dashboard, High/Low + Book tabs | the tall right pane spans two rows; its height was shared into row 1 → ~280 px blank gap under "High / Low levels" | **Fixed**: `grid-template-rows:auto 1fr` on those tabs |
| dashboard, phone | two forced columns squeezed the left pane to ~30 px (one letter per line, over the timeline) | **Fixed**: one column below 900 px; the tall pane un-spans |
| news-diagram | D1 / D3 panes stretched to the height of the D4 list (~2,000 px): drawing at the top, empty box below | **Fixed**: D1/D3 `align-self:start` + sticky under the app bar (each is shorter than the window: header + `clamp(340px,56vh,640px)`), so the drawings stay in view while the ranked list scrolls |
| ami-heatmap | its "ultra-dense" block `nav a{padding:3px 8px !important}` hit the shared rail: labels slid under their icons ("Hme", "stlook") | **Fixed**: scoped to `nav:not(.agrail-nav)` |
| iv-oi-ema (rail) | the rail turned the status word "Agree score" into a class `score`; the page's own `.score` rule stretched AMI × Bot's dot into a grey pill | **Fixed (rail.js)**: only blocked / paper / research become a class |
| quant | "● MARKET_CLOSED" badge (`position:absolute`, bottom-right) sat on top of the TODAY stat | **Fixed**: badge is in the flow under the stats |
| pattern-signals (light) | instrument names in hard-coded dark-theme pastels (#fbbf24 / #7dd3fc / #c4b5fd), ~1.5:1 on the light cards | **Fixed**: CSS variables with darker light-theme values (#a16207 / #0369a1 / #6d28d9) |
| chart-any, watchlists (light) | inputs hard-coded `#0a111d` / `#0c1420` — a black box in the light theme | **Fixed**: `var(--surface)` (dark fallback kept) |
| market-data | missing values printed "-" and momentum "-%" (owner rule: null → "—"); table header hard-coded dark navy in the light theme | **Fixed**: "—" (no "%" on a missing number); header uses `--panel2` / `--muted` |
| ai-report (phone) | P&L cells broke "+" from "₹1,747" onto two lines | **Fixed**: `td.right.mono{white-space:nowrap}` |
| two-side | a few rows taller than the rest (LT, ZYDUSLIFE) | **Left**: the row carries a second line of event text — content, not a layout fault |
| payoff (phone) | leg selects in the Legs table are ~40 px wide; the chosen value is clipped ("s", "I", "225") | **Left**: needs a table-to-card redesign at 390 px, not a QA fix; values readable on desktop and in the summary |
| market-data, watchlists, screener, stock (empty state) | most of the window empty below a short page | **Left**: correct — the page is short (full-page rule: no stretching); stock waits for a symbol, screener for a query |
| orb-scanner, opt-watch, alerts, writing-board, stock-hl (phone) | very long pages (50,000-295,000 px) | **Left**: by design (full-page rule exceptions above); opt-watch rows are window-virtual |
| all other pages | no overlap, no collapsed card, no unreadable light text, no cut button seen | — |

**Re-measured after the fixes** (headless Edge, light, 1366 + 390, live :3000): every sticky element on the changed
pages sits at the bar's edge (74 / 76 px) or lower; 0 covered, 0 not sticking; 0 page errors. S1 restarted the bot
during the re-run; the pattern-signals / ami-heatmap shots from that minute show "loading…" (server warming up), not
a fault.

**Guards.** New `test/ui-visual.test.js` (28 checks): no page bar sticks at top:0 under the app bar (verified to fail
on all eight backed-up originals); fit.js pins page-level sticky headers, moves only headers above the bar, measures
the thead shift from rects, no silent catch; ami-heatmap's dense nav rule cannot reach the rail; rail status classes
whitelisted; dashboard hlm table / row gap / phone column; news-diagram fixed drawing boxes and no stretch; quant
badge in flow; pattern-signals light colours; no hard-coded dark inputs on chart-any / watchlists; market-data "—";
ai-report nowrap. `test/ui-shell.test.js` rollback check updated for fit.js's new table filter. All 39
`test/ui-*.test.js` + perf-budget (47) pass; the S1 tests that read these public files pass.

**Files.** public/js/fit.js, public/js/rail.js, public/{dashboard,capture,greeks,heatmap,pop,stock-hl,strategy,trade,
option-chains,news-diagram,ami-heatmap,quant,pattern-signals,chart-any,watchlists,market-data,ai-report}.html,
test/ui-visual.test.js (new), test/ui-shell.test.js. CSS/JS only — no data logic changed.

**Rollback.** Copy `backups/t125-qa_2026-10-12/*` back (fit.js, rail.js → public/js/; *.html → public/;
ui-shell.test.js → test/; 233-UI-FOLLOWUPS.md → docs/) and delete test/ui-visual.test.js. Static files, no restart.

## T126 payoff phone layout

**Problem (found in T125).** `public/payoff.html` Legs table: at 390 px each leg's selects were 35-54 px wide and
showed only part of the value ("s", "I", "225"). Measured again before the change (headless Edge, live :3000):
the same fault exists at **1366** with the rail open — the Legs column got ~465 px, the selects shrank to 22-33 px
(only the arrow showed) and the IV and ✕ columns were cut off by the pane edge.

**What changed (CSS + the leg row markup; no data logic).**
- The Legs pane is a size container (`.legs-pane`, `container-name:legs`). When the pane is narrower than 580 px
  (a phone, or beside the chart on a small laptop) each leg is a **card**: a 2-column grid that wraps —
  Buy/sell · CE/PE, Strike · Lots, Fill · Spread, Bid · Ask, IV % · "✕ remove leg". Every field has a small label
  (`data-l`), every select/input is full width with `min-width:0`, ≥ 32 px tall. Bid, Ask and IV, hidden on a phone
  before, are shown in the card (there is room now).
- Wide pane (desktop): still the same 10-column table, same column order. The Legs column is now 5fr (was 4fr; the
  chart 4fr, was 5fr) so the table fits at 1366; table selects keep a min width (62 / 52 / 78 px) and the inline
  `style="width:52px/58px"` on the inputs moved to classes `.lots-in` / `.iv-in`.
- The empty `.buybox` / `.meas` boxes are hidden when there is no result (an empty bar used to show).
- Not added: per-leg instrument / expiry pickers. This page has none — the instrument is the page-level picker and
  the expiry comes from the chain (DTE in the context strip); inventing a per-leg expiry would need a backend API.

**Kept.** Every element ID (`legsBody`, `instSeg`, `symInput`, `priceSeg`, `verdict`, `buyBox`, `meas`, `metrics`,
`greeks`, `mpCell`, `mlCell`, `popCell`, `rrCell`, `chart` …), both endpoints (`/api/strategy/payoff/prefill`,
`/api/strategy/payoff`, `/api/strategy/payoff/symbols`) and all T111 money-math guards (₹0 legs blocked, lot never
guessed, per-side loss, PoP ≥99% / ≤1%). `test/ui-money-math.test.js` 71 ✓.

**Measured after (headless Edge, live :3000, 390×844 and 1366×768, dark and light; POSTs aborted, nothing sent).**
| width | theme | leg controls | cut / off-screen / < 32 px (phone) | page sideways scroll | inner scroll regions | page errors |
|---|---|---|---|---|---|---|
| 390 | dark / light | 12 | 0 (was 6) | 0 | 0 | 0 |
| 1366 | dark / light | 12 | 0 (was 6) | 0 | 0 | 0 |
"Cut" = text width of the shown value > inner box, or `scrollWidth > clientWidth`, or right edge > viewport.
Screenshots: `reports/ui/2026-10-12/t126-payoff-{390,1366}-{dark,light}-{before,after}.png` (git-ignored).

**Tests.** `test/ui-visual.test.js` +7 guards (container, 2-column card, full-width min-width:0 ≥32 px controls,
desktop min widths, labels, no inline widths + 5fr column, IDs/endpoints) → 35 ✓; all 39 `test/ui-*.test.js` +
perf-budget pass.

**Rollback.** Copy `backups/t126-payoff_2026-10-12/payoff.html` → public/, `ui-visual.test.js` → test/,
`233-UI-FOLLOWUPS.md` → docs/. Static files, no restart.

## T141 SAMPLED / WS / OFFICIAL chips

**Why.** S1's T78 (docs/198 §60) labelled 25+ API outputs with a `bars` field saying how the candles / highs / lows
behind the answer were built, but no page showed it. A sampled high or low can be missed (index-option OHLC matched
official 1-min within 0–0.6 % on 2026-10-12, Phase 2).

**Helper.** `public/js/bars-chip.js` → `window.BarsChip`. It reads the payload only:
| payload value | chip | look |
|---|---|---|
| `'sampled'` | **SAMPLED — highs/lows can be missed** (compact: SAMPLED) | amber |
| `'ws-trades'` / `'ws'` | **WS candles** (compact: WS) | neutral |
| `'official'` | **OFFICIAL** | quiet green outline |
| missing, null, a number (official routes send a bar COUNT in `bars`), any other string | no chip | — |
Tooltip = the payload's own `<field>Why` ("Server says: …") + what the label means; the SAMPLED tooltip adds the one
dated measurement: "Measured 2026-10-12 (Phase 2, docs/198 §60): sampled INDEX-OPTION OHLC matched official 1-min
within 0–0.6 %. Stock samples were not measured." API: `of(payload, field|{field,prefix,compact})`, `html(value, why, opts)`,
`pick(list)`, `mount(host, payload)`, `after(el, payload)` — a later payload without a label empties the slot.
No try/catch in the file. The chip wraps (no sideways scroll at 390). The shared chart drawer (`ui-chart.js`) loads
the helper itself and shows no chip until it has it.

**Where (live :3000, 2026-10-13 00:1x IST, market closed; headless Edge 1366 and 390, GETs only).**
| route (docs/198 §60) | page | panel | chip live today |
|---|---|---|---|
| /api/opt-at-low | capture.html | Live table counts strip | SAMPLED |
| /api/opt-at-low/accuracy (+ /verify) | capture.html | header, after the ACCURACY badge | SAMPLED |
| /api/hl-alerts | ami-heatmap.html | Low/High alerts feed (after state) | SAMPLED |
| /api/hl-alerts | dashboard.html | H/L alerts strip (bottom right) | SAMPLED |
| /api/multiconfirm/:inst | dashboard.html | Indicators card (signal line) | none — the market-closed reply sends no `bars` (not guessed) |
| /api/gamma-blast/v2 | dashboard.html | Gamma Blast v2 mini card (after state) | SAMPLED (card not on the first tab) |
| /api/gamma-blast/v2 | gamma-blast.html | header, after the refresh time | SAMPLED |
| /api/strike-chart | strike-history.html | Strike candle subtitle | OFFICIAL (broker-history); SAMPLED when saved / live-ticks |
| /api/market-data/indicators | market-data.html | Source card | SAMPLED |
| /api/alerts-engine/feed | alerts.html | every alert row (compact, under the name) | none today — today's 1 row has `bars: null` |
| /api/alerts-engine/prob | alerts.html | Probability tab head | SAMPLED when the tab opens |
| /api/alerts-engine/scorecard | alerts.html | Scorecard tab head | SAMPLED when the tab opens |
| /api/alerts-engine/feed | iv-oi-ema.html | Alerts board rows (compact) | none today (null) |
| /api/iv-oi-ema/table, /boards/multiplier | iv-oi-ema.html | after the age line, per tab on screen | SAMPLED |
| /api/iv-oi-ema/option/:sym | iv-oi-ema.html | chart modal meta ("CE/PE pane · SAMPLED") | SAMPLED |
| /api/iv-oi-ema/table, /boards/multiplier, /api/stock-hl | home.html | Signals / 2X-5X / Market card footers | SAMPLED ×3 |
| /api/iv-oi-ema/option, /api/writing-flow/chart | shared chart drawer (ui-chart.js) | footer "Premium:" / "Writing:" | SAMPLED (iv-oi-ema/option only; the /api/chart/candles fallback has no label → none) |
| /api/writing-flow/chart | chart-any.html | writing meta chip | SAMPLED |
| /api/writing-flow/board | writing-board.html | status line | SAMPLED |
| /api/blast-watch | blast-watch.html | after the status cards | SAMPLED |
| /api/blast-watch | master-task.html | "blast recording" check line | none today — that check is not on today's task list |
| /api/stock-hl | stock-hl.html | counts strip | SAMPLED |
| /api/orb-scanner/ema-cross (`candleBars`; per alert `.bars`) | orb-scanner.html | EMA Cross status ("live 5-min candles · SAMPLED") + stock-alert rows (compact) | SAMPLED (tab not open by default) |

**Not wired (reason in `test/ui-bars-chip.test.js` EXCLUDED).** chart.html, signals4.html, command.html are RETIRED
(ui-qa: every page script is `type="text/plain"`, nothing runs) — so /api/early-signals has no live page today;
`js/system-map.js` only probes up/down; `js/gb2-alert.js` is a beep toast; /api/buylow/status, /api/trend-ride/status,
/api/signal/:inst, /api/index-chain/latest, /api/feed/index-chains have no page reader.

**Checks.** 1366 and 390: chip visible wherever the payload says sampled / official, 0 new console errors (the only
errors are the existing 404s: favicon, /api/opthl-archive on dashboard; one unnamed 404 on alerts.html in the first run, not repeated in the second — not a bars-chip request), 0 sideways page scroll (the first
run found market-data at 390 pushed to 425 px by a nowrap chip → the chip now wraps), no inner scrollbars added.

**Tests.** New `test/ui-bars-chip.test.js` (93 ✓): value → chip map, missing / null / count / unknown → none, why
quoted + escaped, dated gap note, fixture payloads, mount empties a stale slot, every page reading a labelled route
calls BarsChip and loads the script, a sweep that fails on any new public file naming a labelled route without a
chip or an exclusion, no hardcoded chip text. Six existing sandboxed tests (`ui-alert-scorecard`, `ui-alerts-s8`,
`ui-ami-heatmap`, `ui-ema-latency`, `ui-ivoiema-cols`, `ui-ivoiema-tabs`) get `BarsChip` in their sandbox. All 40
`test/ui-*.test.js` + perf-budget pass.

**Rollback.** Copy `backups/t141-bars_2026-10-13/*.html` → public/, `js/*` → public/js/, `test/*` → test/,
`233-UI-FOLLOWUPS.md` → docs/; delete `public/js/bars-chip.js` and `test/ui-bars-chip.test.js`. Static files, no restart.

## T139 Feed health card

**Where and why.** On `/data-panel.html` as section "0 · Feed health — index option chains", right under the KPI row — not
on `/home.html`. Home is already a 15-card, 4-column grid sized to one screen (`data-fit`) and its existing "Feed health"
card (`/api/ops/health` + last restart) has no room for three per-index blocks plus outage reasons that run to ~250
characters each. Data Panel is the page whose job is "which feed is slow", scrolls as a normal page, and already shows
the REST lanes this card's numbers come from.

**Data (GET only, every 30 s; 0 POST).**
- `GET /api/feed/index-chains` (S1 T68/T79) — per index NIFTY / BANKNIFTY / SENSEX: chain age = `observed[inst].ageSec`
  (feed monitor), falling back to `connector[inst].ageSec`; last chain time, arrivals, lane wait avg/max;
  `candleCoverage[inst]` → "minutesWithBar of minutesElapsed min (pct%)" + longest gap; `wsOptions.bySegment[]` →
  "withTrades of contracts traded · tradedMinutes traded min" per segment.
- `GET /api/data-quality/status` → `feed.pastOutages[]` + `feed.openOutage`. The index-chains route carries NO outage
  list; outages are one feed-wide list (not per index) and the backend keeps only the last 20 since the bot started, so
  the card says the count is a floor, not the day total (10-12's 96 outages came from server.log, not this API).
  "Today" = outages whose start falls on the IST day of the payload's `at`. Newest first; 5 shown, the rest in a
  collapsed `<details>` (page flow, no inner scroll). Each reason is shown exactly as sent, HTML-escaped.

**Rules.** STALE when age > 15 s (strictly; T68's DUE rule) unless the payload sends `staleAfterSec` or
`thresholds.staleSec` — it does not today, so the footnote says "default". FRESH otherwise. Market closed (UIKit market
state not open) → a "MARKET CLOSED — last state as of HH:MM:SS IST, day — not live" banner and per index "LAST HH:MM",
no FRESH/STALE verdict, the word LIVE never shown. Any null → "—" (coverage pct null → "—", never 0 %); empty
`bySegment` → "—" with the ladder reason. Index-chains error / ok:false → "feed health unavailable" (error in tooltip);
outage source error → "Outages today: — (outage list unavailable)" while the chain blocks still render. Both catches go
through `agCatch`. The T141 chip shows the payload's own `bars` field (SAMPLED on coverage, WS on a segment).

**Files.** `public/js/feed-index-chains.js` (pure UMD, `window.FeedIndexChains.html(chains, dq, {now, marketOpen})`),
`public/data-panel.html` (slot, CSS, loader, bars-chip.js), `test/ui-feed-health.test.js` (43 checks) with real trimmed
payloads `test/fixtures/ui-live-2026-10-13/feed-index-chains.json` + `data-quality-status.json` (00:25 IST, market
closed: NIFTY 1.2 s FRESH, BANKNIFTY 19.9 s / SENSEX 23 s STALE, 2 outages), `test/ui-bars-chip.test.js` (route wired).

**Live at 00:30 IST 13 Oct (market closed).** Banner "last state … not live"; chains arrive every few seconds even at
night (ages 3–60 s, 55–84 arrivals since the 23:5x restart); coverage "—" for all three (new IST day, no minute since
09:15 yet); WS options "—, no option contract subscribed"; 3 outages today, all "chain lane idle — no index chain was
requested or the broker did not answer". Headless Edge 1366/390: card inner scroll 0, page sideways 0, 0 POST, the only
console error is the pre-existing `/favicon.ico` 404. All 41 `test/ui-*.test.js` + perf-budget pass.

**Rollback.** Copy `backups/t139-feed_2026-10-13/data-panel.html` → public/, `ui-bars-chip.test.js` → test/,
`233-UI-FOLLOWUPS.md` → docs/; delete `public/js/feed-index-chains.js`, `test/ui-feed-health.test.js` and
`test/fixtures/ui-live-2026-10-13/`. Static files, no restart.

## T142 SENSEX fail-closed UI

**Problem.** S1's T86–T88 (docs/198 §61-62, docs/228 T87) made the SENSEX inputs fail closed: when the Dhan SENSEX
chain the bot holds is older than 60 s, undated or missing, the backend now refuses instead of answering 200 from an
old chain. Pages were built against the old 200 replies. The four shapes (read from server.js / sensex-dhan-chain.js):

| State | Route | Shape |
|---|---|---|
| gamma-blast refused | `GET /api/options/gamma-blast` | HTTP 503 `{ok:false, code:'SENSEX_INPUT_UNAVAILABLE', stale:true, chainAgeSec, reason:'SENSEX input unavailable — …'}` |
| pattern OI absent | `GET /api/pattern-signals` row | `{oiAvailable:false, oiUnavailable:'SENSEX input unavailable — …', reco:null}` |
| selftest | `GET /api/selftest` check `chainSx` | `{status:'WARN'` (stale/undated) or `'FAIL'` (nothing held)`, detail:'SENSEX input unavailable — …'}` (the route drops `stale`) |
| position | `GET /api/position` (SENSEX), `/api/nifty/position` | 200 `{stale:true, status:'PRICE_STALE', staleReason, priceAgeMs, currentPrice, target, trailStop, pnlPct}` — numbers from the LAST STORED price |

**Who reads them (Verified, grep of public/ 2026-10-13 00:3x).**
- `/api/options/gamma-blast`: only `command.html` and `command-pro.html` — both RETIRED (`data-retired`, their scripts are
  `type="text/plain"` and never run). `gamma-blast.html` and the dashboard card read `/api/gamma-blast/v2` and
  `/api/gamma-blast/status`, which T88 did not change. So no live panel shows the 503 today; the shared helper's
  `gammaView()` is ready (and tested) for the first page that does.
- `/api/selftest`: no page reads it (only `_smoke-routes.json`). Helper handles the shape; nothing to wire.
- `/api/pattern-signals`: `pattern-signals.html` (live); `signals4.html` is retired. → changed.
- `/api/position`: `trade.html` (live; SENSEX + NIFTY cards). `dashboard.html` only POSTs `/api/position/enter`. → changed.
- alerts-engine's SENSEX input row (T86) is already shown plainly on alerts.html "Live inputs right now" (ok = no, red,
  detail as sent) — unchanged.

**What changed.**
- New `public/js/sensex-failclosed.js` (UMD → `window.SxFail`): `describe(reply, inst)` → `null` (not a fail-closed
  reply) or `{down, kind, text, tone, ageSec}`. `text` is the reason AS SENT; on SENSEX it always reads
  "SENSEX input unavailable — <reason>" (prefixed only when the server text lacks it); NIFTY stale reads
  "NIFTY price stale — <reason>". Tone: 503 / selftest FAIL = red, the rest amber. `bannerHtml()` escapes, `role=status`,
  wraps long text (`overflow-wrap:anywhere`, no inner scroll). `gammaView(status, body)` → blast `null` / score "—" on
  any 503.
- `trade.html`: new `cardNumbers()`; when the reply is stale the card shows the banner + "No LTP, P&L, stop or target is
  shown from a stale price (the stop was NOT moved). EXIT will ask for the exit premium." and "—" for LTP, P&L % and ₹,
  SL, Target, Trail SL (tooltip = the reason); no "🔒 locked" badge. Entry stays (a booked fact). `priceState()` is
  unchanged, so the T111 EXIT guard still sees `stale` and asks for the premium (never sends 0). Fresh cards unchanged.
- `pattern-signals.html`: `#sxFail` line above the cards (one per index+reason); a row with `oiAvailable:false` gets an
  amber "OI unavailable" chip (tooltip = reason) instead of a Neutral "no OI", "no strike — <reason>" instead of
  "no clean directional buy", and "⚠ OI unavailable" in the table. Pattern / momentum / trend still come from candles.
  Other indices unchanged.

**Limits (Verified / Unknown).** If SENSEX has no candles either, `/api/pattern-signals` sends no SENSEX row at all, so
the page cannot know the OI reason — it shows the normal "No signals" empty state. The server's `staleReason` text still
ends "price shown is the last stored one"; the page now shows no price, and its own line says so.

**Tests.** `test/ui-sensex-failclosed.test.js` (48): helper on all four fixtures (+FAIL, PASS, NIFTY, escaping, null);
trade.html `loadLiveTrades` and pattern-signals `renderSxFail/renderCards/renderTable` cut out of the pages and run in
a vm against the fixtures — reason shown, none of 263.75 / 525.37 / 157.5 / 25.6 / ₹1,075 rendered, no throw, NIFTY
cards unchanged; no silent catch; no Telegram. `test/ui-three-pages.test.js` now also cuts `oiDown`. All 42
`test/ui-*.test.js` + perf-budget pass.

**Browser (headless Edge, 00:3x IST 13 Oct, market closed).** Live: gamma-blast SENSEX answered 200 (chain 42 s old —
the 503 was not reproducible at that moment), no open position, pattern-signals 0 signals → both pages render their
normal states. Fixture replies injected via CDP Fetch (GETs only; no click, no POST): trade.html shows the banner and
"—" ×6; pattern-signals shows the amber line. 1366 and 390: no inner scrollbars, no sideways scroll, the only console
error is the pre-existing `/favicon.ico` 404. Shots: `reports/ui/2026-10-13/t142-*.png`.

**Rollback.** Copy `backups/t142-sensex_2026-10-13/{trade.html,pattern-signals.html}` → public/,
`ui-three-pages.test.js` → test/, `233-UI-FOLLOWUPS.md` → docs/; delete `public/js/sensex-failclosed.js` and
`test/ui-sensex-failclosed.test.js`. Static files, no restart.

## T143 cached-route age

**Why.** S1's T40 (MAILBOX 2026-10-12 20:05, `route-snapshot.js`) serves the slow routes from the LAST COMPUTED
answer, stamped `computedAt` (ISO) · `ageSec` · `stale` · `snapshot{maxAgeSec, refreshing, …}`, and answers
**202** `{ok:false, pending:true, reason:'COMPUTING', <empty containers>}` while the first computation runs (503
`COMPUTE_FAILED` if it failed with nothing to show). Before this, the pages showed those answers with no age, and a 202's
empty containers were painted as real ("No signal rows", "ACCURACY · unresolved", empty regime gauges).

**What was built (Verified).** One shared helper `public/js/age-chip.js` (`window.AgeChip`), driven by the payload only:

| Payload | Chip | Page data |
|---|---|---|
| 200, age present, `stale:false` | muted "computed 42 s ago" (tooltip "As of HH:MM:SS IST", the server's stale limit, "refresh running" if so) | shown |
| 200, `stale:true` — or the age, moved on by a shared 10 s repaint, passes the payload's own `snapshot.maxAgeSec` | amber "STALE · computed 3 min ago" | shown, with its age |
| 200 with no `computedAt` / `ageSec` | amber "age unknown — not shown" | **not shown** (never old data without its age) |
| 202 / `pending:true` | blue "computing…" (tooltip = server `detail`) | **not shown**; the page says "still being computed — not an empty answer" |
| 202 after 6 re-asks | amber "still computing — [retry]" (button = one GET) | not shown |
| 503 / network error / unreadable body | red "not computed — <reason>" (escaped) | not shown |

Retry rule: `AgeChip.loader(url, {chip|after, onResult})`. A pending route is re-asked **at most once per 10 s** — the
loader's own timer and the page's own poll share one gate (a page poll inside the 10 s returns the pending state without a
fetch). While the tab is hidden the due re-ask is held and resumes on `visibilitychange`. After 6 re-asks (~1 min; the
server's hard timeout is 45-60 s) it stops; the retry button restarts it. A fresh route keeps the page's normal cadence.
Failures go through `agCatch` (counted, returned as state `failed`) — no silent catch; GET only.

**Route → page → chip shown live** (headless Edge, 00:48-00:49 IST 13 Oct, market closed):

| Route | Page / panel | Chip seen live |
|---|---|---|
| `/api/regime` | dashboard.html — Signals tab "VRP Regime" card header (gauges); index cards' 🌡️ regime chip gets the age in its tooltip and "· STALE n" when stale | "computed 17 s ago" (1366), "computed 50 s ago" (390); CDP fixture 202 → "computing…" + "Regime is still being computed by the server — nothing to show yet (not an empty answer)" |
| `/api/confirmed-signals` | dashboard.html — Trend tab "What the engines say now" header | "computed 15 s ago" (1366); "STALE · computed 50 s ago" (390 — past its 45 s limit, so amber) |
| `/api/opt-at-low/accuracy` | capture.html — header, right after the ACCURACY badge (and after the T141 bars chip slot) | "computed 87 s ago" (1366), "computed 0 s ago" (390); badge "ACCURACY · 15/20 sessions"; a 202 now reads "ACCURACY · computing…" |
| `/api/event-filter` | no live page reads it | — |
| `/api/gamma-blast/detect` | no live page reads it (gamma-blast panels read other routes) | — |
| `/api/ami-signals/build-symbols` | no live page reads it | — |
| (retired) signals4.html reads `/api/confirmed-signals` | RETIRED (OLD-PAGES): scripts are `type="text/plain"`, never run — left untouched | — |

Plain `/api/opt-at-low` (capture, ema-scanner comment) is not a T40 cached route and carries no `computedAt` — no chip.

**Tests.** New `test/ui-age-chip.test.js` (57): age formatting (s / min / h / d, null → null), IST "as of", stale
amber (payload flag and local ageing past `maxAgeSec`), 202 → computing (not usable), 503 / no-age / no-answer → not
usable, escaping; loader with fake timers + fake clock — first re-ask exactly at 10 s, 2 min of 1-per-second page polls
→ 7 GETs with min gap ≥ 10 s, cap → stuck + no timer, retry → one GET, 202→200 handed to the page via `onResult`,
hidden tab holds the re-ask then resumes; dashboard `paintRegimeBox` / `renderNow` and capture `paintAccuracyFrom` cut
out and run in a vm — nothing painted from a 202 or an age-less 200; static sweep — the only live readers are
capture.html + dashboard.html, both load `/js/age-chip.js`, read each route through `AgeChip.loader`, no raw fetch
left. `test/ui-bars-chip.test.js` lists `js/age-chip.js` as an exclusion (names routes in its header only). All 43
`test/ui-*.test.js` + perf-budget pass.

**Browser.** 1366 and 390, live and with the CDP 202 fixture (GET only, no click, no POST): no new console errors (only
the pre-existing `/api/opthl-archive` and `/favicon.ico` 404s; one run also logged a browser-extension's noise, not
from this repo); no sideways scroll on the default views; the only inner scroller found is the rail `aside.agrail`
(pre-existing, navigation). Shots: `reports/ui/2026-10-13/t143-*.png`.

**Rollback.** Copy `backups/t143-age_2026-10-13/{dashboard.html,capture.html}` → public/, `ui-bars-chip.test.js` →
test/, `233-UI-FOLLOWUPS.md` → docs/; delete `public/js/age-chip.js` and `test/ui-age-chip.test.js`. Static files, no
restart.

## T140 Tick archive card

**Why.** S1 T85 shipped the raw tick archive (docs/243) with `GET /api/ticks/status` but no page. A dropped tick is lost
data; the owner's rule is that a drop must never be hidden.

**What was built (Verified).** `public/js/tick-archive-card.js` (`window.TickArchiveCard`, pure functions, no fetch) and a
card "0b · Tick archive" on `/data-panel.html`, right after the T139 Feed health card. One GET every 30 s; the error path
goes through `agCatch('data-panel.ticks', …)`; 0 POST.

| Field (payload) | Shown as | Rule |
|---|---|---|
| `today.rows` | Rows written | null → "—" |
| `today.bytes` / `rawBytes` / `ratio` | MB on disk (gzip), raw MB, ratio | MB = bytes ÷ 1,048,576; under 1 MB keeps 3 decimals (never "0 MB") |
| `estMBPerDay` + `estWhy` | MB per day (estimate) + the reason text exactly as sent | null → "—", estWhy still shown |
| `today.drops`, `process.drops`, `today.dropsBy`, `process.dropsBy` | Drops card: today / since bot start, one line per non-zero reason (queue full, slow disk, disk floor, write error, shutdown, or any new key the backend adds) | **RED** (card border + DROPS pill) whenever ANY of these is > 0 — a reason > 0 is red even if the total says 0; a total > 0 with no reason says so |
| `disk.daysLeft`, `freeGb`, `minFreeGb`, `hardFloorGb`, `checkedAt`, `error` | Disk card | `disk.low` → **AMBER** (DISK LOW); `disk.floor` → RED (archiving stopped); daysLeft null → "—" with why |
| `attached` / `enabled` / `writer` / `lock` / `disabledWhy` | amber "NOT RECORDING" line with the reasons as sent | only when one is false |
| `errors`, `lastError` | red line | only when present |
| endpoint error / not JSON / `ok:false` | "tick archive status unavailable" (error in the tooltip) | no stale numbers |
| market closed (UIKit market clock) | "MARKET CLOSED · last state as of HH:MM:SS IST, day (last tick written) — not live" | falls back to the disk check time |

**Live (headless Edge, 00:53 IST 13 Oct, market closed).** 439 rows, 0.010 MB gzip (0.050 MB raw, 4.8×), 429
instruments, first/last tick 00:07:10 / 00:52:22; estimate "—" with "under 5 session minutes written — too early to
extrapolate"; drops 0 (green, all five reasons 0); disk OK, 166.6 GB free, days left "—". The real MB/day is UNKNOWN
until the first full session is recorded (docs/243 §6).

**Tests.** New `test/ui-ticks.test.js` (39) on a real trimmed payload `test/fixtures/ui-live-2026-10-13/ticks-status.json`:
drops > 0 → red + each reason with today / since-start counts; process-only drop, reason-only drop, total-without-reason,
unknown reason key all red and shown; disk.low → amber + "18 days" amber; floor → red; estWhy shown; null → "—" (never a
fake 0); ok:false / null → unavailable text; closed banner with the last tick time; page wiring (slot after T139, GET only,
agCatch, no inner scroll CSS, no catch in the module, no Telegram). All `test/ui-*.test.js` + perf-budget pass.

**Browser.** 1366 and 390 live: no sideways scroll, no inner scroller in the card (attempted scroll), nothing wider than
the viewport, 0 POST; only the pre-existing `/favicon.ico` 404. Shots: `reports/ui/2026-10-13/t140-data-panel-live-*.png`.

**Rollback.** Copy `backups/t140-ticks_2026-10-13/{data-panel.html → public/, 233-UI-FOLLOWUPS.md → docs/}`; delete
`public/js/tick-archive-card.js`, `test/ui-ticks.test.js`, `test/fixtures/ui-live-2026-10-13/ticks-status.json`. Static
files, no restart.

## T153 Paper books: before vs after the risk limits

**Why.** Owner A17 (2026-10-13 00:30) switched on the shared paper risk limits (S1 T130, docs/244). The owner wants the old
paper figures kept SEPARATE from the new ones. S1 asked for this in MAILBOX 2026-10-13 01:05. `GET /api/paper/books` now adds
`booksScope`, `preLimits` and `postLimits` (live after S1's pre-09:15 restart; 01:4x the running bot does not send them yet).

**What the Home "Paper books" card shows.** When the body has `preLimits` or `postLimits`, a block sits under the T57 totals.
It has two columns, side by side at 1366 (the card then takes the full grid row) and stacked on a phone. They are never added together:
- **Before the limits · FROZEN** (જૂના paper આંકડા): `preLimits.totals.realizedRs.value` / `tradesN.value` exactly as sent, plus
  the archive time, last day and folder. Per book: realised + trades from the archive. A book on the backend's `notInTotal` list
  is marked "(not in total)". ABSENT books get no row. The replay table (`counterfactual`) shows day, taken n/₹, "limits would take" n/₹
  and refused, with the caveat "a few trades on one day are not evidence of an edge". If the status is not FROZEN, the card shows the status and reason and no figure.
- **After the limits** (નવા નિયમ પછી): the gate state is COUNTING / NO GATED ENTRY YET / NO GATE / UNREADABLE, with ENFORCED or NOT ENFORCED.
  - COUNTING: realised since the limits, entries · open, wins · losses. Unknown ₹ P&L is counted and flagged PARTIAL, never added as ₹0. Per engine table.
  - NO_ENTRY_YET: the card says it in words. The backend's zero totals are NOT painted as ₹0.00.
  - NO_GATE / UNREADABLE: the reason only. No figure and no limits table.
  - **Limits now** (from `postLimits.limits`): rule, limit, now, and a state of "BLOCKS new entries" or "room". The loss limit is shown as ₹ with no sign. One-per-underlying shows on/off and "NIFTY 1" (or "none").
  - **Today per engine** (from `today.byEngine`): allowed, refused (tooltip: distinct), exits, last reason.
  - Exits of positions opened before the limits are listed apart, as "not gated trades".
- The page computes no total. A body without the new fields renders the T57 card unchanged.

**Files.** `public/js/home-books.js` (`splitHtml`, `ruleVal`), `public/home.html` (CSS `.pb-split`, `#cBooks.pb-wide`, script `?v=20261013`),
`test/ui-paper-limits.test.js` (40), `test/fixtures/ui-paper-limits-2026-10-13/paper-books.json`. In the fixture, books/totals come from the live body at 01:4x,
`preLimits` = `paper-books.js preLimits()` on the real archive (read only), and `postLimits` is HAND-MADE in the exact shape of
`paper-books.js postLimits()` + `paper-gate.js status()`.

**Checked.** All 45 ui-* suites, perf-budget 47, testing-rule, repo-integrity pass. Headless Edge ran home.html with the fixture served in place of
the route at 1366/390 × dark/light: columns 510 + 510 side by side at 1366 and stacked at 390; 0 sideways scroll, 0 inner scroll, 0 table clip,
0 non-GET; only the favicon 404. Shots: `reports/ui/2026-10-13/t153-*.png`.
**Still to do:** a live-payload check after S1's restart.

**Rollback.** `git checkout <parent> -- public/home.html public/js/home-books.js`; delete `test/ui-paper-limits.test.js` and
`test/fixtures/ui-paper-limits-2026-10-13/`. Static files, no restart.

## T152 Dhan calls today (Home card)

**Why.** Owner order 2026-10-13 01:17: Dhan calls are split between the sessions (S3 only 16:00–08:00 IST, S2 makes 0 calls).
S1 built the shared day counter (T158, `api-calls.js`, docs/248) and its read-only route `GET /api/api-calls/today`
(live since the 03:08 restart, MAILBOX 2026-10-13 07:31). No page showed it.

**What the card shows** (`#cCalls`, after "API spend"). Only the counter's own numbers; the page adds nothing:
- Day total, day limit with the backend's `pctUsed`, and where tools / S3 stop (`toolLimit`) with `remainingForTools`. A meter shows `pctUsed`.
- One row per source in `bySource`, `caps` or `refused.bySource`: bot (S1), S1 tools, Phase 4 (S1), S3 backtest, then any unknown
  source name as sent (escaped). Columns: used, cap (`caps[source]`; bot = "count only" when `enforceBot` is false; else "no own cap"),
  % of cap, refused. S3 carries its "Dhan 16:00–08:00 IST" window (owner rule; the counter does not send it).
- Header state, decided from the counter's numbers in this order:
  TOOLS STOPPED (red, total ≥ toolLimit) → CAP HIT (red, a source at or over its cap) → REFUSED (red, any refusal, with codes) →
  OVER LIMIT (amber, total ≥ limit; the bot is counted, not stopped) → NEAR (amber, ≥ 80 % of a cap or of the day) →
  OLD DAY (amber, the file is not today's IST day) → OK.
- Missing file (`exists:false`) → "today's counter file not created yet" (never 0). 404 / network / ok:false → "call counter unavailable".
  A null field → "—".
- **Not shown on purpose:** an "S1 share 25,000". The owner's relay named it, but the counter has no S1 cap. The bot is COUNT_ONLY
  (owner A19 is still open), so the card says "counted, never refused (owner A19 open)" instead of inventing a share.

**Files.** `public/js/home-calls.js` (new, pure, `window.HomeCalls`), `public/home.html` (card, CSS `.ac-*`, `loadCalls` in `loadAll`, agCatch),
`test/ui-calls.test.js` (new, 33), `test/fixtures/ui-calls-2026-10-13.json` (the real body at 07:34 IST), `test/ui-qa.test.js` (route allowed),
`test/ui-paper-books.test.js` (the refresh-list check now looks for `loadBooks()` anywhere in `loadAll`, not at the exact end).

**Checked.** All 47 ui-* suites + perf-budget pass. Headless Edge on the live bot: 1366 and 390, card content width = card width (an
earlier clip of "4.3% used)" / "34,267" at the 255 px card was fixed by letting the values wrap), page sideways 0, 0 non-GET,
console only the known favicon 404. Live 07:36: OK, total 1,734 of 40,000 (4.3 %), bot 1,734 count only, S3 — of 15,000.
Shots `reports/ui/2026-10-13/t152/`.

**Rollback.** `git checkout <parent> -- public/home.html test/ui-qa.test.js test/ui-paper-books.test.js`; delete
`public/js/home-calls.js`, `test/ui-calls.test.js`, `test/fixtures/ui-calls-2026-10-13.json`. Static files, no restart.

## T146 High-Low drawer: "levels as of <bhav day>" + why a level is missing

**Why.** S1 T131 (daily NSE bhavcopy catch-up) is DONE, so the High-Low levels of a stock now come from a named bhav day.
The drawer foot said only "levels missing (reason in the API): ORBH, ORBL, …" — the reason was in the payload but not on the screen,
and the day the levels came from was not shown.

**What changed.** With the drawer's "High-Low zones" switch on (T56), the foot now says, from the payload only:
- `levels as of <sources.daily.previousSession> (<sources.daily.source>)`, e.g. "levels as of 2026-10-09 (bt-data/bhav-equity (NSE bhavcopy, …))".
  If `sources.daily.lastHeld` is newer than the day used, it adds "newest day held <day>".
- `missing: <types> — <reason>` for every null level, grouped by reason (ORBH, ORBL share one line). A null level with no
  `missing[]` entry is still listed with "no reason sent"; a `missing[]` type that is not in `levels` is listed too. A missing level is never written as 0.
- No sources block → "levels as of —". ok:false → nothing extra (the switch already says "unavailable").
"Stock pages" get this through the same shared drawer (every `UIKit.openChart` page); no page has its own High-Low level list.

**Files.** `public/js/autochart-pack.js` (`hlLevels`, `hlLevelsText`, pure), `public/js/ui-chart.js` (High-Low foot line, escaped),
`test/ui-hl-levels.test.js` (new, 17), `test/fixtures/ui-hl-levels-2026-10-13.json` (real RELIANCE body 2026-10-13 07:4x).

**Checked.** All ui-* + perf-budget + no-repaint + ema-scanner pass (50 files). Headless Edge on the live bot (alerts.html → drawer RELIANCE 5m,
High-Low switch on): 1366/390 foot reads "levels as of 2026-10-09 … missing: CE_WALL, PE_WALL, MAX_CW, MAX_PW — no option OI series held for this day …",
page sideways 0, 0 non-GET, console only the favicon 404. Script + shots `reports/ui/2026-10-13/t146/`.

**Rollback.** `git checkout <parent> -- public/js/autochart-pack.js public/js/ui-chart.js`; delete `test/ui-hl-levels.test.js` and the fixture. Static files, no restart.

## §T147 (part A) — Alert scorecard: sampled / official bars, coverage per day, what was not measured (2026-10-13 08:3x)

**Why.** S1 T132 is DONE: GET /api/alerts-engine/scorecard?bars=official is live on the running bot (bars:"official",
officialCoverage index 537/1175 = 45.7 %, stock 1905/5988 = 31.8 %, unmeasuredReasons[]). The page only ever read the
default (sampled) body. Part B (per-rule delivery latency p50/p90/over30s) waits for S1 T134 — no field exists yet.

**What changed (public/alerts.html, Scorecard tab only).**
- A "Bars: Sampled (live) | Official 1-min" switch (aria-pressed). Sampled = the plain route (backend default);
  Official = GET ?bars=official. GET only.
- Official view: total coverage index/stock "x of y (p%)" exactly as sent, plus one line per trading day; a trading day
  without the official file shows red "no official file — <why as sent>". Contracts without official bars are said to be
  left out (the backend does not fill them from sampled bars).
- If Official was asked but the payload says another bars label (or none) → red line "the numbers above are NOT on
  official bars". The BarsChip from the payload stays.
- "Not measured: N alerts · K reasons" (headline.unmeasured + unmeasuredReasons[] as sent, top 8, then "+ more"),
  escaped; unknown total → "—".
- Footer: "Delivery latency per rule (p50 / p90 / over 30 s): — not measured by the server yet" (T134), never a number.
- A reply for the previous choice that arrives after the user switched is dropped.

**Checked.** test/ui-alert-scorecard.test.js 24 → 38 (fixture `test/fixtures/ui-scorecard-official-2026-10-13.json`,
trimmed real body). All ui-* + perf-budget + testing-rule + repo-integrity pass. Headless (live bot, every non-GET
aborted) 1366/390: sampled head first, Official → coverage 45.7 % / 31.8 %, 10-09 41.2 %/28.1 %, 10-12 50.2 %/35.5 %,
"Not measured: 210 alerts · 10 reasons", latency "— not measured", sideways 0, 0 non-GET, console only the favicon 404.
Script + shots `reports/ui/2026-10-13/t147/`.

**Rollback.** `git checkout <parent> -- public/alerts.html test/ui-alert-scorecard.test.js`; delete the fixture.
Static file, no restart. Backup `backups/t147-scorecard_2026-10-13/`.

## §T147 (part B) — per-rule delivery latency column (2026-10-26 loop, S2)

**Why.** T132/T134 closed on the S1 side of the data plumbing; the live `/api/alerts-engine/scorecard` payload
still carries no `latency` on `byRule[]` rows (S1 T134 = the measurement itself). The UI must be READY and
payload-driven: add the column now, show "—" until the backend measures, and flip to real numbers the day
T134 ships — with zero further UI work.

**What changed (public/alerts.html, Scorecard tab only).**
- New 11th `<th>` "Latency p50/p90/&gt;30s" between "Random p95" and "Gate (backend)"; empty-state colspan 10 → 11.
- `scLat(r)` renders `rule.latency {p50Sec,p90Sec,over30s}` **as sent** (scNum, 2 decimals): absent or
  all-null → `<span class="dim">—</span> not measured by the server yet` (never a number, never 0);
  `over30s > 0` → red `data-latch="over30"` flag chip ("flagged, not coloured good").
- Foot is conditional on `anyLat` (some row carries latency): "from the backend, as sent" ↔
  "the server does not measure it yet, so each row reads "—" (never a number)."
- The test's page read normalizes `\r\n` → `\n` first (core.autocrlf=true checkout), so the sandbox-anchor
  checks stay line-ending-agnostic.

**Tests.** test/ui-alert-scorecard 38 → 46 (scLat header/absent/all-null/as-sent/over30-flag/in-row/colspan,
foot both states; fails on the old file). All test/ui-* + perf-budget green. Headless Edge 1366/390 on
`/alerts.html?tab=scorecard` with the official fixture (latency stripped): no horizontal overflow, the column
renders, every latency cell reads "—", 22 GET-only API calls, 0 JS errors (check script
`backups/t147b_2026-10-26/t147b-headless-check.js`).

**Rollback.** `git checkout <parent> -- public/alerts.html test/ui-alert-scorecard.test.js`.
Static file, no restart. Backup `backups/t147b_2026-10-26/`.

## T169 — feed chips keep DEGRADED / DEAD_UPSTREAM as sent (2026-10-13 10:4x, market hours, S2)

**Problem.** S1 will add two new source states after 15:30 today: T166 `DEAD_UPSTREAM` (NSE Financial_Results RSS
frozen at the publisher, newest item 2026-08-24) and T167 `DEGRADED` (nse-deals: 22 of 45 reads time out, data
still arrives). `public/js/feed-state.js` (T52 rule) turns ANY non-OK/EMPTY state with a failure count > 0 into a
red **BLOCKED "last OK x ago"**. Live nse-deals carries `failed: 22`, so the day S1 ships DEGRADED, every page
using FeedState (news-panel, home, master-task, system-map, news-diagram) would have shown BLOCKED: a source that
works half the time painted as dead. On news-panel the card dot also had no colour for either new state (dot was invisible).

**Change.** feed-state.js: `JUDGED = { DEGRADED: warn, DEAD_UPSTREAM: bad }`, the backend's own verdict on a
source with failures, kept as sent (amber / red), never re-painted BLOCKED by the count. "Never succeeded"
(lastOkAt null + failures) still wins → BLOCKED. Every other state keeps the T52 rule.
news-panel.html: amber DEGRADED and red DEAD_UPSTREAM dots + card borders; DEAD_UPSTREAM card shows the feed's
newest-item age + "the publisher stopped updating this file"; DEGRADED card shows "<failed> of <reads> reads
failed · showing the last good read" (both numbers as sent, line hidden if either is missing).

**Evidence (Verified).** test/ui-feed-state 41 → 49 (shapes = live /api/news-panel 10:34). All 48 files
(ui-* + perf-budget) pass. Headless Edge 1366/390, GET only: live page unchanged (deals OK, results STALE);
the live body with deals → DEGRADED and results → DEAD_UPSTREAM (changed only in the page's copy, server
untouched) gives an amber dot + "22 of 45 reads failed", and a red dot + "newest item 50 days ago · the publisher
stopped updating this file"; sideways 0, console errors 0, non-GET 0. Script + shots `reports/ui/2026-10-13/t169/`.

**Rollback.** `git checkout <parent> -- public/js/feed-state.js public/news-panel.html test/ui-feed-state.test.js`.
Static files, no restart. Backup `backups/t169-feedstate_2026-10-13/`.

## T171 — Feed health card: per-index outages from /api/feed/index-chains outagesToday (2026-10-13 11:4x, market hours, S2)

**Problem.** The data-panel Feed health card (T139) could only show ONE feed-wide outage list from
/api/data-quality/status, capped at the last 20 (a floor, not the day total). S1 announced (MAILBOX 11:14) a
per-index view `outagesToday{day, staleSec, session, rule, byIndex{INST:{count, rows[{at,to,durationSec,gapSec,reason}],
truncated, open|null, arrivals, lastChainAt}}}` from index-outages.js, wired at the after-15:30 restart.

**Change (public/js/feed-index-chains.js, public/data-panel.html).** When the payload carries `outagesToday.byIndex`:
each index card gets an "Outages today" row with the exact count as sent ("0 · STALE NOW" when `open` is set — the
since-time sits in the tooltip, so the value column never squeezes the labels on a phone); a section "Outages today,
per index" lists each index newest first (the backend keeps oldest-first), 5 shown + the rest in a `<details>`,
"newest N kept of COUNT" when truncated, the open stretch as a red STALE NOW chip with its reason, an index that
never arrived → "—" + why (never 0), session + rule text as sent, and "counted since the bot start that added this
counter; outages earlier today are not measured (not 0)". A counter for another IST day is named, not mixed in.
`outagesToday.staleSec` counts as the backend STALE threshold. The feed-wide list then folds into a `<details>`.
Without the field (the running bot) the card is byte-for-byte the old one.

**Evidence (Verified).** test/ui-feed-health 43 → 58, the per-index payload produced by S1's own IndexOutages
module (read only), so the test pins the real contract. 50 files (ui-* + perf-budget + repo-integrity +
testing-rule) pass; ema-scanner fails on S1's new test/ws-hole-t170.test.js (unregistered reference, MAILBOX).
Headless Edge 1366/390, GET only: live card unchanged; live body + an injected IndexOutages view (page copy only,
server untouched) renders per-index counts and lists; sideways 0, inner scroll 0, clip 0, non-GET 0, console only
favicon 404. First 390 shot showed the long STALE NOW text squeezing labels → shortened (fixed before commit).
Script + shots `reports/ui/2026-10-13/t171/`.

**Rollback.** `git checkout <parent> -- public/js/feed-index-chains.js public/data-panel.html test/ui-feed-health.test.js`.
Static files, no restart. Backup `backups/t171-outages_2026-10-13/`.

## T144 (prep) — Account risk panel vs S1's committed risk-module.mount.js (2026-10-13 12:4x, market hours, S2)

**Problem.** The option-system Account risk panel (T106) was built against a 404. S1 committed the read-only
routes (T129, b95f641e, risk-module.mount.js): `GET /api/risk-module/status?scope=account|own` = status() verbatim +
`readOnly:true` (+ `cached:true` within 3 s), `GET /api/risk-module/can-enter?underlying=U&scope=own|account`
(record:false), `scope=paper` → 400 `{error, use:'/api/paper/gate'}`, and on failure a JSON 500
`{ok:false, error, anyWouldBlock:true, readOnly:true}` (can-enter 500: `allow:false` + "check failed" reasons).
The page treated EVERY non-OK answer as "not on this server", so a 500 would have said "not mounted" instead of the
server's error and its fail-closed flag, and a can-enter 500 (allow:false) would have shown "not exposed".
The route is mounted only at S1's after-15:30 restart, so the live check itself waits.

**Change (public/js/risk-panel.js, option-system.html ?v=20261013).** A JSON error answer is read, not dropped:
status 400/500 → "risk module error (HTTP n): <error as sent>" + "fail-closed: the server says anyWouldBlock yes —
treat every rule as at its limit; no figure shown" when the body says so + "use <use>" when sent; no rule rows, no ₹.
can-enter error with a boolean `allow` → shown as sent (500 → would block: yes + the reason). HTML / non-JSON 404 →
"risk data unavailable … not mounted on this server yet (S1 task T129)". `readOnly:true` → READ ONLY badge in the
meta line (only when the server sends it); `cached:true` → "(server cache)" by the as-of.

**Evidence (Verified).** Sample of the mount's real answers on today's ledgers (stub app, real data dir, GET handlers,
record:false; no file written — data/risk-module/ still absent) in test/fixtures/ui-risk-2026-10-13.json: account =
daily loss ₹-1,096 / ₹-10,000 OK, open 5 / 3, trades 7 / 6, losses 2 / 2, one-per-underlying (NIFTY 2, SENSEX 2,
BANKNIFTY 1) all wouldBlock, PARTIAL (strangle-engine, trend-ride-engine open not persisted), enforced false;
can-enter own NIFTY allow true. test/ui-risk 45 → 62 (sample panel, 400/500 bodies from the mount's code,
boot with a fake fetch: HTML 404 / JSON 500 / 200 + can-enter 500). 50 files (ui-* + perf-budget + repo-integrity +
testing-rule) + ema-scanner 79 pass. Headless Edge 1366/390 GET only (sample served to the page copy only):
live → "risk data unavailable … HTTP 404 … not mounted yet"; sample → rows as above; 500 → error + fail-closed;
sideways 0, panel clip 0, non-GET 0, console only the expected 404/500 lines. Script + shots
`reports/ui/2026-10-13/t144/`. Remaining for T144: the live check after S1's restart (fixture from the live server).

**Rollback.** `git checkout <parent> -- public/js/risk-panel.js public/option-system.html test/ui-risk.test.js`.
Static files, no restart. Backup `backups/t144-risk_2026-10-13/`.

## T172 — iv-oi-ema IV %ile: "short" only when the backend's day counts say so (2026-10-13 12:4x, market hours, S2)

**Problem.** The IV %ile cell printed "short N/Md" for EVERY null percentile. Live /api/iv-oi-ema/table 12:3x:
FINNIFTY and MIDCPNIFTY send `iv.pct null, pctDays 93, pctMinDays 20, iv.now null, history 'IV history short
(93/20 days)'` — 93 days is MORE than the 20 needed; the real reason is that there is no live IV reading for those
two indices (no chain captured, S1 T137). The page said "short 93/20d"; it also printed a missing day count as 0.

**Change (public/js/iv-oi-ema-view.js, new pure ivPctCell, exported on window.ivOiEma).** pct sent → the number.
pct null: "short d/Md" only when pctDays < pctMinDays (both numbers sent); iv.now null → "n/a" with the tooltip
"no live IV reading now (IV Now is empty), so no percentile"; otherwise "—". The tooltip always carries the
backend's iv.history text as sent ("server: …"); a null day count shows "—", never 0. T149 (percentile for the two
indices once T137 captures their chains) is unchanged and still waits on S1.

**Evidence (Verified).** test/ui-ivoiema-cols 48 → 54 (the live FINNIFTY iv object verbatim, short 7/20, sent pct,
null pctDays, escaping). 52 files (ui-* + perf-budget + repo-integrity + testing-rule + iv-oi-ema + ema-scanner)
pass. Headless Edge 1366/390 live INDEX tab, GET only: NIFTY 70 · SENSEX 67 · BANKNIFTY 64 (unchanged) ·
FINNIFTY n/a · MIDCPNIFTY n/a; sideways 0, page errors 0, non-GET 0. Script reports/ui/2026-10-13/t144/t172-headless.js.
Backend text "IV history short (93/20 days)" is misleading too → MAILBOX S2 → S1 12:40.

**Rollback.** `git checkout <parent> -- public/js/iv-oi-ema-view.js test/ui-ivoiema-cols.test.js`. Static, no restart.
Backup `backups/t172-ivpct_2026-10-13/`.

## T173 contract name format (2026-10-13 13:3x, market hours, S2)

**Owner order.** Every option contract on every dashboard is written exactly like Dhan's chart search:
`AMBUJACEM 27 OCT 2026 CE 280.00` (index: `NIFTY 28 OCT 2026 CE 24850.00`). Before this, pages wrote short forms
("280 CE", "24850CE", "NIFTY 24500PE / 25000CE", "ATM CE") and most of them left the expiry out.

**Formatter.** `public/js/contract-name.js` → `window.agContract(input, opts)` → `{ text, html, node, parts, complete }`,
plus `.text()`, `.html()`, `.parseExpiry()`, `.copy()`. ui-kit.js carries the identical block and exposes
`UIKit.formatContract` (the parity is a test). Pages load contract-name.js in `<head>` because ui-kit.js loads at the
end of `<body>`, after the inline scripts. Whichever file loads first installs it.
- If the payload has `contractName`, it is shown **verbatim**. S1 was asked to send it (MAILBOX 13:00).
- Otherwise the name is built from symbol/underlying/inst, expiry, CE/PE (CALL/PUT/BUY_CE…) and strike.
  - Expiry can be ISO, ISO with a zone, epoch seconds or ms, "27-Oct-2026", "27OCT26", "20261027" or "27-10-2026". It is read as the **IST** calendar date. An impossible date such as 30 Feb counts as unknown.
  - DD has 2 digits, MON is uppercase, the strike has exactly 2 decimals and no comma.
- Missing parts are listed, never guessed: `TCS PE 3100.00 — (expiry unknown)`.
- HTML:
  - CE is a green chip and PE a red chip (tokens.css, dark and light).
  - The strike is bold, numbers are tabular, and the name wraps. No nowrap, no ellipsis.
  - ATM/OTM1/moneyness is a small tag **after** the name and is never copied.
- Copy is a real `<button>` with aria-label "Copy contract name".
  - Its "Copy" label is CSS-only, so table CSV and filters read just the name.
  - The click is caught in the capture phase, so a row's own click (open chart, history) does not fire.
  - It uses navigator.clipboard and falls back to a hidden textarea. Failures go through agCatch, never a silent catch.
  - It shows the toast "Copied" (UIKit.toast, or a tiny fallback).

**Pages changed (39 + 6 shared scripts).**
- Pages: agents, alerts (inbox, summary, capture, toast), ami-feed, ami-heatmap, ami-signals, big-multiplier, blast-watch, capture, chart-any, dashboard, ema-scanner, fno-2x, fno-table, fo-monitor, gamma-blast, greeks, iv-oi-ema, move-watch, oi, opt-watch, option-chains, option-watchlist, orb-scanner, pattern-signals, payoff, pop, quant, signal-heatmap, stock-hl, strangle-monitor, strategy, strike-history, trade, writing-board.
- Shared scripts: js/iv-oi-ema-view.js (multiplier, lottery, writing and alerts tabs, ATM panels), js/ui-chart.js (the chart drawer title and the ATM series names), js/writing-overlay.js, js/gb2-alert.js, js/links.js, js/dashboard.js.
- Short-form guard hits went from 80 to 0. About 145 render sites were replaced, counting titles, confirms and toasts.
- Sort comparators were not changed. CSV now carries the full name.
- These pages have no contract render, so they are unchanged: home, results-watch, news-panel, news-diagram (CALL/PUT there is a direction, not a contract), reels, outlook, option-system, screener, two-side, universe, watchlists.

**Honest "(expiry unknown)" — S1 decisions.** These payloads carry no expiry today. The pages already pass
`expiry` through, so adding the field on the server fills the names in with no page change:
- /api/watchlist, /api/option-strike-history and /api/option-chain-full (dashboard and trade market quotes, H/L log, record modal, BUY confirm).
- /wh/capture and /api/opt-at-low (capture).
- writing-flow `board()` rows: R.expiry is there but not copied into the row (writing-board, iv-oi-ema writing).
- /api/pop/scan and /api/pop/status, the pattern-signals APIs, the oi signal rows, /api/hl-accuracy.
- The alerts-engine revAgainstOpen contract (`expiry: null`), agents-engine DIR trades, manual positions.
- Also found: /api/signal returns the SENSEX signal whatever `?inst=` says (server.js ~3174).

**contract-ok markers (19).** Every one is a label or a key, not a contract name. Each line carries its reason:
- column and select labels ("ATM CE premium", "ATM CE bid/ask");
- Map, dedupe and change-detection keys;
- strategy `_newLegKey`;
- fallbacks that run only when the formatter is absent (node test sandboxes);
- move-watch's rolling-ATM chart label.

**Evidence.**
- **Verified.** test/ui-contract-name.test.js has 46 assertions:
  - 23 format cases;
  - HTML chips, Copy text, tag not copied, CSV text = copy text;
  - CSS tokens, wraps;
  - no silent catch;
  - parity with ui-kit;
  - the static guard over 105 files (retired pages excluded);
  - load order on 33 pages, and guards in the 6 shared scripts.
- **Verified.** All 48 test/ui-*.test.js files and perf-budget pass.
- **Measured.** Headless Edge at 1440 and 390, GET only, live bot 13:2x. Screenshots and JSON are in reports/ui/2026-10-13/t173-* (script t173-shots.js). The pages were home, iv-oi-ema, alerts, opt-watch, trade, results-watch, news-panel, dashboard, stock-hl, gamma-blast, capture and ema-scanner.
  - Sideways page scroll was 0, non-GET requests 0, page errors 0.
  - The dashboard needed more than 30 s to reach networkidle (its live polls), as before.
  - A fixture name (BANKNIFTY 28 OCT 2026 PE 55500.00 + OTM1) in a 150 px cell wrapped on every page and was never cut.
  - Live names, for example: ICICIPRULI 27 OCT 2026 PE 460.00, HDFCBANK 27 OCT 2026 CE 670.00, BANKNIFTY 27 OCT 2026 PE 54100.00, NIFTY 13 OCT 2026 PE 22550.00.
  - Names in tables wrap inside their cell (ema-scanner contract cell 104 px).
  - At 390, a few names sit past the screen edge inside an old sideways box: 2 on the dashboard (#stkCE/#stkPE, 18/12 px over before and after) and 6 on ema-scanner (in `.tw`). They are reachable by scrolling that box, not clipped.
  - **Known, not caused by T173:** the old wide tables (`.tw` / `.tbl-wrap` with overflow-x:auto on ema-scanner, gamma-blast, stock-hl, capture, opt-watch, trade) still scroll sideways inside their box. They did the same in the backup versions served through the same browser (t173-measure-before.json). The widest cells are long "why" texts, not contract names. Removing those inner scrollers is a separate task.

**Rollback.** `git checkout <parent> -- public/ test/ui-contract-name.test.js` for the T173 files, or copy back from
`backups/t173-contract_2026-10-13/`. Static files, no restart.

## T176 broker chart button (2026-10-13 14:1x, market hours, S2)

**Owner order.** Every contract name gets an "Open in broker chart" action. A left-click on the name still opens
our own chart drawer.

**What the owner sees.**
- A small **"↗ Broker"** button after **Copy**, next to every contract name, on every page that uses the shared
  formatter (contract-name.js / UIKit.formatContract, 35 pages).
- Click it:
  1. the exact name (for example `AMBUJACEM 27 OCT 2026 CE 280.00`) is copied to the clipboard;
  2. `brokerChart.baseUrl` opens in a new tab (`window.open(url, '_blank', 'noopener,noreferrer')`);
  3. a toast says **"Copied — paste in symbol search"**.
- No base URL set yet: the name is copied only, and the toast says **"Copied — set the broker chart URL in
  Settings"** with a link to `/option-system.html#brokerCard`.
- **Deep link (later).** If `brokerChart.symbolUrlTemplate` is set, the button opens the filled template instead
  of the base URL. The name is still copied.
  - `{TOKEN}` = the Dhan securityId of the contract (only when the payload carries `securityId` / `security_id` /
    `token`… as digits).
  - `{SYMBOL}` = the exact contract text.
  - Every value goes through `encodeURIComponent`, so `&`, `=`, `#` cannot add keys.
  - A template that needs `{TOKEN}` on a contract without a securityId falls back to the base URL.
- **Middle-click** on the name (auxclick button 1) and a **~550 ms long-press** on a phone (fired on touchend,
  which counts as a user gesture) do the same as the button. A short tap or a scroll does not. The click that
  ends a long-press does not open the drawer.

**Safety: `agContract.isSafeBrokerUrl(url)`.** The UI refuses (never opens, shows a warning toast with the
reason) a URL that:
- is not `https://`;
- has a `user:pass@` (or `user@`) part;
- has a query or `#fragment` key naming a login/session secret: token, access_token, refresh_token, id_token,
  session, sessionid, auth, authorization, jwt, key, api_key, apikey, secret, client_secret, password, pwd,
  signature, and anything containing token / session / auth / passw / secret;
- has a JWT-looking value (`eyJ….…`) under any key.

The one exception is a token/securityId-type key whose value is exactly the placeholder `{TOKEN}`, or, after
filling, that same numeric securityId. `password={TOKEN}` and `session={TOKEN}` are still refused. A
non-numeric "token" in a payload is never written into the page. An unsafe template is refused outright; the
UI does not quietly switch to the base URL.

**Config.** `brokerChart { broker, baseUrl, symbolUrlTemplate }` in config/option-system.json. S1 adds the key and
its validator (MAILBOX 13:55).
- Read from `GET /api/option-system`, either `values.brokerChart` or the `brokerChart.*` keys.
- Read **once per page**, as one shared Promise.
- The page's polls on the dashboard were measured at 38 s for this GET mid-session, behind dozens of queued
  polls, so:
  - the GET starts while contract-name.js loads in `<head>`, before the polls (only from that file, not from
    the ui-kit copy);
  - the last good copy is kept in localStorage (`ag.brokerChart.v1`, URLs only, checked again at use), so the
    click can open the tab inside the gesture;
  - the GET gives up after 4 s: the name is copied, the toast says "broker settings not loaded yet", and the
    next click retries.
- Every failure goes through agCatch. There are no silent catches.

**Settings card.** "Broker chart" card on /option-system.html (`#brokerCard`, right column above the change log):
- fields: broker name, base URL, URL template;
- help text: `{TOKEN}` = Dhan securityId, `{SYMBOL}` = exact contract text, and no login tokens;
- live validation with the same `isSafeBrokerUrl`;
- **Test** opens the base URL, or the template filled with a sample (`NIFTY 28 OCT 2026 CE 24850.00` /
  securityId 35001), in a new tab. Nothing is saved and there is no POST;
- **Save** uses the page's SAFE path:
  1. "Changed by" + Reason from the top bar;
  2. `POST /api/config/change {file:'option-system', patch, dryRun:true}`; a dry-run refusal stops here;
  3. a confirm dialog listing old → new;
  4. `POST /api/config/change {…, who, reason, confirm:true}`, with a 404 fallback to the old route, as in the
     main Save;
  5. the patch is the dotted `brokerChart.*` keys when the server lists them, else `{brokerChart:{…}}`.
- **Until S1's key exists**, the card says "Waiting for S1 config key … — Save disabled". Save stays disabled
  and never POSTs an unknown key. The fields and Test still work.
- The `brokerChart.*` rows are left out of the number table, because the card edits them.

**Files.**
- public/js/contract-name.js and the identical block in public/js/ui-kit.js (parity test).
- public/option-system.html.
- A one-line cache-bust on 34 pages: `contract-name.js?v=20261013b`. JS files carry no no-cache header, so
  without the bump a browser could keep the pre-T176 file.
- test/ui-broker-chart.test.js (new).

**Evidence.**
- **Verified.** test/ui-broker-chart.test.js has 101 assertions:
  - the button in both copies; no text node (CSV still reads only the name); exact data-copy; data-sid only
    for a numeric id; copy:false / broker:false;
  - 23 isSafeBrokerUrl assertions (15 refused query keys among them); template filling + encoding; base / none / refused;
  - fake-DOM click: copy + `window.open(…,'noopener,noreferrer')` + toast;
  - the empty-baseUrl message with the settings link; deep link; unsafe → not opened;
  - a left-click on the name is not taken; middle-click opens, right-click does not;
  - long-press ≥ 550 ms opens; a short tap and a scroll do not;
  - a single GET per page; the head prefetch; the remembered copy opens inside the click; the 4 s give-up;
  - the card: disabled + note with no key, 0 POST, Test with noopener, unsafe refused; mocked safe save
    (dryRun → confirm → confirm:true body), cancel, dry-run refusal, missing name, and the object-shape patch.
- **Verified.** All 49 test/ui-*.test.js files, perf-budget and test/ui-contract-name (46) pass.
- **Measured.** Headless Edge at 1440 and 390, GET only (non-GET aborted: 0), live bot 14:0x
  (reports/ui/2026-10-13/t176-*, script t176-shots.js, BACKUP=1 = before).
  - The pages were dashboard, alerts, iv-oi-ema and option-system.
  - Sideways page scroll was 0 everywhere.
  - No new page or console errors. Both runs show only:
    - the dashboard's 30 s networkidle timeout;
    - one existing 404 on dashboard/390 and on option-system (risk-module status, S1 T129).
  - Buttons: dashboard 142 of 150 names (the rest use copy:false inside links), alerts 48 of 48. iv-oi-ema's
    default tab renders no contract.
  - A real click on dashboard and alerts copied the name, opened nothing (no base URL yet) and showed "Copied —
    set the broker chart URL in Settings" with the link.
  - The option-system card shows the waiting note, Save is disabled, and the card fits at 390 (right edge 374).

**Rollback.** Copy back from `backups/t176-broker_2026-10-13/` (contract-name.js, ui-kit.js, option-system.html and
the 34 pages) or `git revert` the T176 commit. Static files, no restart.

## T180 Angel One opens in one reused tab (2026-10-13 14:3x, market hours, S2)

**Why.** Owner order relayed by S1 (MAILBOX 14:3x, docs/253): the Angel One userscript
(public/userscripts/ef5x-angelone-chart.user.js) switches the chart inside ONE tab named "angelone-chart". T176
opened every broker link with `noopener,noreferrer`; with noopener the browser opens a new tab on every click,
because a cross-origin named tab is reused only by a familiar opener.

**What changed** (public/js/contract-name.js and the identical block in public/js/ui-kit.js):
- New `brokerTab(url)` (exported as `agContract.brokerTab`). Host `angelone.in` or a sub-domain of it, over https →
  `window.open(url, 'angelone-chart', '')`. Every other host (Dhan etc.), http, or a look-alike host such as
  `angelone.in.evil.com` / `notangelone.in` → unchanged: a new tab with `noopener,noreferrer`.
- A named open returns the tab; `null` means the popup was blocked → warning toast "popup blocked: allow popups for
  this page"; the contract name is still copied (clipboard fallback kept). Middle-click and long-press use the same
  path.
- The base-URL toast names the tab ("Angel One chart opened in its tab "angelone-chart"").
- Cache bump: contract-name.js `?v=20261013b → c` (35 pages), ui-kit.js `?v=20261011 → 20261013c` (59 pages).
  test/ui-qa now checks that every v2 page uses the SAME ui-kit version (any date) instead of one fixed string.

**Trade-off (Opinion).** Without noopener the Angel One tab holds `window.opener` to our page: it could only
navigate it (reverse tab-nabbing). This is limited to the one https broker host the owner chose; every other host
keeps noopener. The `#ef5x=` fragment template S1 will set (T179) passes isSafeBrokerUrl (fragment key `ef5x` is not
a secret key).

**Tests.** test/ui-broker-chart 101 → 115 (host rule incl. look-alikes, Angel One deep link in the #fragment opens
in the named tab with no features, second click same tab, base-URL toast, null = blocked warning, ui-kit parity).
All 49 ui-* + perf-budget + no-repaint + ema-scanner pass. Headless Edge 1440/390, GET only: dashboard, alerts,
iv-oi-ema, option-system, home — page errors 0, sideways 0, non-GET 0, live files carry the rule.

**Live effect today.** None until S1 T179 sets brokerChart (values are '' now → copy only).

**Rollback.** Copy back from `backups/t180-onetab_2026-10-13/` or `git revert` the T180 commit. Static files, no
restart.

## T182 Running strikes watchlist (2026-10-13 17:1x, after the close, S2)

**Owner order.** A "RUNNING STRIKES" filter on the watchlist page (/watchlists.html): a toggle, preset chips, 11
columns, sorted by Run Score, live per closed candle, a click opens our chart drawer on the contract's premium, a
↗ Broker button, cards on a phone. Information only: no CALL/PUT advice.

**What the owner sees.**
- Top right: a **RUNNING STRIKES** toggle (aria-pressed). On (default) = the "Running strikes" card above the lists.
- Chips: **Running ≥ 7**, **Running ≥ 8 & Buying**, **Index only**, **Stocks only**, **All**.
  - The two score chips are one group (picking one clears the other); Index / Stocks are one group. The groups
    combine (AND). "All" clears every chip. Toggle + chips are kept in localStorage `ag.runningStrikes.v1`
    (try/catch → agCatch; a blocked storage just uses the defaults).
  - Thresholds use the score exactly as sent (signed): −7.2 is not "≥ 7". A row with no score or no segment
    never passes a score or segment chip (nothing is guessed).
- Columns: Contract | Run Score ± | Running since (min) | X from day low | R² 30m | EMA 9>21 | Above VWAP | Flow |
  Spread % | Vol x | ↗ Broker.
  - Contract = the shared formatter (contractName verbatim, else built: `NIFTY 19 OCT 2026 PE 24850.00`), CE/PE
    chip + Copy. The ↗ Broker column holds the **same** T176 button (same markup and click handler in
    contract-name.js, data-sid = securityId), so it opens whatever `brokerChart` the owner set (T176/T180).
  - Run Score is signed (+8.6 / −7.2) and shows the change since the previous candle (e.g. "+0.8") when known.
  - null → "—", never 0. Booleans are ✓ / ✗ with "yes"/"no" text for screen readers. Flow = Buying / Covering /
    Writing (an unknown value is shown escaped as sent).
- Sort: the shared table helper (UIKit.table, `sort:'dom'`), default Run Score high → low; any header re-sorts;
  CSV / column chooser / quick filter come with it.
- Head chips: **INFO_ONLY** (payload `info`, tooltip = the backend's `rule`), **FIXTURE** whenever the rows come from
  the fixture, the bars chip (T141) from payload `bars` (a row whose `bars` differs gets its own compact chip), the
  age chip (T143) from `asOf` (an answer with no asOf is not shown). The rule text is also printed under the chips.
- Phone (≤ 600 px): the table hides and cards show: full contract name + Copy, Run Score, running since, flow,
  ↗ Broker. A card tap (or Enter) opens the drawer.

**Data.** `GET /api/running-strikes` (S1, MAILBOX 16:58; shape in the header of public/js/running-strikes.js) is
not live yet (404). While it answers 404, or with `?fixture=1`, the page shows
`public/js/fixtures/running-strikes.json` (9 sample rows, `fixture:true`) with the FIXTURE badge and the reason.
Any other failure (5xx, unreadable, network) says "Not updated: <reason>" and keeps the last rows with their age.

**Live cadence.** One GET per closed candle: payload `nextCandleCloseAt`, else `candleCloseAt` (top level or the
newest row) + `tfMin` (default 1 min), + 4 s; last candle older than 3 candles (market closed) → every 2 min;
fixture → every minute; tab hidden → no GET, one GET on return. Rows update **in place**: a known row keeps its
`<tr>`/card and only cells whose HTML changed are rewritten (brief highlight); order changes move nodes, never rebuild.

**Drawer: VWAP on an option premium (generic, ui-chart.js).** Before, the drawer said "VWAP: drawn on the
underlying, not on an option contract". Now, for any option contract (`opts.type`) on an intraday timeframe, it
draws the **session VWAP of the premium**: Σ(hlc3 × volume) / Σ volume, reset each IST day, causal; computed in the
browser from the contract's own /api/chart/candles bars + volume (`UIChart._vwapOf`). No volume → "not drawn",
never a flat line. A row click opens `UIKit.openChart(underlying, tfMin|5, null, 'ema9,ema21,vwap,vol',
{type, strike, expiry})`. Every page's option drawer gets this; watchlists.html preloads
`/js/ui-chart.js?v=20261013t182`, so it does not wait for a cached copy. Other pages pick the new file up at the next
ui-kit lazy-version bump or cache expiry.

**Files.** public/watchlists.html (toggle, card, CSS, scripts), public/js/running-strikes.js (new),
public/js/fixtures/running-strikes.json (new), public/js/ui-chart.js (`vwapOf` + the option branch),
test/ui-running-strikes.test.js (new), test/ui-qa.test.js (the watchlists contract-name guard). Backups:
`backups/t182-running_2026-10-13/`.

**Evidence.**
- **Verified.** test/ui-running-strikes.test.js, 64 assertions: presets (each, combined, exclusive groups, unknown
  id, missing score / segment), sort high → low with null last, the 11 columns, full contract names (verbatim and
  built), Broker button = the T176 markup with securityId, signed score + delta, formats, ✓/✗ + SR text, null "—"
  (never 0), escaping, phone card content + CSS, no inner vertical scroller, row → chartSpec (premium + EMA 9/21 +
  VWAP), drawer `_vwapOf` maths (10 / 13 / day reset 21) and no-volume case, INFO_ONLY / FIXTURE / bars / age
  wiring, cadence (5 cases), hidden-tab pause, in-place updates, localStorage try/catch, no silent catch, GET only,
  no Telegram, no CALL/PUT advice. ui-qa +2 (contract-name.js in head before running-strikes.js; guarded formatter).
- **Verified.** All 50 test/ui-*.test.js + perf-budget pass.
- **Measured.** Headless Edge 1440 and 390, GET only (non-GET 0), script reports/ui/2026-10-13/t182-shots.js,
  shots `t182-{live,fixture,mock}-{1440,390}[-drawer].png`, JSON `t182-measure.json`:
  - live (route 404): 9 rows / 9 cards, FIXTURE + INFO_ONLY + SAMPLED + age chips, sort aria on "Run Score ±",
    9/9 Broker buttons, sideways page scroll 0, inner vertical scrollers 0, page errors 0. Console errors: the
    expected 404 of /api/running-strikes itself (goes away when S1 mounts it) and the old favicon 404.
  - mock (route answered as if live): no FIXTURE badge, age "computed 0 s ago"; a second answer changed one score
    8.6 → 9.4: same `<tr>` element, cell "+9.4 +0.8", the row moved to the top.
  - drawer from a row / card: title `NIFTY 19 OCT 2026 CE 25200.00`, layers ema9, ema21, vwap, vol; 752 premium
    bars from /api/chart/candles; footer "VWAP (premium): session VWAP of this contract …". With `?fixture=1` the
    drawer uses its own FIXTURE bars (no volume → "VWAP … not drawn").
  - Not caused by T182: at 390 the old "AUG — symbols" table's last column and the Rename/Delete buttons are
    cramped (same before).

**Rollback.** Copy `backups/t182-running_2026-10-13/{watchlists.html → public/, ui-chart.js → public/js/,
ui-qa.test.js → test/, 233-UI-FOLLOWUPS.md → docs/}`; delete public/js/running-strikes.js,
public/js/fixtures/running-strikes.json, test/ui-running-strikes.test.js. Static files, no restart.

## T144 live check — Account risk panel on the LIVE risk-module route (2026-10-13 17:3x, after the close, S2)

**Problem.** S1's T129 mount went live in the owner session's 17:05 restart. The live answer
(`GET /api/risk-module/status`, `?scope=own`, `GET /api/risk-module/can-enter?underlying=NIFTY`, all 200) carries
fields the panel did not show, and one combination read wrong:
- `rules.max_daily_loss_rs.note` = "unrealised P&L is not on disk → not included" — the daily-loss figure is
  realised-only, but the scope badge did not say so.
- `rules.one_position_per_underlying.wouldBlockFor` = [NIFTY, SENSEX] — only the HIT word was shown.
- `checksToday {total, allowed, denied, byReason}`, `lastDecision`, `mode` ("read-only — no engine consults this
  module yet"), `engineStreaks[]` (per-engine loss streaks with file dates) — not shown.
- `asOf` was printed as raw UTC ISO.
- can-enter answers for scope **own** (allow: true, "would block: no") right under account rows that are HIT
  (trades 6 / 6, losses 2 / 2, one-per-underlying) — a reader could take "no" as "the account may enter".

**Change (public/js/risk-panel.js, option-system.html ?v=20261013b).**
- Daily-loss `note` → a PARTIAL reason with the backend words (a note alone now makes the scope PARTIAL).
- `wouldBlockFor` → "no new entry on NIFTY, SENSEX (already open)" under the one-per-underlying row.
- New line "entry checks today: N (allowed a · denied d) · <byReason> · last decision <allowed/denied U at IST>";
  missing field → "—", never 0.
- `mode` text in brackets after "not enforced — display only"; as-of in IST ("2026-10-13 17:33:40 IST"), raw ISO
  in the tooltip; non-ISO shown as sent.
- Row tooltips: the backend `unit`, per-engine streaks ("execution-engine SENSEX: 2 in a row (file updated
  2026-07-09 15:17:18 IST)") and the source files.
- When can-enter is scope own + allow true while the account status has anyWouldBlock true → one line: "only the
  option-system's own trades are checked here — the account rules above are at their limit (HIT) for all paper
  books together". Not shown for a scope-own status or when no account rule is at its limit.
- Nothing computed that the backend answers; HIT still only from `wouldBlock`; no POST; every string escaped.

**Evidence (Verified).** Live answers saved untrimmed in test/fixtures/ui-risk-live-2026-10-13.json (GET only).
Live panel: daily loss ₹-1,096 / ₹-10,000 OK · open 2 / 3 OK · trades 6 / 6 HIT · losses 2 / 2 HIT ·
one-per-underlying NIFTY ×1, SENSEX ×1 HIT · would block NIFTY (own) no + the scope line · PARTIAL (strangle-engine,
trend-ride-engine open not persisted; 2 closed trades without ₹; unrealised not included) · checks today 0 · last
decision — · READ ONLY. test/ui-risk 62 → 79; 51 files (ui-* + perf-budget) pass. Headless Edge 1366/390 ×
dark/light on the live page, GET only: sideways 0, panel clip 0, non-GET 0, console only the favicon 404. The
page's 6 / 3 overflow regions are pre-existing and outside the panel (rail, tab strip, ticker, sideways-only wide
tables allowed by T117). Shots + JSON `reports/ui/2026-10-13/t144/t144-live-*`.

**Note for S1 (no request).** `stop_after_consecutive_losses.engineStreaks` includes execution-engine SENSEX with
consecLosses 2 from a file last updated 2026-07-09; the panel shows the date so the age is visible.

**Rollback.** Copy `backups/t144-live_2026-10-13/{risk-panel.js → public/js/, ui-risk.test.js → test/}`, set
option-system.html back to `risk-panel.js?v=20261013`, delete test/fixtures/ui-risk-live-2026-10-13.json. Static
files, no restart.

## T184 Outlook missed grades shown as sent (2026-10-13 17:4x, after the close, S2)

**Problem.** S1 T164 step 2 went live in the 17:05 restart: `GET /api/outlook/accuracy` now carries
`missedGrades[]` ({id, target, why}) and `missedGradesCheckedAt` (null = not checked in this server process, never
0). MAILBOX 17:11 asks S2 to show them as sent. No page read them.

**Change (public/js/outlook-view.js `missedGradesHtml` + `istText`, public/outlook.html Forward accuracy card,
`.mg` CSS, outlook-view.js ?v=2026101384).** One box at the end of the Forward accuracy card:
- rows → red box "N outlooks not graded (server check <IST>)" + one line per row: target · id — why (as sent);
- [] with a check time → "none missed (checked <IST>)";
- `missedGradesCheckedAt` null → "not checked in this server process yet (unknown, not 0)";
- a time without a list → "the list was not sent (—)"; both fields absent (older backend) → "not reported by
  this server"; empty row fields → "—". Raw ISO in the tooltip. Nothing computed; every string escaped.

**Evidence (Verified).** Live answer (trimmed to the fields used) in test/fixtures/ui-outlook-missed-2026-10-13.json:
3 rows, target 2026-10-13, why "2026-10-13 was a trading day but the NIFTY bars have no bar for it", checked
17:05:13 IST. S1 says these 3 are a false alarm (today's NIFTY daily bar arrives with the 20:00 job) fixed in
5b7fdbee, live at the owner session's ≥ 18:05 restart — after that the box should read "none missed". The page
shows what the server sends; it does not hide the rows. test/ui-outlook 57 → 68 (the T51 cache check now accepts
the T51 version or newer); 51 files (ui-* + perf-budget) pass. Headless Edge live 1366/390 × dark/light, GET only:
sideways 0, vertical inner scroll 0, card clip 0, non-GET 0, console errors 0. Shots `reports/ui/2026-10-13/t184/`.

**Rollback.** Copy `backups/t184-missed_2026-10-13/{outlook-view.js → public/js/, outlook.html → public/,
ui-outlook.test.js → test/}`; delete test/fixtures/ui-outlook-missed-2026-10-13.json. Static files, no restart.

## T185 News panel shows the backend reason for DEGRADED / DEAD_UPSTREAM (2026-10-13 17:4x, after the close, S2)

**Problem.** S1 T166/T167 went live in the 17:05 restart: `/api/news-panel/sources` rows carry `reason` (DEGRADED:
"2 of 4 reads failed; showing the last good read"; DEAD_UPSTREAM: "newest item 50 days old while nse-ann is fresh —
the publisher stopped updating this file"; null otherwise). The news-panel cards (T169) built their own words from
`failed`/`reads` and a fixed "publisher stopped" line, so the backend's comparison source ("while nse-ann is
fresh") never showed, and the DEGRADED line needed a `reads` field the live rows do not send.

**Change.** public/js/feed-state.js `reasonText(s)` → the backend `reason` as sent (trimmed) or null.
public/news-panel.html: DEAD_UPSTREAM line = "feed's newest item <age> · <reason>" (fallback: "the publisher
stopped updating this file"); DEGRADED line = <reason> (fallback: "<failed> of <reads> reads failed · showing the
last good read" when both are sent). Escaped. feed-state.js ?v=2026101385 on news-panel (new function; home and
news-diagram do not call it).

**Evidence (Verified).** Live, GET only, 1366/390: "NSE financial results (RSS) DEAD_UPSTREAM … newest item 50 days
old while nse-ann is fresh — the publisher stopped updating this file"; "NSE bulk / block deals DEGRADED … 2 of 4
reads failed; showing the last good read · UNREACHABLE: The operation was aborted due to timeout"; sideways 0,
vertical inner scroll 0, non-GET 0, console errors 0. test/ui-feed-state 49 → 53 (script-tag check now accepts an
optional ?v=); 51 files (ui-* + perf-budget) pass. Shots `reports/ui/2026-10-13/t185/`.

**Rollback.** Copy `backups/t185-reason_2026-10-13/{feed-state.js → public/js/, news-panel.html → public/,
ui-feed-state.test.js → test/}`. Static files, no restart.

## T186 S1's no-expiry contract names: CE/PE chip + "(expiry unknown)", not "complete" (2026-10-13 17:4x, after the close, S2)

**Problem.** S1's contract-name hook went live at 17:05 (docs/252). Rows on routes with no Dhan expiry carry
`contractName` = "<U> — CE 24850.00" (live: /api/opt-at-low "NIFTY — PE 23350.00", /api/oi-change, /api/watchlist
"SENSEX — CE 65000.00"). T173's formatter used any non-canonical contractName as plain verbatim text and said
`complete: true` — no CE/PE colour, no bold strike, and nothing telling the reader the expiry is unknown.

**Change (shared T173 block, identical in public/js/contract-name.js and public/js/ui-kit.js).** NOEXP pattern
`^(.+?) — (CE|PE) (\d+\.\d{2})$`: text and Copy / Broker stay S1's words exactly; HTML = symbol — CE/PE chip, bold
strike, muted "(expiry unknown)"; `complete: false`. Other non-canonical names keep the old rule. Cache bump
contract-name.js / ui-kit.js ?v=20261013d (36 / 59 pages).

**Evidence (Verified).** test/ui-contract-name 46 → 54 (parity block still identical); ui-broker-chart 115; 51 files
(ui-* + perf-budget) pass. Headless Edge live, GET only, 1366/390: dashboard 139 names (136 no-expiry), oi 8 (8),
capture 360 (360), watchlists 18 (0), ema-scanner 969 (0), iv-oi-ema 0 — page errors 0, sideways 0, non-GET 0.
The no-expiry names on those pages come from the older field path ("NIFTY CE 22700.00 — (expiry unknown)"), so both
paths now read the same way. Missing expiries themselves are S1 T177.

**Rollback.** Copy `backups/t186-noexp_2026-10-13/*` back (contract-name.js, ui-kit.js → public/js/; the *.html →
public/; ui-contract-name.test.js → test/). Static files, no restart.

## T187 Live check of S1 T183 Running Strikes + T179 brokerChart keys (2026-10-13 18:3x, after the close, S2)

**Why.** S1 restarted the bot at 18:17: `GET /api/running-strikes` (T183) and the `brokerChart.*` config keys
(T179, type `text` / `url`) are live. T182 and T176 were built against fixtures.

**Running Strikes (public/js/running-strikes.js, watchlists.html ?v=20261013t187).**
- The live answer before the first closed 3-min candle is `rows [] + why` with no `asOf`. The page said
  "The answer carries no asOf, so its age cannot be told — not shown". Now it prints the server's words:
  "No rows yet: <why>" (table and phone cards).
- Flow names: live sends `SHORT_COVERING` and `LONG_UNWINDING` (step-1 `COVERING` kept). Shown as "Short covering"
  (amber) and "Long unwinding" (amber text, red edge); the tooltip keeps the server word.
- Age: `asOf` as sent; without it, the newest row `candleCloseAt` (the data's own time); else null — never "now".
- Row fields: the live rows carry the step-1 names (`runningSinceMin`, `xFromDayLow`, `volX`, `spreadPct`) next to
  the new ones, so the 11 columns need no change.

**Broker chart (public/option-system.html).** The card already reads the live dotted keys and saves only the
changed keys through dryRun → confirm → `POST /api/config/change {confirm:true}` (tested on the live key list).
The generic Save form skips `brokerChart.*` but now also knows `text` / `url` for any future key: string as typed,
'' allowed, maxLen, https only, template needs {TOKEN}/{SYMBOL}; the server re-checks everything.
The owner value (Dhan / https://tv.dhan.co) is NOT written by S2 — S1 sets it via a logged config change once the
owner picks between Dhan and Angel One.

**Tests.** ui-running-strikes 64 → 70, ui-broker-chart 115 → 128 (+ fixture
test/fixtures/ui-broker-chart-live-2026-10-13.json, the live keys verbatim); 51 files (ui-* + perf-budget) pass.
Headless Edge 1366/390 GET only: watchlists shows "No rows yet: …", option-system card no waiting note, Save
disabled until a change, sideways 0, non-GET 0, console favicon 404 only. Shots reports/ui/2026-10-13/t187/.

**Rollback.** `git revert` the T187 commit (static files, no restart).

## T188 Post-restart live sweep + home sideways fix (2026-10-13 18:4x, after the close, S2)

**Sweep.** After S1's 18:17 restart: 61 live pages at 1366 and 390, GET only (every non-GET aborted):
JS page errors 0, HTTP 5xx 0, non-GET 0. Text hits are the known legit ones (alerts backend rule text, pop
"undefined risk"). One new problem: **home.html was 30 px wider than the window at 1366.**

**Cause.** The Dhan calls card (T152) Cap cell for the bot now reads "count only" (new shares, S1 18:0x), and the
`.ac-t .num` cells were `white-space:nowrap`, so the table was 289 px in a ~260 px card. A 1280 check then
found the Paper P&L card 24 px too wide (long nowrap labels next to "n=72, PF —, win 78%").

**Fix (public/home.html CSS only).** `.ac-t .num` → `white-space:normal` (digits never break; "count only"
wraps). `#cPaper .kv>span:not(.v){min-width:0;overflow-wrap:anywhere}` + labels wrap. The value column keeps
its width — a first try that also shrank `.v` made values overlap the note (seen in the screenshot, fixed
before commit).

**Result.** home sideways 0 at 1280 / 1366 / 1440 / 390; screenshots reports/ui/2026-10-13/t188/.
ui-calls 33 → 35; 51 files (ui-* + perf-budget) pass.

**Rollback.** `git revert` the T188 commit (static file, no restart).

**T188 part 2 — 1280 / 1024 sweep (61 pages, GET only).** Sideways scroll found: alerts 81 px at 1280 and 337 px at
1024 (fixed), home 53 px at 1024, news-diagram 31 px at 1024, watchlists 92 px at 1024, results-watch 1 px at 1024
(left for the next run — 1024 is a tablet width). Alerts fix: `@media (min-width:601px) and (max-width:1365px)`
the `[data-fit]` region is the same sideways-only box the phone uses, so fit.js moves the header under the app bar
(measured: thead top 74 = bar 74 after a 900 px scroll) and shows the foot bar. 1366+ unchanged. Shot
reports/ui/2026-10-13/t188/alerts-1280-scrolled.png. test/ui-width +1.

## T145 Phase 2 data check card on data-panel.html (2026-10-13 19:3x, after the close, S2)

**What.** /data-panel.html section 0c "Phase 2 data check — do our candles match Dhan's official ones?" reads
GET /api/phase2/verify?day= (S1 T128, phase2-verify.mount.js, docs/256). Pure module public/js/phase2-panel.js
(window.Phase2Panel), page block GET only, on load + day change + every 5 min, stale reply dropped, catch → agCatch.

**Rules.** Verdict exactly as sent: PASS green, FAIL red, null = grey NO VERDICT with "nothing here means OK"
(10-12 "all" report has no overall verdict but red cells), torn file = NO VERDICT + the error as sent, any other
string amber. Under a FAIL every failing check is listed with its number and the pass bar from the payload
(e.g. "WS option 1m: C1 OHLC within 1 tick 31.0 % (needs ≥ 99 %)"). Table per summary row: bars tf, legs, minutes
compared, C1/C2/C3 value + ✓/✗ (false = red), close match, C4 grid; flag null → "—" (index options have no
volume → C2 "—", never 0). Meta: bars type, Dhan calls, legs, file, written time IST, rows count. Day picker from
days[]; empty day → backend why; 404 → "not on this server yet (S1 T128; live after S1's next restart)".

**Live state.** Route committed (1babb019, 75020830) but NOT live until S1's next restart → live card shows the 404
line. Fixture test/fixtures/ui-phase2-2026-10-13.json = the mount's real answers on a stub app (no server, no Dhan):
10-13 ws-bars FAIL (1m OHLC 31.0 %, vol 72.7 %, missing 6.8 %; 5m OHLC 25.2 %, vol 66.1 %), 10-12 three reports.

**Backend note (to S1).** For the ws-bars report the served `file` is the report's own `file` field
("data\ema-scanner\ws-bars\2026-10-13-1m.jsonl.gz") because `...head` is spread after `file` in readReport —
the page shows it as sent; the report path is lost for that kind.

**Tests.** test/ui-phase2.test.js 33 ✓; 52 files (ui-* + perf-budget) + testing-rule + repo-integrity pass.
Headless Edge 1366/390 dark/light, live + fixture (incl. day switch 10-12 ↔ 10-13): sideways 0, inner scroll 0,
non-GET 0, console only the expected 404s (route + favicon). Shots reports/ui/2026-10-13/t145/.

**Rollback.** `git revert` the T145 commit (static files, no restart).

## T189 1024 px (tablet) sideways scroll — page part (2026-10-13 19:4x, after the close, S2)

Probe = elements past the viewport with no clipping ancestor (tmp/s2-t189-probe.js, GET only).
- home.html 53 → 0 px: Paper card header ("Forward test →" link pushed past the card) and the n/PF/win stats chip
  (nowrap 126 px). `.hc-hd` wraps; `.hc .uik-stats` wraps inside a card.
- news-diagram.html 31 → 0 px: D4 rank bar had fixed columns (2.2 + 1.2 + 6.4 + 1fr + 3.6 rem) wider than its pane;
  the symbol + track columns are now minmax(0, …) (symbol already ellipsis). Then D5 feed table 25 px: headers wrap,
  cells may break.
- watchlists.html 92 → 0 px: ≤ 1100 px the list column is 240 px (was 300), cell side padding 5 px, the
  "no ProPicks row" tag wraps as an inline-block pill.
- results-watch.html: 1 px, no unclipped element found (sub-pixel) — left.
- 1366 and 390 re-probed on all three: 0 px. No inner scroll, no height cap (test/ui-width +4 → 13).

**Left for T190 (shared ui-kit, 59 pages).** At 1024 the top-bar tabs need 876 px and get 468 (11 tabs); they sit in
a hidden-scrollbar sideways box, so ALERTS / REPORTS / SETTINGS are only reachable by swipe or the rail. Padding or
two-line labels cannot close a 408 px gap → needs a "More ▾" overflow menu (the ≤ 600 px bottom sheet already has
one). Also home Market card: the CLOSED chips are clipped inside the card at 1024 (not a page scroll).

Shots reports/ui/2026-10-13/t189/. Rollback: `git revert` the T189 commit (static files, no restart).

## T196 top-bar "More ▾" menu + home Market card chips (2026-10-13 20:4x, after the close, S2)

Problem (from T189): at 601-1240 px the 11 top-bar tabs need ~876 px and get ~398-468, so the last tabs sat in a
hidden-scrollbar sideways box (swipe or rail only). Measured now: it also happens at 1280 (5 tabs past), 1366
(4 past) and even 1920 (SETTINGS past). Home Market card: rows need 260 px, the card gives 204 px (1024) /
229 px (1366) → the CLOSED chips and the VIX regime pill were drawn past the card edge.

Change (static files, no restart):
- public/js/ui-kit.js: a "More ▾" button + menu after the tab list (hidden until needed). fitTabs() runs on every
  place() (load + resize) and when .uik-right changes width (clock / market chip text; ResizeObserver on that box
  only, so no feedback loop). It moves tabs that do not fit, last first, into the menu; the page's own tab always
  stays in the bar. Menu closes on Escape and on a click outside. ≤ 600 px does nothing (bottom bar + More sheet).
- public/css/app.css: .uik-tab.uik-ovf hidden, .uik-tmore / .uik-tmenu / .uik-tmi styles; phone hides .uik-tmore.
  No inner scroll, no height cap.
- public/home.html: #market is an inline-size container; at ≤ 270 px the chip column moves under its value
  (grid 2 columns, chip right-aligned). Wide cards (1920: 364 px; phone 338 px) unchanged.
- ui-kit.js ?v=20261013d → 20261013e on all 59 pages (version-only diffs).

Measured (headless Edge, GET only, every non-GET aborted):
- home 1024: bar shows HOME/SCANNER/MULTIPLIER/NEWS DIAGRAM + More (7 in menu); 1280: 5 in menu; 1366: 4; 1920: 1;
  390: no More (phone bottom bar). Menu opens under the button, on top of the ticker and cards; Escape closes it.
- active tab kept in the bar: option-system (SETTINGS), alerts (ALERTS), iv-oi-ema?tab=reversal (REVERSAL).
- sweep of all 59 ui-kit pages at 1024: tabs past the edge 0, active hidden 0, page errors 0, sideways 0
  (results-watch 1 px, pre-existing from T189); non-GET only the known compute POSTs (greeks, payoff), aborted.
- home Market card 1024 / 1366: content 260 → 204 / 229 px (= card), nothing past the edge; 1920 / 390 unchanged.

Tests: test/ui-width.test.js 13 → 21; all ui-* + perf-budget + testing-rule + repo-integrity pass.
Shots reports/ui/2026-10-13/t196/. Scratch tmp/s2-t196-*.js. Rollback: `git revert` the T196 commit.

## T198 stock-hl "(open)" tag on a low/high taken from the 09:15 open (2026-10-13 21:3x, after the close, S2)

Why: S1 T18 (173bd29b, MAILBOX 2026-10-13 21:2x) — /api/stock-hl stocks[].spot.low / high now include the
recorded open when the one-a-minute snapshots missed it (63 of 63 measured cases = the official open). New fields
spot.lowFrom / spot.highFrom = 'open' | 'snapshots'; with 'open' the time is 09:15. S1 asked (optional) for a
small "(open)" next to the value.

What changed (public/stock-hl.html only):
- new helper fromTag(f): exactly 'open' → a muted "(open)" tag with a tooltip ("the day's open at 09:15 — the
  one-a-minute snapshots missed it, so the recorded open is used"); 'snapshots', null, absent or any other word → nothing.
- Per-stock view, Stock low and Stock high cells: value + time as sent, then the tag. The page computes nothing
  and never swaps in its own number.
- Not live yet: the running bot predates 173bd29b, so lowFrom/highFrom are absent and the page looks as before.

Checked: headless Edge 1366 / 390, GET only, live answer with lowFrom forced to 'open' in the browser
(the server untouched): 1366 → "₹924.1 09:15 (open)" on all 213 stocks, page errors 0, sideways 0, non-GET 0.
At 390 the phone card view does not show the stock low/high columns (pre-existing design), so the tag is not
visible there; nothing else changed on phone.

Tests: new test/ui-stock-hl-open.test.js (9); all 53 ui-* + perf-budget pass; S1's stock-hl (77) and
stock-hl-open-t18 (6) pass. Shots reports/ui/2026-10-13/t198/. Scratch tmp/s2-t198-shot.js.
Rollback: `git revert` the T198 commit.

## T202 — data-panel.html [hidden] guard (2026-10-13 22:3x, c2c6ab20)

Problem: S1's full suite (MAILBOX 22:1x) found test/fo-analyst.test.js red: the T145 Phase 2 day picker sets
`sel.hidden`, but data-panel.html had no `[hidden]{display:none}` rule, so any later author `display` rule
would keep a hidden element visible. Fix: `[hidden]{display:none!important}` as the first rule of the page
style. The test was not touched; fo-analyst 109 pass ("all 17 page(s) that toggle the hidden attribute
define the guard"). Rollback: `git revert c2c6ab20`.

## T206 — feed chip keeps the backend N/A for a source switched off after blocked runs (2026-10-13 22:3x, 90467a12)

Problem: S1 T41 (65aad981, live after the next restart) turns the buzz Reddit lane off after 12+ blocked runs
that never succeeded: the source row comes as `on:false, status:'N/A', na:<reason>` but still carries
`blockedRuns` (65 live) and `lastOkAt:null`. The shared T52 rule in public/js/feed-state.js checked
"blockedRuns > 0 and never OK" FIRST, so the chip would have turned red BLOCKED "never succeeded" — the page
would say the source is being blocked right now, when the backend has stopped asking.

Fix (public/js/feed-state.js classify/chipHtml): status `N/A` with blockedRuns > 0 → state N/A, tone `na`
(grey), not blocked, note "stopped after N blocked runs[, never succeeded]" shown muted after the chip; the
news-diagram tooltip keeps the backend `na` reason as sent. A source still asking (BACKOFF / FAIL, never OK)
keeps the red BLOCKED rule. Plain N/A with 0 runs (no key) is unchanged. Cache version
feed-state.js?v=20261013205 on news-diagram, home, news-panel.

Tests: test/ui-feed-state 53 → 63 (S1's reddit shape, one-run wording, short form, still-asking BACKOFF stays
BLOCKED, strip text, muted colour, script versions); 57 files (ui-* + perf-budget + fo-analyst + testing-rule +
repo-integrity + ema-scanner) pass. Headless Edge 1366/390, GET only, /api/buzz/view reddit row rewritten to
the T41 shape in the browser: news-diagram strip "S2 reddit: n/a stopped after 65 blocked runs, never
succeeded", no BLOCKED, sideways 0, errors 0, non-GET 0; home buzz card "Sources on 2 of 5" unchanged.
Shots reports/ui/2026-10-13/t205/ (folder named before the ID clash). Scratch tmp/s2-t205-shot.js. Backup backups/t205-feedna_2026-10-13.
Rollback: `git revert 90467a12`.

Note: this section was first committed as "T205" (90467a12, 57c6b80e); T205 is S3's row in TASKS.md, so the S2 row is T206. Commit messages keep the old number; code comments and tests say T206.

## T207 — results-watch.html sideways scroll at 601-1039 px (2026-10-13 22:4x)

Problem: the "results-watch 1 px pre-existing" left over from T196 was the edge of a bigger gap. Measured in
headless Edge (GET only): the Results board table needs 720 px, so the whole page scrolled sideways by 1 px at
1024, 15 at 1010, 24 at 1001, 125 at 900, 113 at 700; 1040+ and 390 were 0.

Fix: the same rule as alerts.html (T188 part 2) — at 601-1099 px the page's `[data-fit]` region (`#main`) is a
sideways-only box (overflow-x auto, overflow-y hidden); fit.js keeps the sticky header and its foot bar. 1100+
and phone unchanged. Measured after: page sideways 0 at 390 / 700 / 900 / 1001 / 1024 / 1100 / 1366; box
vertical clip 0; header stays on top when the window scrolls (shots reports/ui/2026-10-13/t207/).
Test: test/ui-width 21 → 22. Rollback: `git revert` the T207 commit.

## T208 — tablet-width (900 px) sideways sweep (2026-10-13 22:4x)

T196 swept every ui-kit page at 1024 only. A headless Edge sweep of all 59 live ui-kit pages at 900 px (GET
only, script tmp/s2-t208-sweep.js) flagged 5 pages wider than the window; JS errors 0, non-GET 0.

| Page | Was (900 px) | Cause | Fix | After (390 / 700 / 900 / 1000-1024 / 1100 / 1366) |
|---|---|---|---|---|
| fo-monitor.html | 442 px | ≤ 1100 px one-column fallback was `1fr` (= minmax(auto,1fr)): the nowrap contract names sized the column to 1048 px | `minmax(0,1fr)` | 0 everywhere; names wrap inside the card (shot reports/ui/2026-10-13/t208/fom-900-*.png) |
| heatmap.html | 81 px | chain table 705 px, sideways box only ≤ 700 px | box up to 1023 px | 0 |
| oi.html | 77 px | PCR table, sideways box only ≤ 600 px | box also 601-1023 px | 0 |
| help.html | 4 px | doc tab bar wrapped only ≤ 600 px | wraps ≤ 1100 px | 0 |
| outlook.html | 11 px | not found yet: every element past the edge sits inside a clipped box (stock links, fit.js foot bar) | left open (T208 part 2 TODO) | — |

Tests: test/ui-width 22 → 26, test/ui-three-pages heatmap rule updated to the new range (98 pass); 57 files
(ui-* + perf-budget + fo-analyst + testing-rule + repo-integrity + ema-scanner) pass. Part 1 b576ebd3
(heatmap, oi); part 2 commit = fo-monitor + help. Rollback: `git revert` those commits.

## T210 ↗ Broker opens Angel One + Running Strikes prefers live rows (2026-10-13 23:2x, after the close, S2)

**Owner decision.**
1. The ↗ Broker button opens **Angel One**. The owner tested his userscript: 3 of 3 OK.
2. Running Strikes shows **live rows** whenever the API sends them. The FIXTURE badge appears only when the API
   answer is empty or failed.

**↗ Broker (shared block, identical in public/js/contract-name.js and public/js/ui-kit.js).**
- **Built-in default** `BROKER_DEFAULT = { broker: 'Angel One', baseUrl: 'https://www.angelone.in/trade/tradeone/chart' }`.
  - It is used ONLY while the config has no `baseUrl` and no `symbolUrlTemplate`. That covers `brokerChart`
    absent, the live answer today (all three values `''`), and a failed config GET with no remembered copy.
  - A config URL ALWAYS wins. A config `symbolUrlTemplate` still wins over the base URL, as before.
  - `brokerChart.name` is accepted as well as `brokerChart.broker`, in case S1 names the field that way.
- **Angel One link.** For an angelone.in base URL that has no `#fragment` of its own, the link is
  `baseUrl + "#ef5x=" + encodeURIComponent(exact name)`, for example
  `…/chart#ef5x=AMBUJACEM%2027%20OCT%202026%20CE%20280.00`.
  - `brokerTarget` returns `mode: 'ef5x'` with `broker` and `builtIn`.
  - `isSafeBrokerUrl` still checks every link. The `ef5x` fragment key is allowed. Query secrets
    (`session=`, `access_token=`…), a secret key in the `#fragment` and `user:pass@` are still refused.
- **Opening the tab.** New `openBrokerUrl(url)`:
  - Angel One: `const w = window.open(url, 'angelone-chart')`, with **no features argument**, because
    `noopener` stops the browser from reusing a named tab. Then `w.opener = null` straight away. If that throws,
    it goes through agCatch `broker.opener`, never a silent catch.
  - A `null` return means the popup was blocked: the page shows a warning toast.
  - Every other host keeps a new tab with `noopener,noreferrer`.
- **Clipboard and toast.** The exact name is still copied as a fallback. The toast reads **"Opening in Angel One —
  name copied as fallback"**; its body names the tab and says "built-in default" when the default is in use.
- **Settings card (option-system.html).**
  - The placeholders show the Angel One defaults, and the help text describes the default.
  - The note says "No broker URL saved yet — ↗ Broker uses the built-in default: Angel One (…#ef5x=<name>, tab
    "angelone-chart")". The waiting note still appears when the key itself is missing.
  - Save is unchanged: disabled until the key exists and something changes. The UI writes no owner value.
  - **Test** with empty fields opens `…/chart#ef5x=NIFTY%2028%20OCT%202026%20CE%2024850.00` in the named tab. It
    never POSTs.
- **Cache bump.** `contract-name.js?v=20261013f` on 36 pages and `ui-kit.js?v=20261013f` on 59 pages.

**Running Strikes (public/js/running-strikes.js, watchlists.html ?v=20261013t210).**
- The live `GET /api/running-strikes` is always asked first. `?fixture=1` still forces the sample.

| Live answer | What the page shows |
|---|---|
| rows | live rows, no FIXTURE badge, no note |
| ok + `rows: []` | note above the rows: "No running strikes yet — `<why as sent>` · the rows below are SAMPLE rows (FIXTURE), not live data", then the sample rows WITH the badge |
| error (HTTP ≥ 400, `ok:false`, unreadable, network) | red note "Live data unavailable — `<error>`", then the sample rows WITH the badge |
| error after live rows were already shown | the last live rows stay, with "Not updated: …" and their age chip; samples never replace live data |

- **Fixture to live without a reload.** On the next poll, live rows replace the sample rows. The badge and the
  note disappear. The Run Score "change since the previous candle" is reset across sample ↔ live, so the page
  shows no fake delta.
- **Head chips.** The head uses the LIVE payload even over sample rows: info, rule, and the bars chip from the T141
  helper (`'ws-trades'` → **WS candles**).
- **H5 note.** New `#rsH5` line: "H5 LOG-ONLY (a logged test, not a signal): `<rule>` · verdict `<verdict>` —
  `<why>` · events opened n, resolved n". It is the payload's own text, escaped, and nothing is computed.
- **Cadence.** Polls follow the 3-min closes:
  - default `tfMin` is 3 (it was 1);
  - with no candle time in the answer, the next GET is at this or the next 3-min close + 4 s. 3-min closes line
    up with 09:15 IST. At 09:16:30 the next GET is at 09:18:04; at 09:18:02 it is 5 s later;
  - while sample rows are shown, the poll is timed from the live answer, never from the sample's old candle
    time.
- **Layout.** The note moved above the table (role=status). Normal page scroll; no inner scrollbar.

**Evidence.**
- **Verified.** test/ui-broker-chart 128 → 150. Covered: the exact default URL and encoding (`& = #` space), the
  live `''` config, config wins (Dhan base, template precedence, owner values), an Angel One base with its own
  fragment, the fragment allowed, query and fragment secrets and `user:pass@` refused, `name` field, 2-argument
  named open, opener nulled, a throwing opener goes through agCatch, the same tab on repeat clicks, the toast
  text, the config-GET failure, the card note, placeholders, and the Test URL in the named tab with 0 POST.
- **Verified.** test/ui-running-strikes 70 → 92. A fake-DOM mount covers: live rows with no FIXTURE badge;
  ok-empty showing the why plus samples with the badge; the WS chip from the live payload; the h5 note; the
  3-min timer; sample → live on the next poll (sample rows gone, no delta); an error after live keeps live; an
  error, a network failure or a 404 showing samples with the badge; error → live; and the cadence cases.
- **Verified.** All 53 test/ui-*.test.js files and perf-budget pass.
- **Measured.** Headless Edge 1440 / 390, live bot, GET only (non-GET 0), window.open stubbed. Script and JSON:
  reports/ui/2026-10-13/t210/.
  - **watchlists:** FIXTURE + "WS candles" + the backend why + the H5 note, 9 sample rows, sideways 0, inner
    vertical scroll 0. The Broker click → `[…#ef5x=AMBUJACEM%2027%20OCT%202026%20CE%20280.00, "angelone-chart"]`.
  - **option-system:** the default note, Save disabled, Test → the NIFTY sample URL in the named tab.
  - **dashboard:** 134 / 131 Broker buttons; a click opens `#ef5x=NIFTY%2013%20OCT%202026%20CE%2022700.00` in the
    named tab.
  - **Console errors:** the favicon 404 on watchlists, and on the dashboard `GET /api/signal?inst=NIFTY` 400
    `SENSEX_ONLY` (a backend answer, not from T210; the dashboard still asks /api/signal for NIFTY — a follow-up).

**Rollback.** Copy `backups/t210_2026-10-13/*` back: the js files → public/js/, the html files → public/, the tests
→ test/, 233-UI-FOLLOWUPS.md → docs/. Or `git revert` the T210 commit. Static files, no restart.

## T203 — live check of the 10-13 evening S1 commits (after the 23:24 restart) — 2026-10-13 23:3x

Headless Edge, GET only (non-GET aborted), 13 pages at 1366 + the changed ones at 390; script tmp/s2-t203-live.js,
shots reports/ui/2026-10-13/t203/.

| S1 item | Live result | UI change |
|---|---|---|
| T128 /api/phase2/verify | 200; data-panel 0c shows FAIL red + 5 failing checks, file = report path, source = ws-bars data path | none |
| T183 empty-answer asOf | /api/running-strikes rows [] + asOf + asOfIs + why; watchlists shows FIXTURE + why (T210 rule) | none |
| T177 expiry / contractName | oi.html 8 and pattern-signals.html 20 names still read "(expiry unknown)": both pages built the name from strike + type only and dropped the contractName / expiryDate the rows now carry | **fixed** (below) |
| T18 stock-hl lowFrom/highFrom | "(open)" tag on 29 stocks at 1366; 390 card view has no low/high column (pre-existing) | none |
| T41 buzz Reddit N/A | news-diagram strip: "S2 reddit: n/a stopped after 65 blocked runs, never succeeded" (grey, not red BLOCKED) | none |
| T19 move-watch holidays | only differs on Mon 10-19 evening; today next session = 10-14 → nothing to see yet | none |

**Fix.** `oi.html` signal row passes `contractName`, `expiryDate` (else the body `expiry`) and `securityId` to
agContract; `pattern-signals.html legCn()` passes `contractName`, `expiry || expiryDate`, `securityId`. A row without
them still reads "(expiry unknown)" — nothing guessed. After: 0 "(expiry unknown)" on both pages at 1366 and 390,
sideways 0, page errors 0, non-GET 0. Test: test/ui-expiry-live.test.js (10, live rows trimmed).

**Rollback.** `git revert` the T203 commit. Static files, no restart.

## T216 — dashboard signal orb asks /api/signal for SENSEX only — 2026-10-13 23:3x

S1 fixed the wrong-index bug: `/api/signal?inst=NIFTY` answers 400 `SENSEX_ONLY`. The dashboard asked it for every
index (console 400) and painted a WAIT orb from the error body. Now `loadPositioning()` asks `/api/signal` only when the
picked index is SENSEX; any `ok:false` answer (the local one or a server 400 body) shows orb "—", "signal: SENSEX only —
not available for <inst>", reason line, entry/SL/T2/T3 "—". Max-pain / PCR / breakouts / OI calls unchanged.
Headless 1366/390 NIFTY: 400 gone, errors 0, sideways 0, non-GET 0. Test: test/ui-dashboard-signal.test.js (6).

**Rollback.** `git revert` the T216 commit. Static file, no restart.

## T209 — outlook.html sideways scroll at 860 / 900 / 1700 / 1920 px — 2026-10-13 23:4x

Two causes, both CSS only (headless Edge, GET only; scripts tmp/s2-t209-probe.js, tmp/s2-t209-widths.js; shots
reports/ui/2026-10-13/t209/):

1. **900 px, 11 px wide.** In the two-column card grid (861-1699 px) the Weekend cycles box is 265-365 px, and its four
   steps with nowrap day labels need ~372 px → `.tl-steps` 227/187, page 911. Fix: at 861-1199 px the timeline uses the
   phone layout (label above, steps wrap two per row). A container query was tried first and dropped: inline-size
   containment shrank the card to 260 px at 390/700.
2. **860 / 1700 / 1920 px, 16 / 146 / 192 px wide (found while checking).** `.main > .col.c3` has `align-items:start`
   for its grid mode; at ≤ 860 and ≥ 1700 it becomes a flex column and keeps it, so the History card took its table's
   width (582 px in a 422 px column). Fix: `align-items:stretch` in both media rules; the table scrolls in its own box.

Page sideways px before → after: 390 0→0, 700 0→0, 860 16→0, 900 11→0, 1024 0→0, 1100 0→0, 1366 0→0, 1700 146→0,
1920 192→0; page errors 0, non-GET 0. Test: test/ui-width 26 → 30.

**Rollback.** `git revert` the T209 commit. Static file, no restart.

## T217 — results-watch: reaction ladder line (S1 reaction-ladder.js) — 2026-10-13 23:4x

S1 (owner session) MAILBOX 23:2x: reaction-ladder.js is live since the 23:24 restart (ICICIGI 14-15 Oct, 27 OCT 2026,
ATM ±3 re-centred every minute 09:15-15:30); "S2: optional row on the results-watch page".

One muted line above the board (both views, outside the `[data-fit]` box), one GET on load of
`/api/reaction-ladder/status`: "Reaction ladder (live option strikes for results stocks · INFO ONLY): ICICIGI 2026-10-14
→ 2026-10-15 · expiry 2026-10-27 · ATM ±3 · active today: none · runs 24, errors 0 · last run 2026-10-13 23:48 IST".
Config values as sent (the backend `why` is the tooltip), missing stats "—" (never 0), 404 or empty config → no line,
other errors → "could not read (HTTP n — reason)". Headless 1366/900/390 GET only: sideways 0, errors 0, non-GET 0.
Test: test/ui-reaction-ladder.test.js (13).

**Rollback.** `git revert` the T217 commit. Static file, no restart.

## T216 final — "Signal: SENSEX only (by design)" + follow S1's `use` route — 2026-10-14 00:2x (S2)

Owner + S1 MAILBOX 2026-10-14 00:0x: `/api/signal` = the AmiBroker AFL poll of the SENSEX expiry engine; SENSEX only is
INTENDED (config/signal-routes.json: uiText, byDesign, otherIndex NIFTY → /api/signal/nifty, SENSEX → /api/signal/sensex,
BANKNIFTY → null). Commit 5a69fef7 is kept (the page asks /api/signal only for SENSEX — a 400 would be a console error).

- `SIG_ROUTES` in dashboard.html = a copy of that config (byDesign, message = uiText, use = otherIndex); the test
  compares it with the file, so a wording change in S1's config fails the test until the copy follows.
- Other index → the stub answer {ok:false, error:'SENSEX_ONLY', byDesign, message, use}. Text = the payload `message`
  when byDesign is true, else the owner text "Signal: SENSEX only (by design)"; orb "—", entry / SL / T2 / T3 "—".
- `use` for the index (string or per-index map; only `/api/signal/<name>` is followed) → GET `<route>?track=0`
  (track=0: the 6 s poll never feeds the confluence learner). Shape (signal-engine.js buildPlan): signal BUY CALL /
  BUY PUT / NO TRADE, strike, optionType, entry, stopLoss, target2, target3, probability, confidence, reason. Shown
  normally (orb CALL / PUT / "NO TRADE", contract, probability bar, numbers), the reason names the engine: "— /api/signal/nifty
  (Module 11 plan; /api/signal is SENSEX only by design)". HTTP error / ok:false / no signal → the by-design text and
  "—", through dashCatch with a why (no console error). BANKNIFTY (null) → no request at all.
- A poll that lands after the index changed is not painted (the plan GET made the poll longer).
- Live 00:1x: /api/signal/nifty?track=0 200 in 0.3 s, NO TRADE (expiry status UNKNOWN); /api/signal/banknifty 404.

Test: test/ui-dashboard-signal.test.js 6 → 36 (runs the page's own loadPositioning() in a vm).
**Rollback.** `git revert` the T216-final commit (5a69fef7 stays). Static file, no restart.

## T210 config keys — ↗ Broker reads brokerChart.openMode / tabName — 2026-10-14 00:2x (S2)

config/option-system.json brokerChart = {broker 'Angel One', baseUrl https://www.angelone.in/trade/tradeone/chart,
symbolUrlTemplate '', openMode 'hash-ef5x', tabName 'angelone-chart'}; option-config.js validates openMode
oneOf(new-tab, hash-ef5x) and tabName text(40) ("'' = a new tab every click").

Shared block (contract-name.js = ui-kit.js, parity test):
- brokerFromApi reads openMode + tabName (values.brokerChart or dotted keys); label = `broker`, else `name`.
- openMode 'hash-ef5x' → baseUrl + '#ef5x=' + encodeURIComponent(exact name) for ANY https host (config decides);
  'new-tab' → the base URL / template in a new tab (noopener); unknown → copy + base URL opened plainly (new tab,
  noopener) and the toast says "unknown openMode …". No openMode (older config) → the T180 angelone.in host rule.
- brokerTargetTab(cfg, t): hash-ef5x + a plain window name (letter first, letters/digits/-/_ , ≤40) → window.open(url,
  tabName) with no features, opener nulled; tabName '' or not plain (_self, _top, spaces, quotes) → new tab, noopener.
- Built-in default {Angel One, baseUrl, hash-ef5x, angelone-chart} only while the config has no URL. Toast label from
  config `broker`; localStorage copy carries the two new keys.
Settings card (option-system.html): Open mode select + Named tab field, filled from config; read-only (title says why)
until GET /api/option-system lists the keys; Test uses them; Save via the same safe path (dry run → confirm →
POST /api/config/change confirm:true) — tested with mocks only, never clicked live. An unknown mode from config is
shown as sent (extra option). Test: test/ui-broker-chart.test.js 150 → 182.
**Rollback.** `git revert` the T216-final commit. Static files, no restart.

## T224 dashboard indicators — /api/multiconfirm asked only for NIFTY / SENSEX — 2026-10-14 08:4x (S2)

Found in the T216 live check: dashboard on BANKNIFTY asked `/api/multiconfirm/banknifty`; the server route is
`/api/multiconfirm/:inst(nifty|sensex)`, so every 6 s poll logged a 404 in the console. The page already handled the
failure ("No dedicated tick feed for BANKNIFTY …"). Now `loadIndicators()` asks only for NIFTY / SENSEX; any other
index shows the same words with no request. Headless 1366/390 GET only: the 404 is gone, page errors 0, non-GET 0.
The other 404 left (`/api/opthl-archive?inst=NIFTY`) is by design before the day's archive file exists (the pane lists
the available dates). Test: test/ui-dash-trade.test.js 60 → 61.
**Rollback.** `git revert` the T224 commit. Static file, no restart.

## T229 — Watchlist "F&O LIVE" list (S1 MAILBOX 2026-10-14 15:4x, backend docs/259)

**What.** A new **F&O LIVE** toggle on /watchlists.html (next to RUNNING STRIKES) opens a card with every F&O stock
from `GET /api/watchlist/fo-live` (213 = Dhan master NSE OPTSTK, the count is the server's). Code: `public/js/fo-live.js`
(new), `public/watchlists.html` (button, card, CSS, `[hidden]{display:none!important}` guard because the card ships
hidden). 15 columns: Stock (link to Stock View) · LTP · Chg % · Day low – high · Vol × 20d · Fut OI chg % ·
CE (ATM strike) · PE (ATM strike) (owner contract-name format with Copy + ↗ Broker) · Score · ± · Side · EMA stack ·
Running · Results · Ban. The server's `definitions{}` are the header tooltips.

**Rules.** Every value as sent; null → "—" (a real 0 stays 0). Sign / side / emaStack / score come from the server —
the page computes no direction; Side carries "INFO_ONLY — not a trade". Filters only filter (AND; one chip per group):
CALL side / PUT side · Score ≥ 7 · Results · In ban, plus a symbol search. Default sort Score high → low (null last),
headers sort via UIKit.table. Toggle state + chips remembered in localStorage `ag.foLive.v1`; off = socket closed, no GET.

**Live.** First a full GET, then WS `/ws/watchlist-fo`: `hello.snapshot` replaces the table, `delta` changes only the
fields it carries — cells updated in place with a short flash; a row entering / leaving the filter → one redraw at most
per second. Socket down → `GET ?since=<last ts>` every `push.pollFallbackSec` (10 s) and the socket retries
(5 s doubling to 60 s). Header chips: INFO_ONLY · "live (WebSocket)" / "polling every 10 s" · "updated <newest
updatedAt> IST". Phone ≤ 600 px: cards. GET only; no silent catch.

**Checked.** test/ui-fo-live.test.js 40 (fixture = trimmed live answer `test/fixtures/ui-fo-live-2026-10-14.json`);
58 files (ui-* + perf-budget + fo-analyst) green. Headless Edge after the close, GET only: 1366 → 213 rows, WS
connected (hello frame), sideways 0, page errors 0, 4xx/5xx 0, non-GET 0; 390 → 213 cards, sideways 0. Deltas could not
be seen after the close (no ticks) → in-place update path checked by unit test only; live check at the next market
session (T230).

**Seen in the live answer (S1's side, sent by MAILBOX).** After the close every row has `chgPct 0` with
`ltp === prevClose` (213 of 213), and `refs.lastBhav` is `eq-20261012` (no 10-13 / 10-14 bhav file), so
volVsAvg20 / futOiChgPct are against 10-12. The page shows them as sent.

**Rollback.** `git revert` the T229 commit. Static files, no restart.

## T228 — option-chains.html 1 px sideways at 1366 / 1280

**Cause (measured, hide-one bisection in headless Edge, tmp/s2-t228-oc.js).** `#split` content was 19 px wider than its
box: the news aside (`aside.newsp`, 378 px) had scrollWidth 398. Inside it a news row's badges (`span.badge`, inline,
`white-space:nowrap`, written with no space between them — e.g. WIPRO tag + event badges + "link ✓") formed one
unbreakable run that ended at x = 1363 + its margin → page 1367 px. No element box passed the window edge in the
earlier probe because that probe skipped anything inside a box with overflow ≠ visible.

**Fix.** `.badge{…;display:inline-block}` — the browser may break a line between atomic inlines, so the badges wrap
inside the aside. Measured after: sideways 0 at 1366 / 1280 / 1024 / 390. Test: test/ui-width.test.js 30 → 31 (the new
check is false on the old file). 58 UI files green.

**Rollback.** `git revert` the T228 commit. Static file, no restart.

## T231 — Data Panel "0d · WS subscriptions" card (backend docs/260, S1 MAILBOX 2026-10-14 15:4x)

**Why.** The owner's rollout for the dynamic subscription manager (docs/260) is: one full session in DRY-RUN (15-Oct),
then the add / drop report is shown, then the owner decides whether S1 sets `dryRun: false`. Before this card no page
showed the manager at all; the owner could only read the JSON.

**What.** `public/js/subs-card.js` (pure, `window.SubsCard`, node-tested) + a card on `/data-panel.html` after 0c:
- Mode line from `mode` as sent: DRY-RUN (amber: "plans and logs only — nothing is subscribed or dropped"), LIVE
  (green), KILL SWITCH (red), OFF (grey); `mode` missing → "mode not sent", never a guessed mode.
- Market closed → "the manager plans only 09:15–15:30 on weekdays; last plan HH:MM:SS IST, day — not live".
- Feed size: per connection wanted / cap (pct as sent), subscribed (sent to Dhan), add queue.
- Last hour adds / drops / trims, labelled "planned, not sent" in dry-run, "sent" when live.
- Last plan (`status.plan`): required, adds, drops / candidates, required-not-subscribed + oldest age, budget
  (budget % × per connection × connections), other modules' ids, available, connections needed; `budget.over` →
  amber + OVER BUDGET + the backend `report` text as sent; `noPrice` underlyings listed; trims listed as sent;
  protection counts (open paper legs, recent alerts, running strikes, results-day stocks), `protection.unknown` →
  amber "protection unknown: … → no drop this tick". `plan` null → "no plan yet".
- Manager health: plans, last plan ms, move triggers, batches sent, P5 alerts, errors (> 0 → red + last error),
  last feed reopen / resync check, wanted-not-subscribed after resync.
- Day report (`/report`): totals, per IST hour, most-dropped stocks; no log → the backend `why` as sent.
- null → "—" everywhere (never 0); every string escaped; endpoint error → "subscription status unavailable".

**Reads.** GET `/api/subscriptions/status` every 30 s, GET `/api/subscriptions/report` every 5 min. **Never**
`/api/subscriptions/plan`: `M.plan()` writes the manager's state (`last`, `lastLtp`, `beyondSince`, `missingSince`),
so a page poll would change what it measures. Measured the hard way: S2 called /plan twice at 19:33 while checking the
shape → status.plan became that after-close plan (MAILBOX 19:3x to S1: restart or clear before 09:15, or make /plan a
pure preview). 0 POST, 0 Dhan calls.

**Tests.** test/ui-subs.test.js 45 ✓ on the real payloads (test/fixtures/ui-subs-2026-10-14.json: status before any
plan, status after a plan, report with no log) + modes, over budget, protection unknown, errors, null, unavailable,
report hours, page wiring (GET only, never /plan, agCatch, no inner scroll CSS, no Telegram). 59 UI files green
(ui-* + perf-budget + fo-analyst). Headless Edge live, GET only, /plan requests blocked: 1366 / 900 / 390 dark +
1366 light: sideways 0, card inner scroll 0 (the only inner scroller is the rail nav, pre-existing), clip 0, 0 non-GET,
0 /plan asks, console only the favicon 404. Shots reports/ui/2026-10-14/t231/.

**Rollback.** `git revert` the T231 commit. Static files, no restart.

## T240 — Watchlist F&O LIVE: "base = bhav <day>" on Vol × 20d / Fut OI chg % (S2 MAILBOX 2026-10-14 19:0x (3))

**Problem.** volVsAvg20 and futOiChgPct are measured against the newest bhavcopy the server has (refs.lastBhav).
On 10-14 that was eq-20261012.csv.gz (no 10-13 / 10-14 file, S1 T237), so "Fut OI chg %" was a 2-day change while
the column reads like a 1-day one. The page showed nothing about it.

**Change (label only, values as sent).** public/js/fo-live.js: pure bhavBase(refs, universe.day) reads the date out
of the file name as sent and compares it with prevWeekday(universe.day) (Sat/Sun skipped). The card head gets a
chip #flBase: "base = bhav 2026-10-12"; older than the weekday before the session → amber (.tag.no) +
"(2-day change)". Tooltip names the file, the expected day and the caveat "exchange holidays not checked" (the page
knows no holiday list, so a day after a holiday can show amber when it is not — the safe side). No refs → "base = bhav —"
("not sent"), no session day → plain chip, never amber. refs is taken from every answer (GET, ?since=, WS hello).
watchlists.html: the span (hidden until data) + fo-live.js ?v=20261014t240.

**Tests.** test/ui-fo-live.test.js 40 → 52 (prevWeekday Wed/Mon/bad; live fixture lastBhav 2 days old → stale;
Friday bhav on Monday → plain; no refs; no session day; page wiring). 61 files (ui-* + perf-budget + fo-analyst +
testing-rule + repo-integrity) green. Headless Edge live, GET only, 1366 dark / 390 / 1366 light: chip
"base = bhav 2026-10-12 (2-day change)" amber, sideways 0, head overflow 0, errors 0, 4xx/5xx 0, non-GET 0.
Shots reports/ui/2026-10-14/t240/, script tmp/s2-t240-live.js.

**Rollback.** git revert the T240 commit. Static files, no restart.

## T243 — Watchlist F&O LIVE: refs / universe refresh while the WebSocket is live (S2 standing rule, 2026-10-14 23:3x)

**Problem (Verified, code read).** The T240 chip reads refs.lastBhav, but WS /ws/watchlist-fo delta messages carry
only {type, ts, rows} (watchlist-fo.js: refs/universe are in snapshot() only). With the socket live the page took refs
once from the hello and never again, so a bhav that lands later the same day (S1 T237 schedule, T236 re-check
<= 5 min) never reached the chip until a reload or a socket drop.

**Fix.** public/js/fo-live.js: REFS_SEC = 300; while the socket is live and the tab is visible, one
GET ?since=<last ts> every 300 s (the existing take() replaces refs + universe and merges any changed rows; merge is
idempotent). Socket down → the existing poll fallback already re-reads them. watchlists.html fo-live.js
?v=20261014t243. No new endpoint, GET only, 0 Dhan.

**T236 shape.** After S1's T236 fix an after-close row can turn chgPct 0 → null in a delta: mergeRows applies null
(a change, not skipped) and the cell shows "—", never "0.00 %".

**Tests.** test/ui-fo-live.test.js 52 → 57 (REFS_SEC 300; the wsLive interval; refs + universe from a ?since=
answer; delta 0 → null is a change; null chgPct → "—"); fails on the old file. 61 files (ui-* + perf-budget +
fo-analyst + testing-rule + repo-integrity) green. Headless Edge live 1366/390, GET only, 300 s timer shortened to
3 s in the page: "live (WebSocket)", ?since= GETs at 4/7/10 s, chip still "base = bhav 2026-10-12 (2-day change)"
(the running bot predates T236/T237 — Verified expected), sideways 0, errors 0, 4xx/5xx 0, non-GET 0.
Script tmp/s2-t243-live.js, shots reports/ui/2026-10-14/t243/.

**Rollback.** git revert the T243 commit. Static files, no restart.

## T245 — a missing number shows "—", never 0 (S2 standing rule, 2026-10-15 00:3x)

**Problem (Verified, static scan + live GET).** The UI rule is "null shows —, never 0", but 11 lines on 5 live pages
turned an absent value into a zero with `(x||0).toFixed(…)`, `(x||0).toLocaleString(…)` or `Number(x || 0)…`:
- agents.html: stock price and change on the Ask card and the hedge pair: no quote → "₹0" and "+0.00%" (green).
- strangle-monitor.html: config table (Capital, OTM %, Stop Mult, TP, Wing) → "₹0", "0.0%", "0.0x"; live IV → "0.00";
  the table also started as "₹0 / 0% / 0x" in the markup before the first answer.
- signal-heatmap.html: Day BT strip: a failed backtest call painted "0 / 0.00 / 0%"; the markup started the same.
  Measured 2026-10-15 00:4x: GET /api/amibroker/backtest?inst=NIFTY sends `closedTrades 0, wins 0, losses 0,
  winRate 0` → the page showed "Win% 0%" for zero trades.
- option-system.html: WS budget "Breakdown:" line: a missing count → "0 stock prices".
- move-watch.html: setBar `frac || 0` — a bar width, not a shown number → left as is, marked `null-zero-ok`.

**Fix.** Each site shows "—" when the value is null / absent / not a number; a real 0 stays 0. agents.html: small
helpers _num/_px/_chg/_chgCls (missing change is grey, not green). signal-heatmap.html: win rate "—" when there is no
winRate or 0 closed trades (wins + losses 0); real counts (0 signals) stay "0". Markup placeholders "—". Inline
scripts only, no cache bump needed. No API change, GET only, 0 Dhan.

**Guard.** test/ui-null-zero.test.js (44): scans every live page + public/js (retired pages skipped) for the
`(x || 0)` / `(x ?? 0)` → `.toFixed` / `.toLocaleString` shape — 0 allowed; a line may opt out only with
`null-zero-ok: <why>`. Runs the page's own helpers / renderBacktest with null, a real 0 and the live n = 0 answer.
The guard finds 11 hits in the old (HEAD) files → 0 now. 62 files (ui-* + perf-budget + fo-analyst + testing-rule +
repo-integrity) green. Headless Edge live 1366/390, GET only, all 5 pages: errors 0, 5xx 0, sideways 0, non-GET 0;
"Win% —" for 0 closed; strangle config shows the real values (₹7,00,000 · 1.5% · 2.0x · 50% · 200).
Script tmp/s2-t245-live.js + tmp/s2-t245-check.js, shots reports/ui/2026-10-15/t245/.

**Backend note (S1, optional).** /api/amibroker/backtest summary.winRate is 0 when 0 trades closed; null would say
"unknown" by itself. The page no longer depends on it.

**Rollback.** git revert the T245 commit. Static files, no restart.

**T245 part 2 (2026-10-15 00:4x) — formatter handed `x || 0`.** The guard now also catches a formatter called with
a zero fallback (`fmtN(x||0)`, `inr(x || 0)`, `inr(Math.abs(x || 0))`); a sign test like `(x||0) >= 0` is not
caught. Two more pages:
- capture.html: the counts line ("N strikes with a tradeable capture / below the floor / never rose / of N archived")
  passed `c.x||0`, and its fmtN turned null into "0" for the low-board counts too → fmtN shows "—" for
  null / absent / NaN, the `||0` removed. Live GET: 361 / 246 / 42 / 649 shown as sent.
- payoff.html: Buy amount, Net debit/credit and the "What this costs, measured" table (gross paid, spread, charges,
  held-to-expiry and exit-at-market drag) showed "₹0" / "₹0.00" for a missing value → existing inrOr and a new
  inr2Or ("—" when missing). Real 0 and negatives unchanged.
test/ui-null-zero 44 → 56; old (HEAD) files 22 hits on 7 pages → 0; 62 UI files green; headless 1366/390 GET only
(7 pages): errors 0, 5xx 0, sideways 0 (payoff's own compute POST blocked by the tool, as on every sweep).

## T246 — missing number → "—", part 3 (2026-10-15 08:0x, S2 loop, no ready S2 TODO)

**Problem.** A wider scan after T245 found four more places where an absent value was drawn as a number:
- orb-scanner.html X9 result tooltip: `best ${o.maxPct ?? 0}% · last ${o.lastPct ?? 0}%` → "best 0% · last 0%"
  for an alert whose move was never measured; candle count `|| 0` the same.
- agents.html: signal card "news bias 0" and the impact agent's index bias "N 0 / B 0 / S 0" when the agent sent none.
- dashboard.html: meta-label health "Samples 0" and gamma-blast "Trades 0" when the answer had no count;
  gamma-blast config pills built `c.tpPct + '%'` → "undefined%" when a key was missing.

**Fix.** orb-scanner x9Pct (null → "—", real 0 → "0%"), candles `?? '—'`; agents bias `?? '—'`;
dashboard Samples / Trades `?? '—'`, new gbPct (null → null → the pill's existing `?? '—'`).
Real zeros are unchanged everywhere.

**Guard.** test/ui-null-zero 56 → 64: a third shape `${x ?? 0}%` / `${x || 0}%` (retired pages skipped —
signals4.html has one, it is data-retired), plus behaviour checks of x9Pct and gbPct. Fails on the old files
(orb-scanner.html:537). 62 UI files (ui-* + perf-budget + fo-analyst + testing-rule + repo-integrity) green.

**Live.** Headless Edge 1366/390, GET only, dashboard / agents / orb-scanner, 08:07 (pre-open): errors 0, 5xx 0,
non-GET 0, sideways 0, "undefined%" 0; gamma-blast pills show the real config (TP 60% · SL 35% · Trail@ 50% ·
Giveback 35%). No X9 alert yet today, so the tooltip was checked by the unit test only.
Script tmp/s2-t246-live.js, report reports/ui/2026-10-15/t246/. Backup backups/t246-nullzero_2026-10-15.

**Not changed (on purpose).** `|| 0` used for sorting, bar widths, Math.max scales, and counts of things that
are truly zero when the list is empty (e.g. `(o.open||[]).length`).

**Rollback.** git revert the T246 commit. Static files, no restart.

## T255 part 1 — Data Lake coverage page (owner MASTER PROMPT S2 2026-10-15, contract docs/261 §1; S2 loop 2026-10-19 08:0x)

**What.** New read-only page `/data-lake.html` (rail: Data group, "Data Lake"). It shows what the history store
holds: one row per dataset (raw `fo cm mto poi ban` + L1 `cash_daily fut_daily opt_daily participant_oi index_vix`)
× one column per year 2012–2026, each cell = `coverage[year].pct` (% of expected NSE sessions) as sent, plus
layer, rows, last update, asked/built-through, and a gap count. A Gaps list below (oldest first, as sent) can be
filtered by dataset.

**Data.** `GET /api/lake/coverage` first (S1 T256, not live yet → 404). On 404 / 503 only, the page reads
`/fixtures/lake-coverage.json` and shows a FIXTURE badge. The fixture is S3's REAL partial quality report
(`reports/s3/data-lake-quality-2026-10-15.json`, copied unchanged): `stale:true` while the T250 fetch runs, so
the page also shows STALE with `staleWhy` as sent. Any other HTTP error shows an error box, never data.

**Rules kept.** `pct null` = outside the dataset's measured span → "—" (grey), never 0; a real 0 % stays "0.0"
in its own red band. Rows / last update / gaps null → "—". Colour bands only: 100 filled green, 95–99.9 outlined
green, 80–95 amber, under 80 red, 0 red outline. Below 1100 px the 20-column grid becomes one card per dataset
with wrapping year chips (no sideways page, no inner scroll). GET only; nothing on the page changes anything.

**Files.** `public/data-lake.html`, `public/js/data-lake.js` (pure, node-testable), `public/fixtures/lake-coverage.json`,
`public/js/rail.js` (one entry), `test/ui-data-lake.test.js` (45 checks).

**Checked.** ui-data-lake 45; 64 files (ui-* + perf-budget + testing-rule + repo-integrity + fo-analyst) green.
Headless Edge GET only at 1366 dark / 1024 / 390 / 1366 light: page errors 0, non-GET 0, sideways 0, inner
scroll boxes 0 (the shared rail aside only), FIXTURE + STALE badges, 10 rows / 10 cards, 122 "—" cells, 0 zero
cells, 14 gaps; the only 4xx is the expected 404 of `/api/lake/coverage`. Shots `reports/ui/2026-10-19/t255/`.

**Not done yet (T255 parts 2–3).** Discovery page (docs/261 §2) and Big Move Watch page + Home top-5 card (§3).
The pages' rail.js `?v=` stays `20261005-restored`: a cached rail shows the new entry after the browser re-reads it.

**Rollback.** git revert the T255 part 1 commit. Static files, no restart.

## T255 part 2 — Discovery page (D1 "what comes before big moves"; contract docs/261 §2; S2 loop 2026-10-19 08:1x)

**What.** New read-only page `/discovery.html` (rail: Research group, "Discovery"). Ranked table of D1 cells:
# / Feature (+ featureNo) / Bucket / Label / Dir / n / Base rate / Lift discovery [CI] (+ BH mark) / Lift confirm [CI] /
Status / Use / a small lift bar per row (discovery blue, confirm green, CI whiskers, dashed line at 1×; the scale
grows to the largest CI end). A "CONFIRMED only" box filters. Clicking a feature opens "Per-year lift": one dot +
CI whisker per year from `/api/discovery/d1/cell?feature=&bucket=&label=`, a dashed line at 1×, and year chips
with lift / CI / n / hits. Rank = status order (CONFIRMED, FAILED_CONFIRM, DISCOVERY_ONLY, NOT_SIGNIFICANT), then
confirm lift, then discovery lift, high first, null last. The page computes no lift.

**Data + honesty.** `GET /api/discovery/d1` first (S1 T256, not live → 404). On 404 / 503 only: the fixture
`/fixtures/discovery-d1.json`. D1 (S3 T253) has NOT run, so the fixture holds ONLY the docs/261 §2 example row
(`sample:true`, `runDate:null`, staleWhy "NOT a measurement"), and the cell fixture has 15 years with every number
null ("—"). The page shows a SAMPLE SHAPE banner on the fixture plus INFO_ONLY / FIXTURE / STALE badges.
liftConfirm null → "—", use null → "—", never 0.

**Layout.** Table at ≥ 1251 px; below that one card per cell (1024 measured 188 px sideways with the table).
Phone hides the per-year SVG (5 px text) — the year chips carry every number. No inner scroll.

**Files.** `public/discovery.html`, `public/js/discovery.js` (pure), `public/fixtures/discovery-d1.json`,
`public/fixtures/discovery-d1-cell.json`, `public/js/rail.js` (one entry), `test/ui-discovery.test.js` (46).

**Checked.** ui-discovery 46; 65 files (ui-* + perf-budget + testing-rule + repo-integrity + fo-analyst) green.
Headless Edge GET only 1366 dark / 1024 / 390 / 1366 light, cell button clicked (GET of the cell fixture) and
the filter toggled: page errors 0, non-GET 0, sideways 0, inner scroll 0 (shared rail only), banner + 3 badges,
15 "—" years, no "null/undefined/NaN" text; the only 4xx is the expected 404 of `/api/discovery/d1`.

**Rollback.** git revert the T255 part 2 commit. Static files, no restart.

## T255 part 3 — Big Move Watch page (contract docs/261 §3; S2 loop 2026-10-19 08:2x)

**What.** New read-only page `/big-move-watch.html` (rail: Options group, "Big Move Watch", next to Move Watch).
Columns: # / Stock (+ ATM strike · expiry) / Score ± / Side (+ INFO_ONLY) / Top reasons (≤ 3) / Vol × / Deliv % /
OI quadrant (Long build, Short cover = green; Short build, Long unwind = red) / NR7 / Results / ATM contracts (CE + PE
through the shared contract-name helper: exact name + Copy + ↗ Broker, then ₹ltp). Cards below 1251 px.

**No invented score.** The score is shown exactly as sent (+6 / −4 / ±0) and never computed. While no row has a
score (every row until D1 confirms a cell), rows sort by volume ratio (null last) and the page says "score waits for
D1 confirmation (T253) — sorted by volume ratio". With scores: |score| descending, nulls last.

**Data.** `GET /api/big-move-watch?limit=213` first (S1 T256, not built → 404). On 404 / 503 only:
`/fixtures/big-move-watch.json` = the docs/261 §3 example row (ANGELONE) with score and side null and no D1-lift
reason, `sample:true`; SAMPLE SHAPE banner + INFO_ONLY / FIXTURE / STALE badges. `scoreIs` text is shown as sent
(its "null until D1 has confirmed cells" is the contract's own wording).

**Guards hit and fixed during the build.** ui-contract-name: the header "ATM CE / PE" read as a short-form contract
→ "ATM contracts"; the page now loads `/js/contract-name.js?v=20261013f` in <head> before any use; the module only
receives the helper as a function argument (no global use).

**Files.** `public/big-move-watch.html`, `public/js/big-move-watch.js` (pure), `public/fixtures/big-move-watch.json`,
`public/js/rail.js` (one entry), `test/ui-big-move-watch.test.js` (33).

**Checked.** 66 files (ui-* + perf-budget + testing-rule + repo-integrity + fo-analyst) green. Headless Edge GET only
1366 dark / 1024 / 390 / 1366 light: page errors 0, non-GET 0, sideways 0, inner scroll 0 (shared rail only),
8 Copy / ↗ Broker buttons (not clicked); the only 4xx is the expected 404 of the API.

**Not done yet.** Home top-5 card (docs/261 §3 "Home card") — next S2 run; it reads the same API.

**Rollback.** git revert the T255 part 3 commit. Static files, no restart.

## T149 — iv-oi-ema INDEX tab: FINNIFTY / MIDCPNIFTY IV %ile reason in the cell (S2 loop 2026-10-19 16:1x)

**Why now.** T149 waited on S1 T137 (FINNIFTY + MIDCPNIFTY in the 15:15 IV job). T137 went DONE 10-19 16:0x
(the 15:45 job fills both IV history rows by itself). Live GET /api/iv-oi-ema/table 10-19 16:12 IST, INDEX rows:
BANKNIFTY / SENSEX / NIFTY send pct (49 / 49 / 2); FINNIFTY and MIDCPNIFTY send pct null, iv.now null,
pctDays 97 of 20, history "no live IV now (no chain captured; history 97/20 days is enough)". The T172 cell
showed only "n/a" with that text hidden in the tooltip.

**Change.** `ivPctCell` (public/js/iv-oi-ema-view.js): when pct is null and iv.now is null, the cell is
"n/a" plus, when the server sent an iv.history string, a second muted line " — <history>" exactly as sent
(escaped). No history string → plain "n/a" (no empty dash). pct sent → the number only, unchanged. "short x/yd"
and "—" rules of T172 unchanged. CSS `.t149-why` in public/iv-oi-ema.html: block line, 26–34ch, wraps (the main
table cells are nowrap; the first try as inline-block shrank to 61 px = 9 lines, seen in the screenshot,
fixed before commit). The page computes nothing; when the bot captures a FINNIFTY / MIDCPNIFTY chain the
number appears by itself.

**Tests.** test/ui-ivoiema-cols.test.js 54 → 67 with fixture test/fixtures/ui-ivoiema-index-2026-10-19.json
(the 5 live index rows' iv fields): every index cell non-blank, null pct → "n/a — " + history as sent, pct → number,
no history → no " — ", .t149-why wraps. The new block fails on the old view file (measured: MIDCPNIFTY assertion).
66 files (ui-* + perf-budget + fo-analyst + testing-rule + repo-integrity) + S1 iv-oi-ema 199 pass.

**Checked.** Headless Edge /iv-oi-ema.html?tab=index GET only, 1366 dark / 390 / 1366 light: page errors 0,
non-GET 0, sideways 0, 2 reason lines at 156 px (3 lines), NaN/undefined 0; the only 4xx is favicon.
390 = cards, IV %ile sits in the folded part (same cell HTML). Shots reports/ui/2026-10-19/t149/,
script tmp/s2-t149-live.js, backup backups/t149-ivpct_2026-10-19/.

**Rollback.** git revert the T149 commit. Static files, no restart.

## T259 — evening live sweep after the 16:48 boot + alerts.html 17 px sideways at 1366 (S2 loop 2026-10-19 18:3x)

**Why now.** No ready S2 TODO (T148 waits S1 T136, T257 waits T256, T147 BLOCKED, T230 / T239 need market hours).
The bot booted again at ~16:48 IST (/healthz bootId 1792408721988) with Codex SuperTrend 9c1719d9 and the T255 pages
on the rail, and no S2 sweep had run on that boot.

**Sweep.** tmp/s2-t259-sweep.js (copy of the T246 sweep + an inner-scroll count): 64 live ui-kit pages x 1366 / 390,
headless Edge, GET only (non-GET aborted). Page errors 0, HTTP 5xx 0, sideways 0 on 127 of 128 page-widths.
Inner up/down scroll: only the shared rail (aside.agrail), as before. Text NaN/undefined/null only in copy: glossary
("null -> —"), big-move-watch definition ("null until D1 has confirmed cells", docs/261 wording as sent), pop
("undefined risk" for the two old S1 paper rows #901 / #903, MAILBOX 10-15 08:1x). Non-GET only greeks / payoff
compute POSTs (aborted, as always). Rows: reports/ui/2026-10-19/t259/sweep-<width>.jsonl.

**Found.** /alerts.html 17 px sideways at 1366. Measured (tmp/s2-t259-alerts.js, tmp/s2-t259-cols.js): the 12-column
log table #uit1 is 1,091 px wide and starts 16 px into the 1,090 px main column (71 rows, incl. today's news-lane
alerts "News 7/10 + CALL #18 News-lane score >= 7" and "DCM Shriram Limited — Record Date"). T188 had put the
sideways-only box on 601-1365 px only; at 1366 the rows of 10-13 happened to fit, today's do not.

**Change.** public/alerts.html: the T188 rule is now @media (min-width:601px) — no upper limit. When the table fits the
box changes nothing; when it does not, fit.js keeps the head under the top bar and shows the foot bar (same as 601-1365).

**Tests.** test/ui-width.test.js 31 -> 32: the new rule is present and the old 1365 px limit is gone (both fail on the
old file, measured). 66 files (ui-* + perf-budget + fo-analyst + testing-rule + repo-integrity) pass.

**Checked.** Live /alerts.html GET only: page sideways 0 at 1366 / 1440 / 1024 / 700 / 390; at 1366 scrolled 1,600 px the
thead sits at top 74 px (transform by fit.js), box sideways 1,091 vs 1,058 px, up/down inner scroll 0, errors 0, non-GET 0.
Shots reports/ui/2026-10-19/t259/alerts-1366-top.png + alerts-1366-scrolled.png.

**Rollback.** git revert the T259 commit. Static file, no restart.

**Part 2 (19:0x).** The same sweep at 1280 / 1024: 0 errors, 0 5xx, inner scroll only the rail; sideways only
data-lake.html 10 px at 1280 (S2: grid table 985 px; cards now up to 1365 px, measured 0 at 1024 / 1280 / 1366;
ui-data-lake 45 assertions, the breakpoint assertion now names 1365) and all-stock-news.html 53 px at 1024 (Codex-owned page,
not edited by S2 -> MAILBOX FYI).

## T260 Contrast re-audit (T53 rule) — 2026-10-19 19:4x

**Problem.** The T53 contrast audit (WCAG AA: 4.5:1 normal text, 3:1 large) last ran on 2026-10-12 00:5x over 58 pages.
Since then ami-heatmap moved to the v2 shell (T112), and cards/pages were added (T139/T140/T229/T231/T255). None of that
was measured again.

**How it was measured.** tmp/s2-t260-a11y.js runs the SAME in-page audit as `test/ui-smoke-headless.js a11y` (the function
`a11yInPage` is read from that file, not copied) over every data-ui="v2" page (64) x light/dark at 1440x900 against the
live bot (bootId 1792408721988), GET only — every non-GET is aborted (the CLI tool has no interception; the only non-GET
were the greeks/payoff compute POSTs). focus-visible was not re-run. tmp/s2-t260-diag.js prints each failing pair
(css colour, composited background, ratio, size, ancestor chain), so every fix targets the measured pair.
Rows: reports/ui/2026-10-19/t260/a11y-before.jsonl / a11y-after.jsonl (git-ignored).

**Result before (Measured).** 128 page x theme, 11 failing contrast, every other audit passing:

| page | theme | failing / text elements | cause (measured pair) |
|---|---|---|---|
| ami-heatmap | dark | 3,058 / 12,253 | --muted / --blue / --yellow words and PoP chips on .40-.55 heat tints (1.40-4.43) |
| ami-heatmap | light | 116 / 12,253 | PoP chips on tints 4.36; ATM chip #111 on dark amber 2.66 |
| signal-heatmap | dark | 112 / 586 | words on .55 green (3.04-3.81) |
| news-panel | dark | 28 / 4,951 | "Not readable" link #71717a literal 3.82 |
| strike-history | light | 14 / 284 | ▲ high arrow in --warn fill colour 1.95 |
| fno-table | light | 9 / 6,818 | score 7-8 chip --warn 1.88 |
| payoff | light | 2 / 97 | pricing flag --warn 1.93 |
| quant | light | 1 / 154 | MIXED UNITS badge #000 on --amber (#92400e in light) 2.96 |
| ema-scanner | dark | 1 / 448 | "Show the last session" link had no colour → browser #0000ee 1.93 |
| all-stock-news | light / dark | 1,128 / 1 of 10,462 | Codex-owned page — span.tag 1.75, td.risk 2.15, #printPdf 2.75 → MAILBOX FYI, not edited |

**Fix (same hue, tokens only — the T53 rule).**
- ami-heatmap + signal-heatmap: the DARK CE ladder top capped .55/.40/.28 → .40/.32/.25 (order 100 > 95 > 90 > 85 kept;
  red .55 already passes). ami-heatmap gets signal-heatmap's page vars for words on heat cells: `--ah-heat-sub` (dark
  --text-2, light --muted) on .hlm-from / .cell-bot / .pop-unknown, `--ah-heat-amt` (--info-soft / --text-soft),
  `--ah-heat-pts` (--warn-soft / --warn-text); PoP chips on the opaque --up/--warn/--down-surface; ATM chip words --on-fill.
- fno-table .s7, payoff .flag, strike-history ▲: --warn → --warn-text (dark value is the same --amber, so dark is unchanged).
- news-panel a.dt-no #71717a → --muted. quant MIXED UNITS badge #000 → --on-fill. ema-scanner .sess a → --info-text.

**Result after (Measured).** All 8 S2 pages 0 failing in light and dark (ami-heatmap 0/12,253, signal-heatmap 0/586,
fno-table 0/6,818, news-panel 0/4,975, strike-history 0/284, quant 0/154, payoff 0/97, ema-scanner 0/448). Left: the Codex page.

**Tests.** New test/ui-contrast.test.js (14 assertions, fails on the backups — first failure signal-heatmap .ce-100 .55).
The ema-scanner page fix is measured but not asserted: S1's scanner guard (test/ema-scanner.test.js SITES) allows only
registered files to name that page, and S2 does not edit S1 tests. 68 files (ui-* + perf-budget + fo-analyst +
testing-rule + repo-integrity) + ema-scanner, leg-absence, dashboard-rule, no-repaint pass.

**Caveats.** Screening number, not a certificate: gradients count as their first stop and color-mix() as transparent
(T53 caveat). Data-dependent cells (ce-100 / pe-100, the payoff flag when compute fails) only appear when the live data
produces them; they did on 2026-10-19 evening.

**Rollback.** git revert the T260 commit (backups/t260-contrast_2026-10-19/ holds the 8 old pages). Static files, no restart.

## T148 — route-smoke list: /api/options/analytics → /api/index-chain/latest?inst=SENSEX (S2 loop 2026-10-19 23:3x)

**Why.** S1 T136 (c4f67cb7, docs/198 §66) retires GET /api/options/analytics (the last Sensibull route, 0 live
callers) → 410 ROUTE_RETIRED {use:'/api/index-chain/latest', example:'/api/index-chain/latest?inst=SENSEX'} at the
NEXT restart. public/_smoke-routes.json was the only list that still named it (S1 MAILBOX 10-19 23:2x).

**Change.** public/_smoke-routes.json: the old entry out, `/api/index-chain/latest?inst=SENSEX` in (sorted place, same
one-line format, still 190 entries). The query is needed: without ?inst= the route answers 400 by design (it accepts
NIFTY / BANKNIFTY / SENSEX). /api/nifty/options/analytics and /api/banknifty/options/analytics are NOT retired → kept.
Retired pages (command.html, command-pro.html) untouched. Done before the restart on purpose: the new route is
already live (Measured 23:3x: GET ?inst=SENSEX 200, 102 KB, 0.2 s; the route only peeks the chain cache, never
fetches), so the list is right both before and after S1's restart.

**Readers (Measured, grep).** No script or page reads the file by name today; test/route-smoke.test.js lists routes
from server.js itself. The list is a static reference, so the swap cannot break a live page.

**Tests.** New test/ui-smoke-routes.test.js (10 assertions: JSON array, /api/ paths, unique, sorted, old route absent,
NIFTY/BANKNIFTY analytics kept, replacement present + mounted + accepts SENSEX, every listed path is a quoted route in
server.js). Fails on the old file (Measured: "retired /api/options/analytics is not listed"). 68 files (ui-* +
perf-budget + fo-analyst + testing-rule + repo-integrity) pass. 0 Dhan calls, 2 local GETs.

**Rollback.** git revert the T148 commit (backups/t148-smoke_2026-10-19/ holds the old list). Static file, no restart.

## T264 — dashboard plan card: a failed /api/trade-plan answer is not "NO TRADE" (S2 loop 2026-10-21 09:1x)

**Why.** S1 T263 (06448aaa, docs/198 §67, MAILBOX 10-21 09:0x) makes /api/trade-plan/:inst answer 503
{ok:false, error, code:"NO_QUOTE"} when no index quote is cached since boot (other failures stay 500 {ok:false, error}).
dashboard.html loadSignalEngine() read every answer as a plan: with no plan the card fell to the default
structure NO_TRADE + "No trade structure selected" and instrument "—" (the error body carries no instrument) —
missing data shown as a trading decision (seen on the 10-20 holiday boots as 500).

**Change.** public/dashboard.html: new planFailHtml(p, inst); plan cards take it first when the answer is missing or
ok:false → instrument name (from the request), structure chip "—", text "No plan — no quote yet" for NO_QUOTE, else
"No plan — <server error, escaped>", else "No plan — no answer". ok:true answers render exactly as before.

**Tests.** test/ui-dash-trade 61 → 65 (cuts planFailHtml from the page; fails on the old file: function not found).
68 files (ui-* + perf-budget + fo-analyst + testing-rule + repo-integrity) pass. Headless Edge 1366/390, GET only
(tmp/s2-t264-live.js): live 3 plans unchanged; GET /api/trade-plan/banknifty answered IN THE BROWSER with the T263
503 shape → "BANKNIFTY — No plan — no quote yet"; sideways 0, page errors 0, non-GET 0. Shots reports/ui/2026-10-21/t264/.

**Rollback.** git revert ec3151ce. Inline page script, no restart, 0 Dhan calls.

## T230 + T239 — market-hours live checks, first trading day after the 10-20 holiday (S2 loop 2026-10-21 09:1x–09:3x)

**T230 F&O LIVE (watchlists.html), headless Edge 1366, GET only (tmp/s2-t230-live.js, tmp/s2-t230-cols.js).**
Measured 09:17–09:28 IST, bot bootId 1792552775600: 213 rows, "live (WebSocket)", chip "base = bhav 2026-10-19 (2-day change)".
WS deltas 45 in 45 s (1 per second, design ≤ 2); time inside the page message handler per delta p50 18.9 / p90 25.1 /
max 31.6 ms; 0 full redraws without a filter. Poll fallback: the page socket closed from the client side (server untouched)
and reconnects pointed at a closed port for 23 s → head "polling every 10 s", GET ?since= at 10.3 / 20.3 / 30.3 s, then
"live (WebSocket)" again by itself at 36 s. Filter: CALL side → 0 of 213 for 20 s (no stock had side CALL yet), 1 redraw.

**Bug found and fixed (f4d89f9c).** Per column, every flash was a real text change (LTP 1,195 / CHG % 1,159 in 15 s,
ATM CE/PE 48 each) EXCEPT the BAN cell: 19 of 19 flashes had the same text. Cause: banHtml() wrote a raw "&" in its
title ("F&O"); the browser re-serialises it as "&amp;", so td.innerHTML never equalled cells()[i] and applyChanged()
rewrote + flashed every banned row on every delta. Fix: "F&amp;O". Test ui-fo-live 57 → 58 (no raw "&" in any cell,
fails on the old file: AMBUJACEM col 14). Re-measured live after the fix: same-text flashes 0.

**T239 sweep, rules of T204 (tmp/s2-t239-sweep.js; GET only + GET /api/subscriptions/plan aborted).** 64 live ui-kit pages
× 1366 (09:20–09:27) and × 390 (09:28–09:35): page errors 0, 5xx 0, sideways 0, inner scroll outside the rail 0. Non-GET
only the payoff compute POST on greeks/payoff (aborted, as always). 404 only the three T256 routes not live yet
(/api/big-move-watch, /api/lake/coverage, /api/discovery/d1 → the pages use their fixtures, as designed). NaN / undefined /
null only in copy text (glossary, big-move-watch scoreIs, watchlists rule, pop #901/#903 old paper rows).

**Data Panel 0d subscriptions card under the live DRY-RUN (tmp/s2-t239-subs.js).** 09:16: 3,619 / 5,000 (72.4 %), last
hour adds 3,760 · drops 0 · trims 0, 12 plans. 09:35: 3,642 / 5,000 (72.8 %), adds 15,701 · drops 15 · trims 0, 49 plans,
errors 0. Card text = GET /status answer number for number at 1366 and 390; DRY-RUN banner shown; sideways 0, card inner 0,
NaN 0; /plan never asked (0 blocked). No change needed.

**Latency watch 09:35.** ema-cross stockAlerts n 10, p90 1.86 s, max 1.86 s (all ws) → inside the rule, no S2 → S3 line.
