# 234 — Next Session Outlook page + safe config Save (UI for docs/227 and docs/206 §9)

Date: 2026-10-11 (Sunday) · Session: S2 (UI) · Status: live on the static pages, **NOT committed** (owner commits).
Self-contained: this file can be pasted into another assistant without the repo. Builds on docs/230 (design system),
docs/231 (shared chart + table helper), docs/227 (outlook backend) and docs/206 §9 (safe-Save API).

No backend file, API, config or server.js line was changed; the bot was not restarted; **no config change was saved on
the live server** (every Save test ran against mocked responses through request interception).

---

## 1. The answer in four sentences

There is a new page, `/outlook.html` (rail: Live → Outlook), that shows the overnight-world "next session outlook" for
NIFTY exactly as the backend publishes it — lean, score, edition, confidence as "p% of n [CI]" or UNMEASURED — and puts
the backend's honest verdict next to it: **no edge** over the sign of the S&P 500 close (e.g. tonight's evening edition:
model 66.2 % vs S&P-sign 69.9 %, n 1,379; the morning edition 70.4 % vs 69.8 %, n 1,420), with the `edgeWhy` text. The
ridge "candidate" sits in a muted dashed CANDIDATE box, sectors are exposure only (UNMEASURED), every missing input shows
its reason, and there is no trade-side word or button anywhere. The Settings page (`/option-system.html`) now saves
through `POST /api/config/change` with a required Reason, keeps the typed-name + confirm guard, previews the WebSocket
estimate before confirming, explains every refusal code (WS_BUDGET with the 90 % rule), and falls back to the old route if
the new API is absent. Home has one Outlook card.

## 2. Assumptions (recorded)

| # | Assumption | Why |
|---|---|---|
| C1 | The "model x% vs S&P-sign y% (n N)" line uses the **current outlook's edition** from `/api/outlook/model` (`preview` → the evening numbers, as the backend does). All three editions are in the Measured record table. | The 70.4 % / 69.8 % / 1,420 figure in the hand-over is the *morning* edition; tonight's published outlook is the *evening* edition (66.2 % / 69.9 % / 1,379). Showing a different edition's number beside tonight's lean would be wrong. |
| C2 | **Next run time is the only thing the page computes**: Sun–Fri 20:00, Mon–Fri 06:30 and 08:45 IST (the two morning runs skip NSE holidays from `/api/market-calendar`), Sat 10:00 re-measure (publishes nothing). | The API has no schedule field; the times are docs/227 §7 (Task Scheduler, verified by S1). If the holiday list does not load the page says so. |
| C3 | "Missed run" warning: if the last scheduled publishing slot passed more than 15 min ago and `publishedAt` is older than it, the page shows a warning pointing at `bt-data/logs/outlook.log` / `data/outlook/runs.jsonl`. | A stale outlook must not look current. Grace 15 min (Yahoo fetches take ~15 s per series). |
| C4 | **OUTLOOK top-bar tab: not added** (rail only). | Measured at 1440×900: the top-bar tab strip already overflows by **84 px** (scrollWidth − clientWidth, 792 px wide) without it. A 12th tab would make it worse. |
| C5 | No dry-run endpoint exists for `/api/config/change`, so the WebSocket estimate is shown (a) as a **page preview** in the confirm dialog when the patch touches a WS key — the server's own formula (`option-config.js wsEstimate`), seeded from `/api/config/changes`' `wsEstimate` (stocks 213, other ids 645, 5,000/connection, 90 %) and labelled "page preview — the server decides" — and (b) from the 200 / 409 response, which is authoritative. | The task: "if the API offers a dry-run use it; else show it from the 409/200 response". The preview is extra information, never a gate: the page still sends, the server decides. |
| C6 | Feature detection: `GET /api/config/changes` 404 → MODE old (old log + old Save). A Save in MODE new that gets a **404 without a JSON `code`** (Express "Cannot POST") falls back to `POST /api/option-system` **without a second confirm** (the guard already passed). | Same guard in both paths, one confirmation per Save. The old route ignores `reason`; the success message says "reason not stored there". |
| C7 | The phone layout of option-system hides the one-line description and clamps the restart note to 2 lines (full text in its tooltip). | The Reason field added a row; the page scrolled 45 px at 390 (was 14 px before); now 11 px. |

