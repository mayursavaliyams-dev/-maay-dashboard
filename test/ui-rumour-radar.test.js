/**
 * ui-rumour-radar — T26 polish of the RUMOUR RADAR tab on /news-diagram.html (docs/236-RUMOUR-RADAR-POLISH.md).
 * Run: node test/ui-rumour-radar.test.js
 *
 * @test:regression @test:unit
 *
 * Logic half: public/js/rumour-radar.js in node — state chips use the backend's exact state names (buzz-lane.js
 * STATES), the n<30 rule of the Source Reliability table, UNVERIFIED on every render path that is not an official
 * exchange-filing confirmation, escaping of post text, and the line-style mapping (solid / dashed / dotted).
 * Source half: the page wires those rules (chips, legend, drawer, sortable table, fixture badge, line attributes).
 * The browser half (1366 / 390 px, no page scroll, no console errors) is a headless Edge run — screenshots in
 * reports/ui/2026-10-11/t26-*.png.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const ROOT = path.join(__dirname, '..');
const PUB = path.join(ROOT, 'public');
const RR = require(path.join(PUB, 'js', 'rumour-radar.js'));
const page = fs.readFileSync(path.join(PUB, 'news-diagram.html'), 'utf8');
const js = [...page.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n');
const FX = JSON.parse(fs.readFileSync(path.join(PUB, 'js', 'fixtures', 'rumour-radar.json'), 'utf8'));
const backendSrc = fs.readFileSync(path.join(ROOT, 'buzz-lane.js'), 'utf8');

console.log('ui-rumour-radar (T26: state chips, reliability n<30, evidence drawer, line styles, UNVERIFIED)');

// ── 1. state chips: exactly the backend's state names, colour + glyph + word ────
{
  const m = /const STATES = \[([^\]]+)\]/.exec(backendSrc);
  const backend = m ? m[1].match(/'([A-Z]+)'/g).map((s) => s.replace(/'/g, '')) : [];
  ok(backend.length === 5 && JSON.stringify(backend) === JSON.stringify(RR.STATES), `chip states = buzz-lane.js STATES exactly (${backend.join(', ')})`);
  for (const s of RR.STATES) {
    const c = RR.stateChip(s), h = RR.chipHtml(s);
    ok(c.text === s && c.cls === 'rr-chip rr-' + s && c.glyph && c.title && new RegExp('> ' + s + '</span>$').test(h), `${s}: chip shows the word "${s}" + glyph ${c.glyph} + its own class (never colour alone)`);
  }
  ok(new Set(RR.STATES.map((s) => RR.stateChip(s).glyph)).size === 5, 'each state has a different glyph');
  ok(RR.stateChip(null).text === '—' && RR.stateChip('').text === '—' && RR.stateChip('WEIRD').text === 'WEIRD' && /rr-UNKNOWN/.test(RR.stateChip('WEIRD').cls), 'null state → "—"; an unknown state is shown as sent, neutral style');
  ok(!/<script/.test(RR.chipHtml('<script>x</script>')), 'an unknown state string is escaped in the chip');
  ok(RR.STATES.every((s) => new RegExp('\\.rr-' + s + '\\{').test(page)) && /\.rr-UNKNOWN\{/.test(page), 'page: every chip class has a style');
}

// ── 2. Source Reliability: hit rate with n, n<30 → not measured, missing → "—" ─
{
  ok(RR.relHit({ n: 42, confirmedPct: 33.3 }).text === '33.3% (n=42)' && RR.relHit({ n: 42, confirmedPct: 33.3 }).measured, 'n 42 → "33.3% (n=42)"');
  ok(RR.relHit({ n: 30, confirmedPct: 50 }).text === '50.0% (n=30)', 'n 30 is the first measured n');
  ok(RR.relHit({ n: 29, confirmedPct: 90 }).text === 'n<30 — not measured' && RR.relHit({ n: 0, confirmedPct: null }).text === 'n<30 — not measured', 'n 29 / n 0 → "n<30 — not measured" (never a %)');
  ok(RR.relHit({ n: null }).text === '—' && RR.relHit({}).text === '—' && RR.relHit(null).text === '—', 'n missing → "—"');
  ok(RR.relHit({ n: 40, confirmedPct: null }).text === '—', 'n ≥ 30 but the rate missing → "—", never 0');
  ok(RR.relPct({ n: 12, deniedPct: 8.3 }, 'deniedPct') === 'n<30' && RR.relPct({ n: 36, deniedPct: 25 }, 'deniedPct') === '25.0%' && RR.relPct({ n: 36, deniedPct: null }, 'deniedPct') === '—', 'denied % follows the same n<30 rule');
  const row = RR.relRowHtml({ key: 'r:<b>x', name: '<img src=x onerror=1>', platform: 'reddit', n: 12, confirmedPct: 41.7 });
  ok(/n&lt;30 — not measured/.test(row) && !/41\.7/.test(row) && !/<img/.test(row) && /&lt;img/.test(row), 'a reliability row: n<30 hides the rate; the source name is escaped');
  ok(/<td class="n">—<\/td>/.test(RR.relRowHtml({ name: 'a', n: null })), 'missing n prints "—" in the n column');
  ok(/UIKit\.table\(REL\.t, \{ key: 'rumour-reliability', sort: 'dom'/.test(js), 'page: the table is sortable through the shared helper (ui-table.js, sort:\'dom\')');
  ok(/REL\.tb\.innerHTML = h/.test(js) && /<thead><tr><th>Source<\/th><th>n<\/th><th[^>]*>Hit rate<\/th>/.test(js), 'page: table built once with a <thead>; only the tbody is replaced (sort survives the refresh)');
  ok(!/r\.confirmedPct/.test(js), 'page: the % never bypasses relHit');
}

// ── 3. UNVERIFIED on every render path that is not an official exchange filing ─
{
  const its = FX.items;
  const official = its.filter(RR.isOfficial);
  ok(official.length === 1 && official[0].confirm.kind === 'EXCHANGE FILING', 'only a CONFIRMED item with an EXCHANGE FILING counts as official');
  ok(!RR.isOfficial({ state: 'CONFIRMED', confirm: { kind: 'TIER-1 NEWSPAPER' } }) && !RR.isOfficial({ state: 'CONFIRMED', confirm: { kind: 'COMPANY RELEASE' } }) && !RR.isOfficial({ state: 'CONFIRMED', confirm: null }) && !RR.isOfficial({ state: 'BUZZ', confirm: { kind: 'EXCHANGE FILING' } }) && !RR.isOfficial(null),
    'newspaper / press-wire confirmation, a missing confirm, or a non-CONFIRMED state is NOT official');
  for (const it of its) {
    const off = RR.isOfficial(it), paths = { row: RR.unverifiedHtml(it), tooltip: RR.tipTag(it), drawerTitle: RR.drawerTitleHtml(it), drawer: RR.drawerHtml(it) };
    /* the label itself (class "unv" / the drawer stamp / the tooltip words); a history chip's hover text for an
       earlier BUZZ state may say UNVERIFIED about THAT state and is not the item's label */
    const label = (v) => /class="unv"|rr-stamp rr-unv"|^UNVERIFIED — /.test(v);
    for (const [k, v] of Object.entries(paths)) ok(off ? !label(v) : label(v), `${it.symbol} ${it.state}${it.confirm ? ' (' + it.confirm.kind + ')' : ''}: ${k} ${off ? 'has no' : 'carries'} UNVERIFIED`);
  }
  ok(/OFFICIALLY CONFIRMED — exchange filing/.test(RR.drawerHtml(official[0])), 'the official one gets the OFFICIALLY CONFIRMED stamp instead');
  ok(/RR\.unverifiedHtml\(it\)/.test(js.slice(js.indexOf('function drawRadar'), js.indexOf('function drawReliability'))), 'page: the radar row State cell adds RR.unverifiedHtml');
  ok(/data-tip="' \+ esc\(it\.state \+ ' · ' \+ RR\.tipTag\(it\)\)/.test(js) && /RR\.tipTag\(bi\)/.test(js) && /RR\.tipTag\(bzById\(dd\.id\)\)/.test(js), 'page: tooltips of the state cell, D1 buzz links, D2 lead lines and D2 dots carry RR.tipTag');
  ok(/esc\(it\.strength\) \+ '\/10 ' \+ RR\.unverifiedHtml\(it\)/.test(js), 'page: the D1 side-box cards carry UNVERIFIED');
  ok(/\$\('dtitle'\)\.innerHTML = RR\.drawerTitleHtml\(it\)/.test(js) && /\$\('dbody'\)\.innerHTML = RR\.drawerHtml\(it\)/.test(js), 'page: the drawer title and body come from rumour-radar.js');
}

