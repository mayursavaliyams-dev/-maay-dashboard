/**
 * ui-oi — T113 oi.html vs PROMPT-FULL-UI-UPDATE Part B + the oi.html row of Part C
 * (docs/233-UI-FOLLOWUPS.md "T113 oi.html vs Part C").
 * Run: node test/ui-oi.test.js
 *
 * @test:regression @test:unit
 *
 * Logic half: the page's whole inline <script> runs in a vm against a stub DOM with a controllable clock, so the
 * checks exercise the page's own code:
 *   · the server's `fallback` flag is a visible basis banner (full day / intraday all / partial / shorter window);
 *   · null ≠ 0 — missing ΔOI draws no bar and reads "—"; missing OI → PCR "—" in hpVal, gauge, summary, table;
 *     a real 0 ΔOI still reads 0;
 *   · STALE — FRESH / SLOW CHAIN / STALE nm / STALE · read failed (data kept, time shown) / NO DATA / CLOSED;
 *   · server text in the signals (buildup, action, type, net label) is escaped; a not-ok / failed signals read
 *     says "signals unavailable" and is counted by agCatch; PREMIUM NOT READ when premiumAware is false.
 * Source half: IDs pcrGauge / buyList / sellList / hpVal and both endpoints kept; no new endpoint; no order action;
 *   no silent catch; no GEX; v2 shell; data-fit (no page scroll at 1366).
 * Browser half (1366/390, dark+light, page scroll 0, console) is a headless Edge run — reports/ui/2026-10-12/t113-*.png.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const PUB = path.join(__dirname, '..', 'public');
const page = fs.readFileSync(path.join(PUB, 'oi.html'), 'utf8');
const inline = (page.match(/<script>([\s\S]*?)<\/script>/) || [])[1] || '';
const EVIL = '<img src=x onerror=alert(1)>';

console.log('ui-oi (T113: fallback banner, null "—" not 0, STALE, escaping, IDs/endpoints kept)');

// ── stub DOM + clock ───────────────────────────────────────────────────────
const els = {};
function mkEl(id) {
  const cls = new Set();
  return {
    id, innerHTML: '', textContent: '', title: '', className: '', style: {}, dataset: {}, clientWidth: 900,
    parentElement: { clientWidth: 928 },
    classList: { add: c => cls.add(c), remove: c => cls.delete(c), contains: c => cls.has(c), toggle: (c, on) => { (on === undefined ? !cls.has(c) : on) ? cls.add(c) : cls.delete(c); } },
    _cls: cls, setAttribute() {}, getAttribute() { return null; }, addEventListener() {},
  };
}
const $ = id => els[id] || (els[id] = mkEl(id));
const wraps = [mkEl('w1'), mkEl('w2')];
let clock = Date.UTC(2026, 9, 12, 5, 30);           // Mon 2026-10-12 11:00 IST — market open
class FakeDate extends Date {
  constructor(...a) { if (a.length) super(...a); else super(clock); }
  static now() { return clock; }
}
let fetchImpl = () => new Promise(() => {});
const calls = [];
const caught = [];
const ctx = {
  console: { log() {}, warn() {}, error() {} },
  document: { getElementById: $, querySelectorAll: s => (s === '.wrap' ? wraps : []), addEventListener() {} },
  fetch: (...a) => { calls.push(a[0]); return fetchImpl(...a); },
  setInterval() {}, clearInterval() {}, setTimeout() {}, Date: FakeDate, Math, Number, String, JSON, Promise, Array, Object, Set, isFinite, parseFloat, parseInt,
  location: { origin: '' },
};
ctx.window = ctx;
ctx.addEventListener = () => {};
ctx.agCatch = (tag, e) => caught.push(tag);
vm.createContext(ctx);
vm.runInContext(inline + '\n;this.__t = { setWin: w => { WINDOW = w; }, setInst: i => { INST = i; }, basisInfo, renderFresh, load, loadSignals, draw, fmtOI, ratio, sumKnown };', ctx, { filename: 'oi.inline.js' });
const T = ctx.__t;
const flush = async () => { for (let i = 0; i < 6; i++) await new Promise(r => setImmediate(r)); };
const reply = body => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
const leg = o => Object.assign({ changeOI: 1000, oi: 50000, volume: 900 }, o);
const chain = (strikes, extra) => Object.assign({ instrument: 'NIFTY', atmStrike: 22400, spotPrice: 22380, window: 'full', snapshots: 10, baselineAt: null, strikes }, extra);
const sigOk = { ok: true, premiumAware: false, net: { bias: 'BEARISH', label: 'Call writing' }, buy: [], sell: [] };
const route = (oi, sig) => url => /oi-signals/.test(url) ? (sig instanceof Error ? Promise.reject(sig) : reply(sig)) : (oi instanceof Error ? Promise.reject(oi) : reply(oi));

(async () => {
  // ── pure helpers ─────────────────────────────────────────────────────────
  ok(T.fmtOI(null) === '—' && T.fmtOI(undefined) === '—' && T.fmtOI(NaN) === '—' && T.fmtOI(0) === '0', 'fmtOI: missing → "—", a real 0 → "0"');
  ok(T.ratio(null, 5) === null && T.ratio(5, 0) === null && T.ratio(0, 5) === null && Math.abs(T.ratio(6, 5) - 1.2) < 1e-9, 'ratio: missing or zero total → null (no PCR), never 0');
  ok(T.sumKnown([{ v: null }, { v: undefined }], r => r.v) === null && T.sumKnown([{ v: 0 }, { v: null }], r => r.v) === 0, 'sumKnown: all missing → null; a real 0 stays 0');

  // ── fallback / basis banner ──────────────────────────────────────────────
  const fb = [{ strike: 22350, ce: leg(), pe: leg(), fallback: true }, { strike: 22400, ce: leg(), pe: leg(), fallback: true }];
  let b = T.basisInfo(chain(fb), fb, 'full');
  ok(b.kind === 'info' && /FALLBACK/.test(b.tag) && /ESTIMATED/.test(b.tag) && /2 of 2 strikes/.test(b.text) && /previous close/.test(b.text), 'Full Day: FALLBACK · ESTIMATED BASIS banner with "2 of 2 strikes" vs previous close');
  b = T.basisInfo(chain(fb, { snapshots: 3 }), fb, '30');
  ok(b.kind === 'warn' && /FALLBACK · ESTIMATED/.test(b.tag) && /30m window/.test(b.text) && /3 snapshots/.test(b.text), 'intraday with no snapshot: amber FALLBACK · ESTIMATED naming the window');
  const part = [fb[0], { strike: 22400, ce: leg(), pe: leg() }];
  b = T.basisInfo(chain(part, { baselineAt: '10:30' }), part, '30');
  ok(b.kind === 'warn' && b.tag === 'PARTIAL FALLBACK' && /1 of 2 strikes/.test(b.text), 'some strikes without a baseline: PARTIAL FALLBACK');
  const real = [{ strike: 22400, ce: leg(), pe: leg() }];
  b = T.basisInfo(chain(real, { baselineAt: '10:50' }), real, '180');   // clock 11:00 → only 10 min of a 3 Hr window
  ok(b.kind === 'warn' && b.tag === 'SHORTER WINDOW' && /10 min/.test(b.text), 'a 3Hr window whose oldest snapshot is 10 min old says SHORTER WINDOW');
  b = T.basisInfo(chain(real, { baselineAt: '10:30' }), real, '30');
  ok(b.tag === 'SNAPSHOT DIFF' && /10:30/.test(b.text), 'a real snapshot diff says so, with its baseline time');
  b = T.basisInfo(chain([]), [], 'full');
  ok(b.kind === 'down' && b.tag === 'NO CHAIN', 'no strikes → NO CHAIN, not an empty chart');

  // ── first load: loading, then FRESH, banner visible ──────────────────────
  T.renderFresh();
  ok(/LOADING/.test($('oiFresh').innerHTML), 'before the first reply the freshness badge says LOADING');
  const rows = [
    { strike: 22350, ce: leg({ changeOI: null }), pe: leg({ changeOI: 0 }), fallback: true },
    { strike: 22400, ce: leg({ changeOI: 2000 }), pe: leg({ changeOI: null }), fallback: true },
  ];
  fetchImpl = route(chain(rows), sigOk);
  await T.load(); await flush();
  ok(/FALLBACK/.test($('oiBasis').innerHTML) && /k-info/.test($('oiBasis').className), '#oiBasis shows the FALLBACK banner when the chain is a fallback');
  ok(/FRESH/.test($('oiFresh').innerHTML), 'a quick good read is FRESH');
  const svg = $('chart').innerHTML;
  ok((svg.match(/class="bar-ce"/g) || []).length === 1 && (svg.match(/class="bar-pe"/g) || []).length === 1, 'missing ΔOI draws no bar (one CE + one PE bar from two strikes)');
  ok(/CE 22350: no ΔOI/.test(svg) && /PE 22400: no ΔOI/.test(svg) && />—</.test(svg), 'a missing ΔOI is marked "—" with a "no ΔOI" tooltip');
  ok(/PE 22350: 0</.test(svg), 'a real 0 ΔOI still reads 0');
  ok(/Call OI change <\/span><b[^>]*>\+2K</.test($('summary').innerHTML), 'totals sum only the values that exist');

  // all ΔOI and OI missing → "—" everywhere, never 0
  const blank = [{ strike: 22400, ce: { changeOI: null, oi: null, volume: null }, pe: { changeOI: undefined, oi: undefined, volume: undefined }, fallback: true }];
  fetchImpl = route(chain(blank), sigOk);
  await T.load(); await flush();
  ok($('hpVal').textContent === '—', 'hpVal: no OI → "—" (was "--"/0)');
  ok(/pg-val[^>]*>—</.test($('pcrGauge').innerHTML) && /no OI/.test($('pcrGauge').innerHTML), 'PCR gauge: no OI → "—" and "no OI", no fake 50/50 bar');
  const sm = $('summary').innerHTML.replace(/<[^>]*>/g, ' ');
  ok(/PCR \(OI\)\s+—/.test(sm) && /Call OI change\s+—/.test(sm) && /Put OI change\s+—/.test(sm) && /PCR \(ΔOI\)\s+—/.test(sm), 'summary: PCR, ΔOI totals and PCR(ΔOI) are "—"');
  const tb = $('pcrTable').innerHTML.replace(/<[^>]*>/g, ' ');
  ok(!/\b0K\b/.test(tb) && !/(^|\s)0(\s|$)/.test(tb) && /—\s+÷\s+—/.test(tb), 'PCR table: missing totals are "—", never 0');

  // readable gauge with real OI
  const good = [{ strike: 22400, ce: leg({ oi: 100 }), pe: leg({ oi: 75 }) }];
  fetchImpl = route(chain(good, { baselineAt: '10:59' }), sigOk);
  T.setWin('5');
  await T.load(); await flush();
  const g = $('pcrGauge').innerHTML;
  ok(/0\.75/.test(g) && /Put 43%/.test(g) && /Call 57%/.test(g) && /<b>0\.8<\/b>/.test(g) && /<b>1\.2<\/b>/.test(g) && /aria-label="PCR 0\.75/.test(g), 'PCR gauge readable: value, Put %/Call %, 0.8 and 1.2 marks, spoken label');
  T.setWin('full');

  // ── STALE ────────────────────────────────────────────────────────────────
  clock += 4 * 60000; T.renderFresh();
  ok(/STALE 4m/.test($('oiFresh').innerHTML) && wraps[0]._cls.has('is-stale'), '4 min after the last good read (market open) → STALE 4m, panels greyed');
  fetchImpl = route(new Error('HTTP 503'), sigOk);
  await T.load(); await flush();
  ok(/STALE · read failed/.test($('oiFresh').innerHTML) && /showing data from \d\d:\d\d/.test($('updTxt').textContent), 'a failed read keeps the last data, says STALE · read failed and shows its time');
  ok(/0\.75/.test($('pcrGauge').innerHTML), '…and the last data is still on screen (not wiped)');
  ok(caught.includes('oi.load'), 'the failed read is counted by agCatch (oi.load)');
  // slow chain
  fetchImpl = url => /oi-signals/.test(url) ? reply(sigOk) : new Promise(r => { clock += 7000; r({ json: () => Promise.resolve(chain(good)) }); });
  await T.load(); await flush();
  ok(/SLOW CHAIN 7\.0s/.test($('oiFresh').innerHTML) && !wraps[0]._cls.has('is-stale'), 'a 7 s chain read says SLOW CHAIN 7.0s (index chains took 5–13 s today)');
  // market closed
  clock = Date.UTC(2026, 9, 12, 10, 30);   // 16:00 IST
  fetchImpl = route(chain(good), sigOk);
  await T.load(); await flush();
  ok(/CLOSED · read/.test($('oiFresh').innerHTML), 'after the close the badge says CLOSED with the read time, not FRESH');

  // ── T116: the REAL /api/oi-change + /api/oi-signals after S1's 16:18 restart send chainAt (ms) + chainAgeSec ──
  const LIVE_FX = f => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'ui-live-2026-10-12', f), 'utf8'));
  const LOC = LIVE_FX('oi-change.json'), LSIG = LIVE_FX('oi-signals.json');
  ok(typeof LOC.chainAt === 'number' && typeof LOC.chainAgeSec === 'number' && LOC.strikes.every(s => s.fallback === true), 'live shape: chainAt (ms), chainAgeSec, every strike fallback:true in the full-day window');
  fetchImpl = route(Object.assign({}, LOC, { chainAt: clock - 120000 }), LSIG);   // the test clock is 16:00 IST; the sample's chainAt was 17:09
  await T.load(); await flush();
  ok(/CLOSED · chain \d\d:\d\d/.test($('oiFresh').innerHTML) && /server chainAt/.test($('oiFresh').innerHTML), 'live, after the close: CLOSED · chain HH:MM, tooltip names the server chainAt');
  ok(/FALLBACK · ESTIMATED BASIS/.test($('oiBasis').innerHTML) && /fallback on 6 of 6 strikes/.test($('oiBasis').innerHTML), 'live: all-fallback chain → the estimated-basis banner with the real counts');
  ok(/Call writing dominant/.test($('sigNet').textContent) && /PREMIUM NOT READ/.test($('sigBasis').innerHTML) && !/₹\+/.test($('buyList').innerHTML), 'live signals: net label as sent, premiumAware:false → PREMIUM NOT READ, pxChg null → no ₹ change');
  // market open, chain 4 min old although the page read it just now → STALE from the CHAIN's age
  clock = Date.UTC(2026, 9, 12, 5, 30);
  fetchImpl = route(Object.assign({}, LOC, { chainAt: clock - 4 * 60000 }), LSIG);
  await T.load(); await flush();
  ok(/STALE 4m/.test($('oiFresh').innerHTML), 'live chainAt 4 min old → STALE 4m even though the read itself was instant');
  fetchImpl = route(Object.assign({}, LOC, { chainAt: clock + 3600e3 }), LSIG);
  await T.load(); await flush();
  ok(/FRESH/.test($('oiFresh').innerHTML) && /did not report when the chain itself arrived/.test($('oiFresh').innerHTML), 'a future chainAt is not trusted → falls back to the read time and says so');
  clock = Date.UTC(2026, 9, 12, 5, 30);

  // ── signals: escaping, not-ok, failure, premium flag ─────────────────────
  fetchImpl = route(chain(good), { ok: true, premiumAware: false, net: { bias: 'BULLISH', label: EVIL },
    buy: [{ strike: 22400, type: EVIL, oiChg: null, pxChg: null, buildup: EVIL, action: EVIL }], sell: [] });
  await T.load(); await flush();
  const bl = $('buyList').innerHTML;
  ok(!/<img/.test(bl) && (bl.match(/&lt;img/g) || []).length >= 3, 'signals: buildup, type and action are escaped');
  ok($('sigNet').textContent.includes(EVIL) && !/<img/.test($('sigNet').innerHTML), 'net label goes in as text');
  ok(/ΔOI —/.test(bl) && !/ΔOI \+0/.test(bl), 'a missing oiChg reads "ΔOI —", not +0');
  ok(/PREMIUM NOT READ/.test($('sigBasis').innerHTML), 'premiumAware false → PREMIUM NOT READ (writer assumption) badge');
  ok(/not an order/.test(bl), 'each idea carries a "not an order" tooltip');
  fetchImpl = route(chain(good), { ok: false, error: 'no chain' });
  await T.loadSignals(); await flush();
  ok(/signals unavailable — no chain/.test($('buyList').innerHTML) && /signals unavailable/.test($('sellList').innerHTML), 'a not-ok signals reply says "signals unavailable", not "loading…" forever');
  fetchImpl = route(chain(good), new Error('boom'));
  await T.loadSignals(); await flush();
  ok(caught.includes('oi.signals') && /boom/.test($('buyList').innerHTML), 'a failed signals read is counted (oi.signals) and shown');

  // ── no data at all ───────────────────────────────────────────────────────
  // (fresh page state cannot be rebuilt in this vm; NO DATA is checked from the code path)
  ok(/badge\('down', 'NO DATA'/.test(inline), 'an error before any good read says NO DATA');

  // ── source half ──────────────────────────────────────────────────────────
  const ids = ['pcrGauge', 'buyList', 'sellList', 'hpVal', 'hpBias', 'hdrPcr', 'led', 'updTxt', 'title', 'chart', 'summary', 'sigNet', 'pcrTable', 'autoBtn', 'refreshBtn', 'oiBasis', 'oiFresh', 'sigBasis'];
  const missing = ids.filter(id => !new RegExp('id="' + id + '"').test(page));
  ok(missing.length === 0, `contract IDs kept (Part C: pcrGauge, buyList, sellList, hpVal) + T113 IDs${missing.length ? ' — missing: ' + missing.join(', ') : ''}`);
  ok(inline.includes('/api/oi-change?inst=') && inline.includes('/api/oi-signals?inst='), 'both endpoints still called');
  const apis = [...new Set((inline.match(/\/api\/[a-z0-9\-]+/gi) || []))];
  ok(apis.length === 2 && apis.every(a => /^\/api\/oi-(change|signals)$/.test(a)), 'no new endpoint: ' + apis.join(' '));
  ok(calls.every(u => /\/api\/oi-(change|signals)\?/.test(u)), 'every fetch made during the run went to those two endpoints');
  ok(!/method\s*:\s*['"](POST|PUT|DELETE)/i.test(inline) && !/placeOrder|\/order/i.test(inline), 'no order action (no POST, no order route)');
  ok(!/catch\s*(\([_a-zA-Z]*\)\s*)?\{\s*\}/.test(inline) && !/\.catch\(\(\)\s*=>\s*(null|\{\s*\})\)/.test(inline), 'no silent catch');
  ok(!/Number\([^)]*\)\s*\|\|\s*0/.test(inline), 'no Number(x)||0 left (Part B §1, was oi.html:220)');
  ok(!/\bgex\b|dealer.?gamma|net.?exposure/i.test(inline.replace(/\/\*[\s\S]*?\*\//g, '')), 'no GEX / exposure computed from OI');
  ok(/<html lang="en" data-ui="v2">/.test(page) && /\/css\/app\.css/.test(page) && /\/js\/ui-kit\.js/.test(page) && /\/js\/fit\.js/.test(page), 'v2 shell: data-ui, app.css, ui-kit.js, fit.js');
  ok(/<div data-fit>/.test(page), 'data region keeps its data-fit marker (owner rule 2026-10-12: no longer bounded — the page scrolls at full length)');
  ok(/INFO ONLY · no order/.test(page), 'the signals panel carries INFO ONLY · no order');
  console.log(`\nui-oi: ${pass} passed`);
})().catch(e => { console.error(e); process.exit(1); });
