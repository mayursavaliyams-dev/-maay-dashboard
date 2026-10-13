/* ═══════════════════════════════════════════════════════════════════════════
   feed-state — ONE rule for every per-source feed status chip (T52, docs/233 "T52 Feed honesty chips").
   <script src="/js/feed-state.js"></script> → window.FeedState ; node: require('public/js/feed-state.js')

   The honesty rule: a source that is being blocked must never look healthy or merely "backing off".
     • lastOkAt null  AND blockedRuns > 0                     → BLOCKED, "never succeeded", + the last error
     • lastOkAt older AND blockedRuns > 0 AND not OK/EMPTY now → BLOCKED, "last OK <age> ago", + the last error
     • anything else                                          → the backend's own state, unchanged
   blockedRuns is read from s.blockedRuns (buzz lane) or, when absent, s.failed (news-panel sources).
   A source whose backend state is OK or EMPTY keeps it even with a historic failure count: the count is
   cumulative, the state is current. Every string that reaches HTML goes through esc().
   T169: DEGRADED (part of the reads fail, data still arrives) and DEAD_UPSTREAM (the source answers but its file
   is frozen at the publisher) are the backend's own verdict on a source WITH failures/age — kept as sent, never
   re-painted BLOCKED by the failure count. DEGRADED → amber, DEAD_UPSTREAM → red. Never-succeeded still wins.
   T206: N/A with blockedRuns > 0 = the backend stopped asking (source off) → grey n/a + "stopped after N blocked runs".
   ═══════════════════════════════════════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FeedState = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var HEALTHY = { OK: 1, EMPTY: 1 };
  var JUDGED = { DEGRADED: 'warn', DEAD_UPSTREAM: 'bad' };   // T169: backend already weighed the failures

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function age(ms) {
    if (!isNum(ms) || ms < 0) return '—';
    var m = Math.floor(ms / 60000);
    if (m < 1) return Math.max(0, Math.round(ms / 1000)) + 's';
    if (m < 60) return m + ' min';
    var h = Math.floor(m / 60);
    if (h < 48) return h + 'h ' + (m % 60) + 'm';
    return Math.floor(h / 24) + 'd';
  }

  /* s: a source object ({status|state, lastOkAt, blockedRuns|failed, error}); now: epoch ms.
     → { state, raw, blocked, never, note, error, cls, tone } — tone is 'bad' | 'warn' | 'good' | 'na' */
  function classify(s, now) {
    s = s || {};
    var raw = String(s.status != null ? s.status : (s.state != null ? s.state : 'UNKNOWN'));
    var runs = Number(s.blockedRuns != null ? s.blockedRuns : (s.failed != null ? s.failed : 0)) || 0;
    var lastOk = isNum(s.lastOkAt) ? s.lastOkAt : null;
    var err = s.error != null && s.error !== '' ? String(s.error) : (s.lastError != null && s.lastError !== '' ? String(s.lastError) : null);
    var t = isNum(now) ? now : Date.now();
    /* T206: N/A = the backend switched the source off and stopped asking (S1 T41: reddit after N blocked runs that never
       succeeded). It is not being blocked NOW, so it is not re-painted BLOCKED; the history stays visible in the note. */
    if (raw === 'N/A' && runs > 0) {
      return { state: 'N/A', raw: raw, blocked: false, never: lastOk === null, runs: runs, note: 'stopped after ' + runs + ' blocked run' + (runs === 1 ? '' : 's') + (lastOk === null ? ', never succeeded' : ''), error: err, cls: 'fs-n-a', tone: 'na' };
    }
    if (runs > 0 && lastOk === null) {
      return { state: 'BLOCKED', raw: raw, blocked: true, never: true, runs: runs, note: 'never succeeded', error: err, cls: 'fs-blocked', tone: 'bad' };
    }
    if (runs > 0 && !HEALTHY[raw] && !JUDGED[raw]) {
      return { state: 'BLOCKED', raw: raw, blocked: true, never: false, runs: runs, note: 'last OK ' + age(t - lastOk) + ' ago', error: err, cls: 'fs-blocked', tone: 'bad' };
    }
    var tone = HEALTHY[raw] ? 'good' : JUDGED[raw] ? JUDGED[raw] : raw === 'N/A' ? 'na' : (raw === 'FAIL'|| raw === 'ERROR' || raw === 'BACKOFF') ? 'bad' : 'warn';
    return { state: raw, raw: raw, blocked: false, never: false, runs: runs, note: null, error: err, cls: 'fs-' + raw.toLowerCase().replace(/[^a-z0-9]+/g, '-'), tone: tone };
  }

  /* T120: a source/lane the backend marks removed (removed:true, or status/state REMOVED — e.g. buzz S6 after owner A16)
     is NOT SHOWN: no chip, no row, not counted in any total or "N of M live". Every render site filters through visible(). */
  function isRemoved(s) {
    if (!s) return false;
    if (s.removed === true) return true;
    var st = s.status != null ? s.status : s.state;
    return String(st == null ? '' : st).toUpperCase() === 'REMOVED';
  }
  function visible(list) { return (Array.isArray(list) ? list : []).filter(function (s) { return !isRemoved(s); }); }

  /* T122: "Sources on N of M" counts LANES (S1…S6), not raw source rows — buzz lane S4 has two rows (gnews + trends).
     A lane whose every row is removed is not in M; a lane is "on" when any visible row in it is on.
     Rows without a lane id count as their own lane (key). → { on, total, lanes:[{lane, on, keys[]}] } */
  function laneCount(list) {
    var order = [], by = {};
    visible(list).forEach(function (s) {
      if (!s) return;
      var id = String(s.s != null && s.s !== '' ? s.s : (s.key != null ? s.key : '?'));
      if (!by[id]) { by[id] = { lane: id, on: false, keys: [] }; order.push(id); }
      by[id].keys.push(String(s.key != null ? s.key : id));
      if (s.on === true) by[id].on = true;
    });
    var lanes = order.map(function (k) { return by[k]; });
    return { on: lanes.filter(function (l) { return l.on; }).length, total: lanes.length, lanes: lanes };
  }

  /* the lane strip used by news-diagram (rumour radar footer): one span per VISIBLE source. tipFn(s, f) → plain tip text
     (escaped here); hm-free so node can render it in test/ui-no-telegram.test.js. */
  function stripHtml(sources, now, tipFn) {
    return visible(sources).map(function (s) {
      var f = classify(s, now);
      var tip = tipFn ? tipFn(s, f) : (s.label || s.key);
      return '<span data-tip="' + esc(tip) + '" style="margin-right:.5rem;border-bottom:1px dotted var(--muted)">' + esc(s.s) + ' ' + esc(s.key) + ': ' + chipHtml(s, now, { label: s.status === 'N/A' ? 'n/a' : null }) + '</span>';
    }).join('');
  }

  /* the BLOCKED detail text (plain, NOT escaped): "never succeeded · 17 blocked runs · HTTP 403 (...)" */
  function detail(f) {
    if (!f || !f.blocked) return '';
    return f.note + ' · ' + f.runs + ' blocked run' + (f.runs === 1 ? '' : 's') + (f.raw && f.raw !== 'BLOCKED' ? ' · feed says ' + f.raw : '') + (f.error ? ' · ' + f.error : '');
  }

  /* an inline chip: <b class="fs-chip fs-blocked">BLOCKED</b> <span class="fs-why">never succeeded · HTTP 403</span>.
     opts.label overrides the shown word for a healthy state (e.g. 'n/a' for N/A); opts.short drops the why span. */
  function chipHtml(s, now, opts) {
    opts = opts || {};
    var f = classify(s, now);
    var word = f.blocked ? 'BLOCKED' : (opts.label != null ? opts.label : f.state);
    var h = '<b class="fs-chip ' + esc(f.cls) + ' fs-' + f.tone + '">' + esc(word) + '</b>';
    if (f.blocked && !opts.short) h += ' <span class="fs-why">' + esc(f.note) + (f.error ? ' · ' + esc(f.error) : '') + '</span>';
    else if (f.tone === 'na' && f.note && !opts.short) h += ' <span class="fs-why fs-why-na">' + esc(f.note) + '</span>';   // T206: history, muted (source is off)
    return h;
  }

  /* CSS once per page (tokens only: --red / --green / --amber / --muted exist on every page via app.css) */
  var CSS = '.fs-chip{font-weight:700}.fs-chip.fs-blocked{color:var(--on-fill,#fff);background:var(--red);border-radius:4px;padding:0 4px}'
    + '.fs-good{color:var(--green)}.fs-bad{color:var(--red)}.fs-warn{color:var(--amber)}.fs-na{color:var(--muted)}'
    + '.fs-why{color:var(--red);font-size:.92em}.fs-why.fs-why-na{color:var(--muted)}';
  function injectCss(doc) {
    doc = doc || (typeof document !== 'undefined' ? document : null);
    if (!doc || doc.getElementById('fs-css')) return;
    var st = doc.createElement('style'); st.id = 'fs-css'; st.textContent = CSS; doc.head.appendChild(st);
  }
  if (typeof document !== 'undefined' && document.head) injectCss(document);

  /* T185: the backend's own why for a judged state (S1 T166/T167 `reason`, e.g. "2 of 4 reads failed; showing the
     last good read", "newest item 50 days old while nse-ann is fresh — …") — plain text as sent (NOT escaped), or null */
  function reasonText(s) {
    var r = s && s.reason;
    return typeof r === 'string' && r.trim() ? r.trim() : null;
  }

  return { isRemoved: isRemoved, visible: visible, reasonText: reasonText, laneCount: laneCount, stripHtml: stripHtml, classify: classify, detail: detail, chipHtml: chipHtml, esc: esc, age: age, injectCss: injectCss, CSS: CSS };
});
