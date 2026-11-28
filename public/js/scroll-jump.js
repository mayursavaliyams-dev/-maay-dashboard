/* scroll-jump.js — ▲ Top / ▼ Bottom buttons on every long page (owner 27-11-2026: scanner, one-side and
   option pages are many screens long and had no way to jump). One loader: rail.js, same as news-chip / export-kit.
   - Measured 27-11 (headless, 1440 px): option-chains 23.7 screens, one-side-coverage 13.5, live-edge 8.5,
     fno-2x 6.8, alerts 86; every one scrolls the WINDOW (no inner scroll box), so the buttons scroll the window.
     Inside a hub tab the page itself runs in the frame and loads this script there; the hub shell does not.
   - Shown only on a page taller than 1.5 screens. ↑ only after scrolling down half a screen, ↓ only while not
     near the bottom. Sits above the Export button (export-kit.js, right 14 / bottom 14) and, on a phone, above
     the bottom tab bar (.uik-bottom). Hidden in print. Keyboard: Tab-reachable buttons with English labels. */
(function () {
  'use strict';
  if (window.agScrollJump || location.pathname === '/hub.html' || document.documentElement.hasAttribute('data-retired')) return;
  var agc = function (tag, e, why) { if (window.agCatch) window.agCatch(tag, e, why); };

  var BTN = 34, GAP = 8, EXPORT_SPACE = 14 + 34 + GAP;   // the export button's corner + its size + a gap

  function css() {
    var s = document.createElement('style'); s.id = 'ag-sj-css';
    s.textContent =
      '.ag-sj{position:fixed;right:14px;z-index:8990;display:flex;flex-direction:column;gap:' + GAP + 'px}' +
      '.ag-sj button{width:' + BTN + 'px;height:' + BTN + 'px;border-radius:50%;border:1px solid var(--line,#8886);background:var(--panel,#fff);color:var(--text,#111);cursor:pointer;font:600 13px/1 var(--font-ui,system-ui,sans-serif);box-shadow:0 2px 8px #0003;display:flex;align-items:center;justify-content:center;padding:0}' +
      '.ag-sj button{opacity:.88}.ag-sj button:hover,.ag-sj button:focus-visible{opacity:1;border-color:var(--info,#2563eb)}' +
      '.ag-sj button:focus-visible{outline:2px solid var(--info,#2563eb);outline-offset:2px}' +
      '.ag-sj button[hidden]{display:none}' +
      '@media print{.ag-sj{display:none!important}}';
    document.head.appendChild(s);
  }

  var box, up, down, raf = 0;
  function bottomBar() {
    var b = document.querySelector('.uik-bottom');
    if (!b) return 0;
    var cs = getComputedStyle(b);
    return cs.display === 'none' || cs.visibility === 'hidden' ? 0 : b.getBoundingClientRect().height;
  }
  function update() {
    raf = 0;
    var se = document.scrollingElement || document.documentElement, vh = window.innerHeight;
    var long = se.scrollHeight > vh * 1.5;
    var y = window.pageYOffset || se.scrollTop, room = se.scrollHeight - (y + vh);
    box.hidden = !long;
    up.hidden = !long || y < vh * 0.5;
    down.hidden = !long || room < vh * 0.5;
    box.style.bottom = (EXPORT_SPACE + bottomBar()) + 'px';
  }
  function later() { if (!raf) raf = requestAnimationFrame(update); }
  function go(top) {
    var se = document.scrollingElement || document.documentElement;
    var to = top ? 0 : se.scrollHeight, dist = Math.abs(to - (window.pageYOffset || se.scrollTop));
    /* smooth only for a short trip (≤ 3 screens) — a 80-screen page would animate for seconds */
    var smooth = dist <= window.innerHeight * 3 && !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    try { window.scrollTo({ top: to, behavior: smooth ? 'smooth' : 'auto' }); }
    catch (e) { agc('scrolljump.go', e, 'old browser: jump without animation'); window.scrollTo(0, top ? 0 : se.scrollHeight); }
    /* ▼ on a page that is still adding rows (alerts, scanner hub, live chains): the bottom moves — follow it for
       ~2 s while the reader stays near the old bottom (a smooth trip may still be running); scrolling up stops it */
    if (!top) follow(4, se.scrollHeight);
  }
  function follow(n, h0) {
    if (n <= 0) return;
    setTimeout(function () {
      var se = document.scrollingElement || document.documentElement;
      var y = window.pageYOffset || se.scrollTop, vh = window.innerHeight;
      if (y + vh < h0 - vh) return;                                  // reader went elsewhere
      if (se.scrollHeight > h0) window.scrollTo(0, se.scrollHeight);
      follow(n - 1, Math.max(h0, se.scrollHeight));
    }, 500);
  }
  function make(label, sym, top) {
    var b = document.createElement('button');
    b.type = 'button'; b.className = top ? 'ag-sj-up' : 'ag-sj-down';
    b.setAttribute('aria-label', label); b.title = label; b.textContent = sym;
    b.addEventListener('click', function () { go(top); });
    return b;
  }
  function init() {
    if (document.getElementById('ag-sj')) return;
    css();
    box = document.createElement('div'); box.id = 'ag-sj'; box.className = 'ag-sj'; box.setAttribute('role', 'group'); box.setAttribute('aria-label', 'Page scroll');
    up = make('Back to top', '▲', true); down = make('Go to bottom', '▼', false);
    box.appendChild(up); box.appendChild(down); document.body.appendChild(box);
    window.addEventListener('scroll', later, { passive: true });
    window.addEventListener('resize', later);
    /* tables grow after their data arrives — re-check when the page height changes */
    if (window.ResizeObserver) { try { new ResizeObserver(later).observe(document.body); } catch (e) { agc('scrolljump.ro', e, 'no resize watch: buttons update on scroll only'); } }
    update();
  }
  window.agScrollJump = { update: later, go: go };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
