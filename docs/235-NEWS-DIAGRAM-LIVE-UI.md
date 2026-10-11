# 235 — News Diagram live-update UI (T25, owner's spec 7A)

Date: 2026-10-11 · Session: S2 (UI) · Status: REVIEW, not committed · Paper / research only — no order code.
Backend: docs/220-NEWS-DIAGRAM-LIVE.md (S1, `news-diagram.js` + `news-diagram.mount.js`, read only here).
(Doc 231 was taken, so this is 235, the next free number in 230–239.)

## 1. What was built

`/news-diagram.html` keeps its five diagrams, the slowly turning D3 bubble graph (the "orbit"), the counter-rotated
labels and the Rumour Radar tab. The page now updates live in five ways:

| # | Feature | How |
|---|---|---|
| 1 | In-place updates | Every SVG mark is a persistent element joined by a stable key: D3 bubbles and D1 stock nodes by **stock symbol**, D2 dots by **symbol + item id**, D1 bands by source→stock pair, D3 edges by stock pair, D2 lanes by symbol, D4 bars by symbol. An update runs enter / update / exit: new keys fade in, changed keys only get new attributes, removed keys fade out. Bubbles glide to their new place (a short ease in rAF). No full re-render, no flicker, and the orbit keeps turning through every update. |
| 2 | NEW badge | A stock or item is NEW when it appeared after the viewer's **last look**. The badge fades `newBadgeMin` (30, from the backend) minutes after this page first showed it. Last look is stored in `localStorage['ag-nd-lastseen']` (every access in try/catch; a blocked store just means "first visit"). Saved on page hide, when the tab is hidden, and every 60 s while visible; while Paused with updates waiting it saves the time of the data on screen, not "now". Shown as: dashed ring + "NEW" over the bubble, NEW tag in D1 and D4, a blue-ringed dot in D2, a NEW tag on drawer items. |
| 3 | Changes feed | The Changes pane has two views. **Updates** (default): one row per stock that changed in each applied update — ADDED, SCORE (old → new, with a side change and items added), ITEMS (more items, same score), REMOVED — with the time of the update, newest first, capped at 50, for this page only (not stored). **Side flips**: the builder's own flip log (unchanged). |
| 4 | Live / Pause | Pause freezes the picture. Updates keep arriving (SSE push, or polling) and are counted, not applied: the header shows "N pending · k new items". Each distinct update counts once even if both a push and a poll saw it (key = its `updatedAt`). Live applies everything with one `?since=` fetch. |
| 5 | Freshness banner | A banner line under the header always says how fresh the data is (section 3). The window badge next to the day says LIVE only when the banner says LIVE; an open window shown at night says OPEN. |

## 2. Push, poll, back-off (as docs/220 §3.3)

- Push first: `EventSource('/api/news-diagram/stream')`. A push with changes triggers `GET /api/news-report/:day/diagram?since=<updatedAt>` (delta), which is merged into the store in place.
- Stream down → poll the same URL every `pollSec` (60 s, from the backend's `ui` block).
- Safety read: even with the stream up, one `?since=` read if nothing was fetched for 5 × the poll period, so the market flags and the data age can never go stale silently.
- Hidden tab: nothing is painted (the existing rule); after 60 s hidden the stream is closed and polling backs off to 5 × `pollSec` (5 min). Visible again → reconnect and one catch-up fetch.
- The optional WebSocket form (`/ws/news-diagram`) is not used by this page; SSE + polling are the documented working path.

## 3. Banner states

All thresholds come from the backend (`view().ui.staleOrangeMin` 15 / `staleRedMin` 30, `market.tradingDay`, `status`, `frozenAt`, and `finalAt` / `rollAt` / the first schedule slot from `/api/news-diagram/status`). Data age = now − `lastRunAt`. The page re-derives "market open" every second (trading day as read today, 09:15 ≤ IST < `rollAt`), so an open page does not keep saying "before the open" after 09:15.

| State | When | Colour | Text (short) |
|---|---|---|---|
| LIVE | market hours, age ≤ 15 min | green | LIVE — last update hh:mm IST (n min ago) |
| STALE | market hours, age > 15 min, or server not reachable | amber | STALE — data n min old (over 15 min in market hours) |
| STALE_RED | market hours, age > 30 min | red | STALE — data n min old (over 30 min …) |
| PAUSED | market hours, fresh, but Paused | amber | PAUSED — showing the data as of hh:mm · N updates pending |
| FROZEN | IST ≥ 21:00 | grey | Frozen for the day — the builder stopped at 21:00 and resumes at 08:00 … (not STALE) |
| PREOPEN | trading day, before 09:15 | grey | Before the market opens — showing YESTERDAY'S state (or "pre-open build" if today's) · not live until 09:15 |
| CLOSED | weekend / holiday | grey | Market closed today — showing the last saved state, not live |
| EVENING | trading day 15:30–21:00 | grey | After the close — late items until 21:00, updates every 10 min |
| FINAL | the selected window is FINAL | grey | FINAL — frozen at hh:mm; never changes again |
| UNKNOWN | no builder run yet | amber | No builder run yet — nothing here is live |
| FIXTURE | `?fixture=1` | amber | FIXTURE — sample data, not the live builder |

