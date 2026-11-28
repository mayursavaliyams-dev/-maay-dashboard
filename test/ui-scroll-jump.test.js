'use strict';
// @test:unit @test:regression
/* ui-scroll-jump — ▲ Top / ▼ Bottom buttons (public/js/scroll-jump.js, loaded by rail.js on every app page).
   Runs the script in a tiny fake DOM: page height, scroll position and the phone bottom bar are set by the test. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const PUB = path.join(__dirname, '..', 'public');
const SRC = fs.readFileSync(path.join(PUB, 'js', 'scroll-jump.js'), 'utf8');
const RAIL = fs.readFileSync(path.join(PUB, 'js', 'rail.js'), 'utf8');
let n = 0;
function ok(name, fn) { n++; try { fn(); console.log('  ok ' + n + '  ' + name); } catch (e) { console.error('FAIL', name, '\n   ', e && e.message); process.exitCode = 1; } }

function el(tag) {
  const e = { tagName: tag, children: [], style: {}, attrs: {}, hidden: false, listeners: {}, className: '', id: '', textContent: '',
    setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k]; }, hasAttribute(k) { return k in this.attrs; },
    appendChild(c) { this.children.push(c); c.parentNode = this; return c; },
    addEventListener(t, f) { this.listeners[t] = f; }, click() { this.listeners.click && this.listeners.click(); },
    getBoundingClientRect() { return { height: this._h || 0 }; } };
  return e;
}
function page(o) {
  const all = {}, head = el('head'), body = el('body');
  const bar = o.bar ? Object.assign(el('nav'), { className: 'uik-bottom', _h: 58 }) : null;
  const se = { scrollHeight: o.h, scrollTop: o.y || 0 };
  const doc = {
    readyState: 'complete', head, body, scrollingElement: se, documentElement: Object.assign(el('html'), se),
    createElement: (t) => el(t),
    getElementById: (id) => { const f = (x) => x.id === id ? x : x.children.reduce((a, c) => a || f(c), null); return f(body) || f(head); },
    querySelector: (s) => (s === '.uik-bottom' ? bar : null), addEventListener() {}
  };
  const win = { innerHeight: o.vh, pageYOffset: o.y || 0, listeners: {}, scrolls: [],
    addEventListener(t, f) { this.listeners[t] = f; },
    scrollTo(a, b) { const top = typeof a === 'object' ? a.top : b; this.scrolls.push(typeof a === 'object' ? a : { top }); this.pageYOffset = top; se.scrollTop = top; },
    matchMedia: () => ({ matches: false }), requestAnimationFrame: (f) => { f(); return 1; }, setTimeout: (f) => { win.timers.push(f); }, timers: [] };
  const ctx = { window: win, document: doc, location: { pathname: o.path || '/option-chains.html' },
    getComputedStyle: () => ({ display: o.bar ? 'flex' : 'none', visibility: 'visible' }), requestAnimationFrame: win.requestAnimationFrame, setTimeout: win.setTimeout };
  win.document = doc;
  vm.createContext(ctx); vm.runInContext(SRC, ctx, { filename: 'scroll-jump.js' });
  const box = doc.getElementById('ag-sj');
  return { win, doc, se, box, up: box && box.children[0], down: box && box.children[1], scroll(y) { win.pageYOffset = y; se.scrollTop = y; win.listeners.scroll(); } };
}

ok('rail.js loads scroll-jump.js once on every app page (same one-loader rule as export-kit)', () => {
  assert.ok(/j\.id = 'agsj-js'; j\.src = '\/js\/scroll-jump\.js\?v=\d+'/.test(RAIL));
  assert.ok(/if \(!document\.getElementById\('agsj-js'\)\)/.test(RAIL));
});
ok('long page (24 screens, like option-chains): at the top only ▼ shows; English labels', () => {
  const p = page({ h: 900 * 24, vh: 900 });
  assert.ok(p.box && !p.box.hidden);
  assert.strictEqual(p.up.hidden, true); assert.strictEqual(p.down.hidden, false);
  assert.strictEqual(p.up.attrs['aria-label'], 'Back to top'); assert.strictEqual(p.down.attrs['aria-label'], 'Go to bottom');
  assert.strictEqual(p.up.textContent, '▲'); assert.strictEqual(p.down.textContent, '▼');
});
ok('▼ jumps to the bottom (instant on a long trip), then ▲ shows and ▼ hides; ▲ goes back to 0', () => {
  const p = page({ h: 900 * 24, vh: 900 });
  p.down.click();
  const s = p.win.scrolls[0];
  assert.strictEqual(s.top, 900 * 24); assert.strictEqual(s.behavior, 'auto', '> 3 screens → no slow animation');
  p.scroll(900 * 23);
  assert.strictEqual(p.up.hidden, false); assert.strictEqual(p.down.hidden, true);
  p.up.click();
  assert.strictEqual(p.win.scrolls[p.win.scrolls.length - 1].top, 0);
});
ok('short trip (≤ 3 screens) scrolls smoothly', () => {
  const p = page({ h: 900 * 3, vh: 900 });
  p.down.click();
  assert.strictEqual(p.win.scrolls[0].behavior, 'smooth');
});
ok('page still adding rows: ▼ follows the new bottom (max 3 times), not when the reader scrolled away', () => {
  const p = page({ h: 9000, vh: 900 });
  p.down.click();
  p.se.scrollHeight = 12000; p.win.pageYOffset = 9000 - 900; p.win.timers.shift()();
  assert.strictEqual(p.win.scrolls[p.win.scrolls.length - 1].top, 12000, 'followed the growth');
  const q = page({ h: 9000, vh: 900 });
  q.down.click(); q.se.scrollHeight = 12000; q.win.pageYOffset = 2000; const before = q.win.scrolls.length; q.win.timers.shift()();
  assert.strictEqual(q.win.scrolls.length, before, 'reader scrolled up → no jump');
});
ok('mid-page: both buttons show', () => {
  const p = page({ h: 9000, vh: 900 });
  p.scroll(4000);
  assert.strictEqual(p.up.hidden, false); assert.strictEqual(p.down.hidden, false);
});
ok('short page (≤ 1.5 screens): no buttons at all', () => {
  const p = page({ h: 1200, vh: 900 });
  assert.strictEqual(p.box.hidden, true); assert.strictEqual(p.up.hidden, true); assert.strictEqual(p.down.hidden, true);
});
ok('sits above the Export button; on a phone also above the bottom tab bar', () => {
  assert.strictEqual(page({ h: 9000, vh: 900 }).box.style.bottom, '56px', '14 + 34 + 8 = above Export');
  assert.strictEqual(page({ h: 9000, vh: 844, bar: true }).box.style.bottom, '114px', '+ 58 px bottom bar');
});
ok('not on the hub shell (the page inside the frame has its own), not on retired pages; hidden in print', () => {
  assert.strictEqual(page({ h: 9000, vh: 900, path: '/hub.html' }).box, null);
  assert.ok(/location\.pathname === '\/hub\.html'/.test(SRC) && /data-retired/.test(SRC));
  assert.ok(/@media print\{\.ag-sj\{display:none!important\}\}/.test(SRC));
  assert.ok(/prefers-reduced-motion/.test(SRC), 'reduced motion → no animation');
});

console.log('ui-scroll-jump: ' + n + ' tests — ' + (process.exitCode ? 'FAILED' : 'all passed'));
