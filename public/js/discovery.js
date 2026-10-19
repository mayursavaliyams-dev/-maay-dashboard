/**
 * discovery.js — T255 part 2: the D1 "what comes before big moves" Discovery page (/discovery.html). Pure: HTML/SVG strings.
 *
 * Contract: docs/261 §2 — GET /api/discovery/d1 → {ok, asOf, stale, staleWhy, protocol, runDate, discovery, confirm,
 *   rows[{feature, featureNo, bucket, label, direction, n, baseRate, liftDiscovery, liftDiscoveryCi, bhSignificant,
 *   liftConfirm, liftConfirmCi, status, use}]} · GET /api/discovery/d1/cell?feature=&bucket=&label= → {years[{year, n, hits, lift, ci}]}.
 * status CONFIRMED / FAILED_CONFIRM / DISCOVERY_ONLY / NOT_SIGNIFICANT and use FILTER / CONTEXT / DROP / null are shown
 *   as sent; liftConfirm null = never confirmed → "—". The page ranks and draws; it computes no lift.
 * Fixture (/fixtures/discovery-d1*.json) only on 404 / 503: D1 (S3 T253) has not run, so it holds the docs/261
 *   example row — a SAMPLE SHAPE, never a measurement; the page says so in a banner.
 * Node: module.exports for test/ui-discovery.test.js. Browser: window.Discovery.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Discovery = api;
}(typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  var API = '/api/discovery/d1', CELL = '/api/discovery/d1/cell';
  var FIXTURE = '/fixtures/discovery-d1.json', CELL_FIXTURE = '/fixtures/discovery-d1-cell.json';
  var ORDER = { CONFIRMED: 0, FAILED_CONFIRM: 1, DISCOVERY_ONLY: 2, NOT_SIGNIFICANT: 3 };
  var STATUS_CLS = { CONFIRMED: 'st-ok', FAILED_CONFIRM: 'st-bad', DISCOVERY_ONLY: 'st-warn', NOT_SIGNIFICANT: 'st-dim' };
  var STATUS_WHY = {
    CONFIRMED: 'In the confirm list and the 2020–2026 CI lower bound is above 1.',
    FAILED_CONFIRM: 'In the confirm list, but the 2020–2026 CI lower bound is 1 or below.',
    DISCOVERY_ONLY: 'Significant in 2012–2019 (BH), not picked for the confirm list.',
    NOT_SIGNIFICANT: 'Not significant in 2012–2019 after the BH correction.'
  };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function dash(v) { return v === null || v === undefined || v === '' ? '—' : String(v); }
  function nfmt(n) { return isNum(n) ? Number(n).toLocaleString('en-IN') : '—'; }
  function lift(v) { return isNum(v) ? v.toFixed(2) + '×' : '—'; }
  function isCi(c) { return Array.isArray(c) && isNum(c[0]) && isNum(c[1]); }
  function ci(c) { return isCi(c) ? '[' + c[0].toFixed(2) + '–' + c[1].toFixed(2) + ']' : '—'; }
  function pct(p) { return isNum(p) ? (p * 100).toFixed(1) + ' %' : '—'; }
  function useFixture(status) { return status === 404 || status === 503; }

  function rows(body) { return Array.isArray(body && body.rows) ? body.rows : []; }
  function nullLast(a, b) { return isNum(a) ? (isNum(b) ? b - a : -1) : (isNum(b) ? 1 : 0); }
  /** ranked: status order, then confirm lift, then discovery lift (both high first, null last); CONFIRMED-only filter */
  function ranked(body, confirmedOnly) {
    return rows(body).map(function (r, i) { return { r: r, i: i }; })
      .filter(function (x) { return !confirmedOnly || x.r.status === 'CONFIRMED'; })
      .sort(function (a, b) {
        var oa = ORDER[a.r.status], ob = ORDER[b.r.status];
        oa = oa === undefined ? 9 : oa; ob = ob === undefined ? 9 : ob;
        return oa - ob || nullLast(a.r.liftConfirm, b.r.liftConfirm) || nullLast(a.r.liftDiscovery, b.r.liftDiscovery) || a.i - b.i;
      });
  }

  function badges(body, src, badge) {
    var b = typeof badge === 'function' ? badge : function (k, t, title) {
      return '<span class="tag" data-badge="' + esc(k) + '" title="' + esc(title || '') + '">' + esc(t || k.toUpperCase()) + '</span>';
    };
    var out = b('info_only', 'INFO_ONLY', 'A lift says how much more often a big move followed this condition than the base rate. Not a trade signal.');
    if (src === 'fixture') out += ' ' + b('fixture', 'FIXTURE', GET_NOTE);
    if (body && body.stale === true) out += ' ' + b('stale', 'STALE', body.staleWhy || 'The answer says stale and gives no reason.');
    return out;
  }
  var GET_NOTE = 'GET ' + API + ' is not live (404 / 503) — showing the stored sample ' + FIXTURE + ', not a measurement.';

  function statusChip(s) {
    return '<span class="st ' + (STATUS_CLS[s] || 'st-dim') + '" title="' + esc(STATUS_WHY[s] || 'status as sent') + '">' + esc(dash(s)) + '</span>';
  }

  /** one row's lift bars: discovery (top) + confirm (bottom) with CI whiskers; the dashed line is lift = 1 */
  function barSvg(r, max) {
    var W = 150, H = 24, m = isNum(max) && max > 1 ? max : 2;
    var x = function (v) { return Math.max(0, Math.min(W, v / m * W)); };
    var part = function (v, c, y, cls) {
      if (!isNum(v)) return '<text x="2" y="' + (y + 4) + '" class="na">—</text>';
      var s = '<rect class="' + cls + '" x="0" y="' + (y - 3) + '" width="' + x(v).toFixed(1) + '" height="6"></rect>';
      if (isCi(c)) s += '<line class="wh" x1="' + x(c[0]).toFixed(1) + '" x2="' + x(c[1]).toFixed(1) + '" y1="' + y + '" y2="' + y + '"></line>'
        + '<line class="wh" x1="' + x(c[0]).toFixed(1) + '" x2="' + x(c[0]).toFixed(1) + '" y1="' + (y - 4) + '" y2="' + (y + 4) + '"></line>'
        + '<line class="wh" x1="' + x(c[1]).toFixed(1) + '" x2="' + x(c[1]).toFixed(1) + '" y1="' + (y - 4) + '" y2="' + (y + 4) + '"></line>';
      return s;
    };
    return '<svg class="lb" viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" role="img" aria-label="lift discovery ' + esc(lift(r.liftDiscovery)) + ', confirm ' + esc(lift(r.liftConfirm)) + '">'
      + '<line class="one" x1="' + x(1).toFixed(1) + '" x2="' + x(1).toFixed(1) + '" y1="0" y2="' + H + '"></line>'
      + part(r.liftDiscovery, r.liftDiscoveryCi, 7, 'bd') + part(r.liftConfirm, r.liftConfirmCi, 17, 'bc') + '</svg>';
  }
  function scaleMax(list) {
    var m = 2;
    list.forEach(function (x) {
      [x.r.liftDiscovery, x.r.liftConfirm].concat(isCi(x.r.liftDiscoveryCi) ? x.r.liftDiscoveryCi : [], isCi(x.r.liftConfirmCi) ? x.r.liftConfirmCi : [])
        .forEach(function (v) { if (isNum(v) && v > m) m = v; });
    });
    return Math.ceil(m * 2) / 2;
  }

  function tableHtml(body, confirmedOnly) {
    var list = ranked(body, confirmedOnly);
    if (!list.length) return '<div class="note">' + (confirmedOnly && rows(body).length ? 'No CONFIRMED cell yet — the score of Big Move Watch stays "—" until one exists.' : 'No D1 cell in the answer.') + '</div>';
    var m = scaleMax(list);
    var h = '<table class="dt"><caption class="sr-only">D1 cells ranked: status, then lift</caption><thead><tr>'
      + '<th scope="col">#</th><th scope="col">Feature</th><th scope="col">Bucket</th><th scope="col">Label</th><th scope="col">Dir</th>'
      + '<th scope="col" class="num">n</th><th scope="col" class="num">Base rate</th><th scope="col" class="num">Lift discovery</th>'
      + '<th scope="col" class="num">Lift confirm</th><th scope="col">Status</th><th scope="col">Use</th><th scope="col">Lift (0–' + m + '×, line = 1)</th></tr></thead><tbody>';
    list.forEach(function (x, k) {
      var r = x.r;
      h += '<tr data-i="' + x.i + '"><td class="num">' + (k + 1) + '</td>'
        + '<td><button type="button" class="cellbtn" data-i="' + x.i + '" title="Per-year lift of this cell">' + esc(dash(r.feature)) + '</button> <span class="muted">' + esc(dash(r.featureNo)) + '</span></td>'
        + '<td>' + esc(dash(r.bucket)) + '</td><td>' + esc(dash(r.label)) + '</td><td>' + esc(dash(r.direction)) + '</td>'
        + '<td class="num">' + nfmt(r.n) + '</td><td class="num">' + pct(r.baseRate) + '</td>'
        + '<td class="num">' + lift(r.liftDiscovery) + ' <span class="muted">' + ci(r.liftDiscoveryCi) + '</span>' + (r.bhSignificant === true ? ' <span class="muted" title="BH-significant in discovery">BH</span>' : '') + '</td>'
        + '<td class="num">' + lift(r.liftConfirm) + ' <span class="muted">' + ci(r.liftConfirmCi) + '</span></td>'
        + '<td>' + statusChip(r.status) + '</td><td>' + esc(dash(r.use)) + '</td><td>' + barSvg(r, m) + '</td></tr>';
    });
    return h + '</tbody></table>';
  }

  function cardsHtml(body, confirmedOnly) {
    var list = ranked(body, confirmedOnly);
    var m = scaleMax(list);
    return list.map(function (x, k) {
      var r = x.r;
      return '<article class="dc" data-i="' + x.i + '"><div><b class="num">' + (k + 1) + '.</b> <button type="button" class="cellbtn" data-i="' + x.i + '">' + esc(dash(r.feature)) + '</button> '
        + '<span class="muted">' + esc(dash(r.featureNo)) + ' · ' + esc(dash(r.bucket)) + ' · ' + esc(dash(r.label)) + ' ' + esc(dash(r.direction)) + '</span> ' + statusChip(r.status) + '</div>'
        + '<div class="kv"><span>n <b class="num">' + nfmt(r.n) + '</b></span><span>base <b class="num">' + pct(r.baseRate) + '</b></span>'
        + '<span>discovery <b class="num">' + lift(r.liftDiscovery) + '</b> <span class="muted">' + ci(r.liftDiscoveryCi) + '</span></span>'
        + '<span>confirm <b class="num">' + lift(r.liftConfirm) + '</b> <span class="muted">' + ci(r.liftConfirmCi) + '</span></span><span>use <b>' + esc(dash(r.use)) + '</b></span></div>'
        + barSvg(r, m) + '</article>';
    }).join('');
  }

  function cellUrl(r, fixture) {
    if (fixture) return CELL_FIXTURE;
    return CELL + '?feature=' + encodeURIComponent(r.feature == null ? '' : r.feature) + '&bucket=' + encodeURIComponent(r.bucket == null ? '' : r.bucket)
      + '&label=' + encodeURIComponent(r.label == null ? '' : r.label);
  }

  /** per-year lift chart: a dot + CI whisker per year, dashed line at lift = 1, "—" for a year with no lift */
  function yearChart(cell) {
    var ys = Array.isArray(cell && cell.years) ? cell.years : [];
    if (!ys.length) return '<div class="note">No per-year rows in the answer.</div>';
    var W = Math.max(320, ys.length * 44), H = 170, P = 26, top = 2;
    ys.forEach(function (y) { [y.lift].concat(isCi(y.ci) ? y.ci : []).forEach(function (v) { if (isNum(v) && v > top) top = v; }); });
    top = Math.ceil(top * 2) / 2;
    var step = (W - P) / ys.length;
    var yv = function (v) { return (H - P) - Math.max(0, Math.min(top, v)) / top * (H - P - 8); };
    var s = '<svg class="yc" viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="per-year lift">'
      + '<line class="one" x1="' + P + '" x2="' + W + '" y1="' + yv(1).toFixed(1) + '" y2="' + yv(1).toFixed(1) + '"></line>'
      + '<text class="ax" x="2" y="' + (yv(1) + 4).toFixed(1) + '">1×</text><text class="ax" x="2" y="' + (yv(top) + 8).toFixed(1) + '">' + top + '×</text>';
    ys.forEach(function (y, i) {
      var cx = (P + step * i + step / 2).toFixed(1);
      s += '<text class="ax" x="' + cx + '" y="' + (H - 8) + '" text-anchor="middle">' + esc(dash(y.year)) + '</text>';
      if (!isNum(y.lift)) { s += '<text class="na" x="' + cx + '" y="' + yv(1).toFixed(1) + '" text-anchor="middle" dy="-6">—</text>'; return; }
      if (isCi(y.ci)) s += '<line class="wh" x1="' + cx + '" x2="' + cx + '" y1="' + yv(y.ci[0]).toFixed(1) + '" y2="' + yv(y.ci[1]).toFixed(1) + '"></line>';
      s += '<circle class="pt' + (y.lift > 1 ? ' up' : '') + '" cx="' + cx + '" cy="' + yv(y.lift).toFixed(1) + '" r="4"><title>' + esc(y.year) + ': lift ' + esc(lift(y.lift)) + ' ' + esc(ci(y.ci)) + ', n ' + esc(nfmt(y.n)) + ', hits ' + esc(nfmt(y.hits)) + '</title></circle>';
    });
    return s + '</svg>';
  }
  function yearTable(cell) {
    var ys = Array.isArray(cell && cell.years) ? cell.years : [];
    if (!ys.length) return '';
    return '<div class="yt">' + ys.map(function (y) {
      return '<span class="chip"><span class="muted">' + esc(dash(y.year)) + '</span> <b class="num">' + lift(y.lift) + '</b> <span class="muted">' + ci(y.ci) + ' · n ' + nfmt(y.n) + ' · hits ' + nfmt(y.hits) + '</span></span>';
    }).join('') + '</div>';
  }

  function metaText(body) {
    if (!body) return '';
    return [dash(body.protocol), 'run ' + dash(body.runDate), 'discovery ' + dash(body.discovery), 'confirm ' + dash(body.confirm)].join(' · ');
  }

  return {
    API: API, CELL: CELL, FIXTURE: FIXTURE, CELL_FIXTURE: CELL_FIXTURE, esc: esc, lift: lift, ci: ci, pct: pct, useFixture: useFixture,
    ranked: ranked, badges: badges, statusChip: statusChip, barSvg: barSvg, tableHtml: tableHtml, cardsHtml: cardsHtml,
    cellUrl: cellUrl, yearChart: yearChart, yearTable: yearTable, metaText: metaText
  };
}));
