/**
 * ui-capture — T55: /alerts.html Capture tab (docs/233 §T55) over GET /api/alerts-engine/capture?day= (S1 T39 census).
 * Run: node test/ui-capture.test.js
 *
 * @test:regression @test:unit
 *
 *   · recall is shown as the backend's early / all counts and its recallEarly %, with n and the window;
 *   · n < 30 → "—" + "n<30" for every rate and median (the counts stay); null → "—" (never 0);
 *   · every missed row carries a chart deep link built by agLinks.chartUrl (symbol, strike, side, start candle);
 *   · every backend string is escaped; 404 → "capture stats unavailable"; no BUY / SELL wording anywhere;
 *   · fetch is mocked, nothing talks to the live server.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const page = fs.readFileSync(path.join(__dirname, '..', 'public', 'alerts.html'), 'utf8');
const linksSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'links.js'), 'utf8');

console.log('ui-capture (T55: recall display, n<30, deep links, escaping, 404, no trade words)');

// ── source ──────────────────────────────────────────────────────────────────
ok(/data-tab="capture"[^>]*>Capture<\/button>/.test(page) && /id="pane-capture"/.test(page), 'a Capture tab and pane exist on alerts.html (next to Scorecard)');
ok(/if \(TAB === 'capture'\) loadCapture\(false\);/.test(page) && !/loadFeed\(\)\.then\([^\n]*loadCapture/.test(page), 'the census is read when its tab opens, not on page load');
ok(/agCatch\('alerts\.capture'/.test(page), 'a failed read is not silent (agCatch)');
ok(/UIKit\.openChartLink\(a\.getAttribute\('href'\)/.test(page.slice(page.indexOf("$('capT').addEventListener"))), 'a chart click opens the shared drawer (UIKit.openChartLink)');
ok(/chartUrl: function \(sym, opts\)/.test(linksSrc), 'links.js owns the chart URL (agLinks.chartUrl)');

// ── sandbox ─────────────────────────────────────────────────────────────────
const A = page.indexOf("var CAP_URL = '/api/alerts-engine/capture'"), B = page.indexOf("$('capDay').addEventListener('change'");
ok(A > 0 && B > A, 'capture block found');
const block = page.slice(A, B);
const els = {};
const $ = (id) => (els[id] = els[id] || { innerHTML: '', textContent: '', value: id === 'capList' ? 'MISSED' : '' });
const win = {};
const stubEl = () => ({ style: {}, setAttribute() {}, appendChild() {}, textContent: '' });
const document = { createElement: stubEl, head: stubEl(), body: stubEl(), querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, readyState: 'complete' };
const SB = { $, Promise, Date, isNaN, Number, String, Math, JSON, encodeURIComponent, URLSearchParams, location: { search: '', pathname: '/alerts.html' }, document, window: win, fetch: null };
SB.window.window = win;
vm.createContext(SB);
vm.runInContext('(function(window){' + linksSrc + '})(window);', SB);
SB.agLinks = win.agLinks; SB.esc = win.agLinks.esc;
vm.runInContext(block + '; this.__ = { capTiles, capHeadHtml, capRows, capPct, capMed, capWhy, capChartUrl, loadCapture, CAP };', SB);
const T = SB.__;

const mv = (o) => Object.assign({
  src: 'STOCK', sym: 'ITC', strike: 265, side: 'CE', expiry: '2026-10-27',
  start: { t: 1791519366738, price: 2.15, hm: '09:46' }, peak: { t: 1791534602176, price: 6.25, hm: '14:00' },
  multiple: 2.91, t2: 1791529383332, t2hm: '12:33',
  capture: { status: 'MISSED', early: null, late: null },
  firstSign: { hm: '09:18', signal: 'EMA 9/21 card UP BLOCKED score 60', minBefore: 28.11 },
}, o);
const fixture = {
  day: '2026-10-09', generatedAt: '2026-10-11T18:11:00.008Z', brokerCalls: 0,
  definition: { WINDOW_FROM_MIN: 561, WINDOW_TO_MIN: 929 },
  coverage: { missing: [] },
  signSourcesMissing: ['move-watch (rows computed live, not stored)'],
  summary: {
    x2: {
      all: { n: 102, clusters: { n: 52, EARLY: 30, LATE: 12, MISSED: 10 }, EARLY: 31, LATE: 29, MISSED: 42, recallEarly: 0.3039, medianLeadMin: 3.63, medianLateXAtAlert: 1.52 },
      INDEX: { n: 30, EARLY: 30, LATE: 0, MISSED: 0, recallEarly: 1, medianLeadMin: 3.63 },
      STOCK: { n: 29, EARLY: 1, LATE: 10, MISSED: 18, recallEarly: 0.0345, medianLeadMin: 16.72 },
    },
    x5: { all: { n: 0, EARLY: null, recallEarly: null, medianLeadMin: null } },
    random2x: { mean: 0.084, p95: 0.1275, INDEX: { mean: 0.0831, p95: 0.1667 }, STOCK: { mean: 0.084, p95: 0.125 } },
  },
  moves: [
    mv({ id: 'a' }),
    mv({ id: 'b', sym: '<img src=x onerror=alert(1)>', strike: 7200, side: 'PE"><b>', start: { t: 1791517866397, price: 32, hm: '09:21' }, firstSign: null, why: '<script>x</script>' }),
    mv({ id: 'c', src: 'INDEX', sym: 'NIFTY', strike: 22600, expiry: '2026-10-13', start: { t: 1791518100000, price: 39, hm: '09:25' } }),
    mv({ id: 'd', capture: { status: 'LATE', late: { rule: 'volBurst', hm: '15:15', xAtAlert: 1.8, leadTo2xMin: 0.7 } } }),
    mv({ id: 'e', capture: { status: 'EARLY', early: { rule: 'squeezeBreakout' } } }),
  ],
};

// recall math display
const tiles = T.capTiles(fixture);
const tile = (label) => { const i = tiles.indexOf('<span>' + label); return tiles.slice(i, tiles.indexOf('</div>', i)); };
ok(/2X all · 31 \/ 102 early/.test(tile('2X all')) && /<b>30\.4%<\/b>/.test(tile('2X all')), '2X all: early / all "31 / 102" and the backend recallEarly 30.4%');
ok(/random alerts 8\.4% \(p95 12\.8%\)/.test(tile('2X all')), 'random baseline from random2x (8.4%, p95 12.8%) beside the recall');
ok(/30 \/ 30/.test(tile('2X INDEX')) && /<b>100\.0%<\/b>/.test(tile('2X INDEX')), 'n = 30 is enough: INDEX 30 / 30 → 100.0%');
const head = T.capHeadHtml(fixture);
ok(/window 2026-10-09 09:21–15:29 IST/.test(head) && /n 102 2X moves/.test(head) && /52 independent groups/.test(head), 'head: window (day + 09:21–15:29 from the definition), n and the independent-group count');
ok(/early 31 · late 29 · missed 42/.test(head) && /0 broker calls/.test(head), 'head: early / late / missed counts as sent');

// n < 30
const st = tile('2X STOCK');
ok(/1 \/ 29/.test(st) && /n&lt;30/.test(st) && !/3\.4%/.test(st), 'n 29: STOCK keeps the count 1 / 29 but the rate is "— n<30", never 3.4%');
const x5 = tile('5X all');
ok(/0 \/ 0/.test(x5) && /n&lt;30/.test(x5) && /Unknown, not 0/.test(x5) && !/0\.0%/.test(x5), '5X with no move: "— n<30", said to be Unknown, not 0');
ok(/>— <small class="few">n&lt;30<\/small>/.test(T.capMed(16.72, 1)) && /^3\.6 min$/.test(T.capMed(3.63, 31)), 'lead median: n 1 → "— n<30", n 31 → "3.6 min"');
ok(/spread — \(not sent by the backend\)/.test(tiles), 'lead spread the backend does not send is "—", not invented');
ok(/<span class="dim">—<\/span>/.test(T.capPct(null, 100)) && /<span class="dim">—<\/span>/.test(T.capMed(null, 100)), 'null with enough n → "—", never 0');

// missed rows + deep links
const rows = T.capRows(fixture, 'MISSED');
const n = (rows.match(/<tr class="cap-row"/g) || []).length;
const links = rows.match(/<a class="cap-chart" href="[^"]+"/g) || [];
ok(n === 3 && links.length === 3, 'only MISSED moves listed (3 of 5) and every row has one chart link');
ok(rows.indexOf('09:21') < rows.indexOf('09:25') && rows.indexOf('09:25') < rows.indexOf('09:46'), 'rows sorted by start time');
ok(links.some((l) => /\/chart-any\.html\?symbol=ITC&amp;tf=1&amp;at=1791519366&amp;type=CE&amp;strike=265&amp;expiry=2026-10-27"/.test(l)), 'ITC 265 CE → /chart-any.html?symbol=ITC&tf=1&at=<start s>&type=CE&strike=265&expiry=… (via agLinks.chartUrl)');
ok(links.some((l) => /symbol=NIFTY&amp;tf=1&amp;at=1791518100&amp;type=CE&amp;strike=22600/.test(l)), 'NIFTY row links to its own contract and start candle');
const spec = win.agLinks.chartUrl('itc', { tf: 1, at: 1791519366738, type: 'ce', strike: 265 });
ok(spec === '/chart-any.html?symbol=ITC&tf=1&at=1791519366&type=CE&strike=265', 'chartUrl: ms → s, symbol/side upper-cased');
ok(/no matching alert before the start · first stored sign: EMA 9\/21 card UP BLOCKED score 60 09:18 \(28\.1 min before, not an alert\)/.test(rows), 'why missed: the backend first sign, with minutes before');
ok(/nothing stored before the start/.test(rows), 'no first sign → "nothing stored before the start"');
const late = T.capRows(fixture, 'LATE');
ok((late.match(/<tr class="cap-row"/g) || []).length === 1 && /alert volBurst 15:15 at 1\.80X, 0\.7 min before 2X/.test(late), 'Late view: the late alert, the multiple at the alert and minutes before 2X');

// escaping
ok(!/<img src=x/.test(rows) && /&lt;img src=x onerror=alert\(1\)&gt;/.test(rows), 'symbol escaped (text)');
ok(!/PE"><b>/.test(rows) && /PE&quot;&gt;&lt;b&gt;/.test(rows), 'side escaped');
ok(!/<script>x/.test(rows) && /&lt;script&gt;x&lt;\/script&gt;/.test(rows), 'backend "why" escaped');
ok(!/href="[^"]*<img/.test(rows) && /symbol=%3CIMG/.test(rows), 'the symbol is URL-encoded inside the chart link');

// no trade words
const tradeWords = /\b(buy|sell|buying|selling)\b/i;
const paneHtml = page.slice(page.indexOf('<section class="pane" id="pane-capture">'), page.indexOf('</section>', page.indexOf('id="pane-capture"')));
ok(!tradeWords.test(block) && !tradeWords.test(paneHtml) && !tradeWords.test(tiles + head + rows + late), 'no BUY / SELL wording in the capture code, markup or rendered output');

// 404 + error, fetch mocked
function mock(status, body) { SB.fetch = (u) => { mock.last = u; return Promise.resolve({ status, ok: status >= 200 && status < 300, json: () => Promise.resolve(body) }); }; }
(async () => {
  mock(404, { error: 'Cannot GET' });
  T.CAP.at = 0; await vm.runInContext('loadCapture(true)', SB);
  ok(/capture stats unavailable/.test(els.capHead.innerHTML) && /404 Cannot GET/.test(els.capHead.innerHTML) && els.capT.innerHTML === '' && els.capK.innerHTML === '', '404 → "capture stats unavailable", no tiles, no rows');
  ok(mock.last === '/api/alerts-engine/capture', 'no day picked → GET /api/alerts-engine/capture (latest)');
  mock(500, { ok: false, error: '<x>' });
  els.capDay.value = '2026-10-09';
  T.CAP.at = 0; await vm.runInContext('loadCapture(true)', SB);
  ok(/capture stats unavailable/.test(els.capHead.innerHTML) && /HTTP 500 &lt;x&gt;/.test(els.capHead.innerHTML) && mock.last === '/api/alerts-engine/capture?day=2026-10-09', '500 → unavailable with the escaped error; the picked day is sent as ?day=');
  mock(200, fixture);
  T.CAP.at = 0; await vm.runInContext('loadCapture(true)', SB);
  ok(/2X \/ 5X capture/.test(els.capHead.innerHTML) && /cap-row/.test(els.capT.innerHTML) && /30\.4%/.test(els.capK.innerHTML) && /fewer than 30/.test(els.capFoot.innerHTML), '200 → head, tiles, rows and footer drawn');
  const seen = []; SB.fetch = () => Promise.reject(new Error('down'));
  win.agCatch = () => {}; SB.agCatch = (t) => seen.push(t);
  T.CAP.at = 0; await vm.runInContext('loadCapture(true)', SB);
  ok(/capture stats unavailable/.test(els.capHead.innerHTML) && /not reachable: down/.test(els.capHead.innerHTML) && seen.includes('alerts.capture'), 'network failure → unavailable, agCatch called');

  // ── T116: the REAL census (GET /api/alerts-engine/capture, 2026-10-12 after S1's 16:18 restart, trimmed) ──
  const LIVE = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'ui-live-2026-10-12', 'alerts-capture.json'), 'utf8'));
  const lt = T.capTiles(LIVE), ltile = (label) => { const i = lt.indexOf('<span>' + label); return lt.slice(i, lt.indexOf('</div>', i)); };
  ok(LIVE.summary.x2.INDEX.n === 60 && LIVE.summary.x2.INDEX.clusters.n === 4, 'live shape: INDEX 60 2X moves but only 4 independent groups (clusters per segment)');
  ok(/34 \/ 60 early · 4 groups/.test(ltile('2X INDEX')) && /n&lt;30/.test(ltile('2X INDEX')) && !/56\.7%/.test(ltile('2X INDEX')), 'live: INDEX keeps 34 / 60 but the rate is "— n<30" (4 groups), never 56.7%');
  ok(/41 \/ 149 early · 31 groups/.test(ltile('2X all')) && /<b>27\.5%<\/b>/.test(ltile('2X all')) && /random alerts 15\.0% \(p95 18\.8%\)/.test(ltile('2X all')), 'live: 2X all has 31 groups (≥ 30) → 27.5% vs random 15.0% (p95 18.8%)');
  ok(/n 41, 5 groups/.test(lt) && /cap-lead[^]*n&lt;30/.test(lt) && !/14\.3 min/.test(lt), 'live: lead median rests on 5 independent early groups → "— n<30"; the p25/p75 spread (14.3–14.3) is not shown either');
  const lh = T.capHeadHtml(LIVE);
  ok(/31 independent groups \(early 5, late 14, missed 12\)/.test(lh) && /late alerts came at median [^]*n&lt;30/.test(lh) && !/1\.33X/.test(lh), 'live head: groups as sent; the late-alert median (14 late groups) is "— n<30"');
  ok((T.capRows(LIVE, 'MISSED').match(/<tr class="cap-row"/g) || []).length === 2 && /alert volBurst 14:51 at 1\.33X, 11\.5 min before 2X/.test(T.capRows(LIVE, 'LATE')), 'live moves: MISSED rows drawn; a LATE row shows the real late alert (volBurst 14:51, 1.33X, 11.5 min)');
  console.log('\n' + pass + ' passed');
})().catch((e) => { console.error(e); process.exit(1); });
