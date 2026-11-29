/* chart-kit/core.js — Pro Chart client core (phase 0, docs/CHART-KIT-PLAN-2026-11-29.md).
 * Needs /vendor/lightweight-charts-5.3.0.js (Apache 2.0, TradingView). GET only, no order code.
 *   ChartKit.create(el, { symbol, tf, strike, type, expiry, onMeter }) → { load(sym, tf), destroy() }
 * Data: /api/bars (compact arrays, cached on the server). Older history loads when the view nears the left edge.
 * Live: WS /ws/chart-kit forming 1-minute bar, folded into the tf bucket; 15 s REST refresh when no WS bar comes. */
(function (root) {
  'use strict';
  var LC = root.LightweightCharts;
  var OPEN_MIN = 9 * 60 + 15, IST = 19800;

  function css(name, fb) { try { var v = getComputedStyle(document.documentElement).getPropertyValue(name).trim(); return v || fb; } catch (_) { return fb; } }
  function bucketOf(tSec, tf) {                       // IST minute-of-day bucket start, same rule as the server
    var local = tSec + IST, day = Math.floor(local / 86400), m = Math.floor((local % 86400) / 60);
    var b = Math.floor((m - OPEN_MIN) / tf);
    return (day * 86400 + (OPEN_MIN + b * tf) * 60) - IST;
  }
  function toRows(j) {
    var c = [], v = [], up = css('--up', '#26a69a'), dn = css('--down', '#ef5350');
    for (var i = 0; i < j.t.length; i++) {
      c.push({ time: j.t[i], open: j.o[i], high: j.h[i], low: j.l[i], close: j.c[i] });
      if (j.v) v.push({ time: j.t[i], value: j.v[i] == null ? 0 : j.v[i], color: (j.c[i] >= j.o[i] ? up : dn) + '80' });
    }
    return { c: c, v: v, hasV: !!j.v };
  }
  /* LWC shows times in UTC; the axis must read IST */
  function istFmt(t) { var d = new Date((t + IST) * 1000); return ('0' + d.getUTCHours()).slice(-2) + ':' + ('0' + d.getUTCMinutes()).slice(-2); }
  function istDay(t) { var d = new Date((t + IST) * 1000); return ('0' + d.getUTCDate()).slice(-2) + '-' + ('0' + (d.getUTCMonth() + 1)).slice(-2); }

  var _ws = null, _wsSubs = {}, _wsOpenAt = 0;
  function ws() {
    if (_ws && (_ws.readyState === 0 || _ws.readyState === 1)) return _ws;
    try { _ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws/chart-kit'); } catch (_) { _ws = null; return null; }
    _ws.onopen = function () { _wsOpenAt = Date.now(); Object.keys(_wsSubs).forEach(function (k) { _ws.send(JSON.stringify({ type: 'sub', key: k })); }); };
    _ws.onmessage = function (e) { var m; try { m = JSON.parse(e.data); } catch (_) { return; } if (m.type === 'bar' && _wsSubs[m.key]) _wsSubs[m.key].forEach(function (f) { f(m); }); };
    _ws.onclose = function () { setTimeout(function () { if (Object.keys(_wsSubs).length) ws(); }, 3000); };
    return _ws;
  }
  function wsSub(key, fn) {
    (_wsSubs[key] = _wsSubs[key] || []).push(fn);
    var s = ws(); if (s && s.readyState === 1) s.send(JSON.stringify({ type: 'sub', key: key }));
    return function () {
      var a = _wsSubs[key] || []; var i = a.indexOf(fn); if (i >= 0) a.splice(i, 1);
      if (!a.length) { delete _wsSubs[key]; if (_ws && _ws.readyState === 1) _ws.send(JSON.stringify({ type: 'unsub', key: key })); }
    };
  }

  function create(el, opts) {
    opts = opts || {};
    if (!LC) throw new Error('lightweight-charts 5.3.0 not loaded');
    var chart = LC.createChart(el, {
      autoSize: true,
      layout: { background: { color: css('--panel', '#111') }, textColor: css('--text', '#ddd'), attributionLogo: true, panes: { separatorColor: css('--line', '#333') } },
      grid: { vertLines: { color: css('--line', '#2a2a2a') }, horzLines: { color: css('--line', '#2a2a2a') } },
      rightPriceScale: { borderColor: css('--line', '#333') },
      timeScale: { borderColor: css('--line', '#333'), timeVisible: true, secondsVisible: false, rightOffset: 6,
        tickMarkFormatter: function (t, type) { return type <= 2 ? istDay(t) : istFmt(t); } },
      localization: { timeFormatter: function (t) { return istDay(t) + ' ' + istFmt(t); } },
      crosshair: { mode: LC.CrosshairMode.Normal },
    });
    var candles = chart.addSeries(LC.CandlestickSeries, { upColor: css('--up', '#26a69a'), downColor: css('--down', '#ef5350'),
      borderVisible: false, wickUpColor: css('--up', '#26a69a'), wickDownColor: css('--down', '#ef5350') });
    var volume = chart.addSeries(LC.HistogramSeries, { priceFormat: { type: 'volume' }, priceLineVisible: false, lastValueVisible: false }, 1);
    /* named catch (perf-budget: no silent catch): optional/cosmetic failures are counted, never thrown */
    var quiet = { n: 0, last: null };
    function skipped(why) { quiet.n++; quiet.last = why; }
    try { chart.panes()[1].setHeight(90); } catch (_) { skipped('older build without pane heights'); }

    var st = { sym: null, tf: null, q: '', key: null, data: [], vol: [], more: false, loadingOlder: false, unsub: null, lastWs: 0, poll: null, minutes: {}, gen: 0, quiet: quiet };
    function meter(x) { if (opts.onMeter) try { opts.onMeter(x); } catch (_) { skipped('meter hook (cosmetic)'); } }
    function q(extra) {
      var p = new URLSearchParams({ symbol: st.sym, tf: String(st.tf) });
      ['strike', 'type', 'expiry', 'rolling', 'offset'].forEach(function (k) { if (opts[k] != null && opts[k] !== '') p.set(k, opts[k]); });
      Object.keys(extra || {}).forEach(function (k) { p.set(k, extra[k]); });
      return '/api/bars?' + p.toString();
    }
    function fetchBars(extra) {
      var t0 = performance.now();
      return fetch(q(extra), { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (j) { j._fetchMs = Math.round(performance.now() - t0); return j; });
    }
    function applyLive(m) {
      st.lastWs = Date.now();
      if (!st.data.length) return;
      var bt = bucketOf(m.t, st.tf), last = st.data[st.data.length - 1];
      if (bt < last.time) return;                                   // older than the chart's last bar: never repaints
      var bar;
      if (bt === last.time) bar = last;
      else { bar = { time: bt, open: m.o, high: m.h, low: m.l, close: m.c }; st.data.push(bar); st.minutes = {}; st.volBase = 0; st.volBucket = bt; }
      if (st.volBucket !== bt) {                                 // first live minute inside a bucket REST already holds
        var lv = st.vol.length ? st.vol[st.vol.length - 1] : null;
        st.volBase = lv && lv.time === bt ? lv.value : 0; st.volBucket = bt; st.minutes = {};
      }
      /* a minute REST already counted (t <= lastMinT) keeps its OHLC effect but adds no volume twice */
      if (st.lastMinT == null || m.t > st.lastMinT) st.minutes[m.t] = m;
      if (m.h > bar.high) bar.high = m.h; if (m.l < bar.low) bar.low = m.l; bar.close = m.c;
      candles.update(bar);
      var vol = st.volBase;
      Object.keys(st.minutes).forEach(function (k) { var x = st.minutes[k]; if (x.v != null) vol += x.v; });
      if (m.v != null || st.minutes[m.t]) {
        var vb = { time: bt, value: vol, color: (bar.close >= bar.open ? css('--up', '#26a69a') : css('--down', '#ef5350')) + '80' };
        if (st.vol.length && st.vol[st.vol.length - 1].time === bt) st.vol[st.vol.length - 1] = vb; else st.vol.push(vb);
        volume.update(vb);
      }
      meter({ live: 'WS', lastTickAt: Date.now() });
    }
    function refreshTail() {                                        // REST fallback when the WS is quiet
      if (Date.now() - st.lastWs < 60e3 || document.hidden) return;
      var g = st.gen;
      fetchBars({ limit: 5 }).then(function (j) {
        if (g !== st.gen || !j.ok || !j.t.length) return;
        var rows = toRows(j);
        rows.c.forEach(function (b) { if (!st.data.length || b.time >= st.data[st.data.length - 1].time) { if (st.data.length && b.time === st.data[st.data.length - 1].time) st.data[st.data.length - 1] = b; else st.data.push(b); candles.update(b); } });
        rows.v.forEach(function (b) { if (st.vol.length && st.vol[st.vol.length - 1].time === b.time) st.vol[st.vol.length - 1] = b; else if (!st.vol.length || b.time > st.vol[st.vol.length - 1].time) st.vol.push(b); volume.update(b); });
        st.lastMinT = j.lastMinT; st.volBucket = null;
        meter({ live: 'REST 15s' });
      }).catch(function () { /* next tick retries */ });
    }
    function loadOlder() {
      if (st.loadingOlder || !st.more || !st.data.length) return;
      st.loadingOlder = true; var g = st.gen;
      fetchBars({ to: st.data[0].time, limit: 1500 }).then(function (j) {
        st.loadingOlder = false;
        if (g !== st.gen || !j.ok) return;
        var rows = toRows(j);
        var first = st.data[0].time;
        var olderC = rows.c.filter(function (b) { return b.time < first; }), olderV = rows.v.filter(function (b) { return b.time < first; });
        if (!olderC.length) { st.more = false; return; }
        st.data = olderC.concat(st.data); st.vol = olderV.concat(st.vol);
        candles.setData(st.data); volume.setData(st.vol);
        st.more = j.more;
        meter({ bars: st.data.length, olderMs: j._fetchMs });
      }).catch(function () { st.loadingOlder = false; });
    }
    chart.timeScale().subscribeVisibleLogicalRangeChange(function (r) { if (r && r.from < 30) loadOlder(); });

    function load(sym, tf, more) {
      if (more) Object.keys(more).forEach(function (k) { opts[k] = more[k]; });
      st.sym = String(sym || st.sym || 'NIFTY').toUpperCase(); st.tf = Number(tf || st.tf || 5); st.gen++;
      var g = st.gen; if (st.unsub) { st.unsub(); st.unsub = null; }
      st.data = []; st.vol = []; st.minutes = {};
      meter({ state: 'loading', symbol: st.sym, tf: st.tf });
      return fetchBars({ limit: opts.limit || 1500 }).then(function (j) {
        if (g !== st.gen) return j;
        if (!j.ok) { candles.setData([]); volume.setData([]); meter({ state: 'error', error: j.error || 'ડેટા મળ્યો નથી' }); return j; }
        var p0 = performance.now();
        var rows = toRows(j); st.data = rows.c; st.vol = rows.v; st.more = j.more; st.key = j.key; st.lastMinT = j.lastMinT; st.volBucket = null;
        candles.setData(st.data); volume.setData(st.vol);
        if (!rows.hasV) volume.applyOptions({ visible: false }); else volume.applyOptions({ visible: true });
        chart.timeScale().scrollToRealTime();
        var paintMs = Math.round(performance.now() - p0);
        if (j.key) st.unsub = wsSub(j.key, applyLive);          // a rolling (backtest) series has no live key
        if (opts.onLoad) try { opts.onLoad(j); } catch (_) { skipped("caller's onLoad hook"); }
        meter({ state: j.count ? 'ok' : 'empty', symbol: st.sym, tf: st.tf, bars: j.count, fetchMs: j._fetchMs, serverMs: j.timing && j.timing.serverMs,
          dhanCalls: j.timing && j.timing.dhanCalls, paintMs: paintMs, key: j.key, kind: j.kind });
        return j;
      }).catch(function (e) { meter({ state: 'error', error: String(e && e.message || e) }); });
    }
    st.poll = setInterval(function () { if (st.key) refreshTail(); }, 15e3);
    if (opts.symbol) load(opts.symbol, opts.tf);
    return { load: load, chart: chart, candles: candles, volume: volume, state: st,
      destroy: function () { clearInterval(st.poll); if (st.unsub) st.unsub(); chart.remove(); } };
  }
  root.ChartKit = { create: create, bucketOf: bucketOf, TFS: [1, 2, 3, 5, 10, 15, 25, 30, 45, 60, 75, 125] };
})(window);
