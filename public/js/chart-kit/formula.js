/* public/js/chart-kit/formula.js — Pro Chart phase 10: the screener's formula language (no eval; a small parser).
 *
 *   ChartKitFormula.compile(text) → { ok, run(bars) → value at the last bar, at(bars, i), error }
 *   Values: numbers and series. Bars: [{ o, h, l, c, v }] oldest → newest.
 *   names   open high low close volume (o h l c v) · chg (% vs previous close) · gap (% open vs previous close)
 *           candle patterns: doji hammer shootingstar bullengulf bearengulf bullharami bearharami morningstar
 *           eveningstar bullmarubozu bearmarubozu threewhite threeblack   (true on the bar where they complete)
 *   funcs   sma(x,n) ema(x,n) rsi(x,n) atr(n) highest(x,n) lowest(x,n) avg(x,n) roc(x,n) stdev(x,n)
 *           crossup(a,b) crossdown(a,b) abs(x) max(a,b) min(a,b) supertrend(n,f) (1 up / −1 down)
 *   ops     + − * / · > < >= <= == != · and or not · ( ) · x[k] = value k bars back
 *   e.g.    close > ema(close,20) and rsi(close,14) > 60 and volume > 2*avg(volume,20)
 *           crossup(ema(close,9), ema(close,21)) or bullengulf
 * Errors say where (position) and what. Rule maths matches the chart: EMA seeds with the SMA, RSI/ATR use RMA.
 */
