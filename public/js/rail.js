/* ═══════════════════════════════════════════════════════════════════════════
   ANTIGRAVITY — shared left rail.  Drop-in: <script src="/js/rail.js"></script>

   WHY THIS FILE EXISTS
     The page list used to be hand-copied into every page's own <nav>. Twenty
     pages, twenty copies, each slightly different — which is how capture.html and
     greeks.html shipped reachable from nothing. Adding a page now means one line
     in PAGES below, and every page that includes this script gets it.

   WHY IT IS FULLY OPEN  (2026-08-24)
     The tabbed rail hid pages inside subjects. The owner asked for every section
     to be visible at once: no "inside", no category click before opening a page.
     The rail is therefore an always-open grouped index. It may scroll as a rail,
     but no page is hidden behind a selected tab.

   It injects its own CSS and its own markup, and sets the body offset inline so a
   page's existing body rule cannot fight it. It reads nothing and writes nothing
   except the collapse preference, so it is safe on every
   page including the read-only research ones.
   ═══════════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  /* agCatch (PERF-DEBT T23): no catch in this file is silent. agCatch(tag, e) counts the failure in
     window.agCatch.counts and console.warns it (first time, then at most once per 10 min per tag: the
     server.js _noteCatch pattern). agCatch(tag, e, why) counts it WITHOUT a console line, only for a
     failure that is expected and harmless; `why` says so in code and is kept with the count. */
  var agCatch = window.agCatch || (function () {
    var f = function (tag, e, why) {
      var r = f.counts[tag] || (f.counts[tag] = { n: 0, last: '', why: why || null, warnedAt: 0 });
      r.n++; r.last = String((e && e.message) || e).slice(0, 200);
      if (!why && (r.n === 1 || Date.now() - r.warnedAt >= 600000) && typeof console !== 'undefined') {
        r.warnedAt = Date.now(); console.warn('[caught] ' + tag + ': ' + r.last + ' (x' + r.n + ')');
      }
    };
    f.counts = {}; window.agCatch = f; return f;
  })();
  if (window.__agRail) return;                 // never inject twice
  window.__agRail = true;

  /* ── the tabs. Order is the order they appear. ────────────────────────────── */
  var TABS = [
    { k: 'live',     i: '⌂',  t: 'Live' },
    { k: 'stock',    i: '📊', t: 'Stock' },
    { k: 'options',  i: '⛓',  t: 'Options' },
    { k: 'charts',   i: '📈', t: 'Charts' },
    { k: 'engines',  i: '🤖', t: 'Engines' },
    { k: 'data',     i: '🗄',  t: 'Data' },
    { k: 'research', i: '🔬', t: 'Research' },
    { k: 'learn',    i: '📖', t: 'Learn' },
    { k: 'old',      i: '🗃', t: 'Old' }
  ];

  /* ── the ONE list. Add a page here and it appears everywhere. ───────────────
        `k` is the tab it belongs to. A page with no `k`, or with a `k` naming no
        tab, is shown under Live rather than disappearing — an unreachable page is
        the failure this file exists to prevent, and a typo in a tab key must not
        be able to cause one. */
  var PAGES = [
    /* LIVE — what is happening now, and whether we are actually connected.
       Health sits here rather than in its own group because the connection state
       is the first thing you need when the dashboard looks wrong: the question
       "is this number stale?" is answered by the feed, not by the number. */
    { h: '/home.html',             i: '🏠', t: 'Home',           k: 'live', s: 'Overview', hub: 'home' },      // UI Step 3 (docs/232): market, signals, hits, news, buzz, health, paper P&L, risk, events
    { h: '/outlook.html',          i: '🌏', t: 'Outlook',        k: 'live', s: 'Overnight world → NIFTY · info only', hub: 'world' }, // docs/227 + docs/234: overnight world → NIFTY gap lean, measured record
    { h: '/master-task.html',      i: '✅', t: 'Improvement Task',    k: 'live', s: 'What to improve next · from the alert report', hub: 'status' },
    { h: '/bot-readiness.html',    i: '📋', t: 'Bot Progress Report', k: 'live', s: 'સ્થિતિ · ડેટા · બાકી કામ', hub: 'status' },
    { h: '/bot-audit.html',        i: '🩺', t: 'Bot Health Audit (AI)', k: 'live', s: 'રોજ 18:30 · 🔴🟡🟢', hub: 'status' },
    { h: '/dashboard.html',        i: '⌂',  t: 'Command',        k: 'live', hub: 'home' },
    { h: '/system-map.html',       i: '🗺', t: 'System Map',     k: 'live', s: 'Pages · engines · data', hub: 'maps' },
    { h: '/dhan-data.html',        i: '🔌', t: 'Dhan Data Map',  k: 'live', s: 'Dhan માંથી શું આવે · ક્યાં જાય', hub: 'maps' },
    { h: '/alerts.html',           i: '🔔', t: 'Alerts',         k: 'live', s: '2X · 5X first', hub: 'alerts' },
    { h: '/notifications.html',    i: '✉', t: 'Notifications',  k: 'live', s: 'Inbox', hub: 'alerts' },
    { h: '/news-panel.html',       i: '📰', t: 'News Panel',     k: 'live', s: 'All sources 24×7', hub: 'news' },
    { h: '/news-diagram.html',     i: '🕸️', t: 'News Diagram',   k: 'live', s: 'Live · context, not a signal', hub: 'newsops' },
    { h: '/readiness.html',        i: '🛡️', t: 'Readiness',      k: 'live', s: 'Blocked', hub: 'status' },
        { h: '/data-panel.html',       i: '📶', t: 'Data Panel',     k: 'live', s: 'Broker speed', hub: 'status' },
    { h: '/morning-brief.html',    i: '☀️', t: 'Morning Brief', k: 'live', s: '09:15 પહેલાં · દુનિયા · gap · news', hub: 'world', same: '/market-clock.html' },
    { h: '/day-report.html',       i: '🌇', t: 'Day Report', k: 'live', s: 'સાંજે · scorecard · alert→high · movers', hub: 'accuracy' },
    { h: '/nse-positioning.html',  i: '🏦', t: 'FII / DII OI + Ban', k: 'live', s: 'NSE participant OI · MWPL · ban list', hub: 'home' },
    { h: '/market-clock.html',     i: '🌍', t: 'World Clock & Markets', k: 'live', s: 'Live world · news · ⟳ update', hub: 'world' },
    { h: '/bot-guide.html', i: '◇', t: 'Bot Guide', k: 'live', s: 'How the bot works · INFO_ONLY' },
    { h: '/flows.html',            i: '🧩', t: 'Bot Builder', k: 'live', s: 'All tabs · my chains · best chains' },   // owner 29-11
    { h: '/ai-summary.html', i: '🧠', t: 'AI Summary', k: 'live', s: 'Gemini · hourly · day · week', hub: 'ai' },   // owner 28-11 'all day chalvi joie'
    { h: '/trade.html',            i: '💼', t: 'Trade',          k: 'live', s: 'Paper', hub: 'engines' },

    /* STOCK — the equity side, kept apart from the index-option side because the
       instruments, the lot sizes and the strategies have nothing in common. */
    { h: '/stock-360.html',        i: '🔭', t: 'Stock 360',      k: 'stock', s: 'એક stock · ભાવ · સંકેત · ban · news', hub: 'stock' },
    { h: '/stock.html',            i: '📊', t: 'Stock View',     k: 'stock', hub: 'stock' },
    { h: '/stock-paper.html',      i: '▤',  t: 'Stock Paper',    k: 'stock', s: 'Paper · News + OI', hub: 'stock' },
    { h: '/live-edge.html',         i: '⚡', t: 'LIVE EDGE', k: 'stock', s: 'One-side · options · movers · strategies', hub: 'oneside' },
    { h: '/early915.html',           i: '⏱', t: 'EARLY 9:15', k: 'stock', s: '09:15–09:30 · WATCH · info only', hub: 'oneside' },
    { h: '/preopen-gap.html',      i: '⏰', t: 'Pre-open Gap', k: 'stock', s: '09:05–09:16 · gap · buy/sell imbalance', hub: 'oneside' },
    { h: '/one-side-coverage.html', i: '🎯', t: 'One-Side Tracking', k: 'stock', s: 'દરેક F&O શેર · ભાવ ચકાસણી', hub: 'oneside' },
    { h: '/dhan-news.html',       i: '📰', t: 'Dhan F&O News', k: 'stock', s: 'Dhan · sentiment · paste + verify', hub: 'news' },
    { h: '/news-map.html',        i: '🗺', t: 'News Map', k: 'stock', s: 'Sources → engines → panels · missed?', hub: 'newsops' },
    { h: '/news-radar.html',      i: '📡', t: 'News Radar', k: 'stock', s: 'F&O RSS · score 1-10', hub: 'news' },
    { h: '/rss-feeds.html',       i: '📰', t: 'RSS Feeds', k: 'stock', s: 'Add · verify · F&O matches', hub: 'news' },
    { h: '/event-board.html',      i: '🗂', t: 'Event Board', k: 'stock', s: 'મોટા સમાચાર · 3/5 દિવસની ચાલ', hub: 'events' },
    { h: '/impact-chains.html',    i: '🔗', t: 'Impact Chains', k: 'stock', s: 'આ થાય તો આ થાય · backtest', hub: 'events' },
    { h: '/chain-graph.html',      i: '🕸', t: 'Chain Graph', k: 'stock', s: 'track → વિદેશી → ભારત · 2001 થી · મોટી events', hub: 'events' },
    { h: '/all-stock-news.html',   i: '🗞️', t: 'All Stock News', k: 'stock', s: 'Court · Fraud · People', hub: 'news' },
    { h: '/news-ai.html',          i: '🤖', t: 'News → Stock (AI)', k: 'stock', s: 'AI · આગળની તારીખ', hub: 'news' },
    { h: '/universe.html',         i: '🗂️', t: 'Stock Universe', k: 'stock', s: 'Research', hub: 'stock' },
    { h: '/results-watch.html',    i: '📅', t: 'Results Watch',  k: 'stock', s: 'Research', hub: 'events' },
    { h: '/stock-weekly-backtest.html', i: '📈', t: 'Stock Backtest Report', k: 'stock', s: 'Daily 18:30 · છેલ્લાં 5 sessions', hub: 'evidence' },
    { h: '/stock-gap-ema-study.html', i: '↗', t: 'Gap + EMA Study', k: 'stock', s: 'વહેલો signal · ઐતિહાસિક અભ્યાસ', hub: 'evidence' },
    { h: '/backfill-board.html',    i: '⛏️', t: 'Backfill Board', k: 'stock', s: 'Live · 0 Dhan calls', hub: 'data' },

    /* OPTIONS — every page whose subject is a strike, a chain or a Greek.
       These were previously scattered across Live, Research and Charts, so
       comparing OI against a heatmap against a payoff meant crossing three
       groups for pages that all describe the same option chain. */
    { h: '/capture.html',          i: '🎯', t: 'Buy Low → Sell High', k: 'options', hub: 'tools' },
    { h: '/buylow-research.html',  i: '🧪', t: 'Buy Low — measured', k: 'options', s: 'Not wired', hub: 'tools' },
    { h: '/stock-hl.html',         i: '📈', t: 'Stock High Low', k: 'options', s: 'Stock options · day low→high', hub: 'scanners' },
    { h: '/market-movers.html',    i: '🚀', t: 'Market Movers', k: 'options', s: 'Dhan Pro · top volume / OI / price · first seen', hub: 'scanners' },
    { h: '/greeks.html',           i: 'Δ',  t: 'Greeks → P&L',   k: 'options', hub: 'tools' },
    { h: '/oi.html',               i: '🧱', t: 'OI Analysis',    k: 'options', hub: 'chain' },
    { h: '/option-chains.html',    i: '⛓️', t: 'Option Chains 210', k: 'options', s: 'Live', hub: 'chain' },
    { h: '/pop.html',              i: '🎲', t: 'PoP Seller',     k: 'options', hub: 'tools' },
    { h: '/payoff.html',           i: '📐', t: 'Payoff',         k: 'options', hub: 'tools', same: '/greeks.html' },
    { h: '/heatmap.html',          i: '🗺️', t: 'Index Option Chain', k: 'options', s: 'Nifty · BankNifty', hub: 'chain' },
    { h: '/fno-2x.html',           i: '📈', t: 'F&O 2X Scanner', k: 'options', hub: 'premium' },
    { h: '/two-side.html',         i: '⚖️', t: 'Two-Side Buy', k: 'options', hub: 'scanners' },
    { h: '/option-watchlist.html', i: '👁', t: 'My Contracts',   k: 'options', s: 'Hand-picked', hub: 'tables' },
    { h: '/opt-watch.html',        i: '📋', t: 'Watchlist 2940', k: 'options', s: 'Kite-style table', hub: 'tables' },
    { h: '/oi-panel.html',         i: '🧮', t: 'OI Panel',       k: 'options', s: 'Build-up · PCR', hub: 'chain' },
    { h: '/writing-board.html',    i: '✍', t: 'Writing Board',  k: 'options', s: 'CE / PE writing', hub: 'scanners' },
    { h: '/blast-watch.html',      i: '🚀', t: 'Blast Watch',    k: 'options', s: 'Premium ×2 alert', hub: 'premium' },
    { h: '/fno-table.html',        i: '▤',  t: 'F&O Table', k: 'options', s: 'Live · બધા F&O stocks', hub: 'tables' },
    { h: '/orb-scanner.html',      i: '⏱', t: 'ORB · EMA-X · BTST', k: 'options', s: 'Live', hub: 'ema' },
    { h: '/ema-scanner.html',      i: '〽', t: 'EMA 9/21 Scanner', k: 'options', s: 'Stocks 3/5/15m', hub: 'ema' },
    { h: '/ema-vix-forward.html',  i: '📈', t: 'EMA + VIX Forward', k: 'old', s: 'Module missing (ema-vix-forward.js) — not running', hub: 'old' },
    { h: '/iv-oi-ema.html',        i: '⚡', t: 'IV · OI · EMA',  k: 'options', s: 'Score · 2X/5X', hub: 'ema' },
    { h: '/pattern-signals.html',  i: '🕯️', t: 'Patterns',       k: 'options', hub: 'scanners' },
    { h: '/move-watch.html',       i: '📡', t: 'Move Watch',     k: 'options', s: 'Results · IV · OI', hub: 'bigmove' },
    { h: '/big-move-watch.html',   i: '💥', t: 'Big Move Watch', k: 'options', s: 'D1 context · info only', hub: 'bigmove' },   // T255 part 3 (docs/261 §3)
    { h: '/alert-report.html',     i: '📊', t: 'Alert Report', k: 'research', s: 'Every alert: rule · right / wrong · backtest', hub: 'accuracy' },   // owner 29-11
    { h: '/scorecard.html',        i: '🎯', t: 'Scanner Scorecard', k: 'research', s: 'પહેલી વાર · ✅ / ❌ / ➖ %', hub: 'accuracy' },   // owner 26-11: every scanner's first-seen + verified outcome
    { h: '/verify-panel.html',     i: '✅', t: 'Single-Verify',  k: 'research', s: 'Accuracy · data · OI span', hub: 'accuracy' },
    { h: '/best-of-best.html',     i: '🏆', t: 'Best of Best',   k: 'research', s: 'Top evidence · research', hub: 'accuracy' },
    { h: '/fo-lots-display.html',  i: '▦',  t: 'F&O Lots 213',   k: 'options', s: 'Lot sizes · OCT/NOV/DEC 26', hub: 'tables' },

    /* CHARTS — price, drawn. */
    { h: '/chart-any.html',        i: '🕯️', t: 'Any Chart',      k: 'charts', s: 'CE/PE', hub: 'charts' },
    { h: '/pro-chart.html',        i: '📈', t: 'Pro Chart',      k: 'charts', s: 'Indicators · replay · alerts · screener', hub: 'charts' },

    /* ENGINES — the things that decide, as opposed to the things that display. */
    { h: '/agents.html',           i: '🤖', t: 'AI Agents',      k: 'engines', hub: 'engines' },
    { h: '/all-trades.html',       i: '🧾', t: 'All Trades',     k: 'engines', s: 'Paper · every engine', hub: 'engines' },   // P0 2026-10-27 — master view of every paper engine book/ledger
    { h: '/ai-agent.html',         i: '🧠', t: 'AI Agent',       k: 'engines', s: 'Prompt · keys · PAPER', hub: 'ai' },  // P0 2026-10-27 — read-only research runner + AI API keys panel
    { h: '/gamma-blast.html',      i: '⚡', t: 'Gamma Blast v2', k: 'engines', s: 'Paper', hub: 'premium' },
    { h: '/ai-report.html',        i: '▣',  t: 'AI Report',      k: 'engines', s: 'Deep', hub: 'engines' },
    { h: '/quant.html',            i: '⚡', t: 'Quant Center',   k: 'engines', hub: 'engines' },
    { h: '/strangle-monitor.html', i: '🎚️', t: 'Strangle',       k: 'engines', hub: 'engines' },
    { h: '/fo-monitor.html',       i: '📡', t: 'F&O Monitor',    k: 'engines', s: 'Tier B', hub: 'engines' },
    { h: '/news-speed.html',       i: '⏩', t: 'News Speed',     k: 'engines', s: '06:00 report', hub: 'newsops' },
    { h: '/option-system.html',    i: '⚙', t: 'Option Settings', k: 'engines', s: 'All numbers' },

    /* DATA — what was recorded, and how far it can be trusted.
       Separate from Research on purpose: Data is what we HAVE, Research is what
       we CONCLUDE from it. Mixing them is how a gap in the archive turns into a
       backtest result nobody questions. This tab is thin — two pages — and that
       is an honest reflection of the fact that the warehouse has no UI yet, not
       a placeholder to be padded out. */
    { h: '/screener.html',         i: '🔍', t: 'Screener',      k: 'data', hub: 'tables', same: '/fno-suite.html' },
    { h: '/fno-suite.html',        i: '🧮', t: 'F&O Suite',     k: 'data', s: 'Screener · lots · AI', hub: 'tables' },   // owner 2026-10-26 "all feature screener + AI bot"
    { h: '/dhan-live-options.html', i: '⚡', t: 'Dhan Live Options', k: 'data', s: 'Live chain · OI ladder', hub: 'chain' },
    { h: '/dhan-console.html',   i: '🟦', t: 'Dhan Console', k: 'data', s: 'Calls today · ask any stock' },   // owner 29-11
    { h: '/index-diagram.html',    i: '🧭', t: 'Index Diagram',  k: 'data', s: 'NIFTY + SENSEX', hub: 'charts' },
    { h: '/market-data.html',      i: '▦',  t: 'Market Data',   k: 'data', hub: 'tables' },
    { h: '/strike-history.html',   i: '🕘', t: 'Strike History', k: 'data', hub: 'chain' },
    { h: '/data-lake.html',        i: '🗄️', t: 'Data Lake',      k: 'data', s: 'Coverage · history', hub: 'data' },   // T255 part 1 (docs/261 §1)
    { h: '/help.html?doc=stockview', i: '🔎', t: 'Data Honesty', k: 'data', hub: 'data' },

    /* RESEARCH — hypotheses and what the evidence says about them. */
    { h: '/strategy.html',         i: '🧪', t: 'Strategy',       k: 'research', hub: 'tools', same: '/pop.html' },
    { h: '/stock.html?tab=propicks', i: '📊', t: 'ProPicks',     k: 'research', s: 'Research', hub: 'stock' },
    { h: '/watchlists.html',       i: '⭐', t: 'Watchlists',     k: 'research' },
    { h: '/help.html?doc=strategies', i: '🎯', t: 'Strategy Guide', k: 'research', hub: 'evidence' },
    { h: '/big-multiplier.html',   i: '💥', t: 'Big Multiplier', k: 'research', s: '+400% / +2500%', hub: 'evidence' },
    { h: '/reels.html',            i: '🎬', t: 'Reel Scripts',   k: 'research', s: 'Research' },
    { h: '/discovery.html',        i: '🔬', t: 'Discovery',      k: 'research', s: 'D1 · before big moves', hub: 'bigmove' },   // T255 part 2 (docs/261 §2)

    /* LEARN */
    { h: '/help.html',             i: '📖', t: 'User Manual',    k: 'learn', hub: 'help' },
    { h: '/glossary.html',         i: '❓', t: 'Glossary',       k: 'learn', s: 'Every column, defined', hub: 'help' },   // UI Step 9 (docs/232)
    { h: '/help.html?doc=whatsinside', i: '🧭', t: 'What Is In The Bot', k: 'learn', hub: 'help' },

    /* OLD (03-10-2026) — pages whose work a newer page now does. Kept open, not
       deleted: the owner can still reach every one, they are simply out of the
       main list so two pages doing the same job are not mistaken for two answers.
         Connections     → Data Panel (feeds, broker speed, sources)
         Chart / 4 Charts / Free Chart → Any Chart
         4 Engines       → ORB · EMA-X · BTST and the scanners
         Command / Command Pro → Command (dashboard.html)
       RETIRED 2026-10-11 (owner's decision, OLD-PAGES.md): the six entries labelled
       "(retired)" now open a red banner and run no script — no fetch, no timer. */
    { h: '/health-dashboard.html', i: '🩺', t: 'Connections (retired)',   k: 'old', hub: 'old' },
    { h: '/chart.html',            i: '📈', t: 'Chart (retired)',         k: 'old', hub: 'old' },
    { h: '/charts4.html',          i: '▦',  t: '4 Charts (retired)',      k: 'old', hub: 'old' },
    { h: '/freechart.html',        i: '🌐', t: 'Free Chart (old)',    k: 'old', s: 'FX', hub: 'old' },
    { h: '/signals4.html',         i: '✅', t: '4 Engines (retired)',     k: 'old', hub: 'old' },
    { h: '/command.html',          i: '⌂',  t: 'Command (retired)',       k: 'old', hub: 'old' },
    { h: '/command-pro.html',      i: '⌂',  t: 'Command Pro (retired)',   k: 'old', hub: 'old' }
  ];

  /* ── HUBS (owner 26-11-2026, docs/RAIL-MERGE-RESEARCH-2026-11-26.md): connected pages share ONE rail entry.
        The rail shows the hub; /hub.html?h=<id> shows the member pages as tabs (each page unchanged, in a frame).
        Membership is the `hub` field on the PAGES rows above — that list stays the single source of truth, so
        every page is still listed (test/ui-shell.test.js) and every old URL still opens directly. ─────────── */
  /* 27-11 owner order: World on top → News → Market → Scanners (news moves the market, scanners follow) */
  var HUBS = [
    { id: 'world', i: '🌍', t: 'World', k: 'live', s: 'World clock · overnight lean · morning brief', order: ['/market-clock.html', '/outlook.html', '/morning-brief.html'] },
    { id: 'news', i: '📰', t: 'News', k: 'stock', s: 'All sources · Dhan · RSS · court/fraud · AI link', order: ['/news-panel.html', '/dhan-news.html', '/news-radar.html', '/all-stock-news.html', '/news-ai.html', '/rss-feeds.html'] },
    { id: 'home', i: '🏠', t: 'Market', k: 'live', s: 'Home · Command · FII / DII', order: ['/home.html', '/dashboard.html', '/nse-positioning.html'] },
    { id: 'scanners', i: '📡', t: 'Scanners', k: 'options', s: 'Movers · high-low · two-side · writing · patterns', order: ['/market-movers.html', '/stock-hl.html', '/two-side.html', '/writing-board.html', '/pattern-signals.html'] },
    { id: 'alerts', i: '🔔', t: 'Alerts', k: 'live', s: 'Alerts · verified news inbox', order: ['/alerts.html', '/notifications.html'] },
    { id: 'status', i: '📋', t: 'Bot Status', k: 'live', s: 'Progress · tasks · readiness · AI audit · data speed', order: ['/master-task.html', '/bot-readiness.html', '/readiness.html', '/bot-audit.html', '/data-panel.html'] },
    { id: 'oneside', i: '⚡', t: 'One-Side', k: 'stock', s: 'LIVE EDGE · 9:15 · pre-open · tracking', order: ['/live-edge.html', '/early915.html', '/preopen-gap.html', '/one-side-coverage.html'] },
    { id: 'stock', i: '📊', t: 'Stock', k: 'stock', s: 'Stock 360 · view · paper · universe', order: ['/stock-360.html', '/stock.html', '/stock-paper.html', '/universe.html'] },
    { id: 'chain', i: '⛓️', t: 'Option Chain & OI', k: 'options', s: 'Stock chains · NIFTY chain · OI · strike history', order: ['/option-chains.html', '/dhan-live-options.html', '/heatmap.html', '/oi-panel.html', '/oi.html', '/strike-history.html'] },
    { id: 'tables', i: '▤', t: 'Tables', k: 'options', s: 'F&O suite · screener · F&O table · 2940 · lots', order: ['/fno-suite.html', '/screener.html', '/fno-table.html', '/opt-watch.html', '/option-watchlist.html', '/fo-lots-display.html', '/market-data.html'] },
    { id: 'tools', i: '📐', t: 'Option Tools', k: 'options', s: 'Greeks + payoff · PoP + strategy · buy low', order: ['/greeks.html', '/payoff.html', '/pop.html', '/strategy.html', '/buylow-research.html', '/capture.html'] },
    { id: 'engines', i: '🧾', t: 'Paper Results', k: 'engines', s: 'All trades · quant · trade · AI agents · monitors', order: ['/all-trades.html', '/quant.html', '/trade.html', '/ai-report.html', '/agents.html', '/strangle-monitor.html', '/fo-monitor.html'] },
    { id: 'ai', i: '🧠', t: 'AI', k: 'live', s: 'AI summary · research agent', order: ['/ai-summary.html', '/ai-agent.html'] },
    { id: 'evidence', i: '🏆', t: 'Backtests', k: 'research', s: 'Daily backtest · gap + EMA · big multiplier', order: ['/stock-weekly-backtest.html', '/stock-gap-ema-study.html', '/big-multiplier.html'] },
    { id: 'data', i: '🗄️', t: 'Data', k: 'data', s: 'Lake · backfill', order: ['/data-lake.html', '/backfill-board.html'] },
    { id: 'maps', i: '🗺', t: 'Bot Maps', k: 'live', s: 'What comes from where · Dhan data map', order: ['/system-map.html', '/dhan-data.html'] },
    { id: 'newsops', i: '🛰', t: 'News Health', k: 'stock', s: 'Where news comes from · how fast · buzz', order: ['/news-map.html', '/news-speed.html', '/news-diagram.html'] },
    { id: 'events', i: '🗂', t: 'Events & Chains', k: 'stock', s: 'Event board · results · impact chains', order: ['/event-board.html', '/results-watch.html', '/impact-chains.html', '/chain-graph.html'] },
    { id: 'premium', i: '💥', t: 'Premium ×2', k: 'options', s: 'Blast (15 min) · 2X (vs yesterday) · gamma score', order: ['/blast-watch.html', '/fno-2x.html', '/gamma-blast.html'] },
    { id: 'ema', i: '〽', t: 'EMA Signals', k: 'options', s: 'IV · OI · EMA · EMA 9/21 · ORB / EMA-X', order: ['/iv-oi-ema.html', '/ema-scanner.html', '/orb-scanner.html'] },
    { id: 'bigmove', i: '🚀', t: 'Big Move Next Day', k: 'options', s: 'Big move watch · move watch · D1 discovery', order: ['/big-move-watch.html', '/move-watch.html', '/discovery.html'] },
    { id: 'charts', i: '📈', t: 'Charts', k: 'charts', s: 'Pro chart · any chart · index diagram', order: ['/pro-chart.html', '/chart-any.html', '/index-diagram.html'] },
    { id: 'accuracy', i: '🎯', t: 'Signal Accuracy', k: 'research', s: 'Scorecard · day report · verify · best of best', order: ['/alert-report.html', '/scorecard.html', '/day-report.html', '/verify-panel.html', '/best-of-best.html'] },
    { id: 'help',     i: '📖', t: 'Help',              k: 'learn',    s: 'Manual · glossary · what is inside' },
    { id: 'old',      i: '🗃', t: 'Old pages',         k: 'old',      s: 'Retired / superseded' }
  ];
  /* REGROUP 2026-11-29 (owner "A + B karo", docs/PAGE-DUPLICATES-2026-11-29.md): one rail entry per question — the
     hub field on each row above, the main page first via each hub's `order` (★ in hub.js), `same` = a true double. */
  /* tab order = the question's order (main first), then any other member in rail order */
  PAGES.forEach(function (p, i) { p._ri = i; });
  var hubMin = {}, hubOrd = {};
  HUBS.forEach(function (x) { if (x.order) hubOrd[x.id] = x.order; });
  PAGES.forEach(function (p) { if (p.hub && hubOrd[p.hub]) hubMin[p.hub] = Math.min(hubMin[p.hub] == null ? 1e9 : hubMin[p.hub], p._ri); });
  var keyOf = function (p) { if (p.hub && hubOrd[p.hub]) { var o = hubOrd[p.hub].indexOf(p.h); return [hubMin[p.hub], o < 0 ? 999 + p._ri : o]; } return [p._ri, 0]; };
  PAGES.sort(function (a, b) { var x = keyOf(a), y = keyOf(b); return x[0] - y[0] || x[1] - y[1] || a._ri - b._ri; });
  HUBS.forEach(function (x) { x.h = '/hub.html?h=' + x.id; });
  /* hub.js reads the same lists — one source of truth */
  window.agRailData = { pages: PAGES, hubs: HUBS };

  /* Inside a hub frame the member page shows no rail and no ticker of its own: the hub page around it has them. */
  var embedded = false;
  try { embedded = window.self !== window.top && !!window.frameElement && window.frameElement.hasAttribute('data-aghub'); }
  catch (e) { embedded = false; agCatch('rail.embedded', e, 'cross-origin parent: treated as a normal page'); }

  /* Pages deliberately absent from the rail, recorded so their absence is a
     decision rather than an oversight:
       login.html        — pre-auth; the rail must not appear before sign-in
       (command.html and command-pro.html were here; since 03-10-2026 they are
        reachable under Old, superseded by dashboard.html)
     test/ui-shell.test.js asserts this list stays the complete set. */
  var W = 276, WMIN = 64;

  /* localStorage throws in private mode and under some embedded webviews. That is a
     real condition, not something to swallow: the rail still works, the preference
     simply stops persisting, and we stop TRYING rather than throwing on every
     toggle.

     Every catch below assigns to this rather than standing empty. An empty catch
     and a handled one look identical afterwards, which is the whole objection to
     them — and test/perf-budget.js counts them, correctly, whether or not a
     comment sits inside the braces. */
  var storageOk = true;

  /* ── CSS. Self-contained: it must look right on a page that never linked
        tokens.css, so the colours are literal here rather than var()-only. ──── */
  var css = ''
    + '.agrail{position:fixed;left:0;top:0;bottom:0;width:' + W + 'px;z-index:9000;'
    + 'background:linear-gradient(180deg,#08111d 0%,#0a1320 52%,#07101a 100%);'
    + 'border-right:1px solid rgba(91,156,255,.18);display:flex;flex-direction:column;'
    + 'overflow-y:auto;overflow-x:hidden;transition:width .16s ease;box-shadow:14px 0 34px rgba(0,0,0,.22);'
    + 'font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;}'
    + 'html.agrail-min .agrail{width:' + WMIN + 'px;}'
    + '.agrail-top{display:flex;align-items:center;gap:10px;padding:15px 12px 13px;'
    + 'border-bottom:1px solid rgba(255,255,255,.06);position:sticky;top:0;'
    + 'background:rgba(8,17,29,.95);backdrop-filter:blur(12px);z-index:1;}'
    + '.agrail-logo{width:30px;height:30px;border-radius:8px;display:grid;place-items:center;'
    + 'font-size:16px;flex:none;background:linear-gradient(135deg,#3ad0e0,#ffc24b);box-shadow:0 8px 20px rgba(58,208,224,.16);}'
    + '.agrail-name{font-size:11px;font-weight:950;letter-spacing:.3px;white-space:nowrap;'
    + 'overflow:hidden;text-overflow:ellipsis;min-width:0;flex:1;color:#f3f7ff;text-shadow:0 0 18px rgba(91,156,255,.18);}'
    + '.agrail-name b{color:#8fc2ff;font-weight:950;}'
    + '.agrail-actions{margin-left:auto;display:flex;align-items:center;gap:6px;flex:none;}'
    + '.agrail-btn,.agrail-tg{background:#0b1626;border:1px solid rgba(91,156,255,.28);color:#9fb4cf;'
    + 'border-radius:8px;width:28px;height:28px;cursor:pointer;font-size:14px;line-height:1;flex:none;}'
    + '.agrail-btn{display:grid;place-items:center;text-decoration:none;font-size:13px;}'
    + '.agrail-btn:hover,.agrail-tg:hover{color:#ffffff;border-color:#3ad0e0;background:#0f2135;}'
    + '.agrail-btn:focus-visible,.agrail-tg:focus-visible{outline:2px solid #5b9cff;outline-offset:1px;}'

    /* fully-open group navigation: every section is visible at once */
    + '.agrail-nav{display:flex;flex-direction:column;gap:8px;padding:9px 8px 18px;}'
    + '.agrail-group{display:grid;grid-template-columns:1fr 1fr;gap:4px;}'
    + '.agrail-section{grid-column:1/-1;display:grid;grid-template-columns:24px 1fr auto;align-items:center;gap:6px;'
    + 'padding:2px 4px;color:#7f94b0;font-size:9.5px;font-weight:950;letter-spacing:.11em;text-transform:uppercase;}'
    + '.agrail-section i{font-style:normal;width:20px;height:20px;border-radius:6px;display:grid;place-items:center;'
    + 'font-size:12px;background:rgba(255,255,255,.035);color:#a6bdd8;}'
    + '.agrail-section b{font-family:ui-monospace,Consolas,monospace;color:#52677f;font-size:10px;}'
    + '.agrail-nav a{position:relative;display:flex;align-items:center;gap:7px;min-width:0;min-height:34px;padding:6px 8px 6px 30px;border-radius:8px;'
    + 'color:#a3b7d1;font-size:10.6px;font-weight:780;text-decoration:none;border:1px solid transparent;'
    + 'white-space:normal;background:rgba(255,255,255,.014);}'
    + '.agrail-nav a i{font-style:normal;width:20px;height:20px;border-radius:6px;display:grid;place-items:center;'
    + 'flex:none;font-size:12px;background:rgba(255,255,255,.04);position:absolute;left:6px;}'
    + '.agrail-nav a span{overflow:visible;min-width:0;line-height:1.12;}'
    + '.agrail-status{margin-left:auto;border-radius:999px;padding:0;width:7px;height:7px;overflow:hidden;text-indent:0;font-size:0;line-height:0;flex:none;'
    + 'color:#9fb4cf;background:rgba(255,255,255,.18);border:1px solid rgba(255,255,255,.08);}'
    + '.agrail-status.blocked{color:#ffb9c6;background:rgba(255,84,112,.12);border-color:rgba(255,84,112,.22);}'
    + '.agrail-status.paper{color:#f0dcae;background:rgba(255,194,75,.11);border-color:rgba(255,194,75,.22);}'
    + '.agrail-status.research{color:#aee9f2;background:rgba(58,208,224,.10);border-color:rgba(58,208,224,.20);}'
    + '.agrail-nav a:hover{background:rgba(91,156,255,.10);color:#eaf2ff;border-color:rgba(91,156,255,.18);}'
    + '.agrail-nav a:hover i{background:rgba(91,156,255,.14);}'
    + '.agrail-nav a.on{background:linear-gradient(90deg,rgba(255,194,75,.16),rgba(58,208,224,.10));'
    + 'color:#ffffff;border-color:rgba(255,194,75,.24);}'
    + '.agrail-nav a.on::after{content:"";position:absolute;right:8px;width:6px;height:6px;border-radius:50%;background:#ffc24b;}'
    + '.agrail-nav a.on i{background:rgba(255,194,75,.16);}'
    + '.agrail-nav a:focus-visible{outline:2px solid #5b9cff;outline-offset:1px;}'
    + '.agrail-search{margin:8px 8px 0;}.agrail-search input{width:100%;box-sizing:border-box;background:#0b1626;border:1px solid rgba(91,156,255,.28);'
    + 'color:#e6eefb;border-radius:8px;padding:7px 9px;font-size:11px;outline:none;}.agrail-search input:focus{border-color:#3ad0e0;}'
    + '.agrail-pin{font-style:normal;font-weight:400;font-size:11px;color:#3b4d63;margin-left:auto;padding:0 2px;cursor:pointer;flex:none;}'
    + '.agrail-nav a:hover .agrail-pin{color:#7f94b0;}.agrail-pin.on,.agrail-nav a:hover .agrail-pin.on{color:#ffc24b;}'
    + '.agrail-empty{grid-column:1/-1;color:#7f94b0;font-size:11px;padding:6px 8px;}'
    + 'html.agrail-min .agrail-search{display:none;}@media(max-width:820px){.agrail-search{display:none;}}@media(max-width:560px){.agrail-search{display:block;}}'

    + 'html.agrail-min .agrail-name,html.agrail-min .agrail-nav{display:none;}'
    + 'html.agrail-min .agrail-top{padding:10px 7px 11px;flex-direction:column;gap:8px;}'
    + 'html.agrail-min .agrail-logo{width:32px;height:32px;}'
    + 'html.agrail-min .agrail-actions{margin-left:0;flex-direction:column;gap:6px;}'
    + 'html.agrail-min .agrail-btn,html.agrail-min .agrail-tg{display:grid;width:34px;height:34px;}'

    + '@media(max-width:820px){.agrail{width:' + WMIN + 'px;}'
    + '.agrail-name,.agrail-nav{display:none;}'
    + '.agrail-top{padding:10px 7px 11px;flex-direction:column;gap:8px;}'
    + '.agrail-actions{margin-left:0;flex-direction:column;gap:6px;}'
    + '.agrail-logo{width:32px;height:32px;}.agrail-btn,.agrail-tg{display:grid;width:34px;height:34px;}}'
    /* ── PHONE. ──────────────────────────────────────────────────────────────
       Down to 820px the rail narrows to 64px of icons and the page is padded by
       that much. On a 375px phone those 64px are a sixth of the screen, spent on
       icons with no labels — the worst of both. Below 560px the rail leaves the
       flow entirely and slides in over the page when asked, so the content gets
       the whole width. `transform` rather than `display` so it can animate and
       so focus order does not jump around. */
    + '@media(max-width:560px){'
    +   '.agrail{width:' + W + 'px;max-width:86vw;transform:translateX(-101%);transition:transform .18s ease;}'
    +   'html.agrail-open .agrail{transform:none;}'
    +   'html.agrail-min .agrail{width:' + W + 'px;}'
    +   '.agrail-nav a span{display:inline;}'
    +   '.agrail-tg{display:none!important;}'
    +   '.agrail-open-btn{display:grid!important;}'
    +   'html.agrail-open .agrail-scrim{display:block;}'
       /* The ticker positions itself against the rail's body padding, which is 0
          here — so without this the opener sits on top of the first quote and
          "NIFTY" reads as a bare number. */
    +   '.agtk{padding-left:52px;}'
    + '}'
    /* The opener. Fixed, thumb-sized, and only ever visible on a phone. */
    + '.agrail-open-btn{display:none;position:fixed;left:8px;top:8px;z-index:9002;width:40px;height:40px;'
    + 'place-items:center;border-radius:10px;border:1px solid rgba(91,156,255,.28);background:#0b1626;'
    + 'color:#cfe0f5;font-size:17px;line-height:1;cursor:pointer;box-shadow:0 2px 10px rgba(0,0,0,.35);}'
    + '.agrail-scrim{display:none;position:fixed;inset:0;z-index:8999;background:rgba(3,8,15,.55);}'
    + '@media (prefers-reduced-motion: reduce){.agrail{transition:none;}}';

  function injectCss() {
    var s = document.createElement('style');
    s.id = 'agrail-css';
    s.textContent = css;
    document.head.appendChild(s);
  }

  function currentPath() {
    var p = location.pathname;
    if (p === '/' || p === '') return '/dashboard.html';   // Command is the home page
    return p;
  }

  /** Does this entry describe the page we are on?
   *  Compared on pathname AND query, because /help.html?doc=strategies and
   *  /help.html are different destinations rendered by the same file — matching
   *  on pathname alone would light up four entries at once. */
  function isHere(entry) {
    var q = location.pathname + location.search;
    return entry.h === q || (entry.h === currentPath() && !location.search);
  }

  var tabKeys = TABS.map(function (x) { return x.k; });
  function tabOf(p) { return tabKeys.indexOf(p.k) >= 0 ? p.k : 'live'; }
  function pagesIn(k) { return PAGES.filter(function (p) { return tabOf(p) === k; }); }

  /* ★ pins (owner's favourites, top of the rail) and the search box. Storage can fail (private window): the rail
     still works, pins simply do not persist. */
  var pins = [];
  try { pins = JSON.parse(localStorage.getItem('ag-rail-pins') || '[]') || []; } catch (e) { pins = []; storageOk = false; }
  var query = '';
  function savePins() { if (!storageOk) return; try { localStorage.setItem('ag-rail-pins', JSON.stringify(pins)); } catch (e) { storageOk = false; } }
  function visible(p) { return !!p; }   // every listed page is shown (the AmiBroker gate was removed with the integration, 26-11-2026)
  function membersOf(id) { return PAGES.filter(function (p) { return p.hub === id && visible(p); }); }
  function hubOfHere() {
    if (location.pathname === '/hub.html') { var m = /[?&]h=([a-z0-9-]+)/.exec(location.search); return m ? m[1] : null; }
    for (var i = 0; i < PAGES.length; i++) if (PAGES[i].hub && isHere(PAGES[i])) return PAGES[i].hub;
    return null;
  }
  function esc(x) { return String(x == null ? '' : x).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function link(p, on, href) {
    var pinned = pins.indexOf(p.h) >= 0;
    return '<a href="' + esc(href || p.h) + '"' + (on ? ' class="on" aria-current="page"' : '')
      + ' title="' + esc(p.t + (p.s ? ' — ' + p.s : '')) + '"><i>' + p.i + '</i><span>' + esc(p.t) + '</span>'
      /* T125: only the three styled words become a class */
      + (p.s && !p.id ? '<em class="agrail-status' + (/^(blocked|paper|research)$/i.test(p.s) ? ' ' + p.s.toLowerCase() : '') + '">' + esc(p.s) + '</em>' : '')
      + '<b class="agrail-pin' + (pinned ? ' on' : '') + '" data-pin="' + esc(p.h) + '" title="' + (pinned ? 'Unpin' : 'Pin to top ★') + '">★</b>'
      + '</a>';
  }
  function itemsIn(k) {
    var out = [];
    HUBS.forEach(function (x) { if (x.k === k && membersOf(x.id).length) out.push(x); });
    pagesIn(k).forEach(function (p) { if (!p.hub) out.push(p); });
    return out;
  }
  function renderPages() {
    var here = hubOfHere(), h = '';
    var q = query.trim().toLowerCase();
    if (q) {
      var hits = [];
      HUBS.forEach(function (x) { if ((x.t + ' ' + x.s).toLowerCase().indexOf(q) >= 0 && membersOf(x.id).length) hits.push(link(x, here === x.id)); });
      PAGES.forEach(function (p) {
        if (!visible(p) || (p.t + ' ' + (p.s || '') + ' ' + p.h).toLowerCase().indexOf(q) < 0) return;
        var hub = p.hub ? HUBS.filter(function (x) { return x.id === p.hub; })[0] : null;
        hits.push(link({ h: p.h, i: p.i, t: p.t + (hub ? ' · ' + hub.t : ''), s: p.s }, isHere(p), hub ? hub.h + '&tab=' + encodeURIComponent(p.h) : p.h));
      });
      return '<section class="agrail-group"><div class="agrail-section"><i>🔎</i><span>Search</span><b>' + hits.length + '</b></div>'
        + (hits.join('') || '<div class="agrail-empty">કંઈ મળ્યું નથી · nothing found</div>') + '</section>';
    }
    var all = HUBS.concat(PAGES.filter(function (p) { return !p.hub && visible(p); }));
    var pinned = pins.map(function (k) { return all.filter(function (x) { return x.h === k; })[0]; }).filter(Boolean);
    if (pinned.length) {
      h += '<section class="agrail-group"><div class="agrail-section"><i>★</i><span>Pinned</span><b>' + pinned.length + '</b></div>';
      pinned.forEach(function (x) { h += link(x, x.id ? here === x.id : isHere(x)); });
      h += '</section>';
    }
    for (var g = 0; g < TABS.length; g++) {
      var tab = TABS[g];
      var list = itemsIn(tab.k);
      if (!list.length) continue;
      h += '<section class="agrail-group">'
        + '<div class="agrail-section"><i>' + tab.i + '</i><span>' + tab.t + '</span><b>' + list.length + '</b></div>';
      for (var i = 0; i < list.length; i++) { var p = list[i]; h += link(p, p.id ? here === p.id : isHere(p)); }
      h += '</section>';
    }
    return h;
  }

  function paint() {
    var n = document.getElementById('agrailNav');
    if (n) n.innerHTML = renderPages();
  }

  function build() {
    var aside = document.createElement('aside');
    aside.className = 'agrail';
    aside.setAttribute('aria-label', 'Navigation');

    aside.innerHTML = '<div class="agrail-top">'
      + '<span class="agrail-logo">🚀</span>'
      + '<span class="agrail-name">ANTIGRAVITY <b>PRO</b></span>'
      + '<div class="agrail-actions">'
      + '<a class="agrail-btn" id="agrailCommand" href="/dashboard.html" aria-label="Open Command dashboard" title="Command">⌂</a>'
      + '<button class="agrail-btn" id="agrailFull" aria-label="Toggle fullscreen" title="Fullscreen (f)">⛶</button>'
      + '<button class="agrail-tg" id="agrailTg" aria-label="Collapse or expand the sidebar" title="Collapse or expand">‹</button>'
      + '</div>'
      + '</div>'
      + '<div class="agrail-search"><input id="agrailQ" type="search" placeholder="🔎 શોધો · search pages" aria-label="Search pages" autocomplete="off"></div>'
      + '<nav class="agrail-nav" id="agrailNav" aria-label="Pages"></nav>';

    document.body.insertBefore(aside, document.body.firstChild);

    /* Opener and scrim live outside the rail so the rail can slide off-screen
       without taking its own open button with it. */
    var scrim = document.createElement('div');
    scrim.className = 'agrail-scrim';
    scrim.id = 'agrailScrim';
    scrim.addEventListener('click', closePhoneRail);
    document.body.insertBefore(scrim, document.body.firstChild);

    var opener = document.createElement('button');
    opener.className = 'agrail-open-btn';
    opener.id = 'agrailOpen';
    opener.type = 'button';
    opener.setAttribute('aria-label', 'Open navigation');
    opener.textContent = '\u2630';
    opener.addEventListener('click', function () {
      document.documentElement.classList.toggle('agrail-open');
    });
    document.body.insertBefore(opener, document.body.firstChild);

    /* Tapping a link must close the overlay. On a phone the page underneath is
       what you were trying to reach; leaving the rail open over it is the bug
       every hand-rolled drawer ships with. */
    aside.addEventListener('click', function (e) {
      if (e.target && e.target.closest && e.target.closest('a')) closePhoneRail();
    });

    document.getElementById('agrailQ').addEventListener('input', function (e) { query = e.target.value || ''; paint(); });
    /* ★ toggles a pin without following the link */
    document.getElementById('agrailNav').addEventListener('click', function (e) {
      var b = e.target && e.target.closest && e.target.closest('.agrail-pin');
      if (!b) return;
      e.preventDefault(); e.stopPropagation();
      var k = b.getAttribute('data-pin'), at = pins.indexOf(k);
      if (at >= 0) pins.splice(at, 1); else pins.push(k);
      savePins(); paint();
    }, true);
    paint();

    // Inline offset so a page's own `body{padding}` cannot cancel it.
    applyOffset();
    document.getElementById('agrailTg').addEventListener('click', toggle);
    document.getElementById('agrailFull').addEventListener('click', toggleFullscreen);
    document.addEventListener('fullscreenchange', applyFullscreenState);
    applyFullscreenState();
  }

  function isPhone() { return window.matchMedia('(max-width:560px)').matches; }

  function closePhoneRail() { document.documentElement.classList.remove('agrail-open'); }

  function applyOffset() {
    var min = document.documentElement.classList.contains('agrail-min');
    var narrow = window.matchMedia('(max-width:820px)').matches;
    /* A phone gets the whole width: the rail is an overlay there, not a column. */
    if (isPhone()) {
      document.body.style.paddingLeft = '0px';
      var bp = document.getElementById('agrailTg');
      if (bp) { bp.textContent = '\u2039'; }
      return;
    }
    closePhoneRail();          // leaving phone width must not strand an overlay open
    document.body.style.paddingLeft = ((min || narrow) ? WMIN : W) + 'px';
    var b = document.getElementById('agrailTg');
    if (b) { b.textContent = min ? '›' : '‹'; b.title = (min ? 'Expand' : 'Collapse') + ' (b)'; }
  }

  function applyFullscreenState() {
    var b = document.getElementById('agrailFull');
    if (!b) return;
    var on = !!document.fullscreenElement;
    b.textContent = on ? '↙' : '⛶';
    b.title = on ? 'Exit fullscreen (f)' : 'Fullscreen (f)';
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  }

  function toggleFullscreen() {
    try {
      if (document.fullscreenElement) {
        if (document.exitFullscreen) document.exitFullscreen();
      } else {
        var el = document.documentElement;
        if (el.requestFullscreen) el.requestFullscreen();
      }
    } catch (e) {
      agCatch('rail.fullscreen', e, 'fullscreen refused by the browser or embedding shell; the button stays harmless');
    }
  }

  function toggle() {
    var min = document.documentElement.classList.toggle('agrail-min');
    if (storageOk) {
      try { localStorage.setItem('ag-rail-min', min ? '1' : '0'); }
      catch (e) { storageOk = false; }
    }
    applyOffset();
    // let any canvas on the page resize to the new width
    window.dispatchEvent(new Event('resize'));
  }

  function init() {
    if (embedded) { document.documentElement.classList.add('ag-embedded'); document.body.style.paddingLeft = '0px'; return; }
    try {
      if (localStorage.getItem('ag-rail-min') === '1') document.documentElement.classList.add('agrail-min');
    } catch (e) { storageOk = false; }        // no persistence available — rail still works
    injectCss();
    build();
    window.addEventListener('resize', applyOffset);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { closePhoneRail(); return; }
      if ((e.key !== 'b' && e.key !== 'f') || e.ctrlKey || e.metaKey || e.altKey) return;
      var t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (e.key === 'b') toggle();
      if (e.key === 'f') toggleFullscreen();
    });
  }

  /* The index ticker rides along with the rail.

     It could have been a <script> tag on each page — which is exactly how the
     navigation itself came to exist in twenty divergent copies, two of which
     shipped reachable from nothing. One loader, one place to change it. The
     ticker positions itself against the rail's own body padding, so it must
     load after the rail has set that. */
  function loadTicker() {
    if (embedded) return;
    if (document.getElementById('agtk-js')) return;
    /* A retired page (data-retired on <html>, OLD-PAGES.md) promises it fetches no
       data at all — the ticker polls /api/indices, so it is not loaded there. */
    if (document.documentElement.hasAttribute('data-retired')) return;
    var s = document.createElement('script');
    s.id = 'agtk-js';
    s.src = '/js/ticker.js?v=20261005-restored';
    s.defer = true;
    document.head.appendChild(s);
  }

  /* 27-11 owner: Dhan F&O News on every panel that shows a stock — one loader, here (news-chip.js
     reads the static /dhan-news.json only). Loaded inside hub tabs too; not on retired pages. */
  function loadNewsChip() {
    if (document.getElementById('agnews-js') || document.documentElement.hasAttribute('data-retired')) return;
    var s = document.createElement('script');
    s.id = 'agnews-js'; s.src = '/js/news-chip.js?v=20261128c'; s.defer = true;
    document.head.appendChild(s);
    /* 28-11 owner: export every panel (PDF / CSV / JSON) — same one-loader rule */
    if (!document.getElementById('agexport-js')) {
      var x = document.createElement('script');
      x.id = 'agexport-js'; x.src = '/js/export-kit.js?v=20261128'; x.defer = true;
      document.head.appendChild(x);
    }
    /* 27-11 owner: up / down buttons on every long page (scanner, one-side, options ...) - same one-loader rule */
    if (!document.getElementById('agsj-js')) {
      var j = document.createElement('script');
      j.id = 'agsj-js'; j.src = '/js/scroll-jump.js?v=20261127'; j.defer = true;
      document.head.appendChild(j);
    }
    /* 28-11 owner: બધા / ▲ ઉપર / ▼ નીચે filter on every table with a direction column - same one-loader rule */
    if (!document.getElementById('agud-js')) {
      var u = document.createElement('script');
      u.id = 'agud-js'; u.src = '/js/updown-filter.js?v=20261128'; u.defer = true;
      document.head.appendChild(u);
    }
    /* 28-11 owner #10: phone layout — a table wider than a phone becomes cards (mobile-fit.js); same one-loader rule */
    if (!document.getElementById('agmf-js')) {
      var mf = document.createElement('script');
      mf.id = 'agmf-js'; mf.src = '/js/mobile-fit.js?v=20261129b'; mf.defer = true;
      document.head.appendChild(mf);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { init(); loadTicker(); loadNewsChip(); });
  else { init(); loadTicker(); loadNewsChip(); }
})();
