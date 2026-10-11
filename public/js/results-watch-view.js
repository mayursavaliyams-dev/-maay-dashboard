/* ═══════════════════════════════════════════════════════════════════════════
   results-watch-view — row rules of the Board view on /results-watch.html
   (T27, docs/237-RESULTS-WATCH-SIZE-AND-REPORTED.md). Pure functions, no DOM,
   so test/ui-results-watch.test.js checks them in node.
   <script src="/js/results-watch-view.js"></script> → window.RWView

   Two row types, split on the backend's own `status` (GET /api/results-watch/board):
     SIZE ONLY  status UPCOMING / NOT_YET / POSTPONED / anything not REPORTED
                → expected move SIZE (expectedMoveX, expectedMoveN, expectedMoveBasis,
                  board moveHistory.range = the window) and a fixed direction cell
                  "± WAIT — direction not measured". The backend's side / sign are NOT
                  read for these rows: direction is not measured (TASKS T21).
     REPORTED   status REPORTED → the backend's classification `quality`, shown with its
                exact label (POSITIVE / NEGATIVE / NEUTRAL today), INFO_ONLY on every row.
                The page never turns a classification into a direction.
   null / missing → "—". Every string from the API is escaped.
   ═══════════════════════════════════════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RWView = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var WAIT_TEXT = '± WAIT — direction not measured';
  var WAIT_TITLE = 'Size only. The quality→direction test has not reached n ≥ 30 (TASKS T21), so no direction is shown.';
  var INFO_TITLE = 'INFO_ONLY — the classification is read from the filed numbers; it is not a trade signal.';
  var FIX_TITLE = 'Sample board from /js/fixtures/results-watch.json (?fixture=1) — not live data.';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  function isNil(v) { return v === null || v === undefined || v === ''; }
  function dash(v) { return isNil(v) ? '—' : String(v); }
  function safeUrl(u) { return /^https:\/\//i.test(String(u || '')) ? String(u) : null; }
  function link(u, text, title) {
    var s = safeUrl(u);
    return s ? '<a href="' + esc(s) + '" target="_blank" rel="noopener noreferrer" title="' + esc(title || '') + '">' + esc(text) + ' ↗</a>' : '';
  }
  function istText(iso) {
    if (!iso) return '—';
    var ms = Date.parse(iso);
    if (!isFinite(ms)) return String(iso);
    return new Date(ms + 330 * 60e3).toISOString().slice(0, 16).replace('T', ' ') + ' IST';
  }

  /* ── split ── */
  function isReported(r) { return !!r && r.status === 'REPORTED'; }
  function split(rows) {
    var out = { sizeOnly: [], reported: [] };
    (Array.isArray(rows) ? rows : []).forEach(function (r) {
      if (!r || typeof r !== 'object') return;
      (isReported(r) ? out.reported : out.sizeOnly).push(r);
    });
    return out;
  }

  /* ── badges (own markup so node can test them; styled on the page) ── */
  function infoBadge(text) { return '<span class="rw-badge rw-info" data-badge="info_only" title="' + esc(INFO_TITLE) + '">' + esc(text || 'INFO_ONLY') + '</span>'; }
  function fixtureBadge() { return '<span class="rw-badge rw-fix" data-badge="fixture" title="' + esc(FIX_TITLE) + '">FIXTURE</span>'; }

  /* ── shared cells ── */
  function chip(word, title) {
    if (isNil(word)) return '<span class="muted">—</span>';
    return '<span class="st st-' + esc(String(word).replace(/[^A-Za-z_]/g, '')) + '" title="' + esc(title || '') + '">' + esc(word) + '</span>';
  }
  /* the move-history window the medians come from (board.moveHistory.range) */
  function windowText(board) {
    var mh = board && board.moveHistory;
    return mh && Array.isArray(mh.range) && mh.range.length === 2 && mh.range[0] && mh.range[1] ? mh.range[0] + ' → ' + mh.range[1] : null;
  }
  function sizeCell(r, win) {
    if (isNil(r.expectedMoveX) || !isFinite(r.expectedMoveX)) {
      return '<span class="muted" title="' + esc(r.expectedMoveWhy || '') + '">—</span>'
        + '<div class="note">n ' + esc(dash(r.expectedMoveN)) + '</div>';
    }
    return '<span title="' + esc(r.expectedMoveWhy || '') + '"><b class="num">' + esc(r.expectedMoveX) + '×</b></span>'
      + '<div class="note">n ' + esc(dash(r.expectedMoveN)) + ' · ' + esc(dash(r.expectedMoveBasis))
      + (win ? ' · <span class="xs-hide">' + esc(win) + '</span>' : '') + '</div>';
  }
  function dateCell(r) {
    return '<td class="num nw">' + esc(dash(r.resultDate)) + ' <span class="muted">' + esc(r.weekday || '') + '</span>'
      + (r.reactionSession ? '<div class="note">reacts ' + esc(r.reactionSession) + '</div>' : '') + '</td>';
  }
  function timeCell(r) {
    return isNil(r.timeSlot)
      ? '<td><span class="muted" title="' + esc(r.timeSlotSource || '') + '">—</span></td>'
      : '<td><span class="num" title="' + esc(r.timeSlotSource || '') + '">' + esc(r.timeSlot) + '</span></td>';
  }
  function statusCell(r) {
    var vs = r.verifyState && r.verifyState !== r.status ? '<div class="vs">verify ' + esc(r.verifyState) + '</div>' : '';
    return '<td>' + chip(r.status) + (r.movedTo ? ' <span class="note">→ ' + esc(r.movedTo) + '</span>' : '') + vs + '</td>';
  }
  function sourceCell(src, withNumbers) {
    src = src || {};
    var out = [], c = src.calendar, f = src.filing, n = src.numbers;
    if (c) out.push(link(c.url, 'calendar', [c.name, c.announcedAt ? 'announced ' + istText(c.announcedAt) : ''].filter(Boolean).join(' · ')));
    if (f) out.push(link(f.url, 'filing', [f.source, f.at, f.subject, f.class].filter(Boolean).join(' · ')));
    if (withNumbers && n) {
      var qe = n.quarterEnded ? 'quarter ended ' + n.quarterEnded : '';
      out.push(link(n.xbrlNow, 'XBRL', ['numbers used (this year)', qe].filter(Boolean).join(' · ')));
      out.push(link(n.xbrlPrev, 'prev XBRL', 'same quarter one year earlier'));
    }
    out = out.filter(Boolean);
    return '<td>' + (out.length ? '<span class="src">' + out.join('') + '</span>' : '<span class="muted">—</span>') + '</td>';
  }
  /* a backend percent, shown as sent with its sign; no colour (a colour would read as a direction) */
  function pctText(v) {
    if (isNil(v) || !isFinite(v)) return '—';
    var n = Number(v);
    return (n > 0 ? '+' : '') + n.toFixed(2).replace('-', '−') + '%';
  }

  /* ── SIZE ONLY rows ── */
  var SIZE_HEAD = ['Stock', 'Result date', 'Time', 'Status', 'Expected move', 'Score', 'Direction', 'Source'];
  function sizeRowHtml(r, board) {
    r = r || {};
    var win = windowText(board);
    return '<tr data-sym="' + esc(r.sym || '') + '" data-kind="size">'
      + '<td><b>' + esc(dash(r.sym)) + '</b></td>'
      + dateCell(r) + timeCell(r) + statusCell(r)
      + '<td>' + sizeCell(r, win) + '</td>'
      + '<td class="num" title="Size of the expected move only (1-10)">' + esc(dash(r.score)) + '</td>'
      + '<td><span class="rw-wait" title="' + esc(WAIT_TITLE) + '">' + esc(WAIT_TEXT) + '</span></td>'
      + sourceCell(r.source, false) + '</tr>';
  }

  /* ── REPORTED rows ── */
  var REP_HEAD = ['Stock', 'Result date', 'Time', 'Classification', 'PAT YoY', 'Revenue YoY', 'Expected move', 'Source'];
  function reportedRowHtml(r, board) {
    r = r || {};
    var win = windowText(board);
    var cls = isNil(r.quality)
      ? '<span class="muted">—</span>' + (r.qualityWhy ? '<div class="note">' + esc(r.qualityWhy) + '</div>' : '')
      : chip(r.quality, r.qualityWhy || '') + (r.qualityBasis ? '<div class="note">' + esc(r.qualityBasis) + '</div>' : '');
    return '<tr data-sym="' + esc(r.sym || '') + '" data-kind="reported">'
      + '<td><b>' + esc(dash(r.sym)) + '</b> ' + infoBadge(r.info) + '</td>'
      + dateCell(r) + timeCell(r)
      + '<td title="' + esc(r.qualityRule || '') + '">' + cls + '</td>'
      + '<td class="num">' + esc(pctText(r.patYoYPct)) + '</td>'
      + '<td class="num">' + esc(pctText(r.revYoYPct)) + '</td>'
      + '<td>' + sizeCell(r, win) + '</td>'
      + sourceCell(r.source, true) + '</tr>';
  }

  function headHtml(cols) { return '<tr>' + cols.map(function (c) { return '<th>' + esc(c) + '</th>'; }).join('') + '</tr>'; }

  return {
    WAIT_TEXT: WAIT_TEXT, SIZE_HEAD: SIZE_HEAD, REP_HEAD: REP_HEAD,
    esc: esc, dash: dash, isReported: isReported, split: split, windowText: windowText, pctText: pctText,
    infoBadge: infoBadge, fixtureBadge: fixtureBadge, headHtml: headHtml,
    sizeRowHtml: sizeRowHtml, reportedRowHtml: reportedRowHtml
  };
});
