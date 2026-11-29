/* public/js/chart-kit/orderflow.js — Pro Chart phase 7: Volume Profile, TPO and Footprint / Delta (docs/CHART-KIT-PLAN-2026-11-29.md).
 *
 * ChartKitFlow.attach(kit, { onInfo }) → { setVP('off'|'visible'|'session'|'fixed'), setFixed(t1, t2), setTPO(on), setFootprint(on), info() }
 *   Volume profile + TPO are built in the page from the chart's own bars (a bar's volume is spread evenly over its
 *   high–low: an ESTIMATE, labelled). Footprint / delta come from the server's tick archive (/api/chart-kit/orderflow):
 *   side per packet by quote rule, else tick rule — APPROXIMATE (Dhan does not send the aggressor side).
 *   Pure helpers (volumeProfile, valueArea, tpo) are exported for tests.
 */
(function (root) {
  'use strict';
  var css = function (n, d) { try { var v = getComputedStyle(document.documentElement).getPropertyValue(n).trim(); return v || d; } catch (_) { return d; } };
  var LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

  /** bars [{time,open,high,low,close}] + vol by time → { lo, hi, step, bins:[vol], poc, vaLo, vaHi, total } (bins low→high) */
  function volumeProfile(bars, volOf, nBins) {
    nBins = nBins || 40;
    var lo = Infinity, hi = -Infinity, i, j;
    for (i = 0; i < bars.length; i++) { if (bars[i].low < lo) lo = bars[i].low; if (bars[i].high > hi) hi = bars[i].high; }
    if (!(hi > lo)) return null;
    var step = (hi - lo) / nBins, bins = new Array(nBins).fill(0), total = 0;
    for (i = 0; i < bars.length; i++) {
      var b = bars[i], v = volOf(b.time); if (!(v > 0)) continue;
      var a = Math.max(0, Math.min(nBins - 1, Math.floor((b.low - lo) / step))), z = Math.max(0, Math.min(nBins - 1, Math.floor((b.high - lo) / step)));
      var share = v / (z - a + 1);
      for (j = a; j <= z; j++) bins[j] += share;
      total += v;
    }
    if (!total) return null;
    var va = valueArea(bins, 0.7);
    return { lo: lo, hi: hi, step: step, bins: bins, poc: va.poc, vaLo: va.lo, vaHi: va.hi, total: total };
  }
  /** value area: from the biggest bin, add the bigger neighbour until `share` of the volume is inside → bin indexes */
  function valueArea(bins, share) {
    var poc = 0, i, tot = 0;
    for (i = 0; i < bins.length; i++) { tot += bins[i]; if (bins[i] > bins[poc]) poc = i; }
    var lo = poc, hi = poc, inside = bins[poc];
    while (inside < tot * share && (lo > 0 || hi < bins.length - 1)) {
      var up = hi < bins.length - 1 ? bins[hi + 1] : -1, dn = lo > 0 ? bins[lo - 1] : -1;
      if (up >= dn) { hi++; inside += bins[hi]; } else { lo--; inside += bins[lo]; }
    }
    return { poc: poc, lo: lo, hi: hi };
  }
  /** TPO for one session: 30-minute periods → letters per price row. bars of that day only. */
  function tpo(bars, periodSec, rows) {
    periodSec = periodSec || 1800; rows = rows || 30;
    if (!bars.length) return null;
    var lo = Infinity, hi = -Infinity, i, j;
    for (i = 0; i < bars.length; i++) { if (bars[i].low < lo) lo = bars[i].low; if (bars[i].high > hi) hi = bars[i].high; }
    if (!(hi > lo)) return null;
    var step = (hi - lo) / rows, t0 = bars[0].time, cells = [];
    for (j = 0; j < rows; j++) cells.push('');
    var perLo = {}, perHi = {};
    for (i = 0; i < bars.length; i++) {
      var p = Math.floor((bars[i].time - t0) / periodSec);
      perLo[p] = perLo[p] == null ? bars[i].low : Math.min(perLo[p], bars[i].low);
      perHi[p] = perHi[p] == null ? bars[i].high : Math.max(perHi[p], bars[i].high);
    }
    Object.keys(perLo).map(Number).sort(function (a, b) { return a - b; }).forEach(function (p) {
      var a = Math.max(0, Math.floor((perLo[p] - lo) / step)), z = Math.min(rows - 1, Math.floor((perHi[p] - lo) / step));
      for (j = a; j <= z; j++) cells[j] += LETTERS[p % LETTERS.length];
    });
    var va = valueArea(cells.map(function (c) { return c.length; }), 0.7);
    return { lo: lo, hi: hi, step: step, t0: t0, cells: cells, poc: va.poc, vaLo: va.lo, vaHi: va.hi };
  }
  var istDay = function (t) { return new Date((t + 19800) * 1000).toISOString().slice(0, 10); };

  function attach(kit, opts) {
    opts = opts || {};
    var chart = kit.chart, st = kit.state;
    var S = { vp: 'off', fixed: null, tpo: false, fp: false, fpData: null, fpKey: null, req: null, info: {} };
    var X = function (t) { return chart.timeScale().timeToCoordinate(t); };
    var Y = function (p) { var m = kit.main(); return m ? m.priceToCoordinate(p) : null; };
    function volMap() { var m = {}; st.vol.forEach(function (x) { m[x.time] = x.value; }); return function (t) { return m[t]; }; }
    function visibleBars() {
      var r = chart.timeScale().getVisibleLogicalRange(), d = st.data; if (!r || !d.length) return d;
      return d.slice(Math.max(0, Math.floor(r.from)), Math.min(d.length, Math.ceil(r.to) + 1));
    }
    function vpBars() {
      var d = st.data; if (!d.length) return [];
      if (S.vp === 'visible') return visibleBars();
      if (S.vp === 'session') { var day = istDay(d[d.length - 1].time); return d.filter(function (b) { return istDay(b.time) === day; }); }
      if (S.vp === 'fixed' && S.fixed) { var a = Math.min(S.fixed[0], S.fixed[1]), z = Math.max(S.fixed[0], S.fixed[1]); return d.filter(function (b) { return b.time >= a && b.time <= z; }); }
      return [];
    }
    function drawVP(ctx, w) {
      if (S.vp === 'off' || !st.vol.length) { if (S.vp !== 'off') S.info.vp = 'volume નથી (index) — profile નથી'; return; }
      var P = volumeProfile(vpBars(), volMap(), 48); if (!P) { S.info.vp = null; return; }
      var maxB = Math.max.apply(null, P.bins), width = Math.min(220, w * 0.24), acc = css('--accent', '#2962ff');
      var x0 = S.vp === 'fixed' && S.fixed ? X(Math.min(S.fixed[0], S.fixed[1])) : null, right = x0 == null;
      for (var i = 0; i < P.bins.length; i++) {
        var yA = Y(P.lo + i * P.step), yB = Y(P.lo + (i + 1) * P.step); if (yA == null || yB == null) continue;
        var len = P.bins[i] / maxB * width, inVA = i >= P.vaLo && i <= P.vaHi;
        ctx.fillStyle = i === P.poc ? 'rgba(246,195,67,.85)' : inVA ? acc + '66' : acc + '2e';
        var h = Math.max(1, Math.abs(yA - yB) - 1), y = Math.min(yA, yB);
        if (right) ctx.fillRect(w - 60 - len, y, len, h); else ctx.fillRect(x0, y, len, h);
      }
      var yp = Y(P.lo + (P.poc + 0.5) * P.step);
      if (yp != null) { ctx.strokeStyle = 'rgba(246,195,67,.9)'; ctx.setLineDash([4, 3]); ctx.beginPath(); ctx.moveTo(right ? 0 : x0, yp); ctx.lineTo(w - 60, yp); ctx.stroke(); ctx.setLineDash([]); }
      S.info.vp = { mode: S.vp, poc: P.lo + (P.poc + 0.5) * P.step, vah: P.lo + (P.vaHi + 1) * P.step, val: P.lo + P.vaLo * P.step, bars: vpBars().length, note: 'bars થી અંદાજ (bar ના high–low પર સરખું વહેંચ્યું)' };
    }
    function drawTPO(ctx) {
      if (!S.tpo) return;
      if (!(typeof st.tf === 'number' && st.tf <= 30)) { S.info.tpo = 'TPO: 30 minute કે નાના timeframe પર'; return; }
      var vis = visibleBars(), days = {}, order = [];
      vis.forEach(function (b) { var d = istDay(b.time); if (!days[d]) { days[d] = []; order.push(d); } });
      order = order.slice(-5);
      var all = st.data; order.forEach(function (d) { days[d] = all.filter(function (b) { return istDay(b.time) === d; }); });
      ctx.font = '10px ui-monospace, Consolas, monospace'; ctx.textBaseline = 'middle';
      var last = null;
      order.forEach(function (d) {
        var T = tpo(days[d], 1800, 28); if (!T) return; last = T;
        var x0 = X(T.t0); if (x0 == null) return;
        for (var j = 0; j < T.cells.length; j++) {
          var y = Y(T.lo + (j + 0.5) * T.step); if (y == null || !T.cells[j]) continue;
          ctx.fillStyle = j === T.poc ? '#f6c343' : (j >= T.vaLo && j <= T.vaHi) ? css('--text', '#ddd') : css('--muted', '#888');
          ctx.fillText(T.cells[j], x0 + 2, y);
        }
      });
      S.info.tpo = last ? { poc: last.lo + (last.poc + 0.5) * last.step, vah: last.lo + (last.vaHi + 1) * last.step, val: last.lo + last.vaLo * last.step } : null;
    }
    function drawFP(ctx) {
      if (!S.fp || !S.fpData || !S.fpData.ok) return;
      var spacing = chart.timeScale().options().barSpacing || 6, by = S.fpData.byT, up = css('--up', '#26a69a'), dn = css('--down', '#ef5350');
      var vis = visibleBars(); ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
      var fmtV = function (v) { return v >= 1e7 ? (v / 1e7).toFixed(1) + 'Cr' : v >= 1e5 ? (v / 1e5).toFixed(1) + 'L' : v >= 1e3 ? (v / 1e3).toFixed(1) + 'k' : String(Math.round(v)); };
      vis.forEach(function (b) {
        var f = by[b.time], x = X(b.time); if (!f || x == null) return;
        if (spacing >= 60) {
          ctx.font = '9.5px ui-monospace, Consolas, monospace';
          f.levels.forEach(function (L) {
            var y = Y(L[0]); if (y == null) return;
            var buy = L[1], sell = L[2];
            ctx.fillStyle = buy > sell * 3 && buy > 0 ? up : sell > buy * 3 && sell > 0 ? dn : css('--text', '#ccc');
            ctx.fillText(fmtV(sell) + ' × ' + fmtV(buy), x, y);
          });
        }
        if (spacing >= 30) {
          var yl = Y(b.low); if (yl == null) return;
          ctx.font = '600 10px ui-monospace, Consolas, monospace'; ctx.fillStyle = f.delta >= 0 ? up : dn;
          ctx.fillText((f.delta >= 0 ? '+' : '−') + fmtV(Math.abs(f.delta)), x, yl + 12);
        }
      });
      ctx.textAlign = 'left';
    }
    var renderer = { draw: function (target) {
      target.useMediaCoordinateSpace(function (scope) {
        var ctx = scope.context, w = scope.mediaSize.width;
        ctx.save(); S.info = {};
        try { drawVP(ctx, w); drawTPO(ctx); drawFP(ctx); } catch (e) { S.info.error = String(e && e.message || e); }
        ctx.restore();
        if (opts.onInfo) try { opts.onInfo(S.info); } catch (e2) { S.info.hookError = String(e2 && e2.message || e2); }
      });
    } };
    var view = { renderer: function () { return renderer; }, zOrder: function () { return 'top'; } };
    var prim = { paneViews: function () { return [view]; }, updateAllViews: function () {}, attached: function (p) { S.req = p.requestUpdate; }, detached: function () { S.req = null; } };
    kit.attachPrimitive(prim);
    var redraw = function () { if (S.req) S.req(); };
    chart.timeScale().subscribeVisibleLogicalRangeChange(redraw);

    function loadFP() {
      if (!S.fp) return;
      if (!(typeof st.tf === 'number' && st.tf <= 60) || !st.key) { S.fpData = { ok: false, error: 'Footprint: minute timeframe (1–60) પર' }; S.info.fp = S.fpData.error; if (opts.onInfo) opts.onInfo({ fp: S.fpData.error }); return; }
      var key = st.key + '|' + st.tf; if (S.fpKey === key && S.fpData) { redraw(); return; }
      S.fpKey = key;
      var p = new URLSearchParams({ symbol: st.sym, tf: String(st.tf), days: '2' });
      if (st.key.indexOf('FNO') >= 0 && kit.optsOf) { var o = kit.optsOf(); ['strike', 'type', 'expiry'].forEach(function (k) { if (o[k] != null && o[k] !== '') p.set(k, o[k]); }); }
      fetch('/api/chart-kit/orderflow?' + p.toString(), { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (j) {
        if (S.fpKey !== key) return;
        if (j.ok) { j.byT = {}; j.bars.forEach(function (b) { j.byT[b.t] = b; }); }
        S.fpData = j; redraw();
        if (opts.onInfo) opts.onInfo({ fp: j.ok ? { days: j.days, step: j.step, rules: j.rules, bars: j.bars.length, cvd: j.bars.length ? j.bars[j.bars.length - 1].cvd : null } : (j.error || 'ડેટા મળ્યો નથી') });
      }).catch(function (e) { S.fpData = { ok: false, error: String(e && e.message || e) }; });
    }
    return {
      setVP: function (m) { S.vp = m || 'off'; redraw(); },
      setFixed: function (a, b) { S.fixed = [a, b]; S.vp = 'fixed'; redraw(); },
      setTPO: function (on) { S.tpo = !!on; redraw(); },
      setFootprint: function (on) { S.fp = !!on; if (on) loadFP(); else redraw(); },
      reload: function () { S.fpKey = null; S.fpData = null; if (S.fp) loadFP(); redraw(); },
      info: function () { return S.info; },
    };
  }
  root.ChartKitFlow = { attach: attach, volumeProfile: volumeProfile, valueArea: valueArea, tpo: tpo };
})(typeof window !== 'undefined' ? window : this);
