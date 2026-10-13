/* ═══════════════════════════════════════════════════════════════════════════
   ANTIGRAVITY — shared cross-page links.  <script src="/js/links.js"></script>

   WHY THIS FILE EXISTS  (2026-09-15)
     Measured before it was written: 33 pages, and the ONLY deep links between
     them were universe → stock and dashboard → strike-history. A stock symbol on
     the screener, a watchlist, the F&O monitor or the agents page was plain
     text. An instrument name on the dashboard led nowhere. oi.html, heatmap.html,
     greeks.html and chart.html could not even be OPENED on a given instrument —
     none of them read `?inst=`. And watchlists.html linked to
     `/stock.html?symbol=` while stock.html reads `?q=`, so that one link that
     did exist opened an empty page.

     One entity, one URL, built in one place. A page that shows a symbol calls
     agLinks.stock(sym); a page that can be opened on an instrument calls
     agLinks.applyInstFromUrl(...) once its own handlers are wired.

   WHAT IT NEVER DOES
     Fetch, poll, or write. It builds URLs and reads one query parameter.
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
  if (window.agLinks) return;

  var INSTRUMENTS = ['NIFTY', 'BANKNIFTY', 'SENSEX'];
  var enc = encodeURIComponent;

  /* The one attribute on every link this file produces, so a reader — or a
     test — can find them all and so the styling lives in one rule. */
  var ATTR = 'data-aglink';

  function a(href, text, title, extra) {
    return '<a class="aglink" ' + ATTR + ' href="' + href + '"'
      + (title ? ' title="' + esc(title) + '"' : '')
      + (extra ? ' ' + extra : '')
      + '>' + text + '</a>';
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function upper(s) { return String(s == null ? '' : s).trim().toUpperCase(); }
  function isInst(s) { return INSTRUMENTS.indexOf(upper(s)) >= 0; }

  var agLinks = {
    INSTRUMENTS: INSTRUMENTS,
    esc: esc,

    /* ── URL builders. One per entity. ───────────────────────────────────── */
    stockUrl: function (sym, tab) {
      var u = '/stock.html?q=' + enc(upper(sym));
      return tab ? u + '&tab=' + enc(tab) : u;
    },
    /* Which page an instrument opens on is the caller's choice; the parameter
       name is not. */
    instUrl: function (page, inst) {
      return '/' + String(page).replace(/^\//, '') + '?inst=' + enc(upper(inst));
    },
    strikeUrl: function (inst, strike, type, focus) {
      var u = '/strike-history.html?inst=' + enc(upper(inst)) + '&strike=' + enc(strike);
      if (type) u += '&type=' + enc(upper(type));
      if (focus) u += '&focus=' + enc(focus);
      return u;
    },
    helpUrl: function (doc) { return '/help.html?doc=' + enc(doc); },
    /* The shared chart (chart-any.html / UIKit.chartLink → the drawer) on one
       candle, optionally an option contract: opts = { tf, at (epoch s or ms),
       type:'CE'|'PE', strike, expiry }. T55 capture panel, docs/233 §T55. */
    chartUrl: function (sym, opts) {
      opts = opts || {};
      var u = '/chart-any.html?symbol=' + enc(upper(sym)) + '&tf=' + enc(opts.tf || 5);
      var at = Number(opts.at);
      if (at > 0) u += '&at=' + enc(Math.floor(at > 1e12 ? at / 1000 : at));
      if (opts.type && Number(opts.strike) > 0) {
        u += '&type=' + enc(upper(opts.type)) + '&strike=' + enc(opts.strike);
        if (opts.expiry) u += '&expiry=' + enc(opts.expiry);
      }
      return u;
    },
    /* The option-system page opened on one candle: `at` = epoch SECONDS of the
       candle's open (the same contract as chart-any.html). docs/212. */
    ivOiEmaUrl: function (sym, tf, at) {
      var u = '/iv-oi-ema.html?symbol=' + enc(upper(sym)) + '&tf=' + enc(tf || 5);
      return at ? u + '&at=' + enc(Math.floor(Number(at))) : u;
    },

    /* ── Anchor builders. Text is escaped here so a caller cannot forget. ──── */
    stock: function (sym, opts) {
      opts = opts || {};
      if (!sym) return '';
      return a(agLinks.stockUrl(sym, opts.tab), esc(opts.text != null ? opts.text : upper(sym)),
        opts.title || ('Open ' + upper(sym) + ' in Stock View'),
        /* A symbol inside a clickable card must open the stock, not the card. */
        'onclick="event.stopPropagation()"');
    },
    /* Several symbols in one cell: each becomes its own link. */
    stocks: function (syms, sep) {
      return (syms || []).map(function (s) { return agLinks.stock(s); }).join(sep == null ? ', ' : sep);
    },
    inst: function (inst, page, opts) {
      opts = opts || {};
      if (!isInst(inst)) return esc(inst);
      return a(agLinks.instUrl(page, inst), esc(opts.text != null ? opts.text : upper(inst)),
        opts.title || ('Open ' + upper(inst) + ' on ' + page.replace('.html', '')),
        'onclick="event.stopPropagation()"');
    },
    strike: function (inst, strike, type, opts) {
      opts = opts || {};
      if (!isInst(inst) || !(Number(strike) > 0)) return esc(opts.text != null ? opts.text : strike);
      /* T173: with no caller text, a CE/PE link names the full contract (opts.expiry when the caller has
         it; without one agContract says "(expiry unknown)" — it never guesses a date). */
      var cname = window.agContract && type ? window.agContract.text({ symbol: inst, expiry: opts.expiry, type: type, strike: strike }) : null;
      return a(agLinks.strikeUrl(inst, strike, type, opts.focus),
        esc(opts.text != null ? opts.text : cname != null ? cname : (strike + (type ? ' ' + upper(type) : ''))),
        opts.title || (upper(inst) + ' ' + strike + (type ? ' ' + upper(type) : '') + ' — full high/low history'),
        'onclick="event.stopPropagation()"' + (opts.newTab ? ' target="_blank" rel="noopener"' : ''));
    },

    /* ── Opening a page ON an instrument ─────────────────────────────────────
       Every options page already has its own instrument switch — tab buttons,
       a segmented control, or a <select>. This does not replace them; it presses
       them. `click` is a function inst → CSS selector for the control to click,
       `select` is the id of a <select> to set. It runs once, only when ?inst=
       names a real instrument, and only if that instrument is not already
       active — so a page opened without the parameter is untouched. */
    instFromUrl: function () {
      var v;
      try { v = new URLSearchParams(location.search).get('inst'); } catch (_) { v = null; }
      return isInst(v) ? upper(v) : null;
    },
    applyInstFromUrl: function (how) {
      var inst = agLinks.instFromUrl();
      if (!inst) return null;
      how = how || {};
      try {
        if (how.select) {
          var sel = document.getElementById(how.select);
          if (sel && sel.value !== inst && [].some.call(sel.options, function (o) { return o.value === inst; })) {
            sel.value = inst;
            sel.dispatchEvent(new Event('change', { bubbles: true }));
          }
          return inst;
        }
        if (how.click) {
          var el = document.querySelector(how.click(inst));
          if (el && !el.classList.contains('active') && !el.classList.contains('on')) el.click();
          return inst;
        }
      } catch (e) { agCatch('links.deep-link', e); /* a broken deep link must never break the page it opens */ }
      return inst;
    },
  };

  /* One rule, injected once: a link inherits its cell's colour and only shows
     itself on hover, so a table of symbols does not turn blue. */
  var css = document.createElement('style');
  css.textContent = 'a.aglink{color:inherit;text-decoration:none;border-bottom:1px dotted currentColor;cursor:pointer}'
    + 'a.aglink:hover{border-bottom-style:solid;filter:brightness(1.2)}';
  (document.head || document.documentElement).appendChild(css);

  window.agLinks = agLinks;
})();
