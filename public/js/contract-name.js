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

   T176 (owner 2026-10-13): a "↗ Broker" button sits after Copy. Click = copy the exact name + open
   brokerChart.baseUrl (or the filled brokerChart.symbolUrlTemplate: {TOKEN} = Dhan securityId, {SYMBOL} = the
   name) in a new tab (noopener,noreferrer) + toast; an angelone.in link opens in ONE named tab "angelone-chart"
   (no noopener, reused per click; T180). Middle-click / ~550 ms long-press on the NAME do the same;
   a left-click on the name stays the page's own chart drawer. Config: GET /api/option-system, read once per
   page. T210: with no broker URL in config the built-in default is Angel One (baseUrl + #ef5x=<exact name>, tab
   "angelone-chart", opener nulled); a config URL always wins. T216: brokerChart.openMode (hash-ef5x | new-tab) and
   brokerChart.tabName (the window.open target) come from the config too; the built-in values are only the fallback.
   agContract.isSafeBrokerUrl() refuses links that carry login/session keys (token/session/auth/jwt/key/password, user:pass@) — such a link is never opened. Settings card: /option-system.html#brokerCard.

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
  /* T186: S1's contract-name hook (docs/252) writes "<U> — CE 24850.00" when the route has no Dhan expiry */
  var NOEXP = /^(.+?) — (CE|PE) (\d+\.\d{2})$/;
  function partsOf(input) {
    var o = input;
    if (Array.isArray(input)) o = { symbol: input[0], expiry: input[1], optionType: input[2], strike: input[3] };
    if (typeof input === 'string') o = { contractName: input };
    o = o || {};
    if (typeof o.contractName === 'string' && o.contractName.trim()) {
      var c = o.contractName.trim(), m = CANON.exec(c), n = m ? null : NOEXP.exec(c);
      if (n) return { verbatim: c, symbol: n[1], ymd: null, type: n[2], strike: Number(n[3]), canon: false, noExp: true };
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
  /* T176: the Dhan security id of the contract, when the payload carries one (securityId | security_id | token | …).
     Digits only — anything else (a session string, a JWT) is never put in the page. */
  function sidOf(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
    var v = pick(input, ['securityId', 'security_id', 'securityID', 'secId', 'sid', 'token', 'instrumentToken', 'instrument_token']);
    return v != null && /^\d{1,12}$/.test(String(v).trim()) ? String(v).trim() : null;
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
    } else if (p.noExp) {
      /* T186: S1's text stays as sent (copy = verbatim); CE/PE chip + bold strike; the gap is said, not filled */
      inner = '<span class="ag-ctr-sym">' + escC(p.symbol) + '</span> — <span class="ag-ctr-cp ' + (p.type === 'CE' ? 'ce' : 'pe') + '">' + p.type + '</span> <b class="ag-ctr-k">' + p.strike.toFixed(2) + '</b> <span class="ag-ctr-miss">(expiry unknown)</span>';
    } else inner = escC(p.verbatim);
    var tag = opts.tag ? ' <span class="ag-ctr-tag">' + escC(opts.tag) + '</span>' : '';
    var copy = opts.copy === false ? '' : '<button type="button" class="ag-ctr-copy" aria-label="Copy contract name" title="Copy: ' + escC(text) + '" data-copy="' + escC(text) + '"></button>';
    /* T176: "↗ Broker" — copies the name and opens the broker chart (brokerChart in option-system.json). No text
       node either (label is CSS), so CSV / filters still read only the contract. Left out with copy:false. */
    var sid = sidOf(input);
    var brk = opts.copy === false || opts.broker === false ? '' : '<button type="button" class="ag-ctr-brk" aria-label="Open in broker chart (copies the name)" title="Broker chart: copies ' + escC(text) + ' and opens the broker chart in a new tab" data-copy="' + escC(text) + '"' + (sid ? ' data-sid="' + sid + '"' : '') + '></button>';
    html = '<span class="ag-ctrw' + (opts.cls ? ' ' + escC(opts.cls) : '') + '"><span class="ag-ctr" data-contract="' + escC(text) + '"' + (sid ? ' data-sid="' + sid + '"' : '') + '>' + inner + '</span>' + tag + copy + brk + '</span>';
    ensureCss();
    var res = { text: text, html: html, complete: p.verbatim ? !p.noExp : miss.length === 0, parts: { symbol: p.symbol, expiry: p.ymd ? p.ymd.y + '-' + pad2(p.ymd.m) + '-' + pad2(p.ymd.d) : null, type: p.type, strike: p.strike } };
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
    + '.ag-ctr-brk{margin-left:.3em;padding:0 .42em;min-height:20px;font:inherit;font-size:.72em;line-height:1.5;cursor:pointer;border-radius:4px;color:var(--info-text,var(--blue,#5b9cff));background:transparent;border:1px solid var(--border2,#22314a);vertical-align:1px;white-space:nowrap}'
    + '.ag-ctr-brk::before{content:"\\2197  Broker"}'
    + '.ag-ctr-brk:hover{color:var(--text,#e6edf6);border-color:var(--blue,#5b9cff)}'
    + '.ag-ctr-brk:focus-visible{outline:2px solid var(--blue,#5b9cff);outline-offset:1px}'
    + '.ag-ctrw .ag-ctr{-webkit-touch-callout:none}'
    + '.ag-ctr.ag-ctr-hold{outline:1px dashed var(--blue,#5b9cff);outline-offset:2px}'
    + '@media print{.ag-ctr-copy,.ag-ctr-brk{display:none}}';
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
  /* copyRaw: clipboard → Promise<bool>, no toast (T176 shares it with the Broker button, which has its own toast) */
  function copyRaw(text) {
    text = String(text == null ? '' : text);
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        return navigator.clipboard.writeText(text).then(function () { return true; }, function (e) { catchT('contract.copy.clipboard', e, 'no clipboard permission (http page) — hidden textarea used'); return fallbackCopy(text); });
      }
    } catch (e) { catchT('contract.copy.clipboard', e, 'clipboard API threw — hidden textarea used'); }
    return Promise.resolve(fallbackCopy(text));
  }
  function copy(text) {
    text = String(text == null ? '' : text);
    return copyRaw(text).then(function (okCopy) { toastCopied(okCopy, text); return okCopy; });
  }

  /* ── T176 broker chart (owner order 2026-10-13) ─────────────────────────────────────────────────────────
     Config: brokerChart { broker, baseUrl, symbolUrlTemplate } in config/option-system.json, read ONCE per page
     from GET /api/option-system (values.brokerChart, or the brokerChart.* keys) and shared by every button.
     Template placeholders: {TOKEN} = Dhan securityId (digits), {SYMBOL} = the exact contract text; each value
     is encodeURIComponent'ed. A URL that carries a login/session secret is REFUSED (never opened). */
  var BROKER_SETTINGS = '/option-system.html#brokerCard';
  var SECRET_KEY = /(^|[_\-.])(token|access_?token|refresh_?token|id_?token|auth|authorization|oauth|session|sessionid|session_?id|sid_?token|jwt|key|api_?key|apikey|secret|client_?secret|pass|passwd|password|pwd|signature|sig)($|[_\-.])|token|session|passw|secret|jwt|apikey|api_key|auth/i;
  var TOKEN_KEY = /^(token|security_?id|securityid|sid|instrument_?token|scrip_?id)$/i;   // the only keys that may carry {TOKEN} (a numeric securityId)
  var BROKER_KEYS = ['broker', 'baseUrl', 'symbolUrlTemplate', 'openMode', 'tabName'];
  function brokerFromApi(j) {
    var out = { present: false, broker: '', baseUrl: '', symbolUrlTemplate: '', openMode: '', tabName: '' };
    if (!j || typeof j !== 'object') return out;
    var v = j.values && j.values.brokerChart && typeof j.values.brokerChart === 'object' ? j.values.brokerChart : (j.brokerChart && typeof j.brokerChart === 'object' ? j.brokerChart : null);
    if (v) out.present = true;
    var ks = Array.isArray(j.keys) ? j.keys : [];
    for (var i = 0; i < ks.length; i++) {
      var m = ks[i] && /^brokerChart\.(broker|name|baseUrl|symbolUrlTemplate|openMode|tabName)$/.exec(String(ks[i].key || ''));
      if (m) { out.present = true; v = v || {}; if (v[m[1]] == null) v[m[1]] = ks[i].value; }
    }
    if (v) BROKER_KEYS.forEach(function (k) { out[k] = v[k] == null ? '' : String(v[k]).trim(); });
    if (v && !out.broker && v.name != null) out.broker = String(v.name).trim();   // T210: S1 may call the field brokerChart.name
    return out;
  }
  /* T210 (owner 2026-10-13: Angel One, his userscript 3/3 OK): BUILT-IN default used ONLY while the config carries no
     baseUrl and no symbolUrlTemplate (brokerChart absent, or its URLs still ''). A config URL ALWAYS wins; a
     symbolUrlTemplate still wins over the base URL.
     T216 follow-up (S1 MAILBOX 2026-10-14 00:0x): the config now says HOW to open — openMode 'hash-ef5x' = baseUrl +
     "#ef5x=" + encodeURIComponent(<exact contract name>) (the userscript reads that fragment), 'new-tab' = the base
     URL in a new tab; tabName = the window.open target (one reused tab). An unknown openMode → copy + the base URL
     opened plainly (new tab, noopener). A config with no openMode keeps the T180 host rule (angelone.in → #ef5x=). */
  var BROKER_DEFAULT = { broker: 'Angel One', baseUrl: 'https://www.angelone.in/trade/tradeone/chart', symbolUrlTemplate: '', openMode: 'hash-ef5x', tabName: 'angelone-chart' };
  var OPEN_MODES = { 'hash-ef5x': 1, 'new-tab': 1 };
  var TAB_NAME = /^[A-Za-z][\w-]{0,39}$/;   // a plain window name: never _self / _top / _parent, nothing else to inject
  function brokerEffective(cfg) {
    cfg = cfg || {};
    var tpl = String(cfg.symbolUrlTemplate || '').trim(), base = String(cfg.baseUrl || '').trim(), nm = String(cfg.broker || cfg.name || '').trim();
    var om = String(cfg.openMode || '').trim(), tn = String(cfg.tabName || '').trim();
    if (tpl || base) return { broker: nm, baseUrl: base, symbolUrlTemplate: tpl, openMode: om, tabName: tn, builtIn: false };
    return { broker: BROKER_DEFAULT.broker, baseUrl: BROKER_DEFAULT.baseUrl, symbolUrlTemplate: '', openMode: BROKER_DEFAULT.openMode, tabName: BROKER_DEFAULT.tabName, builtIn: true };
  }
  /* the window.open target for a link (S1 option-config.js): openMode 'hash-ef5x' → the config tabName (a plain window
     name) = ONE reused tab, tabName '' = a new tab every click; 'new-tab' / an unknown openMode → a new tab with
     noopener (plain); a config with NO openMode (older file) → the T180 host rule (angelone.in → "angelone-chart") */
  function newTab() { return { name: '_blank', features: 'noopener,noreferrer', named: false }; }
  function brokerTabFor(eff, url, plain) {
    if (plain) return newTab();
    if (!eff.openMode) return brokerTab(url);
    if (eff.tabName && TAB_NAME.test(eff.tabName)) return { name: eff.tabName, features: null, named: true };
    return newTab();
  }
  /* isSafeBrokerUrl(url) → { ok, why }. https only; no user:pass@; no query / #fragment key that names a login or
     session secret (token, session, auth, access_token, jwt, key, password, …) and no JWT-looking value. The one
     exception: a key whose value is exactly the placeholder {TOKEN} (it is filled with a numeric securityId). */
  function isSafeBrokerUrl(url, opts) {
    var tokenVal = opts && opts.tokenValue != null ? String(opts.tokenValue) : null;
    var s = String(url == null ? '' : url).trim();
    if (!s) return { ok: false, why: 'empty' };
    if (!/^https:\/\//i.test(s)) return { ok: false, why: 'only https:// links are opened' };
    var rest = s.slice(8), auth = rest.split(/[/?#]/)[0];
    if (auth.indexOf('@') >= 0) return { ok: false, why: 'a user:password@ part is not allowed in the link' };
    if (!/^[a-z0-9.-]+(:\d{1,5})?$/i.test(auth.replace(/\{(TOKEN|SYMBOL)\}/g, 'x'))) return { ok: false, why: 'the host part is not a plain host name' };
    var q = rest.indexOf('?') >= 0 ? rest.slice(rest.indexOf('?') + 1) : '', hash = '';
    if (q.indexOf('#') >= 0) { hash = q.slice(q.indexOf('#') + 1); q = q.slice(0, q.indexOf('#')); }
    else if (rest.indexOf('#') >= 0) hash = rest.slice(rest.indexOf('#') + 1);
    var pairs = (q ? q.split('&') : []).concat(hash && hash.indexOf('=') >= 0 ? hash.split('&') : []);
    for (var i = 0; i < pairs.length; i++) {
      if (!pairs[i]) continue;
      var eqi = pairs[i].indexOf('='), k = eqi < 0 ? pairs[i] : pairs[i].slice(0, eqi), val = eqi < 0 ? '' : pairs[i].slice(eqi + 1), dk = k, dv = val;
      try { dk = decodeURIComponent(k.replace(/\+/g, ' ')); dv = decodeURIComponent(val.replace(/\+/g, ' ')); } catch (e) { catchT('broker.url.decode', e, 'bad %-escape in the broker link — refused'); return { ok: false, why: 'the link has a broken %-escape' }; }
      if (/^eyJ[\w-]{6,}\.[\w-]{6,}/.test(dv)) return { ok: false, why: 'the link carries a JWT-looking value (' + dk + '=…) — never put login tokens in a link' };
      if (SECRET_KEY.test(dk) && !(TOKEN_KEY.test(dk) && (dv === '{TOKEN}' || (tokenVal && /^\d{1,12}$/.test(dv) && dv === tokenVal)))) return { ok: false, why: 'the link carries "' + dk + '=" — a login/session key; never put login or session tokens in config or links' };
    }
    return { ok: true, why: '' };
  }
  /* brokerTarget(cfg, text, sid) → { mode 'deep' | 'ef5x' | 'base' | 'none' | 'refused', url, why, broker, builtIn }
     — pure, no side effect. brokerTargetTab(cfg, t) → the window.open target for it (config tabName / host rule). */
  function brokerTarget(cfg, text, sid) {
    var eff = brokerEffective(cfg), R = function (o) { o.broker = eff.broker; o.builtIn = eff.builtIn; return o; };
    var om = eff.openMode, known = !om || OPEN_MODES[om] === 1;
    var tpl = eff.symbolUrlTemplate, base = eff.baseUrl;
    sid = sid != null && /^\d{1,12}$/.test(String(sid)) ? String(sid) : null;
    var needT = tpl.indexOf('{TOKEN}') >= 0, needS = tpl.indexOf('{SYMBOL}') >= 0;
    if (tpl && (needT || needS) && (!needT || sid) && (!needS || text)) {
      var chk = isSafeBrokerUrl(tpl);
      if (!chk.ok) return R({ mode: 'refused', url: null, why: 'URL template refused: ' + chk.why });
      var url = tpl.replace(/\{TOKEN\}/g, function () { return encodeURIComponent(sid); }).replace(/\{SYMBOL\}/g, function () { return encodeURIComponent(String(text)); });
      var chk2 = isSafeBrokerUrl(url, { tokenValue: sid });
      if (!chk2.ok) return R({ mode: 'refused', url: null, why: 'filled link refused: ' + chk2.why });
      return R({ mode: 'deep', url: url, why: '' });
    }
    if (!base) return R({ mode: 'none', url: null, why: 'no broker chart URL set' });
    var c = isSafeBrokerUrl(base);
    if (!c.ok) return R({ mode: 'refused', url: null, why: 'base URL refused: ' + c.why });
    if (!known) return R({ mode: 'base', url: base, why: 'unknown openMode "' + om + '" in config — base URL opened plainly' });
    if (om === 'new-tab') return R({ mode: 'base', url: base, why: '' });
    /* openMode 'hash-ef5x' (or, with no openMode, an Angel One host — T210): base URL with no #fragment of its own +
       a contract name → "#ef5x=<exact name>" for the userscript */
    if (text && base.indexOf('#') < 0 && (om === 'hash-ef5x' || brokerTab(base).named)) {
      var u2 = base + '#ef5x=' + encodeURIComponent(String(text)), c2 = isSafeBrokerUrl(u2);
      if (!c2.ok) return R({ mode: 'refused', url: null, why: 'filled link refused: ' + c2.why });
      return R({ mode: 'ef5x', url: u2, why: '' });
    }
    return R({ mode: 'base', url: base, why: '' });
  }
  function brokerTargetTab(cfg, t) {
    var eff = brokerEffective(cfg), om = eff.openMode;
    return brokerTabFor(eff, t && t.url, om === 'new-tab' || (!!om && OPEN_MODES[om] !== 1));
  }
  /* Busy pages (the dashboard queues dozens of polls, measured 38 s for this GET mid-session) must not make the
     button wait: (1) the GET starts while contract-name.js loads in <head>, before the page's polls; (2) the last
     good copy is kept in localStorage (per-viewer convenience; URLs only, re-checked by isSafeBrokerUrl at use);
     (3) the GET gives up after 4 s → copy only + "settings not loaded" toast, retried on the next click. */
  var BROKER_LS = 'ag.brokerChart.v1';
  function brokerLsRead() {
    try {
      var s = window.localStorage ? window.localStorage.getItem(BROKER_LS) : null, o = s ? JSON.parse(s) : null;
      return o && typeof o === 'object' ? { present: !!o.present, broker: String(o.broker || ''), baseUrl: String(o.baseUrl || ''), symbolUrlTemplate: String(o.symbolUrlTemplate || ''), openMode: String(o.openMode || ''), tabName: String(o.tabName || ''), cached: true } : null;
    } catch (e) { catchT('broker.cache.read', e, 'localStorage unavailable — broker config from the server only'); return null; }
  }
  function brokerLsWrite(c) {
    try { if (window.localStorage) window.localStorage.setItem(BROKER_LS, JSON.stringify({ present: c.present, broker: c.broker, baseUrl: c.baseUrl, symbolUrlTemplate: c.symbolUrlTemplate, openMode: c.openMode, tabName: c.tabName })); } catch (e) { catchT('broker.cache.write', e, 'localStorage unavailable — not remembered for the next page'); }
  }
  var brokerCache = null, brokerCfg = brokerLsRead();   // one Promise per page, shared by every button; brokerCfg = its value (or the remembered copy)
  function brokerConfig(force) {
    if (brokerCache && !force) return brokerCache;
    if (typeof fetch !== 'function') return Promise.resolve(brokerCfg || brokerFromApi(null));
    var ctl = typeof AbortController === 'function' ? new AbortController() : null, tm = ctl ? setTimeout(function () { ctl.abort(); }, 4000) : null;
    brokerCache = fetch('/api/option-system', ctl ? { cache: 'no-store', signal: ctl.signal } : { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (j) {
      if (tm) clearTimeout(tm);
      brokerCfg = brokerFromApi(j); brokerLsWrite(brokerCfg); return brokerCfg;
    }, function (e) {
      if (tm) clearTimeout(tm);
      catchT('broker.config', e, 'GET /api/option-system failed or took > 4 s — the Broker button uses the remembered copy or copies only');
      brokerCache = null;
      if (brokerCfg) return brokerCfg;
      var u = brokerFromApi(null); u.unavailable = true; return u;
    });
    return brokerCache;
  }
  function brokerToast(o) {
    if (window.UIKit && window.UIKit.toast) { window.UIKit.toast(o); return; }
    if (!document.body) return;
    var el = document.createElement('div');
    el.setAttribute('role', 'status'); el.className = 'ag-ctr-toast';
    el.style.cssText = 'position:fixed;top:12px;right:12px;z-index:9999;max-width:min(92vw,360px);padding:8px 12px;border-radius:6px;background:var(--panel2,#111a28);color:var(--text,#e6edf6);border:1px solid var(--border2,#22314a);font:13px system-ui,sans-serif;overflow-wrap:anywhere';
    el.textContent = o.title + (o.body ? ' — ' + o.body : '');
    if (o.href) { var a = document.createElement('a'); a.href = o.href; a.textContent = ' ' + (o.openText || 'Open'); a.style.color = 'var(--info-text,#5b9cff)'; el.appendChild(a); }
    document.body.appendChild(el);
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 4000);
  }
  /* T180 (owner via S1 MAILBOX 2026-10-13 14:3x): an Angel One link opens in ONE named tab "angelone-chart" WITHOUT
     noopener — a cross-origin named tab is reused only by a familiar opener (with noopener every click = new tab); the
     userscript (public/userscripts/ef5x-angelone-chart.user.js) then switches the chart in place. Only that host;
     every other broker keeps a new tab with noopener,noreferrer. */
  var ONE_TAB = [['angelone.in', 'angelone-chart']];
  function brokerTab(url) {
    var m = /^https:\/\/([^\/?#:]+)/i.exec(String(url || '')), host = m ? m[1].toLowerCase() : '';
    for (var i = 0; i < ONE_TAB.length; i++) {
      var d = ONE_TAB[i][0];
      if (host === d || host.slice(-(d.length + 1)) === '.' + d) return { name: ONE_TAB[i][1], features: null, named: true };
    }
    return { name: '_blank', features: 'noopener,noreferrer', named: false };
  }
  /* T210 openBrokerUrl(url[, tab]) → { w, tab, opened, blocked } (tab = brokerTargetTab(cfg, t) — the config tabName; else the host rule). Named tab (Angel One): window.open(url, 'angelone-chart') with
     NO features — 'noopener' would stop the browser reusing the named tab — then the new tab's opener is nulled at
     once (no reverse tab-nabbing). Every other host: a new tab with noopener,noreferrer (returns null by design). */
  function openBrokerUrl(url, tabIn) {
    var tab = tabIn && tabIn.name ? tabIn : brokerTab(url), w = null, out = { w: null, tab: tab, opened: false, blocked: false };
    try {
      if (tab.named) {
        w = window.open(url, tab.name);
        if (w) { try { w.opener = null; } catch (e) { catchT('broker.opener', e, 'could not clear opener of the broker tab'); } }
        out.opened = !!w; out.blocked = !w;
      } else { window.open(url, tab.name, tab.features); out.opened = true; }
    } catch (e) { catchT('broker.open', e, 'window.open threw (popup blocker?)'); }
    out.w = w;
    return out;
  }
  /* openBroker(text, sid): copy the exact name AND open the broker chart (brokerTab: a new tab with noopener,noreferrer,
     or the broker's one named tab) */
  function openBroker(text, sid) {
    text = String(text == null ? '' : text);
    var go = function (cfg) {
      var t = brokerTarget(cfg, text, sid), opened = false, blocked = false, tab = brokerTargetTab(cfg, t);
      if (t.url) { var o = openBrokerUrl(t.url, tab); opened = o.opened; blocked = o.blocked; }   // noopener always returns null; a named open returns the tab or null = blocked
      return copyRaw(text).then(function (okCopy) {
        var name = t.broker || 'broker';
        if (t.mode === 'ef5x' && !blocked && opened) { brokerToast({ title: okCopy ? 'Opening in ' + name + ' — name copied as fallback' : 'Opening in ' + name + ' (copy failed)', body: text + ' · tab "' + tab.name + '"' + (t.builtIn ? ' · built-in default (no broker URL in config)' : ''), priority: okCopy ? 'ok' : 'warn', timeout: 4000 }); return { mode: t.mode, url: t.url, copied: okCopy, opened: opened, tab: tab.name }; }
        if (t.mode === 'refused') brokerToast({ title: (okCopy ? 'Copied' : 'Copy failed') + ' — broker link NOT opened', body: t.why, priority: 'warn', href: BROKER_SETTINGS, openText: 'Fix in Settings', timeout: 7000 });
        else if (t.mode === 'none' && cfg && cfg.unavailable) brokerToast({ title: okCopy ? 'Copied — broker settings not loaded yet (busy page); paste in symbol search' : 'Copy failed — select the name by hand', body: text + ' · click ↗ Broker again in a moment', priority: 'warn', href: BROKER_SETTINGS, openText: 'Broker chart settings', timeout: 6000 });
        else if (t.mode === 'none') brokerToast({ title: okCopy ? 'Copied — set the broker chart URL in Settings' : 'Copy failed — select the name by hand', body: text, priority: okCopy ? 'ok' : 'warn', href: BROKER_SETTINGS, openText: 'Open Settings → Broker chart', timeout: 6000 });
        else if (blocked) brokerToast({ title: (okCopy ? 'Copied' : 'Copy failed') + ' — popup blocked: allow popups for this page', body: text + ' · the ' + name + ' chart did not open', priority: 'warn', timeout: 6000 });
        else if (t.mode === 'deep') brokerToast({ title: okCopy ? 'Copied — opened the ' + name + ' chart' : 'Opened the ' + name + ' chart (copy failed)', body: text, priority: okCopy ? 'ok' : 'warn', timeout: 3500 });
        else brokerToast({ title: okCopy ? 'Copied — paste in symbol search' : 'Copy failed — type the name in symbol search', body: text + (opened ? ' · ' + name + ' chart opened in ' + (tab.named ? 'its tab "' + tab.name + '"' : 'a new tab') : '') + (t.why ? ' · ' + t.why : ''), priority: okCopy ? 'ok' : 'warn', timeout: 4500 });
        return { mode: t.mode, url: t.url, copied: okCopy, opened: opened, tab: t.url ? tab.name : null };
      });
    };
    if (brokerCfg) { if (!brokerCache) brokerConfig(); return go(brokerCfg); }   // cached: window.open runs inside the click itself (no popup block); refresh in the background
    return brokerConfig().then(go);
  }
  function brokerArgs(el) {
    var w = el.closest ? el.closest('.ag-ctrw') : null, n = w && w.querySelector ? w.querySelector('.ag-ctr') : null;
    var b = w && w.querySelector ? w.querySelector('.ag-ctr-brk') : null;
    if (!b) return null;        // a name rendered without the Broker button (copy:false / broker:false) keeps its own behaviour
    return { text: b.getAttribute('data-copy') || (n && n.getAttribute('data-contract')), sid: b.getAttribute('data-sid') || (n && n.getAttribute('data-sid')) };
  }
  function closestOf(e, sel) { return e.target && e.target.closest ? e.target.closest(sel) : null; }
  var hold = null, holdFired = 0;
  /* start the one config GET while contract-name.js loads in <head> — ahead of the page's own polls (only from that
     file: a page that gets this block from ui-kit.js renders no contract until asked, and warms up on hover / click) */
  if (typeof document !== 'undefined' && document.currentScript && /contract-name\.js/.test(document.currentScript.src || '') && document.readyState === 'loading' && typeof fetch === 'function') brokerConfig();
  if (typeof document !== 'undefined') {
    /* capture phase: Copy / Broker clicks never reach a row's own click (open chart / open history) */
    document.addEventListener('click', function (e) {
      var b = closestOf(e, '.ag-ctr-copy');
      if (b) { e.preventDefault(); e.stopPropagation(); copy(b.getAttribute('data-copy')); return; }
      var k = closestOf(e, '.ag-ctr-brk');
      if (k) { e.preventDefault(); e.stopPropagation(); openBroker(k.getAttribute('data-copy'), k.getAttribute('data-sid')); return; }
      if (holdFired && Date.now() - holdFired < 800 && closestOf(e, '.ag-ctr')) { e.preventDefault(); e.stopPropagation(); holdFired = 0; }   // the tap that ended a long-press is not a drawer click
    }, true);
    /* warm the config cache before the first click (hover / focus / touch on any contract name) */
    var warm = function (e) { if (!brokerCache && closestOf(e, '.ag-ctrw')) brokerConfig(); };
    document.addEventListener('pointerover', warm, true);
    document.addEventListener('focusin', warm, true);
    /* middle-click on the name → broker chart (left-click keeps the page's own chart drawer) */
    document.addEventListener('mousedown', function (e) { if (e.button === 1 && closestOf(e, '.ag-ctr') && brokerArgs(e.target)) e.preventDefault(); }, true);   // no autoscroll
    document.addEventListener('auxclick', function (e) {
      if (e.button !== 1) return;
      var n = closestOf(e, '.ag-ctr'), a = n ? brokerArgs(n) : null;
      if (!a) return;
      e.preventDefault(); e.stopPropagation();
      openBroker(a.text, a.sid);
    }, true);
    /* long-press (~550 ms) on the name on a phone → broker chart; fired on touchend (a user gesture) */
    document.addEventListener('touchstart', function (e) {
      var n = closestOf(e, '.ag-ctr');
      if (!brokerCache && closestOf(e, '.ag-ctrw')) brokerConfig();
      if (!n || !brokerArgs(n) || !e.touches || e.touches.length !== 1) { hold = null; return; }
      hold = { n: n, t: Date.now(), x: e.touches[0].clientX, y: e.touches[0].clientY, timer: setTimeout(function () { if (hold && hold.n === n && n.classList) n.classList.add('ag-ctr-hold'); }, 550) };
    }, { capture: true, passive: true });
    var endHold = function () { if (!hold) return; clearTimeout(hold.timer); if (hold.n.classList) hold.n.classList.remove('ag-ctr-hold'); hold = null; };
    document.addEventListener('touchmove', function (e) {
      if (hold && e.touches && e.touches[0] && (Math.abs(e.touches[0].clientX - hold.x) > 10 || Math.abs(e.touches[0].clientY - hold.y) > 10)) endHold();
    }, { capture: true, passive: true });
    document.addEventListener('touchcancel', endHold, true);
    document.addEventListener('touchend', function (e) {
      if (!hold) return;
      var h = hold, long = Date.now() - h.t >= 550;
      endHold();
      if (!long) return;
      var a = brokerArgs(h.n);
      if (!a) return;
      if (e.cancelable) e.preventDefault();     // no click → the drawer does not open
      holdFired = Date.now();
      openBroker(a.text, a.sid);
    }, { capture: true, passive: false });
    document.addEventListener('contextmenu', function (e) { if (hold && closestOf(e, '.ag-ctr')) e.preventDefault(); }, true);   // Android long-press menu
  }
  var api = function (input, opts) { return build(input, opts); };
  api.text = function (input) { return build(input, { copy: false }).text; };
  api.html = function (input, opts) { return build(input, opts).html; };
  api.parseExpiry = parseExpiry;
  api.copy = copy;
  api.copyRaw = copyRaw;
  api.css = CSS;
  api.isSafeBrokerUrl = isSafeBrokerUrl;      // T176
  api.brokerTarget = brokerTarget;
  api.brokerFromApi = brokerFromApi;
  api.brokerConfig = brokerConfig;
  api.openBroker = openBroker;
  api.brokerTab = brokerTab;
  api.brokerTargetTab = brokerTargetTab;      // T216 follow-up: config openMode / tabName
  api.openBrokerUrl = openBrokerUrl;          // T210
  api.brokerEffective = brokerEffective;
  api.BROKER_DEFAULT = BROKER_DEFAULT;
  api.BROKER_SETTINGS = BROKER_SETTINGS;
  window.agContract = api;
  /* T173-CONTRACT-END */
})();
