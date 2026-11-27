'use strict';
/* test/ui-early915.test.js — T281E EARLY 9:15 board (public/js/early915-view.js + public/early915.html).
   Pure HTML builders, no browser. Run: node test/ui-early915.test.js
// @test:unit @test:regression */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const V = require('../public/js/early915-view.js');

const PUB = path.join(__dirname, '..', 'public');
const read = (f) => fs.readFileSync(path.join(PUB, f), 'utf8');
let n = 0;
function ok(name, fn) { n++; try { fn(); console.log('  ok ' + n + '  ' + name); } catch (e) { console.error('FAIL', name, '\n   ', e && e.message); process.exitCode = 1; } }

/* the contract formatter every other tab uses */
const ctx = {}; ctx.window = ctx; vm.createContext(ctx); vm.runInContext(read('js/contract-name.js'), ctx, { filename: 'contract-name.js' });
const deps = { contractHtml: (o) => ctx.agContract.html(o) };

const FIX = JSON.parse(read('fixtures/early915-result-2026-11-23.json'));
const strip = (h) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

/* synthetic rows in the engine.rows() shape (early915/engine.js) — labelled synthetic, not market data */
const base = { score: 1, sign: '±', call: 'WAIT', result: 'WAIT', side: null, candidate: false, checks: {}, tabs: null, tabCount: 0, buildup: null, option: null, confirm: { C1: null, C2: null, C3: null }, reasons: [], excluded: null, flags: [], oneSide: null, asOf: '09:30' };
const A_ALL = { A1: true, A2: true, A3: true, A4: true, A5: true, A6: true, A7: true };
const SYN = [
  { ...base, symbol: 'ZWAIT', score: 6, sign: '−', side: 'DOWN', checks: { ...A_ALL, A5: false }, reasons: ['A5 failed'], tabs: { move1pct: true, levelBreak: true, rvol2: false }, tabCount: 2 },
  { ...base, symbol: 'APUT', score: 9, sign: '−', call: 'PUT', result: 'WATCH PUT', side: 'DOWN', candidate: true, checks: A_ALL, tabs: { move1pct: true, levelBreak: true, rvol2: true }, tabCount: 3, buildup: ['SHORT_BUILDUP', 'SHORT_BUILDUP'], confirm: { C1: true, C2: true, C3: true }, option: { expiry: '2026-12-29', strike: 280, type: 'PE', securityId: '1', contract: null, ltp: 4.55, spreadPct: 0.8, oi: 10, prevOi: 9 }, oneSide: { direction: 'DOWN', at: '2026-11-25T04:10:00.000Z', verdict: 'agree' }, reasons: [] },
  { ...base, symbol: 'BCALL', score: 8, sign: '+', call: 'CALL', result: 'WATCH CALL', side: 'UP', candidate: true, checks: A_ALL, tabs: { move1pct: true, levelBreak: true, rvol2: true }, tabCount: 3, buildup: ['LONG_BUILDUP', 'LONG_BUILDUP'], confirm: { C1: true, C2: true, C3: true }, option: { expiry: '2026-12-29', strike: 280, type: 'CE', securityId: '2', contract: null, ltp: 6.1, spreadPct: 0.5, oi: 10, prevOi: 9 }, oneSide: { direction: 'DOWN', at: '2026-11-25T04:10:00.000Z', verdict: 'disagree' } },
  { ...base, symbol: 'CCAND', score: 7, sign: '+', result: 'WATCH-CANDIDATE', side: 'UP', candidate: true, checks: A_ALL, tabs: { move1pct: true, levelBreak: true, rvol2: false }, tabCount: 2, reasons: ['live tabs ok'] },
  { ...base, symbol: 'DLATE', score: 7, sign: '+', result: 'WAIT', side: 'UP', candidate: true, checks: A_ALL, tabCount: 2, flags: ['DATA_LATE', 'C1_LATE'], reasons: ['DATA_LATE: the 09:29 bar was not final'] },
  { ...base, symbol: 'EBAN', score: 1, result: 'EXCLUDED', excluded: 'F&O ban', reasons: ['F&O ban'] },
  { ...base, symbol: 'FNULL', score: null, sign: null, result: 'WATCH CALL', call: 'CALL', side: 'UP', candidate: true, checks: { A1: true }, option: { expiry: '2026-12-29', strike: 100, type: 'CE', ltp: null, spreadPct: null }, confirm: { C1: true, C2: null, C3: null } }
];

