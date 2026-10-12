/**
 * ui-ivoiema-chart — T70 gaps of the /iv-oi-ema.html chart vs PROMPT-OPTION-SYSTEM §5 "Chart"
 * (docs/233 "T70 iv-oi-ema chart gaps").
 * Run: node test/ui-ivoiema-chart.test.js
 *
 * @test:regression @test:unit
 *
 * Logic half: public/js/ui-chart.js (the shared drawer the page opens) is run in a node vm with a stub window,
 * and its pure T70 rules are called directly —
 *   · URL params: ?symbol=&tf=&at= deep links (and the drawer's #chart= hash) keep symbol, tf and at;
 *   · 3m / 5m / 15m switching keeps the focus candle (at) and refetches the crosses for the new tf;
 *     no marker sits on the forming candle (no look-ahead);
 *   · STALE: next bar overdue by more than the limit (default 5 min) while the market is open → stale; never when closed;
 *   · premium SL / +40% / target lines only from backend values; none (and a reason) when absent or for another strike;
 *   · every backend string in the focus info box is escaped.
 * Source half: the page passes staleMin, greys a stale table, and the touched catches are not silent.
 * Browser half (1366 / 390, no page scroll, no console errors): headless Edge, reports/ui/2026-10-12/t70-*.png.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const PUB = path.join(__dirname, '..', 'public');
const chartSrc = fs.readFileSync(path.join(PUB, 'js', 'ui-chart.js'), 'utf8');
const view = fs.readFileSync(path.join(PUB, 'js', 'iv-oi-ema-view.js'), 'utf8');
const page = fs.readFileSync(path.join(PUB, 'iv-oi-ema.html'), 'utf8');
const css = fs.readFileSync(path.join(PUB, 'css', 'app.css'), 'utf8');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

console.log('ui-ivoiema-chart (T70: chart gaps vs §5)');

/* run the drawer in a vm: it only defines functions until open() is called */
const win = { console };
win.window = win;
const ctx = vm.createContext({ window: win, location: { search: '', origin: 'http://x', pathname: '/iv-oi-ema.html' }, document: {}, console, URL, URLSearchParams, Date, Math, Number, String, JSON, isFinite, Object, Array, Promise, setTimeout });
vm.runInContext(chartSrc, ctx, { filename: 'ui-chart.js' });
const U = win.UIChart;
ok(U && typeof U._ageOf === 'function' && typeof U._premLines === 'function' && typeof U._formingAt === 'function' && typeof U._focusText === 'function' && typeof U._fallbackLines === 'function', 'the drawer exposes its T70 rules for testing');

// ── URL params incl. at= ───────────────────────────────────────────────────
const AT = 1791776700;                      // 2026-10-12 09:15 IST (MCX 5m cross candle, measured live)
const l1 = U.fromLink('/iv-oi-ema.html?symbol=mcx&tf=15&at=' + AT);
ok(l1 && l1.symbol === 'MCX' && l1.tf === '15' && l1.at === AT, 'a board link ?symbol=&tf=15&at= keeps symbol (upper-cased), tf and at');
ok(U.fromLink('/iv-oi-ema.html?tab=writing') === null, 'an iv-oi-ema link without a symbol opens nothing (no guess)');
const h1 = U.fromHash('#chart=MCX&tf=3&at=' + AT + '&layers=ema9,premium');
ok(h1 && h1.symbol === 'MCX' && h1.tf === '3' && h1.at === AT && h1.layers === 'ema9,premium', 'the drawer hash #chart=&tf=&at=&layers= round-trips');
ok(/q\.set\('symbol', S\); q\.set\('tf', T\); if \(A\) q\.set\('at', A\)/.test(view), 'the page writes ?symbol=&tf=&at= into its own URL when a chart opens');
ok(/P\.get\('symbol'\)\) openChart\(P\.get\('symbol'\), Number\(P\.get\('tf'\)\) \|\| 5, P\.get\('at'\) \? Number\(P\.get\('at'\)\) : null\)/.test(view), 'opening /iv-oi-ema.html?symbol=&tf=&at= opens that chart on that candle');

