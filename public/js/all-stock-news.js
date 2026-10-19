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
  function summaryRowHtml(row) {
    return '<tr><td><button class="stock-link" type="button" data-stock="' + esc(row.symbol) + '">' + esc(row.symbol) + '</button></td>'
      + '<td><b>' + esc(row.total) + '</b></td><td>' + esc(row.official) + '</td><td class="risk">' + esc(row.lowSpread) + '</td>'
      + '<td>' + esc(row.courtLegal) + '</td><td>' + esc(row.fraudGovernance) + '</td><td>' + esc(row.management) + '</td><td>' + esc(row.employee) + '</td>'
      + '<td><b>' + esc(row.maxScore) + '</b><span class="muted"> /100</span></td><td class="time">' + esc(fmtTime(row.latestAt)) + '</td></tr>';
  }
  function summarizeRows(rows) {
    var map = {};
    (rows || []).forEach(function (row) { (row.symbols || []).forEach(function (symbol) {
      var x = map[symbol] || (map[symbol] = { symbol: symbol, total: 0, official: 0, lowSpread: 0, courtLegal: 0, fraudGovernance: 0, management: 0, employee: 0, maxScore: 0, latestAt: null });
      x.total++; x.official += row.official ? 1 : 0; x.lowSpread += row.spread === 'LOW_SPREAD' ? 1 : 0;
      x.courtLegal += (row.categories || []).indexOf('COURT_LEGAL') >= 0 ? 1 : 0;
      x.fraudGovernance += (row.categories || []).indexOf('FRAUD_GOVERNANCE') >= 0 ? 1 : 0;
      x.management += (row.categories || []).indexOf('CEO_MANAGEMENT') >= 0 ? 1 : 0;
      x.employee += (row.categories || []).indexOf('EMPLOYEE_LABOUR') >= 0 ? 1 : 0;
      x.maxScore = Math.max(x.maxScore, Number(row.score) || 0);
      if (!x.latestAt || Date.parse(row.at) > Date.parse(x.latestAt)) x.latestAt = row.at;
    }); });
    return Object.keys(map).map(function (k) { return map[k]; }).sort(function (a, b) { return b.lowSpread - a.lowSpread || b.maxScore - a.maxScore || b.total - a.total || a.symbol.localeCompare(b.symbol); });
  }
  function renderSummaries(data) { return (data.stockSummaries || []).length ? data.stockSummaries.map(summaryRowHtml).join('') : '<tr><td colspan="10" class="empty">આ filter માટે stock summary મળ્યો નથી.</td></tr>'; }
  function render(data) { return (data.rows || []).length ? data.rows.map(rowHtml).join('') : '<tr><td colspan="6" class="empty">આ filter માટે સમાચાર મળ્યા નથી.</td></tr>'; }
  return { esc: esc, safeUrl: safeUrl, fmtTime: fmtTime, rowHtml: rowHtml, render: render, summarizeRows: summarizeRows, summaryRowHtml: summaryRowHtml, renderSummaries: renderSummaries, CAT: CAT, STATUS: STATUS };
});
