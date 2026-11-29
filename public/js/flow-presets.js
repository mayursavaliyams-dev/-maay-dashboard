/* flow-presets.js — ready-made "best chains" for the Bot Builder (owner 29-11: "world mate aa chain best, Indian market
   mate aa chain best"). Each chain = pages in the order a trader reads them, with WHEN it fits and WHY this order.
   Only real bot pages (rail.js). A chain opens at /hub.html?flow=p:<id> (tabs + Next ▶). linked:true = one stock box,
   every page opens with ?q=<SYMBOL> (pages that do not read ?q simply ignore it). INFO_ONLY — reading aids, not signals. */
(function (root) {
  'use strict';
  var P = [
    { id: 'world', icon: '🌍', name: 'World first', when: 'Morning 07:30–09:00 IST',
      why: 'Read the world before India opens: which markets are up, the overnight lean for NIFTY, the world news, then FII / DII positioning and the day plan.',
      pages: ['/market-clock.html', '/outlook.html', '/morning-brief.html', '/news-panel.html', '/nse-positioning.html'] },
    { id: 'india-open', icon: '🇮🇳', name: 'Indian market open', when: '09:00–10:00 IST',
      why: 'Pre-open gaps → the first 15 minutes (EARLY 9:15) → one-side moves from 09:30 → which option chains move → the alerts that fired.',
      pages: ['/preopen-gap.html', '/early915.html', '/live-edge.html', '/one-side-coverage.html', '/option-chains.html', '/alerts.html'] },
    { id: 'intraday', icon: '📡', name: 'Intraday scanners', when: '10:00–15:00 IST',
      why: 'Movers first, then the scanners that explain the move (EMA, IV/OI, 2X, blast), then the Market Movers list to confirm.',
      pages: ['/market-movers.html', '/ema-scanner.html', '/iv-oi-ema.html', '/fno-2x.html', '/blast-watch.html', '/big-move-watch.html'] },
    { id: 'stock', icon: '🔎', name: 'One stock, deep', when: 'Any time · type the stock once', linked: true,
      why: 'Linked stock: the same symbol through every page — 360 view, its option chain, its news (AI + all sources), the Dhan quote / depth and the chart.',
      pages: ['/stock-360.html', '/stock.html', '/option-chains.html', '/news-ai.html', '/all-stock-news.html', '/dhan-console.html', '/pro-chart.html'] },
    { id: 'options', icon: '⛓️', name: 'Option buyer', when: 'Before taking a CALL / PUT idea',
      why: 'Index chain and OI → the stock option chains → Greeks and payoff for the contract → buy-low research → your watched contracts.',
      pages: ['/heatmap.html', '/oi-panel.html', '/option-chains.html', '/greeks.html', '/payoff.html', '/buylow-research.html', '/option-watchlist.html'] },
    { id: 'news', icon: '📰', name: 'News to stock', when: 'Any time a headline breaks',
      why: 'Dhan F&O news → the AI stock link and event date → how fast news hit the price → the board of past events and their 3 / 5-day moves.',
      pages: ['/dhan-news.html', '/news-ai.html', '/news-radar.html', '/news-speed.html', '/event-board.html', '/results-watch.html'] },
    { id: 'close', icon: '🌙', name: 'After close review', when: '15:35 onwards',
      why: 'The AI day summary → what the paper engines did → the one-side record → the daily backtest report → evidence board → the bot health audit.',
      pages: ['/ai-summary.html', '/day-report.html', '/all-trades.html', '/one-side-coverage.html', '/stock-weekly-backtest.html', '/bot-audit.html'] },
    { id: 'health', icon: '🩺', name: 'Bot health check', when: 'Morning 08:45 or when something looks wrong',
      why: 'Is the bot ready → is data flowing → how many Dhan calls are used → the system map → the guide for what each part does.',
      pages: ['/readiness.html', '/bot-readiness.html', '/data-panel.html', '/dhan-console.html', '/system-map.html', '/bot-guide.html'] },
  ];
  P.forEach(function (p) { p.preset = true; p.fid = 'p:' + p.id; });
  var api = { PRESETS: P, byId: function (id) { for (var i = 0; i < P.length; i++) if (P[i].fid === id || P[i].id === id) return P[i]; return null; } };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.agFlowPresets = api;
})(typeof window !== 'undefined' ? window : this);
