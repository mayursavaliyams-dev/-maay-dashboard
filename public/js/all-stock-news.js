(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AllStockNewsUI = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var CAT = { COURT_LEGAL: 'કોર્ટ / કાનૂની', FRAUD_GOVERNANCE: 'ફ્રોડ / ગવર્નન્સ', CEO_MANAGEMENT: 'CEO / મેનેજમેન્ટ', EMPLOYEE_LABOUR: 'કર્મચારી / મજૂર', GENERAL: 'સામાન્ય' };
  var STATUS = { CLOSED: 'બંધ / રદ', ORDERED: 'આદેશ થયો', CLAIMED: 'આક્ષેપ / તપાસ', APPEAL: 'અપીલ', OFFICIAL_DISCLOSURE: 'Official filing', MEDIA_REPORT: 'Media report' };
  function esc(x) { return String(x == null ? '' : x).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); }
  function safeUrl(x) { try { var u = new URL(String(x)); return /^https?:$/.test(u.protocol) && !u.username && !u.password ? u.href : null; } catch (_) { return null; } }
  function fmtTime(x) { var d = new Date(x); return Number.isFinite(d.getTime()) ? d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—'; }
  function tags(row) {
    return (row.categories || []).map(function (c) { return '<span class="tag cat-' + esc(c) + '">' + esc(CAT[c] || c) + '</span>'; }).join(' ');
  }
  function sourceLinks(row) {
    return (row.sources || []).map(function (s) { var u = safeUrl(s.url); var label = esc(s.name || s.key || 'Source'); return u ? '<a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">' + label + '</a>' : '<span>' + label + '</span>'; }).join(' · ') || 'સ્રોત link મળ્યો નથી';
  }
  function rowHtml(row) {
    var spread = row.spread === 'LOW_SPREAD' ? '<span class="tag low">LOW SPREAD · ' + esc(row.independentSources) + ' source</span>'
      : '<span class="tag multi">' + esc(row.independentSources) + ' sources</span>';
    var flag = row.redFlag ? '<div class="why">' + esc(row.redFlag.name) + ' · ' + esc(row.redFlag.severity) + (row.redFlag.claimNote ? ' · ' + esc(row.redFlag.claimNote) : '') + '</div>' : '';
    var correction = row.correction ? '<span class="tag correction">Correction</span>' : '';
    return '<tr data-search="' + esc(((row.symbols || []).join(' ') + ' ' + row.title).toLowerCase()) + '">'
      + '<td class="time">' + esc(fmtTime(row.at)) + '</td>'
      + '<td><b>' + esc((row.symbols || []).join(', ')) + '</b></td>'
      + '<td>' + tags(row) + '</td>'
      + '<td><span class="tag status">' + esc(STATUS[row.status] || row.status) + '</span> ' + correction + '<div class="headline">' + esc(row.title) + '</div>' + flag + '</td>'
      + '<td>' + spread + '<div class="sources">' + sourceLinks(row) + '</div></td>'
      + '<td><b>' + esc(row.score) + '</b><span class="muted"> /100</span></td></tr>';
  }
  function render(data) { return (data.rows || []).length ? data.rows.map(rowHtml).join('') : '<tr><td colspan="6" class="empty">આ filter માટે સમાચાર મળ્યા નથી.</td></tr>'; }
  return { esc: esc, safeUrl: safeUrl, fmtTime: fmtTime, rowHtml: rowHtml, render: render, CAT: CAT, STATUS: STATUS };
});
