/* ═══════════════════════════════════════════════════════════════════════════
   risk-panel — T106 Account risk panel (read-only, PAPER) on /option-system.html.
   docs/233-UI-FOLLOWUPS.md "T106 Account risk panel".   <script src="/js/risk-panel.js"></script>

   Backend: risk-module.js (Phase 6). status({scope}) and canEnter(candidate, {scope:'own'}).
   That module is NOT mounted on the server today, so the page asks for (MAILBOX 2026-10-12, S2 → S1):
     GET /api/risk-module/status?scope=account|own        → status() exactly as returned
     GET /api/risk-module/can-enter?underlying=U&scope=own → canEnter({underlying:U},{scope, record:false})
   A 404 / non-JSON answer → "risk data unavailable" and nothing else is drawn.

   RULES (nothing is computed that the backend already answers):
     · HIT  = the backend's rules[k].wouldBlock === true. Never decided here.
     · NEAR = not HIT and used ≥ 70 % of the backend's limit (daily loss: −current ÷ limit).
     · OK   = below that. current or limit null → "—" (state "—"), never 0.
     · Scope: PARTIAL when a book is not counted — scope 'own' (only the option-system's own trades),
       a book whose open positions are not persisted (rules.max_open_trades.openUnknown), closed trades
       with no ₹ P&L (rules.max_daily_loss_rs.partial), or an unreadable ledger. Never summed silently.
     · "Would block new entry" comes ONLY from the canEnter answer; without it the line says so.
   No POST, no order, no enable control anywhere in this file. Every API string is escaped.
   ═══════════════════════════════════════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RiskPanel = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var NEAR_AT = 0.70;
  var STATUS_URL = '/api/risk-module/status';
  var CAN_URL = '/api/risk-module/can-enter';
  var FIXTURE_URL = '/js/fixtures/risk-module-status.json';
  var UNDERLYINGS = ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX', 'BANKEX'];
  var LABELS = {
    max_daily_loss_rs: 'Daily loss',
    max_open_trades: 'Open trades',
    max_trades_per_day: 'Trades today',
    stop_after_consecutive_losses: 'Losses in a row',
  };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  /* ₹ with English digits, Indian grouping, sign before the digits: ₹-1,200 */
  function rupee(v) {
    if (!isNum(v)) return '—';
    var r = Math.round(v);
    return '₹' + (r < 0 ? '-' : '') + Math.abs(r).toLocaleString('en-IN');
  }
  function int(v) { return isNum(v) ? Math.round(v).toLocaleString('en-IN') : '—'; }

  /* one numeric rule → {label, value, limit, text, pct, state} */
  function ruleView(key, r) {
    r = r || {};
    var cur = isNum(r.current) ? r.current : null;
    var lim = isNum(r.limit) ? r.limit : null;
    var used = null, text;
    if (key === 'max_daily_loss_rs') {
      text = rupee(cur) + ' / ' + (lim == null ? '—' : rupee(-lim));
      if (cur != null && lim != null && lim > 0) used = Math.max(0, -cur) / lim;
    } else {
      text = int(cur) + ' / ' + int(lim);
      if (cur != null && lim != null && lim > 0) used = Math.max(0, cur) / lim;
    }
    var state;
    if (r.wouldBlock === true) state = 'HIT';
    else if (cur == null || lim == null) state = '—';
    else if (used != null && used >= NEAR_AT) state = 'NEAR';
    else state = 'OK';
    return { key: key, label: LABELS[key] || key, text: text, pct: used == null ? null : Math.min(1, used), state: state };
  }

  /* which books are counted; PARTIAL reasons */
  function scopeView(s) {
    s = s || {};
    var rules = s.rules || {};
    var reasons = [];
    var books = (s.perSource || []).map(function (p) {
      return { id: p.id, present: !!p.present, closed: p.closedToday, open: p.openNow, pnl: p.realisedPnlToday, note: p.note || null };
    });
    if (s.scope === 'own') reasons.push('scope own: only the option-system\'s own trades are counted — the other paper books are NOT included');
    var ou = rules.max_open_trades && rules.max_open_trades.openUnknown;
    if (ou && ou.length) reasons.push('open positions not persisted (open count unknown, not 0): ' + ou.join(', '));
    var dp = rules.max_daily_loss_rs && rules.max_daily_loss_rs.partial;
    if (dp) reasons.push('daily loss: ' + dp);
    if (s.unreadable && s.unreadable.length) reasons.push('unreadable ledger: ' + s.unreadable.join('; '));
    return { scope: s.scope || '—', partial: reasons.length > 0, reasons: reasons, books: books };
  }

  function underlyingView(r) {
    r = r || {};
    var cur = r.current && typeof r.current === 'object' ? r.current : null;
    var list = cur ? Object.keys(cur).sort().map(function (u) { return { u: u, n: cur[u] }; }) : null;
    return { on: r.limit === true ? 'on' : r.limit === false ? 'off' : '—', list: list, violations: r.violations || [], state: r.wouldBlock === true ? 'HIT' : (list ? 'OK' : '—') };
  }

  function stateCls(st) { return st === 'HIT' ? 'rk-hit' : st === 'NEAR' ? 'rk-near' : st === 'OK' ? 'rk-ok' : 'rk-na'; }

  function canEnterHtml(ce, u) {
    if (!ce) return '<span class="rk-na">—</span> <span class="muted">canEnter not exposed (needs ' + esc(CAN_URL) + ')</span>';
    if (typeof ce.allow !== 'boolean') return '<span class="rk-na">—</span> <span class="muted">canEnter answer has no allow field</span>';
    return (ce.allow ? '<b class="rk-ok">no</b>' : '<b class="rk-hit">yes</b>') + ' <span class="muted">for ' + esc(ce.underlying || u || '—') +
      ' · scope ' + esc(ce.scope || '—') + '</span>' + (ce.reasons && ce.reasons.length ? '<div class="rk-why">' + ce.reasons.map(esc).join(' · ') + '</div>' : '');
  }

  /* the whole panel body from one status() answer (+ optional canEnter answer) */
  function panelHtml(s, opt) {
    opt = opt || {};
    if (!s) return unavailableHtml(opt.why);
    if (s.ok === false) return '<div class="rk-unavail">risk module error: ' + esc(s.error || 'unknown') + '</div>';
    var rules = s.rules || {};
    var rows = Object.keys(LABELS).map(function (k) {
      var v = ruleView(k, rules[k]);
      var w = v.pct == null ? 0 : Math.round(v.pct * 100);
      return '<div class="rk-row" data-rule="' + esc(k) + '"><span class="rk-l">' + esc(v.label) + '</span><span class="rk-v num">' + esc(v.text) + '</span>' +
        '<span class="rk-bar"><i class="' + stateCls(v.state) + '" style="width:' + w + '%"></i></span><span class="rk-st ' + stateCls(v.state) + '">' + esc(v.state) + '</span></div>';
    }).join('');
    var uv = underlyingView(rules.one_position_per_underlying);
    var uHtml = '<div class="rk-row rk-u" data-rule="one_position_per_underlying"><span class="rk-l">One per underlying (' + esc(uv.on) + ')</span><span class="rk-v">' +
      (uv.list == null ? '—' : uv.list.length ? uv.list.map(function (x) { return esc(x.u) + ' ×' + esc(x.n); }).join(', ') : 'no open underlying') +
      '</span><span class="rk-st ' + stateCls(uv.state) + '">' + esc(uv.state) + '</span></div>';
    var sv = scopeView(s);
    var bookTip = sv.books.map(function (b) { return b.id + ': ' + (b.present ? 'file present' : 'no file') + ', closed ' + (b.closed == null ? '—' : b.closed) + ', open ' + (b.open == null ? 'not persisted' : b.open); }).join('\n');
    var scopeHtml = '<div class="rk-scope"><span class="rk-badge ' + (sv.partial ? 'rk-near' : 'rk-ok') + '">' + (sv.partial ? 'PARTIAL' : 'COMPLETE') + '</span> scope ' + esc(sv.scope) +
      ' · <span title="' + esc(bookTip) + '">' + sv.books.length + ' book(s): ' + sv.books.map(function (b) { return esc(b.id) + (b.open == null ? '*' : ''); }).join(', ') + '</span>' +
      (sv.reasons.length ? '<div class="rk-why">' + sv.reasons.map(esc).join(' · ') + '</div>' : '') + '</div>';
    var block = '<div class="rk-row rk-ce"><span class="rk-l">Would block new entry</span><span class="rk-v">' + canEnterHtml(opt.canEnter, opt.underlying) + '</span></div>';
    var any = '<div class="rk-meta muted">any rule at limit (status.anyWouldBlock): ' + (s.anyWouldBlock === true ? 'yes' : s.anyWouldBlock === false ? 'no' : '—') +
      ' · ' + (s.enforced === false ? 'not enforced — display only' : s.enforced === true ? 'ENFORCED' : 'enforced —') + ' · as of ' + esc(s.asOf || '—') + ' · ' + esc(s.config || '') + '</div>';
    return rows + uHtml + block + scopeHtml + any;
  }

  function unavailableHtml(why) {
    return '<div class="rk-unavail">risk data unavailable</div><div class="rk-why">' + esc(why || ('GET ' + STATUS_URL + ' is not on this server — asked from S1 (MAILBOX 2026-10-12, T106).')) +
      ' Home → "Risk limits used" shows only the SENSEX/NIFTY directional engines (/api/risk), not these five rules.</div>';
  }

  /* ── browser half ── */
  function boot(doc, win) {
    var el = doc.getElementById('riskPanel');
    if (!el) return;
    var catchy = win.agCatch || function (tag, e) { console.warn('[' + tag + ']', e); };
    var fixture = /[?&]riskFixture=1\b/.test(String(win.location && win.location.search || ''));
    var scopeSel = doc.getElementById('rkScope'), uSel = doc.getElementById('rkU'), badge = doc.getElementById('rkFix');
    if (uSel && !uSel.options.length) uSel.innerHTML = UNDERLYINGS.map(function (u) { return '<option>' + esc(u) + '</option>'; }).join('');
    if (badge) badge.hidden = !fixture;
    function getJ(url) {
      return win.fetch(url, { cache: 'no-store' }).then(function (r) {
        var ct = (r.headers && r.headers.get && r.headers.get('content-type')) || '';
        if (!r.ok || ct.indexOf('json') < 0) return { missing: true, status: r.status };
        return r.json();
      });
    }
    function load() {
      var scope = scopeSel ? scopeSel.value : 'account';
      var u = uSel ? uSel.value : 'NIFTY';
      /* status first; canEnter is asked only when status exists (one 404 per poll, not two) */
      (fixture ? getJ(FIXTURE_URL) : getJ(STATUS_URL + '?scope=' + encodeURIComponent(scope))).then(function (s) {
        if (!s || s.missing) { el.innerHTML = unavailableHtml(s && s.status ? 'GET ' + STATUS_URL + ' answered HTTP ' + s.status + ' — not on this server; asked from S1 (MAILBOX 2026-10-12, T106).' : null); return null; }
        var ce = fixture ? Promise.resolve(null) : getJ(CAN_URL + '?underlying=' + encodeURIComponent(u) + '&scope=own').then(function (j) { return j && !j.missing ? j : null; },
          function (e) { catchy('risk-panel can-enter', e, 'canEnter route absent → "not exposed" is shown'); return null; });
        return ce.then(function (c) { el.innerHTML = panelHtml(s, { canEnter: c, underlying: u }); });
      }).catch(function (e) { catchy('risk-panel status', e); el.innerHTML = unavailableHtml('GET ' + STATUS_URL + ' failed: ' + (e && e.message || e)); });
    }
    if (scopeSel) scopeSel.addEventListener('change', load);
    if (uSel) uSel.addEventListener('change', load);
    load();
    win.setInterval(load, 60000);
  }
  if (typeof document !== 'undefined' && typeof window !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { boot(document, window); });
    else boot(document, window);
  }

  return { NEAR_AT: NEAR_AT, STATUS_URL: STATUS_URL, CAN_URL: CAN_URL, rupee: rupee, ruleView: ruleView, scopeView: scopeView, underlyingView: underlyingView, canEnterHtml: canEnterHtml, panelHtml: panelHtml, unavailableHtml: unavailableHtml, esc: esc, boot: boot };
});
