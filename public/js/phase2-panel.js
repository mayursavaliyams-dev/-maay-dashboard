/* ═══════════════════════════════════════════════════════════════════════════
   phase2-panel — T145 "Phase 2 data check" card on /data-panel.html
   (docs/233-UI-FOLLOWUPS.md §T145). Pure functions, no DOM, so test/ui-phase2.test.js
   checks them in node.
   <script src="/js/phase2-panel.js"></script> → window.Phase2Panel

   Source (GET, read only — this card never POSTs, never runs the check, never calls Dhan):
     GET /api/phase2/verify?day=YYYY-MM-DD (S1 T128, phase2-verify.mount.js, docs/256) →
       { ok, info:'INFO_ONLY', day, days[], reports[{ kind, file, verdict, tool, bars, dhanCalls, legs,
         bar{ohlcPct, volTolPct, volPct, missPct}, summary[{name, tf, n, ohlcPct, closePct, volPct, missPct,
         C1, C2, C3, C4grid}], fileAt, rowsCount, error, verdictC5 }], why }
   Rules: verdict shown EXACTLY as sent — PASS green, FAIL red with every failing check and its number,
          null → "NO VERDICT" grey (+ the error if sent), never summarised as OK; a check flag false → red cell,
          true → plain, null/absent → "—" (not measured, never 0); day with no report → the backend why;
          404 → "not on this server yet"; any other error → "Phase 2 status unavailable". Strings escaped.
   ═══════════════════════════════════════════════════════════════════════════ */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Phase2Panel = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var UNAVAILABLE = 'Phase 2 status unavailable';
  // [flag, value field, label, bar text]
  var CHECKS = [
    ['C1', 'ohlcPct', 'OHLC within 1 tick', function (b) { return '≥ ' + num(b.ohlcPct) + ' %'; }],
    ['C2', 'volPct', 'volume within ' , function (b) { return '≥ ' + num(b.volPct) + ' %'; }],
    ['C3', 'missPct', 'missing minutes', function (b) { return '≤ ' + num(b.missPct) + ' %'; }],
  ];

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function num(v) { return isNum(v) ? String(v) : '—'; }
  function pct(v) { return isNum(v) ? v.toFixed(1) + ' %' : '—'; }
  function int(v) { return isNum(v) ? Math.round(v).toLocaleString('en-IN') : '—'; }
  function ist(iso) {
    var t = Date.parse(iso); if (!isFinite(t)) return '—';
    var d = new Date(t + 5.5 * 3600e3), p = function (n) { return ('0' + n).slice(-2); };
    return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate()) + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()) + ' IST';
  }
  function checkLabel(c, bar) { return c[0] === 'C2' ? 'volume within ' + num(bar && bar.volTolPct) + ' %' : c[2]; }

  function verdictChip(v) {
    if (v === 'PASS') return '<span class="pill ok">PASS</span>';
    if (v === 'FAIL') return '<span class="pill high">FAIL</span>';
    if (v == null) return '<span class="pill info">NO VERDICT</span>';
    return '<span class="pill mid">' + esc(v) + '</span>';
  }

  // every failing check of every row, with its number and the pass bar — the words under a FAIL
  function failures(rep) {
    var out = [], bar = rep.bar || {};
    (Array.isArray(rep.summary) ? rep.summary : []).forEach(function (s) {
      CHECKS.forEach(function (c) {
        if (s && s[c[0]] === false) out.push(esc(s.name) + ': ' + c[0] + ' ' + checkLabel(c, bar) + ' ' + pct(s[c[1]]) + ' (needs ' + c[3](bar) + ')');
      });
      if (s && s.C4grid === false) out.push(esc(s.name) + ': C4 minutes on the grid ' + pct(s.gridPct));
    });
    return out;
  }

  function cell(s, c) {
    var flag = s[c[0]], v = s[c[1]];
    if (flag == null && !isNum(v)) return '<td class="n mut" title="not measured in this report">—</td>';
    var cls = flag === false ? 'n dn' : 'n';
    var tag = flag === false ? ' ✗' : flag === true ? ' ✓' : '';
    return '<td class="' + cls + '">' + (flag == null ? '—' : pct(v)) + tag + '</td>';
  }

  function table(rep) {
    var rows = Array.isArray(rep.summary) ? rep.summary : null;
    if (!rows || !rows.length) return '<div class="p2-note mut">No per-source table in this report — see the file.</div>';
    var bar = rep.bar || {};
    var h = '<div class="tw"><table><thead><tr><th>Source</th><th>Bars</th><th>Legs</th><th>Minutes compared</th>' +
      CHECKS.map(function (c) { return '<th>' + c[0] + ' ' + esc(checkLabel(c, bar)) + ' <span class="mut">' + c[3](bar) + '</span></th>'; }).join('') +
      '<th>Close match</th><th>C4 on grid</th></tr></thead><tbody>';
    rows.forEach(function (s) {
      s = s || {};
      h += '<tr><td><b>' + esc(s.name || '—') + '</b></td><td class="n">' + (isNum(s.tf) ? s.tf + ' min' : '—') + '</td><td class="n">' + int(s.n) + '</td><td class="n">' + int(s.both) + '</td>' +
        CHECKS.map(function (c) { return cell(s, c); }).join('') +
        '<td class="n">' + pct(s.closePct) + '</td>' +
        '<td class="n' + (s.C4grid === false ? ' dn' : '') + '">' + (s.C4grid == null ? '—' : pct(s.gridPct) + (s.C4grid ? ' ✓' : ' ✗')) + '</td></tr>';
    });
    return h + '</tbody></table></div>';
  }

  function reportHtml(rep) {
    rep = rep || {};
    var fails = failures(rep);
    var h = '<div class="card p2-rep' + (rep.verdict === 'FAIL' ? ' ta-red' : '') + '" data-kind="' + esc(rep.kind) + '">';
    h += '<div class="ta-hd">' + verdictChip(rep.verdict) + ' <b>' + esc(rep.kind || '—') + '</b> <span class="mut">' + esc(rep.tool || '') + '</span></div>';
    if (rep.error) h += '<div class="p2-note dn">' + esc(rep.error) + '</div>';
    if (rep.verdict == null && !rep.error) h += '<div class="p2-note mut">The report file carries no overall verdict — read the checks below; nothing here means OK.</div>';
    if (rep.verdictC5 != null) h += '<div class="p2-note">C5 (EMA-cross alerts): <b>' + esc(typeof rep.verdictC5 === 'object' ? JSON.stringify(rep.verdictC5) : rep.verdictC5) + '</b></div>';
    h += '<div class="p2-meta mut">Bars: ' + esc(rep.bars || '—') + ' · Dhan calls: ' + int(rep.dhanCalls) + ' · legs: ' + int(rep.legs) +
      ' · file: ' + esc(rep.file || '—') + ' · written ' + ist(rep.fileAt) + (isNum(rep.rowsCount) ? ' · ' + int(rep.rowsCount) + ' rows' : '') + '</div>';
    if (fails.length) h += '<div class="p2-note dn"><b>Failing checks (' + fails.length + '):</b><ul class="p2-ul">' + fails.map(function (f) { return '<li>' + f + '</li>'; }).join('') + '</ul></div>';
    h += table(rep);
    return h + '</div>';
  }

  // j = parsed body (or {ok:false,error,status}); returns the card html
  function html(j) {
    if (!j || j.ok !== true) {
      if (j && j.status === 404) return '<div class="p2-note mut">' + UNAVAILABLE + ' — GET /api/phase2/verify is not on this server yet (S1 T128; live after S1\'s next restart).</div>';
      return '<div class="p2-note dn">' + UNAVAILABLE + (j && j.error ? ' — ' + esc(j.error) : '') + '</div>';
    }
    var reps = Array.isArray(j.reports) ? j.reports : [];
    var h = '<div class="p2-head"><span class="pill info">' + esc(j.info || 'INFO_ONLY') + '</span> <span class="mut">Day ' + esc(j.day || '—') + ' · ' + reps.length + ' report' + (reps.length === 1 ? '' : 's') + ' · data check only, no order</span></div>';
    if (j.why) h += '<div class="p2-note mut">' + esc(j.why) + '</div>';
    if (!reps.length) return h;
    return h + reps.map(reportHtml).join('');
  }

  function dayOptions(j, picked) {
    var days = j && Array.isArray(j.days) ? j.days : [];
    return days.map(function (d) { return '<option value="' + esc(d) + '"' + (d === picked ? ' selected' : '') + '>' + esc(d) + '</option>'; }).join('');
  }

  return { UNAVAILABLE: UNAVAILABLE, esc: esc, pct: pct, failures: failures, verdictChip: verdictChip, reportHtml: reportHtml, html: html, dayOptions: dayOptions };
});
