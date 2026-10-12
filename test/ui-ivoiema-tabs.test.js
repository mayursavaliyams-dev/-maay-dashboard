/**
 * ui-ivoiema-tabs — T103: the /iv-oi-ema.html tabs vs PROMPT-OPTION-SYSTEM §5 (docs/233 "T103 iv-oi-ema tabs").
 * Run: node test/ui-ivoiema-tabs.test.js
 *
 * @test:regression @test:unit
 *
 * Runs public/js/iv-oi-ema-view.js in a node vm with a tiny fake DOM and fetch that answer recorded board shapes
 * (FIXTURES below, shaped like the live 2026-10-12 answers), clicks every tab and checks the rendered HTML:
 *   · every spec tab exists (STOCKS · INDEX · MULTIPLIER BOARD · MISMATCH BOARD · WRITING BOARD · REVERSAL · LOTTERY · ALERTS · SETTINGS);
 *   · each board shows a research verdict box (FAIL from the backend's verdict / text) and INFO ONLY · paper;
 *   · n < stats.min_samples_for_pct → "—";
 *   · a board row click opens the chart with symbol / tf / at;
 *   · SETTINGS never POSTs (no fetch with a method; editing links to option-system.html);
 *   · backend strings are escaped.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const PUB = path.join(__dirname, '..', 'public');
const view = fs.readFileSync(path.join(PUB, 'js', 'iv-oi-ema-view.js'), 'utf8');
const page = fs.readFileSync(path.join(PUB, 'iv-oi-ema.html'), 'utf8');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

console.log('ui-ivoiema-tabs (T103: tabs vs §5)');

// ── every spec tab exists, in order ───────────────────────────────────────
const SPEC = ['STOCKS', 'INDEX', 'MULTIPLIER BOARD', 'MISMATCH BOARD', 'WRITING BOARD', 'REVERSAL', 'LOTTERY', 'ALERTS', 'SETTINGS'];
const tabs = [...page.matchAll(/<button data-t="([a-z]+)"[^>]*>([A-Z ]+)</g)].map((m) => ({ t: m[1], label: m[2].trim() }));
/* T107 adds one non-§5 tab AFTER the nine (LEARNING: Phase 5 paper vs backtest + Phase 8 learning progress) */
ok(tabs.slice(0, 9).map((x) => x.label).join('|') === SPEC.join('|'), 'the page has the 9 spec tabs in the spec order');
ok(tabs.slice(9).map((x) => x.label).join('|') === 'LEARNING', 'the only extra tab is LEARNING (T107), after the nine spec tabs');

