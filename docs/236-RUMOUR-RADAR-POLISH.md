# 236 — Rumour Radar polish (T26, S2)

Date: 2026-10-11 · Status: built, tested, NOT committed · Research / educational only — no order code, no CALL / PUT from a rumour.

## 1. What changed

The RUMOUR RADAR tab of `/news-diagram.html?tab=radar` (Early Buzz Lane, docs/221) now has:

| # | Feature | Where |
|---|---|---|
| 1 | **State chips** — glyph + the backend's exact word + colour (never colour alone): `◌ BUZZ` (grey, dashed border) · `◎ CORROBORATING` (amber, dotted border) · `✓ CONFIRMED` (green) · `✗ DENIED` (red) · `⊘ EXPIRED` (muted). Unknown state → shown as sent, neutral style; null → "—". | radar rows, drawer title, drawer state history |
| 2 | **Source Reliability table** — Source · n · Hit rate · Denied % · Wilson 95% · Median lead · Mute. Hit rate = `confirmedPct` with n: `33.3% (n=42)`. **n < 30 → "n<30 — not measured"** (Denied % shows "n<30"). Missing value → "—", never 0. Sortable through the shared table helper (`UIKit.table`, `sort:'dom'`); the table is built once and only its tbody is replaced, so the viewer's sort survives the 60 s refresh. | right pane |
| 3 | **Evidence drawer** — click (or Enter on) a rumour row: UNVERIFIED stamp (or OFFICIALLY CONFIRMED for an exchange filing), what (type, tone ±, strength, independent sources, side WAIT, line style), confirmation / denial evidence with link, every evidence item (time, platform, handle/outlet, tier, PROMO flag, source link, the quote escaped in a blockquote), and the state history table (time, from → to chips, why, evidence link). | side drawer |
| 4 | **Line styles** — officially confirmed (exchange filing) **solid**, single source (`independent ≤ 1`) **dashed** (`6 4`), every other rumour **dotted** (`1.5 3`, round caps). Applied to D1 "Buzz (unverified)" links, D2 confirmation lead lines, and a Line column on the radar. Legend in the radar header and on D1 whenever buzz links are drawn. | D1, D2, radar |
| 5 | **UNVERIFIED** on every rumour row (next to the stock), the D1 side-box cards, the drawer (title + stamp) and every tooltip (state cell, line cell, D1 links, D2 lead lines, D2 dots) unless officially confirmed. | everywhere |

## 2. "Officially confirmed" — the rule used

The backend's `CONFIRMED` state can come from three evidence kinds (`confirm.kind`): `EXCHANGE FILING`, `COMPANY RELEASE`, `TIER-1 NEWSPAPER`. The task asked for UNVERIFIED "unless the backend says it is confirmed by an official filing", so **only `EXCHANGE FILING` counts as official**. A newspaper- or press-wire-confirmed item keeps its green `✓ CONFIRMED` chip (that is the backend's state) but also shows UNVERIFIED with the reason "confirmed by tier-1 newspaper, not by an exchange filing", and is drawn dotted. DENIED and EXPIRED items also carry UNVERIFIED (the rumour was never verified).

## 3. Data: live API, fixture only for demos

Every field used exists on the live backend — no API request was needed (no MAILBOX line):

| Need | Field (GET /api/buzz/view rows, GET /api/buzz/item/:id) |
|---|---|
| state | `state` (buzz-lane.js `STATES` = BUZZ, CORROBORATING, CONFIRMED, DENIED, EXPIRED) |
| official confirmation | `confirm.kind`, `confirm.link`, `confirm.at`, `confirm.source`, `confirm.title` |
| denial | `deny.link`, `deny.at`, `deny.source`, `deny.title`, `deny.basis` |
| single source | `independent` |
| reliability | `reliability[].n`, `confirmedPct`, `deniedPct`, `wilsonLo`, `wilsonHi`, `medianLeadMin`, `muted`, `manual` |
| evidence | item `posts[]`: `at`, `platform`, `handle`/`domain`, `tier`, `snippet`, `link`, `promo` |
| history | item `history[]`: `at`, `from`, `to`, `why`, `evidence.link` |

