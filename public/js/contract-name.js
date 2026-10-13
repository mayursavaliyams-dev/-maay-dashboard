/* ═══════════════════════════════════════════════════════════════════════════
   contract-name.js — T173 (owner order 2026-10-13): every option contract is shown exactly like
   Dhan's chart search:  "AMBUJACEM 27 OCT 2026 CE 280.00"  ·  "NIFTY 28 OCT 2026 CE 24850.00"

   window.agContract(input, opts) → { text, html, node, parts, complete }
     input  an object from any payload: contractName (used VERBATIM when present), else
            symbol | underlying | sym | inst | name, expiry | expiryDate | exp | expiry_date
            (ISO / epoch s or ms / "27-Oct-2026" / "27 OCT 2026" / "20261027" / "27-10-2026" — read
            as an IST calendar date), optionType | type | optType | ot | cp | right | side
            ("CE"/"PE"/"CALL"/"PUT"/"BUY_CE"…), strike | strikePrice | k.
            Or parts: [symbol, expiry, type, strike]. Or a plain string (a ready contract name).
     opts   { copy: true (default) — add the Copy button, tag: 'ATM' | 'OTM1' | … — a small tag
            AFTER the name (never part of the copied text), cls: extra class }
   agContract.text(input)          → the plain text only
   agContract.html(input, opts)    → the HTML string only (pages that build innerHTML)
   agContract.parseExpiry(v)       → { y, m, d } (IST calendar date) or null — never a guess
   agContract.copy(text)           → copies, toasts "Copied"
   Missing expiry / strike / CE-PE → what is known + "— (expiry unknown)" (etc.). An expiry is
   NEVER invented. The HTML is CE = green chip, PE = red chip, strike bold, tabular numbers, wraps
   (never cut). The Copy button has no text node (its label is CSS + aria-label) so table CSV and
   filters read only the contract text.

   This file is standalone (no ui-kit needed). ui-kit.js carries the same code (parity test:
   test/ui-contract-name.test.js) and exposes it as UIKit.formatContract. Load order does not
   matter: whichever loads first installs window.agContract; the other one keeps it.
   ═══════════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  if (window.agContract) return;
  /* T173-CONTRACT-BEGIN (identical block in ui-kit.js — keep both in step) */
  var MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  var catchT = function (tag, e, why) { if (window.agCatch) window.agCatch(tag, e, why); else if (typeof console !== 'undefined') console.warn('[caught] ' + tag + ': ' + ((e && e.message) || e)); };
  var escC = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var pad2 = function (n) { return (n < 10 ? '0' : '') + n; };
  function validYmd(y, m, d) {
    if (!(y >= 1990 && y <= 2200 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
    var t = new Date(Date.UTC(y, m - 1, d));
    return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? { y: y, m: m, d: d } : null;
  }
  function fromEpoch(ms) { var t = new Date(ms + 19800000); return isFinite(t.getTime()) ? validYmd(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()) : null; }
  function monIdx(s) { var i = MON.indexOf(String(s).slice(0, 3).toUpperCase()); return i < 0 ? 0 : i + 1; }
  function parseExpiry(v) {
    if (v == null || v === '') return null;
    if (v instanceof Date) return fromEpoch(v.getTime());
    if (typeof v === 'number') return isFinite(v) && v > 0 ? fromEpoch(v < 1e11 ? v * 1000 : v) : null;
    var s = String(v).trim(), m;
    if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s))) return validYmd(+m[1], +m[2], +m[3]);
    if ((m = /^(\d{4})(\d{2})(\d{2})$/.exec(s))) return validYmd(+m[1], +m[2], +m[3]);
    if (/^\d{9,13}$/.test(s)) return parseExpiry(Number(s));
    if ((m = /^(\d{4})-(\d{2})-(\d{2})[T ](.*)$/.exec(s))) {
      if (/(Z|[+-]\d{2}:?\d{2})$/i.test(m[4])) { var t = Date.parse(s); return isFinite(t) ? fromEpoch(t) : null; }
      return validYmd(+m[1], +m[2], +m[3]);                 // no zone given: the written date is the date
    }
    if ((m = /^(\d{1,2})[-\s/.]*([A-Za-z]{3,9})[-\s/.,]*(\d{4}|\d{2})$/.exec(s))) { var y = +m[3]; return validYmd(y < 100 ? 2000 + y : y, monIdx(m[2]), +m[1]); }
    if ((m = /^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})$/.exec(s))) return validYmd(+m[3], monIdx(m[1]), +m[2]);
    if ((m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(s))) return validYmd(+m[3], +m[2], +m[1]);   // Indian DD-MM-YYYY
    return null;
  }
  function normType(v) {
    if (v == null) return null;
    var s = String(v).toUpperCase();
    if (/(^|[^A-Z])(CE|CALLS?|C)([^A-Z]|$)/.test(s)) return 'CE';
    if (/(^|[^A-Z])(PE|PUTS?|P)([^A-Z]|$)/.test(s)) return 'PE';
    return null;
  }
  function pick(o, keys) { for (var i = 0; i < keys.length; i++) { var v = o[keys[i]]; if (v != null && v !== '') return v; } return null; }
  var CANON = /^(.+?) (\d{2}) (JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC) (\d{4}) (CE|PE) (\d+\.\d{2})$/;
  function partsOf(input) {
    var o = input;
    if (Array.isArray(input)) o = { symbol: input[0], expiry: input[1], optionType: input[2], strike: input[3] };
    if (typeof input === 'string') o = { contractName: input };
    o = o || {};
    if (typeof o.contractName === 'string' && o.contractName.trim()) {
      var c = o.contractName.trim(), m = CANON.exec(c);
      return { verbatim: c, symbol: m ? m[1] : null, ymd: m ? { y: +m[4], m: monIdx(m[3]), d: +m[2] } : null, type: m ? m[5] : null, strike: m ? Number(m[6]) : null, canon: !!m };
    }
    var sym = pick(o, ['symbol', 'underlying', 'sym', 'inst', 'name', 'instrument']);
    var st = pick(o, ['strike', 'strikePrice', 'k']);
    var stN = st == null ? null : Number(st);
    var ty = null, tk = ['optionType', 'type', 'optType', 'ot', 'cp', 'right', 'side'];
    for (var i = 0; i < tk.length && !ty; i++) ty = normType(o[tk[i]]);
    return {
      verbatim: null,
      symbol: sym == null ? null : String(sym).trim().toUpperCase(),
      ymd: parseExpiry(pick(o, ['expiry', 'expiryDate', 'exp', 'expiry_date', 'expiryIso'])),
      type: ty,
      strike: stN != null && isFinite(stN) && stN > 0 ? stN : null
    };
  }
  function build(input, opts) {
    opts = opts || {};
    var p = partsOf(input), seg = [], miss = [];
    var dateTxt = p.ymd ? pad2(p.ymd.d) + ' ' + MON[p.ymd.m - 1] + ' ' + p.ymd.y : null;
    var kTxt = p.strike != null ? p.strike.toFixed(2) : null;
    var text, html;
    if (p.verbatim) {
      text = p.verbatim;
    } else {
      if (p.symbol) seg.push(p.symbol); else miss.push('symbol unknown');
      if (dateTxt) seg.push(dateTxt); else miss.push('expiry unknown');
      if (p.type) seg.push(p.type); else miss.push('CE/PE unknown');
      if (kTxt) seg.push(kTxt); else miss.push('strike unknown');
      text = seg.join(' ') + (miss.length ? (seg.length ? ' ' : '') + '— (' + miss.join(', ') + ')' : '');
    }
    var inner;
    if (!p.verbatim || p.canon) {
      var h = [];
      if (p.symbol) h.push('<span class="ag-ctr-sym">' + escC(p.symbol) + '</span>');
      if (dateTxt) h.push('<span class="ag-ctr-exp">' + dateTxt + '</span>');
      if (p.type) h.push('<span class="ag-ctr-cp ' + (p.type === 'CE' ? 'ce' : 'pe') + '">' + p.type + '</span>');
      if (kTxt) h.push('<b class="ag-ctr-k">' + kTxt + '</b>');
      if (!p.verbatim && miss.length) h.push('<span class="ag-ctr-miss">— (' + escC(miss.join(', ')) + ')</span>');
      inner = h.join(' ');
    } else inner = escC(p.verbatim);
    var tag = opts.tag ? ' <span class="ag-ctr-tag">' + escC(opts.tag) + '</span>' : '';
    var copy = opts.copy === false ? '' : '<button type="button" class="ag-ctr-copy" aria-label="Copy contract name" title="Copy: ' + escC(text) + '" data-copy="' + escC(text) + '"></button>';
    html = '<span class="ag-ctrw' + (opts.cls ? ' ' + escC(opts.cls) : '') + '"><span class="ag-ctr" data-contract="' + escC(text) + '">' + inner + '</span>' + tag + copy + '</span>';
    ensureCss();
    var res = { text: text, html: html, complete: !!p.verbatim || miss.length === 0, parts: { symbol: p.symbol, expiry: p.ymd ? p.ymd.y + '-' + pad2(p.ymd.m) + '-' + pad2(p.ymd.d) : null, type: p.type, strike: p.strike } };
    Object.defineProperty(res, 'node', { enumerable: false, get: function () { var d = document.createElement('span'); d.innerHTML = html; return d.firstChild; } });
    return res;
  }
  var cssDone = false;
  var CSS = '.ag-ctrw{display:inline;font-variant-numeric:tabular-nums;white-space:normal;overflow-wrap:anywhere}'
    + '.ag-ctr{font-variant-numeric:tabular-nums;letter-spacing:.01em;white-space:normal;overflow-wrap:anywhere}'
    + '.ag-ctr-exp,.ag-ctr-sym{white-space:nowrap}'
    + '.ag-ctr-cp{display:inline-block;padding:0 .38em;border-radius:4px;font-weight:700;font-size:.92em;line-height:1.35;border:1px solid transparent}'
    + '.ag-ctr-cp.ce{color:var(--up-text,var(--green,#1a9d72));background:var(--green-dim,rgba(38,208,160,.14));border-color:var(--green-line,rgba(38,208,160,.42))}'
    + '.ag-ctr-cp.pe{color:var(--down-text,var(--red,#d43c55));background:var(--red-dim,rgba(255,84,112,.12));border-color:var(--red-line,rgba(255,84,112,.42))}'
    + '.ag-ctr-k{font-weight:800;font-variant-numeric:tabular-nums}'
    + '.ag-ctr-miss{color:var(--warn-text,var(--amber,#b07800));font-weight:600}'
    + '.ag-ctr-tag{display:inline-block;margin-left:.3em;padding:0 .32em;border-radius:3px;font-size:.72em;font-weight:600;color:var(--muted,#8291a8);border:1px solid var(--border2,#22314a);vertical-align:1px}'
    + '.ag-ctr-copy{margin-left:.35em;padding:0 .42em;min-height:20px;font:inherit;font-size:.72em;line-height:1.5;cursor:pointer;border-radius:4px;color:var(--muted,#8291a8);background:transparent;border:1px solid var(--border2,#22314a);vertical-align:1px}'
    + '.ag-ctr-copy::before{content:"Copy"}'
    + '.ag-ctr-copy:hover{color:var(--text,#e6edf6);border-color:var(--blue,#5b9cff)}'
    + '.ag-ctr-copy:focus-visible{outline:2px solid var(--blue,#5b9cff);outline-offset:1px}'
    + '@media print{.ag-ctr-copy{display:none}}';
  function ensureCss() {
    if (cssDone || typeof document === 'undefined' || !document.head) return;
    if (document.getElementById('ag-ctr-css')) { cssDone = true; return; }
    var st = document.createElement('style'); st.id = 'ag-ctr-css'; st.textContent = CSS;
    document.head.appendChild(st); cssDone = true;
  }
  function toastCopied(okCopy, text) {
    if (window.UIKit && window.UIKit.toast) { window.UIKit.toast({ title: okCopy ? 'Copied' : 'Copy failed — select the name by hand', body: text, priority: okCopy ? 'ok' : 'warn', timeout: 2500 }); return; }
    if (!document.body) return;
    var el = document.createElement('div');
    el.setAttribute('role', 'status'); el.className = 'ag-ctr-toast';
    el.style.cssText = 'position:fixed;top:12px;right:12px;z-index:9999;padding:8px 12px;border-radius:6px;background:var(--panel2,#111a28);color:var(--text,#e6edf6);border:1px solid var(--border2,#22314a);font:13px system-ui,sans-serif';
    el.textContent = okCopy ? 'Copied' : 'Copy failed — select the name by hand';
    document.body.appendChild(el);
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 2000);
  }
  function fallbackCopy(text) {
    var ta = document.createElement('textarea'), okCopy = false;
    ta.value = text; ta.setAttribute('readonly', ''); ta.setAttribute('aria-hidden', 'true');
    ta.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none';
    document.body.appendChild(ta); ta.select();
    try { okCopy = document.execCommand('copy'); } catch (e) { catchT('contract.copy.exec', e); }
    document.body.removeChild(ta);
    return okCopy;
  }
  function copy(text) {
    text = String(text == null ? '' : text);
    var done = function (okCopy) { toastCopied(okCopy, text); return okCopy; };
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        return navigator.clipboard.writeText(text).then(function () { return done(true); }, function (e) { catchT('contract.copy.clipboard', e, 'no clipboard permission (http page) — hidden textarea used'); return done(fallbackCopy(text)); });
      }
    } catch (e) { catchT('contract.copy.clipboard', e, 'clipboard API threw — hidden textarea used'); }
    return Promise.resolve(done(fallbackCopy(text)));
  }
  /* capture phase: the Copy click never reaches a row's own click (open chart / open history) */
  if (typeof document !== 'undefined') document.addEventListener('click', function (e) {
    var b = e.target && e.target.closest ? e.target.closest('.ag-ctr-copy') : null;
    if (!b) return;
    e.preventDefault(); e.stopPropagation();
    copy(b.getAttribute('data-copy'));
  }, true);
  var api = function (input, opts) { return build(input, opts); };
  api.text = function (input) { return build(input, { copy: false }).text; };
  api.html = function (input, opts) { return build(input, opts).html; };
  api.parseExpiry = parseExpiry;
  api.copy = copy;
  api.css = CSS;
  window.agContract = api;
  /* T173-CONTRACT-END */
})();