// ── a fake DOM, enough for the view script ────────────────────────────────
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
const tabBtns = tabs.map((x) => { const b = el('tab-' + x.t); b.dataset.t = x.t; return b; });
/* rows rendered by genericTable: the fake parses <tr data-i> out of #tb so onRow can be fired */
function trs() {
  return [...$('tb').innerHTML.matchAll(/<tr data-i="(\d+)"/g)].map((m) => {
    const tr = el('tr'); tr.dataset.i = m[1]; return tr;
  });
}
let BOUND = [];
const document = {
  getElementById: $,
  querySelector(sel) { if (sel === '#region > table' || sel === '#region table') return el('table'); return null; },
  querySelectorAll(sel) {
    if (sel === '#tabs button') return tabBtns;
    if (sel === '#tb tr') { BOUND = trs(); return BOUND; }
    return [];
  },
  addEventListener() {}, hidden: false, body: {},
};
const FETCHES = [];
const FIXTURES = {
  '/api/option-system': { ok: true, keys: [
    { key: 'alerts.stale_after_min', section: 'alerts', type: 'int', value: 5 },
    { key: 'stats.min_samples_for_pct', section: 'stats', type: 'int', value: 30 },
    { key: 'alerts.lottery_muted', section: 'alerts', type: 'bool', value: true, label: EVIL },
    { key: 'multiplier.milestones', section: 'multiplier', type: 'array', value: [1.5, 2, 3, 5, 10, 25] },
  ] },
  '/api/config/changes?file=option-system&limit=5': { ok: true, changes: [{ at: '2026-10-11T07:37:47.296Z', who: 'owner', reason: EVIL, key: 'universe.stock_strikes_each_side', old: 5, new: 3 }] },
  '/api/iv-oi-ema/table': { ok: true, at: new Date().toISOString(), rows: [], honesty: ['The EMA family\'s own backtest is FAIL (docs/209 T1, PF 0.74 < 1.3)'], market: { open: true } },
  '/api/iv-oi-ema/boards/multiplier': { ok: true, count: 1, note: 'A FACT, not a forecast: the premium is k× its lowest close today.', rows: [
    { contract: 'NIFTY 22350 PE', underlying: 'NIFTY', src: 'INDEX', strike: 22350, type: 'PE', expiry: '2026-10-13', daysLeft: 1, low: 15.2, lowAt: '09:17', now: 46.6, multLow: 3.06, multOpen: 2.61, multPrev: 1.24, milestone: '3X', minutesTaken: 35, delta: -0.27, iv: 18.2, oiChg: 3027440, volX: 0.73, potential: { px1: 2.55, prob: 0.27 }, reason: EVIL, chart: '/iv-oi-ema.html?symbol=NIFTY&tf=5&at=1791778920&strike=22350&type=PE' }] },
  '/api/iv-oi-ema/boards/mismatch': { ok: true, count: 2, source: 'alerts-engine log — descriptive, docs/204 + docs/209 T3 FAIL', rows: [
    { time: '10:20', type: 'OI wall squeeze', title: 'OI wall squeeze', tag: 'INDEX', underlying: 'NIFTY', favours: 'PUT', detail: EVIL, chart: '/chart-any.html?inst=NIFTY&tf=5&at=1791780600', strength: null },
    { time: '10:04', type: 'Silent build-up', title: 'Silent build-up', tag: 'STOCK', underlying: 'SAIL', favours: null, detail: 'OI +3.9%', chart: null, strength: 7 }] },
  '/api/iv-oi-ema/boards/writing': { ok: true, label: 'estimated from OI + premium', note: 'Bias = the classic reading, not a measured forecast: OI build-up readings measured no edge (docs/204 §0).', rows: [
    { time: '10:25', t: 1791780600000, tf: 5, underlying: 'SENSEX', src: 'INDEX', strike: 71800, side: 'PE', type: 'PW', dPpct: -6.41, strength: 10, distPct: -0.68, meaning: 'Support building', oiNow: 19793, oiChg15: 1633, oiChgDay: 6538 }] },
  '/api/iv-oi-ema/boards/reversal': { ok: true, day: '2026-10-09', verdict: { pass: false, n: 413, pf: 0.576, text: 'PF after costs 0.576 < 1.3 → no live alerts for this family (spec Phase 4)' }, verdictText: 'PF after costs 0.576 < 1.3 → no live alerts for this family (spec Phase 4)', rule: 'Reversal family FAILED its walk-forward test', rows: [
    { time: '15:15', sym: 'LTM', kind: 'STOCK', tf: 5, type: 'TOP', score: '6 −', signalsHit: [1, 2, 3, 8, 9], price: 4070, vwapDistAtr: 5.28, rsiDiv: true, oiWall: false, mismatch: null, side: 'WAIT', premium: {}, flags: [], chart: '/iv-oi-ema.html?symbol=LTM&tf=5&at=1791538500', success: { text: 'Stock 30% (n=546, 27–34%) | Option 6% (n=515, 5–9%)', src: 'all stocks', n: 546, avgR: -0.08 } },
    { time: '11:00', sym: 'ABC', kind: 'STOCK', tf: 5, type: 'BOTTOM', score: '7 +', signalsHit: [9], price: 100, side: 'WAIT', premium: {}, flags: [], chart: null, success: { text: 'Not enough data (n=12)', src: 'ABC', n: 12, avgR: 0.4 } }] },
  '/api/iv-oi-ema/boards/lottery': { ok: true, count: 0, rule: 'Potential X ≥ 25. Never given an automatic CALL/PUT.', rows: [], candidates: [
    { contract: 'PFC 325 PE', underlying: 'PFC', expiry: '2026-10-27', daysLeft: 10, premium: 3.2, iv: 27.2, px1: 2.1, px2: 3.3, prob: 0.31, bucket: '2X', bucketLabel: '2X candidate', measured: { measured: true, n: 341, p2: 0.012 }, capital: { lots: 6 }, chart: '/iv-oi-ema.html?symbol=PFC&tf=5' },
    { contract: 'XYZ 100 CE', underlying: 'XYZ', expiry: '2026-10-27', daysLeft: 10, premium: 1, iv: 30, px1: 2.5, px2: 4, prob: 0.33, bucket: '2X', bucketLabel: '2X candidate', measured: { measured: true, n: 12, p2: 0.5 }, capital: {}, chart: '/iv-oi-ema.html?symbol=XYZ&tf=5' }] },
  '/api/alerts-engine/feed?limit=300': { ok: true, rows: [{ hm: '10:29', priority: 'P1', tag: 'INDEX', title: '3X from day low', contract: { sym: 'NIFTY', strike: 22550, type: 'PE' }, text: 'x\nPremium ₹141.80', chart: '/iv-oi-ema.html?symbol=NIFTY&tf=5&at=1791780000' }] },
};
function fetchFake(u, opts) {
  FETCHES.push({ u, method: opts && opts.method ? opts.method : 'GET' });
  const key = u.replace('?force=1', '');
  const body = FIXTURES[key] || { ok: false, error: 'no fixture ' + u };
  return Promise.resolve({ json: () => Promise.resolve(JSON.parse(JSON.stringify(body))) });
}
const CHARTS = [];
const win = {
  console, agCatch: undefined, addEventListener() {},
  UIKit: {
    sideChip: (s) => '<span class="chip">' + String(s) + '</span>', scoreChip: () => '', badge: (k, t) => '<span class="b">' + (t || k) + '</span>', empty: (k, t) => t || k,
    openChart: (s, tf, at) => { CHARTS.push({ s, tf, at }); return Promise.resolve(); }, market: () => ({ c: 'open' }),
  },
};
win.window = win;
const location = { search: '', origin: 'http://x', pathname: '/iv-oi-ema.html' };
const ctx = vm.createContext({
  window: win, document, location, history: { replaceState() {} }, fetch: fetchFake, EventSource: function () { return { addEventListener() {} }; },
  console, URL, URLSearchParams, Date, Math, Number, String, JSON, isFinite, Object, Array, Promise, setTimeout, setInterval: () => 0, getComputedStyle: () => ({}),
  UIKit: win.UIKit, agCatch: undefined, BarsChip: require('../public/js/bars-chip.js'),  // T141 helper
});
ctx.window.UIKit = win.UIKit;
vm.runInContext(view, ctx, { filename: 'iv-oi-ema-view.js' });

