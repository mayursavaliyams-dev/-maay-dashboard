/**
 * ui-ivoiema-cols — T104: the /iv-oi-ema.html main table vs PROMPT-OPTION-SYSTEM §5 "Main table columns"
 * (docs/233 "T104 iv-oi-ema columns").
 * Run: node test/ui-ivoiema-cols.test.js
 *
 * @test:regression @test:unit
 *
 *   · all 38 spec headers are rendered (so all 38 are in the Columns picker, which lists the header labels);
 *   · a field the server did not send (key absent) → "—" with the tooltip "not provided by the server yet";
 *   · Lot comes only from the row (r.lot); null → "—"; no lot size is hard-coded in the page script;
 *   · the picker: readable default set, one stored list per view, persisted through try/catch storage;
 *   · backend strings are escaped.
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
const tableJs = fs.readFileSync(path.join(PUB, 'js', 'ui-table.js'), 'utf8');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

console.log('ui-ivoiema-cols (T104: main table columns vs §5)');

// ── the spec list, read from the spec itself ──────────────────────────────
const spec = fs.readFileSync(path.join(ROOT, 'PROMPT-OPTION-SYSTEM.md'), 'utf8');
const line = spec.split(/\r?\n/)[spec.split(/\r?\n/).findIndex((l) => /^Main table columns:/.test(l)) + 1];
const SPEC = line.split('|').map((s) => s.trim()).filter(Boolean);
ok(SPEC.length === 38, 'the spec lists 38 main-table columns');

// ── fake DOM + fetch (same approach as ui-ivoiema-tabs) ───────────────────
const EVIL = '<img src=x onerror=alert(1)>';
function el(id) {
  return {
    id, innerHTML: '', textContent: '', value: '', title: '', hidden: false, dataset: {}, style: {}, children: [],
    classList: { _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, toggle(c, on) { if (on === undefined ? !this._s.has(c) : on) this._s.add(c); else this._s.delete(c); }, contains(c) { return this._s.has(c); } },
    addEventListener() {}, insertAdjacentHTML(pos, h) { this.innerHTML = pos === 'afterbegin' ? h + this.innerHTML : this.innerHTML + h; },
    querySelectorAll() { return []; }, closest() { return null; },
  };
}
const ELS = {};
const $ = (id) => ELS[id] || (ELS[id] = el(id));
const tabBtns = ['stocks', 'index', 'multiplier'].map((t) => { const b = el('tab-' + t); b.dataset.t = t; return b; });
const document = {
  getElementById: $,
  querySelector(sel) { if (sel === '#region > table' || sel === '#region table') return el('table'); return null; },
  querySelectorAll(sel) { return sel === '#tabs button' ? tabBtns : []; },
  addEventListener() {}, hidden: false, body: {},
};
function fullRow(sym, kind, lot) {
  return {
    symbol: sym, kind, tag: kind === 'index' ? '[INDEX]' : '[STOCK]', time: '10:42', side: 'WAIT', waitReasons: ['score 4/10 < 8'],
    score: { shown: 4, sign: '+', raw: 6, rawMax: 15, has: 12, of: 12, parts: [{ key: 'ema_cross', has: true, points: 0 }] },
    ema: { cross: 'BULL 9×21', valid: true, why: 'ok', crossTime: '10:05', crossPrice: 1050.5, barsSince: 7, sinceCrossPct: 1.2, crossBarT: 1791780300000 },
    iv: { now: 35.38, src: 'chain', dOpen: -0.18, vs7: 3.1, avg7: 32.2, pct: 91.4, pctDays: 93, pctMinDays: 20 },
    oi: { buildup: 'Short covering (ATM±2 options)', d15Pct: -0.15, window: '15 min', pcr: 0.62 },
    volX: 0.67, vwap: { value: 1055.9, side: 'above' }, nifty: { side: 'UP', effect: 1 }, sector: { index: 'FINNIFTY', side: 'UP', why: 'sector' },
    rsPct: 1.66, optFlow: { ok: false, why: 'premium below VWAP' }, roomPct: 5.37,
    expMove: { pct: 2.17, capped: false, atr15: 5.4, atrDaily: 28 }, beMove: { pct: 5.24 }, thetaRsHr: -68.2,
    potential: { atm: { px1: 1.39, px2: 1.96, prob: 0.53, probLabel: 'approx (|delta|)', measured: { measured: true, n: 689, days: 4, key: 'K', p2: 0.003 } } },
    mismatch: { title: 'Silent build-up', hm: '10:40' },
    legs: {
      atm: { strike: 1060, type: 'CE', premium: 29.5, bid: 29.5, ask: 29.9, spreadPct: 1.3, lot, plan: { oneLot: 14750, lots: 1, sl: 20.65, target: 47.2, lossRs: 4493, profitRs: 8762 } },
      otm1: { strike: 1080, type: 'CE', premium: 21 },
    },
    lot, lotSrc: kind === 'index' ? 'instrument registry' : 'EMA scanner (NSE lot file = Dhan master)',
    news: { score: 4.3, sign: 1, title: 'headline' }, flags: ['IV TOO HIGH'], stale: false,
  };
}
const R1 = fullRow('ABCSTOCK', 'stock', 777);                 // 777: a lot size no index has — proves Lot is read, not assumed
const R2 = fullRow('GAPSTOCK', 'stock', 500);                 // fields NOT sent by the server (keys deleted, not null)
delete R2.iv; delete R2.news; delete R2.mismatch; delete R2.legs.atm.plan.lots; delete R2.rsPct; delete R2.sector;
const R3 = fullRow('MIDCPNIFTY', 'index', null);              // the registry has no lot → "—"
const R4 = fullRow('EVIL', 'stock', 50);
R4.symbol = EVIL; R4.news.title = EVIL; R4.mismatch.title = EVIL; R4.oi.buildup = EVIL; R4.flags = [EVIL];
const TABLE = { ok: true, at: new Date().toISOString(), rows: [R1, R2, R3, R4], honesty: ['paper only'], market: { open: true }, columns: SPEC };
const FIX = { '/api/option-system': { ok: true, keys: [] }, '/api/iv-oi-ema/table': TABLE };
const fetchFake = (u) => Promise.resolve({ json: () => Promise.resolve(JSON.parse(JSON.stringify(FIX[u.replace('?force=1', '')] || { ok: false, error: 'no fixture ' + u }))) });
const TK_CALLS = { opts: null, views: [] };
const win = {
  console, addEventListener() {},
  UIKit: {
    sideChip: (s) => '<span class="chip">' + String(s) + '</span>', scoreChip: (v) => '<span class="score">' + v + '</span>', badge: (k, t) => '<span class="b">' + (t || k) + '</span>', empty: (k, t) => t || k,
    openChart: () => Promise.resolve(), market: () => ({ c: 'open' }),
    table: (t, o) => { TK_CALLS.opts = o; return Promise.resolve({ view: (n, d) => TK_CALLS.views.push({ n, d }) }); },
  },
};
win.window = win;
const ctx = vm.createContext({
  BarsChip: require('../public/js/bars-chip.js'),  // T141 helper
  window: win, document, location: { search: '', origin: 'http://x', pathname: '/iv-oi-ema.html' }, history: { replaceState() {} }, fetch: fetchFake,
  EventSource: function () { return { addEventListener() {} }; }, console, URL, URLSearchParams, Date, Math, Number, String, JSON, isFinite, Object, Array, Promise,
  setTimeout, setInterval: () => 0, getComputedStyle: () => ({}), UIKit: win.UIKit,
});
vm.runInContext(view, ctx, { filename: 'iv-oi-ema-view.js' });
const tick = () => new Promise((r) => setTimeout(r, 15));

(async () => {
  await tick(); await tick();
  const head = $('th').innerHTML, body = $('tb').innerHTML;
  const ths = [...head.matchAll(/<th[^>]*>([^<]*)<\/th>/g)].map((m) => m[1].replace(/&amp;/g, '&'));

  // ── 1. all 38 spec headers, in order → all 38 in the Columns picker ─────
  ok(ths.length === 38 && ths.join('|') === SPEC.join('|'), 'the STOCKS table renders the 38 spec headers in the spec order');
  ok(JSON.stringify(win.ivOiEma.columns) === JSON.stringify(SPEC), 'window.ivOiEma.columns === the spec list (the picker lists every header label)');
  ok(JSON.stringify(TABLE.columns) === JSON.stringify(SPEC), 'the API fixture column list matches the spec too');

  // ── 2. a field not sent → "—" + "not provided by the server yet" ────────
  const rowHtml = (sym) => { const i = body.indexOf('data-s="' + sym + '"'); const j = body.indexOf('</tr>', i); return body.slice(i, j); };
  const cells = (sym) => [...rowHtml(sym).matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => m[1]);
  const gap = cells('GAPSTOCK'), full = cells('ABCSTOCK');
  ok(gap.length === 38 && full.length === 38, 'every row has 38 cells');
  const MISS = '<span class="mut miss" title="not provided by the server yet">—</span>';
  ['IV Now', 'IV Δ Open', 'IV vs 7D', 'IV %ile', 'News ±', 'Mismatch', 'Lots', 'RS %', 'Sector'].forEach((c) =>
    ok(gap[SPEC.indexOf(c)] === MISS, 'absent field → "—" with "not provided by the server yet": ' + c));
  ok(full.every((h) => h.indexOf('not provided by the server yet') < 0), 'a row with every field sent shows no "not provided" cell');
  ok(gap[SPEC.indexOf('Exp Move %')].indexOf('2.17') >= 0 && gap[SPEC.indexOf('1-Lot ₹')].indexOf('14,750') >= 0, 'the sent fields of the same row still show their values');

  // ── 3. Lot only from the backend ─────────────────────────────────────────
  ok(/>777</.test(full[SPEC.indexOf('Lot')]), 'Lot shows the row\'s r.lot (777) as sent');
  tabBtns[1].onclick(); await tick();
  const ib = $('tb').innerHTML, i3 = ib.indexOf('data-s="MIDCPNIFTY"');
  const l3 = [...ib.slice(i3, ib.indexOf('</tr>', i3)).matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => m[1])[SPEC.indexOf('Lot')];
  tabBtns[0].onclick(); await tick();
  ok(/>—</.test(l3) && /no lot from instrument registry/.test(l3), 'Lot null (registry has none) → "—" with the source in the tooltip, no guess');
  const code = strip(view);
  ok(!/\b(NIFTY|BANKNIFTY|SENSEX|FINNIFTY|MIDCPNIFTY)['"]?\s*:\s*\d/.test(code), 'no index → number map in the page script');
  ok(!/\blot(Size)?\s*[:=]\s*\d/i.test(code) && !/\|\|\s*(15|20|25|30|35|40|50|65|75|120)\b/.test(code), 'no hard-coded lot size or lot fallback in the page script');

  // ── 4. picker: default set + per-view list + phone cards ────────────────
  const DH = win.ivOiEma.defaultHidden;
  ok(TK_CALLS.opts && JSON.stringify(TK_CALLS.opts.defaultHidden) === JSON.stringify(DH), 'UIKit.table gets the default-hidden list');
  ok(DH.every((l) => SPEC.indexOf(l) >= 0), 'every default-hidden label is a spec column');
  const visible = SPEC.filter((l) => DH.indexOf(l) < 0);
  ok(visible.length >= 12 && visible.length <= 20, 'the default shows a readable ' + visible.length + ' of 38 columns');
  ['Time', 'Symbol', 'Side', 'Score x/10 ±', 'EMA Cross', 'IV Now', 'Potential X', 'Lot', '1-Lot ₹', 'Flags'].forEach((c) => ok(visible.indexOf(c) >= 0, 'default set keeps ' + c));
  ok(TK_CALLS.views.length >= 1 && TK_CALLS.views[0].n === 'main' && TK_CALLS.views[0].d === DH, 'STOCKS uses the "main" column view with the default list');
  tabBtns[2].onclick(); await tick();
  const last = TK_CALLS.views[TK_CALLS.views.length - 1];
  ok(last.n === 'multiplier' && last.d.length === 0, 'a board tab switches to its own column view (nothing hidden by default)');
  tabBtns[0].onclick(); await tick();
  ok(TK_CALLS.views[TK_CALLS.views.length - 1].n === 'main', 'back on STOCKS → the main view again');
  const card = TK_CALLS.opts.card;
  ok(card.keys.slice(0, 3).every((k) => visible.indexOf(k) >= 0) && visible.indexOf(card.title[0]) >= 0, 'phone cards: title + the 3 key columns are in the default set');

  // ── 5. persistence in ui-table.js (localStorage through try/catch) ──────
  function uiTable(storage) {
    const counts = {};
    const w = { addEventListener() {}, matchMedia: () => ({ matches: false }) };
    w.window = w;
    w.agCatch = (tag, e, why) => { counts[tag] = (counts[tag] || 0) + 1; };
    const c = vm.createContext({ window: w, localStorage: storage, document: { head: { appendChild() {} } }, JSON, Array, String, Number, Object, Math, console });
    vm.runInContext(tableJs, c, { filename: 'ui-table.js' });
    return { T: w.UITable.Table, counts };
  }
  const mem = {}; const LS = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); } };
  const { T } = uiTable(LS);
  const stub = () => ({ key: 'iv-oi-ema', hidden: [], defHidden: [], sig: 'x', decorate() { this.dec = (this.dec || 0) + 1; } });
  const a = stub();
  T.prototype.view.call(a, 'main', DH);
  ok(JSON.stringify(a.hidden) === JSON.stringify(DH) && a.hideKey === 'iv-oi-ema-main-hide', 'nothing stored → the default list, key iv-oi-ema-main-hide');
  T.prototype.setHidden.call(a, 'PCR', false); T.prototype.setHidden.call(a, 'Flags', true);
  ok(JSON.parse(mem['ag-uit-iv-oi-ema-main-hide']).indexOf('PCR') < 0 && JSON.parse(mem['ag-uit-iv-oi-ema-main-hide']).indexOf('Flags') >= 0, 'ticking PCR / unticking Flags is stored');
  const b = stub(); T.prototype.view.call(b, 'main', DH);
  ok(b.hidden.indexOf('PCR') < 0 && b.hidden.indexOf('Flags') >= 0, 'a fresh load reads the stored choice back (survives reload)');
  const c2 = stub(); T.prototype.view.call(c2, 'writing', []);
  ok(c2.hidden.length === 0 && !('ag-uit-iv-oi-ema-writing-hide' in mem), 'another view has its own list (main choice does not leak into a board)');
  T.prototype.resetHidden.call(b, []);
  ok(mem['ag-uit-iv-oi-ema-main-hide'] === '[]', '"Show all" stores [] — a stored empty list wins over the default');
  const d = stub(); T.prototype.view.call(d, 'main', DH);
  ok(d.hidden.length === 0, 'after Show all, a reload keeps every column');
  T.prototype.resetHidden.call(d, DH);
  ok(JSON.parse(mem['ag-uit-iv-oi-ema-main-hide']).length === DH.length, '"Default" restores the default list');
  const bad = uiTable({ getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } });
  const e = stub();
  bad.T.prototype.view.call(e, 'main', DH);
  bad.T.prototype.setHidden.call(e, 'PCR', false);
  ok(e.hidden.length === DH.length - 1 && bad.counts['ui-table.store'] >= 2, 'storage blocked → default list, no throw, counted by agCatch (not silent)');
  ok(/uit-cols-def/.test(tableJs) && /defaultHidden/.test(tableJs), 'the chooser has a "Default" button when a default list is given');

  // ── 6. escaping ───────────────────────────────────────────────────────────
  ok(!/<img src=x/.test(body), 'backend strings escaped in the main table (no raw <img>)');
  ok(/&lt;img src=x onerror=alert\(1\)&gt;/.test(body), 'the evil symbol / news / mismatch / flag text appears escaped');

  // ── 7. T172 IV %ile cell: "short" only when the backend's counts say so ──
  const P = win.ivOiEma.ivPctCell;
  // live /api/iv-oi-ema/table 2026-10-13 12:3x IST, FINNIFTY row (iv fields as sent)
  const FIN = { now: null, ce: null, pe: null, at: null, src: null, dOpen: null, d30: null, vs7: null, avg7: 16.571428571428573, pct: null, pctDays: 93, pctMinDays: 20, rising: null, level: null, history: 'IV history short (93/20 days)' };
  const fin = P(FIN);
  ok(/>n\/a</.test(fin) && !/>short/.test(fin), 'live FINNIFTY (pct null, 93 of 20 days, IV Now null) → "n/a", not "short 93/20d"');
  ok(/no live IV reading now/.test(fin) && /server: IV history short \(93\/20 days\)/.test(fin), 'tooltip: no live IV now + the server text as sent');
  ok(P({ now: 21, pct: null, pctDays: 7, pctMinDays: 20, history: 'IV history short (7/20 days)' }).indexOf('>short 7/20d<') >= 0, 'pctDays 7 < pctMinDays 20 → "short 7/20d"');
  ok(P({ now: 21, pct: 91.4, pctDays: 93, pctMinDays: 20 }) === '91', 'pct sent → the number (no tag)');
  const nd = P({ now: 21, pct: null, pctDays: null, pctMinDays: 20 });
  ok(/>—</.test(nd) && /— of 20 days needed/.test(nd) && !/has 0/.test(nd) && !/>short/.test(nd), 'pctDays null → "—", never 0 days, never "short"');
  ok(!/<img/.test(P({ now: null, pct: null, history: EVIL })), 'server history text escaped');

  // ── 8. T149 INDEX tab: no blank row — "n/a — <reason>" in the cell, reason as sent ──
  const IDX = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'ui-ivoiema-index-2026-10-19.json'), 'utf8')).rows;
  const txt = (h) => h.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&');
  for (const r of IDX) {
    const c = txt(P(r.iv));
    ok(c.trim() !== '' && c.trim() !== '—', 'T149 ' + r.symbol + ' IV %ile cell is not blank / "—" (' + c + ')');
    if (r.iv.pct === null) ok(c === 'n/a — ' + r.iv.history, 'T149 ' + r.symbol + ' → "n/a — " + the server reason as sent');
    else ok(c === String(Math.round(r.iv.pct)), 'T149 ' + r.symbol + ' pct sent → the number only');
  }
  ok(/class="mut t149-why"/.test(P(IDX[1].iv)), 'T149 reason in its own wrapping span (.t149-why)');
  ok(P({ now: null, pct: null, pctDays: 97, pctMinDays: 20, history: null }).indexOf('t149-why') < 0, 'T149 no server reason → plain "n/a", no empty " — "');
  ok(/\.t149-why\{[^}]*white-space:normal/.test(fs.readFileSync(path.join(PUB, 'iv-oi-ema.html'), 'utf8')), 'T149 .t149-why wraps (the main table cells are nowrap)');

  console.log(`\n${pass} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
