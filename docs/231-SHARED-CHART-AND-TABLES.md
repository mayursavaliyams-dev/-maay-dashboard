# 231 — Shared chart drawer, shared table helper, Step 1 finish, hand-over pages (UI Steps 1, 4, 7 + queue)

Date: 2026-10-10 (night) · Session: S2 (UI) · Status: live on the static pages, NOT committed (owner commits).
Self-contained: this file can be pasted into another assistant without the repo. Continues docs/230.

---

## 1. What changed, in one paragraph

There is now **one chart component** (`public/js/ui-chart.js`, opened with `UIKit.openChart(symbol, tf, at, layers, opts)`)
and **one table helper** (`public/js/ui-table.js`, `UIKit.table(tableEl, opts)`). Both are loaded by `ui-kit.js` on first
use, so a page needs no new `<script>` tag. The chart opens as a drawer on the right on a desktop and as a full sheet on
a phone, on the exact candle a row points at. The top-bar "/" search and the click paths of five pages open the drawer
instead of leaving the page. The table helper adds sticky header and first columns, number alignment, a column chooser,
a row filter, a density toggle, CSV of what is shown, and **cards at 390 px**, to the main tables of five pages without
touching their data or IDs. The last five dark pages (dashboard, ai-report, quant, screener, stock) joined the light
theme, the light green was darkened to reach AA, and the two hand-over pages (Reels, Results watch) were built. The Auto
Chart Pack layers (docs/223) are drawn both in the drawer and on chart-any.html.

## 2. Assumptions (recorded)

| # | Assumption | Why |
|---|---|---|
| B1 | **Lightweight Charts stays at v4.2.3** (shipped byte-identical at `/vendor/` and `/js/`). No CDN v5. | Every chart page here is written against the v4 API (`addCandlestickSeries`, `setMarkers`); the bot serves pages offline. |
| B2 | **No new endpoint.** Data comes from `/api/chart/candles`, `/api/iv-oi-ema/chart/:sym`, `/api/writing-flow/chart`, `/api/iv-oi-ema/option/:sym`, `/api/chart/universe`, `/api/autochart`. | WORKLOCK: server.js is S1's. |
| B3 | **Daily (`D`) comes from `/api/autochart?tf=D&candles=1`**, because `/api/chart/candles` only serves 1–120 minute bars. One bar per 09:15–15:30 session, from 20 calendar days of 1-minute data (≈14 bars); EMA 21/50 are null until warm and are not drawn; a stock's day is short of its last 15 minutes (badge "LAST 15 MIN MISSING"). | Verified by calling the route. A longer daily history needs a backend change (ask S1). |
| B4 | **VWAP ± bands are the scanner's own** (`/api/iv-oi-ema/chart`, session VWAP hlc3 ± 2 SD), so only on 3/5/15 m, and **never on an index** (no volume) — said in the info line, not drawn. | One VWAP definition in the app, not a second one in the browser. |
| B5 | **Drawer deep link is a hash** on the host page: `#chart=SYM&tf=5&at=…&layers=…[&type=&strike=&expiry=][&asof=1]`. The full-page link is `/chart-any.html?symbol=&tf=&at=&layers=` (chart-any accepts the same names). | iv-oi-ema already owns `?symbol=&tf=&at=` for itself; a hash cannot collide and never reloads. No page used hash routing (docs/230 A6). |
| B6 | **"As of"** hides every candle after the focus candle; auto-chart drawings are then asked with `at` = the focus candle's close (the API's replay rule). | EMA and session VWAP are causal, so the bars before are what was known then. |
| B7 | A 1m tab is offered besides 3m/5m/15m/D. | stock-hl links open option contracts on 1-minute candles (Blast Watch records one snapshot a minute). |
| B8 | iv-oi-ema's old chart modal (`#modal`, all IDs kept) stays in the page as the fallback when the kit is absent; every click path now goes to the shared drawer, with the row's detail as the drawer's side panel. | Preserve IDs; no behaviour lost (premium pane, VWAP, walls, writing, the side detail are all in the drawer). |
| B9 | On move-watch the row still opens its research detail; the **graph cell** and the detail's **Chart** button open the chart drawer. On alerts only the "candle ↗" link does (Step 5 redesigns the page). | A row there already had a meaning; replacing it would remove the detail view. |
| B10 | The table helper never sorts a table whose page already sorts (iv-oi-ema, stock-hl, writing-board): `sort:false`. It sorts move-watch and the alert log (`sort:'dom'`), re-applying after every page re-render. | Two sorters on one header disagree. |
| B11 | Card view: title, score chip, side chip and up to three key numbers are always visible; the chevron unfolds **every** other column as label : value. Columns the viewer hid with the chooser stay hidden in cards too (their choice). | "Nothing hidden / cut off" without a 38-row card by default. |
| B12 | Hidden columns + density are per-viewer conveniences in `localStorage` (`ag-uit-*`, try/catch). | Not shared state. |

