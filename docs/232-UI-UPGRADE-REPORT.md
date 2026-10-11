# 232 — UI upgrade report: Home, Alert Center, help + glossary, performance, QA gates (UI Steps 3, 5, 8, 9, 10)

Date: 2026-10-10 night → 2026-10-11 morning · Session: S2 (UI) · Status: live on the static pages, **NOT committed** (owner commits).
Self-contained: this file can be pasted into another assistant without the repo. Continues docs/230 (tokens, shell, badges) and
docs/231 (chart drawer, table helper). Also folds in the S1 hand-over of 2026-10-10 23:35 (daily history + market-closed flag).

---

## 1. What changed, in one paragraph

`/home.html` is now the real overview: nine live cards (market, top 5 signals, 2X/5X hits, top news, open buzz, feed health,
paper P&L today, risk limits used, next events) built only from endpoints that already exist, each linking to its full page,
with a 5-step skippable first-run tour. `/alerts.html` became an Alert Center: P1–P5 chips, `[STOCK]/[INDEX]`, type, symbol,
time-range and unread filters, per-type mute through the existing settings API, a sound test, an Outcome column (max X reached,
−30 % SL hit) and the shared toast. A single glossary (`/js/ui-help.js`, 97 entries) drives a "?" on every column of the five
main tables and on the home cards, and a new `/glossary.html` (rail: Learn → Glossary). Tables over 200 rows are virtualised
inside the shared table helper (iv-oi-ema DOM 14,861 → 5,956 nodes; stock-hl contracts 2,210 rows with 70 drawn), pushed
renders are batched to ≤ 4/s, and a hidden tab paints and polls nothing. The drawer's D timeframe and `chart-any.html?tf=D`
now read `/api/chart/daily` (1y/2y/5y/12y) and mark possible splits/bonuses as "not adjusted"; the writing board and the
drawer's writing layer say "Market closed — showing <day>". Accessibility (Lighthouse-equivalent, 56 v2 pages × light/dark):
mean 86.1 → 95.4, pages under 90: 72 → 0. Every page loads with no new console error. `npm test` 267/269 (the 2 known backend failures).

## 2. Assumptions (recorded)

| # | Assumption | Why |
|---|---|---|
| C1 | **No new endpoint, no backend edit.** Home and alerts read only routes that exist (listed per card in §3). | WORKLOCK: server.js / modules are S1's. |
| C2 | **Breadth = F&O stocks above / below their own open**, from `/api/stock-hl?view=stocks` (Blast Watch minute snapshots), labelled "not the NSE advance/decline count". | No advance/decline endpoint exists in the bot (searched server.js). Inventing one would break the Dashboard Rule. |
| C3 | **Top signals = CALL/PUT first, else the strongest WAIT rows**, always with `INFO_ONLY` ("every family failed Phase 4", docs/218). WAIT rows are fetched with `?minScore=7,5,3,2` (stop at ≥ 5 rows) instead of the 2 MB full table. | The owner's rule: show WAIT honestly; the full table is 2.0 MB — too heavy to poll from a home card. |
| C4 | **2X / 5X live hits = `/api/iv-oi-ema/boards/multiplier`** (premium k× its lowest close today — a fact). The last recorded stock-hl day's ≥2× low-first count is shown beside it as **HINDSIGHT** context. | The multiplier board is the only "live, closes only" source; stock-hl is hindsight high÷low. |
| C5 | **Paper P&L today = signal-paper trades closed today (IST) + `/api/risk.totalTodayPnl`** (directional engines). Strangle, gamma-blast and AI-agents books are **not summed** and the card says so. | The unified risk module is not mounted; summing books with different ledgers would be a number nobody can reconcile. `recent[]` is capped at 20 — if all 20 are today's, the total shows "—" (could be cut off). |
| C6 | **Mute per type = the engine's own levers through `POST /api/alerts-engine/settings`**: 25X LOTTERY → `muteLottery` (logged, not delivered); every other type → the rule's `on:false` (not evaluated, not logged). A confirm dialog says this before muting. Keys owned by `config/option-system.json` are disabled with the reason. | alerts-engine has no other per-type mute (`grep mute alerts-engine.js`); alerts-engine.js must not be edited. |
| C7 | **Outcome column** joins the log to `/api/alerts-engine/summary?day=` by alert id: `max X · SL hit/no`; "—" with a tooltip when the summary has no outcome for that id (it covers P1/P2 and is final at 15:45). | Existing API; nothing estimated in the browser. |
| C8 | **Unread state** is per browser (`localStorage['ag-alerts-read-<day>']`, try/catch). | Per-viewer convenience, not shared state. |
| C9 | **The "?" is drawn by CSS** (`.uik-help::after{content:"?"}`) with an `aria-label`; header text is unchanged, and the click is stopped in the capture phase. | The table helper keys hidden columns, card roles and the CSV header on the header text; the pages sort on header click. |
| C10 | **Virtual rows live in the table helper**: the page still renders the full table; above 200 data rows the helper keeps every row in a pool and puts ~80 near the viewport between two spacer rows. Filter, sort, CSV and cards read the pool. | Preserves every page's render code and IDs; no page had to change. |
| C11 | **Accessibility floor in the shell** (`a11yFloor` in ui-kit.js): a field with no accessible name gets one from its own title / placeholder / first option / the label text printed beside it; a page with no `<main>` gets `role="main"` on its largest block. | 25 pages had unnamed fields and 20 had no main landmark; the words used are the ones a sighted user already reads. |
| C12 | **Two token changes for AA 4.5:1**: dark `--dim` `#5a6a80` → `#7a8aa1` (3.2–3.6:1 → 5.0–5.6:1) and light `--up-text` `#15803d` → `#166534` (4.49:1 on the green tint → 6.5:1). Ticker WATCH `#6d7a92` → `#9aa7bd`, ticker "—" `#5a6577` → `#8d9ab0`. | These two tokens failed on every page; fixing the token fixes every page at once. This changes dark pixels for tertiary text only — recorded, not hidden. |
| C13 | Daily EMA on the D timeframe (drawer + chart-any) is computed **in the browser** from `/api/chart/daily` closes, SMA-seeded like the chart route's `_emaSeries`. | The daily route returns candles only. |

