/**
 * ui-alert-scorecard — T54: /alerts.html Scorecard tab (docs/233 §T54) over GET /api/alerts-engine/scorecard (S1 T37).
 * Run: node test/ui-alert-scorecard.test.js
 *
 * @test:regression @test:unit
 *
 *   · n < 30 (backend method.minN) → "—" + "n<30" for every rate and PF, never a % from a small sample;
 *   · the vs-random columns (paired PF, B0, p95) are the backend's own fields;
 *   · nothing is "good" (green, data-gate="pass") unless the backend gate verdict.beatsRandom is true AND PF > 1;
 *     beating random while PF < 1 is said in words and stays neutral; the rest reads "not proven";
 *   · every backend string is escaped; null → "—" (never 0);
 *   · 404 → "Scorecard unavailable" (never an empty table); fetch is mocked, nothing talks to the live server.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const page = fs.readFileSync(path.join(__dirname, '..', 'public', 'alerts.html'), 'utf8').replace(/\r\n/g, '\n');   // CRLF checkout-safe (core.autocrlf=true)
const ESC = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

console.log('ui-alert-scorecard (T54: n<30 rule, vs random, backend gate only, escaping, 404)');

// ── source ──────────────────────────────────────────────────────────────────
ok(/data-tab="scorecard"[^>]*>Scorecard<\/button>/.test(page) && /id="pane-scorecard"/.test(page), 'a Scorecard tab and pane exist');
ok(/if \(TAB === 'scorecard'\) loadScorecard\(false\);/.test(page) && !/loadFeed\(\)\.then\([^\n]*loadScorecard/.test(page), 'the scorecard is read when its tab opens, not on page load');
ok(/<th[^>]*>Random B0<\/th><th[^>]*>Random p95<\/th><th[^>]*>Latency p50\/p90\/&gt;30s<\/th><th[^>]*>Gate \(backend\)<\/th>/.test(page) && /<th[^>]*>PF paired \(n\)<\/th>/.test(page), 'vs-random columns: PF paired (n), Random B0, Random p95, Latency p50/p90/>30s (T147B), Gate (backend)');
ok(/UIKit\.table\(\$\('sc'\)\.closest\('table'\), \{ key: 'alerts-scorecard', sort: 'dom'/.test(page), 'sortable through UIKit.table (sort: dom)');
ok(/agCatch\('alerts\.scorecard'/.test(page), 'a failed read is not silent (agCatch)');

// ── functions in a sandbox ──────────────────────────────────────────────────
const A = page.indexOf("var SC_URL = '/api/alerts-engine/scorecard'"), B = page.indexOf("document.addEventListener('DOMContentLoaded', function () {\n    if (window.UIKit && UIKit.table) UIKit.table($('sc')");
ok(A > 0 && B > A, 'scorecard block found');
const els = {};
const $ = (id) => (els[id] = els[id] || { innerHTML: '', textContent: '' });
const SB = { BarsChip: require('../public/js/bars-chip.js'),  esc: ESC, $, Promise, Date, isNaN, Number, String, window: {}, fetch: null };
vm.createContext(SB);
vm.runInContext(page.slice(A, B) + '; this.__ = { scRows, scHead, scGate, scRate, scPf, scLat, loadScorecard, SC, scUrl, scBars, scUnmeasured };', SB);
const T = SB.__;

const fixture = {
  ok: true, builtAt: '2026-10-11T18:06:55.996Z',
  days: [{ day: '2026-10-09', alerts: 1495, tradingDay: true }, { day: '2026-10-10', alerts: 12, tradingDay: false }],
  method: { capitalPerAlertRs: 25000, costs: 'charges.js round trip + half spread <b>x</b>', exits: { slPct: 30, targetPct: 60 }, random: 'same minute, seeded coin, 2000 draws; beats random = PF > p95', minN: 30, notEnough: 'n < 30 → "Not enough data"', caveats: ['ONE session'] },
  headline: { measuredPremium: 933, pct2x: 0.1, pctSL: 17.4, pf: 0.23, trades: 740, random: { b0: 0.21, p95: 0.25 }, rulesJudged: 4, rulesBeatRandom: 1 },
  byRule: [
    { key: 'milestone', priority: 'P1', alerts: 715, entryAlerts: 715, measuredPremium: 706, unmeasured: 9, pct2x: 0, pctSL: 15.2, trades: 545, pf: 0.32, paired: 309, random: { pairedPF: 0.43, b0: 0.31, p95: 0.4, pct: 99.3, beats: true }, verdict: { basis: 'premium PF after costs vs random side', n: 309, beatsRandom: true, pf: 0.43, b0: 0.31, p95: 0.4, pct: 99.3 } },
    { key: 'winner', priority: 'P2', alerts: 90, measuredPremium: 80, pct2x: 12.5, pctSL: 5, trades: 70, pf: 1.6, paired: 60, random: { pairedPF: 1.7, b0: 0.9, p95: 1.2, pct: 99.9, beats: true }, verdict: { basis: 'premium PF after costs vs random side', n: 60, beatsRandom: true, pf: 1.7, b0: 0.9, p95: 1.2, pct: 99.9 } },
    { key: 'heavyWriting', priority: 'P2', alerts: 294, measuredPremium: 0, pct2x: null, pctSL: null, trades: 0, pf: null, paired: 0, random: null, verdict: { basis: 'underlying signed move PF (gross, no instrument) vs random sign', n: 259, beatsRandom: false, pf: 1.08, b0: 1, p95: 1.39, pct: 65.2 } },
    { key: 'emaCross', priority: 'P2', alerts: 35, measuredPremium: 29, pct2x: 3.4, pctSL: 6.7, trades: 25, pf: 1.13, paired: 25, random: { pairedPF: 1.13, b0: 0.39, p95: 0.91, beats: true }, verdict: { basis: 'Not enough data', n: 25, beatsRandom: null, note: 'n < 30' } },
    { key: '<img src=x onerror=alert(1)>', priority: 'P4"><b>', alerts: 3, measuredPremium: 3, pct2x: 33.3, pctSL: 0, trades: 3, pf: 9, paired: 3, random: { pairedPF: 9, b0: 1, p95: 'inf' }, verdict: { basis: '<script>x</script>', n: 3, beatsRandom: null } },
    { key: 'news', priority: 'P4', alerts: 0, measuredPremium: 0, verdict: { basis: 'Not enough data', n: 0, beatsRandom: null } },
  ],
  infoOnlyCandidates: [{ rule: 'heavyWriting' }],
};
const html = T.scRows(fixture);
const row = (k) => { const i = html.indexOf('data-rule="' + ESC(k) + '"'); return html.slice(i, html.indexOf('</tr>', i)); };

// n < 30 rule
const ema = row('emaCross');
ok(!/3\.4%/.test(ema) && !/6\.7%/.test(ema) && !/1\.13/.test(ema) && (ema.match(/n&lt;30/g) || []).length >= 6, 'n < 30: 2X %, SL %, PF, paired PF, B0, p95 all "—" + "n<30" (no % from 29 / 25 cases)');
ok(/data-gate="few"/.test(ema) && /not proven \(n 25\)/.test(ema) && !/sc-pass/.test(ema), 'n < 30 gate: "— n<30 not proven", never green even though the random draws favour it');
ok(/>— <small class="few">n&lt;30<\/small>/.test(T.scRate(50, 29, 30)) && /^15\.2%$/.test(T.scRate(15.2, 30, 30)), 'scRate: n 29 → "— n<30", n 30 → "15.2%"');
ok(/<span class="dim">—<\/span>/.test(T.scRate(null, 100, 30)) && !/0\.0/.test(T.scRate(null, 100, 30)) && /<span class="dim">—<\/span>/.test(T.scPf(null, 100, 30)), 'null with enough n → "—", never 0');
const hw = row('heavyWriting');
ok((hw.match(/n&lt;30/g) || []).length >= 6 && /data-gate="no"/.test(hw) && /underlying move, gross/.test(hw) && /INFO_ONLY candidate/.test(hw), 'premium n 0 → every rate "— n<30"; gate states the underlying (gross) basis + INFO_ONLY candidate');

// vs random
const ms = row('milestone');
ok(/>15\.2%</.test(ms) && />0\.32 <small class="dim">\(545\)/.test(ms) && />0\.43 <small class="dim">\(309\)/.test(ms) && />0\.31</.test(ms) && />0\.40</.test(ms), 'vs random: PF after costs 0.32 (545), paired PF 0.43 (309), B0 0.31, p95 0.40 — backend fields as sent');

// gate: green only with the backend's pass AND PF > 1
ok(/data-gate="lose"/.test(ms) && /still loses after costs · not proven/.test(ms) && !/sc-pass|class="ok/.test(ms), 'beatsRandom true but PF 0.43 < 1 → neutral words "still loses after costs · not proven", no green');
const wn = row('winner');
ok(/class="ok sc-pass" data-gate="pass"/.test(wn) && /passes the backend gate: PF 1\.70 &gt; random p95 1\.20/.test(wn), 'beatsRandom true and PF 1.70 > 1 → the only "passes the backend gate" (green)');
ok((html.match(/data-gate="pass"/g) || []).length === 1 && !/good/i.test(html), 'exactly one row is marked passing; the word "good" appears nowhere');
ok(/data-gate="no"/.test(T.scGate({ key: 'z', verdict: { beatsRandom: false, pf: 2.5, b0: 1, p95: 3, pct: 80, basis: 'premium' } }, {}, 30)) && !/sc-pass/.test(T.scGate({ key: 'z', verdict: { beatsRandom: false, pf: 2.5 } }, {}, 30)), 'PF 2.5 that does not beat random → "not proven", not green');

// escaping
ok(!/<img src=x/.test(html) && /&lt;img src=x onerror=alert\(1\)&gt;/.test(html) && !/<script>x/.test(html) && /&lt;script&gt;x&lt;\/script&gt;/.test(html), 'rule key and verdict basis are escaped');
ok(!/P4"><b>/.test(html) && /P4&quot;&gt;&lt;b&gt;/.test(html), 'priority is escaped in class and text');
const head = T.scHead(fixture);
ok(/half spread &lt;b&gt;x&lt;\/b&gt;/.test(head) && /₹25000 per alert/.test(head) && /SL 30% · target 60%/.test(head) && /seeded coin, 2000 draws/.test(head) && /2026-10-09 \(1495 alerts\), 2026-10-10 \(no session\)/.test(head), 'head: cost model (escaped), capital, exits, random method and window from the backend');
ok(/No alerts in the window \(not listed\):<\/b> news/.test(head) && !/data-rule="news"/.test(html), 'rules with 0 alerts are named in the note, not shown as zero rows');

// T147: bars choice, official coverage per day, not-measured reasons (real trimmed body, 2026-10-13)
const FX = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'ui-scorecard-official-2026-10-13.json'), 'utf8'));
ok(/data-scbars="sampled" aria-pressed="true"/.test(page) && /data-scbars="official" aria-pressed="false"/.test(page) && /id="scBarsBar"/.test(page), 'T147: Bars switch Sampled (default, pressed) / Official 1-min on the Scorecard pane');
ok(T.scUrl() === '/api/alerts-engine/scorecard', 'T147: default read is the plain route (backend default = sampled)');
T.SC.bars = 'official'; const offUrl = T.scUrl(); T.SC.bars = 'sampled';
ok(offUrl === '/api/alerts-engine/scorecard?bars=official', 'T147: Official → GET ?bars=official');
const sb = T.scBars(FX, 'official');
ok(/index 537 of 1175 \(45\.7%\)/.test(sb) && /stock 1905 of 5988 \(31\.8%\)/.test(sb) && /not filled from sampled bars/.test(sb) && /underlying: official/.test(sb), 'T147: official coverage index 537 of 1175 (45.7%) / stock 1905 of 5988 (31.8%) as sent, rest named as left out');
ok(/2026-10-09: index 241 of 585 \(41\.2%\), stock 839 of 2982 \(28\.1%\)/.test(sb) && /2026-10-12: index/.test(sb) && !/2026-10-10:/.test(sb), 'T147: per trading day coverage; weekend days without a file are not listed as coverage');
const noFile = T.scBars({ bars: 'official', officialCoverage: {}, days: [{ day: '2026-10-13', tradingDay: true, officialCoverage: { file: false, why: 'run <b>fetch</b>' } }] }, 'official');
ok(/2026-10-13: <span class="err">no official file<\/span> — run &lt;b&gt;fetch&lt;\/b&gt;/.test(noFile) && /index — · stock —/.test(noFile), 'T147: a trading day with no official file → red "no official file" + the escaped why; missing totals → "—", never 0');
ok(/data-scbars-mismatch="1"/.test(T.scBars({ bars: 'sampled' }, 'official')) && /server answered sampled/.test(T.scBars({ bars: 'sampled' }, 'official')) && /no bars label/.test(T.scBars({}, 'official')), 'T147: asked official but the payload says sampled / nothing → red mismatch line');
ok(T.scBars({ bars: 'sampled' }, 'sampled') === '', 'T147: sampled view adds no coverage line (BarsChip still labels it)');
const um = T.scUnmeasured(FX);
ok(/Not measured: 210 alerts · 10 reasons/.test(um) && /<li>101 × no option candle after the signal before square-off<\/li>/.test(um) && (um.match(/<li>/g) || []).length === 8 && /\+ 2 more reasons/.test(um), 'T147: not-measured n (210) + reasons as sent, top 8 then "+ 2 more"');
ok(/&lt;x&gt;/.test(T.scUnmeasured({ headline: { unmeasured: 1 }, unmeasuredReasons: [{ n: 1, why: '<x>' }] })) && T.scUnmeasured({ headline: {} }) === '' && /Not measured: — alerts/.test(T.scUnmeasured({ unmeasuredReasons: [{ n: 2, why: 'a' }] })), 'T147: reasons escaped; nothing sent → nothing drawn; unknown total → "—"');

// T147 part B: per-rule delivery latency column (S1 T134 shape: rule.latency {p50Sec,p90Sec,over30s})
ok(/<th[^>]*>Latency p50\/p90\/&gt;30s<\/th>/.test(page), 'T147B: a "Latency p50/p90/>30s" column header exists before the Gate column');
ok(/<span class="dim">—<\/span><small class="dim"> not measured by the server yet<\/small>/.test(T.scLat({ key: 'x' })), 'T147B: a rule with no latency field → "— not measured by the server yet", never a number');
ok(/<span class="dim">—<\/span>/.test(T.scLat({ key: 'x', latency: {} })) && /not measured/.test(T.scLat({ key: 'x', latency: {} })), 'T147B: latency present but all fields null → still "—", never 0 s');
const latRow = T.scLat({ key: 'emaCross', latency: { p50Sec: 1.84, p90Sec: 4629.72, over30s: 183 } });
ok(/p50 1\.84 s · p90 4629.72 s · &gt;30s 183/.test(latRow) && /data-latch="over30"/.test(latRow), 'T147B: latency as sent (p50 1.84 s / p90 4629.72 s / over-30s 183) with the over-30 s flag');
const cleanRow = T.scLat({ key: 'z', latency: { p50Sec: 2.1, p90Sec: 4.6, over30s: 0 } });
ok(/p50 2\.10 s · p90 4\.60 s · &gt;30s 0/.test(cleanRow) && !/data-latch/.test(cleanRow), 'T147B: over-30s = 0 → no flag, numbers as sent (scNum 2 decimals)');
ok(/sc-lat/.test(T.scRows(Object.assign({}, fixture, { byRule: [{ key: 'x', alerts: 5, measuredPremium: 5, trades: 5, paired: 5, pf: 1, latency: { p50Sec: 1, p90Sec: 2, over30s: 1 } }] }))), 'T147B: the latency cell is rendered inside the rule row');
ok(/<td colspan="11"/.test(T.scRows({ ok: true, byRule: [{ key: 'news', alerts: 0 }] })), 'T147B: the empty note spans all 11 columns (old colspan 10 would cut the new column off)');

// 404 + error, fetch mocked
function mock(status, body) { SB.fetch = () => Promise.resolve({ status, ok: status >= 200 && status < 300, json: () => Promise.resolve(body) }); }
(async () => {
  mock(404, { ok: false, error: 'NOT_BUILT', note: 'run: node alert-scorecard.js' });
  T.SC.at = 0; await vm.runInContext('loadScorecard(true)', SB);
  ok(/Scorecard unavailable/.test(els.scHead.innerHTML) && /404 NOT_BUILT/.test(els.scHead.innerHTML) && els.sc.innerHTML === '', '404 → "Scorecard unavailable" + the backend note, table left empty');
  mock(500, { ok: false, error: '<x>' });
  T.SC.at = 0; await vm.runInContext('loadScorecard(true)', SB);
  ok(/Scorecard unavailable/.test(els.scHead.innerHTML) && /HTTP 500 &lt;x&gt;/.test(els.scHead.innerHTML), '500 → "Scorecard unavailable" with the escaped error');
  mock(200, fixture);
  T.SC.at = 0; await vm.runInContext('loadScorecard(true)', SB);
  ok(/data-rule="milestone"/.test(els.sc.innerHTML) && /Alert scorecard/.test(els.scHead.innerHTML) && /fewer than 30/.test(els.scFoot.innerHTML), '200 → rows, head and footer drawn');
  let seen = []; SB.fetch = (u, o) => { seen.push([u, o && o.method]); return Promise.reject(new Error('down')); };
  SB.window.agCatch = () => {}; SB.agCatch = (t) => seen.push(['catch', t]);
  T.SC.at = 0; await vm.runInContext('loadScorecard(true)', SB);
  ok(/not reachable: down/.test(els.scHead.innerHTML) && seen.some((s) => s[0] === 'catch' && s[1] === 'alerts.scorecard') && seen.every((s) => s[1] !== 'POST'), 'network failure → "Scorecard unavailable — not reachable", agCatch called, only GET');
  // T147 in the loader
  let urls = []; SB.fetch = (u, o) => { urls.push([u, o && o.method]); return Promise.resolve({ status: 200, ok: true, json: () => Promise.resolve(FX) }); };
  T.SC.bars = 'official'; T.SC.at = 0; await vm.runInContext('loadScorecard(true)', SB);
  ok(urls.length === 1 && urls[0][0] === '/api/alerts-engine/scorecard?bars=official' && urls[0][1] == null, 'T147: Official reads GET ?bars=official (no method = GET)');
  ok(/Official 1-min coverage/.test(els.scHead.innerHTML) && /Not measured: 210 alerts/.test(els.scHead.innerHTML) && /data-rule="/.test(els.sc.innerHTML), 'T147: head carries coverage + not-measured list, rows drawn');
  ok(/Latency per rule \(p50 \/ p90 \/ over 30 s\): <span class="dim">the server does not measure it yet, so each row reads "—" \(never a number\)\.<\/span>/.test(els.scFoot.innerHTML) && !/from the backend, as sent/.test(els.scFoot.innerHTML), 'T147B: foot says the server does not measure latency yet (fixture has none), so every row reads "—" — never a number');
  SB.fetch = () => Promise.resolve({ status: 200, ok: true, json: () => Promise.resolve(Object.assign({}, FX, { byRule: [Object.assign({}, FX.byRule[0], { latency: { p50Sec: 1.8, p90Sec: 9.2, over30s: 0 } })] })) });
  T.SC.at = 0; await vm.runInContext('loadScorecard(true)', SB);
  ok(/Latency per rule \(p50 \/ p90 \/ over 30 s\): from the backend, as sent/.test(els.scFoot.innerHTML), 'T147B: when any rule carries latency, the foot switches to "from the backend, as sent"');
  let release; SB.fetch = () => new Promise((res) => { release = () => res({ status: 200, ok: true, json: () => Promise.resolve({ ok: true, bars: 'sampled', byRule: [], headline: {} }) }); });
  els.scHead.innerHTML = 'KEEP'; T.SC.bars = 'sampled'; T.SC.at = 0; const p = vm.runInContext('loadScorecard(true)', SB);
  T.SC.bars = 'official'; release(); await p;
  ok(els.scHead.innerHTML === 'KEEP', 'T147: a reply for the old choice (user switched while it was in flight) is dropped, not drawn under the new label');
  T.SC.bars = 'sampled';
  console.log('\n' + pass + ' passed');
})().catch((e) => { console.error(e); process.exit(1); });
