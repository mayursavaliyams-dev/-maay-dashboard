/* ═══════════════════════════════════════════════════════════════════════════
   home-calls — T152 "Dhan calls today" card on /home.html (docs/233-UI-FOLLOWUPS.md "T152 Dhan calls card").
   Pure functions, no DOM, so test/ui-calls.test.js checks them in node.
   <script src="/js/home-calls.js"></script> → window.HomeCalls

   Source: GET /api/api-calls/today (S1 T158, api-calls.js, docs/248), read only →
     { ok, day, exists, limit, reserveForBot, enforceBot, caps{source:n}, total, bySource{bot,s1-tools,phase4,s3},
       byEndpoint, refused{total,bySource,byCode}, toolLimit, remainingForTools, remainingForBot, pctUsed,
       botMode:'COUNT_ONLY'|…, updatedAt }
   The card shows the COUNTER's numbers; the page never adds a share the counter does not send
   (owner's S1 25,000 split is not a field: the bot is counted, not refused — owner A19 open).
   Rules: a source with a cap → used / cap, RED at or over the cap; any refusal → RED with the code;
          total ≥ toolLimit → RED "tools / S3 stopped for today"; bot over limit with enforceBot false → AMBER
          "counted, not stopped"; file missing → "today's counter file not created yet" (never 0);
          404 / network error / ok:false → "call counter unavailable"; a null field → "—".
   Every string from the API is escaped before it reaches innerHTML.
   ═══════════════════════════════════════════════════════════════════════════ */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HomeCalls = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var UNAVAILABLE = 'call counter unavailable';
  var S3_WINDOW = '16:00–08:00 IST';   // owner rule 2026-10-13 (WORKLOCK S3 row); the counter does not send it
  var WARN_PCT = 80;
  /* counter source → who owns it (docs/248 table "Process | How it is counted | Source") */
  var WHO = { bot: 'bot (S1)', 's1-tools': 'S1 tools', phase4: 'Phase 4 (S1)', s3: 'S3 backtest' };
  var ORDER = ['bot', 's1-tools', 'phase4', 's3'];

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function num(v) { return v != null && v !== '' && isFinite(v) ? Number(v) : null; }
  /** 36000 → "36,000" (English digits, western grouping like the counter docs); null → "—" */
  function n0(v) { var n = num(v); return n == null ? '—' : Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function pctText(v) { var n = num(v); return n == null ? '—' : n.toFixed(1) + '%'; }

  /** IST calendar day "YYYY-MM-DD" from a ms clock */
  function istDay(now) { return new Date(now + 5.5 * 3600e3).toISOString().slice(0, 10); }

  /** one row per source: in bySource or caps, fixed order first, then any unknown source as sent */
  function rows(j) {
    var by = (j && j.bySource) || {}, caps = (j && j.caps) || {}, ref = (j && j.refused && j.refused.bySource) || {};
    var keys = ORDER.filter(function (k) { return k in by || k in caps || k in ref; });
    Object.keys(by).concat(Object.keys(caps), Object.keys(ref)).forEach(function (k) { if (keys.indexOf(k) < 0) keys.push(k); });
    return keys.map(function (k) {
      var used = num(by[k]), cap = num(caps[k]), refused = num(ref[k]) || 0;
      var pct = used != null && cap ? (used / cap) * 100 : null;
      var st = 'ok', why = '';
      if (refused > 0) { st = 'bad'; why = refused + ' refused'; }
      if (cap != null && used != null && used >= cap) { st = 'bad'; why = 'cap hit — refused for the rest of the day'; }
      else if (pct != null && pct >= WARN_PCT && st !== 'bad') { st = 'warn'; why = 'near the cap'; }
      var capText = cap != null ? n0(cap) : (k === 'bot' && j && j.enforceBot === false ? 'count only' : 'no own cap');
      return { source: k, who: WHO[k] || k, used: used, cap: cap, capText: capText, pct: pct, refused: refused, state: st, why: why };
    });
  }

  /** overall state from the counter's numbers: { cls, label, text } */
  function state(j, now) {
    if (!j || j.ok === false) return { cls: '', label: 'UNAVAILABLE', text: UNAVAILABLE };
    if (j.exists === false) return { cls: 'warn', label: 'NO FILE', text: "today's counter file not created yet — S3 / tools are refused until it exists" };
    var total = num(j.total), tl = num(j.toolLimit), lim = num(j.limit), rt = num(j.refused && j.refused.total) || 0;
    var rs = rows(j), hit = rs.filter(function (r) { return r.cap != null && r.used != null && r.used >= r.cap; });
    var codes = (j.refused && j.refused.byCode) || {}, codeText = Object.keys(codes).map(function (c) { return c + ' ' + n0(codes[c]); }).join(', ');
    if (tl != null && total != null && total >= tl) return { cls: 'bad', label: 'TOOLS STOPPED', text: 'day total ' + n0(total) + ' ≥ ' + n0(tl) + ' — tools / S3 refused for the rest of the IST day' };
    if (hit.length) return { cls: 'bad', label: 'CAP HIT', text: hit.map(function (r) { return r.who + ': ' + r.why; }).join(' · ') };
    if (rt > 0) return { cls: 'bad', label: 'REFUSED', text: n0(rt) + ' calls refused today' + (codeText ? ' (' + codeText + ')' : '') };
    if (lim != null && total != null && total >= lim) return { cls: 'warn', label: 'OVER LIMIT', text: 'day total ' + n0(total) + ' ≥ limit ' + n0(lim) + ' — the bot is counted, not stopped (' + (j.botMode || 'mode —') + ')' };
    var near = rs.filter(function (r) { return r.state === 'warn'; });
    if (near.length || (num(j.pctUsed) != null && j.pctUsed >= WARN_PCT)) return { cls: 'warn', label: 'NEAR', text: near.length ? near.map(function (r) { return r.who + ' ' + pctText(r.pct) + ' of its cap'; }).join(' · ') : pctText(j.pctUsed) + ' of the day limit used' };
    var stale = j.day && now != null && j.day !== istDay(now);
    if (stale) return { cls: 'warn', label: 'OLD DAY', text: 'counter file is for ' + j.day + ', not today' };
    return { cls: 'ok', label: 'OK', text: 'under every cap' };
  }

  function badge(j, now) { var s = state(j, now); return '<span class="pill ' + s.cls + '" title="' + esc(s.text) + '">' + esc(s.label) + '</span>'; }

  /** escaped HTML for the card body. j = API body (null on 404 / network error), now = ms */
  function html(j, now) {
    if (!j || j.ok === false) {
      var why = j && j.error ? String(j.error) : 'GET /api/api-calls/today did not answer';
      return '<div class="mu" title="' + esc(why) + '">' + esc(UNAVAILABLE) + '</div>';
    }
    var s = state(j, now);
    if (j.exists === false) return '<div class="mu">' + esc(s.text) + '</div>';
    var h = '<div class="kv ac-kv">'
      + '<span class="l">Day total</span><span class="v big">' + esc(n0(j.total)) + '</span>'
      + '<span class="l">Day limit</span><span class="v"><b>' + esc(n0(j.limit)) + '</b> (' + esc(pctText(j.pctUsed)) + ' used)</span>'
      + '<span class="l">Tools / S3 stop at</span><span class="v">' + esc(n0(j.toolLimit)) + ' · left ' + esc(n0(j.remainingForTools)) + '</span>'
      + '</div>';
    var p = num(j.pctUsed);
    if (p != null) h += '<div class="meter ac-m" role="img" aria-label="' + esc(pctText(p)) + ' of the day limit used"><i class="sp-' + (s.cls || 'ok') + '" style="width:' + Math.max(0, Math.min(100, p)).toFixed(1) + '%"></i></div>';
    var rs = rows(j);
    h += '<table class="ac-t"><thead><tr><th scope="col">Source</th><th scope="col" class="num">Used</th><th scope="col" class="num">Cap</th><th scope="col" class="num">Refused</th></tr></thead><tbody>'
      + (rs.length ? rs.map(function (r) {
        return '<tr class="ac-' + r.state + '"><td title="counter source: ' + esc(r.source) + '">' + esc(r.who) + (r.source === 's3' ? '<span class="mu ac-win">Dhan ' + esc(S3_WINDOW) + '</span>' : '') + '</td>'
          + '<td class="num">' + esc(n0(r.used)) + '</td>'
          + '<td class="num"' + (r.why ? ' title="' + esc(r.why) + '"' : '') + '>' + esc(r.capText) + (r.pct != null ? ' · ' + esc(pctText(r.pct)) : '') + '</td>'
          + '<td class="num">' + esc(n0(r.refused)) + '</td></tr>';
      }).join('') : '<tr><td colspan="4" class="mu">no source counted yet</td></tr>')
      + '</tbody></table>';
    h += '<div class="mu ac-s">' + esc(s.text) + (j.enforceBot === false ? ' · bot ' + esc(j.botMode || 'COUNT_ONLY') + ': counted, never refused (owner A19 open)' : '') + '</div>';
    return h;
  }

  function foot(j, hm) {
    if (!j || j.ok === false) return '/api/api-calls/today';
    var u = Date.parse(j.updatedAt);
    return '/api/api-calls/today · ' + (j.day || '—') + (isFinite(u) && hm ? ' · counter updated ' + hm(u) + ' IST' : '') + ' · 0 Dhan calls from this page';
  }

  return { UNAVAILABLE: UNAVAILABLE, S3_WINDOW: S3_WINDOW, WHO: WHO, esc: esc, n0: n0, pctText: pctText, istDay: istDay, rows: rows, state: state, badge: badge, html: html, foot: foot };
});