## 3. Step 3 — Home (`public/home.html`, was a placeholder)

| Card | Data (existing endpoints) | Honesty |
|---|---|---|
| Market | `/api/indices` (NIFTY, BANKNIFTY, SENSEX price + % from prev close, CLOSED/STALE/ERROR badge), `/api/vix` (value, %, regime), breadth from `/api/stock-hl?view=stocks` with a meter | Breadth labelled "F&O stocks vs their own open"; last recorded day badged `DAY yyyy-mm-dd` when not today |
| Today's top 5 signals | `/api/iv-oi-ema/table?side=CALL\|PUT`, then `?minScore=` | `INFO_ONLY` badge (docs/218); "No CALL / PUT passed every gate — the strongest WAIT rows are shown"; STALE badge with age; symbol → chart drawer |
| 2X / 5X live hits | `/api/iv-oi-ema/boards/multiplier` (+ stock-hl day counts) | "Market closed — the board counts the current session only"; stock-hl counts badged HINDSIGHT |
| Top news | `/api/news-diagram/days` → `/api/news-report/:day/diagram`; live via **`/ws/news-diagram`** (update/final frames → one batched reload/s) | LIVE/FINAL badge + "CONTEXT" (184 of 187 big moves not led by news) |
| Open buzz | `/api/buzz/view` | `UNVERIFIED` badge; sources on x of 7 |
| Feed health | `/api/ops/health` | the bot's own verdict; failing checks listed; "market closed — CRITICAL not actionable" when the bot says so |
| Paper P&L today | `/api/signal-paper/status` + `/api/risk` | `PAPER`; what is NOT summed is said; all-time stats chip (n, win %) |
| Risk limits used | `/api/risk` | daily-loss used % + meter, trades vs cap, consecutive losses vs halt, LIMIT BREACHED pill |
| Next events (3 days) | `/api/results-watch`, `/api/catalyst-calendar`, `/api/move-watch` (upcoming results) | each row names its source; unavailable sources are listed ("not refreshed (NOT_CALLED)"); "a meeting says WHEN, not how far or which way" |

Refresh: `UIKit.poll` — 30 s in market hours, 2 min otherwise, nothing while hidden, immediate on return. P1/P2 alerts arrive
as the shared toast through the alerts SSE. A 404 shows "Backend not mounted — <endpoint> returned 404"; an unreachable server
shows "Server unreachable", never an old number. Tour: 5 steps (Market, Signals, Hits, Health/P&L/Risk, the "?" buttons),
Skip / Back / Next / Esc, remembered in `localStorage['ag-tour-home']`; `?tour=1` forces it, `?tour=0` suppresses it; the
"Take the tour" button replays it. Layout: 4 / 3 / 2 / 1 columns (≥1280 / ≥900 / >600 / phone); `data-fit` grid → 0 px page
scroll at 1440 and 390.

