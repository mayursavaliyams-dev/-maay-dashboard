# 220 — Live News Diagram (owner's spec 7A)

Date: 2026-10-10 · Status: built, tested, NOT committed · Paper / research only — no order code.

## 1. What it is

`/news-diagram.html` draws the F&O news window as five live diagrams that update in place:

| | Diagram | What it shows |
|---|---|---|
| D1 | Sankey | news sources → stocks (top N by score) → side CALL / PUT / WAIT; band width = items; new links animate; NEW badge for 30 min |
| D2 | Timeline | every item per stock over the window (zoom: window / 6 h / 2 h); dot colour = source type; dashed amber line = NSE filing → the first newspaper story about the same stock, with the lead in minutes |
| D3 | Graph | one node per stock: size = item count, colour = side, darker = higher score, dashed ring = new (30 min), a line joins two stocks named by the same item; a changed node pulses once; nodes keep their place across updates |
| D4 | Bars | stocks ranked by score; ↑ / ↓ rank change since the last change; "6→8" score change; re-sort animates |
| D5 | Feed health | per source: collector state and cadence, last fetch, last builder run (OK / EMPTY / BLOCKED / ERROR, new items), next run countdown, back-off |
| — | Changes | side flips: time, stock, old → new, score, reason with the source link |

Header: `Last update hh:mm:ss IST · next in mm:ss · data age`; in market hours (trading day 09:15–15:30) an age over 15 min turns orange **STALE**, over 30 min red. Live / Pause: Pause keeps the builder collecting and shows "n new"; Live applies everything queued with one fetch. Day picker lists LIVE / FINAL days. Clicking any stock opens a drawer (items, score history, stock page link); the drawer, the zoom and the filters survive every update.

**Label, measured and binding: "Context, not a signal."** News led the move in only 3 of 187 big moves (docs/160, 161, 179); the board-meeting calendar does lead (2.5×, that day only). The score is news-speed's fixed rule, not a backtest. Alerts from it are marked DESCRIPTIVE.

## 2. Files

| File | Role |
|---|---|
| `news-diagram.js` | the builder: incremental merge, re-score, schedule, roll-over, freeze, HTML copy, push |
| `news-diagram.mount.js` | HTTP + SSE surface, 20 s tick |
| (in `news-diagram.mount.js`) | optional WebSocket form of the same channel (2026-10-10, §3.3); `attachWs(server)` |
| `config/news-diagram.json` | every number: slots, roll / final times, BLOCKED regex, back-off, HTML cadence, NEW / STALE minutes, poll seconds, caps |
| `public/news-diagram.html` | the page (inline SVG, no external library) |
| `public/js/news-diagram-logic.js` | the page's state rules (store, push/poll, Pause, stale level, Sankey layout, lead lines) — testable in node |
| `news-speed.js` (edited) | the panel-row rule extracted into ONE exported `panelItem()`; `itemKeys`, `scoreOf`, `reportHtml` exported. The 05:40 report is unchanged (its two suites pass) |
| `alerts-engine.js` (edited) | rules 27–29 |
| `config/alerts.json` (edited) | rules 27–29 switches and numbers |
| `public/js/rail.js` (edited) | "News Diagram" next to "News Panel" |
| `test/alerts-engine.test.js` (edited) | registry 26 → 29, fixtures for 27–29 |
| `test/news-diagram.test.js` | spec 7A §F |

Data (all under `data/news-report/`, `NEWS_REPORT_DIR` overrides): `<D>-live.json`, `<D>-final.json`, `<D>-runs.jsonl`, `<D>.html` (+ `<D>-0540.html`, the 05:40 copy kept once), `diagram-state.json`, `diagram-events-<calendar day>.jsonl`.

## 3. Deviations from spec 7A (stated)

