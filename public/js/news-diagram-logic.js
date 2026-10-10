/* ═══════════════════════════════════════════════════════════════════════════
   news-diagram-logic — the page's state rules, kept apart from the drawing so
   they can be tested in node (test/news-diagram.test.js) and read in one place.
   <script src="/js/news-diagram-logic.js"></script>  →  window.NDLogic

   WHAT LIVES HERE
     staleLevel   header colour: ok / STALE (orange) / red, market hours only
     createStore  the page's one state: rows merged IN PLACE by symbol (a row
                  object is never replaced, so an open drawer, the zoom and the
                  filters survive every update), Live / Pause with "n new"
     createTransport  push first (SSE "news-diagram" channel); on an error the
                  page falls back to polling GET …/diagram?since= every pollSec
     sankeyLayout, leadLines  pure geometry for D1 and D2

   WHAT IT NEVER DOES
     Fetch, poll or touch the DOM. The page does that.
   ═══════════════════════════════════════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.NDLogic = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* data age → 'ok' | 'stale' (orange) | 'red'; outside market hours an old update is normal → 'ok' */
  function staleLevel(ageMs, inMarket, ui) {
    if (ageMs === null || ageMs === undefined || !isFinite(ageMs)) return 'unknown';
    if (!inMarket) return 'ok';
    var m = ageMs / 60000;
    return m > ui.staleRedMin ? 'red' : m > ui.staleOrangeMin ? 'stale' : 'ok';
  }
  function mmss(ms) {
    if (ms === null || ms === undefined || !isFinite(ms)) return '—';
    var s = Math.max(0, Math.round(ms / 1000));
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : String(m).padStart(2, '0')) + ':' + String(r).padStart(2, '0');
  }
  function isNewRow(row, now, min) { return !!row && isFinite(row.createdAt) && now - row.createdAt < min * 60000; }

  function createStore() {
    var s = {
      day: null, status: null, rows: new Map(), order: [], updatedAt: null, lastRunAt: null, nextRunAt: null,
      counts: null, changes: [], sources: [], window: null, market: null, ui: null, note: null,
      paused: false, pendingNew: 0, queued: false,
      view: { zoom: 'full', side: 'ALL', minScore: 1, q: '', drawer: null }   // never reset by an update
    };
    var KEEP = ['symbol'];
    function mergeRow(r) {
      var cur = s.rows.get(r.symbol);
      if (!cur) { s.rows.set(r.symbol, r); return 'added'; }
      var changed = cur.score !== r.score || cur.side !== r.side || cur.count !== r.count;
      for (var k in r) if (KEEP.indexOf(k) < 0) cur[k] = r[k];            // in place: the same object stays
      return changed ? 'changed' : 'same';
    }
    /** apply one GET …/diagram answer (full or delta or unchanged) */
    function apply(p) {
      var out = { added: [], changed: [], unchanged: false, dayChanged: false };
      if (!p || !p.ok) return out;
      if (p.day !== s.day) { s.rows = new Map(); s.order = []; s.day = p.day; out.dayChanged = true; }
      ['status', 'lastRunAt', 'nextRunAt', 'sources', 'window', 'market', 'ui', 'note', 'counts'].forEach(function (k) { if (p[k] !== undefined) s[k] = p[k]; });
      if (p.unchanged) { out.unchanged = true; return out; }
      if (!p.delta) {
        var keep = {}; (p.rows || []).forEach(function (r) { keep[r.symbol] = 1; });
        s.rows.forEach(function (_v, k) { if (!keep[k]) s.rows.delete(k); });
      }
      (p.rows || []).forEach(function (r) { var w = mergeRow(r); if (w === 'added') out.added.push(r.symbol); else if (w === 'changed') out.changed.push(r.symbol); });
      if (p.ranks) {
        s.order = p.ranks.map(function (x) { var row = s.rows.get(x[0]); if (row) { row.rank = x[1]; row.prevRank = x[2]; } return x[0]; });
      } else s.order = Array.from(s.rows.keys());
      if (p.changes) s.changes = p.changes;
      s.updatedAt = p.updatedAt;
      return out;
    }
    /** a push message → what the page should do: 'fetch' | 'queued' | 'ignore' */
    function onPush(m) {
      if (!m || (s.day && m.day !== s.day && (m.changedDays || []).indexOf(s.day) < 0)) {
        if (m && isFinite(m.lastRunAt)) s.lastRunAt = m.lastRunAt;
        if (m && isFinite(m.nextRunAt)) s.nextRunAt = m.nextRunAt;
        return 'ignore';
      }
      if (isFinite(m.lastRunAt)) s.lastRunAt = m.lastRunAt;
      if (isFinite(m.nextRunAt)) s.nextRunAt = m.nextRunAt;
      var news = (m.newItems || []).length, touched = (m.changedSymbols || []).length;
      if (!news && !touched && m.type !== 'final') return 'ignore';
      if (s.paused) { s.pendingNew += news; s.queued = true; return 'queued'; }
      return 'fetch';
    }
    /** Pause keeps collecting (the builder never stops); Live applies what was queued with one fetch */
    function setPaused(on) {
      s.paused = !!on;
      if (!s.paused && s.queued) { s.queued = false; s.pendingNew = 0; return 'fetch'; }
      return 'none';
    }
    function visible() {
      var v = s.view, q = String(v.q || '').trim().toUpperCase();
      return s.order.map(function (k) { return s.rows.get(k); }).filter(function (r) {
        return r && (v.side === 'ALL' || r.side === v.side) && (r.score || 0) >= v.minScore && (!q || r.symbol.indexOf(q) >= 0);
      });
    }
    return { s: s, apply: apply, onPush: onPush, setPaused: setPaused, visible: visible };
  }

  /* push first; on an error poll every pollSec until the stream opens again */
  function createTransport(pollSec) {
    var t = { mode: 'connecting', lastPollAt: 0, errors: 0 };
    return {
      t: t,
      onOpen: function () { t.mode = 'sse'; },
      onError: function () { t.mode = 'poll'; t.errors++; },
      shouldPoll: function (now) { if (t.mode === 'sse') return false; if (now - t.lastPollAt >= pollSec * 1000) { t.lastPollAt = now; return true; } return false; }
    };
  }

  /* D1: columns source → stock → side; node height ∝ items; returns nodes and links (pure) */
  function sankeyLayout(rows, W, H, opt) {
    opt = opt || {}; var maxStocks = opt.maxStocks || 18, maxSources = opt.maxSources || 10, pad = opt.pad || 6, nodeW = opt.nodeW || 10, minNode = opt.minNode === undefined ? 11 : opt.minNode;
    var top = rows.slice(0, maxStocks);
    var srcCount = {};
    top.forEach(function (r) { (r.items || []).forEach(function (it) { var k = it.source || it.src || '?'; srcCount[k] = (srcCount[k] || 0) + 1; }); });
    var srcs = Object.keys(srcCount).sort(function (a, b) { return srcCount[b] - srcCount[a]; });
    var keepSrc = srcs.slice(0, maxSources); var other = srcs.length > maxSources ? 'other sources (' + (srcs.length - maxSources) + ')' : null;
    var srcOf = function (it) { var k = it.source || it.src || '?'; return keepSrc.indexOf(k) >= 0 ? k : other; };
    var links = [], L = {};
    top.forEach(function (r) {
      (r.items || []).forEach(function (it) { var k = srcOf(it) + '|' + r.symbol; if (!L[k]) { L[k] = { from: srcOf(it), to: r.symbol, v: 0, freshAt: 0 }; links.push(L[k]); } L[k].v++; L[k].freshAt = Math.max(L[k].freshAt, it.seen || 0); });
      links.push({ from: r.symbol, to: r.side || 'WAIT', v: (r.items || []).length, freshAt: 0, side: true });
    });
    var cols = [keepSrc.concat(other ? [other] : []), top.map(function (r) { return r.symbol; }), ['CALL', 'PUT', 'WAIT']];
    var val = {}; links.forEach(function (l) { if (!l.side) { val[l.from] = (val[l.from] || 0) + l.v; } val[l.to] = (val[l.to] || 0) + l.v; });
    var total = top.reduce(function (a, r) { return a + (r.items || []).length; }, 0) || 1;
    var nodes = {};
    var present = cols.map(function (col) { return col.filter(function (k) { return val[k] > 0; }); });
    /* one scale for every column, so a band is as wide where it leaves as where it arrives */
    /* every node gets minNode px so its label is readable; the rest of the height is shared by value */
    var k = Math.max(0.3, Math.min.apply(null, present.map(function (p) { return (H - pad * (p.length + 1) - minNode * p.length) / total; })));
    present.forEach(function (col, ci) {
      var used = col.reduce(function (a, key) { return a + minNode + val[key] * k; }, 0);
      var gap = col.length ? Math.max(pad, (H - used) / (col.length + 1)) : pad;
      var y = gap, x = ci === 0 ? 0 : ci === 1 ? (W - nodeW) / 2 : W - nodeW;
      col.forEach(function (key) { var h = minNode + val[key] * k; nodes[key] = { key: key, col: ci, x: x, y: y, h: h, w: nodeW, out: y, inn: y }; y += h + gap; });
    });
    var out = links.filter(function (l) { return nodes[l.from] && nodes[l.to]; }).map(function (l) {
      var a = nodes[l.from], b = nodes[l.to], w = l.v * k;
      var y0 = a.out + w / 2, y1 = b.inn + w / 2; a.out += w; b.inn += w;
      return { from: l.from, to: l.to, v: l.v, w: w, x0: a.x + a.w, y0: y0, x1: b.x, y1: y1, freshAt: l.freshAt, side: !!l.side };
    });
    return { nodes: Object.keys(nodes).map(function (k) { return nodes[k]; }), links: out };
  }

  /* D2: an NSE filing → the first newspaper story about the same stock at or after it */
  function leadLines(row) {
    var items = (row.items || []).slice().sort(function (a, b) { return a.at - b.at; });
    var out = [];
    items.forEach(function (f) {
      if (f.stage !== 'ORIGIN' || !/^nse-/.test(String(f.src || ''))) return;
      for (var i = 0; i < items.length; i++) { var m = items[i]; if (m.stage === 'MEDIA' && m.at >= f.at) { out.push({ from: f, to: m, leadMin: Math.round((m.at - f.at) / 60000) }); return; } }
    });
    return out;
  }

  return { staleLevel: staleLevel, mmss: mmss, isNewRow: isNewRow, createStore: createStore, createTransport: createTransport, sankeyLayout: sankeyLayout, leadLines: leadLines };
});
