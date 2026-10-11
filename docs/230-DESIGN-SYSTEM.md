# 230 — Design system v2: tokens, shared shell, trust badges (UI Steps 1, 2, 6)

Date: 2026-10-10 · Session: S2 (UI) · Status: shipped to the live static pages, NOT committed (owner commits).
Scope: the owner's UI master prompt, Steps 1 (design tokens), 2 (navigation shell) and 6 (trust badges).
Self-contained: this file can be pasted into another assistant without the repo.

---

## 1. What changed, in one paragraph

There is still exactly one token file (`public/css/tokens.css`). It gained the owner's v2 vocabulary
(surface, up/down/flat/warn/info, P1–P5, spacing 4–32, radius 6/10/16, type 12–32, two shadows) **as aliases**,
so the dark theme did not change by a pixel, plus a light theme that applies **only to migrated pages**
(`data-ui="v2"` on `<html>`). A new script, `public/js/ui-kit.js`, injects a shared top bar beside the rail
(tabs, IST clock, market status, data-health dot, symbol search, theme toggle), a phone bottom bar with a
"More" sheet, keyboard shortcuts, and a badge API (`UIKit.badge`, `statsChip`, `scoreChip`, `sideChip`).
Its styles live in `public/css/app.css` (all `uik-*`). 53 pages carry the shell (52 existing + the new home.html); 48 are migrated to v2 (47 existing + home);
5 keep the shell but stay dark until their hard-coded colours are redone.

## 2. Assumptions (recorded, as the prompt asked)

| # | Assumption | Why |
|---|---|---|
| A1 | `tokens.css` stays the single source of tokens; `app.css` holds components and only *uses* tokens. | `test/ui-tokens.test.js` and `test/ui-shell.test.js` ratchet tokens.css (core values = dashboard palette, wide-display type steps, `--fs-xs ≥ 13px` on wide). A second token file would be the drift the ratchet exists to stop. |
| A2 | A page joins the light theme only once it is migrated (`data-ui="v2"` on `<html>`). Unmigrated pages stay dark. | A light token under a page's hard-coded light text is unreadable — worse than staying dark. Enforced in CSS: every light rule is scoped `:root[data-ui="v2"]…`. |
| A3 | Default theme for a migrated page follows `prefers-color-scheme`; the toggle overrides it and is saved in `localStorage['ag-theme']` (try/catch). | Owner's Step 1. `ag-theme` is the key the app already used (pop.html's own toggle, capture/greeks/stock-hl read it), so two toggles cannot disagree. This supersedes the 2026-07-26 "dark only, no OS flip" note **for v2 pages only**; the note in tokens.css says so. |
| A4 | Owner's colours are used exactly where they are a dot, fill or bold number; words that need contrast get a `-text` twin. | Measured on `#ffffff`: warn `#f59e0b` = 2.1:1 and up `#16a34a` = 3.3:1. Words use `--warn-text #b45309` (5.0:1) and `--up-text #15803d` (5.0:1). down `#dc2626` 4.8:1, info `#2563eb` 5.2:1, flat `#6b7280` 4.8:1, text `#111827` 17.7:1, muted `#4b5563` 7.6:1. In the light theme the raw hue `--amber` (which pages colour words with) is `#b45309`. |
| A5 | Inter is first in `--font-ui` but no web font is downloaded. | The bot serves pages offline; Inter is not installed on this PC, so the rendered font is unchanged (system-ui). |
| A6 | MULTIPLIER / REVERSAL / RUMOUR RADAR link with each page's own `?tab=` parameter, not `#hash`. | Neither page has hash routing: `iv-oi-ema-view.js` and `news-diagram-logic.js` both read `?tab=` and press that tab's button. A `#multiplier` link would open the default tab. |
| A7 | Data API plan status is **omitted**. | No endpoint in the bot reports the Dhan Data API subscription state (`alerts-engine.js` #23 records the same gap). A light would be invented. |
| A8 | REPORTS → `/help.html`. | No reports index page exists; help.html is the documents viewer. |
| A9 | Old rail group pages are out of scope this round. | Owner's instruction. |

## 3. Tokens added to `public/css/tokens.css`

All are aliases (or new names with the exact existing dark value), so **no dark pixel changed**.

| Token | Dark (default) | Light (v2 only) | Use |
|---|---|---|---|
| `--surface`, `--surface-2` | `var(--panel)`, `var(--panel2)` | `#ffffff`, `#f3f4f6` | cards, bars |
| `--up` (existing alias) / `--down` / `--flat` | green / `var(--red)` / `var(--muted)` | `#16a34a` / `#dc2626` / `#6b7280` | direction |
| `--warn` / `--warn-solid` / `--warn-text` | amber ×3 | `#f59e0b` / `#f59e0b` / `#b45309` | fill vs words |
| `--info` (existing) / `--info-text` | blue | `#2563eb` / `#1d4ed8` | info |
| `--up-text`, `--down-text` | green, red | `#15803d`, `#b91c1c` | small words |
| `--p1 … --p5` | red, amber, violet, muted, cyan | follow the hues | alert priority (the colours alerts.html already used) |
| `--sp-8` | 32px | — | spacing 4/8/12/16/24/32 (`--sp-1…--sp-6` existed) |
| `--radius-sm/md/lg` | 6 / 10 / 16px | — | `--radius` (6px) kept |
| `--fs-12 … --fs-32` | 12/14/16/20/24/32px | — | v2 type scale; grows in both wide-display steps (13–34px at ≥1900, 14.5–36px at ≥2400). `--fs-xs…--fs-xl` kept. |
| `--shadow-1`, `--shadow-2` | `var(--shadow)`, `0 10px 28px rgba(0,0,0,.5)` | lighter | resting / raised |
| `--on-accent` | `#ffffff` | — | text on a solid accent |
| soft text: `--text-soft --text-2 --text-bright --muted-soft --muted-2 --up-soft --down-soft --warn-soft --info-soft` | `#cfe0ff #dbe4f0 #eaf2ff #9fb0c8 #7c8aa0 #a6f1dd #ffc8d1 #ffe2a0 #b9d7ff` | `#1e3a8a #1f2937 #0f172a #475569 #64748b #15803d #b91c1c #92400e #1d4ed8` | pastel words several pages had already converged on |
| deep surfaces: `--info-surface --up-surface --down-surface --warn-surface --line-3` | `#0f2135 #0c241d #2a0c14 #291f0c #24304a` | `#eff6ff #f0fdf4 #fef2f2 #fffbeb #d1d5db` | tinted cards (master-task, news-panel, readiness…) |

Also: `.tok-est / .tok-unknown / .tok-stale / .tok-pill.unknown` now colour their word with `--warn-text`
(identical in dark; readable in light). `.ui-num` = tabular figures. Light theme is written twice (explicit
`[data-theme="light"]`, and `@media (prefers-color-scheme: light)` for the first paint before script) — the two
lists must stay identical.

## 4. Token drift — what was replaced

Tool: `tools/ui-token-drift.js` (report | apply). It only touches CSS contexts (`<style>` and `style=""` outside
`<script>`), skips CSS comments, and only replaces a **straight mapping**:

* **Tier 1** — a literal equal to a token's dark value → `var(--token)` (also `var(--x, #lit)` → `var(--x)` when
  tokens.css defines `--x`).
