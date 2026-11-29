/* public/js/chart-kit/patterns.js — Pro Chart phase 10: candlestick patterns + auto chart patterns (docs/CHART-KIT-PLAN-2026-11-29.md).
 *   ChartKitPat.candles(bars)  → [{ i, id, name, side: 1 bull / −1 bear / 0 neutral }]
 *   ChartKitPat.CANDLE         → { id: { name, side, fn(bars, i) → bool } }   (also used by the formula screener)
 *   ChartKitPat.zigzag(bars, pct) → pivots [{ i, p, hi: bool }]
 *   ChartKitPat.chart(bars, pct)  → [{ id, name, side, pts:[{i,p}], at }]   double top/bottom, head & shoulders (+inverse),
 *                                   ascending / descending / symmetrical triangle — from the last few zig-zag pivots
 * Rules are plain geometry (textbook definitions, thresholds written below). A pattern here is a shape on the chart,
 * not a forecast: nothing in this file was backtested.
 * bars: [{ open, high, low, close }] (or { o, h, l, c }). Works in a page, a worker and Node.
 */
(function (root) {
  'use strict';
  var O = function (b) { return b.open != null ? b.open : b.o; }, H = function (b) { return b.high != null ? b.high : b.h; };
  var L = function (b) { return b.low != null ? b.low : b.l; }, C = function (b) { return b.close != null ? b.close : b.c; };
  var body = function (b) { return Math.abs(C(b) - O(b)); }, range = function (b) { return H(b) - L(b); };
  var up = function (b) { return C(b) > O(b); }, dn = function (b) { return C(b) < O(b); };
  var upper = function (b) { return H(b) - Math.max(O(b), C(b)); }, lower = function (b) { return Math.min(O(b), C(b)) - L(b); };
  /* average body of the 10 bars before i: "long" and "small" bodies are measured against it */
  function avgBody(bars, i) { var s = 0, n = 0; for (var k = Math.max(0, i - 10); k < i; k++) { s += body(bars[k]); n++; } return n ? s / n : body(bars[i]); }
  /* trend into bar i: close of i−1 vs close of i−6 */
  function trend(bars, i) { if (i < 6) return 0; var d = C(bars[i - 1]) - C(bars[i - 6]); return d > 0 ? 1 : d < 0 ? -1 : 0; }

  var CANDLE = {
    doji: { name: 'Doji', side: 0, fn: function (b, i) { var x = b[i]; return range(x) > 0 && body(x) <= range(x) * 0.1; } },
    hammer: { name: 'Hammer', side: 1, fn: function (b, i) { var x = b[i]; return trend(b, i) < 0 && range(x) > 0 && lower(x) >= 2 * body(x) && upper(x) <= body(x) * 0.5 + range(x) * 0.05 && body(x) > 0; } },
    shootingstar: { name: 'Shooting star', side: -1, fn: function (b, i) { var x = b[i]; return trend(b, i) > 0 && range(x) > 0 && upper(x) >= 2 * body(x) && lower(x) <= body(x) * 0.5 + range(x) * 0.05 && body(x) > 0; } },
    bullengulf: { name: 'Bullish engulfing', side: 1, fn: function (b, i) { if (i < 1) return false; var p = b[i - 1], x = b[i]; return dn(p) && up(x) && O(x) <= C(p) && C(x) >= O(p) && body(x) > body(p); } },
    bearengulf: { name: 'Bearish engulfing', side: -1, fn: function (b, i) { if (i < 1) return false; var p = b[i - 1], x = b[i]; return up(p) && dn(x) && O(x) >= C(p) && C(x) <= O(p) && body(x) > body(p); } },
    bullharami: { name: 'Bullish harami', side: 1, fn: function (b, i) { if (i < 1) return false; var p = b[i - 1], x = b[i]; return dn(p) && up(x) && body(p) > avgBody(b, i) && O(x) > C(p) && C(x) < O(p); } },
    bearharami: { name: 'Bearish harami', side: -1, fn: function (b, i) { if (i < 1) return false; var p = b[i - 1], x = b[i]; return up(p) && dn(x) && body(p) > avgBody(b, i) && O(x) < C(p) && C(x) > O(p); } },
    morningstar: { name: 'Morning star', side: 1, fn: function (b, i) { if (i < 2) return false; var a = b[i - 2], m = b[i - 1], x = b[i], ab = avgBody(b, i - 2); return dn(a) && body(a) > ab && body(m) < body(a) * 0.4 && up(x) && C(x) > (O(a) + C(a)) / 2; } },
    eveningstar: { name: 'Evening star', side: -1, fn: function (b, i) { if (i < 2) return false; var a = b[i - 2], m = b[i - 1], x = b[i], ab = avgBody(b, i - 2); return up(a) && body(a) > ab && body(m) < body(a) * 0.4 && dn(x) && C(x) < (O(a) + C(a)) / 2; } },
    bullmarubozu: { name: 'Bullish marubozu', side: 1, fn: function (b, i) { var x = b[i]; return up(x) && range(x) > 0 && body(x) >= range(x) * 0.95 && body(x) > avgBody(b, i) * 1.3; } },
    bearmarubozu: { name: 'Bearish marubozu', side: -1, fn: function (b, i) { var x = b[i]; return dn(x) && range(x) > 0 && body(x) >= range(x) * 0.95 && body(x) > avgBody(b, i) * 1.3; } },
    threewhite: { name: 'Three white soldiers', side: 1, fn: function (b, i) { if (i < 2) return false; for (var k = i - 2; k <= i; k++) { if (!up(b[k]) || body(b[k]) < avgBody(b, k) * 0.8) return false; if (k > i - 2 && (C(b[k]) <= C(b[k - 1]) || O(b[k]) < O(b[k - 1]) || O(b[k]) > C(b[k - 1]))) return false; } return true; } },
    threeblack: { name: 'Three black crows', side: -1, fn: function (b, i) { if (i < 2) return false; for (var k = i - 2; k <= i; k++) { if (!dn(b[k]) || body(b[k]) < avgBody(b, k) * 0.8) return false; if (k > i - 2 && (C(b[k]) >= C(b[k - 1]) || O(b[k]) > O(b[k - 1]) || O(b[k]) < C(b[k - 1]))) return false; } return true; } },
  };
  function candles(bars, from) {
    var out = [];
    for (var i = Math.max(0, from || 0); i < bars.length; i++) {
      for (var id in CANDLE) if (CANDLE[id].fn(bars, i)) out.push({ i: i, id: id, name: CANDLE[id].name, side: CANDLE[id].side });
    }
    return out;
  }

  /** zig-zag pivots: a new pivot when price reverses `pct` % from the running extreme */
  function zigzag(bars, pct) {
    pct = (pct || 3) / 100;
    var piv = [], dir = 0, hi = null, lo = null;
    for (var i = 0; i < bars.length; i++) {
      var h = H(bars[i]), l = L(bars[i]);
      if (!hi) { hi = { i: i, p: h }; lo = { i: i, p: l }; continue; }
      if (dir === 0) {
        if (h > hi.p) hi = { i: i, p: h };
        if (l < lo.p) lo = { i: i, p: l };
        if (hi.p >= lo.p * (1 + pct) && lo.i < hi.i) { piv.push({ i: lo.i, p: lo.p, hi: false }); dir = 1; }
        else if (lo.p <= hi.p * (1 - pct) && hi.i < lo.i) { piv.push({ i: hi.i, p: hi.p, hi: true }); dir = -1; }
      } else if (dir === 1) {
        if (h > hi.p) hi = { i: i, p: h };
        else if (l <= hi.p * (1 - pct)) { piv.push({ i: hi.i, p: hi.p, hi: true }); dir = -1; lo = { i: i, p: l }; }
      } else {
        if (l < lo.p) lo = { i: i, p: l };
        else if (h >= lo.p * (1 + pct)) { piv.push({ i: lo.i, p: lo.p, hi: false }); dir = 1; hi = { i: i, p: h }; }
      }
    }
    return piv;
  }
  var near = function (a, b, tol) { return Math.abs(a - b) / ((a + b) / 2) <= tol; };
  /** chart patterns from the last pivots. tol = how close two "equal" levels must be (default 1.5 %) */
  function chart(bars, pct, tol) {
    tol = tol || 0.015;
    var P = zigzag(bars, pct || 3), out = [], n = P.length, last = bars.length - 1;
    if (n < 4) return out;
    var lastClose = C(bars[last]);
    var tail = function (k) { return P.slice(n - k); };
    // double top / bottom: hi, lo, hi with equal highs (or the mirror)
    var t3 = tail(3);
    if (t3[0].hi && t3[2].hi && near(t3[0].p, t3[2].p, tol) && t3[1].p < Math.min(t3[0].p, t3[2].p) * (1 - tol * 1.5))
      out.push({ id: 'doubletop', name: 'Double top', side: -1, pts: t3.slice(), neckline: t3[1].p, confirmed: lastClose < t3[1].p });
    if (!t3[0].hi && !t3[2].hi && near(t3[0].p, t3[2].p, tol) && t3[1].p > Math.max(t3[0].p, t3[2].p) * (1 + tol * 1.5))
      out.push({ id: 'doublebottom', name: 'Double bottom', side: 1, pts: t3.slice(), neckline: t3[1].p, confirmed: lastClose > t3[1].p });
    // head & shoulders: hi lo HI lo hi (head higher than both shoulders, shoulders about equal)
    if (n >= 5) {
      var t5 = tail(5);
      if (t5[0].hi && t5[2].hi && t5[4].hi && t5[2].p > t5[0].p && t5[2].p > t5[4].p && near(t5[0].p, t5[4].p, tol * 2))
        out.push({ id: 'hs', name: 'Head & shoulders', side: -1, pts: t5.slice(), neckline: (t5[1].p + t5[3].p) / 2, confirmed: lastClose < Math.min(t5[1].p, t5[3].p) });
      if (!t5[0].hi && !t5[2].hi && !t5[4].hi && t5[2].p < t5[0].p && t5[2].p < t5[4].p && near(t5[0].p, t5[4].p, tol * 2))
        out.push({ id: 'ihs', name: 'Inverse head & shoulders', side: 1, pts: t5.slice(), neckline: (t5[1].p + t5[3].p) / 2, confirmed: lastClose > Math.max(t5[1].p, t5[3].p) });
    }
    // triangles from the last 4 pivots (2 highs + 2 lows)
    var t4 = tail(4), hs = t4.filter(function (x) { return x.hi; }), ls = t4.filter(function (x) { return !x.hi; });
    if (hs.length === 2 && ls.length === 2) {
      var hFlat = near(hs[0].p, hs[1].p, tol / 2), lFlat = near(ls[0].p, ls[1].p, tol / 2);
      var hDown = hs[1].p < hs[0].p * (1 - tol / 2), lUp = ls[1].p > ls[0].p * (1 + tol / 2);
      if (hFlat && lUp) out.push({ id: 'asctri', name: 'Ascending triangle', side: 1, pts: t4.slice() });
      else if (hDown && lFlat) out.push({ id: 'desctri', name: 'Descending triangle', side: -1, pts: t4.slice() });
      else if (hDown && lUp) out.push({ id: 'symtri', name: 'Symmetrical triangle', side: 0, pts: t4.slice() });
    }
    out.forEach(function (x) { x.at = x.pts[x.pts.length - 1].i; });
    return out;
  }
  var api = { CANDLE: CANDLE, candles: candles, zigzag: zigzag, chart: chart };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.ChartKitPat = api;
})(typeof self !== 'undefined' ? self : typeof window !== 'undefined' ? window : this);
