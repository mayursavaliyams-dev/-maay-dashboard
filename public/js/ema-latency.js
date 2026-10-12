/* ema-latency.js — T121 (S1 T77/T83/T84, 2026-10-12): read-only renderers for
   - the EMA-cross latency note   (/api/orb-scanner/ema-cross → latency, reconcile)
   - the per-alert src / latency / reconcile tags (each stock alert: src, latencyMs, reconcile)
   - the EMA scanner WebSocket health panel (/api/ema-scanner → health.ws)
   Every number on screen comes from the server; a field the server did not send shows "—" or
   "not reported yet". A reconcile MISMATCH is a visible flag NEXT TO the alert — the alert row itself
   is never hidden or changed. UNVERIFIABLE is neutral; MATCH / OFFICIAL are quiet.
   Pure functions (no fetch, no timers); loaded by orb-scanner.html and ema-scanner.html; Node-testable. */
(function (root) {
  'use strict';
  var esc = function (s) { return String(s === null || s === undefined ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var isNum = function (v) { return typeof v === 'number' && isFinite(v); };
  var sec = function (v) { return isNum(v) ? (v >= 90 ? (Math.round(v / 6) / 10) + ' min' : (Math.round(v * 10) / 10) + ' s') : '—'; };
  var n0 = function (v) { return isNum(v) ? Number(v).toLocaleString('en-IN') : '—'; };

  var CSS = '.eml-src{display:inline-block;border-radius:4px;padding:0 5px;font-size:.68rem;font-weight:800;border:1px solid var(--border,rgba(127,127,127,.35));color:var(--muted,#888)}'
    + '.eml-mm{display:inline-block;border-radius:4px;padding:0 6px;font-size:.7rem;font-weight:900;background:rgba(255,77,109,.18);color:var(--red,#e5484d);border:1px solid var(--red,#e5484d)}'
    + '.eml-uv{display:inline-block;border-radius:4px;padding:0 5px;font-size:.68rem;color:var(--muted,#888);border:1px dashed var(--border,rgba(127,127,127,.5))}'
    + '.eml-ok{font-size:.68rem;color:var(--muted,#888)}'
    + '.eml-slow{color:var(--amber,#d97706);font-weight:700}'
    + 'tr.eml-flag td:first-child{box-shadow:inset 3px 0 0 var(--red,#e5484d)}'
    + '.eml-panel{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0}'
    + '.eml-panel .eml-c{flex:1 1 170px;min-width:0;border:1px solid var(--border,rgba(127,127,127,.3));border-radius:6px;padding:5px 8px}'
    + '.eml-panel .eml-k{font-size:.7rem;color:var(--muted,#888);text-transform:uppercase;letter-spacing:.03em}'
    + '.eml-panel .eml-v{font-weight:800;overflow-wrap:anywhere}'
    + '.eml-panel .eml-d{font-size:.72rem;color:var(--muted,#888);overflow-wrap:anywhere}'
    + '.eml-panel .bad{color:var(--red,#e5484d)}.eml-panel .warn{color:var(--amber,#d97706)}'
    + '.eml-today{display:inline-block;max-width:100%;border:1px solid var(--border,rgba(127,127,127,.3));border-radius:6px;padding:5px 10px;margin:4px 0}'
    + '.eml-today .eml-k{font-size:.7rem;color:var(--muted,#888);text-transform:uppercase;letter-spacing:.03em}'
    + '.eml-today .eml-v{font-weight:800;overflow-wrap:anywhere}.eml-today.eml-empty .eml-v{font-weight:400;color:var(--muted,#888)}'
    + '.eml-today .eml-d{font-size:.72rem;color:var(--muted,#888);overflow-wrap:anywhere}'
    + '.eml-early{display:inline-block;margin-left:6px;border-radius:4px;padding:0 5px;font-size:.68rem;font-weight:700;color:var(--amber,#d97706);border:1px solid var(--amber,#d97706)}';
  function injectCss() {
    if (typeof document === 'undefined' || document.getElementById('eml-css')) return;
    var st = document.createElement('style'); st.id = 'eml-css'; st.textContent = CSS; document.head.appendChild(st);
  }

  /** One-line latency note, driven only by the server's latency object. */
  function latencyNote(lat) {
    var tail = ' FINAL 5-min bars only (never re-fired or flipped); options: no intraday alerts.';
    if (!lat || !lat.stockAlerts) return 'Stock alerts: arrival time after the 5-min close not reported yet by the server —' + tail;
    var s = lat.stockAlerts;
    if (!isNum(s.n) || s.n === 0) return 'Stock alerts: no alerts yet today (n=0, nothing measured) —' + tail;
    var parts = [];
    var by = lat.bySource || {};
    ['ws', 'rest'].forEach(function (k) { var b = by[k]; if (b && isNum(b.n) && b.n > 0) parts.push(k + ' n=' + b.n + ' p50 ' + sec(b.p50Sec)); });
    return 'Stock alerts arrive p50 ' + sec(s.p50Sec) + ' / p90 ' + sec(s.p90Sec) + ' after the 5-min close (n=' + s.n + ', max ' + sec(s.maxSec)
      + (isNum(lat.over30s) ? ', over 30 s: ' + lat.over30s : '') + (parts.length ? '; ' + parts.join(', ') : '') + ') —' + tail;
  }
  /** Same, as HTML: the over-30 s count turns amber when it is above 0. */
  function latencyNoteHtml(lat) {
    var t = esc(latencyNote(lat));
    if (lat && isNum(lat.over30s) && lat.over30s > 0) t = t.replace('over 30 s: ' + lat.over30s, '<span class="eml-slow">over 30 s: ' + lat.over30s + '</span>');
    /* the rule text itself is printed once, in the "Today's alert latency" box (T124); here only as a tooltip */
    return t + (lat && lat.rule ? ' <span class="muted" title="' + esc(lat.rule) + '">ⓘ</span>' : '');
  }

  /** ISO time → "HH:MM IST" ('' when absent / not a date). */
  function ist(iso) {
    var d = iso ? new Date(iso) : null;
    if (!d || !isFinite(d.getTime())) return '';
    return d.toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }) + ' IST';
  }

  /** The day's reconcile summary (after 15:35). */
  function reconcileLine(rec) {
    if (!rec) return 'Reconcile vs the official exchange bars: not run yet (runs after 15:35).';
    if (rec.error) return 'Reconcile ' + (rec.day || '') + ': ' + rec.error;
    /* T124: live 2026-10-12 the server ran it at restart with bars 0 / stocks 0 — say "nothing checked", not "0 match, 0 mismatch" */
    if (rec.bars === 0) return 'Reconcile ' + (rec.day || '') + (ist(rec.at) ? ' ran ' + ist(rec.at) : '') + ': 0 bars to compare — nothing checked yet. A flagged alert stays as it was emitted.';
    return 'Reconcile ' + (rec.day || '') + ' vs the official exchange bars: ' + n0(rec.bars) + ' bars on ' + n0(rec.stocks) + ' stocks — ' + n0(rec.match) + ' match, '
      + n0(rec.mismatch) + ' mismatch, ' + n0(rec.unverifiable) + ' unverifiable; alerts flagged ' + n0(rec.alertsFlagged) + ' of ' + n0(rec.alertsChecked) + ' checked'
      + (isNum(rec.alertsOfficial) ? ', ' + rec.alertsOfficial + ' decided on official bars' : '') + '. A flagged alert stays as it was emitted.';
  }

  function barText(b, fields) {
    if (!b || typeof b !== 'object') return '—';
    var f = fields && fields.length ? fields : ['o', 'h', 'l', 'c', 'v'];
    return f.map(function (k) { return k + ' ' + (b[k] === null || b[k] === undefined ? '—' : b[k]); }).join(' ');
  }
  /** Reconcile tag for one alert: MISMATCH = visible red flag; UNVERIFIABLE = neutral; MATCH / OFFICIAL = quiet; none = ''. */
  function reconcileTag(rc) {
    if (!rc || !rc.status) return '';
    var fl = rc.fields || [];
    if (rc.status === 'MISMATCH') {
      var tip = 'This bar differs from the official exchange bar (' + (fl.join(', ') || 'fields not named') + '). WebSocket: ' + barText(rc.ws, fl) + ' · official: ' + barText(rc.official, fl) + '. The alert is kept as emitted.';
      return '<span class="eml-mm" title="' + esc(tip) + '">⚠ MISMATCH' + (fl.length ? ' ' + esc(fl.join(',')) : '') + '</span>';
    }
    if (rc.status === 'UNVERIFIABLE') return '<span class="eml-uv" title="' + esc(rc.why || 'no official bar to compare against') + '">unverifiable</span>';
    if (rc.status === 'MATCH') return '<span class="eml-ok" title="matches the official exchange bar">✓ match</span>';
    if (rc.status === 'OFFICIAL') return '<span class="eml-ok" title="decided on the official exchange (REST) bar">✓ official</span>';
    return '<span class="eml-uv">' + esc(rc.status) + '</span>';
  }
  /** src + latency + reconcile for one alert (cell HTML). Missing fields → "—". */
  function alertTags(a) {
    if (!a) return '—';
    var src = a.src ? '<span class="eml-src" title="' + (a.src === 'ws' ? 'decided on the WebSocket-trade candle (close + grace)' : a.src === 'rest' ? 'decided on the exchange 1-min REST candle' : '') + '">' + esc(a.src) + '</span>' : '<span class="muted">—</span>';
    var lat = isNum(a.latencyMs) ? '<span class="' + (a.latencyMs > 30e3 ? 'eml-slow' : '') + '" title="alert time − 5-min candle close">' + sec(a.latencyMs / 1000) + '</span>' : '<span class="muted">—</span>';
    var rc = reconcileTag(a.reconcile);
    return src + ' ' + lat + (rc ? ' ' + rc : '');
  }
  function isFlagged(a) { return !!(a && a.reconcile && a.reconcile.status === 'MISMATCH'); }

  /** EMA scanner health.ws → compact read-only cards. */
  function card(k, v, d, cls) { return '<div class="eml-c"><div class="eml-k">' + esc(k) + '</div><div class="eml-v ' + (cls || '') + '">' + v + '</div>' + (d ? '<div class="eml-d">' + d + '</div>' : '') + '</div>'; }
  function wsHealthHtml(ws) {
    if (!ws) return '<div class="eml-panel">' + card('WebSocket bars', 'not reported yet', esc('the server has not sent health.ws')) + '</div>';
    if (ws.enabled === false) return '<div class="eml-panel">' + card('WebSocket bars', 'off', esc('health.ws.enabled = false — candles come from REST only')) + '</div>';
    var out = [];
    var sb = ws.subscription || {}, est = sb.estimate || null, f = ws.feed || null;
    /* T124: subscription.lastWantAt 0 = ws-bars has not sent its own request yet (live 2026-10-12 night: wanted 0) —
       "not requested yet", never "0 / 4,500" */
    var notAsked = sb.lastWantAt === 0 && !(isNum(sb.wanted) && sb.wanted > 0);
    out.push(card('Subscription', notAsked ? 'not requested yet' : n0(sb.wanted) + ' / ' + n0(sb.limit),
      esc((notAsked ? 'limit ' + n0(sb.limit) + ' · ' : '') + (isNum(sb.refused) && sb.refused > 0 ? sb.refused + ' refused · ' : '') + (est ? 'config estimate ' + n0(est.count) + ' (' + (isNum(est.pct) ? est.pct + '%' : '—') + (est.over ? ', OVER' : '') + ')' : 'estimate —') + (sb.reason ? ' · ' + sb.reason : '')),
      (isNum(sb.refused) && sb.refused > 0) || (est && est.over) ? 'warn' : ''));
    /* T124: coverage = feed.withData ÷ feed.subscribed (ids that have sent data). routes.covering (bars being built on the
       WebSocket right now) is 0 outside the session, so it is a detail line, not the headline. */
    var r = ws.routes || {};
    var cov = f && isNum(f.subscribed) && f.subscribed > 0 && isNum(f.withData) ? Math.round(f.withData / f.subscribed * 1000) / 10 : null;
    out.push(card('Coverage', cov === null ? '—' : cov + '%',
      esc((f ? n0(f.withData) + ' of ' + n0(f.subscribed) + ' subscribed ids have sent data' + (isNum(f.overLimit) && f.overLimit > 0 ? ' · ' + f.overLimit + ' over limit' : '') : 'feed not reported')
        + ' · bars on the WebSocket now: ' + n0(r.covering) + ' of ' + n0(r.total) + ' routes (' + n0(r.underlyings) + ' underlyings, ' + n0(r.options) + ' options), armed ' + n0(r.armed)),
      cov !== null && cov < 90 ? 'warn' : ''));
    /* T124: feed state from the server's own flags (feed.live, attached, lastMsgAgeSec, stats.lastBreak). No age threshold
       is invented here: the server breaks coverage itself after ws.staleMs and reports it as lastBreak. */
    var st = ws.stats || {}, lb = st.lastBreak || null;
    var down = !ws.attached || !f || f.live === false;
    out.push(card('Feed', !ws.attached ? 'not attached' : !f ? '—' : f.live ? 'live' : 'down',
      esc((f && isNum(f.lastMsgAgeSec) ? 'last message ' + sec(f.lastMsgAgeSec) + ' ago' : 'last message —')
        + (lb ? ' · coverage last broken ' + (ist(lb.at) || lb.at || '') + ': ' + (lb.why || '') : ' · no coverage break')
        + (isNum(st.errors) && st.errors > 0 ? ' · ' + st.errors + ' errors' + (st.lastError ? ' (last: ' + st.lastError + ')' : '') : '')),
      down ? 'bad' : lb ? 'warn' : ''));
    out.push(card('Late ticks', n0(ws.lateTicks), esc('trades seen after a bar closed (close grace ' + (isNum(ws.closeGraceMs) ? ws.closeGraceMs / 1000 + ' s' : '—') + ') · trades ' + n0(ws.trades)), isNum(ws.lateTicks) && ws.lateTicks > 0 ? 'warn' : ''));
    var il = ws.indexLadder || null;
    out.push(card('Index ladder', il ? (il.built ? n0(il.legs) + ' legs' : 'not built') : '—',
      esc(il ? (il.day || 'no day yet') + (!il.built && !il.reason ? ' · the server sent no reason' : '') + (il.expiry && Object.keys(il.expiry).length ? ' · expiry ' + Object.keys(il.expiry).map(function (k) { return k + ' ' + il.expiry[k]; }).join(', ') : '') + (il.reason ? ' · ' + il.reason : '') + (sb.indexRefused ? ' · ' + sb.indexRefused : '') : 'not reported'),
      il && !il.built ? 'warn' : ''));
    var rc = ws.reconcile || null, u = rc && rc.underlyings, o = rc && rc.options;
    var mm = (u && u.mismatch || 0) + (o && o.mismatch || 0), bars = (u && u.bars || 0) + (o && o.bars || 0);
    /* T124: a reconcile that checked 0 bars says "nothing checked", not "no mismatch" */
    out.push(card('Reconcile', rc && (u || (o && o.bars)) ? (mm ? mm + ' mismatch' : bars ? 'no mismatch' : 'nothing checked' + (u && ist(u.at) ? ' (ran ' + ist(u.at) + ')' : '')) : 'not run yet',
      esc(rc ? 'underlyings ' + (u ? n0(u.bars) + ' bars: ' + n0(u.match) + ' match / ' + n0(u.mismatch) + ' mismatch / ' + n0(u.unverifiable) + ' unverifiable' : '—')
        + ' · options ' + (o ? n0(o.contracts) + ' contracts, ' + n0(o.bars) + ' bars: ' + n0(o.match) + ' / ' + n0(o.mismatch) + ' / ' + n0(o.unverifiable) : '—')
        + ' · index ' + n0(rc.indexDone) + ' done, ' + n0(rc.indexFailed) + ' failed' : 'after 15:35'),
      mm ? 'bad' : ''));
    return '<div class="eml-panel">' + out.join('') + '</div>';
  }

  /** T122: "Today's alert latency" box — p50 / p90 headline, n · max · over 30 s underneath.
      Source: the ema-cross latency object (S1 exposes no JSON daily-report endpoint yet — DAILY-REPORT.md is markdown
      and is never parsed). No data → "— · fills when S1's daily latency data arrives"; n < 30 → values + an "n<30 — early" tag.
      day: the server's j.day (shown so a stale day is visible). */
  /* T124 (live since S1's 20:02 restart): no latency object → "not reported"; latency sent with n = 0 → "no alerts yet today"
     (never "0 s"); the server's rule text is the detail line in both live cases. */
  var EMPTY_TODAY = '— · not reported by the server yet';
  var NONE_TODAY = '— · no alerts yet today';
  function todayBoxHtml(lat, day) {
    var s = lat && lat.stockAlerts;
    var head = '<div class="eml-k">Today\'s alert latency' + (day ? ' · ' + esc(day) : '') + '</div>';
    var rule = lat && lat.rule ? '<div class="eml-d">Rule: ' + esc(lat.rule) + '</div>' : '';
    if (!s) return '<div class="eml-today eml-empty">' + head + '<div class="eml-v">' + esc(EMPTY_TODAY) + '</div>' + rule + '</div>';
    if (!isNum(s.n) || s.n <= 0) return '<div class="eml-today eml-empty">' + head + '<div class="eml-v">' + esc(NONE_TODAY) + '</div>' + rule + '</div>';
    var early = s.n < 30 ? ' <span class="eml-early" title="fewer than 30 alerts measured — a percentile on so few is noisy">n&lt;30 — early</span>' : '';
    var o30 = isNum(lat.over30s) ? (lat.over30s > 0 ? '<span class="eml-slow">' + lat.over30s + '</span>' : String(lat.over30s)) : '—';
    return '<div class="eml-today">' + head
      + '<div class="eml-v">p50 ' + esc(sec(s.p50Sec)) + ' · p90 ' + esc(sec(s.p90Sec)) + early + '</div>'
      + '<div class="eml-d">n ' + esc(n0(s.n)) + ' · max ' + esc(sec(s.maxSec)) + ' · over 30 s ' + o30 + ' · seconds after the 5-min close (stock alerts)</div>' + rule + '</div>';
  }

  var API = { todayBoxHtml: todayBoxHtml, EMPTY_TODAY: EMPTY_TODAY, NONE_TODAY: NONE_TODAY, latencyNote: latencyNote, latencyNoteHtml: latencyNoteHtml, reconcileLine: reconcileLine, reconcileTag: reconcileTag, alertTags: alertTags, isFlagged: isFlagged, wsHealthHtml: wsHealthHtml, injectCss: injectCss };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else { root.EmaLatency = API; injectCss(); }
})(typeof window !== 'undefined' ? window : this);
