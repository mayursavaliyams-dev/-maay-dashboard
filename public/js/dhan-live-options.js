/* dhan-live-options.js — live NIFTY/BANKNIFTY options visualizer.
 *
 * READ-ONLY. Reads the Dhan-backed public endpoints THIS server already exposes:
 *   /api/index-chain/latest?inst=NIFTY  → live option chain (LTP/OI/changeOI/IV) + spot
 *   /api/{inst}                          → live underlying price + market open/close
 *   /api/options/pcr                     → PCR summary
 *   /api/chart/candles?symbol=NIFTY      → intraday OHLC + EMA 9/21/50 (Dhan charts)
 * No orders, no writes, no secrets. Charts via global /js/lightweight-charts.js.
 */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var LW = window.LightweightCharts;

  var state = {
    inst: 'NIFTY',
    tf: 15,
    view: 'candles',      // 'candles' | 'overlay'
    ovlDays: 5,           // N-day intraday overlay width (4/5/10)
    refreshMs: 15000,
    timer: null,
    candleTimer: null,
    lastOk: false
  };

  /* ---- lightweight-charts (global UMD) ---------------------------------- */
  var chart = null;
  var candleSeries = null;
  var emaSeries = {};
  var overlaySeries = [];   // N-day intraday overlay lines (cleared before re-draw)
  var EMA_PERIODS = [9, 21, 50, 200, 500];
  var EMA_COLORS = { 9: '#ffc24b', 21: '#5b9cff', 50: '#9fb0c8', 200: '#c792ea', 500: '#89ddff' };
  // Today's 15m intraday bars for the underlying — drawn BEHIND the OI ladder
  // (the reference screenshot's layout). Fetched with days=1, so ~25 bars.
  var ladderIntraday = [];
  function buildChart() {
    if (chart || !LW) return;
    var el = $('dlpChart');
    if (!el) return;
    chart = LW.createChart(el, {
      height: '100%', width: '100%',
      layout: { background: { type: 'solid', color: '#0d1420' }, textColor: '#e6edf6' },
      grid: { vertLines: { color: '#111a28' }, horzLines: { color: '#111a28' } },
      rightPriceScale: { visible: true },
      timeScale: { timeVisible: true, time: 'HH:mm:ss', tickMarkWidth: 60 },
      crosshair: { mode: 1 }
    });
    candleSeries = chart.addCandlestickSeries({
      upColor: '#26d0a0', downColor: '#ff5470',
      borderUpColor: '#26d0a0', borderDownColor: '#ff5470',
      wickUpColor: '#26d0a0', wickDownColor: '#ff5470'
    });
    EMA_PERIODS.forEach(function (p) {
      emaSeries[p] = chart.addLineSeries({
        color: EMA_COLORS[p],
        lineWidth: p >= 200 ? 1.5 : 2,
        lineStyle: p >= 200 ? 2 : 0, // dotted for the slow EMAs
        title: 'EMA' + p, priceLineVisible: false, lastValueVisible: true
      });
    });
    chart.priceScale('right').applyOptions({ scaleMargins: { top: 0.08, bottom: 0.08 } });
    if (window.ResizeObserver) new ResizeObserver(function () {
      chart.resize(el.clientWidth, el.clientHeight);
    }).observe(el);
  }
  function sec(ms) { return Math.floor(ms / 1000); }

  /* ---- EMA helpers ------------------------------------------------------- */
  // API delivers EMA series as [tsMs, value|null] pairs aligned to `candles`.
  // Older responses may carry plain numbers; accept both.
  function emaPoints(arr, candles) {
    var pts = [];
    if (!Array.isArray(arr) || !candles.length) return pts;
    var n = Math.min(arr.length, candles.length);
    for (var i = 0; i < n; i++) {
      var raw = arr[i];
      var ts = Array.isArray(raw) ? raw[0] : candles[i][0];
      var v = Array.isArray(raw) ? raw[1] : raw;
      if (v != null && isFinite(v)) pts.push({ time: sec(ts), value: v });
    }
    return pts;
  }
  // Classic EMA, seeded with the SMA of the first `period` closes.
  function calcEma(closes, period) {
    if (closes.length < period) return null;
    var k = 2 / (period + 1);
    var sum = 0;
    for (var i = 0; i < period; i++) sum += closes[i];
    var e = sum / period;
    var out = new Array(closes.length);
    for (var j = 0; j < period; j++) out[j] = null;
    out[period - 1] = e;
    for (var m = period; m < closes.length; m++) {
      e = closes[m] * k + e * (1 - k);
      out[m] = e;
    }
    return out;
  }
  // Trace log: every candles poll appends one record (capped), exposed on
  // window.dlpTrace so it can be inspected or exported from the console.
  window.dlpTrace = window.dlpTrace || [];
  function tracePush(rec) {
    window.dlpTrace.push(rec);
    if (window.dlpTrace.length > 200) window.dlpTrace.splice(0, window.dlpTrace.length - 200);
    renderTraceLog();
  }

  /* ---- fetch helper (same-origin, no CORS) ----------------------------- */
  function jget(url) {
    return fetch(url, { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + url);
      return r.json();
    });
  }

  /* Map Dhan chain rows { strike, ce, pe } → internal { strike, call, put }. */
  function mapChain(rows) {
    return rows.map(function (r) {
      return {
        strike: r.strike,
        call: { ltp: r.ce && r.ce.ltp, oi: r.ce && r.ce.oi, oiChg: r.ce && r.ce.changeOI, iv: r.ce && r.ce.iv, volume: r.ce && r.ce.volume },
        put:  { ltp: r.pe && r.pe.ltp, oi: r.pe && r.pe.oi, oiChg: r.pe && r.pe.changeOI, iv: r.pe && r.pe.iv, volume: r.pe && r.pe.volume }
      };
    });
  }
  function compact(n) {
    if (n == null) return '—';
    if (n < 1000) return String(n);
    if (n < 100000) return (n / 1000).toFixed(1) + 'K';
    if (n < 10000000) return (n / 100000).toFixed(1) + 'L';
    return (n / 10000000).toFixed(2) + 'Cr';
  }

  /* ---- intraday candles + EMAs (9/21/50 from API, 200/500 client-side) --- */
  function pollCandles() {
    // Always ask the server for its max window (20 calendar days ≈ 14 trading days,
    // the server cap) so every timeframe gets as many bars as it can:
    //   1m→~5250, 5m→~1050, 15m→~350, 30m→~182, 60m→~98.
    // That determines which EMAs have enough bars:
    //   EMA500 needs ≥500 → 1m/5m only · EMA200 needs ≥200 → 1m/5m/15m.
    // Fewer than that shows "n/a" rather than a number computed from too few bars.
    var days = 20;
    // Capture the view this request belongs to (instrument + tf). A superseded
    // request (user switched tf/inst while it was in flight on Dhan's shared
    // rate-limit lane) must not repaint the chart or write a trace row: it would
    // label stale bars with the current tf — exactly the trace-accuracy bug.
    var reqTf = state.tf;
    var reqInst = state.inst;
    var reqKey = reqInst + ':' + reqTf;
    jget('/api/chart/candles?symbol=' + reqInst + '&tf=' + reqTf + '&days=' + days)
      .then(function (data) {
        if (reqKey !== state.inst + ':' + state.tf) {
          tracePush({ at: new Date().toISOString(), inst: reqInst, tf: reqTf, days: days,
            bars: (data && data.candles || []).length, stale: true,
            ema: {}, emaSource: {}, apiEma: {},   // same shape as a success row so
            note: 'superseded request (view already ' + state.inst + ' ' + state.tf + 'm) — not plotted' });
          return;
        }
        var candles = (data && data.candles) || [];
        if (!candles.length) return;
        buildChart();
        candleSeries.setData(candles.map(function (c) {
          return { time: sec(c[0]), open: c[1], high: c[2], low: c[3], close: c[4] };
        }));

        var closes = candles.map(function (c) { return c[4]; });
        var last = candles[candles.length - 1];
        // The trace row belongs to THIS request (reqInst/reqTf / data.tf), not to
        // the view the user may have switched to while it was in flight. Recording
        // live state here is exactly what made the 5m row read "1m/5250b" before.
        var rowTf = data && data.tf != null ? Number(data.tf) : reqTf;
        var rowInst = data && data.symbol ? String(data.symbol).toUpperCase() : reqInst;
        var trace = {
          at: new Date().toISOString(), inst: rowInst, tf: rowTf, days: days,
          bars: candles.length, lastClose: last[4],
          ema: {}, emaSource: {}, apiEma: {}
        };
        var usable = candles.length >= 500 ? [9, 21, 50, 200, 500]
                   : candles.length >= 200 ? [9, 21, 50, 200]
                   : [9, 21, 50];

        EMA_PERIODS.forEach(function (p) {
          if (usable.indexOf(p) === -1) { emaSeries[p].setData([]); trace.ema[p] = null; return; }
          var pts;
          if (p <= 50) {
            // API-provided EMA (9/21/50 arrive as [ts, value] pairs).
            pts = emaPoints(data['ema' + p], candles);
            trace.emaSource[p] = 'api';
          } else {
            // 200/500: computed here from the closes. EMA200 is cross-checked
            // against the API's ema200up below so a divergence would be visible.
            var vals = calcEma(closes, p);
            if (!vals) { emaSeries[p].setData([]); trace.ema[p] = null; trace.emaSource[p] = 'insufficient-bars'; return; }
            pts = [];
            for (var i = 0; i < vals.length; i++) if (vals[i] != null && isFinite(vals[i])) pts.push({ time: sec(candles[i][0]), value: vals[i] });
            trace.emaSource[p] = 'client';
          }
          emaSeries[p].setData(pts);
          var lastVal = pts.length ? pts[pts.length - 1].value : null;
          trace.ema[p] = lastVal == null ? null : Math.round(lastVal * 100) / 100;
          if (p === 200 && Array.isArray(data.ema200up)) {
            var apiVals = data.ema200up.filter(function (x) { return Array.isArray(x) ? x[1] != null : x != null; });
            if (apiVals.length) trace.apiEma.ema200up = Math.round(apiVals[apiVals.length - 1][1] * 100) / 100;
          }
        });
        trace.trend200 = data.trend200 || null;

        try { chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, candles.length - 60), to: candles.length + 2 }); } catch (e) {}
        $('dlpSpot').textContent = Number(last[4]).toFixed(2);
        var title = $('dlpChartTitle');
        if (title) title.firstChild.textContent = state.tf + 'm candles (' + candles.length + ' bars) ';
        renderEmaReadout(trace);
        tracePush(trace);
      })
      .catch(function (e) { /* candles optional; chain keeps the page alive */ });
  }

  // Live EMA value readout strip under the chart title + the trace log.
  function renderEmaReadout(trace) {
    if (!trace || !trace.ema) return; // boot / stale rows: nothing to read out
    var box = $('dlpEmaVals');
    if (box) {
      box.innerHTML = EMA_PERIODS.map(function (p) {
        var v = trace.ema[p];
        var cls = v == null ? 'muted' : '';
        return '<span class="ev"><b style="color:' + EMA_COLORS[p] + '">EMA' + p + '</b> ' +
          (v == null ? (trace.emaSource[p] === 'insufficient-bars' ? 'n/a' : '—') : Number(v).toFixed(1)) + '</span>';
      }).join(' ');
      box.innerHTML += '<span class="ev trend" style="margin-left:12px">EMA200 trend: ' +
        (trace.trend200 ? trace.trend200 : '—') + '</span>';
    }
    var tbody = document.querySelector('#dlpTracePanel table.dlp-trace tbody');
    if (tbody) {
      var last = window.dlpTrace.slice(-8).reverse();
      tbody.innerHTML = last.map(function (r) {
        var when = (r.at && r.at.length >= 19) ? r.at.slice(11, 19) : '—';
        var flag = r.stale ? ' <span style="color:var(--amber)" title="' + (r.note || 'stale response') + '">superseded</span>' : '';
        var label = (r.inst || '?') + ' ' + (r.tf != null ? r.tf : '?') + 'm' +
          (r.view === 'overlay' ? ' · ' + r.days + '-day overlay' : '') + flag;
        var detail, lastCol;
        if (Array.isArray(r.overlay)) {
          // Overlay row: show per-day open → close (%), not EMA values.
          detail = r.overlay.map(function (d) {
            return '<span class="l">' + d.day + '</span>' + d.pct;
          }).join(' ');
          lastCol = '';
        } else {
          detail = EMA_PERIODS.map(function (p) {
            var v = r.ema && r.ema[p];
            return (v == null ? '<span style="color:var(--muted)">—</span>' : Number(v).toFixed(0));
          }).join(' ');
          lastCol = (r.trend200) || (r.stale ? 'superseded' : '');
        }
        return '<tr>' +
          '<td class="muted">' + when + '</td>' +
          '<td>' + label + '</td>' +
          '<td>' + (r.bars != null ? r.bars : '—') + '</td>' +
          '<td>' + detail + '</td>' +
          '<td class="muted">' + lastCol + '</td>' +
          '</tr>';
      }).join('');
    }
  }
  function renderTraceLog() {
    var all = window.dlpTrace;
    if (!all.length) return;
    // The big EMA readout must mirror the live view: use the most recent
    // NON-superseded trace row. A late superseded response (stale: true) logs a
    // row but never plotted, so its empty ema map would blank the readout.
    var i = all.length - 1;
    while (i >= 0 && all[i].stale) i--;
    renderEmaReadout(i >= 0 ? all[i] : null);
  }

  /* ---- Today's intraday backdrop for the OI ladder ---------------------- */
  // The reference layout draws the underlying's 15-min price bars behind the
  // OI ladder. days=1 → only today's ~25 bars; a 4xx/no-data result just leaves
  // the backdrop empty (never blocks the ladder itself).
  var lastChainRows = [], lastChainSpot = null;
  function fetchLadderIntraday() {
    // Same out-of-order race as the candle view: a late NIFTY response can land
    // AFTER the user switched to BANKNIFTY and repaint the strip with the wrong
    // instrument's bars. Capture the instrument at request time and drop the
    // response if the view has already moved on.
    var reqInst = state.inst;
    jget('/api/chart/candles?symbol=' + reqInst + '&tf=15&days=1')
      .then(function (d) {
        if (reqInst !== state.inst) return; // view changed — this strip is stale
        var c = (d && d.candles) || [];
        ladderIntraday = c;
        renderLadderIntraday(c, reqInst);
        // Redraw the ladder so any cached data sits on the fresh strip too.
        if (lastChainRows.length) renderOILadder(lastChainRows, lastChainSpot);
      })
      .catch(function () { /* backdrop is optional */ });
  }
  // Draw a compact 15-min OHLC strip of the underlying (today's ~25 bars) in
  // #dlpLadderIntra. Green/red candles + an amber close line + open marker, so
  // the OI ladder rows can be read against where the underlying traded today.
  function renderLadderIntraday(candles, inst) {
    var container = $('dlpLadderIntra');
    var meta = $('dlpLadderIntraMeta');
    if (!container) return;
    if (!candles || !candles.length) {
      container.innerHTML = '';
      if (meta) meta.textContent = 'no intraday bars yet for ' + inst;
      return;
    }
    var W = 560, H = 96, padL = 44, padR = 8, padT = 10, padB = 18;
    var n = candles.length;
    var lo = Infinity, hi = -Infinity;
    candles.forEach(function (c) { lo = Math.min(lo, c[3]); hi = Math.max(hi, c[2]); });
    if (lo === hi) { lo -= 1; hi += 1; }
    var yOf = function (v) { return padT + (hi - v) / (hi - lo) * (H - padT - padB); };
    var bandW = (W - padL - padR) / n;
    var NS = 'http://www.w3.org/2000/svg';
    function el(tag, attrs, text) {
      var node = document.createElementNS(NS, tag);
      for (var k in attrs) node.setAttribute(k, attrs[k]);
      if (text != null) node.textContent = text;
      return node;
    }
    var svg = el('svg', { viewBox: '0 0 ' + W + ' ' + H, width: W, height: H });
    // horizontal gridlines at open/high/low/close of the whole session
    var open0 = candles[0][1], closeL = candles[n - 1][4];
    [open0, hi, (lo + hi) / 2, closeL].forEach(function (v) {
      svg.appendChild(el('line', { x1: padL, y1: yOf(v), x2: W - padR, y2: yOf(v), class: 'intra-axis' }));
      svg.appendChild(el('text', { x: 2, y: yOf(v) + 3, class: 'intra-lbl' }, Math.round(v).toLocaleString()));
    });
    // candles
    var closePts = [];
    candles.forEach(function (c, i) {
      var ts = c[0], o = c[1], h = c[2], l = c[3], cl = c[4];
      var cx = padL + bandW * i + bandW / 2;
      var up = cl >= o;
      var bodyTop = yOf(Math.max(o, cl)), bodyBot = yOf(Math.min(o, cl));
      svg.appendChild(el('line', { x1: cx, y1: yOf(h), x2: cx, y2: yOf(l),
        class: 'intra-axis', stroke: up ? 'var(--green)' : 'var(--red)', 'stroke-width': 1 }));
      svg.appendChild(el('rect', {
        x: padL + bandW * i + bandW * 0.18, y: bodyTop,
        width: bandW * 0.64, height: Math.max(1, bodyBot - bodyTop),
        class: up ? 'intra-up' : 'intra-dn'
      }));
      closePts.push(cx + ',' + yOf(cl));
      // time label every ~5 bars
      if (i % 5 === 0) {
        var hh = new Date(ts + 5.5 * 3600e3).toISOString().slice(11, 16);
        svg.appendChild(el('text', { x: cx, y: H - 4, 'text-anchor': 'middle', class: 'intra-cap' }, hh));
      }
    });
    svg.appendChild(el('polyline', { points: closePts.join(' '), fill: 'none', class: 'intra-line' }));
    container.innerHTML = '';
    container.appendChild(svg);
    if (meta) {
      var pct = open0 ? ((closeL - open0) / open0 * 100).toFixed(2) + '%' : '—';
      meta.textContent = inst + ' · 15m · ' + n + ' bars · open ' + Math.round(open0) +
        ' → last ' + closeL.toFixed(2) + ' (' + pct + ')';
    }
  }

  /* ---- N-day intraday overlay (the reference "5 DAY INTRADAY" view) ----- */
  // Overlay the last N TRADING days' intraday paths on one shared intraday
  // clock: each day is normalized to % change from its own open, so 5 very
  // different sessions become comparable. Every day's data comes from the
  // same Dhan /api/chart/candles endpoint (days=1 per day); nothing is
  // extrapolated — if a day has no bars it is skipped and the trace says so.
  var OVL_COLORS = ['#ffc24b', '#26d0a0', '#ff5470', '#5b9cff', '#c792ea',
                    '#89ddff', '#ff9f43', '#6ee7b0', '#f5576b', '#9fb0c8'];

  function clearOverlay() {
    overlaySeries.forEach(function (s) { try { chart.removeSeries(s); } catch (e) {} });
    overlaySeries = [];
  }

  function groupCandlesByDay(candles) {
    // candles = [tsMs, o, h, l, c]; group by calendar day in IST (+05:30)
    var byDay = {};
    candles.forEach(function (c) {
      var d = new Date(c[0] + 5.5 * 3600e3).toISOString().slice(0, 10);
      if (!byDay[d]) byDay[d] = [];
      byDay[d].push(c);
    });
    return byDay;
  }

  function renderOverlay() {
    if (!chart) return;
    var inst = state.inst, tf = state.tf, N = state.ovlDays;
    // Stale guard: the user may switch inst/tf/width while this fetch is in
    // flight on Dhan's shared lane. Re-check at resolve; a superseded response
    // must not repaint (same rule as the candle view).
    var reqKey = inst + ':' + tf + ':' + N;
    clearOverlay(); // idempotent — safe to call from both the timer and setView
    // days=N in one call returns N days of bars; split by calendar day locally.
    // (Cheaper than N parallel calls and lets the server's per-(sym,tf) cache
    //  absorb repeated refreshes.)
    jget('/api/chart/candles?symbol=' + inst + '&tf=' + tf + '&days=' + N)
      .then(function (biggest) {
        if (reqKey !== state.inst + ':' + state.tf + ':' + state.ovlDays) {
          tracePush({ at: new Date().toISOString(), inst: inst, tf: tf, view: 'overlay', days: N,
            bars: 0, ema: null, emaSource: {}, apiEma: {}, stale: true,
            note: 'superseded overlay request (view now ' + state.inst + ' ' + state.tf + 'm ' + state.ovlDays + '-day) — not plotted' });
          return;
        }
      var allCandles = (biggest && biggest.candles) || [];
      var byDay = groupCandlesByDay(allCandles);
      var dayKeys = Object.keys(byDay).sort().slice(-N);
      var baseSec = Math.floor(Date.now() / 1000); // shared clock anchor (only spacing matters)
      var stepSec = tf * 60;
      var list = [];
      var dayInfo = [];
      dayKeys.forEach(function (dk, i) {
        var bars = byDay[dk];
        if (!bars || bars.length < 2) return; // skip empty days (e.g. holidays)
        var open = bars[0][1];
        var close = bars[bars.length - 1][4];
        var pts = bars.map(function (b, bi) {
          return { time: baseSec + bi * stepSec, value: (open ? ((b[4] - open) / open) * 100 : 0) };
        });
        var color = OVL_COLORS[i % OVL_COLORS.length];
        var s = chart.addLineSeries({ color: color, lineWidth: 2, title: dk,
                                      priceLineVisible: false, lastValueVisible: true });
        s.setData(pts);
        overlaySeries.push(s);
        list.push({ day: dk, color: color });
        dayInfo.push({
          day: dk, open: open, close: close,
          pct: open ? ((close - open) / open * 100).toFixed(2) + '%' : '—',
          bars: bars.length
        });
      });
      if (!list.length) {
        $('dlpState').innerHTML = '<span class="dot warn"></span>No intraday bars found for overlay';
        return;
      }
      // Hide the single-day candle+EMA view while overlay is active.
      try { candleSeries.setData([]); } catch (e) {}
      EMA_PERIODS.forEach(function (p) { try { emaSeries[p].setData([]); } catch (e) {} });
      $('dlpSpot').textContent = dayInfo[dayInfo.length - 1].close != null ?
        Number(dayInfo[dayInfo.length - 1].close).toFixed(2) : '—';
      var title = $('dlpChartTitle');
      if (title) title.firstChild.textContent = N + '-day intraday overlay (' + list.length + ' days plotted) ';
      // Trace row: one entry summarising the overlay (each day open/close/%).
      tracePush({
        at: new Date().toISOString(), inst: inst, tf: tf, view: 'overlay', days: N,
        bars: allCandles.length, lastClose: dayInfo.length ? dayInfo[dayInfo.length - 1].close : null,
        ema: null, emaSource: {}, apiEma: {},
        overlay: dayInfo,
        trend200: null
      });
      $('dlpState').innerHTML = '<span class="dot ok"></span>● OVERLAY · ' + list.length + ' days · ' + tf + 'm';
    }).catch(function (e) {
      $('dlpState').innerHTML = '<span class="dot err"></span>✗ overlay: ' + e.message;
    });
  }

  // Toggle between the single-day candles view and the N-day overlay view.
  function setView(view) {
    state.view = view;
    var oSel = $('dlpODays');
    if (oSel) oSel.disabled = (view !== 'overlay');
    if (view === 'overlay') {
      renderOverlay();
    } else {
      clearOverlay();
      pollCandles(); // repaint the single-day candles + EMAs
    }
  }

  /* ---- chain + OI ladder + metrics -------------------------------------- */
  function pollChain() {
    jget('/api/index-chain/latest?inst=' + state.inst).then(function (c) {
      if (!c || c.ok === false) throw new Error((c && c.error) || 'chain not ready');
      state.lastOk = true;
      var rows = mapChain(c.optionChain || []);
      var spot = c.spotPrice != null ? c.spotPrice : null;
      var age = c.chainAgeSec != null ? c.chainAgeSec + 's ago' : '—';

      if (spot != null) $('dlpSpot').textContent = Number(spot).toFixed(2);
      $('dlpChainAge').textContent = age;
      // Remember the latest chain so the intraday backdrop fetch (which arrives
      // on its own timing) can re-draw the ladder with the bars behind it.
      lastChainRows = rows; lastChainSpot = spot;

      renderChain(rows, spot);
      renderOILadder(rows, spot);
      setMetrics(rows);
      fetchLadderIntraday();

      var badge = $('dlpBadge');
      badge.textContent = 'LIVE · DHAN'; badge.classList.remove('off');
      $('dlpState').innerHTML = '<span class="dot ok"></span>● LIVE · chain ' + age + ' · ' + rows.length + ' strikes';
      $('dlpChainMeta').textContent = 'ATM ' + (c.atmStrike != null ? c.atmStrike.toLocaleString() : '—') +
        ' · expiry ' + (c.expiry || '?') + ' · Dhan live';

      // market open/close from the price endpoint (best-effort, separate call)
      jget('/api/' + state.inst.toLowerCase())
        .then(function (p) {
          if (p && p.price) $('dlpSpot').textContent = p.price;
          $('dlpMkt').textContent = p && p.marketOpen ? 'MARKET OPEN' : (p && p.marketStatus ? p.marketStatus : '');
        })
        .catch(function () {});
    }).catch(function (e) {
      state.lastOk = false;
      var badge = $('dlpBadge');
      badge.textContent = 'LIVE · DHAN'; badge.classList.add('off');
      $('dlpState').innerHTML = '<span class="dot err"></span>✗ ' + e.message;
    });
  }

  function setMetrics(rows) {
    var pOI = 0, cOI = 0, pChg = 0, cChg = 0;
    rows.forEach(function (r) {
      pOI += r.put.oi || 0; cOI += r.call.oi || 0;
      pChg += r.put.oiChg || 0; cChg += r.call.oiChg || 0;
    });
    var hasOI = pOI > 0 || cOI > 0;
    $('dlpPcr').textContent = cOI > 0 ? (pOI / cOI).toFixed(3) : '—';
    $('dlpPutoi').textContent = hasOI ? compact(pOI) : 'n/a';
    $('dlpCalloi').textContent = hasOI ? compact(cOI) : 'n/a';
    if (rows.length && hasOI) $('dlpMaxpain').textContent = maxPain(rows).toLocaleString();
    else $('dlpMaxpain').textContent = '—';
  }

  function maxPain(rows) {
    var best = rows[0].strike, worst = Infinity;
    rows.forEach(function (s) {
      var P = s.strike, pain = 0;
      rows.forEach(function (k) {
        pain += Math.max(0, k.strike - P) * (k.put.oi || 0);
        pain += Math.max(0, P - k.strike) * (k.call.oi || 0);
      });
      if (pain < worst) { worst = pain; best = P; }
    });
    return Math.round(best);
  }

  /* ---- chain table ------------------------------------------------------- */
  function renderChain(rows, spot) {
    var el = $('dlpChain');
    if (!rows.length) { el.innerHTML = '<div style="color:var(--muted);padding:12px">no chain rows yet</div>'; return; }
    // Show a focused window around ATM (the reference shows ~ATM ± few strikes),
    // but keep the full ladder. Cap the table to the 25 closest strikes.
    var centered = rows.slice().sort(function (a, b) {
      var av = spot != null ? Math.abs(a.strike - spot) : 1e12;
      var bv = spot != null ? Math.abs(b.strike - spot) : 1e12;
      return av - bv || (a.strike - b.strike);
    }).slice(0, 25).sort(function (a, b) { return a.strike - b.strike; });
    var atmStrike = spot != null ? centered.reduce(function (b, r) {
      return Math.abs(r.strike - spot) < Math.abs(b.strike - spot) ? r.strike : b;
    }, centered[0].strike) : null;

    var rowsHtml = centered.map(function (r) {
      var atm = r.strike === atmStrike;
      var cls = atm ? ' class="atm"' : '';
      var pChg = r.put.oiChg || 0, cChg = r.call.oiChg || 0;
      return '<tr' + cls + '>' +
        '<td class="put-ltp">' + fmt(r.put.ltp) + '</td>' +
        '<td class="put-oi">' + compact(r.put.oi || 0) + '</td>' +
        '<td class="' + (pChg >= 0 ? 'up' : 'down') + '">' + fmtChg(r.put.oiChg) + '</td>' +
        '<td class="strike">' + Math.round(r.strike).toLocaleString() + '</td>' +
        '<td class="' + (cChg >= 0 ? 'up' : 'down') + '">' + fmtChg(r.call.oiChg) + '</td>' +
        '<td class="call-oi">' + compact(r.call.oi || 0) + '</td>' +
        '<td class="call-ltp">' + fmt(r.call.ltp) + '</td>' +
        '</tr>';
    }).join('');

    el.innerHTML =
      '<table class="dlp-chain"><thead>' +
      '<tr><th colspan="3">PUTS</th><th class="strike">STRIKE</th><th colspan="3">CALLS</th></tr>' +
      '<tr><th>LTP</th><th>OI</th><th>OI Δ</th><th class="strike">₹</th><th>OI Δ</th><th>OI</th><th>LTP</th></tr>' +
      '</thead><tbody>' + rowsHtml + '</tbody></table>';
  }
  function fmt(v) { return v == null ? '—' : Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 }); }
  function fmtChg(v) { if (v == null) return '—'; var s = v > 0 ? '+' : ''; return s + compact(v); }

  /* ---- OI ladder (SVG, put bars left / call bars right, LTP at edges) --- */
  function renderOILadder(rows, spot) {
    var container = $('dlpLadder');
    if (!container) return;
    var hasOI = rows.some(function (r) { return (r.put.oi || 0) > 0 || (r.call.oi || 0) > 0; });
    if (!hasOI) { container.innerHTML = '<div style="color:var(--muted);padding:12px">no OI published yet</div>'; return; }

    // A window of the K strikes nearest to the underlying spot, sorted by strike
    // ascending so the panel reads top = high strikes (above spot → GREEN) and
    // bottom = low strikes (below spot → RED) — "UNGAR HARYA NICHU RED". OI
    // magnitude still shows as bar length. If there's no spot, fall back to the
    // biggest-OI strikes.
    var K = 11;
    // Spot present → K strikes nearest to spot, DESCENDING by strike so the
    // panel reads GREEN (above spot) on top, RED (below spot) on the bottom.
    // No spot → biggest-OI strikes, also descending.
    var ranked = (spot != null
      ? rows.slice().filter(function (r) { return r.strike != null; })
             .sort(function (a, b) { return Math.abs(a.strike - spot) - Math.abs(b.strike - spot); })
             .slice(0, K)
             .sort(function (a, b) { return b.strike - a.strike; })
      : rows.slice().sort(function (a, b) {
          return ((b.put.oi || 0) + (b.call.oi || 0)) - ((a.put.oi || 0) + (a.call.oi || 0));
        }).slice(0, K).sort(function (a, b) { return b.strike - a.strike; }));

    var W = 560, rowH = 24, top = 24, labelH = 18;
    var strikeW = 72, barW = 150;
    var H = top + ranked.length * rowH + labelH;
    var maxOI = Math.max.apply(null, ranked.map(function (r) { return Math.max(r.put.oi || 0, r.call.oi || 0); }).concat([1]));
    var scale = function (oi) { return (oi / maxOI) * barW; };
    var center = W / 2, putRight = center - strikeW / 2, callLeft = center + strikeW / 2;
    var atmStrike = spot != null ? ranked.reduce(function (b, r) {
      return Math.abs(r.strike - spot) < Math.abs(b - spot) ? r.strike : b;
    }, ranked[0].strike) : null;

    var NS = 'http://www.w3.org/2000/svg';
    function el(tag, attrs, text) {
      var n = document.createElementNS(NS, tag);
      for (var k in attrs) n.setAttribute(k, attrs[k]);
      if (text != null) n.textContent = text;
      return n;
    }
    var svg = el('svg', { viewBox: '0 0 ' + W + ' ' + H, width: W, height: H });
    svg.appendChild(el('text', { x: center - 26, y: 14, 'text-anchor': 'middle', class: 'oi-head' }, 'PUT OI'));
    svg.appendChild(el('text', { x: center, y: 14, 'text-anchor': 'middle', class: 'oi-head strike' }, 'STRIKE'));
    svg.appendChild(el('text', { x: center + 26, y: 14, 'text-anchor': 'middle', class: 'oi-head' }, 'CALL OI'));
    var axisTop = top, axisBot = top + ranked.length * rowH - 6;
    svg.appendChild(el('line', { x1: center, y1: axisTop, x2: center, y2: axisBot, class: 'oi-axis' }));

    ranked.forEach(function (r, i) {
      var y = top + i * rowH, yMid = y + rowH / 2 + 4;
      var above = spot != null ? r.strike > spot : false;   // above spot → green
      var posCls = above ? 'above' : 'below';
      var isAtm = r.strike === atmStrike;
      var pOI = r.put.oi || 0, pLen = scale(pOI);
      var cOI = r.call.oi || 0, cLen = scale(cOI);

      svg.appendChild(el('rect', { x: putRight - pLen, y: y + 3, width: Math.max(0, pLen), height: rowH - 6,
        class: 'oi-' + posCls + (isAtm ? ' atm' : '') }));
      svg.appendChild(el('text', { x: 4, y: yMid, 'text-anchor': 'start', class: 'oi-val ' + posCls + ' ltp' }, fmtLtp(r.put.ltp)));
      svg.appendChild(el('text', { x: putRight - pLen - 5, y: yMid, 'text-anchor': 'end', class: 'oi-val ' + posCls }, compact(pOI)));

      svg.appendChild(el('rect', { x: callLeft, y: y + 3, width: Math.max(0, cLen), height: rowH - 6,
        class: 'oi-' + posCls + (isAtm ? ' atm' : '') }));
      svg.appendChild(el('text', { x: callLeft + cLen + 5, y: yMid, 'text-anchor': 'start', class: 'oi-val ' + posCls }, compact(cOI)));
      svg.appendChild(el('text', { x: W - 4, y: yMid, 'text-anchor': 'end', class: 'oi-val ' + posCls + ' ltp' }, fmtLtp(r.call.ltp)));

      svg.appendChild(el('text', { x: center, y: yMid, 'text-anchor': 'middle', class: 'oi-strike' + (isAtm ? ' atm' : '') }, String(Math.round(r.strike))));
    });

    // Dashed amber spot reference line through the ATM row (splits green/red).
    if (atmStrike != null && spot != null) {
      var atmIdx = -1;
      ranked.forEach(function (r, i) { if (r.strike === atmStrike) atmIdx = i; });
      if (atmIdx >= 0) {
        var sy = top + atmIdx * rowH + rowH / 2;
        svg.appendChild(el('line', { x1: 0, y1: sy, x2: W, y2: sy, class: 'oi-spotline' }));
        svg.appendChild(el('text', { x: 2, y: sy - 3, 'text-anchor': 'start', class: 'oi-spotlbl' },
          'spot ' + Math.round(spot)));
      }
    }
    svg.appendChild(el('text', { x: center, y: H - 4, 'text-anchor': 'middle', class: 'oi-cap' },
      'ATM ' + (atmStrike != null ? Math.round(atmStrike) : '—') + '  ·  green = above spot, red = below spot'));
    container.innerHTML = '';
    container.appendChild(svg);
  }
  function fmtLtp(v) { if (v == null || !isFinite(v)) return ''; return v < 100 ? Number(v).toFixed(2) : String(Math.round(v)); }

  /* ---- loop + wiring ----------------------------------------------------- */
  function start() {
    buildChart();
    pollChain();
    paintCurrentView();
    if (state.timer) clearInterval(state.timer);
    if (state.candleTimer) clearInterval(state.candleTimer);
    state.timer = setInterval(pollChain, state.refreshMs);
    // one timer drives whichever view is active (candles OR overlay);
    // the overlay re-fetches its days on the same cadence
    state.candleTimer = setInterval(paintCurrentView, Math.max(20000, state.tf * 60000));
  }
  function paintCurrentView() {
    if (state.view === 'overlay') renderOverlay();
    else pollCandles();
  }
  $('dlpInstSel').addEventListener('change', function (e) {
    state.inst = e.target.value;
    $('dlpInst').textContent = state.inst;
    document.title = state.inst + ' · Dhan Live Options';
    start();
  });
  $('dlpTf').addEventListener('change', function (e) {
    state.tf = Number(e.target.value || 15);
    // restart the poller at the new cadence (a 5m bar only updates every 5 min);
    // it repaints whichever view (candles or overlay) is active
    if (state.candleTimer) clearInterval(state.candleTimer);
    state.candleTimer = setInterval(paintCurrentView, Math.max(20000, state.tf * 60000));
    paintCurrentView();
  });
  $('dlpRefresh').addEventListener('change', function (e) { state.refreshMs = Number(e.target.value || 15000); start(); });
  // View + overlay-width controls (the reference "5 DAY INTRADAY" toggle)
  $('dlpView').addEventListener('change', function (e) {
    state.view = e.target.value || 'candles';
    var oSel = $('dlpODays');
    if (oSel) oSel.disabled = (state.view !== 'overlay');
    if (state.view === 'overlay') { clearOverlay(); renderOverlay(); }
    else { clearOverlay(); pollCandles(); }
  });
  $('dlpODays').addEventListener('change', function (e) {
    state.ovlDays = Number(e.target.value || 5);
    if (state.view === 'overlay') renderOverlay();
  });

  start();
})();
