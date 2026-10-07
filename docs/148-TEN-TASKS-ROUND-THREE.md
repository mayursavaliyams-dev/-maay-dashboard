# 148 — Ten tasks, round three: BSE, gate tests, honest panels

Built 2026-09-14 (late evening). New: `bse-announcements.js`,
`test/fo-stockdata.test.js` (18), `test/fo-calibration.test.js` (18). Patched:
`alerts.js`, `primary-feeds.js`, `filing-events.js`, `server.js`,
`public/fo-monitor.html`, `public/stock.html`, `test/stock-view-ui.test.js`.
Nothing committed; nothing on disk rewritten; the bot was not restarted.

Grades: **[MEASURED]** counted · **[VERIFIED]** observed in code, data or a live
call · **[UNKNOWN]** not established.

---

## The ten

| # | task | result |
|---|---|---|
| 1 | BSE per-scrip connector | built; live: RELIANCE 4 rows, SUNPHARMA 3, unknown symbol → `NO_SCRIP_CODE` |
| 2 | `fo-stockdata` refusal tests | 18 assertions; `marketConfirmation` proven to have no CONFIRMED branch |
| 3 | `fo-calibration` gate tests | 18 assertions; UNRESOLVABLE never counted as MISS; no rate below 30 |
| 4 | Model state on model-driven lane cards | built; agent 9 (computed) unaffected |
| 5 | Inbox ageing | rows carry `ageMs`/`stale` (48 h); retention never drops an unread row |
| 6 | Header sentence "can see / cannot see / scored" | built, filled from `/sources` and `/calibration` |
| 7 | ProPicks measurable count on the panel | built; reads `/api/propicks/track` |
| 8 | Filing categories observed today | 3 mapped (CAPITAL ×2, REGULATORY ×1), 3 marked not-a-catalyst |
| 9 | SEBI recovery proceedings counted apart | `unattributed.sebiRecovery`; 27 of 30 in one window |
| 10 | docs/137 statuses updated | see below |

### BSE scope, as built

The default is the smallest scope that does anything: only symbols that produced
a candidate this scan, capped at `BSE_PER_SCAN` (8). Scrip codes come from
`market-data/india_stock_master.json`: **[MEASURED]** 2,271 codes loaded, 208 of
the 210 F&O symbols covered. Rows are surfaced on `/api/fo-monitor/sources`
under `lastBse`; **they are not classified into lane events**, because no BSE
category has been observed often enough to map and a guessed class on an
exchange filing is worse than none.

The wider scopes (all 210, a watchlist) remain the operator's decision.

### Inbox retention, corrected [VERIFIED]

`_toInbox` used `list.slice(-keepRows)`, which drops the oldest rows whatever
their read state. It now drops read rows first and keeps every unread row; only if
unread rows alone exceed the cap does it drop the oldest unread, and it logs that.

### One test needed naming, not changing

`test/stock-view-ui.test.js` enumerates every `fetch` in `stock.html` by purpose
and fails on an unnamed one. The new ProPicks read was added to that list with its
purpose. That is the mechanism the test asks for; no assertion was weakened.

---

## docs/137 task status

| task | status |
|---|---|
| 1 stop `npm test` writing the inbox | done (found already redirected) |
| 2 scan clock | correction: a clock existed (hourly); cadence now on the status route |
| 3 primary sources | NSE announcements, SEBI, RBI, NSE deals, openFDA, BSE — all connected |
| 4 first forecast row | **not done** — needs `CLAUDE_AI_ENABLED=false` decision and a model |
| 5 model state on cards | done |
| 6 stockdata/calibration tests | done |
| 7 page in the layout ratchet | **not done** — needs the headless browser run |
| 8 inbox ageing | done |
| 9 ProPicks loop | done (panel states the measurable count) |
| 10 what the monitor is for, on the page | done (header sentence) |

## Still the operator's

Restart; `--repair-invented --write`; the 08:50 task; `CLAUDE_AI_ENABLED=false`;
the estate CRLF fixture; page readers on `hl-resolve`; wider BSE scope; commit.