// ── 3m / 5m / 15m switching keeps markers ─────────────────────────────────
ok(/if \(ST\.tf !== b\.dataset\.v\) \{ ST\.tf = b\.dataset\.v; sync\(\); load\(\); \}/.test(chartSrc), 'a tf button changes only the tf — the focus candle (at) and the layers stay');
ok(/'\/api\/iv-oi-ema\/chart\/' \+ encodeURIComponent\(sym\) \+ '\?tf=' \+ tf \+ \(ST\.at \? '&at=' \+ ST\.at : ''\)/.test(chartSrc), 'each tf refetches that tf\'s stored crosses with the same at=');
ok(/var ivo = intra \? main\.then\(function \(\) \{ return getJ\('\/api\/iv-oi-ema\/chart\//.test(chartSrc), 'the crosses are fetched AFTER the candles (parallel cold reads made the server answer 500 timeout — no crosses, no VWAP)');
ok(/\(D\.ivo\.crosses \|\| \[\]\)\.forEach\(function \(x\) \{ addMark\(x\.t, 'cross', x\.label, x\.dir\); \}\)/.test(chartSrc), 'every stored cross of today on this tf is marked with the backend label ▲ / ▼');
const T5 = 300, now = AT + 3600 + 120;     // 10:17 IST
const bars = []; for (let t = AT; t <= AT + 3600; t += T5) bars.push({ time: t });
ok(U._formingAt(bars, T5, now) === AT + 3600, 'the newest bar (10:15, now 10:17) is forming');
ok(U._formingAt(bars, T5, AT + 3600 + T5 + 1) === null, 'once its 5 minutes pass it is closed');
ok(U._formingAt(bars, 900, now) === AT + 3600 && U._formingAt([], T5, now) === null, '15m forming check + no bars → null');
ok(/if \(formT !== null && at === formT\) \{ droppedForming\+\+; return; \}/.test(chartSrc) && /on the forming candle — drawn once it closes \(no look-ahead\)/.test(chartSrc), 'no event marker on the forming candle, and the info line says how many were held back');

// ── STALE > 5 min ─────────────────────────────────────────────────────────
const lastOpen = AT + 3600;                 // newest bar 10:15 (5m) — the next one is due 10:20
ok(U._ageOf(lastOpen, T5, lastOpen + 120, 5, true).stale === false && U._ageOf(lastOpen, T5, lastOpen + 120, 5, true).forming === true, 'newest bar still forming → fresh');
ok(U._ageOf(lastOpen, T5, lastOpen + T5 + 300, 5, true).stale === false, 'next bar exactly 5 min overdue → not yet stale');
const st = U._ageOf(lastOpen, T5, lastOpen + T5 + 301, 5, true);
ok(st.stale === true && st.behindSec === 301 && st.limitMin === 5, 'next bar > 5 min overdue while open → STALE (behind 301 s, limit 5 min)');
ok(U._ageOf(lastOpen, T5, lastOpen + 3 * 3600, 5, false).stale === false, 'market closed → never STALE (yesterday\'s last bar is not stale data)');
ok(U._ageOf(lastOpen, 900, lastOpen + 900 + 200, 5, true).stale === false && U._ageOf(lastOpen, 900, lastOpen + 900 + 400, 5, true).stale === true, '15m: the limit counts from when the next 15m bar was due');
ok(U._ageOf(lastOpen, T5, lastOpen + T5 + 400, 10, true).stale === false && U._ageOf(lastOpen, T5, lastOpen + T5 + 400, null, true).stale === true, 'the page\'s staleMin (alerts.stale_after_min) wins; missing → 5');
ok(U._ageOf(null, T5, now, 5, true) === null, 'no bar → no age (no invented number)');
ok(/classList\.toggle\('uic-stale', !!\(age && age\.stale\)\)/.test(chartSrc) && /\.uic-charts\.uic-stale\{filter:grayscale\(1\)/.test(css) && /B\('stale', 'STALE'/.test(chartSrc), 'a stale chart turns grey and carries a STALE badge');
ok(/staleMin: STALE_MIN/.test(view) && /alerts\.stale_after_min/.test(view), 'the page passes alerts.stale_after_min to the drawer');
ok(/classList\.toggle\('is-stale', stale\)/.test(view) && /UIKit\.badge\('stale', 'STALE'/.test(view) && /\.ag-tw\.is-stale > table\{filter:grayscale\(1\)/.test(page), 'a table built more than the limit ago goes grey with STALE next to its age');

// ── premium lines only from backend values ────────────────────────────────
ok(U._premLines(null).length === 0 && U._premLines(undefined).length === 0, 'no lines object → no line');
const L = U._premLines({ entryRef: 125.05, sl: 87.535, book: 175.07, target: 200.08 });   // live MCX 3350 CE shape
ok(L.length === 3 && L.map((x) => x.t).join('|') === 'SL|+40%|target' && L[0].p === 87.535 && L[2].p === 200.08, 'backend sl / book / target → SL, +40% (book ÷ entryRef), target at the backend prices');
const L2 = U._premLines({ sl: 10, book: null, target: undefined });
ok(L2.length === 1 && L2[0].t === 'SL', 'a missing book / target draws no line (never a computed one)');
ok(U._premLines({ book: 14, entryRef: null })[0].t === '+book', 'no entryRef → "+book", no invented percent');
const fl = U._fallbackLines({ ok: true, expiry: '2026-10-27', series: { CE: { strike: 3350, lines: { sl: 1, book: 2, target: 3 } }, PE: null } }, 3400, '2026-10-27');
ok(fl.CE === null && /for CE 3350 2026-10-27, not ATM 3400/.test(fl.why), 'fallback ATM 3400 ≠ backend 3350 → no line, and the reason names both');
const fl2 = U._fallbackLines({ ok: true, expiry: '2026-10-27', series: { CE: { strike: 3350, lines: { sl: 1, book: 2, target: 3 } } } }, 3350, '2026-10-27');
ok(fl2.CE && fl2.CE.sl === 1 && !fl2.why, 'same strike + expiry → the backend lines are used');
ok(/sent no SL \/ target lines/.test(U._fallbackLines({ ok: false }, 3350, 'x').why), 'no backend answer → no lines, says so');
ok(/var PL = premLines\(S\.lines\)/.test(chartSrc) && /PL\.forEach\(function \(l\) \{ nLines\+\+; s\.createPriceLine/.test(chartSrc) && /autoscaleInfoProvider/.test(chartSrc) && /Premium SL \/ \+40% \/ target: /.test(chartSrc), 'the pane draws only premLines() and says why when it drew none');

// ── escaping ──────────────────────────────────────────────────────────────
const evil = U._focusText({ label: '<img src=x onerror=alert(1)>"', emaFast: 1, emaSlow: 2, barsSince: 3, sincePct: -1.234 }, { fast: '<b>', slow: 21 });
ok(!/<img/.test(evil) && /&lt;img src=x onerror=alert\(1\)&gt;&quot;/.test(evil) && /EMA &lt;b&gt;/.test(evil), 'backend label and EMA period are escaped in the info box');
ok(/bars since 3 · since -1\.23%/.test(evil), 'info box: EMA values, bars since, % since from the backend focus');
ok(U._focusText(null) === '' && /bars since — · since —/.test(U._focusText({ label: 'x' })), 'no focus → nothing; missing numbers → "—", never 0');
ok(/\(vf \? ' · ' \+ focusText\(vf, D\.ivo\.ema\) : ''\)/.test(chartSrc) && /sec\(D\.ivo\.focus\.t\) === fBar\.time/.test(chartSrc), 'the info box uses the backend focus only when it is the same candle');

// ── no silent catch in the touched code ───────────────────────────────────
ok(!/catch \(e\) \{ return null; \}/.test(strip(view)) && !/\.catch\(function \(\) \{ \/\*/.test(view), 'iv-oi-ema-view: the link parser and the drawer fallback report through agCatch');
ok(/agCatch\('ui-chart\.market', e\)/.test(chartSrc) && /agCatch\('iv-oi-ema\.stale-cfg', e\)/.test(view), 'new catches go through agCatch');
ok(!/placeOrder|\/api\/order/i.test(strip(chartSrc)), 'still no order path in the drawer');

console.log(`\n${pass} passed`);
