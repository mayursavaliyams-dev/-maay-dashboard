/* ═══════════════════════════════════════════════════════════════════════════
   home-spend — T60 "API spend" card on /home.html (docs/233-UI-FOLLOWUPS.md "T60 API spend card").
   Pure functions, no DOM, so test/ui-spend.test.js checks them in node.
   <script src="/js/home-spend.js"></script> → window.HomeSpend

   Source: GET /api/api-spend (S1 T15, api-spend.js, docs/241), read only →
     { ok, month, today, budgetInr, todayInr, todayCalls, monthInr, monthCalls, pct, forecastInr, forecastPct,
       elapsedDays, daysInMonth, level:'ok'|'70'|'90'|'100', byModel, evidence, notes[] newest first }
   Owner rule (TEAM-PROTOCOL §5): budget ₹4,500 / month; ≥70 % → P4 note; ≥90 % → only P0/P1 may use paid AI;
   ≥100 % → no paid calls until next month. The STATE shown is the backend's `level` — the UI never decides it.
   Rules: amounts "₹1,234.56" in English digits; a null field → "—" (never ₹0);
          404 / network error / ok:false → "spend data unavailable" (never ₹0);
          forecast = backend `forecastInr`; only if that is missing, a linear one
          (month-to-date ÷ elapsed days × days in month) labelled "linear estimate".
   Every string from the API is escaped before it reaches innerHTML.
   ═══════════════════════════════════════════════════════════════════════════ */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HomeSpend = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var UNAVAILABLE = 'spend data unavailable';
  var BUDGET = 4500;   // reference denominator only; the owner is on a flat ₹499/mo AI plan (no per-use cap since 2026-11-03). The backend's budgetInr wins when present.
  var FIXED_PLAN_NOTE = 'Fixed ₹499/mo AI plan — the ₹ shown is a reference (list-price estimate), not a bill or a cap. No per-use blocking.';

  /* the backend level → pill class + wording (TEAM-PROTOCOL §5 / docs/241 guard table).
     Only rendered when the backend sent capEnabled:true (a metered instance); on the default
     fixed-plan instance the card shows a neutral "no cap" state instead. */
  var LEVELS = {
    ok:  { cls: 'ok',   label: 'UNDER 70%', text: 'under 70% of the budget — all paid calls allowed' },
    '70': { cls: 'warn', label: '70% AMBER', text: '≥ 70% of the budget — calls allowed, P4 note written' },
    '90': { cls: 'bad',  label: '90% RED',   text: '≥ 90% of the budget — only P0/P1 may use paid AI' },
    '100': { cls: 'bad', label: 'BLOCKED',   text: '≥ 100% of the budget — paid calls blocked until next month' }
  };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function num(v) { return v != null && v !== '' && isFinite(v) ? Number(v) : null; }

  /** Indian grouping, English digits, 2 decimals: 123456.7 → "₹1,23,456.70"; null → "—" */
  function rs(v) {
    var n = num(v); if (n == null) return '—';
    var neg = n < 0, s = Math.abs(n).toFixed(2), i = s.slice(0, -3), d = s.slice(-3);
    if (i.length > 3) { var last = i.slice(-3), rest = i.slice(0, -3); i = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + last; }
    return (neg ? '−₹' : '₹') + i + d;
  }
  function pctText(v) { var n = num(v); return n == null ? '—' : n.toFixed(1) + '%'; }

  /** % of budget: the backend's pct; only if missing, month ÷ budget */
  function pctOf(j) {
    var p = num(j && j.pct); if (p != null) return p;
    var m = num(j && j.monthInr), b = num(j && j.budgetInr) || BUDGET;
    return m == null ? null : (m / b) * 100;
  }

  /** IST calendar day of month and days in that month, from a ms clock */
  function istDays(now) {
    var d = new Date(now + 5.5 * 3600e3), y = d.getUTCFullYear(), m = d.getUTCMonth();
    return { elapsed: d.getUTCDate(), dim: new Date(Date.UTC(y, m + 1, 0)).getUTCDate() };
  }

  /** forecast: { inr, label } — backend first, else linear estimate, else null */
  function forecast(j, now) {
    var f = num(j && j.forecastInr);
    if (f != null) return { inr: f, label: 'backend forecast', linear: false };
    var m = num(j && j.monthInr); if (m == null) return { inr: null, label: 'linear estimate', linear: true };
    var k = istDays(now == null ? Date.now() : now);
    var el = num(j.elapsedDays) || k.elapsed, dim = num(j.daysInMonth) || k.dim;
    return { inr: el > 0 ? (m / el) * dim : null, label: 'linear estimate', linear: true };
  }

  /** the backend state; unknown / null level → null (shown "—", never guessed from %) */
  function state(j) { var l = j && j.level != null ? String(j.level) : null; return l && LEVELS[l] ? { level: l, cls: LEVELS[l].cls, label: LEVELS[l].label, text: LEVELS[l].text } : null; }

  /** pill HTML for the card header. On the default fixed-plan instance (capEnabled:false) the pill is
      neutral "FIXED ₹499/mo"; only a metered instance (capEnabled:true / absent) shows the 70/90/100 level. */
  function badge(j) {
    if (!j || j.ok === false) return '<span class="pill">UNAVAILABLE</span>';
    if (j.capEnabled === false) return '<span class="pill ok" title="' + esc(FIXED_PLAN_NOTE) + '">FIXED ₹499/mo</span>';
    var s = state(j);
    return s ? '<span class="pill ' + s.cls + '" title="' + esc(s.text) + '">' + esc(s.label) + '</span>' : '<span class="pill" title="backend sent no level">—</span>';
  }

  /** escaped HTML for the card body. j = API body (null on 404 / network error), now = ms */
  function html(j, now) {
    if (!j || j.ok === false) {
      var why = j && j.error ? String(j.error) : 'GET /api/api-spend did not answer';
      return '<div class="mu" title="' + esc(why) + '">' + esc(UNAVAILABLE) + '</div>';
    }
    /* Fixed-plan card (default): show today / month-to-date / call counts as a REFERENCE, with a clear
       "no per-use cap" note — NOT the 70/90/100 blocking meter that a metered instance would show. */
    if (j.capEnabled === false) {
      var calls2 = function (v) { return num(v) == null ? '—' : String(Number(v)); };
      var f2 = forecast(j, now);
      var ref = '<div class="kv sp-kv">'
        + '<span class="l">Today</span><span class="v big">' + esc(rs(j.todayInr)) + '</span>'
        + '<span class="l">Month to date</span><span class="v"><b>' + esc(rs(j.monthInr)) + '</b></span>'
        + '<span class="l">Month-end forecast</span><span class="v">' + esc(rs(f2.inr)) + '</span>'
        + '</div>'
        + '<div class="mu sp-s" title="list-price estimate × USDINR of the call day; the owner pays a flat ₹499/month, so this is reference, not a bill">'
        + '₹ shown is a reference (list-price estimate) · calls today ' + esc(calls2(j.todayCalls)) + ', month ' + esc(calls2(j.monthCalls)) + '</div>'
        + '<div class="mu sp-s">' + esc(FIXED_PLAN_NOTE) + '</div>';
      return ref;
    }
    var b = num(j.budgetInr) || BUDGET, p = pctOf(j), f = forecast(j, now), s = state(j);
    var fp = f.inr == null ? null : (f.inr / b) * 100;
    var calls = function (v) { return num(v) == null ? '—' : String(Number(v)); };
    var h = '<div class="kv sp-kv">'
      + '<span class="l">Today</span><span class="v big">' + esc(rs(j.todayInr)) + '</span>'
      + '<span class="l">Month to date</span><span class="v"><b>' + esc(rs(j.monthInr)) + '</b></span>'
      + '<span class="l">% of ' + esc(rs(b)) + '</span><span class="v"><b>' + esc(pctText(p)) + '</b></span>'
      + '<span class="l">Month-end forecast</span><span class="v">' + esc(rs(f.inr)) + '</span>'
      + '</div>'
      + '<div class="mu sp-s" title="' + esc(f.linear ? 'month-to-date ÷ elapsed IST days × days in month (computed in the page: the backend sent no forecast)' : 'from the backend: month-to-date ÷ elapsed IST days × days in month') + '">forecast: ' + esc(f.label) + (fp == null ? '' : ' (' + esc(pctText(fp)) + ' of budget)') + ' · calls today ' + esc(calls(j.todayCalls)) + ', month ' + esc(calls(j.monthCalls)) + '</div>';
    if (p != null) {
      var w = Math.max(0, Math.min(100, p));
      h += '<div class="meter sp-m" role="img" aria-label="' + esc(pctText(p)) + ' of the monthly budget used"><i class="' + (s ? 'sp-' + s.cls : 'sp-ok') + '" style="width:' + w.toFixed(1) + '%"></i></div>';
    }
    h += '<div class="mu sp-s">' + (s ? esc(s.text) : 'state: — (backend sent no level)') + '</div>';
    return h;
  }

  /** footer text: month, last note, evidence grade */
  function foot(j) {
    if (!j || j.ok === false) return '/api/api-spend';
    var n = Array.isArray(j.notes) && j.notes.length ? j.notes[0] : null;
    return '/api/api-spend · ' + (j.month || '—') + (n && n.text ? ' · last note: ' + n.text : '') + ' · Estimated prices';
  }

  return { UNAVAILABLE: UNAVAILABLE, BUDGET: BUDGET, LEVELS: LEVELS, esc: esc, rs: rs, pctText: pctText, pctOf: pctOf, istDays: istDays, forecast: forecast, state: state, badge: badge, html: html, foot: foot };
});
