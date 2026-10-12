/* ═══════════════════════════════════════════════════════════════════════════
   sensex-failclosed — ONE reader for the SENSEX fail-closed replies (T142, docs/233 "T142 SENSEX fail-closed UI").
   <script src="/js/sensex-failclosed.js"></script> → window.SxFail ; node: require('public/js/sensex-failclosed.js')

   S1's T86–T88 (docs/198 §61-62, docs/228 T87) made the SENSEX inputs fail closed. The four shapes it sends:
     1. gamma-blast   HTTP 503 { ok:false, code:'SENSEX_INPUT_UNAVAILABLE', stale:true, reason:'SENSEX input unavailable — …' }
     2. pattern row   { inst:'SENSEX', oiAvailable:false, oiUnavailable:'SENSEX input unavailable — …' }
     3. selftest      check { key:'chainSx', status:'WARN'|'FAIL', detail:'SENSEX input unavailable — …' }
     4. position      { open:true, stale:true, status:'PRICE_STALE', staleReason:'live LTP read failed (…) — …', priceAgeMs }
   describe(x, inst) → null when the reply is NOT a fail-closed one, else
     { down:true, kind, text, tone:'warn'|'bad', ageSec }
   text is the reason AS SENT; for SENSEX it always reads "SENSEX input unavailable — <reason>" (prefixed only
   when the server's own text does not already start with it). A down reply carries NO usable number: callers
   show "—" for blast / stop / target / P&L. Every string that reaches HTML goes through esc().
   ═══════════════════════════════════════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SxFail = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var PREFIX = 'SENSEX input unavailable — ';

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  function sx(reason) {
    var r = String(reason == null || reason === '' ? 'no reason sent by the server' : reason);
    return r.indexOf(PREFIX) === 0 ? r : PREFIX + r;
  }
  function num(v) { var n = Number(v); return v != null && v !== '' && isFinite(n) ? n : null; }

  function describe(x, inst) {
    if (!x || typeof x !== 'object') return null;
    var I = String(inst || x.inst || '').toUpperCase();
    // 1. gamma-blast (or any route) 503 SENSEX_INPUT_UNAVAILABLE
    if (x.code === 'SENSEX_INPUT_UNAVAILABLE') {
      return { down: true, kind: 'input', text: sx(x.reason), tone: 'bad', ageSec: num(x.chainAgeSec) };
    }
    // 2. pattern-signals row: OI inputs absent with a reason
    if (x.oiAvailable === false && x.oiUnavailable) {
      return { down: true, kind: 'oi', text: I === 'SENSEX' ? sx(x.oiUnavailable) : String(x.oiUnavailable), tone: 'warn', ageSec: null };
    }
    // 3. selftest chainSx check: WARN (stale / undated) or FAIL (nothing held)
    if (x.key === 'chainSx' && (x.status === 'WARN' || x.status === 'FAIL')) {
      return { down: true, kind: 'selftest', text: sx(x.detail), tone: x.status === 'FAIL' ? 'bad' : 'warn', ageSec: null };
    }
    // 4. position PRICE_STALE (SENSEX /api/position, NIFTY /api/nifty/position)
    if (x.stale === true && (x.status === 'PRICE_STALE' || x.staleReason)) {
      var why = x.staleReason || 'price is stale (last stored one)';
      var age = num(x.priceAgeMs);
      return { down: true, kind: 'price', text: I === 'SENSEX' ? sx(why) : (I ? I + ' price stale — ' : 'Price stale — ') + why,
        tone: 'warn', ageSec: age === null ? null : Math.round(age / 1000) };
    }
    return null;
  }

  /* An amber (warn) or red (bad) line with the reason as sent. role=status so a reader hears it. */
  function bannerHtml(d) {
    if (!d) return '';
    var bg = d.tone === 'bad' ? 'rgba(239,68,68,.12)' : 'rgba(245,158,11,.12)';
    var fg = d.tone === 'bad' ? 'var(--red,#ef4444)' : 'var(--amber,#f59e0b)';
    return '<div class="sx-fail sx-' + esc(d.tone) + '" role="status" style="border:1px solid ' + fg + ';background:' + bg + ';color:' + fg
      + ';border-radius:8px;padding:6px 10px;margin:6px 0;font-size:12px;line-height:1.4;overflow-wrap:anywhere">⚠ ' + esc(d.text)
      + (d.ageSec != null ? ' · ' + esc(d.ageSec) + ' s old' : '') + '</div>';
  }

  /* gamma-blast reply (status + body) → what a panel may show. blast is null whenever the reply is down. */
  function gammaView(httpStatus, body) {
    var d = describe(body);
    if (d || httpStatus === 503) {
      d = d || { down: true, kind: 'input', text: sx(body && (body.reason || body.error)), tone: 'bad', ageSec: null };
      return { down: true, blast: null, score: '—', html: bannerHtml(d), text: d.text };
    }
    var s = body ? num(body.blastScore) : null;
    return { down: false, blast: s, score: s === null ? '—' : String(s), html: '', text: '' };
  }

  return { PREFIX: PREFIX, esc: esc, describe: describe, bannerHtml: bannerHtml, gammaView: gammaView };
});
