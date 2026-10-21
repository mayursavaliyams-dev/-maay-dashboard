/* ═══════════════════════════════════════════════════════════════════════════
   fo-live.js — T229 (S1 MAILBOX 2026-10-14 15:4x, owner order): the "F&O LIVE" list on /watchlists.html.
   docs/233 §T229 · backend docs/259 (watchlist-fo.js, S1).

   DATA   GET /api/watchlist/fo-live → { ok, info:'INFO_ONLY', universe:{count, source, day}, ts, n,
            rows:[{ symbol, ltp, chgPct, open, dayHigh, dayLow, prevClose, volume, volVsAvg20, futOI, futOiChgPct,
                    atmStrike, atmCE, atmPE, scannerScore 1-10, sign '+'|'−'|'±', side CALL|PUT|WAIT, emaStack,
                    runningStrikesCount, resultDate {date, when}, banFlag, updatedAt }], definitions{}, push{},
            refs:{ lastBhav:'eq-YYYYMMDD.csv.gz', … } }
          T240: refs.lastBhav → "base = bhav <day>" chip (amber + "2-day change" when older than the weekday
          before universe.day; holidays not known → the tooltip says so). Label only, values as sent.
          WS /ws/watchlist-fo: hello {snapshot: <the same answer>} then {type:'delta', ts, rows:[{symbol, <changed>}]}
          (≤ 2 a second). Socket down → GET ?since=<ts of the last answer> every 10 s (push.pollFallbackSec).
          T243: deltas carry no refs / universe → socket live → one GET ?since= every REFS_SEC (300 s) re-reads them.
   SHOWS  exactly what the server sends: null → "—" (never 0); sign / side / emaStack / score as sent — the page
          computes no direction; side is INFO_ONLY (not a trade). Contract names in the owner format with the
          shared Copy + ↗ Broker buttons (contract-name.js). The server's definitions{} are the column tooltips.
   FILTERS  search (symbol) · CALL / PUT side · Score ≥ 7 · Results (today / next / last) · In ban — they only
          FILTER rows (AND). Sort by Score high → low by default; headers sort (UIKit.table).
   LIVE   rows are updated IN PLACE (cell by cell, short flash); a row that enters / leaves the filter → one
          redraw at most per second. Off (toggle) → socket closed, no GET.
   PHONE  ≤ 600 px: cards. No silent catch: every failure goes through window.agCatch. GET only.
   ═══════════════════════════════════════════════════════════════════════════ */