* **Tier 2** — a translucent tint of a token hue at any alpha, e.g. `rgba(91,156,255,.34)` →
  `color-mix(in srgb, var(--blue) 34%, transparent)`. In dark this paints the identical rgba; light gets its own hue.

Colours inside JavaScript (133 literals, e.g. canvas `fillStyle`) were **never touched**.

**Totals: 561 replacements in 36 files — 278 tier 1, 283 tier 2. 450 CSS literals remain (not a straight
mapping: `#fff`, white overlays, one-page hues) and are listed per page in §4.2.**

One deliberate exception: `readiness.html` `.pill.rejected` keeps its literal as a fallback,
`color: var(--down-soft, #ffc8d1)`, because `test/readiness-agent-checks.test.js` asserts the alarm colour
literally. Re-running `apply` on readiness.html would collapse it — do not.

### 4.1 Every replacement (file, old → token, count)

| file | old value → token | count |
|---|---|---:|
| agents.html | `rgba(91,156,255,.10) → color-mix(--blue)` | 1 |
| agents.html | `rgba(91,156,255,.22) → color-mix(--blue)` | 1 |
| agents.html | `rgba(91,156,255,.28) → color-mix(--blue)` | 1 |
| ai-report.html | `#0f2135 → var(--info-surface)` | 1 |
| ai-report.html | `#ffc24b → var(--amber)` | 1 |
| ai-report.html | `rgba(255,194,75,.10) → color-mix(--amber)` | 1 |
| ai-report.html | `rgba(255,194,75,.28) → color-mix(--amber)` | 1 |
| ai-report.html | `rgba(91,156,255,.38) → color-mix(--blue)` | 1 |
| alerts.html | `rgba(130,145,168,.15) → color-mix(--muted)` | 1 |
| alerts.html | `rgba(167,139,255,.18) → color-mix(--violet)` | 1 |
| alerts.html | `rgba(255,194,75,.16) → color-mix(--amber)` | 1 |
| alerts.html | `rgba(255,84,112,.18) → color-mix(--red)` | 1 |
| alerts.html | `rgba(58,208,224,.14) → color-mix(--cyan)` | 1 |
| alerts.html | `rgba(91,156,255,.05) → color-mix(--blue)` | 1 |
| alerts.html | `rgba(91,156,255,.16) → color-mix(--blue)` | 1 |
| ami-signals.html | `#5b9cff → var(--blue)` | 1 |
| ami-signals.html | `rgba(255,194,75,.08) → color-mix(--amber)` | 2 |
| ami-signals.html | `rgba(255,194,75,.24) → color-mix(--amber)` | 1 |
| ami-signals.html | `rgba(255,194,75,.28) → color-mix(--amber)` | 1 |
| ami-signals.html | `rgba(255,84,112,.08) → color-mix(--red)` | 1 |
| ami-signals.html | `rgba(255,84,112,.28) → color-mix(--red)` | 1 |
| ami-signals.html | `rgba(38,208,160,.08) → color-mix(--green)` | 1 |
| ami-signals.html | `rgba(38,208,160,.28) → color-mix(--green)` | 1 |
| ami-signals.html | `rgba(91,156,255,.06) → color-mix(--blue)` | 1 |
| ami-signals.html | `rgba(91,156,255,.3) → color-mix(--blue)` | 1 |
| ami-signals.html | `rgba(91,156,255,.34) → color-mix(--blue)` | 1 |
| buylow-research.html | `#a6f1dd → var(--up-soft)` | 1 |
| buylow-research.html | `#b9d7ff → var(--info-soft)` | 1 |
| buylow-research.html | `#ffc8d1 → var(--down-soft)` | 2 |
| buylow-research.html | `#ffe2a0 → var(--warn-soft)` | 1 |
| buylow-research.html | `rgba(255,84,112,.09) → color-mix(--red)` | 1 |
| buylow-research.html | `rgba(255,84,112,.34) → color-mix(--red)` | 1 |
| capture.html | `rgba(255,84,112,.09) → color-mix(--red)` | 1 |
| capture.html | `rgba(255,84,112,.32) → color-mix(--red)` | 1 |
| chart-any.html | `#9fb0c8 → var(--muted-soft)` | 4 |
| chart-any.html | `#cfe0ff → var(--text-soft)` | 3 |
| chart-any.html | `#e6edf6 → var(--text)` | 3 |
| chart-any.html | `rgba(91,156,255,.2) → color-mix(--blue)` | 1 |
| dashboard.html | `#0d1420 → var(--panel)` | 1 |
| dashboard.html | `#111a28 → var(--panel2)` | 1 |
| dashboard.html | `#1a2536 → var(--border)` | 2 |
| dashboard.html | `#26d0a0 → var(--green)` | 1 |
| dashboard.html | `#5b9cff → var(--blue)` | 2 |
| dashboard.html | `#8291a8 → var(--muted)` | 1 |
| dashboard.html | `#a6f1dd → var(--up-soft)` | 1 |
| dashboard.html | `#a78bff → var(--violet)` | 1 |
| dashboard.html | `#cfe0ff → var(--text-soft)` | 21 |
| dashboard.html | `#e6edf6 → var(--text)` | 4 |
| dashboard.html | `#ff5470 → var(--red)` | 2 |
| dashboard.html | `#ffc8d1 → var(--down-soft)` | 2 |
| dashboard.html | `#ffe2a0 → var(--warn-soft)` | 2 |
| dashboard.html | `rgba(255,194,75,.06) → color-mix(--amber)` | 1 |
| dashboard.html | `rgba(255,194,75,.08) → color-mix(--amber)` | 1 |
| dashboard.html | `rgba(255,194,75,.10) → color-mix(--amber)` | 1 |
| dashboard.html | `rgba(255,194,75,.12) → var(--amber-dim)` | 3 |
| dashboard.html | `rgba(255,194,75,.14) → color-mix(--amber)` | 4 |
| dashboard.html | `rgba(255,194,75,.22) → color-mix(--amber)` | 1 |
| dashboard.html | `rgba(255,194,75,.28) → color-mix(--amber)` | 2 |
| dashboard.html | `rgba(255,194,75,.32) → color-mix(--amber)` | 1 |
| dashboard.html | `rgba(255,194,75,.35) → color-mix(--amber)` | 2 |
| dashboard.html | `rgba(255,194,75,.45) → var(--amber-line)` | 1 |
| dashboard.html | `rgba(255,194,75,.5) → color-mix(--amber)` | 1 |
| dashboard.html | `rgba(255,84,112,.06) → color-mix(--red)` | 1 |
| dashboard.html | `rgba(255,84,112,.08) → color-mix(--red)` | 1 |
| dashboard.html | `rgba(255,84,112,.1) → color-mix(--red)` | 1 |
| dashboard.html | `rgba(255,84,112,.10) → color-mix(--red)` | 1 |
| dashboard.html | `rgba(255,84,112,.12) → color-mix(--red)` | 4 |
| dashboard.html | `rgba(255,84,112,.13) → color-mix(--red)` | 1 |
| dashboard.html | `rgba(255,84,112,.14) → color-mix(--red)` | 3 |
| dashboard.html | `rgba(255,84,112,.16) → color-mix(--red)` | 2 |
| dashboard.html | `rgba(255,84,112,.22) → color-mix(--red)` | 1 |
| dashboard.html | `rgba(255,84,112,.25) → color-mix(--red)` | 3 |
| dashboard.html | `rgba(255,84,112,.28) → color-mix(--red)` | 1 |
| dashboard.html | `rgba(255,84,112,.3) → color-mix(--red)` | 2 |
| dashboard.html | `rgba(255,84,112,.30) → color-mix(--red)` | 1 |
| dashboard.html | `rgba(255,84,112,.35) → color-mix(--red)` | 2 |
| dashboard.html | `rgba(255,84,112,.38) → color-mix(--red)` | 2 |
| dashboard.html | `rgba(255,84,112,.4) → color-mix(--red)` | 5 |
| dashboard.html | `rgba(255,84,112,.5) → color-mix(--red)` | 2 |
| dashboard.html | `rgba(255,84,112,.95) → color-mix(--red)` | 1 |
| dashboard.html | `rgba(38,208,160,.06) → color-mix(--green)` | 1 |
| dashboard.html | `rgba(38,208,160,.07) → color-mix(--green)` | 1 |
| dashboard.html | `rgba(38,208,160,.08) → color-mix(--green)` | 2 |
| dashboard.html | `rgba(38,208,160,.1) → color-mix(--green)` | 1 |
| dashboard.html | `rgba(38,208,160,.10) → color-mix(--green)` | 2 |
| dashboard.html | `rgba(38,208,160,.12) → var(--green-dim)` | 3 |
| dashboard.html | `rgba(38,208,160,.13) → color-mix(--green)` | 2 |
| dashboard.html | `rgba(38,208,160,.14) → color-mix(--green)` | 6 |
| dashboard.html | `rgba(38,208,160,.16) → color-mix(--green)` | 1 |
| dashboard.html | `rgba(38,208,160,.22) → color-mix(--green)` | 2 |
| dashboard.html | `rgba(38,208,160,.25) → color-mix(--green)` | 1 |
| dashboard.html | `rgba(38,208,160,.28) → color-mix(--green)` | 2 |
| dashboard.html | `rgba(38,208,160,.3) → color-mix(--green)` | 1 |
| dashboard.html | `rgba(38,208,160,.30) → color-mix(--green)` | 1 |
| dashboard.html | `rgba(38,208,160,.32) → color-mix(--green)` | 1 |
| dashboard.html | `rgba(38,208,160,.35) → color-mix(--green)` | 5 |
| dashboard.html | `rgba(38,208,160,.4) → color-mix(--green)` | 4 |
| dashboard.html | `rgba(38,208,160,.45) → color-mix(--green)` | 1 |
| dashboard.html | `rgba(38,208,160,.5) → color-mix(--green)` | 2 |
| dashboard.html | `rgba(91,156,255,.06) → color-mix(--blue)` | 1 |
| dashboard.html | `rgba(91,156,255,.08) → color-mix(--blue)` | 1 |
| dashboard.html | `rgba(91,156,255,.09) → color-mix(--blue)` | 1 |
| dashboard.html | `rgba(91,156,255,.1) → color-mix(--blue)` | 2 |
| dashboard.html | `rgba(91,156,255,.10) → color-mix(--blue)` | 1 |
| dashboard.html | `rgba(91,156,255,.14) → color-mix(--blue)` | 1 |
| dashboard.html | `rgba(91,156,255,.15) → color-mix(--blue)` | 1 |
| dashboard.html | `rgba(91,156,255,.16) → color-mix(--blue)` | 6 |
| dashboard.html | `rgba(91,156,255,.28) → color-mix(--blue)` | 1 |
| dashboard.html | `rgba(91,156,255,.35) → color-mix(--blue)` | 1 |
| dashboard.html | `rgba(91,156,255,.5) → color-mix(--blue)` | 2 |
| data-panel.html | `#0d1420 → var(--panel)` | 3 |
| data-panel.html | `#111a28 → var(--panel2)` | 2 |
| data-panel.html | `#1a2536 → var(--border)` | 4 |
| data-panel.html | `#26d0a0 → var(--green)` | 2 |
| data-panel.html | `#5b9cff → var(--blue)` | 1 |
| data-panel.html | `#8291a8 → var(--muted)` | 6 |
| data-panel.html | `#e6edf6 → var(--text)` | 3 |
| data-panel.html | `#ff5470 → var(--red)` | 2 |
| data-panel.html | `#ffc24b → var(--amber)` | 2 |
| ema-scanner.html | `rgba(255,194,75,.10) → color-mix(--amber)` | 1 |
| ema-scanner.html | `rgba(38,208,160,.25) → color-mix(--green)` | 1 |
| ema-scanner.html | `rgba(91,156,255,.06) → color-mix(--blue)` | 1 |
| fno-2x.html | `rgba(255,194,75,.16) → color-mix(--amber)` | 1 |
| fno-2x.html | `rgba(91,156,255,.14) → color-mix(--blue)` | 1 |
| fno-2x.html | `rgba(91,156,255,.34) → color-mix(--blue)` | 1 |
| fno-table.html | `rgba(91,156,255,.06) → color-mix(--blue)` | 1 |
| fno-table.html | `rgba(91,156,255,.09) → color-mix(--blue)` | 1 |
| fno-table.html | `rgba(91,156,255,.14) → color-mix(--blue)` | 1 |
| fno-table.html | `rgba(91,156,255,.34) → color-mix(--blue)` | 1 |
| fo-monitor.html | `rgba(255,194,75,.045) → color-mix(--amber)` | 1 |
| fo-monitor.html | `rgba(255,194,75,.05) → color-mix(--amber)` | 1 |
| fo-monitor.html | `rgba(255,194,75,.08) → color-mix(--amber)` | 1 |
| fo-monitor.html | `rgba(255,194,75,.09) → color-mix(--amber)` | 1 |
| fo-monitor.html | `rgba(255,194,75,.10) → color-mix(--amber)` | 1 |
| fo-monitor.html | `rgba(255,194,75,.30) → color-mix(--amber)` | 1 |
| fo-monitor.html | `rgba(255,194,75,.35) → color-mix(--amber)` | 1 |
| fo-monitor.html | `rgba(255,194,75,.4) → color-mix(--amber)` | 2 |
| fo-monitor.html | `rgba(255,194,75,.55) → color-mix(--amber)` | 1 |
| fo-monitor.html | `rgba(255,84,112,.09) → color-mix(--red)` | 1 |
| fo-monitor.html | `rgba(255,84,112,.12) → color-mix(--red)` | 2 |
| fo-monitor.html | `rgba(255,84,112,.22) → color-mix(--red)` | 1 |
| fo-monitor.html | `rgba(255,84,112,.30) → color-mix(--red)` | 1 |
| fo-monitor.html | `rgba(255,84,112,.35) → color-mix(--red)` | 1 |
| fo-monitor.html | `rgba(255,84,112,.60) → color-mix(--red)` | 1 |
| fo-monitor.html | `rgba(38,208,160,.10) → color-mix(--green)` | 1 |
| fo-monitor.html | `rgba(38,208,160,.12) → var(--green-dim)` | 1 |
| fo-monitor.html | `rgba(38,208,160,.30) → color-mix(--green)` | 1 |
| fo-monitor.html | `rgba(38,208,160,.35) → color-mix(--green)` | 1 |
| fo-monitor.html | `rgba(38,208,160,.55) → color-mix(--green)` | 1 |
| fo-monitor.html | `rgba(91,156,255,.05) → color-mix(--blue)` | 1 |
| fo-monitor.html | `rgba(91,156,255,.07) → color-mix(--blue)` | 1 |
| fo-monitor.html | `rgba(91,156,255,.10) → color-mix(--blue)` | 1 |
| fo-monitor.html | `rgba(91,156,255,.14) → color-mix(--blue)` | 1 |
| fo-monitor.html | `rgba(91,156,255,.24) → color-mix(--blue)` | 1 |
| fo-monitor.html | `rgba(91,156,255,.3) → color-mix(--blue)` | 1 |
| fo-monitor.html | `rgba(91,156,255,.35) → color-mix(--blue)` | 1 |
| fo-monitor.html | `rgba(91,156,255,.75) → color-mix(--blue)` | 1 |
| gamma-blast.html | `#5b9cff → var(--blue)` | 2 |
| gamma-blast.html | `rgba(255,194,75,.14) → color-mix(--amber)` | 1 |
| gamma-blast.html | `rgba(255,194,75,.4) → color-mix(--amber)` | 1 |
| gamma-blast.html | `rgba(38,208,160,.15) → color-mix(--green)` | 1 |
| gamma-blast.html | `rgba(38,208,160,.4) → color-mix(--green)` | 1 |
| gamma-blast.html | `rgba(91,156,255,.08) → color-mix(--blue)` | 1 |
| gamma-blast.html | `rgba(91,156,255,.34) → color-mix(--blue)` | 1 |
| help.html | `rgba(255,194,75,.07) → color-mix(--amber)` | 1 |
| help.html | `rgba(91,156,255,.12) → color-mix(--blue)` | 1 |
| help.html | `rgba(91,156,255,.3) → color-mix(--blue)` | 1 |
| market-data.html | `#0f2135 → var(--info-surface)` | 1 |
| market-data.html | `#a6f1dd → var(--up-soft)` | 1 |
| market-data.html | `#ffc8d1 → var(--down-soft)` | 1 |
| market-data.html | `#ffe2a0 → var(--warn-soft)` | 1 |
| market-data.html | `rgba(255,194,75,.08) → color-mix(--amber)` | 2 |
| market-data.html | `rgba(255,194,75,.24) → color-mix(--amber)` | 1 |
| market-data.html | `rgba(255,194,75,.28) → color-mix(--amber)` | 1 |
| market-data.html | `rgba(255,84,112,.08) → color-mix(--red)` | 1 |
| market-data.html | `rgba(255,84,112,.28) → color-mix(--red)` | 1 |
| market-data.html | `rgba(38,208,160,.08) → color-mix(--green)` | 1 |
| market-data.html | `rgba(38,208,160,.28) → color-mix(--green)` | 1 |
| market-data.html | `rgba(91,156,255,.34) → color-mix(--blue)` | 1 |
| master-task.html | `#0c241d → var(--up-surface)` | 2 |
| master-task.html | `#0d1420 → var(--panel)` | 3 |
| master-task.html | `#111a28 → var(--panel2)` | 3 |
| master-task.html | `#1a2536 → var(--border)` | 3 |
| master-task.html | `#26d0a0 → var(--green)` | 2 |
| master-task.html | `#291f0c → var(--warn-surface)` | 1 |
| master-task.html | `#2a0c14 → var(--down-surface)` | 1 |
| master-task.html | `#5b9cff → var(--blue)` | 2 |
| master-task.html | `#8291a8 → var(--muted)` | 5 |
| master-task.html | `#a78bff → var(--violet)` | 1 |
| master-task.html | `#e6edf6 → var(--text)` | 4 |
| master-task.html | `#ff5470 → var(--red)` | 2 |
| master-task.html | `#ffc24b → var(--amber)` | 2 |
| news-diagram.html | `rgba(255,140,66,.15) → color-mix(--orange)` | 2 |
| news-panel.html | `#0c241d → var(--up-surface)` | 3 |
| news-panel.html | `#0d1420 → var(--panel)` | 4 |
| news-panel.html | `#111a28 → var(--panel2)` | 5 |
| news-panel.html | `#1a2536 → var(--border)` | 6 |
| news-panel.html | `#26d0a0 → var(--green)` | 6 |
| news-panel.html | `#291f0c → var(--warn-surface)` | 3 |
| news-panel.html | `#2a0c14 → var(--down-surface)` | 1 |
| news-panel.html | `#5b9cff → var(--blue)` | 6 |
| news-panel.html | `#8291a8 → var(--muted)` | 7 |
| news-panel.html | `#a78bff → var(--violet)` | 1 |
| news-panel.html | `#e6edf6 → var(--text)` | 11 |
| news-panel.html | `#ff5470 → var(--red)` | 5 |
| news-panel.html | `#ffc24b → var(--amber)` | 2 |
| news-speed.html | `#0d1420 → var(--panel)` | 1 |
| news-speed.html | `#111a28 → var(--panel2)` | 1 |
| news-speed.html | `#1a2536 → var(--border)` | 1 |
| news-speed.html | `#26d0a0 → var(--green)` | 3 |
| news-speed.html | `#5b9cff → var(--blue)` | 4 |
| news-speed.html | `#8291a8 → var(--muted)` | 1 |
| news-speed.html | `#a78bff → var(--violet)` | 1 |
| news-speed.html | `#e6edf6 → var(--text)` | 2 |
| news-speed.html | `#ff5470 → var(--red)` | 3 |
| news-speed.html | `#ffc24b → var(--amber)` | 2 |
| news-speed.html | `rgba(255,194,75,.1) → color-mix(--amber)` | 1 |
| news-speed.html | `rgba(255,194,75,.3) → color-mix(--amber)` | 1 |
| news-speed.html | `rgba(255,84,112,.1) → color-mix(--red)` | 1 |
| news-speed.html | `rgba(255,84,112,.3) → color-mix(--red)` | 1 |
| news-speed.html | `rgba(38,208,160,.1) → color-mix(--green)` | 1 |
| news-speed.html | `rgba(38,208,160,.3) → color-mix(--green)` | 1 |
| news-speed.html | `rgba(91,156,255,.1) → color-mix(--blue)` | 1 |
| news-speed.html | `rgba(91,156,255,.3) → color-mix(--blue)` | 1 |
| news-speed.html | `rgba(91,156,255,.35) → color-mix(--blue)` | 1 |
| option-chains.html | `rgba(255,194,75,.12) → var(--amber-dim)` | 2 |
| option-chains.html | `rgba(255,194,75,.13) → color-mix(--amber)` | 1 |
| option-chains.html | `rgba(255,194,75,.35) → color-mix(--amber)` | 1 |
| option-chains.html | `rgba(255,84,112,.12) → color-mix(--red)` | 1 |
| option-chains.html | `rgba(255,84,112,.14) → color-mix(--red)` | 1 |
| option-chains.html | `rgba(38,208,160,.13) → color-mix(--green)` | 1 |
| option-chains.html | `rgba(38,208,160,.35) → color-mix(--green)` | 1 |
| option-chains.html | `rgba(91,156,255,.07) → color-mix(--blue)` | 1 |
| option-chains.html | `rgba(91,156,255,.12) → color-mix(--blue)` | 1 |
| option-chains.html | `rgba(91,156,255,.35) → color-mix(--blue)` | 1 |
| option-system.html | `rgba(130,145,168,.15) → color-mix(--muted)` | 1 |
| option-system.html | `rgba(167,139,255,.16) → color-mix(--violet)` | 1 |
| option-system.html | `rgba(255,194,75,.16) → color-mix(--amber)` | 1 |
| option-system.html | `rgba(255,84,112,.10) → color-mix(--red)` | 1 |
| option-system.html | `rgba(91,156,255,.16) → color-mix(--blue)` | 1 |
| option-watchlist.html | `rgba(91,156,255,.34) → color-mix(--blue)` | 1 |
| orb-scanner.html | `rgba(91,156,255,.16) → color-mix(--blue)` | 1 |
| orb-scanner.html | `rgba(91,156,255,.34) → color-mix(--blue)` | 1 |
| quant.html | `#7c8aa0 → var(--muted-2)` | 1 |
| quant.html | `#9fb0c8 → var(--muted-soft)` | 1 |
| quant.html | `#cfe0ff → var(--text-soft)` | 6 |
| readiness.html | `#0f2135 → var(--info-surface)` | 1 |
| readiness.html | `#a6f1dd → var(--up-soft)` | 2 |
| readiness.html | `#b9d7ff → var(--info-soft)` | 1 |
| readiness.html | `#eaf2ff → var(--text-bright)` | 1 |
| readiness.html | `#ffc8d1 → var(--down-soft)` | 3 |
| readiness.html | `#ffe2a0 → var(--warn-soft)` | 2 |
| readiness.html | `rgba(255,194,75,.10) → color-mix(--amber)` | 2 |
| readiness.html | `rgba(255,194,75,.28) → color-mix(--amber)` | 2 |
| readiness.html | `rgba(255,84,112,.10) → color-mix(--red)` | 3 |
| readiness.html | `rgba(255,84,112,.28) → color-mix(--red)` | 3 |
| readiness.html | `rgba(38,208,160,.10) → color-mix(--green)` | 2 |
| readiness.html | `rgba(38,208,160,.26) → color-mix(--green)` | 1 |
| readiness.html | `rgba(38,208,160,.28) → color-mix(--green)` | 1 |
| readiness.html | `rgba(91,156,255,.35) → color-mix(--blue)` | 1 |
| screener.html | `#0d1420 → var(--panel)` | 5 |
| screener.html | `#1a2536 → var(--border)` | 2 |
| screener.html | `#24304a → var(--line-3)` | 5 |
| screener.html | `#5b9cff → var(--blue)` | 3 |
| screener.html | `#7c8aa0 → var(--muted-2)` | 4 |
| screener.html | `#8291a8 → var(--muted)` | 4 |
| screener.html | `#cfe0ff → var(--text-soft)` | 5 |
| screener.html | `#dbe4f0 → var(--text-2)` | 3 |
| screener.html | `rgba(91,156,255,.06) → color-mix(--blue)` | 1 |
| screener.html | `rgba(91,156,255,.16) → color-mix(--blue)` | 1 |
| stock-hl.html | `rgba(255,84,112,.09) → color-mix(--red)` | 1 |
| stock-hl.html | `rgba(255,84,112,.32) → color-mix(--red)` | 1 |
| stock.html | `#070a10 → var(--bg)` | 2 |
| stock.html | `#0d1420 → var(--panel)` | 3 |
| stock.html | `rgba(13,20,32,.52) → color-mix(--panel)` | 1 |
| stock.html | `rgba(13,20,32,.78) → color-mix(--panel)` | 1 |
| stock.html | `rgba(13,20,32,.86) → color-mix(--panel)` | 1 |
| stock.html | `rgba(255,194,75,.04) → color-mix(--amber)` | 1 |
| stock.html | `rgba(255,194,75,.24) → color-mix(--amber)` | 1 |
| stock.html | `rgba(255,84,112,.22) → color-mix(--red)` | 1 |
| stock.html | `rgba(38,208,160,.22) → color-mix(--green)` | 1 |
| stock.html | `rgba(58,208,224,.05) → color-mix(--cyan)` | 1 |
| stock.html | `rgba(58,208,224,.10) → color-mix(--cyan)` | 2 |
| stock.html | `rgba(58,208,224,.12) → color-mix(--cyan)` | 1 |
| strangle-monitor.html | `rgba(167,139,255,.2) → color-mix(--violet)` | 1 |
| strangle-monitor.html | `rgba(255,194,75,.16) → color-mix(--amber)` | 1 |
| strangle-monitor.html | `rgba(255,194,75,.22) → color-mix(--amber)` | 1 |
| strangle-monitor.html | `rgba(255,194,75,.4) → color-mix(--amber)` | 1 |
| strangle-monitor.html | `rgba(255,84,112,.1) → color-mix(--red)` | 1 |
| strangle-monitor.html | `rgba(255,84,112,.16) → color-mix(--red)` | 1 |
| strangle-monitor.html | `rgba(255,84,112,.25) → color-mix(--red)` | 1 |
| strangle-monitor.html | `rgba(255,84,112,.3) → color-mix(--red)` | 1 |
| strangle-monitor.html | `rgba(255,84,112,.4) → color-mix(--red)` | 1 |
| strangle-monitor.html | `rgba(38,208,160,.16) → color-mix(--green)` | 1 |
| strangle-monitor.html | `rgba(38,208,160,.28) → color-mix(--green)` | 1 |
| strangle-monitor.html | `rgba(38,208,160,.4) → color-mix(--green)` | 1 |
| strangle-monitor.html | `rgba(91,156,255,.03) → color-mix(--blue)` | 1 |
| strangle-monitor.html | `rgba(91,156,255,.1) → color-mix(--blue)` | 1 |
| strangle-monitor.html | `rgba(91,156,255,.16) → color-mix(--blue)` | 1 |
| strategy.html | `rgba(255,84,112,.20) → color-mix(--red)` | 1 |
| system-map.html | `#3ad0e0 → var(--cyan)` | 4 |
| two-side.html | `rgba(91,156,255,.34) → color-mix(--blue)` | 3 |
| universe.html | `#cfe0ff → var(--text-soft)` | 1 |
| universe.html | `rgba(38,208,160,.12) → var(--green-dim)` | 1 |
| universe.html | `rgba(38,208,160,.35) → color-mix(--green)` | 1 |
| universe.html | `rgba(91,156,255,.07) → color-mix(--blue)` | 1 |
| universe.html | `rgba(91,156,255,.16) → color-mix(--blue)` | 1 |
| watchlists.html | `#0f2135 → var(--info-surface)` | 1 |
| watchlists.html | `#a6f1dd → var(--up-soft)` | 2 |
| watchlists.html | `#b9d7ff → var(--info-soft)` | 1 |
| watchlists.html | `#eaf2ff → var(--text-bright)` | 1 |
| watchlists.html | `#ffc8d1 → var(--down-soft)` | 2 |
| watchlists.html | `#ffe2a0 → var(--warn-soft)` | 1 |
| watchlists.html | `rgba(255,194,75,.10) → color-mix(--amber)` | 1 |
| watchlists.html | `rgba(255,194,75,.28) → color-mix(--amber)` | 1 |
| watchlists.html | `rgba(255,84,112,.10) → color-mix(--red)` | 2 |
| watchlists.html | `rgba(255,84,112,.28) → color-mix(--red)` | 1 |
| watchlists.html | `rgba(255,84,112,.35) → color-mix(--red)` | 1 |
| watchlists.html | `rgba(38,208,160,.10) → color-mix(--green)` | 2 |
| watchlists.html | `rgba(38,208,160,.26) → color-mix(--green)` | 1 |
| watchlists.html | `rgba(38,208,160,.28) → color-mix(--green)` | 1 |
| watchlists.html | `rgba(91,156,255,.10) → color-mix(--blue)` | 1 |
| watchlists.html | `rgba(91,156,255,.35) → color-mix(--blue)` | 1 |
| watchlists.html | `rgba(91,156,255,.45) → color-mix(--blue)` | 1 |
| writing-board.html | `rgba(255,140,66,.13) → color-mix(--orange)` | 1 |
| writing-board.html | `rgba(91,156,255,.05) → color-mix(--blue)` | 1 |

