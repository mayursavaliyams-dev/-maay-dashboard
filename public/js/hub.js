/* hub.js — /hub.html?h=<id>[&tab=<page href>] (owner 26-11-2026, docs/RAIL-MERGE-RESEARCH-2026-11-26.md).
   One rail entry per group of connected pages; the members open as tabs, each one the existing page unchanged
   in a frame. The member list comes from /js/rail.js (window.agRailData: PAGES rows with a `hub` field), so the
   rail and the hub can never disagree. Remembers the last tab per hub (localStorage, may be unavailable). */
(function () {
  'use strict';
  var agc = function (tag, e, why) { if (window.agCatch) window.agCatch(tag, e, why); };
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var D = window.agRailData;
  if (!D) { $('hubNote').hidden = false; $('hubNote').textContent = 'rail.js did not load — reload the page'; return; }

  var params = new URLSearchParams(location.search);
  if (params.get('flow')) return;   // a Bot Builder chain: /js/flow-hub.js draws it (S2 29-11)
  var id = params.get('h') || '';
  var hub = D.hubs.filter(function (x) { return x.id === id; })[0];
  if (!hub) {
    $('hubTitle').textContent = 'Hub';
    $('hubNote').hidden = false;
    $('hubNote').innerHTML = 'Unknown hub "' + esc(id) + '". Hubs: ' + D.hubs.map(function (x) { return '<a href="' + esc(x.h) + '">' + esc(x.t) + '</a>'; }).join(' · ');
    return;
  }
  var members = D.pages.filter(function (p) { return p.hub === id; });
  document.title = hub.t + ' | Antigravity Pro';
  $('hubTitle').innerHTML = '<i>' + hub.i + '</i>' + esc(hub.t);

  var KEY = 'ag-hub-tab:' + id, ok = true;
  function remembered() { try { return localStorage.getItem(KEY); } catch (e) { ok = false; agc('hub.ls.get', e, 'storage blocked: the first tab opens'); return null; } }
  function remember(h) { if (!ok) return; try { localStorage.setItem(KEY, h); } catch (e) { ok = false; agc('hub.ls.set', e, 'storage blocked: the tab is not remembered'); } }

  var want = params.get('tab');
  var cur = members.filter(function (p) { return p.h === want; })[0]
    || members.filter(function (p) { return p.h === remembered(); })[0]
    || members[0];

  /* the frame fills the window below the tab bar; the page inside scrolls as it does on its own */
  function size() {
    var top = $('hubFrame').getBoundingClientRect().top;
    $('hubFrame').style.height = Math.max(320, window.innerHeight - top) + 'px';
  }

  function show(p, push) {
    cur = p;
    remember(p.h);
    $('hubFrame').src = p.h;
    $('hubOpen').href = p.h;
    /* a true double (same engine as the main page) says so — docs/PAGE-DUPLICATES-2026-11-29.md */
    var sm = p.same ? D.pages.filter(function (x) { return x.h === p.same; })[0] : null;
    $('hubNote').hidden = !sm;
    if (sm) $('hubNote').innerHTML = 'ℹ️ આ tab એ જ engine વાપરે છે જે <b>' + esc(sm.t) + ' ★</b> · same engine as the main tab — <a href="#" data-go="' + esc(sm.h) + '">' + esc(sm.t) + ' ખોલો</a>';
    $('hubTabs').querySelectorAll('.tab').forEach(function (b) {
      var on = b.getAttribute('data-h') === p.h;
      b.classList.toggle('on', on); b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    var u = new URL(location.href); u.searchParams.set('tab', p.h);
    if (push) history.replaceState(null, '', u);
    size();
  }

  $('hubTabs').innerHTML = members.map(function (p) {
    var main = hub.order && hub.order[0] === p.h;   // 29-11 A + B: the question's main page first, marked ★
    return '<button type="button" class="tab' + (main ? ' main' : '') + '" role="tab" data-h="' + esc(p.h) + '" title="' + esc((main ? 'Main page · ' : '') + (p.s || p.t)) + '">' + p.i + ' ' + esc(p.t) + (main ? ' ★' : '') + '</button>';
  }).join('');
  $('hubTabs').addEventListener('click', function (e) {
    var b = e.target && e.target.closest && e.target.closest('.tab');
    if (!b) return;
    var p = members.filter(function (x) { return x.h === b.getAttribute('data-h'); })[0];
    if (p) show(p, true);
  });
  $('hubNote').addEventListener('click', function (e) { var a = e.target.closest && e.target.closest('[data-go]'); if (!a) return; e.preventDefault(); var t = members.filter(function (x) { return x.h === a.getAttribute('data-go'); })[0]; if (t) show(t, true); });
  window.addEventListener('resize', size);
  if (cur) show(cur, !!want);
  else { $('hubNote').hidden = false; $('hubNote').textContent = 'આ hub માં કોઈ page નથી · no page in this hub'; }
})();
