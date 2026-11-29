# UI Table Standard v1 — research + audit (S2, 2026-11-28)

Owner 28-11: "table koik aam jaay, koik aam jaay, scrolling ma issue — research karo, pachhi table-wise 1 by 1 sudharo".

## 1. Measured today (headless Edge, every rail page, 1440 px and 390 px)
| | Desktop 1440 | Phone 390 |
|---|---|---|
| Pages with tables / tables | 75 / 165 | 72 / 164 |
| Tables that scroll sideways | 19 | 41 |
| Tables cut off (no way to see the rest) | 0 | 4 |
| Whole page wider than the screen | 0 | 3 (all-stock-news +700 px, verify-panel +154, news-ai +13) |
| Inner up/down scroll boxes | 0 (owner rule 10-12 holds) | 0 |
| Tables with > 100 rows | 15 | 10 |
| Columns: median / max | 6 / 38 | 6 / 38 |

Widest on desktop: iv-oi-ema (38 cols, +2,265 px), fno-table (30, +1,153), stock-hl (17, +1,135), option-chains (16, +849),
all-trades (+547), opt-watch (+535), orb-scanner (3 tables), oi-panel, two-side, one-side-coverage.
Longest pages: opt-watch 312 screens, writing-board 190, trade 37, discovery 36, rss-feeds 27, capture 23.
Worst on phone: orb-scanner (6 of 7 tables sideways), blast-watch, all-stock-news, ema-scanner, data-panel, news-speed.

What already exists (and is the fix): `public/js/ui-table.js` (sticky header + sticky first column, column chooser with
defaults, density, quick filter, phone CARDS, virtual rows for huge lists) and `public/js/fit.js` (JS sticky header for
sideways boxes + one floating sideways bar). The problem is uneven use: each page builds its table differently.

## 2. What good table sites do (research)
- Header row always visible while scrolling down; the identifier column (Stock / Strike) pinned while scrolling sideways
  (NN/g mobile tables; LogRocket data-table guide; Chrome "responsive table" guide; Morningstar design system).
- Sideways scroll only when comparing many columns, with a visible cue (cut-off column / edge shadow); avoid it on long
  tables — users get lost (Chrome guide, uxdesign.cc).
- Phone: do not squeeze a 15-column table — stacked cards with the key numbers, tap to see the rest (NN/g, Chrome guide).
- Column priority: few default columns, the rest in a "Columns" chooser / presets (TradingView-screener style).
- Very long lists: render only the rows near the screen (virtualization, TanStack Virtual) or "show more".
- CSS sticky header breaks inside an `overflow-x:auto` box (it sticks to the box, not the page) — known browser rule;
  answer = JS sticky header or a box with its own height. Owner rule forbids inner up/down boxes → JS header (fit.js).

## 3. The standard (every data table)
1. **One helper:** every table goes through `UIKit.table` (ui-table.js). No page-made sticky/scroll CSS.
2. **Desktop fits the screen:** at 1440 px a table shows ≤ 12 default columns, no sideways scroll; extra columns sit
   in the Columns chooser (with named presets for the 15–38 column tables).
3. **Pinned:** header row (JS, works with page scroll) + first column (Stock / Strike).
4. **Phone ≤ 600 px:** cards — title, score, side, 3 key numbers, tap = all columns. Never sideways, never wider page.
5. **Long lists:** > 100 rows → first 50 + "Show 50 more" (or virtual rows for live feeds); page ▲ ▼ buttons (done 27-11).
6. **Numbers:** right-aligned, same digits width, null = "—", green/red only for direction.
7. **Same place for tools:** filter, sort, Columns, density, CSV — one toolbar above the table.
8. **Check per page:** audit script (0 sideways at 1440, 0 cut-off / 0 wider page at 390) + screenshots before/after.

## 4. Order (1 by 1, most damage first)
| # | Page | Why first |
|---|---|---|
| 1 | all-stock-news, verify-panel, news-ai | phone page wider than the screen / table cut off |
| 2 | option-chains | 16 cols, +849 px, used every day |
| 3 | opt-watch | 312 screens long |
| 4 | one-side-coverage, live-edge, ema-scanner | daily live pages |
| 5 | iv-oi-ema, fno-table, stock-hl | 17–38 columns → presets |
| 6 | all-trades, oi-panel, two-side, writing-board | wide / 190 screens |
| 7 | orb-scanner, blast-watch, data-panel, news-speed, gamma-blast | phone sideways |
| 8 | the rest (audit list) | |