### 4.2 What is left per page (not a straight mapping)

| page | CSS literals left | colour literals in JS (untouched) |
|---|---:|---:|
| agents.html | 8 | 11 |
| ai-report.html | 34 | 0 |
| alerts.html | 2 | 0 |
| ami-feed.html | 1 | 0 |
| ami-signals.html | 1 | 0 |
| big-multiplier.html | 4 | 0 |
| blast-watch.html | 2 | 0 |
| buylow-research.html | 3 | 0 |
| capture.html | 0 | 0 |
| chart-any.html | 11 | 24 |
| dashboard.html | 99 | 23 |
| data-panel.html | 6 | 3 |
| ema-scanner.html | 0 | 0 |
| fno-2x.html | 3 | 0 |
| fno-table.html | 5 | 0 |
| fo-monitor.html | 3 | 0 |
| gamma-blast.html | 5 | 0 |
| greeks.html | 3 | 0 |
| heatmap.html | 27 | 2 |
| help.html | 20 | 0 |
| iv-oi-ema.html | 1 | 0 |
| market-data.html | 5 | 0 |
| master-task.html | 3 | 0 |
| move-watch.html | 1 | 0 |
| news-diagram.html | 0 | 0 |
| news-panel.html | 10 | 0 |
| news-speed.html | 3 | 0 |
| notifications.html | 1 | 0 |
| oi-panel.html | 2 | 0 |
| oi.html | 9 | 0 |
| opt-watch.html | 5 | 0 |
| option-chains.html | 5 | 0 |
| option-system.html | 2 | 0 |
| option-watchlist.html | 0 | 0 |
| orb-scanner.html | 10 | 25 |
| pattern-signals.html | 13 | 12 |
| payoff.html | 10 | 0 |
| pop.html | 0 | 0 |
| quant.html | 19 | 10 |
| readiness.html | 2 | 0 |
| screener.html | 22 | 8 |
| stock-hl.html | 0 | 0 |
| stock.html | 37 | 7 |
| strangle-monitor.html | 3 | 0 |
| strategy.html | 10 | 0 |
| strike-history.html | 11 | 6 |
| system-map.html | 4 | 0 |
| trade.html | 18 | 0 |
| two-side.html | 1 | 0 |
| universe.html | 2 | 0 |
| watchlists.html | 3 | 2 |
| writing-board.html | 1 | 0 |

