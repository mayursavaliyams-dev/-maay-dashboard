/**
 * ui-results-watch — T27 Board view of /results-watch.html (docs/237-RESULTS-WATCH-SIZE-AND-REPORTED.md).
 * Run: node test/ui-results-watch.test.js
 *
 * @test:regression @test:unit
 *
 * Logic half: public/js/results-watch-view.js in node, fed the board fixture (public/js/fixtures/results-watch.json,
 * a copy of S1's test/fixtures/results-watch-board.sample.json) —
 *   · size-only rows (not REPORTED) carry no CALL / PUT / BUY / SELL / up / down word and read
 *     "± WAIT — direction not measured", even when the backend row says otherwise;
 *   · every REPORTED row carries INFO_ONLY and the backend's own classification label;
 *   · null → "—"; every API string is escaped; the FIXTURE badge.
 * Source half: the page wires those rules (two tabs, UIKit.table on both, ?fixture=1 badge, page-level note).
 * The browser half (1366 / 390 px, no page scroll, no console errors) is a headless Edge run — screenshots in
 * reports/ui/2026-10-11/t27-*.png.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const ROOT = path.join(__dirname, '..');
const PUB = path.join(ROOT, 'public');
const RV = require(path.join(PUB, 'js', 'results-watch-view.js'));
const page = fs.readFileSync(path.join(PUB, 'results-watch.html'), 'utf8');
const js = [...page.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n');
const FX = JSON.parse(fs.readFileSync(path.join(PUB, 'js', 'fixtures', 'results-watch.json'), 'utf8'));
const clone = (o) => JSON.parse(JSON.stringify(o));
const DIRECTION_WORDS = /\b(CALL|PUT|BUY|SELL|up|down)\b/i;
const visible = (h) => h.replace(/<[^>]*>/g, ' ');            // text a reader sees
const WAIT = '± WAIT — direction not measured';

console.log('ui-results-watch (T27: size-only rows, reported rows INFO_ONLY, null "—", escaping, FIXTURE badge)');

// ── 0. fixture sanity: it is the live route's shape, and it has both row types ─
{
  const parts = RV.split(FX.rows);
  ok(FX.ok === true && Array.isArray(FX.rows) && FX.rows.length === parts.sizeOnly.length + parts.reported.length, `fixture: ${FX.rows.length} rows split into ${parts.sizeOnly.length} size-only + ${parts.reported.length} reported`);
  ok(parts.reported.length >= 2 && parts.sizeOnly.length >= 2, 'fixture has both row types');
  ok(parts.reported.every((r) => r.status === 'REPORTED') && parts.sizeOnly.every((r) => r.status !== 'REPORTED'), 'split is the backend status: REPORTED vs everything else (UPCOMING / NOT_YET / POSTPONED)');
  ok(RV.split(null).sizeOnly.length === 0 && RV.split([null, 7, { status: 'REPORTED' }]).reported.length === 1, 'split ignores non-object rows and a missing array');
}

// ── 1. size-only rendering: no direction word, the WAIT text, size fields ───────
{
  const parts = RV.split(FX.rows);
  const html = parts.sizeOnly.map((r) => RV.sizeRowHtml(r, FX)).join('');
  ok(!DIRECTION_WORDS.test(html), 'size-only rows (markup + tooltips): no CALL / PUT / BUY / SELL / up / down');
  ok(!DIRECTION_WORDS.test(RV.SIZE_HEAD.join(' ')), 'size-only header labels: no direction word');
  ok(parts.sizeOnly.every((r) => RV.sizeRowHtml(r, FX).split(WAIT).length === 2), 'every size-only row reads "± WAIT — direction not measured" exactly once');
  // a backend row that (wrongly) carried a side must still render WAIT — the page never shows a direction here
  const bad = Object.assign(clone(parts.sizeOnly[0]), { side: 'CALL', sign: '+', sideWhy: 'BUY now, going up', quality: 'POSITIVE' });
  const bh = RV.sizeRowHtml(bad, FX);
  ok(bh.includes(WAIT) && !DIRECTION_WORDS.test(bh) && !/POSITIVE/.test(bh), 'a size-only row with side CALL / sign + in the data still shows WAIT and no direction or classification');
  const r0 = parts.sizeOnly.find((r) => r.expectedMoveX != null);
  const h0 = RV.sizeRowHtml(r0, FX);
  ok(h0.includes('>' + r0.expectedMoveX + '×<') && h0.includes('n ' + r0.expectedMoveN) && h0.includes(r0.expectedMoveBasis), `size cell shows expectedMoveX ${r0.expectedMoveX}× with n ${r0.expectedMoveN} and basis "${r0.expectedMoveBasis}"`);
  ok(h0.includes(FX.moveHistory.range[0] + ' → ' + FX.moveHistory.range[1]) && RV.windowText(FX) === FX.moveHistory.range.join(' → '), 'size cell names the window (board moveHistory.range)');
  ok(RV.windowText({}) === null && !RV.sizeRowHtml(r0, {}).includes(' → 2'), 'no moveHistory → no window text is invented');
  ok(/data-kind="size"/.test(h0) && !/rw-info/.test(h0), 'size-only rows are marked data-kind="size" and carry no classification badge');
}

// ── 2. reported rows: INFO_ONLY on every row, the backend's exact label ────────
{
  const rep = RV.split(FX.rows).reported;
  const rows = rep.map((r) => RV.reportedRowHtml(r, FX));
  ok(rows.every((h) => /<span class="rw-badge rw-info" data-badge="info_only"[^>]*>INFO_ONLY<\/span>/.test(h)), `INFO_ONLY badge on every reported row (${rows.length}/${rows.length})`);
  ok(rep.every((r, i) => rows[i].includes('>' + r.quality + '</span>')), 'classification = the backend quality label exactly (' + rep.map((r) => r.quality).join(', ') + ')');
  ok(rows.every((h) => !/\b(CALL|PUT|BUY|SELL)\b/.test(visible(h))), 'reported rows: no CALL / PUT / BUY / SELL in the visible text (no direction derived)');
  const odd = Object.assign(clone(rep[0]), { quality: 'BEAT_SMALL', info: 'INFO_ONLY' });
  ok(RV.reportedRowHtml(odd, FX).includes('>BEAT_SMALL</span>'), 'an unknown future label is shown as sent, never mapped');
  const notFetched = Object.assign(clone(rep[0]), { quality: null, qualityWhy: 'filed numbers not fetched yet', patYoYPct: null, revYoYPct: null, info: null });
  const nh = RV.reportedRowHtml(notFetched, FX);
  ok(/INFO_ONLY/.test(nh) && nh.includes('filed numbers not fetched yet') && (nh.match(/>—</g) || []).length >= 3, 'quality null → "—" + qualityWhy; INFO_ONLY still on the row (default text)');
  ok(RV.pctText(14.98) === '+14.98%' && RV.pctText(-10.46) === '−10.46%' && RV.pctText(null) === '—' && RV.pctText('') === '—', 'PAT / revenue YoY shown as sent with sign; null → "—" (never 0)');
  ok(/data-kind="reported"/.test(rows[0]) && !rows[0].includes(WAIT), 'reported rows are data-kind="reported" (the WAIT cell belongs to size-only rows)');
}

// ── 3. null → "—" ───────────────────────────────────────────────────────────────
{
  const empty = { sym: null, resultDate: null, timeSlot: null, status: null, expectedMoveX: null, expectedMoveN: null, score: null, source: null };
  const h = RV.sizeRowHtml(empty, null);
  ok(!/null|undefined|NaN/.test(h), 'an all-null size row prints no "null" / "undefined" / "NaN"');
  ok((h.match(/>—</g) || []).length >= 6, `an all-null size row shows "—" in its cells (${(h.match(/>—</g) || []).length} dashes)`);
  ok(/<td class="num" title="[^"]*">—<\/td>/.test(h), 'score null → "—", never 0');
  const rh = RV.reportedRowHtml({ status: 'REPORTED' }, null);
  ok(!/null|undefined|NaN/.test(rh) && /INFO_ONLY/.test(rh), 'an all-missing reported row prints no null text and keeps INFO_ONLY');
  ok(RV.dash(null) === '—' && RV.dash(undefined) === '—' && RV.dash('') === '—' && RV.dash(0) === '0', 'dash: null / undefined / "" → "—"; 0 stays 0');
}

// ── 4. escaping ─────────────────────────────────────────────────────────────────
{
  const evil = '<img src=x onerror=alert(1)>';
  const r = { sym: evil, resultDate: evil, weekday: evil, reactionSession: evil, timeSlot: evil, timeSlotSource: '"><b>', status: evil, verifyState: evil,
    expectedMoveX: 2, expectedMoveN: evil, expectedMoveBasis: evil, expectedMoveWhy: '"><script>x</script>', score: evil, movedTo: evil,
    quality: evil, qualityWhy: evil, qualityBasis: evil, qualityRule: '"onmouseover="x', info: evil,
    source: { calendar: { url: 'javascript:alert(1)', name: evil }, filing: { url: 'https://ok.example/a"b', subject: evil }, numbers: { xbrlNow: 'http://plain.example' } } };
  const s = RV.sizeRowHtml(r, { moveHistory: { range: [evil, evil] } }), p = RV.reportedRowHtml(r, null);
  ok(!/<img|<script/.test(s) && !/<img|<script/.test(p) && /&lt;img src=x onerror=alert\(1\)&gt;/.test(s + p), 'API strings never become tags (sym, dates, status, why, quality, source text) — shown escaped');
  ok(!/"onmouseover=/.test(p) && !/"><b>/.test(s) && /&quot;&gt;&lt;b&gt;/.test(s), 'attribute values are quoted-escaped (no breaking out of title="…")');
  ok(!/javascript:/.test(s + p) && !/http:\/\/plain/.test(p) && /https:\/\/ok\.example\/a&quot;b/.test(s), 'only https links become anchors, and their URL is escaped');
  ok(RV.esc(`<>&"'`) === '&lt;&gt;&amp;&quot;&#39;', 'esc covers < > & " \'');
}

// ── 5. FIXTURE badge ────────────────────────────────────────────────────────────
{
  const b = RV.fixtureBadge();
  ok(/^<span class="rw-badge rw-fix" data-badge="fixture" title="[^"]*not live[^"]*">FIXTURE<\/span>$/.test(b), 'fixtureBadge() → a FIXTURE badge whose tooltip says "not live"');
  ok(/isFixture = q\(\)\.get\('fixture'\) === '1'/.test(js), 'page: ?fixture=1 turns fixture mode on (nothing else does)');
  ok(/isFixture \? '\/js\/fixtures\/results-watch\.json' : BASE \+ '\/board/.test(js), 'page: fixture mode reads /js/fixtures/results-watch.json, otherwise the live /board route');
  ok(/if \(isFixture\) \{\s*\$\('bFix'\)\.innerHTML = RV\.fixtureBadge\(\)/.test(js) && /\$\('hdBadges'\)\.insertAdjacentHTML\('beforeend', ' ' \+ RV\.fixtureBadge\(\)\)/.test(js), 'page: the FIXTURE badge is shown on the board heading and in the page header');
  ok(typeof FX._fixture === 'string' && /FIXTURE/.test(FX._fixture), 'the fixture file says it is a fixture');
}

// ── 6. page wiring ──────────────────────────────────────────────────────────────
{
  ok(/<script src="\/js\/results-watch-view\.js[^"]*"><\/script>/.test(page), 'page loads /js/results-watch-view.js');
  ok(/id="tSize"[^>]*data-rt="size"/.test(page) && /id="tRep"[^>]*data-rt="rep"/.test(page) && /role="tablist" aria-label="Row type"/.test(page), 'page: two row-type tabs (Upcoming · size only / Reported)');
  ok(/UIKit\.table\(\$\('sTable'\), \{ key: 'results-size', sort: 'dom'/.test(js) && /UIKit\.table\(\$\('rTable'\), \{ key: 'results-reported', sort: 'dom'/.test(js), 'page: both tables sortable through UIKit.table (sort:\'dom\')');
  ok(/RV\.sizeRowHtml\(r, b\)/.test(js) && /RV\.reportedRowHtml\(r, b\)/.test(js) && !/function boardRow/.test(js) && !/sideHtml/.test(js), 'page: rows are rendered only by RWView (no second renderer that could show a side)');
  ok(/<b>Not a trade signal\.<\/b> Classification is the backend/.test(js), 'page-level note on the Reported tab: the classification is not a trade signal');
  ok(/id="bStatus"/.test(page) && /function boardStatus\(b\)/.test(js) && /add\('window <b class="num">'/.test(js), 'the window note is kept (boardStatus "window from → to")');
  ok(/id="vBoard" data-view="board"/.test(page) && /id="vWatch" data-view="watch"/.test(page), 'Board / Watch & filings views kept');
  ok((page.match(/<[a-z][^>]*\sdata-fit(?=[\s>=])/gi) || []).length === 1 && /js\/fit\.js/.test(page), 'one data-fit marker, fit.js loaded (owner rule 2026-10-12: full-page scroll, no inner scroll)');
  ok(/\.rtab\{ flex:1 1 40%; min-height:44px; \}/.test(page), '390 px: tabs are 44 px touch targets');
}

console.log(`\n${pass} passed`);