// ── 4. evidence drawer: items, history, escaping ──────────────────────────────
{
  const inf = FX.items.find((x) => x.symbol === 'INFY'), h = RR.drawerHtml(inf);
  ok((h.match(/class="rr-ev"/g) || []).length === inf.posts.length, `drawer lists every evidence item (${inf.posts.length})`);
  ok(!/<script/i.test(h) && /&lt;script&gt;alert\(&quot;x&quot;\)&lt;\/script&gt; &amp; more/.test(h), 'quote text is escaped (a <script> in a post shows as text)');
  ok(/<blockquote class="rr-q">/.test(h) && /u\/demo_charlie/.test(h) && /href="https:\/\/example\.com\/demo\/inf1"/.test(h) && /rel="noopener noreferrer"/.test(h), 'each item: source, time, link (noopener) and the quote');
  ok(/State history/.test(h) && /<table class="rr-hist">/.test(h) && (h.match(/<tr><td class="n">/g) || []).length === inf.history.length, 'drawer has the state history table, one row per change');
  const bad = RR.drawerHtml({ symbol: 'X', state: 'BUZZ', posts: [{ at: 1, platform: 'web', domain: 'a', snippet: 'x', link: 'javascript:alert(1)' }], history: [{ at: 1, from: null, to: 'BUZZ', why: '<b onmouseover=1>', evidence: { link: 'data:text/html,1' } }] });
  ok(!/javascript:|data:text/.test(bad) && !/<b onmouseover/.test(bad), 'non-http links are never made clickable; history "why" is escaped');
  ok(/—/.test(RR.drawerHtml({ symbol: 'Y', state: 'BUZZ', posts: [{ snippet: null }], history: [] })), 'a missing quote shows "—"');
  ok(RR.esc('<a href="x">\'&') === '&lt;a href=&quot;x&quot;&gt;&#39;&amp;', 'esc covers & < > " \'');
  const sden = FX.items.find((x) => x.state === 'DENIED');
  ok(/Denial/.test(RR.drawerHtml(sden)) && /the clarification text denies it/.test(RR.drawerHtml(sden)), 'a DENIED drawer shows the clarification and its basis');
}

