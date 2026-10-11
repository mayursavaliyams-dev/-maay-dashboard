# 219 — System Map (`/system-map.html`)

Date: 2026-10-10. Status: built, verified against the live bot (read-only GETs). Not committed.

## 1. What it is

One page that draws the whole bot, left to right, and shows a live status light on each box:

```
SOURCES → COLLECTORS → SIGNALS & CHECKS → PAPER ENGINES → PAGES
```

- **Files:** `public/system-map.html` (shell and CSS), `public/js/system-map.js` (data table, layout, polling).
- **Rail:** one line added to `public/js/rail.js`, in the `live` group:
  `{ h: '/system-map.html', i: '🗺', t: 'System Map', k: 'live', s: 'Pages · engines · data' }`
  (backup of the file before the edit: `backups/system-map_2026-10-10/rail.js`).
- **Clicks:** a page box opens that page. An engine or collector box opens its page, or its doc through
  `/help.html?doc=<file>` when it has no page. A verdict chip opens its doc.
- **Hover:** shows an English description, the repo files behind the box, what feeds it and what it feeds,
  the status text and the details behind it, and which endpoint was read and how long ago. Hovering also
  traces the box's lines and dims everything else.
- **Screen:** all labels are English; the one Gujarati line is the subtitle at the top.

## 2. What is drawn

### Sources (7)
| Box | Files | Live status from |
|---|---|---|
| Dhan REST + WebSocket | dhan-connector.js, dhan-client.js, dhan-ws-feed.js, dhan-rate.js | `/api/data-health` (status, priceLive, chainOk) + `/api/data-panel` (Dhan WS feed coverage) |
| Dhan scrip master | dhan-contracts.js | `/api/stock-options/status` → `chain.mapped`, `chain.mapError` |
| NSE archives / bhavcopy | bt-bhav-fetch.js, bt-bhav-history.js, blast-ladder.js | **n/a** (offline files, no endpoint) |
| NSE board meetings & filings | nse-sources.js, nse-filings-rss.js, nse-announcements.js, bse-announcements.js | `/api/sources/status` (filings last ok, ban list date) |
| News feeds (RSS · media · SEBI) | news-engine.js, origin-feeds.js, fast-news.js | `/api/news/status` (lastRefresh vs refreshSec, lastError) |
| AmiBroker export folder | ami-feed.js, amibroker-bridge.js, ami-signals.js | `/api/ami-feed/status` (age of signals.json) |
| Yahoo + FRED world context | global-market.js, world-data.js | `/api/orb-scanner/global` (age of `at`), polled slowly |

### Collectors (8)
| Box | Files | Live status from |
|---|---|---|
| Index option chains | dhan-chain.js, dhan-connector.js | `/api/ops/health` → `dataFeed` + `/api/data-health` → `chainOk` |
| Stock chain sweep (~42 min) | stock-options.js, stock-chain.js | `/api/stock-options/status` (lastSweepDoneAt, lastError) |
| Blast Watch recorder (1-min) | blast-watch.js, blast-ladder.js | `/api/blast-watch` → `status.lastAt`, `lastError` |
| Option warehouse | option-warehouse.js, warehouse-capture.js, warehouse-derive.js, warehouse-api.js | `/api/heartbeat` → component `warehouse-capture` |
| Option candles + archive | opt-candles-archive.js | **n/a** (no endpoint) |
| IV snapshot 15:15 → iv-history | iv-snapshot.js, iv-percentile.js | **n/a** (no endpoint) |
| News panel (24×7) | news-panel.js, news-details.js | `/api/news-panel/sources` (share of sources in state OK) |
| Writing-flow snapshots | writing-flow.js, writing-flow.mount.js | `/api/writing-flow/status` → `stats` |