On 2026-10-11 the live lane has **0 items and 0 reliability rows** (Saturday; Reddit 403-blocked, only Google News + portals answer). So the page was also checked with `public/js/fixtures/rumour-radar.json` behind **`?fixture=1`** (`/news-diagram.html?fixture=1&tab=radar`): six synthetic rumours (`demo|` ids, example.com links), one per state plus a newspaper-confirmed one and a single-source one; five reliability rows (n 42, 36, 31 with a missing rate, 12, missing n). A **FIXTURE** badge shows in the radar header; times are shifted so the fixture's `base` is "now". The fixture is never a silent fallback.

The backend's "rated" badge (n ≥ 20) is no longer shown in the table: with the n < 30 display rule it would label a source "rated" while its rate reads "not measured".

## 4. Files

| File | |
|---|---|
| `public/js/rumour-radar.js` (new) | pure display rules (chips, isOfficial, UNVERIFIED, line styles, legend, reliability cells, drawer HTML, escaping, fixture rebase) — `window.RumourRadar`, testable in node |
| `public/news-diagram.html` (edited) | loads rumour-radar.js; chip / stamp / legend CSS; radar row order Time · Stock · State · Line · Buzz …; reliability table + UIKit.table; drawer via RR; D1/D2 line attributes; fixture branch in `loadBuzz` |
| `public/js/fixtures/rumour-radar.json` (new) | FIXTURE |
| `test/ui-rumour-radar.test.js` (new) | 78 assertions |

`public/js/buzz-logic.js` and the backend are untouched. Backups: `backups/t26-rumour_2026-10-11/`.

## 5. Escaping

All post text, titles, "why" strings, source names and states are passed through `esc()` (& < > " '). Only `http(s)` URLs become links (`javascript:` / `data:` are dropped), with `rel="noopener noreferrer"`. rumour-radar.js returns strings and never touches the DOM; the page writes them with innerHTML only after escaping. Tooltips still go through the page's `safeTipHtml`.

## 6. Verification (2026-10-11 19:37 IST)

- `node test/ui-rumour-radar.test.js` — 78 passed (chip mapping = backend STATES, n<30 rule, UNVERIFIED on every non-official render path for all six fixture items, escaping, line-style mapping, legend, fixture rebase, no BUY/SELL/CALL/PUT).
- ui-qa 148, ui-shell 89, ui-chart-table 41, ui-links 70, ui-news-diagram 61, buzz (backend) 49, perf-budget 47 — all pass.
- Headless Edge against the running bot, 1366×768 and 390×844, 7 runs (live radar ×2, fixture radar ×2, fixture drawer ×2, fixture diagram): **0 console errors, 0 px page scroll** after `scrollTo(0, 100000)`; 6 radar rows with 5 UNVERIFIED (the exchange-filing one has none); line dash per row `1.5 3`/`none`/`6 4`; Hit-rate header click sorts (33.3%, 8.3%, n<30, —, —); drawer opens with the stamp and every evidence item; D1 buzz links `dotted, solid, dotted`, D2 leads `solid, dotted`. Results: `reports/ui/2026-10-11/t26-rumour-radar-headless.json`; screenshots `reports/ui/2026-10-11/t26-*.png`.

## 7. Honest limits

- No live rumour exists yet, so the live path was only checked empty; the fixture proves the rendering, not the data.
- "Single source" uses the backend's `independent` count. The backend opens an item only with ≥ 2–3 independent sources, so a dashed line appears only if posts are later flagged PROMO and the count falls to 1.
- The D2 lead line finds its rumour by stock + CONFIRMED (BuzzLogic's lead objects carry no id); two confirmed rumours on one stock in the same window would share a style.

## Owner decision (2026-10-12)

Owner answered "2 RAKHVU" (keep): a rumour confirmed only by a newspaper or a company release KEEPS the UNVERIFIED label. Only confirm.kind = EXCHANGE FILING removes it. No code change; current behaviour is the decided behaviour.
