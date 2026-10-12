/**
 * ui-ami-heatmap — T112 ami-heatmap.html vs PROMPT-ami-heatmap-ui.md (docs/233-UI-FOLLOWUPS.md "T112 ami-heatmap vs its prompt").
 * Run: node test/ui-ami-heatmap.test.js
 *
 * @test:regression @test:unit
 *
 * Logic half: the page's whole inline <script> runs in a vm against a stub DOM (fetch never resolves until a test
 * hands it a reply), so the checks exercise the page's own code — no copy of the logic lives here:
 *   · PoP never prints a bare 100% (≥99%); unknown PoP is "—" and never sits on the green ramp;
 *   · all-zero Greeks from the feed (delta 0 with gamma/theta/vega 0) are "unknown", not Δ0.00 / PoP ≥99%;
 *     a tiny real delta reads Δ<0.01; a delta of 0 with a non-zero Greek stays a real 0;
 *   · no LTP → "—" and the cell is greyed "no data"; IV from a non-feed source is ESTIMATED;
 *   · the ATM row carries an ATM chip and is the ladder's one Tab stop; OI bars carry their real number;
 *   · loading / error / empty chain are three different messages; the snapshot time (not redraw time) is shown;
 *   · /api/hl-alerts replying with the index-event shape (no `alerts`) shows UNAVAILABLE with "—" counts, never
 *     "no H/L breaks yet"; an unreachable feed says so;
 *   · pushed AmiBroker text is escaped; VWAP "0.00" / ORB "--" render "—".
 * Source half: every contract ID and endpoint from PROMPT §2 is still on the page; no order action; no silent catch;
 *   v2 shell (data-ui, app.css, ui-kit.js); no GEX/exposure from OI.
 * Browser half (1366/390, dark+light, page scroll 0, console) is a headless Edge run — reports/ui/2026-10-12/t112-*.png.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const PUB = path.join(__dirname, '..', 'public');
const page = fs.readFileSync(path.join(PUB, 'ami-heatmap.html'), 'utf8');
const inline = (page.match(/<script>([\s\S]*?)<\/script>/) || [])[1] || '';
const EVIL = '<img src=x onerror=alert(1)>';

console.log('ui-ami-heatmap (T112: ≥99% PoP, null "—", all-zero Greeks unknown, ATM anchor, H/L shape honesty, escaping, IDs/endpoints kept)');

// ── stub DOM ───────────────────────────────────────────────────────────────
const els = {};
function mkEl(id) {
  const cls = new Set();
  return {
    id, innerHTML: '', textContent: '', title: '', style: {}, dataset: {}, clientHeight: 0, scrollTop: 0,
    classList: { add: c => cls.add(c), remove: c => cls.delete(c), contains: c => cls.has(c), toggle: (c, on) => { (on === undefined ? !cls.has(c) : on) ? cls.add(c) : cls.delete(c); } },
    _cls: cls, setAttribute() {}, getAttribute() { return null; }, querySelector() { return null; }, querySelectorAll() { return []; },
    contains() { return false; }, focus() {}, addEventListener() {}, getBoundingClientRect() { return { top: 0, bottom: 0, left: 0, right: 0 }; },
  };
}
const $ = id => els[id] || (els[id] = mkEl(id));
let fetchImpl = () => new Promise(() => {});
const ctx = {
  BarsChip: require('../public/js/bars-chip.js'),  // T141 helper
  console: { log() {}, warn() {}, error() {} },
  document: { getElementById: $, querySelector: () => $('__q'), querySelectorAll: () => [], addEventListener() {}, activeElement: null, documentElement: mkEl('html') },
  localStorage: { getItem: () => null, setItem() {} },
  fetch: (...a) => fetchImpl(...a),
  setInterval() {}, setTimeout() {}, Date, Math, Number, String, JSON, Promise, Array, Object, Set, isFinite, parseFloat, parseInt, encodeURIComponent,
};
ctx.window = ctx;
ctx.window.matchMedia = () => ({ matches: false });
ctx.window.instLot = i => ({ NIFTY: 65, SENSEX: 20, BANKNIFTY: 30 }[i] || null);
vm.createContext(ctx);
vm.runInContext(inline + '\n;this.__t = { legDelta, dTxt2, ivTxt, pop, popBadge, popTxt, escH, oiBar, renderHeatmap, paintPanel, paintAmi, loadHlAlerts, loadAmiFeed, store, INSTS };', ctx, { filename: 'ami-heatmap.inline.js' });
const T = ctx.__t;
const flush = () => new Promise(r => setImmediate(r));

// ── logic: PoP / delta / IV ────────────────────────────────────────────────
ok(T.popTxt(100) === '≥99%' && T.popTxt(99.2) === '≥99%' && T.popTxt(53.4) === '53%' && T.popTxt(null) === '—', 'popTxt: ≥99% at or above 99, "—" when unknown, never a bare 100%');
ok(/≥99%/.test(T.popBadge(100)) && !/>100%</.test(T.popBadge(100)) && /not probability of profit, not a safety guarantee/.test(T.popBadge(100)), 'popBadge(100) prints ≥99% with the not-a-safety-guarantee tooltip');
ok(/pop-unknown/.test(T.popBadge(null)) && />—</.test(T.popBadge(null)), 'popBadge(null) is a flat "—", not on the green ramp');
ok(T.legDelta({ delta: 0, gamma: 0, theta: 0, vega: 0 }) === null, 'all-zero Greeks from the feed → delta unknown (deep ITM call with delta 0 was PoP ≥99%)');
ok(T.legDelta({ delta: 0, gamma: 0.0001, theta: 0, vega: 0 }) === 0, 'delta 0 with a non-zero Greek stays a real 0');
ok(T.legDelta({ delta: null }) === null && T.legDelta({}) === null && T.legDelta(null) === null, 'absent delta → null');
ok(T.legDelta({ delta: -0.53, gamma: 0.001 }) === -0.53, 'a real delta passes through');
ok(/Δ—/.test(T.dTxt2(null, { delta: 0 })) && /all-zero Greeks/.test(T.dTxt2(null, { delta: 0 })), 'unknown delta prints Δ— and says the feed sent all-zero Greeks');
ok(T.dTxt2(-0.00146) === 'Δ<0.01' && T.dTxt2(0.47) === 'Δ0.47' && T.dTxt2(0) === 'Δ0.00', 'tiny real delta reads Δ<0.01 (was Δ0.00); a real 0 still reads Δ0.00');
ok(/—/.test(T.ivTxt({ iv: null })) && /—/.test(T.ivTxt({ iv: 0 })) && T.ivTxt({ iv: 15.2, ivSource: 'feed' }) === '15.2%', 'IV: absent/0 → "—", feed IV plain');
ok(/ESTIMATED/.test(T.ivTxt({ iv: 14, ivSource: 'bsm' })) && /est\./.test(T.ivTxt({ iv: 14, ivSource: 'bsm' })), 'IV from a non-feed source (bsm) is flagged ESTIMATED');
ok(T.escH(EVIL) === '&lt;img src=x onerror=alert(1)&gt;' && T.escH(null) === '', 'escH escapes markup');
ok(/aria-label="CE OI 1K — 50% of the largest CE OI/.test(T.oiBar('CE', 1000, '50')) && /not reported/.test(T.oiBar('PE', null, '0')), 'OI bar carries its real number (aria-label/title); missing OI says not reported');

// ── logic: one rendered ladder ─────────────────────────────────────────────
const leg = o => Object.assign({ ltp: 10, oi: 1000, changeOI: 0, volume: 5, iv: 15, ivSource: 'feed', delta: 0.3, gamma: 0.001, theta: -1, vega: 1, high: 12, low: 8 }, o);
const S = T.store.NIFTY;
S.tried = false; S.chain = null; T.renderHeatmap('NIFTY');
ok(/Loading chain/.test($('hm-NIFTY').innerHTML), 'before the first reply the ladder says "Loading chain…"');
S.tried = true; S.err = { why: 'HTTP 503', at: Date.now() }; T.renderHeatmap('NIFTY');
ok(/Chain unavailable/.test($('hm-NIFTY').innerHTML) && /HTTP 503/.test($('hm-NIFTY').innerHTML), 'a failed snapshot with no chain says "Chain unavailable (HTTP 503)" — not "No data"');
S.err = null; S.chain = { strikes: [] }; T.renderHeatmap('NIFTY');
ok(/no strikes/.test($('hm-NIFTY').innerHTML), 'an empty chain says the snapshot has no strikes');

S.chain = {
  spotPrice: 22375, atmStrike: 22400, ts: Date.now(), pcr: { pcrOI: '0.8' }, maxPain: { maxPain: 22400 },
  strikes: [
    { strike: 20000, itmCE: true, ce: leg({ ltp: 2400, delta: 0, gamma: 0, theta: 0, vega: 0 }), pe: leg({ ltp: 0.35, delta: -0.00146 }) },
    { strike: 22400, ce: leg({ delta: 0.47 }), pe: leg({ delta: -0.53, iv: 14, ivSource: 'bsm' }) },
    { strike: 25000, ce: leg({ ltp: null, delta: null, oi: null }), pe: leg({ delta: -0.999 }) },
  ],
};
S.pcr = S.chain.pcr; S.mp = S.chain.maxPain; S.sig = { price: '22375', orbHigh: '--', orbLow: '--', vwap: '0.00', signal: 'WAIT' };
T.renderHeatmap('NIFTY');
const H = $('hm-NIFTY').innerHTML;
const text = H.replace(/<[^>]*>/g, ' ');
ok(!/(^|[^≥\d])100%/.test(text), 'rendered ladder: no bare "100%" anywhere');
ok(/≥99%/.test(text), 'rendered ladder: a far-OTM strike shows ≥99%');
ok(!/Δ0\.00/.test(text) && !/₹0\.0\b/.test(text), 'rendered ladder: no Δ0.00 and no ₹0.0 for missing data');
ok(/hm-cell ce-unknown/.test(H), 'the all-zero-Greeks deep ITM call is styled unknown (flat), not ce-100 green');
ok(/class="hm-cell ce-unknown nodata"|ce-unknown nodata/.test(H), 'a side with no LTP is greyed "no data"');
ok(/<span class="atm-chip">ATM<\/span>/.test(H) && /hm-row atm-row/.test(H), 'the ATM row has an ATM chip and an atm-row anchor');
ok((H.match(/tabindex="0"/g) || []).length === 1 && /data-strike="22400" data-inst="NIFTY" data-type="CE"[^>]*tabindex="0"/.test(H), 'one Tab stop per ladder, on the ATM CE cell (roving tabindex)');
ok(/role="button"/.test(H) && /aria-label="NIFTY 22400 CE \(ATM\): LTP ₹10\.00/.test(H), 'cells are keyboard buttons with a spoken summary');
ok(/hm-strike mce/.test(H), 'moneyness: an ITM-call strike carries the soft mce marker');
ok(/data-ivsrc="bsm"/.test(H), 'the IV source rides along to the tooltip');
// a second render with a changed price flashes that cell once
S.chain.strikes[1].ce.ltp = 11; T.renderHeatmap('NIFTY');
ok(/class="hm-cell ce-atm chg"/.test($('hm-NIFTY').innerHTML), 'a changed LTP gets the one-shot chg highlight');

T.paintPanel('NIFTY');
ok($('sVW-NIFTY').textContent === '—' && $('sOH-NIFTY').textContent === '—' && $('sOL-NIFTY').textContent === '—', 'VWAP "0.00" and ORB "--" from the index endpoint render "—"');
ok($('sMP-NIFTY').textContent === '22,400' && /PCR 0\.80/.test($('pcr-NIFTY').textContent), 'max pain and PCR still shown when present');
ok(/^\d\d:\d\d:\d\d$/.test($('upd-NIFTY').textContent), 'panel time is the snapshot time');
S.chain.ts = Date.now() - 120000; T.paintPanel('NIFTY');
ok(/^STALE /.test($('upd-NIFTY').textContent), 'a snapshot older than 60 s reads STALE');
ok(/NIFTY: spot 22,375, ATM 22,400, index signal WAIT, PCR 0\.80/.test($('sr-NIFTY').textContent), 'screen-reader summary per instrument');

// ── logic: feeds ───────────────────────────────────────────────────────────
(async () => {
  const reply = body => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
  // the live, shadowed shape: index event list, no `alerts`
  fetchImpl = () => reply({ ok: true, enabled: true, recent: [{ inst: 'NIFTY', kind: 'NEW_LOW', price: 1 }] });
  await T.loadHlAlerts(); await flush();
  ok(/unavailable/i.test($('hlList').innerHTML) && !/no H\/L breaks yet/.test($('hlList').innerHTML), 'H/L: index-event shape → UNAVAILABLE, never "no H/L breaks yet"');
  ok($('hlCount').textContent === '—' && $('hlHighs').textContent === '▲ —', 'H/L: counts are "—" (unknown), not 0');
  fetchImpl = () => Promise.reject(new Error('down'));
  await T.loadHlAlerts(); await flush();
  ok(/unreachable/.test($('hlList').innerHTML), 'H/L: an unreachable feed says unreachable');
  fetchImpl = () => reply({ inst: 'NIFTY', count: 1, alerts: [{ inst: 'NIFTY', strike: EVIL, type: 'CE', kind: 'HIGH', price: 5, at: 1, time: '10:00' }] });
  await T.loadHlAlerts(); await flush();
  ok(/HIGH ▲/.test($('hlList').innerHTML) && !/<img/.test($('hlList').innerHTML) && $('hlState').textContent === '', 'H/L: the option-alert shape renders, escaped');

  fetchImpl = () => reply({ total: 1, signals: [{ signal: 'CALL', instrument: EVIL, strike: 22400, conf: 0, target: 2, time: '10:00', strategy: EVIL }] });
  await T.loadAmiFeed(); await flush();
  const af = $('afList').innerHTML;
  ok(!/<img/.test(af) && /&lt;img/.test(af), 'AMI feed: pushed text is escaped');
  ok(/Tgt <b>2×<\/b>/.test(af) && /af-cf[^>]*>—</.test(af), 'AMI feed: target as sent (2×), absent confidence "—"');
  fetchImpl = () => Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}) });
  await T.loadAmiFeed(); await flush();
  ok(/unreachable/.test($('afState').textContent), 'AMI feed: a failed fetch says "feed unreachable", list kept');

  // ── source half ──────────────────────────────────────────────────────────
  const ids = ['afList', 'afCount', 'afCalls', 'afPuts', 'hlList', 'hlCount', 'hlHighs', 'hlLows', 'amiCard', 'amiSigPill', 'amiPosBadge', 'amiPrice', 'amiStrike', 'amiTarget', 'amiConf', 'amiTime', 'amiPnl', 'amiDot', 'amiFeed', 'tt-delta', 'tt-chgoi', 'tt-pop', 'tt-iv', 'tt-ltp', 'tt-oi', 'tt-vol', 'amiFeedSt', 'tbUpd'];
  for (const i of ['NIFTY', 'SENSEX', 'BANKNIFTY']) for (const p of ['hm', 'spot', 'atm', 'pcr', 'sig', 'sMP', 'sVW', 'sCeOI', 'sPeOI', 'sOH', 'sOL', 'panel', 'strip', 'upd']) ids.push(p + '-' + i);
  const missing = ids.filter(id => !new RegExp('id="' + id + '"').test(page));
  ok(missing.length === 0, `all ${ids.length} contract IDs from PROMPT §2 are on the page${missing.length ? ' — missing: ' + missing.join(', ') : ''}`);
  const eps = ['/api/options/snapshot?instrument=', '/api/${sp}', '/api/amibroker/last-signal', '/api/amibroker/position?key=antigravity', '/api/amibroker/signals', '/api/hl-alerts?inst='];
  ok(eps.every(e => inline.includes(e)), 'all six endpoints are still called');
  const apis = [...new Set((inline.match(/\/api\/[a-z0-9\-/${}]+/gi) || []))];
  ok(apis.every(a => /^\/api\/(options\/snapshot|\$\{sp\}|amibroker\/(last-signal|position|signals)|hl-alerts)/.test(a)), 'no new endpoint: ' + apis.join(' '));
  ok(!/method\s*:\s*['"](POST|PUT|DELETE)/i.test(inline) && !/placeOrder|\/order/i.test(inline), 'no order action (no POST, no order route)');
  ok(!/catch\s*(\([_a-zA-Z]*\)\s*)?\{\s*\}/.test(inline) && !/\.catch\(\(\)\s*=>\s*null\)/.test(inline), 'no silent catch, no .catch(()=>null)');
  ok((inline.match(/agCatch\('amiheat\./g) || []).length >= 8, 'catches are counted by agCatch (amiheat.* tags)');
  ok(/<html lang="en" data-ui="v2">/.test(page) && /\/css\/app\.css/.test(page) && /\/js\/ui-kit\.js/.test(page) && /\/js\/fit\.js/.test(page), 'v2 shell: data-ui, app.css, ui-kit.js, fit.js');
  const css = page.replace(/\/\*[\s\S]*?\*\//g, '');
  ok(!/html,body\{[^}]*overflow:hidden/.test(css) && !/height:calc\(100vh - 44px\)/.test(css),'page-level overflow:hidden trap and the fixed 44 px height are gone');
  ok(!/\bgex\b|dealer.?gamma|net.?exposure/i.test(inline.replace(/\/\*[\s\S]*?\*\//g, '')), 'no GEX / exposure computed from OI');
  ok(/PoP <small>\(risk-neutral, 1−\|Δ\|\)<\/small>/.test(page), 'PoP column labelled risk-neutral (1−|Δ|)');
  ok(/prefers-reduced-motion: reduce/.test(page), 'change highlight respects prefers-reduced-motion');
  ok(/data-focus="NIFTY"/.test(page) && /function setFocus/.test(inline) && /max-width:600px/.test(inline), 'focus model: one instrument at full width; a phone defaults to one');
  ok(/data-jump-atm="NIFTY"/.test(page) && /data-jump-atm="SENSEX"/.test(page) && /data-jump-atm="BANKNIFTY"/.test(page), 'a jump-to-ATM control per ladder');
  console.log(`\nui-ami-heatmap: ${pass} passed`);
})().catch(e => { console.error(e); process.exit(1); });
