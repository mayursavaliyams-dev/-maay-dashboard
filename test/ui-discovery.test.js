/**
 * ui-discovery — T255 part 2: the D1 Discovery page (/discovery.html, docs/261 §2, docs/233 §T255).
 * Run: node test/ui-discovery.test.js
 *
 * @test:regression @test:unit
 *
 * Logic half: public/js/discovery.js in node. The public fixtures hold ONLY the docs/261 example row and an
 *   all-null per-year cell (D1 has not run — S3 T253), so the ranking / status / null cases are built here from
 *   that row: rank = status order then confirm lift then discovery lift (null last); CONFIRMED-only filter;
 *   liftConfirm null → "—" (never 0); CI whiskers; per-year chart with the lift = 1 line and "—" for null years;
 *   FIXTURE / STALE / INFO_ONLY badges; fixture only on 404 / 503; cell URL encoded; HTML escaped.
 * Source half: v2 page with rail + shared ui-kit version + fit.js, API first then fixture, SAMPLE banner on the
 *   fixture, GET only (0 POST), rail entry in the research group, no inner scroll, no Telegram, no "|| 0".
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const PUB = path.join(__dirname, '..', 'public');
const D = require(path.join(PUB, 'js', 'discovery.js'));
const F = JSON.parse(fs.readFileSync(path.join(PUB, 'fixtures', 'discovery-d1.json'), 'utf8'));
const C = JSON.parse(fs.readFileSync(path.join(PUB, 'fixtures', 'discovery-d1-cell.json'), 'utf8'));
const page = fs.readFileSync(path.join(PUB, 'discovery.html'), 'utf8');
const mod = fs.readFileSync(path.join(PUB, 'js', 'discovery.js'), 'utf8');
const rail = fs.readFileSync(path.join(PUB, 'js', 'rail.js'), 'utf8');
const clone = (o) => JSON.parse(JSON.stringify(o));
const R0 = F.rows[0];
const mk = (o) => Object.assign(clone(R0), o);

console.log('ui-discovery (T255 part 2: rank, CONFIRMED filter, null → —, CI bars, per-year chart, badges, sample banner, GET only)');

// ── fixtures are honest: example row only, all-null years ──
{
  ok(F.ok === true && F.stale === true && F.sample === true && /NOT a measurement/.test(F.staleWhy) && F.runDate === null, 'fixture: stale + sample, staleWhy says NOT a measurement, runDate null');
  ok(F.rows.length === 1 && R0.feature === 'nr7' && R0.liftDiscovery === 1.42 && R0.liftConfirm === 1.31 && R0.status === 'CONFIRMED', 'fixture row = the docs/261 example (nr7 1.42 / 1.31 CONFIRMED), nothing more');
  ok(C.years.length === 15 && C.years.every((y) => y.lift === null && y.n === null && y.ci === null), 'cell fixture: 15 years, every number null (none invented)');
}

// ── formatting ──
{
  ok(D.lift(null) === '—' && D.lift(1.42) === '1.42×' && D.lift(0) === '0.00×', 'lift: null → "—", 1.42×, a real 0 stays 0.00×');
  ok(D.ci(null) === '—' && D.ci([1.12, 1.5]) === '[1.12–1.50]' && D.ci([null, 1]) === '—', 'ci: [lo–hi] or "—"');
  ok(D.pct(0.061) === '6.1 %' && D.pct(null) === '—', 'base rate 0.061 → 6.1 %, null → "—"');
}

// ── ranking + filter ──
const body = clone(F);
body.rows = [
  mk({ feature: 'gap', status: 'NOT_SIGNIFICANT', liftConfirm: null, liftConfirmCi: null, use: null, liftDiscovery: 1.05 }),
  mk({ feature: 'vol', status: 'DISCOVERY_ONLY', liftConfirm: null, liftConfirmCi: null, use: null, liftDiscovery: 1.9 }),
  mk({ feature: 'oi', status: 'FAILED_CONFIRM', liftConfirm: 1.02, liftConfirmCi: [0.9, 1.14], use: 'DROP' }),
  mk({ feature: 'nr4', status: 'CONFIRMED', liftConfirm: 1.6, liftConfirmCi: [1.2, 2.0], use: 'FILTER' }),
  clone(R0)
];
{
  const order = D.ranked(body, false).map((x) => x.r.feature);
  ok(order.join(',') === 'nr4,nr7,oi,vol,gap', 'rank: CONFIRMED (confirm lift high first) → FAILED_CONFIRM → DISCOVERY_ONLY → NOT_SIGNIFICANT: ' + order.join(','));
  ok(D.ranked(body, true).map((x) => x.r.feature).join(',') === 'nr4,nr7', 'CONFIRMED only → nr4, nr7');
  ok(D.ranked(body, false)[0].i === 3, 'ranked rows keep their index in the answer (click → right cell)');
  const none = clone(body); none.rows = none.rows.filter((r) => r.status !== 'CONFIRMED');
  ok(/No CONFIRMED cell yet/.test(D.tableHtml(none, true)), 'CONFIRMED only with none → says so (score stays "—")');
  ok(/No D1 cell in the answer/.test(D.tableHtml({ ok: true, rows: [] }, false)), 'empty answer → note, no invented rows');
}

// ── table: null confirm → "—", status + use as sent, bars ──
{
  const h = D.tableHtml(body, false);
  ok((h.match(/<tr data-i=/g) || []).length === 5 && (h.match(/<svg class="lb"/g) || []).length === 5, 'one row + one lift bar per cell');
  const vol = h.split('<tr data-i="1">')[1].split('</tr>')[0];
  ok(/<td class="num">— <span class="muted">—<\/span><\/td>/.test(vol), 'DISCOVERY_ONLY: confirm lift + CI → "—"');
  ok(/<td>—<\/td><td><svg/.test(vol), 'use null → "—"');
  ok(/class="st st-warn"[^>]*>DISCOVERY_ONLY</.test(vol) && /class="st st-ok"[^>]*>CONFIRMED</.test(h) && /class="st st-bad"[^>]*>FAILED_CONFIRM</.test(h) && /class="st st-dim"[^>]*>NOT_SIGNIFICANT</.test(h), 'status chips as sent, one colour each');
  ok(/1\.42× <span class="muted">\[1\.33–1\.51\]<\/span> <span class="muted"[^>]*>BH<\/span>/.test(h), 'discovery lift + CI + BH mark');
  ok(/6\.1 %/.test(h) && /18,234/.test(h), 'base rate + n as sent');
  ok(/aria-label="lift discovery 1\.90×, confirm —"/.test(vol) && /<text x="2" y="21" class="na">—<\/text>/.test(vol), 'bar: confirm missing → "—" text, no bar');
  const nr7 = D.barSvg(R0, 2);
  ok(/class="one" x1="75\.0"/.test(nr7) && /class="bd" x="0" y="4" width="106\.5"/.test(nr7) && /class="bc" x="0" y="14" width="98\.3"/.test(nr7), 'bar geometry: 1× line at 75 of 150, discovery 1.42 → 106.5, confirm 1.31 → 98.3');
  ok((nr7.match(/class="wh"/g) || []).length === 6, 'two CI whiskers (3 lines each)');
  ok(/Lift \(0–2×, line = 1\)/.test(h), 'scale named in the header (0–2×)');
  const big = clone(body); big.rows[3].liftConfirmCi = [1.2, 3.1];
  ok(/Lift \(0–3\.5×, line = 1\)/.test(D.tableHtml(big, false)), 'scale grows to the largest CI end (3.1 → 3.5×)');
}

// ── cards ──
{
  const c = D.cardsHtml(body, true);
  ok((c.match(/<article class="dc"/g) || []).length === 2 && /confirm <b class="num">1\.60×<\/b>/.test(c), 'phone cards follow the filter (2 CONFIRMED)');
}

// ── per-year chart ──
{
  const y = D.yearChart(C);
  ok((y.match(/class="na"[^>]*>—</g) || []).length === 15 && !/<circle/.test(y), 'all-null years → 15 "—", no dot');
  ok(/class="one"/.test(y) && />1×</.test(y), 'line at lift = 1 with its label');
  const real = { years: [{ year: 2012, n: 900, hits: 70, lift: 1.4, ci: [1.1, 1.7] }, { year: 2013, n: 800, hits: 40, lift: 0.8, ci: [0.6, 1.0] }, { year: 2014, n: null, hits: null, lift: null, ci: null }] };
  const yr = D.yearChart(real);
  ok((yr.match(/<circle/g) || []).length === 2 && /class="pt up"/.test(yr) && /class="pt"/.test(yr) && (yr.match(/class="na"/g) || []).length === 1, 'lift > 1 → green dot, ≤ 1 → grey, null → "—"');
  ok(/2012: lift 1\.40× \[1\.10–1\.70\], n 900, hits 70/.test(yr), 'dot tooltip: year, lift, CI, n, hits');
  ok(/n — · hits —/.test(D.yearTable(real)), 'year chips: null n / hits → "—"');
  ok(/No per-year rows/.test(D.yearChart({})), 'no years → note');
}

// ── badges, fixture rule, cell URL, escaping ──
{
  const b = D.badges(F, 'fixture', null);
  ok(/data-badge="info_only"/.test(b) && /data-badge="fixture"[^>]*>FIXTURE</.test(b) && /data-badge="stale"[^>]*>STALE</.test(b), 'INFO_ONLY + FIXTURE + STALE badges');
  const live = clone(F); live.stale = false;
  ok(!/fixture|stale/.test(D.badges(live, 'api', null)), 'live, not stale → INFO_ONLY only');
  ok(D.useFixture(404) && D.useFixture(503) && !D.useFixture(500) && !D.useFixture(200), 'fixture only on 404 / 503');
  ok(D.cellUrl(mk({ feature: 'a&b', bucket: 'q 1', label: 'BIG' }), false) === '/api/discovery/d1/cell?feature=a%26b&bucket=q%201&label=BIG', 'cell URL encodes feature / bucket / label');
  ok(D.cellUrl(R0, true) === '/fixtures/discovery-d1-cell.json', 'on the fixture the cell reads the cell fixture');
  ok(/STRATEGY-S3-D1 v1 · run — · discovery 2012-2019 · confirm 2020-2026/.test(D.metaText(F)), 'meta line: protocol, run "—" (null), windows');
  const x = clone(body); x.rows[0].feature = '<img src=x onerror=alert(1)>';
  ok(!/<img src=x/.test(D.tableHtml(x, false) + D.cardsHtml(x, false)) && /&lt;img/.test(D.tableHtml(x, false)), 'feature text HTML-escaped');
}

// ── source half ──
{
  ok(/<html[^>]*data-ui="v2"/.test(page) && /\/js\/rail\.js/.test(page) && /\/js\/fit\.js/.test(page) && /\/js\/links\.js/.test(page), 'v2 page with links.js, rail and fit.js');
  ok(/\/js\/ui-kit\.js\?v=20261013f"/.test(page) && /\/js\/discovery\.js\?v=\d{8}[a-z]?"/.test(page), 'shared ui-kit version + discovery.js with a cache version');
  ok(/getJson\(D\.API\)/.test(page) && /D\.useFixture\(r\.status\)/.test(page) && /getJson\(D\.FIXTURE\)/.test(page), 'API first; fixture only through useFixture (404 / 503)');
  ok(/id="sampleBanner"[^>]*hidden>SAMPLE SHAPE — not a measurement/.test(page) && /\$\('sampleBanner'\)\.hidden = !\(src === 'fixture' \|\| \(body && body\.sample === true\)\)/.test(page), 'SAMPLE SHAPE banner on the fixture (or sample:true)');
  ok(/id="onlyConf"/.test(page) && /CONFIRMED only/.test(page), 'CONFIRMED only filter');
  ok(!/method\s*:\s*['"](POST|PUT|DELETE|PATCH)/i.test(page + mod), 'GET only — no POST / PUT / DELETE');
  ok(/\{ h: '\/discovery\.html',[^}]*k: 'research'/.test(rail), 'rail entry in the research group');
  ok(!/overflow(-y)?\s*:\s*(auto|scroll)/.test(page), 'no inner scroll region (owner rule 2026-10-12)');
  ok(!/telegram/i.test(page + mod) && !/\|\|\s*0\)|\?\?\s*0\b/.test(page + mod), 'no Telegram; no (x || 0) / ?? 0');
  ok(!/\b(BUY|SELL)\b/.test(page + mod), 'no BUY / SELL word on the page');
}

console.log(`\nui-discovery: ${pass} passed`);