Sources: NN/g "Mobile tables" (nngroup.com/articles/mobile-tables); Chrome "Responsive tables"
(developer.chrome.com/docs/modern-web-guidance/guides/ui-atoms/responsive-table); LogRocket "Data table design best
practices"; uxdesign.cc "How to design data tables for phones"; Morningstar design system "Responsive data tables";
TanStack Table/Virtual docs; freeCodeCamp forum + taniarascia.com on sticky headers inside overflow boxes.

## 5. Progress
- **#1 DONE 28-11** all-stock-news, verify-panel, news-ai: 0 px sideways at 390 and 1440 (was +700 / +154 / +13).
  all-stock-news: 27 HTML attributes had curly quotes since 24-11 (commit 48ae2db52) - the id "rows" was not found,
  the page stayed on Loading for 4 days; fixed, 154 stocks / 476 stories load again.
  verify-panel: phone rows = labelled cards; "failed=[object Object]" now lists the stocks (ACUTAAS, APARINDS: no Dhan securityId).
  news-ai: phone cells wrap long words, headers whole. Guard test: test/ui-table-standard.test.js (no curly-quoted attributes anywhere).
- Next: #2 option-chains.
- **#2 DONE 29-11** option-chains: was +849 px sideways AND the table sat in the 380 px news column (the shared table
  toolbar took the left grid column — fixed for every page in app.css: `.uit-bar.uit-bar-own{grid-column:1/-1}`).
  Simple view 16 → 11 columns: Call / Put pairs in one cell (C on top, P below), "Read at / next" only in Full; news
  panel 300 px; cost / change stacked; Biggest-X contract wraps. Measured with sample rows: 0 px sideways at 1440 / 390.
  Real rows not seen yet (Sunday, nothing read) — check Monday.
- Next: #3 opt-watch (312 screens).
- **#3 DONE 29-11** opt-watch: 2,948 rows were one page (312 screens desktop / 438 phone) → pages of 100 (50 / 200 / all
  on choice, remembered), Prev / Next / first / last above and below the table, back to page 1 on a new search / tab /
  sort; a live tick keeps the page. Desktop: 6 rarely used columns (Prev close, UCL, LCL, 52W H/L, Avg) start hidden in
  Columns → 13 columns fit 1440 (was +535 px). Measured: 7.8 screens desktop, 15.7 phone; 0 px page sideways.
- Next: #4 one-side-coverage, live-edge, ema-scanner.
- **#4 DONE 29-11** one-side-coverage: 13 → 9 columns (Open/High/Low ફરક + bot's last minute = one small line under
  ભાવ ચકાસણી), was +180 px at 1440 → 0; pages of 100 (50 / all) → 13.5 → 6.9 screens. live-edge already fit (0 px).
  ema-scanner phone +541 px → 0: shared mobile-fit rule — a phone table with no data rows hides its header
  (weekend / pre-open empty tables everywhere). Full audit now: phone sideways tables 41 → 21, cut-off 4 → 0, pages
  wider than the phone 3 → 0. (Desktop "cut-off" 2 = chart library internals on pro-chart / chart-any, not data tables.)
- Next: #5 iv-oi-ema (38 cols), fno-table (30), stock-hl (17) → column presets.
- **#5–#8 DONE 29-11 (owner "have total kam puru karo") — shared rules instead of page-by-page patches:**
  1. ui-table.js **auto-fit** (desktop): a table wider than its box hides its rightmost non-sticky columns until it fits;
     chip "+N columns hidden to fit" opens the Columns chooser; the viewer's own column choice always wins (stored), a
     column whose hiding does not narrow the table stays. (all-trades had `min-width:1240px` — removed.)
  2. ui-table.js **row pages**: a table over 150 rows shows 100 per page (50 / 200 / all, remembered), also in the pool
     (virtual) mode; filter / sort go back to page 1.
  3. mobile-fit.js **phone**: width measured against the table's own box; 1 real row is enough for cards; pages without
     the shared kit get light CSS cards (cell label + value); a page's own helper tables get the card CSS too.
     3-column CE | strike | PE ladders (heatmap, dhan-live-options) stay ladders on purpose; `data-no-tools` respected.
  Full audit 105 pages (28-11 → 29-11): desktop sideways 19 → 1 (iv-oi-ema fits after it settles), pages > 20 screens
  9 → 0; phone sideways 41 → 20 (several were mid-load; re-measured: home +32 grid, option-system +99, dhan-data
  data-no-tools, 2 ladders), cut-off 4 → 0, pages wider than the phone 3 → 0.
  Long pages: writing-board 137.8 → 10.3 screens, all-stock-news 48.7 → 14.6, rss-feeds 26.8 → 13.5, capture 23.4 → 4.8,
  stock-hl 22.2 → 9.5. Not checked with live market rows yet (Sunday).