const tick = () => new Promise((r) => setTimeout(r, 15));
function btn(t) { return tabBtns.find((b) => b.dataset.t === t); }

(async () => {
  await tick(); await tick();
  const out = {};
  for (const t of ['multiplier', 'mismatch', 'writing', 'reversal', 'lottery', 'alerts', 'settings']) {
    btn(t).onclick(); await tick(); await tick();
    out[t] = { html: $('tb').innerHTML, head: $('th').innerHTML, note: $('note').innerHTML + $('note').textContent, rows: BOUND.slice() };
  }

  // ── verdict box + INFO ONLY per board ─────────────────────────────────────
  for (const t of ['multiplier', 'mismatch', 'writing', 'reversal', 'lottery', 'alerts', 'settings']) {
    ok(/INFO ONLY · paper|read only here/.test(out[t].html), t + ': carries the INFO ONLY · paper (or read-only) box');
  }
  ok(/t103-v fail/.test(out.mismatch.html) && /Research verdict: FAIL/.test(out.mismatch.html) && /docs\/209 T3 FAIL/.test(out.mismatch.html), 'mismatch: verdict FAIL from the backend\'s own text (docs/209 T3 FAIL)');
  ok(/t103-v fail/.test(out.writing.html) && /measured no edge/.test(out.writing.html), 'writing: verdict FAIL / no edge from the backend note');
  ok(/t103-v fail/.test(out.reversal.html) && /PF after costs 0\.576 &lt; 1\.3/.test(out.reversal.html), 'reversal: verdict FAIL from verdict.pass === false, PF text shown');
  ok(!/t103-v fail/.test(out.multiplier.html) && /A FACT, not a forecast/.test(out.multiplier.html), 'multiplier: no FAIL invented — the backend says it is a fact, not a forecast');
  ok(/EMA family\\'s own backtest is FAIL|FAIL/.test(view) && /honesty/.test(view), 'STOCKS / INDEX: the EMA FAIL line from the table honesty[] is shown in the note');
  ok(/No CALL \/ PUT advice/.test(out.mismatch.html) && /No CALL \/ PUT advice/.test(out.lottery.html), 'boards say no CALL / PUT advice');

  // ── spec columns ──────────────────────────────────────────────────────────
  ok(/>Strength</.test(out.mismatch.head) && /Favours/.test(out.mismatch.head), 'mismatch: Strength and Favours columns (§1C)');
  ok(/title="the backend sent no strength for this rule">—/.test(out.mismatch.html) && /7<span class="mut">\/10/.test(out.mismatch.html), 'mismatch: null strength → "—", 7 → 7/10');
  ['Stock Success % (n)', 'Option Success % (n)', 'Avg R'].forEach((c) => ok(out.reversal.head.indexOf(c) >= 0, 'reversal: column ' + c + ' (§1E)'));
  ok(/>Stock 30% \(n=546, 27–34%\)</.test(out.reversal.html) && />Option 6% \(n=515, 5–9%\)</.test(out.reversal.html), 'reversal: the backend text split at " | " into stock and option, unchanged');
  ['Time', 'Underlying', 'Strike', 'CE/PE', 'Class', 'OI Now', 'OI Δ 15m', 'OI Δ Day', 'Premium Δ %', 'Strength', 'Distance from spot %', 'Meaning'].forEach((c) => ok(out.writing.head.indexOf('>' + c + '<') >= 0, 'writing: column ' + c + ' (§1D)'));
  ['Contract', 'Underlying', 'Strike', 'CE/PE', 'Expiry', 'Days left', 'Low → Now', 'Milestone', 'Time taken', 'Delta', 'IV', 'OI Δ', 'Volume x', 'Reason (1B/1C/1D)'].forEach((c) => ok(out.multiplier.head.indexOf('>' + c + '<') >= 0, 'multiplier: column ' + c + ' (§1A)'));

  // ── n < 30 → "—" ──────────────────────────────────────────────────────────
  ok(/-0\.08/.test(out.reversal.html), 'reversal: Avg R shown when n = 546 ≥ 30');
  ok(/not enough data \(n=12 &lt; 30\)">—/.test(out.reversal.html) && !/\+0\.40/.test(out.reversal.html), 'reversal: Avg R with n = 12 → "—" (the 0.40 is not shown)');
  ok(/1\.2% <span class="mut">n=341/.test(out.lottery.html), 'lottery: measured 1.2% shown with n = 341');
  ok(/not enough data \(n=12 &lt; 30\)">—/.test(out.lottery.html) && !/50\.0%/.test(out.lottery.html), 'lottery: measured with n = 12 → "—" even if the backend flagged it measured');

  // ── row → chart ───────────────────────────────────────────────────────────
  CHARTS.length = 0;
  btn('multiplier').onclick(); await tick(); await tick();
  BOUND[0].onclick({ target: { tagName: 'TD' } }); await tick();
  ok(CHARTS.length === 1 && CHARTS[0].s === 'NIFTY' && CHARTS[0].tf === '5' && CHARTS[0].at === 1791778920, 'multiplier row → chart NIFTY tf 5 at the milestone candle');
  CHARTS.length = 0;
  btn('mismatch').onclick(); await tick(); await tick();
  BOUND[0].onclick({ target: { tagName: 'TD' } }); await tick();
  ok(CHARTS.length === 1 && CHARTS[0].s === 'NIFTY' && CHARTS[0].at === 1791780600, 'mismatch row (chart-any ?inst= link) → chart NIFTY at that candle');
  BOUND[1].onclick({ target: { tagName: 'TD' } }); await tick();
  ok(CHARTS.length === 1, 'mismatch row with no chart link opens nothing (no guess)');
  CHARTS.length = 0;
  btn('writing').onclick(); await tick(); await tick();
  BOUND[0].onclick({ target: { tagName: 'TD' } }); await tick();
  ok(CHARTS.length === 1 && CHARTS[0].s === 'SENSEX' && CHARTS[0].at === 1791780600, 'writing row → chart SENSEX at the candle (t ms → s)');
  CHARTS.length = 0;
  btn('alerts').onclick(); await tick(); await tick();
  BOUND[0].onclick({ target: { tagName: 'TD' } }); await tick();
  ok(CHARTS.length === 1 && CHARTS[0].s === 'NIFTY' && CHARTS[0].at === 1791780000, 'alert row → chart at the alert candle');

  // ── SETTINGS never POSTs ──────────────────────────────────────────────────
  ok(FETCHES.every((x) => x.method === 'GET'), 'no request with a method other than GET was made while visiting every tab');
  ok(!/sSave/.test(view) && !/method: 'POST'/.test(strip(view)) && !/fetch\('\/api\/option-system', \{/.test(view), 'the view script has no Save button and no POST anywhere');
  ok(/href="\/option-system\.html">Option Settings → safe Save/.test(out.settings.html) && /dry run \+ confirm/.test(out.settings.html), 'SETTINGS links to the safe Save (who + reason + dry run + confirm)');
  ok(/<output data-k="alerts\.lottery_muted">true<\/output>/.test(out.settings.html) && !/<input/.test(out.settings.html), 'SETTINGS shows values read only (no input fields)');
  ok(/\[1\.5,2,3,5,10,25\]/.test(out.settings.html), 'SETTINGS shows array values (milestones) as JSON');
  ok(/universe\.stock_strikes_each_side 5 → 3/.test($('sLog').innerHTML), 'SETTINGS shows the recent change log (GET /api/config/changes)');

  // ── escaping ──────────────────────────────────────────────────────────────
  for (const t of ['multiplier', 'mismatch', 'settings']) ok(!/<img src=x/.test(out[t].html + $('sLog').innerHTML), t + ': backend text escaped (no raw <img>)');
  ok(/&lt;img src=x onerror=alert\(1\)&gt;/.test(out.mismatch.html), 'mismatch detail rendered as escaped text');

  // ── no silent catch in the T103 code ──────────────────────────────────────
  ok(/agCatch\('iv-oi-ema\.cfg-log', e\)/.test(view) && !/\.catch\(function \(\) \{\s*\}\)/.test(view), 'the new change-log fetch reports through agCatch');
  ok(!/placeOrder|\/api\/order/i.test(strip(view)), 'still no order path in the page script');

  console.log(`\n${pass} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
