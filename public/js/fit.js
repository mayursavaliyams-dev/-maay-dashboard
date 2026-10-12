/* ═══════════════════════════════════════════════════════════════════════════
   ANTIGRAVITY — fit.js.  <script src="/js/fit.js"></script>

   OWNER RULE 2026-10-12 (docs/233 "Owner rule 2026-10-12: full-page scroll"):
     "design ma scroll bar nai joie, normal full pages show thavu joie, to sarkhu
      read kari shakay" — no scrollbars inside the design; a page shows at its full
     length and the browser scrolls it, so everything can be read properly.

   That supersedes the one-screen rule this file used to enforce (docs/052, and the
   T31 phone path in docs/233). Until 2026-10-12 this script measured the space
   under a page's [data-fit] region (or [data-fit-phone] on a phone), set an inline
   max-height on it and made it scroll inside itself. It now does NONE of that:

     · no height cap, no inner overflow — the page grows and the window scrolls;
     · [data-fit] / [data-fit-phone] stay in the markup as plain markers (pages
       and tests still name the page's data region with them), but nothing reads
       them for layout any more;
     · release() clears any inline cap an older copy of this script left behind.

   WHAT IT STILL DOES — two helpers that make the full-page rule readable for a
   table WIDER than the screen. Such a table sits in a box that scrolls SIDEWAYS
   only (overflow-x:auto). CSS position:sticky cannot stick a header to the page
   from inside a sideways-scrolling box, and that box's own sideways bar sits at
   the very bottom of the table — thousands of pixels down. So, for every table
   whose nearest scrolling ancestor scrolls sideways but not up/down:
     1. stickHead: while the table passes under the fixed top bar (+ ticker), its
        <thead> is moved down by exactly the distance it has gone under, so the
        column names stay readable (a transform: nothing is re-laid out);
     2. hbar: while such a box is wider than its content area and its own bottom
        edge is below the window, one thin sideways bar is shown pinned at the foot
        of the window and kept in step with the box — the sideways scroll is
        always one reach away. It is horizontal only; nothing scrolls up/down
        inside the page. A table inside a fixed overlay (chart drawer, modal) is
        left alone: overlays may scroll inside themselves.

   The file is kept because ~57 pages include it. The previous version is in
   backups/fullscroll_2026-10-12/js/fit.js.
   ═══════════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  if (window.__agFit) return;
  window.__agFit = true;
  /* agCatch (PERF-DEBT T23): ui-kit.js may load after this file, so route through it once it exists. */
  function caught(tag, e, why) {
    if (window.agCatch) return window.agCatch(tag, e, why);
    if (!why && typeof console !== 'undefined') console.warn('[caught] ' + tag + ': ' + ((e && e.message) || e));
  }

  /* Clears anything an earlier version of this script wrote inline. */
  function release(el) {
    el.style.removeProperty('max-height');
    el.style.removeProperty('overflow-y');
    el.style.removeProperty('overflow-x');
    el.style.removeProperty('min-height');
    el.removeAttribute('data-fit-bound');
  }

  var list = [];                  // [{ t: table, w: sideways box }]
  var bar = null, barIn = null, barFor = null;
  var pending = false, scanPending = false;

  function topOffset() {
    var cs = getComputedStyle(document.documentElement);
    var v = parseFloat(cs.getPropertyValue('--workspace-offset'));
    if (!(v >= 0)) v = parseFloat(cs.getPropertyValue('--uik-top-h'));
    return v >= 0 ? v : 0;
  }
  function bottomOffset() {
    var v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--uik-bottom-h'));
    return v > 0 ? v : 0;
  }
  function inOverlay(el) {
    for (var n = el; n && n !== document.body; n = n.parentElement) if (getComputedStyle(n).position === 'fixed') return true;
    return false;
  }
  /* T125 (2026-10-12): a table that fits the width has NO scrolling ancestor, so its CSS `th{position:sticky;top:0}`
     sticks to the top of the WINDOW — underneath the fixed app bar + ticker, where nobody can see it (measured:
     alerts, news-diagram, results-watch headers at y=0 behind a 74 px bar). Such a sticky cell is moved down to the
     bar's bottom edge. Only a sticky cell whose top is ABOVE the bar is touched; a page that already sticks lower
     keeps its value. */
  function pinPageHead(t, off) {
    /* a table with no <thead> (news-diagram D5) keeps its header <th> cells in the first row */
    var head = t.tHead ? t.tHead.rows : (t.rows.length ? [t.rows[0]] : []);
    var cells = t.tHead ? [t.tHead] : [];
    for (var r = 0; r < head.length; r++) for (var c = 0; c < head[r].cells.length; c++) cells.push(head[r].cells[c]);
    for (var k = 0; k < cells.length; k++) {
      var el = cells[k], cs = getComputedStyle(el);
      if (cs.position !== 'sticky') continue;
      var top = parseFloat(cs.top);
      if (top >= 0 && top < off - 0.5) el.style.top = off + 'px';
    }
  }
  function scan() {
    scanPending = false;
    var out = [], ts = document.querySelectorAll('table'), off = topOffset();
    for (var i = 0; i < ts.length; i++) {
      var t = ts[i];
      var hasHead = !!(t.tHead && t.tHead.rows.length);
      if (!hasHead && !(t.rows.length && t.rows[0].querySelector('th'))) continue;
      var w = null, vbox = false;
      for (var n = t.parentElement; n && n !== document.body; n = n.parentElement) {
        var cs = getComputedStyle(n);
        if (cs.overflowX === 'auto' || cs.overflowX === 'scroll') { w = n; break; }
        if (cs.overflowY === 'auto' || cs.overflowY === 'scroll') { vbox = true; break; }
      }
      if (!w) { if (!vbox && off > 0 && !inOverlay(t)) pinPageHead(t, off); continue; }
      if (!hasHead) continue;                                              // stickHead moves a <thead>; none here
      if (w.scrollHeight > w.clientHeight + 2 || inOverlay(w)) continue;   // a box that scrolls up/down keeps its own sticky header
      out.push({ t: t, w: w });
    }
    for (var j = 0; j < list.length; j++) if (out.every(function (o) { return o.t !== list[j].t; })) { list[j].t.tHead.style.removeProperty('transform'); list[j].t.tHead.removeAttribute('data-agfit-d'); }
    list = out;
    schedule();
  }
  function ensureBar() {
    if (bar) return;
    bar = document.createElement('div');
    bar.id = 'agfit-hbar';
    bar.setAttribute('aria-hidden', 'true');
    bar.style.cssText = 'position:fixed;left:0;bottom:0;height:16px;overflow-x:auto;overflow-y:hidden;z-index:8800;display:none;'
      + 'background:color-mix(in srgb, var(--panel, #111) 85%, transparent);border-top:1px solid var(--line, #333)';
    barIn = document.createElement('div');
    barIn.style.height = '1px';
    bar.appendChild(barIn);
    bar.addEventListener('scroll', function () {   // compare, not flag: after a sync both sides are equal, so it cannot loop
      if (barFor && Math.abs(barFor.scrollLeft - bar.scrollLeft) > 1) barFor.scrollLeft = bar.scrollLeft;
    }, { passive: true });
    document.body.appendChild(bar);
  }
  function apply() {
    pending = false;
    var off = topOffset(), vh = window.innerHeight, foot = bottomOffset(), want = null;
    for (var i = 0; i < list.length; i++) {
      var t = list[i].t, w = list[i].w, h = t.tHead;
      if (!document.contains(t)) continue;
      /* ht = where the thead sits inside the table without our shift (a <caption> puts it lower than the table's
         top edge — capture.html's header stopped 21 px short of the bar and rows showed above it; T125). Measured
         from the rects minus the shift already applied: offsetTop is not usable, because once the thead gets
         position:relative its offsetParent stops being the table and the value flipped every frame. */
      var r = t.getBoundingClientRect(), hh = h.offsetHeight;
      var ht = Math.max(0, h.getBoundingClientRect().top - r.top - (Number(h.getAttribute('data-agfit-d')) || 0));
      var d = Math.max(0, Math.min(off - r.top - ht, r.height - ht - hh * 2));
      var tf = d > 0.5 ? 'translateY(' + Math.round(d) + 'px)' : '';
      if (h.style.transform !== tf) {
        h.style.transform = tf;
        h.setAttribute('data-agfit-d', tf ? String(Math.round(d)) : '0');
        if (tf) { h.style.position = 'relative'; h.style.zIndex = '3'; }
      }
      if (!want && w.scrollWidth > w.clientWidth + 1) {
        var wr = w.getBoundingClientRect();
        if (wr.top < vh - foot - 40 && wr.bottom > vh - foot) want = w;
      }
    }
    if (!want) { if (bar) bar.style.display = 'none'; barFor = null; return; }
    ensureBar();
    var b = want.getBoundingClientRect();
    bar.style.left = Math.round(b.left) + 'px';
    bar.style.width = Math.round(b.width) + 'px';
    bar.style.bottom = foot + 'px';
    barIn.style.width = want.scrollWidth + 'px';
    bar.style.display = 'block';
    if (barFor !== want) {
      if (barFor) barFor.removeEventListener('scroll', follow);
      barFor = want; want.addEventListener('scroll', follow, { passive: true });
    }
    follow();
  }
  function follow() {
    if (bar && barFor && Math.abs(bar.scrollLeft - barFor.scrollLeft) > 1) bar.scrollLeft = barFor.scrollLeft;
  }
  function schedule() { if (pending) return; pending = true; requestAnimationFrame(apply); }
  function rescan() { if (scanPending) return; scanPending = true; setTimeout(function () { try { scan(); } catch (e) { caught('fit.scan', e); } }, 250); }

  /* PHONE: the old phone path made the bounded region scroll sideways so a wide table was reachable instead of
     widening the page (T31). That part is kept — sideways only, never up/down: the region's height is its content,
     so overflow-y:hidden cuts nothing. Without it a wide table stretched a 390 px phone page to 572-1272 px. */
  function phoneCss() {
    if (document.getElementById('agfit-css')) return;
    var st = document.createElement('style');
    st.id = 'agfit-css';
    /* position:relative (zero specificity, so a page's own position wins): a sideways box only clips absolutely
       positioned descendants when it is also their containing block — left static, the sr-only captions in
       greeks.html's chain sat outside it and zoomed a 390 px phone page out to 469-565 px (the old script set the
       same thing inline, for the same reason). */
    st.textContent = ':where([data-fit]){position:relative}'
      + '@media (max-width:600px){:where([data-fit-phone]){position:relative}[data-fit],[data-fit-phone]{overflow-x:auto;overflow-y:hidden;max-width:100%}}';
    (document.head || document.documentElement).appendChild(st);
  }

  function init() {
    var marked = document.querySelectorAll('[data-fit],[data-fit-phone],[data-fit-bound]');
    for (var i = 0; i < marked.length; i++) release(marked[i]);
    phoneCss();
    try { scan(); } catch (e) { caught('fit.scan', e); }
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', rescan);
    /* live pages redraw their tables as data arrives: re-scan (debounced) on DOM changes */
    if (window.MutationObserver) new MutationObserver(function (ms) {
      for (var k = 0; k < ms.length; k++) { var n = ms[k].target; if (n && n.id === 'agfit-hbar') continue; rescan(); return; }
    }).observe(document.body, { childList: true, subtree: true });
    document.addEventListener('scroll', function (e) { if (e.target !== document && e.target !== bar) schedule(); }, { capture: true, passive: true });
  }

  /* Public, so a page can ask for a re-scan after it swaps a table in. */
  window.agFit = { mode: 'full-page', refit: rescan, release: release };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
