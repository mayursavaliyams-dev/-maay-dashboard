/**
 * rss-feeds-view.js — "RSS Feeds" page (public/rss-feeds.html). INFO_ONLY.
 * Pure builders (no DOM, no fetch) so test/ui-rss-feeds.test.js runs in node.
 * Data (S1, rss-feeds/mount.js): GET /api/rss/feeds, GET /api/rss/items?symbol=&since=, GET /api/rss/status,
 * POST /api/rss/feeds {url}|{opml}, POST /api/rss/feeds/:id/verify, PATCH /api/rss/feeds/:id {enabled}, DELETE (= archive).
 * Nothing is recomputed: status, reasons, counts come from the API. A missing value is "—", never 0.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RssFeedsView = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var DASH = '—';
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function isNum(x) { return typeof x === 'number' && isFinite(x); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  /* epoch ms or ISO string → "DD-MM HH:MM IST" (fixed +05:30, independent of the PC time zone) */
  function ist(v) {
    var ms = isNum(v) ? v : Date.parse(v);
    if (!isFinite(ms)) return DASH;
    var d = new Date(ms + 330 * 60000);
    return pad(d.getUTCDate()) + '-' + pad(d.getUTCMonth() + 1) + ' ' + pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()) + ' IST';
  }
  function ago(v, nowMs) {
    var ms = isNum(v) ? v : Date.parse(v);
    if (!isFinite(ms) || !isNum(nowMs)) return DASH;
    var s = Math.max(0, Math.round((nowMs - ms) / 1000));
    if (s < 90) return s + ' s ago';
    if (s < 5400) return Math.round(s / 60) + ' min ago';
    if (s < 172800) return Math.round(s / 3600) + ' h ago';
    return Math.round(s / 86400) + ' d ago';
  }
  /* http(s) only — a feed item link is never allowed to become a javascript: URL */
  function safeUrl(u) { return /^https?:\/\//i.test(String(u || '')) ? String(u) : null; }
  function statusChip(st) {
    var c = st === 'VERIFIED' ? 'g' : st === 'WARN' ? 'a' : st === 'FAILED' ? 'r' : 'w';
    return '<span class="rs-chip ' + c + '">' + esc(st || DASH) + '</span>';
  }
  function reasonsText(f) {
    var v = f && f.verify, r = v && Array.isArray(v.reasons) ? v.reasons.slice() : [];
    if (f && f.lastError) r.push('last poll: ' + f.lastError);
    return r.length ? r.join(' · ') : DASH;
  }
  function feedRow(f, nowMs, openId) {
    var id = esc(f.id), on = f.enabled === true;
    var m = isNum(f.itemsMatched24h) ? String(f.itemsMatched24h) : DASH;
    var name = esc(f.name || (f.verify && f.verify.title) || DASH);
    var cls = 'rs-row' + (openId === f.id ? ' open' : '');
    return '<tr class="' + cls + '" data-id="' + id + '" tabindex="0">'
      + '<td data-l="Name"><b>' + name + '</b>' + (f.origin === 'news-radar' ? ' <span class="rs-tag">news-radar</span>' : '') + '</td>'
      + '<td data-l="URL" class="u">' + esc(f.url) + '</td>'
      + '<td data-l="Status">' + statusChip(f.status) + '</td>'
      + '<td data-l="Reasons" class="why">' + esc(reasonsText(f)) + '</td>'
      + '<td data-l="Last item">' + esc(f.lastItemAt ? ago(f.lastItemAt, nowMs) : DASH) + '</td>'
      + '<td data-l="F&amp;O 24h" class="n">' + m + '</td>'
      + '<td data-l="Enabled"><label class="chk"><input type="checkbox" data-act="toggle" data-id="' + id + '"' + (on ? ' checked' : '') + '> ' + (on ? 'on' : 'off') + '</label></td>'
      + '<td data-l="Actions"><button class="btn" data-act="verify" data-id="' + id + '">Verify now</button> '
      + '<button class="btn" data-act="archive" data-id="' + id + '">Archive</button></td></tr>';
  }
  function feedsTable(feeds, nowMs, openId) {
    if (!Array.isArray(feeds)) return '<div class="rs-empty">Feed list not available.</div>';
    if (!feeds.length) return '<div class="rs-empty">No feeds yet — paste a feed URL above and press Add, or import an OPML file.</div>';
    return '<table class="rs-tbl"><thead><tr><th>Name</th><th>URL</th><th>Status</th><th>Reasons</th><th>Last item</th><th>F&amp;O 24h</th><th>Enabled</th><th></th></tr></thead><tbody>'
      + feeds.map(function (f) { return feedRow(f, nowMs, openId); }).join('') + '</tbody></table>';
  }
  /* every verify check, ✓ / ✗ with its reason (shown after Add / Verify now) */
  function verifyChecks(v) {
    if (!v) return '<div class="rs-empty">No verify result.</div>';
    var reasons = Array.isArray(v.reasons) ? v.reasons : [];
    var has = function (p) { return reasons.some(function (r) { return String(r).indexOf(p) === 0; }); };
    var fetched = v.http != null && !reasons.some(function (r) { return /^(HTTP|TOO_BIG|FETCH|BLOCKED|TIMEOUT|URL|REDIRECT)/.test(String(r)); });
    var parsed = !!v.kind && !has('PARSE');
    var rows = [
      ['Safe fetch (http/https, public host, ≤ 3 redirects, ≤ 2 MB)', fetched, v.http != null ? 'HTTP ' + v.http + (isNum(v.ms) ? ' · ' + v.ms + ' ms' : '') : (reasons[0] || 'not fetched')],
      ['Parsed as RSS / Atom / RDF', parsed, parsed ? (v.kind + (v.title ? ' · ' + v.title : '')) : (reasons.filter(function (r) { return /^PARSE/.test(r); })[0] || 'not parsed')],
      ['At least one item with a title', isNum(v.items) ? v.items > 0 : null, isNum(v.items) ? v.items + ' item(s)' : DASH],
      ['Dates present on every item', isNum(v.noDate) ? v.noDate === 0 : null, isNum(v.noDate) ? (v.noDate === 0 ? 'all dated' : v.noDate + ' without a date') : DASH],
      ['Newest item within 24 h', v.ageH != null ? !has('STALE') : null, v.ageH != null ? v.ageH + ' h old (' + ist(v.newestAt) + ')' : DASH],
      ['Duplicates ≤ 20 %', isNum(v.dupPct) ? v.dupPct <= 20 : null, isNum(v.dupPct) ? v.dupPct + ' %' : DASH],
      ['Names an F&O stock (latest 50)', isNum(v.fnoMatched) ? v.fnoMatched > 0 : null, isNum(v.fnoMatched) ? v.fnoMatched + ' matched' + (v.fnoExamples && v.fnoExamples.length ? ' · e.g. ' + v.fnoExamples.map(function (x) { return (x.symbols || []).join('/') + ': ' + x.title; }).join(' | ') : '') : DASH]
    ];
    return '<div class="rs-checks"><b>' + statusChip(v.status) + ' checked ' + esc(ist(v.checkedAt)) + '</b><ul>' + rows.map(function (r) {
      var mark = r[1] === true ? '<span class="okc">✓</span>' : r[1] === false ? '<span class="noc">✗</span>' : '<span class="mu">—</span>';
      return '<li>' + mark + ' ' + esc(r[0]) + ' <span class="mu">' + esc(r[2]) + '</span></li>';
    }).join('') + '</ul></div>';
  }
  /* last items of one feed, newest first, IST; "late feed" when the API flags lateFeed (received − published > 15 min) */
  function itemsList(rows, limit) {
    if (!Array.isArray(rows)) return '<div class="rs-empty">Items not available.</div>';
    if (!rows.length) return '<div class="rs-empty">No matched F&amp;O items from this feed yet.</div>';
    return '<ul class="rs-items">' + rows.slice(0, limit || 20).map(function (r) {
      var u = safeUrl(r.url), title = esc(r.title || DASH);
      var t = u ? '<a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">' + title + '</a>' : title;
      return '<li><span class="mu">' + esc(ist(r.t)) + (r.tSource === 'received' ? ' (received)' : '') + '</span> <span class="rs-sym">' + esc(r.sym || DASH) + '</span> ' + t
        + (r.lateFeed ? ' <span class="rs-chip a">late feed</span>' : '') + '</li>';
    }).join('') + '</ul>';
  }
  /* ── v2 engine (owner 26-11, Feeder-scale): GET /api/rss/engine/status → health tiles + per-tier table ── */
  var TIER_GU = { T0: 'T0 એક્સચેન્જ / ફાઇલિંગ (~2 મિ.)', T1: 'T1 મુખ્ય સમાચાર (~5 મિ.)', T2: 'T2 Google News ઝડપી', T3: 'T3 સામાન્ય (~30 મિ.)', T4: 'T4 Google News બાકી', T5: 'T5 NAV / શાંત (દૈનિક)' };
  function n(x) { return isNum(x) ? String(x) : DASH; }
  function engineSummary(r) {
    if (!r || !r.ok) return '<div class="rs-empty">Engine status not available. Nothing is shown rather than a guess.</div>';
    if (!r.enabled) return '<div class="rs-empty">Engine v2 is OFF (config/rss-engine.json) — the v1 poller is running.</div>';
    var s = r.stats || {}, sc = s.scheduler || {}, pm = sc.perMin10 || {}, an = s.analysis || {}, mem = s.memoryMB || {}, el = s.eventLoopMs || {};
    var chip = !r.running ? '<span class="rs-chip r">not running</span>' : r.stale ? '<span class="rs-chip a">stale ' + esc(n(r.statsAgeSec)) + ' s</span>' : '<span class="rs-chip g">running</span>';
    var t = function (v, l) { return '<div class="tile"><b>' + esc(v) + '</b><span>' + esc(l) + '</span></div>'; };
    var tiles = '<div class="tiles">' + t(n(sc.feeds), 'Feeds') + t(n(sc.enabled), 'Polling') + t(n(sc.due), 'Due now') + t(n(sc.running), 'Fetching')
      + t(n(pm.fetch), 'Fetch / min') + t(n(pm.notModified), '304 / min') + t(n(pm.newItems), 'New items / min') + t(n(pm.errors), 'Errors / min')
      + t(n(sc.parked), 'Parked') + t(n((sc.coolingHosts || []).length), 'Hosts cooling') + '</div>';
    var rows = Object.keys(sc.byTier || {}).sort().map(function (k) {
      var b = sc.byTier[k];
      return '<tr><td>' + esc(TIER_GU[k] || k) + '</td><td class="n">' + n(b.feeds) + '</td><td class="n">' + n(b.enabled) + '</td><td class="n">' + n(b.due) + '</td><td class="n">' + n(b.parked) + '</td><td class="n">' + n(b.newItems) + '</td><td class="n">' + n(b.err) + '</td></tr>';
    }).join('');
    var spec = an.bySpec || {};
    return '<div>' + chip + ' <span class="sub">pid ' + esc(n(r.pid)) + ' · stats ' + esc(ist(s.at)) + ' · memory ' + esc(n(mem.rss)) + ' MB · event-loop p99 ' + esc(n(el.p99)) + ' ms</span></div>' + tiles
      + '<div class="wrap"><table class="rs-tbl"><thead><tr><th>Tier</th><th class="n">Feeds</th><th class="n">On</th><th class="n">Due</th><th class="n">Parked</th><th class="n">New items</th><th class="n">Errors</th></tr></thead><tbody>' + (rows || '<tr><td colspan="7">' + DASH + '</td></tr>') + '</tbody></table></div>'
      + '<div class="sub" style="margin-top:6px">Articles: new ' + esc(n(an.newItems)) + ' · duplicate ' + esc(n(an.dupArticles)) + ' · same story again ' + esc(n(an.clusterRepeats)) + ' · issuer in title (EXACT) ' + esc(n(spec.EXACT))
      + ' · description only ' + esc(n(spec.DESC)) + ' · query only ' + esc(n(spec.HINT)) + ' · rows to ONE-SIDE news ' + esc(n(an.rows)) + ' (backlog ' + esc(n(an.backlogRows)) + ')</div>';
  }
  /* ── research doc (markdown) → searchable sections. No HTML from the doc is trusted: everything is escaped. ── */
  function researchSections(md) {
    var out = [], cur = null;
    String(md || '').split(/\r?\n/).forEach(function (line) {
      var h = line.match(/^(#{1,3})\s+(.*)$/);
      if (h) { cur = { level: h[1].length, title: h[2], body: [] }; out.push(cur); return; }
      if (!cur) { cur = { level: 1, title: '', body: [] }; out.push(cur); }
      cur.body.push(line);
    });
    return out.map(function (s) { return { level: s.level, title: s.title, text: s.body.join('\n').trim() }; }).filter(function (s) { return s.title || s.text; });
  }
  function researchHtml(sections, q) {
    q = String(q || '').trim().toLowerCase();
    var hit = (sections || []).filter(function (s) { return !q || (s.title + '\n' + s.text).toLowerCase().indexOf(q) >= 0; });
    if (!hit.length) return '<div class="rs-empty">' + (sections && sections.length ? 'No section matches “' + esc(q) + '”.' : 'Research document not available.') + '</div>';
    var qe = esc(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    var mark = function (t) { var e = esc(t); return q ? e.replace(new RegExp('(' + qe + ')', 'gi'), '<mark>$1</mark>') : e; };
    return '<div class="sub">' + hit.length + ' of ' + sections.length + ' sections</div>' + hit.map(function (s) {
      return '<details class="rs-doc"' + (q || s.level <= 2 ? ' open' : '') + '><summary>' + mark(s.title || DASH) + '</summary><pre class="rs-pre">' + mark(s.text) + '</pre></details>';
    }).join('');
  }
  return { esc: esc, ist: ist, ago: ago, safeUrl: safeUrl, statusChip: statusChip, reasonsText: reasonsText, feedRow: feedRow, feedsTable: feedsTable, verifyChecks: verifyChecks, itemsList: itemsList,
    engineSummary: engineSummary, researchSections: researchSections, researchHtml: researchHtml };
}));