## 5. Pages

### 5.1 Migrated to v2 (shell + tokens + light theme verified) — 48 (47 existing + home)

agents, alerts, ami-feed, ami-signals, big-multiplier, blast-watch, buylow-research, capture, chart-any,
data-panel, ema-scanner, fno-2x, fno-table, fo-monitor, gamma-blast, greeks, heatmap, help, home (new),
iv-oi-ema, market-data, master-task, move-watch, news-diagram, news-panel, news-speed, notifications,
oi-panel, oi, opt-watch, option-chains, option-system, option-watchlist, orb-scanner, pattern-signals,
payoff, pop, readiness, stock-hl, strangle-monitor, strategy, strike-history, system-map, trade, two-side,
universe, watchlists, writing-board. (alerts.html: tokens/shell/badges only — its redesign is Step 5.)

### 5.2 Shell only, still dark (pending, next round) — 5

> **Update 2026-10-10 night: done.** All five are now v2 (light + dark) — method and measurements in
> docs/231 §5. The table below is the state before that round.

| Page | Why not v2 yet (measured in light at 1440) |
|---|---|
| dashboard.html | 96% of the screen is hard-coded dark panels/tab buttons (99 CSS literals left); the Command page needs its own pass. |
| ai-report.html | Its own dark palette: 84% dark panels in light. |
| quant.html | Dark header + signal blocks (64% dark), 19 literals. |
| screener.html | Dark textarea/region (46%), 22 literals. |
| stock.html | Literal body gradient (`#0b1018`) + dark search box. |

