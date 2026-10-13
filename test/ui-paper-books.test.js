/**
 * ui-paper-books — T57 "Paper books" card on /home.html (docs/233-UI-FOLLOWUPS.md "T57 Paper books card").
 * Run: node test/ui-paper-books.test.js
 *
 * @test:regression @test:unit
 *
 * Logic half: public/js/home-books.js in node, fed the REAL /api/paper/books body captured 2026-10-12
 * (test/fixtures/ui-live-2026-10-12/paper-books.json, trimmed) and mutations of it:
 *   status chip = backend totals.status (COMPLETE / PARTIAL; no answer → UNAVAILABLE), unreadable / absent /
 *   notInTotal rendering, the shown total is the backend's (changing the book rows never changes it),
 *   null → "—" never ₹0, sign + English digits, escaping.
 * Source half: home.html loads the module, has the card, read-only GET, agCatch, in the refresh, no page-side sum.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const PUB = path.join(__dirname, '..', 'public');
const B = require(path.join(PUB, 'js', 'home-books.js'));
const page = fs.readFileSync(path.join(PUB, 'home.html'), 'utf8');
const FIX = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'ui-live-2026-10-12', 'paper-books.json'), 'utf8'));
const clone = () => JSON.parse(JSON.stringify(FIX));
const idText = (h, id) => { const m = h.match(new RegExp('id="' + id + '">([^<]*)<')); return m ? m[1] : null; };
const row = (h, id) => { const m = h.match(new RegExp('<tr data-book="' + id + '">([\\s\\S]*?)</tr>')); return m ? m[1] : null; };

console.log('ui-paper-books (T57: backend status chip, unreadable/absent/notInTotal, no page-side total, null, escaping, wiring)');

// ── formatting ──
{
  ok(B.rs(-893.3) === '−₹893.30', 'loss: real minus, ₹, 2 decimals');
  ok(B.rs(319312.62) === '+₹3,19,312.62', 'profit: "+" sign, Indian grouping');
  ok(B.rs(0) === '₹0.00', 'a backend 0 is ₹0.00 (no sign)');
  ok(B.rs(null) === '—' && B.rs(undefined) === '—' && B.rs('') === '—' && B.rs(NaN) === '—', 'null / undefined / "" / NaN → "—"');
  ok(/^[+−₹0-9,.]+$/.test(B.rs(-9876543.21)), 'English digits only');
  ok(B.count(null) === '—' && B.count(34) === '34', 'open count null → "—"');
}

// ── the real payload ──
{
  const h = B.html(FIX);
  ok(B.chip(FIX).label === 'COMPLETE' && B.badge(FIX).includes('pill ok'), 'live totals.status COMPLETE → green COMPLETE chip');
  ok(B.badge(FIX).includes(FIX.totals.statusRule.slice(0, 30)), 'chip tooltip is the backend statusRule');
  ok(idText(h, 'pbToday') === B.rs(FIX.totals.todayRealizedRs.value) && idText(h, 'pbToday') === '−₹893.30', 'realized today = backend todayRealizedRs (−₹893.30)');
  ok(idText(h, 'pbUnreal') === B.rs(FIX.totals.todayUnrealizedRs.value), 'unrealized = backend todayUnrealizedRs');
  ok(idText(h, 'pbOpen') === '34' && idText(h, 'pbAll') === '+₹3,19,312.62' && idText(h, 'pbWeek') === '−₹893.30', 'open / all / week = backend values');
  ok(/Unrealized[^<]*<b class="pill warn"/.test(h) && /Open positions <b class="pill warn"/.test(h), 'measure-level PARTIAL (unrealized, open) tagged from the backend measure status');
  ok(!/Realized today <b class="pill/.test(h), 'realized today COMPLETE → no PARTIAL tag');
  ok(h.includes('Short strangle / condor (index selling) (the engine keeps open positions in memory only'), 'missing books named with the backend reason');
  ok(/not running today/.test(row(h, 'gb2-stocks')) && /not running today/.test(row(h, 'ema-scanner-paper')), 'ABSENT books → "not running today"');
  ok(!/₹/.test(row(h, 'gb2-stocks')), 'an ABSENT book shows "—", never ₹0');
  ok(row(h, 'gamma-blast-v2-control') === null && /<ul class="pb-n" id="pbNotIn">[\s\S]*random-entry control twin/.test(h), 'control twin is not a table row; listed under Not in the total with its reason');
  ok(FIX.totals.notInTotal.every((x) => h.includes(B.esc(x.reason))), 'every notInTotal entry listed with its reason (' + FIX.totals.notInTotal.length + ')');
  ok(/title="the engine keeps open positions in memory only/.test(row(h, 'strangle-engine')), 'null open / unrealized carry the backend note as a tooltip');
  ok((h.match(/<tr data-book=/g) || []).length === FIX.books.filter((b) => b.inTotal).length, 'one row per inTotal book');
}

// ── no page-side total: the shown total is the backend's, whatever the rows say ──
{
  const j = clone();
  j.books.forEach((b) => { if (b.today) b.today.realizedRs = 1000000; });
  ok(idText(B.html(j), 'pbToday') === '−₹893.30', 'rows changed, totals unchanged → card total unchanged (no page sum)');
  const k = clone(); k.totals.todayRealizedRs.value = 12.5;
  ok(idText(B.html(k), 'pbToday') === '+₹12.50', 'backend total changed → card follows it');
  // the one sum the test does: the in-total books' today realized equals the backend total (consistency of the fixture)
  const sum = FIX.books.filter((b) => b.inTotal && b.status === 'OK' && b.today && b.today.realizedRs != null).reduce((s, b) => s + b.today.realizedRs, 0);
  ok(Math.abs(sum - FIX.totals.todayRealizedRs.value) < 0.005, 'fixture: in-total book rows sum to the backend total (' + sum.toFixed(2) + ')');
  const src = fs.readFileSync(path.join(PUB, 'js', 'home-books.js'), 'utf8');
  ok(!/\.reduce\(/.test(src) && !/\+=\s*(num|Number)\(/.test(src), 'home-books.js has no reduce / running sum');
}

// ── PARTIAL + unreadable ──
{
  const j = clone();
  const pop = j.books.find((b) => b.id === 'pop-seller');
  pop.status = 'UNREADABLE'; pop.reason = 'JSON parse error at byte 12'; pop.open = null; pop.today = null; pop.total = null;
  j.totals.status = 'PARTIAL'; j.totals.unreadable = [{ id: 'pop-seller', status: 'UNREADABLE', reason: 'JSON parse error at byte 12' }];
  j.totals.todayRealizedRs.status = 'PARTIAL'; j.totals.todayRealizedRs.missing = [{ id: 'pop-seller', reason: 'UNREADABLE' }];
  const h = B.html(j);
  ok(B.chip(j).label === 'PARTIAL' && B.badge(j).includes('pill warn'), 'totals.status PARTIAL → amber PARTIAL chip');
  ok(/— unreadable: JSON parse error at byte 12/.test(row(h, 'pop-seller')), 'unreadable book → "— unreadable: <reason>"');
  ok(!/₹/.test(row(h, 'pop-seller')), 'unreadable book numbers "—", never ₹0');
  ok(/Realized today <b class="pill warn"/.test(h) && h.includes('PoP seller (option selling book) (UNREADABLE)'), 'realized PARTIAL names the missing book');
  ok(/— unreadable \(left out of the total\): PoP seller/.test(h), 'unreadable list line under the totals');
  ok(B.chip({ ok: true, totals: { status: 'COMPLETE' } }).label === 'COMPLETE' && B.chip({ ok: true, totals: { status: 'PARTIAL', todayRealizedRs: { value: 5, status: 'COMPLETE' } } }).label === 'PARTIAL', 'chip follows totals.status only, never re-derived');
  ok(B.chip({ ok: true, totals: { status: 'WEIRD' } }).label === '—', 'unknown status → "—", not guessed');
}

// ── null total / unavailable ──
{
  const j = clone(); j.totals.todayRealizedRs = { value: null, status: 'PARTIAL', booksCounted: 0, missing: [] };
  ok(idText(B.html(j), 'pbToday') === '—', 'backend null total → "—" (never ₹0)');
  for (const bad of [null, { ok: false, error: 'HTTP 500' }, { ok: true }]) {
    const h = B.html(bad);
    ok(B.chip(bad).label === 'UNAVAILABLE' && h.includes('paper books unavailable') && !/₹\d/.test(h), 'no answer ' + JSON.stringify(bad) + ' → UNAVAILABLE, no ₹ figure');
  }
  ok(B.foot(null) === '/api/paper/books', 'footer on failure is the endpoint');
}

// ── escaping ──
{
  const j = clone();
  j.books[0].name = '<img src=x onerror=alert(1)>'; j.totals.notInTotal[0].reason = '"><script>x</script>';
  j.books.find((b) => b.id === 'gb2-stocks').reason = '<b>x</b>';
  const h = B.html(j);
  ok(!h.includes('<img') && !h.includes('<script>') && h.includes('&lt;img') && h.includes('&lt;script&gt;'), 'book names / reasons escaped');
  ok(!B.badge({ ok: true, totals: { status: 'COMPLETE', statusRule: '"><i>' } }).includes('"><i>'), 'statusRule escaped in the tooltip');
}

// ── page wiring ──
{
  ok(/<script src="\/js\/home-books\.js[^"]*"><\/script>/.test(page), 'home.html loads home-books.js');
  ok(/id="cBooks"/.test(page) && /id="books"/.test(page) && /id="bBooks"/.test(page) && /id="fBooks"/.test(page), 'card ids present');
  ok(/fetch\('\/api\/paper\/books', \{ cache: 'no-store' \}\)/.test(page) && !/\/api\/paper\/books'[^)]*method/.test(page), 'read-only GET');
  ok(/agCatch\('home\.books'/.test(page), 'catch is not silent (agCatch)');
  ok(/Promise\.all\(\[[^\]]*\bloadBooks\(\)[^\]]*\]\)/.test(page.split('function loadAll')[1] || ''), 'card is in the refresh');
  const fn = page.slice(page.indexOf('function loadBooks'), page.indexOf('/* ── badges legend'));
  ok(fn.length > 0 && !/reduce|\+=/.test(fn), 'loadBooks does no sum of its own');
  ok(!/<button/.test(fn) && !/method:\s*'POST'/.test(fn), 'no controls, no POST');
  ok(!/telegram/i.test(fn) && !/telegram/i.test(fs.readFileSync(path.join(PUB, 'js', 'home-books.js'), 'utf8')), 'no Telegram');
  const css = page.slice(page.indexOf('/* T57 paper books card'), page.indexOf('@media (max-width:1280px)'));
  ok(css.length > 0 && !/overflow(-y)?:\s*(auto|scroll)|max-height/.test(css), 'card CSS has no inner scroll / max-height');
}

console.log('\nui-paper-books: ' + pass + ' passed');
