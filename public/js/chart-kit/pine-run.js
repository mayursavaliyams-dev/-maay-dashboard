/* public/js/chart-kit/pine-run.js — Pro Chart phase 13: run a parsed Pine Script bar by bar.
 *
 * ChartKitPine.run(parsed, bars, opts) → { ok, errors, warnings, inputs, decl, plots, shapes, hlines, fills, bg, barcolor,
 *                                           labels, lines, boxes, tables, alerts, alertEvents, strategy, ms }
 *   bars  { t:[sec], o:[], h:[], l:[], c:[], v:[] } oldest → newest
 *   opts  { inputs:{id:value}, symbol, tf:'5'|'D'|…, mintick, others:{'SYM|TF': bars}, maxErrors }
 * Pine semantics kept: every bar runs the script once; `var` keeps its value; x[n] reads history; every call site of
 * ta.* / user functions keeps its own history; na propagates; request.security runs the script on the higher time
 * frame and gives the CONFIRMED higher bar (lookahead off, no repaint); strategy orders fill at the next bar open,
 * stops / limits inside the bar on TradingView's open→nearer extreme→other extreme→close path.
 * Read only: nothing here can place an order. INFO_ONLY.
 */
(function (root) {
  'use strict';
  var NS = root.ChartKitPine || (root.ChartKitPine = {});
  var IST = 19800000;
  var NA = NaN;
  var isNa = function (x) { return x === undefined || x === null || (typeof x === 'number' && isNaN(x)); };
  var num = function (x) { return typeof x === 'number' ? x : x === true ? 1 : x === false ? 0 : isNa(x) ? NA : Number(x); };
  var truthy = function (x) { return x === true || (typeof x === 'number' && !isNaN(x) && x !== 0); };
  function RunError(msg, line) { var e = new Error(msg); e.pine = true; e.line = line; return e; }
  var BreakSig = { b: 1 }, ContSig = { c: 1 };

  /* ── colours: {r,g,b,t} (t = transparency 0..100, Pine style); na colour = null ── */
  var PALETTE = { aqua: '00BCD4', black: '363A45', blue: '2196F3', fuchsia: 'E040FB', gray: '787B86', green: '4CAF50', lime: '00E676', maroon: '880E4F', navy: '311B92', olive: '808000', orange: 'FF9800', purple: '9C27B0', red: 'FF5252', silver: 'B2B5BE', teal: '00897B', white: 'FFFFFF', yellow: 'FFEB3B' };
  function hexColor(h) {
    var r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16), a = h.length >= 8 ? parseInt(h.slice(6, 8), 16) : 255;
    return { r: r, g: g, b: b, t: Math.round((1 - a / 255) * 100) };
  }
  function cssColor(c) { if (!c || typeof c !== 'object') return null; return 'rgba(' + c.r + ',' + c.g + ',' + c.b + ',' + Math.max(0, Math.min(1, 1 - (c.t || 0) / 100)).toFixed(3) + ')'; }
  NS.cssColor = cssColor;

  /* ── timeframe helpers (NSE session anchored at 09:15 IST, like TradingView) ── */
  function tfInfo(tf) {
    var s = String(tf == null ? '' : tf).toUpperCase().trim();
    if (s === '' ) return null;
    var m;
    if ((m = /^(\d+)S$/.exec(s))) return { kind: 'S', n: Number(m[1]), sec: Number(m[1]), str: s };
    if ((m = /^(\d*)D$/.exec(s))) return { kind: 'D', n: Number(m[1] || 1), sec: 86400 * Number(m[1] || 1), str: (m[1] && m[1] !== '1' ? m[1] : '') + 'D' };
    if ((m = /^(\d*)W$/.exec(s))) return { kind: 'W', n: Number(m[1] || 1), sec: 604800 * Number(m[1] || 1), str: (m[1] && m[1] !== '1' ? m[1] : '') + 'W' };
    if ((m = /^(\d*)M$/.exec(s))) return { kind: 'M', n: Number(m[1] || 1), sec: 2592000 * Number(m[1] || 1), str: (m[1] && m[1] !== '1' ? m[1] : '') + 'M' };
    if ((m = /^(\d+)$/.exec(s))) return { kind: 'm', n: Number(m[1]), sec: 60 * Number(m[1]), str: String(Number(m[1])) };
    if ((m = /^(\d+)H$/.exec(s))) return { kind: 'm', n: 60 * Number(m[1]), sec: 3600 * Number(m[1]), str: String(60 * Number(m[1])) };
    return null;
  }
  NS.tfInfo = tfInfo;
  /* bucket start (sec) of a bar time (sec) for a timeframe */
  function bucketOf(tSec, info) {
    var ms = tSec * 1000 + IST, d = new Date(ms), dayStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    if (info.kind === 'S') return Math.floor(tSec / info.n) * info.n;
    if (info.kind === 'm') { var mins = d.getUTCHours() * 60 + d.getUTCMinutes(), b = Math.floor((mins - 555) / info.n); return (dayStart - IST) / 1000 + (555 + b * info.n) * 60; }
    if (info.kind === 'D') return (dayStart - IST) / 1000;
    if (info.kind === 'W') { var wd = (d.getUTCDay() + 6) % 7; return (dayStart - wd * 86400000 - IST) / 1000; }
    return (Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - IST) / 1000;
  }
  NS.bucketOf = bucketOf;
  function aggregate(bars, info) {
    var o = { t: [], o: [], h: [], l: [], c: [], v: [], last: [] }, cur = null;
    for (var i = 0; i < bars.t.length; i++) {
      var b = bucketOf(bars.t[i], info);
      if (cur === null || b !== cur) { cur = b; o.t.push(b); o.o.push(bars.o[i]); o.h.push(bars.h[i]); o.l.push(bars.l[i]); o.c.push(bars.c[i]); o.v.push(bars.v ? (bars.v[i] || 0) : 0); o.last.push(i); }
      else { var k = o.t.length - 1; if (bars.h[i] > o.h[k]) o.h[k] = bars.h[i]; if (bars.l[i] < o.l[k]) o.l[k] = bars.l[i]; o.c[k] = bars.c[i]; o.v[k] += bars.v ? (bars.v[i] || 0) : 0; o.last[k] = i; }
    }
    return o;
  }
  NS.aggregate = aggregate;

  /* ── Pine arrays / drawing objects ── */
  function PArr(a) { this.a = a || []; }
  var objSeq = 0;

  /* ── the runner ── */
  function run(parsed, bars, opts) {
    opts = opts || {};
    var t0 = Date.now();
    var n = bars.t.length;
    var errors = [], warnings = [];
    var decl = parsed.decl, declNamed = {};
    var R = {
      ok: true, errors: errors, warnings: warnings, inputs: [], decl: null,
      plots: [], shapes: [], hlines: [], fills: [], bg: [], barcolor: new Array(n).fill(null),
      labels: [], lines: [], boxes: [], tables: [], alerts: [], alertEvents: [], strategy: null, secVals: null,
    };
    var ctx = {
      b: 0, n: n, bars: bars, store: new Map(), sites: new Map(), varEntries: [], funcs: {}, outPlots: new Map(), outShapes: new Map(),
      outBg: new Map(), inputsByKey: {}, inputOrder: 0, opts: opts, steps: 0,
    };
    var symbol = String(opts.symbol || 'SYMBOL'), tfStr = (tfInfo(opts.tf) || { str: String(opts.tf || '') }).str, mintick = opts.mintick || 0.05;
    var cutTicker = function (s) { s = String(s || ''); return s.indexOf(':') >= 0 ? s.split(':')[1] : s; };

    /* declaration (indicator / strategy) */
    function evalConst(node) { try { return evalExpr(node, rootScope(), ''); } catch (e) { return null; } }
    Object.keys(decl.named).forEach(function (k) { declNamed[k] = decl.named[k]; });
    var DECL_PARAMS = decl.fn.name === 'strategy'
      ? ['title', 'shorttitle', 'overlay', 'format', 'precision', 'scale', 'pyramiding', 'calc_on_order_fills', 'calc_on_every_tick', 'max_bars_back', 'backtest_fill_limits_assumption', 'default_qty_type', 'default_qty_value', 'initial_capital', 'currency', 'slippage', 'commission_type', 'commission_value', 'process_orders_on_close']
      : ['title', 'shorttitle', 'overlay', 'format', 'precision', 'scale', 'max_bars_back', 'timeframe', 'timeframe_gaps', 'explicit_plot_zorder', 'max_lines_count', 'max_labels_count', 'max_boxes_count'];
    decl.args.forEach(function (a, i) { if (DECL_PARAMS[i] && !declNamed[DECL_PARAMS[i]]) declNamed[DECL_PARAMS[i]] = a; });

    var builtins = makeBuiltins();
    var D = {};
    /* program-level function definitions are hoisted */
    parsed.ast.body.forEach(function (s) { if (s.t === 'func') ctx.funcs[s.name] = s; });

    function rootScope() { return { vars: {}, parent: null }; }
    Object.keys(declNamed).forEach(function (k) { D[k] = evalConst(declNamed[k]); });
    R.decl = { kind: decl.fn.name, title: D.title || '', overlay: D.overlay === true, maxLabels: D.max_labels_count || 50, maxLines: D.max_lines_count || 50, maxBoxes: D.max_boxes_count || 50, precision: D.precision };
    var strat = decl.fn.name === 'strategy' ? makeStrategy(D) : null;

    /* ── storage ── */
    function entry(key) { var e = ctx.store.get(key); if (!e) { e = { a: new Array(n), cur: NA, init: false, isVar: false }; ctx.store.set(key, e); } return e; }
    function setVal(e, v) { e.cur = v; e.a[ctx.b] = v; }
    function hist(e, k) { if (k === 0) return e.cur; var i = ctx.b - k; if (i < 0) return NA; var v = e.a[i]; return v === undefined ? NA : v; }
    function lookup(scope, name) { for (var s = scope; s; s = s.parent) if (Object.prototype.hasOwnProperty.call(s.vars, name)) return s.vars[name]; return null; }
    function site(key) {
      var s = ctx.sites.get(key);
      if (!s) { s = { bar: -1, st: {}, prev: null, h: {} }; ctx.sites.set(key, s); }
      if (s.bar !== ctx.b) { s.prev = clone(s.st); s.bar = ctx.b; } else if (s.prev) s.st = clone(s.prev);
      return s;
    }
    function clone(o) { var c = {}; for (var k in o) c[k] = o[k]; return c; }
    /* history of an argument at a call site: hs(s, 'src', value) records today's value and returns the array */
    function hs(s, name, v) { var a = s.h[name] || (s.h[name] = new Array(n)); a[ctx.b] = v; return a; }
    function back(a, k) { var i = ctx.b - k; return i < 0 ? NA : (a[i] === undefined ? NA : a[i]); }

    /* ── statements ── */
    function execBlock(stmts, scope, prefix) {
      var last = NA;
      for (var i = 0; i < stmts.length; i++) last = execStmt(stmts[i], scope, prefix);
      return last;
    }
    function execStmt(s, scope, prefix) {
      if (++ctx.steps > 5e7) throw RunError('script બહુ લાંબો ચાલે છે (loop?) — અટકાવ્યો', s.line);
      switch (s.t) {
        case 'decl': {
          var key = prefix + 'v' + s.id, e = entry(key);
          scope.vars[s.name] = key;
          if (s.mode) {
            if (!e.isVar) { e.isVar = true; ctx.varEntries.push(e); }
            if (!e.init) { e.init = true; setVal(e, castType(evalExpr(s.expr, scope, prefix), s.type)); }
            return e.cur;
          }
          var v = castType(evalExpr(s.expr, scope, prefix), s.type);
          setVal(e, v); return v;
        }
        case 'tuple': {
          var tv = evalExpr(s.expr, scope, prefix);
          if (!Array.isArray(tv)) throw RunError('tuple ([a, b] = ...) માટે જમણી બાજુ પણ tuple જોઈએ', s.line);
          s.names.forEach(function (nm, i) {
            if (nm === '_') return;
            var k2 = s.reassign ? lookup(scope, nm) : prefix + 'v' + s.id + ':' + i;
            if (!k2) throw RunError('"' + nm + '" પહેલાં declare નથી થયું', s.line);
            if (!s.reassign) scope.vars[nm] = k2;
            setVal(entry(k2), tv[i]);
          });
          return tv;
        }
        case 'assign': {
          var k = lookup(scope, s.name);
          if (!k) throw RunError('"' + s.name + '" પહેલાં declare નથી થયું (":=" પહેલાં "=" જોઈએ)', s.line);
          var en = entry(k), val = evalExpr(s.expr, scope, prefix);
          if (s.op !== ':=') { var a = en.cur, op = s.op[0]; val = op === '+' && (typeof a === 'string' || typeof val === 'string') ? String(a) + String(val) : arith(op, num(a), num(val)); }
          setVal(en, val); return val;
        }
        case 'expr': return evalExpr(s.expr, scope, prefix);
        case 'func': return NA;
        case 'break': throw BreakSig;
        case 'continue': throw ContSig;
        default: throw RunError('અજાણ્યું statement ' + s.t, s.line);
      }
    }
    function castType(v, type) {
      if (type === 'int' && typeof v === 'number' && !isNaN(v)) return Math.trunc(v);
      return v;
    }
    function arith(op, a, b) {
      switch (op) { case '+': return a + b; case '-': return a - b; case '*': return a * b; case '/': return b === 0 ? NA : a / b; case '%': return b === 0 ? NA : a % b; }
      return NA;
    }

    /* ── expressions ── */
    function dotted(node) { if (node.t === 'id') return node.name; if (node.t === 'member') { var p = dotted(node.obj); return p == null ? null : p + '.' + node.name; } return null; }
    function evalExpr(e, scope, prefix) {
      switch (e.t) {
        case 'num': return e.v;
        case 'str': return e.v;
        case 'bool': return e.v;
        case 'color': return hexColor(e.v);
        case 'id': {
          var k = lookup(scope, e.name);
          if (k) return entry(k).cur;
          return builtinVar(e.name, 0, e);
        }
        case 'member': {
          var nm = dotted(e);
          if (nm != null) {
            var head = nm.split('.')[0], kk = lookup(scope, head);
            if (!kk) return builtinVar(nm, 0, e);
            var obj = entry(kk).cur;
            return memberOf(obj, e.name, e);
          }
          return memberOf(evalExpr(e.obj, scope, prefix), e.name, e);
        }
        case 'index': {
          var kn = evalExpr(e.i, scope, prefix); kn = Math.round(num(kn));
          if (isNaN(kn) || kn < 0) throw RunError('[ ] માં 0 કે વધારે આંકડો જોઈએ', e.line);
          var a = e.a;
          if (a.t === 'id') { var k2 = lookup(scope, a.name); if (k2) return hist(entry(k2), kn); if (isSeriesVar(a.name)) return builtinVar(a.name, kn, a); }
          if (a.t === 'member') { var dn = dotted(a); if (dn && !lookup(scope, dn.split('.')[0]) && isSeriesVar(dn)) return builtinVar(dn, kn, a); }
          /* any other expression: keep its own history at this place */
          var hk = prefix + 'x' + e.id, he = entry(hk), cur = evalExpr(a, scope, prefix);
          if (Array.isArray(cur) || cur instanceof PArr) return cur;
          setVal(he, cur); return hist(he, kn);
        }
        case 'un': {
          var x = evalExpr(e.a, scope, prefix);
          if (e.op === 'not') return isNa(x) ? NA : !truthy(x);
          if (e.op === '-') return -num(x);
          return num(x);
        }
        case 'bin': {
          if (e.op === 'and') { var l = evalExpr(e.a, scope, prefix); if (!truthy(l)) return false; return truthy(evalExpr(e.b, scope, prefix)); }
          if (e.op === 'or') { var l2 = evalExpr(e.a, scope, prefix); if (truthy(l2)) return true; return truthy(evalExpr(e.b, scope, prefix)); }
          var A = evalExpr(e.a, scope, prefix), B = evalExpr(e.b, scope, prefix);
          switch (e.op) {
            case '+': if (typeof A === 'string' || typeof B === 'string') return (isNa(A) ? 'NaN' : String(A)) + (isNa(B) ? 'NaN' : String(B)); return num(A) + num(B);
            case '-': case '*': case '/': case '%': return arith(e.op, num(A), num(B));
            case '==': return eqv(A, B);
            case '!=': return (isNa(A) || isNa(B)) ? (typeof A === 'string' || typeof B === 'string' ? A !== B : false) : !eqv(A, B);
            case '<': return num(A) < num(B); case '>': return num(A) > num(B);
            case '<=': return num(A) <= num(B); case '>=': return num(A) >= num(B);
          }
          return NA;
        }
        case 'tern': return truthy(evalExpr(e.c, scope, prefix)) ? evalExpr(e.a, scope, prefix) : evalExpr(e.b, scope, prefix);
        case 'tuplelit': return e.items.map(function (x) { return evalExpr(x, scope, prefix); });
        case 'if': {
          if (truthy(evalExpr(e.cond, scope, prefix))) return execBlock(e.then, { vars: {}, parent: scope }, prefix);
          if (e.els) return execBlock(e.els, { vars: {}, parent: scope }, prefix);
          return NA;
        }
        case 'for': {
          var from = num(evalExpr(e.from, scope, prefix)), to = num(evalExpr(e.to, scope, prefix)), by = e.by ? num(evalExpr(e.by, scope, prefix)) : (to >= from ? 1 : -1);
          if (isNaN(from) || isNaN(to) || !by) return NA;
          var fs = { vars: {}, parent: scope }, ik = prefix + 'v' + e.id; fs.vars[e.name] = ik;
          var res = NA, guard = 0;
          for (var i = from; by > 0 ? i <= to : i >= to; i += by) {
            if (++guard > 200000) throw RunError('for loop 2,00,000 થી વધુ વાર — અટકાવ્યો', e.line);
            setVal(entry(ik), i);
            try { res = execBlock(e.body, { vars: {}, parent: fs }, prefix); } catch (sig) { if (sig === BreakSig) break; if (sig === ContSig) continue; throw sig; }
          }
          return res;
        }
        case 'forin': {
          var it = evalExpr(e.iter, scope, prefix), arr = it instanceof PArr ? it.a : Array.isArray(it) ? it : [];
          var fs2 = { vars: {}, parent: scope }, nk = prefix + 'v' + e.id + 'n', xk = prefix + 'v' + e.id + 'i';
          fs2.vars[e.name] = nk; if (e.idx) fs2.vars[e.idx] = xk;
          var r2 = NA;
          for (var j = 0; j < arr.length; j++) {
            setVal(entry(nk), arr[j]); if (e.idx) setVal(entry(xk), j);
            try { r2 = execBlock(e.body, { vars: {}, parent: fs2 }, prefix); } catch (sig2) { if (sig2 === BreakSig) break; if (sig2 === ContSig) continue; throw sig2; }
          }
          return r2;
        }
        case 'while': {
          var r3 = NA, g2 = 0;
          while (truthy(evalExpr(e.cond, scope, prefix))) {
            if (++g2 > 200000) throw RunError('while loop 2,00,000 થી વધુ વાર — અટકાવ્યો', e.line);
            try { r3 = execBlock(e.body, { vars: {}, parent: scope }, prefix); } catch (sig3) { if (sig3 === BreakSig) break; if (sig3 === ContSig) continue; throw sig3; }
          }
          return r3;
        }
        case 'switch': {
          var subj = e.subj ? evalExpr(e.subj, scope, prefix) : undefined;
          for (var c = 0; c < e.cases.length; c++) {
            var cs = e.cases[c], hit;
            if (cs.cond === null) hit = true;
            else { var cv = evalExpr(cs.cond, scope, prefix); hit = e.subj ? eqv(subj, cv) : truthy(cv); }
            if (hit) return execBlock(cs.body, { vars: {}, parent: scope }, prefix);
          }
          return NA;
        }
        case 'call': return callExpr(e, scope, prefix);
      }
      throw RunError('અજાણ્યું expression ' + e.t, e.line);
    }
    function eqv(A, B) {
      if (isNa(A) || isNa(B)) return false;
      if (typeof A === 'object' && typeof B === 'object' && A && B && 'r' in A && 'r' in B) return A.r === B.r && A.g === B.g && A.b === B.b && A.t === B.t;
      if (typeof A === 'boolean' || typeof B === 'boolean') return truthy(A) === truthy(B);
      return A === B;
    }
    function memberOf(obj, name, e) {
      if (obj && typeof obj === 'object' && name in obj) return obj[name];
      throw RunError('"' + name + '" field મળ્યું નથી', e.line);
    }

    /* ── calls ── */
    function callExpr(e, scope, prefix) {
      var name = dotted(e.fn);
      if (name == null) throw RunError('આ રીતે function call support નથી', e.line);
      /* user function */
      if (ctx.funcs[name] && !lookup(scope, name)) {
        var f = ctx.funcs[name], fscope = { vars: {}, parent: null }, fp = prefix + 'f' + e.id + '/';
        f.params.forEach(function (p, i) {
          var v = i < e.args.length ? evalExpr(e.args[i], scope, prefix) : (e.named[p.name] ? evalExpr(e.named[p.name], scope, prefix) : (p.def ? evalExpr(p.def, scope, prefix) : NA));
          var pk = fp + 'p' + i, pe = entry(pk); setVal(pe, v); fscope.vars[p.name] = pk;
        });
        return execBlock(f.body, fscope, fp);
      }
      /* method-style calls on our objects / arrays: arr.push(x), lbl.set_text(...) */
      if (e.fn.t === 'member') {
        var head = name.split('.')[0], hk = lookup(scope, head);
        if (hk) {
          var objv = entry(hk).cur, meth = e.fn.name;
          var ns = objv instanceof PArr ? 'array' : objv && objv._k ? objv._k : null;
          if (ns && builtins[ns + '.' + meth]) return builtins[ns + '.' + meth](args(e, scope, prefix, [objv]), e, scope, prefix);
          throw RunError('"' + name + '" support નથી', e.line);
        }
      }
      var fn = builtins[name];
      if (!fn) throw RunError('"' + name + '()" હજુ support નથી', e.line);
      if (fn.lazy) return fn(e, scope, prefix);
      return fn(args(e, scope, prefix), e, scope, prefix);
    }
    function args(e, scope, prefix, pre) {
      var a = (pre || []).concat(e.args.map(function (x) { return evalExpr(x, scope, prefix); }));
      var named = {};
      Object.keys(e.named).forEach(function (k) { named[k] = evalExpr(e.named[k], scope, prefix); });
      return { a: a, k: named, site: prefix + 'c' + e.id };
    }
    /* positional + named → object by a parameter list */
    function P(ar, names) { var o = {}; names.forEach(function (nm, i) { o[nm] = ar.k[nm] !== undefined ? ar.k[nm] : ar.a[i]; }); return o; }

    /* ── built-in variables ── */
    var SERIES_VARS = { open: 1, high: 1, low: 1, close: 1, volume: 1, time: 1, time_close: 1, bar_index: 1, hl2: 1, hlc3: 1, ohlc4: 1, hlcc4: 1, year: 1, month: 1, dayofmonth: 1, dayofweek: 1, hour: 1, minute: 1, second: 1, weekofyear: 1, 'ta.tr': 1, 'ta.obv': 1, 'ta.vwap': 1, 'ta.accdist': 1, 'strategy.position_size': 1, 'strategy.equity': 1, 'strategy.netprofit': 1, 'strategy.position_avg_price': 1, 'strategy.opentrades': 1, 'strategy.closedtrades': 1 };
    function isSeriesVar(nm) { return !!SERIES_VARS[nm]; }
    function ohlcAt(i) { return { o: bars.o[i], h: bars.h[i], l: bars.l[i], c: bars.c[i], v: bars.v ? bars.v[i] : NA, t: bars.t[i] * 1000 }; }
    function istParts(ms) { var d = new Date(ms + IST); return d; }
    function builtinVar(nm, k, node) {
      var i = ctx.b - (k || 0);
      if (SERIES_VARS[nm] && i < 0) return NA;
      switch (nm) {
        case 'open': return bars.o[i]; case 'high': return bars.h[i]; case 'low': return bars.l[i]; case 'close': return bars.c[i];
        case 'volume': return bars.v ? num(bars.v[i]) : NA;
        case 'hl2': return (bars.h[i] + bars.l[i]) / 2; case 'hlc3': return (bars.h[i] + bars.l[i] + bars.c[i]) / 3;
        case 'ohlc4': return (bars.o[i] + bars.h[i] + bars.l[i] + bars.c[i]) / 4; case 'hlcc4': return (bars.h[i] + bars.l[i] + 2 * bars.c[i]) / 4;
        case 'time': return bars.t[i] * 1000;
        case 'time_close': { var tf = tfInfo(opts.tf); return (bars.t[i] + (tf ? tf.sec : 60)) * 1000; }
        case 'bar_index': return i;
        case 'last_bar_index': return n - 1;
        case 'timenow': return Date.now();
        case 'year': return istParts(bars.t[i] * 1000).getUTCFullYear(); case 'month': return istParts(bars.t[i] * 1000).getUTCMonth() + 1;
        case 'dayofmonth': return istParts(bars.t[i] * 1000).getUTCDate(); case 'dayofweek': return istParts(bars.t[i] * 1000).getUTCDay() + 1;
        case 'hour': return istParts(bars.t[i] * 1000).getUTCHours(); case 'minute': return istParts(bars.t[i] * 1000).getUTCMinutes();
        case 'second': return istParts(bars.t[i] * 1000).getUTCSeconds();
        case 'weekofyear': { var d = istParts(bars.t[i] * 1000), j1 = Date.UTC(d.getUTCFullYear(), 0, 1); return Math.ceil(((d - j1) / 86400000 + new Date(j1).getUTCDay() + 1) / 7); }
        case 'na': return NA;
        case 'true': return true; case 'false': return false;
        case 'barstate.isfirst': return ctx.b === 0; case 'barstate.islast': return ctx.b === n - 1;
        case 'barstate.isconfirmed': return opts.lastConfirmed === false ? ctx.b !== n - 1 : true;
        case 'barstate.isrealtime': return false; case 'barstate.ishistory': return true; case 'barstate.isnew': return true; case 'barstate.islastconfirmedhistory': return ctx.b === n - 1;
        case 'syminfo.tickerid': return opts.tickerid || ('NSE:' + symbol); case 'syminfo.ticker': return cutTicker(symbol); case 'syminfo.prefix': return 'NSE';
        case 'syminfo.mintick': return mintick; case 'syminfo.pointvalue': return 1; case 'syminfo.currency': return 'INR'; case 'syminfo.timezone': return 'Asia/Kolkata';
        case 'syminfo.type': return /NIFTY|SENSEX/.test(symbol) ? 'index' : 'stock'; case 'syminfo.description': return symbol; case 'syminfo.root': return cutTicker(symbol); case 'syminfo.session': return 'regular';
        case 'timeframe.period': return tfStr; case 'timeframe.multiplier': { var ti = tfInfo(opts.tf); return ti ? ti.n : 1; }
        case 'timeframe.isintraday': { var t2 = tfInfo(opts.tf); return !!t2 && (t2.kind === 'm' || t2.kind === 'S'); }
        case 'timeframe.isminutes': { var t3 = tfInfo(opts.tf); return !!t3 && t3.kind === 'm'; } case 'timeframe.isseconds': { var t4 = tfInfo(opts.tf); return !!t4 && t4.kind === 'S'; }
        case 'timeframe.isdaily': { var t5 = tfInfo(opts.tf); return !!t5 && t5.kind === 'D'; } case 'timeframe.isweekly': { var t6 = tfInfo(opts.tf); return !!t6 && t6.kind === 'W'; }
        case 'timeframe.ismonthly': { var t7 = tfInfo(opts.tf); return !!t7 && t7.kind === 'M'; } case 'timeframe.isdwm': { var t8 = tfInfo(opts.tf); return !!t8 && /D|W|M/.test(t8.kind); }
        case 'ta.tr': return trAt(i, false);
        case 'ta.obv': return taSeries('obv', i); case 'ta.vwap': return taSeries('vwap', i); case 'ta.accdist': return taSeries('accdist', i);
        case 'math.pi': return Math.PI; case 'math.e': return Math.E; case 'math.phi': return 1.618033988749895; case 'math.rphi': return 0.618033988749895;
      }
      if (/^strategy\./.test(nm)) { if (!strat) return nm === 'strategy.long' ? 'long' : nm === 'strategy.short' ? 'short' : NA; var sv = strat.variable(nm, k || 0); if (sv !== undefined) return sv; }
      var c = CONST[nm]; if (c !== undefined) return typeof c === 'function' ? c() : c;
      if (/^color\.(\w+)$/.test(nm) && PALETTE[nm.slice(6)]) return hexColor(PALETTE[nm.slice(6)]);
      if (ctx.funcs[nm]) throw RunError('"' + nm + '" function છે — () સાથે બોલાવો', node && node.line);
      throw RunError('"' + nm + '" ઓળખાયું નહીં', node && node.line);
    }
    function trAt(i, handleNa) { if (i < 0) return NA; if (i === 0) return handleNa ? bars.h[0] - bars.l[0] : NA; var pc = bars.c[i - 1]; return Math.max(bars.h[i] - bars.l[i], Math.abs(bars.h[i] - pc), Math.abs(bars.l[i] - pc)); }
    /* series built once for the whole chart (obv, vwap, accdist) */
    var whole = {};
    function taSeries(id, i) {
      if (!whole[id]) {
        var a = new Array(n), s = 0, pv = 0, vv = 0, day = null;
        for (var j = 0; j < n; j++) {
          var v = bars.v ? num(bars.v[j]) : 0; if (isNaN(v)) v = 0;
          if (id === 'obv') { if (j > 0) s += bars.c[j] > bars.c[j - 1] ? v : bars.c[j] < bars.c[j - 1] ? -v : 0; a[j] = s; }
          else if (id === 'accdist') { var rg = bars.h[j] - bars.l[j]; s += rg ? ((2 * bars.c[j] - bars.l[j] - bars.h[j]) / rg) * v : 0; a[j] = s; }
          else { var dk = istParts(bars.t[j] * 1000).toISOString().slice(0, 10); if (dk !== day) { day = dk; pv = 0; vv = 0; } var tp = (bars.h[j] + bars.l[j] + bars.c[j]) / 3; pv += tp * v; vv += v; a[j] = vv ? pv / vv : tp; }
        }
        whole[id] = a;
      }
      return whole[id][i];
    }
    var CONST = {
      'plot.style_line': 'line', 'plot.style_linebr': 'linebr', 'plot.style_stepline': 'stepline', 'plot.style_stepline_diamond': 'stepline', 'plot.style_steplinebr': 'stepline', 'plot.style_histogram': 'histogram', 'plot.style_columns': 'columns', 'plot.style_circles': 'circles', 'plot.style_cross': 'cross', 'plot.style_area': 'area', 'plot.style_areabr': 'area',
      'shape.triangleup': 'triangleup', 'shape.triangledown': 'triangledown', 'shape.arrowup': 'arrowup', 'shape.arrowdown': 'arrowdown', 'shape.circle': 'circle', 'shape.square': 'square', 'shape.diamond': 'diamond', 'shape.cross': 'cross', 'shape.xcross': 'xcross', 'shape.flag': 'flag', 'shape.labelup': 'labelup', 'shape.labeldown': 'labeldown',
      'location.abovebar': 'abovebar', 'location.belowbar': 'belowbar', 'location.top': 'top', 'location.bottom': 'bottom', 'location.absolute': 'absolute',
      'size.auto': 'auto', 'size.tiny': 'tiny', 'size.small': 'small', 'size.normal': 'normal', 'size.large': 'large', 'size.huge': 'huge',
      'hline.style_solid': 'solid', 'hline.style_dotted': 'dotted', 'hline.style_dashed': 'dashed',
      'line.style_solid': 'solid', 'line.style_dotted': 'dotted', 'line.style_dashed': 'dashed', 'line.style_arrow_left': 'solid', 'line.style_arrow_right': 'solid', 'line.style_arrow_both': 'solid',
      'extend.none': 'none', 'extend.left': 'left', 'extend.right': 'right', 'extend.both': 'both',
      'xloc.bar_index': 'bar_index', 'xloc.bar_time': 'bar_time', 'yloc.price': 'price', 'yloc.abovebar': 'abovebar', 'yloc.belowbar': 'belowbar',
      'label.style_label_up': 'label_up', 'label.style_label_down': 'label_down', 'label.style_label_left': 'label_left', 'label.style_label_right': 'label_right', 'label.style_label_center': 'label_center', 'label.style_none': 'none', 'label.style_circle': 'circle', 'label.style_square': 'square', 'label.style_diamond': 'diamond', 'label.style_triangleup': 'triangleup', 'label.style_triangledown': 'triangledown', 'label.style_arrowup': 'arrowup', 'label.style_arrowdown': 'arrowdown', 'label.style_xcross': 'xcross', 'label.style_cross': 'cross', 'label.style_flag': 'flag', 'label.style_label_lower_left': 'label_up', 'label.style_label_lower_right': 'label_up', 'label.style_label_upper_left': 'label_down', 'label.style_label_upper_right': 'label_down', 'label.style_text_outline': 'none',
      'position.top_left': 'top_left', 'position.top_center': 'top_center', 'position.top_right': 'top_right', 'position.middle_left': 'middle_left', 'position.middle_center': 'middle_center', 'position.middle_right': 'middle_right', 'position.bottom_left': 'bottom_left', 'position.bottom_center': 'bottom_center', 'position.bottom_right': 'bottom_right',
      'text.align_left': 'left', 'text.align_center': 'center', 'text.align_right': 'right', 'text.align_top': 'top', 'text.align_bottom': 'bottom', 'text.wrap_auto': 'auto', 'text.wrap_none': 'none',
      'font.family_default': 'default', 'font.family_monospace': 'monospace',
      'display.all': 'all', 'display.none': 'none', 'display.pane': 'pane', 'display.data_window': 'data_window', 'display.price_scale': 'price_scale', 'display.status_line': 'status_line',
      'alert.freq_all': 'all', 'alert.freq_once_per_bar': 'once_per_bar', 'alert.freq_once_per_bar_close': 'once_per_bar_close',
      'barmerge.lookahead_on': true, 'barmerge.lookahead_off': false, 'barmerge.gaps_on': true, 'barmerge.gaps_off': false,
      'format.price': 'price', 'format.volume': 'volume', 'format.percent': 'percent', 'format.inherit': 'inherit', 'format.mintick': 'mintick',
      'scale.right': 'right', 'scale.left': 'left', 'scale.none': 'none',
      'currency.INR': 'INR', 'currency.USD': 'USD', 'currency.NONE': 'NONE',
      'order.ascending': 'asc', 'order.descending': 'desc',
      'dayofweek.sunday': 1, 'dayofweek.monday': 2, 'dayofweek.tuesday': 3, 'dayofweek.wednesday': 4, 'dayofweek.thursday': 5, 'dayofweek.friday': 6, 'dayofweek.saturday': 7,
      'session.regular': 'regular', 'session.extended': 'extended', 'adjustment.none': 'none', 'adjustment.splits': 'splits', 'adjustment.dividends': 'dividends',
      'strategy.long': 'long', 'strategy.short': 'short', 'strategy.fixed': 'fixed', 'strategy.cash': 'cash', 'strategy.percent_of_equity': 'percent_of_equity',
      'strategy.commission.percent': 'percent', 'strategy.commission.cash_per_contract': 'cash_per_contract', 'strategy.commission.cash_per_order': 'cash_per_order',
      'strategy.direction.all': 'all', 'strategy.direction.long': 'long', 'strategy.direction.short': 'short',
      'strategy.oca.none': 'none', 'strategy.oca.cancel': 'cancel', 'strategy.oca.reduce': 'reduce',
      'color.na': null, 'xloc.bar_index_': 'bar_index',
    };

    /* ── built-in functions ── */
    function makeBuiltins() {
      var B = {};
      var simple = function (f) { return function (ar) { return f.apply(null, ar.a); }; };
      /* math */
      B['math.abs'] = simple(function (x) { return Math.abs(num(x)); });
      B['math.ceil'] = simple(function (x) { return Math.ceil(num(x)); });
      B['math.floor'] = simple(function (x) { return Math.floor(num(x)); });
      B['math.round'] = function (ar) { var x = num(ar.a[0]), p = ar.a[1] !== undefined ? num(ar.a[1]) : (ar.k.precision !== undefined ? num(ar.k.precision) : 0); if (!p) return Math.round(x); var m = Math.pow(10, p); return Math.round(x * m) / m; };
      B['math.round_to_mintick'] = simple(function (x) { return Math.round(num(x) / mintick) * mintick; });
      B['math.sqrt'] = simple(function (x) { return Math.sqrt(num(x)); });
      B['math.pow'] = simple(function (x, y) { return Math.pow(num(x), num(y)); });
      B['math.log'] = simple(function (x) { return Math.log(num(x)); });
      B['math.log10'] = simple(function (x) { return Math.log10(num(x)); });
      B['math.exp'] = simple(function (x) { return Math.exp(num(x)); });
      B['math.sign'] = simple(function (x) { return Math.sign(num(x)); });
      B['math.sin'] = simple(function (x) { return Math.sin(num(x)); }); B['math.cos'] = simple(function (x) { return Math.cos(num(x)); });
      B['math.tan'] = simple(function (x) { return Math.tan(num(x)); }); B['math.atan'] = simple(function (x) { return Math.atan(num(x)); });
      B['math.asin'] = simple(function (x) { return Math.asin(num(x)); }); B['math.acos'] = simple(function (x) { return Math.acos(num(x)); });
      B['math.todegrees'] = simple(function (x) { return num(x) * 180 / Math.PI; }); B['math.toradians'] = simple(function (x) { return num(x) * Math.PI / 180; });
      B['math.max'] = function (ar) { var v = ar.a.map(num); return v.some(isNaN) ? NA : Math.max.apply(null, v); };
      B['math.min'] = function (ar) { var v = ar.a.map(num); return v.some(isNaN) ? NA : Math.min.apply(null, v); };
      B['math.avg'] = function (ar) { var v = ar.a.map(num); return v.some(isNaN) ? NA : v.reduce(function (s, x) { return s + x; }, 0) / v.length; };
      B['math.random'] = function (ar) { var lo = ar.a[0] !== undefined ? num(ar.a[0]) : 0, hi = ar.a[1] !== undefined ? num(ar.a[1]) : 1; return lo + Math.random() * (hi - lo); };
      B['math.sum'] = function (ar) { var s = site(ar.site), src = hs(s, 's', num(ar.a[0])), L = Math.round(num(ar.a[1])); return windowAgg(src, L, function (w) { return w.reduce(function (x, y) { return x + y; }, 0); }); };
      B['nz'] = function (ar) { var x = ar.a[0]; return isNa(x) ? (ar.a[1] !== undefined ? ar.a[1] : (x && typeof x === 'object' ? null : 0)) : x; };
      B['na'] = function (ar) { return isNa(ar.a[0]); };
      B['fixnan'] = function (ar) { var s = site(ar.site), x = ar.a[0]; if (!isNa(x)) s.st.last = x; return isNa(x) ? (s.st.last === undefined ? NA : s.st.last) : x; };
      B['int'] = simple(function (x) { return isNa(x) ? NA : Math.trunc(num(x)); });
      B['float'] = simple(function (x) { return num(x); });
      B['bool'] = simple(function (x) { return truthy(x); });
      B['string'] = simple(function (x) { return String(x); });
      B['max_bars_back'] = function () { return NA; };
      B['runtime.error'] = function (ar) { throw RunError('runtime.error: ' + ar.a[0]); };
      B['timeframe.in_seconds'] = function (ar) { var ti = tfInfo(ar.a[0] === undefined ? opts.tf : ar.a[0]); return ti ? ti.sec : NA; };
      B['timeframe.from_seconds'] = function (ar) { var s = num(ar.a[0]); return s % 86400 === 0 ? (s / 86400) + 'D' : s % 60 === 0 ? String(s / 60) : s + 'S'; };
      B['timeframe.change'] = function (ar) { var ti = tfInfo(ar.a[0]); if (!ti || ctx.b === 0) return ctx.b === 0; return bucketOf(bars.t[ctx.b], ti) !== bucketOf(bars.t[ctx.b - 1], ti); };
      /* strings */
      B['str.tostring'] = function (ar) { return toStr(ar.a[0], ar.a[1] !== undefined ? ar.a[1] : ar.k.format); };
      B['str.format'] = function (ar) { var f = String(ar.a[0]), vals = ar.a.slice(1); return f.replace(/\{(\d+)(?:,[^}]*)?\}/g, function (m, i) { return toStr(vals[Number(i)]); }); };
      B['str.length'] = simple(function (s) { return String(s).length; });
      B['str.contains'] = simple(function (s, x) { return String(s).indexOf(String(x)) >= 0; });
      B['str.startswith'] = simple(function (s, x) { return String(s).indexOf(String(x)) === 0; });
      B['str.endswith'] = simple(function (s, x) { s = String(s); x = String(x); return s.slice(s.length - x.length) === x; });
      B['str.replace_all'] = simple(function (s, a, b) { return String(s).split(String(a)).join(String(b)); });
      B['str.replace'] = simple(function (s, a, b) { return String(s).replace(String(a), String(b)); });
      B['str.upper'] = simple(function (s) { return String(s).toUpperCase(); }); B['str.lower'] = simple(function (s) { return String(s).toLowerCase(); });
      B['str.substring'] = simple(function (s, a, b) { return String(s).substring(num(a), b === undefined ? undefined : num(b)); });
      B['str.split'] = simple(function (s, d) { return new PArr(String(s).split(String(d))); });
      B['str.tonumber'] = simple(function (s) { var x = Number(s); return isNaN(x) ? NA : x; });
      B['str.pos'] = simple(function (s, x) { var p = String(s).indexOf(String(x)); return p < 0 ? NA : p; });
      B['str.trim'] = simple(function (s) { return String(s).trim(); });
      B['str.repeat'] = simple(function (s, k, sep) { return new Array(Math.max(0, num(k))).fill(String(s)).join(sep === undefined ? '' : String(sep)); });
      B['str.format_time'] = function (ar) { var t = num(ar.a[0]); if (isNaN(t)) return 'NaN'; var d = new Date(t + IST).toISOString(); return d.slice(0, 10) + ' ' + d.slice(11, 16); };
      B['ticker.new'] = simple(function (p, t) { return String(p) + ':' + String(t); });
      B['ticker.standard'] = simple(function (t) { return String(t); }); B['ticker.modify'] = simple(function (t) { return String(t); });
      /* colours */
      B['color.new'] = function (ar) { var c = ar.a[0]; if (!c || typeof c !== 'object') return null; var tr = num(ar.a[1] !== undefined ? ar.a[1] : ar.k.transp); return { r: c.r, g: c.g, b: c.b, t: isNaN(tr) ? 0 : tr }; };
      B['color.rgb'] = function (ar) { return { r: num(ar.a[0]), g: num(ar.a[1]), b: num(ar.a[2]), t: ar.a[3] !== undefined ? num(ar.a[3]) : 0 }; };
      B['color.r'] = simple(function (c) { return c ? c.r : NA; }); B['color.g'] = simple(function (c) { return c ? c.g : NA; });
      B['color.b'] = simple(function (c) { return c ? c.b : NA; }); B['color.t'] = simple(function (c) { return c ? c.t : NA; });
      B['color.from_gradient'] = function (ar) {
        var v = num(ar.a[0]), lo = num(ar.a[1]), hi = num(ar.a[2]), c1 = ar.a[3], c2 = ar.a[4];
        if (isNaN(v) || !c1 || !c2) return null; var f = hi === lo ? 0 : Math.max(0, Math.min(1, (v - lo) / (hi - lo)));
        return { r: Math.round(c1.r + (c2.r - c1.r) * f), g: Math.round(c1.g + (c2.g - c1.g) * f), b: Math.round(c1.b + (c2.b - c1.b) * f), t: c1.t + (c2.t - c1.t) * f };
      };
      /* time */
      B['timestamp'] = function (ar) {
        var a = ar.a;
        if (a.length === 1 && typeof a[0] === 'string') return parseTs(a[0]);
        if (a.length === 2 && typeof a[0] === 'string' && typeof a[1] === 'string') return parseTs(a[1]);
        var off = typeof a[0] === 'string' ? a.shift() : null, tz = off ? tzOffset(off) : IST;
        return Date.UTC(num(a[0]), num(a[1]) - 1, num(a[2]), num(a[3] || 0), num(a[4] || 0), num(a[5] || 0)) - tz;
      };
      B['time'] = function (ar) { return timeFn(ar, false); };
      B['time_close'] = function (ar) { return timeFn(ar, true); };
      /* dayofyear is not a TradingView built-in; it is accepted here (scripts pasted from elsewhere use it) and noted */
      B['dayofyear'] = function (ar) { var t = num(ar.a[0] !== undefined ? ar.a[0] : bars.t[ctx.b] * 1000); if (isNaN(t)) return NA; var d = new Date(t + IST); if (!ctx.warnedDoy) { ctx.warnedDoy = true; warnings.push({ msg: 'dayofyear() TradingView માં નથી — અહીં ચલાવ્યું, પણ TradingView આ script સ્વીકારશે નહીં' }); } return Math.floor((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86400000) + 1; };
      ['year', 'month', 'dayofmonth', 'dayofweek', 'hour', 'minute', 'second', 'weekofyear'].forEach(function (nm) {
        B[nm] = function (ar) { var t = num(ar.a[0]); if (isNaN(t)) return NA; var d = new Date(t + IST); return nm === 'year' ? d.getUTCFullYear() : nm === 'month' ? d.getUTCMonth() + 1 : nm === 'dayofmonth' ? d.getUTCDate() : nm === 'dayofweek' ? d.getUTCDay() + 1 : nm === 'hour' ? d.getUTCHours() : nm === 'minute' ? d.getUTCMinutes() : nm === 'second' ? d.getUTCSeconds() : Math.ceil((((d - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86400000) + new Date(Date.UTC(d.getUTCFullYear(), 0, 1)).getUTCDay() + 1) / 7); };
      });
      /* inputs */
      var inputFn = function (kind, names) {
        return function (ar, e) {
          var p = P(ar, names), id = String(p.title || ('input ' + (++ctx.inputOrder))), key = 'in' + e.id;
          if (!ctx.inputsByKey[key]) {
            var srcName = kind === 'source' ? (e.args[0] && e.args[0].t === 'id' ? e.args[0].name : (e.named.defval && e.named.defval.t === 'id' ? e.named.defval.name : 'close')) : null;
            var meta = { key: key, id: id, kind: kind, title: p.title || id, defval: kind === 'source' ? srcName : p.defval, options: p.options instanceof PArr ? p.options.a : Array.isArray(p.options) ? p.options : null, min: p.minval, max: p.maxval, step: p.step, group: p.group || null, inline: p.inline || null, tooltip: p.tooltip || null, line: e.line };
            ctx.inputsByKey[key] = meta; R.inputs.push(meta);
          }
          var meta2 = ctx.inputsByKey[key], over = opts.inputs ? (opts.inputs[key] !== undefined ? opts.inputs[key] : opts.inputs[meta2.title]) : undefined;
          var v = over !== undefined ? over : (kind === 'source' ? meta2.defval : p.defval);
          if (kind === 'source') return builtinVar(String(v), 0, e);
          if (kind === 'int') return Math.round(num(v));
          if (kind === 'float' || kind === 'price') return num(v);
          if (kind === 'bool') return v === true || v === 'true';
          if (kind === 'color') return typeof v === 'string' ? hexColor(v.replace('#', '')) : v;
          if (kind === 'time') return num(v);
          return v;
        };
      };
      B['input'] = inputFn('auto', ['defval', 'title', 'tooltip', 'inline', 'group', 'confirm', 'display']);
      B['input.int'] = inputFn('int', ['defval', 'title', 'minval', 'maxval', 'step', 'tooltip', 'inline', 'group', 'confirm', 'display']);
      B['input.float'] = inputFn('float', ['defval', 'title', 'minval', 'maxval', 'step', 'tooltip', 'inline', 'group', 'confirm', 'display']);
      B['input.bool'] = inputFn('bool', ['defval', 'title', 'tooltip', 'inline', 'group', 'confirm', 'display']);
      B['input.string'] = inputFn('string', ['defval', 'title', 'options', 'tooltip', 'inline', 'group', 'confirm', 'display']);
      B['input.color'] = inputFn('color', ['defval', 'title', 'tooltip', 'inline', 'group', 'confirm', 'display']);
      B['input.source'] = inputFn('source', ['defval', 'title', 'tooltip', 'inline', 'group', 'display']);
      B['input.timeframe'] = inputFn('timeframe', ['defval', 'title', 'options', 'tooltip', 'inline', 'group', 'confirm', 'display']);
      B['input.session'] = inputFn('session', ['defval', 'title', 'options', 'tooltip', 'inline', 'group', 'confirm', 'display']);
      B['input.symbol'] = inputFn('symbol', ['defval', 'title', 'tooltip', 'inline', 'group', 'confirm', 'display']);
      B['input.time'] = inputFn('time', ['defval', 'title', 'tooltip', 'inline', 'group', 'confirm', 'display']);
      B['input.price'] = inputFn('price', ['defval', 'title', 'tooltip', 'inline', 'group', 'confirm', 'display']);
      B['input.text_area'] = inputFn('string', ['defval', 'title', 'tooltip', 'group', 'confirm', 'display']);
      B['input.enum'] = inputFn('string', ['defval', 'title', 'options', 'tooltip', 'inline', 'group', 'confirm', 'display']);

      /* ── ta ── */
      var srcLen = function (ar, def) { var a = ar.a.length === 1 && def ? [def, ar.a[0]] : ar.a; return { src: num(ar.k.source !== undefined ? ar.k.source : a[0]), len: Math.round(num(ar.k.length !== undefined ? ar.k.length : a[1])) }; };
      B['ta.sma'] = function (ar) { var p = srcLen(ar), s = site(ar.site), h = hs(s, 's', p.src); return windowAgg(h, p.len, function (w) { return w.reduce(function (x, y) { return x + y; }, 0) / w.length; }); };
      B['ta.ema'] = function (ar) { var p = srcLen(ar), s = site(ar.site); return emaStep(s, p.src, p.len, 2 / (p.len + 1)); };
      B['ta.rma'] = function (ar) { var p = srcLen(ar), s = site(ar.site); return emaStep(s, p.src, p.len, 1 / p.len); };
      B['ta.wma'] = function (ar) { var p = srcLen(ar), s = site(ar.site), h = hs(s, 's', p.src); return windowAgg(h, p.len, wma); };
      B['ta.vwma'] = function (ar) { var p = srcLen(ar), s = site(ar.site), v = num(builtinVar('volume')), h1 = hs(s, 'pv', p.src * v), h2 = hs(s, 'v', v); var a = windowAgg(h1, p.len, sum), b = windowAgg(h2, p.len, sum); return b ? a / b : NA; };
      B['ta.hma'] = function (ar) { var p = srcLen(ar), s = site(ar.site), h = hs(s, 's', p.src), L = p.len; var a = windowAgg(h, Math.floor(L / 2), wma), b = windowAgg(h, L, wma); var d = hs(s, 'd', 2 * a - b); return windowAgg(d, Math.round(Math.sqrt(L)), wma); };
      B['ta.swma'] = function (ar) { var s = site(ar.site), h = hs(s, 's', num(ar.a[0])); return windowAgg(h, 4, function (w) { return (w[0] + 2 * w[1] + 2 * w[2] + w[3]) / 6; }); };
      B['ta.alma'] = function (ar) { var s = site(ar.site), src = num(ar.a[0]), L = Math.round(num(ar.a[1])), off = num(ar.a[2] !== undefined ? ar.a[2] : 0.85), sig = num(ar.a[3] !== undefined ? ar.a[3] : 6), h = hs(s, 's', src); return windowAgg(h, L, function (w) { var m = off * (L - 1), sd = L / sig, ws = 0, nrm = 0; for (var i = 0; i < L; i++) { var wt = Math.exp(-((i - m) * (i - m)) / (2 * sd * sd)); ws += w[i] * wt; nrm += wt; } return ws / nrm; }); };
      B['ta.rsi'] = function (ar) {
        var p = srcLen(ar), s = site(ar.site), prev = s.st.prev, ch = prev === undefined || isNaN(prev) ? NA : p.src - prev; s.st.prev = p.src;
        var up = emaStepKey(s, 'u', isNaN(ch) ? NA : Math.max(ch, 0), p.len, 1 / p.len), dn = emaStepKey(s, 'd', isNaN(ch) ? NA : Math.max(-ch, 0), p.len, 1 / p.len);
        if (isNaN(up) || isNaN(dn)) return NA; return dn === 0 ? 100 : up === 0 ? 0 : 100 - 100 / (1 + up / dn);
      };
      B['ta.atr'] = function (ar) { var L = Math.round(num(ar.a[0] !== undefined ? ar.a[0] : ar.k.length)), s = site(ar.site); return emaStepKey(s, 'a', trAt(ctx.b, true), L, 1 / L); };
      B['ta.tr'] = function (ar) { return trAt(ctx.b, truthy(ar.a[0])); };
      B['ta.stdev'] = function (ar) { var p = srcLen(ar), s = site(ar.site), h = hs(s, 's', p.src), biased = ar.a[2] === undefined ? true : truthy(ar.a[2]); return windowAgg(h, p.len, function (w) { var m = sum(w) / w.length, v = 0; w.forEach(function (x) { v += (x - m) * (x - m); }); return Math.sqrt(v / (biased ? w.length : w.length - 1)); }); };
      B['ta.variance'] = function (ar) { var p = srcLen(ar), s = site(ar.site), h = hs(s, 's', p.src); return windowAgg(h, p.len, function (w) { var m = sum(w) / w.length, v = 0; w.forEach(function (x) { v += (x - m) * (x - m); }); return v / w.length; }); };
      B['ta.dev'] = function (ar) { var p = srcLen(ar), s = site(ar.site), h = hs(s, 's', p.src); return windowAgg(h, p.len, function (w) { var m = sum(w) / w.length, v = 0; w.forEach(function (x) { v += Math.abs(x - m); }); return v / w.length; }); };
      var hiLo = function (isHi, bars2) {
        return function (ar) {
          var s = site(ar.site), src, L;
          if (ar.a.length === 1 && ar.k.source === undefined) { src = num(isHi ? builtinVar('high') : builtinVar('low')); L = Math.round(num(ar.a[0])); }
          else { src = num(ar.k.source !== undefined ? ar.k.source : ar.a[0]); L = Math.round(num(ar.k.length !== undefined ? ar.k.length : ar.a[1])); }
          var h = hs(s, 's', src);
          if (!(L >= 1) || ctx.b - L + 1 < 0) return NA;
          var best = NA, bi = 0;
          for (var k = 0; k < L; k++) { var v = back(h, k); if (isNaN(v)) continue; if (isNaN(best) || (isHi ? v > best : v < best)) { best = v; bi = k; } }
          return bars2 ? (isNaN(best) ? NA : -bi) : best;
        };
      };
      B['ta.highest'] = hiLo(true, false); B['ta.lowest'] = hiLo(false, false); B['ta.highestbars'] = hiLo(true, true); B['ta.lowestbars'] = hiLo(false, true);
      B['ta.crossover'] = function (ar) { var s = site(ar.site), a = num(ar.a[0]), b = num(ar.a[1]), pa = s.st.a, pb = s.st.b; s.st.a = a; s.st.b = b; return pa !== undefined && a > b && pa <= pb; };
      B['ta.crossunder'] = function (ar) { var s = site(ar.site), a = num(ar.a[0]), b = num(ar.a[1]), pa = s.st.a, pb = s.st.b; s.st.a = a; s.st.b = b; return pa !== undefined && a < b && pa >= pb; };
      B['ta.cross'] = function (ar) { var s = site(ar.site), a = num(ar.a[0]), b = num(ar.a[1]), pa = s.st.a, pb = s.st.b; s.st.a = a; s.st.b = b; return pa !== undefined && ((a > b && pa <= pb) || (a < b && pa >= pb)); };
      B['ta.change'] = function (ar) { var s = site(ar.site), x = ar.a[0], L = ar.a[1] !== undefined ? Math.round(num(ar.a[1])) : 1, h = hs(s, 's', typeof x === 'boolean' ? x : num(x)); var p = back(h, L); if (typeof x === 'boolean') return p === NA || isNa(p) ? false : x !== p; return num(x) - num(p); };
      B['ta.mom'] = function (ar) { var p = srcLen(ar), s = site(ar.site), h = hs(s, 's', p.src); return p.src - back(h, p.len); };
      B['ta.roc'] = function (ar) { var p = srcLen(ar), s = site(ar.site), h = hs(s, 's', p.src), o = back(h, p.len); return 100 * (p.src - o) / o; };
      B['ta.barssince'] = function (ar) { var s = site(ar.site); if (truthy(ar.a[0])) s.st.last = ctx.b; return s.st.last === undefined ? NA : ctx.b - s.st.last; };
      B['ta.valuewhen'] = function (ar) { var s = site(ar.site), occ = Math.round(num(ar.a[2] !== undefined ? ar.a[2] : 0)); var list = s.st.list ? s.st.list.slice() : []; if (truthy(ar.a[0])) { list.unshift(ar.a[1]); if (list.length > 200) list.pop(); } s.st.list = list; return list[occ] === undefined ? NA : list[occ]; };
      B['ta.cum'] = function (ar) { var s = site(ar.site), x = num(ar.a[0]); s.st.c = (s.st.c || 0) + (isNaN(x) ? 0 : x); return s.st.c; };
      B['ta.supertrend'] = function (ar) {
        var f = num(ar.a[0] !== undefined ? ar.a[0] : ar.k.factor), L = Math.round(num(ar.a[1] !== undefined ? ar.a[1] : ar.k.atrPeriod)), s = site(ar.site);
        var atr = emaStepKey(s, 'a', trAt(ctx.b, true), L, 1 / L), hl = (bars.h[ctx.b] + bars.l[ctx.b]) / 2, c = bars.c[ctx.b], pc = ctx.b ? bars.c[ctx.b - 1] : NA;
        var up = hl - f * atr, dn = hl + f * atr, pu = s.st.up, pd = s.st.dn, pst = s.st.st, pdir = s.st.dir;
        up = !isNaN(pu) && pu !== undefined && pc > pu ? Math.max(up, pu) : up;
        dn = !isNaN(pd) && pd !== undefined && pc < pd ? Math.min(dn, pd) : dn;
        var dir;
        if (isNaN(atr) || pst === undefined || isNaN(pst)) dir = 1;
        else if (pst === pd) dir = c > dn ? -1 : 1; else dir = c < up ? 1 : -1;
        var st = dir === -1 ? up : dn;
        s.st.up = up; s.st.dn = dn; s.st.st = isNaN(atr) ? NA : st; s.st.dir = dir;
        return [isNaN(atr) ? NA : st, isNaN(atr) ? NA : dir];
      };
      B['ta.dmi'] = function (ar) {
        var dl = Math.round(num(ar.a[0])), al = Math.round(num(ar.a[1])), s = site(ar.site), i = ctx.b;
        var upm = i ? bars.h[i] - bars.h[i - 1] : NA, dnm = i ? bars.l[i - 1] - bars.l[i] : NA;
        var pdm = isNaN(upm) ? NA : (upm > dnm && upm > 0 ? upm : 0), mdm = isNaN(dnm) ? NA : (dnm > upm && dnm > 0 ? dnm : 0);
        var tr = emaStepKey(s, 't', trAt(i, false), dl, 1 / dl), p = 100 * emaStepKey(s, 'p', pdm, dl, 1 / dl) / tr, m = 100 * emaStepKey(s, 'm', mdm, dl, 1 / dl) / tr;
        var sm = p + m, dx = isNaN(sm) ? NA : 100 * Math.abs(p - m) / (sm === 0 ? 1 : sm), adx = emaStepKey(s, 'x', dx, al, 1 / al);
        return [p, m, adx];
      };
      B['ta.macd'] = function (ar) { var src = num(ar.a[0]), f = Math.round(num(ar.a[1])), sl = Math.round(num(ar.a[2])), sg = Math.round(num(ar.a[3])), s = site(ar.site); var a = emaStepKey(s, 'f', src, f, 2 / (f + 1)), b = emaStepKey(s, 's', src, sl, 2 / (sl + 1)), m = a - b, sig = emaStepKey(s, 'g', m, sg, 2 / (sg + 1)); return [m, sig, m - sig]; };
      B['ta.bb'] = function (ar) { var src = num(ar.a[0]), L = Math.round(num(ar.a[1])), mult = num(ar.a[2]), s = site(ar.site), h = hs(s, 's', src); var mid = windowAgg(h, L, function (w) { return sum(w) / w.length; }), sd = windowAgg(h, L, function (w) { var m = sum(w) / w.length, v = 0; w.forEach(function (x) { v += (x - m) * (x - m); }); return Math.sqrt(v / w.length); }); return [mid, mid + mult * sd, mid - mult * sd]; };
      B['ta.bbw'] = function (ar) { var r = B['ta.bb'](ar); return (r[1] - r[2]) / r[0] * 100; };
      B['ta.kc'] = function (ar) { var src = num(ar.a[0]), L = Math.round(num(ar.a[1])), mult = num(ar.a[2]), useTr = ar.a[3] === undefined ? true : truthy(ar.a[3]), s = site(ar.site); var mid = emaStepKey(s, 'm', src, L, 2 / (L + 1)), rg = emaStepKey(s, 'r', useTr ? trAt(ctx.b, true) : bars.h[ctx.b] - bars.l[ctx.b], L, 2 / (L + 1)); return [mid, mid + mult * rg, mid - mult * rg]; };
      B['ta.vwap'] = function (ar) {
        var src = num(ar.a[0] !== undefined ? ar.a[0] : builtinVar('hlc3')), anchor = ar.a[1] !== undefined ? ar.a[1] : ar.k.anchor, s = site(ar.site), v = num(builtinVar('volume')); if (isNaN(v)) v = 0;
        var dk = anchor === undefined ? new Date(bars.t[ctx.b] * 1000 + IST).toISOString().slice(0, 10) : null;
        if (anchor !== undefined ? truthy(anchor) : dk !== s.st.day) { s.st.pv = 0; s.st.v = 0; s.st.pv2 = 0; s.st.day = dk; }
        s.st.pv = (s.st.pv || 0) + src * v; s.st.v = (s.st.v || 0) + v; s.st.pv2 = (s.st.pv2 || 0) + src * src * v;
        var vw = s.st.v ? s.st.pv / s.st.v : src;
        if (ar.a[2] !== undefined || ar.k.stdev_mult !== undefined) { var mlt = num(ar.a[2] !== undefined ? ar.a[2] : ar.k.stdev_mult), sd = s.st.v ? Math.sqrt(Math.max(0, s.st.pv2 / s.st.v - vw * vw)) : 0; return [vw, vw + mlt * sd, vw - mlt * sd]; }
        return vw;
      };
      B['ta.obv'] = function () { return taSeries('obv', ctx.b); };
      B['ta.pivothigh'] = function (ar) { return pivot(ar, true); }; B['ta.pivotlow'] = function (ar) { return pivot(ar, false); };
      B['ta.linreg'] = function (ar) { var src = num(ar.a[0]), L = Math.round(num(ar.a[1])), off = Math.round(num(ar.a[2] || 0)), s = site(ar.site), h = hs(s, 's', src); return windowAgg(h, L, function (w) { var sx = 0, sy = 0, sxy = 0, sxx = 0; for (var i = 0; i < L; i++) { sx += i; sy += w[i]; sxy += i * w[i]; sxx += i * i; } var sl = (L * sxy - sx * sy) / (L * sxx - sx * sx), ic = (sy - sl * sx) / L; return ic + sl * (L - 1 - off); }); };
      B['ta.cci'] = function (ar) { var p = srcLen(ar), s = site(ar.site), h = hs(s, 's', p.src); return windowAgg(h, p.len, function (w) { var m = sum(w) / w.length, d = 0; w.forEach(function (x) { d += Math.abs(x - m); }); d /= w.length; return d ? (w[w.length - 1] - m) / (0.015 * d) : 0; }); };
      B['ta.mfi'] = function (ar) { var p = srcLen(ar), s = site(ar.site), v = num(builtinVar('volume')), pv = s.st.prevSrc; s.st.prevSrc = p.src; var ch = pv === undefined ? NA : p.src - pv; var up = hs(s, 'u', isNaN(ch) ? NA : (ch > 0 ? v * p.src : 0)), dn = hs(s, 'd', isNaN(ch) ? NA : (ch < 0 ? v * p.src : 0)); var u = windowAgg(up, p.len, sum), d = windowAgg(dn, p.len, sum); return isNaN(u) || isNaN(d) ? NA : d === 0 ? 100 : 100 - 100 / (1 + u / d); };
      B['ta.stoch'] = function (ar) { var src = num(ar.a[0]), hi = num(ar.a[1]), lo = num(ar.a[2]), L = Math.round(num(ar.a[3])), s = site(ar.site), H = hs(s, 'h', hi), Lo = hs(s, 'l', lo); var hh = windowAgg(H, L, function (w) { return Math.max.apply(null, w); }), ll = windowAgg(Lo, L, function (w) { return Math.min.apply(null, w); }); return hh === ll ? NA : 100 * (src - ll) / (hh - ll); };
      B['ta.wpr'] = function (ar) { var L = Math.round(num(ar.a[0])), s = site(ar.site), H = hs(s, 'h', bars.h[ctx.b]), Lo = hs(s, 'l', bars.l[ctx.b]); var hh = windowAgg(H, L, function (w) { return Math.max.apply(null, w); }), ll = windowAgg(Lo, L, function (w) { return Math.min.apply(null, w); }); return hh === ll ? NA : 100 * (bars.c[ctx.b] - hh) / (hh - ll); };
      B['ta.percentrank'] = function (ar) { var p = srcLen(ar), s = site(ar.site), h = hs(s, 's', p.src); return windowAgg(h, p.len + 1, function (w) { var c = w[w.length - 1], k = 0; for (var i = 0; i < w.length - 1; i++) if (w[i] <= c) k++; return 100 * k / p.len; }); };
      B['ta.median'] = function (ar) { var p = srcLen(ar), s = site(ar.site), h = hs(s, 's', p.src); return windowAgg(h, p.len, function (w) { var x = w.slice().sort(function (a, b) { return a - b; }), m = Math.floor(x.length / 2); return x.length % 2 ? x[m] : (x[m - 1] + x[m]) / 2; }); };
      B['ta.rising'] = function (ar) { var p = srcLen(ar), s = site(ar.site), h = hs(s, 's', p.src); for (var k = 1; k <= p.len; k++) if (!(p.src > back(h, k))) return false; return true; };
      B['ta.falling'] = function (ar) { var p = srcLen(ar), s = site(ar.site), h = hs(s, 's', p.src); for (var k = 1; k <= p.len; k++) if (!(p.src < back(h, k))) return false; return true; };
      B['ta.correlation'] = function (ar) { var a = num(ar.a[0]), b = num(ar.a[1]), L = Math.round(num(ar.a[2])), s = site(ar.site), ha = hs(s, 'a', a), hb = hs(s, 'b', b); if (ctx.b - L + 1 < 0) return NA; var xa = [], xb = []; for (var k = L - 1; k >= 0; k--) { xa.push(back(ha, k)); xb.push(back(hb, k)); } if (xa.some(isNaN) || xb.some(isNaN)) return NA; var ma = sum(xa) / L, mb = sum(xb) / L, c = 0, va = 0, vb = 0; for (var i = 0; i < L; i++) { c += (xa[i] - ma) * (xb[i] - mb); va += (xa[i] - ma) * (xa[i] - ma); vb += (xb[i] - mb) * (xb[i] - mb); } return c / Math.sqrt(va * vb); };
      B['ta.cmo'] = function (ar) { var p = srcLen(ar), s = site(ar.site), pv = s.st.pv; s.st.pv = p.src; var ch = pv === undefined ? NA : p.src - pv; var up = hs(s, 'u', isNaN(ch) ? NA : Math.max(ch, 0)), dn = hs(s, 'd', isNaN(ch) ? NA : Math.max(-ch, 0)); var u = windowAgg(up, p.len, sum), d = windowAgg(dn, p.len, sum); return u + d === 0 ? 0 : 100 * (u - d) / (u + d); };
      B['ta.tsi'] = function (ar) { var src = num(ar.a[0]), sh = Math.round(num(ar.a[1])), lo = Math.round(num(ar.a[2])), s = site(ar.site), pv = s.st.pv; s.st.pv = src; var m = pv === undefined ? NA : src - pv; var a = emaStepKey(s, 'a2', emaStepKey(s, 'a1', m, lo, 2 / (lo + 1)), sh, 2 / (sh + 1)), b = emaStepKey(s, 'b2', emaStepKey(s, 'b1', Math.abs(m), lo, 2 / (lo + 1)), sh, 2 / (sh + 1)); return b ? a / b : NA; };
      B['ta.sar'] = function (ar) {
        var st0 = num(ar.a[0]), inc = num(ar.a[1]), mx = num(ar.a[2]), s = site(ar.site), i = ctx.b, h = bars.h[i], l = bars.l[i];
        if (i === 0) { s.st = { up: true, sar: l, ep: h, af: st0 }; return NA; }
        var S = s.st, sar = S.sar + S.af * (S.ep - S.sar);
        if (S.up) { if (l < sar) { S.up = false; sar = S.ep; S.ep = l; S.af = st0; } else { if (h > S.ep) { S.ep = h; S.af = Math.min(mx, S.af + inc); } sar = Math.min(sar, bars.l[i - 1], i > 1 ? bars.l[i - 2] : bars.l[i - 1]); } }
        else { if (h > sar) { S.up = true; sar = S.ep; S.ep = h; S.af = st0; } else { if (l < S.ep) { S.ep = l; S.af = Math.min(mx, S.af + inc); } sar = Math.max(sar, bars.h[i - 1], i > 1 ? bars.h[i - 2] : bars.h[i - 1]); } }
        S.sar = sar; return sar;
      };

      /* ── arrays ── */
      var arrNew = function (ar) { var sz = Math.max(0, Math.round(num(ar.a[0] !== undefined ? ar.a[0] : ar.k.size || 0))), iv = ar.a[1] !== undefined ? ar.a[1] : ar.k.initial_value; return new PArr(new Array(sz).fill(iv === undefined ? NA : iv)); };
      ['array.new_float', 'array.new_int', 'array.new_bool', 'array.new_string', 'array.new_color', 'array.new_label', 'array.new_line', 'array.new_box', 'array.new_table', 'array.new'].forEach(function (k) { B[k] = arrNew; });
      B['array.from'] = function (ar) { return new PArr(ar.a.slice()); };
      var A = function (f) { return function (ar, e) { var x = ar.a[0]; if (!(x instanceof PArr)) throw RunError('array નથી (na?)', e.line); return f(x.a, ar.a.slice(1), x); }; };
      B['array.size'] = A(function (a) { return a.length; });
      B['array.get'] = A(function (a, r, e) { var i = Math.round(num(r[0])); if (i < 0) i += a.length; if (i < 0 || i >= a.length) throw RunError('array index ' + r[0] + ' બહાર છે (size ' + a.length + ')'); return a[i]; });
      B['array.set'] = A(function (a, r) { var i = Math.round(num(r[0])); if (i < 0 || i >= a.length) throw RunError('array index ' + r[0] + ' બહાર છે'); a[i] = r[1]; return NA; });
      B['array.push'] = A(function (a, r) { a.push(r[0]); return NA; }); B['array.unshift'] = A(function (a, r) { a.unshift(r[0]); return NA; });
      B['array.pop'] = A(function (a) { return a.length ? a.pop() : NA; }); B['array.shift'] = A(function (a) { return a.length ? a.shift() : NA; });
      B['array.remove'] = A(function (a, r) { return a.splice(Math.round(num(r[0])), 1)[0]; }); B['array.insert'] = A(function (a, r) { a.splice(Math.round(num(r[0])), 0, r[1]); return NA; });
      B['array.clear'] = A(function (a) { a.length = 0; return NA; });
      B['array.sum'] = A(function (a) { return sum(a.map(num)); }); B['array.avg'] = A(function (a) { return a.length ? sum(a.map(num)) / a.length : NA; });
      B['array.max'] = A(function (a) { return a.length ? Math.max.apply(null, a.map(num)) : NA; }); B['array.min'] = A(function (a) { return a.length ? Math.min.apply(null, a.map(num)) : NA; });
      B['array.first'] = A(function (a) { return a.length ? a[0] : NA; }); B['array.last'] = A(function (a) { return a.length ? a[a.length - 1] : NA; });
      B['array.includes'] = A(function (a, r) { return a.some(function (x) { return eqv(x, r[0]); }); }); B['array.indexof'] = A(function (a, r) { for (var i = 0; i < a.length; i++) if (eqv(a[i], r[0])) return i; return -1; });
      B['array.copy'] = A(function (a) { return new PArr(a.slice()); }); B['array.slice'] = A(function (a, r) { return new PArr(a.slice(num(r[0]), num(r[1]))); });
      B['array.sort'] = A(function (a, r) { a.sort(function (x, y) { return r[0] === 'desc' ? num(y) - num(x) : num(x) - num(y); }); return NA; });
      B['array.reverse'] = A(function (a) { a.reverse(); return NA; }); B['array.join'] = A(function (a, r) { return a.map(function (x) { return toStr(x); }).join(r[0] === undefined ? ',' : r[0]); });
      B['array.stdev'] = A(function (a) { var m = sum(a) / a.length, v = 0; a.forEach(function (x) { v += (x - m) * (x - m); }); return Math.sqrt(v / a.length); });
      B['array.median'] = A(function (a) { var x = a.map(num).sort(function (p, q) { return p - q; }), m = Math.floor(x.length / 2); return x.length % 2 ? x[m] : (x[m - 1] + x[m]) / 2; });
      B['array.concat'] = A(function (a, r) { if (r[0] instanceof PArr) Array.prototype.push.apply(a, r[0].a); return NA; });
      B['array.fill'] = A(function (a, r) { a.fill(r[0]); return NA; });

      /* ── outputs ── */
      B['plot'] = function (ar, e) {
        var p = P(ar, ['series', 'title', 'color', 'linewidth', 'style', 'trackprice', 'histbase', 'offset', 'join', 'editable', 'show_last', 'display', 'format', 'precision', 'force_overlay']);
        var o = ctx.outPlots.get(ar.site);
        if (!o) { o = { id: ar.site, kind: 'plot', title: p.title || ('Plot ' + (R.plots.length + 1)), style: p.style || 'line', linewidth: num(p.linewidth) || 1, offset: num(p.offset) || 0, histbase: num(p.histbase) || 0, display: p.display, vals: new Array(n), cols: new Array(n), line: e.line }; ctx.outPlots.set(ar.site, o); R.plots.push(o); }
        o.vals[ctx.b] = num(p.series); o.cols[ctx.b] = p.color === undefined ? undefined : p.color;
        return { _plot: o.id };
      };
      var shape = function (kind) {
        return function (ar, e) {
          var names = kind === 'char' ? ['series', 'title', 'char', 'location', 'color', 'offset', 'text', 'textcolor', 'editable', 'size', 'show_last', 'display'] : kind === 'arrow' ? ['series', 'title', 'colorup', 'colordown', 'offset', 'minheight', 'maxheight', 'editable', 'show_last', 'display']
            : ['series', 'title', 'style', 'location', 'color', 'offset', 'text', 'textcolor', 'editable', 'size', 'show_last', 'display'];
          var p = P(ar, names), o = ctx.outShapes.get(ar.site);
          if (!o) { o = { id: ar.site, kind: kind, title: p.title || kind, style: p.style || (kind === 'char' ? 'char' : 'xcross'), char: p.char || '★', location: p.location || (kind === 'arrow' ? 'arrow' : 'abovebar'), size: p.size || 'auto', text: p.text || '', offset: num(p.offset) || 0, display: p.display, vals: new Array(n), cols: new Array(n), tcols: new Array(n), texts: new Array(n), line: e.line }; ctx.outShapes.set(ar.site, o); R.shapes.push(o); }
          var v = p.series;
          o.vals[ctx.b] = kind === 'arrow' ? num(v) : (typeof v === 'boolean' ? (v ? true : false) : (isNa(v) ? false : (o.location === 'absolute' ? num(v) : truthy(v))));
          o.cols[ctx.b] = kind === 'arrow' ? (num(v) > 0 ? p.colorup : p.colordown) : p.color;
          o.tcols[ctx.b] = p.textcolor; o.texts[ctx.b] = p.text;
          return NA;
        };
      };
      B['plotshape'] = shape('shape'); B['plotchar'] = shape('char'); B['plotarrow'] = shape('arrow');
      B['plotcandle'] = function (ar) { var p = P(ar, ['open', 'high', 'low', 'close', 'title', 'color', 'wickcolor', 'editable', 'show_last', 'bordercolor', 'display']); var o = ctx.outPlots.get(ar.site); if (!o) { o = { id: ar.site, kind: 'candle', title: p.title || 'Candles', vals: new Array(n), cols: new Array(n) }; ctx.outPlots.set(ar.site, o); R.plots.push(o); } o.vals[ctx.b] = [num(p.open), num(p.high), num(p.low), num(p.close)]; o.cols[ctx.b] = p.color; return NA; };
      B['plotbar'] = B['plotcandle'];
      B['hline'] = function (ar, e) { var key = ar.site; if (!ctx[key]) { var p = P(ar, ['price', 'title', 'color', 'linestyle', 'linewidth', 'editable', 'display']); ctx[key] = { id: key, price: num(p.price), title: p.title || '', color: p.color === undefined ? hexColor('787B86') : p.color, style: p.linestyle || 'dashed', width: num(p.linewidth) || 1, display: p.display }; R.hlines.push(ctx[key]); } return { _hline: key }; };
      B['fill'] = function (ar) {
        var p = P(ar, ['a', 'b', 'color', 'title', 'editable', 'show_last', 'fillgaps', 'display']), key = ar.site, f = ctx[key];
        if (!f) { f = { id: key, a: p.a, b: p.b, cols: new Array(n), title: p.title || '' }; ctx[key] = f; R.fills.push(f); }
        f.cols[ctx.b] = p.color === undefined ? hexColor('2196F3') : p.color; return NA;
      };
      B['bgcolor'] = function (ar) { var p = P(ar, ['color', 'offset', 'editable', 'show_last', 'title', 'display', 'force_overlay']), o = ctx.outBg.get(ar.site); if (!o) { o = { id: ar.site, cols: new Array(n), offset: num(p.offset) || 0 }; ctx.outBg.set(ar.site, o); R.bg.push(o); } o.cols[ctx.b] = p.color; return NA; };
      B['barcolor'] = function (ar) { var p = P(ar, ['color', 'offset', 'editable', 'show_last', 'title', 'display']); R.barcolor[ctx.b + (num(p.offset) || 0)] = p.color; return NA; };
      B['alertcondition'] = function (ar) { var p = P(ar, ['condition', 'title', 'message']), key = ar.site, a = ctx[key]; if (!a) { a = { id: key, title: p.title || 'Alert', message: p.message || '', hits: new Array(n) }; ctx[key] = a; R.alerts.push(a); } a.hits[ctx.b] = truthy(p.condition); return NA; };
      B['alert'] = function (ar) { var p = P(ar, ['message', 'freq']); R.alertEvents.push({ bar: ctx.b, time: bars.t[ctx.b] * 1000, message: String(p.message), freq: p.freq || 'once_per_bar' }); if (R.alertEvents.length > 2000) R.alertEvents.shift(); return NA; };
      B['indicator'] = B['study'] = B['strategy'] = function () { return NA; };
      B['library'] = function () { return NA; };

      /* ── drawings: label / line / box / table ── */
      var draw = function (list, maxKey, defaults) {
        return function (o) { o._id = ++objSeq; o.bar = ctx.b; list.push(o); var mx = R.decl ? R.decl[maxKey] : 50; while (list.filter(function (x) { return !x.deleted; }).length > mx) { var first = list.find(function (x) { return !x.deleted; }); first.deleted = true; } return o; };
      };
      var addLabel = draw(R.labels, 'maxLabels'), addLine = draw(R.lines, 'maxLines'), addBox = draw(R.boxes, 'maxBoxes');
      B['label.new'] = function (ar) {
        var p = P(ar, ['x', 'y', 'text', 'xloc', 'yloc', 'color', 'style', 'textcolor', 'size', 'textalign', 'tooltip', 'text_font_family']);
        if (ar.a[0] && typeof ar.a[0] === 'object' && ar.a[0].index !== undefined) { p = P({ a: [ar.a[0].index, ar.a[0].price].concat(ar.a.slice(1)), k: ar.k }, ['x', 'y', 'text', 'xloc', 'yloc', 'color', 'style', 'textcolor', 'size', 'textalign', 'tooltip']); }
        return addLabel({ _k: 'label', x: num(p.x), y: num(p.y), text: p.text === undefined ? '' : String(p.text), xloc: p.xloc || 'bar_index', yloc: p.yloc || 'price', color: p.color === undefined ? hexColor('2196F3') : p.color, style: p.style || 'label_down', textcolor: p.textcolor === undefined ? hexColor('FFFFFF') : p.textcolor, size: p.size || 'normal', tooltip: p.tooltip || '' });
      };
      B['line.new'] = function (ar) {
        var p = P(ar, ['x1', 'y1', 'x2', 'y2', 'xloc', 'extend', 'color', 'style', 'width']);
        if (ar.a[0] && typeof ar.a[0] === 'object' && ar.a[0].index !== undefined) p = P({ a: [ar.a[0].index, ar.a[0].price, ar.a[1].index, ar.a[1].price].concat(ar.a.slice(2)), k: ar.k }, ['x1', 'y1', 'x2', 'y2', 'xloc', 'extend', 'color', 'style', 'width']);
        return addLine({ _k: 'line', x1: num(p.x1), y1: num(p.y1), x2: num(p.x2), y2: num(p.y2), xloc: p.xloc || 'bar_index', extend: p.extend || 'none', color: p.color === undefined ? hexColor('2196F3') : p.color, style: p.style || 'solid', width: num(p.width) || 1 });
      };
      B['box.new'] = function (ar) {
        var p = P(ar, ['left', 'top', 'right', 'bottom', 'border_color', 'border_width', 'border_style', 'extend', 'xloc', 'bgcolor', 'text', 'text_size', 'text_color', 'text_halign', 'text_valign', 'text_wrap', 'text_font_family']);
        return addBox({ _k: 'box', left: num(p.left), top: num(p.top), right: num(p.right), bottom: num(p.bottom), border_color: p.border_color === undefined ? hexColor('2196F3') : p.border_color, border_width: num(p.border_width) || 1, border_style: p.border_style || 'solid', extend: p.extend || 'none', xloc: p.xloc || 'bar_index', bgcolor: p.bgcolor === undefined ? hexColor('2196F3') : p.bgcolor, text: p.text || '', text_color: p.text_color });
      };
      var setter = function (field, conv) { return function (ar) { var o = ar.a[0]; if (o && typeof o === 'object') o[field] = conv ? conv(ar.a[1]) : ar.a[1]; return NA; }; };
      var getter = function (field) { return function (ar) { var o = ar.a[0]; return o && typeof o === 'object' ? o[field] : NA; }; };
      [['label', ['x', 'y', 'text', 'color', 'textcolor', 'style', 'size', 'tooltip', 'xloc', 'yloc', 'textalign']], ['line', ['x1', 'y1', 'x2', 'y2', 'color', 'width', 'style', 'extend', 'xloc']], ['box', ['left', 'top', 'right', 'bottom', 'border_color', 'bgcolor', 'border_width', 'border_style', 'extend', 'text', 'text_color']]].forEach(function (g) {
        g[1].forEach(function (f) { B[g[0] + '.set_' + f] = setter(f, /^(x|y|x1|y1|x2|y2|left|top|right|bottom|width|border_width)$/.test(f) ? num : null); B[g[0] + '.get_' + f] = getter(f); });
        B[g[0] + '.delete'] = function (ar) { var o = ar.a[0]; if (o && typeof o === 'object') o.deleted = true; return NA; };
        B[g[0] + '.copy'] = function (ar) { var o = ar.a[0]; if (!o) return null; var c = clone(o); c._id = ++objSeq; (g[0] === 'label' ? R.labels : g[0] === 'line' ? R.lines : R.boxes).push(c); return c; };
      });
      B['label.set_xy'] = function (ar) { var o = ar.a[0]; if (o) { o.x = num(ar.a[1]); o.y = num(ar.a[2]); } return NA; };
      B['line.set_xy1'] = function (ar) { var o = ar.a[0]; if (o) { o.x1 = num(ar.a[1]); o.y1 = num(ar.a[2]); } return NA; };
      B['line.set_xy2'] = function (ar) { var o = ar.a[0]; if (o) { o.x2 = num(ar.a[1]); o.y2 = num(ar.a[2]); } return NA; };
      B['box.set_lefttop'] = function (ar) { var o = ar.a[0]; if (o) { o.left = num(ar.a[1]); o.top = num(ar.a[2]); } return NA; };
      B['box.set_rightbottom'] = function (ar) { var o = ar.a[0]; if (o) { o.right = num(ar.a[1]); o.bottom = num(ar.a[2]); } return NA; };
      B['line.get_price'] = function (ar) { var o = ar.a[0], x = num(ar.a[1]); if (!o || o.x2 === o.x1) return NA; return o.y1 + (o.y2 - o.y1) * (x - o.x1) / (o.x2 - o.x1); };
      B['chart.point.from_index'] = function (ar) { return { index: num(ar.a[0]), price: num(ar.a[1]) }; };
      B['chart.point.now'] = function (ar) { return { index: ctx.b, price: num(ar.a[0]) }; };
      B['table.new'] = function (ar) {
        var p = P(ar, ['position', 'columns', 'rows', 'bgcolor', 'frame_color', 'frame_width', 'border_color', 'border_width']);
        var t = { _k: 'table', _id: ++objSeq, position: p.position || 'top_right', columns: num(p.columns), rows: num(p.rows), bgcolor: p.bgcolor, frame_color: p.frame_color, frame_width: num(p.frame_width) || 0, border_color: p.border_color, border_width: num(p.border_width) || 0, cells: {} };
        R.tables.push(t); return t;
      };
      B['table.cell'] = function (ar) {
        var p = P(ar, ['table_id', 'column', 'row', 'text', 'width', 'height', 'text_color', 'text_halign', 'text_valign', 'text_size', 'bgcolor', 'tooltip', 'text_font_family']);
        var t = p.table_id; if (!t || !t.cells) return NA;
        t.cells[num(p.column) + ',' + num(p.row)] = { text: p.text === undefined ? '' : String(p.text), text_color: p.text_color, bgcolor: p.bgcolor, text_halign: p.text_halign, text_size: p.text_size, tooltip: p.tooltip };
        return NA;
      };
      ['text', 'bgcolor', 'text_color', 'text_size', 'text_halign', 'tooltip'].forEach(function (f) { B['table.cell_set_' + f] = function (ar) { var t = ar.a[0], k = num(ar.a[1]) + ',' + num(ar.a[2]); if (t && t.cells) { t.cells[k] = t.cells[k] || { text: '' }; t.cells[k][f] = ar.a[3]; } return NA; }; });
      B['table.clear'] = function (ar) { var t = ar.a[0]; if (t && t.cells) t.cells = {}; return NA; };
      B['table.delete'] = function (ar) { var t = ar.a[0]; if (t) t.deleted = true; return NA; };
      B['table.set_position'] = setter('position'); B['table.set_bgcolor'] = setter('bgcolor');

      /* ── request.security (same symbol: built from the chart; other symbols: fetched beforehand) ── */
      B['request.security'] = function (e, scope, prefix) {
        var sym = evalExpr(e.args[0] || e.named.symbol, scope, prefix), tfv = evalExpr(e.args[1] || e.named.timeframe, scope, prefix), exprNode = e.args[2] || e.named.expression;
        var laNode = e.args[4] || e.named.lookahead, lookahead = laNode ? truthy(evalExpr(laNode, scope, prefix)) : false;
        if (!exprNode) throw RunError('request.security ને expression જોઈએ', e.line);
        if (opts.secCapture === e.id) { var cv = evalExpr(exprNode, scope, prefix); ctx.lastSec = cv; return cv; }
        if (opts._inSec) return evalExpr(exprNode, scope, prefix);
        var ti = tfInfo(tfv), ci = tfInfo(opts.tf), same = cutTicker(sym) === cutTicker(opts.tickerid || symbol) || cutTicker(sym) === cutTicker(symbol);
        if ((!ti || (ci && ti.sec === ci.sec)) && same) return evalExpr(exprNode, scope, prefix);
        if (ti && ci && ti.sec < ci.sec) throw RunError('request.security: chart (' + ci.str + ') કરતાં નાનો timeframe (' + ti.str + ') હજુ support નથી', e.line);
        var key = 'sec' + e.id + '|' + sym + '|' + (ti ? ti.str : ''), S = ctx[key];
        if (!S) {
          S = ctx[key] = buildSecurity(e, sym, ti || ci, same, lookahead);
        }
        if (S.error) throw RunError(S.error, e.line);
        return S.map[ctx.b] === undefined ? NA : S.map[ctx.b];
      };
      B['request.security'].lazy = true;
      B['request.security_lower_tf'] = function (ar, e) { throw RunError('request.security_lower_tf હજુ support નથી', e.line); };
      ['request.financial', 'request.quandl', 'request.earnings', 'request.dividends', 'request.splits', 'request.economic', 'request.seed'].forEach(function (k) { B[k] = function (ar, e) { throw RunError(k + ' (બહારનો data) અહીં મળતો નથી', e.line); }; });

      /* ── strategy ── */
      B['strategy.entry'] = function (ar) { if (strat) strat.entry(P(ar, ['id', 'direction', 'qty', 'limit', 'stop', 'oca_name', 'oca_type', 'comment', 'alert_message', 'disable_alert', 'when'])); return NA; };
      B['strategy.order'] = function (ar) { if (strat) strat.entry(Object.assign(P(ar, ['id', 'direction', 'qty', 'limit', 'stop', 'oca_name', 'oca_type', 'comment', 'alert_message', 'disable_alert', 'when']), { order: true })); return NA; };
      B['strategy.exit'] = function (ar) { if (strat) strat.exit(P(ar, ['id', 'from_entry', 'qty', 'qty_percent', 'profit', 'limit', 'loss', 'stop', 'trail_price', 'trail_points', 'trail_offset', 'oca_name', 'comment', 'comment_profit', 'comment_loss', 'comment_trailing', 'alert_message', 'alert_profit', 'alert_loss', 'alert_trailing', 'disable_alert', 'when'])); return NA; };
      B['strategy.close'] = function (ar) { if (strat) strat.close(P(ar, ['id', 'comment', 'qty', 'qty_percent', 'alert_message', 'immediately', 'disable_alert', 'when'])); return NA; };
      B['strategy.close_all'] = function (ar) { if (strat) strat.closeAll(P(ar, ['comment', 'alert_message', 'immediately', 'disable_alert', 'when'])); return NA; };
      B['strategy.cancel'] = function (ar) { if (strat) strat.cancel(ar.a[0]); return NA; };
      B['strategy.cancel_all'] = function () { if (strat) strat.cancel(null); return NA; };
      B['strategy.risk.allow_entry_in'] = function () { return NA; }; B['strategy.risk.max_intraday_filled_orders'] = function () { return NA; };
      B['strategy.risk.max_drawdown'] = function () { return NA; }; B['strategy.risk.max_intraday_loss'] = function () { return NA; };
      ['entry_price', 'entry_bar_index', 'entry_time', 'size', 'profit', 'exit_price', 'exit_bar_index', 'exit_time', 'entry_id', 'exit_id', 'commission', 'max_runup', 'max_drawdown'].forEach(function (f) {
        B['strategy.opentrades.' + f] = function (ar) { return strat ? strat.tradeField('open', num(ar.a[0]), f) : NA; };
        B['strategy.closedtrades.' + f] = function (ar) { return strat ? strat.tradeField('closed', num(ar.a[0]), f) : NA; };
      });
      return B;
    }

    /* helpers for ta */
    function sum(w) { var s = 0; for (var i = 0; i < w.length; i++) s += w[i]; return s; }
    function wma(w) { var s = 0, d = 0; for (var i = 0; i < w.length; i++) { s += w[i] * (i + 1); d += i + 1; } return s / d; }
    function windowAgg(h, L, f) {
      if (!(L >= 1) || ctx.b - L + 1 < 0) return NA;
      var w = new Array(L);
      for (var k = 0; k < L; k++) { var v = h[ctx.b - L + 1 + k]; if (v === undefined || (typeof v === 'number' && isNaN(v))) return NA; w[k] = v; }
      return f(w);
    }
    /* EMA / RMA with an SMA seed of the first `len` valid values (TradingView's rule) */
    function emaStep(s, x, len, alpha) { return emaStepKey(s, 'e', x, len, alpha); }
    function emaStepKey(s, k, x, len, alpha) {
      var vk = k + 'v', ck = k + 'c', sk = k + 's';
      if (isNaN(x) || !(len >= 1)) return s.st[vk] === undefined ? NA : s.st[vk];
      if (s.st[vk] === undefined || isNaN(s.st[vk])) {
        s.st[ck] = (s.st[ck] || 0) + 1; s.st[sk] = (s.st[sk] || 0) + x;
        if (s.st[ck] >= len) { s.st[vk] = s.st[sk] / s.st[ck]; return s.st[vk]; }
        return NA;
      }
      s.st[vk] = alpha * x + (1 - alpha) * s.st[vk];
      return s.st[vk];
    }
    function pivot(ar, isHi) {
      var src, lb, rb;
      if (ar.a.length >= 3) { src = num(ar.a[0]); lb = Math.round(num(ar.a[1])); rb = Math.round(num(ar.a[2])); }
      else { src = num(isHi ? bars.h[ctx.b] : bars.l[ctx.b]); lb = Math.round(num(ar.a[0])); rb = Math.round(num(ar.a[1])); }
      var s = site(ar.site), h = hs(s, 's', src);
      if (ctx.b - lb - rb < 0) return NA;
      var c = back(h, rb);
      if (isNaN(c)) return NA;
      for (var k = 0; k <= lb + rb; k++) { if (k === rb) continue; var v = back(h, k); if (isNaN(v)) return NA; if (isHi ? (k < rb ? v >= c : v > c) : (k < rb ? v <= c : v < c)) return NA; }
      return c;
    }
    function toStr(v, fmt) {
      if (v === undefined || v === null) return 'NaN';
      if (typeof v === 'boolean') return v ? 'true' : 'false';
      if (typeof v === 'string') return v;
      if (typeof v === 'number') {
        if (isNaN(v)) return 'NaN';
        if (fmt === 'mintick' || fmt === '#.##' || fmt === 'format.mintick') return v.toFixed(2);
        if (fmt === 'percent') return v.toFixed(2) + '%';
        if (fmt === 'volume') return Math.abs(v) >= 1e7 ? (v / 1e7).toFixed(2) + 'Cr' : Math.abs(v) >= 1e5 ? (v / 1e5).toFixed(2) + 'L' : Math.abs(v) >= 1e3 ? (v / 1e3).toFixed(1) + 'K' : String(v);
        if (typeof fmt === 'string' && /^[#0.,]+$/.test(fmt)) { var dec = (fmt.split('.')[1] || '').length; return v.toFixed(dec); }
        return Number.isInteger(v) ? String(v) : String(Math.round(v * 1e8) / 1e8);
      }
      if (v instanceof PArr) return '[' + v.a.map(function (x) { return toStr(x); }).join(', ') + ']';
      return String(v);
    }
    function tzOffset(s) { var m = /([+-])(\d{2}):?(\d{2})/.exec(String(s)); if (!m) return /UTC|GMT/i.test(s) ? 0 : IST; return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 3600000 + Number(m[3]) * 60000); }
    function parseTs(s) {
      s = String(s).trim();
      var m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?\s*([+-]\d{2}:?\d{2}|Z|UTC|GMT)?$/.exec(s);
      if (m) { var off = m[7] ? (m[7] === 'Z' ? 0 : tzOffset(m[7])) : IST; return Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)) - off; }
      var d = Date.parse(s); return isNaN(d) ? NA : d;
    }
    /* time(tf, session): the bucket start of this bar on `tf`, or na outside the session */
    function timeFn(ar, close) {
      var tf = ar.a[0] !== undefined ? ar.a[0] : (ar.k.timeframe !== undefined ? ar.k.timeframe : opts.tf), sess = ar.a[1] !== undefined ? ar.a[1] : ar.k.session;
      var bk = ar.a.length > 2 ? Math.round(num(ar.a[2])) : 0, i = ctx.b - (bk || 0);
      if (i < 0) return NA;
      var ti = tfInfo(tf) || tfInfo(opts.tf), tSec = bars.t[i];
      if (sess) {
        var m = /^(\d{2})(\d{2})-(\d{2})(\d{2})/.exec(String(sess));
        if (m) { var d = new Date(tSec * 1000 + IST), mins = d.getUTCHours() * 60 + d.getUTCMinutes(), a = +m[1] * 60 + +m[2], b = +m[3] * 60 + +m[4]; if (!(mins >= a && mins < b)) return NA; }
        var dm = /:(\d+)$/.exec(String(sess)); if (dm) { var wd = new Date(tSec * 1000 + IST).getUTCDay() + 1; if (dm[1].indexOf(String(wd)) < 0) return NA; }
      }
      var start = ti ? bucketOf(tSec, ti) : tSec;
      return (start + (close && ti ? ti.sec : 0)) * 1000;
    }

    /* ── request.security: run the whole script on the other bars, capture the expression ── */
    function buildSecurity(e, sym, ti, same, lookahead) {
      var src;
      if (same) src = aggregate(bars, ti);
      else {
        var other = opts.others && (opts.others[cutTicker(sym) + '|' + ti.str] || opts.others[sym + '|' + ti.str]);
        if (!other) return { error: 'request.security: ' + sym + ' (' + ti.str + ') નો data પહેલાં લાવવો પડશે', need: { symbol: cutTicker(sym), tf: ti.str } };
        src = other;
      }
      var sub = run(parsed, src, Object.assign({}, opts, { tf: ti.str, secCapture: e.id, _inSec: true, quiet: true, others: opts.others, inputs: opts.inputs, symbol: same ? symbol : cutTicker(sym) }));
      if (!sub.ok) return { error: 'request.security (' + ti.str + '): ' + (sub.errors[0] && sub.errors[0].msg) + (sub.errors[0] && sub.errors[0].line ? ' [line ' + sub.errors[0].line + ']' : '') };
      (sub.warnings || []).forEach(function (w) { if (!warnings.some(function (x) { return x.msg === w.msg; })) warnings.push(w); });
      var vals = sub.secVals || [], map = new Array(n);
      /* map each chart bar to the higher bar: CONFIRMED value (lookahead off) = the last finished higher bar */
      var hk = 0, ht = src.t;
      for (var i = 0; i < n; i++) {
        var tSec = bars.t[i];
        while (hk + 1 < ht.length && ht[hk + 1] <= tSec) hk++;
        if (ht[hk] > tSec) { map[i] = NA; continue; }
        if (lookahead) { map[i] = vals[hk]; continue; }
        var chartTf = tfInfo(opts.tf), barEnd = tSec + (chartTf ? chartTf.sec : 60);
        var isLastOfBucket = same ? (src.last && src.last[hk] === i) : (hk + 1 < ht.length ? barEnd >= ht[hk + 1] : barEnd >= ht[hk] + ti.sec);
        map[i] = isLastOfBucket ? vals[hk] : (hk > 0 ? vals[hk - 1] : NA);
      }
      return { map: map };
    }

    /* ── main loop ── */
    if (opts.secCapture) R.secVals = new Array(n);
    var bodyNoDecl = parsed.ast.body;
    for (var b = 0; b < n; b++) {
      ctx.b = b;
      if (strat) strat.onBarOpen(b);
      var scope = rootScope(); ctx.lastSec = NA;
      try {
        for (var si = 0; si < bodyNoDecl.length; si++) {
          var st = bodyNoDecl[si];
          if (opts.secCapture && st.t === 'expr' && st.expr.t === 'call' && isOutputCall(st.expr)) continue;
          var v = execStmt(st, scope, '');
          void v;
        }
        if (opts.secCapture) R.secVals[b] = captureSec(scope);
      } catch (err) {
        if (err === BreakSig || err === ContSig) continue;
        R.ok = false;
        errors.push({ line: err.line || 0, col: 0, msg: err.pine ? err.message : 'ભૂલ: ' + (err && err.message || err), bar: b });
        break;
      }
      /* var entries carry their value into bars where nothing wrote them */
      for (var ve = 0; ve < ctx.varEntries.length; ve++) { var en = ctx.varEntries[ve]; if (en.a[b] === undefined) en.a[b] = en.cur; }
      if (strat) strat.onBarClose(b);
    }
    function isOutputCall(c) { var nm = dotted(c.fn) || ''; return /^(plot|plotshape|plotchar|plotarrow|plotcandle|plotbar|bgcolor|barcolor|fill|hline|alertcondition|alert|label\.|line\.|box\.|table\.)/.test(nm); }
    /* the captured request.security expression is evaluated where it stands; we re-find it through the store */
    function captureSec() { return ctx.lastSec; }
    if (strat) R.strategy = strat.report();
    R.ms = Date.now() - t0;
    return R;

    /* ─────────── strategy engine (TradingView-style broker emulator, simplified) ─────────── */
    function makeStrategy(S) {
      var cap = num(S.initial_capital) || 100000, qtyType = S.default_qty_type || 'fixed', qtyVal = S.default_qty_value !== undefined ? num(S.default_qty_value) : 1;
      var pyramiding = Math.max(1, num(S.pyramiding) || 0), onClose = S.process_orders_on_close === true;
      var commType = S.commission_type || 'percent', commVal = num(S.commission_value) || 0, slippage = num(S.slippage) || 0;
      var open = [], closed = [], pending = [], exits = {}, equityCurve = new Array(n), net = 0, peak = cap, maxDD = 0, posHistory = new Array(n);
      var priceTick = mintick;
      function comm(price, qty) { return commType === 'percent' ? price * qty * commVal / 100 : commType === 'cash_per_contract' ? qty * commVal : commVal; }
      function equity(markPrice) { var u = 0; open.forEach(function (t) { u += (markPrice - t.price) * t.qty * t.dir; }); return cap + net + u; }
      function posSize() { var s = 0; open.forEach(function (t) { s += t.qty * t.dir; }); return s; }
      function avgPrice() { var q = 0, v = 0; open.forEach(function (t) { q += t.qty; v += t.qty * t.price; }); return q ? v / q : NA; }
      function qtyFor(price, q) {
        if (q !== undefined && !isNaN(num(q))) return num(q);
        if (qtyType === 'cash') return Math.floor(qtyVal / price);
        if (qtyType === 'percent_of_equity') return Math.floor(equity(price) * qtyVal / 100 / price);
        return qtyVal;
      }
      function closeTrade(t, price, i, comment) {
        var c = comm(price, t.qty), pnl = (price - t.price) * t.qty * t.dir - c - t.comm;
        net += pnl; closed.push({ entryId: t.id, dir: t.dir, qty: t.qty, entryPrice: t.price, entryBar: t.bar, entryTime: bars.t[t.bar] * 1000, exitPrice: price, exitBar: i, exitTime: bars.t[i] * 1000, pnl: pnl, pnlPct: (price - t.price) / t.price * 100 * t.dir, comment: comment || '' });
        open.splice(open.indexOf(t), 1);
      }
      function fillEntry(o, price, i) {
        var dir = o.dir, same = open.filter(function (t) { return t.dir === dir; }), opp = open.filter(function (t) { return t.dir !== dir; });
        if (!o.order) {
          if (opp.length) opp.slice().forEach(function (t) { closeTrade(t, price, i, 'reverse ' + o.id); });
          if (same.length >= pyramiding) return false;
        } else if (opp.length) {   /* strategy.order nets against the opposite side */
          var q = qtyFor(price, o.qty); opp.slice().forEach(function (t) { if (q <= 0) return; if (t.qty <= q) { q -= t.qty; closeTrade(t, price, i, o.id); } else { var part = { id: t.id, dir: t.dir, qty: q, price: t.price, bar: t.bar, comm: 0 }; t.qty -= q; open.push(part); closeTrade(part, price, i, o.id); q = 0; } }); if (q <= 0) return true;
        }
        var qty = qtyFor(price, o.qty); if (!(qty > 0)) return false;
        open.push({ id: o.id, dir: dir, qty: qty, price: price, bar: i, comm: comm(price, qty) });
        return true;
      }
      /* intrabar path: open → nearer extreme → other extreme → close */
      function path(i) { var o = bars.o[i], h = bars.h[i], l = bars.l[i], c = bars.c[i]; return Math.abs(h - o) < Math.abs(o - l) ? [o, h, l, c] : [o, l, h, c]; }
      function touched(seg, price) { var a = seg[0], b = seg[1]; return (price >= Math.min(a, b) && price <= Math.max(a, b)); }
      function processIntrabar(i) {
        var P = path(i);
        for (var sgi = 0; sgi < 3; sgi++) {
          var seg = [P[sgi], P[sgi + 1]], hits = [];
          /* pending stop / limit entries */
          pending.forEach(function (o) {
            if (o.kind !== 'entry' || o.market || o.placed >= i) return;
            var ok = false, px = NA;
            if (!isNaN(o.stop) && !isNaN(o.limit)) { if (touched(seg, o.stop)) o.stopHit = true; if (o.stopHit && touched(seg, o.limit)) { ok = true; px = o.limit; } }
            else if (!isNaN(o.stop) && touched(seg, o.stop)) { ok = true; px = o.stop; }
            else if (!isNaN(o.limit) && touched(seg, o.limit)) { ok = true; px = o.limit; }
            if (sgi === 0 && ok && !isNaN(o.stop) && isNaN(o.limit)) px = o.dir > 0 ? Math.max(o.stop, P[0]) : Math.min(o.stop, P[0]);
            if (sgi === 0 && ok && !isNaN(o.limit) && isNaN(o.stop)) px = o.dir > 0 ? Math.min(o.limit, P[0]) : Math.max(o.limit, P[0]);
            if (ok) hits.push({ o: o, px: px });
          });
          hits.forEach(function (h) { if (fillEntry(h.o, h.px, i)) pending.splice(pending.indexOf(h.o), 1); });
          /* exits attached to open trades */
          open.slice().forEach(function (t) {
            Object.keys(exits).forEach(function (xid) {
              var x = exits[xid]; if (open.indexOf(t) < 0) return;
              if (x.from && x.from !== t.id) return;
              if (x.placed >= i && !onClose) { /* placed this bar at close: from the next bar */ }
              var stop = !isNaN(x.stop) ? x.stop : (!isNaN(x.loss) ? t.price - t.dir * x.loss * priceTick : NA);
              var lim = !isNaN(x.limit) ? x.limit : (!isNaN(x.profit) ? t.price + t.dir * x.profit * priceTick : NA);
              var px = NA, why = '';
              var sHit = !isNaN(stop) && (t.dir > 0 ? Math.min(seg[0], seg[1]) <= stop : Math.max(seg[0], seg[1]) >= stop);
              var lHit = !isNaN(lim) && (t.dir > 0 ? Math.max(seg[0], seg[1]) >= lim : Math.min(seg[0], seg[1]) <= lim);
              if (sHit && lHit) { var dS = Math.abs(seg[0] - stop), dL = Math.abs(seg[0] - lim); if (dS <= dL) lHit = false; else sHit = false; }
              if (sHit) { px = sgi === 0 && (t.dir > 0 ? P[0] < stop : P[0] > stop) ? P[0] : stop; why = x.comment_loss || x.comment || 'stop'; }
              else if (lHit) { px = sgi === 0 && (t.dir > 0 ? P[0] > lim : P[0] < lim) ? P[0] : lim; why = x.comment_profit || x.comment || 'limit'; }
              if (!isNaN(px)) closeTrade(t, px, i, why);
            });
          });
        }
      }
      return {
        onBarOpen: function (i) {
          if (i === 0) return;
          /* market orders from the previous bar fill at this open */
          var mk = pending.filter(function (o) { return o.market && !o.atClose; });
          mk.forEach(function (o) {
            pending.splice(pending.indexOf(o), 1);
            var px = bars.o[i] + (o.dir || 0) * slippage * priceTick;
            if (o.kind === 'entry') fillEntry(o, px, i);
            else if (o.kind === 'close') open.filter(function (t) { return o.id == null || t.id === o.id; }).slice().forEach(function (t) { closeTrade(t, bars.o[i], i, o.comment || 'close'); });
          });
          processIntrabar(i);
          Object.keys(exits).forEach(function (k) { if (!open.some(function (t) { return !exits[k].from || exits[k].from === t.id; })) delete exits[k]; });
        },
        onBarClose: function (i) {
          var atc = pending.filter(function (o) { return o.atClose; });
          atc.forEach(function (o) { pending.splice(pending.indexOf(o), 1); if (o.kind === 'entry') fillEntry(o, bars.c[i], i); else open.filter(function (t) { return o.id == null || t.id === o.id; }).slice().forEach(function (t) { closeTrade(t, bars.c[i], i, o.comment || 'close'); }); });
          var eq = equity(bars.c[i]); equityCurve[i] = eq; if (eq > peak) peak = eq; if (peak - eq > maxDD) maxDD = peak - eq;
          posHistory[i] = posSize();
        },
        entry: function (p) {
          if (p.when !== undefined && !truthy(p.when)) return;
          var dir = p.direction === 'short' || p.direction === -1 ? -1 : 1, lim = num(p.limit), stp = num(p.stop), market = isNaN(lim) && isNaN(stp);
          pending = pending.filter(function (o) { return !(o.kind === 'entry' && o.id === p.id); });
          pending.push({ kind: 'entry', id: String(p.id), dir: dir, qty: p.qty, limit: lim, stop: stp, market: market, atClose: market && onClose, placed: ctx.b, order: !!p.order, comment: p.comment });
        },
        exit: function (p) {
          if (p.when !== undefined && !truthy(p.when)) return;
          exits[String(p.id)] = { from: p.from_entry ? String(p.from_entry) : null, stop: num(p.stop), limit: num(p.limit), profit: num(p.profit), loss: num(p.loss), comment: p.comment, comment_profit: p.comment_profit, comment_loss: p.comment_loss, placed: ctx.b };
        },
        close: function (p) {
          if (p.when !== undefined && !truthy(p.when)) return;
          if (!open.some(function (t) { return t.id === String(p.id); })) return;
          if (p.immediately === true) { open.filter(function (t) { return t.id === String(p.id); }).slice().forEach(function (t) { closeTrade(t, bars.c[ctx.b], ctx.b, p.comment || 'close'); }); return; }
          pending.push({ kind: 'close', id: String(p.id), market: true, atClose: onClose, comment: p.comment });
        },
        closeAll: function (p) {
          if (p.when !== undefined && !truthy(p.when)) return;
          if (!open.length) return;
          if (p.immediately === true) { open.slice().forEach(function (t) { closeTrade(t, bars.c[ctx.b], ctx.b, p.comment || 'close all'); }); return; }
          pending.push({ kind: 'close', id: null, market: true, atClose: onClose, comment: p.comment || 'close all' });
        },
        cancel: function (id) { pending = pending.filter(function (o) { return o.market || (id != null && o.id !== String(id)); }); if (id == null) exits = {}; else delete exits[String(id)]; },
        variable: function (nm, k) {
          var i = ctx.b - k;
          switch (nm) {
            case 'strategy.position_size': return k ? (posHistory[i] === undefined ? 0 : posHistory[i]) : posSize();
            case 'strategy.position_avg_price': return avgPrice();
            case 'strategy.opentrades': return open.length;
            case 'strategy.closedtrades': return closed.length;
            case 'strategy.wintrades': return closed.filter(function (t) { return t.pnl > 0; }).length;
            case 'strategy.losstrades': return closed.filter(function (t) { return t.pnl < 0; }).length;
            case 'strategy.eventrades': return closed.filter(function (t) { return t.pnl === 0; }).length;
            case 'strategy.netprofit': return net;
            case 'strategy.grossprofit': return closed.reduce(function (s, t) { return s + Math.max(0, t.pnl); }, 0);
            case 'strategy.grossloss': return closed.reduce(function (s, t) { return s - Math.min(0, t.pnl); }, 0);
            case 'strategy.equity': return equity(bars.c[ctx.b]);
            case 'strategy.openprofit': return equity(bars.c[ctx.b]) - cap - net;
            case 'strategy.initial_capital': return cap;
            case 'strategy.max_drawdown': return maxDD;
            case 'strategy.position_entry_name': return open.length ? open[0].id : '';
            case 'strategy.long': return 'long'; case 'strategy.short': return 'short';
            case 'strategy.fixed': return 'fixed'; case 'strategy.cash': return 'cash'; case 'strategy.percent_of_equity': return 'percent_of_equity';
          }
          return undefined;
        },
        tradeField: function (which, i, f) {
          var t = (which === 'open' ? open : closed)[i]; if (!t) return NA;
          var map = { entry_price: t.price !== undefined ? t.price : t.entryPrice, entry_bar_index: t.bar !== undefined ? t.bar : t.entryBar, entry_time: (t.bar !== undefined ? bars.t[t.bar] : t.entryTime / 1000) * 1000, size: t.qty * t.dir, profit: t.pnl !== undefined ? t.pnl : (bars.c[ctx.b] - t.price) * t.qty * t.dir, exit_price: t.exitPrice, exit_bar_index: t.exitBar, exit_time: t.exitTime, entry_id: t.id || t.entryId, exit_id: t.comment, commission: t.comm || 0 };
          return map[f] === undefined ? NA : map[f];
        },
        report: function () {
          var wins = closed.filter(function (t) { return t.pnl > 0; }), losses = closed.filter(function (t) { return t.pnl < 0; });
          var gp = wins.reduce(function (s, t) { return s + t.pnl; }, 0), gl = -losses.reduce(function (s, t) { return s + t.pnl; }, 0);
          return { initialCapital: cap, netProfit: net, netProfitPct: net / cap * 100, grossProfit: gp, grossLoss: gl, profitFactor: gl ? gp / gl : (gp ? Infinity : null), trades: closed.length, wins: wins.length, losses: losses.length,
            winRate: closed.length ? wins.length / closed.length * 100 : null, avgTrade: closed.length ? net / closed.length : null, largestWin: wins.length ? Math.max.apply(null, wins.map(function (t) { return t.pnl; })) : null,
            largestLoss: losses.length ? Math.min.apply(null, losses.map(function (t) { return t.pnl; })) : null, maxDrawdown: maxDD, maxDrawdownPct: peak ? maxDD / peak * 100 : null,
            openTrades: open.map(function (t) { return { id: t.id, dir: t.dir, qty: t.qty, price: t.price, bar: t.bar }; }), list: closed, equity: equityCurve, position: posHistory,
            settings: { qtyType: qtyType, qtyValue: qtyVal, pyramiding: pyramiding, commission: commType + ' ' + commVal, processOrdersOnClose: onClose },
            note: 'TradingView નો broker emulator જેવું: market order આગલા bar ના open પર, stop/limit bar ની અંદર open → નજીકનો extreme → બીજો extreme → close. Bar magnifier નથી, એટલે TradingView સાથે થોડો ફરક શક્ય.' };
        },
      };
    }
  }
  NS.run = run;
  NS.PArr = PArr;
  if (typeof module !== 'undefined' && module.exports) module.exports = NS;
})(typeof globalThis !== 'undefined' ? globalThis : typeof self !== 'undefined' ? self : this);
