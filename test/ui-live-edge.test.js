'use strict';
/* test/ui-live-edge.test.js — T283K LIVE EDGE partition (public/js/live-edge-view.js + public/live-edge.html).
   Pure HTML builders, no browser. Run: node test/ui-live-edge.test.js
// @test:unit @test:regression */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const V = require('../public/js/live-edge-view.js');

const PUB = path.join(__dirname, '..', 'public');
const read = (f) => fs.readFileSync(path.join(PUB, f), 'utf8');
const fx = (f) => JSON.parse(read('fixtures/live-edge/' + f));
let n = 0;
function ok(name, fn) { n++; try { fn(); console.log('  ok ' + n + '  ' + name); } catch (e) { console.error('FAIL', name, '\n   ', e && e.message); process.exitCode = 1; } }
const strip = (h) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const noJunk = (h) => !/NaN|undefined|null|\[object/.test(strip(h));

const ctx = {}; ctx.window = ctx; vm.createContext(ctx); vm.runInContext(read('js/contract-name.js'), ctx, { filename: 'contract-name.js' });
const deps = { contractHtml: (o) => ctx.agContract.html(o) };
const BOARD = fx('continuous-board-2026-11-23.json');
const PAGE = read('live-edge.html');
const T0 = 1795427100000;  // 23-11 15:15 IST, the replay's last bar

ok('nine tabs in order: ONE-SIDE · OPTIONS · MOVERS · STRATEGIES · ANALYSIS · VERIFY · DAILY · EARLY 9:15 · OPTION FLOW (English)', () => {
  assert.deepStrictEqual(V.TABS.map((t) => t.label), ['ONE-SIDE', 'OPTIONS', 'MOVERS', 'STRATEGIES', 'ANALYSIS', 'VERIFY', 'DAILY', 'EARLY 9:15', 'OPTION FLOW']);
  assert.ok(/<html lang="en" data-ui="v2">/.test(PAGE) && /INFO_ONLY/.test(PAGE));
  assert.ok(/\/live-edge\.html/.test(read('js/rail.js')) && /js\/rail\.js/.test(PAGE), 'listed in the rail and loads it');
});

ok('every route of API.yaml is asked first; a fixture is used only when the API does not answer, and is badged', () => {
  ['/api/continuous/board', '/api/continuous/sectors', '/api/continuous/alerts', '/api/continuous/', '/api/edge/options?symbol=', '/api/edge/movers', '/api/edge/strategies', '/api/edge/analysis', '/api/edge/verify/stats', '/api/early915/board?day=']
    .forEach((r) => assert.ok(PAGE.indexOf(r) >= 0, r));
  assert.ok(/r\.status === 200 && okFn\(r\.body\)/.test(PAGE), 'API wins when it answers 200 with a usable body');
  assert.ok(/REPLAY · recorded day/.test(V.metaHtml('replay', T0, T0)) && /SAMPLE · API\.yaml shape, not a measurement/.test(V.metaHtml('sample', T0, T0)));
  assert.strictEqual(/REPLAY|SAMPLE/.test(V.metaHtml('api', T0, T0)), false, 'live data carries no badge');
  ['options.json', 'movers.json', 'strategies.json', 'analysis.json', 'verify.json'].forEach((f) => assert.ok(/SAMPLE/.test(fx(f)._sample), f + ' is marked SAMPLE inside'));
});

ok('ONE-SIDE renders the recorded 23-11 board: 218 rows, active filter = RUNNING / STARTING / TIRING, RUNNING first', () => {
  assert.strictEqual(BOARD.rows.length, 218);
  const all = V.continuousTable(BOARD.rows, { state: 'ALL' }, deps);
  assert.strictEqual((all.match(/<tr class="le-row/g) || []).length, 218);
  assert.ok(noJunk(all), 'no NaN / undefined / null text');
  const c = V.stateCounts(BOARD.rows);
  const act = V.filterContinuous(BOARD.rows, {});
  assert.strictEqual(act.length, (c.RUNNING || 0) + (c.STARTING || 0) + (c.TIRING || 0));
  const sorted = V.sortContinuous(act);
  assert.strictEqual(sorted[0].state, 'RUNNING');
  assert.ok(sorted.findIndex((r) => r.state === 'TIRING') > sorted.findIndex((r) => r.state === 'STARTING'));
});

ok('ONE-SIDE columns in order: Stock | Score 1–10 | ± | CALL/PUT/WAIT | State | Since | Move ATR | RVOL × | Lane | NEWS | ATM contract + LTP', () => {
  const r = BOARD.rows.find((x) => x.symbol === '360ONE');
  const h = V.continuousRowHtml(r, deps, {}), t = strip(h);
  const order = [...h.matchAll(/data-l="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(order, ['Stock', 'Score 1–10', '±', 'Side', 'State', 'Since', 'Move ATR', 'RVOL', 'Lane', 'NEWS', 'ATM contract', '✓', 'as of']);
  const th = V.continuousTable([r], { state: 'ALL' }, deps, []);
  assert.ok(/<th>Stock<\/th><th class="n"[^>]*>Score 1–10<\/th><th class="n">±<\/th><th[^>]*>CALL\/PUT\/WAIT<\/th><th>State<\/th>/.test(th), 'header order');
  assert.ok(/le-chip dn">RUNNING/.test(h), 'RUNNING down = red chip');
  assert.ok(/data-l="Score 1–10">7\.5</.test(h) && /data-l="±"><span class="sg dn">−</.test(h));
  assert.ok(/0 min/.test(t) && /1\.03/.test(t) && /0\.91×/.test(t));
  assert.ok(/data-l="Side"><span class="le-chip wt">WAIT</.test(h), 'board side WAIT (INFO_ONLY) → grey WAIT');
  assert.ok(/data-l="Lane"><span class="le-chip wt"[^>]*>watch</.test(h), 'no alert → lane "watch"');
  assert.ok(/data-l="NEWS">—</.test(h) && /data-l="ATM contract">—</.test(h), 'no alert / option → "—"');
  assert.ok(/Pullback 5\.9% · KER30 0\.51 · VWAP side 100% · R²30 0\.35 · sector running 17/.test(h), 'kit detail fields on the stock hover');
  assert.ok(/data-l="✓"><span class="mu" title="verified not sent">—</.test(h), 'verified not sent → "—", not ✓');
  assert.ok(/class="le-row dn"/.test(h));
  assert.ok(/class="le-row wait"/.test(V.continuousRowHtml({ ...r, state: 'ENDED' }, deps)), 'ENDED / IDLE rows are grey');
  assert.ok(/le-chip up">CALL/.test(V.continuousRowHtml({ ...r, side: 'CALL', verified: true }, deps)) && !/>CALL</.test(V.continuousRowHtml({ ...r, side: 'CALL', verified: false }, deps)), 'CALL only when verified');
  const opt = V.continuousRowHtml({ ...r, option: { name: 'AMBUJACEM 29 DEC 2026 CE 280.00', ltp: 6.1, multipleFromLow: 2.4 } }, deps);
  assert.ok(/AMBUJACEM 29 DEC 2026 CE 280\.00/.test(strip(opt)) && /LTP 6\.10 · X 2\.40×/.test(strip(opt)) && /ag-ctr-brk/.test(opt), 'broker-format contract + LTP + ↗ Broker');
});

ok('lane, NEWS tag and "phone sent" come from /api/continuous/alerts (joined by symbol)', () => {
  const r = BOARD.rows.find((x) => x.symbol === '360ONE');
  const alerts = [
    { symbol: '360ONE', lane: 'ONE-SIDE', state: 'STARTING', dir: -1, news: 'NEWS 12m: Board approves buyback (NSE)', sent: true, closeHHMM: '09:41', option: { name: '360ONE 29 DEC 2026 PE 1200.00', ltp: 21.5 } },
    { symbol: 'OTHER', lane: 'LATE ONE-SIDE', news: 'NEWS AFTER 25m: x (y)', sent: false }
  ];
  const al = V.alertIndex(alerts);
  const h = V.continuousRowHtml(r, deps, al), t = strip(h);
  assert.ok(/le-chip up" title="Sent to the phone at 09:41">phone sent/.test(h), 'phone sent badge only on a sent alert');
  assert.ok(/data-l="Lane"><span class="le-chip up"[^>]*>ONE-SIDE/.test(h));
  assert.ok(/le-chip a" title="NEWS 12m: Board approves buyback \(NSE\)">BEFORE 12m/.test(h), 'NEWS before → BEFORE 12m, full title on hover');
  assert.ok(/360ONE 29 DEC 2026 PE 1200\.00/.test(t) && /LTP 21\.50/.test(t), 'alert ATM contract + LTP when the board row has none');
  const o = V.continuousRowHtml({ ...r, symbol: 'OTHER' }, deps, al);
  assert.ok(/>LATE</.test(o) && />AFTER 25m</.test(o) && !/phone sent/.test(o));
  assert.ok(/>NO NEWS</.test(V.newsChip('NO NEWS')) && V.newsChip(null) === '—');
  const rows = BOARD.rows.filter((x) => x.state === 'RUNNING').slice(0, 12);
  const many = rows.map((x, i) => ({ symbol: x.symbol, lane: 'ONE-SIDE', sent: i < 10 }));
  assert.strictEqual((V.continuousTable(rows, {}, deps, many).match(/>phone sent</g) || []).length, 10, 'badge count = alerts with sent:true');
  assert.ok(/\/api\/continuous\/alerts/.test(PAGE) && /b\.alerts \|\| \[\]/.test(PAGE), 'the replay uses its own recorded alerts, the live board the live ones');
});

ok('refresh: 5 s in market hours (09:15–15:31 IST weekdays), 60 s otherwise', () => {
  assert.ok(/m >= 555 && m <= 931 \? 5000 : 60000/.test(PAGE));
});

ok('sector strip from /api/continuous/sectors as sent; hidden when no sector is served; row sector shown when present', () => {
  const h = V.sectorStrip([{ sector: 'Banks', runningUp: 0, runningDown: 4, total: 12 }]);
  assert.ok(/Banks/.test(h) && /▲0/.test(h) && /▼4/.test(h));
  assert.strictEqual(V.sectorStrip(null), '', 'not served → strip hidden');
  assert.strictEqual(V.sectorStrip([]), '', 'none → strip hidden');
  assert.strictEqual(V.sectorStrip([{ sector: null, total: 3 }]), '', 'entry without a sector name → hidden');
  assert.strictEqual(V.sectorStrip([{ sector: 'Banks', runningUp: 0, runningDown: 0, total: 0 }]), '', 'live holiday answer: every sector total 0 → hidden');
  const r = BOARD.rows.find((x) => x.symbol === '360ONE');
  assert.ok(/data-sector>Capital Markets</.test(V.continuousRowHtml({ ...r, sector: 'Capital Markets' }, deps)), 'board row sector rendered under the stock');
  assert.ok(!/data-sector/.test(V.continuousRowHtml({ ...r, sector: undefined }, deps)), 'no sector → nothing');
  assert.ok(/if \(secs\.length\) h \+= V\.sectorStrip\(sec\)/.test(PAGE) && /secs\.length \? '<select id="fSector"/.test(PAGE), 'page: strip + sector filter only when rows carry a sector');
});

ok('chart drawer: close + VWAP paths and one dashed marker per state event; < 2 bars → says how many', () => {
  const bars = [0, 1, 2, 3].map((i) => ({ t: T0 + i * 60000, close: 100 + i, vwap: i === 1 ? null : 100.5, state: 'RUNNING' }));
  const svg = V.timelineSvg({ symbol: 'X', bars, events: [{ state: 'STARTING', dir: 1, confirmedAtTime: T0 + 60000 }, { state: 'ENDED', dir: 1, confirmedAtTime: T0 + 180000 }] });
  assert.ok(/<svg class="le-svg"/.test(svg) && (svg.match(/stroke-dasharray="3 3"/g) || []).length === 2);
  assert.ok((svg.match(/<path d="M/g) || []).length === 2, 'two lines');
  assert.ok(/M[\d. ]+M/.test(svg.match(/<path d="([^"]+)" fill="none" stroke="var\(--warn-text\)"/)[1]), 'a null VWAP breaks the line, it is not drawn at 0');
  assert.ok(/sent 0 bar/.test(V.timelineSvg({ symbol: 'X', bars: [], events: [] })));
  assert.ok(/\/api\/continuous\/' \+ encodeURIComponent\(sym\)/.test(PAGE));
});

ok('STALE when the data is older than 2 min; age shown; unknown asOf is not called fresh', () => {
  assert.strictEqual(V.staleInfo(T0, T0 + 119000).stale, false);
  assert.strictEqual(V.staleInfo(T0, T0 + 121000).stale, true);
  assert.ok(/STALE · 3 min/.test(V.metaHtml('api', T0, T0 + 180000)));
  assert.strictEqual(V.staleInfo(null, T0).stale, null);
  assert.ok(/as of —/.test(V.metaHtml('api', null, T0)) && !/STALE/.test(V.metaHtml('api', null, T0)));
  assert.ok(/as of 11-23 15:15 IST/.test(V.metaHtml('api', T0, T0)));
});

ok('OPTIONS ladder: CE | strike | PE mirrored, ATM marked, LIVE / SNAPSHOT badge, nulls "—", UNVERIFIED shown', () => {
  const d = fx('options.json'), h = V.optionsTable(d, deps);
  assert.strictEqual((h.match(/<tr class="le-row/g) || []).length, 7, 'ATM ± 3');
  assert.ok(/le-row atm/.test(h) && /1100\.00<\/b> <span class="le-chip wt">ATM/.test(h), 'ATM = strike nearest the spot 1101.5');
  assert.ok(/>LIVE</.test(h) && />SNAPSHOT</.test(h));
  assert.ok(/IV = model estimate as sent by the chain/.test(h) && /spread % = \(ask − bid\) \/ mid/.test(h));
  assert.ok(/data-l="CE contract">/.test(h) && /data-l="PE contract">/.test(h) && /ag-ctr-brk/.test(h), 'broker-format contract per leg + ↗ Broker');
  assert.ok(/UNVERIFIED/.test(h) && /quote older than 2 min/.test(h));
  assert.ok(/data-l="CE LTP"><b>—</.test(h), 'null CE LTP → "—"');
  assert.ok(noJunk(h));
  const ce = h.indexOf('data-l="CE LTP"'), k = h.indexOf('data-l="Strike"'), pe = h.indexOf('data-l="PE LTP"');
  assert.ok(ce < k && k < pe, 'CE left, strike centre, PE right');
});

ok('MOVERS: top 30, signed move, red / green, best option + X, nulls "—"', () => {
  const h = V.moversTable(fx('movers.json'), deps);
  assert.ok(/class="le-row dn"/.test(h) && /class="le-row up"/.test(h));
  assert.ok(/−|-3\.18/.test(strip(h)) && /\+5\.8%/.test(strip(h)));
  assert.ok(/data-l="Rel\. vol">—</.test(h) && /data-l="Best option">—</.test(h));
  assert.ok(/APLAPOLLO 29 DEC 2026 PE 1860\.00/.test(strip(h)));
  const many = { rows: Array.from({ length: 40 }, (_, i) => ({ rank: i + 1, symbol: 'S' + i, moveATR: 1 })) };
  assert.strictEqual((V.moversTable(many).match(/<tr class="le-row/g) || []).length, 30);
});

ok('STRATEGIES: label chips, today / 5 d / 20 d, S3 status, why; n 0 or null → no fake PF', () => {
  const h = V.strategiesTable(fx('strategies.json'));
  assert.ok(/le-chip a">HOT-UNPROVEN/.test(h) && /le-chip wt">COLD/.test(h) && /le-chip wt">OFF/.test(h));
  assert.ok(/le-chip dn">NO EDGE/.test(h) && /le-chip wt">NOT TESTED/.test(h));
  assert.ok(/n <b>12<\/b> · win 58\.3% · PF <b>1\.40/.test(h));
  assert.ok(/data-l="20 days"><span class="mu">n —</.test(h), 'null n → "n —"');
  assert.ok(/data-l="Today"><span class="mu">n 0</.test(h), 'n 0 → no PF shown');
  assert.ok(noJunk(h));
});

ok('WHEN box: time bucket from the clock; NIFTY at 10:00 / expiry week only when served; best = top PF of that matrix column (n ≥ 100)', () => {
  const M = fx('matrix-19d.json');
  const at = (hm) => Date.parse('2026-11-25T' + hm + ':00+05:30');
  assert.strictEqual(V.timeBucket(at('09:45')), '09:30–10:00');
  assert.strictEqual(V.timeBucket(at('12:10')), '12:00–13:30');
  assert.strictEqual(V.timeBucket(at('09:20')), null);
  assert.ok(/Time bucket — outside 09:30–15:15 IST/.test(strip(V.whenBox(at('00:30'), null, M))), 'the clock is known; outside the buckets it says so');
  const b = V.bestOf(M.time, '09:30–10:00', 3);
  assert.strictEqual(b[0].strategy, 'STARTING + RVOL ≥ 1.5');
  assert.ok(b.every((x) => x.n >= 100));
  const h = V.whenBox(at('09:45'), null, M), t = strip(h);
  assert.ok(/Time bucket 09:30–10:00/.test(t) && /STARTING \+ RVOL ≥ 1\.5 PF 1\.73/.test(t));
  assert.ok(/NIFTY at 10:00 — not served/.test(t) && /Expiry week — not served/.test(t), 'unknown conditions say "—", nothing guessed');
  const h2 = strip(V.whenBox(at('11:00'), { nifty10: 'DOWN', expiryWeek: true }, M));
  assert.ok(/NIFTY at 10:00 DOWN STARTING 09:30–10:00 PF 1\.94/.test(h2) && /Expiry week yes ORB 15-min PF 1\.88/.test(h2));
  assert.ok(/19 days/.test(h2) && /not a gate pass/i.test(h2));
  assert.ok(h2.indexOf('Time bucket 10:00–12:00 EMA + RVOL ≥ 1.5 PF 1.08') >= 0 && !/PF 0.d/.test(h2), 'PF ≤ 1 is never listed as best');
  assert.ok(/none above PF 1.00/.test(V.whenBox(at('11:00'), { nifty10: 'UP' }, { time: { rows: [] }, nifty10: { rows: [] }, period: 'x', note: 'y' })));
});

ok('ANALYSIS: verified CALL / PUT first; UNVERIFIED never shows CALL / PUT; top-10 view; max 3 reasons', () => {
  const d = fx('analysis.json');
  const h = V.analysisTable(d, {}, deps);
  assert.ok(h.indexOf('APLAPOLLO') < h.indexOf('POLICYBZR'));
  assert.ok(/le-chip dn">PUT/.test(h), 'verified PUT shown');
  const pol = h.slice(h.indexOf('POLICYBZR'));
  assert.ok(/title="CALL hidden: row not verified">WAIT/.test(pol) && !/le-chip up">CALL/.test(h), 'UNVERIFIED CALL → WAIT');
  assert.ok(/class="le-row wait"/.test(h), 'WAIT rows grey');
  assert.ok(/data-l="Contract">—</.test(h) && /data-l="Mover rank">—</.test(h));
  const many = { rows: Array.from({ length: 25 }, (_, i) => ({ symbol: 'S' + i, score: i % 10 + 1, sign: '+', side: 'WAIT', verified: true, reasons: ['a', 'b', 'c', 'd'] })) };
  const top = V.analysisTable(many, { top: 10 });
  assert.strictEqual((top.match(/<tr class="le-row/g) || []).length, 10);
  assert.ok(!/· d</.test(top), 'reasons capped at 3');
  assert.ok(noJunk(h));
});

ok('VERIFY: % verified per panel with reasons; null % → "—"; under 95% amber', () => {
  const h = V.verifyTable(fx('verify.json'));
  assert.ok(/ONE-SIDE/.test(h) && /97\.2%/.test(h) && /REST bar missing <b>5</.test(h));
  assert.ok(/<span class="wn">91\.7%/.test(h));
  assert.ok(/data-l="% verified"><span class="">—</.test(h), 'ANALYSIS pctVerified null → "—"');
  assert.ok(!/_sample/.test(h), 'the fixture marker is not a panel');
});

ok('DAILY top-5: first 5 rows of the report section "A. Top 15" table, as written, NEWS as a chip, CALL green / PUT red', () => {
  const md = read('fixtures/live-edge/daily-2026-11-23.md');
  const t = V.topFromMd(md, 5);
  assert.strictEqual(t.rows.length, 5);
  assert.deepStrictEqual(t.rows.map((r) => r[0]), ['APLAPOLLO', 'TATASTEEL', 'HDFCBANK', 'TATAPOWER', 'TORNTPHARM']);
  const h = V.topTable(md, 5);
  assert.strictEqual((h.match(/<tr class="le-row/g) || []).length, 5);
  assert.ok(/class="le-row dn"><td data-l="Stock">APLAPOLLO/.test(h) && /class="le-row up"><td data-l="Stock">TORNTPHARM/.test(h));
  assert.ok(/<th>Stock<\/th><th>Score<\/th><th>±<\/th><th>Side<\/th>/.test(h) && /data-l="NEWS"><span class="le-chip wt">NO NEWS/.test(h));
  assert.ok(/No top table/.test(V.topTable('# x\nno table', 5)) && /No top table/.test(V.topTable(null, 5)));
  assert.ok(/Top 5 \(hindsight, learning only\)/.test(PAGE) && /V\.topTable\(md, 5\)/.test(PAGE));
});

ok('DAILY: the saved 23-11 report renders (headings + tables), NEWS column as tag chips, text escaped, date picker', () => {
  const md = read('fixtures/live-edge/daily-2026-11-23.md');
  const h = V.mdToHtml(md);
  assert.ok(/<h2 class="le-md-h">One-Side learning report — 2026-11-23/.test(h));
  assert.ok((h.match(/<table/g) || []).length >= 2);
  assert.ok(/data-l="News"><span class="le-chip wt">NO</.test(h), 'NEWS tag column as a chip');
  assert.ok(/APLAPOLLO/.test(h));
  assert.ok(!/<script/.test(V.mdToHtml('<script>alert(1)</script>')), 'markdown text is escaped');
  assert.ok(/type="date" id="fDate"/.test(PAGE) && /\/api\/oneside\/report\?date=/.test(PAGE));
});

ok('phone: every tab shown (T285G), tables as labelled cards; ONE-SIDE = alerts only, ANALYSIS top 10', () => {
  const h = V.alertsList(BOARD.alerts, deps);
  assert.ok(/ONE-SIDE/.test(h) && /<li class="le-al/.test(h));
  assert.ok(/09:33/.test(strip(h)), 'close 933 → 09:33');
  assert.strictEqual((h.match(/<li /g) || []).length, BOARD.alerts.filter((a) => a.lane === 'ONE-SIDE' || a.lane === 'LATE ONE-SIDE').length);
  assert.ok(/No ONE-SIDE/.test(V.alertsList([{ lane: null, symbol: 'X' }])), 'rows without a phone lane are not shown');
  assert.ok(/score 6.1 — /.test(strip(V.alertsList([{ lane: 'ONE-SIDE', symbol: 'X', state: 'STARTING', score: 6.1 }]))), 'unknown direction → "—", not ±');
  const ph = PAGE.match(/@media\(max-width:640px\)\{([\s\S]*?)\n\}/)[1];
  assert.ok(!/le-tab\[data-tab/.test(ph), 'no tab is hidden on the phone');
  assert.ok(/td::before\{content:attr\(data-l\)/.test(ph), 'cards use the data-l labels');
  const lad = V.optionsTable(fx('options.json'), deps);
  assert.ok((lad.match(/<td[^>]*>/g) || []).filter((t) => !/data-l=/.test(t) && !/colspan/.test(t)).length === 0, 'every ladder cell carries a phone label');
  assert.ok(/phone\.matches \|\| st\.top10/.test(PAGE));
});

/* recorded LIVE answers of the running bot, 24-11 12:1x IST (NSE holiday) — test/fixtures/live-edge-api-2026-11-24/ */
const LV = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'live-edge-api-2026-11-24', f), 'utf8'));
ok('LIVE /api/edge/options?symbol=SBIN: 7 rows, SNAPSHOT badge, bid/ask 0 → spread "—" with a reason, every row UNVERIFIED', () => {
  const d = LV('options.json'), h = V.optionsTable(d, deps), t = strip(h);
  assert.strictEqual((h.match(/<tr class="le-row/g) || []).length, 7);
  assert.ok(/SBIN 29 DEC 2026 CE 1130\.00/.test(t) && /SBIN 29 DEC 2026 PE 1130\.00/.test(t), 'broker-format names from the live answer');
  assert.ok(/1130\.00<\/b> <span class="le-chip wt">ATM/.test(h), 'ATM nearest spot 1132.65');
  assert.ok(/>SNAPSHOT</.test(V.ladderSource(d)) && !/>LIVE</.test(V.ladderSource(d)));
  assert.ok(/title="No bid \/ ask in the snapshot/.test(h), 'spread null → "—" with the reason on hover');
  assert.strictEqual((h.match(/UNVERIFIED/g) || []).length >= 7, true);
  assert.ok(noJunk(h));
});
ok('LIVE /api/edge/strategies + /when: bare array, OFF / NO EDGE chips, n 0 → no fake PF, WHEN nulls say "not known yet today"', () => {
  const h = V.strategiesTable(LV('strategies.json'));
  assert.ok((h.match(/<tr class="le-row/g) || []).length >= 3 && />OFF</.test(h) && />NO EDGE</.test(h) && !/PF <b>/.test(h));
  const w = V.whenBox(Date.parse('2026-11-24T12:15:00+05:30'), LV('when.json'), null);
  assert.ok((w.match(/not known yet today/g) || []).length === 2 && !/not served/.test(w), 'route answered with nulls ≠ not served');
  assert.ok(/not served/.test(V.whenBox(Date.parse('2026-11-24T12:15:00+05:30'), null, null)), 'no answer → not served');
  assert.ok(noJunk(h) && noJunk(w));
});
ok('LIVE movers / analysis / board answered 0 rows → empty table + a note naming the route, not SAMPLE', () => {
  assert.strictEqual(V.rowsOf(LV('movers.json')).length, 0); assert.strictEqual(V.rowsOf(LV('analysis.json')).length, 0);
  assert.ok(/No movers/.test(V.moversTable(LV('movers.json'), deps)) && /No analysis rows/.test(V.analysisTable(LV('analysis.json'), {}, deps)));
  assert.ok(/EMPTY_LIVE\('\/api\/edge\/movers'\)/.test(PAGE) && /EMPTY_LIVE\('\/api\/edge\/analysis'\)/.test(PAGE) && /answered 0 rows/.test(PAGE));
  assert.strictEqual(V.sectorStrip(LV('sectors.json')), '', 'live sectors [] → strip hidden');
});
ok('LIVE /api/edge/verify/stats: options 7 rows 0 verified → 0.0% amber with reason; empty panels "—"', () => {
  const h = V.verifyTable(LV('verify.json'));
  assert.ok(/<span class="wn">0\.0%/.test(h) && /LTP_OUTSIDE_BAND_AND_OLD_TRADE <b>7/.test(h));
  assert.strictEqual((h.match(/data-l="% verified"><span class="">—/g) || []).length, 2);
});
ok('every tab reads its live route first; SAMPLE / REPLAY only on a non-200 or unusable answer', () => {
  ['/api/continuous/board', "/api/edge/options?symbol=", '/api/edge/movers', '/api/edge/strategies', '/api/edge/when', '/api/edge/analysis', '/api/edge/verify/stats', '/api/oneside/report?date=', '/api/early915/board?day='].forEach((u) => assert.ok(PAGE.indexOf(u) >= 0, u));
  assert.ok(/if \(r\.status === 200 && okFn\(r\.body\)\) return \{ body: r\.body, src: 'api' \}/.test(PAGE));
  assert.ok(/V\.optionsTable\(d, deps\)/.test(PAGE), 'ladder contracts get the broker button');
});

ok('sector (S1 f34025172): the 23-11 replay rows carry sector → strip with ▲/▼ per sector + sector under the stock + filter', () => {
  const withSec = BOARD.rows.filter((r) => r.sector).length;
  assert.ok(withSec >= 200, 'replay rows carry a sector: ' + withSec);
  assert.ok(Array.isArray(BOARD.sectors) && BOARD.sectors.length > 0);
  const h = V.sectorStrip(BOARD.sectors);
  assert.strictEqual((h.match(/class="le-sec"/g) || []).length, BOARD.sectors.length);
  const fs0 = BOARD.sectors[0];
  assert.ok(h.indexOf(fs0.sector + ' <b class="up">▲' + fs0.runningUp + '</b> <b class="dn">▼' + fs0.runningDown) >= 0, 'counts as sent');
  const r = BOARD.rows.find((x) => x.sector);
  assert.ok(/data-sector>/.test(V.continuousRowHtml(r, deps)));
  const one = V.filterContinuous(BOARD.rows, { state: 'ALL', sector: r.sector });
  assert.ok(one.length > 0 && one.every((x) => x.sector === r.sector), 'sector filter');
  assert.ok(/a\[0\]\.src === 'replay' \? \(Array\.isArray\(b\.sectors\)/.test(PAGE), 'replay uses its own sectors, live uses /api/continuous/sectors');
});

ok('nulls → "—" in every helper; contract click opens the broker chart', () => {
  assert.strictEqual(V.num(null), '—'); assert.strictEqual(V.pct(undefined), '—'); assert.strictEqual(V.int(NaN), '—');
  assert.ok(/—/.test(V.verifiedCell({})));
  assert.ok(/\.ag-ctr-brk/.test(PAGE) && /b\.click\(\)/.test(PAGE));
  assert.ok(!/max-height\s*:\s*(?!none)/.test(PAGE), 'no capped inner scroll box');
  assert.ok(/@media\(min-width:1920px\)\{main\{max-width:1700px\}\}/.test(PAGE));
});

console.log(`ui-live-edge: ${n} tests` + (process.exitCode ? ' — FAILED' : ' — all passed'));

ok('scoreboard table (ORDER-1635): live-route shape renders, null shows —, INFO_ONLY chip, no junk', () => {
  const sb = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'scoreboard-sample.json'), 'utf8'));
  const h = V.scoreboardTable(sb);
  assert.ok(noJunk(h));
  assert.strictEqual((h.match(/<tr class="le-row/g) || []).length, sb.rows.length);
  assert.ok(/ONE-SIDE/.test(h) && /INFO_ONLY/.test(h) && /42\.9%/.test(h));
  assert.ok(/data-l="Win %">—/.test(h), 'n=0 rows show a dash, never 0');
  assert.ok(/\/api\/edge\/scoreboard/.test(PAGE) && /scoreboard\.json/.test(PAGE));
  assert.ok(/le-spark/.test(V.scoreboardTable({ rows: [{ id: 'X', n: 3, rolling20: [{ pf: 1.1 }, { pf: 0.9 }, { pf: 1.4 }] }] })));
  assert.ok(/No scoreboard rows/.test(V.scoreboardTable({})));
  const one = V.scoreboardTable({ rows: [{ id: 'Y', n: 5, pf: 1.47, rolling20: [{ date: '2026-11-27', pf: 1.47, n: 5 }] }] });
  assert.ok(/1 day · PF 1\.47/.test(one) && !/le-spark/.test(one), 'one rolling20 point names the day, no line yet');
  assert.ok(/data-l="20-day PF">—/.test(V.scoreboardTable({ rows: [{ id: 'Z', n: 0, rolling20: [{ pf: null, n: 0 }] }] })), 'null-only history stays —');
});

ok('live-edge.html inline script parses (syntax check)', () => {
  const m = PAGE.match(/<script>([\s\S]*?)<\/script>\s*<\/body>/) || [null, ''];
  const scripts = PAGE.split(/<script(?:\s[^>]*)?>/).slice(1).map((s) => s.split('</script>')[0]).filter((s) => s.trim());
  assert.ok(scripts.length >= 1 && m);
  scripts.forEach((s) => new vm.Script(s));
});

ok('OPTION FLOW: 404 is named not zero; rows show "—" for null, Side WAIT, phone labels; page asks /api/optflow/*', () => {
  ['unusual', 'premium', 'contracts', 'buildup', 'results', 'status'].forEach((r) => assert.ok(PAGE.indexOf('/api/optflow/') >= 0 && V.OPTFLOW.concat([{ id: 'status' }]).some((d) => d.id === r), r));
  const down = V.optflowHtml({}, { status: 404 });
  assert.ok(down.indexOf('did not answer') >= 0 && down.indexOf('Recorder: <b>—</b>') >= 0 && down.indexOf('<td') < 0);
  const rows = [{ symbol: 'SBIN', expiry: '2026-12-29', strike: 800, side: 'CE', ltp: null, oiChange: 12000, oiChangePct: 80.5, t: '2026-11-26T04:50:00.000Z' }];
  const h = V.optflowHtml({ unusual: { status: 200, body: { rows } }, premium: { status: 200, body: { rows: [], enabled: false } } }, { status: 200, body: { enabled: true, sweeps: 2, symbolsSeen: 5, errors: 0, last: null } });
  assert.ok(h.indexOf('data-l="LTP">—<') >= 0 && h.indexOf('+80.50 %') >= 0 && h.indexOf('WAIT') >= 0 && h.indexOf('data-l="Time">10:20<') >= 0 && h.indexOf('recorder is OFF') >= 0);
});

ok('ONE-SIDE after close: default Active filter with 0 active rows names the state counts and the ALL hint (live 27-11 shape)', () => {
  const rows = [{ symbol: 'A', state: 'ENDED', dir: 1 }, { symbol: 'B', state: 'ENDED', dir: -1 }, { symbol: 'C', state: 'DATA_GAP', dir: 0, score: null }, { symbol: 'D', state: 'IDLE' }];
  const h = V.continuousTable(rows, { state: '', sector: '', q: '' }, {}, []);
  assert.ok(h.indexOf('data-no-active') >= 0 && h.indexOf('4 stocks on the board: DATA_GAP 1 · ENDED 2 · IDLE 1') >= 0 && h.indexOf('State: ALL') >= 0 && h.indexOf('<td') < 0);
  assert.ok(V.continuousTable(rows, { state: 'RUNNING' }, {}, []).indexOf('No stock matches this filter.') >= 0);
  assert.ok(V.continuousTable([], {}, {}, []).indexOf('No stock matches this filter.') >= 0);
  assert.ok(V.continuousTable(rows, { state: 'ALL' }, {}, []).indexOf('<td') >= 0);
});

ok('T302 Dhan news 📰 chip next to every board / alert symbol (UI-REORG step 2): empty without agNews, chip HTML with it', () => {
  assert.strictEqual(V.dhanNews('SBIN'), '', 'node / no news-chip.js → nothing');
  const saved = global.window;
  global.window = { agNews: { chip: (s) => s === 'SBIN' ? '<a class="ag-news p" data-agnews="SBIN">📰</a>' : '' } };
  try {
    assert.ok(V.dhanNews('SBIN').indexOf('data-agnews="SBIN"') >= 0);
    assert.strictEqual(V.dhanNews('TCS'), '', 'no fresh news → no chip');
    const row = V.continuousRowHtml ? V.continuousRowHtml({ symbol: 'SBIN', state: 'RUNNING', dir: 1 }, {}) : '';
    if (row) assert.ok(row.indexOf('data-agnews="SBIN"') >= 0, 'board row carries the chip');
  } finally { if (saved === undefined) delete global.window; else global.window = saved; }
});