(function (root) {
  'use strict';
  var PAT = root.ChartKitPat || (typeof require === 'function' ? (function () { try { return require('./patterns.js'); } catch (e) { return null; } })() : null);
  var FIELDS = { open: 'o', high: 'h', low: 'l', close: 'c', volume: 'v', o: 'o', h: 'h', l: 'l', c: 'c', v: 'v' };
  var FUNCS = { sma: 2, ema: 2, rsi: 2, atr: 1, highest: 2, lowest: 2, avg: 2, roc: 2, stdev: 2, crossup: 2, crossdown: 2, abs: 1, max: 2, min: 2, supertrend: 2 };

  function lex(src) {
    var t = [], i = 0, m;
    var re = /\s*(?:(\d+(?:\.\d+)?)|([A-Za-z_][A-Za-z0-9_]*)|(>=|<=|==|!=|&&|\|\||[-+*/()<>,\[\]!]))/y;
    while (i < src.length) {
      if (/^\s*$/.test(src.slice(i))) break;
      re.lastIndex = i; m = re.exec(src);
      if (!m) throw new Error('સમજાયું નહીં: "' + src.slice(i, i + 12) + '" (position ' + i + ')');
      if (m[1]) t.push({ k: 'num', v: Number(m[1]), at: i });
      else if (m[2]) { var w = m[2].toLowerCase(); t.push(w === 'and' || w === 'or' || w === 'not' ? { k: 'op', v: w, at: i } : { k: 'id', v: w, at: i }); }
      else t.push({ k: 'op', v: m[3] === '&&' ? 'and' : m[3] === '||' ? 'or' : m[3] === '!' ? 'not' : m[3], at: i });
      i = re.lastIndex;
    }
    return t;
  }
  function parse(src) {
    var T = lex(src), p = 0;
    var peek = function () { return T[p]; }, take = function (v) { var x = T[p]; if (!x || (v && x.v !== v)) throw new Error('અહીં "' + v + '" જોઈએ (position ' + (x ? x.at : src.length) + ')'); p++; return x; };
    var isOp = function (v) { var x = T[p]; return x && x.k === 'op' && x.v === v; };
    function or() { var a = and(); while (isOp('or')) { p++; a = { t: 'bin', op: 'or', a: a, b: and() }; } return a; }
    function and() { var a = not(); while (isOp('and')) { p++; a = { t: 'bin', op: 'and', a: a, b: not() }; } return a; }
    function not() { if (isOp('not')) { p++; return { t: 'not', a: not() }; } return cmp(); }
    function cmp() { var a = add(); var x = peek(); if (x && x.k === 'op' && ['>', '<', '>=', '<=', '==', '!='].indexOf(x.v) >= 0) { p++; return { t: 'bin', op: x.v, a: a, b: add() }; } return a; }
    function add() { var a = mul(); while (isOp('+') || isOp('-')) { var o = T[p++].v; a = { t: 'bin', op: o, a: a, b: mul() }; } return a; }
    function mul() { var a = unary(); while (isOp('*') || isOp('/')) { var o = T[p++].v; a = { t: 'bin', op: o, a: a, b: unary() }; } return a; }
    function unary() { if (isOp('-')) { p++; return { t: 'neg', a: unary() }; } return post(); }
    function post() { var a = prim(); while (isOp('[')) { p++; var k = take(); if (k.k !== 'num') throw new Error('[ ] માં આંકડો જોઈએ (position ' + k.at + ')'); take(']'); a = { t: 'off', a: a, k: k.v }; } return a; }
    function prim() {
      var x = T[p++];
      if (!x) throw new Error('formula અધૂરી છે');
      if (x.k === 'num') return { t: 'num', v: x.v };
      if (x.k === 'op' && x.v === '(') { var e = or(); take(')'); return e; }
      if (x.k === 'id') {
        if (isOp('(')) {
          if (!FUNCS[x.v]) throw new Error('"' + x.v + '" નામનું function નથી (position ' + x.at + ')');
          p++; var args = [];
          if (!isOp(')')) { args.push(or()); while (isOp(',')) { p++; args.push(or()); } }
          take(')');
          var need = FUNCS[x.v];
          if (x.v === 'rsi' && args.length === 1) args.unshift({ t: 'field', f: 'c' });
          if (args.length !== need) throw new Error(x.v + '() ને ' + need + ' input જોઈએ (position ' + x.at + ')');
          return { t: 'fn', f: x.v, args: args };
        }
        if (FIELDS[x.v]) return { t: 'field', f: FIELDS[x.v] };
        if (x.v === 'chg' || x.v === 'gap') return { t: x.v };
        if (PAT && PAT.CANDLE[x.v]) return { t: 'pat', id: x.v };
        throw new Error('"' + x.v + '" ઓળખાયું નહીં (position ' + x.at + ')');
      }
      throw new Error('"' + x.v + '" અહીં ન આવે (position ' + x.at + ')');
    }
    var tree = or();
    if (p < T.length) throw new Error('"' + T[p].v + '" વધારાનું છે (position ' + T[p].at + ')');
    return tree;
  }

  /* series helpers over plain arrays (null = unknown) */
  function smaA(x, n) { var o = new Array(x.length).fill(null), s = 0, k = 0; for (var i = 0; i < x.length; i++) { if (x[i] == null) { s = 0; k = 0; continue; } s += x[i]; k++; if (k > n) { s -= x[i - n]; k = n; } if (k === n) o[i] = s / n; } return o; }
  function emaA(x, n) { var o = new Array(x.length).fill(null), a = 2 / (n + 1), prev = null, seed = [], i; for (i = 0; i < x.length; i++) { if (x[i] == null) continue; if (prev == null) { seed.push(x[i]); if (seed.length === n) { prev = seed.reduce(function (s, v) { return s + v; }, 0) / n; o[i] = prev; } continue; } prev = x[i] * a + prev * (1 - a); o[i] = prev; } return o; }
  function rmaA(x, n) { var o = new Array(x.length).fill(null), prev = null, seed = []; for (var i = 0; i < x.length; i++) { if (x[i] == null) continue; if (prev == null) { seed.push(x[i]); if (seed.length === n) { prev = seed.reduce(function (s, v) { return s + v; }, 0) / n; o[i] = prev; } continue; } prev = (prev * (n - 1) + x[i]) / n; o[i] = prev; } return o; }
  function rsiA(x, n) { var g = [null], l = [null]; for (var i = 1; i < x.length; i++) { var d = x[i] != null && x[i - 1] != null ? x[i] - x[i - 1] : null; g.push(d == null ? null : Math.max(0, d)); l.push(d == null ? null : Math.max(0, -d)); } var ag = rmaA(g, n), al = rmaA(l, n); return ag.map(function (v, i) { return v == null || al[i] == null ? null : al[i] === 0 ? 100 : 100 - 100 / (1 + v / al[i]); }); }
  function winA(x, n, f) { var o = new Array(x.length).fill(null); for (var i = n - 1; i < x.length; i++) { var w = x.slice(i - n + 1, i + 1); if (w.some(function (v) { return v == null; })) continue; o[i] = f(w); } return o; }

  function compile(text) {
    var tree;
    try { tree = parse(String(text || '')); } catch (e) { return { ok: false, error: e.message }; }
    function build(bars) {
      var memo = new Map(), id = 0;
      var col = function (f) { return bars.map(function (b) { var v = b[f]; return v == null ? null : Number(v); }); };
      var cacheKey = function (node) { if (!node._k) node._k = 'n' + (id++); return node._k; };
      function arr(node) {                     // the node as a whole series
        var k = cacheKey(node); if (memo.has(k)) return memo.get(k);
        var out, i, n = bars.length;
        switch (node.t) {
          case 'num': out = new Array(n).fill(node.v); break;
          case 'field': out = col(node.f); break;
          case 'chg': { var c = col('c'); out = c.map(function (v, j) { return j && c[j - 1] ? (v / c[j - 1] - 1) * 100 : null; }); break; }
          case 'gap': { var c2 = col('c'), o2 = col('o'); out = o2.map(function (v, j) { return j && c2[j - 1] ? (v / c2[j - 1] - 1) * 100 : null; }); break; }
          case 'pat': { var B = bars.map(function (b) { return { open: b.o, high: b.h, low: b.l, close: b.c }; }); out = []; for (i = 0; i < n; i++) out.push(PAT.CANDLE[node.id].fn(B, i) ? 1 : 0); break; }
          case 'off': { var a0 = arr(node.a); out = a0.map(function (_, j) { return j - node.k >= 0 ? a0[j - node.k] : null; }); break; }
          case 'neg': out = arr(node.a).map(function (v) { return v == null ? null : -v; }); break;
          case 'not': out = arr(node.a).map(function (v) { return v == null ? null : v ? 0 : 1; }); break;
          case 'bin': {
            var A = arr(node.a), Bv = arr(node.b), op = node.op;
            out = A.map(function (a, j) {
              var b = Bv[j];
              if (op === 'and') return a == null || b == null ? 0 : a && b ? 1 : 0;
              if (op === 'or') return (a || b) ? 1 : 0;
              if (a == null || b == null) return null;
              switch (op) { case '+': return a + b; case '-': return a - b; case '*': return a * b; case '/': return b === 0 ? null : a / b;
                case '>': return a > b ? 1 : 0; case '<': return a < b ? 1 : 0; case '>=': return a >= b ? 1 : 0; case '<=': return a <= b ? 1 : 0; case '==': return a === b ? 1 : 0; case '!=': return a !== b ? 1 : 0; }
              return null;
            });
            break;
          }
          case 'fn': {
            var f = node.f, g = node.args, N = function (q) { if (q.t !== 'num' || !(q.v >= 1) || q.v > 500) throw new Error(f + '(): length 1..500 નો આંકડો જોઈએ'); return Math.round(q.v); };
            if (f === 'sma' || f === 'avg') out = smaA(arr(g[0]), N(g[1]));
            else if (f === 'ema') out = emaA(arr(g[0]), N(g[1]));
            else if (f === 'rsi') out = rsiA(arr(g[0]), N(g[1]));
            else if (f === 'atr') { var h = col('h'), l = col('l'), c3 = col('c'); out = rmaA(h.map(function (v, j) { return j ? Math.max(v - l[j], Math.abs(v - c3[j - 1]), Math.abs(l[j] - c3[j - 1])) : v - l[j]; }), N(g[0])); }
            else if (f === 'highest') out = winA(arr(g[0]), N(g[1]), function (w) { return Math.max.apply(null, w); });
            else if (f === 'lowest') out = winA(arr(g[0]), N(g[1]), function (w) { return Math.min.apply(null, w); });
            else if (f === 'stdev') out = winA(arr(g[0]), N(g[1]), function (w) { var m = w.reduce(function (s, v) { return s + v; }, 0) / w.length; return Math.sqrt(w.reduce(function (s, v) { return s + (v - m) * (v - m); }, 0) / w.length); });
            else if (f === 'roc') { var x = arr(g[0]), k = N(g[1]); out = x.map(function (v, j) { return j >= k && x[j - k] ? (v / x[j - k] - 1) * 100 : null; }); }
            else if (f === 'crossup' || f === 'crossdown') { var a1 = arr(g[0]), b1 = arr(g[1]); out = a1.map(function (v, j) { if (!j || v == null || b1[j] == null || a1[j - 1] == null || b1[j - 1] == null) return 0; return f === 'crossup' ? (a1[j - 1] <= b1[j - 1] && v > b1[j] ? 1 : 0) : (a1[j - 1] >= b1[j - 1] && v < b1[j] ? 1 : 0); }); }
            else if (f === 'abs') out = arr(g[0]).map(function (v) { return v == null ? null : Math.abs(v); });
            else if (f === 'max' || f === 'min') { var a2 = arr(g[0]), b2 = arr(g[1]); out = a2.map(function (v, j) { return v == null || b2[j] == null ? null : Math[f](v, b2[j]); }); }
            else if (f === 'supertrend') {
              var n2 = N(g[0]), fac = g[1].t === 'num' ? g[1].v : 3, H2 = col('h'), L2 = col('l'), C2 = col('c');
              var tr = H2.map(function (v, j) { return j ? Math.max(v - L2[j], Math.abs(v - C2[j - 1]), Math.abs(L2[j] - C2[j - 1])) : v - L2[j]; }), at = rmaA(tr, n2);
              out = new Array(n).fill(null); var ub = null, lb = null, dir = 1;
              for (i = 0; i < n; i++) {
                if (at[i] == null) continue;
                var mid = (H2[i] + L2[i]) / 2, u = mid + fac * at[i], d = mid - fac * at[i];
                ub = ub == null || u < ub || C2[i - 1] > ub ? u : ub; lb = lb == null || d > lb || C2[i - 1] < lb ? d : lb;
                if (dir === 1 && C2[i] < lb) dir = -1; else if (dir === -1 && C2[i] > ub) dir = 1;
                out[i] = dir;
              }
            }
            break;
          }
          default: out = new Array(n).fill(null);
        }
        memo.set(k, out); return out;
      }
      return arr;
    }
    return {
      ok: true, tree: tree,
      series: function (bars) { return build(bars)(tree); },
      run: function (bars) { if (!bars.length) return null; var s = build(bars)(tree); return s[s.length - 1]; },
    };
  }
  var api = { compile: compile, FUNCS: Object.keys(FUNCS) };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.ChartKitFormula = api;
})(typeof self !== 'undefined' ? self : typeof window !== 'undefined' ? window : this);
