/**
 * data-lake.js — T255 part 1: the "Data Lake" coverage page (/data-lake.html). Pure: builds HTML strings only.
 *
 * Contract: docs/261 §1 — GET /api/lake/coverage → {ok, asOf, stale, staleWhy, years[], datasets[{id, label, layer,
 *   lastUpdate, rows, coverage{"<year>": {days, expected, pct}}, gaps[{from, to, why}]}]}. S3's quality report adds
 *   files / askedThrough / builtThrough; they are shown as sent when present.
 * Rules: a missing number shows "—", never 0 (pct null = the year is outside the dataset's measured span);
 *   STALE badge when stale (staleWhy as its text); FIXTURE badge when the page fell back to
 *   /fixtures/lake-coverage.json (only on 404 / 503). The page computes nothing but the colour band of a cell.
 * Node: module.exports for test/ui-data-lake.test.js. Browser: window.DataLake.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DataLake = api;
}(typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  var API = '/api/lake/coverage';
  var FIXTURE = '/fixtures/lake-coverage.json';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function dash(v) { return v === null || v === undefined || v === '' ? '—' : String(v); }
  function nfmt(n) { return isNum(n) ? Number(n).toLocaleString('en-IN') : '—'; }
  /** 100 → "100", 98.8 → "98.8", null → "—" */
  function pctText(p) { return isNum(p) ? (p >= 99.95 ? '100' : (Math.round(p * 10) / 10).toFixed(1)) : '—'; }

  /** colour band of one cell; null = outside the measured span (grey "—"), a real 0 stays its own red band */
  function band(p) {
    if (!isNum(p)) return 'na';
    if (p >= 99.95) return 'b4';
    if (p >= 95) return 'b3';
    if (p >= 80) return 'b2';
    if (p > 0) return 'b1';
    return 'b0';
  }
  var BAND_WORDS = { b4: '100 %', b3: '95–99.9 %', b2: '80–95 %', b1: 'under 80 %', b0: '0 % (nothing held)', na: '— outside the measured span' };

  /** source decision: API answer first; only 404 / 503 fall back to the fixture (docs/261 common rules) */
  function useFixture(status) { return status === 404 || status === 503; }

  function cov(ds, y) {
    var c = ds && ds.coverage ? ds.coverage[String(y)] : null;
    return c && typeof c === 'object' ? c : { days: null, expected: null, pct: null };
  }
  function cellTitle(ds, y, c) {
    var t = (ds.label || ds.id) + ' · ' + y + ': ';
    if (!isNum(c.pct)) return t + 'outside the measured span (no expected sessions)';
    return t + nfmt(c.days) + ' of ' + nfmt(c.expected) + ' sessions held (' + pctText(c.pct) + ' %)';
  }
  function through(ds) {
    if (ds.askedThrough) return 'asked through ' + ds.askedThrough;
    if (ds.builtThrough) return 'built through ' + ds.builtThrough;
    return '';
  }

  /** header badges: FIXTURE (fell back) + STALE (with staleWhy) */
  function badges(body, src, badge) {
    var b = typeof badge === 'function' ? badge : function (k, t, title) {
      return '<span class="tag" data-badge="' + esc(k) + '" title="' + esc(title || '') + '">' + esc(t || k.toUpperCase()) + '</span>';
    };
    var out = '';
    if (src === 'fixture') out += b('fixture', 'FIXTURE', 'GET ' + API + ' is not live (404 / 503) — showing the stored sample ' + FIXTURE + ', not live data.');
    if (body && body.stale === true) out += ' ' + b('stale', 'STALE', body.staleWhy || 'The answer says stale and gives no reason.');
    return out;
  }

  function years(body) {
    return Array.isArray(body && body.years) ? body.years.filter(function (y) { return isNum(Number(y)); }) : [];
  }
  function datasets(body) { return Array.isArray(body && body.datasets) ? body.datasets : []; }

  /** desktop grid: dataset rows × year columns */
  function gridHtml(body) {
    var ys = years(body), ds = datasets(body);
    if (!ds.length) return '<div class="note">No dataset in the answer.</div>';
    var h = '<table class="lk-grid"><caption class="sr-only">Coverage in % of expected sessions, per dataset and year</caption><thead><tr>'
      + '<th scope="col" class="lk-ds">Dataset</th><th scope="col">Layer</th><th scope="col" class="num">Rows</th><th scope="col">Last update</th>';
    ys.forEach(function (y) { h += '<th scope="col" class="num lk-y">' + esc(y) + '</th>'; });
    h += '<th scope="col" class="num">Gaps</th></tr></thead><tbody>';
    ds.forEach(function (d) {
      var gaps = Array.isArray(d.gaps) ? d.gaps.length : null;
      h += '<tr data-ds="' + esc(d.id) + '"><th scope="row" class="lk-ds"><b>' + esc(dash(d.label)) + '</b><span class="muted lk-id"> ' + esc(dash(d.id))
        + (through(d) ? ' · ' + esc(through(d)) : '') + '</span></th>'
        + '<td>' + esc(dash(d.layer)) + '</td><td class="num">' + nfmt(d.rows) + '</td><td class="num lk-d">' + esc(dash(d.lastUpdate)) + '</td>';
      ys.forEach(function (y) {
        var c = cov(d, y);
        h += '<td class="num lk-c ' + band(c.pct) + '" title="' + esc(cellTitle(d, y, c)) + '">' + pctText(c.pct) + '</td>';
      });
      h += '<td class="num">' + (gaps === null ? '—' : nfmt(gaps)) + '</td></tr>';
    });
    return h + '</tbody></table>';
  }

  /** phone: one card per dataset, year chips wrap (no sideways scroll, no inner scroll) */
  function cardsHtml(body) {
    var ys = years(body), ds = datasets(body);
    if (!ds.length) return '';
    return ds.map(function (d) {
      var chips = ys.map(function (y) {
        var c = cov(d, y);
        return '<span class="lk-chip ' + band(c.pct) + '" title="' + esc(cellTitle(d, y, c)) + '"><span class="muted">' + esc(y) + '</span> <b class="num">' + pctText(c.pct) + '</b></span>';
      }).join('');
      var gaps = Array.isArray(d.gaps) ? d.gaps.length : null;
      return '<article class="lk-card" data-ds="' + esc(d.id) + '"><div class="lk-ch"><b>' + esc(dash(d.label)) + '</b> <span class="muted">' + esc(dash(d.id)) + ' · ' + esc(dash(d.layer)) + '</span></div>'
        + '<div class="lk-kv"><span>Rows <b class="num">' + nfmt(d.rows) + '</b></span><span>Last update <b class="num">' + esc(dash(d.lastUpdate)) + '</b></span>'
        + '<span>Gaps <b class="num">' + (gaps === null ? '—' : nfmt(gaps)) + '</b></span>' + (through(d) ? '<span class="muted">' + esc(through(d)) + '</span>' : '') + '</div>'
        + '<div class="lk-chips">' + chips + '</div></article>';
    }).join('');
  }

  /** gaps list, oldest first as sent; filter = dataset id or '' for all */
  function gapRows(body, filter) {
    var out = [];
    datasets(body).forEach(function (d) {
      if (filter && d.id !== filter) return;
      (Array.isArray(d.gaps) ? d.gaps : []).forEach(function (g) { out.push({ id: d.id, label: d.label, from: g.from, to: g.to, why: g.why }); });
    });
    return out;
  }
  function gapsHtml(body, filter) {
    var rows = gapRows(body, filter);
    if (!rows.length) return '<div class="note">No gap listed' + (filter ? ' for ' + esc(filter) : '') + '.</div>';
    return '<ol class="lk-gaps">' + rows.map(function (g) {
      var span = g.from === g.to || !g.to ? esc(dash(g.from)) : esc(dash(g.from)) + ' → ' + esc(g.to);
      return '<li data-ds="' + esc(g.id) + '"><span class="num lk-gd">' + span + '</span> <span class="lk-gid">' + esc(dash(g.id)) + '</span> <span class="muted">' + esc(dash(g.why)) + '</span></li>';
    }).join('') + '</ol>';
  }
  function filterOptions(body) {
    return '<option value="">All datasets</option>' + datasets(body).filter(function (d) { return Array.isArray(d.gaps) && d.gaps.length; })
      .map(function (d) { return '<option value="' + esc(d.id) + '">' + esc(d.id) + ' (' + nfmt(d.gaps.length) + ')</option>'; }).join('');
  }
  function legendHtml() {
    return ['b4', 'b3', 'b2', 'b1', 'b0', 'na'].map(function (k) { return '<span class="lk-chip ' + k + '">' + esc(BAND_WORDS[k]) + '</span>'; }).join(' ');
  }

  return {
    API: API, FIXTURE: FIXTURE, esc: esc, pctText: pctText, band: band, useFixture: useFixture, badges: badges,
    gridHtml: gridHtml, cardsHtml: cardsHtml, gapRows: gapRows, gapsHtml: gapsHtml, filterOptions: filterOptions, legendHtml: legendHtml
  };
}));
