/* ═══════════════════════════════════════════════════════════════════════════
   AgeChip — the age / STALE / computing… chip for S1's cached slow routes (T143, docs/233 §T143).

   S1's T40 (route-snapshot.js) serves /api/regime, /api/event-filter, /api/confirmed-signals,
   /api/gamma-blast/detect, /api/opt-at-low/accuracy and /api/ami-signals/build-symbols from the
   LAST COMPUTED result, stamped with
       computedAt (ISO) · ageSec · stale · snapshot{maxAgeSec, refreshing, …}
   and answers 202 {ok:false, pending:true, reason:'COMPUTING', <empty containers>} while the
   FIRST computation is still running (503 COMPUTE_FAILED when it failed with nothing to show).

   This file turns THAT PAYLOAD into a chip, and never shows data without its age:
     · 200 with an age      → "computed 42 s ago" (tooltip "as of HH:MM:SS IST"); amber
                              "STALE · computed 3 min ago" when the payload says stale:true, or
                              once the age passes the payload's own snapshot.maxAgeSec;
     · 200 with NO age      → not usable: "age unknown — not shown" (the page shows no data);
     · 202 / pending:true   → "computing…"; re-asks at most once per 10 s, waits while the tab is
                              hidden, and after 6 re-asks stops and shows "still computing — retry"
                              (a button; one GET when pressed);
     · 503 / network error  → "not computed — <reason>"; the page shows no data.
   The empty containers a 202 carries are NEVER rendered as "no rows": usable is false.

   Use (browser):  <script src="/js/age-chip.js"></script>
     var L = AgeChip.loader(url, { chip: hostOrId | after: elOrId, onResult: fn(res) });
     L.load().then(function (res) { if (res.usable) render(res.payload); else showState(res); });
       res = { state: 'fresh'|'stale'|'pending'|'stuck'|'failed'|'noage', usable, status, payload, text }
       onResult(res) runs after a re-ask the loader made by itself (the 10 s retry), so the page repaints.
     AgeChip.describe(payload, status)  → { state, usable, text, title }   (pure; no DOM)
     AgeChip.fmtAge(sec) · AgeChip.asOf(iso) · AgeChip.compact(res)        → strings
   No silent catch: every failure is counted through window.agCatch (PERF-DEBT T23) and returned
   to the page as state 'failed' with its reason.
   ═══════════════════════════════════════════════════════════════════════════ */
