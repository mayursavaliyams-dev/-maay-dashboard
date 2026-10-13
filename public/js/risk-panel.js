/* ═══════════════════════════════════════════════════════════════════════════
   risk-panel — T106 Account risk panel (read-only, PAPER) on /option-system.html.
   docs/233-UI-FOLLOWUPS.md "T106 Account risk panel".   <script src="/js/risk-panel.js"></script>

   Backend: risk-module.js (Phase 6). status({scope}) and canEnter(candidate, {scope:'own'}).
   S1 T129 risk-module.mount.js (read only, mounted at an S1 restart) serves:
     GET /api/risk-module/status?scope=account|own        → status() exactly as returned + readOnly:true
     GET /api/risk-module/can-enter?underlying=U&scope=own → canEnter({underlying:U},{scope, record:false})
   A 404 / non-JSON answer → "risk data unavailable" and nothing else is drawn.
   A JSON error (400 / 500 {ok:false, error, anyWouldBlock}) → the server's error + HTTP status, no rows;
   anyWouldBlock true there = fail-closed (T144). A can-enter 500 carries allow:false + reasons → shown as sent.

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
    var dn = rules.max_daily_loss_rs && rules.max_daily_loss_rs.note;   /* T144 live: "unrealised P&L is not on disk → not included" */
    if (dn) reasons.push('daily loss: ' + dn);
    if (s.unreadable && s.unreadable.length) reasons.push('unreadable ledger: ' + s.unreadable.join('; '));
    return { scope: s.scope || '—', partial: reasons.length > 0, reasons: reasons, books: books };
  }

  function underlyingView(r) {
    r = r || {};
    var cur = r.current && typeof r.current === 'object' ? r.current : null;
    var list = cur ? Object.keys(cur).sort().map(function (u) { return { u: u, n: cur[u] }; }) : null;
    return { on: r.limit === true ? 'on' : r.limit === false ? 'off' : '—', list: list, violations: r.violations || [], blockFor: Array.isArray(r.wouldBlockFor) ? r.wouldBlockFor : null, state: r.wouldBlock === true ? 'HIT' : (list ? 'OK' : '—') };
  }

  /* ISO → "2026-10-13 17:33:40 IST" (IST = UTC+5:30, no DST); anything else is shown as sent */
  function ist(iso) {
    var t = typeof iso === 'string' ? Date.parse(iso) : NaN;
    if (!isFinite(t)) return iso == null ? '—' : String(iso);
    return new Date(t + 330 * 60000).toISOString().slice(0, 19).replace('T', ' ') + ' IST';
  }

  /* T144 live: the unit and per-engine streaks as sent, for the row tooltip */
  function ruleTip(r) {
    r = r || {};
    var t = [];
    if (r.unit) t.push(r.unit);
    (r.engineStreaks || []).forEach(function (e) {
      t.push(e.id + ': ' + (isNum(e.consecLosses) ? e.consecLosses : '—') + ' in a row (file updated ' + ist(e.updatedAt) + ')');
    });
    if (r.sources && r.sources.length) t.push('read from ' + r.sources.join(', '));
    return t.join('\n');
  }

  /* checksToday + lastDecision as sent; null / absent → "—", never 0 */
  function checksHtml(s) {
    var c = s.checksToday;
    var txt = c && isNum(c.total) ? int(c.total) + ' (allowed ' + int(c.allowed) + ' · denied ' + int(c.denied) + ')' : '—';
    var by = c && c.byReason ? Object.keys(c.byReason).map(function (k) { return k + ' ×' + c.byReason[k]; }) : [];
    var ld = s.lastDecision;
    var last = ld && typeof ld === 'object' ? ((ld.allow === true ? 'allowed' : ld.allow === false ? 'denied' : '—') + (ld.underlying ? ' ' + ld.underlying : '') + (ld.at ? ' at ' + ist(ld.at) : '')) : '—';
    return '<div class="rk-meta muted" data-k="checks">entry checks today: ' + esc(txt) + (by.length ? ' · ' + esc(by.join(', ')) : '') + ' · last decision ' + esc(last) + '</div>';
  }

  function stateCls(st) { return st === 'HIT' ? 'rk-hit' : st === 'NEAR' ? 'rk-near' : st === 'OK' ? 'rk-ok' : 'rk-na'; }

  function canEnterHtml(ce, u, status) {
    if (!ce) return '<span class="rk-na">—</span> <span class="muted">canEnter not exposed (needs ' + esc(CAN_URL) + ')</span>';
    if (typeof ce.allow !== 'boolean') return '<span class="rk-na">—</span> <span class="muted">canEnter answer has no allow field</span>';
    /* T144 live: can-enter answers for scope own while the rows above are the account scope — say so when they disagree */
    var differ = ce.allow === true && ce.scope === 'own' && status && status.scope !== 'own' && status.anyWouldBlock === true;
    return (ce.allow ? '<b class="rk-ok">no</b>' : '<b class="rk-hit">yes</b>') + ' <span class="muted">for ' + esc(ce.underlying || u || '—') +
      ' · scope ' + esc(ce.scope || '—') + '</span>' + (ce.reasons && ce.reasons.length ? '<div class="rk-why">' + ce.reasons.map(esc).join(' · ') + '</div>' : '') +
      (differ ? '<div class="rk-why" data-k="scope-differ">only the option-system\'s own trades are checked here — the account rules above are at their limit (HIT) for all paper books together</div>' : '');
  }

  /* the whole panel body from one status() answer (+ optional canEnter answer) */
  function panelHtml(s, opt) {
    opt = opt || {};
    if (!s) return unavailableHtml(opt.why);
    if (s.ok === false) return errorHtml(s, opt.httpStatus);
    var rules = s.rules || {};
    var rows = Object.keys(LABELS).map(function (k) {
      var v = ruleView(k, rules[k]);
      var w = v.pct == null ? 0 : Math.round(v.pct * 100);
      return '<div class="rk-row" data-rule="' + esc(k) + '" title="' + esc(ruleTip(rules[k])) + '"><span class="rk-l">' + esc(v.label) + '</span><span class="rk-v num">' + esc(v.text) + '</span>' +
        '<span class="rk-bar"><i class="' + stateCls(v.state) + '" style="width:' + w + '%"></i></span><span class="rk-st ' + stateCls(v.state) + '">' + esc(v.state) + '</span></div>';
    }).join('');
    var uv = underlyingView(rules.one_position_per_underlying);
    var uHtml = '<div class="rk-row rk-u" data-rule="one_position_per_underlying"><span class="rk-l">One per underlying (' + esc(uv.on) + ')</span><span class="rk-v">' +
      (uv.list == null ? '—' : uv.list.length ? uv.list.map(function (x) { return esc(x.u) + ' ×' + esc(x.n); }).join(', ') : 'no open underlying') +
      (uv.blockFor && uv.blockFor.length ? '<div class="rk-why" data-k="block-for">no new entry on ' + uv.blockFor.map(esc).join(', ') + ' (already open)</div>' : '') +
      '</span><span class="rk-st ' + stateCls(uv.state) + '">' + esc(uv.state) + '</span></div>';
    var sv = scopeView(s);
    var bookTip = sv.books.map(function (b) { return b.id + ': ' + (b.present ? 'file present' : 'no file') + ', closed ' + (b.closed == null ? '—' : b.closed) + ', open ' + (b.open == null ? 'not persisted' : b.open); }).join('\n');
    var scopeHtml = '<div class="rk-scope"><span class="rk-badge ' + (sv.partial ? 'rk-near' : 'rk-ok') + '">' + (sv.partial ? 'PARTIAL' : 'COMPLETE') + '</span> scope ' + esc(sv.scope) +
      ' · <span title="' + esc(bookTip) + '">' + sv.books.length + ' book(s): ' + sv.books.map(function (b) { return esc(b.id) + (b.open == null ? '*' : ''); }).join(', ') + '</span>' +
      (sv.reasons.length ? '<div class="rk-why">' + sv.reasons.map(esc).join(' · ') + '</div>' : '') + '</div>';
    var block = '<div class="rk-row rk-ce"><span class="rk-l">Would block new entry</span><span class="rk-v">' + canEnterHtml(opt.canEnter, opt.underlying, s) + '</span></div>';
    var any = '<div class="rk-meta muted">' + (s.readOnly === true ? '<span class="rk-badge rk-na" title="the server route only reads the ledgers: it records nothing and stops nothing">READ ONLY</span> ' : '') +
      'any rule at limit (status.anyWouldBlock): ' + (s.anyWouldBlock === true ? 'yes' : s.anyWouldBlock === false ? 'no' : '—') +
      ' · ' + (s.enforced === false ? 'not enforced — display only' : s.enforced === true ? 'ENFORCED' : 'enforced —') +
      (s.mode ? ' (' + esc(s.mode) + ')' : '') + ' · as of <span title="' + esc(s.asOf || '') + '">' + esc(ist(s.asOf)) + '</span>' +
      (s.cached === true ? ' (server cache)' : '') + ' · ' + esc(s.config || '') + '</div>';
    return rows + uHtml + block + scopeHtml + checksHtml(s) + any;
  }

  /* a JSON error answer (400 bad scope, 500 status failed) — the server's words, never a rule row */
  function errorHtml(b, httpStatus) {
    b = b || {};
    return '<div class="rk-unavail">risk module error' + (httpStatus ? ' (HTTP ' + esc(httpStatus) + ')' : '') + ': ' + esc(b.error || 'unknown') + '</div>' +
      (b.anyWouldBlock === true ? '<div class="rk-why"><b class="rk-hit">fail-closed</b>: the server says anyWouldBlock yes — treat every rule as at its limit; no figure shown</div>' : '') +
      (b.use ? '<div class="rk-why">use ' + esc(b.use) + '</div>' : '');
  }

  function unavailableHtml(why) {
    return '<div class="rk-unavail">risk data unavailable</div><div class="rk-why">' + esc(why || ('GET ' + STATUS_URL + ' is not mounted on this server yet (S1 task T129).')) +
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
        if (ct.indexOf('json') < 0) return { missing: true, status: r.status };
        if (!r.ok) return r.json().then(function (b) { return { httpError: r.status, body: b && typeof b === 'object' ? b : {} }; });
        return r.json();
      });
    }
    function load() {
      var scope = scopeSel ? scopeSel.value : 'account';
      var u = uSel ? uSel.value : 'NIFTY';
      /* status first; canEnter is asked only when status exists (one 404 per poll, not two) */
      (fixture ? getJ(FIXTURE_URL) : getJ(STATUS_URL + '?scope=' + encodeURIComponent(scope))).then(function (s) {
        if (!s || s.missing) { el.innerHTML = unavailableHtml(s && s.status ? 'GET ' + STATUS_URL + ' answered HTTP ' + s.status + ' — not mounted on this server yet (S1 task T129).' : null); return null; }
        if (s.httpError) { el.innerHTML = panelHtml(Object.assign({}, s.body, { ok: false }), { httpStatus: s.httpError }); return null; }
        var ce = fixture ? Promise.resolve(null) : getJ(CAN_URL + '?underlying=' + encodeURIComponent(u) + '&scope=own').then(function (j) {
          if (j && j.httpError) return typeof j.body.allow === 'boolean' ? j.body : null; /* 500 = allow:false + "check failed" reasons */
          return j && !j.missing ? j : null; },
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

  return { NEAR_AT: NEAR_AT, STATUS_URL: STATUS_URL, CAN_URL: CAN_URL, rupee: rupee, ist: ist, ruleTip: ruleTip, checksHtml: checksHtml, ruleView: ruleView, scopeView: scopeView, underlyingView: underlyingView, canEnterHtml: canEnterHtml, panelHtml: panelHtml, errorHtml: errorHtml, unavailableHtml: unavailableHtml, esc: esc, boot: boot };
});