1. **No second set of NSE / newspaper requests.** The News Panel collectors (`news-panel.js`) already read every feed in the spec on their own clocks (NSE announcements RSS 60 s, results 2 min, insider / corporate actions 5 min, deals 10 min, SEBI 5 min, RBI 10 min, 12 newspapers 2 min) and append each new item once to `data/news-panel/<day>.jsonl`. The builder reads only the new bytes of that file (persisted byte offset) and keeps each row pending until its source group is due. So the rate rules (≤ 1 request per feed per run, retry ≤ 2, newspapers ≤ 1 page) are met trivially: the builder makes **zero** external requests; its only call is the in-process `GET /api/news-panel/sources` once per run for the collectors' health. "Back off to 15 min" therefore slows the builder's reading of that source, not the collector's requests (news-panel keeps its own minimum gaps) — a collector-side back-off is a follow-up if wanted.
2. **The live state is `<D>-live.json`, not `<D>.json`.** news-speed treats the existence of `<D>.json` as "05:40 report built" (`due()`), and uses the previous report's window end; writing it early (e.g. Saturday for Monday) would silently skip the 05:40 build. The 05:40 `<D>.json` is never touched. `<D>.html` IS the regenerated cloud copy (§E) — the 05:40 HTML is first copied to `<D>-0540.html`.
3. **Push is SSE, not WebSocket.** server.js has no WebSocket server; alerts-engine and iv-oi-ema already push with Server-Sent Events. Channel name `news-diagram` (`GET /api/news-diagram/stream`), message `{ type, channel, day, changedSymbols[], newItems[], counts, updatedAt, lastRunAt, nextRunAt }`. Fallback poll `GET /api/news-report/:day/diagram?since=<updatedAt>` every 60 s (`pollSec`) while the stream is down.
   **WebSocket form (added 2026-10-10, S1, optional):** the WebSocket section of `news-diagram.mount.js` serves the SAME messages (plus a `hello`) on `ws://<host>/ws/news-diagram` (config `ws.path`, `ws.heartbeatSec` 25, `ws.maxClients` 50 → 503), server → client only, attached to the http server's `upgrade` event for that one path (another path → 404 only when no other upgrade handler exists). It is fail-soft: no server passed / no `ws` block / `ws` package not loadable → not attached, and `GET /api/news-diagram/status` → `push.ws.{attached, path, clients, reason}` says why; SSE + polling are unchanged and remain what the page uses (the page is S2's). Tests: `test/news-diagram.test.js` (WS update/final message = SSE message byte-for-byte, fallback, cap, unsubscribe on close).
   **server.js change needed (coordinator; server.js mounts BEFORE `app.listen`, so the server must be handed over after it):** change `app.listen(PORT, '0.0.0.0', async () => {` to `const _ndHttpServer = app.listen(PORT, '0.0.0.0', async () => {`, and directly after that statement's closing `});` add the one line `try { require('./news-diagram.mount.js').attachWs(_ndHttpServer); } catch (e) { console.error('[news-diagram] ws attach failed:', e.message); }`. (Equivalent alternative for a server created before the mounts: pass it as `mount(app, { fetch, server })`.)
4. **The live diagram reads the News Panel file only.** The 05:40 report additionally reads the 60 s NSE logger, the old `data/news` media files, origin-feeds and fast-news from their own modules; the panel carries the same NSE filings (more completely), the 12 newspapers, global origins and your Telegram rows, so the diagram uses `panelItem(x, null, { all: true })` (global origin naming the stock = 6, your source = 4, as in the report). Scores can therefore differ slightly from the 05:40 table for a stock whose only item came from the old logger.
5. **Not collected** (listed on D5 and in `/api/news-diagram/status`): GIFT Nifty and ADR prices (prices, not news — ADR SEC filings ARE collected), "stocks to watch" lists (collected but deliberately left out: the measured list-story rule), Bloomberg / Reuters / CNBC "sources" / X (paid / login). No collector was added.
6. "Status per source" uses the collector's own state: `FAIL` + an error matching `blockedRegex` (401 / 403 / 429 / blocked / captcha …) = BLOCKED, other `FAIL` or `LATE` = ERROR, else OK (new rows) / EMPTY. Health unavailable → status from the file only, `collector: null` (null, never 0).

## 4. The window, roll-over, freeze

Window D = [previous trading day 15:30 IST, D 15:30 IST). An item's time is its publish time when believable (≤ seen + 60 s), else our seen time (news-speed's rule). At 15:30 the next trading day's window opens (Saturday's and a holiday's items belong to the next trading day). D keeps taking late items until 21:00, when ONE final run of every group executes and D is frozen to `<D>-final.json` (the live file says FINAL too). An item for a frozen window is counted as `late`, never written into it. If the bot was off at 21:00, the first tick afterwards does the final run and freeze.

## 5. Schedule (config/news-diagram.json)

Builder days: trading days + Saturdays (`config/market-holidays.json`; Sundays and exchange holidays skipped). 05:40 full build = the existing news-speed job, untouched.

| IST | every | groups |
|---|---|---|
| 08:00–09:15 | 5 min | results, nse, media, other |
| 09:15–15:30 | 2 min | results, nse, other (NSE feeds, SEBI/RBI, global, yours) |
| 09:15–15:30 | 10 min | media (newspapers) |
| 15:30–21:00 | 10 min | results, media |
| 21:00 | once | final build, all groups, freeze |

Groups: `results` = NSE results RSS + announcements whose category names a result / board-meeting outcome; `nse` = other NSE feeds; `media` = 12 newspapers; `other` = SEBI, RBI, global, your source. Rows of a group that is not due stay pending (nothing is skipped); the persisted offset is the first unconsumed byte, so a restart re-reads only from there (ids dedupe). **Catch-up after a restart = ONE incremental run of every group at the first tick inside the schedule** — never a rebuild. BLOCKED 3 runs in a row → that source is read every 15 min and a P5 event is written.

## 6. Incremental merge and re-score

Each accepted item (F&O symbol, not a copy / law-firm ad / list story / non-catalyst filing) is appended to its stock's `items[]`; a second copy is refused by item id, headline key or PDF/page link (news-speed's `itemKeys`). Only stocks with new items are re-scored with news-speed's `scoreOf` (the same fixed rule); each re-score appends `history[] = { at, score, sign, side, reason }`. Past items are never removed or edited; the JSON is replaced atomically via `safe-write.js` (temp + rename, `.bak` kept).