### 5.3 Out of scope (old rail group) — 9

health-dashboard, signal-heatmap, ami-heatmap, chart, charts4, freechart, signals4, command, command-pro
(no shell, no change). login.html is pre-auth and must not show navigation.

## 6. Shell (`public/js/ui-kit.js` + `public/css/app.css`)

* **Include**: `<script src="/js/ui-kit.js?v=20261010"></script>` right after rail.js. On the three badge demo
  pages rail.js + ui-kit.js were moved before the page's first script so `UIKit` exists when the page renders.
* **Top bar** (44px, fixed, left edge = rail width): logo/name (name ≥1700px), tabs HOME `/home.html`,
  SCANNER `/iv-oi-ema.html`, MULTIPLIER `?tab=multiplier`, NEWS DIAGRAM `/news-diagram.html`, RUMOUR RADAR
  `/news-diagram.html?tab=radar`, REVERSAL `?tab=reversal`, HIGH-LOW `/stock-hl.html`, REELS (now `/reels.html`, docs/231; was a disabled span,
  tooltip "not built yet"), ALERTS `/alerts.html`, REPORTS `/help.html`, SETTINGS `/option-system.html`;
  symbol search; IST clock; market status; data dot; theme toggle (disabled with a reason on a non-v2 page).
* **Market status**: from `/api/market-calendar` (config/market-holidays.json): HOLIDAY (name in tooltip) /
  PRE-OPEN 09:00–09:15 / OPEN 09:15–15:30 / CLOSED; weekend = CLOSED. If the list did not load or does not cover
  the year, the label gets a "?" and a dashed border and the tooltip says why — it never guesses a holiday.
