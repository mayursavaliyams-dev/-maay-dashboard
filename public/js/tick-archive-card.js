/* ═══════════════════════════════════════════════════════════════════════════
   tick-archive-card — T140 "Tick archive" card on /data-panel.html
   (docs/233-UI-FOLLOWUPS.md "T140 Tick archive card"). Pure functions, no DOM, so
   test/ui-ticks.test.js checks them in node.
   <script src="/js/tick-archive-card.js"></script> → window.TickArchiveCard

   Source (GET, read only — this card never POSTs):
     GET /api/ticks/status (S1 T85, tick-archive.js, docs/243 §7) →
       { attached, ok, enabled, disabledWhy, writer, lock, dir, day,
         today{ rows, rawBytes, bytes, ratio, drops, dropsBy{queueFull, backpressure, diskFloor, writeError, shutdown},
                same, instruments{count, bySeg}, files, firstAt, lastAt },
         estBytesPerDay, estMBPerDay, estWhy,
         disk{ freeGb, low, floor, minFreeGb, hardFloorGb, daysLeft, checkedAt, error },
         process{ hooked, rows, same, notWriter, drops, dropsBy{…}, queue, maxQueue, … }, errors, lastError }
   Rules: a drop is NEVER hidden — any drop > 0 (today, this process, or any reason) → RED with every
          non-zero reason named; disk.low → AMBER (disk.floor → RED: archiving stopped); null → "—";
          endpoint error → "tick archive status unavailable"; market closed → the last state with its time.
          Every string from the API is escaped and shown as sent. The card computes only MB = bytes / 1 048 576.
   ═══════════════════════════════════════════════════════════════════════════ */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TickArchiveCard = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var UNAVAILABLE = 'tick archive status unavailable';
  var REASONS = ['queueFull', 'backpressure', 'diskFloor', 'writeError', 'shutdown'];
  var REASON_TEXT = { queueFull: 'queue full', backpressure: 'slow disk (backpressure)', diskFloor: 'disk floor (archiving stopped)', writeError: 'write error', shutdown: 'lost at shutdown' };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function dash(v) { return v == null || v === '' ? '—' : String(v); }
  function p2(n) { return ('0' + n).slice(-2); }
  function toMs(v) { if (isNum(v)) return v; if (v == null || v === '') return null; var t = Date.parse(v); return isFinite(t) ? t : null; }
  function ist(ms) { return new Date(ms + 5.5 * 3600e3); }
  function hms(v) { var ms = toMs(v); if (ms == null) return '—'; var d = ist(ms); return p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes()) + ':' + p2(d.getUTCSeconds()); }
  function istDay(v) { var ms = toMs(v); return ms == null ? null : ist(ms).toISOString().slice(0, 10); }
  function int(v) { return isNum(v) ? Math.round(v).toLocaleString('en-IN') : '—'; }

  /** MB text from bytes; small values keep 3 decimals so a few KB is never shown as "0 MB" */
  function mb(bytes) {
    if (!isNum(bytes)) return '—';
    var m = bytes / 1048576;
    return (m >= 100 ? m.toFixed(0) : m >= 1 ? m.toFixed(1) : m.toFixed(3)) + ' MB';
  }

  /** every drop reason with a count > 0, from today AND this process (max of the two per reason) */
  function dropsList(j) {
    var t = (j && j.today && j.today.dropsBy) || {}, p = (j && j.process && j.process.dropsBy) || {};
    var keys = REASONS.slice();
    [t, p].forEach(function (o) { Object.keys(o).forEach(function (k) { if (keys.indexOf(k) < 0) keys.push(k); }); });
    var out = [];
    keys.forEach(function (k) {
      var a = isNum(t[k]) ? t[k] : null, b = isNum(p[k]) ? p[k] : null;
      if ((a || 0) > 0 || (b || 0) > 0) out.push({ reason: k, text: REASON_TEXT[k] || k, today: a, process: b });
    });
    return out;
  }

  /** true when ANY drop count anywhere in the payload is > 0 */
  function anyDrop(j) {
    var t = j && j.today, p = j && j.process;
    return (t && isNum(t.drops) && t.drops > 0) || (p && isNum(p.drops) && p.drops > 0) || dropsList(j).length > 0;
  }

  /** 'floor' | 'low' | 'ok' | null */
  function diskState(d) {
    if (!d) return null;
    if (d.floor === true) return 'floor';
    if (d.low === true) return 'low';
    return isNum(d.freeGb) ? 'ok' : null;
  }

  /** the time the shown state belongs to: last tick written, else the disk check */
  function stateAt(j) {
    var t = j && j.today && toMs(j.today.lastAt);
    if (t != null) return { ms: t, what: 'last tick written' };
    var c = j && j.disk && toMs(j.disk.checkedAt);
    return c != null ? { ms: c, what: 'last disk check' } : null;
  }

  /**
   * HTML for the card body.
   * @param j  /api/ticks/status body, or null / {ok:false, error} on error
   * @param o  { marketOpen: bool }
   */
  function html(j, o) {
    o = o || {};
    if (!j || j.ok === false) {
      var why = j && j.error ? String(j.error) : 'GET /api/ticks/status did not answer';
      return '<div class="ta-un mut" title="' + esc(why) + '">' + esc(UNAVAILABLE) + '</div>';
    }
    var t = j.today || {}, d = j.disk || null, p = j.process || {};
    var h = '';
    if (!o.marketOpen) {
      var at = stateAt(j);
      h += '<div class="ta-closed"><span class="pill info">MARKET CLOSED</span> last state as of '
        + esc(at ? hms(at.ms) + ' IST, ' + istDay(at.ms) + ' (' + at.what + ')' : '—') + ' — not live</div>';
    }
    /* recorder state: attached / enabled / writer — shown as sent */
    var notes = [];
    if (j.attached === false) notes.push('not attached to the tick feed');
    if (j.enabled === false) notes.push('archiving disabled' + (j.disabledWhy ? ': ' + j.disabledWhy : ''));
    if (j.writer === false) notes.push('this process is not the writer' + (j.lock ? ' (' + j.lock + ')' : ''));
    if (notes.length) h += '<div class="ta-warn"><span class="pill mid">NOT RECORDING</span> ' + esc(notes.join(' · ')) + '</div>';

    var drop = anyDrop(j), list = dropsList(j), ds = diskState(d);
    h += '<div class="ta-grid">';
    /* 1. volume */
    h += '<div class="card ta-c" data-k="volume"><div class="ta-hd"><b>Today ' + esc(dash(j.day)) + '</b></div><div class="ta-kv">'
      + '<span>Rows written</span><b class="ta-rows">' + esc(int(t.rows)) + '</b>'
      + '<span>MB on disk (gzip)</span><b class="ta-mb">' + esc(mb(t.bytes)) + '</b>'
      + '<span>Raw before gzip</span><b>' + esc(mb(t.rawBytes)) + (isNum(t.ratio) ? ' <i class="mut">(' + esc(t.ratio) + '×)</i>' : '') + '</b>'
      + '<span>Identical repeats skipped</span><b>' + esc(int(t.same)) + '</b>'
      + '<span>Instruments</span><b>' + esc(int(t.instruments && t.instruments.count)) + '</b>'
      + '<span>First / last tick</span><b>' + esc(hms(t.firstAt)) + ' / ' + esc(hms(t.lastAt)) + '</b>'
      + '</div></div>';
    /* 2. estimate */
    h += '<div class="card ta-c" data-k="estimate"><div class="ta-hd"><b>MB per day (estimate)</b></div><div class="ta-kv">'
      + '<span>Estimate</span><b class="ta-est">' + esc(isNum(j.estMBPerDay) ? j.estMBPerDay + ' MB/day' : '—') + '</b>'
      + '</div><div class="ta-why">' + (j.estWhy ? esc(j.estWhy) : '<span class="mut">no reason sent</span>') + '</div></div>';
    /* 3. drops — red whenever any drop > 0 */
    h += '<div class="card ta-c' + (drop ? ' ta-red' : '') + '" data-k="drops"><div class="ta-hd"><b>Drops</b> '
      + (drop ? '<span class="pill high">DROPS</span>' : (isNum(t.drops) || isNum(p.drops) ? '<span class="pill ok">0</span>' : '<span class="pill info">—</span>')) + '</div><div class="ta-kv">'
      + '<span>Today</span><b class="ta-dt' + (isNum(t.drops) && t.drops > 0 ? ' dn' : '') + '">' + esc(int(t.drops)) + '</b>'
      + '<span>Since bot start</span><b class="' + (isNum(p.drops) && p.drops > 0 ? 'dn' : '') + '">' + esc(int(p.drops)) + '</b>'
      + '</div>';
    if (list.length) h += '<ul class="ta-ol">' + list.map(function (r) {
      return '<li class="dn" data-reason="' + esc(r.reason) + '"><b>' + esc(r.text) + '</b> <i class="mut">(' + esc(r.reason) + ')</i> · today ' + esc(int(r.today)) + ' · since start ' + esc(int(r.process)) + '</li>';
    }).join('') + '</ul>';
    else if (!drop) h += '<div class="ta-why mut">no row lost (queue full, slow disk, disk floor, write error, shutdown all 0)</div>';
    else h += '<div class="ta-why dn">drops counted, but the payload names no reason</div>';
    h += '</div>';
    /* 4. disk */
    var dPill = ds === 'floor' ? '<span class="pill high">DISK FLOOR — STOPPED</span>' : ds === 'low' ? '<span class="pill mid">DISK LOW</span>' : ds === 'ok' ? '<span class="pill ok">OK</span>' : '<span class="pill info">—</span>';
    h += '<div class="card ta-c' + (ds === 'floor' ? ' ta-red' : ds === 'low' ? ' ta-amber' : '') + '" data-k="disk"><div class="ta-hd"><b>Disk</b> ' + dPill + '</div><div class="ta-kv">'
      + '<span>Days left</span><b class="ta-days' + (ds === 'low' ? ' warn' : ds === 'floor' ? ' dn' : '') + '">' + esc(isNum(d && d.daysLeft) ? d.daysLeft + ' days' : '—') + '</b>'
      + '<span>Free</span><b>' + esc(isNum(d && d.freeGb) ? d.freeGb + ' GB' : '—') + '</b>'
      + '<span>Warn below / stop below</span><b>' + esc(isNum(d && d.minFreeGb) ? d.minFreeGb + ' GB' : '—') + ' / ' + esc(isNum(d && d.hardFloorGb) ? d.hardFloorGb + ' GB' : '—') + '</b>'
      + '<span>Checked</span><b>' + esc(hms(d && d.checkedAt)) + '</b>'
      + '</div>' + (d && d.error ? '<div class="ta-why dn">disk check error: ' + esc(d.error) + '</div>' : '')
      + (d && !isNum(d.daysLeft) ? '<div class="ta-why mut">days left needs a measured MB/day — "—" until then</div>' : '') + '</div>';
    h += '</div>';
    if ((isNum(j.errors) && j.errors > 0) || j.lastError) h += '<div class="ta-warn dn">Archive errors: ' + esc(int(j.errors)) + (j.lastError ? ' · last: ' + esc(typeof j.lastError === 'string' ? j.lastError : JSON.stringify(j.lastError)) : '') + '</div>';
    h += '<div class="ta-note mut">Raw Dhan ticks, hourly gzip per segment (T85). MB = gzip bytes ÷ 1,048,576. Accounting: hooked = rows + repeats + drops. Paper / data only — no orders.</div>';
    return h;
  }

  return { UNAVAILABLE: UNAVAILABLE, REASONS: REASONS, esc: esc, mb: mb, dropsList: dropsList, anyDrop: anyDrop, diskState: diskState, stateAt: stateAt, html: html };
});
