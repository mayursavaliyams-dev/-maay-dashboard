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

  var isWorker = typeof WorkerGlobalScope !== 'undefined' && root instanceof WorkerGlobalScope;
  if (!isWorker) { root.OptWatchCore = { filterSort: filterSort }; return; }

  var ROWS = [], VIEW = { q: '', side: '', sort: '', dir: -1 };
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
      fetch(m.url, { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (j) {
        if (!j || !j.ok) { root.postMessage({ id: m.id, kind: 'error', error: (j && j.error) || 'error' }); return; }
        ROWS = Array.isArray(j.rows) ? j.rows : [];
        var meta = {}; Object.keys(j).forEach(function (k) { if (k !== 'rows') meta[k] = j[k]; });
        var o = filterSort(ROWS, VIEW);
        root.postMessage({ id: m.id, kind: 'data', meta: meta, rows: ROWS, order: o }, [o.buffer]);
      }).catch(function () { root.postMessage({ id: m.id, kind: 'error', error: 'bot not reachable' }); });
    }
  };
})(typeof self !== 'undefined' ? self : this);