* **Data dot**: `/api/ops/health` every 30 s (not while the tab is hidden): OK = green, ATTENTION = amber,
  unreachable = red, not loaded / older than 2 min = grey. Tooltip carries the reason and failing checks.
* **Layout contract**: the bar sets `window.__agWorkspaceHeaderHeight = 44` (a hook ticker.js already reads),
  so the ticker sits under it and pads the body for both. It publishes `--uik-top-h` / `--uik-bottom-h`; pages
  that size against `100vh` subtract it (chart-any, heatmap, news-panel, oi-panel, opt-watch, screener, stock,
  dashboard `--tk`; system-map body is `border-box`). fit.js was **not** changed: ui-kit re-announces a body
  padding change as a `resize` (a padding change is not a size change, so fit.js would otherwise keep a stale cap).
* **Phone (≤600px)**: tabs hide; bottom bar HOME · SCANNER · NEWS · ALERTS · MORE (58px, every target ≥44px,
  measured); MORE opens a dialog sheet with the rest + theme toggle; Esc closes and returns focus.
* **Keyboard**: `g h` / `g s` / `g m` / `g n` / `g a`; `/` focuses the symbol search (F&O stocks + indices from
  `/api/chart/universe`; ↑/↓/Enter → `/chart-any.html?q=SYMBOL`). Ignored while typing in a field.
