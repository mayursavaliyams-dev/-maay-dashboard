/**
 * ui-home-restart — T59 "Last restart" line on the /home.html health card (docs/233-UI-FOLLOWUPS.md "T59 Home restart card").
 * Run: node test/ui-home-restart.test.js
 *
 * @test:regression @test:unit
 *
 * Logic half: public/js/home-restart.js in node, fed /api/boot-reasons-shaped bodies (S1 T36, boot-reasons.js):
 *   format (HH:MM IST, D Mon), age, null → "—", 404 / error → "restart info unavailable" (never a time),
 *   every API string escaped.
 * Source half: home.html loads the module, has the #restart slot in the health card, calls the read-only GET,
 *   and its catch is not silent (agCatch).
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const PUB = path.join(__dirname, '..', 'public');
const R = require(path.join(PUB, 'js', 'home-restart.js'));
const page = fs.readFileSync(path.join(PUB, 'home.html'), 'utf8');

console.log('ui-home-restart (T59: format, age, null, 404 text, escaping, page wiring)');

const AT = '2026-10-11T15:35:20.000Z';               // 21:05:20 IST
const NOW = Date.parse(AT) + (2 * 3600 + 15 * 60) * 1000; // 2 h 15 min later
const ROW = { at: AT, bootId: 'abc123', pid: 100, startedBy: 'start-bot.ps1 after a machine boot (at-logon task AntigravityBot-Server, Estimated)',
  startedByBasis: 'grandparent WmiPrvSE.exe; machine uptime 120s', lastExitHint: { clean: false, hint: 'no fresh marker' } };

// ── format ──
{
  ok(R.istTime(AT) === '21:05 IST, 11 Oct', 'istTime: UTC ISO → "21:05 IST, 11 Oct"');
  ok(R.istTime('2026-10-11T19:00:00Z') === '00:30 IST, 12 Oct', 'istTime crosses midnight into the IST day');
  const line = R.lineText({ ok: true, rows: [ROW] }, NOW);
  ok(line === 'Last restart: 21:05 IST, 11 Oct (2 h 15 min ago) · trigger: ' + ROW.startedBy, 'line = "Last restart: <time> (<age> ago) · trigger: <startedBy>"');
  ok(R.lineText({ ok: true, rows: [ROW, { ...ROW, at: '2026-10-10T10:00:00Z', startedBy: 'old' }] }, NOW).includes('21:05'), 'the newest row (rows[0]) is the one shown');
}

// ── age ──
{
  ok(R.age(45e3) === '45 s', 'age 45 s');
  ok(R.age(12 * 60e3) === '12 min', 'age 12 min');
  ok(R.age(3 * 3600e3) === '3 h', 'age 3 h exact');
  ok(R.age(3 * 3600e3 + 20 * 60e3) === '3 h 20 min', 'age 3 h 20 min');
  ok(R.age(52 * 3600e3) === '2 d 4 h', 'age 2 d 4 h');
  ok(R.age(null) === '—' && R.age(-5) === '—' && R.age(NaN) === '—', 'age null / negative / NaN → "—"');
}

// ── null ──
{
  const l = R.lineText({ ok: true, rows: [{ ...ROW, startedBy: null }] }, NOW);
  ok(/trigger: —$/.test(l), 'startedBy null → trigger "—"');
  const l2 = R.lineText({ ok: true, rows: [{ ...ROW, at: null, startedBy: null }] }, NOW);
  ok(l2 === 'Last restart: — (—) · trigger: —', 'at null → time "—", age "—", no " ago"');
  ok(R.istTime(null) === '—' && R.istTime('garbage') === '—', 'istTime null / unparseable → "—"');
  ok(R.lineText({ ok: true, rows: [], current: null }, NOW).startsWith('Last restart: — (no boot recorded yet)'), 'no rows, no current → "—", no time');
  ok(R.lineText({ ok: true, rows: [], current: { at: AT, bootId: 'x', pid: 1 } }, NOW).includes('21:05 IST'), 'no rows yet but current.at → that time (this process)');
  ok(R.entryText({ ...ROW, lastExitHint: null }).endsWith('previous run: —'), 'lastExitHint null → "—"');
  ok(R.entryText({ ...ROW, lastExitHint: { clean: true, signal: 'SIGINT' } }).endsWith('clean exit (SIGINT)'), 'clean exit names the signal');
}

// ── 404 / error ──
{
  ok(R.lineText(null, NOW) === 'restart info unavailable', 'null body (404 / network) → "restart info unavailable"');
  ok(R.lineText({ ok: false, error: 'boom' }, NOW) === 'restart info unavailable', 'ok:false → "restart info unavailable"');
  const h = R.html({ ok: false, error: '/api/boot-reasons?limit=5 returned 404' }, NOW);
  ok(h.includes('restart info unavailable') && !/\d\d:\d\d IST/.test(h), '404 html: the text, and no time at all');
}

// ── escaping ──
{
  const evil = '<img src=x onerror=alert(1)>"\'&';
  const body = { ok: true, total: 3, rows: [{ ...ROW, startedBy: evil, startedByBasis: evil }] };
  const h = R.html(body, NOW);
  ok(!h.includes('<img') && h.includes('&lt;img src=x onerror=alert(1)&gt;&quot;&#39;&amp;'), 'startedBy / basis escaped in line, tooltip and list');
  const e = R.html({ ok: false, error: '"><script>x</script>' }, NOW);
  ok(!e.includes('<script>') && e.includes('&lt;script&gt;'), 'error text escaped in the tooltip');
  ok(/<details class="rs-d"><summary>Last 1 boot of 3<\/summary>/.test(h), 'collapsed list of the last boots (with total)');
  const many = { ok: true, rows: Array.from({ length: 9 }, (_, i) => ({ ...ROW, bootId: 'b' + i })) };
  ok((R.html(many, NOW, 5).match(/<li /g) || []).length === 5, 'list capped at 5 entries');
}

// ── page wiring ──
{
  ok(/<script src="\/js\/home-restart\.js[^"]*"><\/script>/.test(page), 'home.html loads /js/home-restart.js');
  ok(/id="cHealth"[\s\S]*?id="restart"[\s\S]*?<\/section>/.test(page), '#restart slot sits inside the health card');
  ok(page.includes("getJ('/api/boot-reasons?limit=5')") && !/method:\s*'POST'[^\n]*boot-reasons/.test(page), 'read-only GET /api/boot-reasons?limit=5');
  ok(/loadRestart\(\)[\s\S]*?\.catch\(function \(e\) \{ if \(window\.agCatch\) window\.agCatch\('home\.restart'/.test(page), 'the restart catch reports through agCatch (not silent)');
  ok(/loadHealth\(\), loadRestart\(\)/.test(page), 'loadRestart is part of the refresh cycle');
}

// ── T116: the REAL GET /api/boot-reasons after S1's 16:18 restart (2026-10-12) ──
{
  const LIVE = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'ui-live-2026-10-12', 'boot-reasons.json'), 'utf8'));
  const now = Date.parse('2026-10-12T11:43:00Z');
  ok(R.lineText(LIVE, now) === 'Last restart: 16:17 IST, 12 Oct (55 min ago) · trigger: ' + LIVE.rows[0].startedBy, 'live: newest row → "16:17 IST, 12 Oct (55 min ago)" + startedBy as sent');
  const h = R.html(LIVE, now);
  ok(/Last 2 boots of 2/.test(h) && /previous run: not a clean exit/.test(h) && /basis: grandparent WmiPrvSE\.exe/.test(h), 'live: 2 boots listed, lastExitHint.clean false → "not a clean exit", the startedByBasis in the tooltip');
}

console.log(`\nui-home-restart: ${pass} passed`);
