/**
 * ui-optwatch — T68: /opt-watch.html on UIKit.table's data-source virtual mode (docs/233 "T68 opt-watch virtual table").
 * Run: node test/ui-optwatch.test.js
 *
 * @test:regression @test:unit
 *
 * No browser in this suite (the live numbers were taken in headless Edge, docs/233 T68). Instead:
 *   1. the page really hands its data to UIKit.table({ source }) and no longer draws rows itself;
 *   2. ui-table.js swin() runs on a stub DOM with 3,000 rows: the DOM holds a bounded band at every scroll
 *      position, a tick with the same rows patches in place, a new order rebuilds from the top;
 *   3. search / side / sort run over the FULL data set (the worker's filterSort), never over the drawn rows;
 *   4. the page's own cell markup escapes every value it prints (name, symbol, strike, type, title).
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const PUB = path.join(__dirname, '..', 'public');
const read = (f) => fs.readFileSync(path.join(PUB, f), 'utf8');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const inline = (html) => [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);

console.log('ui-optwatch (T68: opt-watch on UIKit.table virtual rows)');
const page = read('opt-watch.html'), js = inline(page).join('\n'), code = strip(js), table = read('js/ui-table.js'), worker = read('js/opt-watch-worker.js');

// ── 1. wiring ───────────────────────────────────────────────────────────────
{ let err = null; try { new vm.Script(js, { filename: 'opt-watch.inline.js' }); } catch (e) { err = e.message; } ok(!err, 'opt-watch inline script parses' + (err ? ': ' + err : '')); }
ok(/UIKit\.table\(table, \{[^}]*source: SRC/.test(code), 'the page calls UIKit.table(#owt, { source: SRC }) — the data-source virtual mode');
ok(/count: \(\) => pageLen\(\)/.test(code) && /key: \(i\) => DATA\.rows\[ORDER\[pageOff\(\) \+ i\]\]\.key/.test(code) && /row: \(i\) =>/.test(code) && /patch: \(tr, i\) =>/.test(code) && /csv: \(i\) =>/.test(code),
  'SRC gives count / key / row / patch / csv over DATA + ORDER, one page at a time (table standard v1, 29-11: pages of 100, was one 312-screen list)');
ok(/const PER_OPTS = \[50, 100, 200, 0\]/.test(code) && /PER_SAVED === null \|\| PER_SAVED === '' \? 100/.test(code), 'default 100 rows per page; 50 / 200 / all on choice; nothing saved → 100 (not "all")');
ok(/if \(sig !== VIEWSIG\) \{ VIEWSIG = sig; PAGE = 0; \}/.test(code), 'a new search / side / tab / sort goes back to page 1; a data tick keeps the page');
ok(/defaultHidden: \['Previous Close', 'UCL', 'LCL', '52 Wk High', '52 Wk Low', 'Average Price'\]/.test(code), 'desktop: 6 rarely used columns start hidden (Columns button brings them back) — 13 columns fit 1440 px');
ok(!/function paint\(/.test(code) && !/class="vsp"/.test(code) && !/tb\.innerHTML\s*=/.test(code), 'the page no longer draws rows or spacers itself (one virtual list: the shared helper)');
ok(/T\.refresh\(kind\)/.test(code) && /render\('order'\)/.test(code) && /render\('data'\)/.test(code), "a new search/sort → refresh('order'); a data tick → refresh('data')");
ok(/void td\.offsetWidth/.test(code) && /FLASH\.set\(r\.key/.test(code), 'a live tick still restarts the LTP flash on the real cell');
ok(/card: \{ title: \['Scrip'\], keys: \['LTP', 'Change %', 'OI'\] \}/.test(code) && /id="psort"/.test(page), 'phone: cards (Scrip · LTP · Change % · OI, chevron for every other column) and a Sort select for the hidden header arrows');
const COLS = ['Scrip Name', 'LTP', 'Change', 'Change %', 'One-side', 'Time', 'Bid', 'Ask', 'Volume', 'OI', 'Open', 'Previous Close', 'High', 'Low', 'UCL', 'LCL', '52 Wk High', '52 Wk Low', 'Average Price'];
ok(COLS.every((c) => code.includes(`'${c}']`)), 'same 18 columns as before + One-side (26-11 owner) = 19');
ok(["'/api/opt-watch?list='", "'/api/expiry-roll'"].every((u) => page.includes(u)) && ['q', 'side', 'ref', 'note', 'tabs', 'hd', 'tb', 'foot', 'kpi', 'roll'].every((id) => new RegExp('id="' + id + '"').test(page))
  && /new Worker\('\/js\/opt-watch-worker\.js'\)/.test(code) && /'ow_tab'/.test(code) && /'ow_sort'/.test(code) && /chart-any\.html\?q=/.test(code), 'same APIs, element IDs, worker, saved tab/sort and chart links');
ok(!/catch\s*\(\s*_?\s*\)\s*\{\s*\}/.test(code) && !/\.catch\(\(\) => \{\}\)/.test(code) && !/catch \(_\)/.test(code), 'no silent catch in the page script (every catch goes through agCatch)');
ok(/agCatch\('ui-table\.store', e, '/.test(table), 'ui-table.js: the storage catch is counted with its reason (agCatch)');

// ── 2. ui-table swin() on a stub DOM ────────────────────────────────────────
const sandbox = { console, window: null, document: null };
sandbox.window = sandbox;
sandbox.innerWidth = 1366; sandbox.innerHeight = 768;
sandbox.matchMedia = () => ({ matches: false });
sandbox.getComputedStyle = () => ({ overflowY: 'visible', overflowX: 'visible' });
sandbox.requestAnimationFrame = (f) => f();
vm.createContext(sandbox);
vm.runInContext(table, sandbox, { filename: 'ui-table.js' });
const Table = sandbox.UITable && sandbox.UITable.Table;
ok(typeof Table === 'function' && typeof Table.prototype.swin === 'function' && typeof Table.prototype.refresh === 'function', 'ui-table.js exposes the data-source mode (swin / refresh)');

function stub(n, rowH) {
  const writes = [];
  let scroll = 0, html = '';
  const drawnRows = () => [...html.matchAll(/<tr data-i="(\d+)"/g)].map((m) => Number(m[1]));
  const tb = {
    set innerHTML(v) { html = v; writes.push(v); }, get innerHTML() { return html; },
    getBoundingClientRect: () => ({ top: 100 - scroll }),
    querySelectorAll: () => drawnRows().map((i) => ({ i, _patched: 0, getAttribute: () => String(i), getBoundingClientRect: () => ({ top: 100 - scroll + i * rowH, bottom: 100 - scroll + (i + 1) * rowH }) })),
  };
  const attrs = {};
  const T = Object.create(Table.prototype);
  T.t = { tBodies: [tb], tHead: null, setAttribute: (k, v) => { attrs[k] = v; } };
  T.decorate = () => {};
  T.band = () => ({ top: 100, h: 600, clips: [] });
  let data = Array.from({ length: n }, (_, i) => ({ key: 'K' + i, v: i }));
  const patched = [];
  T.src = { overscan: 15, count: () => data.length, key: (i) => data[i].key, row: (i) => '<td>' + data[i].v + '</td>', patch: (tr, i) => patched.push(i), empty: () => 'no <b>rows</b>' };
  return { T, tb, attrs, writes, patched, drawnRows, setScroll: (y) => { scroll = y; }, setData: (d) => { data = d; } };
}
{
  const S = stub(3000, 40);
  S.T.swin('order');
  const first = S.drawnRows();
  ok(first.length > 0 && first.length <= 60 && first[0] === 0, `3,000 rows → ${first.length} drawn at the top (bounded, starts at row 0)`);
  ok(/height:0px/.test(S.tb.innerHTML) && new RegExp('height:' + (3000 - first.length) * 40 + 'px').test(S.tb.innerHTML), 'two spacer rows hold the height of every row not drawn');
  ok(S.attrs['aria-rowcount'] === '3001' && /aria-rowindex="2"/.test(S.tb.innerHTML), 'aria-rowcount / aria-rowindex keep the real size for assistive technology');
  let maxDrawn = 0, lastOk = true;
  for (const y of [400, 4000, 40000, 80000, 119000, 1e9]) {
    S.setScroll(y); S.T.swin('scroll');
    const d = S.drawnRows(); maxDrawn = Math.max(maxDrawn, d.length);
    const vis = Math.floor(Math.min(y, 3000 * 40) / 40);
    if (!(d[0] <= Math.min(vis, 2999) && d[d.length - 1] >= Math.min(vis + 14, 2999))) lastOk = false;
  }
  ok(maxDrawn <= 60, `scrolled anywhere in 3,000 rows the DOM never holds more than ${maxDrawn} rows`);
  ok(lastOk, 'the drawn band always covers the visible rows (top, middle, last row)');
  const before = S.writes.length;
  S.T.swin('scroll');
  ok(S.writes.length === before, 'a scroll inside the drawn band writes nothing (hysteresis)');
  S.T.swin('data');
  ok(S.writes.length === before && S.patched.length === S.drawnRows().length, 'a data tick with the same rows on screen patches them in place (no rebuild)');
  S.setData(Array.from({ length: 3000 }, (_, i) => ({ key: 'R' + (2999 - i), v: 2999 - i })));
  S.T.swin('data');
  ok(S.writes.length === before + 1, 'a data tick that changed which rows are on screen rebuilds the band');
  S.T.swin('order');
  ok(S.writes.length === before + 2, "refresh('order') always rebuilds (a new search/sort)");
  S.setData([]); S.T.swin('data');
  ok(S.tb.innerHTML.includes('no &lt;b&gt;rows&lt;/b&gt;') && S.attrs['data-uit-virtual'] === '0 rows, 0 drawn', 'zero rows → the page\'s empty text, escaped');
}

// ── 3. search / side / sort over the FULL data set ──────────────────────────
{
  const sbw = { self: {} }; sbw.self = sbw; vm.createContext(sbw); vm.runInContext(worker, sbw);
  const fsort = sbw.OptWatchCore.filterSort;
  const rows = Array.from({ length: 3000 }, (_, i) => ({ key: 'k' + i, name: (i % 3 ? 'HDFCBANK OCT ' : 'RELIANCE OCT ') + (600 + i) + (i % 2 ? ' CE' : ' PE'), type: i % 2 ? 'CE' : 'PE', kind: i % 2 ? 'CE' : 'PE', ltp: i === 2999 ? 9999 : (i === 5 ? null : i % 97) }));
  const o = fsort(rows, { q: '', side: '', sort: 'ltp', dir: -1 });
  ok(o.length === 3000 && o[0] === 2999 && o[o.length - 1] === 5, 'sort LTP high → low ranks all 3,000 rows: the last API row comes first, the null price last');
  const q = fsort(rows, { q: 'reliance', side: 'CE', sort: '', dir: -1 });
  const want = rows.filter((r) => /RELIANCE/.test(r.name) && r.type === 'CE').length;
  ok(q.length === want && want > 400, `search + side filter the whole list (${want} rows match, far more than a drawn band)`);
}

// ── 4. escaping in the page's cell markup ───────────────────────────────────
{
  const grab = (re, what) => { const m = code.match(re); assert.ok(m, 'found ' + what); return m[0]; };
  const src = [
    grab(/const esc = [^\n]+/, 'esc'), grab(/const inr = [^\n]+/, 'inr'), grab(/const big = [^\n]+/, 'big'), grab(/const istOf = [^\n]+/, 'istOf'), grab(/const tm = [^\n]+/, 'tm'), grab(/const sgn = [^\n]+/, 'sgn'),
    grab(/function osCell\(r\) \{[\s\S]*?\n {2}\}/, 'osCell'),
    grab(/const frChip = [^\n]+/, 'frChip'), grab(/const frTitle = [^\n]+/, 'frTitle'),
    grab(/function cells\(r\) \{[\s\S]*?\n {2}\}/, 'cells'), grab(/const tdHtml = [^\n]+/, 'tdHtml'), grab(/const textOf = [^\n]+\n[^\n]+/, 'textOf'),
  ].join('\n');
  const sb = { LIVE: true, Date, Number, String, Math, encodeURIComponent };
  vm.createContext(sb); vm.runInContext(src + '\nthis.cells = cells; this.tdHtml = tdHtml; this.textOf = textOf; this.esc = esc;', sb);
  const evil = { kind: 'CE', sym: 'X<img src=x onerror=alert(1)>', name: 'X<img> "OCT"', strike: '"><script>1</script>', type: 'CE', expiry: '2026-10-27', ltp: 1.5, chg: 0.5, chgPct: 3, at: Date.now() - 300e3 };
  const h = sb.cells(evil).map((x) => sb.tdHtml(x, '')).join('');
  ok(!/<img|<script/i.test(h) && /&lt;img/.test(h) && /&quot;&gt;&lt;script&gt;/.test(h), 'symbol, name and strike are escaped in the cell HTML (no <img>/<script> gets through)');
  ok(/title="no new price for 5 min"/.test(h), 'a live price older than 2 minutes still says so (stale title kept)');
  { const base = { kind: 'STOCK', sym: 'AAA', name: 'AAA', ltp: 10, chg: 1, chgPct: 1, at: Date.now() };
    const td = (r) => sb.tdHtml(sb.cells(r)[4], '');
    const run = td({ ...base, osState: 'RUNNING', osDir: 1, osScore: 8.5, osSince: Date.parse('2026-11-26T13:45:00+05:30') });
    const st = td({ ...base, osState: 'STARTING', osDir: -1, osScore: 7.8, osSince: Date.parse('2026-11-26T10:49:00+05:30') });
    ok(/class="up"/.test(run) && /RUNNING<\/b> ▲ 13:45/.test(run) && /class="osst"/.test(st) && /STARTING<\/b> ▼ 10:49/.test(st) && />—</.test(td({ ...base, osState: 'IDLE' })) && />—</.test(td(base)),
      'One-side cell (26-11 owner): RUNNING ▲ 13:45 green, STARTING ▼ 10:49 amber, IDLE / not tracked → —'); }
  { const base = { kind: 'CE', sym: 'AAA', name: 'AAA DEC 100 CE', strike: 100, type: 'CE', expiry: '2026-12-29', ltp: 5, chg: 0, chgPct: 0, at: Date.now() };
    const tmc = (r) => sb.tdHtml(sb.cells(r)[5], '');
    ok(/fr f/.test(tmc({ ...base, fresh: 'FRESH', freshWhy: 'trade 1 s ago', lttAgeS: 1 })) && /fr q">QUOTE/.test(tmc({ ...base, fresh: 'QUOTE_ONLY', freshWhy: 'last trade 40 s ago', lttAgeS: 40, ref: 5.1 }))
      && /bid\/ask mid 5.1/.test(tmc({ ...base, fresh: 'QUOTE_ONLY', freshWhy: 'x', ref: 5.1 })) && /fr s">STALE/.test(tmc({ ...base, fresh: 'STALE', freshWhy: 'no packet for 40 s' })) && !/class="fr/.test(tmc(base)),
      'Time cell (26-11 owner): FRESH dot / QUOTE (mid in title) / STALE chip; saved rows carry no chip'); }
  ok(sb.esc(`a'b"c<d>&`) === 'a&#39;b&quot;c&lt;d&gt;&amp;', 'esc covers & < > " and \'');
  ok(sb.textOf('<a class="lk">HDFCBANK <u>720</u> <span class="ce">CE</span></a><small>NFO</small>') === 'HDFCBANK 720 CE NFO' && sb.textOf('—') === '—', 'CSV text = the cell as shown ("—" stays "—")');
}

console.log(`\nui-optwatch: ${pass} passed`);