## 4. Step 5 — Alert Center (`public/alerts.html`)

All old IDs kept (`fPri fTag fRule fQ fHeld fDay tb kpis snd save rules gen …`); new: `fSym` (+ datalist of symbols in the
feed), `fFrom` / `fTo` (time range IST), `fUnread` + `unreadN`, `markRead`, `muteBtn`, `sndTest`. Columns: Time (● when
unread), Pri (P1–P5 chip, token text colours — the old `#ff8aa0` literal is gone), Tag `[INDEX]/[STOCK]`, Alert, Contract,
Premium, Potential, Prob (n), Side, **Outcome**, Delivered, Chart ("candle ↗" → `UIKit.openChart` at the alert candle;
Ctrl/middle-click → full page). The type filter lists every registered type ("none this day" for silent ones) so any type can
be muted. A row is keyboard-operable (Tab, Enter/Space toggles the message and marks it read). SSE renders batched to ≤ 4/s.
Toasts: the shared `UIKit.toast` (top-right below the bar on a desktop; a full-width top sheet on a phone; P1 = `role=alert`,
30 s; others 12 s; hover/focus pauses; ✕ dismisses; max 5).

## 5. Step 9 — Help

* `public/js/ui-help.js` (loaded on first use by `UIKit.help.*`): 97 entries `{id, group, label, definition, formula}` in 7
  groups (Scanner, High-Low, Writing, Move watch, Alerts, Home, General). A header text shared by pages resolves per page group.
* "?" on every column: iv-oi-ema 38/38, stock-hl 14 + 14 (both views), writing-board 12/12, move-watch 11/11 (English
  definitions on the Gujarati headers), alerts 12/12 (+ the summary table), home cards 9 + India VIX + breadth. Popover: role
  dialog, Esc / ✕ / outside click closes, focus returns, "Glossary →" deep link (`/glossary.html#id`).
* `public/glossary.html`: search box, section chips, `:target` highlight; rail entry Learn → Glossary; rail Home subtitle
  "Overview" (was "Placeholder").
* Empty states that explain why (`UIKit.empty(kind, detail)`): `closed` "Market closed", `short` "IV history short (needs N
  days)", `not_mounted` "Backend not mounted", `unreachable`, `no_rows`, `no_file`, `loading`. Used on home and in the scanner
  (empty table says market closed / filtered N of M / not built yet); the scanner's IV %ile "short" now reads `short 3/20d`.

## 6. Step 8 — Performance (headless Edge, cold cache, 1440 px, live bot)

Tool: `node test/ui-smoke-headless.js perf` → `reports/ui/2026-10-11/perf-{before,after}.json`.
Targets: first contentful paint < 1.5 s; page JS < 300 KB excluding the cached vendor chart library.

| | before (2026-10-10 23:2x) | after (2026-10-11 ~11:00) |
|---|---|---|
| 55/56 v2 pages FCP median / max | 248 / 460 ms | 248 / 468 ms |
| page JS median / max | 97 / 205 KB | 108 / 215 KB |
| pages over a target | 0 | 0 |

