/**
 * ui-sector — T123: Sector fallback on /iv-oi-ema.html from the NSE official "Industry" list
 * (docs/233 "T123 Sector from NSE").
 * Run: node test/ui-sector.test.js
 *
 * @test:regression @test:unit
 *
 *   · public/data/sector-map.json names its source (NSE Indices URLs), publisher, asOf, field "Industry";
 *   · no invented names: every map value is the Industry of that symbol in the raw CSV cache (when present);
 *   · backend sector wins; backend null + map value → value + "NSE" tag + as-of tooltip; neither → "—";
 *   · the NSE tag appears only on map values, never on backend values;
 *   · the map fetch reports through agCatch.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const ROOT = path.join(__dirname, '..');
const PUB = path.join(ROOT, 'public');
const view = fs.readFileSync(path.join(PUB, 'js', 'iv-oi-ema-view.js'), 'utf8');
const MAP = JSON.parse(fs.readFileSync(path.join(PUB, 'data', 'sector-map.json'), 'utf8'));

console.log('ui-sector (T123: Sector from the NSE Industry list)');

// ── 1. the map file ────────────────────────────────────────────────────────
ok(Array.isArray(MAP.source) && MAP.source.length > 0 && MAP.source.every((u) => /^https:\/\/(www\.niftyindices\.com|archives\.nseindia\.com)\//.test(u)), 'sector-map.json source = NSE Indices / NSE URLs');
ok(/NSE/.test(MAP.publisher) && /^\d{4}-\d{2}-\d{2}$/.test(MAP.asOf) && MAP.field === 'Industry' && !!MAP.fetchedAt, 'publisher, asOf (date), fetchedAt and field "Industry" are present');
ok(MAP.map && typeof MAP.map === 'object' && Object.keys(MAP.map).length > 0 && Array.isArray(MAP.missing), 'map + missing list present');
ok(Object.keys(MAP.map).every((s) => !MAP.missing.includes(s)), 'no symbol is both mapped and missing');

// ── 2. no invented names: each value equals that symbol's Industry in the raw CSV ──
function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some((x) => x !== '')) rows.push(row); row = []; }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
const rawDir = path.join(ROOT, MAP.rawCache || 'bt-data/nse-sector/' + MAP.asOf);
const raw = {};
const files = fs.existsSync(rawDir) ? fs.readdirSync(rawDir).filter((f) => /\.csv$/i.test(f)) : [];
for (const f of files) {
  const rows = parseCsv(fs.readFileSync(path.join(rawDir, f), 'utf8'));
  const h = rows[0].map((s) => s.trim()), si = h.indexOf('Symbol'), ii = h.indexOf('Industry');
  for (const r of rows.slice(1)) if (r[si]) raw[r[si].trim()] = (r[ii] || '').trim();
}
if (files.length) {
  const bad = Object.entries(MAP.map).filter(([s, v]) => raw[s] !== v);
  ok(bad.length === 0, 'every map value is the exact NSE Industry of that symbol in the raw CSV (' + Object.keys(MAP.map).length + ' checked, ' + files.length + ' files)');
} else {
  console.log('  · raw CSV cache not present at ' + rawDir + ' (bt-data is local) — value check skipped');
}
const allowed = new Set(Object.values(raw));
if (files.length) ok(Object.values(MAP.map).every((v) => allowed.has(v)), 'every map value appears in the raw CSV Industry column');

// ── 3. the cell renderer in the real view script ─────────────────────────
function el(id) {
  return {
    id, innerHTML: '', textContent: '', value: '', title: '', hidden: false, dataset: {}, style: {}, children: [],
    classList: { _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, toggle(c, on) { if (on === undefined ? !this._s.has(c) : on) this._s.add(c); else this._s.delete(c); }, contains(c) { return this._s.has(c); } },
    addEventListener() {}, insertAdjacentHTML() {}, querySelectorAll() { return []; }, closest() { return null; },
  };
}
const ELS = {};
const $ = (id) => ELS[id] || (ELS[id] = el(id));
const document = { getElementById: $, querySelector() { return null; }, querySelectorAll() { return []; }, addEventListener() {}, hidden: false, body: {} };
const fetchFake = (u) => Promise.resolve({ json: () => Promise.resolve({ ok: false, error: 'no fixture ' + u }) });
const win = { console, addEventListener() {}, UIKit: { badge: (k, t) => t || k, empty: (k, t) => t || k, market: () => ({ c: 'closed' }), table: () => Promise.resolve({ view() {} }), openChart: () => Promise.resolve() } };
win.window = win;
const ctx = vm.createContext({
  window: win, document, location: { search: '', origin: 'http://x', pathname: '/iv-oi-ema.html' }, history: { replaceState() {} }, fetch: fetchFake,
  EventSource: function () { return { addEventListener() {} }; }, console, URL, URLSearchParams, Date, Math, Number, String, JSON, isFinite, Object, Array, Promise,
  setTimeout, setInterval: () => 0, getComputedStyle: () => ({}), UIKit: win.UIKit,
});
vm.runInContext(view, ctx, { filename: 'iv-oi-ema-view.js' });
const V = win.ivOiEma;
ok(typeof V.sectorCell === 'function' && typeof V.setSectorMap === 'function', 'view exposes sectorCell + setSectorMap');

const backend = { symbol: 'SBIN', sector: { index: 'BANKNIFTY', side: 'UP', why: 'sector Financial Services' } };
const nullRow = { symbol: 'ITC', sector: { index: null, side: null, why: 'no sector index in the scanner for FMCG' } };
const neither = { symbol: 'ZZZNOPE', sector: { index: null, side: null, why: 'none' } };

V.setSectorMap(null);
ok(!/NSE/.test(V.sectorCell(nullRow)) && />—</.test(V.sectorCell(nullRow)), 'no map loaded + backend null → "—"');
ok(/BANKNIFTY UP/.test(V.sectorCell(backend)), 'no map loaded + backend value → backend value');

V.setSectorMap({ asOf: '2026-10-12', map: { SBIN: 'Financial Services', ITC: 'Fast Moving Consumer Goods' } });
const b = V.sectorCell(backend), n = V.sectorCell(nullRow), z = V.sectorCell(neither);
ok(/BANKNIFTY UP/.test(b) && !/Financial Services/.test(b), 'backend value wins over the map');
ok(!/>NSE</.test(b), 'no NSE tag on a backend value');
ok(/Fast Moving Consumer Goods/.test(n) && />NSE<\/span>/.test(n), 'backend null → map value with the NSE tag');
ok(/title="Industry from NSE Indices list, as of 2026-10-12 — backend sent none"/.test(n), 'NSE tooltip names the as-of date');
ok(/>—</.test(z) && !/>NSE</.test(z), 'symbol in neither → "—", no tag');
ok(/<span class="mut" title="none">—<\/span>/.test(z), '"—" keeps the backend reason as its tooltip');
V.setSectorMap({ asOf: 'x', map: { ITC: '<b>x</b>' } });
ok(!/<b>x<\/b>/.test(V.sectorCell(nullRow)), 'map values are escaped');

// ── 4. wiring ─────────────────────────────────────────────────────────────
ok(/getJson\('\/data\/sector-map\.json'\)/.test(view) && /agCatch\('iv-oi-ema\.sector-map', e\)/.test(view), 'the map is fetched once and its failure reports through agCatch');

console.log('\nui-sector: ' + pass + ' passed');
