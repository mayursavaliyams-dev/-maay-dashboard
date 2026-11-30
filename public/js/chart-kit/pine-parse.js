/* public/js/chart-kit/pine-parse.js — Pro Chart phase 13: TradingView Pine Script (v5 / v6) → syntax tree.
 *
 * ChartKitPine.parse(source) → { ok, ast, version, decl, errors:[{line, col, msg}] }
 * Our own parser (no third-party code). Pine's layout rules:
 *   · a block is a line indented by 4 spaces (or a tab) more than its header;
 *   · a line indented by a number of spaces that is NOT a multiple of 4 continues the previous line;
 *   · inside ( ) or [ ] a statement may run over several lines.
 * Unsupported syntax (import of libraries, user-defined types/methods) is reported with its line, never ignored.
 */
(function (root) {
  'use strict';
  var NS = root.ChartKitPine || (root.ChartKitPine = {});
  var KW = { and: 1, or: 1, not: 1, if: 1, else: 1, for: 1, to: 1, by: 1, in: 1, while: 1, switch: 1, var: 1, varip: 1, true: 1, false: 1, break: 1, continue: 1, import: 1, export: 1, method: 1, type: 1, enum: 1 };
  var TYPES = { int: 1, float: 1, bool: 1, string: 1, color: 1, label: 1, line: 1, box: 1, table: 1, linefill: 1, polyline: 1, array: 1, matrix: 1, map: 1, chart: 1 };
  var QUAL = { series: 1, simple: 1, const: 1, input: 1 };

  function PineError(msg, line, col) { var e = new Error(msg); e.pine = true; e.line = line; e.col = col || 0; return e; }

  /* ── 1. physical lines → logical lines (comments out, continuations joined) ── */
  function logicalLines(src) {
    /* Pine itself has only // comments; a /* … *\/ block (seen in pasted scripts) is skipped instead of failing,
       keeping line numbers (newlines inside the block stay) */
    src = String(src).replace(/\/\*[\s\S]*?\*\//g, function (m) { return m.replace(/[^\n]/g, ''); });
    var phys = String(src).replace(/\r\n?/g, '\n').split('\n'), out = [], depth = 0;
    for (var i = 0; i < phys.length; i++) {
      var raw = phys[i].replace(/\t/g, '    ');
      var code = stripComment(raw);
      if (!code.trim()) continue;
      var ind = code.match(/^ */)[0].length;
      var text = code.slice(ind);
      var cont = depth > 0 || (out.length && ind % 4 !== 0) || (out.length && /[,(\[]\s*$/.test(out[out.length - 1].text)) || (out.length && /^(?:(?:and|or)\b|[?+*\/]|:(?!=))/.test(text) && ind > out[out.length - 1].ind);
      if (cont && out.length) { out[out.length - 1].text += ' ' + text; }
      else out.push({ line: i + 1, ind: ind, text: text });
      depth += parenDelta(text);
      if (depth < 0) depth = 0;
    }
    return out;
  }
  function stripComment(s) {
    var q = null;
    for (var i = 0; i < s.length; i++) {
      var c = s[i];
      if (q) { if (c === '\\') { i++; continue; } if (c === q) q = null; continue; }
      if (c === '"' || c === "'") { q = c; continue; }
      if (c === '/' && s[i + 1] === '/') return s.slice(0, i).replace(/\s+$/, '');
    }
    return s.replace(/\s+$/, '');
  }
  function parenDelta(s) {
    var d = 0, q = null;
    for (var i = 0; i < s.length; i++) {
      var c = s[i];
      if (q) { if (c === '\\') { i++; continue; } if (c === q) q = null; continue; }
      if (c === '"' || c === "'") { q = c; continue; }
      if (c === '(' || c === '[') d++; else if (c === ')' || c === ']') d--;
    }
    return d;
  }

  /* ── 2. tokens with INDENT / DEDENT / NL ── */
  var OPS = [':=', '+=', '-=', '*=', '/=', '%=', '==', '!=', '<=', '>=', '=>', '=', '<', '>', '+', '-', '*', '/', '%', '?', ':', ',', '(', ')', '[', ']', '.'];
  function tokenize(src) {
    var L = logicalLines(src), toks = [], stack = [0];
    var push = function (t, v, line, col) { toks.push({ t: t, v: v, line: line, col: col }); };
    for (var k = 0; k < L.length; k++) {
      var ln = L[k], lvl = Math.floor(ln.ind / 4);
      if (lvl > stack[stack.length - 1]) { if (lvl !== stack[stack.length - 1] + 1) throw PineError('indent વધારે છે (4 spaces નું એક જ પગલું)', ln.line); stack.push(lvl); push('INDENT', null, ln.line); }
      while (lvl < stack[stack.length - 1]) { stack.pop(); push('DEDENT', null, ln.line); }
      lexLine(ln.text, ln.line, push);
      push('NL', null, ln.line);
    }
    while (stack.length > 1) { stack.pop(); push('DEDENT', null, 0); }
    push('EOF', null, 0);
    return toks;
  }
  function lexLine(s, line, push) {
    var i = 0, n = s.length;
    while (i < n) {
      var c = s[i];
      if (c === ' ') { i++; continue; }
      var col = i + 1;
      if (c === '"' || c === "'") {
        var q = c, j = i + 1, str = '';
        while (j < n && s[j] !== q) { if (s[j] === '\\' && j + 1 < n) { var e = s[j + 1]; str += e === 'n' ? '\n' : e === 't' ? '\t' : e; j += 2; continue; } str += s[j++]; }
        if (j >= n) throw PineError('string બંધ નથી', line, col);
        push('STR', str, line, col); i = j + 1; continue;
      }
      if (c === '#') {
        var m = /^#([0-9a-fA-F]{8}|[0-9a-fA-F]{6})/.exec(s.slice(i));
        if (!m) throw PineError('ખોટો color "' + s.slice(i, i + 9) + '"', line, col);
        push('COLOR', m[1], line, col); i += m[0].length; continue;
      }
      if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(s[i + 1] || ''))) {
        var mn = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(s.slice(i));
        push('NUM', Number(mn[0]), line, col); i += mn[0].length; continue;
      }
      if (/[A-Za-z_]/.test(c)) {
        var mi = /^[A-Za-z_][A-Za-z0-9_]*/.exec(s.slice(i));
        push(KW[mi[0]] ? 'KW' : 'ID', mi[0], line, col); i += mi[0].length; continue;
      }
      var op = null;
      for (var o = 0; o < OPS.length; o++) if (s.substr(i, OPS[o].length) === OPS[o]) { op = OPS[o]; break; }
      if (!op) throw PineError('અજાણ્યો અક્ષર "' + c + '"', line, col);
      push('OP', op, line, col); i += op.length;
    }
  }

  /* ── 3. parser ── */
  function Parser(toks) { this.toks = toks; this.p = 0; this.id = 0; }
  Parser.prototype = {
    peek: function (k) { return this.toks[this.p + (k || 0)]; },
    next: function () { return this.toks[this.p++]; },
    is: function (t, v, k) { var x = this.peek(k); return x && x.t === t && (v === undefined || x.v === v); },
    isOp: function (v, k) { return this.is('OP', v, k); },
    isKw: function (v, k) { return this.is('KW', v, k); },
    expect: function (t, v) { var x = this.next(); if (!x || x.t !== t || (v !== undefined && x.v !== v)) throw PineError('અહીં "' + (v || t) + '" જોઈએ, મળ્યું "' + (x ? (x.v == null ? x.t : x.v) : 'અંત') + '"', x ? x.line : 0, x ? x.col : 0); return x; },
    node: function (o, tok) { o.id = ++this.id; o.line = tok ? tok.line : (this.peek() || {}).line; return o; },
    skipNL: function () { while (this.is('NL')) this.p++; },

    program: function () {
      var body = [];
      this.skipNL();
      while (!this.is('EOF')) { if (this.is('DEDENT') || this.is('INDENT')) { this.p++; continue; } body.push(this.statement()); this.skipNL(); }
      return this.node({ t: 'program', body: body });
    },
    block: function () {
      this.expect('NL'); this.skipNL(); this.expect('INDENT');
      var body = [];
      while (!this.is('DEDENT') && !this.is('EOF')) { body.push(this.statement()); this.skipNL(); }
      if (this.is('DEDENT')) this.p++;
      return body;
    },
    statement: function () {
      var tk = this.peek();
      if (tk.t === 'KW') {
        if (tk.v === 'if' || tk.v === 'for' || tk.v === 'while' || tk.v === 'switch') return this.node({ t: 'expr', expr: this.structExpr() }, tk);
        if (tk.v === 'break' || tk.v === 'continue') { this.p++; return this.node({ t: tk.v }, tk); }
        if (tk.v === 'var' || tk.v === 'varip') return this.decl();
        if (tk.v === 'import') throw PineError('Library import (import ...) હજુ support નથી', tk.line);
        if (tk.v === 'type' || tk.v === 'method' || tk.v === 'enum') throw PineError('User-defined type / method / enum હજુ support નથી', tk.line);
        if (tk.v === 'export') throw PineError('Library export હજુ support નથી', tk.line);
      }
      if (this.isOp('[') && this.tupleAhead()) return this.tupleDecl();
      if (tk.t === 'ID' && this.isOp('(', 1) && this.funcAhead()) return this.funcDef();
      if (this.typedDeclAhead()) return this.decl();
      if (tk.t === 'ID' && this.isOp('=', 1)) return this.decl();
      if (tk.t === 'ID' && this.peek(1).t === 'OP' && /^(:=|\+=|-=|\*=|\/=|%=)$/.test(this.peek(1).v)) {
        this.p += 2; var op = this.toks[this.p - 1].v;
        return this.node({ t: 'assign', name: tk.v, op: op, expr: this.rhs() }, tk);
      }
      var e = this.expr();
      return this.node({ t: 'expr', expr: e }, tk);
    },
    tupleAhead: function () { var d = 0; for (var k = this.p; k < this.toks.length; k++) { var x = this.toks[k]; if (x.t === 'NL' || x.t === 'EOF') return false; if (x.t === 'OP' && x.v === '[') d++; if (x.t === 'OP' && x.v === ']') { d--; if (!d) { var y = this.toks[k + 1]; return y && y.t === 'OP' && (y.v === '=' || y.v === ':='); } } } return false; },
    funcAhead: function () { var d = 0; for (var k = this.p + 1; k < this.toks.length; k++) { var x = this.toks[k]; if (x.t === 'NL' || x.t === 'EOF') return false; if (x.t === 'OP' && x.v === '(') d++; if (x.t === 'OP' && x.v === ')') { d--; if (!d) { var y = this.toks[k + 1]; return y && y.t === 'OP' && y.v === '=>'; } } } return false; },
    typedDeclAhead: function () {
      var k = this.p, x = this.toks[k];
      if (x.t === 'ID' && QUAL[x.v]) { k++; x = this.toks[k]; }
      if (!x || x.t !== 'ID' || !TYPES[x.v]) return false;
      k++;
      if (this.toks[k].t === 'OP' && this.toks[k].v === '<') { var d = 0; for (; k < this.toks.length; k++) { var y = this.toks[k]; if (y.t === 'OP' && y.v === '<') d++; if (y.t === 'OP' && y.v === '>') { d--; if (!d) { k++; break; } } } }
      if (this.toks[k].t === 'OP' && this.toks[k].v === '[' && this.toks[k + 1].t === 'OP' && this.toks[k + 1].v === ']') k += 2;
      return this.toks[k].t === 'ID' && this.toks[k + 1].t === 'OP' && this.toks[k + 1].v === '=';
    },
    decl: function () {
      var tk = this.peek(), mode = null, type = null;
      if (this.isKw('var') || this.isKw('varip')) { mode = this.next().v; }
      if (this.is('ID') && QUAL[this.peek().v] && this.is('ID', undefined, 1)) this.p++;
      if (this.is('ID') && TYPES[this.peek().v] && !this.isOp('=', 1)) {
        type = this.next().v;
        if (this.isOp('<')) { var d = 0; do { var x = this.next(); if (x.v === '<') d++; if (x.v === '>') d--; } while (d > 0); }
        if (this.isOp('[') && this.isOp(']', 1)) this.p += 2;
      }
      var name = this.expect('ID').v;
      this.expect('OP', '=');
      return this.node({ t: 'decl', mode: mode, type: type, name: name, expr: this.rhs() }, tk);
    },
    tupleDecl: function () {
      var tk = this.next(), names = [];
      while (!this.isOp(']')) { names.push(this.expect('ID').v); if (this.isOp(',')) this.p++; }
      this.p++;
      var op = this.next().v;
      return this.node({ t: 'tuple', names: names, reassign: op === ':=', expr: this.rhs() }, tk);
    },
    funcDef: function () {
      var tk = this.next(), params = [];
      this.expect('OP', '(');
      while (!this.isOp(')')) {
        if (this.is('ID') && QUAL[this.peek().v] && this.is('ID', undefined, 1)) this.p++;
        if (this.is('ID') && TYPES[this.peek().v] && this.is('ID', undefined, 1)) this.p++;
        var pn = this.expect('ID').v, def = null;
        if (this.isOp('=')) { this.p++; def = this.expr(); }
        params.push({ name: pn, def: def });
        if (this.isOp(',')) this.p++;
      }
      this.p++; this.expect('OP', '=>');
      var body = this.is('NL') ? this.block() : [this.node({ t: 'expr', expr: this.rhs() }, tk)];
      return this.node({ t: 'func', name: tk.v, params: params, body: body }, tk);
    },
    /* right-hand side: an expression, or an if / switch / for / while used as a value */
    rhs: function () { if (this.isKw('if') || this.isKw('switch') || this.isKw('for') || this.isKw('while')) return this.structExpr(); return this.expr(); },
    structExpr: function () {
      var tk = this.next();
      if (tk.v === 'if') {
        var cond = this.expr(), then = this.block(), els = null;
        this.skipNLsafe();
        if (this.isKw('else')) {
          this.p++;
          if (this.isKw('if')) els = [this.node({ t: 'expr', expr: this.structExpr() }, this.peek())];
          else els = this.block();
        }
        return this.node({ t: 'if', cond: cond, then: then, els: els }, tk);
      }
      if (tk.v === 'for') {
        if (this.isOp('[')) {
          this.p++; var a = this.expect('ID').v; this.expect('OP', ','); var b = this.expect('ID').v; this.expect('OP', ']');
          this.expect('KW', 'in'); var it = this.expr();
          return this.node({ t: 'forin', idx: a, name: b, iter: it, body: this.block() }, tk);
        }
        var v = this.expect('ID').v;
        if (this.isKw('in')) { this.p++; var iter = this.expr(); return this.node({ t: 'forin', idx: null, name: v, iter: iter, body: this.block() }, tk); }
        this.expect('OP', '='); var from = this.expr(); this.expect('KW', 'to'); var to = this.expr(), by = null;
        if (this.isKw('by')) { this.p++; by = this.expr(); }
        return this.node({ t: 'for', name: v, from: from, to: to, by: by, body: this.block() }, tk);
      }
      if (tk.v === 'while') { var c = this.expr(); return this.node({ t: 'while', cond: c, body: this.block() }, tk); }
      /* switch */
      var subj = this.is('NL') ? null : this.expr();
      this.expect('NL'); this.skipNL(); this.expect('INDENT');
      var cases = [];
      while (!this.is('DEDENT') && !this.is('EOF')) {
        var ct = this.peek(), ce = null;
        if (!this.isOp('=>')) ce = this.expr();
        this.expect('OP', '=>');
        var body = this.is('NL') ? this.block() : [this.node({ t: 'expr', expr: this.rhs() }, ct)];
        cases.push({ cond: ce, body: body });
        this.skipNL();
      }
      if (this.is('DEDENT')) this.p++;
      return this.node({ t: 'switch', subj: subj, cases: cases }, tk);
    },
    /* `else` sits on its own line after the then-block's DEDENT */
    skipNLsafe: function () { var k = this.p; while (this.toks[k] && this.toks[k].t === 'NL') k++; if (this.toks[k] && this.toks[k].t === 'KW' && this.toks[k].v === 'else') this.p = k; },

    expr: function () { return this.ternary(); },
    ternary: function () {
      var c = this.or();
      if (this.isOp('?')) { var tk = this.next(); var a = this.ternary(); this.expect('OP', ':'); var b = this.ternary(); return this.node({ t: 'tern', c: c, a: a, b: b }, tk); }
      return c;
    },
    or: function () { var a = this.and(); while (this.isKw('or')) { var tk = this.next(); a = this.node({ t: 'bin', op: 'or', a: a, b: this.and() }, tk); } return a; },
    and: function () { var a = this.not(); while (this.isKw('and')) { var tk = this.next(); a = this.node({ t: 'bin', op: 'and', a: a, b: this.not() }, tk); } return a; },
    not: function () { if (this.isKw('not')) { var tk = this.next(); return this.node({ t: 'un', op: 'not', a: this.not() }, tk); } return this.eq(); },
    eq: function () { var a = this.cmp(); while (this.isOp('==') || this.isOp('!=')) { var tk = this.next(); a = this.node({ t: 'bin', op: tk.v, a: a, b: this.cmp() }, tk); } return a; },
    cmp: function () { var a = this.add(); while (this.isOp('<') || this.isOp('>') || this.isOp('<=') || this.isOp('>=')) { var tk = this.next(); a = this.node({ t: 'bin', op: tk.v, a: a, b: this.add() }, tk); } return a; },
    add: function () { var a = this.mul(); while (this.isOp('+') || this.isOp('-')) { var tk = this.next(); a = this.node({ t: 'bin', op: tk.v, a: a, b: this.mul() }, tk); } return a; },
    mul: function () { var a = this.unary(); while (this.isOp('*') || this.isOp('/') || this.isOp('%')) { var tk = this.next(); a = this.node({ t: 'bin', op: tk.v, a: a, b: this.unary() }, tk); } return a; },
    unary: function () { if (this.isOp('-') || this.isOp('+')) { var tk = this.next(); return this.node({ t: 'un', op: tk.v, a: this.unary() }, tk); } return this.postfix(); },
    postfix: function () {
      var a = this.primary();
      for (;;) {
        if (this.isOp('.')) { var tk = this.next(); var nm = this.next(); if (nm.t !== 'ID' && nm.t !== 'KW') throw PineError('"." પછી નામ જોઈએ', nm.line, nm.col); a = this.node({ t: 'member', obj: a, name: nm.v }, tk); continue; }
        if (this.isOp('<') && a.t === 'member' && this.genericAhead()) { var d = 0; do { var g = this.next(); if (g.v === '<') d++; if (g.v === '>') d--; } while (d > 0); continue; }
        if (this.isOp('(')) { var tc = this.next(); var args = [], named = {}; this.skipNLin();
          while (!this.isOp(')')) {
            if (this.is('ID') && this.isOp('=', 1)) { var an = this.next().v; this.p++; named[an] = this.expr(); }
            else args.push(this.expr());
            if (this.isOp(',')) this.p++; else if (!this.isOp(')')) throw PineError('function ની કૌંસમાં "," અથવા ")" જોઈએ', (this.peek() || {}).line);
          }
          this.p++;
          a = this.node({ t: 'call', fn: a, args: args, named: named }, tc); continue; }
        if (this.isOp('[')) { var ti = this.next(); var ix = this.expr(); this.expect('OP', ']'); a = this.node({ t: 'index', a: a, i: ix }, ti); continue; }
        return a;
      }
    },
    skipNLin: function () { while (this.is('NL')) this.p++; },
    genericAhead: function () { var k = this.p + 1, x = this.toks[k]; return x && x.t === 'ID' && this.toks[k + 1] && this.toks[k + 1].t === 'OP' && this.toks[k + 1].v === '>'; },
    primary: function () {
      var tk = this.next();
      if (!tk) throw PineError('formula અધૂરી', 0);
      if (tk.t === 'NUM') return this.node({ t: 'num', v: tk.v }, tk);
      if (tk.t === 'STR') return this.node({ t: 'str', v: tk.v }, tk);
      if (tk.t === 'COLOR') return this.node({ t: 'color', v: tk.v }, tk);
      if (tk.t === 'KW' && (tk.v === 'true' || tk.v === 'false')) return this.node({ t: 'bool', v: tk.v === 'true' }, tk);
      if (tk.t === 'ID') return this.node({ t: 'id', name: tk.v }, tk);
      if (tk.t === 'KW' && (tk.v === 'if' || tk.v === 'switch')) { this.p--; return this.structExpr(); }
      if (tk.t === 'OP' && tk.v === '(') { var e = this.expr(); this.expect('OP', ')'); return e; }
      if (tk.t === 'OP' && tk.v === '[') { var items = []; while (!this.isOp(']')) { items.push(this.expr()); if (this.isOp(',')) this.p++; } this.p++; return this.node({ t: 'tuplelit', items: items }, tk); }
      throw PineError('અહીં "' + (tk.v == null ? tk.t : tk.v) + '" ન આવે', tk.line, tk.col);
    },
  };

  function parse(src) {
    var version = (/\/\/\s*@version\s*=\s*(\d+)/.exec(src) || [])[1];
    try {
      var toks = tokenize(src), P = new Parser(toks), ast = P.program();
      var decl = null;
      ast.body.forEach(function (s) { if (s.t === 'expr' && s.expr.t === 'call' && s.expr.fn.t === 'id' && /^(indicator|strategy|study|library)$/.test(s.expr.fn.name)) decl = s.expr; });
      if (!decl) return { ok: false, errors: [{ line: 1, col: 0, msg: 'indicator(...) કે strategy(...) લાઇન મળી નથી' }] };
      if (decl.fn.name === 'library') return { ok: false, errors: [{ line: decl.line, col: 0, msg: 'library script ચાર્ટ પર નથી ચાલતી (indicator / strategy જોઈએ)' }] };
      return { ok: true, ast: ast, version: version ? Number(version) : null, decl: decl, nodes: P.id };
    } catch (e) {
      if (!e.pine) return { ok: false, errors: [{ line: 0, col: 0, msg: 'parser ભૂલ: ' + e.message }] };
      return { ok: false, errors: [{ line: e.line, col: e.col, msg: e.message }] };
    }
  }
  NS.parse = parse; NS._tokenize = tokenize; NS._logical = logicalLines; NS.PineError = PineError;
  if (typeof module !== 'undefined' && module.exports) module.exports = NS;
})(typeof globalThis !== 'undefined' ? globalThis : typeof self !== 'undefined' ? self : this);
