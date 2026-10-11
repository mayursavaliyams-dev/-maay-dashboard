/* ═══════════════════════════════════════════════════════════════════════════
   autochart-layers.js — Auto Chart Pack layers (docs/223) → Lightweight Charts shapes.
   <script src="/js/autochart-layers.js"></script>  → window.agAutoChart
   Used by the shared chart drawer (/js/ui-chart.js) and by /chart-any.html (docs/231).

   PURE: draws only what GET /api/autochart returns — it never computes a pivot, a line or a level.
     crosses (layers.ema.crosses) + pivots      → markers
     trendlines                                 → 2-anchor line, extended by slopePerBar in BAR INDEX
                                                  (the chart skips nights, so bar count is the x axis);
                                                  BROKEN = dashed and ends at the break candle;
                                                  EXPIRED = dotted, ends maxAgeBars after its 2nd anchor
     zigzag                                     → one line through the FINAL vertices
     fib (the ACTIVE one) + cpr (the latest)    → price lines
   Every label says INFO ONLY: a drawing aid, never a CALL / PUT, never an order.
   ═══════════════════════════════════════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.agAutoChart = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var LAYERS = ['crosses', 'pivots', 'zigzag', 'trendlines', 'fib', 'cpr'];
  var NAMES = { crosses: 'EMA crosses', pivots: 'Pivots', zigzag: 'Zigzag', trendlines: 'Trendlines', fib: 'Fib', cpr: 'CPR' };
  var API_LAYER = { crosses: 'ema', pivots: 'pivots', zigzag: 'zigzag', trendlines: 'trendlines', fib: 'fib', cpr: 'cpr' };
  var INFO = 'INFO ONLY';
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function sec(ms) { return Math.floor(Number(ms) / 1000); }

  /** the `layers=` value for the API from the page's layer ids */
  function apiLayers(on) {
    var out = [];
    (on || []).forEach(function (l) { var a = API_LAYER[l]; if (a && out.indexOf(a) < 0) out.push(a); });
    return out.join(',');
  }
  /** index of the bar whose open time (seconds) equals t, else the last bar at or before it; -1 if none */
  function idxOf(times, t) {
    var lo = 0, hi = times.length - 1, ans = -1;
    while (lo <= hi) { var mid = (lo + hi) >> 1; if (times[mid] <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
    return ans;
  }

  /**
   * build(answer, times, on, C) → { markers, priceLines, lines, notes }
   *   answer  the /api/autochart JSON
   *   times   the chart's own bar open times in SECONDS, ascending (lines are placed by bar index on them)
   *   on      layer ids to draw (subset of LAYERS)
   *   C       colours { up, down, info, amber, violet, cyan, muted }
   */
  function build(answer, times, on, C) {
    var out = { markers: [], priceLines: [], lines: [], notes: [] };
    if (!answer || !answer.ok || !answer.layers) { out.notes.push('auto chart: ' + ((answer && (answer.error || answer.note)) || 'no answer')); return out; }
    var L = answer.layers, has = function (k) { return (on || []).indexOf(k) >= 0; };
    C = C || {};
    if (has('crosses') && L.ema) {
      (L.ema.crosses || []).forEach(function (x) {
        var t = x.candle ? sec(x.candle.t) : null; if (t === null) return;
        var bull = x.direction === 'BULL';
        out.markers.push({ time: t, position: bull ? 'belowBar' : 'aboveBar', color: bull ? C.up : C.down, shape: bull ? 'arrowUp' : 'arrowDown',
          text: 'EMA ' + String(x.pair || '9x21').replace('x', '×') + ' ' + x.direction + ' · ' + INFO, kind: 'acx' });
      });
      if (answer.warm === false) out.notes.push('EMA crosses warming (' + answer.bars + '/' + answer.warmBars + ' bars) — none before warm-up');
    }
    if (has('pivots')) (L.pivots || []).forEach(function (p) {
      if (!p.anchor) return;
      var hi = p.kind === 'SWING_HIGH';
      out.markers.push({ time: sec(p.anchor.t), position: hi ? 'aboveBar' : 'belowBar', color: C.violet || C.info, shape: 'circle',
        text: (hi ? 'swing high ' : 'swing low ') + p.anchor.price, kind: 'pivot' });
    });
    if (has('zigzag')) {
      var vx = (L.zigzag || []).filter(function (z) { return z.kind === 'ZIGZAG_VERTEX' && z.anchor; })
        .map(function (z) { return { time: sec(z.anchor.t), value: z.anchor.price }; })
        .sort(function (a, b) { return a.time - b.time; });
      var seen = {}; vx = vx.filter(function (p) { if (seen[p.time]) return false; seen[p.time] = 1; return idxOf(times, p.time) >= 0; });
      if (vx.length >= 2) out.lines.push({ data: vx, color: C.amber, width: 1, style: 0, title: 'zigzag · ' + INFO });
    }
    if (has('trendlines')) {
      var last = times.length - 1;
      (L.trendlines || []).slice(-14).forEach(function (tl) {
        var a = tl.anchors && tl.anchors[0], b = tl.anchors && tl.anchors[1];
        if (!a || !b || !isNum(tl.slopePerBar)) return;
        var k1 = idxOf(times, sec(a.t)); if (k1 < 0 || times[k1] !== sec(a.t)) return;   // anchor not on this chart
        var k2 = idxOf(times, sec(b.t));
        var kEnd = last, style = 0;
        if (tl.status === 'BROKEN') {
          var ev = (tl.events || []).filter(function (e) { return e.type === 'BROKEN'; })[0];
          kEnd = ev && ev.t ? idxOf(times, sec(ev.t)) : last; style = 2;
        } else if (tl.status === 'EXPIRED') { kEnd = Math.min(last, (k2 >= 0 ? k2 : k1) + 300); style = 1; }
        if (kEnd <= k1) return;
        var sup = tl.kind === 'SUPPORT';
        out.lines.push({ data: [{ time: times[k1], value: a.price }, { time: times[kEnd], value: a.price + tl.slopePerBar * (kEnd - k1) }],
          color: sup ? C.up : C.down, width: tl.status === 'ACTIVE' ? 2 : 1, style: style,
          title: (sup ? 'support' : 'resistance') + ' ' + tl.status.toLowerCase() + ' · ' + INFO });
      });
    }
    if (has('fib')) {
      var fib = (L.fib || []).filter(function (f) { return f.status === 'ACTIVE'; }).slice(-1)[0];
      if (fib) (fib.levels || []).forEach(function (lv) {
        if (!isNum(lv.price)) return;
        out.priceLines.push({ price: lv.price, color: C.amber, lineWidth: 1, lineStyle: lv.kind === 'EXTENSION' ? 3 : 1, axisLabelVisible: false,
          title: 'fib ' + (lv.ratio * 100).toFixed(1).replace(/\.0$/, '') + '% · ' + INFO });
      });
      else out.notes.push('fib: no active swing yet');
    }
    if (has('cpr')) {
      var cpr = (L.cpr || []).slice(-1)[0];
      if (cpr && cpr.levels) {
        ['R3', 'R2', 'R1', 'TC', 'P', 'BC', 'S1', 'S2', 'S3'].forEach(function (k) {
          var v = cpr.levels[k]; if (!isNum(v)) return;
          out.priceLines.push({ price: v, color: k === 'P' || k === 'TC' || k === 'BC' ? C.cyan || C.info : k[0] === 'R' ? C.down : C.up,
            lineWidth: 1, lineStyle: 2, axisLabelVisible: k === 'P', title: k + ' · ' + INFO });
        });
        out.notes.push('CPR from ' + cpr.basisDay + (cpr.basisComplete === false ? ' (basis day incomplete: equity data stops at 15:14)' : '') + ', ' + cpr.appliesTo);
      }
    }
    out.markers.sort(function (a, b) { return a.time - b.time; });
    return out;
  }
  return { LAYERS: LAYERS, NAMES: NAMES, INFO: INFO, apiLayers: apiLayers, build: build, idxOf: idxOf };
});
