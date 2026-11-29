/* ═══════════════════════════════════════════════════════════════════════════
   ANTIGRAVITY — Notifications: VERIFIED news only, on every page.
   Owner, 06-10-2026: "notification panal add karo · verify news ne updates karjo".

   Loaded by rail.js (like the ticker and the CSV export). A 🔔 button sits
   bottom-right with the count of new verified items; it opens a side drawer.
   /notifications.html shows the same thing full page.

   WHAT "VERIFIED" MEANS HERE — a rule, not a backtest:
     • Exchange / regulator source (NSE filing, results, insider, corporate action,
       bulk/block deal, SEBI, RBI) — the company or regulator said it itself.
     • Media story — verified only when, for the same F&O stock within 24 h,
         (a) an exchange / regulator item exists, or
         (b) at least two DIFFERENT outlets carry it (copies of the same headline
             from other feeds count; they are hidden on the News Panel).
     • Never: US law-firm ads, "top stocks to buy" list stories.
   Everything else is listed under "Unverified" and never raises the bell.
   A notification needs: verified + item score ≥ 5 + an F&O stock (or a regulator
   item naming one). Score, + / −, CALL / PUT / WAIT are the News Panel's own.
   Reads /api/news-panel and /api/alerts/inbox only. Read-only, no order code.
   ═══════════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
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
  if (window.__agNotify) return;

  var PRIMARY = { FILING: 1, RESULT: 1, INSIDER: 1, 'CORP ACTION': 1, DEAL: 1, REGULATOR: 1 };
  var MIN_SCORE = 5, WINDOW = 24 * 3600e3, PAIR_WINDOW = 12 * 3600e3;

  /* a primary item strong enough to confirm a media story: a filing the News Panel maps
     to a real catalyst class (score 6), results, insider, corporate action, a deal, or a
     regulator item naming the stock. NAV / ETF / routine certificates never confirm. */
  function strongPrimary(y) {
    if (!PRIMARY[y.kind]) return false;
    if (/\b(NAV|ETF|mutual fund|Nifty \d+|liquid|index fund)\b/i.test((y.category || '') + ' ' + (y.title || ''))) return false;
    if (y.kind === 'FILING') return (y.base || 0) >= 6;
    if (y.kind === 'REGULATOR') return (y.score || 0) >= 5;
    return true;
  }
  /* the filing must be about what the story is about — a dividend story is confirmed by a
     record-date filing, not by an unrelated allotment the same day */
  var TOPIC = [
    [/record date|dividend/i, /dividend|record date|payout/i],
    [/financial result|outcome of board|results/i, /result|q[1-4]\b|profit|revenue|earnings|pat\b|ebitda/i],
    [/board meeting/i, /board|result|dividend|fund rais|buyback|split|bonus/i],
    [/acquisition|amalgamation|merger|scheme of arrangement/i, /acqui|stake|merger|amalgamat|takeover|buy/i],
    [/allotment|preferential|qip|warrant/i, /allot|qip|preferential|warrant|fund rais|share sale/i],
    [/business update|monthly business|sales/i, /business update|sales|volume|deposits|advances|loan book|q[1-4] update|trading activity/i],
    [/order|contract|award|letter of intent/i, /order|contract|award|bags|wins/i],
    [/buy ?back/i, /buy ?back/i], [/bonus|split/i, /bonus|split/i],
    [/credit rating/i, /rating|upgrade|downgrade/i],
    [/insider|acquisition of shares|pledge|sast/i, /promoter|stake|pledge|insider|bought|sold/i],
    [/bulk|block/i, /block deal|bulk deal|stake sale|bought|sold/i]
  ];
  function sameTopic(media, prim) {
    var cat = (prim.category || '') + ' ' + (prim.kind === 'DEAL' ? 'bulk block' : prim.kind === 'INSIDER' ? 'insider' : prim.kind === 'RESULT' ? 'financial result' : prim.title || '');
    var head = media.title || '';                     // the headline only: article bodies mention everything
    for (var i = 0; i < TOPIC.length; i++) if (TOPIC[i][0].test(cat) && TOPIC[i][1].test(head)) return true;
    return prim.kind === 'REGULATOR';
  }
  /* pure: items from /api/news-panel?dups=1 → [{...item, verified, how, sources}] */
  function verify(items, now) {
    now = now || Date.now();
    var byId = {}, copies = {}, bySym = {};
    items.forEach(function (x) { byId[x.id] = x; });
    items.forEach(function (x) {
      if (x.duplicateOf) (copies[x.duplicateOf] = copies[x.duplicateOf] || []).push(x);
      var t = x.at || x.seen;
      if (now - t > WINDOW) return;
      (x.symbols || []).forEach(function (s) { (bySym[s] = bySym[s] || []).push(x); });
    });
    var out = [];
    items.forEach(function (x) {
      if (x.duplicateOf) return;
      var t = x.at || x.seen; if (now - t > WINDOW) return;
      var flags = x.flags || [], v = { verified: false, how: '', sources: [x.srcName] };
      (copies[x.id] || []).forEach(function (c) { if (v.sources.indexOf(c.srcName) < 0) v.sources.push(c.srcName); });
      if (flags.length) { v.how = 'not news: ' + flags.join(', '); }
      else if (PRIMARY[x.kind]) { v.verified = true; v.how = x.kind === 'REGULATOR' ? 'Regulator: ' + x.srcName : 'Exchange: ' + x.srcName; }
      else {
        var prim = null, outlets = v.sources.slice();
        (x.symbols || []).forEach(function (s) {
          (bySym[s] || []).forEach(function (y) {
            if (y === x || (y.flags || []).length) return;
            var ty = y.at || y.seen;
            if (!prim && strongPrimary(y) && sameTopic(x, y)) prim = y;
            if (!PRIMARY[y.kind] && !y.duplicateOf && Math.abs(ty - t) <= PAIR_WINDOW && outlets.indexOf(y.srcName) < 0) outlets.push(y.srcName);
          });
        });
        if (prim) { v.verified = true; v.how = (prim.kind === 'REGULATOR' ? 'Regulator item' : 'NSE filing') + ' on the same topic within 24 h: ' + (prim.category || prim.title || '').slice(0, 60); }
        else if (outlets.length >= 2) { v.verified = true; v.how = outlets.length + ' different outlets on this stock within 12 h: ' + outlets.slice(0, 3).join(', '); }
        else v.how = 'one outlet only (' + x.srcName + ')';
        v.sources = outlets;
      }
      if (PRIMARY[x.kind] && /\b(NAV|ETF|mutual fund|liquid|index fund)\b/i.test((x.category || '') + ' ' + (x.title || ''))) { v.verified = false; v.how = 'fund / ETF notice, not company news'; }
      var notable = v.verified && (x.score || 0) >= MIN_SCORE && ((x.symbols || []).length > 0) && (x.fo || x.kind === 'REGULATOR');
      out.push(Object.assign({}, x, { verified: v.verified, how: v.how, sources: v.sources, notable: notable }));
    });
    return out.sort(function (a, b) { return (b.at || b.seen) - (a.at || a.seen); });
  }

  /* ── state ───────────────────────────────────────────────────────────────── */
  var S = { list: [], stocks: {}, system: [], loadedAt: 0, error: null, tab: 'verified', timer: null };
  function ls(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (_) { return null; } }
  function seenAt() { return Number(ls('ag-notify-seen') || 0); }
  function unread() { var s = seenAt(); return S.list.filter(function (x) { return x.notable && (x.seen || x.at) > s; }).length; }

  function load() {
    return Promise.all([
      fetch('/api/news-panel?dups=1&min=3&limit=500', { credentials: 'same-origin' }).then(function (r) { return r.json(); }),
      fetch('/api/alerts/inbox?limit=25', { credentials: 'same-origin' }).then(function (r) { return r.json(); }).catch(function () { return { rows: [] }; })
    ]).then(function (res) {
      var np = res[0] || {}, before = {};
      S.list.forEach(function (x) { before[x.id] = 1; });
      var first = !S.loadedAt;
      S.list = verify(np.items || [], np.now || Date.now());
      S.stocks = {}; (np.stocks || []).forEach(function (s) { S.stocks[s.symbol] = s; });
      var sysBefore = {}; (S.system || []).forEach(function (r) { sysBefore[r.id + '|' + r.at] = 1; });
      S.system = ((res[1] || {}).rows || []).filter(function (r) { return !r.stale; });
      /* owner 29-11-2026: proven impact-chain alerts also raise a browser notification (when enabled) */
      if (!first) S.system.forEach(function (r) { if ((r.kind === 'impact-chain' || r.kind === 'chart-alert') && !sysBefore[r.id + '|' + r.at]) desktopSystem(r); });   /* 29-11: the owner's chart alerts (Pro Chart) too */
      S.loadedAt = Date.now(); S.error = null;
      if (!first) S.list.forEach(function (x) { if (x.notable && !before[x.id]) desktop(x); });
      paint();
    }).catch(function (e) { S.error = e.message; paint(); });
  }
  function desktopSystem(r) {
    if (ls('ag-notify-desktop') !== '1' || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    try { new Notification(String(r.title || 'Impact chain'), { body: String(r.body || '').split(String.fromCharCode(10)).slice(0, 3).join(String.fromCharCode(10)), tag: r.id }); } catch (e) { agCatch('notify.desktopSystem', e); }
  }
  function desktop(x) {
    if (ls('ag-notify-desktop') !== '1' || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    try { new Notification((x.symbols || []).join(', ') + '  ' + x.score + '/10 ' + x.sign + ' ' + x.side, { body: x.title + '\n' + x.how, tag: x.id }); } catch (e) { agCatch('notify.desktop', e); }
  }

  /* ── rendering ───────────────────────────────────────────────────────────── */
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function hm(t) { return new Date(t).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' }); }
  function ago(t) { var m = Math.round((Date.now() - t) / 60000); return m < 60 ? m + ' min ago' : Math.round(m / 60) + ' h ago'; }
  function sideCls(s) { return s === 'CALL' ? 'c' : s === 'PUT' ? 'p' : 'w'; }
  function card(x) {
    var t = x.at || x.seen, st = (x.symbols || []).map(function (s) { return S.stocks[s]; }).filter(Boolean)[0];
    return '<div class="agn-card' + (x.notable && (x.seen || x.at) > seenAt() ? ' new' : '') + '">'
      + '<div class="agn-top"><span class="agn-sym">' + esc((x.symbols || []).join(', ') || x.company || '—') + '</span>'
      + '<span class="agn-score">' + esc(x.score) + '/10</span><span class="agn-sign">' + esc(x.sign) + '</span>'
      + '<span class="agn-side ' + sideCls(x.side) + '">' + esc(x.side) + '</span>'
      + '<span class="agn-time" title="' + esc(new Date(t).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })) + '">' + hm(t) + ' · ' + ago(t) + '</span></div>'
      + '<div class="agn-title">' + (x.link ? '<a href="' + esc(x.link) + '" target="_blank" rel="noopener">' + esc(x.title) + '</a>' : esc(x.title)) + '</div>'
      + '<div class="agn-how ' + (x.verified ? 'ok' : 'no') + '">' + (x.verified ? '✔ VERIFIED · ' : '✖ NOT VERIFIED · ') + esc(x.how) + '</div>'
      + (st ? '<div class="agn-stock">Stock, last 24 h: ' + esc(st.score) + '/10 ' + esc(st.sign) + ' ' + esc(st.side) + ' · ' + esc(st.items) + ' items · ' + esc((st.kinds || []).join(', ')) + '</div>' : '')
      + '</div>';
  }
  function bodyHtml(full) {
    var ver = S.list.filter(function (x) { return x.notable; });
    var unv = S.list.filter(function (x) { return !x.verified && (x.score || 0) >= MIN_SCORE && (x.symbols || []).length; });
    var tabs = [['verified', 'Verified (' + ver.length + ')'], ['unverified', 'Unverified (' + unv.length + ')'], ['system', 'System (' + S.system.length + ')']];
    var h = '<div class="agn-tabs">' + tabs.map(function (t) { return '<button data-tab="' + t[0] + '" class="' + (S.tab === t[0] ? 'on' : '') + '">' + t[1] + '</button>'; }).join('') + '</div>';
    var rows = S.tab === 'verified' ? ver : S.tab === 'unverified' ? unv : null;
    if (S.error) h += '<div class="agn-empty">Could not read the news: ' + esc(S.error) + '</div>';
    else if (!S.loadedAt) h += '<div class="agn-empty">Loading…</div>';
    else if (rows) h += rows.length ? rows.slice(0, full ? 300 : 80).map(card).join('') : '<div class="agn-empty">' + (S.tab === 'verified' ? 'No verified F&O news with score 5+ in the last 24 h.' : 'Nothing unverified with score 5+.') + '</div>';
    else h += S.system.length ? S.system.map(function (r) { return '<div class="agn-card"><div class="agn-top"><span class="agn-sym">' + esc(r.kind) + '</span><span class="agn-time">' + hm(new Date(r.at).getTime()) + ' · ' + ago(new Date(r.at).getTime()) + '</span></div><div class="agn-title">' + esc(r.title) + '</div><div class="agn-stock">' + esc(String(r.body || '').split('\n')[0]) + '</div></div>'; }).join('') : '<div class="agn-empty">No open system alerts.</div>';
    h += '<div class="agn-rule">Verified = NSE / regulator source, or a media story confirmed by an NSE filing on the same topic or by 2+ different outlets in 24 h. Score, + / −, CALL / PUT / WAIT come from the News Panel rule. A rule, not a backtest — research only, not advice.</div>';
    return h;
  }
  function wire(root) {
    root.querySelectorAll('.agn-tabs button').forEach(function (b) { b.addEventListener('click', function () { S.tab = b.getAttribute('data-tab'); paint(); }); });
  }
  var mounts = [];
  function paint() {
    var n = unread(), bell = document.getElementById('agn-bell');
    if (bell) { bell.innerHTML = '🔔' + (n ? '<b>' + (n > 99 ? '99+' : n) + '</b>' : ''); bell.title = n + ' new verified news'; }
    var d = document.getElementById('agn-drawer');
    if (d) { var b = d.querySelector('.agn-body'); b.innerHTML = bodyHtml(false); wire(b); paintHead(d); }
    mounts.forEach(function (m) { m.innerHTML = bodyHtml(true); wire(m); });
  }
  function paintHead(d) {
    var on = ls('ag-notify-desktop') === '1' && typeof Notification !== 'undefined' && Notification.permission === 'granted';
    d.querySelector('.agn-meta').textContent = S.loadedAt ? 'updated ' + hm(S.loadedAt) : '';
    d.querySelector('[data-act=desk]').textContent = 'Desktop alerts: ' + (on ? 'ON' : 'OFF');
  }

  function css() {
    var s = document.createElement('style');
    s.textContent =
      '#agn-bell{position:fixed;right:104px;bottom:16px;z-index:2147483000;background:#111827;color:#fff;border:1px solid #374151;border-radius:18px;padding:6px 12px;font:600 14px system-ui,Segoe UI,sans-serif;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.35)}'
      + '#agn-bell b{margin-left:6px;background:#dc2626;color:#fff;border-radius:10px;padding:0 6px;font-size:12px}'
      + '#agn-drawer{position:fixed;top:0;right:0;height:100vh;width:min(440px,100vw);z-index:2147483002;background:#0b1220;color:#e5e7eb;border-left:1px solid #374151;box-shadow:-10px 0 30px rgba(0,0,0,.5);display:flex;flex-direction:column;font:13px system-ui,Segoe UI,sans-serif}'
      + '#agn-drawer .agn-head{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid #1f2937}'
      + '#agn-drawer .agn-head h3{margin:0;font-size:15px;flex:1}#agn-drawer .agn-meta{color:#9ca3af;font-size:11px}'
      + '#agn-drawer .agn-head button,#agn-drawer .agn-foot button{background:#1f2937;color:#e5e7eb;border:1px solid #374151;border-radius:6px;padding:4px 8px;font:inherit;cursor:pointer}'
      + '#agn-drawer .agn-body{overflow:auto;flex:1;padding:8px 10px}#agn-drawer .agn-foot{display:flex;gap:6px;flex-wrap:wrap;padding:8px 10px;border-top:1px solid #1f2937}'
      + '.agn-tabs{display:flex;gap:6px;margin:2px 0 8px}.agn-tabs button{flex:1;background:#111827;color:#9ca3af;border:1px solid #374151;border-radius:6px;padding:5px;font:600 12px system-ui,sans-serif;cursor:pointer}.agn-tabs button.on{color:#fff;border-color:#1f6feb;background:#1f6feb22}'
      + '.agn-card{border:1px solid #1f2937;border-radius:8px;padding:8px 10px;margin-bottom:8px;background:#0f172a}.agn-card.new{border-color:#1f6feb}'
      + '.agn-top{display:flex;gap:6px;align-items:center;flex-wrap:wrap}.agn-sym{font-weight:700;color:#fff}.agn-score{font-weight:700}.agn-sign{font-weight:700}'
      + '.agn-side{font-size:11px;font-weight:700;border-radius:4px;padding:1px 6px}.agn-side.c{background:#14532d;color:#86efac}.agn-side.p{background:#7f1d1d;color:#fca5a5}.agn-side.w{background:#374151;color:#d1d5db}'
      + '.agn-time{margin-left:auto;color:#9ca3af;font-size:11px}.agn-title{margin:5px 0 4px;line-height:1.35}.agn-title a{color:#bfdbfe;text-decoration:none}.agn-title a:hover{text-decoration:underline}'
      + '.agn-how{font-size:11px}.agn-how.ok{color:#86efac}.agn-how.no{color:#fca5a5}.agn-stock{font-size:11px;color:#9ca3af;margin-top:3px}'
      + '.agn-empty{color:#9ca3af;padding:16px 4px}.agn-rule{color:#6b7280;font-size:11px;margin:10px 2px 4px;line-height:1.4}'
      + '@media print{#agn-bell,#agn-drawer{display:none!important}}';
    document.head.appendChild(s);
  }
  function openDrawer() {
    if (document.getElementById('agn-drawer')) return closeDrawer();
    var d = document.createElement('div'); d.id = 'agn-drawer';
    d.innerHTML = '<div class="agn-head"><h3>🔔 Notifications · verified news</h3><span class="agn-meta"></span><button data-act="close" title="Close">✕</button></div>'
      + '<div class="agn-body"></div>'
      + '<div class="agn-foot"><button data-act="read">Mark all read</button><button data-act="desk">Desktop alerts: OFF</button><button data-act="page">Open full page</button><button data-act="now">Refresh</button></div>';
    document.body.appendChild(d);
    d.querySelector('[data-act=close]').onclick = closeDrawer;
    d.querySelector('[data-act=read]').onclick = function () { ls('ag-notify-seen', String(Date.now())); paint(); };
    d.querySelector('[data-act=page]').onclick = function () { location.href = '/notifications.html'; };
    d.querySelector('[data-act=now]').onclick = load;
    d.querySelector('[data-act=desk]').onclick = function () {
      if (typeof Notification === 'undefined') return;
      if (ls('ag-notify-desktop') === '1') { ls('ag-notify-desktop', '0'); paint(); return; }
      Notification.requestPermission().then(function (p) { ls('ag-notify-desktop', p === 'granted' ? '1' : '0'); paint(); });
    };
    paint(); schedule();
  }
  function closeDrawer() { var d = document.getElementById('agn-drawer'); if (d) d.remove(); schedule(); }
  function schedule() {
    clearTimeout(S.timer);
    var fast = document.getElementById('agn-drawer') || mounts.length;
    S.timer = setTimeout(function () { if (document.visibilityState !== 'hidden') load().then(schedule); else schedule(); }, fast ? 45e3 : 120e3);
  }
  function init() {
    if (document.getElementById('agn-bell')) return;
    css();
    var b = document.createElement('button'); b.id = 'agn-bell'; b.type = 'button'; b.textContent = '🔔';
    b.addEventListener('click', openDrawer);
    document.body.appendChild(b);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeDrawer(); });
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && Date.now() - S.loadedAt > 60e3) load(); });
    load().then(schedule);
  }

  window.__agNotify = {
    verify: verify,
    state: function () { return S; },
    mount: function (el) { if (typeof el === 'string') el = document.querySelector(el); if (el) { mounts.push(el); paint(); schedule(); } },
    refresh: load
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
