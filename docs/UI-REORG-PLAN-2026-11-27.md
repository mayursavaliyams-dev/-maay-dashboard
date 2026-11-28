# UI re-organisation plan — 2026-11-27 (owner: "organise everything, join what can be joined, every option visible, Dhan news everywhere")

## Measured today
- 92 rail entries over 90 pages. Rail already folds them into 16 hubs + 5 singles (commit 9a084d27c).
- 567 server routes. Only one page is broken: `ema-vix-forward.html` (its module `ema-vix-forward.js` is absent → 404).
- 7 retired pages, `freechart` old, `buylow-research` not wired.
- 16 groups of pages show the same data or the same subject (table below).
- 12 pages already use the shared stock link → they show the Dhan news chip automatically (news-chip.js, commit 567d1f59c).
- About 18 more pages list stock symbols as plain text → they need `agNews.chip(sym)`.

## Target: one lane per kind of data (parallel, not mixed)

| Lane (hub) | What it answers | Pages joined as tabs |
|---|---|---|
| 1 Market now (Home) | What is the market doing | home, outlook, market-clock |
| 2 Index options | NIFTY / SENSEX chain and trade | dashboard, heatmap, dhan-live-options, oi, strike-history, capture, pattern-signals |
| 3 Index option tools | Build / price a trade | greeks, payoff, pop, strategy |
| 4 Stock options — tables | Every F&O stock and contract | opt-watch (2940), fno-table, option-chains, option-watchlist, watchlists, fo-lots |
| 5 Stock one-side | Which stock is running one way | live-edge (+early915 inside it), one-side-coverage, stock-hl |
| 6 Scanners | Who fired, when | ema-scanner, orb-scanner, iv-oi-ema, fno-2x, blast-watch, two-side, writing-board, move-watch, big-move-watch |
| 7 Alerts | What reached me | alerts, notifications, fo-monitor |
| 8 News | What was said, about whom | dhan-news (first), news-radar, all-stock-news, news-ai, event-board, results-watch, rss-feeds, news-panel, news-diagram, news-speed |
| 9 Paper engines | What the bot "traded" | all-trades (first), stock-paper, gamma-blast, strangle, quant, trade |
| 10 Evidence | Does it work | scorecard (first), verify-panel, stock-weekly-backtest, gap-ema-study, best-of-best, big-multiplier, discovery, buylow-research |
| 11 Stock & screeners | Fundamentals / screens | stock, universe, screener, fno-suite, market-data |
| 12 Bot status | Is the bot healthy | master-task, bot-readiness, bot-audit, readiness, system-map, data-panel, data-lake, backfill-board |
| 13 AI / Help / Old | | agents, ai-agent, ai-report · help, glossary · retired pages |

Rule: nothing is deleted; every old URL keeps working; each hub remembers its last tab.

## Data flow (what feeds what)
```
Dhan WebSocket pool (5 × 5,000)  ─► tick archive / ws-bars ─► ema-scanner · oneside · blast-watch · stock-hl · opt-watch
Dhan REST (quote, chain, history) ─► option-chains · fno-table · dashboard · oi-panel · iv-oi-ema
Dhan Pro (new):  News ─► dhan-news.json ─► News lane + 📰 chip on every stock row
                 Market Movers ─► (planned) movers lane in scanners + alert "who is running"
                 CAS pre-open ─► (planned) 09:00–09:08 gap list ─► EARLY 9:15 / one-side
Scanners + alerts ─► Scorecard first-seen ledger ─► alert-capture.json ─► Stock High Low "Bot alert / Buy @ alert"
RSS 8,891 feeds · NSE filings ─► news-radar · all-stock-news · event-db
```

## Owner additions (27-11 evening)
- Rail order follows how the market moves: **World (top) → News → Market (index + stock one-side) → Scanners → Alerts → option tables/tools → Paper → Evidence → Status → Help**.
- **World lane at the very top**: World Clock + new "World Analysis" tab (what the US / Europe / Asia did overnight, and what it means for NIFTY). Source already in the bot: `/api/orb-scanner/global` (global-market.js, Yahoo public prices every 5 min + news rules).
- **World Clock dial**: every world market drawn on the dial; OPEN markets glow with live % change; a CLOSED market shows its final result for the day; while open, an "important" flag when the move exceeds its usual daily move or a matching headline arrives.
- **Import / export on every panel**: one shared button in the rail: PDF (print layout of the current page), CSV per table, JSON; import where lists exist (watchlists, contracts, RSS feeds).

## Extra ideas (Claude)
1. 08:55 **Morning Brief** page + auto PDF: world overnight, CAS gap list, Dhan news for F&O stocks, one-side candidates — one screen before 09:15.
2. **Per-stock day timeline**: news → bot alerts → price/option move on one time axis (shows news → market → scanner in order).
3. 15:45 **End-of-day PDF**: what fired, buy @ alert vs high, scorecard correct / wrong / break-even.

## Order of work (2 market-closed days)
1. DONE today: Dhan news collector + page + chip on all shared stock links; Stock High Low alert time / buy @ alert.
2. News chip on the ~18 plain-text stock pages (live-edge, early915, opt-watch, ema-scanner, iv-oi-ema, fno-2x, blast-watch, alerts, home cards…).
3. Hubs re-cut to the 13 lanes above (rail.js `hub:` + hub.js only; no page rewrite).
4. Market Movers collector (shadow) + tab in the Scanners lane; compare with Stock High Low / alerts.
5. CAS pre-open collector for Monday 09:00 + gap list inside EARLY 9:15.
6. Fix or retire ema-vix-forward.html (module missing).
7. Monday live: measure news first-seen, movers lead time, CAS gap accuracy (Scorecard style: correct / wrong / break-even).
