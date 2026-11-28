/* ami-export-panel.js — "AmiBroker SE INTRA DATA" panel.
 *
 * READ-ONLY. Shows what AmiBroker's OWN AFL writes into Documents\ami_export,
 * served by this server's two read-only routes:
 *   /api/ami-export-panel/summary   → signals.json digest (LIVE_DASHBOARD) + folder freshness
 *   /api/ami-export-panel/candle    → a per-stock 5-min OHLC file + EMA 9/21/50/200
 *
 * The data is AmiBroker's export, shown AS-OF its file date; the banner carries
 * the staleness flag so a 30-day-old file is never read as "live". No orders,
 * no writes, no Dhan calls, no secrets.
 */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var LW = window.LightweightCharts;

  var COL = { close: '#ffc24b', ema9: '#2ed573', ema21: '#5b9cff', ema50: '#e879f9', ema200: '#8a97b5' };
  var STLBL = { 0: 'st0', 1: 'st1', 2: 'st2' };

  var state = { sig: null, sigRows: [], tfOpts: [], sym: 'RELIANCE', limit: 400 };
  var chart = null, closeSeries = null, emaSeries = {};

  window.aepTrace = window.aepTrace || [];

  function jget(url) {
    return fetch(url, { cache: 'no-store' }).then(function (r) {
      if (!r.ok) return r.json().then(function (b) { throw new Error('HTTP ' + r.status + ' ' + (b.error || url)); });
      return r.json();
    });
  }

  /* ---- chart ----------------------------------------------------------- */
  function buildChart() {
    if (chart || !LW) return;
    var el = $('aepChart');
    if (!el) return;
    chart = LW.createChart(el, {
      height: '100%', width: '100%',
      layout: { background: { type: 'solid', color: '#0d1420' }, textColor: '#e6edf6' },
      grid: { vertLines: { color: '#111a28' }, horzLines: { color: '#111a28' } },
      rightPriceScale: { visible: true, borderColor: '#111a28' },
      timeScale: { timeVisible: true, time: 'dd MMM HH:mm', tickMarkWidth: 60 },
      crosshair: { mode: 1 }
    });
    closeSeries = chart.addLineSeries({ color: COL.close, lineWidth: 2, lastValueVisible: true, priceLineVisible: false, title: 'close' });
    [9, 21, 50, 200].forEach(function (p) {
      emaSeries[p] = chart.addLineSeries({ color: COL['ema' + p], lineWidth: p === 200 ? 1 : 1, lineStyle: p === 200 ? 2 : 0, lastValueVisible: false, priceLineVisible: false, title: 'EMA ' + p });
    });
    if (window.ResizeObserver) new ResizeObserver(function () { chart.resize(el.clientWidth, el.clientHeight); }).observe(el);
  }
  function sec(ms) { return Math.floor(ms / 1000); }

  function paintChart(d) {
    buildChart();
    var pts = d.bars.map(function (b) { return { time: sec(b.t), value: b.c }; });
    closeSeries.setData(pts);
    [9, 21, 50, 200].forEach(function (p) {
      var arr = d.em[p];
      emaSeries[p].setData(arr.map(function (v, i) { return { time: sec(d.bars[i].t), value: v }; }).filter(function (x) { return x.value != null; }));
    });
    try { chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, d.bars.length - 120), to: d.bars.length + 2 }); } catch (e) {}
  }

  /* ---- candle load ----------------------------------------------------- */
  function loadCandle() {
    var sym = state.sym, limit = state.limit;
    jget('/api/ami-export-panel/candle?sym=' + encodeURIComponent(sym) + '&limit=' + limit + '&ema=9,21,50,200')
      .then(function (d) {
        paintChart(d);
        var closes = d.bars.map(function (b) { return b.c; });
        var lastCloses = closes[closes.length - 1];
        $('aepChartMeta').textContent = sym + ' · ' + (d.meta ? d.meta.rows : d.bars.length) + ' bars on file · showing last ' + d.bars.length;
        $('aepMeta').textContent = d.meta ? ('span ' + d.meta.first + ' → ' + d.meta.last + ' · file ' + d.ageDays + 'd old') : '';
        $('aepMeta').style.color = d.ageDays > 1 ? 'var(--amber)' : 'var(--green)';
        tracePush({
          at: new Date().toISOString(), sym: sym, bars: d.bars.length,
          span: d.meta ? (d.meta.first + ' → ' + d.meta.last) : '—',
          close: lastCloses, ema9: d.em[9] ? lastVal(d.em[9]) : null, ema200: d.em[200] ? lastVal(d.em[200]) : null,
          ageDays: d.ageDays, stale: d.ageDays > 1
        });
      })
      .catch(function (e) {
        $('aepState').innerHTML = '<span class="dot err"></span>✗ ' + sym + ': ' + e.message;
        tracePush({ at: new Date().toISOString(), sym: sym, error: e.message });
      });
  }
  function lastVal(arr) { for (var i = arr.length - 1; i >= 0; i--) if (arr[i] != null) return arr[i]; return null; }

  /* ---- summary / signals ---------------------------------------------- */
  function loadSummary() {
    jget('/api/ami-export-panel/summary').then(function (j) {
      $('aepDir').textContent = j.dir;
      state.sig = j.signals;
      renderStaleness(j);
      renderKpis(j.signals);
      // symbols: the 12 most-recently-exported files feed the datalist
      $('aepSymList').innerHTML = (j.recentCsv || []).map(function (x) {
        return '<option value="' + x.sym + '"></option>';
      }).join('');
      // signal list
      loadSignals();
      // track the LIVE_DASHBOARD's active chart symbol on the 5-min chart (a symbol name, e.g. RELIANCE)
      if (j.signals && j.signals.chart) { state.sym = j.signals.chart.toUpperCase(); $('aepSym').value = state.sym; }
      loadCandle();
    }).catch(function (e) {
      $('aepState').innerHTML = '<span class="dot err"></span>✗ summary: ' + e.message;
    });
  }

  function loadSignals() {
    jget('/api/ami-export-panel/signals').then(function (j) {
      state.sigRows = j.rows || [];
      if (!state.sig) { // first paint: pull the digest too
        jget('/api/ami-export-panel/summary').then(function (sum) {
          state.sig = sum.signals;
          $('aepSigMeta').textContent = state.sigRows.length + ' signal rows · LIVE_DASHBOARD ' + (j.build || '—');
        });
      } else {
        $('aepSigMeta').textContent = state.sigRows.length + ' signal rows · LIVE_DASHBOARD ' + (j.build || '—');
      }
      // TF + status filter options
      var tfs = {}, sts = {};
      state.sigRows.forEach(function (r) { tfs[r.tf] = 1; sts[r.st] = 1; });
      state.tfOpts = Object.keys(tfs);
      $('aepFTf').innerHTML = '<option value="">all TF</option>' + state.tfOpts.map(function (t) { return '<option value="' + t + '">' + t + '</option>'; }).join('');
      $('aepFSt').innerHTML = '<option value="">all status</option>' + Object.keys(sts).map(function (s) { return '<option value="' + s + '">status ' + s + '</option>'; }).join('');
      renderSignals();
    }).catch(function (e) {
      $('aepSigMeta').textContent = '✗ ' + e.message;
    });
  }

  function renderSignals() {
    var rows = state.sigRows;
    var fd = $('aepFDir').value, ft = $('aepFTf').value, fs = $('aepFSt').value, fq = $('aepFq').value.toUpperCase();
    var n = 0;
    var html = rows.filter(function (r) {
      if (fd !== '' && String(r.d) !== fd) return false;
      if (ft !== '' && String(r.tf) !== ft) return false;
      if (fs !== '' && String(r.st) !== fs) return false;
      if (fq && String(r.s).toUpperCase().indexOf(fq) < 0) return false;
      n++;
      return true;
    }).slice(0, 400).map(function (r) {
      var dir = r.d === 1 ? '<span class="sig-up">▲ +1</span>' : (r.d === -1 ? '<span class="sig-dn">▼ −1</span>' : '<span class="st0">0</span>');
      var st = '<span class="' + (STLBL[r.st] || 'st0') + '">' + r.st + '</span>';
      var chg = (r.c != null && r.c !== 0) ? ('<span class="' + (r.c > 0 ? 'up' : 'dn') + '">' + (r.c > 0 ? '+' : '') + r.c + '%</span>') : '<span class="st0">—</span>';
      return '<tr>' +
        '<td class="lbl"><b>' + esc(r.s) + '</b></td>' +
        '<td>' + esc(r.tf) + '</td>' +
        '<td>' + dir + '</td>' +
        '<td>' + (r.e != null ? r.e : '—') + '</td>' +
        '<td>' + (r.sl != null ? r.sl : '—') + '</td>' +
        '<td>' + (r.tg != null ? r.tg : '—') + '</td>' +
        '<td>' + (r.l != null ? r.l : '—') + '</td>' +
        '<td>' + chg + '</td>' +
        '<td>' + (r.b != null ? r.b : '—') + '</td>' +
        '<td>' + st + '</td>' +
        '</tr>';
    }).join('');
    $('aepSigBody').innerHTML = html || '<tr><td class="lbl st0" colspan="10">no signal rows — LIVE_DASHBOARD export not found</td></tr>';
    $('aepSigMeta').textContent = n + ' of ' + rows.length + ' rows' + (state.sig ? ' · ' + state.sig.rowCount + ' on file' : '');
  }

  /* ---- staleness ------------------------------------------------------- */
  function renderStaleness(j) {
    var b = $('aepBadge'), s = $('aepState');
    if (!j.signals || !j.signals.found) {
      b.textContent = 'NO EXPORT'; b.className = 'aep-badge off';
      s.innerHTML = '<span class="dot err"></span> signals.json not found in ' + j.dir;
      return;
    }
    var sig = j.signals;
    var stale = sig.stale;
    b.textContent = stale ? 'EXPORT · STALE' : 'EXPORT · FRESH';
    b.className = 'aep-badge ' + (stale ? 'stale' : '');
    s.innerHTML = (stale ? '<span class="dot warn"></span>' : '<span class="dot ok"></span>') +
      ' LIVE_DASHBOARD ' + esc(sig.build) + ' · updated ' + esc(sig.updated) +
      ' · <b>' + sig.ageDays + ' days old</b> · ' + j.csvCount + ' CSVs on file';
  }

  function renderKpis(sig) {
    if (!sig) { $('aepKpis').innerHTML = ''; $('aepDirStats').innerHTML = ''; return; }
    var kpis = [
      { k: 'SYMBOLS', v: sig.listLen },
      { k: 'ROWS', v: sig.rowCount },
      { k: 'CHART', v: '<span title="active chart symbol">' + (sig.chart || '—') + '</span>' },
      { k: 'BUILD', v: sig.build || '—' }
    ];
    $('aepKpis').innerHTML = kpis.map(function (x) {
      return '<div class="aep-kpi"><div class="k">' + x.k + '</div><div class="v">' +
        (typeof x.v === 'number' ? x.v.toLocaleString('en-IN') : x.v) + '</div></div>';
    }).join('');
    var dc = sig.dirCounts || {};
    $('aepDirStats').innerHTML =
      '<div class="d up"><div class="n">' + (dc.up || 0) + '</div><div class="l">UP (+1)</div></div>' +
      '<div class="d dn"><div class="n">' + (dc.down || 0) + '</div><div class="l">DOWN (−1)</div></div>';
  }

  /* ---- trace ----------------------------------------------------------- */
  function tracePush(rec) {
    window.aepTrace.push(rec);
    if (window.aepTrace.length > 200) window.aepTrace.splice(0, window.aepTrace.length - 200);
    renderTraceTable();
  }
  function renderTraceTable() {
    var tbody = document.querySelector('#aepTracePanel table.aep-trace tbody');
    if (!tbody) return;
    var rows = window.aepTrace.slice(-8).reverse();
    function f(v) { return v == null ? '<span style="color:var(--muted)">—</span>' : Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 }); }
    tbody.innerHTML = rows.map(function (r) {
      if (r.error) return '<tr><td class="muted">' + (r.at ? r.at.slice(11, 19) : '—') + '</td><td>' + esc(r.sym) +
        '</td><td colspan="6" style="color:var(--red)">' + esc(r.error) + '</td></tr>';
      var stale = (r.ageDays != null && r.stale) ? '<span style="color:var(--amber)">' + r.ageDays + 'd old</span>' : (r.stale === false ? '<span style="color:var(--green)">fresh</span>' : '<span style="color:var(--muted)">—</span>');
      return '<tr>' +
        '<td class="muted">' + (r.at ? r.at.slice(11, 19) : '—') + '</td>' +
        '<td><b>' + esc(r.sym) + '</b></td>' +
        '<td>' + (r.bars != null ? r.bars : '—') + '</td>' +
        '<td class="muted">' + esc(r.span) + '</td>' +
        '<td>' + f(r.close) + '</td><td>' + f(r.ema9) + '</td><td>' + f(r.ema200) + '</td>' +
        '<td>' + stale + '</td>' +
        '</tr>';
    }).join('');
  }

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  /* ---- wiring ---------------------------------------------------------- */
  function start() { loadSummary(); }
  $('aepLoad').addEventListener('click', loadCandle);
  $('aepSym').addEventListener('keydown', function (e) { if (e.key === 'Enter') { state.sym = e.target.value.toUpperCase().trim() || state.sym; loadCandle(); } });
  $('aepLimit').addEventListener('change', function (e) { state.limit = Number(e.target.value || 400); loadCandle(); });
  ['aepFDir', 'aepFTf', 'aepFSt'].forEach(function (id) { $(id).addEventListener('change', renderSignals); });
  $('aepFq').addEventListener('input', renderSignals);

  start();
})();
