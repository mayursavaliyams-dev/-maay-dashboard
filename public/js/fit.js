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
    return Math.max(250, Math.min(320, Math.round(window.innerHeight * 0.42)));
  }
  var pending = false;

  function region() { return document.querySelector('[data-fit]'); }

  function apply() {
    pending = false;
    var g = region();
    if (!g) return;

    // Nothing here is measured from the region's own height, so the cap is never
    // lifted to take a reading. An earlier version did lift it, and paid for it:
    // clearing the cap resized the body, the observer below fired, the cap was
    // cleared again, and the region spent much of its life unbounded.
    var had = g.style.maxHeight;
    var top = g.getBoundingClientRect().top + (window.scrollY || 0);

    // Everything after the region still needs its space. That is not just the
    // region's own next siblings: it is every following sibling at every level up
    // to the body, plus each ancestor's bottom padding and margin. Counting only
    // the immediate parent left four pages short by exactly the body's padding.
    var below = 0;
    for (var node = g; node && node !== document.body && node.parentElement; node = node.parentElement) {
      for (var el = node.nextElementSibling; el; el = el.nextElementSibling) {
        var r = el.getBoundingClientRect();
        if (!r.height) continue;
        var cs = getComputedStyle(el);
        below += r.height + (parseFloat(cs.marginTop) || 0) + (parseFloat(cs.marginBottom) || 0);
      }
      below += parseFloat(getComputedStyle(node).marginBottom) || 0;
      below += parseFloat(getComputedStyle(node.parentElement).paddingBottom) || 0;
    }
    below += parseFloat(getComputedStyle(document.body).marginBottom) || 0;

    var h = Math.max(minHeight(), Math.round(window.innerHeight - top - below));
    var next = h + 'px';
    if (next === had) return;                 // unchanged: write nothing, so the observer stays quiet
    g.style.maxHeight = next;
    g.style.overflowY = 'auto';
    g.style.overflowX = 'hidden';
    /* A scroll container only clips absolutely positioned descendants when it is
       also their containing block. Left static, greeks.html still scrolled 727px:
       the sr-only <caption> elements inside the chain table were positioned against
       the document, sat two thousand pixels down at their static position, and
       stretched the page even though nothing visible was down there. */
    if (getComputedStyle(g).position === 'static') g.style.position = 'relative';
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