### Signals & checks (10). None of these places a trade.
| Box | Files | Live status from |
|---|---|---|
| EMA 9/21 scanner v0.5 | ema-scanner/index.js, signals.js, ivoi.js | `/api/ema-scanner?limit=1` (warmup, stale, lastError; `limit=1` keeps it about 7 KB, the full board is 1.3 MB) |
| IV · OI · EMA score + gates | iv-oi-ema.js, iv-oi-ema.mount.js | `/api/iv-oi-ema/status` |
| Alerts engine | alerts-engine.js, alerts-engine.mount.js, alerts-prob.js, config/alerts.json | `/api/alerts-engine/status` (last tick, errors) + `/api/alerts-engine/settings` (rules on/total, read slowly) |
| Writing flow (CE / PE) | writing-flow.js | `/api/writing-flow/status` |
| OI–price mismatch | oi-mismatch.js | `/api/alerts-engine/status` → `mismatch` |
| Move Watch | move-watch.js | `/api/move-watch?limit=1` (meta, boardMeetingsOk) |
| Reversal engine (info only) | reversal-engine.js | `/api/iv-oi-ema/status` → `reversal` |
| Stock High-Low | stock-hl.js, stock-hl.mount.js | `/api/stock-hl/days` (latest recorded day) |
| Risk guard + kill switch | risk-guard.js, kill-switch.js, risk-config.js | `/api/risk/status` (killSwitch.tripped, RISK_ENABLED) |
| Risk module (read-only, own) | risk-module.js | **n/a**: it is not mounted on the server (`node risk-module.js --own` prints it) |

### Paper engines (10). Two groups, labelled with the owner's decision.
- **ON (paper):** Strangle / condor seller (`/api/strangle/status`), Signal-paper (`/api/signal-paper/status`),
  Gamma-blast v1 (`/api/gamma-blast/status`), AI agents (`/api/agents`).
- **OFF by owner since 2026-10-09:** Bounce (`/api/bounce/status`), Buy-Low (`/api/buylow/status`),
  Trend-ride (`/api/trend-ride/status`), NIFTY / SENSEX directional (`/api/engine/status` +
  `/api/nifty/engine/status`, `autoEnabled`), NIFTY / SENSEX afternoon (`/api/afternoon/status` and `?inst=NIFTY`),
  Gamma-blast v2 (**n/a**: its endpoint `/api/gamma-blast/v2` takes about 6 s and computes scores, so it is not
  polled. The box says "OFF per config-overrides.json").
- The ON/OFF grouping is a static label taken from `data/config-overrides.json` on 2026-10-10. The light is live:
  if an engine in the OFF group reports `enabled: true`, its box turns green.

### Pages
The pages column is **not** a copy of the list. It is read from the rail that `/js/rail.js` has just
rendered (`#agrailNav`), group by group, with the **Old** group left out. A page added to the rail shows up
on the map with no edit here. (2026-10-10: 56 pages in 8 groups, including `news-diagram.html`, which another
session added to the rail.) Page boxes have no status light: they display data from the boxes on the left.

### Lines
`EDGES` in system-map.js lists every data flow as `[from, to]`. Every box with a `page`/`pages` also gets a
line to that page. Links inside one column (for example, the scanner feeding IV·OI·EMA) are given in the hover
as "also:" rather than drawn.

### Measured verdicts (static text, each opens its doc)
| Family | Shown | Doc |
|---|---|---|
| Phase 4 real premiums | no family passes → `enabled_families = []`, Phase 5 paper on hold | docs/218 |
| Index option SELLING | passes the deflated-Sharpe gate (99.93%), 1,329 expiries; the only measured edge (paper) | docs/182 |
| 2X candidate | PF 0.55, n 34,585 (docs/214 had said "not enough data") | docs/218 |
| 5X candidate | PF 0.37, n 6,605 | docs/218 |
| OI mismatch T1-T9 | PF 0.35-0.81; the daily study also fails | docs/218, docs/209 |
| Writers covering | PF 0.44, the same as the random baseline (luck) | docs/218 |
| EMA 9/21 scanner | PF 0.74, n 906 FAIL; with IV + OI, 0 signals (expected move < breakeven) | docs/209, docs/218 |
| Reversal | PF 0.576 < 1.3 | docs/211 |
| 25X lottery | PF 0.08, n 1,645 (measure only) | docs/218 |
| Opening drive (B3) | closest route, +1.67%/trade after 4% cost (modelled), FAIL; forward test running | docs/196, docs/201 |

Note: the brief gave "opening drive B ~1.12". No 1.12 figure for B3 exists in docs/196 or docs/201 (the only 1.12
in docs/209 is a ×1.06-1.12 move-size ratio for writing bias), so the doc-verified numbers are shown instead.

## 3. How the lights work

| Colour | Meaning |
|---|---|
| green | running / fresh (outside market hours, an idle collector with no error is green, and its text says "idle — market closed") |
| amber | stale or partial (data older than its own expected cadence, a 4xx, or a timeout) |
| grey | OFF (the engine reports `enabled: false` / `autoEnabled: false`) |
| red | error (the endpoint reports lastError / corrupt ledger / tripped kill switch, or the fetch failed with 5xx or a network error) |
| hollow ring | no status endpoint: "status: n/a", never an invented light |