(function (root) {
  'use strict';
  if (root.FoLive) return;
  var agCatch = root.agCatch || (function () {
    var f = function (tag, e, why) {
      var r = f.counts[tag] || (f.counts[tag] = { n: 0, last: '', why: why || null });
      r.n++; r.last = String((e && e.message) || e).slice(0, 200);
      if (!why && typeof console !== 'undefined') console.warn('[caught] ' + tag + ': ' + r.last);
    };
    f.counts = {}; root.agCatch = f; return f;
  })();

  var API = '/api/watchlist/fo-live';
  var WS_PATH = '/ws/watchlist-fo';
  var LS = 'ag.foLive.v1';
  var REFS_SEC = 300; // T243: refs / universe re-read while the WebSocket is live (deltas do not carry them)
  /* [label, definitions key for the tooltip] */
  var COLS = [['Stock'], ['LTP'], ['Chg %', 'chgPct'], ['Day low – high'], ['Vol × 20d', 'volVsAvg20'], ['Fut OI chg %', 'futOiChgPct'],
    ['CE (ATM strike)'], ['PE (ATM strike)'], ['Score', 'scannerScore'], ['±', 'sign'], ['Side', 'side'], ['EMA stack', 'emaStack'],
    ['Running', 'runningStrikesCount'], ['Results', 'resultDate'], ['Ban']];
  var SORT_LABEL = 'Score';

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function num(v) { if (v === null || v === undefined || v === '' || typeof v === 'boolean') return null; var n = Number(v); return isFinite(n) ? n : null; }
  var DASH = '<span class="fl-na" title="no data">—</span>';
  function fixed(v, d, u) { var n = num(v); return n === null ? DASH : esc(n.toFixed(d)) + (u || ''); }
  function signed(v, d, u) {
    var n = num(v); if (n === null) return DASH;
    return '<span class="' + (n > 0 ? 'fl-up' : n < 0 ? 'fl-down' : '') + '">' + (n > 0 ? '+' : n < 0 ? '−' : '') + esc(Math.abs(n).toFixed(d)) + (u || '') + '</span>';
  }
  function price(v) { var n = num(v); return n === null ? DASH : esc(n.toFixed(2)); }

  /* ── filters ─────────────────────────────────────────────────────────── */
  var FILTERS = [
    { id: 'call', label: 'CALL side', group: 'side', tip: 'side = CALL as sent (INFO_ONLY, not a trade)', test: function (r) { return r.side === 'CALL'; } },
    { id: 'put', label: 'PUT side', group: 'side', tip: 'side = PUT as sent (INFO_ONLY, not a trade)', test: function (r) { return r.side === 'PUT'; } },
    { id: 's7', label: 'Score ≥ 7', group: 'score', tip: 'scannerScore ≥ 7 as sent', test: function (r) { var s = num(r.scannerScore); return s !== null && s >= 7; } },
    { id: 'res', label: 'Results', group: 'res', tip: 'a results board meeting within 3 sessions (today / next / last)', test: function (r) { return !!(r.resultDate && r.resultDate.date); } },
    { id: 'ban', label: 'In ban', group: 'ban', tip: 'NSE F&O ban list = yes', test: function (r) { return r.banFlag === true; } }
  ];
  function filterById(id) { for (var i = 0; i < FILTERS.length; i++) if (FILTERS[i].id === id) return FILTERS[i]; return null; }
  /** pick / unpick one chip: picking clears the other chip of the same group; unknown ids are dropped */
  function toggleFilter(sel, id) {
    var p = filterById(id), cur = (sel || []).filter(function (x) { return !!filterById(x); });
    if (!p) return cur;
    if (cur.indexOf(id) >= 0) return cur.filter(function (x) { return x !== id; });
    return cur.filter(function (x) { return filterById(x).group !== p.group; }).concat(id);
  }
  function matches(r, sel, q) {
    var s = String(q || '').trim().toUpperCase();
    if (s && String(r.symbol || '').toUpperCase().indexOf(s) < 0) return false;
    return (sel || []).map(filterById).filter(Boolean).every(function (p) { return p.test(r); });
  }
  function applyFilters(rows, sel, q) { return (rows || []).filter(function (r) { return matches(r, sel, q); }); }
  /** Score high → low; a missing score sinks to the bottom; ties by symbol */
  function sortRows(rows) {
    return (rows || []).slice().sort(function (a, b) {
      var x = num(a.scannerScore), y = num(b.scannerScore);
      if (x !== y) { if (x === null) return 1; if (y === null) return -1; return y - x; }
      return String(a.symbol).localeCompare(String(b.symbol));
    });
  }

  /* ── merge: hello replaces, delta changes only the fields it carries ─── */
  /** returns the symbols whose row changed (a new symbol is added) */
  function mergeRows(map, rows) {
    var changed = [];
    (rows || []).forEach(function (d) {
      if (!d || d.symbol == null) return;
      var k = String(d.symbol), cur = map[k];
      if (!cur) { map[k] = Object.assign({}, d); changed.push(k); return; }
      var any = false;
      Object.keys(d).forEach(function (f) { if (JSON.stringify(cur[f]) !== JSON.stringify(d[f])) { cur[f] = d[f]; any = true; } });
      if (any) changed.push(k);
    });
    return changed;
  }

  /* ── one row → cells ─────────────────────────────────────────────────── */
  function contractHtml(name) {
    if (name == null || name === '') return DASH;
    return window.agContract ? window.agContract.html({ contractName: name }) : esc(name);
  }
  function signHtml(s) {
    if (s == null || s === '') return DASH;
    var c = s === '+' ? 'fl-up' : (s === '−' || s === '-') ? 'fl-down' : 'fl-mixed';
    return '<b class="' + c + '" title="sign as sent by the server">' + esc(s) + '</b>';
  }
  function sideHtml(s) {
    if (s == null || s === '') return DASH;
    var c = s === 'CALL' ? 'fl-call' : s === 'PUT' ? 'fl-put' : 'fl-wait';
    return '<span class="fl-side ' + c + '" title="INFO_ONLY — not a trade">' + esc(s) + '</span>';
  }
  function stackHtml(s) {
    if (s == null || s === '') return DASH;
    return '<span class="' + (s === 'UP' ? 'fl-up' : s === 'DOWN' ? 'fl-down' : 'fl-mixed') + '">' + esc(s) + '</span>';
  }
  function resultHtml(rd) {
    if (!rd || !rd.date) return DASH;
    return '<span class="fl-res" title="results board meeting ' + esc(rd.date) + '">' + esc(rd.when || '') + ' · ' + esc(rd.date) + '</span>';
  }
  function banHtml(b) {
    // T230: "&amp;" — a raw "&" is re-serialised by the browser, so td.innerHTML never equalled this string and the
    // BAN cell was rewritten + flashed on every delta with no change (measured live 10-21 09:20: 19 of 19 flashes)
    if (b === true) return '<span class="fl-ban" title="in the NSE F&amp;O ban list">BAN</span>';
    if (b === false) return '<span class="fl-na">no</span>';
    return DASH;
  }
  function rangeHtml(r) {
    if (num(r.dayLow) === null && num(r.dayHigh) === null) return DASH;
    return price(r.dayLow) + ' – ' + price(r.dayHigh);
  }
  function stockHtml(r) {
    if (root.agLinks && root.agLinks.stockUrl) return '<a class="fl-sym" href="' + esc(root.agLinks.stockUrl(r.symbol)) + '" title="Open ' + esc(r.symbol) + ' in Stock View">' + esc(r.symbol) + '</a>';
    return '<b class="fl-sym">' + esc(r.symbol) + '</b>';
  }
  /** the 15 cells of one row, in COLS order (HTML strings; every payload value escaped) */
  function cells(r) {
    return [stockHtml(r), price(r.ltp), signed(r.chgPct, 2, ' %'), rangeHtml(r), fixed(r.volVsAvg20, 2, '×'), signed(r.futOiChgPct, 2, ' %'),
      contractHtml(r.atmCE), contractHtml(r.atmPE), r.scannerScore == null ? DASH : '<b>' + esc(r.scannerScore) + '</b>',
      signHtml(r.sign), sideHtml(r.side), stackHtml(r.emaStack),
      r.runningStrikesCount == null ? DASH : esc(r.runningStrikesCount), resultHtml(r.resultDate), banHtml(r.banFlag)];
  }
  function rowHtml(r) {
    return '<tr class="fl-row" data-k="' + esc(r.symbol) + '">' + cells(r).map(function (c, i) { return '<td class="fl-c' + i + '">' + c + '</td>'; }).join('') + '</tr>';
  }
  function cardHtml(r) {
    function kv(k, v) { return '<span class="fl-kv"><span class="fl-c-k">' + esc(k) + '</span> ' + v + '</span>'; }
    var c = cells(r);
    return '<div class="fl-card" data-k="' + esc(r.symbol) + '">' +
      '<div class="fl-c-row"><b>' + c[0] + '</b> ' + c[1] + ' ' + c[2] + ' ' + c[10] + (r.banFlag === true ? ' ' + c[14] : '') + '</div>'   /* ban shown on a card only when it is true (a lone "no" read as noise at 390 px) */ +
      '<div class="fl-c-row">' + kv('Score', c[8]) + ' ' + kv('±', c[9]) + ' ' + kv('EMA', c[11]) + ' ' + kv('Vol×', c[4]) + ' ' + kv('Fut OI', c[5]) + '</div>' +
      '<div class="fl-c-row">' + kv('CE', c[6]) + '</div><div class="fl-c-row">' + kv('PE', c[7]) + '</div>' +
      (r.resultDate && r.resultDate.date ? '<div class="fl-c-row">' + kv('Results', c[13]) + '</div>' : '') + '</div>';
  }
  /** newest updatedAt of the rows (the data's own time), or null */
  function newestAt(map) {
    var best = null;
    Object.keys(map || {}).forEach(function (k) { var t = Date.parse(map[k].updatedAt); if (isFinite(t) && (best === null || t > best)) best = t; });
    return best;
  }
  function istClock(t) { return t == null ? '—' : new Date(t + 5.5 * 3600e3).toISOString().slice(11, 19) + ' IST'; }

  /* ── T240: which bhavcopy day volVsAvg20 / futOiChgPct are measured against (refs.lastBhav as sent) ── */
  /** the weekday before an ISO day (Sat/Sun skipped; exchange holidays are NOT known here), or null */
  function prevWeekday(day) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day || ''))) return null;
    var t = Date.parse(day + 'T00:00:00Z'); if (!isFinite(t)) return null;
    do { t -= 864e5; } while ([0, 6].indexOf(new Date(t).getUTCDay()) >= 0);
    return new Date(t).toISOString().slice(0, 10);
  }
  /** refs.lastBhav "eq-20261012.csv.gz" + universe.day → { day, stale, text, tip }; stale null = cannot tell */
  function bhavBase(refs, sessionDay) {
    var raw = refs && refs.lastBhav != null ? String(refs.lastBhav) : null;
    var m = raw && /(\d{4})(\d{2})(\d{2})/.exec(raw);
    var day = m ? m[1] + '-' + m[2] + '-' + m[3] : null;
    var prev = prevWeekday(sessionDay);
    var stale = day && prev ? day < prev : null;
    var text = 'base = bhav ' + (day || '—') + (stale ? ' (2-day change)' : '');
    var tip = 'Vol × 20d and Fut OI chg % are measured against this bhavcopy day (refs.lastBhav ' + (raw == null ? 'not sent' : '"' + raw + '"') + ').';
    if (stale) tip += ' It is older than ' + prev + ', the weekday before the session ' + sessionDay + ' — the change spans more than one day (exchange holidays not checked).';
    else if (stale === null) tip += ' Cannot tell if it is the previous trading day (' + (day ? 'session day unknown' : 'no date in the file name') + ').';
    return { day: day, stale: stale, text: text, tip: tip };
  }

  /* ── page ────────────────────────────────────────────────────────────── */
  function readPrefs() { try { var p = JSON.parse(localStorage.getItem(LS) || '{}'); return { on: !!p.on, sel: Array.isArray(p.sel) ? p.sel : [] }; } catch (e) { agCatch('fo-live.prefs', e, 'no localStorage'); return { on: false, sel: [] }; } }
  function writePrefs(p) { try { localStorage.setItem(LS, JSON.stringify(p)); } catch (e) { agCatch('fo-live.prefs.save', e, 'no localStorage'); } }

  function mount() {
    var $ = function (id) { return document.getElementById(id); };
    var card = $('flCard'), toggle = $('flToggle'), tbody = $('flRows'), cardsBox = $('flCards');
    if (!card || !toggle || !tbody) return null;
    var S = { prefs: readPrefs(), map: {}, ts: null, defs: {}, info: null, universe: null, refs: null, ws: null, wsLive: false, wsTries: 0, poll: null, redraw: null, q: '', err: null, pollSec: 10 };

    function note(t, bad) { var n = $('flNote'); n.textContent = t || ''; n.classList.toggle('bad', !!bad); }
    function paintHead() {
      $('flInfo').innerHTML = S.info ? '<span class="tag rs-info" title="information only — not a trade">' + esc(S.info) + '</span>' : '';
      $('flConn').textContent = !S.prefs.on ? '' : S.wsLive ? 'live (WebSocket)' : S.poll ? 'polling every ' + S.pollSec + ' s' : 'connecting…';
      $('flAge').textContent = 'updated ' + istClock(newestAt(S.map));
      var bb = $('flBase');
      if (bb) {
        var b = S.refs || S.universe ? bhavBase(S.refs, S.universe && S.universe.day) : null;
        bb.hidden = !b; bb.textContent = b ? b.text : ''; bb.title = b ? b.tip : '';
        bb.classList.toggle('no', !!(b && b.stale));
      }
    }
    function headHtml() {
      return '<tr>' + COLS.map(function (c) { var t = c[1] && S.defs[c[1]]; return '<th scope="col"' + (t ? ' title="' + esc(t) + '"' : '') + '>' + esc(c[0]) + '</th>'; }).join('') + '</tr>';
    }
    function visible() { return sortRows(applyFilters(Object.keys(S.map).map(function (k) { return S.map[k]; }), S.prefs.sel, S.q)); }
    function render() {
      var rows = visible(), all = Object.keys(S.map).length;
      $('flCount').textContent = rows.length + ' of ' + all + ' stocks' + (S.universe && S.universe.count != null ? ' · universe ' + S.universe.count + ' (' + (S.universe.source || 'server') + ')' : '');
      var empty = all ? 'No stock matches these filters.' : (S.err ? 'No data: ' + S.err : 'loading…');
      tbody.innerHTML = rows.length ? rows.map(rowHtml).join('') : '<tr><td colspan="' + COLS.length + '" class="muted">' + esc(empty) + '</td></tr>';
      cardsBox.innerHTML = rows.length ? rows.map(cardHtml).join('') : '<div class="muted">' + esc(empty) + '</div>';
      if (S.T) S.T.decorate();
      paintHead();
    }
    function laterRender() { if (!S.redraw) S.redraw = setTimeout(function () { S.redraw = null; render(); }, 1000); }
    /** a delta: change the shown cells in place; a row entering / leaving the filter → one redraw (≤ 1 s) */
    function applyChanged(keys) {
      var need = false;
      keys.forEach(function (k) {
        var r = S.map[k], tr = tbody.querySelector('tr[data-k="' + (root.CSS && CSS.escape ? CSS.escape(k) : k) + '"]');
        var want = matches(r, S.prefs.sel, S.q);
        if (!tr) { if (want) need = true; return; }
        if (!want) { need = true; return; }
        var c = cells(r);
        [].forEach.call(tr.children, function (td, i) { if (td.innerHTML !== c[i]) { td.innerHTML = c[i]; td.classList.add('rs-flash'); } });
        var cd = cardsBox.querySelector('[data-k="' + (root.CSS && CSS.escape ? CSS.escape(k) : k) + '"]');
        if (cd) cd.outerHTML = cardHtml(r);
      });
      if (need) laterRender();
      setTimeout(function () { [].forEach.call(card.querySelectorAll('.rs-flash'), function (x) { x.classList.remove('rs-flash'); }); }, 900);
      paintHead();
    }
    function take(p, full) {
      if (!p || !Array.isArray(p.rows)) return;
      if (p.definitions) { S.defs = p.definitions; $('flHead').innerHTML = headHtml(); }
      if (p.info) S.info = p.info;
      if (p.universe) S.universe = p.universe;
      if (p.refs) S.refs = p.refs;
      if (p.push && num(p.push.pollFallbackSec)) S.pollSec = num(p.push.pollFallbackSec);
      if (num(p.ts) !== null) S.ts = num(p.ts);
      S.err = null;
      if (full) { S.map = {}; mergeRows(S.map, p.rows); render(); note(''); }
      else applyChanged(mergeRows(S.map, p.rows));
    }
    function get(since) {
      var url = API + (since != null ? '?since=' + encodeURIComponent(since) : '');
      return fetch(url, { cache: 'no-store' }).then(function (r) {
        return r.json().catch(function (e) { agCatch('fo-live.json', e, 'unreadable answer'); return null; }).then(function (j) {
          if (!r.ok || !j || j.ok === false) throw new Error('HTTP ' + r.status + (j && (j.error || j.why) ? ' ' + (j.error || j.why) : ''));
          return j;
        });
      });
    }
    function load(since) {
      return get(since).then(function (j) { take(j, since == null); })
        .catch(function (e) {
          agCatch('fo-live.get', e, 'shown on the page');
          S.err = String(e && e.message || e);
          note('Not updated: ' + S.err + (Object.keys(S.map).length ? ' — the rows below are from the last answer (see "updated").' : ''), true);
          if (!Object.keys(S.map).length) render();
        });
    }
    function stopPoll() { if (S.poll) { clearInterval(S.poll); S.poll = null; } }
    function startPoll() {
      if (S.poll || !S.prefs.on) return;
      S.poll = setInterval(function () { if (!document.hidden) load(S.ts); }, S.pollSec * 1000);
      paintHead();
    }
    function socket() {
      if (!root.WebSocket || !S.prefs.on || S.ws) return;
      var ws;
      try { ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + WS_PATH); }
      catch (e) { agCatch('fo-live.ws', e, 'polling instead'); startPoll(); return; }
      S.ws = ws;
      ws.onopen = function () { S.wsLive = true; S.wsTries = 0; stopPoll(); paintHead(); };
      ws.onmessage = function (m) {
        var j; try { j = JSON.parse(m.data); } catch (e) { agCatch('fo-live.ws.msg', e, 'bad message skipped'); return; }
        if (j && j.type === 'hello' && j.snapshot) take(j.snapshot, true);
        else if (j && j.type === 'delta') take(j, false);
      };
      ws.onclose = function () {
        S.ws = null; S.wsLive = false;
        if (!S.prefs.on) return;
        startPoll();
        var wait = Math.min(60, 5 * Math.pow(2, S.wsTries++)) * 1000;
        setTimeout(socket, wait);
      };
      ws.onerror = function () { agCatch('fo-live.ws.err', 'socket error', 'polling until it reconnects'); };
    }
    function stop() {
      stopPoll();
      if (S.ws) { var w = S.ws; S.ws = null; S.wsLive = false; try { w.close(); } catch (e) { agCatch('fo-live.ws.close', e, 'already closed'); } }
    }
    function start() { load(null).then(function () { socket(); if (!S.wsLive) startPoll(); }); }

    function paintChips() {
      $('flFilters').innerHTML = FILTERS.map(function (p) {
        var on = S.prefs.sel.indexOf(p.id) >= 0;
        return '<button type="button" class="rs-chip' + (on ? ' on' : '') + '" data-f="' + p.id + '" aria-pressed="' + on + '" title="' + esc(p.tip) + '">' + esc(p.label) + '</button>';
      }).join('');
    }
    $('flFilters').addEventListener('click', function (e) {
      var b = e.target.closest('[data-f]'); if (!b) return;
      S.prefs.sel = toggleFilter(S.prefs.sel, b.getAttribute('data-f')); writePrefs(S.prefs); paintChips(); render();
    });
    $('flSearch').addEventListener('input', function () { S.q = this.value; render(); });
    function paintToggle() {
      toggle.setAttribute('aria-pressed', S.prefs.on ? 'true' : 'false');
      toggle.classList.toggle('on', S.prefs.on);
      card.hidden = !S.prefs.on;
    }
    toggle.addEventListener('click', function () {
      S.prefs.on = !S.prefs.on; writePrefs(S.prefs); paintToggle();
      if (S.prefs.on) start(); else { stop(); paintHead(); }
    });

    $('flHead').innerHTML = headHtml();
    if (root.UIKit && root.UIKit.table) {
      root.UIKit.table($('flTable'), { key: 'watchlists-fo-live', sort: 'dom', stick: 1, toolbar: $('flTools') })
        .then(function (T) { S.T = T; if (T) { if (!T.sort) T.sort = { label: SORT_LABEL, dir: -1 }; T.decorate(); } })
        .catch(function (e) { agCatch('fo-live.table', e); });
    }
    document.addEventListener('visibilitychange', function () { if (!document.hidden && S.prefs.on && !S.wsLive) load(S.ts); });
    setInterval(function () { if (!document.hidden && S.prefs.on) paintHead(); }, 10000);
    // T243: WS deltas carry no refs / universe → while the socket is live one small ?since= GET every REFS_SEC
    // keeps the "base = bhav <day>" chip on the server's current file (a bhav can land later the same day, S1 T237)
    setInterval(function () { if (!document.hidden && S.prefs.on && S.wsLive) load(S.ts); }, REFS_SEC * 1000);

    paintChips(); paintToggle();
    if (S.prefs.on) start();
    return { state: S, render: render, take: take };
  }

  root.FoLive = { COLS: COLS, FILTERS: FILTERS, SORT_LABEL: SORT_LABEL, toggleFilter: toggleFilter, applyFilters: applyFilters, matches: matches,
    sortRows: sortRows, mergeRows: mergeRows, cells: cells, rowHtml: rowHtml, cardHtml: cardHtml, newestAt: newestAt, prevWeekday: prevWeekday, bhavBase: bhavBase, mount: mount, API: API, WS_PATH: WS_PATH, REFS_SEC: REFS_SEC };
})(typeof window !== 'undefined' ? window : this);
