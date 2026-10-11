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
