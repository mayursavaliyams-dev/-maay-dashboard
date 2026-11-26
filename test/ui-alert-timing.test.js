/**
 * ui-alert-timing — 26-11 /alerts.html: ⏱ event · 🔔 alert · delay chip (≤10 s green, ≤60 s amber, >60 s red LATE),
 * the stock's one-side track / path / VWAP / aligned chips, and the two new-tab links (chart, strike / option chain).
 * docs/ALERT-2940-TIMING-RESEARCH-2026-11-26.md step 2. Nothing here talks to the live server.
 * @test:unit
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const page = fs.readFileSync(path.join(__dirname, '..', 'public', 'alerts.html'), 'utf8');
const ESC = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
console.log('ui-alert-timing (event / alert / delay chips, stock track, chart + strike links)');

const b0 = page.indexOf('/* T105 BEGIN */'), b1 = page.indexOf('/* T105 END */');
ok(b0 > 0 && b1 > b0 && page.slice(b0, b1).includes('function timingHtml('), 'timingHtml lives in the tested T105 block');
const SB = { esc: ESC, fx: (v) => String(v), $: () => ({}), Date, Math, JSON, String, Number, Array, Object, RegExp, isNaN, isFinite };
vm.createContext(SB);
vm.runInContext(page.slice(b0, b1) + '; this.__ = { timingHtml, hms };', SB);
const { timingHtml } = SB.__;
ok(/timingHtml\(a\) \+ '<\/td>'/.test(page), 'every log row renders the timing block in the Alert cell (no new column — 12 columns unchanged)');
ok(/a\.classList\.contains\('tl'\)/.test(page), 'the two new-tab links are not captured by the chart-drawer click handler');

const T = (hms) => Date.parse(`2026-11-27T${hms}+05:30`);
const base = { rule: 'milestone', at: T('10:00:20'), contract: { sym: 'ABC', type: 'CE', strike: 100, expiry: '2026-12-29' }, chart: '/chart-any.html?q=ABC&type=CE&strike=100&expiry=2026-12-29&tf=1&at=1', chainUrl: '/option-chains.html?q=ABC' };
const g = timingHtml({ ...base, eventAt: T('10:00:15'), eventSource: 'tick', delaySec: 5 });
ok(/⏱ event 10:00:15/.test(g) && /🔔 alert 10:00:20/.test(g) && /class="tc d-ok"[^>]*>delay 5s</.test(g), '≤ 10 s: event + alert time, green delay chip');
const m = timingHtml({ ...base, eventAt: T('09:59:40'), delaySec: 40 });
ok(/class="tc d-warn"[^>]*>delay 40s</.test(m) && !/LATE/.test(m), '≤ 60 s: amber, no LATE');
const l = timingHtml({ ...base, eventAt: T('09:57:00'), delaySec: 200 });
ok(/class="tc d-late"[^>]*>delay 200s · LATE — પાછળ ન દોડો</.test(l), '> 60 s: red "LATE — પાછળ ન દોડો"');
const u = timingHtml({ ...base, eventAt: null, delaySec: null });
ok(/⏱ event — · 🔔 alert 10:00:20/.test(u) && !/delay \d/.test(u), 'unknown event time → "event —", no invented delay');
ok(/<a class="tl" href="\/chart-any\.html\?q=ABC[^"]*" target="_blank"[^>]*>📈 chart ↗<\/a>/.test(g) && /<a class="tl" href="\/option-chains\.html\?q=ABC" target="_blank"[^>]*>⛓ strike ↗<\/a>/.test(g), 'two new-tab links: the contract chart and the strike / option chain');
const s = timingHtml({ ...base, eventAt: T('10:00:15'), delaySec: 5, ctx: { stock: { state: 'RUNNING', dir: 1, sinceHHMM: '09:48', score: 8.1, path: '▲▲▼▲▲▲▲▲', aboveVwap: true, vwap: 101.2, vwapSidePct: 93, aligned: true } } });
ok(/RUNNING ▲ since 09:48 · 8\.1/.test(s) && /▲▲▼▲▲▲▲▲/.test(s) && /VWAP ઉપર/.test(s) && /✅ શેર સાથે/.test(s), 'stock track: RUNNING ▲ since, score, 3-min path, above VWAP, aligned');
const s2 = timingHtml({ ...base, ctx: { stock: { state: 'STARTING', dir: -1, aboveVwap: false, aligned: false } } });
ok(/STARTING ▼/.test(s2) && /VWAP નીચે/.test(s2) && /⚠ શેરની વિરુદ્ધ/.test(s2), 'below VWAP and option against the move are flagged');
ok(timingHtml({ rule: 'digest', at: T('09:00:00') }) === '', 'an old / non-contract alert with no new fields shows nothing extra');
const x = timingHtml({ ...base, eventAt: T('10:00:15'), delaySec: 5, eventSource: '"><img src=x>', chainUrl: 'javascript:alert(1)', ctx: { stock: { state: '<b>x</b>', dir: 1 } } });
ok(!/<img|<b>x/.test(x) && !/javascript:/.test(x), 'backend strings are escaped; a chain URL that is not a local page is not linked');

console.log(`\nui-alert-timing: ${pass} passed`);