## 7. Alerts (alerts-engine.js, config/alerts.json)

| Rule | P | Fires on |
|---|---|---|
| 27 newsDiagramScore | P2 (P1 if the new item is a raw NSE filing no newspaper has carried yet) | a new item re-scores a stock to ≥ `minScore` (8) |
| 28 newsDiagramFlip | P2 | side flip, old → new with the reason and link |
| 29 newsDiagramHealth | P5 critical | a source BLOCKED 3 runs in a row, or a builder error |

Cooldown `cooldownMin` (15) per stock, dedupe by item id (`onceKey`), plus the engine's own 15-min family dedupe. Every message carries "DESCRIPTIVE — news does not predict the move (measured 3 of 187); context, not a signal". No option-system key exists for news, so none was added. The builder writes an event for every re-score; the threshold lives only in config/alerts.json.

## 8. API

| Route | |
|---|---|
| `GET /api/news-diagram/status` | window, schedule, next run per group, catch-up, bytes read, not-collected list |
| `GET /api/news-diagram/days` | LIVE / FINAL days |
| `GET /api/news-diagram/stream` | SSE channel `news-diagram` |
| `GET /api/news-report/:day/diagram?since=` | full, delta (rows changed after `since` + all ranks) or `{ unchanged: true }` |
| `GET /api/news-report/:day/runs?limit=` | the run log |

## 9. server.js mount (ONE guarded block, placed after the stock-hl mount block)

```js
/* >>> news-diagram mount (docs/220-NEWS-DIAGRAM-LIVE.md) — read only, no order code >>> */
try { require('./news-diagram.mount.js').mount(app, { fetch: (p) => _stFetch(p, 20000) }); console.log('[news-diagram] mounted — /news-diagram.html, /api/news-diagram/*, /api/news-report/:day/diagram'); }
catch (e) { console.error('[news-diagram] mount failed:', e.message); }
/* <<< news-diagram mount <<< */
```

It takes effect at the owner's next restart. Nothing else in server.js changes.

## 10. Tests

`test/news-diagram.test.js` (spec 7A §F): incremental merge never duplicates or deletes; safe-write survives a kill mid-write (a stale temp file + a failing rename leave the old file intact and readable); only changed stocks are re-scored and their history appended; push applies in place / polling fallback / Pause-Live at logic level; stale thresholds; roll-over at 15:30 and freeze at 21:00; holidays and Sundays skipped; catch-up after a restart is one incremental run reading only the new bytes. Results: see §12.

## 11. Honest limits

- The diagram is only as fresh as the collectors; D5 shows both clocks.
- The score is a rule, not a measurement of anything predictive. News did not lead 184 of 187 big moves.
- A row that a source re-publishes with a new id but a different headline and link is a new item (the same as the 05:40 report).
- Back-off slows the builder, not the collector (see §3.1).

## 12. Verification (2026-10-10, Saturday)

- `test/news-diagram.test.js`: 68 assertions pass. `test/alerts-engine.test.js` (now 29 rules, fixtures for 27–29) passes; `news-speed`, `news-report-panel`, `news-panel` and `ui-shell` pass; `node --check server.js` OK.
- A separate express server on port 3193 (public/ + this mount only, the real `data/news-panel/` files read only, output to a scratch folder, collector health from the running bot's GET `/api/news-panel/sources`): the catch-up run read 2.6 MB of panel files in about 0.3 s, giving window 2026-10-12 (from Fri 09-10 15:30) with 56 F&O stocks (CALL 2, PUT 0, WAIT 54) and 97 items, plus 21 sources in D5. Headless Edge at 1440×900 and 2560×1330: the page scrolls 0 px either way. D1 had 54 / 72 bands, D2 98 dots and 8 filing → newspaper lead lines, D3 56 nodes, D4 56 bars; the drawer opens over the rail. Server stopped by PID afterwards.
- Two layout defects were found by looking at the screenshots and fixed: (1) a fixed full-height drawer placed AFTER the `data-fit` region made fit.js count its height, which left the grid at its 320 px floor, so the overlays now sit before the region; (2) the rail's status banner adds body padding after fit.js has measured, and a padding change does not trigger the ResizeObserver, so the page scrolled 30 px. The page now asks fit.js to measure again once when it detects overflow.

## 13. Backend coverage check (2026-10-10, S1)

Covered by `test/news-diagram.test.js` (90 assertions): incremental scheduler (slots, holidays, Sundays, catch-up = one run of the new bytes), `<D>-runs.jsonl` line shape and BLOCKED back-off, re-score of changed stocks only, score history (append with reason; capped at `maxHistoryPerRow`; reads back identical after a restart), roll-over at 15:30, 21:00 final run + freeze, late items, safe-write kill-mid-write, SSE + poll + WebSocket. Not covered by a test: the `maxChanges` cap on the Changes feed (a splice, same pattern as the history cap) and the live collector health fetch through `_stFetch` (exercised only in the 2026-10-10 port-3193 run, §12).