- **Cadence:** every 30 s from 09:15 to 15:30 IST on weekdays, every 2 min otherwise. A `market` string from
  `/api/ops/health` that contains CLOSED or HOLIDAY overrides the clock. Endpoints marked `slow`
  (`/api/orb-scanner/global`, `/api/alerts-engine/settings`, `/api/stock-hl/days`) are read at most every 5 min.
  Polling pauses while the tab is hidden and runs at once when it comes back.
- **Load on the bot:** at most 6 requests in flight, 12 s timeout each, GET only, all small cached reads
  (about 0.2-9 KB each). The heavy endpoints (`/api/ema-scanner/board` 1.6 MB, `/api/iv-oi-ema/table` 2 MB,
  `/api/iv-oi-ema/reversal/stats` 0.7 MB, `/api/gamma-blast/v2` 6 s) are deliberately not used.
- **No flicker:** a status update only changes a class (`s-ok`, `s-stale`, …) and the status text. Fills fade
  through CSS transitions. The SVG is rebuilt only when the region changes size.
- **Header line:** bot uptime (`/healthz`), overall and market (`/api/ops/health`), counts of ok / stale / error /
  off / n/a, the cadence in force, and "updated hh:mm:ss IST".

## 4. How to add a box

1. Make sure the module exists (`ls`/grep). Never draw a box for something that is not in the repo.
2. Add one object to `NODES` in `public/js/system-map.js`:
   ```js
   { id: 'mything', col: 'sig',               // src | col | sig | eng (eng also needs grp: 'on' | 'off')
     t: 'My thing', f: ['my-thing.js'],       // label + the files behind it
     page: '/my-thing.html',                  // or doc: 'NNN-MY-THING.md'
     d: 'One English sentence for the hover.',
     probe: ['/api/my-thing/status'],         // [] → "status: n/a"
     st: function (J) { var j = J('/api/my-thing/status');
       return j.lastError ? R('err', 'error', j.lastError) : R('ok', 'fine'); } }
   ```
3. If it uses a new endpoint, first check that the route exists (`grep "get('/api/my-thing/status'"`), that it is
   a cheap read with no broker call, and add it to `EP` (with `slow: true` if it is large or computed).
4. Add its data flows to `EDGES` (`['dhan', 'mything']`, `['mything', '/some-page.html']`).
5. A new **page** needs no edit here: add it to `public/js/rail.js` and the map picks it up.
6. Check: `node test/ui-shell.test.js`, then open the page at 1440×900 and 2560×1330 and attempt to scroll
   (it must not move).

## 5. Layout rules (test/ui-shell.test.js)

`/css/tokens.css` is linked and no core token is redefined. `rail.js` and `links.js` load before the page script,
and `fit.js` is loaded. There is exactly one `data-fit` region (the diagram plus the verdict strip). The page sets
`AG-ROOT-SCALE` root font steps at 1900 and 2400 px and has no fixed max-width cap. The SVG is laid out in real
pixels for its container (viewBox = container size). The arrangement of page chips is searched for the tallest
legible chips, and the base type size steps down only until everything fits. So the page never scrolls; it
re-flows instead.

## 6. Verification (2026-10-10, live bot, market closed: weekend)

- Headless Edge, `http://127.0.0.1:3000/system-map.html`: at both 1440×900 and 2560×1330, attempting to scroll
  gives page scrollY 0, scrollX 0 and region scrollTop 0. There are no console errors (after a `data:` favicon was
  added) and no non-GET requests. 56 page chips and 77 lines are drawn. The smallest SVG text is 9.4 px at 1440
  and 14.4 px at 2560.
- A click on the "Stock High Low" page chip landed on `/stock-hl.html`. A click on the "EMA 9/21 scanner" engine
  box landed on `/ema-scanner.html`.
- Lights at the time: 24 ok, 1 stale (AmiBroker, last write 5 days ago), 0 error, 5 off (bounce, buy-low,
  trend-ride, directional, afternoon), 5 n/a (bhavcopy, option candles, IV snapshot, risk module, gamma-blast v2).
- Tests: `node test/ui-shell.test.js` 89 passed; `node test/ui-links.test.js` 70 passed;
  `node test/ui-tokens.test.js` 13 passed.
