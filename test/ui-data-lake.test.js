/**
 * ui-data-lake — T255 part 1: the Data Lake coverage page (/data-lake.html, docs/261 §1, docs/233 §T255).
 * Run: node test/ui-data-lake.test.js
 *
 * @test:regression @test:unit
 *
 * Logic half: public/js/data-lake.js in node, fed public/fixtures/lake-coverage.json = S3's REAL partial quality
 *   report of 2026-10-15 (reports/s3/data-lake-quality-2026-10-15.json, T250 fetch running, stale:true):
 *   pct null → "—" (never 0), a real 0 stays "0.0" in its own band, rows null → "—", FIXTURE / STALE badges,
 *   fixture only on 404 / 503, gaps oldest first + dataset filter, phone cards, HTML escaped.
 * Source half: v2 page with rail + the shared ui-kit version + fit.js, API first then fixture, GET only (0 POST),
 *   rail entry in the data group, no inner scrollbar rule, no Telegram.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const PUB = path.join(__dirname, '..', 'public');
const L = require(path.join(PUB, 'js', 'data-lake.js'));
const F = JSON.parse(fs.readFileSync(path.join(PUB, 'fixtures', 'lake-coverage.json'), 'utf8'));
const page = fs.readFileSync(path.join(PUB, 'data-lake.html'), 'utf8');
const mod = fs.readFileSync(path.join(PUB, 'js', 'data-lake.js'), 'utf8');
const rail = fs.readFileSync(path.join(PUB, 'js', 'rail.js'), 'utf8');
const clone = (o) => JSON.parse(JSON.stringify(o));
const row = (h, id) => (h.split('data-ds="' + id + '"')[1] || '').split('</tr>')[0];

console.log('ui-data-lake (T255 part 1: coverage grid, null → —, badges, fixture rule, gaps, phone cards, GET only)');

// ── real fixture shape (docs/261 §1) ──
{
  ok(F.ok === true && typeof F.asOf === 'string' && F.stale === true && typeof F.staleWhy === 'string', 'real fixture: ok, asOf, stale:true + staleWhy');
  ok(Array.isArray(F.years) && F.years[0] === 2012 && F.years.length === 15, 'years 2012 → 2026 (15)');
  ok(F.datasets.length === 10 && F.datasets.every((d) => d.id && d.label && d.layer && d.coverage && Array.isArray(d.gaps)), '10 datasets, each with id / label / layer / coverage / gaps');
}

// ── colour band + number text: null is "—", a real 0 stays 0 ──
{
  ok(L.band(null) === 'na' && L.band(undefined) === 'na' && L.band(NaN) === 'na', 'pct null / undefined / NaN → band na (outside the span)');
  ok(L.band(100) === 'b4' && L.band(98.8) === 'b3' && L.band(85) === 'b2' && L.band(10) === 'b1' && L.band(0) === 'b0', 'bands 100 / 95+ / 80+ / >0 / 0');
  ok(L.pctText(null) === '—' && L.pctText(0) === '0.0' && L.pctText(100) === '100' && L.pctText(98.8) === '98.8' && L.pctText(97.84) === '97.8', 'pctText: null → "—", 0 → "0.0", 100 → "100", 98.8, 97.84 → 97.8');
}

// ── grid on the real fixture ──
{
  const h = L.gridHtml(F);
  ok((h.match(/<tr data-ds=/g) || []).length === 10, 'grid: one row per dataset (10)');
  ok((h.match(/class="num lk-y"/g) || []).length === 15, 'grid: one column per year (15)');
  const fo = row(h, 'fo');
  ok(/lk-c b4"[^>]*>100</.test(fo) && /lk-c na"[^>]*>—</.test(fo) && !/lk-c[^"]*"[^>]*>0</.test(fo), 'fo: 2012 = 100, later years "—" (outside the fetched span), never 0');
  ok(/<td class="num">—<\/td>/.test(fo), 'fo: rows null → "—" (raw layer has no row count)');
  ok(/asked through/.test(fo), 'raw dataset shows askedThrough as sent');
  const cm = row(h, 'cm');
  ok(/lk-c b3"[^>]*>98\.8</.test(cm) && /<td class="num">6<\/td>$/.test(cm), 'cm: 2012 = 98.8 (b3), 6 gaps');
  ok(/1,25,084/.test(row(h, 'cash_daily')) && /built through/.test(row(h, 'cash_daily')), 'cash_daily: rows 1,25,084 (en-IN) + builtThrough');
  const iv = row(h, 'index_vix');
  ok(!/lk-c na/.test(iv.split('2026')[0]) && (iv.match(/lk-c b4/g) || []).length >= 14, 'index_vix: every year measured (Dhan daily), 100 in 14+ years');
  ok(/title="F&amp;O bhavcopy \(raw\) · 2012: 176 of 176 sessions held \(100 %\)"/.test(h), 'cell tooltip: "<label> · <year>: days of expected sessions held (pct)"');
  ok(/title="[^"]*· 2020: outside the measured span/.test(fo), 'null cell tooltip says "outside the measured span"');
}

// ── a missing year / missing numbers → "—" ──
{
  const x = clone(F); delete x.datasets[0].coverage['2013']; x.datasets[0].rows = null; x.datasets[0].gaps = null; x.datasets[0].lastUpdate = null;
  const fo = row(L.gridHtml(x), 'fo');
  ok((fo.match(/lk-c na"[^>]*>—</g) || []).length === 14 && !/>0</.test(fo), 'year key absent → "—", not 0');
  ok((fo.match(/<td class="num(?: lk-d)?">—<\/td>/g) || []).length === 3, 'rows / lastUpdate / gaps null → "—"');
  ok(/<td class="num lk-d">2026-10-15<\/td>/.test(row(L.gridHtml(F), 'fo')), 'last update cell is one line (lk-d nowrap)');
  ok(/No dataset in the answer/.test(L.gridHtml({ ok: true, datasets: [] })) && L.cardsHtml({}) === '', 'empty answer → note, no invented rows');
  const z = clone(F); z.datasets[0].coverage['2012'] = { days: 0, expected: 176, pct: 0 };
  ok(/lk-c b0"[^>]*>0\.0</.test(row(L.gridHtml(z), 'fo')), 'a real 0 % stays 0.0 in its own red band');
}

// ── phone cards ──
{
  const c = L.cardsHtml(F);
  ok((c.match(/<article class="lk-card"/g) || []).length === 10 && (c.match(/class="lk-chip /g) || []).length === 150, 'cards: 10 datasets × 15 year chips');
  ok(/lk-chip na"[^>]*><span class="muted">2026<\/span> <b class="num">—<\/b>/.test(c.split('data-ds="fo"')[1]), 'card chip: fo 2026 → "—"');
}

// ── badges + fixture rule ──
{
  const fx = L.badges(F, 'fixture', null);
  ok(/data-badge="fixture"[^>]*>FIXTURE</.test(fx) && /data-badge="stale"[^>]*>STALE</.test(fx), 'fixture + stale → FIXTURE and STALE badges');
  ok(fx.includes(L.esc(F.staleWhy)), 'STALE badge carries staleWhy as sent');
  const fresh = clone(F); fresh.stale = false; fresh.staleWhy = null;
  ok(L.badges(fresh, 'api', null) === '', 'live API answer, not stale → no badge');
  ok(/The answer says stale and gives no reason/.test(L.badges({ stale: true, staleWhy: null }, 'api', null)), 'stale without staleWhy → says so');
  ok(L.useFixture(404) && L.useFixture(503) && !L.useFixture(500) && !L.useFixture(200) && !L.useFixture(null), 'fixture only on 404 / 503 (500, 200, network → no)');
}

// ── gaps: oldest first as sent, dataset filter ──
{
  const all = L.gapRows(F, '');
  const total = F.datasets.reduce((s, d) => s + d.gaps.length, 0);
  ok(all.length === total && total > 0, `all gaps listed (${total})`);
  const cm = L.gapRows(F, 'cm');
  ok(cm.length === 6 && cm.every((g) => g.id === 'cm') && cm[0].from === '2012-03-03', 'filter cm → its 6 gaps, first 2012-03-03 (order as sent)');
  ok(/No gap listed for fo/.test(L.gapsHtml(F, 'fo')), 'dataset without gaps → "No gap listed for fo"');
  ok((L.filterOptions(F).match(/<option /g) || []).length === 1 + F.datasets.filter((d) => d.gaps.length).length, 'filter offers All + each dataset that has gaps');
  const r = clone(F); r.datasets[1].gaps = [{ from: '2012-01-02', to: '2012-01-05', why: 'x' }];
  ok(/2012-01-02 → 2012-01-05/.test(L.gapsHtml(r, 'cm')), 'a multi-day gap shows from → to');
}

// ── escaping ──
{
  const x = clone(F); x.datasets[0].label = '<img src=x onerror=alert(1)>'; x.datasets[0].gaps = [{ from: '2012-01-02', to: '2012-01-02', why: '<b>x</b>' }];
  ok(!/<img src=x/.test(L.gridHtml(x) + L.cardsHtml(x) + L.gapsHtml(x, '')) && /&lt;img src=x/.test(L.gridHtml(x)), 'label / why are HTML-escaped');
}

// ── source half ──
{
  ok(/<html[^>]*data-ui="v2"/.test(page) && /\/js\/rail\.js/.test(page) && /\/js\/fit\.js/.test(page) && /\/js\/links\.js/.test(page), 'v2 page with links.js, rail and fit.js');
  ok(/\/js\/ui-kit\.js\?v=20261013f"/.test(page), 'loads the shared ui-kit version (ui-qa: one version on every v2 page)');
  ok(/\/js\/data-lake\.js\?v=\d{8}[a-z]?"/.test(page), 'loads data-lake.js with a cache version');
  ok(/getJson\(L\.API\)/.test(page) && /L\.useFixture\(r\.status\)/.test(page) && /getJson\(L\.FIXTURE\)/.test(page), 'API first; fixture only through useFixture (404 / 503)');
  ok(L.API === '/api/lake/coverage' && L.FIXTURE === '/fixtures/lake-coverage.json', 'API + fixture paths as docs/261');
  ok(!/method\s*:\s*['"](POST|PUT|DELETE|PATCH)/i.test(page + mod) && !/\.send\(/.test(page), 'GET only — no POST / PUT / DELETE');
  ok(/\{ h: '\/data-lake\.html',[^}]*k: 'data'/.test(rail), 'rail entry in the data group');
  ok(!/max-height\s*:\s*(?!none)[^;]+;[^}]*overflow(-y)?\s*:\s*(auto|scroll)/.test(page) && !/overflow(-y)?\s*:\s*(auto|scroll)/.test(page), 'no inner scroll region (owner rule 2026-10-12)');
  // T259 (headless 2026-10-19 19:0x): at 1280 the grid table was 985 px -> page 10 px sideways; cards now up to 1365 px.
  ok(/@media \(max-width:1365px\)\{ \.lk-gridwrap\{ display:none; \} \.lk-cards\{ display:flex; \} \}/.test(page), 'up to 1365 px the grid becomes cards (no sideways page at 1280)');
  ok(!/telegram/i.test(page + mod), 'no Telegram');
  ok(!/\|\|\s*0\)|\?\?\s*0\b/.test(page + mod), 'no (x || 0) / ?? 0 — missing never becomes 0');
}

console.log(`\nui-data-lake: ${pass} passed`);