| page | FCP ms | JS KB | DOM nodes | rows in DOM |
|---|---|---|---|---|
| home | 236 → 60 | 74 → 147 | 431 → 749 | — |
| alerts | 268 → 136 | 128 → 183 | 6,315 → 1,622 | 277 → 54 |
| iv-oi-ema | 92 → 60 | 151 → 199 | **14,861 → 5,956** | **213 → 80** (virtual) |
| stock-hl | 180 → 388 (live data; < 1.5 s) | 133 → 180 | 6,788 → 2,824 | 213 → 73 (stocks view); contracts view **70 drawn of 2,210** |
| move-watch | 360 → 364 | 134 → 181 | 2,149 → 2,165 | 30 (< 200, not virtual) |
| writing-board | 328 → 276 | 112 → 160 | 746 → 2,099 | 11 → 77 (the board now shows the last session's rows) |
| news-diagram | 80 → 84 | 142 → 153 | 1,783 → 1,781 | — |
| glossary (new) | 56 | 122 | 803 | — |

JS grew ~45–50 KB on the shell pages: ui-kit.js 34 → 44 KB (toast, fmt, poll, batch, a11y floor) and ui-help.js 32 KB +
ui-table.js 25 KB loaded on first use. Other measures: batched renders (iv-oi-ema SSE, alerts SSE, home WS → `UIKit.batch`,
250 ms); `html.uik-hidden *{animation-play-state:paused}` on every shell page; news-diagram paints nothing while hidden and
draws the four diagram panes (Sankey, bubbles, orbit, bars) only when its diagram tab is visible (deferred on the Radar tab);
writing-board polls via `UIKit.poll` (2 min when closed). Reels: no heavy panel — the script is fetched only when a type is
picked; nothing to defer. **Not virtualised:** `opt-watch.html` (2,982 rows, 72,094 DOM nodes) does not use `UIKit.table`.

## 7. Step 10 — QA gates

**Accessibility (Lighthouse-equivalent; axe-core is not installed).** `node test/ui-smoke-headless.js a11y` runs 13 audits per
page × theme with Lighthouse's rule (an audit counts only with zero failures): color-contrast AA (4.5 / 3 large), image-alt,
label, button-name, link-name, html-has-lang, document-title, duplicate-id, aria-roles, tabindex, aria-hidden-focus,
landmark-one-main, focus-visible (Tab through the first 25 focusables, outline/box-shadow must paint).

| | before | after |
|---|---|---|
| page × theme measured | 110 | 112 (+ glossary) |
| mean score | 86.1 | **95.4** |
| min | 79 | **91** |
| below 90 | 72 | **0** |
| at 100 | — | 55 |
| failing audits (count of page × theme) | contrast 110, label 50, main 40 | contrast 57 |

Pages of this round at 100 in both themes: home, alerts, iv-oi-ema, stock-hl, move-watch, writing-board, glossary;
news-diagram light 91 (two status chips at 4.49:1), chart-any dark 91 (footnote 3.11:1). The remaining contrast failures are each
page's own classes (listed per page in `reports/ui/2026-10-11/a11y-final.json`), e.g. capture `.t/.rank` (3.77), agents
`td.prob` (2.5), trade `button.buy` (3.7), dark `b` on several pages (3.88).

**Smoke** (`node test/ui-smoke-headless.js smoke`): 56/56 v2 pages load with the kit and no console error (the only error seen
anywhere is the browser's first-tab `/favicon.ico` 404, pre-existing). Deep links open the exact candle: iv-oi-ema
`?symbol=NIFTY&tf=5&at=` → exact; home `#chart=NIFTY&tf=5&at=` → exact; chart-any `?symbol=&tf=&at=` → exact. Fixture
states: badges `STALE 4m · UNVERIFIED · INFO_ONLY · PAPER · TYPO (unknown kind keeps its words) · — · n=12, PF —, win —`;
`fmt` null → "—" ×3 and PoP 0.9993 → "≥99%"; empty state "Market closed"; toast top 52 px (desktop), full width at 390.

**Snapshots** `reports/ui/2026-10-11/<page>-<1440|390>-<light|dark>-<before|after>.png` for home, alerts, iv-oi-ema,
stock-hl, move-watch, writing-board, news-diagram, help (before + after), glossary and chart-any (after) — 72 files, plus
`before-summary.json` / `after-summary.json`. Scroll at 1440: 0 px on every one, before and after; alerts at 390: 86 → 0 px;
writing-board at 390: 524 → 589 px (more rows + the closed banner; the page already scrolled on a phone). Screening contrast
(< 3:1 against the painted background) in dark: alerts 12 → 1, stock-hl 72 → 1.

**Static ratchet** `test/ui-qa.test.js` — 64 checks: every v2 inline script parses; same kit version on all pages; home
cards / links / endpoints / INFO_ONLY / WAIT wording / poll cadence / WS + SSE / tour; kit `fmt` / `empty` / `toast` /
`poll` / `batch` evaluated in a sandbox (null → "—", PoP cap); Alert Center IDs, Outcome, `[TAG]`, unread try/catch, mute via
settings API with alerts-engine.js untouched; glossary covers every column of the five tables; virtual rows; batched SSE;
news-diagram hidden/radar deferral; `/api/chart/daily` + years chooser + suspects; nonTradingDay banner; a11y floor; AA tokens.

## 8. The S1 hand-over folded in (WORKLOCK queue row "Daily history + market-closed flag" → Done)

* Drawer D (`public/js/ui-chart.js`): `/api/chart/daily?symbol=&years=` (default 2), a 1y / 2y / 5y / 12y chooser shown only on
  D, `&years=` in the hash / full-page link; suspects → amber "split/bonus? not adjusted" markers + "N possible split/bonus
  day(s) — NOT adjusted (stock prices are raw): 2024-10-28 −49.7 %" in the info line; gaps → "N missing session(s) — not
  interpolated"; footer names the sources (e.g. nse-bhavcopy 493, dhan-daily 2). An option contract keeps `/api/autochart`
  (no end-of-day file exists for contracts). Measured: RELIANCE 2y = 495 bars; chart-any 5y = 1,234 bars.
* `chart-any.html?tf=D`: same route, `#dYears` select (+ `?years=`), EMA 9/21/50/200 from the closes, suspects as markers,
  the note in the footnote.
* Writing board: banner "Market closed — showing 2026-10-09 (today is not a trading day …; asked for 2026-10-10)" from
  `nonTradingDay`; the drawer's writing layer and chart-any's writing meta say "Market closed — showing <day>" (from
  `nonTradingDay`, or when the market is closed and the board's day is not today). Home has no card fed by writing-flow.
* `test/ui-chart-table.test.js` allowed-endpoint list gained `chart/daily` (S1's new route).

## 9. Tests

* New: `test/ui-qa.test.js` 64/64. UI suites: ui-shell 85, ui-tokens 13, ui-links 70, ui-chart-table 41 — all green.
* `test/fo-analyst.test.js` failed once on its `[hidden]` guard ratchet (alerts.html now toggles `hidden`); fixed by adding
  `[hidden]{display:none!important}` to alerts.html — the rule the ratchet asks for.
* Full `npm test` (2026-10-11 ~11:40): **267/269 suites pass** (269 includes the new ui-qa). The two failures are the known
  backend ones: estate-boundary (the shared root .env holds DHAN_ACCESS_TOKEN) and perf-budget (85 raw writeFileSync in
  backend code) — both S1's, unchanged by this round.
* Headless (by hand): `node test/ui-smoke-headless.js perf|a11y|smoke|all [page…]` (env `UI_OUT`, `UI_LABEL`, `UI_BASE`).

## 10. Files

New: `public/js/ui-help.js`, `public/glossary.html`, `test/ui-qa.test.js`, `test/ui-smoke-headless.js`, this doc,
`reports/ui-upgrade-2026-10-11.md` (Gujarati), `reports/ui/2026-10-11/*`.
Changed: `public/home.html` (rewritten), `public/alerts.html`, `public/js/ui-kit.js`, `public/js/ui-table.js`,
`public/js/ui-chart.js`, `public/js/iv-oi-ema-view.js`, `public/js/rail.js`, `public/js/ticker.js`, `public/css/app.css`,
`public/css/tokens.css`, `public/{chart-any, writing-board, stock-hl, move-watch, iv-oi-ema, news-diagram, dashboard}.html`,
the `ui-kit.js?v=` query on 56 pages (one version everywhere), `test/ui-chart-table.test.js` (one allowed endpoint),
`WORKLOCK.md` (queue Status column only). Backups: `backups/ui-step3-10_2026-10-11/` (mirror paths; every file before its
first edit). Not touched: server.js, any backend module, tools/ (ui-shots.js and ui-token-drift.js were only run).

## 11. Known gaps

1. `opt-watch.html` renders 2,982 rows (72 k DOM nodes) without `UIKit.table` — not virtualised.
2. 57 page × theme still fail one contrast audit on their own classes (score 91, ≥ 90) — list in `a11y-final.json`.
3. Breadth is F&O-stocks-vs-open, not NSE advance/decline (no endpoint). Paper P&L does not sum strangle / gamma-blast /
   AI-agents books (no unified risk module mounted).
4. The Outcome column is "—" for alerts the day summary does not cover (P3–P5, and anything before 15:45 is "not final").
5. Muting a non-LOTTERY type switches the rule off (no log either) — the engine has no deliver-only mute; a real per-type
   mute needs an alerts-engine change (S1).
6. The a11y numbers are an equivalent of Lighthouse, not Lighthouse; contrast for gradients uses the first stop.

## 12. Recommended next step

Hand S1 one small alerts-engine request — a per-type "deliver: false" mute (log but do not toast / sound / inbox) — so the
Alert Center's Mute stops being an off switch; on the UI side, put `opt-watch.html` on `UIKit.table` (virtual rows) and fix the
listed per-page contrast classes so every page reaches 100.
