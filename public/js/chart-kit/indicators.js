/* chart-kit/indicators.js — the Pro Chart indicator engine (phase 2, docs/CHART-KIT-PLAN-2026-11-29.md).
 * Pure functions over parallel arrays { t[sec], o, h, l, c, v, oi } — runs in a Web Worker, in the page, or in node (tests).
 * The core math (SMA / EMA with an SMA seed / RMA / ATR / RSI / DMI-ADX / SuperTrend / session VWAP) follows
 * ema-scanner/indicators.js exactly, so the chart shows the SAME numbers the bot decides on (parity test:
 * test/chart-kit-indicators.test.js). A value that cannot be computed is null, never 0. INFO_ONLY, no order code.
 *
 *   ChartKitInd.LIST                     → [{ id, name, group, overlay, inputs:[{k,label,def,min,max,step,opts}], outputs:[{k,kind,color}] }]
 *   ChartKitInd.compute(id, data, params, src?) → { <outputKey>: [values aligned to data.t] }
 *     src (optional) = another series to use as the SOURCE (indicator-on-indicator) instead of the price.
 */
(function (root) {
  'use strict';
  var IST = 19800;
  var isNum = function (v) { return typeof v === 'number' && isFinite(v); };
  var nul = function (n) { var a = new Array(n); for (var i = 0; i < n; i++) a[i] = null; return a; };

  /* ── building blocks (same rules as ema-scanner/indicators.js: a null resets the window) ── */
  function sma(x, n) {
    var out = nul(x.length), sum = 0, run = 0;
    for (var i = 0; i < x.length; i++) {
      var v = x[i]; if (!isNum(v)) { sum = 0; run = 0; continue; }
      sum += v; run++; if (run > n) { sum -= x[i - n]; run = n; }
      if (run === n) out[i] = sum / n;
    }
    return out;
  }
  function smoothed(x, n, alpha, seed) {
    var out = nul(x.length), prev = null, acc = 0, cnt = 0;
    for (var i = 0; i < x.length; i++) {
      var v = x[i]; if (!isNum(v)) { prev = null; acc = 0; cnt = 0; continue; }
      if (prev === null) { if (seed === 'first') { prev = v; out[i] = v; continue; } acc += v; cnt++; if (cnt === n) { prev = acc / n; out[i] = prev; } continue; }
      prev = alpha * v + (1 - alpha) * prev; out[i] = prev;
    }
    return out;
  }
  function ema(x, n) { return smoothed(x, n, 2 / (n + 1), 'sma'); }
  function rma(x, n) { return smoothed(x, n, 1 / n, 'sma'); }
  function wma(x, n) {
    var out = nul(x.length), den = n * (n + 1) / 2;
    for (var i = n - 1; i < x.length; i++) { var s = 0, ok = true; for (var j = 0; j < n; j++) { var v = x[i - j]; if (!isNum(v)) { ok = false; break; } s += v * (n - j); } if (ok) out[i] = s / den; }
    return out;
  }
  function stdev(x, n) {
    var m = sma(x, n), out = nul(x.length);
    for (var i = n - 1; i < x.length; i++) { if (m[i] === null) continue; var s = 0; for (var j = i - n + 1; j <= i; j++) s += (x[j] - m[i]) * (x[j] - m[i]); out[i] = Math.sqrt(s / n); }
    return out;
  }
  function highest(x, n) { var out = nul(x.length); for (var i = n - 1; i < x.length; i++) { var h = -Infinity; for (var j = i - n + 1; j <= i; j++) if (isNum(x[j]) && x[j] > h) h = x[j]; out[i] = h === -Infinity ? null : h; } return out; }
  function lowest(x, n) { var out = nul(x.length); for (var i = n - 1; i < x.length; i++) { var l = Infinity; for (var j = i - n + 1; j <= i; j++) if (isNum(x[j]) && x[j] < l) l = x[j]; out[i] = l === Infinity ? null : l; } return out; }
  function sub(a, b) { return a.map(function (v, i) { return isNum(v) && isNum(b[i]) ? v - b[i] : null; }); }
  function mapv(a, f) { return a.map(function (v, i) { return isNum(v) ? f(v, i) : null; }); }
  function change(x, n) { return x.map(function (v, i) { return i >= n && isNum(v) && isNum(x[i - n]) ? v - x[i - n] : null; }); }
  function tr(d, withFirst) { return d.c.map(function (_, i) { if (i === 0) return withFirst ? d.h[0] - d.l[0] : null; var pc = d.c[i - 1]; return Math.max(d.h[i] - d.l[i], Math.abs(d.h[i] - pc), Math.abs(d.l[i] - pc)); }); }
  function atr(d, n) { return rma(tr(d, true), n); }
  function dayOf(t) { return Math.floor((t + IST) / 86400); }
  function src(d, s) {
    if (s === 'open') return d.o; if (s === 'high') return d.h; if (s === 'low') return d.l;
    if (s === 'hl2') return d.c.map(function (_, i) { return (d.h[i] + d.l[i]) / 2; });
    if (s === 'hlc3') return d.c.map(function (_, i) { return (d.h[i] + d.l[i] + d.c[i]) / 3; });
    if (s === 'ohlc4') return d.c.map(function (_, i) { return (d.o[i] + d.h[i] + d.l[i] + d.c[i]) / 4; });
    return d.c;
  }
  function hma(x, n) { var h = Math.max(1, Math.round(n / 2)), s = Math.max(1, Math.round(Math.sqrt(n))); var w1 = wma(x, h), w2 = wma(x, n); return wma(w1.map(function (v, i) { return isNum(v) && isNum(w2[i]) ? 2 * v - w2[i] : null; }), s); }
  function dema(x, n) { var e1 = ema(x, n), e2 = ema(e1, n); return e1.map(function (v, i) { return isNum(v) && isNum(e2[i]) ? 2 * v - e2[i] : null; }); }
  function tema(x, n) { var e1 = ema(x, n), e2 = ema(e1, n), e3 = ema(e2, n); return e1.map(function (v, i) { return isNum(v) && isNum(e2[i]) && isNum(e3[i]) ? 3 * v - 3 * e2[i] + e3[i] : null; }); }
  function vwmaF(x, v, n) { var out = nul(x.length); for (var i = n - 1; i < x.length; i++) { var a = 0, b = 0, ok = true; for (var j = i - n + 1; j <= i; j++) { if (!isNum(x[j]) || !isNum(v[j])) { ok = false; break; } a += x[j] * v[j]; b += v[j]; } if (ok && b > 0) out[i] = a / b; } return out; }
  function alma(x, n, off, sig) { var out = nul(x.length), m = off * (n - 1), s = n / sig; for (var i = n - 1; i < x.length; i++) { var a = 0, w = 0, ok = true; for (var j = 0; j < n; j++) { var v = x[i - n + 1 + j]; if (!isNum(v)) { ok = false; break; } var k = Math.exp(-((j - m) * (j - m)) / (2 * s * s)); a += v * k; w += k; } if (ok) out[i] = a / w; } return out; }
  function kama(x, n, fast, slow) {
    var out = nul(x.length), fsc = 2 / (fast + 1), ssc = 2 / (slow + 1), prev = null;
    for (var i = n; i < x.length; i++) {
      if (!isNum(x[i]) || !isNum(x[i - n])) { prev = null; continue; }
      var ch = Math.abs(x[i] - x[i - n]), vol = 0; for (var j = i - n + 1; j <= i; j++) vol += Math.abs(x[j] - x[j - 1]);
      var er = vol > 0 ? ch / vol : 0, sc = Math.pow(er * (fsc - ssc) + ssc, 2);
      prev = prev === null ? x[i] : prev + sc * (x[i] - prev); out[i] = prev;
    }
    return out;
  }
  function linreg(x, n) { var out = nul(x.length); for (var i = n - 1; i < x.length; i++) { var sx = 0, sy = 0, sxy = 0, sxx = 0, ok = true; for (var j = 0; j < n; j++) { var y = x[i - n + 1 + j]; if (!isNum(y)) { ok = false; break; } sx += j; sy += y; sxy += j * y; sxx += j * j; } if (!ok) continue; var sl = (n * sxy - sx * sy) / (n * sxx - sx * sx), ic = (sy - sl * sx) / n; out[i] = ic + sl * (n - 1); } return out; }

  /* ── the bot's own definitions (parity with ema-scanner) ── */
  function rsiF(x, n) {
    var up = x.map(function (c, i) { return i === 0 || !isNum(c) || !isNum(x[i - 1]) ? null : Math.max(c - x[i - 1], 0); });
    var dn = x.map(function (c, i) { return i === 0 || !isNum(c) || !isNum(x[i - 1]) ? null : Math.max(x[i - 1] - c, 0); });
    var ru = rma(up, n), rd = rma(dn, n);
    return x.map(function (_, i) { if (ru[i] === null || rd[i] === null) return null; if (rd[i] === 0) return ru[i] === 0 ? 50 : 100; return 100 - 100 / (1 + ru[i] / rd[i]); });
  }
  function dmiF(d, diLen, adxLen) {
    var n = d.c.length;
    var pDM = d.c.map(function (_, i) { if (i === 0) return null; var up = d.h[i] - d.h[i - 1], dw = d.l[i - 1] - d.l[i]; return up > dw && up > 0 ? up : 0; });
    var mDM = d.c.map(function (_, i) { if (i === 0) return null; var up = d.h[i] - d.h[i - 1], dw = d.l[i - 1] - d.l[i]; return dw > up && dw > 0 ? dw : 0; });
    var trr = rma(tr(d, false), diLen), p = rma(pDM, diLen), m = rma(mDM, diLen);
    var pDI = nul(n), mDI = nul(n), dx = nul(n);
    for (var i = 0; i < n; i++) {
      if (trr[i] === null || trr[i] === 0) continue;
      if (p[i] !== null) pDI[i] = 100 * p[i] / trr[i]; if (m[i] !== null) mDI[i] = 100 * m[i] / trr[i];
      if (pDI[i] !== null && mDI[i] !== null) { var s = pDI[i] + mDI[i]; dx[i] = Math.abs(pDI[i] - mDI[i]) / (s === 0 ? 1 : s); }
    }
    return { plus: pDI, minus: mDI, adx: rma(dx, adxLen).map(function (v) { return v === null ? null : 100 * v; }) };
  }
  function supertrendF(d, atrLen, factor) {
    var a = atr(d, atrLen), n = d.c.length, line = nul(n), dir = nul(n), pU = null, pL = null, pS = null;
    for (var i = 0; i < n; i++) {
      if (a[i] === null) { pU = pL = pS = null; continue; }
      var s = (d.h[i] + d.l[i]) / 2, up = s + factor * a[i], lo = s - factor * a[i], pc = i > 0 ? d.c[i - 1] : null;
      if (pL !== null) lo = lo > pL || pc < pL ? lo : pL;
      if (pU !== null) up = up < pU || pc > pU ? up : pU;
      var dd; if (pS === null) dd = 1; else if (pS === pU) dd = d.c[i] > up ? -1 : 1; else dd = d.c[i] < lo ? 1 : -1;
      var st = dd === -1 ? lo : up; line[i] = st; dir[i] = dd === -1 ? 1 : -1;
      pU = up; pL = lo; pS = st;
    }
    return { up: line.map(function (v, i) { return dir[i] === 1 ? v : null; }), down: line.map(function (v, i) { return dir[i] === -1 ? v : null; }), line: line, dir: dir };
  }
  function vwapF(d, s, bandK) {
    var n = d.c.length, mid = nul(n), up = nul(n), lo = nul(n), day = null, pv = 0, vol = 0, p2v = 0, broken = false, x = src(d, s);
    for (var i = 0; i < n; i++) {
      var dy = dayOf(d.t[i]); if (dy !== day) { day = dy; pv = 0; vol = 0; p2v = 0; broken = false; }
      if (broken || !isNum(d.v[i])) { broken = true; continue; }
      pv += x[i] * d.v[i]; p2v += x[i] * x[i] * d.v[i]; vol += d.v[i];
      if (vol > 0) { mid[i] = pv / vol; var vr = p2v / vol - mid[i] * mid[i], sd = Math.sqrt(vr > 0 ? vr : 0); up[i] = mid[i] + bandK * sd; lo[i] = mid[i] - bandK * sd; }
    }
    return { vwap: mid, upper: up, lower: lo };
  }

  /* ── the catalogue ── */
  var C = { a: '#2962ff', b: '#f6c343', c: '#ff6d00', d: '#b388ff', e: '#26a69a', f: '#ef5350', g: '#9e9e9e', h: '#4fc3f7' };
  var SRC = { k: 'src', label: 'Source', def: 'close', opts: ['close', 'open', 'high', 'low', 'hl2', 'hlc3', 'ohlc4'] };
  var L = function (k, color) { return { k: k, kind: 'line', color: color }; };
  var H = function (k, color) { return { k: k, kind: 'hist', color: color }; };
  var N = function (k, label, def, min, max, step) { return { k: k, label: label, def: def, min: min == null ? 1 : min, max: max == null ? 500 : max, step: step || 1 }; };
  var LIST = [
    // Trend / moving averages (overlay)
    { id: 'sma', name: 'SMA', group: 'Trend', overlay: true, inputs: [N('n', 'Length', 20), SRC], outputs: [L('ma', C.b)], f: function (d, p, x) { return { ma: sma(x, p.n) }; } },
    { id: 'ema', name: 'EMA', group: 'Trend', overlay: true, inputs: [N('n', 'Length', 9), SRC], outputs: [L('ma', C.a)], f: function (d, p, x) { return { ma: ema(x, p.n) }; } },
    { id: 'wma', name: 'WMA', group: 'Trend', overlay: true, inputs: [N('n', 'Length', 20), SRC], outputs: [L('ma', C.c)], f: function (d, p, x) { return { ma: wma(x, p.n) }; } },
    { id: 'hma', name: 'Hull MA', group: 'Trend', overlay: true, inputs: [N('n', 'Length', 20), SRC], outputs: [L('ma', C.d)], f: function (d, p, x) { return { ma: hma(x, p.n) }; } },
    { id: 'vwma', name: 'VWMA', group: 'Trend', overlay: true, inputs: [N('n', 'Length', 20), SRC], outputs: [L('ma', C.h)], f: function (d, p, x) { return { ma: vwmaF(x, d.v, p.n) }; } },
    { id: 'dema', name: 'DEMA', group: 'Trend', overlay: true, inputs: [N('n', 'Length', 20), SRC], outputs: [L('ma', C.e)], f: function (d, p, x) { return { ma: dema(x, p.n) }; } },
    { id: 'tema', name: 'TEMA', group: 'Trend', overlay: true, inputs: [N('n', 'Length', 20), SRC], outputs: [L('ma', C.f)], f: function (d, p, x) { return { ma: tema(x, p.n) }; } },
    { id: 'rma', name: 'SMMA (RMA)', group: 'Trend', overlay: true, inputs: [N('n', 'Length', 14), SRC], outputs: [L('ma', C.g)], f: function (d, p, x) { return { ma: rma(x, p.n) }; } },
    { id: 'alma', name: 'ALMA', group: 'Trend', overlay: true, inputs: [N('n', 'Length', 9), N('off', 'Offset', 0.85, 0, 1, 0.05), N('sig', 'Sigma', 6, 1, 20, 0.5), SRC], outputs: [L('ma', C.b)], f: function (d, p, x) { return { ma: alma(x, p.n, p.off, p.sig) }; } },
    { id: 'kama', name: 'KAMA', group: 'Trend', overlay: true, inputs: [N('n', 'Length', 10), N('fast', 'Fast', 2), N('slow', 'Slow', 30), SRC], outputs: [L('ma', C.d)], f: function (d, p, x) { return { ma: kama(x, p.n, p.fast, p.slow) }; } },
    { id: 'emacross', name: 'EMA 9 / 21 (bot)', group: 'Trend', overlay: true, inputs: [N('fast', 'Fast', 9), N('slow', 'Slow', 21)], outputs: [L('fast', C.a), L('slow', C.c)], f: function (d, p) { return { fast: ema(d.c, p.fast), slow: ema(d.c, p.slow) }; } },
    { id: 'st', name: 'SuperTrend (bot 10/2)', group: 'Trend', overlay: true, inputs: [N('n', 'ATR length', 10), N('f', 'Factor', 2, 0.5, 10, 0.1)], outputs: [L('up', C.e), L('down', C.f)], f: function (d, p) { var s = supertrendF(d, p.n, p.f); return { up: s.up, down: s.down }; } },
    { id: 'psar', name: 'Parabolic SAR', group: 'Trend', overlay: true, inputs: [N('start', 'Start', 0.02, 0.001, 1, 0.01), N('inc', 'Increment', 0.02, 0.001, 1, 0.01), N('max', 'Max', 0.2, 0.01, 1, 0.01)], outputs: [{ k: 'sar', kind: 'dots', color: C.b }], f: function (d, p) {
      var n = d.c.length, out = nul(n); if (n < 2) return { sar: out };
      var up = d.c[1] >= d.c[0], af = p.start, ep = up ? d.h[0] : d.l[0], sar = up ? d.l[0] : d.h[0];
      for (var i = 1; i < n; i++) {
        sar = sar + af * (ep - sar);
        if (up) { sar = Math.min(sar, d.l[i - 1], i > 1 ? d.l[i - 2] : d.l[i - 1]); if (d.l[i] < sar) { up = false; sar = ep; ep = d.l[i]; af = p.start; } else if (d.h[i] > ep) { ep = d.h[i]; af = Math.min(af + p.inc, p.max); } }
        else { sar = Math.max(sar, d.h[i - 1], i > 1 ? d.h[i - 2] : d.h[i - 1]); if (d.h[i] > sar) { up = true; sar = ep; ep = d.h[i]; af = p.start; } else if (d.l[i] < ep) { ep = d.l[i]; af = Math.min(af + p.inc, p.max); } }
        out[i] = sar;
      }
      return { sar: out };
    } },
    { id: 'ichimoku', name: 'Ichimoku', group: 'Trend', overlay: true, inputs: [N('t', 'Tenkan', 9), N('k', 'Kijun', 26), N('s', 'Senkou B', 52)], outputs: [L('tenkan', C.a), L('kijun', C.f), L('spanA', C.e), L('spanB', C.c)], f: function (d, p) {
      var mid = function (n) { var hh = highest(d.h, n), ll = lowest(d.l, n); return hh.map(function (v, i) { return isNum(v) && isNum(ll[i]) ? (v + ll[i]) / 2 : null; }); };
      var t = mid(p.t), k = mid(p.k), a = t.map(function (v, i) { return isNum(v) && isNum(k[i]) ? (v + k[i]) / 2 : null; }), b = mid(p.s);
      /* spans are drawn at the bar they were computed on (not shifted forward) — honest: no future bars exist */
      return { tenkan: t, kijun: k, spanA: a, spanB: b };
    } },
    { id: 'bb', name: 'Bollinger Bands', group: 'Trend', overlay: true, inputs: [N('n', 'Length', 20), N('k', 'StdDev', 2, 0.5, 5, 0.1), SRC], outputs: [L('upper', C.h), L('basis', C.b), L('lower', C.h)], f: function (d, p, x) { var m = sma(x, p.n), s = stdev(x, p.n); return { upper: m.map(function (v, i) { return isNum(v) ? v + p.k * s[i] : null; }), basis: m, lower: m.map(function (v, i) { return isNum(v) ? v - p.k * s[i] : null; }) }; } },
    { id: 'kc', name: 'Keltner Channels', group: 'Trend', overlay: true, inputs: [N('n', 'Length', 20), N('k', 'Multiplier', 2, 0.5, 5, 0.1)], outputs: [L('upper', C.d), L('basis', C.b), L('lower', C.d)], f: function (d, p) { var m = ema(d.c, p.n), a = atr(d, p.n); return { upper: m.map(function (v, i) { return isNum(v) && isNum(a[i]) ? v + p.k * a[i] : null; }), basis: m, lower: m.map(function (v, i) { return isNum(v) && isNum(a[i]) ? v - p.k * a[i] : null; }) }; } },
    { id: 'dc', name: 'Donchian Channels', group: 'Trend', overlay: true, inputs: [N('n', 'Length', 20)], outputs: [L('upper', C.e), L('basis', C.g), L('lower', C.f)], f: function (d, p) { var u = highest(d.h, p.n), l = lowest(d.l, p.n); return { upper: u, basis: u.map(function (v, i) { return isNum(v) && isNum(l[i]) ? (v + l[i]) / 2 : null; }), lower: l }; } },
    { id: 'env', name: 'Envelopes', group: 'Trend', overlay: true, inputs: [N('n', 'Length', 20), N('pct', 'Percent', 2, 0.1, 20, 0.1), SRC], outputs: [L('upper', C.g), L('basis', C.b), L('lower', C.g)], f: function (d, p, x) { var m = sma(x, p.n); return { upper: mapv(m, function (v) { return v * (1 + p.pct / 100); }), basis: m, lower: mapv(m, function (v) { return v * (1 - p.pct / 100); }) }; } },
    { id: 'linreg', name: 'Linear Regression', group: 'Trend', overlay: true, inputs: [N('n', 'Length', 50), SRC], outputs: [L('lr', C.h)], f: function (d, p, x) { return { lr: linreg(x, p.n) }; } },
    { id: 'vwap', name: 'VWAP (session)', group: 'Volume', overlay: true, inputs: [N('k', 'Band StdDev', 1, 0, 5, 0.5), { k: 'src', label: 'Source', def: 'hlc3', opts: ['hlc3', 'close', 'hl2', 'ohlc4'] }], outputs: [L('upper', C.g), L('vwap', C.d), L('lower', C.g)], intraday: true, f: function (d, p) { return vwapF(d, p.src, p.k); } },
    { id: 'avwap', name: 'Anchored VWAP', group: 'Volume', overlay: true, inputs: [N('bars', 'Anchor: bars back', 100, 2, 100000)], outputs: [L('avwap', C.c)], f: function (d, p) { var n = d.c.length, out = nul(n), a = Math.max(0, n - p.bars), pv = 0, v = 0, x = src(d, 'hlc3'); for (var i = a; i < n; i++) { if (!isNum(d.v[i])) continue; pv += x[i] * d.v[i]; v += d.v[i]; out[i] = v > 0 ? pv / v : null; } return { avwap: out }; } },
    { id: 'pivots', name: 'Pivot Points (classic, prev day)', group: 'Trend', overlay: true, inputs: [], outputs: [L('r2', C.f), L('r1', C.f), L('p', C.b), L('s1', C.e), L('s2', C.e)], intraday: true, f: function (d) {
      var n = d.c.length, o = { r2: nul(n), r1: nul(n), p: nul(n), s1: nul(n), s2: nul(n) }, day = null, H = null, Lw = null, Cl = null, cur = null;
      for (var i = 0; i < n; i++) {
        var dy = dayOf(d.t[i]);
        if (dy !== day) { if (day !== null) cur = { h: H, l: Lw, c: Cl }; day = dy; H = d.h[i]; Lw = d.l[i]; }
        H = Math.max(H, d.h[i]); Lw = Math.min(Lw, d.l[i]); Cl = d.c[i];
        if (cur) { var pp = (cur.h + cur.l + cur.c) / 3; o.p[i] = pp; o.r1[i] = 2 * pp - cur.l; o.s1[i] = 2 * pp - cur.h; o.r2[i] = pp + (cur.h - cur.l); o.s2[i] = pp - (cur.h - cur.l); }
      }
      return o;
    } },
    // Momentum (own pane)
    { id: 'rsi', name: 'RSI', group: 'Momentum', inputs: [N('n', 'Length', 14), SRC], outputs: [L('rsi', C.d)], levels: [70, 30], f: function (d, p, x) { return { rsi: rsiF(x, p.n) }; } },
    { id: 'stoch', name: 'Stochastic', group: 'Momentum', inputs: [N('k', '%K', 14), N('sk', '%K smooth', 3), N('sd', '%D', 3)], outputs: [L('k', C.a), L('d', C.c)], levels: [80, 20], f: function (d, p) { var hh = highest(d.h, p.k), ll = lowest(d.l, p.k); var raw = d.c.map(function (c, i) { return isNum(hh[i]) && isNum(ll[i]) && hh[i] > ll[i] ? 100 * (c - ll[i]) / (hh[i] - ll[i]) : null; }); var k = sma(raw, p.sk); return { k: k, d: sma(k, p.sd) }; } },
    { id: 'stochrsi', name: 'Stoch RSI', group: 'Momentum', inputs: [N('r', 'RSI length', 14), N('s', 'Stoch length', 14), N('k', 'K', 3), N('d', 'D', 3), SRC], outputs: [L('k', C.a), L('d', C.c)], levels: [80, 20], f: function (d, p, x) { var r = rsiF(x, p.r), hh = highest(r, p.s), ll = lowest(r, p.s); var raw = r.map(function (v, i) { return isNum(v) && isNum(hh[i]) && hh[i] > ll[i] ? 100 * (v - ll[i]) / (hh[i] - ll[i]) : null; }); var k = sma(raw, p.k); return { k: k, d: sma(k, p.d) }; } },
    { id: 'macd', name: 'MACD', group: 'Momentum', inputs: [N('f', 'Fast', 12), N('s', 'Slow', 26), N('sig', 'Signal', 9), SRC], outputs: [H('hist', C.g), L('macd', C.a), L('signal', C.c)], f: function (d, p, x) { var m = sub(ema(x, p.f), ema(x, p.s)), s = ema(m, p.sig); return { macd: m, signal: s, hist: sub(m, s) }; } },
    { id: 'cci', name: 'CCI', group: 'Momentum', inputs: [N('n', 'Length', 20)], outputs: [L('cci', C.h)], levels: [100, -100], f: function (d, p) { var x = src(d, 'hlc3'), m = sma(x, p.n), out = nul(x.length); for (var i = p.n - 1; i < x.length; i++) { if (!isNum(m[i])) continue; var md = 0; for (var j = i - p.n + 1; j <= i; j++) md += Math.abs(x[j] - m[i]); md /= p.n; out[i] = md > 0 ? (x[i] - m[i]) / (0.015 * md) : null; } return { cci: out }; } },
    { id: 'roc', name: 'Rate of Change', group: 'Momentum', inputs: [N('n', 'Length', 9), SRC], outputs: [L('roc', C.b)], levels: [0], f: function (d, p, x) { return { roc: x.map(function (v, i) { return i >= p.n && isNum(v) && isNum(x[i - p.n]) && x[i - p.n] !== 0 ? 100 * (v / x[i - p.n] - 1) : null; }) }; } },
    { id: 'mom', name: 'Momentum', group: 'Momentum', inputs: [N('n', 'Length', 10), SRC], outputs: [L('mom', C.a)], levels: [0], f: function (d, p, x) { return { mom: change(x, p.n) }; } },
    { id: 'willr', name: 'Williams %R', group: 'Momentum', inputs: [N('n', 'Length', 14)], outputs: [L('wr', C.d)], levels: [-20, -80], f: function (d, p) { var hh = highest(d.h, p.n), ll = lowest(d.l, p.n); return { wr: d.c.map(function (c, i) { return isNum(hh[i]) && hh[i] > ll[i] ? -100 * (hh[i] - c) / (hh[i] - ll[i]) : null; }) }; } },
    { id: 'adx', name: 'ADX / DMI (bot)', group: 'Momentum', inputs: [N('di', 'DI length', 14), N('adx', 'ADX smoothing', 14)], outputs: [L('adx', C.b), L('plus', C.e), L('minus', C.f)], levels: [25], f: function (d, p) { return dmiF(d, p.di, p.adx); } },
    { id: 'aroon', name: 'Aroon', group: 'Momentum', inputs: [N('n', 'Length', 14)], outputs: [L('up', C.e), L('down', C.f)], f: function (d, p) { var n = d.c.length, u = nul(n), dw = nul(n); for (var i = p.n; i < n; i++) { var hi = i, lo = i; for (var j = i - p.n; j <= i; j++) { if (d.h[j] >= d.h[hi]) hi = j; if (d.l[j] <= d.l[lo]) lo = j; } u[i] = 100 * (p.n - (i - hi)) / p.n; dw[i] = 100 * (p.n - (i - lo)) / p.n; } return { up: u, down: dw }; } },
    { id: 'trix', name: 'TRIX', group: 'Momentum', inputs: [N('n', 'Length', 18)], outputs: [L('trix', C.c)], levels: [0], f: function (d, p) { var e = ema(ema(ema(d.c, p.n), p.n), p.n); return { trix: e.map(function (v, i) { return i > 0 && isNum(v) && isNum(e[i - 1]) && e[i - 1] !== 0 ? 10000 * (v / e[i - 1] - 1) : null; }) }; } },
    { id: 'uo', name: 'Ultimate Oscillator', group: 'Momentum', inputs: [N('a', 'Fast', 7), N('b', 'Middle', 14), N('c', 'Slow', 28)], outputs: [L('uo', C.h)], levels: [70, 30], f: function (d, p) { var n = d.c.length, bp = nul(n), trr = nul(n); for (var i = 1; i < n; i++) { var lo = Math.min(d.l[i], d.c[i - 1]), hi = Math.max(d.h[i], d.c[i - 1]); bp[i] = d.c[i] - lo; trr[i] = hi - lo; } var avg = function (m) { var s1 = sma(bp, m), s2 = sma(trr, m); return s1.map(function (v, i) { return isNum(v) && isNum(s2[i]) && s2[i] > 0 ? v / s2[i] : null; }); }; var A = avg(p.a), B = avg(p.b), Cc = avg(p.c); return { uo: A.map(function (v, i) { return isNum(v) && isNum(B[i]) && isNum(Cc[i]) ? 100 * (4 * v + 2 * B[i] + Cc[i]) / 7 : null; }) }; } },
    { id: 'ao', name: 'Awesome Oscillator', group: 'Momentum', inputs: [], outputs: [H('ao', C.g)], f: function (d) { var x = src(d, 'hl2'); return { ao: sub(sma(x, 5), sma(x, 34)) }; } },
    { id: 'cmo', name: 'Chande Momentum', group: 'Momentum', inputs: [N('n', 'Length', 9)], outputs: [L('cmo', C.d)], levels: [50, -50], f: function (d, p) { var x = d.c, out = nul(x.length); for (var i = p.n; i < x.length; i++) { var u = 0, dw = 0; for (var j = i - p.n + 1; j <= i; j++) { var ch = x[j] - x[j - 1]; if (ch > 0) u += ch; else dw -= ch; } out[i] = u + dw > 0 ? 100 * (u - dw) / (u + dw) : null; } return { cmo: out }; } },
    { id: 'dpo', name: 'Detrended Price Osc.', group: 'Momentum', inputs: [N('n', 'Length', 21)], outputs: [L('dpo', C.c)], levels: [0], f: function (d, p) { var m = sma(d.c, p.n), k = Math.floor(p.n / 2) + 1; return { dpo: d.c.map(function (c, i) { return i >= k && isNum(m[i - k]) ? c - m[i - k] : null; }) }; } },
    { id: 'tsi', name: 'True Strength Index', group: 'Momentum', inputs: [N('l', 'Long', 25), N('s', 'Short', 13), N('sig', 'Signal', 13)], outputs: [L('tsi', C.a), L('signal', C.c)], levels: [0], f: function (d, p) { var m = change(d.c, 1), am = mapv(m, Math.abs), a = ema(ema(m, p.l), p.s), b = ema(ema(am, p.l), p.s); var t = a.map(function (v, i) { return isNum(v) && isNum(b[i]) && b[i] !== 0 ? 100 * v / b[i] : null; }); return { tsi: t, signal: ema(t, p.sig) }; } },
    { id: 'ppo', name: 'PPO', group: 'Momentum', inputs: [N('f', 'Fast', 12), N('s', 'Slow', 26), N('sig', 'Signal', 9)], outputs: [H('hist', C.g), L('ppo', C.a), L('signal', C.c)], f: function (d, p) { var f = ema(d.c, p.f), s = ema(d.c, p.s); var pp = f.map(function (v, i) { return isNum(v) && isNum(s[i]) && s[i] !== 0 ? 100 * (v - s[i]) / s[i] : null; }); var sg = ema(pp, p.sig); return { ppo: pp, signal: sg, hist: sub(pp, sg) }; } },
    { id: 'coppock', name: 'Coppock Curve', group: 'Momentum', inputs: [N('w', 'WMA length', 10), N('l', 'Long ROC', 14), N('s', 'Short ROC', 11)], outputs: [L('cc', C.e)], levels: [0], f: function (d, p) { var roc = function (n) { return d.c.map(function (v, i) { return i >= n && d.c[i - n] !== 0 ? 100 * (v / d.c[i - n] - 1) : null; }); }; var a = roc(p.l), b = roc(p.s); return { cc: wma(a.map(function (v, i) { return isNum(v) && isNum(b[i]) ? v + b[i] : null; }), p.w) }; } },
    // Volume
    { id: 'obv', name: 'On-Balance Volume', group: 'Volume', inputs: [], outputs: [L('obv', C.a)], f: function (d) { var n = d.c.length, out = nul(n), s = 0; for (var i = 0; i < n; i++) { if (!isNum(d.v[i])) { out[i] = null; continue; } if (i > 0) s += d.c[i] > d.c[i - 1] ? d.v[i] : d.c[i] < d.c[i - 1] ? -d.v[i] : 0; out[i] = s; } return { obv: out }; } },
    { id: 'mfi', name: 'Money Flow Index', group: 'Volume', inputs: [N('n', 'Length', 14)], outputs: [L('mfi', C.e)], levels: [80, 20], f: function (d, p) { var x = src(d, 'hlc3'), n = x.length, out = nul(n); for (var i = p.n; i < n; i++) { var po = 0, ne = 0, ok = true; for (var j = i - p.n + 1; j <= i; j++) { if (!isNum(d.v[j])) { ok = false; break; } var mf = x[j] * d.v[j]; if (x[j] > x[j - 1]) po += mf; else if (x[j] < x[j - 1]) ne += mf; } if (ok) out[i] = ne === 0 ? 100 : 100 - 100 / (1 + po / ne); } return { mfi: out }; } },
    { id: 'cmf', name: 'Chaikin Money Flow', group: 'Volume', inputs: [N('n', 'Length', 20)], outputs: [L('cmf', C.h)], levels: [0], f: function (d, p) { var mfv = d.c.map(function (c, i) { var r = d.h[i] - d.l[i]; return isNum(d.v[i]) ? (r > 0 ? ((c - d.l[i]) - (d.h[i] - c)) / r * d.v[i] : 0) : null; }); var a = sma(mfv, p.n), b = sma(d.v, p.n); return { cmf: a.map(function (v, i) { return isNum(v) && isNum(b[i]) && b[i] > 0 ? v / b[i] : null; }) }; } },
    { id: 'ad', name: 'Accumulation / Distribution', group: 'Volume', inputs: [], outputs: [L('ad', C.d)], f: function (d) { var n = d.c.length, out = nul(n), s = 0; for (var i = 0; i < n; i++) { if (!isNum(d.v[i])) continue; var r = d.h[i] - d.l[i]; s += r > 0 ? ((d.c[i] - d.l[i]) - (d.h[i] - d.c[i])) / r * d.v[i] : 0; out[i] = s; } return { ad: out }; } },
    { id: 'volma', name: 'Volume + MA', group: 'Volume', inputs: [N('n', 'Length', 20)], outputs: [H('vol', C.g), L('ma', C.b)], f: function (d, p) { return { vol: d.v.slice(), ma: sma(d.v, p.n) }; } },
    { id: 'relvol', name: 'Relative Volume (bot)', group: 'Volume', inputs: [N('n', 'Length (previous bars)', 20)], outputs: [H('rel', C.h)], levels: [1], f: function (d, p) { var a = sma(d.v, p.n); return { rel: d.v.map(function (v, i) { return i > 0 && isNum(v) && isNum(a[i - 1]) && a[i - 1] > 0 ? v / a[i - 1] : null; }) }; } },
    { id: 'fi', name: 'Force Index', group: 'Volume', inputs: [N('n', 'Length', 13)], outputs: [L('fi', C.c)], levels: [0], f: function (d, p) { return { fi: ema(d.c.map(function (c, i) { return i > 0 && isNum(d.v[i]) ? (c - d.c[i - 1]) * d.v[i] : null; }), p.n) }; } },
    { id: 'eom', name: 'Ease of Movement', group: 'Volume', inputs: [N('n', 'Length', 14)], outputs: [L('eom', C.e)], levels: [0], f: function (d, p) { return { eom: sma(d.c.map(function (_, i) { if (i === 0 || !isNum(d.v[i]) || d.v[i] === 0) return null; var mv = (d.h[i] + d.l[i]) / 2 - (d.h[i - 1] + d.l[i - 1]) / 2; return mv * (d.h[i] - d.l[i]) / d.v[i] * 1e6; }), p.n) }; } },
    { id: 'pvt', name: 'Price Volume Trend', group: 'Volume', inputs: [], outputs: [L('pvt', C.a)], f: function (d) { var n = d.c.length, out = nul(n), s = 0; for (var i = 1; i < n; i++) { if (!isNum(d.v[i]) || d.c[i - 1] === 0) continue; s += (d.c[i] / d.c[i - 1] - 1) * d.v[i]; out[i] = s; } return { pvt: out }; } },
    { id: 'vo', name: 'Volume Oscillator', group: 'Volume', inputs: [N('f', 'Fast', 5), N('s', 'Slow', 10)], outputs: [L('vo', C.d)], levels: [0], f: function (d, p) { var f = ema(d.v, p.f), s = ema(d.v, p.s); return { vo: f.map(function (v, i) { return isNum(v) && isNum(s[i]) && s[i] !== 0 ? 100 * (v - s[i]) / s[i] : null; }) }; } },
    // Volatility
    { id: 'atr', name: 'ATR', group: 'Volatility', inputs: [N('n', 'Length', 14)], outputs: [L('atr', C.f)], f: function (d, p) { return { atr: atr(d, p.n) }; } },
    { id: 'hv', name: 'Historical Volatility', group: 'Volatility', inputs: [N('n', 'Length', 20), N('ann', 'Bars per year', 252, 1, 100000)], outputs: [L('hv', C.c)], f: function (d, p) { var lr = d.c.map(function (c, i) { return i > 0 && c > 0 && d.c[i - 1] > 0 ? Math.log(c / d.c[i - 1]) : null; }); return { hv: mapv(stdev(lr, p.n), function (v) { return 100 * v * Math.sqrt(p.ann); }) }; } },
    { id: 'bbw', name: 'Bollinger Bandwidth', group: 'Volatility', inputs: [N('n', 'Length', 20), N('k', 'StdDev', 2, 0.5, 5, 0.1)], outputs: [L('bbw', C.h)], f: function (d, p) { var m = sma(d.c, p.n), s = stdev(d.c, p.n); return { bbw: m.map(function (v, i) { return isNum(v) && v !== 0 ? 100 * 2 * p.k * s[i] / v : null; }) }; } },
    { id: 'bbp', name: 'Bollinger %B', group: 'Volatility', inputs: [N('n', 'Length', 20), N('k', 'StdDev', 2, 0.5, 5, 0.1)], outputs: [L('pb', C.d)], levels: [1, 0], f: function (d, p) { var m = sma(d.c, p.n), s = stdev(d.c, p.n); return { pb: d.c.map(function (c, i) { return isNum(m[i]) && s[i] > 0 ? (c - (m[i] - p.k * s[i])) / (2 * p.k * s[i]) : null; }) }; } },
    { id: 'stdev', name: 'Standard Deviation', group: 'Volatility', inputs: [N('n', 'Length', 20), SRC], outputs: [L('sd', C.b)], f: function (d, p, x) { return { sd: stdev(x, p.n) }; } },
    { id: 'chop', name: 'Choppiness Index (bot)', group: 'Volatility', inputs: [N('n', 'Length', 14)], outputs: [L('chop', C.g)], levels: [61.8, 38.2], f: function (d, p) { var t = tr(d, true), n = d.c.length, out = nul(n); for (var i = p.n - 1; i < n; i++) { var s = 0, hi = -Infinity, lo = Infinity; for (var j = i - p.n + 1; j <= i; j++) { s += t[j]; if (d.h[j] > hi) hi = d.h[j]; if (d.l[j] < lo) lo = d.l[j]; } var r = hi - lo; out[i] = r > 0 ? 100 * Math.log10(s / r) / Math.log10(p.n) : null; } return { chop: out }; } },
    { id: 'chv', name: 'Chaikin Volatility', group: 'Volatility', inputs: [N('n', 'EMA length', 10), N('r', 'ROC length', 10)], outputs: [L('chv', C.c)], levels: [0], f: function (d, p) { var e = ema(d.h.map(function (h, i) { return h - d.l[i]; }), p.n); return { chv: e.map(function (v, i) { return i >= p.r && isNum(v) && isNum(e[i - p.r]) && e[i - p.r] !== 0 ? 100 * (v / e[i - p.r] - 1) : null; }) }; } },
    { id: 'natr', name: 'ATR %', group: 'Volatility', inputs: [N('n', 'Length', 14)], outputs: [L('natr', C.f)], f: function (d, p) { var a = atr(d, p.n); return { natr: a.map(function (v, i) { return isNum(v) && d.c[i] > 0 ? 100 * v / d.c[i] : null; }) }; } },
    // F&O
    { id: 'oi', name: 'Open Interest', group: 'F&O', inputs: [], outputs: [H('oi', C.h)], needs: 'oi', f: function (d) { return { oi: (d.oi || []).slice() }; } },
    { id: 'oichg', name: 'OI change', group: 'F&O', inputs: [], outputs: [H('chg', C.b)], needs: 'oi', f: function (d) { var o = d.oi || []; return { chg: o.map(function (v, i) { return i > 0 && isNum(v) && isNum(o[i - 1]) ? v - o[i - 1] : null; }) }; } },
  ];
  var BY = {}; LIST.forEach(function (x) { BY[x.id] = x; });

  function params(def, p) { var o = {}; (def.inputs || []).forEach(function (inp) { var v = p && p[inp.k] != null ? p[inp.k] : inp.def; o[inp.k] = inp.opts ? (inp.opts.indexOf(v) >= 0 ? v : inp.def) : Math.max(inp.min, Math.min(inp.max, Number(v))); }); return o; }
  function compute(id, data, p, srcSeries) {
    var def = BY[id]; if (!def) throw new Error('unknown indicator ' + id);
    var pp = params(def, p);
    if (def.needs === 'oi' && !(data.oi && data.oi.some(isNum))) return { _note: 'no open interest in these bars' };
    var x = srcSeries || src(data, pp.src || 'close');
    return def.f(data, pp, x);
  }
  var API = { LIST: LIST.map(function (x) { var c = {}; Object.keys(x).forEach(function (k) { if (k !== 'f') c[k] = x[k]; }); return c; }), compute: compute, params: params,
    _core: { sma: sma, ema: ema, rma: rma, wma: wma, atr: atr, rsi: rsiF, dmi: dmiF, supertrend: supertrendF, vwap: vwapF, stdev: stdev } };
  root.ChartKitInd = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  /* as a Web Worker: { id, reqs:[{ key, id, params, srcKey? }], data } → { id, out: { key: result } } */
  if (typeof root.importScripts === 'function' && typeof root.postMessage === 'function' && !root.document) {
    root.onmessage = function (e) {
      var m = e.data || {}, out = {}, errs = {};
      (m.reqs || []).forEach(function (r) {
        try {
          var s = null;
          if (r.srcKey) { var parts = r.srcKey.split('.'); s = out[parts[0]] && out[parts[0]][parts[1]]; }
          out[r.key] = compute(r.id, m.data, r.params, s || null);
        } catch (err) { errs[r.key] = String(err && err.message || err); }
      });
      root.postMessage({ id: m.id, out: out, errs: errs });
    };
  }
})(typeof self !== 'undefined' ? self : typeof window !== 'undefined' ? window : this);
