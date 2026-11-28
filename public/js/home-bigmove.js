/* ═══════════════════════════════════════════════════════════════════════════
   home-bigmove — T257 "Big Move Watch" card on /home.html (docs/261 §3 Home card,
   T256 S1 live 10-23 21:21). Pure functions, no DOM → test/ui-bigmove.js node-checks them.
   <script src="/js/home-bigmove.js"></script> → window.HomeBigMove

   Source: GET /api/big-move-watch (read only) →
     { ok, asOf, session, basis, scoreIs, limit,
       rows: [{ symbol, score (−10…+10 | null), side (CALL/PUT|null, INFO_ONLY),
                reasons[] (≤3, strongest first), volRatio, oiQuadrant, inBan, resultsFlag, atm{...} }] }
   Row rule: |score| descending, nulls last — the backend already sorts; we show top 5.
   Until D1 confirms anything: score null → show "score waits for D1 confirmation (T253)",
   sort by volRatio desc for display, no score invented (docs/261 §3).
   404 / ok:false / network → "not live yet" (never a fake row, no fixture on Home — T257 row).
   Every API string is escaped before innerHTML. side = INFO_ONLY chip, no trade advice.
   ═══════════════════════════════════════════════════════════════════════════ */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HomeBigMove = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var UNAVAILABLE = 'not live yet';
  var WAIT = 'score waits for D1 confirmation (T253)';
  var SIDE_INFO = 'INFO_ONLY';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  /* T302 Dhan news 📰 chip (js/news-chip.js, loaded by rail.js); '' when absent (node tests, no snapshot, no fresh news) */
  function dhanNews(sym) { var g = typeof window !== 'undefined' ? window : null; return sym && g && g.agNews && typeof g.agNews.chip === 'function' ? (g.agNews.chip(sym) || '') : ''; }
  function num(v) { return v != null && v !== '' && isFinite(v) ? Number(v) : null; }
  function pct(n) {
    var x = num(n); if (x == null) return '—';
    return (Math.round(x * 10) / 10).toLocaleString('en-IN') + '%';
  }
  /** |score| desc, nulls last (docs/261: null = unconfirmed, keep at the bottom). */
  function top5(rows) {
    var out = (rows || []).slice();
    out.sort(function (a, b) {
      var sa = num(a.score), sb = num(b.score);
      if (sa == null && sb == null) return 0;
      if (sa == null) return 1;
      if (sb == null) return -1;
      return Math.abs(sb) - Math.abs(sa) || a.symbol.localeCompare(b.symbol);
    });
    out.sort(function (a, b) {
      var sa = num(a.score), sb = num(b.score);
      if (sa != null && sb == null) return -1;
      if (sa == null && sb != null) return 1;
      if (sa == null && sb == null) return num(b.volRatio) - num(a.volRatio) || a.symbol.localeCompare(b.symbol);
      if (sa != null && sb != null) return Math.abs(sb) - Math.abs(sa) || a.symbol.localeCompare(b.symbol);
      return 0;
    });
    return out.slice(0, 5);
  }
  function allScoresNull(rows) {
    var any = false;
    for (var i = 0; i < (rows || []).length; i++) if (num(rows[i].score) != null) { any = true; break; }
    return (rows || []).length > 0 && !any;
  }
  function rowHtml(r) {
    var s = num(r.score);
    var side = r.side === 'CALL' || r.side === 'PUT' ? r.side : '';
    var scoreCell = s == null
      ? '<span class="mv-score mv-none" title="' + esc(WAIT) + '">—</span>'
      : '<span class="mv-score ' + (s > 0 ? 'mv-up' : s < 0 ? 'mv-dn' : 'mv-flat') + '">' + (s > 0 ? '+' : '') + s + '</span>';
    var sideCell = side
      ? '<span class="mv-side">' + esc(side) + ' <em class="mv-info">' + esc(SIDE_INFO) + '</em></span>'
      : '<span class="mv-side mv-none" title="' + esc('direction not confirmed') + '">—</span>';
    var reason = (r.reasons && r.reasons.length) ? r.reasons[0] : null;
    var quad = r.oiQuadrant ? '<span class="mv-quad" title="OI quadrant (docs/261)">' + esc(r.oiQuadrant) + '</span>' : '';
    return '<div class="mv-row">' +
      '<span class="mv-sym">' + esc(r.symbol || '—') + dhanNews(r.symbol) + '</span>' +
      scoreCell + sideCell +
      '<span class="mv-vol">vol ' + pct(r.volRatio * 100 > 0 ? r.volRatio * 100 : r.volRatio) + '×</span>' +
      quad +
      (reason ? '<span class="mv-reason" title="' + esc(r.reasons.join(' · ')) + '">' + esc(String(reason).slice(0, 42)) + (String(reason).length > 42 ? '…' : '') + '</span>' : '') +
      '</div>';
  }
  /** Render the card body. j = parsed /api/big-move-watch payload or null (unavailable). */
  function html(j) {
    if (!j || j.ok !== true || !Array.isArray(j.rows)) {
      return '<div class="mv-body"><div class="mv-unavail">' + esc(UNAVAILABLE) +
        ' <em>GET /api/big-move-watch</em></div></div>';
    }
    var rows = top5(j.rows);
    var wait = allScoresNull(j.rows);
    var head = wait
      ? '<div class="mv-wait" title="' + esc('Every row below has score null — D1 confirmation not complete yet. Display sorted by volRatio. No score is invented.') + '">' + esc(WAIT) + '</div>'
      : (j.scoreIs ? '<div class="mv-src" title="' + esc(j.scoreIs) + '">score: ' + esc(String(j.scoreIs).slice(0, 60)) + (String(j.scoreIs).length > 60 ? '…' : '') + '</div>' : '');
    var body = rows.length
      ? '<div class="mv-rows">' + rows.map(rowHtml).join('') + '</div>'
      : '<div class="mv-unavail">no rows yet <em>' + esc(j.basis || j.session || '') + '</em></div>';
    var foot = '<div class="mv-foot">session ' + esc(j.session || '—') + ' · ' + esc(j.asOf || '—') +
      (wait ? ' · sorted by volRatio' : '') + '</div>';
    return '<div class="mv-body">' + head + body + foot + '</div>';
  }
  /** Badge: green when live with a score, amber when waiting, grey when unavailable. */
  function badge(j) {
    if (!j || j.ok !== true || !Array.isArray(j.rows)) return '<span class="bd bd-off">' + esc(UNAVAILABLE) + '</span>';
    if (allScoresNull(j.rows)) return '<span class="bd bd-warn">' + esc('waiting for D1') + '</span>';
    return '<span class="bd bd-ok">live</span>';
  }
  /** 404 / network → the card must show UNAVAILABLE, never "live". */
  function unavailable() { return { ok: false }; }

  return { esc: esc, num: num, top5: top5, allScoresNull: allScoresNull, rowHtml: rowHtml, html: html, badge: badge, unavailable: unavailable, WAIT: WAIT, UNAVAILABLE: UNAVAILABLE };
});
