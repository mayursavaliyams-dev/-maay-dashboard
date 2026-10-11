/* ═══════════════════════════════════════════════════════════════════════════
   rumour-radar — display rules of the RUMOUR RADAR tab on /news-diagram.html
   (T26, docs/236-RUMOUR-RADAR-POLISH.md). Pure functions, no DOM, so
   test/ui-rumour-radar.test.js checks them in node.
   <script src="/js/rumour-radar.js"></script> → window.RumourRadar

   BINDING (docs/221): a rumour is UNVERIFIED until an official exchange filing
   confirms it. Nothing here gives a rumour a CALL / PUT direction, a score or a
   side; null shows as "—"; every text from a post is escaped (never raw innerHTML).

   State names are EXACTLY the backend's (buzz-lane.js STATES):
     BUZZ · CORROBORATING · CONFIRMED · DENIED · EXPIRED
   ═══════════════════════════════════════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RumourRadar = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var STATES = ['BUZZ', 'CORROBORATING', 'CONFIRMED', 'DENIED', 'EXPIRED'];
  var OPEN = { BUZZ: 1, CORROBORATING: 1 };
  /* only an exchange filing is an OFFICIAL confirmation (a newspaper or a press-wire release is not a filing) */
  var OFFICIAL_KINDS = { 'EXCHANGE FILING': 1 };
  var MIN_N = 30;                                   // below this a hit rate is not shown as a number
  var IST = 5.5 * 3600e3;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  /* only http(s) links are ever made clickable */
  function safeUrl(u) { return typeof u === 'string' && /^https?:\/\/[^\s"'<>]+$/i.test(u) ? u : null; }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function dash(v) { return v === null || v === undefined || v === '' || (typeof v === 'number' && !isFinite(v)) ? '—' : String(v); }
  function fmtTime(ms) {
    if (!isNum(ms) || !ms) return '—';
    var d = new Date(ms + IST).toISOString();
    return d.slice(8, 10) + '-' + d.slice(5, 7) + ' ' + d.slice(11, 16);
  }

  /* ── 1. state chips: colour + glyph + the backend's own word (never colour alone) ── */
  var CHIP = {
    BUZZ:          { glyph: '◌', title: 'BUZZ — talk from ≥ 3 independent public sources; not in any filing or tier-1 newspaper. UNVERIFIED.' },
    CORROBORATING: { glyph: '◎', title: 'CORROBORATING — the talk now comes from ≥ 2 independent tiers (social, web, portal). Still UNVERIFIED.' },
    CONFIRMED:     { glyph: '✓', title: 'CONFIRMED — matched by an exchange filing, a company release or a tier-1 newspaper (see the drawer for which).' },
    DENIED:        { glyph: '✗', title: 'DENIED — a News / Rumour Verification clarification was filed for the stock.' },
    EXPIRED:       { glyph: '⊘', title: 'EXPIRED — 48 h passed without a confirmation or a denial.' }
  };
  function stateChip(state) {
    var s = state == null || state === '' ? null : String(state);
    var c = s && CHIP[s];
    if (!c) return { state: s, cls: 'rr-chip rr-UNKNOWN', text: s === null ? '—' : s, glyph: '?', title: s === null ? 'no state from the backend' : 'state "' + s + '" is not one the radar knows' };
    return { state: s, cls: 'rr-chip rr-' + s, text: s, glyph: c.glyph, title: c.title };
  }
  function chipHtml(state) {
    var c = stateChip(state);
    return '<span class="' + c.cls + '" title="' + esc(c.title) + '"><span aria-hidden="true">' + esc(c.glyph) + '</span> ' + esc(c.text) + '</span>';
  }

  /* ── 5. UNVERIFIED: every rumour that is not officially confirmed ── */
  function isOfficial(it) {
    return !!(it && it.state === 'CONFIRMED' && it.confirm && OFFICIAL_KINDS[String(it.confirm.kind || '').toUpperCase()]);
  }
  function unverifiedWhy(it) {
    if (!it) return 'no data';
    if (isOfficial(it)) return '';
    if (OPEN[it.state]) return 'not confirmed by any official filing';
    if (it.state === 'CONFIRMED') return 'confirmed by ' + (it.confirm && it.confirm.kind ? String(it.confirm.kind).toLowerCase() : 'an unnamed source') + ', not by an exchange filing';
    if (it.state === 'DENIED') return 'denied by a clarification — the rumour was never verified';
    if (it.state === 'EXPIRED') return 'expired without any official confirmation';
    return 'not officially confirmed';
  }
  function unverifiedHtml(it) {
    if (isOfficial(it)) return '';
    return '<span class="unv" title="' + esc('UNVERIFIED — ' + unverifiedWhy(it)) + '">UNVERIFIED</span>';
  }
  /* plain-text tag for tooltips (data-tip text goes through the page's safeTipHtml) */
  function tipTag(it) { return isOfficial(it) ? 'officially confirmed (exchange filing)' : 'UNVERIFIED — ' + unverifiedWhy(it); }

  /* ── 4. line styles: confirmed solid · single-source dashed · unconfirmed dotted ── */
  var LINES = {
    solid:  { kind: 'solid',  dash: null,    cap: 'butt',  label: 'officially confirmed (exchange filing)' },
    dashed: { kind: 'dashed', dash: '6 4',   cap: 'butt',  label: 'single source' },
    dotted: { kind: 'dotted', dash: '1.5 3', cap: 'round', label: 'unconfirmed rumour' }
  };
  function lineStyle(it) {
    if (isOfficial(it)) return LINES.solid;
    if (it && isNum(it.independent) && it.independent <= 1) return LINES.dashed;
    return LINES.dotted;
  }
  /* SVG attributes for a <path>/<line> drawn for this rumour */
  function lineAttrs(it) {
    var l = lineStyle(it);
    return 'stroke-dasharray="' + (l.dash || 'none') + '" stroke-linecap="' + l.cap + '" data-line="' + l.kind + '"';
  }
  function swatch(kind, w) {
    var l = LINES[kind] || LINES.dotted; w = w || 26;
    return '<svg class="rr-sw" width="' + w + '" height="8" viewBox="0 0 ' + w + ' 8" aria-hidden="true"><line x1="1" y1="4" x2="' + (w - 1) + '" y2="4" stroke="currentColor" stroke-width="2" stroke-dasharray="' + (l.dash || 'none') + '" stroke-linecap="' + l.cap + '"/></svg>';
  }
  function legendHtml() {
    return '<span class="legend rr-legend" aria-label="Line styles">'
      + ['solid', 'dashed', 'dotted'].map(function (k) { return '<span class="rr-lg-' + k + '">' + swatch(k) + ' ' + esc(LINES[k].label) + '</span>'; }).join('')
      + '</span>';
  }

  /* ── 2. Source Reliability: measured hit rate with n; n < 30 → not measured; missing → "—" ── */
  function relHit(r) {
    var n = r && isNum(r.n) ? r.n : null;
    if (n === null) return { text: '—', measured: false, n: null };
    if (n < MIN_N) return { text: 'n<30 — not measured', measured: false, n: n };
    if (!isNum(r.confirmedPct)) return { text: '—', measured: false, n: n };
    return { text: r.confirmedPct.toFixed(1) + '% (n=' + n + ')', measured: true, n: n };
  }
  function relPct(r, field) {
    var n = r && isNum(r.n) ? r.n : null;
    if (n === null || !isNum(r[field])) return '—';
    if (n < MIN_N) return 'n<30';                 // short form: the Hit rate cell already says 'not measured'
    return r[field].toFixed(1) + '%';
  }
  function relRowHtml(r) {
    r = r || {};
    var h = relHit(r);
    return '<tr><td>' + esc(r.name || r.key || '—') + ' <span class="lbl" style="font-size:.56rem">' + esc(r.platform || '') + '</span></td>'
      + '<td class="n">' + esc(dash(isNum(r.n) ? r.n : null)) + '</td>'
      + '<td class="n' + (h.measured ? '' : ' rr-nm') + '" title="' + esc(h.measured ? 'confirmed ÷ resolved items (CONFIRMED, DENIED, EXPIRED)' : 'needs at least 30 resolved items before a rate means anything') + '">' + esc(h.text) + '</td>'
      + '<td class="n">' + esc(relPct(r, 'deniedPct')) + '</td>'
      + '<td class="n">' + (isNum(r.wilsonLo) && isNum(r.wilsonHi) ? esc(r.wilsonLo + '–' + r.wilsonHi) : '—') + '</td>'
      + '<td class="n">' + (isNum(r.medianLeadMin) ? esc(r.medianLeadMin + ' min') : '—') + '</td>'
      + '<td>' + (r.muted ? '<span class="dn">muted</span> <button class="btn mutebtn" data-unmute="' + esc(r.key) + '">re-enable</button>' : r.manual ? esc(r.manual) : '') + '</td></tr>';
  }

  /* ── 3. the evidence drawer for one rumour (item from GET /api/buzz/item/:id) ── */
  function link(u, text) { var s = safeUrl(u); return s ? '<a href="' + esc(s) + '" target="_blank" rel="noopener noreferrer">' + esc(text) + '</a>' : ''; }
  function drawerTitleHtml(it) { return esc(it && it.symbol || '—') + ' ' + chipHtml(it && it.state) + ' ' + unverifiedHtml(it); }
  function drawerHtml(it) {
    if (!it) return '<div class="empty">No such rumour.</div>';
    var off = isOfficial(it), ls = lineStyle(it), h = '';
    h += off
      ? '<div class="rr-stamp rr-ok">OFFICIALLY CONFIRMED — exchange filing ' + (it.confirm && it.confirm.link ? link(it.confirm.link, 'open the filing ↗') : '') + '</div>'
      : '<div class="rr-stamp rr-unv" role="note"><b>UNVERIFIED</b><span>' + esc(unverifiedWhy(it)) + '</span></div>';
    h += '<div class="lbl">What</div><div class="rr-what">' + esc(dash(it.type)) + ' · expected ' + esc(dash(it.expected)) + ' (tone of the posts, never a side) · strength ' + esc(dash(it.strength)) + '/10 · '
      + esc(dash(it.independent)) + ' independent source' + (it.independent === 1 ? '' : 's') + ' · side WAIT · line ' + swatch(ls.kind, 20) + ' ' + esc(ls.label)
      + (it.qualifiedBy ? '<br><small>' + esc(it.qualifiedBy) + '</small>' : '') + '</div>';
    if (it.confirm) h += '<div class="lbl">Confirmation</div><div class="rr-ev rr-ev-conf"><div class="m">' + esc(fmtTime(it.confirm.at)) + ' · ' + esc(dash(it.confirm.kind)) + (it.confirm.source ? ' · ' + esc(it.confirm.source) : '') + '</div>'
      + (link(it.confirm.link, it.confirm.title || 'open ↗') || esc(dash(it.confirm.title))) + '</div>';
    if (it.deny) h += '<div class="lbl">Denial</div><div class="rr-ev rr-ev-den"><div class="m">' + esc(fmtTime(it.deny.at)) + (it.deny.source ? ' · ' + esc(it.deny.source) : '') + '</div>'
      + (link(it.deny.link, it.deny.title || 'open ↗') || esc(dash(it.deny.title))) + (it.deny.basis ? '<div class="m">' + esc(it.deny.basis) + '</div>' : '') + '</div>';
    if (isNum(it.leadMin)) h += '<div class="rr-what">Lead <b>' + esc(it.leadMin) + ' min</b> between the first post and the confirmation (a record, not an edge)</div>';
    var posts = Array.isArray(it.posts) ? it.posts : (it.links || []).map(function (l) { return { link: l.link, handle: l.by }; });
    h += '<div class="lbl">Evidence (' + posts.length + ')</div>';
    h += !posts.length ? '<div class="empty">No evidence items sent.</div>' : posts.map(function (p) {
      var who = p.handle || p.domain || p.outlet || '—';
      return '<div class="rr-ev' + (p.promo ? ' rr-promo' : '') + '"><div class="m">' + esc(fmtTime(p.at)) + ' · ' + esc(dash(p.platform)) + ' · <b>' + esc(who) + '</b>' + (p.tier ? ' · tier ' + esc(p.tier) : '')
        + (p.promo ? ' · <span class="dn">PROMO (not counted)</span>' : '') + (safeUrl(p.link) ? ' · ' + link(p.link, 'source ↗') : '') + '</div>'
        + '<blockquote class="rr-q">' + esc(dash(p.snippet)) + '</blockquote></div>';
    }).join('');
    var hist = Array.isArray(it.history) ? it.history : [];
    h += '<div class="lbl">State history</div>' + (!hist.length ? '<div class="empty">—</div>' :
      '<table class="rr-hist"><thead><tr><th>Time</th><th>Change</th><th>Why</th></tr></thead><tbody>' + hist.map(function (x) {
        return '<tr><td class="n">' + esc(fmtTime(x.at)) + '</td><td>' + (x.from ? chipHtml(x.from) : '<span class="lbl">new</span>') + ' → ' + chipHtml(x.to) + '</td><td>' + esc(String(x.why == null ? '—' : x.why).slice(0, 240))
          + (x.evidence && safeUrl(x.evidence.link) ? ' ' + link(x.evidence.link, 'link ↗') : '') + '</td></tr>';
      }).join('') + '</tbody></table>');
    h += '<div class="foot">Research only. A rumour never becomes a CALL or PUT here; buzz never changes a score or side.</div>';
    return h;
  }

  /* fixture only: shift every time field so the fixture's "base" lands on now (the copy is new; the input is untouched) */
  var TIME_KEYS = { at: 1, now: 1, firstBuzzAt: 1, createdAt: 1, changedAt: 1, expiresAt: 1, confirmedAt: 1, deniedAt: 1, lastTickAt: 1, lastRunAt: 1, lastOkAt: 1, backoffUntil: 1, nextAt: 1 };
  function rebaseFixture(j, now) {
    var shift = isNum(j && j.base) && isNum(now) ? now - j.base : 0;
    var walk = function (v, k) {
      if (Array.isArray(v)) return v.map(function (x) { return walk(x, null); });
      if (v && typeof v === 'object') { var o = {}; for (var p in v) if (Object.prototype.hasOwnProperty.call(v, p)) o[p] = walk(v[p], p); return o; }
      return k && TIME_KEYS[k] && isNum(v) ? v + shift : v;
    };
    return walk(j, null);
  }

  return { rebaseFixture: rebaseFixture, STATES: STATES, OPEN: OPEN, MIN_N: MIN_N, LINES: LINES, esc: esc, safeUrl: safeUrl, dash: dash, fmtTime: fmtTime,
    stateChip: stateChip, chipHtml: chipHtml, isOfficial: isOfficial, unverifiedWhy: unverifiedWhy, unverifiedHtml: unverifiedHtml, tipTag: tipTag,
    lineStyle: lineStyle, lineAttrs: lineAttrs, swatch: swatch, legendHtml: legendHtml, relHit: relHit, relPct: relPct, relRowHtml: relRowHtml,
    drawerTitleHtml: drawerTitleHtml, drawerHtml: drawerHtml };
});