// ── 5. line styles: official solid · single source dashed · otherwise dotted ──
{
  const off = { state: 'CONFIRMED', confirm: { kind: 'EXCHANGE FILING' }, independent: 1 };
  ok(RR.lineStyle(off).kind === 'solid' && RR.lineStyle(off).dash === null, 'official filing → solid (even with one source)');
  ok(RR.lineStyle({ state: 'BUZZ', independent: 1 }).kind === 'dashed' && RR.lineStyle({ state: 'BUZZ', independent: 0 }).kind === 'dashed', 'single source (independent ≤ 1) → dashed');
  ok(RR.lineStyle({ state: 'CORROBORATING', independent: 4 }).kind === 'dotted' && RR.lineStyle({ state: 'CONFIRMED', confirm: { kind: 'TIER-1 NEWSPAPER' }, independent: 3 }).kind === 'dotted', 'unconfirmed rumour (incl. newspaper-confirmed) → dotted');
  ok(RR.lineStyle(null).kind === 'dotted' && RR.lineStyle({ state: 'BUZZ' }).kind === 'dotted', 'unknown item or missing source count → dotted (the weakest claim)');
  ok(RR.lineAttrs(off) === 'stroke-dasharray="none" stroke-linecap="butt" data-line="solid"' && /stroke-dasharray="6 4"/.test(RR.lineAttrs({ independent: 1 })) && /stroke-dasharray="1.5 3" stroke-linecap="round"/.test(RR.lineAttrs({ independent: 3 })), 'SVG attributes: solid none · dashed 6 4 · dotted 1.5 3 round');
  const lg = RR.legendHtml();
  ok(/officially confirmed/.test(lg) && /single source/.test(lg) && /unconfirmed rumour/.test(lg) && (lg.match(/<svg/g) || []).length === 3, 'legend: three swatches with their meaning');
  ok(/class="bz-link" ' \+ RR\.lineAttrs\(bi\)/.test(js) && /class="bz-lead" ' \+ RR\.lineAttrs\(bi\)/.test(js), 'page: D1 buzz links and D2 lead lines take their dash from RR.lineAttrs');
  ok(!/\.bz-link\{[^}]*stroke-dasharray/.test(page) && !/\.bz-lead\{[^}]*stroke-dasharray/.test(page), 'page: no CSS dash overrides the per-rumour attribute');
  ok(/lg\.innerHTML = RR\.legendHtml\(\)/.test(js) && /id="d1bzlg"/.test(page), 'page: D1 shows the same line legend whenever buzz links are drawn');
  ok(/\$\('rrlegend'\)\.innerHTML = RR\.legendHtml\(\)/.test(js) && /id="rrlegend"/.test(page) && /RR\.swatch\(ls\.kind\)/.test(js), 'page: legend in the radar header; a Line column shows each row\'s style');
}