(function (root) {
  'use strict';

  var MIN_RETRY_MS = 10000;   // owner rule: a pending route is re-asked at most once per 10 s
  var MAX_RETRIES = 6;        // ≈ 1 min of re-asks; the server's own hard timeout is 45-60 s

  var agCatch = root.agCatch || (function () {
    var f = function (tag, e, why) {
      var r = f.counts[tag] || (f.counts[tag] = { n: 0, last: '', why: why || null, warnedAt: 0 });
      r.n++; r.last = String((e && e.message) || e).slice(0, 200);
      if (!why && (r.n === 1 || Date.now() - r.warnedAt >= 600000) && typeof console !== 'undefined') {
        r.warnedAt = Date.now(); console.warn('[caught] ' + tag + ': ' + r.last + ' (x' + r.n + ')');
      }
    };
    f.counts = {}; root.agCatch = f; return f;
  })();

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function num(v) { return (typeof v === 'number' && isFinite(v)) ? v : null; }

  /** 42 → "42 s" · 300 → "5 min" · 7500 → "2 h 5 min" · 100000 → "1 d 3 h"; null/NaN → null. */
  function fmtAge(sec) {
    var s = num(sec);
    if (s === null) return null;
    if (s < 0) s = 0;
    if (s < 90) return Math.round(s) + ' s';
    if (s < 3600) return Math.round(s / 60) + ' min';
    if (s < 86400) { var h = Math.floor(s / 3600); return h + ' h ' + Math.floor((s - h * 3600) / 60) + ' min'; }
    var d = Math.floor(s / 86400);
    return d + ' d ' + Math.floor((s - d * 86400) / 3600) + ' h';
  }

  /** ISO → "HH:MM:SS" in IST; null when it does not parse. */
  function asOf(iso) {
    if (typeof iso !== 'string' || !iso) return null;
    var t = Date.parse(iso);
    if (!isFinite(t)) return null;
    var ist = new Date(t + 330 * 60000);   // IST = UTC+5:30, no DST — no locale dependency
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return p(ist.getUTCHours()) + ':' + p(ist.getUTCMinutes()) + ':' + p(ist.getUTCSeconds());
  }

  function maxAgeOf(p) {
    if (!p || typeof p !== 'object') return null;
    return num(p.snapshot && p.snapshot.maxAgeSec) !== null ? p.snapshot.maxAgeSec : num(p.maxAgeSec);
  }

  /** The age a payload carries, aged on by `elapsedSec` since it arrived. null = no age in the payload. */
  function ageOf(p, elapsedSec, nowMs) {
    if (!p || typeof p !== 'object') return null;
    var a = num(p.ageSec);
    if (a !== null) return a + (num(elapsedSec) || 0);
    if (typeof p.computedAt === 'string' && isFinite(Date.parse(p.computedAt))) {
      return Math.max(0, ((nowMs == null ? Date.now() : nowMs) - Date.parse(p.computedAt)) / 1000);
    }
    return null;
  }

  /**
   * Pure: payload + HTTP status → { state, usable, text, title }.
   * opts.elapsedSec ages a stored payload; opts.retry / opts.maxRetries / opts.stuck describe a pending loader.
   */
  function describe(p, status, opts) {
    var o = opts || {};
    var st = num(status);
    if (st === 202 || (p && p.pending === true)) {
      if (o.stuck) {
        return { state: 'stuck', usable: false, text: 'still computing — retry',
          title: 'The server is still computing its FIRST answer after ' + (o.maxRetries || MAX_RETRIES) + ' re-asks (one per 10 s). Nothing has been computed yet — this is not an empty answer. Press retry to ask once more.' };
      }
      return { state: 'pending', usable: false, text: 'computing…',
        title: ((p && p.detail) ? 'Server says: ' + p.detail + '\n\n' : '')
          + 'Nothing has been computed yet — this is NOT an empty answer. Asking again in 10 s'
          + (o.retry ? ' (re-ask ' + o.retry + ' of ' + (o.maxRetries || MAX_RETRIES) + ')' : '') + '; paused while this tab is hidden.' };
    }
    if (!p || typeof p !== 'object') {
      return { state: 'failed', usable: false, text: 'not computed — no answer',
        title: 'The route did not answer' + (st ? ' (HTTP ' + st + ')' : '') + '. Nothing is shown rather than an old or empty answer.' };
    }
    if ((st !== null && st >= 400) || p.reason === 'COMPUTE_FAILED') {
      var why = p.error || p.reason || ('HTTP ' + st);
      return { state: 'failed', usable: false, text: 'not computed — ' + String(why).slice(0, 60),
        title: (p.detail ? p.detail + '\n\n' : '') + 'Reason: ' + why + '. Nothing is shown rather than an old or empty answer.' };
    }
    var age = ageOf(p, o.elapsedSec, o.nowMs);
    if (age === null) {
      return { state: 'noage', usable: false, text: 'age unknown — not shown',
        title: 'This answer carries no computedAt / ageSec, so how old it is cannot be told. It is not shown (owner rule: never old data without its age).' };
    }
    var max = maxAgeOf(p);
    var stale = p.stale === true || (max !== null && age > max);
    var at = asOf(p.computedAt);
    var title = (at ? 'As of ' + at + ' IST' : 'Computed time not sent') + ' — computed ' + fmtAge(age) + ' ago.'
      + (max !== null ? '\nThe server marks it STALE after ' + fmtAge(max) + '.' : '')
      + (p.snapshot && p.snapshot.refreshing ? '\nA refresh is running on the server now.' : '')
      + (stale ? '\nSTALE: older than the server\'s own limit — a refresh was asked for; numbers below are from ' + (at || 'then') + '.' : '')
      + '\n\ncomputedAt / ageSec / stale come from the payload (T40).';
    return { state: stale ? 'stale' : 'fresh', usable: true, ageSec: age,
      text: (stale ? 'STALE · computed ' : 'computed ') + fmtAge(age) + ' ago', title: title };
  }

  function chipHtml(d) {
    if (!d) return '';
    var btn = d.state === 'stuck' ? ' <button type="button" class="age-chip-retry" data-age-retry="1">retry</button>' : '';
    var text = d.state === 'stuck' ? 'still computing —' : d.text;
    return '<span class="age-chip age-chip--' + d.state + '" data-age-state="' + d.state + '" title="' + esc(d.title) + '">'
      + esc(text) + btn + '</span>';
  }

  /** Short form for a tight row: "42 s" / "STALE 3 min" / "computing…" / "—". */
  function compact(res) {
    if (!res) return '—';
    if (res.state === 'fresh') return fmtAge(res.ageSec);
    if (res.state === 'stale') return 'STALE ' + fmtAge(res.ageSec);
    if (res.state === 'pending' || res.state === 'stuck') return 'computing…';
    return '—';
  }

  var CSS =
    '.age-chip{display:inline-flex;align-items:center;gap:4px;font:600 10px/1.3 var(--font-ui,system-ui,sans-serif);letter-spacing:.02em;' +
    'padding:2px 7px;border-radius:999px;border:1px solid;white-space:normal;overflow-wrap:anywhere;max-width:100%;box-sizing:border-box;vertical-align:middle;cursor:help;margin:0 4px;text-transform:none}' +
    '.age-chip--fresh{color:var(--muted,#9aa4b2);border-color:var(--border,rgba(154,164,178,.4));background:transparent}' +
    '.age-chip--stale,.age-chip--noage,.age-chip--stuck{color:var(--amber,#f0b429);border-color:var(--amber-line,rgba(240,180,41,.55));background:var(--amber-dim,rgba(240,180,41,.12))}' +
    '.age-chip--pending{color:var(--blue,#58a6ff);border-color:var(--blue-line,rgba(88,166,255,.45));background:transparent}' +
    '.age-chip--failed{color:var(--red,#f85149);border-color:var(--red-line,rgba(248,81,73,.45));background:transparent}' +
    '.age-chip-retry{font:inherit;color:inherit;background:transparent;border:1px solid currentColor;border-radius:999px;padding:0 6px;cursor:pointer}' +
    '.age-chip-slot:empty{display:none}';

  function hasDoc() { return typeof document !== 'undefined' && document && typeof document.createElement === 'function'; }
  function ensureCss() {
    if (!hasDoc() || document.getElementById('age-chip-css')) return;
    var st = document.createElement('style');
    st.id = 'age-chip-css';
    st.textContent = CSS;
    (document.head || document.documentElement).appendChild(st);
  }
  function elOf(x) {
    if (!hasDoc() || !x) return null;
    return typeof x === 'string' ? document.getElementById(x.charAt(0) === '#' ? x.slice(1) : x) : x;
  }

  /** The slot for a loader: inside host (at the end) or after el (after any other *-chip-slot run). */
  function slotFor(o) {
    if (!hasDoc()) return null;
    var host = elOf(o.chip), slot = null, i;
    if (host) {
      for (i = 0; i < host.children.length; i++) if (host.children[i].className === 'age-chip-slot') return host.children[i];
      slot = document.createElement('span'); slot.className = 'age-chip-slot'; host.appendChild(slot); return slot;
    }
    var el = elOf(o.after);
    if (!el || !el.parentNode) return null;
    var last = el, n = el.nextElementSibling;
    while (n && /-chip-slot$/.test(n.className || '')) {
      if (n.className === 'age-chip-slot') return n;
      last = n; n = n.nextElementSibling;
    }
    slot = document.createElement('span'); slot.className = 'age-chip-slot';
    el.parentNode.insertBefore(slot, last.nextSibling);
    return slot;
  }

  var LIVE = [];   // loaders whose chip ages on screen (one shared 10 s repaint, skipped while hidden)
  var liveTimer = null;
  function startLiveTick() {
    if (liveTimer !== null || typeof setInterval !== 'function' || !hasDoc()) return;
    liveTimer = setInterval(function () {
      if (document.hidden) return;
      for (var i = 0; i < LIVE.length; i++) LIVE[i].repaint();
    }, MIN_RETRY_MS);
  }

  /**
   * A loader for one cached route. opts: chip | after (where the chip goes), onResult(res),
   * and for tests: fetch, setTimeout, clearTimeout, now, doc, live (false = no shared repaint).
   */
  function loader(url, opts) {
    var o = opts || {};
    var F = o.fetch || (typeof fetch === 'function' ? fetch.bind(root) : null);
    var sT = o.setTimeout || setTimeout, cT = o.clearTimeout || clearTimeout;
    var now = o.now || Date.now;
    var doc = o.doc || (hasDoc() ? document : null);
    var maxRetries = o.maxRetries || MAX_RETRIES;
    var S = { last: null, recvAt: 0, lastAttemptAt: -Infinity, pending: false, retries: 0, stuck: false,
      timer: null, waitVisible: false, inflight: null, fetches: 0 };

    function resOf(payload, status) {
      var d = describe(payload, status, { elapsedSec: (now() - S.recvAt) / 1000, nowMs: now(), retry: S.retries, maxRetries: maxRetries, stuck: S.stuck });
      return { state: d.state, usable: d.usable, status: status, payload: payload, text: d.text, title: d.title, ageSec: d.ageSec == null ? null : d.ageSec, url: url };
    }

    function paint(res) {
      if (!o.chip && !o.after) return;
      var slot = slotFor(o);
      if (!slot) return;
      ensureCss();
      slot.innerHTML = chipHtml(res);
      slot.onclick = function (ev) {
        var t = ev && ev.target;
        if (t && t.getAttribute && t.getAttribute('data-age-retry')) api.retry();
      };
    }

    function schedule() {
      if (S.timer !== null) { cT(S.timer); S.timer = null; }
      if (!S.pending || S.stuck) return;
      var wait = Math.max(0, S.lastAttemptAt + MIN_RETRY_MS - now());
      S.timer = sT(function () {
        S.timer = null;
        if (doc && doc.hidden) { S.waitVisible = true; return; }   // back off: no re-ask while nobody looks
        run(true);
      }, wait);
    }

    if (doc && typeof doc.addEventListener === 'function') {
      doc.addEventListener('visibilitychange', function () {
        if (!doc.hidden && S.waitVisible) { S.waitVisible = false; schedule(); }
      });
    }

    function settle(payload, status, auto) {
      S.last = { payload: payload, status: status };
      S.recvAt = now();
      var pend = status === 202 || (payload && payload.pending === true);
      if (pend) {
        if (S.pending) S.retries++;
        S.pending = true;
        if (S.retries >= maxRetries) S.stuck = true;
      } else { S.pending = false; S.retries = 0; S.stuck = false; }
      var res = resOf(payload, status);
      paint(res);
      if (res.usable && LIVE.indexOf(api) < 0 && o.live !== false) { LIVE.push(api); startLiveTick(); }
      schedule();
      if (auto && typeof o.onResult === 'function') o.onResult(res);
      return res;
    }

    function run(auto) {
      if (S.inflight) return S.inflight;
      if (!F) return Promise.resolve(settle(null, 0, auto));
      S.lastAttemptAt = now();
      S.fetches++;
      var status = 0;
      S.inflight = Promise.resolve().then(function () { return F(url, { cache: 'no-store' }); })
        .then(function (r) {
          status = r.status;
          return r.json().then(null, function (e) { agCatch('age-chip.json ' + url, e, 'unreadable body → shown as not computed'); return null; });
        }, function (e) { agCatch('age-chip.fetch ' + url, e, 'route unreachable → shown as not computed'); return null; })
        .then(function (payload) { S.inflight = null; return settle(payload, status, auto); });
      return S.inflight;
    }

    var api = {
      /** One read. While the route is PENDING, calls inside 10 s of the last ask (or after the cap) do not fetch. */
      load: function () {
        if (S.pending && (S.stuck || now() - S.lastAttemptAt < MIN_RETRY_MS)) {
          var r = resOf(S.last.payload, S.last.status); r.skipped = true; return Promise.resolve(r);
        }
        return run(false);
      },
      /** The "retry" button: one more GET, and a fresh run of up to 6 re-asks. */
      retry: function () { S.stuck = false; S.retries = 0; S.lastAttemptAt = -Infinity; return run(true); },
      /** Re-paint the chip with the age moved on (shared 10 s tick). */
      repaint: function () { if (S.last && !S.pending) paint(resOf(S.last.payload, S.last.status)); },
      state: function () { return { pending: S.pending, retries: S.retries, stuck: S.stuck, fetches: S.fetches, timer: S.timer !== null, waitVisible: S.waitVisible }; }
    };
    return api;
  }

  ensureCss();
  var API = { fmtAge: fmtAge, asOf: asOf, describe: describe, chipHtml: chipHtml, compact: compact, loader: loader,
    MIN_RETRY_MS: MIN_RETRY_MS, MAX_RETRIES: MAX_RETRIES };
  root.AgeChip = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
