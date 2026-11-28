/**
 * live-edge-view.js — T283K "LIVE EDGE" partition (public/live-edge.html). INFO_ONLY.
 * Pure HTML builders (no DOM, no fetch) so test/ui-live-edge.test.js runs them in node.
 *
 * Tabs and their routes (vendor/oneside-kit/docs/API.yaml v1.0.1):
 *   ONE-SIDE    GET /api/continuous/board · /api/continuous/sectors · /api/continuous/:symbol (drawer)
 *   OPTIONS     GET /api/edge/options?symbol=        (live; SAMPLE fixture only on a non-200)
 *   MOVERS      GET /api/edge/movers                 (live; SAMPLE fixture only on a non-200)
 *   STRATEGIES  GET /api/edge/strategies + WHEN box  + /api/edge/when (live; SAMPLE on non-200; matrix = 19-day E13 file)
 *   ANALYSIS    GET /api/edge/analysis               (live; SAMPLE on non-200)
 *   VERIFY      GET /api/edge/verify/stats           (live; SAMPLE on non-200)
 *   DAILY       reports/oneside/<date>.md            (no route serves it yet → the recorded 23-11 report)
 *   EARLY 9:15  GET /api/early915/board              (T281E, js/early915-view.js)
 * Rules: English labels · red/green by direction · WAIT rows grey · UNVERIFIED rows never show CALL/PUT ·
 * null → "—", never 0 · STALE when the payload is older than 2 min. Nothing is recomputed from raw data.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LiveEdgeView = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var DASH = '—';
  var STALE_MS = 2 * 60 * 1000;

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function isNum(x) { return typeof x === 'number' && isFinite(x); }
  function num(x, d) { return isNum(x) ? x.toFixed(d == null ? 2 : d) : DASH; }
  function pct(x, d) { return isNum(x) ? x.toFixed(d == null ? 1 : d) + '%' : DASH; }
  function int(x) { return isNum(x) ? String(Math.round(x)).replace(/\B(?=(\d{3})+(?!\d))/g, ',') : DASH; }
  function signed(x, d) { return isNum(x) ? (x > 0 ? '+' : '') + x.toFixed(d == null ? 2 : d) : DASH; }
  function tsMs(v) { if (isNum(v)) return v; var t = v ? Date.parse(v) : NaN; return isFinite(t) ? t : null; }
  function istHm(ms) { if (!isNum(ms)) return DASH; var t = new Date(ms + 19800000); return ('0' + t.getUTCHours()).slice(-2) + ':' + ('0' + t.getUTCMinutes()).slice(-2); }
  function istDayHm(ms) { if (!isNum(ms)) return DASH; return new Date(ms + 19800000).toISOString().slice(5, 10) + ' ' + istHm(ms) + ' IST'; }
  /** Dhan news 📰 chip (js/news-chip.js, loaded by rail.js); '' when absent (node tests, no snapshot, no fresh news). */
  function dhanNews(sym) {
    var g = typeof window !== 'undefined' ? window : null; return g && g.agNews && typeof g.agNews.chip === 'function' ? (g.agNews.chip(sym) || '') : '';
  }

  var TABS = [
    { id: 'oneside', label: 'ONE-SIDE' }, { id: 'options', label: 'OPTIONS' }, { id: 'movers', label: 'MOVERS' },
    { id: 'strategies', label: 'STRATEGIES' }, { id: 'analysis', label: 'ANALYSIS' }, { id: 'verify', label: 'VERIFY' },
    { id: 'daily', label: 'DAILY' }, { id: 'early', label: 'EARLY 9:15' }, { id: 'optflow', label: 'OPTION FLOW' }
  ];

  /* ---- shared chips ---- */
  /** STALE when the newest asOf is older than 2 min (age shown); unknown asOf → "as of —". */
  function staleInfo(asOf, nowMs) {
    var t = tsMs(asOf);
    if (t == null) return { stale: null, ageSec: null };
    var age = nowMs - t;
    return { stale: age > STALE_MS, ageSec: Math.max(0, Math.round(age / 1000)) };
  }
  function ageText(sec) {
    if (!isNum(sec)) return DASH;
    if (sec < 120) return sec + ' s';
    if (sec < 7200) return Math.round(sec / 60) + ' min';
    if (sec < 172800) return Math.round(sec / 3600) + ' h';
    return Math.round(sec / 86400) + ' d';
  }
  function metaHtml(src, asOf, nowMs) {
    var h = '';
    if (src === 'replay') h += '<span class="le-chip a" title="No live answer from the API; this is a recorded day replayed offline">REPLAY · recorded day</span> ';
    if (src === 'sample') h += '<span class="le-chip a" title="The API is not built yet; the rows follow docs/API.yaml but are not market data">SAMPLE · API.yaml shape, not a measurement</span> ';
    var s = staleInfo(asOf, nowMs);
    h += '<span class="le-asof">as of ' + esc(istDayHm(tsMs(asOf))) + '</span>';
    if (s.stale) h += ' <span class="le-chip a" title="Older than 2 min">STALE · ' + esc(ageText(s.ageSec)) + '</span>';
    return h;
  }
  /** ✓ verified · ✗ UNVERIFIED (checks on hover) · — not sent. */
  function verifiedCell(r) {
    if (!r || r.verified == null) return '<span class="mu" title="verified not sent">' + DASH + '</span>';
    var t = (r.checks && r.checks.length ? r.checks.join(' · ') : 'no checks listed');
    return r.verified ? '<span class="le-ok" title="' + esc(t) + '">✓</span>' : '<span class="le-chip a" title="' + esc(t) + '">UNVERIFIED</span>';
  }
  /** CALL / PUT only when the row is verified (UNVERIFIED or unknown → WAIT, grey). */
  function sideChip(side, verified) {
    var s = side === 'CALL' || side === 'PUT' ? side : 'WAIT';
    if (verified !== true && s !== 'WAIT') return '<span class="le-chip wt" title="' + esc(s) + ' hidden: row not verified">WAIT</span>';
    return '<span class="le-chip ' + (s === 'CALL' ? 'up' : s === 'PUT' ? 'dn' : 'wt') + '">' + s + '</span>';
  }
  function signOf(dir) { return !isNum(dir) ? DASH : dir > 0 ? '+' : dir < 0 ? '−' : '±'; }
  /** The broker-format contract name (string from the API) through the shared formatter when the page has it. */
  /** rows of an API answer that is either a bare array or { rows: [] } */
  function rowsOf(d) { return d && Array.isArray(d.rows) ? d.rows : Array.isArray(d) ? d : []; }
  function contract(name, deps) {
    if (name == null || name === '') return DASH;
    var h = deps && typeof deps.contractHtml === 'function' ? deps.contractHtml(String(name)) : null;
    return h || '<span class="ag-ctr" data-contract="' + esc(name) + '">' + esc(name) + '</span>';
  }

  /* ---- ONE-SIDE ---- */
  var STATE_RANK = { RUNNING: 0, STARTING: 1, TIRING: 2, ENDED: 3, IDLE: 4, DATA_GAP: 5 };
  var ACTIVE = { RUNNING: 1, STARTING: 1, TIRING: 1 };
  function stateChip(st, dir) {
    var s = st || DASH;
    var cls = s === 'RUNNING' || s === 'STARTING' ? (dir > 0 ? 'up' : dir < 0 ? 'dn' : 'wt') : s === 'TIRING' || s === 'DATA_GAP' ? 'a' : 'wt';
    return '<span class="le-chip ' + cls + (s === 'STARTING' ? ' hollow' : '') + '">' + esc(s) + '</span>';
  }
  function sortContinuous(rows) {
    return (rows || []).slice().sort(function (a, b) {
      var ra = STATE_RANK[a.state] == null ? 9 : STATE_RANK[a.state], rb = STATE_RANK[b.state] == null ? 9 : STATE_RANK[b.state];
      if (ra !== rb) return ra - rb;
      var sa = isNum(a.score) ? a.score : -1, sb = isNum(b.score) ? b.score : -1;
      if (sa !== sb) return sb - sa;
      return String(a.symbol) < String(b.symbol) ? -1 : 1;
    });
  }
  /** f.state: '' = active (RUNNING/STARTING/TIRING), 'ALL', or one state; f.sector; f.q */
  function filterContinuous(rows, f) {
    f = f || {};
    return (rows || []).filter(function (r) {
      if (!f.state && !ACTIVE[r.state]) return false;
      if (f.state && f.state !== 'ALL' && r.state !== f.state) return false;
      if (f.sector && r.sector !== f.sector) return false;
      if (f.q && String(r.symbol).toLowerCase().indexOf(String(f.q).toLowerCase()) < 0) return false;
      return true;
    });
  }
  function stateCounts(rows) {
    var c = {}; (rows || []).forEach(function (r) { c[r.state] = (c[r.state] || 0) + 1; }); return c;
  }
  /** NEWS tag as the backend writes it: "NEWS 12m: title (src)" → BEFORE 12m · "NEWS AFTER 25m: …" → AFTER 25m · "NO NEWS". */
  function newsChip(tag) {
    if (tag == null || tag === '') return DASH;
    var t = String(tag), m;
    if ((m = /^NEWS AFTER (\d+)m/.exec(t))) return '<span class="le-chip wt" title="' + esc(t) + '">AFTER ' + m[1] + 'm</span>';
    if ((m = /^NEWS (\d+)m/.exec(t))) return '<span class="le-chip a" title="' + esc(t) + '">BEFORE ' + m[1] + 'm</span>';
    if (/^NO NEWS$/i.test(t) || /^NONE$/i.test(t)) return '<span class="le-chip wt">NO NEWS</span>';
    return '<span class="le-chip wt" title="' + esc(t) + '">' + esc(t.slice(0, 24)) + '</span>';
  }
  /** symbol → { lane, news, sent, option, at } from /api/continuous/alerts rows (latest alert with each field wins). */
  function alertIndex(alerts) {
    var m = {};
    (alerts || []).forEach(function (a) {
      if (!a || !a.symbol) return;
      var x = m[a.symbol] || (m[a.symbol] = { lane: null, news: null, sent: false, option: null, at: null });
      if (a.lane) x.lane = a.lane;
      if (a.news != null) x.news = a.news;
      if (a.sent === true) x.sent = true;
      if (a.option && a.option.name) x.option = a.option;
      x.at = alertTime(a);
    });
    return m;
  }
  function laneChip(lane) {
    if (lane === 'ONE-SIDE') return '<span class="le-chip up" title="ONE-SIDE lane: bar close 09:30–10:00">ONE-SIDE</span>';
    if (lane === 'LATE ONE-SIDE') return '<span class="le-chip a" title="LATE ONE-SIDE lane: 10:00–15:00, RVOL ≥ 3">LATE</span>';
    return '<span class="le-chip wt" title="No phone lane: screen only">watch</span>';
  }
  /** al = alertIndex(); the board row's own option wins, else the alert's ATM contract. */
  function continuousRowHtml(r, deps, al) {
    var active = !!ACTIVE[r.state], dirCls = active && r.dir > 0 ? 'up' : active && r.dir < 0 ? 'dn' : 'wait';
    var A = (al && al[r.symbol]) || null;
    var o = (r.option && r.option.name) ? r.option : (A && A.option) || null;
    var opt = o ? contract(o.name, deps) + '<div class="le-q">LTP <b>' + num(o.ltp) + '</b>' + (isNum(o.multipleFromLow) ? ' · X <b>' + num(o.multipleFromLow) + '×</b>' : '') + '</div>' : DASH;
    var det = 'Pullback ' + pct(r.pullbackPct) + ' · KER30 ' + num(r.ker30) + ' · VWAP side ' + pct(r.vwapSidePct, 0) + ' · R²30 ' + num(r.r2_30) + ' · sector running ' + (isNum(r.sectorRunning) ? r.sectorRunning : DASH);
    return '<tr class="le-row ' + dirCls + '" data-sym="' + esc(r.symbol) + '">'
      + '<td data-l="Stock"><button type="button" class="le-sym" data-drawer="' + esc(r.symbol) + '" title="' + esc(det + ' — click: timeline with VWAP + state markers') + '">' + esc(r.symbol) + '</button>' + dhanNews(r.symbol)
      + (A && A.sent ? ' <span class="le-chip up" title="Sent to the phone' + (A.at ? ' at ' + esc(A.at) : '') + '">phone sent</span>' : '')
      + (r.partial ? ' <span class="le-chip a" title="Some features were missing on this bar">PARTIAL</span>' : '')
      + (r.sector ? '<div class="le-q" data-sector>' + esc(r.sector) + '</div>' : '') + '</td>'
      + '<td class="n" data-l="Score 1–10">' + (isNum(r.score) ? num(r.score, 1) : DASH) + '</td>'
      + '<td class="n" data-l="±"><span class="sg ' + (r.dir > 0 ? 'up' : r.dir < 0 ? 'dn' : 'mu') + '">' + signOf(r.dir) + '</span></td>'
      + '<td data-l="Side">' + sideChip(r.side, r.verified) + '</td>'
      + '<td data-l="State">' + stateChip(r.state, r.dir) + '</td>'
      + '<td class="n" data-l="Since">' + (isNum(r.runningSinceMin) ? r.runningSinceMin + ' min' : DASH) + '</td>'
      + '<td class="n" data-l="Move ATR">' + num(r.moveATR) + '</td>'
      + '<td class="n" data-l="RVOL">' + (isNum(r.relVolume) ? num(r.relVolume) + '×' : DASH) + '</td>'
      + '<td data-l="Lane">' + laneChip(A && A.lane) + '</td>'
      + '<td data-l="NEWS">' + newsChip(A ? A.news : null) + '</td>'
      + '<td class="ctr" data-l="ATM contract">' + opt + '</td>'
      + '<td data-l="✓">' + verifiedCell(r) + '</td>'
      + '<td class="n mu" data-l="as of">' + esc(istHm(tsMs(r.asOf))) + '</td>'
      + '</tr>';
  }
  function continuousTable(rows, f, deps, alerts) {
    var list = sortContinuous(filterContinuous(rows, f)), al = alertIndex(alerts);
    if (!list.length) {
      var all = rows || [];
      if (!(f && f.state) && all.length) {
        /* default view = active states only; after close nothing is active — say so instead of a bare "no match" */
        var cnt = {}; all.forEach(function (r) { var k = r && r.state ? String(r.state) : '—'; cnt[k] = (cnt[k] || 0) + 1; });
        var parts = Object.keys(cnt).sort().map(function (k) { return esc(k) + ' ' + cnt[k]; }).join(' · ');
        return '<div class="le-empty" data-no-active>No stock is RUNNING, STARTING or TIRING right now.' + all.length + ' stocks on the board: ' + parts + '. Pick State: ALL to see them.</div>';
      }
      return '<div class="le-empty">No stock matches this filter.</div>';
    }
    return '<table class="le-tbl"><thead><tr><th>Stock</th><th class="n" title="Continuous score 0–10 as sent">Score 1–10</th><th class="n">±</th><th title="CALL / PUT only on a verified row">CALL/PUT/WAIT</th><th>State</th><th class="n" title="Minutes RUNNING">Since</th><th class="n">Move ATR</th><th class="n" title="Relative volume, same time of day">RVOL</th><th title="ONE-SIDE 09:30–10:00 · LATE 10:00–15:00 · watch = screen only">Lane</th><th title="News before the alert (minutes) / after / none">NEWS</th><th>ATM contract</th><th>✓</th><th class="n">as of</th></tr></thead><tbody>'
      + list.map(function (r) { return continuousRowHtml(r, deps, al); }).join('') + '</tbody></table>';
  }
  /** Sector strip from /api/continuous/sectors as sent. Hidden ('') when no sector is served (S1 adds `sector` to the board rows). */
  function sectorStrip(sectors) {
    sectors = Array.isArray(sectors) ? sectors.filter(function (s) { return s && s.sector && s.total !== 0; }) : [];
    if (!sectors.length) return '';
    return '<div class="le-strip">' + sectors.map(function (s) {
      return '<span class="le-sec" title="' + esc(s.sector) + ': ' + int(s.total) + ' stocks">' + esc(s.sector) + ' <b class="up">▲' + int(s.runningUp) + '</b> <b class="dn">▼' + int(s.runningDown) + '</b></span>';
    }).join('') + '</div>';
  }
  /** Timeline drawer: close + VWAP lines and state markers from /api/continuous/:symbol (bars[], events[]). */
  function timelineSvg(d) {
    var bars = (d && Array.isArray(d.bars) ? d.bars : []).filter(function (b) { return isNum(b.t) && isNum(b.close); });
    if (bars.length < 2) return '<div class="le-empty">No timeline for ' + esc(d && d.symbol || DASH) + (d && d.date ? ' on ' + esc(d.date) : '') + ' — the API sent ' + bars.length + ' bar(s).</div>';
    var W = 720, H = 240, P = 28;
    var t0 = bars[0].t, t1 = bars[bars.length - 1].t, lo = Infinity, hi = -Infinity;
    bars.forEach(function (b) { [b.close, b.vwap].forEach(function (v) { if (isNum(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); } }); });
    if (hi === lo) { hi += 1; lo -= 1; }
    var x = function (t) { return P + (t - t0) / Math.max(1, t1 - t0) * (W - 2 * P); };
    var y = function (v) { return H - P - (v - lo) / (hi - lo) * (H - 2 * P); };
    var line = function (key) {
      var s = '', on = false;
      bars.forEach(function (b) { if (isNum(b[key])) { s += (on ? 'L' : 'M') + x(b.t).toFixed(1) + ' ' + y(b[key]).toFixed(1); on = true; } else on = false; });
      return s;
    };
    var ev = (d.events || []).filter(function (e) { return isNum(e.confirmedAtTime); }).map(function (e) {
      var b = bars.reduce(function (a, c) { return Math.abs(c.t - e.confirmedAtTime) < Math.abs(a.t - e.confirmedAtTime) ? c : a; }, bars[0]);
      var col = e.state === 'RUNNING' || e.state === 'STARTING' ? (e.dir > 0 ? 'var(--up-text)' : 'var(--down-text)') : 'var(--warn-text)';
      return '<g><line x1="' + x(b.t).toFixed(1) + '" x2="' + x(b.t).toFixed(1) + '" y1="' + P + '" y2="' + (H - P) + '" stroke="' + col + '" stroke-dasharray="3 3" opacity=".7"/>'
        + '<text x="' + (x(b.t) + 3).toFixed(1) + '" y="' + (P + 10) + '" font-size="10" fill="' + col + '">' + esc(e.state) + '</text><title>' + esc(e.state + ' ' + istHm(e.confirmedAtTime) + (e.reason ? ' · ' + e.reason : '')) + '</title></g>';
    }).join('');
    return '<svg class="le-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc((d.symbol || '') + ' close and VWAP with state markers') + '">'
      + '<text x="' + P + '" y="14" font-size="11" fill="var(--muted)">' + esc(num(hi)) + '</text><text x="' + P + '" y="' + (H - 8) + '" font-size="11" fill="var(--muted)">' + esc(num(lo)) + ' · ' + esc(istHm(t0)) + '–' + esc(istHm(t1)) + ' IST</text>'
      + ev + '<path d="' + line('vwap') + '" fill="none" stroke="var(--warn-text)" stroke-width="1.5" stroke-dasharray="5 3"/>'
      + '<path d="' + line('close') + '" fill="none" stroke="var(--info)" stroke-width="1.8"/></svg>'
      + '<div class="le-q">— close · <span style="color:var(--warn-text)">- - VWAP</span> · dashed verticals = state events (' + (d.events || []).length + ')</div>';
  }

  /** Phone view: ONE-SIDE + LATE ONE-SIDE alerts only (STEP 3c lanes), newest first. */
  function alertTime(a) {
    if (a.closeHHMM) return String(a.closeHHMM);
    if (isNum(a.closeT)) return istHm(a.closeT);
    if (isNum(a.close) && a.close >= 900 && a.close <= 1600) return ('0' + Math.floor(a.close / 100)).slice(-2) + ':' + ('0' + (a.close % 100)).slice(-2);
    return DASH;
  }
  function alertsList(rows, deps) {
    var list = (rows || []).filter(function (a) { return a && (a.lane === 'ONE-SIDE' || a.lane === 'LATE ONE-SIDE'); });
    if (!list.length) return '<div class="le-empty">No ONE-SIDE / LATE ONE-SIDE alert.</div>';
    list = list.slice().sort(function (a, b) { return alertTime(b) < alertTime(a) ? -1 : alertTime(b) > alertTime(a) ? 1 : 0; });
    return '<ul class="le-alerts">' + list.map(function (a) {
      var o = a.option;
      return '<li class="le-al ' + (a.dir > 0 ? 'up' : a.dir < 0 ? 'dn' : 'wait') + '"><div><span class="le-chip ' + (a.lane === 'LATE ONE-SIDE' ? 'a' : 'wt') + '">' + esc(a.lane) + '</span> <b>' + esc(a.symbol) + '</b>' + dhanNews(a.symbol) + ' '
        + stateChip(a.state, a.dir) + ' <span class="mu">' + esc(alertTime(a)) + '</span>' + (a.sent === true ? ' <span class="le-chip up">phone sent</span>' : '') + '</div>'
        + '<div class="le-q">score ' + (isNum(a.score) ? num(a.score, 1) : DASH) + ' ' + signOf(a.dir) + ' · RVOL ' + (isNum(a.relVolume) ? num(a.relVolume) + '×' : DASH) + ' · ' + newsChip(a.news) + '</div>'
        + (o && o.name ? '<div class="le-q">' + contract(o.name, deps) + ' LTP <b>' + num(o.ltp) + '</b></div>' : '') + '</li>';
    }).join('') + '</ul>';
  }

  /* ---- OPTIONS (ATM±3 ladder) ---- */
  function legCells(l, side, deps) {
    if (!l) return '<td class="n" colspan="6">' + DASH + '</td>';
    var src = l.source === 'LIVE' ? '<span class="le-chip up" title="Live quote">LIVE</span>' : l.source === 'SNAPSHOT' ? '<span class="le-chip wt" title="Last snapshot, not live">SNAPSHOT</span>' : DASH;
    var noQuote = !(isNum(l.bid) && l.bid > 0 && isNum(l.ask) && l.ask > 0);
    var c = [
      '<td class="ctr" data-l="' + side + ' contract">' + contract(l.name, deps) + '</td>',
      '<td class="n" data-l="' + side + ' LTP"><b>' + num(l.ltp) + '</b><div class="le-src" data-l-src="' + side + ' source">' + src + '</div></td>',
      '<td class="n" data-l="' + side + ' spread"' + (noQuote && !isNum(l.spreadPct) ? ' title="No bid / ask in the snapshot (market closed or no quote)"' : '') + '>' + pct(l.spreadPct, 2) + '</td>',
      '<td class="n lx" data-l="' + side + ' X">' + (isNum(l.multipleFromLow) ? num(l.multipleFromLow) + '×' : DASH) + '</td>',
      '<td class="n" data-l="' + side + ' OI">' + int(l.oi) + '<div class="mu">' + (isNum(l.oiChange) ? '(' + (l.oiChange > 0 ? '+' : '') + int(l.oiChange) + ')' : '') + '</div></td>',
      '<td class="n" data-l="' + side + ' IV est.">' + pct(l.iv, 1) + '</td>'
    ];
    return side === 'CE' ? c.join('') : c.reverse().join('');
  }
  /** Ladder source badge: LIVE only when every leg is LIVE, SNAPSHOT when any leg is a snapshot. */
  function ladderSource(d) {
    var s = {};
    (d && d.rows || []).forEach(function (r) { [r.ce, r.pe].forEach(function (l) { if (l && l.source) s[l.source] = 1; }); });
    if (s.SNAPSHOT) return '<span class="le-chip wt" title="One option-chain read, cached up to 60 s — not a streaming quote">SNAPSHOT</span>';
    if (s.LIVE) return '<span class="le-chip up" title="Live quotes">LIVE</span>';
    return DASH;
  }
  function optionsTable(d, deps) {
    if (!d || !Array.isArray(d.rows) || !d.rows.length) return '<div class="le-empty">No ladder for ' + esc(d && d.symbol || DASH) + '.</div>';
    var atm = null;
    if (isNum(d.spot)) d.rows.forEach(function (r) { if (atm == null || Math.abs(r.strike - d.spot) < Math.abs(atm - d.spot)) atm = r.strike; });
    var head = '<div class="le-q">' + esc(d.symbol) + ' · spot <b>' + num(d.spot) + '</b> · expiry <b>' + esc(d.expiry || DASH) + '</b> · ' + ladderSource(d) + ' · IV = model estimate as sent by the chain · spread % = (ask − bid) / mid</div>';
    return head + '<table class="le-tbl le-ladder"><thead><tr><th>CE contract</th><th class="n">CE LTP · src</th><th class="n">Spread %</th><th class="n">X</th><th class="n">OI (chg)</th><th class="n">IV est.</th><th class="n k">Strike</th><th class="n">IV est.</th><th class="n">OI (chg)</th><th class="n">X</th><th class="n">Spread %</th><th class="n">PE LTP · src</th><th>PE contract</th><th>✓</th></tr></thead><tbody>'
      + d.rows.map(function (r) {
        return '<tr class="le-row' + (r.strike === atm ? ' atm' : '') + '">' + legCells(r.ce, 'CE', deps)
          + '<td class="n k" data-l="Strike"><b>' + num(r.strike) + '</b>' + (r.strike === atm ? ' <span class="le-chip wt">ATM</span>' : '') + '</td>'
          + legCells(r.pe, 'PE', deps) + '<td data-l="✓">' + verifiedCell(r) + '</td></tr>';
      }).join('') + '</tbody></table>';
  }

  /* ---- MOVERS ---- */
  function moversTable(d, deps) {
    var rows = d && Array.isArray(d.rows) ? d.rows : Array.isArray(d) ? d : [];
    if (!rows.length) return '<div class="le-empty">No movers.</div>';
    return '<table class="le-tbl"><thead><tr><th class="n">#</th><th>Stock</th><th class="n">Move ATR</th><th class="n">% chg</th><th class="n">Range / ATR</th><th class="n">Rel. vol</th><th>Best option</th><th class="n">X</th><th>✓</th></tr></thead><tbody>'
      + rows.slice(0, 30).map(function (r) {
        var dir = isNum(r.moveATR) ? r.moveATR : r.chgPct;
        var o = r.bestOption;
        return '<tr class="le-row ' + (dir > 0 ? 'up' : dir < 0 ? 'dn' : 'wait') + '"><td class="n" data-l="#">' + (isNum(r.rank) ? r.rank : DASH) + '</td>'
          + '<td data-l="Stock"><b>' + esc(r.symbol) + '</b></td>'
          + '<td class="n" data-l="Move ATR">' + signed(r.moveATR) + '</td>'
          + '<td class="n" data-l="% chg"><span class="' + (r.chgPct > 0 ? 'up' : r.chgPct < 0 ? 'dn' : '') + '">' + (isNum(r.chgPct) ? signed(r.chgPct, 1) + '%' : DASH) + '</span></td>'
          + '<td class="n" data-l="Range / ATR">' + num(r.rangeATR) + '</td>'
          + '<td class="n" data-l="Rel. vol">' + (isNum(r.relVolume) ? num(r.relVolume) + '×' : DASH) + '</td>'
          + '<td class="ctr" data-l="Best option">' + (o ? contract(o.name, deps) : DASH) + '</td>'
          + '<td class="n" data-l="X">' + (o && isNum(o.multipleFromLow) ? num(o.multipleFromLow) + '×' : DASH) + '</td>'
          + '<td data-l="✓">' + verifiedCell(r) + '</td></tr>';
      }).join('') + '</tbody></table>';
  }

  /* ---- STRATEGIES + WHEN ---- */
  var LABEL_CLS = { WORKING: 'up', 'HOT-UNPROVEN': 'a', COLD: 'wt', OFF: 'wt' };
  function perfCell(p) {
    if (!p) return DASH;
    if (!isNum(p.n) || p.n === 0) return '<span class="mu">n ' + (isNum(p.n) ? p.n : DASH) + '</span>';
    return 'n <b>' + int(p.n) + '</b> · win ' + pct(p.winPct) + ' · PF <b>' + num(p.pfAfterCosts) + '</b>'
      + '<div class="le-q">avg R ' + signed(p.avgR) + ' · max DD ' + num(p.maxDD) + ' · random ' + pct(p.randomPct) + '</div>';
  }
  function strategiesTable(d) {
    var rows = d && Array.isArray(d.rows) ? d.rows : Array.isArray(d) ? d : [];
    if (!rows.length) return '<div class="le-empty">No strategy rows.</div>';
    return '<table class="le-tbl"><thead><tr><th>Strategy</th><th>Label</th><th>Today</th><th>5 days</th><th>20 days</th><th>S3 status</th><th>Why</th></tr></thead><tbody>'
      + rows.map(function (r) {
        var l = r.label || DASH, lv = r.live || {};
        return '<tr class="le-row ' + (l === 'WORKING' ? 'up' : 'wait') + '"><td data-l="Strategy"><b>' + esc(r.description || r.id) + '</b><div class="le-q">' + esc(r.id || '') + '</div></td>'
          + '<td data-l="Label"><span class="le-chip ' + (LABEL_CLS[l] || 'wt') + '">' + esc(l) + '</span></td>'
          + '<td data-l="Today">' + perfCell(lv.today) + '</td><td data-l="5 days">' + perfCell(lv.d5) + '</td><td data-l="20 days">' + perfCell(lv.d20) + '</td>'
          + '<td data-l="S3 status"><span class="le-chip ' + (r.s3Status === 'PROMISING' ? 'up' : r.s3Status === 'NO EDGE' ? 'dn' : 'wt') + '">' + esc(r.s3Status || DASH) + '</span></td>'
          + '<td class="why" data-l="Why">' + esc(r.why || DASH) + '</td></tr>';
      }).join('') + '</tbody></table>';
  }

  /* ---- SCOREBOARD (ORDER-1635): today's paper score per strategy + 20-day mini line when the route sends rolling20 ---- */
  function sbSide(x) { return x && typeof x === 'object' ? (isNum(x.n) ? int(x.n) : DASH) : isNum(x) ? int(x) : DASH; }
  function sbSpark(arr) {
    var pts = (Array.isArray(arr) ? arr : []).filter(function (p) { return p && isNum(p.pf); });
    if (!pts.length) return DASH;
    if (pts.length === 1) return '<span class="mu" title="the 20-day line starts after 2 days">1 day · PF ' + num(pts[0].pf) + '</span>';
    var W = 90, H = 22, hi = Math.max.apply(null, pts.map(function (p) { return p.pf; }).concat([1.2])), lo = Math.min.apply(null, pts.map(function (p) { return p.pf; }).concat([0.8]));
    var d = pts.map(function (p, i) { return (i ? 'L' : 'M') + (i / (pts.length - 1) * W).toFixed(1) + ' ' + (H - (p.pf - lo) / (hi - lo) * H).toFixed(1); }).join('');
    var y1 = (H - (1 - lo) / (hi - lo) * H).toFixed(1);
    return '<svg class="le-spark" viewBox="0 0 ' + W + ' ' + H + '" width="90" height="22" role="img" aria-label="20-day profit factor"><line x1="0" x2="' + W + '" y1="' + y1 + '" y2="' + y1 + '" stroke="currentColor" opacity=".3" stroke-dasharray="2 2"/><path d="' + d + '" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>';
  }
  function scoreboardTable(d) {
    var rows = d && Array.isArray(d.rows) ? d.rows : d && Array.isArray(d.strategies) ? d.strategies : [];
    if (!rows.length) return '<div class="le-empty">No scoreboard rows.</div>';
    return '<table class="le-tbl le-sb"><thead><tr><th>Strategy</th><th class="n">Trades</th><th class="n">Up</th><th class="n">Down</th><th class="n">Win %</th><th class="n">Avg R</th><th class="n">PF</th><th>20-day PF</th><th>S3 status</th></tr></thead><tbody>'
      + rows.map(function (r) {
        var none = !isNum(r.n) || r.n === 0, pf = r.pf;
        return '<tr class="le-row ' + (none ? 'wait' : isNum(pf) && pf >= 1 ? 'up' : 'dn') + '"><td data-l="Strategy"><b>' + esc(r.id || DASH) + '</b>' + (r.info ? ' <span class="le-chip hollow">INFO_ONLY</span>' : '') + '</td>'
          + '<td class="n" data-l="Trades">' + (isNum(r.n) ? int(r.n) : DASH) + '</td><td class="n" data-l="Up">' + sbSide(r.up) + '</td><td class="n" data-l="Down">' + sbSide(r.down) + '</td>'
          + '<td class="n" data-l="Win %">' + pct(r.winPct) + '</td><td class="n" data-l="Avg R">' + signed(r.avgR) + '</td><td class="n" data-l="PF">' + num(pf) + '</td>'
          + '<td data-l="20-day PF">' + sbSpark(r.rolling20) + '</td>'
          + '<td data-l="S3 status"><span class="le-chip ' + (r.s3Status === 'PROMISING' ? 'up' : r.s3Status === 'NO EDGE' ? 'dn' : 'wt') + '">' + esc(r.s3Status || DASH) + '</span></td></tr>';
      }).join('') + '</tbody></table>';
  }
  /** E13 time bucket of an IST minute ('—' outside 09:30–15:15). */
  function timeBucket(nowMs) {
    var t = new Date(nowMs + 19800000), m = t.getUTCHours() * 60 + t.getUTCMinutes();
    if (m >= 570 && m < 600) return '09:30–10:00';
    if (m >= 600 && m < 720) return '10:00–12:00';
    if (m >= 720 && m < 810) return '12:00–13:30';
    if (m >= 810 && m <= 915) return '13:30–15:15';
    return null;
  }
  /** Top k strategies of one matrix column (PF > 1, n ≥ minN), highest PF first — a ranking of the file, not a new measurement. */
  function bestOf(section, col, k, minN) {
    if (!section || !Array.isArray(section.rows)) return [];
    return section.rows.map(function (r) { var c = r.cells && r.cells[col]; return c && isNum(c.pf) && c.pf > 1 && c.n >= (minN || 100) ? { strategy: r.strategy, pf: c.pf, n: c.n } : null; })
      .filter(Boolean).sort(function (a, b) { return b.pf - a.pf; }).slice(0, k || 3);
  }
  function bestList(list) {
    if (!list.length) return 'none above PF 1.00 (n ≥ 100)';
    return list.map(function (x) { return esc(x.strategy) + ' <span class="mu">PF ' + num(x.pf) + ' (' + int(x.n) + ')</span>'; }).join('<br>');
  }
  /**
   * WHEN box. when = { nifty10: 'UP'|'DOWN'|'FLAT'|null, expiryWeek: bool|null } as sent by S1 (null = not served).
   * Each known condition → the 3 best strategies of that column of the 19-day E13 matrix; an unknown condition says "—".
   */
  function whenBox(nowMs, when, matrix) {
    var served = !!when && typeof when === 'object' && ('nifty10' in when || 'expiryWeek' in when);
    when = when || {};
    var b = timeBucket(nowMs), n10 = when.nifty10 || null, ew = when.expiryWeek == null ? null : !!when.expiryWeek;
    var cell = function (label, val, list, missing) { return '<div class="le-when-c"><span class="mu">' + label + '</span><b>' + esc(val == null ? DASH : val) + '</b><div class="le-q">' + (val == null ? (missing || 'not served') : bestList(list)) + '</div></div>'; };
    return '<div class="le-when"><div class="le-when-h">WHEN · which strategies the E13 matrix marks best now</div><div class="le-when-g">'
      + cell('Time bucket', b, b ? bestOf(matrix && matrix.time, b) : [], 'outside 09:30–15:15 IST')
      + cell('NIFTY at 10:00', n10, n10 ? bestOf(matrix && matrix.nifty10, n10) : [], served ? 'not known yet today (needs the NIFTY 09:59 bar)' : 'not served')
      + cell('Expiry week', ew == null ? null : ew ? 'yes' : 'no', ew == null ? [] : bestOf(matrix && matrix.expiry, ew ? 'EXPIRY WEEK' : 'NORMAL'), served ? 'not known yet today (no stock expiry held)' : 'not served')
      + '</div><div class="le-q">' + esc(matrix ? matrix.period + ' · ' + matrix.note : 'Matrix file not loaded.') + '</div></div>';
  }

  /* ---- ANALYSIS ---- */
  function sortAnalysis(rows) {
    return (rows || []).slice().sort(function (a, b) {
      var wa = (a.side === 'CALL' || a.side === 'PUT') && a.verified === true ? 0 : 1, wb = (b.side === 'CALL' || b.side === 'PUT') && b.verified === true ? 0 : 1;
      if (wa !== wb) return wa - wb;
      var sa = isNum(a.score) ? a.score : -1, sb = isNum(b.score) ? b.score : -1;
      return sb - sa || (String(a.symbol) < String(b.symbol) ? -1 : 1);
    });
  }
  function analysisTable(d, opts, deps) {
    var rows = sortAnalysis(d && Array.isArray(d.rows) ? d.rows : Array.isArray(d) ? d : []);
    if (opts && opts.top) rows = rows.slice(0, opts.top);
    if (!rows.length) return '<div class="le-empty">No analysis rows.</div>';
    return '<table class="le-tbl"><thead><tr><th>Stock</th><th class="n">Score 1–10</th><th class="n">±</th><th>Side</th><th>Strategies agreeing</th><th>One-side state</th><th class="n">Mover rank</th><th>Contract</th><th>Top 3 reasons</th><th>✓</th></tr></thead><tbody>'
      + rows.map(function (r) {
        var shown = (r.side === 'CALL' || r.side === 'PUT') && r.verified === true ? r.side : 'WAIT';
        var sg = r.sign === '+' || r.sign === '−' || r.sign === '±' ? r.sign : DASH;
        var ag = Array.isArray(r.agreeingStrategies) && r.agreeingStrategies.length ? esc(r.agreeingStrategies.join(' · ')) : DASH;
        var rs = Array.isArray(r.reasons) && r.reasons.length ? esc(r.reasons.slice(0, 3).join(' · ')) : DASH;
        return '<tr class="le-row ' + (shown === 'CALL' ? 'up' : shown === 'PUT' ? 'dn' : 'wait') + '"><td data-l="Stock"><b>' + esc(r.symbol) + '</b></td>'
          + '<td class="n" data-l="Score 1–10">' + (isNum(r.score) ? r.score : DASH) + '</td>'
          + '<td class="n" data-l="±"><span class="' + (sg === '+' ? 'up' : sg === '−' ? 'dn' : 'mu') + '">' + esc(sg) + '</span></td>'
          + '<td data-l="Side">' + sideChip(r.side, r.verified) + '</td>'
          + '<td data-l="Strategies agreeing">' + ag + '</td>'
          + '<td data-l="One-side state">' + (r.oneSideState ? stateChip(r.oneSideState, sg === '+' ? 1 : sg === '−' ? -1 : 0) : DASH) + '</td>'
          + '<td class="n" data-l="Mover rank">' + (isNum(r.moverRank) ? r.moverRank : DASH) + '</td>'
          + '<td class="ctr" data-l="Contract">' + contract(r.contract, deps) + '</td>'
          + '<td class="why" data-l="Top 3 reasons">' + rs + '</td>'
          + '<td data-l="✓">' + verifiedCell(r) + '</td></tr>';
      }).join('') + '</tbody></table>';
  }

  /* ---- VERIFY ---- */
  function verifyTable(d) {
    var keys = d && typeof d === 'object' ? Object.keys(d).filter(function (k) { return k.charAt(0) !== '_' && d[k] && typeof d[k] === 'object'; }) : [];
    if (!keys.length) return '<div class="le-empty">No verifier stats.</div>';
    return '<table class="le-tbl"><thead><tr><th>Panel</th><th class="n">Rows</th><th class="n">Verified</th><th class="n">% verified</th><th>Reasons not verified</th></tr></thead><tbody>'
      + keys.map(function (k) {
        var p = d[k], rs = p.reasons && typeof p.reasons === 'object' ? Object.keys(p.reasons).map(function (x) { return esc(x) + ' <b>' + int(p.reasons[x]) + '</b>'; }) : [];
        var low = isNum(p.pctVerified) && p.pctVerified < 95;
        return '<tr class="le-row"><td data-l="Panel"><b>' + esc(k) + '</b></td><td class="n" data-l="Rows">' + int(p.rows) + '</td><td class="n" data-l="Verified">' + int(p.verified) + '</td>'
          + '<td class="n" data-l="% verified"><span class="' + (low ? 'wn' : '') + '">' + pct(p.pctVerified) + '</span></td>'
          + '<td class="why" data-l="Reasons">' + (rs.length ? rs.join(' · ') : DASH) + '</td></tr>';
      }).join('') + '</tbody></table>';
  }

  /* ---- DAILY: the report's Markdown → HTML (headings, paragraphs, pipe tables; text escaped) ---- */
  function mdToHtml(md) {
    if (md == null || md === '') return '<div class="le-empty">No report.</div>';
    var lines = String(md).replace(/\r/g, '').split('\n'), out = [], i = 0;
    var cells = function (l) { return l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(function (c) { return c.trim(); }); };
    while (i < lines.length) {
      var l = lines[i];
      if (/^\s*\|/.test(l)) {
        var tbl = [];
        while (i < lines.length && /^\s*\|/.test(lines[i])) { tbl.push(lines[i]); i++; }
        var head = cells(tbl[0]), body = tbl.slice(1).filter(function (x) { return !/^\s*\|[\s:|-]+\|\s*$/.test(x); });
        var ni = head.findIndex ? head.findIndex(function (h) { return /^news$/i.test(h); }) : -1;
        out.push('<div class="le-mdtbl"><table class="le-tbl"><thead><tr>' + head.map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('') + '</tr></thead><tbody>'
          + body.map(function (b) {
            return '<tr>' + cells(b).map(function (c, k) {
              var v = c === '' ? DASH : c;
              if (k === ni && v !== DASH) return '<td data-l="' + esc(head[k] || '') + '"><span class="le-chip ' + (/^no(ne)?$/i.test(v) ? 'wt' : 'a') + '">' + esc(v) + '</span></td>';
              return '<td data-l="' + esc(head[k] || '') + '">' + esc(v) + '</td>';
            }).join('') + '</tr>';
          }).join('') + '</tbody></table></div>');
        continue;
      }
      var m = /^(#{1,4})\s+(.*)$/.exec(l);
      if (m) out.push('<h' + (m[1].length + 1) + ' class="le-md-h">' + esc(m[2]) + '</h' + (m[1].length + 1) + '>');
      else if (l.trim()) out.push('<p class="le-md-p">' + esc(l) + '</p>');
      i++;
    }
    return out.join('');
  }

  /** Top k rows of the report's first table (section "A. Top 15 …"), as written — nothing re-ranked. */
  function topFromMd(md, k) {
    if (!md) return null;
    var lines = String(md).replace(/\r/g, '').split('\n'), i;
    var at = lines.findIndex(function (l) { return /^##\s+A\./.test(l); });
    i = at >= 0 ? at : 0;
    while (i < lines.length && !/^\s*\|/.test(lines[i])) i++;
    if (i >= lines.length) return null;
    var cells = function (l) { return l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(function (c) { return c.trim(); }); };
    var head = cells(lines[i]), rows = [];
    for (i++; i < lines.length && /^\s*\|/.test(lines[i]); i++) { if (/^\s*\|[\s:|-]+\|\s*$/.test(lines[i])) continue; rows.push(cells(lines[i])); }
    return { head: head, rows: rows.slice(0, k || 5) };
  }
  var TOP_COLS = ['Stock', 'Score', '±', 'Side', 'STARTING', 'RUNNING', 'News', 'Stock %', 'ATM option', 'X'];
  function topTable(md, k) {
    var t = topFromMd(md, k);
    if (!t || !t.rows.length) return '<div class="le-empty">No top table in this report.</div>';
    var idx = TOP_COLS.map(function (c) { return t.head.indexOf(c); }).filter(function (x) { return x >= 0; });
    if (!idx.length) idx = t.head.map(function (_, j) { return j; });
    return '<table class="le-tbl le-top"><thead><tr>' + idx.map(function (j) { return '<th>' + esc(t.head[j]) + '</th>'; }).join('') + '</tr></thead><tbody>'
      + t.rows.map(function (r) {
        var side = r[t.head.indexOf('Side')] || '';
        return '<tr class="le-row ' + (/^CALL/.test(side) ? 'up' : /^PUT/.test(side) ? 'dn' : 'wait') + '">' + idx.map(function (j) {
          var v = r[j] == null || r[j] === '' ? DASH : r[j], h = t.head[j];
          if (h === 'News') return '<td data-l="NEWS">' + (v === DASH ? DASH : '<span class="le-chip ' + (/^no(ne)?$/i.test(v) ? 'wt' : 'a') + '">' + esc(/^no(ne)?$/i.test(v) ? 'NO NEWS' : v) + '</span>') + '</td>';
          return '<td data-l="' + esc(h) + '">' + esc(v) + '</td>';
        }).join('') + '</tr>';
      }).join('') + '</tbody></table>';
  }


  /* ---- OPTION FLOW: INFO_ONLY sub-tables from /api/optflow/* (rows follow oneside/optflow.js; every Side is WAIT) ---- */
  var OF = [
    { id: 'unusual', title: 'UNUSUAL OI', rule: 'OI up >= 50 % vs previous OI and >= 3x the median change of that symbol',
      cols: [['Symbol', 's', 'symbol'], ['Expiry', 's', 'expiry'], ['Strike', 'n', 'strike'], ['Type', 's', 'side'], ['LTP', 'n', 'ltp'], ['OI change', 'i', 'oiChange'], ['OI change %', 'p', 'oiChangePct'], ['Time', 't', 't']] },
    { id: 'premium', title: 'PREMIUM SPIKE', rule: 'Premium up >= 30 % since the 09:20 base while the underlying moved < 1 %',
      cols: [['Symbol', 's', 'symbol'], ['Strike', 'n', 'strike'], ['Type', 's', 'side'], ['Base LTP', 'n', 'baseLtp'], ['LTP', 'n', 'ltp'], ['Premium %', 'p', 'premiumChangePct'], ['Underlying %', 'p', 'underlyingMovePct'], ['Time', 't', 't']] },
    { id: 'contracts', title: 'CONTRACT VOLUME SPIKE', rule: 'Volume >= 5x the contract own 5-day average at the same time (needs 5 days of recording)',
      cols: [['Symbol', 's', 'symbol'], ['Strike', 'n', 'strike'], ['Type', 's', 'side'], ['Volume', 'i', 'vol'], ['5-day avg', 'i', 'avgVol'], ['Ratio', 'n', 'ratio'], ['Time', 't', 't']] },
    { id: 'buildup', title: 'BUILD-UP', rule: 'Price and OI direction: LONG BUILDUP, SHORT BUILDUP, SHORT COVERING, LONG UNWINDING',
      cols: [['Symbol', 's', 'symbol'], ['Label', 's', 'label'], ['Price %', 'p', 'priceChgPct'], ['OI %', 'p', 'oiChgPct'], ['Time', 't', 't']] },
    { id: 'results', title: 'RESULTS TODAY', rule: 'Stocks with a results announcement today (NSE announcements)',
      cols: [['Symbol', 's', 'symbol'], ['Purpose', 's', 'purpose'], ['Detail', 's', 'detail'], ['Date', 's', 'date']] }
  ];
  function optflowCell(kind, v) {
    if (v == null || v === '') return DASH;
    if (kind === 'n') return num(v);
    if (kind === 'i') return int(v);
    if (kind === 'p') return isNum(v) ? signed(v, 2) + ' %' : DASH;
    if (kind === 't') { var m = tsMs(v); return m == null ? DASH : istHm(m); }
    return esc(String(v).replace(/_/g, ' '));
  }
  /** one sub-table; res = { status, body }; unavailable / empty answers are named, never shown as zero */
  function optflowSection(def, res) {
    var h = '<h2 class="le-md-h">' + esc(def.title) + '</h2><p class="sub">' + esc(def.rule) + '. Side = WAIT (info only).</p>';
    if (!res || res.status !== 200 || !res.body || !Array.isArray(res.body.rows))
      return h + '<div class="le-empty">Not available: /api/optflow/' + def.id + ' did not answer' + (res && res.status ? ' (HTTP ' + int(res.status) + ')' : '') + '. S1 routes load at the next bot restart.</div>';
    var rows = res.body.rows;
    if (!rows.length) return h + '<div class="le-empty">No rows' + (res.body.note ? ' — ' + esc(res.body.note) : '') + (res.body.enabled === false ? ' · recorder is OFF (OPTFLOW_RECORD not set)' : '') + '.</div>';
    return h + '<div class="wrap"><table class="le-tbl"><thead><tr>' + def.cols.map(function (c) { return '<th' + (c[1] === 's' ? '' : ' class="n"') + '>' + esc(c[0]) + '</th>'; }).join('') + '<th>Side</th></tr></thead><tbody>'
      + rows.map(function (r) {
        return '<tr class="le-row wait">' + def.cols.map(function (c) { return '<td' + (c[1] === 's' ? '' : ' class="n"') + ' data-l="' + esc(c[0]) + '">' + optflowCell(c[1], r[c[2]]) + '</td>'; }).join('')
          + '<td data-l="Side"><span class="le-chip wt">WAIT</span></td></tr>';
      }).join('') + '</tbody></table></div>';
  }
  function optflowHtml(map, status) {
    var s = status && status.status === 200 && status.body ? status.body : null;
    return '<div class="le-bar">Recorder: <b>' + (s ? (s.enabled ? 'ON' : 'OFF') : DASH) + '</b> · sweeps ' + (s ? int(s.sweeps) : DASH) + ' · symbols seen ' + (s ? int(s.symbolsSeen) : DASH) + ' · errors ' + (s ? int(s.errors) : DASH) + ' · last ' + (s ? optflowCell('t', s.last) : DASH) + '</div>'
      + OF.map(function (d) { return optflowSection(d, map && map[d.id]); }).join('');
  }

  return {
    DASH: DASH, STALE_MS: STALE_MS, TABS: TABS, esc: esc, num: num, pct: pct, int: int, istHm: istHm, istDayHm: istDayHm,
    staleInfo: staleInfo, ageText: ageText, metaHtml: metaHtml, verifiedCell: verifiedCell, sideChip: sideChip, stateChip: stateChip,
    sortContinuous: sortContinuous, filterContinuous: filterContinuous, stateCounts: stateCounts, continuousRowHtml: continuousRowHtml,
    continuousTable: continuousTable, newsChip: newsChip, dhanNews: dhanNews, alertIndex: alertIndex, laneChip: laneChip, sectorStrip: sectorStrip, timelineSvg: timelineSvg, alertsList: alertsList, alertTime: alertTime,
    rowsOf: rowsOf, optionsTable: optionsTable, ladderSource: ladderSource, moversTable: moversTable, strategiesTable: strategiesTable, scoreboardTable: scoreboardTable, timeBucket: timeBucket, bestOf: bestOf, whenBox: whenBox,
    sortAnalysis: sortAnalysis, analysisTable: analysisTable, verifyTable: verifyTable, mdToHtml: mdToHtml, topFromMd: topFromMd, topTable: topTable, optflowHtml: optflowHtml, optflowSection: optflowSection, OPTFLOW: OF
  };
}));
