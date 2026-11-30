/* public/js/chart-kit/pine-view.js — Pro Chart phase 13: draw a Pine Script's output on a Pro Chart.
 *
 * ChartKitPine.attach(kit, { source, name, inputs, onResult(result), fetchBars(symbol, tf) → Promise<bars> })
 *   → { key, result(), setInputs(inputs), remove() }
 * plot → line / step / histogram / columns / circles / cross / area series (per-bar colours), plotshape / plotchar /
 * plotarrow → series markers, hline → price lines, fill / bgcolor / label / line / box → one canvas layer,
 * table → an HTML box on the chart, barcolor → candle colours, strategy → entry / exit markers + report.
 */
(function (root) {
  'use strict';
  var NS = root.ChartKitPine || (root.ChartKitPine = {});
  var LC = root.LightweightCharts;
  var css = function (c, fb) { var s = NS.cssColor(c); return s || fb || null; };
  var isNa = function (x) { return x === undefined || x === null || (typeof x === 'number' && isNaN(x)); };
  var SIZE = { tiny: 0, small: 0, normal: 1, auto: 1, large: 2, huge: 3 };

  function attach(kit, o) {
    var parsed = NS.parse(o.source || '');
    var st = { parsed: parsed, inputs: o.inputs || {}, others: {}, result: null, key: null, markers: [], priceLines: [], prims: [], table: null, req: null, fetching: {}, layerOverlay: true };
    if (!parsed.ok) { st.result = { ok: false, errors: parsed.errors, inputs: [], plots: [] }; if (o.onResult) o.onResult(st.result); return { key: null, result: function () { return st.result; }, setInputs: function () {}, remove: function () {} }; }
    /* the declaration says overlay or own pane (evaluated without bars) */
    var ov = false;
    try { var d = parsed.decl, named = d.named.overlay; if (named && named.t === 'bool') ov = named.v; else if (d.args[2] && d.args[2].t === 'bool' && d.fn.name !== 'strategy') ov = d.args[2].v; else if (d.args[2] && d.args[2].t === 'bool') ov = d.args[2].v; } catch (e) { ov = false; }
    st.layerOverlay = ov;

    function clearDrawings(api) {
      st.markers.forEach(function (m) { try { m.detach(); } catch (e) { st.lastErr = e.message; } }); st.markers = [];
      st.priceLines.forEach(function (x) { try { x.s.removePriceLine(x.l); } catch (e) { st.lastErr = e.message; } }); st.priceLines = [];
      st.prims.forEach(function (x) { try { if (x.onMain) kit.detachPrimitive(x.p); else x.s.detachPrimitive(x.p); } catch (e) { st.lastErr = e.message; } }); st.prims = [];
      if (st.table) { st.table.remove(); st.table = null; }
      if (st.barcolored) { kit.setBarColors(null); st.barcolored = false; }
      void api;
    }
    function bars(data) { return { t: data.t, o: data.o, h: data.h, l: data.l, c: data.c, v: data.v }; }

    function runLayer(data, api) {
      var r = NS.run(parsed, bars(data), { symbol: kit.state.sym, tf: String(kit.state.tf), inputs: st.inputs, others: st.others, lastConfirmed: false });
      /* request.security on another symbol: fetch it once, then run again */
      var need = null;
      if (!r.ok) r.errors.forEach(function (er) { var m = /request\.security: (\S+) \((\w+)\) નો data/.exec(er.msg); if (m) need = { symbol: m[1], tf: m[2] }; });
      if (need && o.fetchBars && !st.fetching[need.symbol + '|' + need.tf]) {
        st.fetching[need.symbol + '|' + need.tf] = true;
        o.fetchBars(need.symbol, need.tf).then(function (b) { if (b) { st.others[need.symbol + '|' + need.tf] = b; kit.rerunCustom(st.key); } }).catch(function (e) { st.lastErr = e.message; });
      }
      st.result = r;
      clearDrawings(api);
      if (r.ok) render(r, data, api);
      if (o.onResult) o.onResult(r);
    }

    function render(r, data, api) {
      var n = data.t.length, keep = {};
      var timeAt = function (i) { return i >= 0 && i < n ? data.t[i] : null; };
      var anchor = null;
      /* plots */
      r.plots.forEach(function (p, pi) {
        if (p.display === 'none') return;
        var key = 'p' + pi; keep[key] = true;
        if (p.kind === 'candle') {
          var cs = api.series(key, 'candle', { title: p.title });
          cs.setData(p.vals.map(function (v, i) { return v && !v.some(isNaN) ? { time: data.t[i], open: v[0], high: v[1], low: v[2], close: v[3], color: css(p.cols[i]) || undefined } : { time: data.t[i] }; }));
          if (!anchor) anchor = cs; return;
        }
        var style = p.style, defCol = '#2962ff';
        var kind = style === 'histogram' || style === 'columns' ? 'histogram' : style === 'area' ? 'area' : 'line';
        var opt = { title: p.title, lastValueVisible: true };
        if (kind === 'line') Object.assign(opt, { color: css(firstColor(p.cols)) || defCol, lineWidth: Math.max(1, Math.min(4, p.linewidth)), lineType: style === 'stepline' ? LC.LineType.WithSteps : LC.LineType.Simple,
          lineVisible: style !== 'circles' && style !== 'cross', pointMarkersVisible: style === 'circles' || style === 'cross', pointMarkersRadius: style === 'circles' ? 2 + p.linewidth / 2 : undefined });
        if (kind === 'histogram') Object.assign(opt, { color: css(firstColor(p.cols)) || defCol, base: p.histbase || 0 });
        if (kind === 'area') { var ac = css(firstColor(p.cols)) || defCol; Object.assign(opt, { lineColor: ac, topColor: ac.replace(/[\d.]+\)$/, '0.35)'), bottomColor: ac.replace(/[\d.]+\)$/, '0.02)'), lineWidth: p.linewidth }); }
        var s = api.series(key, kind, opt);
        var pts = [];
        for (var i = 0; i < n; i++) {
          var t = timeAt(i + p.offset); if (t === null) continue;
          var v = p.vals[i], c = p.cols[i];
          if (isNa(v) || c === null) { if (style !== 'line' || kind !== 'line') pts.push({ time: t }); continue; }   /* style_line joins over na (TradingView), the others break */
          var pt = { time: t, value: v }; var cc = css(c); if (cc) pt.color = cc;
          pts.push(pt);
        }
        s.setData(pts);
        if (!anchor) anchor = s;
      });
      api.keys().forEach(function (k) { if (!keep[k] && k !== 'anchor') api.dropSeries(k); });
      var target = st.layerOverlay ? api.main() : anchor;
      if (!target) { target = api.series('anchor', 'line', { visible: true, color: 'rgba(0,0,0,0)', lineWidth: 1, crosshairMarkerVisible: false }); target.setData(data.t.map(function (t) { return { time: t }; })); }
      else if (api.keys().indexOf('anchor') >= 0 && anchor) api.dropSeries('anchor');
      /* hlines */
      r.hlines.forEach(function (h) {
        if (h.display === 'none' || isNa(h.price)) return;
        var l = target.createPriceLine({ price: h.price, color: css(h.color, '#787B86'), lineWidth: Math.max(1, h.width), lineStyle: h.style === 'solid' ? 0 : h.style === 'dotted' ? 1 : 2, axisLabelVisible: false, title: h.title || '' });
        st.priceLines.push({ s: target, l: l });
      });
      /* shapes → markers */
      var mk = [];
      r.shapes.forEach(function (sh) {
        if (sh.display === 'none') return;
        for (var i = 0; i < n; i++) {
          var v = sh.vals[i], t = timeAt(i + sh.offset); if (t === null) continue;
          if (sh.kind === 'arrow') { if (isNa(v) || v === 0) continue; mk.push({ time: t, position: v > 0 ? 'belowBar' : 'aboveBar', shape: v > 0 ? 'arrowUp' : 'arrowDown', color: css(sh.cols[i], v > 0 ? '#26a69a' : '#ef5350'), size: 1 }); continue; }
          if (!(v === true || (sh.location === 'absolute' && !isNa(v) && v !== false))) continue;
          var loc = sh.location, pos = loc === 'belowbar' || loc === 'bottom' ? 'belowBar' : loc === 'absolute' ? 'atPriceMiddle' : 'aboveBar';
          var stl = sh.kind === 'char' ? 'circle' : sh.style, shp = /up$/.test(stl) ? 'arrowUp' : /down$/.test(stl) ? 'arrowDown' : stl === 'square' || stl === 'diamond' || stl === 'flag' ? 'square' : 'circle';
          var txt = sh.kind === 'char' ? (sh.char || '') + (sh.texts[i] ? ' ' + sh.texts[i] : '') : (sh.texts[i] !== undefined ? sh.texts[i] : sh.text) || '';
          var m = { time: t, position: pos, shape: shp, color: css(sh.cols[i], '#2196F3'), text: String(txt || '').replace(/\\n/g, '\n'), size: SIZE[sh.size] !== undefined ? SIZE[sh.size] : 1 };
          if (pos === 'atPriceMiddle') m.price = v;
          mk.push(m);
        }
      });
      /* strategy trades */
      if (r.strategy) {
        r.strategy.list.forEach(function (tr) {
          var ti = timeAt(tr.entryBar), te = timeAt(tr.exitBar);
          if (ti !== null) mk.push({ time: ti, position: tr.dir > 0 ? 'belowBar' : 'aboveBar', shape: tr.dir > 0 ? 'arrowUp' : 'arrowDown', color: tr.dir > 0 ? '#2962ff' : '#e040fb', text: tr.entryId + ' ' + (tr.dir > 0 ? 'Long' : 'Short'), size: 1 });
          if (te !== null) mk.push({ time: te, position: tr.dir > 0 ? 'aboveBar' : 'belowBar', shape: 'circle', color: tr.pnl >= 0 ? '#26a69a' : '#ef5350', text: (tr.pnl >= 0 ? '+' : '') + Math.round(tr.pnl), size: 0 });
        });
        r.strategy.openTrades.forEach(function (tr) { var ti = timeAt(tr.bar); if (ti !== null) mk.push({ time: ti, position: tr.dir > 0 ? 'belowBar' : 'aboveBar', shape: tr.dir > 0 ? 'arrowUp' : 'arrowDown', color: '#f6c343', text: tr.id + ' (open)', size: 1 }); });
      }
      if (mk.length && LC.createSeriesMarkers) { mk.sort(function (a, b) { return a.time - b.time; }); st.markers.push(LC.createSeriesMarkers(target, mk)); }
      /* barcolor */
      var bcm = {}, anyBc = false;
      r.barcolor.forEach(function (c, i) { if (c && i < n) { bcm[data.t[i]] = css(c); anyBc = true; } });
      if (anyBc && st.layerOverlay) { kit.setBarColors(bcm); st.barcolored = true; }
      /* canvas layer: bgcolor, fill, labels, lines, boxes */
      if (r.bg.length || r.fills.length || r.labels.length || r.lines.length || r.boxes.length) {
        var prim = makeLayer(r, data, api, target);
        if (st.layerOverlay) { kit.attachPrimitive(prim); st.prims.push({ p: prim, onMain: true }); }
        else { target.attachPrimitive(prim); st.prims.push({ p: prim, s: target }); }
      }
      /* tables */
      var tbl = r.tables.filter(function (t) { return !t.deleted; });
      if (tbl.length) st.table = makeTables(tbl);
    }
    function firstColor(cols) { for (var i = cols.length - 1; i >= 0; i--) if (cols[i]) return cols[i]; return null; }

    function makeLayer(r, data, api, target) {
      var chart = kit.chart, req = null, n = data.t.length;
      var idxOfTime = function (ms) { var t = ms / 1000, lo = 0, hi = n - 1; while (lo < hi) { var mid = (lo + hi) >> 1; if (data.t[mid] < t) lo = mid + 1; else hi = mid; } return lo; };
      var X = function (x, xloc) { var ts = chart.timeScale(); var li = xloc === 'bar_time' ? idxOfTime(x) : x; return ts.logicalToCoordinate(li); };
      var series = target;
      var Y = function (p) { return series.priceToCoordinate(p); };
      var plotById = {}; r.plots.forEach(function (p) { plotById[p.id] = p; });
      var hlineById = {}; r.hlines.forEach(function (h) { hlineById[h.id] = h; });
      function draw(ctx, w, h) {
        var ts = chart.timeScale(), sp = ts.options().barSpacing || 6, vr = ts.getVisibleLogicalRange();
        var from = vr ? Math.max(0, Math.floor(vr.from) - 1) : 0, to = vr ? Math.min(n - 1, Math.ceil(vr.to) + 1) : n - 1;
        /* bgcolor */
        r.bg.forEach(function (bg) { for (var i = from; i <= to; i++) { var c = bg.cols[i - bg.offset]; if (!c) continue; var x = ts.logicalToCoordinate(i); if (x === null) continue; ctx.fillStyle = css(c); ctx.fillRect(x - sp / 2, 0, sp + 0.5, h); } });
        /* fill between two plots / hlines */
        r.fills.forEach(function (f) {
          var A = f.a && (plotById[f.a._plot] || hlineById[f.a._hline]), B = f.b && (plotById[f.b._plot] || hlineById[f.b._hline]); if (!A || !B) return;
          var val = function (P, i) { return P.vals ? P.vals[i] : P.price; };
          for (var i = from; i < to; i++) {
            var c = f.cols[i]; if (!c) continue;
            var a0 = val(A, i), a1 = val(A, i + 1), b0 = val(B, i), b1 = val(B, i + 1); if ([a0, a1, b0, b1].some(isNa)) continue;
            var x0 = ts.logicalToCoordinate(i), x1 = ts.logicalToCoordinate(i + 1); if (x0 === null || x1 === null) continue;
            ctx.fillStyle = css(c); ctx.beginPath(); ctx.moveTo(x0, Y(a0)); ctx.lineTo(x1, Y(a1)); ctx.lineTo(x1, Y(b1)); ctx.lineTo(x0, Y(b0)); ctx.closePath(); ctx.fill();
          }
        });
        /* boxes */
        r.boxes.forEach(function (b) { if (b.deleted) return; var x1 = X(b.left, b.xloc), x2 = X(b.right, b.xloc), y1 = Y(b.top), y2 = Y(b.bottom); if ([x1, x2, y1, y2].some(function (v) { return v === null; })) return; if (b.extend === 'right' || b.extend === 'both') x2 = w; if (b.extend === 'left' || b.extend === 'both') x1 = 0; ctx.fillStyle = css(b.bgcolor, 'rgba(33,150,243,.2)'); ctx.fillRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1)); ctx.strokeStyle = css(b.border_color, '#2196F3'); ctx.lineWidth = b.border_width; ctx.strokeRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1)); if (b.text) { ctx.fillStyle = css(b.text_color, '#fff'); ctx.font = '11px sans-serif'; ctx.textAlign = 'center'; ctx.fillText(b.text, (x1 + x2) / 2, (y1 + y2) / 2); } });
        /* lines */
        r.lines.forEach(function (l) {
          if (l.deleted) return; var x1 = X(l.x1, l.xloc), x2 = X(l.x2, l.xloc), y1 = Y(l.y1), y2 = Y(l.y2); if ([x1, x2, y1, y2].some(function (v) { return v === null; })) return;
          if (l.extend !== 'none' && x2 !== x1) { var k = (y2 - y1) / (x2 - x1); if (l.extend === 'right' || l.extend === 'both') { y2 = y2 + k * (w - x2); x2 = w; } if (l.extend === 'left' || l.extend === 'both') { y1 = y1 - k * x1; x1 = 0; } }
          ctx.strokeStyle = css(l.color, '#2196F3'); ctx.lineWidth = l.width; ctx.setLineDash(l.style === 'dashed' ? [6, 4] : l.style === 'dotted' ? [2, 3] : []); ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); ctx.setLineDash([]);
        });
        /* labels */
        r.labels.forEach(function (lb) {
          if (lb.deleted || !lb.text && lb.style === 'none') return;
          var li = lb.xloc === 'bar_time' ? idxOfTime(lb.x) : lb.x, x = ts.logicalToCoordinate(li); if (x === null) return;
          var price = lb.yloc === 'abovebar' ? data.h[li] : lb.yloc === 'belowbar' ? data.l[li] : lb.y, y = Y(price); if (y === null || isNa(price)) return;
          ctx.font = '600 11px sans-serif'; var lines = String(lb.text).split('\n'), tw = Math.max.apply(null, lines.map(function (s) { return ctx.measureText(s).width; })) + 10, th = lines.length * 13 + 6;
          var up = lb.style === 'label_up' || lb.yloc === 'belowbar', bx = x - tw / 2, by = up ? y + 6 : y - 6 - th;
          if (lb.style === 'label_left') { bx = x + 6; by = y - th / 2; } if (lb.style === 'label_right') { bx = x - 6 - tw; by = y - th / 2; } if (lb.style === 'label_center') { by = y - th / 2; }
          if (lb.style !== 'none') { ctx.fillStyle = css(lb.color, '#2196F3'); ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(bx, by, tw, th, 3); else ctx.rect(bx, by, tw, th); ctx.fill();
            ctx.beginPath(); if (up) { ctx.moveTo(x - 5, by); ctx.lineTo(x + 5, by); ctx.lineTo(x, y); } else if (lb.style === 'label_down') { ctx.moveTo(x - 5, by + th); ctx.lineTo(x + 5, by + th); ctx.lineTo(x, y); } ctx.fill(); }
          ctx.fillStyle = css(lb.textcolor, '#fff'); ctx.textAlign = 'center'; ctx.textBaseline = 'top';
          lines.forEach(function (s, k) { ctx.fillText(s, bx + tw / 2, by + 3 + k * 13); });
          ctx.textBaseline = 'alphabetic';
        });
        ctx.textAlign = 'left';
      }
      var renderer = { draw: function (target2) { target2.useMediaCoordinateSpace(function (sc) { sc.context.save(); try { draw(sc.context, sc.mediaSize.width, sc.mediaSize.height); } catch (e) { st.lastErr = e.message; } sc.context.restore(); }); } };
      var bgView = { renderer: function () { return renderer; }, zOrder: function () { return 'bottom'; } };
      return { paneViews: function () { return [bgView]; }, updateAllViews: function () {}, attached: function (p) { req = p.requestUpdate; }, detached: function () { req = null; } };
    }

    function makeTables(tbls) {
      var wrap = document.createElement('div'); wrap.className = 'pine-tables';
      wrap.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:4';
      tbls.forEach(function (t) {
        var pos = String(t.position || 'top_right').split('_'), box = document.createElement('table');
        box.setAttribute('data-no-tools', '');
        var v = pos[0] === 'top' ? 'top:28px' : pos[0] === 'bottom' ? 'bottom:28px' : 'top:50%;transform:translateY(-50%)';
        var hz = pos[1] === 'left' ? 'left:8px' : pos[1] === 'right' ? 'right:70px' : 'left:50%;transform:translateX(-50%)';
        box.style.cssText = 'position:absolute;' + v + ';' + hz + ';border-collapse:collapse;font:600 11px/1.3 sans-serif;pointer-events:auto;background:' + (css(t.bgcolor) || 'transparent') + ';' + (t.frame_width ? 'border:' + t.frame_width + 'px solid ' + (css(t.frame_color) || '#555') + ';' : '');
        var html = '';
        for (var rI = 0; rI < t.rows; rI++) {
          var row = '', any = false;
          for (var cI = 0; cI < t.columns; cI++) {
            var c = t.cells[cI + ',' + rI];
            if (c) any = true;
            var sz = c && c.text_size === 'tiny' ? '9px' : c && c.text_size === 'small' ? '10px' : c && c.text_size === 'large' ? '14px' : c && c.text_size === 'huge' ? '18px' : '11px';
            row += '<td style="padding:2px 6px;font-size:' + sz + ';text-align:' + (c && c.text_halign ? c.text_halign : 'center') + ';color:' + (c && css(c.text_color) || '#ddd') + ';background:' + (c && css(c.bgcolor) || 'transparent') + ';' + (t.border_width ? 'border:' + t.border_width + 'px solid ' + (css(t.border_color) || '#444') + ';' : '') + '">' + (c ? escH(c.text).replace(/\n/g, '<br>') : '') + '</td>';
          }
          if (any) html += '<tr>' + row + '</tr>';
        }
        box.innerHTML = html; wrap.appendChild(box);
      });
      var host = kit.el; if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
      host.appendChild(wrap);
      return wrap;
    }
    function escH(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]; }); }

    st.key = kit.addCustom({ name: o.name || (parsed.decl && 'Pine'), overlay: ov, run: runLayer, dispose: clearDrawings });
    return {
      key: st.key, parsed: parsed, overlay: ov,
      result: function () { return st.result; },
      setInputs: function (inp) { st.inputs = inp || {}; kit.rerunCustom(st.key); },
      remove: function () { kit.removeIndicator(st.key); },
    };
  }
  NS.attach = attach;
})(typeof globalThis !== 'undefined' ? globalThis : typeof self !== 'undefined' ? self : this);
