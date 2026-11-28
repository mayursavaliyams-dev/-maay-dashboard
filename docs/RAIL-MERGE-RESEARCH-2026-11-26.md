# Side-rail merge research — 2026-11-26

The owner wants connected side-rail pages joined, so there is less scrolling and fewer pages to open.

Measured in `public/js/rail.js`:
- There are **98 entries** across 9 groups:

  | Group | Entries |
  |---|---|
  | Live | 15 |
  | Stock | 16 |
  | Options | 30 |
  | Charts | 1 |
  | Engines | 10 |
  | Data | 8 |
  | Research | 9 |
  | Learn | 3 |
  | Old | 9 |

- "Best of Best" is listed **twice** (a bug).
- AMI Signals and AMI × Bot are still in Options, although AmiBroker has been disabled (HTTP 503) since 08-11.
- There is no page-visit log, so the merges below are grouped by subject, not by usage.

## Proposal: 98 → about 30 entries (9 "hub" pages with tabs)

A hub is one rail entry. Inside it, a tab strip loads the existing pages unchanged (iframe or link). No page is rewritten or deleted, and every old URL keeps working.

| New hub (rail entry) | Pages joined as tabs | Before → after |
|---|---|---|
| **Home** | Home, Command (dashboard), Outlook, Market Clock | 4 → 1 |
| **Bot Status** | Master Task, Bot Progress Report, Bot Health Audit, Readiness, System Map, Data Panel | 6 → 1 |
| **Alerts** | Alerts, Notifications | 2 → 1 |
| **News** | News Panel, News Diagram, News Radar, RSS Feeds, All Stock News, News → Stock (AI), Event Board, Results Watch, News Speed | 9 → 1 |
| **One-Side** | LIVE EDGE, EARLY 9:15, One-Side Tracking | 3 → 1 |
| **Stock** | Stock View, Stock Paper, Stock Universe, ProPicks | 4 → 1 |
| **Option Chain & OI** | Option Chains 210, Index Option Chain, Dhan Live Options, OI Analysis, OI Panel, Strike History | 6 → 1 |
| **Tables** | F&O Table 210, Watchlist 2940, My Contracts, F&O Lots, Screener, F&O Suite, Market Data | 7 → 1 |
| **Scanners** | ORB·EMA-X·BTST, EMA 9/21, EMA+VIX, IV·OI·EMA, Patterns, F&O 2X, Two-Side, Blast Watch, Writing Board, Move Watch, Big Move Watch, Stock High Low | 12 → 1 |
| **Option Tools** | Greeks → P&L, Payoff, PoP Seller, Buy Low → Sell High, Buy Low measured | 5 → 1 |
| **Paper Engines** | All Trades, Gamma Blast v2, Strangle, Quant Center, F&O Monitor | 5 → 1 |
| **AI** | AI Agents, AI Agent, AI Report | 3 → 1 |
| **Evidence** | Strategy, Strategy Guide, Best of Best, Single-Verify, Big Multiplier, Discovery, Stock Backtest Report, Gap + EMA Study | 8 → 1 |
| **Data** | Data Lake, Backfill Board, Index Diagram, Data Honesty | 4 → 1 |
| **Help** | User Manual, Glossary, What Is In The Bot | 3 → 1 |
| **Old pages** | 9 retired/old pages + AMI Signals + AMI × Bot (Ami disabled) | 11 → 1 |

Entries that stay on their own:
- Trade
- Any Chart
- Option Settings
- Watchlists
- Reel Scripts

The rail becomes 16 hubs plus 5 single entries, **21 entries in total**. That fits on one screen without scrolling. Each hub remembers its last tab.

## Rail improvements (independent of the merge)

1. **Search box** at the top of the rail. Type "oi" or "news" and the page list is filtered.
2. **★ Pin**: the owner's 5–8 favourite pages always show at the top.
3. Remove the duplicate "Best of Best" row.

Note: 2026-10 the owner asked for an always-open rail, so groups are **not** collapsed in this proposal. Hubs reduce scrolling instead.

## Steps (S2 = UI lane), each with ui-shell / ui-* tests, no server.js change, no restart needed

| Step | Work | Risk |
|---|---|---|
| 1 | Quick wins: remove the duplicate row; move AMI × 2 into Old; collapse Old into one link; add the search box | very low |
| 2 | Shared `hub.js`: tab strip + iframe + remember the last tab (per hub, in localStorage) | low |
| 3 | Build the 16 hubs one by one; the rail lists hubs; old URLs still open directly | low |
| 4 | 1 week of use, then the owner decides which tabs inside hubs can go to Old | owner decision |

`test/ui-shell.test.js` asserts that every page stays reachable. Hub tabs must keep each page reachable (the test needs the hub map).
