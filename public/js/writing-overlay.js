/* ═══════════════════════════════════════════════════════════════════════════
   ANTIGRAVITY — CALL / PUT writing overlays for /chart-any.html  (docs/207)
   <script src="/js/writing-overlay.js"></script>  → window.agWriting

   PURE GEOMETRY + SHAPES. The page owns the chart; this file only turns the
   /api/writing-flow/chart answer into things a Lightweight Charts series takes
   (price lines, markers, histogram points) and into rectangles for the OI
   profile. The rectangles are placed with the series' own priceToCoordinate,
   handed in as `toY`, so a bar sits on its strike for any zoom or autoscale.
   Loaded by node too (test/writing-flow.test.js checks the math without a
   browser). It fetches nothing and writes nothing.

   Every number here is "estimated from OI + premium" — the label travels with it.
   ═══════════════════════════════════════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.agWriting = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var COLORS = { CW: '#ff5470', PW: '#26d0a0', CSC: '#ff8c42', PSC: '#3d8bff', CE: '#ff5470', PE: '#26d0a0' };
  var NAMES = { CW: 'CALL writing', PW: 'PUT writing', CSC: 'CALL short covering', PSC: 'PUT short covering' };
  var LABEL = 'estimated from OI + premium';
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function fmtC(v) {
    if (!isNum(v)) return '—';
    var s = v > 0 ? '+' : v < 0 ? '−' : '', a = Math.abs(v);
    if (a >= 1e7) return s + (a / 1e7).toFixed(2) + 'Cr';
    if (a >= 1e5) return s + (a / 1e5).toFixed(1) + 'L';
    if (a >= 1e3) return s + (a / 1e3).toFixed(1) + 'K';
    return s + Math.round(a);
  }
  function alpha(hex, a) {
    var n = parseInt(hex.slice(1), 16);
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
  }

  /**
   * OI profile → rectangles, drawn leftwards from the pane's right edge.
   * mode 'total': bar = total OI (contracts); the lighter segment at its left end = today's increase.
   * mode 'day' | '15m': bar = the change; a fall is drawn hollow-light and labelled with −.
   * Each strike gets two rows: CE just above its price line, PE just below. A strike whose
   * toY is null (off screen) is skipped — never clamped onto the edge, which would put it on
   * the wrong price.
   */
  function profileBars(profile, mode, toY, xRight, maxW, rowH) {
    rowH = rowH || 6; maxW = maxW || 120;
    var key = mode === 'day' ? 'ChgDay' : mode === '15m' ? 'Chg15' : 'Oi';
    var max = 0, out = [];
    (profile || []).forEach(function (p) { ['ce', 'pe'].forEach(function (s) { var v = p[s + key]; if (isNum(v) && Math.abs(v) > max) max = Math.abs(v); }); });
    if (!(max > 0)) return out;
    (profile || []).forEach(function (p) {
      var y = toY(p.strike);
      if (y === null || y === undefined || !isNum(y)) return;
      ['ce', 'pe'].forEach(function (s) {
        var v = p[s + key]; if (!isNum(v)) return;
        var w = Math.abs(v) / max * maxW, side = s.toUpperCase(), col = COLORS[side];
        var r = { strike: p.strike, side: side, mode: mode, value: v, x: xRight - w, y: s === 'ce' ? y - rowH : y, w: w, h: rowH - 1,
          color: mode === 'total' || v >= 0 ? alpha(col, 0.78) : alpha(col, 0.28), neg: v < 0, light: null,
          label: side + ' ' + p.strike + ' ' + (mode === 'total' ? fmtC(v).replace('+', '') : fmtC(v)) + ' contracts' };
        if (mode === 'total' && isNum(p[s + 'ChgDay']) && p[s + 'ChgDay'] > 0) {
          var lw = Math.min(w, p[s + 'ChgDay'] / max * maxW);
          r.light = { x: xRight - w, w: lw, color: alpha(col, 0.38) };
        }
        out.push(r);
      });
    });
    return out;
  }

  /** writing zones → dashed price lines; thickness 1…4 from strength (≤3 → 1, 4-6 → 2, 7-9 → 3, 10 → 4) */
  function widthOf(strength) { return isNum(strength) ? Math.max(1, Math.min(4, 1 + Math.floor(strength / 3))) : 1; }
  function zoneLines(zones) {
    var out = [];
    ['CW', 'PW'].forEach(function (cls) {
      ((zones && zones[cls]) || []).forEach(function (z) {
        out.push({ price: z.strike, color: COLORS[cls], lineWidth: widthOf(z.strength), lineStyle: 2, axisLabelVisible: true, title: z.label, cls: cls, strength: z.strength });
      });
    });
    return out;
  }
  function wallLines(walls) {
    var out = [];
    if (walls && isNum(walls.ce)) out.push({ price: walls.ce, color: COLORS.CE, lineWidth: 2, lineStyle: 0, axisLabelVisible: true, title: 'CE WALL' });
    if (walls && isNum(walls.pe)) out.push({ price: walls.pe, color: COLORS.PE, lineWidth: 2, lineStyle: 0, axisLabelVisible: true, title: 'PE WALL' });
    return out;
  }
  /** a wall shift → an arrow on the candle it happened on: up when the wall moved to a higher strike */
  function wallShiftMarkers(shifts) {
    return (shifts || []).map(function (s) {
      var up = s.to > s.from;
      return { time: Math.floor(s.t / 1000), position: up ? 'belowBar' : 'aboveBar', color: s.side === 'CE' ? COLORS.CE : COLORS.PE,
        shape: up ? 'arrowUp' : 'arrowDown', text: s.side + ' WALL ' + s.from + '→' + s.to, kind: 'wall' };
    });
  }
  /** strong events → one marker per candle and class (the strongest), CW / PSC above the bar, PW / CSC below */
  function eventMarkers(candles, minStrength) {
    var out = [];
    (candles || []).forEach(function (k) {
      var best = {};
      (k.events || []).forEach(function (e) {
        if (!COLORS[e.cls] || !NAMES[e.cls] || !(e.strength >= (minStrength || 0))) return;
        if (!best[e.cls] || e.strength > best[e.cls].strength) best[e.cls] = e;
      });
      ['CW', 'PSC', 'PW', 'CSC'].forEach(function (cls) {
        var e = best[cls]; if (!e) return;
        out.push({ time: Math.floor(k.t / 1000), position: cls === 'CW' || cls === 'PSC' ? 'aboveBar' : 'belowBar', color: COLORS[cls], shape: 'circle',
          text: cls + ' ' + e.strike + ' ' + e.strength, kind: 'event', cls: cls, strike: e.strike, strength: e.strength });
      });
    });
    return out;
  }
  /** Lightweight Charts wants markers in time order; equal times keep their given order */
  function mergeMarkers() {
    var all = [];
    for (var i = 0; i < arguments.length; i++) (arguments[i] || []).forEach(function (m, j) { all.push({ m: m, i: i, j: j }); });
    all.sort(function (a, b) { return a.m.time - b.m.time || a.i - b.i || a.j - b.j; });
    return all.map(function (x) { return x.m; });
  }
  /**
   * The WRITING FLOW pane: PE writing up (green), CE writing drawn DOWN (red), PCR as a line.
   * `times` is every bar time on the main chart, so both charts hold the same logical indexes and
   * scroll together; a candle without a value is whitespace, never a zero.
   */
  function flowSeries(candles, times) {
    var by = {}; (candles || []).forEach(function (k) { by[Math.floor(k.t / 1000)] = k; });
    var pe = [], ce = [], pcr = [];
    (times || Object.keys(by).map(Number).sort(function (a, b) { return a - b; })).forEach(function (t) {
      var k = by[t];
      pe.push(k && isNum(k.netPE) ? { time: t, value: k.netPE, color: k.netPE >= 0 ? alpha(COLORS.PE, 0.8) : alpha(COLORS.PE, 0.35) } : { time: t });
      ce.push(k && isNum(k.netCE) ? { time: t, value: -k.netCE, color: k.netCE >= 0 ? alpha(COLORS.CE, 0.8) : alpha(COLORS.CE, 0.35) } : { time: t });
      pcr.push(k && isNum(k.pcr) ? { time: t, value: k.pcr } : { time: t });
    });
    return { pe: pe, ce: ce, pcr: pcr };
  }
  /** the hover text for one candle: its events and its wall shifts */
  function detailsAt(data, time) {
    if (!data || !data.candles) return null;
    var k = null; for (var i = 0; i < data.candles.length; i++) if (Math.floor(data.candles[i].t / 1000) === time) { k = data.candles[i]; break; }
    if (!k) return null;
    /* T173: the contract named like Dhan's chart search (/js/contract-name.js) from the payload's sym + expiry;
       without the formatter (Node tests, page without the script) the old short text */
    var hasC = typeof window !== 'undefined' && window.agContract ? true : false;
    var lines = (k.events || []).map(function (e) {
      var nm = hasC ? window.agContract.text({ symbol: data.sym, expiry: data.expiry, type: e.type, strike: e.strike }) : [e.strike, e.type].join(' ');
      return e.cls + ' ' + nm + ' · strength ' + e.strength + ' · OI ' + fmtC(e.dOIc) + ' contracts (' + (e.dOIpct > 0 ? '+' : '') + e.dOIpct + '%) · premium ' + (e.dPpct > 0 ? '+' : '') + e.dPpct + '%';
    });
    ((data.walls && data.walls.shifts) || []).forEach(function (s) { if (Math.floor(s.t / 1000) === time) lines.push(s.label); });
    if (!lines.length) return null;
    return { hm: k.hm, lines: lines, net: 'net CE writing ' + fmtC(k.netCE) + ' · net PE writing ' + fmtC(k.netPE) + (isNum(k.pcr) ? ' · PCR ' + k.pcr : '') };
  }
  return { COLORS: COLORS, NAMES: NAMES, LABEL: LABEL, fmtC: fmtC, profileBars: profileBars, widthOf: widthOf, zoneLines: zoneLines, wallLines: wallLines,
    wallShiftMarkers: wallShiftMarkers, eventMarkers: eventMarkers, mergeMarkers: mergeMarkers, flowSeries: flowSeries, detailsAt: detailsAt };
});