## 3. `/outlook.html`

Shell: `data-ui="v2"`, tokens + app.css, `rail.js` + `ui-kit.js?v=20261011` + `links.js` + `fit.js`, one `data-fit`
region (`#main`), `<main>` landmark, AG-ROOT-SCALE steps. Rail entry `{ h: '/outlook.html', t: 'Outlook', k: 'live',
s: 'Next session · info only' }`.

| Part | Source | What it shows |
|---|---|---|
| Header | `/latest` | INFO_ONLY badge, `edge: false` chip (tooltip = edgeWhy), STALE badge when `stale` (+ `staleWhy`); connection: "live (WebSocket)" or "polling every 2 min" |
| INFO ONLY strip (always visible, outside the scroll region) | `/latest.disclaimer` | the API's disclaimer text (a default until it loads) |
| Outlook card | `/latest` + `/model` | lean UP/DOWN/NONE (big word) · score (3 dp) · nInputs · edition + label · confidence "54.2 % of 513 [49.9–58.5 %]" + its `means` sentence, or UNMEASURED + `why` · **edge box**: "NO EDGE vs the S&P close" + "model 66.2 % vs S&P-sign baseline 69.9 % (n 1,379) · always-up 63.1 % · paired z −3.09 (needs > 1.96)" + the full `edgeWhy` · the `plain` sentence · `headline.reason` when the score is null |
| CANDIDATE box | `/latest.candidate` | dashed, muted grey, labelled CANDIDATE: name, status, its own lean and predicted gap, test hit/CI/z, and "chosen after the test years were seen … only the forward record can promote it". Never coloured, never in the header |
| What moved the score | `contributions[]` | signed bars around zero (up/down colours) with the value; note on the textbook signs and equal weights |
| Runs | computed (C2) + `/latest.publishedAt/job/ageMin/stale` | last run, next run + the one after, the full schedule, holiday skips in the next 8 days, missed-run warning (C3) |
| Indicators | `/indicators` | grouped table: value, change (% or bp), z, in model (yes / no / shown), bar date (MM-DD; tooltip bar vs ref date), flags IN PROGRESS / STALE / FETCH ERROR, and the **reason for every null** (unopened Asian markets, GIFT Nifty "no free public feed", FII/DII "data/fii-dii.json is empty"); then the `missing[]` list and the point-in-time rule |
| Sector exposure | `/sectors` | header tag UNMEASURED + "exposure, not a trade side"; the API `basis`; drivers with z / UNUSUAL / reason; table sector · exposure · channel (supportive/adverse/mixed, as sent) · via (driver effects) · F&O names (stock links via `agLinks`, first 12 + count) |
| Measured record | `/model` | inline SVG: model test hit rate per edition with 95 % CI whiskers, S&P-sign (red dashed) and always-up (grey dashed) markers, current edition in amber; table edition · model [CI] n · S&P-sign · z · edge; second SVG = calibration of \|score\| buckets for the current edition (the current bucket in amber) |
| Forward accuracy | `/accuracy` | published / graded / waiting; headline and candidate one-per-session hit rate (n 0 says "nothing graded yet"); SVG backtest vs forward per edition; the API note ("count ONE outlook per target session") |
| History | `/history?days=10\|30\|60` | `UIKit.table` (sort, filter, columns, density, CSV, cards at 390): published · target · edition · lean · score · confidence · edge · actual gap (pending / no session / ±x %) · hit |

Live: `WS /ws/outlook` — `hello` with a different `latest.id` or any `update` → re-read everything (batched 1 s);
reconnect with back-off 15 s → 2 min. Fallback: `UIKit.poll` every 2 min (paused while hidden); while the socket is live
the poll only re-reads every 10 min (keeps "ago" and the schedule fresh). Errors: 404/HTML → "Backend not mounted";
`NO_FILE` → "No outlook has been published yet"; never sample data.