ok('23-11 board (recorded replay) renders: 218 stocks, every row, one table row per stock', () => {
  assert.strictEqual(FIX.day, '2026-11-23');
  assert.strictEqual(FIX.rows.length, 218);
  const h = V.tableHtml(FIX.rows, { all: true }, deps);
  assert.strictEqual((h.match(/<tr class="e9-row/g) || []).length, 218);
  assert.ok(/ANANDRATHI/.test(h) && /Score 1–10/.test(h) && /ATM contract/.test(h));
  assert.ok(!/NaN|undefined|null/.test(strip(h)));
});

ok('default view hides plain WAIT rows; the 23-11 replay has none interesting, so the page shows all (auto)', () => {
  assert.strictEqual(FIX.rows.filter(V.isInteresting).length, 0);
  assert.ok(/No row to show/.test(V.tableHtml(FIX.rows, {}, deps)));
  const html = read('early915.html');
  assert.ok(/state\.all == null \? !interesting/.test(html), 'auto: show every stock when nothing is interesting');
});

ok('WATCH first (CALL + PUT), then candidate, then WAIT, then EXCLUDED; score then symbol inside a group', () => {
  const s = V.sortRows(SYN).map((r) => r.symbol);
  assert.deepStrictEqual(s.slice(0, 3), ['APUT', 'BCALL', 'FNULL'], 'WATCH rows first, higher score first (null score last)');
  assert.strictEqual(s[3], 'CCAND');
  assert.deepStrictEqual(s.slice(4), ['DLATE', 'ZWAIT', 'EBAN']);
  const h = V.tableHtml(SYN, { all: true }, deps);
  assert.ok(h.indexOf('data-sym="APUT"') < h.indexOf('data-sym="CCAND"') && h.indexOf('data-sym="CCAND"') < h.indexOf('data-sym="ZWAIT"'));
});

ok('A1..A7 chips mirror the API exactly (✓ true, ✗ false, — not sent) with the rule on hover', () => {
  const real = FIX.rows.find((r) => r.symbol === 'ANANDRATHI');
  const h = V.aChips(real);
  V.A_KEYS.forEach((k) => {
    const want = real.checks[k] === true ? k + '✓' : real.checks[k] === false ? k + '✗' : k + '—';
    assert.ok(h.indexOf('>' + want + '<') >= 0, k + ' chip = ' + want);
  });
  assert.ok(/A5✗/.test(h) && /A1✓/.test(h), 'ANANDRATHI: A5 failed, A1 passed (as sent)');
  assert.ok(/title="A5 · RVOL ≥ 1\.5/.test(h) && /title="A3 · LTP above pivot S2/.test(h), 'hover = the rule (DOWN side wording)');
  const up = V.aChips(SYN[2]);
  assert.ok(/title="A2 · LTP above pivot R1/.test(up), 'UP side wording');
  const part = V.aChips(SYN[6]);
  assert.ok(/A1✓/.test(part) && /A2—/.test(part) && /e9-a na/.test(part), 'a check the API did not send is "—", not ✗');
});

ok('colours: WATCH CALL green, WATCH PUT red, WAIT / candidate grey', () => {
  const h = V.tableHtml(SYN, { all: true }, deps);
  assert.ok(/class="e9-row w call" data-sym="BCALL"/.test(h));
  assert.ok(/class="e9-row w put" data-sym="APUT"/.test(h));
  assert.ok(/class="e9-row cand" data-sym="CCAND"/.test(h));
  assert.ok(/class="e9-row wait" data-sym="ZWAIT"/.test(h));
  assert.ok(/e9-chip up" title="WATCH CALL">WATCH CALL/.test(h) && /e9-chip dn" title="WATCH PUT">WATCH PUT/.test(h) && /e9-chip wt" title="WAIT">WAIT/.test(h));
  const css = read('early915.html');
  assert.ok(/\.e9-row\.call\{[^}]*--up-text/.test(css) && /\.e9-row\.put\{[^}]*--down-text/.test(css));
});

ok('DATA_LATE / C1_LATE / PARTIAL are amber chips with their meaning', () => {
  const late = V.flagChips(SYN[4]);
  assert.ok(/e9-chip a" title="The 09:29 bar[^"]*">DATA_LATE/.test(late) && /e9-chip a" title="The futures 09:25[^"]*">C1_LATE/.test(late));
  const part = V.flagChips(SYN[6]);
  assert.ok(/e9-chip a"[^>]*>PARTIAL/.test(part), 'WATCH with C2/C3 null = PARTIAL');
  assert.strictEqual(V.flagChips(SYN[1]), '', 'a fully decided WATCH row carries no amber chip');
  assert.ok(/--warn-text/.test(read('early915.html')) && /\.e9-chip\.a\{color:var\(--warn-text\)/.test(read('early915.html')));
});

ok('ATM contract uses the shared name "SYMBOL DD MON YYYY CE|PE strike" + LTP + spread %, with the ↗ Broker button', () => {
  const h = V.optionCell(SYN[2], deps), t = strip(h);
  assert.ok(/BCALL 29 DEC 2026 CE 280\.00/.test(t), 'name: ' + t);
  assert.ok(/LTP 6\.10 · spread 0\.50%/.test(t));
  assert.ok(/class="ag-ctr-brk"/.test(h) && /Open in broker chart/.test(h), 'broker button (Angel One chart, same as the other tabs)');
  assert.strictEqual(ctx.agContract.text({ symbol: 'AMBUJACEM', expiry: '2026-12-29', type: 'CE', strike: 280 }), 'AMBUJACEM 29 DEC 2026 CE 280.00');
  const fb = V.optionCell(SYN[1], {});
  assert.ok(/data-contract="APUT 29 DEC 2026 PE 280\.00"/.test(fb), 'fallback text has the same format');
  const page = read('early915.html');
  assert.ok(/contract-name\.js/.test(page) && /ui-kit\.js/.test(page), 'page loads the contract formatter + kit (Broker handler)');
  assert.ok(/\.ag-ctr-brk/.test(page) && /b\.click\(\)/.test(page), 'a click on the contract name opens the broker chart');
});

ok('null → "—", never 0 (score, ±, LTP, spread, buildup, one-side, tabs, option)', () => {
  const r = SYN[6], h = V.rowHtml(r, deps), t = strip(h);
  assert.ok(/<td class="n" data-l="Score 1–10">—<\/td>/.test(h));
  assert.ok(/<td class="n sg" data-l="±">—<\/td>/.test(h));
  assert.ok(/LTP — · spread —/.test(t));
  assert.strictEqual(V.buildupCell(r), '—');
  assert.ok(/Long build-up → Short covering/.test(strip(V.buildupCell({ buildup: ['LONG_BUILDUP', 'SHORT_COVERING'], confirm: { C1: false } }))), 'mixed intervals are shown in order');
  assert.strictEqual(V.oneSideCell(r), '—');
  assert.strictEqual(strip(V.tabsCell(r)).trim(), '0/3', 'tabCount 0 is a measured zero');
  assert.strictEqual(V.tabsCell({ tabs: null }), '—');
  assert.strictEqual(V.optionCell({ symbol: 'X', option: null }, deps), '—');
  assert.strictEqual(V.num(null), '—');
  assert.strictEqual(V.num(undefined), '—');
  assert.ok(!/NaN|undefined|null/.test(t));
  const none = V.rowHtml({ ...base, symbol: 'NOASOF', asOf: null }, deps);
  assert.ok(/data-l="asOf">—<\/td>/.test(none));
});

ok('buildup (C1), live tabs n/3, ONE-SIDE agree / disagree, reasons, asOf', () => {
  assert.ok(/Short build-up ×2/.test(strip(V.buildupCell(SYN[1]))) && /okc/.test(V.buildupCell(SYN[1])));
  assert.ok(/Long build-up ×2/.test(strip(V.buildupCell(SYN[2]))));
  assert.strictEqual(strip(V.tabsCell(SYN[1])).trim(), '3/3');
  assert.ok(/e9-chip g"[^>]*>agree/.test(V.oneSideCell(SYN[1])) && /e9-chip a"[^>]*>disagree/.test(V.oneSideCell(SYN[2])));
  assert.ok(/F&amp;O ban/.test(V.rowHtml(SYN[5], deps)), 'excluded rows show the ban reason');
  assert.ok(/data-l="asOf">09:30</.test(V.rowHtml(SYN[1], deps)));
});

ok('header: day · phase PRE / LIVE 09:15–09:30 / CONFIRM / DONE · candidates · WATCH · last update', () => {
  const IST = (d, hm, sec) => Date.parse(d + 'T' + hm + ':' + (sec || '00') + '+05:30');
  const b = { day: '2026-11-25', finalized: false, live: true, rows: SYN };
  assert.strictEqual(V.phase(b, IST('2026-11-25', '09:10', '00')).label, 'PRE');
  assert.strictEqual(V.phase(b, IST('2026-11-25', '09:15', '00')).label, 'LIVE 09:15–09:30');
  assert.strictEqual(V.phase(b, IST('2026-11-25', '09:29', '59')).label, 'LIVE 09:15–09:30');
  assert.strictEqual(V.phase(b, IST('2026-11-25', '09:30', '10')).label, 'CONFIRM');
  assert.strictEqual(V.phase({ ...b, finalized: true }, IST('2026-11-25', '09:31', '40')).label, 'DONE');
  assert.strictEqual(V.phase({ ...b, day: '2026-11-23' }, IST('2026-11-24', '10:00', '00')).label, 'DONE', 'a board of an earlier day is DONE');
  assert.strictEqual(V.phase(null, 0).label, 'NO BOARD');
  const h = V.headerModel({ ...b, savedAt: '2026-11-25T03:59:30.000Z' }, { lastTick: '2026-11-25T04:00:00.000Z' }, IST('2026-11-25', '09:20', '00'));
  assert.strictEqual(h.candidates, 5);
  assert.strictEqual(h.watch, 3);
  assert.strictEqual(h.day, '2026-11-25');
  assert.ok(/11-25 09:30:00 IST/.test(h.lastUpdate), 'live board: last update = status.lastTick (' + h.lastUpdate + ')');
  assert.strictEqual(V.headerModel(null, null, 0).lastUpdate, '—');
  assert.strictEqual(V.headerModel({ day: '2026-11-23', rows: [], live: false }, { lastTick: '2026-11-25T04:00:00.000Z' }, 0).lastUpdate, '—', 'a replay / saved board never borrows the live status tick');
  assert.strictEqual(V.headerModel(null, null, 0).watch, null);
});

ok('holiday: 24-11 (a holiday with no board) falls back to 23-11 — the page asks today, then each earlier weekday', () => {
  assert.deepStrictEqual(V.candidateDays('2026-11-24', 3), ['2026-11-24', '2026-11-23', '2026-11-20']);
  assert.deepStrictEqual(V.candidateDays('2026-11-22', 2), ['2026-11-20', '2026-11-19'], 'Sunday → Friday');
  const page = read('early915.html');
  assert.ok(/V\.candidateDays\(/.test(page) && /\/api\/early915\/board\?day=/.test(page) && /\/api\/early915\/status/.test(page));
  assert.ok(/early915-result-2026-11-23\.json/.test(page) && /REPLAY · offline/.test(page), 'the recorded replay is used only when no API board exists, and is badged');
});

ok('refresh: 5 s 09:15–09:31 IST on weekdays, 60 s otherwise', () => {
  const IST = (d, hm, sec) => Date.parse(d + 'T' + hm + ':' + (sec || '00') + '+05:30');
  assert.strictEqual(V.refreshMs(IST('2026-11-25', '09:14', '59')), 60000);
  assert.strictEqual(V.refreshMs(IST('2026-11-25', '09:15', '00')), 5000);
  assert.strictEqual(V.refreshMs(IST('2026-11-25', '09:31', '59')), 5000);
  assert.strictEqual(V.refreshMs(IST('2026-11-25', '09:32', '00')), 60000);
  assert.strictEqual(V.refreshMs(IST('2026-11-28', '09:20', '00')), 60000, 'Saturday');
});

ok('phone: WATCH rows only (CSS), cards not a wide table; INFO_ONLY label; English; no inner scroll box', () => {
  const page = read('early915.html');
  assert.ok(/@media\(max-width:640px\)\{[\s\S]*\.e9-row:not\(\.w\)\{display:none\}/.test(page));
  assert.ok(/INFO_ONLY/.test(page) && /never an order/.test(page));
  assert.ok(!/max-height\s*:\s*(?!none)/.test(page), 'no capped scroll box (owner: full-page scroll)');
  assert.ok(/@media\(min-width:1920px\)\{main\{max-width:1700px\}\}/.test(page));
  assert.ok(/<html lang="en" data-ui="v2">/.test(page));
  assert.ok(/js\/rail\.js/.test(page) && /\/early915\.html/.test(read('js/rail.js')), 'page loads the rail and is listed in it');
  assert.ok(/tokens\.css/.test(page));
  const h = V.rowHtml(SYN[1], deps);
  assert.ok((h.match(/data-l="/g) || []).length === 11, 'every cell carries its phone label');
});

ok('no recompute: score, ± and side are printed as sent', () => {
  const h = V.rowHtml({ ...SYN[1], score: 4, sign: '+', call: 'CALL', result: 'WATCH CALL' }, deps);
  assert.ok(/data-l="Score 1–10">4</.test(h) && /data-l="±">\+</.test(h));
});

ok('T302 Dhan news 📰 chip next to the stock (UI-REORG step 2): empty without agNews, chip HTML with it', () => {
  assert.strictEqual(V.dhanNews('SBIN'), '', 'node / no news-chip.js → nothing');
  const saved = global.window;
  global.window = { agNews: { chip: (s) => s === 'SBIN' ? '<a class="ag-news n" data-agnews="SBIN">📰</a>' : '' } };
  try {
    assert.ok(V.dhanNews('SBIN').indexOf('data-agnews="SBIN"') >= 0);
    assert.strictEqual(V.dhanNews('TCS'), '');
  } finally { if (saved === undefined) delete global.window; else global.window = saved; }
});

console.log(`ui-early915: ${n} tests` + (process.exitCode ? ' — FAILED' : ' — all passed'));
