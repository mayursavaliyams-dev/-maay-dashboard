/* ═══════════════════════════════════════════════════════════════════════════
   ANTIGRAVITY — shared top bar, mobile tab bar, theme, and trust badges.
   Drop-in, AFTER the rail:   <script src="/js/rail.js"></script>
                              <script src="/js/ui-kit.js"></script>
   Styles live in /css/app.css (uik-* classes); colours come from tokens.css.

   WHAT IT ADDS (docs/230-DESIGN-SYSTEM.md)
     1. A fixed top bar beside the rail: page tabs, IST clock, market status,
        data-health dot, symbol search ("/"), theme toggle.
     2. At ≤ 600 px: a bottom tab bar (HOME · SCANNER · NEWS · ALERTS · MORE)
        and a "More" sheet with the rest.
     3. Keyboard: g h / g s / g m / g n / g a, and "/" for the symbol search.
     4. Light / dark theme for MIGRATED pages only — a page is migrated when it
        carries data-ui="v2" on <html> (or <body>). An unmigrated page stays dark,
        because its own CSS was never checked against a light background.
     5. window.UIKit — badge(kind, text?), statsChip, scoreChip, sideChip.

   HONESTY RULES IT KEEPS
     · Market status comes from the holiday list the bot serves
       (/api/market-calendar ← config/market-holidays.json). If that list did not
       load, or does not cover this year, the status carries a "?" and says why —
       it never guesses that a day is or is not a holiday.
     · The data dot is /api/ops/health's own verdict. Unreachable is red, not
       "probably fine"; not-yet-loaded is grey, not green.
     · Data API plan status is NOT shown: no endpoint in the bot reports the Dhan
       Data API subscription state (alerts-engine.js #23 records the same gap).
       Showing a plan light here would be inventing it.
     · REELS opens /reels.html (built 2026-10-10, docs/231); until then it was rendered disabled.

   STEP 4 / STEP 7 (docs/231-SHARED-CHART-AND-TABLES.md)
     UIKit.openChart(symbol, tf, at, layers, opts)  → the ONE chart drawer (/js/ui-chart.js, loaded on
       first use). The "/" search opens it instead of navigating; a hash #chart=SYM&tf=&at=&layers=
       on any shell page re-opens it. UIKit.closeChart().
     UIKit.table(tableEl, opts)  → the shared table helper (/js/ui-table.js, loaded on first use).

   LAYOUT CONTRACT WITH rail.js / ticker.js / fit.js
     The bar is fixed at the top, left edge = the rail's body padding. It tells
     the ticker its height through window.__agWorkspaceHeaderHeight (the hook the
     ticker already reads), so the ticker sits under it and the body is padded by
     both. fit.js measures the region's real top, so it needs no change. On a
     phone the bottom bar pads the body's bottom, which fit.js already counts.
   ═══════════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  /* agCatch (PERF-DEBT T23): no catch in this file is silent. agCatch(tag, e) counts the failure in
     window.agCatch.counts and console.warns it (first time, then at most once per 10 min per tag: the
     server.js _noteCatch pattern). agCatch(tag, e, why) counts it WITHOUT a console line, only for a
     failure that is expected and harmless; `why` says so in code and is kept with the count. */
  var agCatch = window.agCatch || (function () {
    var f = function (tag, e, why) {
      var r = f.counts[tag] || (f.counts[tag] = { n: 0, last: '', why: why || null, warnedAt: 0 });
      r.n++; r.last = String((e && e.message) || e).slice(0, 200);
      if (!why && (r.n === 1 || Date.now() - r.warnedAt >= 600000) && typeof console !== 'undefined') {
        r.warnedAt = Date.now(); console.warn('[caught] ' + tag + ': ' + r.last + ' (x' + r.n + ')');
      }
    };
    f.counts = {}; window.agCatch = f; return f;
  })();
  /* T173 (owner 2026-10-13): Dhan-style contract names "AMBUJACEM 27 OCT 2026 CE 280.00" — UIKit.formatContract.
     The same block lives in /js/contract-name.js (standalone, for pages whose inline scripts run before this
     kit loads at the end of <body>). Whichever loads first installs window.agContract. Parity: test/ui-contract-name. */
  if (!window.agContract) (function () {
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
  if (window.UIKit) return;                       // never inject twice

  var TOP_H = 44, BOTTOM_H = 58, MOBILE_Q = '(max-width:600px)';
  /* The key the app already uses: pop.html's own toggle writes it, and capture,
     greeks and stock-hl read it (plus ?theme=). One key, so two toggles agree. */
  var THEME_KEY = 'ag-theme';
  var root = document.documentElement;
  var storageOk = true;

  /* ── page tabs. One list; the bottom bar and the More sheet read it too. ──
     MULTIPLIER, REVERSAL and RUMOUR RADAR use each page's OWN ?tab= parameter:
     neither page has hash routing — iv-oi-ema-view.js and news-diagram-logic.js
     both read ?tab= and press that tab's button. */
  var TABS = [
    { id: 'home',   t: 'HOME',         h: '/home.html',                     key: 'h', i: '⌂' },
    { id: 'scan',   t: 'SCANNER',      h: '/iv-oi-ema.html',                key: 's', i: '⚡' },
    { id: 'mult',   t: 'MULTIPLIER',   h: '/iv-oi-ema.html?tab=multiplier', key: 'm', i: '✕' },
    { id: 'news',   t: 'NEWS DIAGRAM', h: '/news-diagram.html',             key: 'n', i: '🕸', short: 'NEWS' },
    { id: 'radar',  t: 'RUMOUR RADAR', h: '/news-diagram.html?tab=radar',             i: '📡' },
    { id: 'rev',    t: 'REVERSAL',     h: '/iv-oi-ema.html?tab=reversal',              i: '↺' },
    { id: 'hl',     t: 'HIGH-LOW',     h: '/stock-hl.html',                            i: '↕' },
    { id: 'reels',  t: 'REELS',        h: '/reels.html',                               i: '▶' },
    { id: 'alerts', t: 'ALERTS',       h: '/alerts.html',                   key: 'a', i: '🔔' },
    { id: 'rep',    t: 'REPORTS',      h: '/help.html',                                i: '📖' },
    { id: 'set',    t: 'SETTINGS',     h: '/option-system.html',                       i: '⚙' }
  ];
  var BOTTOM = ['home', 'scan', 'news', 'alerts'];       // + MORE

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function tabById(id) { for (var i = 0; i < TABS.length; i++) if (TABS[i].id === id) return TABS[i]; return null; }

  /* Which tab is this page? The ?tab= parameter counts, because the scanner page
     is three tabs and the news page two. An exact ?tab= match wins; a page opened
     on some other inner tab (e.g. ?tab=lottery) still lights its page's main tab. */
  function activeTab() {
    var p = location.pathname, tabParam = new URLSearchParams(location.search).get('tab');
    var best = null, score = -1;
    for (var i = 0; i < TABS.length; i++) {
      var t = TABS[i]; if (!t.h) continue;
      var u = new URL(t.h, location.origin);
      if (u.pathname !== p) continue;
      var want = u.searchParams.get('tab'), s;
      if (want) { if (want !== tabParam) continue; s = 2; } else s = 1;
      if (s > score) { best = t; score = s; }
    }
    return best;
  }

  /* ── theme ─────────────────────────────────────────────────────────────── */
  function isV2() {
    return root.getAttribute('data-ui') === 'v2' || !!(document.body && document.body.getAttribute('data-ui') === 'v2');
  }
  function savedTheme() {
    try { var v = localStorage.getItem(THEME_KEY); return v === 'light' || v === 'dark' ? v : null; }
    catch (e) { storageOk = false; return null; }
  }
  function osTheme() {
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  function applyTheme() {
    if (!isV2()) return;                          // unmigrated pages keep their dark look
    root.setAttribute('data-ui', 'v2');           // CSS reads it on <html>
    root.setAttribute('data-theme', savedTheme() || osTheme());
    paintThemeButtons();
  }
  function setTheme(t) {
    if (!isV2()) return;
    if (storageOk) { try { localStorage.setItem(THEME_KEY, t); } catch (e) { storageOk = false; } }
    root.setAttribute('data-theme', t);
    paintThemeButtons();
    /* pages that draw on canvas (charts) can listen and repaint their colours */
    window.dispatchEvent(new CustomEvent('uikit:theme', { detail: { theme: t } }));
  }
  function toggleTheme() { setTheme(root.getAttribute('data-theme') === 'light' ? 'dark' : 'light'); }
  function paintThemeButtons() {
    var btns = document.querySelectorAll('.uik-theme');
    var light = root.getAttribute('data-theme') === 'light';
    for (var i = 0; i < btns.length; i++) {
      var b = btns[i];
      if (!isV2()) {
        b.disabled = true;
        b.setAttribute('aria-disabled', 'true');
        b.title = 'This page has not moved to the new design yet — it stays dark';
        b.textContent = '◐';
        continue;
      }
      b.textContent = light ? '☾' : '☀';
      b.setAttribute('aria-pressed', light ? 'true' : 'false');
      b.title = light ? 'Switch to the dark theme' : 'Switch to the light theme';
      b.setAttribute('aria-label', b.title);
    }
  }

  /* ── trust badges (Step 6). Markup only — callers put it in their HTML. ─── */
  var BADGES = {
    live:         ['LIVE',            'live',  'From the live feed, updating now.'],
    stale:        ['STALE',           'warn',  'Data is older than it should be. Shown as recorded — never refreshed by guessing.'],
    final:        ['FINAL',           'info',  'The session has closed; this value will not change.'],
    unverified:   ['UNVERIFIED',      'warn',  'Not confirmed by a second source.'],
    info_only:    ['INFO_ONLY',       'muted', 'Information only — not a trade signal.'],
    paper:        ['PAPER',           'paper', 'Paper trading only — no real order is placed.'],
    estimated:    ['ESTIMATED',       'warn',  'Computed from an assumed volatility (bsm), not read from the feed.'],
    lottery:      ['LOTTERY',         'warn',  'Very low probability of paying off.'],
    news_against: ['NEWS AGAINST',    'down',  'A news item points the other way.'],
    capital_low:  ['CAPITAL TOO LOW', 'warn',  'One lot costs more than the capital rule allows.'],
    ban:          ['BAN',             'down',  'In the F&O ban period — no new positions.'],
    event:        ['EVENT',           'info',  'A scheduled event (results, expiry, meeting) falls on this day.']
  };
  /** UIKit.badge(kind, text?, title?) → HTML string. Unknown kinds render as a
   *  neutral badge carrying the text, so a typo never hides the warning. */
  function badge(kind, text, title) {
    var k = String(kind || '').toLowerCase().replace(/[\s-]+/g, '_');
    var d = BADGES[k] || [String(kind || '?').toUpperCase(), 'muted', ''];
    return '<span class="uik-badge uik-b-' + d[1] + '" data-badge="' + esc(k) + '" title="' + esc(title || d[2]) + '">'
      + esc(text == null || text === '' ? d[0] : text) + '</span>';
  }
  /** "STALE 4m" from an age in ms; null age → plain STALE. */
  function staleText(ms) {
    if (ms == null || !isFinite(ms)) return 'STALE';
    var m = Math.round(ms / 60000);
    return 'STALE ' + (m < 60 ? m + 'm' : m < 2880 ? Math.round(m / 60) + 'h' : Math.round(m / 1440) + 'd');
  }
  function num(v, d) { return v == null || !isFinite(v) ? '—' : Number(v).toFixed(d); }
  /** statsChip({n, pf, win, lo, hi}) → "n=42, PF 1.31, win 58% (49–66%)".
   *  win/lo/hi are percentages. Grey, and said so, when n < 30. */
  function statsChip(o) {
    o = o || {};
    var n = o.n == null || !isFinite(o.n) ? null : Number(o.n);
    var range = o.lo != null && o.hi != null && isFinite(o.lo) && isFinite(o.hi) ? ' (' + num(o.lo, 0) + '–' + num(o.hi, 0) + '%)' : '';
    var txt = 'n=' + (n == null ? '—' : n) + ', PF ' + num(o.pf, 2) + ', win ' + (o.win == null ? '—' : num(o.win, 0) + '%') + range;
    var few = n == null || n < 30;
    return '<span class="uik-stats' + (few ? ' few' : '') + '" title="' + (few ? 'n &lt; 30 — too few results to trust' : 'measured on ' + n + ' results') + '">' + esc(txt) + '</span>';
  }
  /** scoreChip(8, 10, '+') → "8/10 +", coloured by share of max. */
  function scoreChip(score, max, sign, title) {
    max = max || 10;
    if (score == null || !isFinite(score)) return '<span class="uik-score none" title="no score">—</span>';
    var r = score / max, c = r >= 0.8 ? 'hi' : r >= 0.5 ? 'mid' : 'lo';
    return '<span class="uik-score ' + c + '"' + (title ? ' title="' + esc(title) + '"' : '') + '>' + esc(score + '/' + max + (sign ? ' ' + sign : '')) + '</span>';
  }
  /** sideChip('CALL' | 'PUT' | 'WAIT' | other) — the WORD carries the meaning. */
  function sideChip(side, title) {
    var s = String(side == null ? 'WAIT' : side).toUpperCase();
    var c = s === 'CALL' ? 'call' : s === 'PUT' ? 'put' : 'wait';
    return '<span class="uik-side ' + c + '"' + (title ? ' title="' + esc(title) + '"' : '') + '>' + esc(s) + '</span>';
  }

  /* ── Step 4 + Step 7: the chart drawer and the table helper, loaded on first use ── */
  var V = '20261011', lazy = {};
  function lazyScript(src, test) {
    if (test()) return Promise.resolve();
    if (lazy[src]) return lazy[src];
    lazy[src] = new Promise(function (res, rej) {
      var s = document.createElement('script'); s.src = src + '?v=' + V; s.async = true;
      s.onload = function () { res(); }; s.onerror = function () { delete lazy[src]; rej(new Error('could not load ' + src)); };
      document.head.appendChild(s);
    });
    return lazy[src];
  }
  /** UIKit.openChart(symbol, tf, at, layers, opts) — see /js/ui-chart.js for the arguments. */
  function openChartDrawer(symbol, tf, at, layers, opts) {
    return lazyScript('/js/ui-chart.js', function () { return !!window.UIChart; })
      .then(function () { return window.UIChart.open(symbol, tf, at, layers, opts); })
      .catch(function (e) {                         // the drawer could not load: the full page still works
        if (symbol) location.href = '/chart-any.html?symbol=' + encodeURIComponent(String(symbol).toUpperCase()) + (tf ? '&tf=' + tf : '') + (at ? '&at=' + at : '');
        throw e;
      });
  }
  /** a chart link the boards already carry (/chart-any.html?q=|inst=|symbol=&tf=&at=&type=&strike=&expiry=
   *  &overlays=writing&layers=) → openChart() arguments, or null. Synchronous, so a click handler can use it. */
  function chartLink(u) {
    try {
      var url = new URL(u, location.origin), p = url.searchParams;
      var sym = p.get('symbol') || p.get('inst') || p.get('q') || p.get('sym');
      if (!sym) return null;
      var o = {};
      if (p.get('type') && p.get('strike')) { o.type = p.get('type').toUpperCase(); o.strike = p.get('strike'); o.expiry = p.get('expiry') || null; }
      var layers = p.get('layers') || (/(^|,)writing(,|$)/.test(p.get('overlays') || '') ? 'ema9,ema21,vol,markers,walls,writing' : null);
      var at = p.get('at') ? Number(p.get('at')) : null;
      return { symbol: sym.toUpperCase(), tf: p.get('tf') || '5', at: at && isFinite(at) ? at : null, layers: layers, opts: o };
    } catch (e) { return null; }
  }
  /** open the drawer from such a link; extra = { markers, sideHtml, … } merged into opts */
  function openChartLink(u, extra) {
    var a = chartLink(u); if (!a) return false;
    if (extra) for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) a.opts[k] = extra[k];
    openChartDrawer(a.symbol, a.tf, a.at, a.layers, a.opts).catch(function () { /* fell back to the full page */ });
    return true;
  }
  /** UIKit.table(tableEl, opts) — see /js/ui-table.js. Resolves to the helper instance. */
  function tableHelper(el, opts) {
    return lazyScript('/js/ui-table.js', function () { return !!window.UITable; }).then(function () { return window.UITable.enhance(el, opts); });
  }

  /* ── Steps 3 / 5 / 8 / 9 (docs/232) ───────────────────────────────────────
     fmt      null-safe formatting: null / NaN → "—" (never 0); PoP capped at "≥99%"
     empty    an empty state that says WHY (market closed, short history, backend not mounted…)
     toast    the ONE toast: top-right on a desktop, a top sheet on a phone; P1 = role=alert
     poll     30 s in market hours, 2 min otherwise, paused while the tab is hidden
     batch    coalesce bursts (WS / SSE) into ≤ 4 renders a second
     help     glossary "?" on headers + metrics, first-run tour (/js/ui-help.js, loaded on first use) */
  var fmt = {
    num: function (v, d) { return v == null || v === '' || !isFinite(v) ? '—' : Number(v).toLocaleString('en-IN', { minimumFractionDigits: d == null ? 0 : d, maximumFractionDigits: d == null ? 2 : d }); },
    pct: function (v, d, signed) { if (v == null || v === '' || !isFinite(v)) return '—'; var n = Number(v); return (signed && n > 0 ? '+' : '') + n.toFixed(d == null ? 2 : d).replace('-', '−') + '%'; },
    rs: function (v, d) { if (v == null || v === '' || !isFinite(v)) return '—'; var n = Number(v); return (n < 0 ? '−₹' : '₹') + Math.abs(n).toLocaleString('en-IN', { maximumFractionDigits: d == null ? 0 : d }); },
    /** PoP (risk-neutral, 1−|Δ|): a fraction 0–1 or a percent 0–100 → "≥99%" at the top, never a bare "100%" */
    pop: function (p) { if (p == null || p === '' || !isFinite(p)) return '—'; var x = Number(p); if (x <= 1) x *= 100; return x >= 99 ? '≥99%' : Math.round(x) + '%'; },
    age: function (ms) { if (ms == null || !isFinite(ms) || ms < 0) return '—'; var s = Math.round(ms / 1000); return s < 90 ? s + ' s' : s < 5400 ? Math.round(s / 60) + ' min' : s < 172800 ? Math.round(s / 3600) + ' h' : Math.round(s / 86400) + ' d'; }
  };
  var EMPTY = {
    closed:      ['Market closed', 'NSE trades 09:15–15:30 IST on weekdays. The last session is shown where the page has one.'],
    preopen:     ['Pre-open', 'Rows appear after the first candle closes (09:20 IST on 5-minute candles).'],
    short:       ['IV history short', 'This needs more recorded sessions before a percentile means anything.'],
    not_mounted: ['Backend not mounted', 'The endpoint answered 404 — its module is not mounted in this server (a restart may be pending).'],
    unreachable: ['Server unreachable', 'The bot did not answer. Nothing is shown rather than an old number.'],
    no_rows:     ['Nothing to show', 'No row matches yet.'],
    no_file:     ['No file recorded', 'No job has written this day yet — that is not the same as an empty day.'],
    loading:     ['Loading…', '']
  };
  /** UIKit.empty(kind, detail?) → HTML. A kind that is not listed still renders its own words. */
  function empty(kind, detail) {
    var e = EMPTY[kind] || [String(kind || 'Nothing to show'), ''];
    var t = kind === 'short' && detail != null && isFinite(detail) ? 'IV history short (needs ' + detail + ' days)' : e[0];
    var d = kind === 'short' && detail != null && isFinite(detail) ? e[1] : (detail != null && detail !== '' ? String(detail) : e[1]);
    return '<div class="uik-empty' + (kind === 'loading' ? ' loading' : '') + '" role="status" data-empty="' + esc(kind) + '"><b>' + esc(t) + '</b>' + (d ? '<span>' + esc(d) + '</span>' : '') + '</div>';
  }

  /* toast: o = { title, body, priority 'P1'…'P5' | 'ok' | 'warn' | 'err', href, onOpen(), openText, timeout ms } */
  function toastBox() {
    var b = document.getElementById('uikToasts');
    if (b) return b;
    b = document.createElement('div'); b.id = 'uikToasts'; b.className = 'uik-toasts';
    b.setAttribute('aria-live', 'polite'); b.setAttribute('aria-label', 'Notifications');
    document.body.appendChild(b);
    return b;
  }
  function toast(o) {
    o = o || {};
    if (!document.body) return null;
    var box = toastBox(), pr = String(o.priority || 'P4');
    var el = document.createElement('div');
    el.className = 'uik-toast uik-t-' + esc(pr);
    if (pr === 'P1' || pr === 'err') el.setAttribute('role', 'alert'); else el.setAttribute('role', 'status');
    el.innerHTML = '<div class="uik-toast-hd">' + (/^P[1-5]$/.test(pr) ? '<span class="uik-pri ' + pr + '">' + pr + '</span>' : '') + '<b>' + esc(o.title || '') + '</b>'
      + '<button type="button" class="uik-toast-x" aria-label="Dismiss">✕</button></div>'
      + (o.body ? '<div class="uik-toast-b">' + esc(o.body) + '</div>' : '')
      + (o.href || o.onOpen ? '<a class="uik-toast-a" href="' + esc(o.href || '#') + '">' + esc(o.openText || 'Open chart at the candle') + '</a>' : '');
    var timer = null, ms = o.timeout != null ? o.timeout : (pr === 'P1' ? 30000 : 12000);
    function close() { clearTimeout(timer); el.classList.add('out'); setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 160); }
    function arm() { if (ms > 0) timer = setTimeout(close, ms); }
    el.querySelector('.uik-toast-x').addEventListener('click', close);
    el.addEventListener('mouseenter', function () { clearTimeout(timer); });
    el.addEventListener('mouseleave', arm);
    el.addEventListener('focusin', function () { clearTimeout(timer); });
    var a = el.querySelector('.uik-toast-a');
    if (a && o.onOpen) a.addEventListener('click', function (e) { if (e.ctrlKey || e.metaKey || e.shiftKey || e.button > 0) return; e.preventDefault(); o.onOpen(); close(); });
    box.insertBefore(el, box.firstChild);
    while (box.children.length > 5) box.removeChild(box.lastChild);
    arm();
    return { el: el, close: close };
  }

  /** UIKit.poll(fn, {open: 30000, closed: 120000}) — fn() at once, then on the market-hours cadence;
   *  skipped while hidden, run again the moment the tab is visible. Returns { stop, now }. */
  function poll(fn, o) {
    o = o || {};
    var t = null, stopped = false;
    function every() { var m = marketStatus().c; return /open|pre/.test(m) ? (o.open || 30000) : (o.closed || 120000); }
    function run() { if (stopped) return; clearTimeout(t); if (!document.hidden) { try { fn(); } catch (e) { agCatch('ui-kit.poll', e); /* the next tick tries again */ } } t = setTimeout(run, every()); }
    document.addEventListener('visibilitychange', function () { if (!document.hidden && !stopped) run(); });
    run();
    return { stop: function () { stopped = true; clearTimeout(t); }, now: run, every: every };
  }
  /** UIKit.batch(fn, ms=250) → a function; calls inside one window collapse into one fn() (≤ 4/s at 250 ms) */
  function batch(fn, ms) {
    var t = null, last = 0, gap = ms || 250;
    return function () {
      if (t) return;
      var wait = Math.max(0, gap - (Date.now() - last));
      t = setTimeout(function () { t = null; last = Date.now(); if (document.hidden) { document.addEventListener('visibilitychange', function once() { document.removeEventListener('visibilitychange', once); fn(); }); return; } fn(); }, wait);
    };
  }
  function helpLoad() { return lazyScript('/js/ui-help.js', function () { return !!window.UIHelp; }); }
  var help = {
    headers: function (table, page) { return helpLoad().then(function () { return window.UIHelp.headers(table, page); }).catch(function () { return null; }); },
    mark: function (el) { return helpLoad().then(function () { window.UIHelp.mark(el); }).catch(function () {}); },
    tour: function (steps, key, force) { return helpLoad().then(function () { window.UIHelp.tour(steps, key, force); }).catch(function () {}); },
    load: helpLoad
  };

  window.UIKit = {
    openChart: openChartDrawer, closeChart: function () { if (window.UIChart) window.UIChart.close(); }, table: tableHelper,
    chartLink: chartLink, openChartLink: openChartLink,
    badge: badge, staleText: staleText, statsChip: statsChip, scoreChip: scoreChip, sideChip: sideChip,
    fmt: fmt, empty: empty, toast: toast, poll: poll, batch: batch, help: help,
    formatContract: function (input, opts) { return window.agContract(input, opts); },
    market: function () { return marketStatus(); },
    BADGES: Object.keys(BADGES), TABS: TABS,
    theme: { get: function () { return root.getAttribute('data-theme') || 'dark'; }, set: setTheme, toggle: toggleTheme }
  };

  /* The ticker reads this when it positions itself. Set NOW (synchronously), so
     it is in place before ticker.js — loaded asynchronously by rail.js — runs. */
  window.__agWorkspaceHeaderHeight = TOP_H;
  applyTheme();                                 // before first paint where possible

  /* ── market clock + status ─────────────────────────────────────────────── */
  var CAL = { loaded: false, failed: false, holidays: {}, covered: true };
  function loadCalendar() {
    fetch('/api/market-calendar', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (j) {
      (j.holidays || []).forEach(function (h) { CAL.holidays[h.date] = h.name; });
      CAL.covered = j.yearCovered !== false;
      CAL.loaded = true; tickClock();
    }).catch(function () { CAL.failed = true; tickClock(); });
  }
  function istNow() { return new Date(Date.now() + 5.5 * 3600e3); }
  function marketStatus() {
    var d = istNow(), day = d.getUTCDay(), mins = d.getUTCHours() * 60 + d.getUTCMinutes();
    var iso = d.toISOString().slice(0, 10);
    if (day === 0 || day === 6) return { s: 'CLOSED', c: 'closed', why: 'Weekend' };
    var sure = CAL.loaded && CAL.covered;
    if (CAL.loaded && CAL.holidays[iso]) return { s: 'HOLIDAY', c: 'closed', why: 'NSE holiday: ' + CAL.holidays[iso] };
    var r = mins < 540 ? { s: 'CLOSED', c: 'closed', why: 'Before pre-open (09:00 IST)' }
      : mins < 555 ? { s: 'PRE-OPEN', c: 'pre', why: 'Pre-open session 09:00–09:15 IST' }
      : mins < 930 ? { s: 'OPEN', c: 'open', why: 'Normal market 09:15–15:30 IST' }
      : { s: 'CLOSED', c: 'closed', why: 'After 15:30 IST' };
    if (!sure) {
      r.s += '?'; r.c += ' unsure';
      r.why += CAL.failed || !CAL.loaded ? ' — the holiday list did not load, so a holiday would not show here'
        : ' — the holiday list does not cover this year';
    }
    return r;
  }
  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function tickClock() {
    var d = istNow();
    var el = document.getElementById('uikClock');
    if (el) el.textContent = pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()) + ':' + pad(d.getUTCSeconds()) + ' IST';
    var st = document.getElementById('uikMkt');
    if (st) {
      var m = marketStatus();
      st.textContent = m.s; st.className = 'uik-mkt ' + m.c; st.title = m.why;
      st.setAttribute('aria-label', 'Market status: ' + m.s + '. ' + m.why);
    }
  }

  /* ── data-health dot (/api/ops/health) ─────────────────────────────────── */
  var HEALTH = { at: 0 };
  function pollHealth() {
    if (document.hidden) return;
    fetch('/api/ops/health', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (j) {
      HEALTH = { at: Date.now(), j: j }; paintDot();
    }).catch(function (e) { HEALTH = { at: Date.now(), err: String(e && e.message || e) }; paintDot(); });
  }
  function paintDot() {
    var el = document.getElementById('uikDot');
    if (!el) return;
    var c = 'off', t = 'Data health: not loaded yet';
    if (HEALTH.err) { c = 'bad'; t = 'Data health: /api/ops/health unreachable (' + HEALTH.err + ')'; }
    else if (HEALTH.j) {
      var j = HEALTH.j, bad = (j.checks || []).filter(function (x) { return !x.ok; }).map(function (x) { return x.name; });
      c = j.overall === 'OK' ? 'ok' : 'warn';
      t = 'Data health: ' + (j.overall || '—') + ' — ' + (j.reason || '') + (j.dataFeed ? ' · feed ' + j.dataFeed.level : '')
        + (bad.length ? ' · failing: ' + bad.join(', ') : '');
    }
    if (HEALTH.at && Date.now() - HEALTH.at > 120000) { c = 'off'; t += ' · last checked over 2 min ago'; }
    el.className = 'uik-dot ' + c; el.title = t; el.setAttribute('aria-label', t);
  }

  /* ── symbol search ("/") — F&O stocks + indices from /api/chart/universe ─ */
  var UNIVERSE = null, uniLoading = false, sel = -1;
  function loadUniverse() {
    if (UNIVERSE || uniLoading) return;
    uniLoading = true;
    fetch('/api/chart/universe', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (j) {
      UNIVERSE = (j.indices || []).map(function (s) { return { s: s, k: 'INDEX' }; })
        .concat((j.stocks || []).map(function (s) { return { s: s, k: 'F&O' }; }));
      renderResults();
    }).catch(function () { UNIVERSE = []; uniLoading = false; renderResults('Symbol list unavailable — type a symbol and press Enter'); });
  }
  /* Step 4: the search opens the shared chart drawer on this page instead of navigating away.
     The option links keep their href, so Ctrl/middle-click still opens the full chart page. */
  function openChart(sym) {
    sym = String(sym || '').trim().toUpperCase();
    if (!sym) return;
    var inp = document.getElementById('uikQ');
    if (inp) { inp.value = ''; inp.blur(); }
    root.classList.remove('uik-search-open');
    openChartDrawer(sym, '5', null, null, { source: 'search' }).catch(function () { /* fell back to the full page */ });
  }
  function matches(q) {
    if (!UNIVERSE) return [];
    q = q.trim().toUpperCase();
    if (!q) return UNIVERSE.slice(0, 8);
    var a = [], b = [];
    for (var i = 0; i < UNIVERSE.length; i++) {
      var u = UNIVERSE[i], at = u.s.indexOf(q);
      if (at === 0) a.push(u); else if (at > 0) b.push(u);
    }
    return a.concat(b).slice(0, 12);
  }
  function renderResults(msg) {
    var box = document.getElementById('uikRes'), inp = document.getElementById('uikQ');
    if (!box || !inp) return;
    if (document.activeElement !== inp) { box.hidden = true; inp.setAttribute('aria-expanded', 'false'); return; }
    var list = matches(inp.value);
    var h = '';
    if (msg) h = '<div class="uik-res-msg">' + esc(msg) + '</div>';
    else if (!UNIVERSE) h = '<div class="uik-res-msg">loading symbols…</div>';
    else if (!list.length) h = '<div class="uik-res-msg">No match — Enter opens “' + esc(inp.value.toUpperCase()) + '” anyway</div>';
    for (var i = 0; i < list.length; i++) {
      h += '<a role="option" id="uikOpt' + i + '" class="uik-opt' + (i === sel ? ' on' : '') + '" aria-selected="' + (i === sel) + '" href="/chart-any.html?q='
        + encodeURIComponent(list[i].s) + '"><b>' + esc(list[i].s) + '</b><small>' + list[i].k + '</small></a>';
    }
    box.innerHTML = h; box.hidden = false; inp.setAttribute('aria-expanded', 'true');
    if (sel >= 0) inp.setAttribute('aria-activedescendant', 'uikOpt' + sel); else inp.removeAttribute('aria-activedescendant');
  }
  function wireSearch() {
    var inp = document.getElementById('uikQ');
    if (!inp) return;
    inp.addEventListener('focus', function () { loadUniverse(); sel = -1; renderResults(); });
    inp.addEventListener('input', function () { sel = -1; renderResults(); });
    inp.addEventListener('blur', function () { setTimeout(function () { renderResults(); }, 150); });
    var box = document.getElementById('uikRes');
    if (box) box.addEventListener('click', function (e) {
      var a = e.target.closest('a.uik-opt');
      if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.button > 0) return;
      e.preventDefault();
      var b = a.querySelector('b'); openChart(b ? b.textContent : '');
    });
    inp.addEventListener('keydown', function (e) {
      var list = matches(inp.value);
      if (e.key === 'ArrowDown') { sel = Math.min(list.length - 1, sel + 1); renderResults(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { sel = Math.max(-1, sel - 1); renderResults(); e.preventDefault(); }
      else if (e.key === 'Enter') { openChart(sel >= 0 && list[sel] ? list[sel].s : (list.length === 1 ? list[0].s : inp.value)); e.preventDefault(); }
      else if (e.key === 'Escape') { inp.value = ''; inp.blur(); document.documentElement.classList.remove('uik-search-open'); }
    });
  }

  /* ── markup ────────────────────────────────────────────────────────────── */
  function tabLink(t, on, cls) {
    if (!t.h) return '<span class="' + cls + ' off" aria-disabled="true" title="' + esc(t.t + ' — ' + t.off) + '">' + esc(t.t) + '</span>';
    return '<a class="' + cls + (on ? ' on' : '') + '" href="' + t.h + '"' + (on ? ' aria-current="page"' : '')
      + (t.key ? ' title="' + esc(t.t) + ' (g ' + t.key + ')" aria-keyshortcuts="g ' + t.key + '"' : '') + '>' + esc(t.t) + '</a>';
  }
  function build() {
    var act = activeTab();
    var bar = document.createElement('div');           // a div, not <header>: pages style the header element
    bar.className = 'uik-top';
    bar.id = 'uikTop';
    bar.setAttribute('role', 'banner');
    var tabs = '';
    for (var i = 0; i < TABS.length; i++) tabs += tabLink(TABS[i], act === TABS[i], 'uik-tab');
    bar.innerHTML = ''
      + '<a class="uik-brand" href="/home.html" title="Antigravity Pro — home"><span class="uik-logo" aria-hidden="true">◆</span><span class="uik-name">ANTIGRAVITY</span></a>'
      + '<div class="uik-tabs" role="navigation" aria-label="Main sections">' + tabs + '</div>'
      + '<div class="uik-tmore" id="uikTMore" hidden>'
      +   '<button type="button" class="uik-tab uik-tmore-btn" id="uikTMoreBtn" aria-haspopup="true" aria-expanded="false" aria-controls="uikTMenu">More ▾</button>'
      +   '<div class="uik-tmenu" id="uikTMenu" role="menu" aria-label="More sections" hidden></div>'
      + '</div>'
      + '<div class="uik-right">'
      +   '<div class="uik-search" role="search">'
      +     '<label for="uikQ" class="uik-sr">Search a symbol (F&amp;O stocks and indices)</label>'
      +     '<input id="uikQ" type="search" placeholder="Symbol  /" autocomplete="off" spellcheck="false" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="uikRes" aria-keyshortcuts="/">'
      +     '<div class="uik-res" id="uikRes" role="listbox" aria-label="Symbols" hidden></div>'
      +   '</div>'
      +   '<button type="button" class="uik-iconbtn uik-search-btn" id="uikSearchBtn" aria-label="Search a symbol" title="Search a symbol (/)">⌕</button>'
      +   '<span class="uik-clock" id="uikClock" aria-label="Time in India">--:--:-- IST</span>'
      +   '<span class="uik-mkt" id="uikMkt" role="status">—</span>'
      +   '<span class="uik-dot off" id="uikDot" role="img" aria-label="Data health: not loaded yet" title="Data health: not loaded yet"></span>'
      +   '<button type="button" class="uik-iconbtn uik-theme" id="uikTheme">◐</button>'
      + '</div>';
    document.body.insertBefore(bar, document.body.firstChild);

    /* bottom bar + More sheet — present in the DOM always, shown by CSS at ≤ 600 px */
    var bb = document.createElement('div');
    bb.className = 'uik-bottom'; bb.id = 'uikBottom'; bb.setAttribute('role', 'navigation'); bb.setAttribute('aria-label', 'Main sections (phone)');
    var bh = '';
    for (var b = 0; b < BOTTOM.length; b++) {
      var t = tabById(BOTTOM[b]), on = act === t || (t.id === 'news' && act && act.id === 'radar') || (t.id === 'scan' && act && (act.id === 'mult' || act.id === 'rev'));
      bh += '<a class="uik-bt' + (on ? ' on' : '') + '" href="' + t.h + '"' + (on ? ' aria-current="page"' : '') + '><i aria-hidden="true">' + t.i + '</i><span>' + esc(t.short || t.t) + '</span></a>';
    }
    bh += '<button type="button" class="uik-bt" id="uikMoreBtn" aria-haspopup="dialog" aria-expanded="false" aria-controls="uikMore"><i aria-hidden="true">☰</i><span>MORE</span></button>';
    bb.innerHTML = bh;
    document.body.insertBefore(bb, document.body.firstChild);

    var sheet = document.createElement('div');
    sheet.className = 'uik-sheet'; sheet.id = 'uikMore'; sheet.hidden = true;
    sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-modal', 'true'); sheet.setAttribute('aria-label', 'More sections');
    var sh = '<div class="uik-sheet-in"><div class="uik-sheet-hd"><b>More</b><button type="button" class="uik-iconbtn" id="uikMoreX" aria-label="Close">✕</button></div><div class="uik-sheet-list">';
    for (var m = 0; m < TABS.length; m++) {
      if (BOTTOM.indexOf(TABS[m].id) >= 0) continue;
      sh += tabLink(TABS[m], act === TABS[m], 'uik-sl');
    }
    sh += '</div><div class="uik-sheet-ft"><button type="button" class="uik-iconbtn uik-theme" id="uikTheme2">◐</button><span class="uik-sheet-note">Rail ☰ (top-left) lists every page.</span></div></div>';
    sheet.innerHTML = sh;
    document.body.insertBefore(sheet, document.body.firstChild);

    document.getElementById('uikMoreBtn').addEventListener('click', function () { openMore(true); });
    document.getElementById('uikMoreX').addEventListener('click', function () { openMore(false); });
    sheet.addEventListener('click', function (e) { if (e.target === sheet) openMore(false); });
    var tb = document.querySelectorAll('.uik-theme');
    for (var k = 0; k < tb.length; k++) tb[k].addEventListener('click', toggleTheme);
    document.getElementById('uikSearchBtn').addEventListener('click', focusSearch);
    document.getElementById('uikTMoreBtn').addEventListener('click', function (e) {
      e.stopPropagation(); openTabMenu(document.getElementById('uikTMenu').hidden);
    });
    document.addEventListener('click', function (e) { if (!e.target.closest('#uikTMore')) openTabMenu(false); });
    wireSearch();
    paintThemeButtons();
  }

  /* T196: at 601–1240 px the 11 tabs need ~876 px and get ~468, so ALERTS /
     REPORTS / SETTINGS sat past the edge (swipe or rail only). Tabs that do not
     fit move, last first, into a "More ▾" menu; the page's own tab always stays
     in the bar. ≤ 600 px the tabs are hidden anyway (bottom bar + More sheet). */
  function fitTabs() {
    var box = document.querySelector('#uikTop .uik-tabs'), wrap = document.getElementById('uikTMore'), menu = document.getElementById('uikTMenu');
    if (!box || !wrap || !menu) return;
    var links = box.querySelectorAll('.uik-tab');
    for (var i = 0; i < links.length; i++) links[i].classList.remove('uik-ovf');
    wrap.hidden = true;
    if (window.matchMedia(MOBILE_Q).matches || box.scrollWidth <= box.clientWidth + 1) { openTabMenu(false); menu.innerHTML = ''; return; }
    wrap.hidden = false;                                 // the button takes its room first
    var act = activeTab(), out = [];
    for (var j = links.length - 1; j >= 0 && box.scrollWidth > box.clientWidth + 1; j--) {
      if (act && TABS[j] === act) continue;
      links[j].classList.add('uik-ovf'); out.unshift(TABS[j]);
    }
    var h = '';
    for (var k = 0; k < out.length; k++) h += tabLink(out[k], false, 'uik-tmi').replace('<a ', '<a role="menuitem" ');
    menu.innerHTML = h;
  }
  function openTabMenu(on) {
    var m = document.getElementById('uikTMenu'), b = document.getElementById('uikTMoreBtn');
    if (!m || !b) return;
    m.hidden = !on; b.setAttribute('aria-expanded', on ? 'true' : 'false');
  }

  function openMore(on) {
    var s = document.getElementById('uikMore'), b = document.getElementById('uikMoreBtn');
    if (!s) return;
    s.hidden = !on; b.setAttribute('aria-expanded', on ? 'true' : 'false');
    if (on) { var f = s.querySelector('a,button'); if (f) f.focus(); } else b.focus();
  }
  function focusSearch() {
    root.classList.add('uik-search-open');
    var inp = document.getElementById('uikQ');
    if (inp) inp.focus();
  }

  /* ── placement: beside the rail, above the ticker ─────────────────────── */
  function place() {
    var bar = document.getElementById('uikTop');
    if (!bar) return;
    var left = parseFloat(document.body.style.paddingLeft) || parseFloat(getComputedStyle(document.body).paddingLeft) || 0;
    bar.style.left = left + 'px';
    var mobile = window.matchMedia(MOBILE_Q).matches;
    document.body.style.paddingBottom = mobile ? BOTTOM_H + 'px' : '';
    root.style.setProperty('--uik-top-h', TOP_H + 'px');
    root.style.setProperty('--uik-bottom-h', mobile ? BOTTOM_H + 'px' : '0px');
    /* No ticker on this page (or not yet loaded): pad for the bar alone. When
       the ticker runs it overwrites this with bar + strip. */
    if (!window.__agTicker) document.body.style.paddingTop = TOP_H + 'px';
    fitTabs();
  }
  var placing = false;
  function schedulePlace() {               // after rail.js's own resize handler has run
    if (placing) return; placing = true;
    requestAnimationFrame(function () { placing = false; place(); });
  }

  /* ── keyboard ──────────────────────────────────────────────────────────── */
  var gAt = 0;
  function typing(t) {
    return t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
  }
  function onKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape') { openMore(false); openTabMenu(false); root.classList.remove('uik-search-open'); return; }
    if (typing(e.target)) return;
    if (e.key === '/') { e.preventDefault(); focusSearch(); return; }
    if (e.key === 'g') { gAt = Date.now(); return; }
    if (gAt && Date.now() - gAt < 1500) {
      gAt = 0;
      for (var i = 0; i < TABS.length; i++) if (TABS[i].key === e.key && TABS[i].h) { e.preventDefault(); location.href = TABS[i].h; return; }
    }
  }

  /* fit.js re-measures on window resize and on body SIZE changes. A padding
     change is neither: when the ticker (loaded later, asynchronously) pads the
     body for bar + strip, the body's content box keeps its size, so fit.js kept
     the cap it measured before — and the page scrolled by exactly the bar's
     44 px (measured: iv-oi-ema.html 0 → 111 px, move-watch.html 0 → 85 px).
     Announcing the offset change as a resize lets every listener re-measure. */
  var lastPad = '';
  function watchOffsets() {
    if (!window.MutationObserver) return;
    new MutationObserver(function () {
      var s = document.body.style, now = s.paddingTop + '|' + s.paddingLeft + '|' + s.paddingBottom;
      if (now === lastPad) return;
      lastPad = now;
      requestAnimationFrame(function () { window.dispatchEvent(new Event('resize')); });
    }).observe(document.body, { attributes: true, attributeFilter: ['style'] });
  }

  /* Step 10 (docs/232): accessibility floor every shell page gets.
     · a form field with no accessible name gets one from its own title / placeholder (or, for a select, the
       words of its first option) — the text a sighted user already reads, nothing invented;
     · a page with no <main> gets role="main" on its largest content block, so a screen reader can jump to it.
     Runs at start, at load and once more after the page's own first render. Never overrides a page's own name. */
  function a11yFloor() {
    var f = document.querySelectorAll('input:not([type=hidden]):not([aria-label]):not([aria-labelledby]),select:not([aria-label]):not([aria-labelledby]),textarea:not([aria-label]):not([aria-labelledby])');
    for (var i = 0; i < f.length; i++) {
      var el = f[i];
      if (el.closest('label') || (el.id && document.querySelector('label[for="' + el.id + '"]'))) continue;
      var name = el.getAttribute('title') || el.getAttribute('placeholder') || (el.tagName === 'SELECT' && el.options.length ? 'Choose: ' + String(el.options[0].textContent || '').trim() : '') || (el.type === 'checkbox' && el.nextSibling && el.nextSibling.textContent ? el.nextSibling.textContent.trim() : '');
      if (!name && el.type === 'date') name = 'Day';
      if (!name) {                                  // the words printed next to the field (its row / cell label)
        var host = el.parentElement;
        for (var up = 0; host && up < 3 && !name; up++, host = host.parentElement) {
          var t = '';
          for (var n = host.firstChild; n; n = n.nextSibling) { if (n === el || (n.contains && n.contains(el))) break; t += ' ' + (n.textContent || ''); }
          t = t.replace(/\s+/g, ' ').trim(); if (t) name = t;
        }
      }
      if (name) el.setAttribute('aria-label', name.slice(0, 80));
    }
    if (!document.querySelector('main,[role=main]')) {
      var best = null, area = 0, kids = document.body.children;
      for (var k = 0; k < kids.length; k++) {
        var c = kids[k];
        if (/^(SCRIPT|STYLE|LINK|NOSCRIPT|TEMPLATE)$/.test(c.tagName) || /(^|\s)(uik-|agrail|agtk|uic-)/.test(c.className || '') || c.id === 'uikToasts') continue;
        var r = c.getBoundingClientRect(), a = r.width * r.height;
        if (a > area) { area = a; best = c; }
      }
      if (best && !best.getAttribute('role')) best.setAttribute('role', 'main');
    }
  }

  function init() {
    applyTheme();
    a11yFloor();
    /* owner 28-11 (screenshot): inside a hub tab the hub page already shows this top bar and the ticker, so the
       member page drew a SECOND bar under the hub tabs. In a hub frame (same test as rail.js) no bar is built and
       no space is reserved for it; theme and accessibility still apply. */
    var inHub = false;
    try { inHub = window.self !== window.top && !!window.frameElement && window.frameElement.hasAttribute('data-aghub'); }
    catch (e) { inHub = false; agCatch('uik.inHub', e, 'cross-origin parent: treated as a normal page'); }
    if (inHub) {
      root.classList.add('uik-in-hub');
      root.style.setProperty('--uik-top-h', '0px');
      root.style.setProperty('--uik-bottom-h', '0px');
      window.addEventListener('load', function () { a11yFloor(); setTimeout(a11yFloor, 2500); });
      document.addEventListener('keydown', onKey);
      return;
    }
    window.addEventListener('load', function () { a11yFloor(); setTimeout(a11yFloor, 2500); });
    build();
    place();
    watchOffsets();
    /* The ticker may already be running (cached script): make it re-read the
       header height. Otherwise it reads it on its own first layout. */
    if (window.__agTicker) window.dispatchEvent(new Event('resize'));
    setTimeout(place, 0);                  // rail.js sets its padding in the same tick
    window.addEventListener('resize', schedulePlace);
    /* the clock / market chip change width after load (text, CLOSED → OPEN): re-fit the tabs then too.
       Only .uik-right is watched — fitTabs itself never changes its size, so no loop. */
    if (window.ResizeObserver) { var rgt = document.querySelector('#uikTop .uik-right'); if (rgt) new ResizeObserver(function () { requestAnimationFrame(fitTabs); }).observe(rgt); }
    document.addEventListener('keydown', onKey);
    if (window.matchMedia) {
      var mq = window.matchMedia('(prefers-color-scheme: light)');
      var follow = function () { if (!savedTheme()) applyTheme(); };
      if (mq.addEventListener) mq.addEventListener('change', follow); else if (mq.addListener) mq.addListener(follow);
    }
    /* a page's own toggle (pop.html, greeks.html) flips data-theme itself — keep the button truthful */
    if (window.MutationObserver) new MutationObserver(paintThemeButtons).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    tickClock(); setInterval(tickClock, 1000);
    loadCalendar();
    pollHealth(); setInterval(pollHealth, 30000);
    /* Step 8: a hidden tab pauses every CSS animation (blinking dots, spinners) and polls nothing */
    var hid = function () { root.classList.toggle('uik-hidden', !!document.hidden); };
    hid();
    document.addEventListener('visibilitychange', function () { hid(); if (!document.hidden) pollHealth(); });
    /* Step 4 deep link: #chart=SYM&tf=5&at=…&layers=… re-opens the chart drawer on this page */
    var fromHash = function () {
      if (!/^#chart=/.test(location.hash)) return;
      lazyScript('/js/ui-chart.js', function () { return !!window.UIChart; }).then(function () {
        var a = window.UIChart.fromHash(location.hash);
        var st = window.UIChart.state();
        if (a && !(st.open && st.symbol === String(a.symbol).toUpperCase() && st.tf === a.tf && st.at === a.at)) window.UIChart.open(a.symbol, a.tf, a.at, a.layers, a.opts);
      }).catch(function () { /* the page itself still works */ });
    };
    fromHash();
    window.addEventListener('hashchange', fromHash);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
