'use strict';
// @test:unit @test:regression
/* test/chart-kit-drawings.test.js — Pro Chart phase 3 drawing tools, with a fake chart (no browser): click capture from
   DOM pointer events (a pan is not a click), magnet snapping to O/H/L/C, per-symbol persistence, auto Fib, delete, lock. */
const assert = require('assert');
const vm = require('vm');
const fs = require('fs');
const path = require('path');
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };

const store = {};
const listeners = {};
const el = { addEventListener: (k, f) => { listeners[k] = f; }, removeEventListener: () => {}, getBoundingClientRect: () => ({ left: 0, top: 0 }) };
const ctx = {
  window: {}, document: { documentElement: {}, addEventListener: (k, f) => { listeners['doc:' + k] = f; }, removeEventListener: () => {} },
  localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
  getComputedStyle: () => ({ getPropertyValue: () => '' }), Date, Math, JSON,
};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'chart-kit', 'drawings.js'), 'utf8'), ctx);
const D = ctx.window.ChartKitDraw;

// a fake chart: x = bar index * 10, y = 1000 − price; bars 0..49 at time 1000 + i
const data = []; for (let i = 0; i < 50; i++) data.push({ time: 1000 + i, open: 100 + i, high: 105 + i + (i === 30 ? 40 : 0), low: 95 + i - (i === 10 ? 30 : 0), close: 102 + i });
const chart = {
  timeScale: () => ({ timeToCoordinate: (t) => (t - 1000) * 10, coordinateToTime: (x) => 1000 + Math.round(x / 10), getVisibleLogicalRange: () => ({ from: 0, to: 49 }) }),
  subscribeCrosshairMove: () => {}, panes: () => [{ getHeight: () => 2000 }],
};
const main = { priceToCoordinate: (p) => 1000 - p, coordinateToPrice: (y) => 1000 - y };
let prim = null;
const kit = { chart, state: { data }, main: () => main, attachPrimitive: (p) => { prim = p; }, el };
const changes = [];
const dr = D.attach(kit, { storageKey: 'pc.draw.TEST', onChange: (k) => changes.push(k), askText: () => 'my note' });
const click = (x, y, dx = 0) => { listeners.pointerdown({ button: 0, clientX: x, clientY: y }); listeners.pointerup({ button: 0, clientX: x + dx, clientY: y }); };

ok(Object.keys(D.TOOLS).length === 13 && prim && typeof prim.paneViews === 'function', '13 tools; the layer attaches to the main series as a primitive');
dr.setTool('trend'); click(50, 1000 - 108); click(200, 1000 - 400);
let L = JSON.parse(store['pc.draw.TEST']);
ok(L.length === 1 && L[0].type === 'trend' && L[0].pts[0].t === 1005 && L[0].pts[1].t === 1020, 'two quick clicks make a trend line on bar times 1005 → 1020');
ok(L[0].pts[0].p === 107 || L[0].pts[0].p === 105 || L[0].pts[0].p === 110, 'magnet: a click 1 px from a candle value snaps to it (' + L[0].pts[0].p + ')');
ok(L[0].pts[1].p === 400, 'a click far from every O/H/L/C keeps the clicked price (400)');
ok(dr.tool() === null, 'the tool ends after the drawing (one drawing per pick)');
dr.setTool('hline'); click(100, 1000 - 300, 40);
ok(JSON.parse(store['pc.draw.TEST']).length === 1, 'a press that moved 40 px is a pan, not a click: nothing drawn');
click(100, 1000 - 300);
dr.setMagnet(false); dr.setTool('text'); click(120, 1000 - 250);
L = JSON.parse(store['pc.draw.TEST']);
ok(L.length === 3 && L[2].type === 'text' && L[2].text === 'my note' && L[2].pts[0].p === 250, 'text note takes its words from the page and the exact price with the magnet off');
dr.setTool('channel'); click(0, 1000 - 100); click(100, 1000 - 200);
ok(JSON.parse(store['pc.draw.TEST']).length === 3, 'a 3-click tool waits for its 3rd point');
click(50, 1000 - 180);
ok(JSON.parse(store['pc.draw.TEST']).length === 4, '…and is saved after it');
ok(dr.autoFib() && JSON.parse(store['pc.draw.TEST'])[4].pts[0].p === 95 + 10 - 30 && JSON.parse(store['pc.draw.TEST'])[4].pts[1].p === 105 + 30 + 40, 'auto Fib: from the lowest low (bar 10) to the highest high (bar 30) on screen');
// select by clicking on the trend line, delete; lock blocks it
dr.setLocked(true); click(125, 1000 - 254); dr.deleteSelected();
ok(JSON.parse(store['pc.draw.TEST']).length === 5, 'locked: nothing can be selected or deleted');
dr.setLocked(false); click(100, 1000 - 300); listeners['doc:keydown']({ key: 'Delete', target: { tagName: 'DIV' } });
L = JSON.parse(store['pc.draw.TEST']);
ok(L.length === 4 && !L.some((d) => d.type === 'hline'), 'click on the horizontal line selects it; the Delete key removes it');
// another symbol keeps its own drawings
dr.load('pc.draw.OTHER');
ok(dr.list().length === 0, 'drawings are per symbol: another key starts empty');
dr.load('pc.draw.TEST');
ok(dr.list().length === 4, '…and the first symbol\'s drawings come back');
dr.clear(); ok(JSON.parse(store['pc.draw.TEST']).length === 0 && changes.length > 0, 'clear removes them and reports the change');
console.log(`\n${n} assertions passed`);
