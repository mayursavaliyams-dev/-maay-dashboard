/* ═══════════════════════════════════════════════════════════════════════════
   home-restart — T59 "Last restart" line on the /home.html health card
   (docs/233-UI-FOLLOWUPS.md "T59 Home restart card"). Pure functions, no DOM, so
   test/ui-home-restart.test.js checks them in node.
   <script src="/js/home-restart.js"></script> → window.HomeRestart

   Source: GET /api/boot-reasons?limit=5 (S1 T36, boot-reasons.js, docs/228 "T36"), read only →
     { ok, current{bootId,at,pid}, rows[] newest first {at, bootId, pid, ppid, parentName,
       grandparentName, startedBy, startedByBasis, machineUptimeSec, machineBootAt,
       launcherBanner, lastExitHint{clean, signal, hint}}, total, invalidLines, errors[] }
   Line:  "Last restart: <HH:MM IST, DD Mon> (<age> ago) · trigger: <startedBy>"
   Rules: the time is the newest row's `at` (else current.at); a null field → "—";
          a 404 / network error / ok:false → "restart info unavailable" — never a made-up time.
          `startedBy` is an inference unless startedByBasis says env; the basis goes in the tooltip.
   Every string from the API is escaped before it reaches innerHTML.
   ═══════════════════════════════════════════════════════════════════════════ */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HomeRestart = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var UNAVAILABLE = 'restart info unavailable';
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  /** ISO → "21:05 IST, 11 Oct"; unparseable / null → "—" */
  function istTime(iso) {
    if (iso == null || iso === '') return '—';
    var ms = Date.parse(iso);
    if (!isFinite(ms)) return '—';
    var d = new Date(ms + 5.5 * 3600e3);
    return ('0' + d.getUTCHours()).slice(-2) + ':' + ('0' + d.getUTCMinutes()).slice(-2) + ' IST, ' + d.getUTCDate() + ' ' + MON[d.getUTCMonth()];
  }

  /** age in ms → "45 s" / "12 min" / "3 h 20 min" / "2 d 4 h"; null / negative / NaN → "—" */
  function age(ms) {
    if (ms == null || !isFinite(ms) || ms < 0) return '—';
    var s = Math.floor(ms / 1000);
    if (s < 60) return s + ' s';
    var m = Math.floor(s / 60);
    if (m < 60) return m + ' min';
    var h = Math.floor(m / 60);
    if (h < 48) return h + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '');
    var d = Math.floor(h / 24);
    return d + ' d' + (h % 24 ? ' ' + (h % 24) + ' h' : '');
  }

  function dash(v) { return v == null || v === '' ? '—' : String(v); }

  /** the newest boot: rows[0] (newest first), else current (this process, row may not be written yet) */
  function latest(j) {
    if (!j || j.ok === false) return null;
    var r = Array.isArray(j.rows) && j.rows.length ? j.rows[0] : null;
    if (r) return r;
    if (j.current && j.current.at) return { at: j.current.at, bootId: j.current.bootId, pid: j.current.pid, startedBy: null, startedByBasis: 'row not written yet (parent lookup pending)' };
    return null;
  }

  /** the plain-text line. j = API body (or null), now = ms. Never invents a time. */
  function lineText(j, now) {
    if (!j || j.ok === false) return UNAVAILABLE;
    var r = latest(j);
    if (!r) return 'Last restart: — (no boot recorded yet) · trigger: —';
    var ms = Date.parse(r.at);
    var ago = isFinite(ms) ? age(now - ms) : '—';
    return 'Last restart: ' + istTime(r.at) + ' (' + ago + (ago === '—' ? '' : ' ago') + ') · trigger: ' + dash(r.startedBy);
  }

  /** one boot as a short plain-text entry (for the tooltip and the list) */
  function entryText(r) {
    var ex = r && r.lastExitHint;
    var prev = !ex ? '—' : ex.clean === true ? 'clean exit' + (ex.signal ? ' (' + ex.signal + ')' : '') : ex.clean === false ? 'not a clean exit' : '—';
    return istTime(r && r.at) + ' · ' + dash(r && r.startedBy) + ' · previous run: ' + prev;
  }

  /** escaped HTML for the card: the line (tooltip = last few boots + basis) and a collapsed list */
  function html(j, now, max) {
    var n = max || 5;
    if (!j || j.ok === false) {
      var why = j && j.error ? String(j.error) : 'GET /api/boot-reasons did not answer';
      return '<div class="rs mu" title="' + esc(why) + '">' + esc(UNAVAILABLE) + '</div>';
    }
    var rows = (Array.isArray(j.rows) ? j.rows : []).slice(0, n);
    var r = latest(j);
    var tip = rows.length ? rows.map(entryText).join('\n') : 'no boot row in data/logs/boot-reasons.jsonl yet';
    if (r && r.startedByBasis) tip += '\nbasis: ' + r.startedByBasis;
    var h = '<div class="rs" title="' + esc(tip) + '">' + esc(lineText(j, now)) + '</div>';
    if (rows.length) {
      h += '<details class="rs-d"><summary>Last ' + rows.length + ' boot' + (rows.length === 1 ? '' : 's') + (j.total != null ? ' of ' + esc(j.total) : '') + '</summary><ul class="rs-l">'
        + rows.map(function (b) { return '<li title="' + esc(b.startedByBasis || '') + '">' + esc(entryText(b)) + '</li>'; }).join('') + '</ul></details>';
    }
    return h;
  }

  return { UNAVAILABLE: UNAVAILABLE, esc: esc, istTime: istTime, age: age, latest: latest, lineText: lineText, entryText: entryText, html: html };
});