Rule: LIVE appears only in market hours with fresh data, not Paused and the server reachable. The test checks every half hour of a day.

## 4. Live API vs fixture

**Live API is used.** Every field the five features need already exists on the backend (docs/220 §8: `rows[].symbol`, `items[].id/seen`, `createdAt`, `updatedAt`, `lastRunAt`, `frozenAt`, `status`, `market`, `ui`, the SSE stream and `?since=` deltas; `finalAt` / `rollAt` / `schedule` from `/status`). **No MAILBOX API request was needed.**

The fixture `public/js/fixtures/news-diagram-live.json` is used **only** with `/news-diagram.html?fixture=1` (never as a silent fallback). It holds three frames 15 s apart (full answer; delta with a score move WAIT→CALL, a new stock and an extra item; full answer without one stock, to show REMOVED). Time fields are seconds from page load (`NDLogic.rebaseFixture`). In fixture mode the header shows a FIXTURE badge, the banner says FIXTURE, the day picker says FIXTURE, and the live stream / buzz feeds are not read. One fixture headline contains `<img onerror>` on purpose, to prove escaping in the browser.

## 5. Files

| File | Change |
|---|---|
| `public/news-diagram.html` | keyed joins for D1 / D2 / D3 (+ D4 NEW), bubble glide, NEW tracker, Updates / Side flips feed, Pause queue, banner, hidden-tab back-off, fixture mode, tooltip through `safeTipHtml`, phone layout (one column under 760 px) |
| `public/js/news-diagram-logic.js` | added `keyedJoin`, `createNewTracker`, `readLastSeen` / `writeLastSeen` / `lastSeenToSave`, `diffEntries` + store `feed`, `queuePoll` + store `pending`, `safeTipHtml`, `pollEveryMs`, `liveState`, `rebaseFixture`; `createTransport` gains `onHidden` and an optional period. Old API unchanged (S1's test/news-diagram.test.js passes, 89). |
| `public/js/fixtures/news-diagram-live.json` | the fixture (new) |
| `test/ui-news-diagram.test.js` | new, 61 assertions (in `npm test` via test/run.js) |
| `docs/235-NEWS-DIAGRAM-LIVE-UI.md` | this file |

Backups: `backups/t25-newsdiagram_2026-10-11/`.

## 6. Safety of text

News text (titles, why, reasons, sources, buzz snippets) never reaches `innerHTML` unescaped: HTML strings use `esc()`, SVG labels use `textContent`, and every tooltip goes through `NDLogic.safeTipHtml` (escape everything, then allow only `<b> <i> <br>`). Before this change the tooltip injected raw headlines (a D2 dot's title went straight into `innerHTML`); that hole is closed. The test fails if any news field reaches `innerHTML` without `esc(` (checked with a deliberate mutant).

## 7. Tests and checks (2026-10-11)

- `test/ui-news-diagram.test.js` 61 passed — join by symbol and item id; NEW logic (after last look, fades, first visit, throwing storage, Paused save rule); feed (added / score / items / removed, cap 50, newest first, cleared on a new day); pause queue (dedupe by updatedAt across push and poll, Live clears); every banner state, and LIVE never outside market hours; back-off; fixture opt-in + badge; escaping.
- `ui-qa` 148, `ui-shell` 89, `ui-chart-table` 41, `ui-links` 70, `ui-tokens` 13, S1's `news-diagram` 89 — all pass. `perf-budget` 47 (silent catches stay at the 322 baseline).
- Headless Edge (puppeteer-core, same launch as test/ui-smoke-headless.js), 22/22: live page at 1366 × 768 and 390 × 844 — no console errors, orbit angle advancing, page scroll 0 px (attempted), banner CLOSED on this Sunday with an OPEN window badge; fixture page — the INFY bubble and bar are the **same DOM elements** after an update, join stats 1 enter / 0 exit, then 0 enter / 1 exit for the removal, Pause shows "1 pending" and applies nothing, Live applies it, the `<img onerror>` headline shows as text and never runs. Results `reports/ui/2026-10-11/t25-news-diagram-headless.json`; screenshots `t25-news-diagram-live-1366.png`, `t25-news-diagram-live-390.png`, `t25-news-diagram-fixture-1366.png`.

## 8. Limits

- The keyed join is written in plain JavaScript (D3-style enter / update / exit), not with the D3 library: the page loads no external library (docs/220 §2) and the repo has no local d3.
- "Removed" can only come from a full answer (a reload, a new day, or the fixture): the builder never deletes a stock from a window.
- The Updates feed lives in the page only; it starts empty on every load. The builder's flip log is the persistent record.
- The bubble glide and fades are skipped for prefers-reduced-motion and for a hidden tab (positions snap).
- Not tested live in market hours (written and verified on a Sunday); the market-hour states are covered by the logic test and the fixture.
- The score is news-speed's fixed rule, not a measurement: "Context, not a signal" stays on the page (news led only 3 of 187 big moves).