Rounding: the API sends rates rounded to 4 dp (morning 0.7035 = 999 / 1,420 = 70.35 %); plain `toFixed(1)` printed
70.3 % (binary 70.349…), so the page adds 1e-9 before rounding and prints 70.4 %, matching docs/227.

Honesty checks (binding, from S1): no CALL / PUT / BUY / SELL word in the file (asserted); no side chip; candidate never
the headline; sectors never coloured as a trade; INFO ONLY strip outside the scroll region so it is always on screen.

## 4. Home card

`home.html`: one `w2` card "Next session outlook" (row 4, next to Trust badges — no new grid row): lean + score + edition,
confidence "p% of n [CI]" or UNMEASURED, an amber "NO EDGE vs the S&P close" pill + edgeWhy, footer with published time /
age / schedule; link "Outlook →". Reads only `/api/outlook/latest` (added to ui-qa's allowed endpoint list).

## 5. `/option-system.html` safe Save

Flow (Save button):

1. Client checks (no dialog, no request if they fail): every edited value parses; **Changed by** trimmed 2–80 chars and
   not "settings page" (the backend refuses it); **Reason** trimmed ≥ 5 chars (`maxlength=300`). The failing field is
   outlined red and focused.
2. `confirm()` lists every `key: old → new`, the reason, and — when the patch touches `universe.stock_strikes_each_side`,
   `data.ws_instrument_budget` or `data.ws_max_connections_this_bot` — the WebSocket page preview, e.g.
   "±2 → 2,988 WebSocket ids = 59.8 % of 5,000 — under the 90 % line (4,500). Rule: at most 90 % of 5,000 = 4,500 ids on
   one connection; the largest allowed is ±3 = 3,840." Over the line it adds "The server will most likely REFUSE this
   (409 WS_BUDGET)". Cancel sends nothing.
3. `POST /api/config/change {file:'option-system', patch, who, reason, confirm:true}`.

| Response | Page |
|---|---|
| 200 `changed:[…]` | "Saved N change(s) · audit a-… · <restart text>"; WS box "estimate after saving"; table + log reload. `changed: []` → "No change: the values were already the same (nothing logged)" |
| 400 WHO_REQUIRED | "the server needs a name in "Changed by" (2–80 characters, and not "settings page")" + focus |
| 400 REASON_REQUIRED | "the server needs a reason (5–300 characters)" + focus |
| 400 CONFIRM_REQUIRED | "the server did not receive the confirmation (confirm:true) — nothing was changed" |
| 400 VALIDATION | "validation failed: " + every `errors[]` line |
| 409 WS_BUDGET | message + red WS box: "±4 → 4,692 WebSocket ids = 93.8 % of 5,000 — OVER the 90 % line (4,500). Rule: … largest allowed ±3 = 3,840." (from the response's `wsEstimate`) |
| 401 / 403 | "refused by the control gate — saving from another device needs the control token" |
| 404 without JSON code | fallback: `POST /api/option-system {patch, who, reason}` (old, audited route); its 400 + `code:'WS_BUDGET'` is shown the same way |

Change log (right card): `GET /api/config/changes?file=option-system&limit=100`, newest first as sent; columns time (IST,
MM-DD HH:MM, full in tooltip) · who + reason · key · old → new · **audit ↗** (`/api/config/audit?id=<auditId>`, new tab;
"—" for rows before 2026-10-11, whose auditId is null). If the file on disk is already over the line, the WS box says so
on load. 404 → the old `/api/option-system/changes` log (reversed to newest first), labelled "old log".

Bug fixed on the way: the old Save wrote the refusal text and then called `updateButtons()`, which **clears the message
while edits are pending** — so a refusal flashed and vanished. The page now calls `updateButtons()` first.

Also: `[hidden]{display:none !important}` added (the WS box toggles `hidden`; `test/fo-analyst.test.js` ratchets this
guard on every page that toggles `hidden`).

## 6. Verification

* **Mocked Save path** (headless Edge on the live :3000 page; every POST intercepted — mocked or aborted; nothing reached
  `/api/config/change` or `/api/option-system`): **17/17** — cancel sends nothing; confirm lists old → new + reason + WS
  preview; reason < 5 and "settings page" refused on the page; the POST body is exactly `{file, patch, who, reason,
  confirm:true}`; 200 → saved + auditId + estimate; 409 → 4,692 + "90 % of 5,000 = 4,500 … ±3 = 3,840"; 400 WHO / REASON /
  CONFIRM_REQUIRED and VALIDATION each with their message; `/api/config/changes` 404 → old log + old route with one
  confirm; `/api/config/change` 404 → old route without a second confirm; old-route WS refusal shown; 0 page errors.
  Results: `reports/ui/2026-10-11/outlook/save-mock-results.json`, shots `option-system-save-{200,409,fallback}-mock.png`.
* **Outlook states** (interception): no WebSocket → "polling every 2 min", data loads; `/latest` 404 → "Backend not
  mounted" (schedule still shows the next run); `NO_FILE` → "No outlook has been published yet"; a `preview` edition with
  `edge:null` + UNMEASURED confidence + `stale:true` → "EDGE UNMEASURED", the preview note, STALE badge; 0 page errors.
* **Screenshots** `reports/ui/2026-10-11/outlook/` — outlook, home, option-system at 1440 and 390, dark and light
  (`*-after.png`, plus scrolled-region shots and `home-1440-dark-after-outlook-card.png`); `summary-after.json`.
  Page scroll attempted (`scrollTo(0, 1e5)`): **0 at 1440 on all three pages**; at 390 outlook 0, home 0, option-system
  11 px (was 14 px before this change). Horizontal 0 everywhere. Console: 0 errors on outlook; the only error elsewhere is
  the first-tab `/favicon.ico` 404 (pre-existing).
* **Tests**: ui-qa **147** (the old option-system fetch-shape assertions replaced by the new contract + fallback; new:
  WS preview run in a VM — ±3 → 3,840 fits, ±4 → 4,692 over; outlook page rules; schedule run in a VM — Sun 14:00 → Sun
  20:00 / Mon 06:30 / 08:45 / 20:00, Dussehra skips 06:30 + 08:45, Saturday only measures; home card), ui-shell 89,
  ui-links 70, ui-tokens 13, ema-scanner 79 (no SITES change needed), ui-chart-table 41, fo-analyst ✓.
  Full `npm test`: **270/271** — the only failure is the known estate-boundary (root .env holds DHAN_ACCESS_TOKEN). A first run also failed fo-analyst (its hidden-guard ratchet caught option-system.html) — fixed by the `[hidden]` rule.

## 7. Files

New: `public/outlook.html`, this doc. Changed: `public/option-system.html` (Reason field, safe-Save flow, WS box, log
with reason + audit links, phone CSS, hidden guard), `public/home.html` (Outlook card + endpoint comment),
`public/js/rail.js` (one Live entry), `test/ui-qa.test.js` (option-system block rewritten, outlook + home block, allowed
endpoint), `WORKLOCK.md` (two Status cells), `PROGRESS.md` (append-only lines). Backups:
`backups/outlook-safesave_2026-10-11/` (home.html, option-system.html, js/rail.js, test/ui-qa.test.js — mirror paths).

## 8. Not done / next

1. A **dry-run** on `/api/config/change` (e.g. `dryRun:true` → `{wsEstimate, changed}` without writing) would let the page
   show the server's own estimate before the confirm instead of a page preview — a backend change for S1 if wanted.
2. The top-bar tab strip overflows by 84 px at 1440 already; a "More" overflow menu for the desktop bar would let OUTLOOK
   join it.
3. Forward accuracy is n 0 until Monday's sessions are graded (the 20:00 job fills the actual gap).
