# Page duplicates & overlaps — audit (S2, 2026-11-29)

Owner 29-11: "badha feature ek-bija sathe mix thai gaya che, amuk double thai gaya che — check karo kon double che;
tab ma je features che e alag ek j kaam kare."

Method (read-only): every rail page (98 live pages); for each one the data routes it reads (/api/… and static
.json, own page scripts included), its title, heading, description and hub; pairs compared by shared data; then each
group read by hand. No page changed by this audit.

## A. Same engine, two pages (true doubles) — merge candidates
| Pages | Shared engine / data | Note |
|---|---|---|
| Payoff · Greeks → P&L | `/api/strategy/payoff` | both build a multi-leg payoff; Greeks adds rupee Greeks |
| Screener · F&O Suite | `/api/screener/run` | F&O Suite = screener + lots + AI on one page |
| Strategy · PoP Seller | `/api/pop/sell` | both place PoP paper sells |
| Morning Brief · World Clock + Pre-open Gap | `/api/orb-scanner/global`, `/preopen-gap.json`, `/dhan-news.json` | Morning Brief re-shows the other two pages' data |

## B. Same question, different engines (parallel pages — the "mix")
| Question | Pages (engines differ) |
|---|---|
| Overview of the bot | Home (24 routes) · Command / dashboard (37 routes) — only 2 shared |
| One stock, everything | Stock 360 · Stock View |
| NIFTY / BANKNIFTY option chain + OI | Index Option Chain (heatmap, `/api/options/snapshot`) · Dhan Live Options (`/api/index-chain/latest`) |
| F&O stock news list | News Panel (all sources) · News Radar (RSS score) · Dhan F&O News (Dhan) · All Stock News (court / fraud / people) · News → Stock (AI) · RSS Feeds (items) |
| Is the news pipeline OK | News Map · News Speed · News Diagram |
| Big move next session | Move Watch · Big Move Watch · Discovery (D1 research) |
| Premium doubled | F&O 2X (vs previous session) · Blast Watch (2× in 15 min) · Gamma Blast (score) |
| EMA 9/21 cross | EMA Scanner · IV·OI·EMA (built on it) · ORB·EMA-X·BTST |
| Paper results | All Trades · Quant Center · Trade · AI Report · AI Agents |
| Bot status / health | Master Task · Bot Progress Report · Readiness · Bot Health Audit (AI) · Data Panel |
| "What comes from where" maps | System Map · Dhan Data Map · News Map · Bot Guide |
| How accurate were the signals | Scanner Scorecard · Day Report · Single-Verify · Best of Best |
| Charts | Any Chart · Pro Chart · Index Diagram |
| Alerts | Alerts · Notifications |
| Buy the low | Buy Low → Sell High (live capture) · Buy Low — measured (research) |

## C. One page, one job (keep as they are)
World Clock & Markets · Outlook · FII / DII OI + Ban · AI Summary · Pre-open Gap · EARLY 9:15 · LIVE EDGE ·
One-Side Tracking · Option Chains 210 · OI Panel (stocks) · OI Analysis (index OI change) · Strike History · Watchlist 2940 ·
My Contracts · F&O Table · F&O Lots · Market Movers · Stock High Low · Two-Side Buy · Writing Board · Patterns ·
Event Board · Impact Chains · Chain Graph · Results Watch · Stock Paper · Stock Universe · Stock Backtest Report ·
Gap + EMA Study · Big Multiplier · Backfill Board · Data Lake · Market Data · Option Settings · Dhan Console ·
Bot Builder · AI Agent · Reel Scripts · F&O Monitor · Strangle · Watchlists · User Manual · Glossary.

## Proposed clean-up (owner decides; nothing deleted — retired pages go to the "Old pages" hub / archive)
1. A — merge the 4 true doubles into one page each (Payoff into Greeks, Screener into F&O Suite, Strategy into
   PoP Seller, Morning Brief as a short summary that links World Clock + Pre-open Gap).
2. B — per question pick ONE main page; the others become tabs of that main page's hub (same data, one entry point)
   or move to "Old pages". Suggested mains: Home · Stock 360 · Dhan Live Options · News → one "News" page with source
   tabs · News Map · Big Move Watch · Blast Watch · IV·OI·EMA · All Trades · Bot Progress Report · System Map ·
   Scanner Scorecard · Pro Chart · Alerts · Buy Low — measured.

## Done 29-11 (owner "A + B karo")
- Rail regrouped: one entry per question (24 groups + 6 direct pages), main page first in its tabs with ★ (hub.js reads
  each hub's `order`). New groups: Bot Maps, News Health, Events & Chains, Premium ×2, EMA Signals, Big Move Next Day,
  Charts, Signal Accuracy. Renamed: Paper Engines → Paper Results, Evidence → Backtests.
- A (true doubles) side by side, main first; the second tab says "same engine as <main> ★" with a link:
  Greeks ★ / Payoff · F&O Suite ★ / Screener · PoP Seller ★ / Strategy · World Clock ★ / Morning Brief.
- Bot Guide stays a direct rail link (help page). Nothing deleted; every page still opens by its own URL.
- To undo: restore backups/s2-tables-20261128/rail.js.pre-regroup.
