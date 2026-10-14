/* ═══════════════════════════════════════════════════════════════════════════
   subs-card — T231 "WS subscriptions" card on /data-panel.html
   (docs/233-UI-FOLLOWUPS.md "T231 WS subscriptions card"; backend docs/260). Pure functions,
   no DOM, so test/ui-subs.test.js checks them in node.
   <script src="/js/subs-card.js"></script> → window.SubsCard

   Sources (GET, read only — this card never POSTs and never asks /plan):
     GET /api/subscriptions/status →
       { ok, mode{enabled, dryRun, killSwitch}, connections[{id, count, cap, pct, subscribed}],
         lastHour{adds, drops, trims, dryRun}, lastResync{lastOpenAt, lastCheckAt, missing, wanted},
         plan (null until the first plan) { at, day, required, adds, drops, dropCandidates, noPrice[],
           budget{perConnection, budgetPct, perConnBudget, connectionsAllowed, otherIds, available, required,
                  over, needConnections, report}, trims[], missingRequired, oldestMissingMin,
           protection{positions, alerts, running, resultsDay, unknown} },
         queue, stats{plans, planMs, triggerMoves, errors, lastError, alerts, sentBatches} }
     GET /api/subscriptions/report?day= →
       { ok, day, rows:0, why }  (no log)  |  { ok, day, dryRun, totals{adds, drops, trimEvents},
         byHourIST{HH:{adds, drops, trims}}, topDropStocks[[sym, n]] }
   NOT read: GET /api/subscriptions/plan — it computes a fresh plan AND writes the manager's state
   (last plan, drop / missing ages), so a page poll would change what it measures.
   Rules: dry-run → every add / drop / trim is "planned, not sent"; kill switch → red; budget over or
          protection unknown → amber with the backend's own text; null → "—", never 0; strings escaped
          and shown as sent; endpoint error → "subscription status unavailable". The card computes nothing
          but formatting.
   ═══════════════════════════════════════════════════════════════════════════ */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SubsCard = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var UNAVAILABLE = 'subscription status unavailable';

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function p2(n) { return ('0' + n).slice(-2); }
  function toMs(v) { if (isNum(v)) return v; if (v == null || v === '') return null; var t = Date.parse(v); return isFinite(t) ? t : null; }
  function ist(ms) { return new Date(ms + 5.5 * 3600e3); }
  function hm(v) { var ms = toMs(v); if (ms == null) return '—'; var d = ist(ms); return p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes()) + ':' + p2(d.getUTCSeconds()); }
  function istDay(v) { var ms = toMs(v); return ms == null ? null : ist(ms).toISOString().slice(0, 10); }
  function int(v) { return isNum(v) ? Math.round(v).toLocaleString('en-IN') : '—'; }

  /** 'kill' | 'off' | 'dry' | 'live' | null — from mode as sent */
  function modeOf(m) {
    if (!m) return null;
    if (m.killSwitch === true) return 'kill';
    if (m.enabled === false) return 'off';
    if (m.dryRun === true) return 'dry';
    if (m.dryRun === false) return 'live';
    return null;
  }
  var MODE_PILL = {
    kill: '<span class="pill high">KILL SWITCH</span> the manager does nothing at all',
    off: '<span class="pill info">OFF</span> enabled false — no plans',
    dry: '<span class="pill mid">DRY-RUN</span> plans and logs only — nothing is subscribed or dropped',
    live: '<span class="pill ok">LIVE</span> adds and drops are sent to the feed',
  };

  /** "planned" while dry-run, "sent" when live */
  function verb(dry) { return dry === false ? 'sent' : 'planned, not sent'; }

  function connRows(cs, budgetPct) {
    if (!Array.isArray(cs) || !cs.length) return '<span>Connections</span><b>—</b>';
    return cs.map(function (c) {
      var hot = isNum(c.pct) && isNum(budgetPct) && c.pct >= budgetPct;
      return '<span>Connection ' + esc(c.id == null ? '?' : c.id) + ' · wanted / cap</span><b class="sb-conn' + (hot ? ' warn' : '') + '">'
        + esc(int(c.count)) + ' / ' + esc(int(c.cap)) + (isNum(c.pct) ? ' (' + esc(c.pct) + ' %)' : ' (—)') + '</b>'
        + '<span>Subscribed (sent to Dhan)</span><b>' + esc(int(c.subscribed)) + '</b>';
    }).join('');
  }

  /**
   * HTML for the card body.
   * @param s  /api/subscriptions/status body, or null / {ok:false, error}
   * @param r  /api/subscriptions/report body, or null / {ok:false, error}
   * @param o  { marketOpen: bool }
   */
  function html(s, r, o) {
    o = o || {};
    if (!s || s.ok === false) {
      var why = s && s.error ? String(s.error) : 'GET /api/subscriptions/status did not answer';
      return '<div class="sb-un mut" title="' + esc(why) + '">' + esc(UNAVAILABLE) + '</div>';
    }
    var md = modeOf(s.mode), P = s.plan || null, B = (P && P.budget) || null, lh = s.lastHour || {}, st = s.stats || {}, rs = s.lastResync || {};
    var dry = md === 'live' ? false : true;
    var h = '<div class="sb-mode" data-mode="' + esc(md || 'unknown') + '">' + (md ? MODE_PILL[md] : '<span class="pill info">—</span> mode not sent') + '</div>';
    if (!o.marketOpen) {
      h += '<div class="sb-closed"><span class="pill info">MARKET CLOSED</span> the manager plans only 09:15–15:30 on weekdays; '
        + esc(P && P.at ? 'last plan ' + hm(P.at) + ' IST, ' + istDay(P.at) : 'no plan since the bot started') + ' — not live</div>';
    }
    h += '<div class="sb-grid">';
    /* 1. feed size */
    h += '<div class="card sb-c" data-k="feed"><div class="sb-hd"><b>Feed size</b></div><div class="sb-kv">'
      + connRows(s.connections, B && B.budgetPct)
      + '<span>Add queue</span><b>' + esc(int(s.queue)) + '</b>'
      + '</div></div>';
    /* 2. last hour */
    h += '<div class="card sb-c" data-k="hour"><div class="sb-hd"><b>Last hour</b> <i class="mut">(' + esc(verb(lh.dryRun === false ? false : dry)) + ')</i></div><div class="sb-kv">'
      + '<span>Adds</span><b class="sb-ha">' + esc(int(lh.adds)) + '</b>'
      + '<span>Drops</span><b class="sb-hd2">' + esc(int(lh.drops)) + '</b>'
      + '<span>Trims</span><b>' + esc(int(lh.trims)) + '</b>'
      + '</div></div>';
    /* 3. last plan */
    if (!P) {
      h += '<div class="card sb-c" data-k="plan"><div class="sb-hd"><b>Last plan</b></div><div class="sb-why mut">no plan yet — the manager plans every minute 09:15–15:30 on weekdays</div></div>';
    } else if (P.killSwitch) {
      h += '<div class="card sb-c sb-red" data-k="plan"><div class="sb-hd"><b>Last plan</b> <span class="pill high">KILL SWITCH</span></div><div class="sb-why">' + esc(hm(P.at)) + ' IST — nothing planned</div></div>';
    } else {
      var over = !!(B && B.over === true), unk = P.protection && P.protection.unknown;
      h += '<div class="card sb-c' + (over || unk ? ' sb-amber' : '') + '" data-k="plan"><div class="sb-hd"><b>Last plan ' + esc(hm(P.at)) + ' IST</b>'
        + (over ? ' <span class="pill mid">OVER BUDGET</span>' : '') + '</div><div class="sb-kv">'
        + '<span>Required contracts</span><b class="sb-req">' + esc(int(P.required)) + '</b>'
        + '<span>Adds (' + esc(verb(dry)) + ')</span><b class="sb-adds">' + esc(int(P.adds)) + '</b>'
        + '<span>Drops / candidates</span><b>' + esc(int(P.drops)) + ' / ' + esc(int(P.dropCandidates)) + '</b>'
        + '<span>Required, not subscribed</span><b class="sb-miss">' + esc(int(P.missingRequired)) + '</b>'
        + '<span>Oldest missing</span><b>' + esc(isNum(P.oldestMissingMin) ? P.oldestMissingMin + ' min' : '—') + '</b>'
        + '<span>Budget (' + esc(B && isNum(B.budgetPct) ? B.budgetPct + ' % of ' + int(B.perConnection) : '—') + ' × ' + esc(int(B && B.connectionsAllowed)) + ')</span><b>' + esc(int(B && B.perConnBudget)) + '</b>'
        + '<span>Other modules\' ids</span><b>' + esc(int(B && B.otherIds)) + '</b>'
        + '<span>Available for options</span><b class="sb-avail">' + esc(int(B && B.available)) + '</b>'
        + '<span>Connections needed</span><b>' + esc(int(B && B.needConnections)) + '</b>'
        + '</div>';
      if (B && B.report) h += '<div class="sb-why warn">' + esc(B.report) + '</div>';
      if (Array.isArray(P.noPrice) && P.noPrice.length) h += '<div class="sb-why mut">no live price → no band: ' + esc(P.noPrice.join(', ')) + '</div>';
      if (Array.isArray(P.trims) && P.trims.length) h += '<ul class="sb-ol">' + P.trims.map(function (t) {
        return '<li>' + esc(typeof t === 'string' ? t : JSON.stringify(t)) + '</li>';
      }).join('') + '</ul>';
      var pr = P.protection || null;
      h += '<div class="sb-why sb-prot' + (unk ? ' warn' : ' mut') + '">Never dropped: '
        + (pr ? esc(int(pr.positions)) + ' open paper legs · ' + esc(int(pr.alerts)) + ' recent alerts · ' + esc(int(pr.running)) + ' running strikes · ' + esc(int(pr.resultsDay)) + ' results-day stocks' : '—')
        + (unk ? ' — <b>protection unknown: ' + esc(unk) + ' → no drop this tick</b>' : '') + '</div>';
      h += '</div>';
    }
    /* 4. health */
    var bad = (isNum(st.errors) && st.errors > 0) || !!st.lastError;
    h += '<div class="card sb-c' + (bad ? ' sb-red' : '') + '" data-k="health"><div class="sb-hd"><b>Manager</b>' + (bad ? ' <span class="pill high">ERRORS</span>' : '') + '</div><div class="sb-kv">'
      + '<span>Plans since start</span><b>' + esc(int(st.plans)) + '</b>'
      + '<span>Last plan took</span><b>' + esc(isNum(st.planMs) ? st.planMs + ' ms' : '—') + '</b>'
      + '<span>Move triggers</span><b>' + esc(int(st.triggerMoves)) + '</b>'
      + '<span>Batches sent</span><b>' + esc(int(st.sentBatches)) + '</b>'
      + '<span>P5 alerts</span><b>' + esc(int(st.alerts)) + '</b>'
      + '<span>Errors</span><b class="' + (bad ? 'dn' : '') + '">' + esc(int(st.errors)) + '</b>'
      + '<span>Feed reopened / resync check</span><b>' + esc(hm(rs.lastOpenAt)) + ' / ' + esc(hm(rs.lastCheckAt)) + '</b>'
      + '<span>Wanted, not subscribed after resync</span><b>' + esc(int(rs.missing)) + '</b>'
      + '</div>' + (st.lastError ? '<div class="sb-why dn">last error: ' + esc(typeof st.lastError === 'string' ? st.lastError : JSON.stringify(st.lastError)) + '</div>' : '') + '</div>';
    h += '</div>';
    h += reportHtml(r);
    h += '<div class="sb-note mut">docs/260: every F&amp;O stock ATM ±3 and the 5 indices ATM ±10 follow the live price; budget = 5,000 per connection × budget %. This page reads status only — it never asks for a fresh plan. Data only — no orders.</div>';
    return h;
  }

  /** the day's add / drop / trim log, summarised by the backend */
  function reportHtml(r) {
    if (!r || r.ok === false) return '<div class="sb-rep mut" data-k="report">day report unavailable' + (r && r.error ? ' — ' + esc(r.error) : '') + '</div>';
    if (!r.totals) return '<div class="sb-rep mut" data-k="report">Day report ' + esc(r.day || '—') + ': ' + esc(r.why || 'no log for this day') + '</div>';
    var t = r.totals, hrs = r.byHourIST && typeof r.byHourIST === 'object' ? Object.keys(r.byHourIST).sort() : [];
    var h = '<div class="sb-rep" data-k="report"><b>Day report ' + esc(r.day || '—') + '</b> <i class="mut">(' + esc(verb(r.dryRun === false ? false : true)) + ')</i> · adds '
      + esc(int(t.adds)) + ' · drops ' + esc(int(t.drops)) + ' · trim events ' + esc(int(t.trimEvents));
    if (hrs.length) h += '<ul class="sb-ol sb-hours">' + hrs.map(function (k) {
      var b = r.byHourIST[k] || {};
      return '<li><span class="fh-t">' + esc(k) + ':00</span> adds ' + esc(int(b.adds)) + ' · drops ' + esc(int(b.drops)) + ' · trims ' + esc(int(b.trims)) + '</li>';
    }).join('') + '</ul>';
    if (Array.isArray(r.topDropStocks) && r.topDropStocks.length) h += '<div class="sb-why mut">dropped most: ' + r.topDropStocks.map(function (x) {
      return esc(x && x[0]) + ' ' + esc(int(x && x[1]));
    }).join(' · ') + '</div>';
    return h + '</div>';
  }

  return { UNAVAILABLE: UNAVAILABLE, esc: esc, modeOf: modeOf, html: html, reportHtml: reportHtml };
});
