/* chart-kit/core.js — Pro Chart client core (phases 0–1, docs/CHART-KIT-PLAN-2026-11-29.md).
 * Needs /vendor/lightweight-charts-5.3.0.js (Apache 2.0, TradingView). GET only, no order code.
 *   ChartKit.create(el, { symbol, tf, strike, type, expiry, onMeter, onLoad, limit, chartType, scale, sessionBreaks })
 *     → { load(sym, tf, more), setType(t), setScale(m), addCompare(sym), clearCompare(), setSessionBreaks(on), exportCsv(), exportPng(), destroy() }
 * Data: /api/bars (compact arrays, cached on the server). Older history loads when the view nears the left edge.
 * Live: WS /ws/chart-kit forming 1-minute bar, folded into the tf bucket (minutes, D, W, M); 15 s REST refresh when no WS bar comes.
 * Phase 1: chart types (candles, hollow, bars, line, step, area, baseline, Heikin Ashi), normal / log / percent scale,
 * OHLC legend, compare symbols, session breaks, CSV / PNG export. */
(function (root) {
  'use strict';
  var LC = root.LightweightCharts;
  var OPEN_MIN = 9 * 60 + 15, IST = 19800;
  var TYPES = ['candles', 'hollow', 'bars', 'line', 'step', 'area', 'baseline', 'heikin'];
  var CMP_COLORS = ['#f6c343', '#b388ff', '#4fc3f7', '#ff8a65'];

  function css(name, fb) { try { var v = getComputedStyle(document.documentElement).getPropertyValue(name).trim(); return v || fb; } catch (_) { return fb; } }
  var isDaily = function (tf) { return tf === 'D' || tf === 'W' || tf === 'M'; };
  /* phase 5: 5S, T100, R0.2, RENKO0.5, LB3, KAGI1, PNF1X3 — bars that are not clock minutes (server builds them) */
  var isX = function (tf) { return typeof tf === 'string' && !isDaily(tf); };
  var normTf = function (t) { var u = String(t).toUpperCase(); return isDaily(u) || !/^\d+$/.test(u) ? u : Number(u); };
  var tfText = function (tf) { return isDaily(tf) || isX(tf) ? String(tf) : tf + 'm'; };
  /* the bucket a time falls in — the SAME rule as the server (minutes from 09:15 IST; D = the day, W = Monday, M = the 1st, at 09:15) */
  function bucketOf(tSec, tf) {
    var local = tSec + IST, day = Math.floor(local / 86400), m = Math.floor((local % 86400) / 60);
    if (isDaily(tf)) {
      var d = new Date(day * 86400000);
      if (tf === 'W') d = new Date((day - ((d.getUTCDay() + 6) % 7)) * 86400000);
      if (tf === 'M') d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
      return Math.round(d.getTime() / 1000) + OPEN_MIN * 60 - IST;
    }
    var b = Math.floor((m - OPEN_MIN) / tf);
    return (day * 86400 + (OPEN_MIN + b * tf) * 60) - IST;
  }
  /* phase 9: spread charts. "HDFCBANK/ICICIBANK" = ratio, "NIFTY - BANKNIFTY" = difference (a minus needs spaces:
     BAJAJ-AUTO is one symbol). Built from both closes on matching bar times; O/H/L of a spread are not knowable
     from two candles, so a spread bar is drawn from the two opens and two closes (labelled). */
  function parseSpread(sym) {
    var m = /^\s*([A-Z0-9&_-]+)\s*\/\s*([A-Z0-9&_-]+)\s*$/i.exec(sym) || /^\s*([A-Z0-9&_-]+)\s+-\s+([A-Z0-9&_-]+)\s*$/i.exec(sym);
    if (!m) return null;
    return { a: m[1].toUpperCase(), b: m[2].toUpperCase(), op: sym.indexOf('/') >= 0 ? '/' : '-' };
  }
  function spreadJson(sp, ja, jb) {
    if (!ja.ok || !jb.ok) return { ok: false, error: 'ડેટા મળ્યો નથી — ' + (!ja.ok ? sp.a + ': ' + ja.error : sp.b + ': ' + jb.error) };
    var ib = {}; for (var i = 0; i < jb.t.length; i++) ib[jb.t[i]] = i;
    var f = sp.op === '/' ? function (x, y) { return y ? x / y : null; } : function (x, y) { return x - y; };
    var o = { ok: true, t: [], o: [], h: [], l: [], c: [], count: 0, more: false, key: null, spread: sp, timing: { dhanCalls: ((ja.timing || {}).dhanCalls || 0) + ((jb.timing || {}).dhanCalls || 0) } };
    for (var k = 0; k < ja.t.length; k++) {
      var j = ib[ja.t[k]]; if (j == null) continue;
      var op = f(ja.o[k], jb.o[j]), cl = f(ja.c[k], jb.c[j]); if (op == null || cl == null) continue;
      o.t.push(ja.t[k]); o.o.push(op); o.c.push(cl); o.h.push(Math.max(op, cl)); o.l.push(Math.min(op, cl));
    }
    o.count = o.t.length; return o;
  }
  function toRows(j) {
    var c = [], v = [], up = css('--up', '#26a69a'), dn = css('--down', '#ef5350');
    for (var i = 0; i < j.t.length; i++) {
      c.push({ time: j.t[i], open: j.o[i], high: j.h[i], low: j.l[i], close: j.c[i] });
      if (j.v) v.push({ time: j.t[i], value: j.v[i] == null ? 0 : j.v[i], color: (j.c[i] >= j.o[i] ? up : dn) + '80' });
    }
    return { c: c, v: v, hasV: !!j.v, oi: j.oi ? j.oi.slice() : null };
  }
  /* Heikin Ashi from plain candles; `prev` = the previous HA bar (or null) */
  function haBar(b, prev) {
    var c = (b.open + b.high + b.low + b.close) / 4, o = prev ? (prev.open + prev.close) / 2 : (b.open + b.close) / 2;
    return { time: b.time, open: o, high: Math.max(b.high, o, c), low: Math.min(b.low, o, c), close: c };
  }
  /* LWC shows times in UTC; the axis must read IST */
  function istFmt(t) { var d = new Date((t + IST) * 1000); return ('0' + d.getUTCHours()).slice(-2) + ':' + ('0' + d.getUTCMinutes()).slice(-2); }
  function istDay(t) { var d = new Date((t + IST) * 1000); return ('0' + d.getUTCDate()).slice(-2) + '-' + ('0' + (d.getUTCMonth() + 1)).slice(-2); }
  function istYmd(t) { return new Date((t + IST) * 1000).toISOString().slice(0, 10); }
  function istStamp(t) { return new Date((t + IST) * 1000).toISOString().slice(0, 16).replace('T', ' '); }

  var _ws = null, _wsSubs = {};
  function ws() {
    if (_ws && (_ws.readyState === 0 || _ws.readyState === 1)) return _ws;
    try { _ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws/chart-kit'); } catch (_) { _ws = null; return null; }
    _ws.onopen = function () { Object.keys(_wsSubs).forEach(function (k) { _ws.send(JSON.stringify({ type: 'sub', key: k })); }); };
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

  /* session breaks: a thin vertical line at the first bar of every session (intraday only) — a series primitive */
  function SessionBreaks() {
    var self = this; self.on = true; self.times = []; self.chart = null; self.series = null;
    var renderer = { draw: function (target) {
      if (!self.on || !self.chart || !self.times.length) return;
      target.useBitmapCoordinateSpace(function (scope) {
        var ctx = scope.context, ts = self.chart.timeScale(), h = scope.bitmapSize.height, r = scope.horizontalPixelRatio;
        ctx.save(); ctx.strokeStyle = css('--line', '#333'); ctx.globalAlpha = 0.9; ctx.lineWidth = Math.max(1, Math.round(r)); ctx.setLineDash([4 * r, 4 * r]);
        for (var i = 0; i < self.times.length; i++) {
          var x = ts.timeToCoordinate(self.times[i]); if (x == null) continue;
          var px = Math.round(x * r) + 0.5; ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, h); ctx.stroke();
        }
        ctx.restore();
      });
    } };
    var view = { renderer: function () { return renderer; }, zOrder: function () { return 'bottom'; } };
    self.attached = function (p) { self.chart = p.chart; self.series = p.series; self.request = p.requestUpdate; };
    self.detached = function () { self.chart = null; };
    self.paneViews = function () { return [view]; };
    self.updateAllViews = function () { /* the renderer reads the live state */ };
    self.setTimes = function (bars) {
      self.times = []; var last = null;
      for (var i = 0; i < bars.length; i++) { var d = istYmd(bars[i].time); if (last !== null && d !== last) self.times.push(bars[i].time); last = d; }
      if (self.request) self.request();
    };
    self.setOn = function (on) { self.on = !!on; if (self.request) self.request(); };
  }

  /* ── phase 2: indicators computed off the main thread (Web Worker running indicators.js; falls back to the page) ── */
  var _iw = null, _iwSeq = 0, _iwWait = {};
  function indWorker() {
    if (_iw !== null) return _iw;
    try { _iw = new Worker('/js/chart-kit/indicators.js?v=20261130a'); _iw.onmessage = function (e) { var f = _iwWait[e.data.id]; delete _iwWait[e.data.id]; if (f) f(e.data); }; _iw.onerror = function () { _iw = false; }; }
    catch (_) { _iw = false; }
    return _iw;
  }
  function computeInds(reqs, data) {
    var w = indWorker();
    if (w) return new Promise(function (res) { var id = ++_iwSeq; _iwWait[id] = res; w.postMessage({ id: id, reqs: reqs, data: data }); setTimeout(function () { if (_iwWait[id]) { delete _iwWait[id]; res(computeLocal(reqs, data)); } }, 4000); });
    return Promise.resolve(computeLocal(reqs, data));
  }
  function computeLocal(reqs, data) {
    var I = root.ChartKitInd, out = {}, errs = {};
    if (!I) return { out: out, errs: { _: 'indicators.js not loaded' } };
    reqs.forEach(function (r) { try { var s = null; if (r.srcKey) { var p = r.srcKey.split('.'); s = out[p[0]] && out[p[0]][p[1]]; } out[r.key] = I.compute(r.id, data, r.params, s || null); } catch (e) { errs[r.key] = String(e && e.message || e); } });
    return { out: out, errs: errs };
  }

  function create(el, opts) {
    opts = opts || {};
    if (!LC) throw new Error('lightweight-charts 5.3.0 not loaded');
    if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
    var chart = LC.createChart(el, {
      autoSize: true,
      layout: { background: { color: css('--panel', '#111') }, textColor: css('--text', '#ddd'), attributionLogo: true, panes: { separatorColor: css('--line', '#333') } },
      grid: { vertLines: { color: css('--line', '#2a2a2a') }, horzLines: { color: css('--line', '#2a2a2a') } },
      rightPriceScale: { borderColor: css('--line', '#333') },
      timeScale: { borderColor: css('--line', '#333'), timeVisible: true, secondsVisible: false, rightOffset: 6,
        tickMarkFormatter: function (t, type) { var d = new Date((t + IST) * 1000); return type === 0 ? String(d.getUTCFullYear()) : type === 1 ? ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()] + " '" + String(d.getUTCFullYear()).slice(2) : type === 2 ? istDay(t) : istFmt(t); } },
      localization: { timeFormatter: function (t) { return isDaily(st.tf) ? istYmd(t) : istDay(t) + ' ' + istFmt(t); } },
      crosshair: { mode: LC.CrosshairMode.Normal },
    });
    var volume = chart.addSeries(LC.HistogramSeries, { priceFormat: { type: 'volume' }, priceLineVisible: false, lastValueVisible: false }, 1);
    /* named catch (perf-budget: no silent catch): optional/cosmetic failures are counted, never thrown */
    var quiet = { n: 0, last: null };
    function skipped(why) { quiet.n++; quiet.last = why; }
    try { chart.panes()[1].setHeight(90); } catch (_) { skipped('older build without pane heights'); }

    var st = { sym: null, tf: null, key: null, data: [], vol: [], more: false, loadingOlder: false, unsub: null, lastWs: 0, poll: null, minutes: {}, gen: 0, quiet: quiet,
      type: TYPES.indexOf(opts.chartType) >= 0 ? opts.chartType : 'candles', scale: opts.scale || 'normal', compares: [], ha: [], oi: null,
      inds: [], indSeq: 0, indTimer: null, prims: [] };
    var main = null;
    var breaks = new SessionBreaks(); breaks.on = opts.sessionBreaks !== false;

    /* ── the main series by chart type ── */
    function mainSeries(type) {
      var up = css('--up', '#26a69a'), dn = css('--down', '#ef5350'), acc = css('--accent', '#2962ff');
      if (type === 'bars') return chart.addSeries(LC.BarSeries, { upColor: up, downColor: dn, thinBars: false });
      if (type === 'line') return chart.addSeries(LC.LineSeries, { color: acc, lineWidth: 2 });
      if (type === 'step') return chart.addSeries(LC.LineSeries, { color: acc, lineWidth: 2, lineType: LC.LineType.WithSteps });
      if (type === 'area') return chart.addSeries(LC.AreaSeries, { lineColor: acc, topColor: acc + '55', bottomColor: acc + '05', lineWidth: 2 });
      if (type === 'baseline') return chart.addSeries(LC.BaselineSeries, { baseValue: { type: 'price', price: 0 }, topLineColor: up, bottomLineColor: dn, topFillColor1: up + '40', topFillColor2: up + '05', bottomFillColor1: dn + '05', bottomFillColor2: dn + '40' });
      if (type === 'hollow') return chart.addSeries(LC.CandlestickSeries, { upColor: 'rgba(0,0,0,0)', downColor: dn, borderVisible: true, borderUpColor: up, borderDownColor: dn, wickUpColor: up, wickDownColor: dn });
      return chart.addSeries(LC.CandlestickSeries, { upColor: up, downColor: dn, borderVisible: false, wickUpColor: up, wickDownColor: dn });
    }
    var isOhlc = function (t) { return t === 'candles' || t === 'hollow' || t === 'bars' || t === 'heikin'; };
    /* phase 13: Pine barcolor() — a colour per bar time on candle / bar types */
    function tint(b) { var c = st.barColors && st.barColors[b.time]; return c ? Object.assign({}, b, { color: c, wickColor: c, borderColor: c }) : b; }
    function shape(bars) {
      if (st.barColors && isOhlc(st.type) && st.type !== 'heikin') return bars.map(tint);
      if (st.type === 'heikin') { st.ha = []; var prev = null; for (var i = 0; i < bars.length; i++) { prev = haBar(bars[i], prev); st.ha.push(prev); } return st.ha; }
      if (isOhlc(st.type)) return bars;
      return bars.map(function (b) { return { time: b.time, value: b.close }; });
    }
    function shapeOne(bar) {
      if (st.type === 'heikin') { var n = st.ha.length, prev = n && st.ha[n - 1].time < bar.time ? st.ha[n - 1] : (n > 1 ? st.ha[n - 2] : null); var h = haBar(bar, prev);
        if (n && st.ha[n - 1].time === bar.time) st.ha[n - 1] = h; else st.ha.push(h); return h; }
      if (isOhlc(st.type)) return st.barColors ? tint(bar) : bar;
      return { time: bar.time, value: bar.close };
    }
    function setMain(type) {
      /* the NEW series is added before the old one goes: removing the only series of pane 0 first would delete that
         pane, and the volume pane would slide up under the price series (measured 29-11) */
      var old = main;
      st.type = TYPES.indexOf(type) >= 0 ? type : 'candles';
      main = mainSeries(st.type);
      if (old) {
        try { old.detachPrimitive(breaks); } catch (_) { skipped('primitive not attached'); }
        (st.prims || []).forEach(function (pr) { try { old.detachPrimitive(pr); } catch (_) { skipped('primitive not attached'); } });
        chart.removeSeries(old);
      }
      main.attachPrimitive(breaks);
      (st.prims || []).forEach(function (pr) { main.attachPrimitive(pr); });   // phase 3: drawings follow the main series
      if (st.data.length) { main.setData(shape(st.data)); if (st.type === 'baseline') main.applyOptions({ baseValue: { type: 'price', price: st.data[0].close } }); }
      applyScale();
    }
    function applyScale() {
      var M = LC.PriceScaleMode, mode = st.compares.length ? M.Percentage : st.scale === 'log' ? M.Logarithmic : st.scale === 'percent' ? M.Percentage : M.Normal;
      chart.priceScale('right').applyOptions({ mode: mode });
    }
    function paintAll() {
      main.setData(shape(st.data)); volume.setData(st.vol);
      if (st.type === 'baseline' && st.data.length) main.applyOptions({ baseValue: { type: 'price', price: st.data[0].close } });
      breaks.setTimes(isDaily(st.tf) ? [] : st.data);
      scheduleInds(0);
    }
    setMain(st.type);

    /* ── indicators ── */
    var nextPane = function () { var n = 2; st.inds.forEach(function (x) { if (!x.overlay && x.pane >= n) n = x.pane + 1; }); return n; };
    function defOf(id) { var I = root.ChartKitInd; return I ? I.LIST.filter(function (d) { return d.id === id; })[0] : null; }
    function makeSeries(ind, def) {
      ind.series = {};
      def.outputs.forEach(function (o) {
        var base = { color: o.color, lineWidth: 1.5, priceLineVisible: false, lastValueVisible: !ind.overlay, crosshairMarkerVisible: false, title: ind.overlay ? '' : (def.outputs.length > 1 ? o.k : def.name) };
        var sr;
        if (o.kind === 'hist') sr = chart.addSeries(LC.HistogramSeries, { color: o.color, priceLineVisible: false, lastValueVisible: !ind.overlay }, ind.pane);
        else if (o.kind === 'dots') sr = chart.addSeries(LC.LineSeries, Object.assign(base, { lineVisible: false, pointMarkersVisible: true, pointMarkersRadius: 1.5 }), ind.pane);
        else sr = chart.addSeries(LC.LineSeries, base, ind.pane);
        ind.series[o.k] = sr;
      });
      if (def.levels && def.outputs.length) {
        var first = ind.series[def.outputs[def.outputs.length - 1].k] || ind.series[def.outputs[0].k];
        def.levels.forEach(function (lv) { first.createPriceLine({ price: lv, color: css('--muted', '#888'), lineWidth: 1, lineStyle: 2, axisLabelVisible: false }); });
      }
      try { if (!ind.overlay) chart.panes()[ind.pane].setHeight(110); } catch (_) { skipped('pane height'); }
    }
    function addIndicator(id, params, srcKey) {
      var def = defOf(id); if (!def) return null;
      /* indicator-on-indicator draws in its SOURCE's pane (an EMA of RSI belongs under the RSI, not on the price) */
      var parent = srcKey ? st.inds.filter(function (x) { return x.key === srcKey.split('.')[0]; })[0] : null;
      var overlay = parent ? parent.overlay : !!def.overlay;
      var ind = { key: 'i' + (++st.indSeq), id: id, name: def.name, params: params || {}, srcKey: parent ? srcKey : null, overlay: overlay, pane: parent ? parent.pane : (overlay ? 0 : nextPane()), def: def };
      makeSeries(ind, def); st.inds.push(ind); scheduleInds(0);
      return ind.key;
    }
    /* a custom layer: { name, overlay, run(data, api), dispose() } — api.series(key, kind, options) gives a series in the
       layer's own pane (created once), api.pane, api.chart, api.kit */
    function customApi(ind) {
      return { pane: ind.pane, overlay: ind.overlay, chart: chart, kit: api, main: function () { return main; },
        series: function (key, kind, o) {
          if (ind.series[key]) { try { ind.series[key].applyOptions(o || {}); } catch (e) { skipped('series options'); } return ind.series[key]; }
          var C = { line: LC.LineSeries, histogram: LC.HistogramSeries, area: LC.AreaSeries, candle: LC.CandlestickSeries, bar: LC.BarSeries, baseline: LC.BaselineSeries }[kind] || LC.LineSeries;
          ind.series[key] = chart.addSeries(C, Object.assign({ priceLineVisible: false, lastValueVisible: false }, o || {}), ind.pane);
          return ind.series[key];
        },
        dropSeries: function (key) { if (ind.series[key]) { chart.removeSeries(ind.series[key]); delete ind.series[key]; } },
        keys: function () { return Object.keys(ind.series); } };
    }
    function addCustom(spec) {
      var ind = { key: 'i' + (++st.indSeq), id: 'custom', name: spec.name || 'custom', params: {}, srcKey: null, overlay: !!spec.overlay, pane: spec.overlay ? 0 : nextPane(), def: { outputs: [] }, series: {}, custom: spec };
      st.inds.push(ind); scheduleInds(0);
      return ind.key;
    }
    function rerunCustom(key) { scheduleInds(0); void key; }
    function removeIndicator(key) {
      var i = -1; st.inds.forEach(function (x, k) { if (x.key === key) i = k; }); if (i < 0) return;
      var ind = st.inds[i]; st.inds.splice(i, 1);
      if (ind.custom && ind.custom.dispose) { try { ind.custom.dispose(customApi(ind)); } catch (e) { skipped('custom dispose'); } }
      st.inds.forEach(function (x) { if (x.srcKey && x.srcKey.split('.')[0] === key) x.srcKey = null; });   // a child of a removed indicator falls back to the price
      Object.keys(ind.series).forEach(function (k) { chart.removeSeries(ind.series[k]); });
      if (!ind.overlay) {
        var gone = false;
        try { var pn = chart.panes(); if (pn[ind.pane] && !pn[ind.pane].getSeries().length) { chart.removePane(ind.pane); gone = true; } } catch (_) { skipped('pane removal'); }
        if (gone) st.inds.forEach(function (x) { if (!x.overlay && x.pane > ind.pane) x.pane--; });   // only when the pane really went
      }
    }
    function updateIndicator(key, params, srcKey) {
      st.inds.forEach(function (x) { if (x.key === key) { x.params = params || x.params; x.srcKey = srcKey === undefined ? x.srcKey : srcKey; } });
      scheduleInds(0);
    }
    function scheduleInds(delay) { clearTimeout(st.indTimer); st.indTimer = setTimeout(runInds, delay == null ? 700 : delay); }
    function runInds() {
      if (!st.inds.length || !st.data.length) return;
      var n = st.data.length, data = { t: new Array(n), o: new Array(n), h: new Array(n), l: new Array(n), c: new Array(n), v: new Array(n), oi: st.oi };
      var vByT = {}; st.vol.forEach(function (x) { vByT[x.time] = x.value; });
      for (var i = 0; i < n; i++) { var b = st.data[i]; data.t[i] = b.time; data.o[i] = b.open; data.h[i] = b.high; data.l[i] = b.low; data.c[i] = b.close; data.v[i] = vByT[b.time] != null ? vByT[b.time] : null; }
      /* phase 13: custom layers (Pine scripts) run here on the main thread; they draw their own series */
      st.inds.forEach(function (x) { if (!x.custom) return; try { x.error = null; x.custom.run(data, customApi(x)); } catch (e) { x.error = String(e && e.message || e); } });
      var builtin = st.inds.filter(function (x) { return !x.custom; });
      if (!builtin.length) { if (opts.onInds) try { opts.onInds(st.inds, 0); } catch (_) { skipped("caller's onInds hook"); } return; }
      var reqs = builtin.map(function (x) { return { key: x.key, id: x.id, params: x.params, srcKey: x.srcKey }; }), g = st.gen, t0 = performance.now();
      computeInds(reqs, data).then(function (res) {
        if (g !== st.gen) return;
        builtin.forEach(function (x) {
          var r = res.out[x.key]; x.error = res.errs[x.key] || (r && r._note) || null;
          Object.keys(x.series).forEach(function (k) {
            var vals = r && r[k], pts = [];
            if (vals) for (var i = 0; i < n; i++) { var v = vals[i]; if (v != null && isFinite(v)) pts.push({ time: data.t[i], value: v }); else pts.push({ time: data.t[i] }); }
            x.series[k].setData(pts);
          });
        });
        st.indMs = Math.round(performance.now() - t0);
        if (opts.onInds) try { opts.onInds(st.inds, st.indMs); } catch (_) { skipped("caller's onInds hook"); }
      });
    }

    /* ── legend (OHLC / change / volume of the bar under the crosshair, else the last bar) ── */
    var legend = document.createElement('div');
    legend.style.cssText = 'position:absolute;left:8px;top:6px;z-index:3;font:11.5px/1.35 var(--font-num,monospace);color:' + css('--text', '#ddd') + ';pointer-events:none;background:' + css('--panel', '#111') + 'cc;padding:2px 6px;border-radius:4px;white-space:nowrap';
    el.appendChild(legend);
    var nf = function (x) { return x == null ? '—' : Number(x).toLocaleString('en-IN', { maximumFractionDigits: 2 }); };
    function paintLegend(t) {
      if (!st.data.length) { legend.textContent = ''; return; }
      var i = st.data.length - 1;
      if (t != null) { for (var k = st.data.length - 1; k >= 0; k--) if (st.data[k].time <= t) { i = k; break; } }
      var b = st.data[i], p = i > 0 ? st.data[i - 1] : null, ch = p ? (b.close / p.close - 1) * 100 : null;
      var v = st.vol[i] && st.vol[i].time === b.time ? st.vol[i].value : null;
      var col = ch == null ? '' : ch >= 0 ? css('--up', '#26a69a') : css('--down', '#ef5350');
      legend.innerHTML = '<b>' + (st.label || st.sym) + '</b> ' + tfText(st.tf) + ' · ' + (isDaily(st.tf) ? istYmd(b.time) : istStamp(b.time)) +
        ' &nbsp;O ' + nf(b.open) + ' H ' + nf(b.high) + ' L ' + nf(b.low) + ' C ' + nf(b.close) +
        (ch == null ? '' : ' <span style="color:' + col + '">' + (ch >= 0 ? '+' : '') + ch.toFixed(2) + '%</span>') + (v != null ? ' · Vol ' + nf(v) : '') +
        st.compares.map(function (c) { return ' · <span style="color:' + c.color + '">' + c.sym + '</span>'; }).join('');
    }
    chart.subscribeCrosshairMove(function (param) { paintLegend(param && param.time != null ? param.time : null); });

    function meter(x) { if (st.dead) return; if (opts.onMeter) try { opts.onMeter(x); } catch (_) { skipped('meter hook (cosmetic)'); } }
    function q(extra, sym) {
      var p = new URLSearchParams({ symbol: sym || st.sym, tf: String(st.tf) });
      if (!sym) ['strike', 'type', 'expiry', 'rolling', 'offset'].forEach(function (k) { if (opts[k] != null && opts[k] !== '') p.set(k, opts[k]); });
      Object.keys(extra || {}).forEach(function (k) { p.set(k, extra[k]); });
      return '/api/bars?' + p.toString();
    }
    function fetchBars(extra, sym) {
      var t0 = performance.now();
      return fetch(q(extra, sym), { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (j) { j._fetchMs = Math.round(performance.now() - t0); return j; });
    }
    function applyLive(m) {
      st.lastWs = Date.now();
      if (st.hold) return;                                         // bar replay: the chart shows the past only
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
      main.update(shapeOne(bar));
      var vol = st.volBase;
      Object.keys(st.minutes).forEach(function (k) { var x = st.minutes[k]; if (x.v != null) vol += x.v; });
      if (m.v != null || st.minutes[m.t]) {
        var vb = { time: bt, value: vol, color: (bar.close >= bar.open ? css('--up', '#26a69a') : css('--down', '#ef5350')) + '80' };
        if (st.vol.length && st.vol[st.vol.length - 1].time === bt) st.vol[st.vol.length - 1] = vb; else st.vol.push(vb);
        volume.update(vb);
      }
      paintLegend(null);
      if (st.inds.length) scheduleInds(1000);
      meter({ live: 'WS', lastTickAt: Date.now() });
    }
    function refreshX() {                                           // X bars of today: rebuilt by the server every 15 s
      var last = st.data[st.data.length - 1], today = istYmd(Date.now() / 1000);
      if (!last || istYmd(last.time) !== today || document.hidden) return;
      var g = st.gen;
      fetchBars({}).then(function (j) {
        if (g !== st.gen || !j.ok || !j.t.length) return;
        var rows = toRows(j); if (rows.c.length < st.data.length) return;
        st.data = rows.c; st.vol = rows.v; paintAll(); paintLegend(null); meter({ live: 'REST 15s (ticks)' });
      }).catch(function () { skipped('X-bar refresh failed (retried in 15 s)'); });
    }
    function refreshTail() {                                        // REST fallback when the WS is quiet
      if (st.hold) return;
      if (isX(st.tf)) return refreshX();
      if (Date.now() - st.lastWs < 60e3 || document.hidden) return;
      var g = st.gen;
      fetchBars({ limit: 5 }).then(function (j) {
        if (g !== st.gen || !j.ok || !j.t.length) return;
        var rows = toRows(j);
        rows.c.forEach(function (b) { if (!st.data.length || b.time >= st.data[st.data.length - 1].time) { if (st.data.length && b.time === st.data[st.data.length - 1].time) st.data[st.data.length - 1] = b; else st.data.push(b); main.update(shapeOne(b)); } });
        rows.v.forEach(function (b) { if (st.vol.length && st.vol[st.vol.length - 1].time === b.time) st.vol[st.vol.length - 1] = b; else if (!st.vol.length || b.time > st.vol[st.vol.length - 1].time) st.vol.push(b); volume.update(b); });
        st.lastMinT = j.lastMinT; st.volBucket = null;
        paintLegend(null);
        meter({ live: 'REST 15s' });
      }).catch(function () { skipped('REST tail refresh failed (retried in 15 s)'); });
    }
    function loadOlder() {
      if (st.hold || st.loadingOlder || !st.more || !st.data.length) return;
      st.loadingOlder = true; var g = st.gen;
      fetchBars(isX(st.tf) ? { to: st.data[0].time } : { to: st.data[0].time, limit: 1500 }).then(function (j) {
        st.loadingOlder = false;
        if (g !== st.gen || !j.ok) return;
        var rows = toRows(j);
        var first = st.data[0].time;
        var olderC = rows.c.filter(function (b) { return b.time < first; }), olderV = rows.v.filter(function (b) { return b.time < first; });
        if (!olderC.length) { st.more = false; return; }
        st.data = olderC.concat(st.data); st.vol = olderV.concat(st.vol);
        if (st.oi && rows.oi) { var k0 = rows.c.length - olderC.length; st.oi = rows.oi.slice(0, rows.c.length).filter(function (_, i) { return rows.c[i].time < first; }).concat(st.oi); void k0; } else st.oi = null;
        paintAll();
        st.more = j.more;
        meter({ bars: st.data.length, olderMs: j._fetchMs });
      }).catch(function () { st.loadingOlder = false; skipped('older history load failed'); });
    }
    chart.timeScale().subscribeVisibleLogicalRangeChange(function (r) { if (r && r.from < 30) loadOlder(); });

    /* ── compare: another symbol on the same chart, both in % from the first visible bar ── */
    function loadCompare(c) {
      return fetchBars({ limit: Math.max(st.data.length, 300) }, c.sym).then(function (j) {
        if (st.dead) return; if (!j.ok) { c.error = j.error || 'ડેટા મળ્યો નથી'; return; }
        c.series.setData(j.t.map(function (t, i) { return { time: t, value: j.c[i] }; }));
      }).catch(function () { c.error = 'load failed'; });
    }
    function addCompare(sym) {
      sym = String(sym || '').trim().toUpperCase(); if (!sym || sym === st.sym || st.compares.some(function (c) { return c.sym === sym; })) return null;
      var color = CMP_COLORS[st.compares.length % CMP_COLORS.length];
      var c = { sym: sym, color: color, series: chart.addSeries(LC.LineSeries, { color: color, lineWidth: 2, priceLineVisible: false, lastValueVisible: true, title: sym }) };
      st.compares.push(c); applyScale(); paintLegend(null);
      return loadCompare(c);
    }
    function clearCompare() { st.compares.forEach(function (c) { chart.removeSeries(c.series); }); st.compares = []; applyScale(); paintLegend(null); }

    /* ── export ── */
    function download(name, href) { var a = document.createElement('a'); a.href = href; a.download = name; document.body.appendChild(a); a.click(); a.remove(); }
    function fileStem() { return (st.label || st.sym || 'chart').replace(/[^A-Za-z0-9_-]+/g, '_') + '_' + st.tf; }
    function exportCsv() {
      var rows = ['time_ist,open,high,low,close,volume'];
      for (var i = 0; i < st.data.length; i++) { var b = st.data[i], v = st.vol[i] && st.vol[i].time === b.time ? st.vol[i].value : ''; rows.push([isDaily(st.tf) ? istYmd(b.time) : istStamp(b.time), b.open, b.high, b.low, b.close, v].join(',')); }
      var url = URL.createObjectURL(new Blob([rows.join('\n')], { type: 'text/csv' }));
      download(fileStem() + '.csv', url); setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
      return rows.length - 1;
    }
    function exportPng() { var cv = chart.takeScreenshot(); download(fileStem() + '.png', cv.toDataURL('image/png')); return true; }

    function load(sym, tf, more) {
      if (more) Object.keys(more).forEach(function (k) { opts[k] = more[k]; });
      st.sym = String(sym || st.sym || 'NIFTY').toUpperCase().trim();
      st.spread = parseSpread(st.sym);
      var t = tf != null ? tf : st.tf != null ? st.tf : 5; st.tf = normTf(t);
      st.label = opts.strike && opts.type ? st.sym + ' ' + opts.strike + ' ' + opts.type : opts.rolling ? st.sym + ' ' + opts.rolling + ' ATM' : st.sym;
      st.gen++;
      var g = st.gen; if (st.unsub) { st.unsub(); st.unsub = null; }
      st.data = []; st.vol = []; st.minutes = {}; st.ha = [];
      chart.applyOptions({ timeScale: { timeVisible: !isDaily(st.tf), secondsVisible: isX(st.tf) } });
      meter({ state: 'loading', symbol: st.sym, tf: st.tf });
      var lim = isX(st.tf) ? {} : { limit: isDaily(st.tf) ? 10000 : (opts.limit || 1500) };
      var getting = st.spread ? Promise.all([fetchBars(lim, st.spread.a), fetchBars(lim, st.spread.b)]).then(function (jj) { var x = spreadJson(st.spread, jj[0], jj[1]); x._fetchMs = Math.max(jj[0]._fetchMs || 0, jj[1]._fetchMs || 0); return x; }) : fetchBars(lim);
      return getting.then(function (j) {
        if (g !== st.gen) return j;
        if (!j.ok) { main.setData([]); volume.setData([]); legend.textContent = ''; meter({ state: 'error', error: j.error || 'ડેટા મળ્યો નથી' }); return j; }
        var p0 = performance.now();
        var rows = toRows(j); st.data = rows.c; st.vol = rows.v; st.oi = rows.oi; st.more = j.more; st.key = j.key; st.lastMinT = j.lastMinT; st.volBucket = null; st.lot = j.resolved && j.resolved.lot || null; st.hold = false;
        paintAll();
        volume.applyOptions({ visible: rows.hasV });
        chart.timeScale().scrollToRealTime();
        st.compares.forEach(loadCompare);
        paintLegend(null);
        var paintMs = Math.round(performance.now() - p0);
        st.xInfo = isX(st.tf) ? { sources: j.sources || [], spec: j.spec || null, note: j.note || null, box: j.box ?? null } : null;
        if (j.key && !isX(st.tf)) st.unsub = wsSub(j.key, applyLive);   // a rolling (backtest) series has no live key; X bars refresh by REST
        if (opts.onLoad) try { opts.onLoad(j); } catch (_) { skipped("caller's onLoad hook"); }
        meter({ state: j.count ? 'ok' : 'empty', symbol: st.sym, tf: st.tf, bars: j.count, fetchMs: j._fetchMs, serverMs: j.timing && j.timing.serverMs,
          dhanCalls: j.timing && j.timing.dhanCalls, paintMs: paintMs, key: j.key, kind: j.kind, adjustments: j.adjustments || null, x: st.xInfo });
        return j;
      }).catch(function (e) { meter({ state: 'error', error: String(e && e.message || e) }); });
    }
    st.poll = setInterval(function () { if (st.key) refreshTail(); }, 15e3);
    if (opts.symbol) load(opts.symbol, opts.tf);
    var api = { load: load, chart: chart, volume: volume, state: st, main: function () { return main; },
      setType: function (t) { setMain(t); paintLegend(null); },
      setScale: function (m) { st.scale = m; applyScale(); },
      addCompare: addCompare, clearCompare: clearCompare,
      setSessionBreaks: function (on) { breaks.setOn(on); },
      exportCsv: exportCsv, exportPng: exportPng,
      repaint: function () { paintAll(); paintLegend(null); },
      setComparesVisible: function (on) { st.compares.forEach(function (c) { c.series.applyOptions({ visible: !!on }); }); },
      loadOlder: function () { loadOlder(); },
      fetchRaw: function (extra) { return fetchBars(extra); },
      optsOf: function () { return opts; },   // same instrument, other params (e.g. tf=1 minutes for replay)
      attachPrimitive: function (pr) { st.prims.push(pr); main.attachPrimitive(pr); },
      detachPrimitive: function (pr) { st.prims = st.prims.filter(function (x) { return x !== pr; }); try { main.detachPrimitive(pr); } catch (e) { skipped('primitive not attached'); } },
      el: el,
      addCustom: addCustom, rerunCustom: rerunCustom,
      setBarColors: function (m) { st.barColors = m && Object.keys(m).length ? m : null; main.setData(shape(st.data)); },
      addIndicator: addIndicator, removeIndicator: removeIndicator, updateIndicator: updateIndicator, indicators: function () { return st.inds; },
      destroy: function () { st.gen++; st.dead = true; clearInterval(st.poll); if (st.unsub) st.unsub(); clearTimeout(st.indTimer); chart.remove(); } };
    return api;   /* gen++: a fetch still in flight for this chart is ignored */
  }
  root.ChartKit = { create: create, bucketOf: bucketOf, haBar: haBar, TYPES: TYPES,
    TFS: [1, 2, 3, 5, 10, 15, 25, 30, 45, 60, 75, 125, 'D', 'W', 'M'] };
})(window);
