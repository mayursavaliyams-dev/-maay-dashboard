/* ═══════════════════════════════════════════════════════════════════════════
   news-chip.js — Dhan F&O News next to every stock symbol (owner 27-11-2026:
   "Dhan ni news badhi panel ma show thavi joie, jya eni jarur che").

   Loaded once by rail.js on every page. It reads the static snapshot
   /dhan-news.json (tools/dhan-news.js, refreshed every minute in market hours,
   0 broker calls from the browser) and:
     • decorates every shared stock link (agLinks.stock → a[data-aglink] with
       href /stock.html?q=SYM) with a 📰 chip — green positive, red negative,
       grey neutral — whose tooltip is the latest headline and date;
     • exposes window.agNews.chip(sym) / .latest(sym) for pages that print a
       symbol as plain text.
   Only news from the last 3 calendar days count (older news is not "fresh").
   INFO_ONLY. Never fetches anything but the snapshot; a missing snapshot = no chips.
   ═══════════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  if (window.agNews) return;
  var BY = {}, LOADED = false, AT = 0, DAYS = 3;
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var cut = function () { var d = new Date(Date.now() + 330 * 60e3 - DAYS * 864e5); return d.toISOString().slice(0, 10); };

  function css() {
    if (document.getElementById('ag-news-css')) return;
    var s = document.createElement('style'); s.id = 'ag-news-css';
    s.textContent = '.ag-news{display:inline-block;margin-left:4px;padding:0 4px;border-radius:999px;font-size:10px;line-height:15px;' +
      'border:1px solid var(--line,#8884);color:var(--muted,#888);cursor:help;vertical-align:middle;text-decoration:none}' +
      '.ag-news.p{color:var(--up-text,#16a34a);border-color:var(--green-line,#16a34a88)}' +
      '.ag-news.n{color:var(--down-text,#dc2626);border-color:var(--red-line,#dc262688)}';
    document.head.appendChild(s);
  }

  function load() {
    return fetch('/dhan-news.json', { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      var m = {}, from = cut();
      ((j && j.rows) || []).forEach(function (r) {
        if (!r.fno || String(r.d || '').slice(0, 10) < from) return;
        var o = m[r.fno] || (m[r.fno] = { n: 0, p: 0, ng: 0, last: null });
        o.n++; if (r.s === 'positive') o.p++; else if (r.s === 'negative') o.ng++;
        if (!o.last || String(r.d) + String(r.f) > String(o.last.d) + String(o.last.f)) o.last = r;
      });
      BY = m; LOADED = true; AT = Date.now();
      var old = document.querySelectorAll('td > [data-agnews], .sym > [data-agnews], [data-sym] > [data-agnews]');
      for (var k = 0; k < old.length; k++) old[k].parentNode.removeChild(old[k]);   // fresh news → redraw cell chips
      decorate(true);
    }).catch(function () { LOADED = true; });
  }

  function latest(sym) { return BY[String(sym || '').trim().toUpperCase()] || null; }
  function chip(sym) {
    var o = latest(sym); if (!o) return '';
    var l = o.last, cls = l.s === 'positive' ? 'p' : l.s === 'negative' ? 'n' : '';
    var tip = String(l.d || '').slice(0, 10).split('-').reverse().join('-') + ' · ' + (l.s || 'neutral') + ' · ' + l.h +
      (o.n > 1 ? '  (+' + (o.n - 1) + ' more in ' + DAYS + ' days)' : '');
    return '<a class="ag-news ' + cls + '" data-agnews="' + esc(sym) + '" href="/dhan-news.html?q=' + encodeURIComponent(sym) + '" title="' + esc(tip) + '">📰' + (o.n > 1 ? o.n : '') + '</a>';
  }

  var pending = false;
  function decorate(force) {
    if (!LOADED) return;
    var links = document.querySelectorAll('a[data-aglink][href^="/stock.html?q="]');
    for (var i = 0; i < links.length; i++) {
      var a = links[i], sym = decodeURIComponent((a.getAttribute('href').split('q=')[1] || '').split('&')[0]);
      var next = a.nextElementSibling, has = next && next.hasAttribute && next.hasAttribute('data-agnews');
      if (has && !force) continue;
      if (has) next.parentNode.removeChild(next);
      var h = chip(sym); if (h) a.insertAdjacentHTML('afterend', h);
    }
    cells();
  }
  /* 28-11: pages that print the symbol as plain text (LIVE EDGE, Watchlist 2940, EMA, IV·OI·EMA, 2X, Blast,
     Alerts…). Only the first three cells of a table row and elements marked .sym/[data-sym] are looked at;
     the cell's FIRST word must be a stock that has fresh news, and the cell must be short (a symbol or a
     contract name, not a sentence). News pages themselves are skipped. */
  var SKIP = /\/(dhan-news|news-map|news-panel|news-radar|all-stock-news|news-ai|event-board)\.html$/;
  function cells() {
    if (SKIP.test(location.pathname) || !Object.keys(BY).length) return;
    var els = document.querySelectorAll('tr > td:nth-child(-n+3), .sym, [data-sym]');
    for (var i = 0; i < els.length && i < 6000; i++) {
      var el = els[i];
      if (/^(TR|TBODY|THEAD|TABLE)$/.test(el.tagName)) continue;     // a row carrying data-sym: its cell gets the chip
      var host = el.closest('td') || el;                              // a .sym inside a td: one chip per cell
      if (host.querySelector('[data-agnews]') || el.closest('[data-agnews]')) continue;
      var t = (el.textContent || '').trim(); if (!t || t.length > 80) continue;
      /* the first TEXT NODE, not textContent: "APLAPOLLO" + "Capital Goods" in two spans read as one word otherwise */
      var tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), tn, first = '';
      while ((tn = tw.nextNode())) { if (tn.nodeValue.trim()) { first = tn.nodeValue.trim(); break; } }
      var w = first.split(/[\s·|,]+/)[0].toUpperCase().replace(/[^A-Z0-9&-]/g, '');
      if (!w || !BY[w]) continue;
      var h = chip(w); if (h) el.insertAdjacentHTML('beforeend', h);
    }
  }
  function schedule() { if (pending) return; pending = true; setTimeout(function () { pending = false; decorate(false); }, 600); }

  window.agNews = { chip: chip, latest: latest, refresh: load };
  function start() {
    css(); load();
    try { new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true }); } catch (e) { if (window.console) console.warn('news-chip: no MutationObserver, chips only on first paint', e); }
    setInterval(function () { if (!document.hidden) load(); }, 120e3);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
