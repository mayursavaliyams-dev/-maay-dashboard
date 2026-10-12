/* ═══════════════════════════════════════════════════════════════════════════
   ANTIGRAVITY — System Map.  Used by /system-map.html only.  docs/219-SYSTEM-MAP.md

   WHAT IT DRAWS
     The whole bot as five columns, left → right:
       SOURCES → COLLECTORS → SIGNALS & CHECKS → PAPER ENGINES → PAGES
     Columns 1-4 come from the NODES table below. Column 5 (pages) is NOT a copy:
     it is read from the rail that /js/rail.js has already rendered, so a page added
     to the rail appears here with no second edit, and an "old" page never does.

   WHAT IT READS
     Only existing read-only GET status endpoints, each named on its box (hover).
     A box with no status endpoint says "n/a" — it is never given an invented light.
     Polling: every 30 s from 09:15 to 15:30 IST on weekdays, every 2 min otherwise,
     paused while the tab is hidden. Slow endpoints (marked slow) at most every 5 min.
     Updates change classes and text in place — no redraw, so nothing flickers.

   WHAT IT NEVER DOES
     POST, write, call a broker, or poll a heavy endpoint (the 1-2 MB scanner boards
     and the 6-second gamma-blast v2 scorer are deliberately not used).

   HOW TO ADD A BOX
     Add one object to NODES ({id, col, t, f, page|doc, d, probe, st}) and, if data
     flows into or out of it, a pair to EDGES. That is all. docs/219 §4.
   ═══════════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  if (window.__agSysMap) return;
  window.__agSysMap = true;

  var NS = 'http://www.w3.org/2000/svg';
  var DOC = function (f) { return '/help.html?doc=' + f; };

  /* ── columns ─────────────────────────────────────────────────────────────── */
  var COLS = [
    { k: 'src', t: 'SOURCES',          s: 'where data comes from', w: 0.13 },
    { k: 'col', t: 'COLLECTORS',       s: 'record and store',      w: 0.15 },
    { k: 'sig', t: 'SIGNALS & CHECKS', s: 'compute — info only',   w: 0.155 },
    { k: 'eng', t: 'PAPER ENGINES',    s: 'decide — paper, no live orders', w: 0.145 },
    { k: 'pg',  t: 'PAGES',            s: 'click a page to open it', w: 0.42 }
  ];

  /* ── small helpers used by the status rules ──────────────────────────────── */
  function tsOf(x) {
    if (x == null || x === '') return null;
    if (typeof x === 'number') return x > 1e12 ? x : (x > 1e9 ? x * 1000 : null);
    var t = Date.parse(x); return isNaN(t) ? null : t;
  }
  function ago(x) {
    var t = tsOf(x); if (t == null) return 'never';
    var s = Math.max(0, Math.round((Date.now() - t) / 1000));
    if (s < 90) return s + ' s ago';
    if (s < 5400) return Math.round(s / 60) + ' min ago';
    if (s < 172800) return Math.round(s / 3600) + ' h ago';
    return Math.round(s / 86400) + ' d ago';
  }
  function ageMin(x) { var t = tsOf(x); return t == null ? Infinity : (Date.now() - t) / 60000; }
  function n0(v) { return v == null || !isFinite(v) ? '—' : Number(v).toLocaleString('en-IN'); }
  function rs(v) { return v == null || !isFinite(v) ? '—' : '₹' + Math.round(Number(v)).toLocaleString('en-IN'); }
  function R(s, txt, tip) { return { s: s, txt: txt, tip: tip || '' }; }
  function engineState(j, label) {
    // the shared shape of the paper engines' status replies: {enabled, ...}
    if (!j || typeof j.enabled !== 'boolean') return R('stale', 'unexpected reply', 'no boolean "enabled" field');
    return j.enabled ? R('ok', 'ON · paper' + (label ? ' · ' + label : ''))
                     : R('off', 'OFF' + (label ? ' · ' + label : ''));
  }
  function trades(at) {
    if (!at || at.trades == null) return '';
    return n0(at.trades) + ' trades · net ' + rs(at.netPnl);
  }

  /* IST clock. The market-hours rule is the brief's: 09:15-15:30 IST, Mon-Fri.
     A holiday is not in this rule; /api/ops/health's `market` string overrides it
     when it says CLOSED or HOLIDAY. */
  function ist() { var d = new Date(Date.now() + 5.5 * 3600e3); return { day: d.getUTCDay(), min: d.getUTCHours() * 60 + d.getUTCMinutes(), d: d }; }
  var opsMarket = null;
  function marketOpen() {
    var t = ist();
    var open = t.day >= 1 && t.day <= 5 && t.min >= 555 && t.min <= 930;
    if (open && opsMarket && /CLOSED|HOLIDAY/i.test(opsMarket)) open = false;
    return open;
  }

  /* ── endpoints. `slow` = refreshed at most every 5 min (bigger or computed). ─ */
  var EP = {
    '/healthz':                       {},
    '/api/ops/health':                {},
    '/api/heartbeat':                 {},
    '/api/data-health':               {},
    '/api/data-panel':                {},
    '/api/stock-options/status':      {},
    '/api/sources/status':            {},
    '/api/news/status':               {},
    '/api/news-panel/sources':        {},
    '/api/ami-feed/status':           {},
    '/api/orb-scanner/global':        { slow: true },
    '/api/blast-watch':               {},
    '/api/writing-flow/status':       {},
    '/api/ema-scanner?limit=1':       {},
    '/api/iv-oi-ema/status':          {},
    '/api/alerts-engine/status':      {},
    '/api/alerts-engine/settings':    { slow: true },
    '/api/move-watch?limit=1':        {},
    '/api/stock-hl/days':             { slow: true },
    '/api/risk/status':               {},
    '/api/strangle/status':           {},
    '/api/signal-paper/status':       {},
    '/api/gamma-blast/status':        {},
    '/api/agents':                    {},
    '/api/bounce/status':             {},
    '/api/buylow/status':             {},
    '/api/trend-ride/status':         {},
    '/api/engine/status':             {},
    '/api/nifty/engine/status':       {},
    '/api/afternoon/status':          {},
    '/api/afternoon/status?inst=NIFTY': {}
  };

  /* ── THE TABLE. One object per box. ──────────────────────────────────────────
     id    unique key used by EDGES
     col   src | col | sig | eng
     t     label on screen (English — owner's rule)
     f     the repo files behind it (each verified to exist on 2026-10-10)
     page  the page a click opens; else doc → /help.html?doc=<doc>
     pages extra pages this box feeds (draws a line to each)
     d     one-line description (hover)
     probe endpoints read for the light; [] = status n/a
     st    function(J) → R(state, text, tip). J(url) returns the parsed reply or
           throws; a thrown fetch error turns the box amber/red with the reason.
     grp   (eng only) 'on' or 'off' — the owner's current decision, a static label */
  var NODES = [
    /* SOURCES */
    { id: 'dhan', col: 'src', t: 'Dhan REST + WebSocket', page: '/data-panel.html',
      f: ['dhan-connector.js', 'dhan-client.js', 'dhan-ws-feed.js', 'dhan-rate.js'],
      d: 'Live market data: index and stock quotes, option chains (REST, rate-governed by the connector) and the WebSocket tick feed.',
      probe: ['/api/data-health', '/api/data-panel'],
      st: function (J) {
        var h = J('/api/data-health');
        var cov = '';
        try { var fd = (J('/api/data-panel').now.feeds || []).filter(function (x) { return /dhan/i.test(x.name); })[0];
              if (fd) cov = ' · WS ' + (fd.live ? 'live ' : 'down ') + (fd.coverage != null ? fd.coverage + '%' : ''); } catch (e) { cov = ''; }
        var tip = 'connector ' + h.connector + ' · price live ' + h.priceLive + ' · chain ok ' + h.chainOk + ' · last ok ' + ago(h.lastOkAt)
          + (h.reasons && h.reasons.length ? ' · ' + h.reasons.join('; ') : '');
        if (h.status === 'HEALTHY') return R('ok', 'healthy' + cov, tip);
        if (h.status === 'DEGRADED') return R('stale', 'degraded' + cov, tip);
        return R('err', String(h.status || 'unknown').toLowerCase() + cov, tip);
      } },
    { id: 'scrip', col: 'src', t: 'Dhan scrip master', doc: '182-DHAN-EVERYWHERE-AND-1329-EXPIRIES.md',
      f: ['dhan-contracts.js'],
      d: 'Dhan\'s contract list: maps every F&O stock and strike to a security id, so chains and the per-minute recorder know what to ask for.',
      probe: ['/api/stock-options/status'],
      st: function (J) {
        var c = J('/api/stock-options/status').chain || {};
        if (c.mapError) return R('err', 'map error', String(c.mapError));
        if (c.mapped > 0) return R('ok', 'mapped ' + n0(c.mapped) + ' F&O symbols', 'read from /api/stock-options/status → chain.mapped');
        return R('stale', 'nothing mapped yet', 'chain.mapped = 0');
      } },
    { id: 'bhav', col: 'src', t: 'NSE archives / bhavcopy', doc: '182-DHAN-EVERYWHERE-AND-1329-EXPIRIES.md',
      f: ['bt-bhav-fetch.js', 'bt-bhav-history.js', 'blast-ladder.js'],
      d: 'End-of-day NSE files: the 12-year backtests and the Blast Watch strike ladder are built from them. Fetched by scripts, not a live feed.',
      probe: [], st: null, na: 'offline files — no live status endpoint' },
    { id: 'nse', col: 'src', t: 'NSE board meetings & filings', page: '/fo-monitor.html',
      f: ['nse-sources.js', 'nse-filings-rss.js', 'nse-announcements.js', 'bse-announcements.js'],
      d: 'NSE announcements, board-meeting calendar, F&O ban list and lot sizes. The board-meeting calendar is the one news input that measured a lift (2.50x for the day).',
      probe: ['/api/sources/status'],
      st: function (J) {
        var j = J('/api/sources/status'); var s = {};
        (j.sources || []).forEach(function (x) { s[x.name] = x; });
        var fl = s.filings || {}, ban = s.ban || {};
        var tip = 'filings: ' + (fl.status || '—') + ', last ok ' + ago(fl.lastOkAt) + ', polls ' + n0((j.filingsLog || {}).polls)
          + ' · ban list ' + (ban.status || '—') + ' (' + (ban.tradeDate || '—') + ')';
        if (fl.status === 'error' || fl.lastError) return R('err', 'filings error', tip + ' · ' + (fl.lastError || ''));
        if (fl.status === 'ok' && ageMin(fl.lastOkAt) < 20) return R('ok', 'filings ' + ago(fl.lastOkAt) + ' · ban ' + (ban.tradeDate || '—'), tip);
        return R('stale', 'filings last ok ' + ago(fl.lastOkAt), tip);
      } },
    { id: 'news', col: 'src', t: 'News feeds (RSS · media · SEBI)', page: '/news-speed.html',
      f: ['news-engine.js', 'origin-feeds.js', 'fast-news.js'],
      d: 'Market news RSS sources read on a timer. Measured: news does not predict moves (3 of 187) — it is context, not a signal.',
      probe: ['/api/news/status'],
      st: function (J) {
        var j = J('/api/news/status');
        var tip = n0(j.sources) + ' RSS sources · ' + n0(j.items) + ' items · refresh every ' + j.refreshSec + ' s · last ' + ago(j.lastRefresh);
        if (j.lastError) return R('stale', 'error: ' + String(j.lastError).slice(0, 40), tip);
        if (ageMin(j.lastRefresh) <= (2 * (j.refreshSec || 300)) / 60 + 1) return R('ok', n0(j.items) + ' items · ' + ago(j.lastRefresh), tip);
        return R('stale', 'last refresh ' + ago(j.lastRefresh), tip);
      } },
    { id: 'ami', col: 'src', t: 'AmiBroker export folder', page: '/ami-feed.html',
      f: ['ami-feed.js', 'amibroker-bridge.js', 'ami-signals.js'],
      d: 'signals.json written by the owner\'s AmiBroker; the bot reads it. Stale rule: older than 20 min during market hours.',
      probe: ['/api/ami-feed/status'],
      st: function (J) {
        var j = J('/api/ami-feed/status');
        var tip = (j.file || 'signals.json') + ' written ' + ago(j.writtenAt) + ' · ' + n0(j.rows) + ' rows · ' + (j.staleRule || '');
        if (j.readError || j.amiError) return R('err', 'read error', tip + ' · ' + (j.readError || j.amiError));
        var m = j.ageMin != null ? j.ageMin : ageMin(j.writtenAt);
        if (marketOpen() && m > 20) return R('stale', 'last write ' + ago(j.writtenAt), tip);
        if (!marketOpen() && m > 4 * 1440) return R('stale', 'last write ' + ago(j.writtenAt), tip + ' · no write for more than 4 days');
        return R('ok', 'written ' + ago(j.writtenAt) + ' · ' + n0(j.rows) + ' rows', tip);
      } },
    { id: 'yahoo', col: 'src', t: 'Yahoo + FRED world context', page: '/orb-scanner.html',
      f: ['global-market.js', 'world-data.js'],
      d: 'US futures, Asia, crude, yields — overnight context for the opening lean. Context only, not a trade signal.',
      probe: ['/api/orb-scanner/global'],
      st: function (J) {
        var j = J('/api/orb-scanner/global');
        var v = (j.verdict && j.verdict.nifty) || {};
        var tip = n0((j.markets || []).length) + ' markets · built ' + ago(j.at) + ' · NIFTY lean ' + (v.direction || '—') + ' (' + (v.side || '—') + ')';
        if (ageMin(j.at) < 30) return R('ok', n0((j.markets || []).length) + ' markets · ' + ago(j.at), tip);
        return R('stale', 'built ' + ago(j.at), tip);
      } },

    /* COLLECTORS */
    { id: 'chains', col: 'col', t: 'Index option chains', page: '/heatmap.html', pages: ['/oi.html', '/option-chains.html'],
      f: ['dhan-chain.js', 'dhan-connector.js'],
      d: 'NIFTY / BANKNIFTY / SENSEX chains polled through the Dhan connector (single-flight, adaptive floor, 429 cool-down).',
      probe: ['/api/ops/health', '/api/data-health'],
      st: function (J) {
        var o = J('/api/ops/health'); var h = J('/api/data-health'); var f = o.dataFeed || {};
        var tip = 'feed level ' + (f.level || '—') + ' · last success ' + (f.msSinceLastSuccess != null ? Math.round(f.msSinceLastSuccess / 1000) + ' s ago' : '—')
          + ' · chain ok ' + h.chainOk + ' · market ' + (o.market || '—');
        if (!marketOpen()) return h.chainOk ? R('ok', 'idle — market closed', tip) : R('stale', 'chain not ok', tip);
        if (f.level === 'OK' && h.chainOk) return R('ok', 'fresh · ' + Math.round((f.msSinceLastSuccess || 0) / 1000) + ' s', tip);
        if (f.outage) return R('err', 'feed outage', tip);
        return R('stale', 'feed ' + String(f.level || 'unknown').toLowerCase(), tip);
      } },
    { id: 'sweep', col: 'col', t: 'Stock chain sweep (~42 min)', page: '/option-chains.html', pages: ['/fno-table.html'],
      f: ['stock-options.js', 'stock-chain.js'], doc: '169-ALL-210-OPTION-CHAINS.md',
      d: 'All 210 F&O stock chains, 15 per tick; each stock is read again every ~41-42 min (measured, docs/199, docs/200).',
      probe: ['/api/stock-options/status'],
      st: function (J) {
        var j = J('/api/stock-options/status');
        var tip = 'sweeps ' + n0(j.sweeps) + ' · records ' + n0(j.records) + ' · failed ' + n0(j.failed) + ' · last sweep done ' + ago(j.lastSweepDoneAt)
          + ' · ' + (j.cadenceNote || '');
        if (j.lastError) return R('err', 'error', tip + ' · ' + j.lastError);
        if (!marketOpen()) return R('ok', 'idle — market closed · ' + n0(j.symbols) + ' symbols', tip);
        if (ageMin(j.lastSweepDoneAt) < 60 || (j.records > 0 && ageMin(j.lastSweepStartedAt) < 60)) return R('ok', n0(j.sweeps) + ' sweeps · ' + n0(j.records) + ' records', tip);
        return R('stale', 'no sweep in 60 min', tip);
      } },
    { id: 'blast', col: 'col', t: 'Blast Watch recorder (1-min)', page: '/blast-watch.html',
      f: ['blast-watch.js', 'blast-ladder.js'], doc: '203-BLAST-WATCH-LADDER.md',
      d: 'Every stock option on the ATM ±3 ladder, one snapshot a minute, to data/blast-watch/min/<day>.jsonl.gz. Stock High-Low and the 2X tables read it.',
      probe: ['/api/blast-watch'],
      st: function (J) {
        var s = J('/api/blast-watch').status || {};
        var tip = 'minutes recorded today ' + n0(s.minutesRecorded) + ' · contracts ' + n0(s.contractsWatched) + ' · last ' + ago(s.lastAt)
          + ' · ladder for ' + ((s.ladder || {})['for'] || '—') + ' · next session ' + (s.nextSession || '—');
        if (s.lastError) return R('err', 'error', tip + ' · ' + s.lastError);
        if (!marketOpen()) return R('ok', 'idle — next session ' + (s.nextSession || '—'), tip);
        if (ageMin(s.lastAt) < 3) return R('ok', n0(s.minutesRecorded) + ' min · ' + n0(s.contractsWatched) + ' contracts', tip);
        return R('stale', 'last minute ' + ago(s.lastAt), tip);
      } },
    { id: 'warehouse', col: 'col', t: 'Option warehouse', doc: 'H19-HISTORICAL-OPTION-DATA-WAREHOUSE.md', page: '/strike-history.html',
      f: ['option-warehouse.js', 'warehouse-capture.js', 'warehouse-derive.js', 'warehouse-api.js'],
      d: 'Mirror, derive and capture: raw chain snapshots kept write-once under data/warehouse (L0 raw → derived layers). Runs as its own process.',
      probe: ['/api/heartbeat'],
      st: function (J) {
        var c = (J('/api/heartbeat').components || []).filter(function (x) { return x.name === 'warehouse-capture'; })[0];
        if (!c) return R('stale', 'no heartbeat entry', 'warehouse-capture is not in /api/heartbeat');
        var tip = 'warehouse-capture heartbeat ' + c.state + ' · last beat ' + ago(c.lastBeatISO) + ' · expected every ' + Math.round(c.intervalMs / 60000) + ' min · pid ' + c.pid;
        if (c.state === 'ALIVE') return R('ok', 'capture alive · ' + ago(c.lastBeatISO), tip);
        if (c.state === 'STALE') return R('stale', 'capture stale · ' + ago(c.lastBeatISO), tip);
        return R('err', 'capture ' + String(c.state).toLowerCase(), tip);
      } },
    { id: 'optcandles', col: 'col', t: 'Option candles + archive', doc: '186-BACKFILL-A-MISSED-SESSION.md',
      f: ['opt-candles-archive.js'],
      d: 'Per-strike option candles in data/opt-candles; older day files are moved (gzip, verified) to market-data/opt-candles-archive outside market hours.',
      probe: [], st: null, na: 'no status endpoint' },
    { id: 'ivsnap', col: 'col', t: 'IV snapshot 15:15 → iv-history', doc: '213-IV-BACKFILL-AND-RISK.md',
      f: ['iv-snapshot.js', 'iv-percentile.js'],
      d: 'One ATM IV row per underlying per day at 15:15 IST into data/iv-history/iv_history.jsonl; IV percentile and Move Watch read it.',
      probe: [], st: null, na: 'no status endpoint' },
    { id: 'newspanel', col: 'col', t: 'News panel (24×7)', page: '/news-panel.html',
      f: ['news-panel.js', 'news-details.js'],
      d: 'Every news, filing and media source in one store, each with its own health. The alerts engine and Move Watch read it.',
      probe: ['/api/news-panel/sources'],
      st: function (J) {
        /* T122: a removed source is not in the N of M total (same rule as FeedState.isRemoved) */
        var src = (J('/api/news-panel/sources').sources || []).filter(function (x) { return x && x.removed !== true && String(x.status != null ? x.status : x.state).toUpperCase() !== 'REMOVED'; }); var c = {};
        src.forEach(function (x) { c[x.state] = (c[x.state] || 0) + 1; });
        var tip = Object.keys(c).map(function (k) { return k + ' ' + c[k]; }).join(' · ') + ' of ' + src.length + ' sources';
        var bad = src.filter(function (x) { return x.state !== 'OK'; }).map(function (x) { return x.name + ' ' + x.state; });
        if (bad.length) tip += ' — ' + bad.slice(0, 5).join('; ');
        var ok = c.OK || 0;
        if (!src.length) return R('stale', 'no sources', tip);
        if (ok === 0) return R('err', 'no source OK', tip);
        if (ok / src.length >= 0.7) return R('ok', ok + ' of ' + src.length + ' sources OK', tip);
        return R('stale', ok + ' of ' + src.length + ' sources OK', tip);
      } },
    { id: 'writingsnap', col: 'col', t: 'Writing-flow snapshots', page: '/writing-board.html', doc: '207-WRITING-FLOW.md',
      f: ['writing-flow.js', 'writing-flow.mount.js'],
      d: 'OI + premium snapshots of the index chains every few minutes, the input of the writing-flow estimate.',
      probe: ['/api/writing-flow/status'],
      st: function (J) {
        var j = J('/api/writing-flow/status'); var s = j.stats || {};
        var tip = 'chain polls ' + n0(s.chainPolls) + ' · snapshots restored ' + n0(s.snapsRestored) + ' · candles written ' + n0(s.candlesWritten) + ' · ' + (j.label || '');
        if (s.lastError) return R('err', 'error', tip + ' · ' + s.lastError);
        if (!marketOpen()) return R('ok', 'idle — ' + n0(s.snapsRestored) + ' snapshots kept', tip);
        return s.chainPolls > 0 ? R('ok', n0(s.chainPolls) + ' chain polls today', tip) : R('stale', 'no chain poll yet today', tip);
      } },

    /* SIGNALS & CHECKS — none of these place a trade */
    { id: 'ema', col: 'sig', t: 'EMA 9/21 scanner v0.5', page: '/ema-scanner.html', doc: '199-NO-REPAINT-RESULTS.md',
      f: ['ema-scanner/index.js', 'ema-scanner/signals.js', 'ema-scanner/ivoi.js'],
      d: 'Stocks on 3/5/15-min bars, EMA 9/21 crosses with ORB / IV / OI gates. No-repaint verified (docs/199). Measured PF 0.74 → info only.',
      probe: ['/api/ema-scanner?limit=1'],
      st: function (J) {
        var j = J('/api/ema-scanner?limit=1'); var h = j.health || {}, w = j.warmup || {}, c = j.counts || {};
        var tip = 'warm ' + n0(w.warm) + '/' + n0(w.total) + ' · option legs ' + n0((j.optionLegs || {}).total) + ' · stale ' + ((j.stale || {}).isStale)
          + ' · last poll ' + ago(h.lastPollAt) + ' · scanner only ' + j.scannerOnly;
        if (h.lastError) return R('err', 'error', tip + ' · ' + h.lastError);
        if (w.running) return R('stale', 'warming up ' + n0(w.done) + '/' + n0(w.total), tip);
        if (!marketOpen()) return R('ok', 'closed · last session ' + (((j.market || {}).lastSessionDay) || '—'), tip);
        if ((j.stale || {}).isStale) return R('stale', 'quotes stale', tip);
        return R('ok', 'eligible ' + n0(c.ELIGIBLE) + ' · watch ' + n0(c.WATCH) + ' · blocked ' + n0(c.BLOCKED), tip);
      } },
    { id: 'ivoiema', col: 'sig', t: 'IV · OI · EMA score + gates', page: '/iv-oi-ema.html', doc: '212-IV-OI-EMA-PAGE.md',
      f: ['iv-oi-ema.js', 'iv-oi-ema.mount.js', 'public/js/iv-oi-ema-view.js'],
      d: 'Joins the scanner, chain sweep, Blast Watch minutes, option candles, IV history and the warehouse into one score per stock with gates. Phase 4: main signal produced 0 trades.',
      probe: ['/api/iv-oi-ema/status'],
      st: function (J) {
        var j = J('/api/iv-oi-ema/status');
        var tip = 'builds ' + n0(j.builds) + ' · last build ' + (j.lastBuildMs != null ? j.lastBuildMs + ' ms' : '—') + ' · cached ' + ago(j.cachedAt) + ' · page streams ' + n0(j.sseClients);
        if (j.lastError) return R('err', 'error', tip + ' · ' + j.lastError);
        return R('ok', j.builds ? n0(j.builds) + ' builds · ' + ago(j.cachedAt) : 'ready — builds when the page asks', tip);
      } },
    { id: 'alerts', col: 'sig', t: 'Alerts engine', page: '/alerts.html', pages: ['/notifications.html'], doc: '200-ALERTS-ENGINE.md',
      f: ['alerts-engine.js', 'alerts-engine.mount.js', 'alerts-prob.js', 'config/alerts.json'],
      d: 'Rule-based alerts with a measured probability table; results go to the bot inbox only. Phase 4: enabled_families = [] → info only.',
      probe: ['/api/alerts-engine/status', '/api/alerts-engine/settings'],
      st: function (J) {
        var j = J('/api/alerts-engine/status'); var s = j.stats || {};
        var rules = '';
        try { var cfg = J('/api/alerts-engine/settings'); var on = (cfg.rules || []).filter(function (r) { return r.on !== false; }).length;
              rules = ' · ' + on + '/' + (cfg.ruleCount || (cfg.rules || []).length) + ' rules on'; } catch (e) { rules = ''; }
        var tip = 'ticks ' + n0(s.ticks) + ' · fired ' + n0(s.fired) + ' · suppressed ' + n0(s.suppressed) + ' · errors ' + n0(s.errors)
          + ' · last tick ' + ago(s.lastTickAt) + ' · prob table ' + n0((j.probTable || {}).cells) + ' cells built ' + ago((j.probTable || {}).builtAt) + rules;
        if (s.lastError) return R('err', 'error', tip + ' · ' + s.lastError);
        if (ageMin(s.lastTickAt) > 5) return R('stale', 'last tick ' + ago(s.lastTickAt), tip);
        return R('ok', 'fired ' + n0(s.fired) + ' today' + rules, tip);
      } },
    { id: 'writing', col: 'sig', t: 'Writing flow (CE / PE)', page: '/writing-board.html', doc: '207-WRITING-FLOW.md',
      f: ['writing-flow.js'],
      d: 'Estimates call / put writing and covering from OI + premium changes. Measured: daily writing bias FAIL (docs/209); writers covering PF 0.44 (docs/218).',
      probe: ['/api/writing-flow/status'],
      st: function (J) {
        var j = J('/api/writing-flow/status'); var s = j.stats || {};
        var tip = 'alerts logged ' + n0(s.alertsLogged) + ' · outcomes ' + n0(s.outcomes) + ' · pending ' + n0(j.pending) + ' · ' + (j.label || '');
        if (s.lastError) return R('err', 'error', tip + ' · ' + s.lastError);
        return R('ok', 'logged ' + n0(s.alertsLogged) + ' · outcomes ' + n0(s.outcomes), tip);
      } },
    { id: 'mismatch', col: 'sig', t: 'OI–price mismatch', page: '/iv-oi-ema.html', doc: '204-OI-PRICE-MISMATCH.md',
      f: ['oi-mismatch.js'],
      d: 'Nine OI vs price types (T1-T9) on the chain sweep, with outcomes logged. Measured: every type fails (PF 0.35-0.81, docs/218).',
      probe: ['/api/alerts-engine/status'],
      st: function (J) {
        var m = J('/api/alerts-engine/status').mismatch;
        if (!m) return R('stale', 'not reported', 'alerts-engine status has no mismatch block');
        var tip = 'evaluated ' + n0(m.evaluated) + ' · detections ' + n0(m.detections) + ' · outcomes ' + n0(m.outcomes) + ' · baseline keys ' + n0((m.baseline || {}).keys);
        if (m.lastError) return R('err', 'error', tip + ' · ' + m.lastError);
        return R('ok', 'detections ' + n0(m.detections) + ' · baseline ' + n0((m.baseline || {}).keys), tip);
      } },
    { id: 'movewatch', col: 'sig', t: 'Move Watch (results · IV · OI)', page: '/move-watch.html', doc: '197-MOVE-WATCH-PAGE.md',
      f: ['move-watch.js'],
      d: 'Evening candidates for a big next-day move: board meetings, IV, OI, news. Detection is real (4.4x), but no buy route passed (docs/196).',
      probe: ['/api/move-watch?limit=1'],
      st: function (J) {
        var j = J('/api/move-watch?limit=1'); var m = j.meta || {};
        var tip = 'session ' + (j.session || '—') + ' · candidates ' + n0(j.candidates) + ' · option snapshot ' + (m.optionSnapshotDay || '—')
          + ' · IV quoted ' + n0(m.ivQuoted) + ' (stale excluded ' + n0(m.ivStaleExcluded) + ') · board meetings ' + n0(m.meetings) + (m.boardMeetingsOk ? '' : ' (NOT ok)');
        if (j.ok === false) return R('err', 'error', tip + ' · ' + (j.error || ''));
        if (m.boardMeetingsOk === false) return R('stale', 'board meetings not ok', tip);
        return R('ok', n0(j.candidates) + ' candidates · for ' + (j.session || '—'), tip);
      } },
    { id: 'reversal', col: 'sig', t: 'Reversal engine (info only)', page: '/iv-oi-ema.html', doc: '211-REVERSAL-ENGINE.md',
      f: ['reversal-engine.js'],
      d: 'Marks possible reversals for display. Measured PF 0.576 < 1.3 → no side, no live alerts.',
      probe: ['/api/iv-oi-ema/status'],
      st: function (J) {
        var j = J('/api/iv-oi-ema/status');
        return j.reversal ? R('ok', 'on · info only', 'iv-oi-ema status reversal = true') : R('off', 'off', 'iv-oi-ema status reversal = false');
      } },
    { id: 'stockhl', col: 'sig', t: 'Stock High-Low (day low → high)', page: '/stock-hl.html', doc: '217-STOCK-HIGH-LOW.md',
      f: ['stock-hl.js', 'stock-hl.mount.js'],
      d: 'From the Blast Watch minutes: each stock option\'s day low, day high, their times and the best low-then-high capture. A measurement, not a signal.',
      probe: ['/api/stock-hl/days'],
      st: function (J) {
        var d = J('/api/stock-hl/days').days || [];
        if (!d.length) return R('stale', 'no recorded day', 'days = []');
        var gap = (Date.parse(ist().d.toISOString().slice(0, 10)) - Date.parse(d[0])) / 86400e3;
        var tip = d.length + ' recorded days · latest ' + d[0] + ' · ' + d.slice(0, 5).join(', ');
        return gap <= 4 ? R('ok', d.length + ' days · latest ' + d[0], tip) : R('stale', 'latest day ' + d[0], tip);
      } },
    { id: 'riskguard', col: 'sig', t: 'Risk guard + kill switch', page: '/readiness.html', doc: '013-RISK-ENGINE.md',
      f: ['risk-guard.js', 'kill-switch.js', 'risk-config.js'],
      d: 'Every order path asks the guard first: exposure, Greeks, day loss, data staleness. A tripped kill switch stops entries.',
      probe: ['/api/risk/status'],
      st: function (J) {
        var j = J('/api/risk/status'); var k = j.killSwitch || {}; var c = j.config || {};
        var tip = 'fail mode ' + (c.RISK_FAIL_MODE || '—') + ' · kill action ' + (c.RISK_KILL_ACTION || '—') + ' · recent blocks ' + n0((j.recentBlocks || []).length)
          + ' · guarded ' + ((j.guard || {}).guarded);
        if (k.tripped) return R('err', 'KILL SWITCH TRIPPED', tip + ' · ' + (k.reason || '') + ' ' + (k.detail || ''));
        if (c.RISK_ENABLED === false) return R('off', 'risk checks OFF', tip);
        return R('ok', 'guarding · kill switch clear', tip);
      } },
    { id: 'riskmodule', col: 'sig', t: 'Risk module (read-only, own)', doc: '213-IV-BACKFILL-AND-RISK.md',
      f: ['risk-module.js'],
      d: 'Read-only limits view for the option system\'s own trades (scope own). Not mounted on the server: run node risk-module.js --own to print it.',
      probe: [], st: null, na: 'not mounted — no endpoint' },

    /* PAPER ENGINES — ON by the owner */
    { id: 'strangle', col: 'eng', grp: 'on', t: 'Strangle / condor seller', page: '/strangle-monitor.html', doc: '216-PAPER-ENGINES-AUDIT.md',
      f: ['strangle-engine.js'],
      d: 'Index option SELLER (the one measured edge, docs/182), paper only, forced condor. No live placeOrder exists.',
      probe: ['/api/strangle/status'],
      st: function (J) {
        var j = J('/api/strangle/status');
        if (j.ledgerCorrupt) return R('err', 'ledger corrupt', String(j.ledgerCorruptReason || ''));
        var r = engineState(j, 'open ' + n0((j.openPositions || []).length));
        r.tip = trades(j.allTime) + (j.lastSaveError ? ' · save error ' + j.lastSaveError : '');
        if (r.s === 'ok' && j.lastSaveError) r.s = 'stale';
        return r;
      } },
    { id: 'sigpaper', col: 'eng', grp: 'on', t: 'Signal-paper (defined risk)', page: '/dashboard.html', doc: '216-PAPER-ENGINES-AUDIT.md',
      f: ['signal-paper-engine.js', 'signal-engine.js'],
      d: 'Paper forward-test of the signal engine, defined-risk structures only; its outcomes feed signal-health.',
      probe: ['/api/signal-paper/status'],
      st: function (J) {
        var j = J('/api/signal-paper/status');
        var r = engineState(j, 'open ' + n0((j.open || []).length)); r.tip = trades(j.allTime); return r;
      } },
    { id: 'gb1', col: 'eng', grp: 'on', t: 'Gamma-blast v1 (expiry buyer)', page: '/dashboard.html', doc: '216-PAPER-ENGINES-AUDIT.md',
      f: ['gamma-blast-engine.js', 'gamma-blast-detect.js'],
      d: 'Expiry-day option BUYER on the live gamma detector, paper only, max 2 trades a day.',
      probe: ['/api/gamma-blast/status'],
      st: function (J) {
        var j = J('/api/gamma-blast/status');
        var r = engineState(j, 'open ' + n0((j.openPositions || []).length));
        r.tip = trades(j.allTime) + (j.allTime && j.allTime.profitFactor != null ? ' · PF ' + j.allTime.profitFactor : ''); return r;
      } },
    { id: 'agents', col: 'eng', grp: 'on', t: 'AI agents (5-agent pipeline)', page: '/agents.html', doc: 'MODULE-AI-AGENTS.md',
      f: ['agents-engine.js'],
      d: 'News → impact → signal → risk → paper executor. The impact probability is a disclosed heuristic, not a backtest.',
      probe: ['/api/agents'],
      st: function (J) {
        var j = J('/api/agents');
        var r = engineState(j, 'open ' + n0((j.open || []).length));
        r.tip = trades(j.allTime) + ((j.orphans || []).length ? ' · ' + j.orphans.length + ' quarantined' : ''); return r;
      } },
    /* PAPER ENGINES — OFF by the owner since 2026-10-09 */
    { id: 'bounce', col: 'eng', grp: 'off', t: 'Bounce', page: '/capture.html', doc: '216-PAPER-ENGINES-AUDIT.md',
      f: ['bounce-engine.js'],
      d: 'Buys an option bouncing off its low. OFF since 2026-10-09 (BOUNCE_ENGINE_ENABLED=false).',
      probe: ['/api/bounce/status'], st: function (J) { return engineState(J('/api/bounce/status')); } },
    { id: 'buylow', col: 'eng', grp: 'off', t: 'Buy-Low', page: '/buylow-research.html', doc: '216-PAPER-ENGINES-AUDIT.md',
      f: ['buylow-engine.js'],
      d: 'Buy near the day low, trail. Measured −₹36 per trade over 5,681 backtested trades; OFF since 2026-10-09.',
      probe: ['/api/buylow/status'],
      st: function (J) { var j = J('/api/buylow/status'); if (j.openCorrupt) return R('err', 'open book corrupt', ''); var r = engineState(j);
        r.tip = j.live ? 'paper so far: ' + n0(j.live.n) + ' trades · net ' + rs(j.live.net) + ' · PF ' + j.live.profitFactor : ''; return r; } },
    { id: 'trend', col: 'eng', grp: 'off', t: 'Trend-ride', doc: '216-PAPER-ENGINES-AUDIT.md',
      f: ['trend-ride-engine.js'],
      d: 'Cheap option on a coiled trend move. Paper PF 0.31 over 132 trades; OFF since 2026-10-09.',
      probe: ['/api/trend-ride/status'],
      st: function (J) { var j = J('/api/trend-ride/status'); var r = engineState(j); r.tip = trades(j.allTime); return r; } },
    { id: 'gb2', col: 'eng', grp: 'off', t: 'Gamma-blast v2', page: '/gamma-blast.html', doc: '216-PAPER-ENGINES-AUDIT.md',
      f: ['gamma-blast-v2.js'],
      d: 'Scored gamma-blast buyer for index and stock options. OFF since 2026-10-09 (GAMMA_BLAST_V2_ENABLED=false).',
      probe: [], st: null, na: 'OFF per config-overrides.json — not polled (its endpoint takes ~6 s)' },
    { id: 'directional', col: 'eng', grp: 'off', t: 'NIFTY / SENSEX directional', page: '/trade.html', doc: '216-PAPER-ENGINES-AUDIT.md',
      f: ['execution-engine.js'],
      d: 'Intraday directional autos. 1,200-trade backtest: PF 0.94, no edge. Auto OFF (NIFTY_/SENSEX_DIRECTIONAL_AUTO=false).',
      probe: ['/api/engine/status', '/api/nifty/engine/status'],
      st: function (J) {
        var s = J('/api/engine/status'), n = J('/api/nifty/engine/status');
        var on = []; if (n.autoEnabled) on.push('NIFTY'); if (s.autoEnabled) on.push('SENSEX');
        var tip = 'NIFTY auto ' + !!n.autoEnabled + (n.halt && n.halt.halted ? ' (halted: ' + n.halt.reason + ')' : '') + ' · SENSEX auto ' + !!s.autoEnabled
          + (s.halt && s.halt.halted ? ' (halted: ' + s.halt.reason + ')' : '') + ' · paper ' + (n.paperMode && s.paperMode);
        return on.length ? R('ok', 'auto ON: ' + on.join(' + '), tip) : R('off', 'both autos OFF', tip);
      } },
    { id: 'afternoon', col: 'eng', grp: 'off', t: 'NIFTY / SENSEX afternoon', doc: '216-PAPER-ENGINES-AUDIT.md',
      f: ['afternoon-engine.js'],
      d: 'Afternoon-session autos (12:00-14:30). OFF (NIFTY_/SENSEX_AFTERNOON_AUTO=false).',
      probe: ['/api/afternoon/status', '/api/afternoon/status?inst=NIFTY'],
      st: function (J) {
        var s = J('/api/afternoon/status'), n = J('/api/afternoon/status?inst=NIFTY');
        var on = []; if (n.autoEnabled) on.push('NIFTY'); if (s.autoEnabled) on.push('SENSEX');
        var tip = 'NIFTY auto ' + !!n.autoEnabled + ' · SENSEX auto ' + !!s.autoEnabled + ' · window ' + (s.entryWindow || '—');
        return on.length ? R('ok', 'auto ON: ' + on.join(' + '), tip) : R('off', 'both autos OFF', tip);
      } }
  ];

  /* ── data flow. [from, to]; `to` may be a node id or a page path. Same-column
        links are listed in the hover text instead of drawn. ─────────────────── */
  var EDGES = [
    ['dhan', 'chains'], ['dhan', 'sweep'], ['dhan', 'blast'], ['dhan', 'warehouse'], ['dhan', 'optcandles'], ['dhan', 'writingsnap'], ['dhan', 'ema'],
    ['scrip', 'sweep'], ['scrip', 'blast'], ['scrip', 'chains'],
    ['bhav', 'blast'], ['bhav', 'gb1'],
    ['nse', 'newspanel'], ['nse', 'movewatch'], ['nse', 'alerts'], ['nse', '/fo-monitor.html'],
    ['news', 'newspanel'], ['news', 'agents'], ['news', '/news-speed.html'],
    ['ami', '/ami-signals.html'], ['ami', '/ami-feed.html'],
    ['yahoo', '/orb-scanner.html'],
    ['chains', 'strangle'], ['chains', 'sigpaper'], ['chains', 'gb1'], ['chains', 'directional'], ['chains', 'afternoon'], ['chains', 'alerts'], ['chains', 'riskguard'],
    ['sweep', 'ivoiema'], ['sweep', 'mismatch'], ['sweep', 'movewatch'], ['sweep', 'alerts'],
    ['blast', 'ivoiema'], ['blast', 'alerts'], ['blast', 'stockhl'],
    ['warehouse', 'ivoiema'], ['optcandles', 'ivoiema'],
    ['ivsnap', 'ivoiema'], ['ivsnap', 'movewatch'],
    ['newspanel', 'alerts'], ['newspanel', 'movewatch'], ['newspanel', 'agents'],
    ['writingsnap', 'writing'],
    ['riskguard', 'strangle'], ['riskguard', 'sigpaper'], ['riskguard', 'gb1'], ['riskguard', 'agents'], ['riskguard', 'directional']
  ];
  /* same-column relations, shown in the hover text */
  var ALSO = {
    ema: 'feeds IV · OI · EMA and the alerts engine (emaCross rule is OFF)',
    ivoiema: 'reads the EMA scanner cards; hosts the reversal engine',
    writing: 'feeds the alerts engine (heavyWriting, writersCovering rules)',
    mismatch: 'runs inside the alerts engine (oiPriceMismatch rule)',
    sweep: 'its daily file feeds the 15:15 IV snapshot'
  };

  /* ── measured verdicts — static text, each with its doc (owner: honest only) ─ */
  var VERDICTS = [
    /* s = short text on screen, v = full sentence in the hover */
    { c: 'head', n: 'Phase 4 real premiums', s: 'no family passes', v: 'no family passes → enabled_families = [] · Phase 5 paper on hold', tg: 'result', doc: '218-PHASE4-REAL-PREMIUM-BACKTEST.md', ref: 'docs/218' },
    { c: 'pass', n: 'Index option SELLING', s: 'passes · DSR 99.93%', v: 'passes the deflated-Sharpe gate (99.93%) over 1,329 expiries — the only measured edge', tg: 'paper', doc: '182-DHAN-EVERYWHERE-AND-1329-EXPIRIES.md', ref: 'docs/182' },
    { c: 'fail', n: '2X candidate', s: 'PF 0.55 · n 34,585', v: 'PF 0.55 · n 34,585 on real premiums (docs/214 had said "not enough data")', tg: 'info only', doc: '218-PHASE4-REAL-PREMIUM-BACKTEST.md', ref: 'docs/218' },
    { c: 'fail', n: '5X candidate', s: 'PF 0.37 · n 6,605', v: 'PF 0.37 · n 6,605 on real premiums', tg: 'info only', doc: '218-PHASE4-REAL-PREMIUM-BACKTEST.md', ref: 'docs/218' },
    { c: 'fail', n: 'OI mismatch T1-T9', s: 'PF 0.35-0.81', v: 'PF 0.35-0.81 on real premiums; the 12-year daily study also FAILS (docs/209)', tg: 'info only', doc: '218-PHASE4-REAL-PREMIUM-BACKTEST.md', ref: 'docs/218' },
    { c: 'fail', n: 'Writers covering', s: 'PF 0.44 = luck', v: 'PF 0.44, the same as the random baseline (luck); daily writing bias FAILS (docs/209)', tg: 'info only', doc: '218-PHASE4-REAL-PREMIUM-BACKTEST.md', ref: 'docs/218' },
    { c: 'fail', n: 'EMA 9/21 scanner', s: 'PF 0.74 · n 906', v: 'PF 0.74 · n 906 FAIL (docs/209); with IV + OI scored: 0 signals — expected move < breakeven (docs/218)', tg: 'info only', doc: '209-NEW-SIGNALS-BACKTEST-RESULTS.md', ref: 'docs/209' },
    { c: 'fail', n: 'Reversal', s: 'PF 0.576 < 1.3', v: 'PF 0.576 < 1.3 → no side, no live alerts', tg: 'info only', doc: '211-REVERSAL-ENGINE.md', ref: 'docs/211' },
    { c: 'fail', n: '25X lottery', s: 'PF 0.08 · n 1,645', v: 'PF 0.08 · n 1,645 on real premiums', tg: 'measure only', doc: '218-PHASE4-REAL-PREMIUM-BACKTEST.md', ref: 'docs/218' },
    { c: 'wait', n: 'Opening drive (B3)', s: 'FAIL (closest) · forward test', v: 'closest route: +1.67%/trade after 4% cost, Black-Scholes modelled — FAIL; forward test on real prices running (no verdict before 30 sessions and 100 trades)', tg: 'forward', doc: '201-OPENING-DRIVE-FORWARD.md', ref: 'docs/196·201' }
  ];

  /* ═════════════════════════ fetching ═════════════════════════════════════ */
  var cache = {};          // url → {ok, json, err, at}
  var lastSlow = 0;
  var SLOW_MS = 5 * 60e3;
  var TIMEOUT_MS = 12e3;

  function fetchOne(url) {
    var ctl = window.AbortController ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctl) ctl.abort(); }, TIMEOUT_MS);
    return fetch(url, { cache: 'no-store', signal: ctl ? ctl.signal : undefined, headers: { Accept: 'application/json' } })
      .then(function (r) {
        if (!r.ok) { var e = new Error('HTTP ' + r.status); e.code = r.status; throw e; }
        return r.json();
      })
      .then(function (j) { cache[url] = { ok: true, json: j, at: Date.now() }; })
      .catch(function (e) {
        var why = e && e.name === 'AbortError' ? 'timed out after ' + TIMEOUT_MS / 1000 + ' s' : (e && e.message) || String(e);
        cache[url] = { ok: false, err: why, code: (e && e.code) || 0, at: Date.now(), json: cache[url] && cache[url].json };
      })
      .then(function () { clearTimeout(timer); });
  }

  /* at most 6 requests in flight — the bot is serving trading work too */
  function fetchAll(urls) {
    var i = 0;
    function next() { if (i >= urls.length) return Promise.resolve(); var u = urls[i++]; return fetchOne(u).then(next); }
    var lanes = []; for (var k = 0; k < Math.min(6, urls.length); k++) lanes.push(next());
    return Promise.all(lanes);
  }

  function J(url) {
    var c = cache[url];
    if (!c) { var e0 = new Error('not fetched yet'); e0.fetchErr = true; e0.soft = true; throw e0; }
    if (!c.ok) { var e = new Error(c.err); e.fetchErr = true; e.code = c.code; e.url = url; throw e; }
    return c.json;
  }

  var status = {};         // node id → R + {src}
  function evaluate(n) {
    if (!n.probe || !n.probe.length || !n.st) return R('na', 'status: n/a', n.na || 'no status endpoint');
    try {
      var r = n.st(J);
      return r || R('stale', 'no result', '');
    } catch (e) {
      if (e && e.fetchErr) {
        if (e.soft) return R('load', 'loading…', '');
        var hard = !e.code || e.code >= 500 || /failed to fetch|network/i.test(e.message);
        return R(hard ? 'err' : 'stale', 'fetch failed: ' + e.message, (e.url || '') + ' → ' + e.message);
      }
      return R('stale', 'unexpected reply', (e && e.message) || String(e));
    }
  }

  /* ═════════════════════════ drawing ══════════════════════════════════════ */
  var svg, wrap, tip, metaEl;
  var nodeEls = {};        // id → {g, acc, dot, tt, st, box}
  var edgeEls = [];        // {el, a, b}
  var pageChips = {};      // path → {g, box, title}
  var pages = [];          // [{group, items:[{h,i,t}]}]

  function el(name, attrs, parent) {
    var e = document.createElementNS(NS, name);
    for (var k in attrs) if (Object.prototype.hasOwnProperty.call(attrs, k)) {
      var v = attrs[k];
      /* 2026-10-10: on a phone the diagram is shorter than its boxes, and SVG rejects a negative
         width/height with a console error per box (56 before the shared top bar, 171 after) — draw it as 0 */
      if ((k === 'width' || k === 'height') && typeof v === 'number' && v < 0) v = 0;
      e.setAttribute(k, v);
    }
    if (parent) parent.appendChild(e);
    return e;
  }
  function fitText(t, str, maxW) {
    t.textContent = str;
    if (maxW <= 0) { t.textContent = ''; return; }
    if (t.getComputedTextLength() <= maxW) return;
    var lo = 0, hi = str.length;
    while (lo < hi) { var mid = (lo + hi + 1) >> 1; t.textContent = str.slice(0, mid) + '…'; if (t.getComputedTextLength() <= maxW) lo = mid; else hi = mid - 1; }
    t.textContent = str.slice(0, lo) + '…';
  }

  /* split a label into two lines at a word boundary, using the rendered width */
  function wrap2(t, str, maxW) {
    var words = str.split(' '), a = '', i;
    for (i = 0; i < words.length; i++) {
      var tryA = a ? a + ' ' + words[i] : words[i];
      t.textContent = tryA;
      if (t.getComputedTextLength() > maxW && a) break;
      a = tryA;
    }
    var rest = words.slice(i).join(' ');
    return rest ? [a, rest] : [a];
  }

  /* Pages are read from the rendered rail, so this map can never list a page the
     rail does not, and never misses one it does. "Old" is left out on purpose. */
  function readRail() {
    var out = [];
    var groups = document.querySelectorAll('#agrailNav .agrail-group');
    for (var g = 0; g < groups.length; g++) {
      var title = (groups[g].querySelector('.agrail-section span') || {}).textContent || '';
      if (/^old$/i.test(title.trim())) continue;
      var items = [];
      var as = groups[g].querySelectorAll('a[href]');
      for (var i = 0; i < as.length; i++) {
        var a = as[i];
        items.push({ h: a.getAttribute('href'), i: ((a.querySelector('i') || {}).textContent || '').trim(), t: ((a.querySelector('span') || {}).textContent || a.title || '').trim() });
      }
      if (items.length) out.push({ group: title.trim(), items: items });
    }
    return out;
  }

  function hrefOf(n) { return n.page || (n.doc ? DOC(n.doc) : null); }

  function layout() {
    var W = Math.max(320, wrap.clientWidth), H = Math.max(240, wrap.clientHeight);
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    nodeEls = {}; edgeEls = []; pageChips = {};

    /* the base type size follows the space; it steps down only until everything fits */
    var f = Math.max(11, Math.min(18, Math.min(W / 80, H / 44)));
    var plan = null;
    for (var tries = 0; tries < 20; tries++) { plan = plan_(W, H, f); if (plan.fits || f <= 9) break; f -= 0.5; }
    draw(plan);
    applyStatus(true);
  }

  function plan_(W, H, f) {
    var pad = Math.max(8, f * 0.6);
    var head = f * 2.7;
    var gut = Math.max(26, W * 0.028);
    var avail = W - 2 * pad - 4 * gut;
    var x = pad, cols = {};
    COLS.forEach(function (c) { var w = avail * c.w; cols[c.k] = { x: x, w: w }; x += w + gut; });
    var top = pad + head, bottom = H - pad, inner = bottom - top;
    var fits = true;

    // left columns: equal boxes; the engine column carries two sub-headings
    var boxes = {};
    ['src', 'col', 'sig', 'eng'].forEach(function (k) {
      var list = NODES.filter(function (n) { return n.col === k; });
      var subs = k === 'eng' ? 2 : 0, subH = f * 1.5;
      var gap = Math.max(4, f * 0.45);
      var room = inner - subs * subH;
      var bh = Math.min(f * 4.3, (room - (list.length - 1) * gap) / list.length);
      if (bh < f * 2.0) fits = false;
      // spread leftover space into the gaps (up to a limit), then centre the stack
      var used = list.length * bh + (list.length - 1) * gap + subs * subH;
      var extra = Math.max(0, inner - used);
      var g2 = Math.min(gap + extra / Math.max(1, list.length + subs), f * 1.6);
      used = list.length * bh + (list.length - 1) * g2 + subs * (subH + (g2 - gap));
      var y = top + Math.max(0, (inner - used) / 2);
      var lastGrp = null;
      list.forEach(function (n) {
        if (k === 'eng' && n.grp !== lastGrp) {
          boxes['__sub_' + n.grp] = { x: cols[k].x, y: y, w: cols[k].w, h: subH, sub: n.grp === 'on' ? 'ON — PAPER' : 'OFF BY OWNER · SINCE 2026-10-09' };
          y += subH + (g2 - gap); lastGrp = n.grp;
        }
        boxes[n.id] = { x: cols[k].x, y: y, w: cols[k].w, h: bh };
        y += bh + g2;
      });
    });

    // pages: groups as panels in sub-columns, chips in a grid
    /* The arrangement (how many sub-columns, how many chips per row) is SEARCHED:
       every combination whose chips stay at least ~15 characters wide is tried, and
       the one giving the tallest chips wins. A fixed choice was legible on one
       screen and cramped on the other. */
    var P = cols.pg, sgap = f * 0.8;
    var gh = f * 1.6, cgap = Math.max(3, f * 0.32), ggap = f * 0.75;
    var best = null;
    for (var nsub = 1; nsub <= 3; nsub++) {
      var sw = (P.w - (nsub - 1) * sgap) / nsub;
      for (var cc = 1; cc <= 4; cc++) {
        var cwid = (sw - f * 0.6 - (cc - 1) * cgap) / cc;
        if (cwid < f * 8.5) continue;
        var arr = arrange(nsub, cc);
        var chh = (inner - arr.maxGroups * (gh + ggap) - arr.maxRows * cgap) / Math.max(1, arr.maxRows);
        var score = Math.min(chh, f * 2.1) * 1000 + cwid;          // tallest chips first, then widest
        if (!best || score > best.score) best = { score: score, nsub: nsub, cc: cc, sw: sw, arr: arr, ch: chh };
      }
    }
    if (!best) { best = { nsub: 1, cc: 1, sw: P.w, arr: arrange(1, 1) }; best.ch = (inner - best.arr.maxGroups * (gh + ggap) - best.arr.maxRows * cgap) / Math.max(1, best.arr.maxRows); }
    var subW = best.sw, chipCols = best.cc, subsRows = best.arr.subs;
    var ch = Math.min(f * 2.1, best.ch);
    if (ch < f * 1.5) fits = false;

    function arrange(nsub, cc) {
      var groups = pages.map(function (g, idx) { return { g: g, idx: idx, rows: Math.ceil(g.items.length / cc) }; });
      // balance: biggest first into the shortest sub-column, then keep rail order inside each
      var subs = []; for (var s = 0; s < nsub; s++) subs.push({ rows: 0, n: 0, list: [] });
      groups.slice().sort(function (a, b) { return b.rows - a.rows || a.idx - b.idx; }).forEach(function (gr) {
        var to = subs.slice().sort(function (a, b) { return (a.rows + a.n * 1.2) - (b.rows + b.n * 1.2); })[0];
        to.list.push(gr); to.rows += gr.rows; to.n++;
      });
      var mr = 0, mg = 0;
      subs.forEach(function (sr) { sr.list.sort(function (a, b) { return a.idx - b.idx; }); mr = Math.max(mr, sr.rows); mg = Math.max(mg, sr.n); });
      return { subs: subs, maxRows: mr, maxGroups: mg };
    }
    var chips = [], panels = [];
    subsRows.forEach(function (sr, si) {
      var sx = P.x + si * (subW + sgap);
      var total = sr.list.reduce(function (a, gr) { return a + gh + gr.rows * (ch + cgap) + ggap; }, 0);
      var y = top + Math.max(0, (inner - total) / 2);
      sr.list.forEach(function (gr) {
        var ph = gh + gr.rows * (ch + cgap);
        panels.push({ x: sx, y: y, w: subW, h: ph, t: gr.g.group, n: gr.g.items.length });
        var cw = (subW - f * 0.6 - (chipCols - 1) * cgap) / chipCols;
        gr.g.items.forEach(function (it, i) {
          var r = Math.floor(i / chipCols), c = i % chipCols;
          chips.push({ it: it, x: sx + f * 0.3 + c * (cw + cgap), y: y + gh + r * (ch + cgap), w: cw, h: ch });
        });
        y += ph + ggap;
      });
    });
    return { W: W, H: H, f: f, pad: pad, cols: cols, boxes: boxes, chips: chips, panels: panels, fits: fits, top: top };
  }

  function draw(p) {
    var f = p.f;
    var gEdges = el('g', { 'class': 'sm-edges' }, svg);
    var gNodes = el('g', {}, svg);

    // column headings
    COLS.forEach(function (c) {
      var C = p.cols[c.k];
      el('text', { x: C.x, y: p.pad + f * 1.05, 'class': 'sm-colhead', 'font-size': f * 0.85 }, svg).textContent = c.t;
      var s = el('text', { x: C.x, y: p.pad + f * 2.15, 'class': 'sm-colsub', 'font-size': f * 0.72 }, svg);
      fitText(s, c.s, C.w);
    });

    // page panels + chips
    p.panels.forEach(function (pn) {
      var g = el('g', { 'class': 'sm-group' }, gNodes);
      el('rect', { x: pn.x, y: pn.y, width: pn.w, height: pn.h, rx: f * 0.45, 'class': 'gbx' }, g);
      el('text', { x: pn.x + f * 0.45, y: pn.y + f * 1.1, 'class': 'gt', 'font-size': f * 0.7 }, g).textContent = pn.t.toUpperCase() + ' · ' + pn.n;
    });
    p.chips.forEach(function (c) {
      var a = el('a', { href: c.it.h, 'class': 'sm-node sm-chip s-na', 'data-page': c.it.h, tabindex: '0', 'aria-label': 'Open page ' + c.it.t }, gNodes);
      var box = el('rect', { x: c.x, y: c.y, width: c.w, height: c.h, rx: f * 0.35, 'class': 'bx' }, a);
      var fs = Math.min(f * 0.8, c.h * 0.48);
      el('text', { x: c.x + f * 0.4, y: c.y + c.h / 2 + fs * 0.36, 'class': 'ic', 'font-size': fs }, a).textContent = c.it.i;
      var t = el('text', { x: c.x + f * 0.4 + fs * 1.55, y: c.y + c.h / 2 + fs * 0.36, 'class': 'tt', 'font-size': fs }, a);
      fitText(t, c.it.t, c.w - f * 0.8 - fs * 1.55);
      pageChips[c.it.h] = { g: a, x: c.x, y: c.y, w: c.w, h: c.h, t: c.it.t };
      bindHover(a, { page: c.it.h, title: c.it.t });
    });

    // engine sub-headings
    Object.keys(p.boxes).forEach(function (k) {
      var b = p.boxes[k]; if (!b.sub) return;
      el('text', { x: b.x, y: b.y + b.h * 0.72, 'class': 'sm-sub', 'font-size': f * 0.66 }, gNodes).textContent = b.sub;
    });

    // boxes
    NODES.forEach(function (n) {
      var b = p.boxes[n.id]; if (!b) return;
      var href = hrefOf(n);
      var a = el(href ? 'a' : 'g', href ? { href: href, 'class': 'sm-node s-load', tabindex: '0', 'aria-label': n.t } : { 'class': 'sm-node s-load', tabindex: '0' }, gNodes);
      a.setAttribute('data-node', n.id);
      el('rect', { x: b.x, y: b.y, width: b.w, height: b.h, rx: f * 0.45, 'class': 'bx' }, a);
      var acc = el('rect', { x: b.x, y: b.y, width: Math.max(3, f * 0.28), height: b.h, rx: 1.5, 'class': 'acc' }, a);
      var r = Math.max(3, f * 0.32);
      var dot = el('circle', { cx: b.x + b.w - f * 0.75, cy: b.y + Math.min(b.h / 2, f * 1.0), r: r, 'class': 'dot' }, a);
      /* Title on one line if it fits; on two if the box is tall enough; else cut
         with an ellipsis (the full name is always in the hover). Status underneath. */
      var tw = b.w - f * 0.75 - f * 1.5, tfs = f * 0.86, sfs = f * 0.74, lh = f * 1.08;
      var tt = el('text', { x: b.x + f * 0.75, y: 0, 'class': 'tt', 'font-size': tfs }, a);
      tt.textContent = n.t;
      var lines = [n.t];
      if (tt.getComputedTextLength() > tw && b.h >= f * 3.45) lines = wrap2(tt, n.t, tw);
      var hasSt = b.h >= f * 2.5;
      var block = lines.length * lh + (hasSt ? f * 1.05 : 0);
      var y0 = b.y + (b.h - block) / 2 + tfs * 0.8;
      tt.setAttribute('y', y0);
      if (lines.length === 2) {
        tt.textContent = '';
        lines.forEach(function (ln, i) { var sp = el('tspan', { x: b.x + f * 0.75, dy: i ? lh : 0 }, tt); fitText(sp, ln, tw); });
      } else fitText(tt, n.t, tw);
      var st = null;
      if (hasSt) st = el('text', { x: b.x + f * 0.75, y: y0 + (lines.length - 1) * lh + f * 1.1, 'class': 'st', 'font-size': sfs }, a);
      nodeEls[n.id] = { g: a, acc: acc, dot: dot, tt: tt, st: st, b: b, maxW: b.w - f * 1.2 };
      bindHover(a, { node: n });
    });

    // edges (drawn under the boxes)
    EDGES.forEach(function (e) {
      var A = p.boxes[e[0]], B = e[1].charAt(0) === '/' ? pageChips[e[1]] : p.boxes[e[1]];
      if (!A || !B) return;
      edgeEls.push({ el: path(gEdges, A, B), a: e[0], b: e[1] });
    });
    NODES.forEach(function (n) {
      var A = p.boxes[n.id]; if (!A) return;
      var list = [];
      if (n.page) list.push(n.page);
      (n.pages || []).forEach(function (x) { list.push(x); });
      list.forEach(function (pg) {
        var B = pageChips[pg]; if (!B) return;
        if (edgeEls.some(function (x) { return x.a === n.id && x.b === pg; })) return;
        edgeEls.push({ el: path(gEdges, A, B), a: n.id, b: pg });
      });
    });
  }

  function path(parent, A, B) {
    var x1 = A.x + A.w, y1 = A.y + A.h / 2, x2 = B.x, y2 = B.y + B.h / 2;
    var dx = Math.max(30, (x2 - x1) * 0.45);
    return el('path', { d: 'M' + x1 + ',' + y1 + ' C' + (x1 + dx) + ',' + y1 + ' ' + (x2 - dx) + ',' + y2 + ' ' + x2 + ',' + y2, 'class': 'sm-edge' }, parent);
  }

  /* ── hover: trace a box's links, show its description and freshness ─────── */
  var hoverKey = null;
  function bindHover(a, info) {
    var key = info.node ? info.node.id : info.page;
    function on(ev) { hoverKey = key; trace(key); showTip(info, ev); }
    function off() { hoverKey = null; trace(null); tip.classList.remove('on'); }
    a.addEventListener('mouseenter', on);
    a.addEventListener('mousemove', function (ev) { placeTip(ev); });
    a.addEventListener('mouseleave', off);
    a.addEventListener('focus', function () { var r = a.getBoundingClientRect(); on({ clientX: r.right, clientY: r.top }); });
    a.addEventListener('blur', off);
  }
  function trace(key) {
    if (!key) { svg.classList.remove('tracing'); edgeEls.forEach(function (e) { e.el.classList.remove('hot'); });
      Array.prototype.forEach.call(svg.querySelectorAll('.rel,.me'), function (x) { x.classList.remove('rel'); x.classList.remove('me'); }); return; }
    svg.classList.add('tracing');
    var rel = {}; rel[key] = 1;
    edgeEls.forEach(function (e) { var hot = e.a === key || e.b === key; e.el.classList.toggle('hot', hot); if (hot) { rel[e.a] = 1; rel[e.b] = 1; } });
    Array.prototype.forEach.call(svg.querySelectorAll('.sm-node'), function (g) {
      var k = g.getAttribute('data-node') || g.getAttribute('data-page');
      g.classList.toggle('me', k === key); g.classList.toggle('rel', !!rel[k] && k !== key);
    });
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function label(id) {
    if (id.charAt(0) === '/') return (pageChips[id] && pageChips[id].t) || id;
    var n = NODES.filter(function (x) { return x.id === id; })[0]; return n ? n.t : id;
  }
  function showTip(info, ev) {
    var h = '';
    if (info.node) {
      var n = info.node, s = status[n.id] || R('load', 'loading…', '');
      var into = EDGES.filter(function (e) { return e[1] === n.id; }).map(function (e) { return label(e[0]); });
      var out = edgeEls.filter(function (e) { return e.a === n.id; }).map(function (e) { return label(e.b); });
      h += '<h4>' + esc(n.t) + '</h4><div>' + esc(n.d) + '</div>';
      h += '<div class="f">' + esc(n.f.join(' · ')) + '</div>';
      if (into.length) h += '<div><span class="k">fed by:</span> ' + esc(into.join(', ')) + '</div>';
      if (out.length) h += '<div><span class="k">feeds:</span> ' + esc(out.join(', ')) + '</div>';
      if (ALSO[n.id]) h += '<div><span class="k">also:</span> ' + esc(ALSO[n.id]) + '</div>';
      var stName = { ok: 'running / fresh', stale: 'stale / partial', off: 'OFF', err: 'error', na: 'status n/a', load: 'loading' }[s.s] || s.s;
      h += '<div class="stl"><b class="s-' + s.s + '">' + esc(stName) + '</b> — ' + esc(s.txt) + (s.tip ? '<br><span class="k">' + esc(s.tip) + '</span>' : '');
      if (n.probe && n.probe.length) {
        h += '<br><span class="k">data:</span> ' + n.probe.map(function (u) { var c = cache[u]; return '<code>' + esc(u) + '</code>' + (c ? ' (' + (c.ok ? 'read ' : 'failed ') + ago(c.at) + ')' : ''); }).join(', ');
      }
      h += '</div>';
      var hr = hrefOf(n);
      h += '<div class="k" style="margin-top:4px">click: opens ' + esc(hr ? (n.page ? hr : 'docs/' + n.doc) : 'nothing (no page or doc)') + '</div>';
    } else {
      var feeders = edgeEls.filter(function (e) { return e.b === info.page; }).map(function (e) { return label(e.a); });
      h += '<h4>' + esc(info.title) + '</h4><div class="f">' + esc(info.page) + '</div>';
      h += '<div>' + (feeders.length ? '<span class="k">shows data from:</span> ' + esc(feeders.join(', ')) : '<span class="k">a page — click to open it</span>') + '</div>';
    }
    tip.innerHTML = h; tip.classList.add('on'); placeTip(ev);
  }
  function placeTip(ev) {
    if (!ev) return;
    var r = wrap.getBoundingClientRect(), tw = tip.offsetWidth, th = tip.offsetHeight;
    var x = ev.clientX - r.left + 14, y = ev.clientY - r.top + 14;
    if (x + tw > r.width - 6) x = Math.max(6, ev.clientX - r.left - tw - 14);
    if (y + th > r.height - 6) y = Math.max(6, r.height - th - 6);
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
  }

  /* ── status → boxes, in place ───────────────────────────────────────────── */
  function applyStatus(fromLayout) {
    NODES.forEach(function (n) {
      var s = fromLayout && status[n.id] ? status[n.id] : (status[n.id] = evaluate(n));
      var e = nodeEls[n.id]; if (!e) return;
      var cls = 'sm-node s-' + s.s + (e.g.classList.contains('me') ? ' me' : '') + (e.g.classList.contains('rel') ? ' rel' : '');
      if (e.g.getAttribute('class') !== cls) e.g.setAttribute('class', cls);
      if (e.st) fitText(e.st, s.txt, e.maxW);
    });
  }

  /* ── header line ────────────────────────────────────────────────────────── */
  function clock(t) { return new Date(t).toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata', hour12: false }); }
  function paintMeta(nextMs) {
    var hz = cache['/healthz'], parts = [];
    if (hz && hz.ok) parts.push('<span class="pill">bot <b>up ' + Math.round((hz.json.uptimeSec || 0) / 60) + ' min</b></span>');
    else parts.push('<span class="pill" style="color:var(--red)">bot not answering' + (hz ? ': ' + esc(hz.err) : '') + '</span>');
    var ops = cache['/api/ops/health'];
    if (ops && ops.ok) parts.push('<span>overall <b>' + esc(ops.json.overall) + '</b> · ' + esc(String(ops.json.market || '').replace(/_/g, ' ').toLowerCase()) + '</span>');
    var c = { ok: 0, stale: 0, off: 0, err: 0, na: 0 };
    NODES.forEach(function (n) { var s = (status[n.id] || {}).s; if (c[s] != null) c[s]++; });
    parts.push('<span><b style="color:var(--green)">' + c.ok + '</b> ok · <b style="color:var(--amber)">' + c.stale + '</b> stale · <b style="color:var(--red)">' + c.err + '</b> error · ' + c.off + ' off · ' + c.na + ' n/a</span>');
    parts.push('<span>' + (marketOpen() ? 'market hours — every 30 s' : 'outside market hours — every 2 min') + ' · updated <b>' + clock(Date.now()) + '</b> IST</span>');
    metaEl.innerHTML = parts.join('');
  }

  /* ── polling loop ───────────────────────────────────────────────────────── */
  var timer = null, busy = false;
  function cadence() { return marketOpen() ? 30e3 : 120e3; }
  function poll() {
    if (busy) return; busy = true;
    clearTimeout(timer);
    var slowDue = Date.now() - lastSlow >= SLOW_MS;
    var urls = Object.keys(EP).filter(function (u) { return !EP[u].slow || slowDue || !cache[u]; });
    fetchAll(urls).then(function () {
      if (slowDue) lastSlow = Date.now();
      var ops = cache['/api/ops/health']; opsMarket = ops && ops.ok ? ops.json.market : opsMarket;
      applyStatus(false);
      paintMeta();
      if (hoverKey && tip.classList.contains('on')) { /* keep the open tooltip in step */
        var n = NODES.filter(function (x) { return x.id === hoverKey; })[0]; if (n) showTip({ node: n }, null);
      }
    }).then(function () { busy = false; schedule(); }, function () { busy = false; schedule(); });
  }
  function schedule() { clearTimeout(timer); if (document.hidden) return; timer = setTimeout(poll, cadence()); }

  function verdicts() {
    var box = document.getElementById('smVerd');
    box.innerHTML = VERDICTS.map(function (v) {
      return '<a class="vd ' + v.c + '" href="' + DOC(v.doc) + '" title="' + esc(v.n + ': ' + v.v + ' — ' + v.tg + ' (' + v.ref + ')') + '">'
        + '<span class="nm">' + esc(v.n) + '</span><span class="tg">' + esc(v.tg) + '</span>'
        + '<span class="vv">' + esc(v.s || v.v) + '</span><span class="doc">' + esc(v.ref) + '</span></a>';
    }).join('');
  }

  function start() {
    svg = document.getElementById('smSvg'); wrap = document.getElementById('smWrap');
    tip = document.getElementById('smTip'); metaEl = document.getElementById('smMeta');
    if (!svg) return;
    pages = readRail();
    if (!pages.length) {
      wrap.insertAdjacentHTML('beforeend', '<div class="smerr">The page list comes from the rail (/js/rail.js) and it did not render — pages are not drawn.</div>');
    }
    verdicts();
    layout();
    poll();
    var pend = false;
    function relayout() { if (pend) return; pend = true; requestAnimationFrame(function () { pend = false; layout(); }); }
    if (window.ResizeObserver) {
      var lastW = 0, lastH = 0;
      new ResizeObserver(function () { var w = wrap.clientWidth, h = wrap.clientHeight; if (Math.abs(w - lastW) > 2 || Math.abs(h - lastH) > 2) { lastW = w; lastH = h; relayout(); } }).observe(wrap);
    } else window.addEventListener('resize', relayout);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) poll(); else clearTimeout(timer); });
  }

  /* rail.js renders on DOMContentLoaded too; it was included first, so its handler
     runs first. One retry covers a slow render. */
  function boot() {
    if (document.querySelector('#agrailNav a')) start();
    else setTimeout(start, 300);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