// ── 6. fixture, honesty ───────────────────────────────────────────────────────
{
  ok(FX.fixture === true && FX.items.every((x) => /^demo\|/.test(x.id)) && FX.items.every((x) => x.side === 'WAIT' && x.score === null), 'fixture: synthetic demo| ids, side WAIT, score null');
  ok(RR.STATES.every((s) => FX.items.some((x) => x.state === s)), 'fixture covers all five states');
  const rb = RR.rebaseFixture(FX, FX.base + 3600e3);
  ok(rb.items[0].firstBuzzAt === FX.items[0].firstBuzzAt + 3600e3 && rb.items[0].posts[0].at === FX.items[0].posts[0].at + 3600e3 && rb.items[0].strength === FX.items[0].strength && FX.items[0].firstBuzzAt !== rb.items[0].firstBuzzAt, 'rebaseFixture shifts time fields only, input untouched');
  ok(/if \(FIXTURE\) \{\s*return fetch\('\/js\/fixtures\/rumour-radar\.json'/.test(js) && /BZ\.fixture \? '<span class="badge b-fix rr-fix"[^>]*>FIXTURE<\/span>'/.test(js), 'page: ?fixture=1 reads the fixture and shows a FIXTURE badge on the radar');
  ok(/<script src="\/js\/rumour-radar\.js"><\/script>/.test(page), 'page loads rumour-radar.js');
  const lib = fs.readFileSync(path.join(PUB, 'js', 'rumour-radar.js'), 'utf8');
  ok(!/\b(BUY|SELL)\b/.test(lib.replace(/\/\*[\s\S]*?\*\//g, '')) && !/side:\s*'(CALL|PUT)'/.test(lib), 'rumour-radar.js gives no BUY / SELL / CALL / PUT');
  ok(!/innerHTML/.test(lib.replace(/\/\*[\s\S]*?\*\//g, '')),'rumour-radar.js returns strings only (no DOM writes)');
  ok(!/placeOrder|\/api\/(order|trade\/place|execute)/i.test(js), 'no order path on the page');
}

console.log(`\nui-rumour-radar: ${pass} passed`);
