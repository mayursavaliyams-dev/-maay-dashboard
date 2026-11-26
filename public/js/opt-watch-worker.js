/* ═══════════════════════════════════════════════════════════════════════════
   opt-watch-worker — fetch, parse, search and sort for /opt-watch.html, off the
   main thread (docs/233-UI-FOLLOWUPS.md §1).

   WHY
     The Watchlist is ~2,980 rows × 18 columns (1.1 MB of JSON). Parsing it, then
     filtering and sorting it on every keystroke / header click, blocked the page
     (sort measured ~400 ms of main-thread time before this file). Here the page
     thread only paints the ~40 rows that are on screen.

   PROTOCOL (messages are plain objects)
     page → worker
       { cmd: 'load',  id, url }                      fetch + parse the API reply, then filter/sort it
       { cmd: 'view',  id, q, side, sort, dir }        new search / side / sort → a new order only
     worker → page
       { id, kind: 'data',  meta, rows, order }       meta = the reply without rows; rows = the full list
                                                      (the page needs every row's values to paint a scrolled window)
       { id, kind: 'order', order, total }            order = Int32Array of row indexes (transferred, not copied)
       { id, kind: 'error', error }                   fetch / parse / !ok — the page shows it and retries

   Loaded as a plain <script> (no Worker support, or the worker failed) it exposes
   window.OptWatchCore = { filterSort } so the page runs the SAME rules inline.
   The rules are the page's old draw() rules, unchanged:
     · search: every whitespace-separated word must appear in the row name (upper case)
     · side: CE / PE keeps that type and every STOCK row
     · sort: nulls last whatever the direction; strings by localeCompare; numbers by value
   ═══════════════════════════════════════════════════════════════════════════ */
(function (root) {
  'use strict';

  function filterSort(rows, v) {
    var words = String(v.q || '').trim().toUpperCase().split(/\s+/).filter(Boolean), side = v.side || '', key = v.sort || '', dir = v.dir > 0 ? 1 : -1;
    var idx = [];
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (side && r.type !== side && r.kind !== 'STOCK') continue;
      if (words.length) { var n = String(r.name || '').toUpperCase(), okw = true; for (var w = 0; w < words.length; w++) if (n.indexOf(words[w]) < 0) { okw = false; break; } if (!okw) continue; }
      idx.push(i);
    }
    if (key) idx.sort(function (a, b) {
      var x = rows[a][key], y = rows[b][key];
      if (x == null && y == null) return a - b; if (x == null) return 1; if (y == null) return -1;
      var c = typeof x === 'string' ? x.localeCompare(y) : x - y;
      return c ? c * dir : a - b;                                  // stable: equal values keep the API order
    });
    return Int32Array.from(idx);
  }


  /* 26-11 owner: "One-side" column — the underlying stock's ONE-SIDE state from /api/continuous/board (INFO_ONLY).
     os = sort rank (RUNNING 3xx, STARTING 2xx, TIRING 1xx, + score); null when IDLE / ENDED / DATA_GAP / not on the board. */
  var OS_RANK = { RUNNING: 3, STARTING: 2, TIRING: 1 };
  function enrich(rows, board) {
    var by = {};
    if (board && Array.isArray(board.rows)) board.rows.forEach(function (b) { if (b && b.symbol) by[b.symbol] = b; });
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i], b = by[r.sym];
      if (!b) { r.os = null; r.osState = null; continue; }
      var since = b.asOf && b.runningSinceMin != null ? b.asOf - b.runningSinceMin * 60e3 : b.asOf || null;
      r.osState = b.state; r.osDir = b.dir; r.osScore = b.score; r.osSince = since;
      r.os = OS_RANK[b.state] ? OS_RANK[b.state] * 100 + (typeof b.score === 'number' ? b.score : 0) : null;
    }
    return rows;
  }

  var isWorker = typeof WorkerGlobalScope !== 'undefined' && root instanceof WorkerGlobalScope;
  if (!isWorker) { root.OptWatchCore = { filterSort: filterSort, enrich: enrich }; return; }

  var ROWS = [], VIEW = { q: '', side: '', sort: '', dir: -1 }, BOARD = null, BOARD_AT = 0;
  function board() {   // cached 30 s; a failed read keeps the last board (column shows — when none)
    if (Date.now() - BOARD_AT < 30000) return Promise.resolve(BOARD);
    return fetch('/api/continuous/board', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (j) { BOARD = j; BOARD_AT = Date.now(); return BOARD; }, function () { BOARD_AT = Date.now(); return BOARD; });
  }
  root.onmessage = function (e) {
    var m = e.data || {};
    if (m.cmd === 'view') {
      VIEW = { q: m.q, side: m.side, sort: m.sort, dir: m.dir };
      var o = filterSort(ROWS, VIEW);
      root.postMessage({ id: m.id, kind: 'order', order: o, total: ROWS.length }, [o.buffer]);
      return;
    }
    if (m.cmd === 'load') {
      if (m.view) VIEW = m.view;
      Promise.all([fetch(m.url, { cache: 'no-store' }).then(function (r) { return r.json(); }), board()]).then(function (both) {
        var j = both[0];
        if (!j || !j.ok) { root.postMessage({ id: m.id, kind: 'error', error: (j && j.error) || 'error' }); return; }
        ROWS = enrich(Array.isArray(j.rows) ? j.rows : [], both[1]);
        var meta = {}; Object.keys(j).forEach(function (k) { if (k !== 'rows') meta[k] = j[k]; });
        var o = filterSort(ROWS, VIEW);
        root.postMessage({ id: m.id, kind: 'data', meta: meta, rows: ROWS, order: o }, [o.buffer]);
      }).catch(function () { root.postMessage({ id: m.id, kind: 'error', error: 'bot not reachable' }); });
    }
  };
})(typeof self !== 'undefined' ? self : this);