* **Accessibility**: role=banner/navigation/search/dialog, `aria-current`, `aria-keyshortcuts`, combobox +
  listbox for search, visible focus ring (`outline 2px var(--info)`), status chip with an aria-label.
* Shell elements are `div`s, not `header`/`nav`, so a page's `header{}` / `nav a{}` rules cannot restyle them;
  the generic `.chip/.up/.dn/.mut` rules in app.css are now scoped to `.ag-app` (iv-oi-ema) for the same reason.

## 7. Trust badges (Step 6)

`UIKit.badge(kind, text?, title?)` → markup. Kinds: `live, stale, final, unverified, info_only, paper,
estimated, lottery, news_against, capital_low, ban, event`. An unknown kind still renders its text (a typo never
hides a warning). `UIKit.staleText(ms)` → "STALE 4m". `UIKit.statsChip({n,pf,win,lo,hi})` →
"n=42, PF 1.31, win 58% (49–66%)", grey with a tooltip when n < 30, "—" for nulls. `UIKit.scoreChip(8,10,'+')`
→ "8/10 +" (≥80% green, ≥50% neutral, else muted). `UIKit.sideChip('CALL'|'PUT'|'WAIT'|other)`.

Demonstrated (same text, same meaning, shared markup):

| Page | Replaced |
|---|---|
| iv-oi-ema.html (`js/iv-oi-ema-view.js`) | side chips → `sideChip` (main table, drawer, reversal board); score → `scoreChip` (tooltip kept); flags LOTTERY / NEWS AGAINST / CAPITAL TOO LOW / STALE → `badge` (STALE now amber, the honesty standard's stale colour, was red); 3× "CAPITAL TOO LOW" chips → `badge('capital_low')` |
| stock-hl.html | header HINDSIGHT · UPPER BOUND (estimated), MINUTE SNAPSHOTS · NOT TICKS (unverified), PAPER / RESEARCH (paper); EXPIRY / EXPIRY-1 flag → `badge('event')` |
| move-watch.html | result-day tags → `badge('event')`; IV "stale" (table + drawer) → `badge('stale')`; snapshot "live" → `badge('live')` |
| home.html | legend of every badge and chip |

## 8. Verification

* Screenshots: `reports/ui/2026-10-10/<page>-<1440|390>-<light|dark>-<before|after>.png` (52 pages before,
  53 after incl. home). "Before" was re-measured by serving the backup files through request interception
  (`UI_SHOTS_OVERRIDE_DIR`), so before and after ran against the same live APIs. Summaries:
  `before-summary.json`, `after-summary.json`, `compare.json`.
* Measurement lesson: a tab that is not in front gets no `requestAnimationFrame`, so fit.js never re-measures and
  a page that fits reads as scrolling (iv-oi-ema: 111px in a background tab, 0px in front). `tools/ui-shots.js`
  now measures one tab at a time, in front.
* Scroll at 1440 (attempted, not read): **no page that did not scroll before scrolls now**, except
  dashboard.html, which scrolls by design ("the PAGE scrolls instead", its own comment) and measured 0–40px
  before (data-dependent) and 84px after. stock-hl.html went 0→26px and was fixed (time strip 100→74px on
  screens ≤960px tall; 0px after). Pages that already scrolled scroll exactly 44px more (the bar) — e.g.
  fno-2x 4484→4528.
* Console: no new errors. The only errors are a missing `/favicon.ico` and `/api/opthl-archive` 404 on the
  dashboard (backend, pre-existing). system-map.html at 390px had 56 SVG "negative height" errors before; now 0
  (negative width/height drawn as 0).
* Light contrast (screening: text under 3:1 against the painted background): migrated pages 0–7, except
  oi-panel 19, universe 21, strategy 22 — all are the owner's green `#16a34a` on a green tint at 2.7–2.95:1.
  Recorded, not hidden: if the owner wants ≥3:1 there, the fix is one token (`--green` light → `#15803d`).
  **Applied 2026-10-10 night (docs/231 §5): all three → 0; green words 4.50–5.02:1.**
* Functional (headless Edge): theme toggle flips and persists; "/" focuses search, "RELI" → RELIANCE → Enter
  opens `/chart-any.html?q=RELIANCE`; `g s` opens the scanner; RUMOUR RADAR tab lit on `?tab=radar`; an old page
  stays dark with no bar; phone bottom bar visible, More sheet 7 items, min target 44px, Esc closes; 0 page errors.

## 9. Files

New: `public/js/ui-kit.js`, `public/home.html`, `tools/ui-shots.js`, `tools/ui-token-drift.js`, this doc.
Changed: `public/css/tokens.css`, `public/css/app.css`, `public/js/rail.js` (Home entry), `public/js/iv-oi-ema-view.js`,
`public/js/system-map.js` (clamp), 52 pages, `.dockerignore` (+`reports/ui`: 39 MB of screenshots pushed the
docker build context over its 40 MB test limit). Backups: `backups/ui-step1_2026-10-10/` (mirror paths).
Note for WORKLOCK: the two new `tools/ui-*.js` files are UI measurement tools created before WORKLOCK.md
existed; S1 owns `tools/` — move or keep at S1's call.

## 10. Next round

1. Dashboard, ai-report, quant, screener, stock → v2 (their literal palettes).
2. Old rail group pages (if the owner wants them migrated rather than retired).
3. Step 3 home page (replace the placeholder), Step 4 symbol drawer (search currently opens chart-any).
4. Optional: `--green` light `#15803d` if ≥3:1 is required for green words on tints.
