/* index-diagram.js — NIFTY + SENSEX "diagram" panel.
 *
 * READ-ONLY. Two Dhan-backed endpoints the server already exposes:
 *   /api/chart/candles?symbol=NIFTY|SENSEX  → OHLC intraday bars (both line up
 *                                            bar-for-bar because same tf/range)
 *   /api/indices                             → live last price + day changePct
 * One chart, two lines. "pct" mode normalizes both to % from the range's first
 * open (comparative move); "levels" mode plots raw values (NIFTY right scale,
 * SENSEX left scale). No orders, no writes, no secrets.
 */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var LW = window.LightweightCharts;

  var NIFTY_COL = '#ffc24b';   // amber
  var SENSEX_COL = '#5b9cff'; // blue

  var state = {
    tf: 15,
    days: 20,
    mode: 'pct',   // 'pct' | 'levels'
    refreshMs: 30000,
    timer: null,
    lastNifty: null,
    lastSensex: null
  };

  var chart = null;
  var niftySeries = null;
  var sensexSeries = null;

  window.idgTrace = window.idgTrace || [];

  /* ---- chart ----------------------------------------------------------- */
  function buildChart() {
    if (chart || !LW) return;
    var el = $('idgChart');
    if (!el) return;
    chart = LW.createChart(el, {
      height: '100%', width: '100%',
      layout: { background: { type: 'solid', color: '#0d1420' }, textColor: '#e6edf6' },
      grid: { vertLines: { color: '#111a28' }, horzLines: { color: '#111a28' } },
      leftPriceScale: { visible: true, borderColor: '#111a28' },
      rightPriceScale: { visible: true, borderColor: '#111a28' },
      timeScale: { timeVisible: true, time: 'HH:mm:ss', tickMarkWidth: 60 },
      crosshair: { mode: 1 }
    });
    niftySeries = chart.addLineSeries({
      color: NIFTY_COL, lineWidth: 2, priceScaleId: 'right',
      title: 'NIFTY', lastValueVisible: true, priceLineVisible: false
    });
    sensexSeries = chart.addLineSeries({
      color: SENSEX_COL, lineWidth: 2, priceScaleId: 'left',
      title: 'SENSEX', lastValueVisible: true, priceLineVisible: false
    });
    chart.priceScale('right').applyOptions({ scaleMargins: { top: 0.1, bottom: 0.1 } });
    chart.priceScale('left').applyOptions({ scaleMargins: { top: 0.1, bottom: 0.1 } });
    if (window.ResizeObserver) new ResizeObserver(function () {
      chart.resize(el.clientWidth, el.clientHeight);
    }).observe(el);
  }
  function sec(ms) { return Math.floor(ms / 1000); }

  /* ---- fetch ----------------------------------------------------------- */
  function jget(url) {
    return fetch(url, { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + url);
      return r.json();
    });
  }

  /* ---- data → chart points -------------------------------------------- */
  // candles: [tsMs, o, h, l, c]. Returns [{time, value}] per the mode.
  function toPoints(candles, mode, openRef) {
    var base = openRef; // null → use the first open in `candles`
    if (base == null && candles.length) base = candles[0][1];
    return candles.map(function (c) {
      var v = (mode === 'pct') ? ((base ? (c[4] - base) / base * 100 : 0)) : c[4];
      return { time: sec(c[0]), value: v };
    });
  }
  // Split a candle array into IST calendar days → [{day, open, high, low, close, pct}]
  function dayStats(candles) {
    var byDay = {};
    candles.forEach(function (c) {
      var d = new Date(c[0] + 5.5 * 3600e3).toISOString().slice(0, 10);
      if (!byDay[d]) byDay[d] = { open: c[1], high: c[2], low: c[3], close: c[4] };
      else {
        byDay[d].high = Math.max(byDay[d].high, c[2]);
        byDay[d].low = Math.min(byDay[d].low, c[3]);
        byDay[d].close = c[4];
      }
    });
    return Object.keys(byDay).sort().map(function (d) {
      var s = byDay[d];
      return { day: d, open: s.open, high: s.high, low: s.low, close: s.close,
               pct: s.open ? (s.close - s.open) / s.open * 100 : null };
    });
  }

  /* ---- poll both indices together ------------------------------------- */
  function poll() {
    var tf = state.tf, days = state.days;
    // Same tf+days for both → identical bar timestamps (verified).
    var reqKey = state.tf + ':' + state.days;
    Promise.all([
      jget('/api/chart/candles?symbol=NIFTY&tf=' + tf + '&days=' + days),
      jget('/api/chart/candles?symbol=SENSEX&tf=' + tf + '&days=' + days)
    ]).then(function (res) {
      if (reqKey !== state.tf + ':' + state.days) {
        // user switched tf/range mid-flight → this is stale, log it, drop it
        tracePush({ at: new Date().toISOString(), tf: tf, range: days + 'd',
          stale: true, note: 'superseded (view now ' + state.tf + 'm/' + state.days + 'd) — not plotted' });
        return;
      }
      var nCandles = (res[0] && res[0].candles) || [];
      var sCandles = (res[1] && res[1].candles) || [];
      if (!nCandles.length || !sCandles.length) return;
      state.lastNifty = nCandles;
      state.lastSensex = sCandles;
      buildChart();
      // In "pct" mode both normalize to the same base (NIFTY's first open) so the
      // two lines are directly comparable; in "levels" each shows raw value.
      var openRef = nCandles[0][1];
      niftySeries.setData(toPoints(nCandles, state.mode, openRef));
      sensexSeries.setData(toPoints(sCandles, state.mode, openRef));
      try {
        chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, nCandles.length - 120), to: nCandles.length + 2 });
      } catch (e) {}
      renderHeader();
      renderStats();
      tracePush(makeTraceRow(tf, days, nCandles, sCandles));
      refreshLiveQuotes();
    }).catch(function (e) {
      $('idgState').innerHTML = '<span class="dot err"></span>✗ ' + e.message;
    });
  }

  // Live last-price + day change for the two indices (cheap endpoint).
  function refreshLiveQuotes() {
    jget('/api/indices').then(function (j) {
      var by = {};
      (j.indices || []).forEach(function (r) { by[r.inst] = r; });
      paintQuote('NIFTY', by.NIFTY, 'idgNiftySpot', 'idgNiftyChg', NIFTY_COL);
      paintQuote('SENSEX', by.SENSEX, 'idgSensexSpot', 'idgSensexChg', SENSEX_COL);
      $('idgMkt').textContent = by.NIFTY && by.NIFTY.freshness === 'fresh' ? 'FEED FRESH' : '';
    }).catch(function () { /* quotes are a bonus; the chart still works */ });
  }
  function paintQuote(inst, r, spotId, chgId, col) {
    var spot = $(spotId), chg = $(chgId);
    if (!r) { if (spot) spot.textContent = '—'; if (chg) { chg.textContent = ''; } return; }
    if (spot) spot.textContent = Number(r.price).toLocaleString('en-IN', { maximumFractionDigits: 2 });
    if (chg) {
      var c = r.changePct;
      chg.textContent = (c == null ? '' : (c > 0 ? '+' : '') + Number(c).toFixed(2) + '%');
      chg.className = 'qchg ' + (c == null ? 'mu' : c > 0 ? 'up' : c < 0 ? 'dn' : 'mu');
      chg.style.color = col;
    }
  }

  /* ---- header / chart meta -------------------------------------------- */
  function renderHeader() {
    var n = state.lastNifty, s = state.lastSensex;
    if (!n || !s) return;
    $('idgChartMeta').textContent =
      state.tf + 'm · ' + state.days + 'd range · ' + n.length + ' bars · ' +
      (state.mode === 'pct' ? '% from range open (both share base ' + Math.round(n[0][1]) + ')'
                            : 'raw levels (NIFTY right / SENSEX left scale)');
    $('idgModeNote').textContent = state.mode === 'pct'
      ? 'lines start at 0% — a higher line moved more since the range open'
      : 'dual price scales: NIFTY on the right, SENSEX on the left';
  }

  /* ---- session stats table (per-day OHLC + Δ%, computed, not faked) ---- */
  function renderStats() {
    var nD = dayStats(state.lastNifty);
    var sD = dayStats(state.lastSensex);
    // union of days, aligned by date string
    var allDays = [];
    nD.forEach(function (d) { if (allDays.indexOf(d.day) < 0) allDays.push(d.day); });
    sD.forEach(function (d) { if (allDays.indexOf(d.day) < 0) allDays.push(d.day); });
    allDays.sort();
    var nBy = {}, sBy = {};
    nD.forEach(function (d) { nBy[d.day] = d; });
    sD.forEach(function (d) { sBy[d.day] = d; });

    var body = $('idgStatsBody');
    if (!body) return;
    body.innerHTML = allDays.map(function (d) {
      var n = nBy[d], s = sBy[d];
      return '<tr>' +
        '<td class="lbl">' + d + '</td>' +
        statCell(n, 'open') + statCell(n, 'high') + statCell(n, 'low') + statCell(n, 'close', 'pct') +
        statCell(s, 'open') + statCell(s, 'high') + statCell(s, 'low') + statCell(s, 'close', 'pct') +
        '</tr>';
    }).join('');
  }
  function statCell(d, field, withPct) {
    if (!d) return '<td class="mu">—</td>';
    var v = d[field];
    var txt = v == null ? '—' : Number(v).toLocaleString('en-IN', { maximumFractionDigits: 1 });
    if (withPct && d.pct != null) {
      var up = d.pct > 0, dn = d.pct < 0;
      return '<td class="' + (up ? 'up' : dn ? 'dn' : 'mu') + '">' + txt +
        ' <small>(' + (up ? '+' : '') + d.pct.toFixed(2) + '%)</small></td>';
    }
    return '<td>' + txt + '</td>';
  }

  /* ---- trace ----------------------------------------------------------- */
  function makeTraceRow(tf, days, nCandles, sCandles) {
    // day-Δ% = last close vs that day's open (today, the most recent day in range)
    var nLast = nCandles[nCandles.length - 1];
    var sLast = sCandles[sCandles.length - 1];
    function lastDayPct(candles) {
      var day = new Date(candles[candles.length - 1][0] + 5.5 * 3600e3).toISOString().slice(0, 10);
      var dayC = candles.filter(function (c) {
        return new Date(c[0] + 5.5 * 3600e3).toISOString().slice(0, 10) === day;
      });
      if (!dayC.length) return null;
      var o = dayC[0][1], cl = dayC[dayC.length - 1][4];
      return o ? (cl - o) / o * 100 : null;
    }
    return {
      at: new Date().toISOString(), tf: tf, range: days + 'd', stale: false,
      niftyLast: nLast ? nLast[4] : null,
      niftyDayPct: lastDayPct(nCandles),
      sensexLast: sLast ? sLast[4] : null,
      sensexDayPct: lastDayPct(sCandles),
      bars: nCandles.length
    };
  }
  function tracePush(rec) {
    window.idgTrace.push(rec);
    if (window.idgTrace.length > 200) window.idgTrace.splice(0, window.idgTrace.length - 200);
    renderTraceTable();
  }
  function renderTraceTable() {
    var tbody = document.querySelector('#idgTracePanel table.idg-trace tbody');
    if (!tbody) return;
    var rows = window.idgTrace.slice(-8).reverse();
    tbody.innerHTML = rows.map(function (r) {
      function fmt(v) { return v == null ? '<span style="color:var(--muted)">—</span>' : Number(v).toLocaleString('en-IN', { maximumFractionDigits: 1 }); }
      function pct(v) {
        if (v == null) return '<span style="color:var(--muted)">—</span>';
        var cls = v > 0 ? 'up' : v < 0 ? 'dn' : 'mu';
        return '<span class="' + cls + '">' + (v > 0 ? '+' : '') + v.toFixed(2) + '%</span>';
      }
      var flag = r.stale ? ' <span style="color:var(--amber)">superseded</span>' : '';
      return '<tr>' +
        '<td class="muted">' + (r.at ? r.at.slice(11, 19) : '—') + '</td>' +
        '<td>' + (r.tf || '?') + 'm' + flag + '</td>' +
        '<td>' + (r.range || '—') + '</td>' +
        '<td>' + fmt(r.niftyLast) + '</td><td>' + pct(r.niftyDayPct) + '</td>' +
        '<td>' + fmt(r.sensexLast) + '</td><td>' + pct(r.sensexDayPct) + '</td>' +
        '<td>' + (r.bars != null ? r.bars : '—') + '</td>' +
        '</tr>';
    }).join('');
  }

  /* ---- loop + wiring --------------------------------------------------- */
  function start() {
    buildChart();
    poll();
    refreshLiveQuotes();
    if (state.timer) clearInterval(state.timer);
    state.timer = setInterval(function () { poll(); refreshLiveQuotes(); }, state.refreshMs);
  }
  $('idgTf').addEventListener('change', function (e) { state.tf = Number(e.target.value || 15); start(); });
  $('idgDays').addEventListener('change', function (e) { state.days = Number(e.target.value || 20); start(); });
  $('idgMode').addEventListener('change', function (e) {
    state.mode = e.target.value || 'pct';
    if (state.lastNifty && state.lastSensex) { // re-plot with new mode, no refetch
      var openRef = state.lastNifty[0][1];
      niftySeries.setData(toPoints(state.lastNifty, state.mode, openRef));
      sensexSeries.setData(toPoints(state.lastSensex, state.mode, openRef));
      renderHeader();
    }
  });

  start();
})();