## 3. The chart drawer — `UIKit.openChart(symbol, tf, at, layers, opts)`

* `tf`: `'1' | '3' | '5' | '15' | 'D'`. `at`: epoch seconds or ms of a candle → focus = the last bar whose open ≤ at;
  `exact` when at falls inside that bar, else "Nearest earlier candle" is written in the info line.
* `layers` (chips in the drawer): `ema9 ema21 ema50 vwap vol markers walls writing premium` + Auto Chart Pack
  `crosses pivots zigzag trendlines fib cpr`. Default `ema9,ema21,vol,markers,walls`.
* `opts`: `{type, strike, expiry}` (an option contract), `markers:[{t, kind, text, dir}]` (any kind — cross, mismatch,
  writing, news, buzz, milestone, reversal, alert), `sideHtml`, `asOf`, `onClose`.
* Built-in markers: the scanner's stored EMA 9×21 crosses (`/api/iv-oi-ema/chart`), writing events + wall shifts
  (`agWriting`), the focus candle. Markers outside the drawn candles are counted ("N marker(s) outside these candles —
  not drawn"), never clamped to an edge.
* OI walls: the scanner's top-3 per side from the chain; else the writing board's CE/PE wall (labelled estimated).
* Premium pane: `/api/iv-oi-ema/option/:sym` ATM CE/PE (with SL / book / target lines and ATM IV) when the symbol is on the
  scanner board, else the ATM contract looked up from `/api/chart/universe` (strike nearest the last close) and its
  `/api/chart/candles`. Each optional layer redraws as soon as it lands.
* Every missing layer says why in the info line (`VWAP: an index has no volume…`, `OI walls: no chain recorded for X today`,
  `Writing: the writing overlays are built on 3m, 5m and 15m candles`, `EMA 21: not enough bars yet — not drawn`).
* Badges: kind, `LAST 15 MIN MISSING` (stock coverage), `INFO_ONLY`, `PAPER`. Footer lists every source used.
* Accessibility: `role=dialog`, `aria-modal`, focus moves to Close and returns on close, Tab is trapped, Esc closes,
  `aria-pressed` on timeframe buttons, 44 px targets at ≤ 600 px. Colours are read from tokens at draw time and the
  chart redraws on the `uikit:theme` event (light + dark).
* Test hooks: `window.__uicFocus = {symbol, tf, at, idx, barTime, exact, bars}`, `UIChart.state()`.

### Wired click paths

| Page | Path | Opens |
|---|---|---|
| every shell page | top-bar search ("/" → type → Enter or click) | drawer, 5m (Ctrl/middle-click on a result still opens chart-any) |
| every shell page | `#chart=…` hash | drawer as described by the hash |
| iv-oi-ema | Symbol / EMA Cross cell; every board row (multiplier, mismatch, writing, reversal, lottery, alerts); `?symbol=&tf=&at=` | drawer with VWAP, walls, writing, premium + the row detail as side panel + the row's event as a marker |
| stock-hl | any row / buy / sell / low / high cell | drawer on that option contract, 1m, at that minute |
| move-watch | "today's graph" cell; detail's Chart button | drawer, 5m (+ premium from the detail) |
| writing-board | row or "Chart ↗" | drawer at the candle, writing layer on, the event as a marker |
| alerts | "candle ↗" | drawer at the alert candle (option contract when the alert names one) |

chart-any.html stays the full-page view and now also accepts `?symbol=` (already), `?tf=D`, `?layers=` (ema9, ema21,
ema50, ema200, writing, crosses, pivots, zigzag, trendlines, fib, cpr) and has an Auto layer row (docs/223 hand-over).

## 4. The table helper — `UIKit.table(tableEl, opts)`

Options: `key`, `sort: 'dom' | false`, `stick` (leading sticky columns), `toolbar` (host element), `rowChart(tr, td)`,
`card: {title, score, side, keys}` (header-label prefixes), `skip(tr)`. A MutationObserver re-decorates after every page
re-render (labels → `data-label`, roles → `data-uit`, a chevron button appended after the cells so no column index shifts
and `tr.cells`-based CSV ignores it). Number columns (≥ 70 % of sampled cells read as numbers: "16,723", "−2.36%",
"2.15×", "₹1,200") are right-aligned with tabular figures. CSV = visible columns × rows that pass the filter, cell text as
shown ("—" stays "—"), with a header saying how many rows were filtered and which columns were hidden; UTF-8 BOM.

| Page | Table | sort | sticky | toolbar in |
|---|---|---|---|---|
| iv-oi-ema | `#region table` (all tabs share it) | page | Time + Symbol | `#bar` (hidden on board tabs, as the page already hides it) |
| stock-hl | `#tb` table | page | # + Stock | title bar (in the filter row it wrapped and the page scrolled 48 px) |
| writing-board | `.tw table` | page | Time + Underlying | `.bar` |
| move-watch | `#tb` table | helper | # + Stock | `.main-hd` |
| alerts | alert log `#tb` | helper | Time | `#logBar` |

## 5. Step 1 finish (docs/230 §5.2) and the green fix

All five pages now carry `data-ui="v2"`. Method: each page got a small `:root{--xx-*}` block holding its exact old dark
literals plus one `:root[data-ui="v2"][data-theme="light"]` block pointing those names at tokens — no token added to
tokens.css. dashboard 79 replacements (40 `--dh-*`, incl. JS-painted H/L chart background, Trend Verify, alert toggle),
ai-report 29 `--ar-*` (an earlier half-edit that changed dark by a shade was backed out), quant 9 `--qt-*` (swarm packet
colour read per frame), screener 22 `--sc-*`, stock 14 `--sk-*`. Light `--green` → `#15803d` in both light blocks.

| Page (1440) | scroll px before → after | light low-contrast before → after | light dark-share before → after |
|---|---|---|---|
| dashboard | 84 → 84 (scrolls by design) | 19 → 0 | → 0 |
| ai-report | 861 → 861 | 1 → 0 | 0.84 → 0 |
| quant | 198 → 198 | 8 → 0 | 0.64 → 0 |
| screener | 0 → 0 | 1 → 0 | 0.46 → 0 |
| stock | 0 → 0 | 1 → 0 | → 0 |
| oi-panel / universe / strategy | 110 / 0 / 190 unchanged | 19 / 21 / 22 → 0 | 0 |

Green words: on white 3.30 → 5.02, green tint 2.96 → 4.50, panel2 2.99 → 4.56. Dark: pixel-compared outside the rail and
top bar — screener, stock, oi-panel identical; other differences are clocks, blinking dots and quant's moving swarm.
Knock-on fixed: gamma-blast `button.on` / `.sc.h` dark text on the darker green (3.8:1) → white in light (5.0:1).

## 6. Hand-over pages (WORKLOCK queue)

* `/reels.html` — type / fact / sym / day / lang (gu, en, both) from `/api/reels/types`, script from `/api/reels/script`;
  scenes as a timeline, tap → its `dataRef`; `omitted[]` and the `short` warning; Copy script; disclaimer always visible;
  controls mirrored in the URL. A language that fails inside `lang=both` is said, not blank.
* `/results-watch.html` — `/api/results-watch` watch list, lifts 2.91× / 11.49× from the file's `measured` block labelled
  "CONTEXT, NOT A SIGNAL"; preopen digest (`textGu`, verbatim); EOD table with six distinct state chips + https evidence
  links; reaction book; day picker. NO_FILE reads "No file recorded for this day", an empty file "File exists, 0 rows".
* Both: 404 / non-JSON → "Backend not mounted yet (restart pending) — <endpoint> returned 404." + Retry. Rail: Reel
  Scripts (Research), Results Watch (Stock). The top-bar REELS tab now links to `/reels.html`.
* Checked against the live APIs (mounted 22:17) and with offline-generated 2026-10-09 files: 45/45 checks.
* Auto Chart Pack (queue row 3) → done in §3 (drawer + chart-any). High-Low zones (row 4) has no API → skipped.

## 7. Verification

* Click paths (headless Edge, live bot, `scratchpad/drawer-test*.js`): 16/16 — search → drawer without navigation;
  iv-oi-ema `?symbol=SBIN&tf=5&at=` → candle 12:45–12:50 exact; stock-hl cell → GMRAIRPORT 95 CE 1m at 15:04 exact;
  move-watch graph cell → drawer (detail stays closed); writing-board / alerts links → drawer; Esc closes and clears
  `?symbol` / `#chart`; hash → NIFTY 15m 13:00 exact; D tab → 14 daily bars; phone: rows are cards (chevron 44×44, no
  horizontal overflow), drawer is a full sheet (0, 390 of 390). chart-any `?layers=pivots,trendlines,fib,cpr&at=` → 8 lines,
  19 price lines, 9 markers, as of the link time; chart-any `?tf=D` → 14 bars with the 15:15 warning.
* **Finding for S1 (Unknown cause):** `/api/writing-flow/board` lists 11 rows and the alerts feed has alerts stamped
  **Saturday 2026-10-10** (e.g. NIFTY 15m 11:30), while `/api/chart/candles` ends 2026-10-09 15:30 — the drawer shows
  "Nearest earlier candle" for them. Either a recorder ran on a closed day or the day stamp is off.
* No crosses exist today (Saturday), so the cross-cell path was exercised through the page's own `?at=` deep link.
* Screenshots `reports/ui/2026-10-10/*-s47-{before,after}.png`, `*-s1b-*`, `*-ho-after.png`, `drawer-*-s47.png`,
  `chart-any-D-1440-s47.png`. Scroll at 1440: no page that fitted scrolls now (stock-hl 48 → 0 after moving its tools).
  At 390 the pages that already scrolled scroll a little more (the toolbar row, card margins): iv-oi-ema 10 → 62,
  alerts 36 → 86, chart-any 92 → 149; horizontal 0 everywhere. Console: only the pre-existing first-tab favicon 404.
* Tests: new `test/ui-chart-table.test.js` 41 (source ratchet for this step), ui-shell 89, ui-tokens 13, ui-links 70, ema-scanner 79 (no public/js file of this step mentions "ema-scanner",
  so SITES needed no change), iv-oi-ema 199, writing-flow 82, alerts-engine 109, stock-hl 77, move-watch 67; full `npm test`
  in the report.

## 8. Files

New: `public/js/ui-chart.js`, `public/js/ui-table.js`, `public/js/autochart-layers.js`, `public/reels.html`,
`public/results-watch.html`, this doc. Changed: `public/js/ui-kit.js` (openChart/table/chartLink, search → drawer, hash,
REELS), `public/css/app.css` (uic-*, uit-*), `public/css/tokens.css` (light green), `public/js/iv-oi-ema-view.js`,
`public/js/rail.js` (2 entries), `public/{stock-hl, move-watch, writing-board, alerts, chart-any, dashboard, ai-report,
quant, screener, stock, gamma-blast}.html` (iv-oi-ema.html itself unchanged), `WORKLOCK.md` (queue Status column only).
Backups: `backups/ui-step4-7_2026-10-10/` (mirror paths).

## 9. Next

1. A longer daily history for `D` needs a backend route (S1). 2. Step 5 alerts redesign. 3. Wire more click paths
(option-chains, news-diagram, big-multiplier) to `UIKit.openChart`. 4. Apply `UIKit.table` to the remaining big tables.
