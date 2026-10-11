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

  /* ── T25 (docs/235): keyed join, NEW-since-last-look, changes feed, pause queue, live state ── */

  /** D3-style keyed join WITHOUT the D3 library (the page loads no external library, docs/220 §2):
   *  oldKeys = keys already drawn, list = new data, keyFn(d) = stable key (stock symbol / item id).
   *  → { enter:[{key,d}], update:[{key,d}], exit:[key] } — duplicates in list are dropped (first wins). */
  function keyedJoin(oldKeys, list, keyFn) {
    var old = {}, seen = {}, enter = [], update = [], exit = [];
    (oldKeys || []).forEach(function (k) { old[String(k)] = 1; });
    (list || []).forEach(function (d, i) {
      var k = String(keyFn(d, i)); if (seen[k]) return; seen[k] = 1;
      (old[k] ? update : enter).push({ key: k, d: d });
    });
    Object.keys(old).forEach(function (k) { if (!seen[k]) exit.push(k); });
    return { enter: enter, update: update, exit: exit };
  }

  /** NEW since the viewer's last look. A thing is NEW when it appeared after lastSeen; its badge fades
   *  `min` minutes after this page FIRST showed it (so an item that arrived while you were away is
   *  still flagged when you come back, and then fades). lastSeen null (first visit) → the last `min` minutes. */
  function createNewTracker(lastSeen, openedAt, min) {
    var ls = isFinite(lastSeen) && lastSeen > 0 ? lastSeen : (openedAt - (min || 30) * 60000);
    var first = new Map();
    return {
      lastSeen: ls,
      isNew: function (key, appearedAt, now, m) {
        if (!isFinite(appearedAt) || appearedAt <= ls) return false;
        var f = first.get(key); if (f === undefined) { f = now; first.set(key, f); }
        return now - f < (m || min || 30) * 60000;
      },
      size: function () { return first.size; }
    };
  }
  var SEEN_KEY = 'ag-nd-lastseen';
  /** localStorage can be missing or throw (private window, blocked site data): null, never a throw */
  function readLastSeen(storage) {
    try { var v = Number(storage && storage.getItem(SEEN_KEY)); return isFinite(v) && v > 0 ? v : null; } catch (_) { return null; }
  }
  function writeLastSeen(storage, t) {
    try { if (!storage || !isFinite(t)) return false; storage.setItem(SEEN_KEY, String(Math.round(t))); return true; } catch (_) { return false; }
  }
  /** what "last look" to save: while Paused with updates waiting the viewer has NOT seen them, so save the
   *  time of the data on screen (updatedAt), else now */
  function lastSeenToSave(now, paused, pending, updatedAt) {
    return paused && pending > 0 && isFinite(updatedAt) && updatedAt > 0 ? Math.min(now, updatedAt) : now;
  }

  /** the changes feed: one entry per stock that changed in one applied update (newest first in the store) */
  var FEED_MAX = 50;
  function diffEntries(before, rows, removed, at) {
    var out = [];
    (rows || []).forEach(function (r) {
      var b = before[r.symbol];
      if (!b) { out.push({ at: at, kind: 'added', symbol: r.symbol, to: r.score, side: r.side, items: r.count }); return; }
      if (b.score !== r.score || b.side !== r.side) out.push({ at: at, kind: 'score', symbol: r.symbol, from: b.score, to: r.score, prevSide: b.side, side: r.side, items: r.count, addedItems: (r.count || 0) - (b.count || 0) });
      else if (b.count !== r.count) out.push({ at: at, kind: 'items', symbol: r.symbol, to: r.score, side: r.side, items: r.count, addedItems: (r.count || 0) - (b.count || 0) });
    });
    (removed || []).forEach(function (sym) { var b = before[sym] || {}; out.push({ at: at, kind: 'removed', symbol: sym, from: b.score === undefined ? null : b.score, prevSide: b.side || null }); });
    return out;
  }

  /** tooltip HTML from a string that may carry news text: everything is escaped, then ONLY <b> </b> <i> </i> <br>
   *  come back. A headline can never inject markup (test/ui-news-diagram.test.js). */
  function safeTipHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; })
      .replace(/&lt;(\/?)(b|i)&gt;/g, '<$1$2>').replace(/&lt;br\s*\/?&gt;/g, '<br>');
  }

  /** poll period: pollSec while visible, ×5 while the tab is hidden (back-off) */
  function pollEveryMs(pollSec, hidden) { return (pollSec > 0 ? pollSec : 60) * 1000 * (hidden ? 5 : 1); }

  /* IST helpers on epoch ms */
  var IST_MS = 5.5 * 3600e3;
  function istMin(t) { var d = new Date(t + IST_MS); return d.getUTCHours() * 60 + d.getUTCMinutes(); }
  function istDay(t) { return new Date(t + IST_MS).toISOString().slice(0, 10); }
  function hmMin(s) { var m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : null; }
  function istHm(t) { return isFinite(t) && t ? new Date(t + IST_MS).toISOString().slice(11, 16) : '—'; }

  /**
   * The freshness banner (never shows old data as live). In:
   *   now, status ('LIVE'|'FINAL'|null), lastRunAt, frozenAt, market {tradingDay, open}, ui {staleOrangeMin, staleRedMin},
   *   finalAt '21:00', openAt '09:15', builderFrom '08:00', paused, pending, fixture, unreachable
   * Out: { kind, level: 'ok'|'amber'|'red'|'muted', text, ageMs }
   *   kind: FIXTURE · UNKNOWN · FINAL · LIVE · STALE (amber) · STALE_RED · PAUSED · FROZEN (after 21:00) ·
   *         PREOPEN (before 09:15, yesterday's state labelled) · CLOSED (weekend / holiday) · EVENING (15:30–21:00)
   * Thresholds are the backend's (view().ui, config/news-diagram.json); in market hours only, as docs/220 §1.
   */
  function liveState(o) {
    o = o || {};
    var now = isFinite(o.now) ? o.now : Date.now(), ui = o.ui || { staleOrangeMin: 15, staleRedMin: 30 };
    var age = isFinite(o.lastRunAt) && o.lastRunAt > 0 ? now - o.lastRunAt : null;
    var mm = function (ms) { return ms === null ? '—' : Math.max(0, Math.round(ms / 60000)) + ' min'; };
    var lastTxt = age === null ? 'no update yet' : 'last update ' + (istDay(o.lastRunAt) === istDay(now) ? '' : istDay(o.lastRunAt) + ' ') + istHm(o.lastRunAt) + ' IST';
    var res = function (kind, level, text) { return { kind: kind, level: level, text: text, ageMs: age }; };
    if (o.fixture) return res('FIXTURE', 'amber', 'FIXTURE — sample data from /js/fixtures/news-diagram-live.json, not the live builder');
    if (o.status === 'FINAL') return res('FINAL', 'muted', 'FINAL — this window was frozen at ' + istHm(o.frozenAt || o.lastRunAt) + ' IST; it never changes again');
    if (age === null) return res('UNKNOWN', 'amber', 'No builder run yet — the data age is unknown, so nothing here is live');
    var m = istMin(now), FIN = hmMin(o.finalAt) || 21 * 60, OPEN = hmMin(o.openAt) || 9 * 60 + 15;
    var mk = o.market || {}, trading = !!mk.tradingDay;
    var unr = o.unreachable ? ' · server not reachable' : '';
    if (mk.open) {
      var lvl = staleLevel(age, true, ui);
      if (lvl === 'red') return res('STALE_RED', 'red', 'STALE — data ' + mm(age) + ' old (over ' + ui.staleRedMin + ' min in market hours) · ' + lastTxt + unr);
      if (lvl === 'stale') return res('STALE', 'amber', 'STALE — data ' + mm(age) + ' old (over ' + ui.staleOrangeMin + ' min in market hours) · ' + lastTxt + unr);
      if (o.unreachable) return res('STALE', 'amber', 'Server not reachable — showing the last data received · ' + lastTxt);
      if (o.paused) return res('PAUSED', 'amber', 'PAUSED — showing the data as of ' + lastTxt.replace('last update ', '') + (o.pending ? ' · ' + o.pending + ' update' + (o.pending > 1 ? 's' : '') + ' pending' : '') + ' · press Live to apply');
      return res('LIVE', 'ok', 'LIVE — ' + lastTxt + ' (' + mm(age) + ' ago)');
    }
    if (m >= FIN) return res('FROZEN', 'muted', 'Frozen for the day — the builder stopped at ' + o.finalAt + ' IST and resumes at ' + (o.builderFrom || '08:00') + ' on the next trading day / Saturday · ' + lastTxt + unr);
    if (!trading) return res('CLOSED', 'muted', 'Market closed today — showing the last saved state, not live · ' + lastTxt + unr);
    if (m < OPEN) {
      var old = istDay(o.lastRunAt) !== istDay(now);
      return res('PREOPEN', 'muted', (old ? "Before the market opens — showing YESTERDAY'S state" : 'Before the market opens — pre-open build') + ' · ' + lastTxt + ' · not live until ' + (o.openAt || '09:15') + unr);
    }
    return res('EVENING', 'muted', 'After the close — late items until ' + (o.finalAt || '21:00') + ', updates every 10 min · ' + lastTxt + ' (' + mm(age) + ' ago)' + unr);
  }

  /** a fixture frame uses second offsets from "now" for every time field: rebase them to epoch ms */
  var TIME_KEYS = { at: 1, seen: 1, createdAt: 1, changedAt: 1, scoreChangedAt: 1, updatedAt: 1, lastRunAt: 1, nextRunAt: 1, frozenAt: 1, lastAt: 1, start: 1, end: 1, lastOkAt: 1, now: 1 };
  function rebaseFixture(x, now) {
    if (Array.isArray(x)) return x.map(function (v) { return rebaseFixture(v, now); });
    if (!x || typeof x !== 'object') return x;
    var o = {};
    for (var k in x) {
      var v = x[k];
      if (TIME_KEYS[k] && typeof v === 'number' && Math.abs(v) < 1e9) o[k] = now + v * 1000;
      else if ((k === 'from' || k === 'to') && typeof v === 'number' && Math.abs(v) < 1e9) o[k] = new Date(now + v * 1000).toISOString();
      else o[k] = rebaseFixture(v, now);
    }
    return o;
  }

  function createStore() {
    var s = {
      day: null, status: null, rows: new Map(), order: [], updatedAt: null, lastRunAt: null, nextRunAt: null,
      counts: null, changes: [], sources: [], window: null, market: null, ui: null, note: null,
      paused: false, pendingNew: 0, queued: false,
      pending: 0, queuedKeys: [], feed: [],                                    // T25: distinct queued updates; the changes feed (newest first, ≤ 50)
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
      var out = { added: [], changed: [], removed: [], feed: [], unchanged: false, dayChanged: false };
      if (!p || !p.ok) return out;
      var first = s.updatedAt === null || p.day !== s.day;                  // a first load / a new day is not a "change"
      if (p.day !== s.day) { s.rows = new Map(); s.order = []; s.day = p.day; s.feed = []; out.dayChanged = true; }
      ['status', 'lastRunAt', 'nextRunAt', 'sources', 'window', 'market', 'ui', 'note', 'counts', 'frozenAt'].forEach(function (k) { if (p[k] !== undefined) s[k] = p[k]; });
      if (p.unchanged) { out.unchanged = true; return out; }
      var before = {};
      s.rows.forEach(function (r, k) { before[k] = { score: r.score, side: r.side, count: r.count }; });
      if (!p.delta) {
        var keep = {}; (p.rows || []).forEach(function (r) { keep[r.symbol] = 1; });
        s.rows.forEach(function (_v, k) { if (!keep[k]) { s.rows.delete(k); out.removed.push(k); } });
      }
      (p.rows || []).forEach(function (r) { var w = mergeRow(r); if (w === 'added') out.added.push(r.symbol); else if (w === 'changed') out.changed.push(r.symbol); });
      if (p.ranks) {
        s.order = p.ranks.map(function (x) { var row = s.rows.get(x[0]); if (row) { row.rank = x[1]; row.prevRank = x[2]; } return x[0]; });
      } else s.order = Array.from(s.rows.keys());
      if (p.changes) s.changes = p.changes;
      if (!first) {
        out.feed = diffEntries(before, p.rows, out.removed, isFinite(p.updatedAt) ? p.updatedAt : Date.now());
        if (out.feed.length) { s.feed = out.feed.slice().reverse().concat(s.feed).slice(0, FEED_MAX); }
      }
      s.updatedAt = p.updatedAt;
      return out;
    }
    /* one queued update counted once, whether it came by push or by poll (key = its updatedAt / lastRunAt) */
    function queueKey(k) {
      k = String(k == null ? 'u' + (s.queuedKeys.length + 1) : k);
      if (s.queuedKeys.indexOf(k) < 0) s.queuedKeys.push(k);
      s.pending = s.queuedKeys.length; s.queued = true;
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
      if (s.paused) { s.pendingNew += news; queueKey(m.updatedAt || m.lastRunAt); return 'queued'; }
      return 'fetch';
    }
    /** Paused + polling: a changed poll answer is counted, not applied ('queued' | 'ignore') */
    function queuePoll(p) {
      if (!p || !p.ok) return 'ignore';
      if (isFinite(p.lastRunAt)) s.lastRunAt = p.lastRunAt;
      if (isFinite(p.nextRunAt)) s.nextRunAt = p.nextRunAt;
      if (p.unchanged || !s.paused) return 'ignore';
      queueKey(p.updatedAt);
      return 'queued';
    }
    /** Pause keeps collecting (the builder never stops); Live applies what was queued with one fetch */
    function setPaused(on) {
      s.paused = !!on;
      if (!s.paused && s.queued) { s.queued = false; s.pendingNew = 0; s.pending = 0; s.queuedKeys = []; return 'fetch'; }
      return 'none';
    }
    function visible() {
      var v = s.view, q = String(v.q || '').trim().toUpperCase();
      return s.order.map(function (k) { return s.rows.get(k); }).filter(function (r) {
        return r && (v.side === 'ALL' || r.side === v.side) && (r.score || 0) >= v.minScore && (!q || r.symbol.indexOf(q) >= 0);
      });
    }
    return { s: s, apply: apply, onPush: onPush, queuePoll: queuePoll, setPaused: setPaused, visible: visible };
  }

  /* push first; on an error poll every pollSec until the stream opens again.
     T25: shouldPoll(now, everyMs) takes an optional period (pollEveryMs: ×5 while the tab is hidden);
     onHidden() = the stream was closed for a hidden tab → poll at the backed-off period */
  function createTransport(pollSec) {
    var t = { mode: 'connecting', lastPollAt: 0, errors: 0 };
    return {
      t: t,
      onOpen: function () { t.mode = 'sse'; },
      onError: function () { t.mode = 'poll'; t.errors++; },
      onHidden: function () { t.mode = 'hidden'; },
      shouldPoll: function (now, everyMs) { if (t.mode === 'sse') return false; if (now - t.lastPollAt >= (everyMs || pollSec * 1000)) { t.lastPollAt = now; return true; } return false; }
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

  return { staleLevel: staleLevel, mmss: mmss, isNewRow: isNewRow, createStore: createStore, createTransport: createTransport, sankeyLayout: sankeyLayout, leadLines: leadLines,
    keyedJoin: keyedJoin, createNewTracker: createNewTracker, readLastSeen: readLastSeen, writeLastSeen: writeLastSeen, lastSeenToSave: lastSeenToSave,
    diffEntries: diffEntries, FEED_MAX: FEED_MAX, safeTipHtml: safeTipHtml, pollEveryMs: pollEveryMs, liveState: liveState, rebaseFixture: rebaseFixture, istMin: istMin, istDay: istDay };
});
