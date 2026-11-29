/* chart-kit/drawings.js — Pro Chart drawing tools (phase 3, docs/CHART-KIT-PLAN-2026-11-29.md).
 *   ChartKitDraw.attach(kit, { storageKey, onChange }) → { setTool(t), tool(), clear(), deleteSelected(), setHidden(b), setLocked(b),
 *     setMagnet(b), autoFib(), list(), load(key) }
 * Tools: trend, ray, hline, vline, rect, channel (3 clicks), fib, fibext, arrow, text, measure, long, short.
 * A drawing is stored as points { t (bar time, s), p (price) } — so it stays on the same candles when you zoom / scroll /
 * change the timeframe of the same day range. Saved per symbol in localStorage. Read only: drawings never place an order. */
(function (root) {
  'use strict';
  var TOOLS = {
    trend: { n: 2, name: 'Trend line' }, ray: { n: 2, name: 'Ray' }, hline: { n: 1, name: 'Horizontal line' }, vline: { n: 1, name: 'Vertical line' },
    rect: { n: 2, name: 'Rectangle' }, channel: { n: 3, name: 'Parallel channel' }, fib: { n: 2, name: 'Fib retracement' }, fibext: { n: 3, name: 'Fib extension' },
    arrow: { n: 2, name: 'Arrow' }, text: { n: 1, name: 'Text / note' }, measure: { n: 2, name: 'Price / date range' },
    long: { n: 2, name: 'Long position' }, short: { n: 2, name: 'Short position' },
  };
  var FIB = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
  var FIBX = [0, 0.618, 1, 1.272, 1.618, 2, 2.618];
  function css(n, fb) { try { var v = getComputedStyle(document.documentElement).getPropertyValue(n).trim(); return v || fb; } catch (_) { return fb; } }
  function load(key) { try { var x = JSON.parse(localStorage.getItem(key) || '[]'); return Array.isArray(x) ? x : []; } catch (_) { return []; } }
  // Private mode / quota full: drawings last until reload; the reason is kept (root.ChartKitDrawSaveError) instead of lost.
  function save(key, list) { try { localStorage.setItem(key, JSON.stringify(list)); root.ChartKitDrawSaveError = null; } catch (e) { root.ChartKitDrawSaveError = 'save skipped: ' + String(e && e.message || e); } }
  function distSeg(px, py, x1, y1, x2, y2) { var dx = x2 - x1, dy = y2 - y1, L = dx * dx + dy * dy, t = L ? ((px - x1) * dx + (py - y1) * dy) / L : 0; t = Math.max(0, Math.min(1, t)); var x = x1 + t * dx, y = y1 + t * dy; return Math.hypot(px - x, py - y); }
  var fmt = function (v) { return v == null ? '' : Math.abs(v) >= 1000 ? v.toFixed(1) : v.toFixed(2); };

  function attach(kit, opts) {
    opts = opts || {};
    var chart = kit.chart, st = kit.state;
    var S = { lastClickAt: 0, key: opts.storageKey || 'pc.draw', list: [], tool: null, pts: [], hover: null, sel: -1, hidden: false, locked: false, magnet: true, req: null };
    S.list = load(S.key);
    function persist() { save(S.key, S.list); if (opts.onChange) opts.onChange(S.list.length); }
    var X = function (t) { return chart.timeScale().timeToCoordinate(t); };
    var Y = function (p) { var m = kit.main(); return m ? m.priceToCoordinate(p) : null; };
    var P = function (y) { var m = kit.main(); return m ? m.coordinateToPrice(y) : null; };
    function snap(t, p) {
      if (!S.magnet || !st.data.length) return p;
      var b = null; for (var i = st.data.length - 1; i >= 0; i--) if (st.data[i].time === t) { b = st.data[i]; break; }
      if (!b) return p;
      var c = [b.open, b.high, b.low, b.close], best = p, bd = Infinity;
      for (var k = 0; k < 4; k++) { var dy = Math.abs((Y(c[k]) || 0) - (Y(p) || 0)); if (dy < bd) { bd = dy; best = c[k]; } }
      return bd <= 12 ? best : p;
    }
    function barsBetween(t1, t2) { var a = 0, b = 0; st.data.forEach(function (x, i) { if (x.time === t1) a = i; if (x.time === t2) b = i; }); return Math.abs(b - a); }

    /* ── rendering (media coordinates = CSS pixels) ── */
    function drawOne(ctx, d, w, h, selected, preview) {
      var pts = d.pts.map(function (q) { return { x: X(q.t), y: Y(q.p), p: q.p, t: q.t }; });
      if (pts.some(function (q) { return q.y == null; })) return;
      var col = d.color || css('--accent', '#2962ff'), up = css('--up', '#26a69a'), dn = css('--down', '#ef5350');
      ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = selected ? 2.5 : 1.5; ctx.setLineDash(preview ? [5, 4] : []);
      ctx.font = '11px system-ui, sans-serif';
      var a = pts[0], b = pts[1], c = pts[2];
      var line = function (x1, y1, x2, y2) { ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); };
      var label = function (txt, x, y, bg) { var tw = ctx.measureText(txt).width + 8; ctx.save(); ctx.fillStyle = bg || 'rgba(0,0,0,.65)'; ctx.fillRect(x, y - 12, tw, 15); ctx.fillStyle = '#fff'; ctx.fillText(txt, x + 4, y); ctx.restore(); };
      switch (d.type) {
        case 'hline': ctx.setLineDash([6, 4]); line(0, a.y, w, a.y); label(fmt(a.p), w - 70, a.y - 2, col); break;
        case 'vline': if (a.x != null) { ctx.setLineDash([6, 4]); line(a.x, 0, a.x, h); } break;
        case 'trend': case 'arrow':
          if (a.x == null || !b || b.x == null) break; line(a.x, a.y, b.x, b.y);
          if (d.type === 'arrow') { var ang = Math.atan2(b.y - a.y, b.x - a.x), L = 10; ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(b.x - L * Math.cos(ang - 0.4), b.y - L * Math.sin(ang - 0.4)); ctx.lineTo(b.x - L * Math.cos(ang + 0.4), b.y - L * Math.sin(ang + 0.4)); ctx.closePath(); ctx.fill(); }
          break;
        case 'ray':
          if (a.x == null || !b || b.x == null || b.x === a.x) break;
          var k = (b.y - a.y) / (b.x - a.x), xe = b.x > a.x ? w : 0; line(a.x, a.y, xe, a.y + k * (xe - a.x)); break;
        case 'rect':
          if (a.x == null || !b || b.x == null) break; ctx.save(); ctx.globalAlpha = 0.15; ctx.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y)); ctx.restore(); ctx.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y)); break;
        case 'channel':
          if (a.x == null || !b || b.x == null) break; line(a.x, a.y, b.x, b.y);
          if (c && c.x != null) { var off = c.y - (a.y + (b.y - a.y) * ((c.x - a.x) / ((b.x - a.x) || 1))); line(a.x, a.y + off, b.x, b.y + off); ctx.save(); ctx.globalAlpha = 0.1; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(b.x, b.y + off); ctx.lineTo(a.x, a.y + off); ctx.closePath(); ctx.fill(); ctx.restore(); }
          break;
        case 'fib': case 'fibext':
          if (a.x == null || !b || b.x == null) break;
          var lv = d.type === 'fib' ? FIB : FIBX, base = d.type === 'fib' ? b.p : (c ? c.p : b.p), range = d.type === 'fib' ? a.p - b.p : b.p - a.p;
          if (d.type === 'fibext' && !c) { line(a.x, a.y, b.x, b.y); break; }
          var x0 = Math.min(a.x, b.x, c && c.x != null ? c.x : a.x), x1 = w;
          lv.forEach(function (r, i) {
            var price = d.type === 'fib' ? base + range * r : base + range * r, y = Y(price); if (y == null) return;
            ctx.save(); ctx.globalAlpha = i % 2 ? 0.06 : 0.1; var y2 = Y(d.type === 'fib' ? base + range * (lv[i + 1] == null ? r : lv[i + 1]) : base + range * (lv[i + 1] == null ? r : lv[i + 1]));
            if (y2 != null) ctx.fillRect(x0, Math.min(y, y2), x1 - x0, Math.abs(y2 - y)); ctx.restore();
            line(x0, y, x1, y); label(r + ' · ' + fmt(price), x0 + 2, y - 2);
          });
          ctx.setLineDash([3, 3]); line(a.x, a.y, b.x, b.y); break;
        case 'text': if (a.x != null) { ctx.save(); ctx.font = '12px system-ui, sans-serif'; label(d.text || 'note', a.x, a.y, col); ctx.restore(); } break;
        case 'measure':
          if (a.x == null || !b || b.x == null) break;
          var upm = b.p >= a.p; ctx.save(); ctx.globalAlpha = 0.18; ctx.fillStyle = upm ? up : dn; ctx.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y)); ctx.restore();
          var dp = b.p - a.p, pc = a.p ? 100 * dp / a.p : 0, nb = barsBetween(a.t, b.t);
          label((dp >= 0 ? '+' : '') + fmt(dp) + ' (' + (pc >= 0 ? '+' : '') + pc.toFixed(2) + '%) · ' + nb + ' bars', Math.min(a.x, b.x), Math.min(a.y, b.y) - 4, upm ? up : dn);
          break;
        case 'long': case 'short':
          if (a.x == null || !b || b.x == null) break;
          var isL = d.type === 'long', entry = a.p, target = b.p, stop = entry - (target - entry) / 2;
          if ((isL && target <= entry) || (!isL && target >= entry)) { target = isL ? entry * 1.02 : entry * 0.98; stop = isL ? entry * 0.99 : entry * 1.01; }
          var xl = Math.min(a.x, b.x), xr = Math.max(a.x, b.x) + 1, ye = Y(entry), yt = Y(target), ys = Y(stop);
          if (ye == null || yt == null || ys == null) break;
          ctx.save(); ctx.globalAlpha = 0.2; ctx.fillStyle = up; ctx.fillRect(xl, Math.min(ye, yt), xr - xl, Math.abs(yt - ye)); ctx.fillStyle = dn; ctx.fillRect(xl, Math.min(ye, ys), xr - xl, Math.abs(ys - ye)); ctx.restore();
          ctx.strokeStyle = css('--text', '#ddd'); line(xl, ye, xr, ye);
          var rr = Math.abs(target - entry) / (Math.abs(entry - stop) || 1);
          label((isL ? 'LONG ' : 'SHORT ') + fmt(entry) + ' · target ' + fmt(target) + ' (' + (100 * (target / entry - 1)).toFixed(2) + '%) · stop ' + fmt(stop) + ' · R:R ' + rr.toFixed(2), xl, Math.min(ye, yt, ys) - 4, isL ? up : dn);
          break;
      }
      if (selected) { ctx.setLineDash([]); pts.forEach(function (q) { if (q.x == null) return; ctx.beginPath(); ctx.arc(q.x, q.y, 4, 0, Math.PI * 2); ctx.fillStyle = css('--panel', '#111'); ctx.fill(); ctx.strokeStyle = col; ctx.stroke(); }); }
    }
    var renderer = { draw: function (target) {
      target.useMediaCoordinateSpace(function (scope) {
        var ctx = scope.context, w = scope.mediaSize.width, h = scope.mediaSize.height;
        ctx.save();
        if (!S.hidden) S.list.forEach(function (d, i) { drawOne(ctx, d, w, h, i === S.sel, false); });
        if (S.tool && S.pts.length && S.hover) drawOne(ctx, { type: S.tool, pts: S.pts.concat([S.hover]), color: css('--amber', '#f6c343') }, w, h, false, true);
        ctx.restore();
      });
    } };
    var view = { renderer: function () { return renderer; }, zOrder: function () { return 'top'; } };
    var prim = { paneViews: function () { return [view]; }, updateAllViews: function () {}, attached: function (p) { S.req = p.requestUpdate; }, detached: function () { S.req = null; } };
    kit.attachPrimitive(prim);
    var redraw = function () { if (S.req) S.req(); };

    /* ── interaction ── */
    function hit(x, y) {
      var best = -1, bd = 7;
      S.list.forEach(function (d, i) {
        var p = d.pts.map(function (q) { return { x: X(q.t), y: Y(q.p) }; });
        if (p.some(function (q) { return q.y == null; })) return;
        var dd = Infinity;
        if (d.type === 'hline') dd = Math.abs(y - p[0].y);
        else if (d.type === 'vline') dd = p[0].x == null ? Infinity : Math.abs(x - p[0].x);
        else if (d.type === 'text') dd = p[0].x == null ? Infinity : (x >= p[0].x - 2 && x <= p[0].x + 120 && Math.abs(y - p[0].y + 4) < 10 ? 0 : Infinity);
        else if (p.length >= 2 && p[0].x != null && p[1].x != null) {
          if (d.type === 'rect' || d.type === 'measure' || d.type === 'long' || d.type === 'short' || d.type === 'fib' || d.type === 'fibext') {
            var x1 = Math.min(p[0].x, p[1].x), x2 = Math.max(p[0].x, p[1].x), y1 = Math.min(p[0].y, p[1].y), y2 = Math.max(p[0].y, p[1].y);
            dd = x >= x1 - 4 && x <= (d.type.indexOf('fib') === 0 ? 1e9 : x2 + 4) && y >= y1 - 4 && y <= y2 + 4 ? 0 : Infinity;
          } else dd = distSeg(x, y, p[0].x, p[0].y, p[1].x, p[1].y);
        }
        if (dd < bd) { bd = dd; best = i; }
      });
      return best;
    }
    /* Clicks are read from the DOM, not chart.subscribeClick: the chart swallows a 2nd click that comes within ~0.4 s
       (measured 29-11 — a quick trend line lost its 2nd point). A press that moved more than 5 px is a pan, not a click. */
    var down = null, el = kit.el;
    function localPoint(e) { var r = el.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
    function onDown(e) { if (e.button !== 0) return; down = localPoint(e); }
    function onUp(e) {
      if (e.button !== 0 || !down) return;
      var pt = localPoint(e), moved = Math.hypot(pt.x - down.x, pt.y - down.y) > 5; down = null;
      if (moved) return;
      var h0 = null; try { h0 = chart.panes()[0].getHeight(); } catch (_) { h0 = null; }
      if (h0 != null && pt.y > h0) return;                                 // a click in a lower (indicator / volume) pane
      onClick({ point: pt, time: chart.timeScale().coordinateToTime(pt.x) });
    }
    el.addEventListener('pointerdown', onDown, true);
    el.addEventListener('pointerup', onUp, true);
    function onClick(param) {
      S.lastClickAt = Date.now();
      if (!param || !param.point) return;
      if (!S.tool) { if (!S.locked) { S.sel = hit(param.point.x, param.point.y); redraw(); if (opts.onSelect) opts.onSelect(S.sel >= 0 ? S.list[S.sel] : null); } return; }
      if (param.time == null) return;                              // a point must sit on a bar
      var price = P(param.point.y); if (price == null) return;
      S.pts.push({ t: param.time, p: snap(param.time, price) });
      if (S.pts.length >= TOOLS[S.tool].n) {
        var d = { type: S.tool, pts: S.pts.slice(), id: Date.now().toString(36) };
        if (S.tool === 'text') { d.text = (opts.askText ? opts.askText() : '') || 'note'; }
        S.list.push(d); S.pts = []; S.hover = null; S.sel = S.list.length - 1;
        if (!opts.sticky) S.tool = null;
        persist(); if (opts.onTool) opts.onTool(S.tool);
      }
      redraw();
    }
    chart.subscribeCrosshairMove(function (param) {
      if (!S.tool || !S.pts.length || !param || !param.point || param.time == null) return;
      var pr = P(param.point.y); if (pr == null) return;
      S.hover = { t: param.time, p: snap(param.time, pr) }; redraw();
    });
    function onKey(e) {
      var tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (e.key === 'Escape') { S.tool = null; S.pts = []; S.hover = null; S.sel = -1; redraw(); if (opts.onTool) opts.onTool(null); }
      if ((e.key === 'Delete' || e.key === 'Backspace') && S.sel >= 0 && !S.locked) { S.list.splice(S.sel, 1); S.sel = -1; persist(); redraw(); }
    }
    document.addEventListener('keydown', onKey);

    /* auto Fib: the highest high and lowest low of the bars on screen, drawn from the earlier extreme to the later one */
    function autoFib() {
      var r = chart.timeScale().getVisibleLogicalRange(), d = st.data; if (!d.length) return false;
      var a = Math.max(0, Math.floor(r ? r.from : 0)), b = Math.min(d.length - 1, Math.ceil(r ? r.to : d.length - 1));
      var hi = a, lo = a; for (var i = a; i <= b; i++) { if (d[i].high > d[hi].high) hi = i; if (d[i].low < d[lo].low) lo = i; }
      if (hi === lo) return false;
      var first = Math.min(hi, lo), second = Math.max(hi, lo);
      var p1 = first === hi ? d[hi].high : d[lo].low, p2 = second === hi ? d[hi].high : d[lo].low;
      S.list.push({ type: 'fib', pts: [{ t: d[first].time, p: p1 }, { t: d[second].time, p: p2 }], id: Date.now().toString(36), auto: true });
      persist(); redraw(); return true;
    }
    return {
      setTool: function (t) { S.tool = TOOLS[t] ? t : null; S.pts = []; S.hover = null; redraw(); },
      tool: function () { return S.tool; },
      clear: function () { if (S.locked) return; S.list = []; S.sel = -1; persist(); redraw(); },
      deleteSelected: function () { if (S.sel >= 0 && !S.locked) { S.list.splice(S.sel, 1); S.sel = -1; persist(); redraw(); } },
      setHidden: function (b) { S.hidden = !!b; redraw(); }, setLocked: function (b) { S.locked = !!b; if (b) S.sel = -1; redraw(); }, setMagnet: function (b) { S.magnet = !!b; },
      autoFib: autoFib, list: function () { return S.list; },
      load: function (key) { S.key = key; S.list = load(key); S.sel = -1; S.pts = []; redraw(); if (opts.onChange) opts.onChange(S.list.length); },
      destroy: function () { document.removeEventListener('keydown', onKey); el.removeEventListener('pointerdown', onDown, true); el.removeEventListener('pointerup', onUp, true); },
    };
  }
  root.ChartKitDraw = { attach: attach, TOOLS: TOOLS, FIB: FIB };
})(window);
