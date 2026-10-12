/* ═══════════════════════════════════════════════════════════════════════════
   feed-index-chains — T139 "Feed health" card on /data-panel.html
   (docs/233-UI-FOLLOWUPS.md "T139 Feed health card"). Pure functions, no DOM, so
   test/ui-feed-health.test.js checks them in node.
   <script src="/js/feed-index-chains.js"></script> → window.FeedIndexChains

   Sources (both GET, read only — this card never POSTs):
     GET /api/feed/index-chains (S1 T68/T79, server.js) →
       { ok, at, observed{INST:{lastChainAt, ageSec, lastWaitMs, arrivals}}, connector{INST:{ageSec, reads, avgWaitMs, maxWaitMs}},
         lane{…}, candleCoverage{INST:{segment, bars:'sampled', minutesWithBar, minutesElapsed, pct, maxGapMin, first, last}},
         wsOptions{day, indexLadder, bySegment[{segment, src, bars:'ws-trades', contracts, withTrades, tradedMinutes, untradedMinutes}]} }
     GET /api/data-quality/status → feed.pastOutages[{from, to, durationMs, reason}] + feed.openOutage
       (the index-chains route carries no outage list; outages are ONE feed-wide list, not per index,
       and the backend keeps only the last 20 since the bot started).
   Rules: STALE when ageSec > 15 s (the backend's DUE rule, T68) unless the payload sends its own
          threshold (staleAfterSec / thresholds.staleSec); null → "—"; index-chains error →
          "feed health unavailable"; market closed → the last state with its time, never as live.
          Every string from the API is escaped; reasons are shown exactly as sent.
   ═══════════════════════════════════════════════════════════════════════════ */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FeedIndexChains = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var UNAVAILABLE = 'feed health unavailable';
  var DEFAULT_STALE_SEC = 15;
  var INDICES = ['NIFTY', 'BANKNIFTY', 'SENSEX'];
  var SHOW_OUTAGES = 5;

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  /* T141 honesty chip from the payload's own bars field (SAMPLED / WS); no chip helper loaded → the raw field as text */
  function barsChip(v) {
    var BarsChip = typeof self !== 'undefined' ? self.BarsChip : (typeof global !== 'undefined' ? global.BarsChip : null);
    return BarsChip && typeof BarsChip.html === 'function' ? BarsChip.html(v, null, { compact: true }) : (v == null ? '' : '<i class="mut">' + esc(v) + '</i>');
  }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function dash(v) { return v == null || v === '' ? '—' : String(v); }
  function ist(ms) { return new Date(ms + 5.5 * 3600e3); }
  function p2(n) { return ('0' + n).slice(-2); }
  function hms(ms) { if (!isNum(ms)) return '—'; var d = ist(ms); return p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes()) + ':' + p2(d.getUTCSeconds()); }
  function hm(ms) { if (!isNum(ms)) return '—'; var d = ist(ms); return p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes()); }
  function istDay(ms) { return isNum(ms) ? ist(ms).toISOString().slice(0, 10) : null; }
  function toMs(v) { if (isNum(v)) return v; if (v == null || v === '') return null; var t = Date.parse(v); return isFinite(t) ? t : null; }
  function secText(s) { if (!isNum(s)) return '—'; return s < 60 ? (Math.round(s * 10) / 10) + ' s' : s < 3600 ? Math.floor(s / 60) + ' min ' + Math.round(s % 60) + ' s' : Math.floor(s / 3600) + ' h ' + Math.floor((s % 3600) / 60) + ' min'; }

  /** the stale threshold: the backend's own if it sends one, else 15 s (T68 DUE rule) */
  function staleAfter(j) {
    var t = j && (isNum(j.staleAfterSec) ? j.staleAfterSec : j.thresholds && isNum(j.thresholds.staleSec) ? j.thresholds.staleSec : null);
    return { sec: t != null ? t : DEFAULT_STALE_SEC, from: t != null ? 'backend' : 'default (T68: a chain ≥ 15 s old is DUE)' };
  }

  /** age of one index chain in seconds: the feed monitor's view first, the connector's as fallback */
  function ageOf(j, inst) {
    var o = j && j.observed && j.observed[inst], c = j && j.connector && j.connector[inst];
    if (o && isNum(o.ageSec)) return o.ageSec;
    if (c && isNum(c.ageSec)) return c.ageSec;
    return null;
  }

  /** 'STALE' | 'FRESH' | null (no age). Strictly greater than the threshold. */
  function staleState(ageSec, thr) { return isNum(ageSec) ? (ageSec > thr ? 'STALE' : 'FRESH') : null; }

  /** coverage text "312 of 375 min (83.2%)", null pct → "—" */
  function coverageText(c) {
    if (!c) return '—';
    if (!isNum(c.pct)) return '—';
    return dash(c.minutesWithBar) + ' of ' + dash(c.minutesElapsed) + ' min (' + c.pct + '%)';
  }

  /** outages whose start is on the IST day of `dayMs`, newest first; the open one included (to:null) */
  function outagesToday(dq, dayMs) {
    var f = dq && dq.feed; if (!f) return null;
    var day = istDay(dayMs), list = [];
    (Array.isArray(f.pastOutages) ? f.pastOutages : []).forEach(function (o) { list.push(o); });
    if (f.openOutage) list.push(f.openOutage);
    return list.filter(function (o) { var t = toMs(o && (o.fromMs != null ? o.fromMs : o.from)); return t != null && istDay(t) === day; })
      .sort(function (a, b) { return toMs(b.fromMs != null ? b.fromMs : b.from) - toMs(a.fromMs != null ? a.fromMs : a.from); });
  }

  function outageLi(o) {
    var from = toMs(o.fromMs != null ? o.fromMs : o.from), to = toMs(o.to);
    var dur = isNum(o.durationMs) ? secText(o.durationMs / 1000) : (to == null ? 'still open' : '—');
    return '<li><span class="fh-t">' + esc(hms(from)) + '–' + esc(to == null ? 'open' : hms(to)) + ' · ' + esc(dur) + '</span> <span class="fh-r">' + esc(o.reason == null ? '—' : o.reason) + '</span></li>';
  }

  /**
   * HTML for the card body.
   * @param j   /api/feed/index-chains body, or null / {ok:false} on error
   * @param dq  /api/data-quality/status body, or null / {ok:false, error} on error
   * @param o   { now: ms, marketOpen: bool }
   */
  function html(j, dq, o) {
    o = o || {};
    if (!j || j.ok === false) {
      var why = j && j.error ? String(j.error) : 'GET /api/feed/index-chains did not answer';
      return '<div class="fh-un mut" title="' + esc(why) + '">' + esc(UNAVAILABLE) + '</div>';
    }
    var thr = staleAfter(j), open = !!o.marketOpen, at = isNum(j.at) ? j.at : null;
    var h = '';
    if (!open) h += '<div class="fh-closed"><span class="pill info">MARKET CLOSED</span> last state as of ' + esc(at == null ? '—' : hms(at) + ' IST, ' + istDay(at)) + ' — not live</div>';
    h += '<div class="fh-grid">';
    INDICES.forEach(function (inst) {
      var age = ageOf(j, inst), st = staleState(age, thr.sec);
      var ob = j.observed && j.observed[inst], cn = j.connector && j.connector[inst], cv = j.candleCoverage && j.candleCoverage[inst];
      var last = ob && isNum(ob.lastChainAt) ? ob.lastChainAt : cn && isNum(cn.lastChainAt) ? cn.lastChainAt : null;
      var pill = st == null ? '<span class="pill info">—</span>'
        : !open ? '<span class="pill info" title="market closed: shown as the last state, not judged live">LAST ' + esc(hm(last)) + '</span>'
        : st === 'STALE' ? '<span class="pill high" title="older than ' + esc(thr.sec) + ' s (' + esc(thr.from) + ')">STALE</span>'
        : '<span class="pill ok">FRESH</span>';
      h += '<div class="card fh-c" data-inst="' + esc(inst) + '"><div class="fh-hd"><b>' + esc(inst) + '</b> ' + pill + '</div>'
        + '<div class="fh-kv"><span>Chain age</span><b class="fh-age">' + esc(secText(age)) + '</b>'
        + '<span>Last chain</span><b>' + esc(hms(last)) + '</b>'
        + '<span>Arrivals</span><b>' + esc(dash(ob && ob.arrivals)) + '</b>'
        + '<span>Lane wait avg / max</span><b>' + esc(cn && isNum(cn.avgWaitMs) ? secText(cn.avgWaitMs / 1000) : '—') + ' / ' + esc(cn && isNum(cn.maxWaitMs) ? secText(cn.maxWaitMs / 1000) : '—') + '</b>'
        + '<span>Candle coverage <i class="mut">(' + esc(dash(cv && cv.segment)) + ')</i> ' + barsChip(cv && cv.bars) + '</span><b class="fh-cov">' + esc(coverageText(cv)) + '</b>'
        + '<span>Longest gap</span><b>' + esc(cv && isNum(cv.maxGapMin) ? cv.maxGapMin + ' min' : '—') + '</b>'
        + '</div></div>';
    });
    h += '</div>';

    /* WebSocket option contracts by segment (ws-trades bars) */
    var ws = j.wsOptions;
    if (!ws || ws.error) h += '<div class="fh-ws mut">WS options by segment: — ' + (ws && ws.error ? '(' + esc(ws.error) + ')' : '(not reported)') + '</div>';
    else if (!Array.isArray(ws.bySegment) || !ws.bySegment.length) h += '<div class="fh-ws mut">WS options by segment (' + esc(dash(ws.day)) + '): — no option contract subscribed on the WebSocket'
      + (ws.indexLadder && ws.indexLadder.reason ? ' · ' + esc(ws.indexLadder.reason) : '') + '</div>';
    else h += '<div class="fh-ws">WS options by segment (' + esc(dash(ws.day)) + '): ' + ws.bySegment.map(function (s) {
      return '<span class="fh-seg"><b>' + esc(dash(s.segment)) + '</b>' + (s.src ? ' <i class="mut">' + esc(s.src) + '</i>' : '') + ' ' + barsChip(s.bars) + ' ' + esc(dash(s.withTrades)) + ' of ' + esc(dash(s.contracts)) + ' traded · ' + esc(dash(s.tradedMinutes)) + ' traded min</span>';
    }).join(' · ') + '</div>';

    /* outages today — one feed-wide list (not per index) */
    if (!dq || dq.ok === false || !dq.feed) {
      h += '<div class="fh-out mut" title="' + esc(dq && dq.error ? dq.error : 'GET /api/data-quality/status did not answer') + '">Outages today: — (outage list unavailable)</div>';
    } else {
      var list = outagesToday(dq, at != null ? at : o.now);
      h += '<div class="fh-out"><b>Outages today: <span class="fh-n">' + list.length + '</span></b> <span class="mut">(feed-wide, from /api/data-quality/status; the bot keeps only the last 20 since it started, so this is a floor, not the day total)</span>';
      if (list.length) {
        h += '<ul class="fh-ol">' + list.slice(0, SHOW_OUTAGES).map(outageLi).join('') + '</ul>';
        if (list.length > SHOW_OUTAGES) h += '<details class="fh-more"><summary>' + (list.length - SHOW_OUTAGES) + ' older</summary><ul class="fh-ol">' + list.slice(SHOW_OUTAGES).map(outageLi).join('') + '</ul></details>';
      }
      h += '</div>';
    }
    h += '<div class="fh-note mut">STALE = chain older than ' + esc(thr.sec) + ' s (' + esc(thr.from) + '). Coverage = minutes since 09:15 with a sampled opt-candles bar (REST chain samples, not trades).</div>';
    return h;
  }

  return { UNAVAILABLE: UNAVAILABLE, DEFAULT_STALE_SEC: DEFAULT_STALE_SEC, esc: esc, staleAfter: staleAfter, ageOf: ageOf, staleState: staleState,
    coverageText: coverageText, outagesToday: outagesToday, secText: secText, html: html };
});
