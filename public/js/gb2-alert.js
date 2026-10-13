/* gb2-alert.js — sound + desktop notification when Gamma Blast v2 finds a
   score 8+ pick (index, clear direction, past warm-up). Shared by the dashboard
   and /gamma-blast.html. Off until the viewer turns it on; the choice is kept per
   browser. Two open pages do not both ring for the same pick: the last alert is
   recorded in localStorage and repeats are ignored for 5 minutes. There is no
   phone alert: Telegram was removed from the bot on 2026-09-14 at the owner's
   request. */
(function () {
  /* agCatch (PERF-DEBT T23): no catch in this file is silent. agCatch(tag, e) counts the failure in
     window.agCatch.counts and console.warns it (first time, then at most once per 10 min per tag: the
     server.js _noteCatch pattern). agCatch(tag, e, why) counts it WITHOUT a console line, only for a
     failure that is expected and harmless; `why` says so in code and is kept with the count. */
  var agCatch = window.agCatch || (function () {
    var f = function (tag, e, why) {
      var r = f.counts[tag] || (f.counts[tag] = { n: 0, last: '', why: why || null, warnedAt: 0 });
      r.n++; r.last = String((e && e.message) || e).slice(0, 200);
      if (!why && (r.n === 1 || Date.now() - r.warnedAt >= 600000) && typeof console !== 'undefined') {
        r.warnedAt = Date.now(); console.warn('[caught] ' + tag + ': ' + r.last + ' (x' + r.n + ')');
      }
    };
    f.counts = {}; window.agCatch = f; return f;
  })();
  if (window.GB2Alert) return;
  var KEY = 'gb2.alert', MIN = 8, REPEAT_MS = 5 * 60 * 1000, ctx = null, timer = null, buttons = [];
  function get(k) { try { return localStorage.getItem(k); } catch (_) { return null; } }
  function set(k, v) { try { localStorage.setItem(k, v); } catch (e) { agCatch('gb2-alert.store', e); } }
  function on() { return get(KEY) === '1'; }
  function beep() {
    try {
      ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
      [0, 0.22, 0.44].forEach(function (d, i) {
        var o = ctx.createOscillator(), g = ctx.createGain();
        o.frequency.value = [880, 1175, 1568][i]; o.type = 'sine';
        g.gain.setValueAtTime(0.0001, ctx.currentTime + d);
        g.gain.exponentialRampToValueAtTime(0.3, ctx.currentTime + d + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + d + 0.2);
        o.connect(g); g.connect(ctx.destination); o.start(ctx.currentTime + d); o.stop(ctx.currentTime + d + 0.21);
      });
    } catch (e) { agCatch('gb2-alert.beep', e); }
  }
  function paint() {
    buttons.forEach(function (b) { b.textContent = on() ? '🔔 Alert ચાલુ' : '🔕 Alert બંધ'; b.classList.toggle('on', on()); });
  }
  function check() {
    if (!on()) return;
    fetch('/api/gamma-blast/v2').then(function (r) { return r.json(); }).then(function (st) {
      var I = st.instruments || {};
      Object.keys(I).forEach(function (n) {
        var v = I[n], b = v && v.best;
        if (!b || v.warming || v.bias === 'NEUTRAL' || b.score < MIN) return;
        if (st.marketClosed) return;
        var k = n + '|' + b.strike + b.side, prev = get('gb2.last.' + n) || '';
        var parts = prev.split('@');
        if (parts[0] === k && Date.now() - Number(parts[1] || 0) < REPEAT_MS) return;
        set('gb2.last.' + n, k + '@' + Date.now());
        beep();
        /* T173: the pick named as Dhan names it — expiry is the instrument's v.expiry (gamma-blast-v2 feed.expiry) */
        var cn = window.agContract ? agContract.text({ sym: n, expiry: v.expiry, side: b.side, strike: b.strike }) : n + ' ' + b.strike + ' ' + b.side; /* contract-ok: old fallback only when contract-name.js is not on the page */
        var body = 'BUY ' + cn + ' @ ' + b.ask + ' · score ' + b.score + '/10 · ' + (b.why || []).slice(0, 3).join(' · ');
        try { if ('Notification' in window && Notification.permission === 'granted') new Notification('⚡ ' + n + ' ' + v.bias, { body: body, tag: 'gb2-' + n }); } catch (e) { agCatch('gb2-alert.desktop', e); }
        var t0 = document.title; document.title = '⚡ ' + n + ' ' + b.score + '/10'; setTimeout(function () { document.title = t0; }, 15000);
        window.dispatchEvent(new CustomEvent('gb2-alert', { detail: { inst: n, pick: b, bias: v.bias } }));
      });
    }).catch(function () {});
  }
  function toggle() {
    set(KEY, on() ? '0' : '1');
    if (on()) {
      beep();                                             // unlocks audio on this click
      try { if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission(); } catch (e) { agCatch('gb2-alert.permission', e); }
      check();
    }
    paint();
  }
  window.GB2Alert = {
    bind: function (btn) { if (!btn) return; buttons.push(btn); btn.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); toggle(); }); paint(); },
    on: on,
  };
  timer = setInterval(check, 10000); setTimeout(check, 1500);
})();
