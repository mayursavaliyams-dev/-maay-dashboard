/* ═══════════════════════════════════════════════════════════════════════════
   ANTIGRAVITY — keep a page inside one screen.  <script src="/js/fit.js"></script>

   WHY THIS FILE EXISTS
     Measured on the owner's 2560x1330 panel, eleven of twenty-two pages ran past
     the viewport — trade.html at 12.5 screens, agents.html at 9.7. The header,
     the instrument selector and the column headings all scrolled away, so the
     number you were reading had no label above it.

   WHAT IT DOES
     Mark the page's data region with data-fit. That region is bounded to exactly
     the space the viewport has left, and scrolls inside itself when it holds more
     than a screen. Everything above it and below it stays put, and the page itself
     stops scrolling.

   WHY NOT height:100dvh AND flexbox
     Because the pages differ. Each has its own header, its own controls, its own
     footer note, and several are laid out by JS after data arrives. Measuring what
     is actually there beats asserting a structure none of them share.

   HONEST LIMIT
     A table of seven hundred strikes is longer than any screen. This does not
     shrink it — it moves the scrolling from the page into the table, which is the
     difference between losing the headings and keeping them.
   ═══════════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  if (window.__agFit) return;
  window.__agFit = true;

  /* The floor below which a bounded region stops being worth reading.
   *
   * This was a flat 320, written for a tall window, and on a short one it became
   * the reason the page scrolled: at a 600px viewport 320 is 53% of the screen,
   * so the floor meant to keep the DATA readable made the whole PAGE unusable
   * instead. Measured on dashboard.html 2026-09-05 — it fit at 900, scrolled 37px
   * at 800, and after trimming the page's own chrome still scrolled 13px at 720
   * with the region pinned at exactly 320.
   *
   * So the floor now scales with the window and keeps 320 as its ceiling: tall
   * windows behave exactly as before, and short ones give the region a share of
   * what actually exists rather than a number from a bigger screen. 42% is the
   * share at which dashboard.html's frame and region both fit at 650px; below
   * ~250px the region really is too small to read, so that stays absolute. */
  function minHeight() {
    return Math.max(250, Math.min(320, Math.round(viewH() * 0.42)));
  }
  var pending = false;

  /* PHONE (T31, 2026-10-11, docs/233 "T31 Phone pass"). At 390 px wide the
     controls above a region are often taller than the screen has room for, so
     the region alone could not stop the page scrolling (writing-board 589 px,
     dashboard 1027 px). On a narrow screen only:
       · a page may mark a region with data-fit-phone instead — bounded on a
         phone, untouched on a desktop (pages that are long documents there);
       · when the region cannot keep its floor, the bound moves up to the
         nearest ancestor that can, and the controls scroll with the data
         inside it — the page itself (rail, top bar, ticker) never scrolls;
       · the bounded box scrolls sideways too, so a wide table is reachable
         instead of clipped.
     Desktop takes exactly the old path below. */
  var PHONE = '(max-width:600px)';
  /* On a phone the layout viewport grows with anything wider than the screen
     (measured: buylow-research, 501 px of content made innerHeight 1085 on an
     844 px screen, so the cap came out taller than the screen). The root
     element's client box is the screen; a desktop keeps innerHeight as before. */
  function viewH(phone) {
    if (phone === undefined) phone = narrow();
    return phone ? (document.documentElement.clientHeight || window.innerHeight) : window.innerHeight;
  }
  function viewW() { return document.documentElement.clientWidth || window.innerWidth; }
  function narrow() { return !!(window.matchMedia && window.matchMedia(PHONE).matches); }
  function region() {
    return document.querySelector('[data-fit]') || (narrow() ? document.querySelector('[data-fit-phone]') : null);
  }
  var bound = null;                           // the ancestor bounded instead of the region (phone only)
  var boundW = 0;
  var trim = 0, trimW = 0;                    // phone: px the arithmetic is short by, learned once per width

  // Everything after the box still needs its space. That is not just the
  // box's own next siblings: it is every following sibling at every level up
  // to the body, plus each ancestor's bottom padding and margin. Counting only
  // the immediate parent left four pages short by exactly the body's padding.
  // On a phone a fixed/absolute sibling takes no room in the flow, except a bar
  // pinned to the bottom of the screen (ui-kit's bottom nav), which does.
  function belowOf(g, phone) {
    var below = 0;
    for (var node = g; node && node !== document.body && node.parentElement; node = node.parentElement) {
      for (var el = node.nextElementSibling; el; el = el.nextElementSibling) {
        var r = el.getBoundingClientRect();
        if (!r.height) continue;
        var cs = getComputedStyle(el);
        if (phone && (cs.position === 'fixed' || cs.position === 'absolute')
            && !(cs.position === 'fixed' && r.bottom >= viewH() - 1 && r.top > viewH() / 2)) continue;
        below += r.height + (parseFloat(cs.marginTop) || 0) + (parseFloat(cs.marginBottom) || 0);
      }
      below += parseFloat(getComputedStyle(node).marginBottom) || 0;
      below += parseFloat(getComputedStyle(node.parentElement).paddingBottom) || 0;
    }
    below += parseFloat(getComputedStyle(document.body).marginBottom) || 0;
    return below;
  }
  function room(g, phone) {
    return Math.round(viewH(phone) - (g.getBoundingClientRect().top + (window.scrollY || 0)) - belowOf(g, phone));
  }
  function release(el) {
    el.style.removeProperty('max-height');
    el.style.removeProperty('overflow-y');
    el.style.removeProperty('overflow-x');
    el.style.removeProperty('min-height');
    el.removeAttribute('data-fit-bound');
  }

  function apply() {
    pending = false;
    var g = region();
    if (!g) return;
    var phone = narrow();

    if (bound && (!phone || boundW !== viewW())) { release(bound); bound = null; }
    if (phone) {
      // Climb only while the box cannot keep its floor; never climb back down
      // (a bounded ancestor scrolled by the reader moves its children's tops).
      var floor = minHeight();
      var t = bound || g;
      while (room(t, true) < floor && t.parentElement && t.parentElement !== document.body
             && t.parentElement !== document.documentElement) t = t.parentElement;
      if (t !== g && t !== bound) {
        if (bound) release(bound);
        bound = t; boundW = viewW();
        t.setAttribute('data-fit-bound', '');
        t.style.minHeight = '0px';              // a 100vh app shell would otherwise out-rank the cap
        g.style.removeProperty('max-height');   // the region flows inside the bounded ancestor
        g.style.removeProperty('overflow-y');
      }
    }
    var box = bound || g;
    if (trimW !== viewW()) { trim = 0; trimW = viewW(); }

    // Nothing here is measured from the region's own height, so the cap is never
    // lifted to take a reading. An earlier version did lift it, and paid for it:
    // clearing the cap resized the body, the observer below fired, the cap was
    // cleared again, and the region spent much of its life unbounded.
    var had = box.style.maxHeight;
    var h = bound ? Math.max(120, room(box, true) - trim) : Math.max(minHeight(), room(box, phone) - (phone ? trim : 0));
    var next = h + 'px';
    box.style.overflowX = phone ? 'auto' : 'hidden';
    if (next === had) return;                 // unchanged: write nothing, so the observer stays quiet
    g = box;
    g.style.maxHeight = next;
    g.style.overflowY = 'auto';
    /* A scroll container only clips absolutely positioned descendants when it is
       also their containing block. Left static, greeks.html still scrolled 727px:
       the sr-only <caption> elements inside the chain table were positioned against
       the document, sat two thousand pixels down at their static position, and
       stretched the page even though nothing visible was down there. */
    if (getComputedStyle(g).position === 'static') g.style.position = 'relative';

    /* Phone only: margins that collapse, a min-height on a wrapper, a bar the
       sums above miss — when the page still overflows and the box is at its cap,
       take the excess off the cap once and remember it for this width (capped at
       160 px, so a page that scrolls by design is not squeezed to nothing). */
    if (phone) {
      var excess = Math.round(document.documentElement.scrollHeight - viewH(true));
      if (excess > 0 && trim + excess <= 160 && g.getBoundingClientRect().height >= h - 1) {
        trim += excess;
        g.style.maxHeight = Math.max(120, h - excess) + 'px';
      }
    }
  }

  function schedule() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(apply);
  }

  function init() {
    if (!region()) return;                  // page did not opt in
    apply();
    window.addEventListener('resize', schedule);
    // Live pages rebuild their controls as data arrives, which moves the region's
    // top edge. Watching the body catches that without polling.
    if (window.ResizeObserver) {
      var ro = new ResizeObserver(schedule);
      ro.observe(document.body);
      /* T31: a padding added to the body later (ticker.js, ui-kit.js) moves a region that is the first
         child down without changing the body's content box; the root element's box does change. */
      ro.observe(document.documentElement);
      /* 2026-10-10: on a 100vh app shell (stock.html) the body never changes size, yet
         the header above the region shrinks once data arrives — the region's top moved
         up but the cap stayed at the value measured while the "choose an instrument"
         header was tall (320 px with 185 px of empty screen below it). Watching every
         element ABOVE the region, at each level, catches that move. */
      for (var n = region(); n && n !== document.body; n = n.parentElement) {
        for (var p = n.previousElementSibling; p; p = p.previousElementSibling) ro.observe(p);
      }
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
