# OLD-PAGES — the nine pages in the rail's "Old" group

Written 2026-10-11 by S2 (UI session) for the owner. **Nothing was deleted or moved.** This is an
inventory with a recommendation per page; acting on it is a separate decision.

Source of the list: `public/js/rail.js` lines 141-149 (group `k: 'old'`). rail.js lines 132-140 already name
the replacements. Evidence below was read from the files (read-only grep of `public/` and `server.js`).

## Facts shared by all nine

- None is a v2 page (`data-ui="v2"`), and none loads `/js/ui-kit.js`. So none of them gets the shared null-safe
  formatter (`UIKit.fmt`: null → "—"), the STALE/PAPER badges, the toast, or the light theme tokens.
- All nine load `/js/rail.js?v=20261005-restored`. The last commit that touched any of them was 2026-10-07.
- `server.js` has no route or redirect for any of them. They are served by `express.static("public")`
  (server.js:221) and are mentioned there only in comments.
- None calls `placeOrder` or `/api/order`. command.html and command-pro.html do POST to engine controls
  (details below).

## Per page

| Page | Lines | What it does | Replaced by | Still linked from (outside the rail) | Known honesty problems | Recommendation |
|---|---|---|---|---|---|---|
| health-dashboard.html | 423 | "Connections" status page: `/api/health`, `/api/data-health`, `/api/strangle/status`, `/api/crashes/report` | data-panel.html (rail:58) | readiness.html:100,105,106 (its "fix" links) | `crashes.total\|\|0` (324, 381): when the fetch fails (`.catch(()=>({}))`, 234-237), the page shows "0 crashes" with a green OK. Same with `openPositions?.length\|\|0` (319). No STALE label. | **MIGRATE links, then RETIRE-later.** First point the readiness.html links at data-panel.html (S2 job) |
| signal-heatmap.html | 1630 | Strike heatmap and confluence board: chain, PCR, max pain, master-signal, AmiBroker, breakouts, EMA stack, H/L accuracy | ami-signals.html + ami-feed.html (rail:80-81) | dashboard.html:1610 (`agLinks.inst(…,'signal-heatmap.html')`); signals4.html:166,201 | PoP is already fixed: "≥99%" cap and "—" when unknown (629-633). Still open: 49 uses of `\|\|0`, e.g. `Number(leg?.high\|\|0)` (638-640), and a hard-coded `ALGO_API_BASE='http://127.0.0.1:8091'` (598, PROMPT Part B line 82) | **MIGRATE to v2** while dashboard.html still links here. Otherwise move the heatmap into ami-signals and repoint the dashboard link |
| ami-heatmap.html | 901 | AMI signal and position view with a PoP heatmap: `/api/amibroker/{last-signal,position,signals}`, `/api/options/snapshot`, `/api/hl-alerts` | ami-signals / ami-feed | readiness.html:104 | **`popBadge` prints `p.toFixed(0)%` with no cap (529), so a far-OTM strike shows a bare "100%".** This breaks PROMPT Part B #2 and line 111. It also uses `parseFloat(…)\|\|0` on AMI fields (454-461) and `spot…\|\|0` / `atm\|\|0` (554-555), so a missing target, strike or price shows as 0 (28 uses of `\|\|0`). It does have a stale dot (469-471) | **RETIRE-later.** If it stays, fix it first: cap at "≥99%" (UIKit.fmt.pop) and stop showing a missing value as 0 |
| chart.html | 525 | Index chart (lightweight-charts) with patterns, chain and strike chart: `/api/chart-patterns`, `/api/option-chain-full`, `/api/strike-chart` | chart-any.html | No live link (only comments in chart-any.html:135 and links.js:9) | `r.ce?.oi\|\|0` (317-326): missing OI shows as 0. Strategy SL/TP uses `\|\|0` (467) | **RETIRE-later** (nothing links to it; chart-any does everything it does) |
| charts4.html | 208 | 2×2 Highstock grid: `/api/chart-patterns` | chart-any.html (+ the shared chart drawer) | chart.html:186 (an old page linking to another old page) | None found | **RETIRE-later.** Keep it only if the owner uses the 2×2 grid; chart-any has no 4-up layout |
| freechart.html | 68 | An iframe of the external thefreechart.com. No /api calls | chart-any.html | none | It is a third-party embed with **zero Indian instruments** (memory: never call it an options chart). The rail labels it "FX", which is correct | **KEEP as-is, or RETIRE-later.** It is harmless and honestly labelled |
| signals4.html | 234 | Four engine tables: `/api/pattern-signals`, `/api/oi-signals`, `/api/early-signals`, `/api/orb-signals`, `/api/confirmed-signals` | orb-scanner.html, ema-scanner.html, pattern-signals.html | none | `Number(v\|\|0)` in money/lakh formatting (112, 115) and `confidence\|\|0` (132): a missing value shows "₹0" or "0%" | **RETIRE-later** |
| command.html | 1184 | "Mission Control", about 22 endpoints (bot status, P&L, position, signal, trend, chain, strangle, EOD…) | dashboard.html ("Command", rail:51) | command-pro.html:254 ("Classic command"); trade.html:287 ("Command center") | **Worst page.** It has a "DEMO fallbacks" block (628-929) built on `Math.random` (629) with hard-coded spots (630). Any failed or slow fetch (3.5 s timeout, 606) silently swaps in invented signal, confidence, trend, chain, P&L, position, gamma, EMA, PCR, OI and EOD values. The only marker is the chip text "PAPER·DEMO" (1116), and `demoTrend` (759) does not even set that. Fake log lines are seeded on load (964-972: "Risk guard sweep: all limits green"). Bot start/stop and auto-trade POST without a confirm (1135-1142). 15 uses of `\|\|0` | **RETIRE-later — highest priority.** Until then, repoint trade.html:287 to dashboard.html. The demo block must never be migrated |
| command-pro.html | 492 | Compact command page: NIFTY/SENSEX, EMA stack, gamma-blast, health, bot status, P&L | dashboard.html | none | `inr(n)` uses `Number(n)\|\|0` (272) and `todayPnlAbs\|\|0` (390): a missing P&L shows "+₹0". It POSTs auto-trade (400, behind a confirm) and `/api/risk/emergency-stop` (407). It has PAPER/LIVE labels and no random data | **RETIRE-later** |

## What to do first (when the owner says so)

1. **Repoint the live links that lead into old pages.** None of these needs a backend change:
   - readiness.html:100,104,105,106: health-dashboard / ami-heatmap → data-panel.html / ami-signals.html
   - trade.html:287: command.html → dashboard.html
   - dashboard.html:1610: signal-heatmap → ami-signals (only if the heatmap view is not needed)
2. **command.html** is the only page that invents numbers (`Math.random`) when a fetch is slow. It should be the
   first page retired. Retiring it here means taking it out of the rail and making it a stub that links to
   dashboard.html. It does not mean deleting the file without the owner's word.
3. **ami-heatmap.html** still shows a bare "100%" PoP. Fix it or retire it.
4. PROMPT-FULL-UI-UPDATE.md Part B cites line numbers that have drifted (`ami-heatmap.html:469/571`,
   `signal-heatmap.html:538/541/1097`). The current lines are the ones in the table above.
