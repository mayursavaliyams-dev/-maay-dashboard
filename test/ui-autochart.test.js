/**
 * ui-autochart — T30 Auto Chart Pack toggle bar of the shared chart drawer (docs/233-UI-FOLLOWUPS.md §T30).
 * Run: node test/ui-autochart.test.js
 *
 * @test:regression @test:unit
 *
 * Logic half: public/js/autochart-pack.js in node —
 *   · EMA ribbon 9/21/50/200 equals a reference calculation (hand values + the scanner's own indicators.ema);
 *   · no look-ahead: a swing exists only after its right-side bars closed, never changes when bars are added;
 *     a drawing confirmed after the last bar shown is dropped; a fixture anchor that is not a confirmed swing
 *     is dropped;
 *   · switch state remembered in storage; a blocked storage is counted (agCatch), never silent;
 *   · without an S1 zones API the Zones switch is disabled "waiting for S1 API"; without /api/autochart the
 *     trendline / fib switches are too;
 *   · fixture: badge in the drawer, every fixture drawing passes the swing check.
 * Source half: ui-chart.js wires the bar, the badge, the guard; the MAILBOX request line exists.
 * T56 (docs/233 §T56): the fifth switch, High-Low zones from /api/highlow/zones — drawn only from the payload
 *   (real trimmed fixture test/fixtures/ui-live-2026-10-12/highlow-zones-NIFTY.json), confirmedAt look-ahead guard,
 *   INFO ONLY badge text from the payload, default OFF, 'no zones' / 'unavailable' states.
 * Browser half (1366 / 390 px, toggles switched, no console errors) — headless Edge, reports/ui/2026-10-11/t30-*.png,
 *   reports/ui/2026-10-12/t56-*.png.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

console.log('ui-autochart (T30 Auto Chart Pack toggles)');
const caught = [];
global.agCatch = (tag, e, why) => { caught.push({ tag, why: why || null }); };
const P = require(path.join(ROOT, 'public/js/autochart-pack.js'));
const IND = require(path.join(ROOT, 'ema-scanner/indicators.js'));

// ── EMA ribbon vs a reference ─────────────────────────────────────────────
const mk = (closes, t0 = 1000) => closes.map((c, i) => ({ time: t0 + i * 300, open: c, high: c + 1, low: c - 1, close: c }));
const lin = mk([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
const e3 = P.ema(lin, 3);
ok(e3.length === 8 && e3[0].time === lin[2].time && e3[0].value === 2, 'EMA(3): first value at bar n-1 = SMA of the first 3 closes (2)');
ok([2, 3, 4, 5, 6, 7, 8, 9].every((v, i) => Math.abs(e3[i].value - v) < 1e-12), 'EMA(3) on 1..10 by hand: 2,3,4,…,9 (k = 0.5)');
let seed = 11; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const walk = []; let px = 22000; for (let i = 0; i < 260; i++) { px += (rnd() - 0.5) * 30; walk.push(+px.toFixed(2)); }
const wb = mk(walk);
const rb = P.ribbon(wb);
for (const n of [9, 21, 50, 200]) {
  const ref = IND.ema(walk, n, 'sma');
  const mine = rb.series[n];
  const first = ref.findIndex((v) => v !== null && v !== undefined);
  const maxDiff = mine.reduce((m, p, i) => Math.max(m, Math.abs(p.value - ref[first + i])), 0);
  ok(first === n - 1 && mine.length === walk.length - n + 1 && maxDiff < 1e-9, `EMA ${n} equals the scanner's indicators.ema (SMA seed) on 260 bars: max |diff| ${maxDiff.toExponential(1)}`);
}
ok(rb.missing.length === 0, 'all four ribbon EMAs drawn with 260 bars');
const short = P.ribbon(wb.slice(0, 120));
ok(short.series[200].length === 0 && short.missing.join() === 'EMA 200' && short.series[50].length === 71, 'with 120 bars EMA 200 is NOT drawn (said as missing), never a partial seed');
// causal: the EMA at bar i does not change when later bars are added
const ePart = P.ema(wb.slice(0, 100), 21), eAll = P.ema(wb, 21);
ok(ePart.every((p, i) => p.value === eAll[i].value), 'EMA is causal: values on the first 100 bars are identical after 160 more bars arrive');

// ── no look-ahead swings ──────────────────────────────────────────────────
const hl = (hs) => hs.map((h, i) => ({ time: 5000 + i * 300, open: h - 2, high: h, low: h - 4, close: h - 1 }));
const peak = hl([10, 11, 12, 13, 14, 20, 15, 14, 13, 12, 11, 10, 9]);   // swing high at index 5
const at = (upto) => P.confirmedSwings(peak, 5, 5, upto).filter((s) => s.kind === 'SWING_HIGH' && s.idx === 5);
ok(at(9).length === 0, 'swing high at bar 5 is NOT known when bar 9 (c+4) closes — its right side is incomplete');
ok(at(10).length === 1 && at(10)[0].confirmIdx === 10, 'swing high at bar 5 appears exactly when bar 10 (c+right) closes; confirmIdx 10');
const tie = hl([1, 2, 3, 4, 5, 9, 9, 3, 2, 1, 0, 0, 0]);
ok(P.confirmedSwings(tie).filter((s) => s.kind === 'SWING_HIGH').map((s) => s.idx).join() === '5', 'two equal highs: the first wins (strict on the left, ≥ on the right)');
const long = mk(walk).map((b, i) => ({ ...b, high: b.close + (i % 7), low: b.close - (i % 5) }));
const full = JSON.stringify(P.confirmedSwings(long));
let stable = true, appeared = 0;
for (let n = 12; n <= long.length; n += 7) {
  const part = P.confirmedSwings(long.slice(0, n));
  part.forEach((s) => { if (!full.includes(JSON.stringify(s))) stable = false; if (s.confirmIdx > n - 1) stable = false; });
  appeared = part.length;
}
ok(stable && appeared > 5, `prefix replay over ${long.length} bars: every swing found on a prefix is identical in the full run and confirmed inside the prefix (no repaint)`);
const objs = [{ id: 'a', confirmedAt: 1000 }, { id: 'b', confirmedAt: 2000 }, { id: 'c', createdAt: 1500 }, { id: 'd' }];
const na = P.notAfter(objs, 1500);
ok(na.keep.map((o) => o.id).join() === 'a,c' && na.dropped === 2, 'notAfter: a drawing confirmed after the last close shown (or with no confirmation time) is dropped');

// ── fixture ───────────────────────────────────────────────────────────────
const fix = JSON.parse(read('public/js/fixtures/autochart-pack.json'));
const fbars = fix.bars.map((r) => ({ time: r[0] / 1000, open: r[1], high: r[2], low: r[3], close: r[4] }));
const chk = P.checkFixture({ bars: fbars, layers: fix.layers }, 300);
ok(fix.fixture === true && /FIXTURE/.test(fix.note) && /INFO ONLY/.test(fix.note), 'fixture file says FIXTURE + INFO ONLY');
ok(chk.dropped.length === 0 && chk.trendlines.length === 2 && chk.fib.length === 1 && chk.zones.length === 2, 'every fixture trendline / fib / zone is anchored on a confirmed swing (0 dropped)');
const bad = JSON.parse(JSON.stringify(fix.layers)); bad.trendlines[0].anchors[1].t += 300000;
const bad2 = JSON.parse(JSON.stringify(fix.layers)); bad2.zones[0].confirmedAt -= 300000;
ok(P.checkFixture({ bars: fbars, layers: bad }, 300).dropped.length === 1, 'a fixture trendline moved off its swing is dropped');
ok(P.checkFixture({ bars: fbars, layers: bad2 }, 300).dropped.length === 1, 'a fixture zone that claims confirmation before its right-side bars closed is dropped (look-ahead)');

// ── persistence ───────────────────────────────────────────────────────────
const mem = { d: {}, getItem(k) { return this.d[k] || null; }, setItem(k, v) { this.d[k] = String(v); } };
ok(P.load(mem) === null, 'nothing stored → null (defaults)');
ok(P.save({ ribbon: true, trendlines: false, fib: true, zones: true }, mem) === true, 'save writes the five switches');
const back = P.load(mem);
ok(back.ribbon === true && back.trendlines === false && back.fib === true && back.zones === true && back.hlzones === false && Object.keys(back).length === 5, 'load returns exactly what was saved (ribbon on, trendlines off, fib on, zones on, High-Low zones off)');
ok(JSON.parse(mem.d[P.KEY]).fib === true && P.KEY === 'ag.autochartPack.v1', 'stored under ag.autochartPack.v1 as JSON');
mem.d[P.KEY] = '{broken';
caught.length = 0;
ok(P.load(mem) === null && caught.some((c) => c.tag === 'autochart-pack.load'), 'unreadable stored value → defaults, and the failure is counted (agCatch), not silent');
const blocked = { getItem() { throw new Error('SecurityError'); }, setItem() { throw new Error('QuotaExceeded'); } };
caught.length = 0;
ok(P.load(blocked) === null && P.save({ ribbon: true }, blocked) === false && caught.length === 2, 'blocked storage: switches still work, not remembered, both failures counted');

// ── disabled without the API ──────────────────────────────────────────────
const live = P.availability({ fixture: false, api: true });
ok(live.ribbon.enabled && live.trendlines.enabled && live.fib.enabled, 'live: ribbon (browser) + trendlines / fib (/api/autochart) enabled');
ok(live.zones.enabled === false && live.zones.why === 'waiting for S1 API', 'live: Zones visible but DISABLED — "waiting for S1 API"');
const down = P.availability({ fixture: false, api: false });
ok(!down.trendlines.enabled && !down.fib.enabled && /waiting for S1 API/.test(down.fib.why) && down.ribbon.enabled, '/api/autochart missing: trendlines + fib disabled "waiting for S1 API"; ribbon still computed');
const fx = P.availability({ fixture: true });
ok(['ribbon', 'trendlines', 'fib', 'zones'].every((id) => fx[id].enabled && /FIXTURE/.test(fx[id].why)), 'fixture: the four T30 switches enabled, each says FIXTURE');
ok(fx.hlzones.enabled === false && /fixture mode/.test(fx.hlzones.why), 'fixture: High-Low zones disabled (live zones are never drawn on synthetic bars)');
ok(P.IDS.join() === 'ribbon,trendlines,fib,zones,hlzones', 'five switches: EMA ribbon, trendlines, fib, zones, High-Low zones');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const html = P.barHtml(esc);
ok((html.match(/role="switch"/g) || []).length === 5 && /EMA ribbon/.test(html) && /Trendlines/.test(html) && /Fib/.test(html) && /Zones/.test(html) && /High-Low zones/.test(html), 'bar: five labelled switches (role=switch)');
ok(/Drawings are not signals/.test(html) && /uicPackLegend/.test(html), 'bar carries the legend slot and "Drawings are not signals"');
const lg = P.legendHtml({ ribbon: true, trendlines: true, fib: true, zones: true }, { e9: 'a', e21: 'b', e50: 'c', e200: 'd', up: 'g', down: 'r', amber: 'y' });
ok(['EMA 9', 'EMA 21', 'EMA 50', 'EMA 200', 'support', 'resistance', 'fib levels', 'demand zone', 'supply zone'].every((t) => lg.includes(t)), 'legend names every drawn series');
ok(P.legendHtml({}, {}) === '', 'legend empty when every switch is off');
const zl = P.zoneLines(fix.layers.zones, { up: 'g', down: 'r' }, 'FIXTURE · INFO ONLY');
ok(zl.length === 4 && zl.every((l) => /zone (top|bottom) · FIXTURE · INFO ONLY/.test(l.title)), 'a zone = two price lines, each labelled FIXTURE · INFO ONLY');

// ── source half ───────────────────────────────────────────────────────────
const chart = read('public/js/ui-chart.js'), pack = read('public/js/autochart-pack.js');
ok(/needPack\(\)/.test(chart) && /id="uicPack"/.test(chart) && /buildPack\(\)/.test(chart) && /initPack\(\)/.test(chart), 'ui-chart.js builds the pack bar in the shared drawer (every UIKit.openChart page gets it)');
ok(/m\.fixture\) kb\.push\('<span class="tag warn fixbadge uic-fix"[^']*>FIXTURE<\/span>'\)/.test(chart), 'FIXTURE badge in the drawer when ?fixture=1 data is shown');
ok(/\[\?&\]fixture=1/.test(chart) && /\/js\/fixtures\/autochart-pack\.json/.test(chart), 'fixture only behind ?fixture=1');
ok(/PK\.notAfter\(A\.layers\[k\], cutMs\)/.test(chart) && /no look-ahead/.test(chart), 'drawer drops trendline / fib drawings confirmed after the last bar shown');
ok(/i\.disabled = !a\.enabled/.test(chart) && /uic-sw-why/.test(chart), 'disabled switches show their reason text');
ok(!/catch\s*(\([_a-zA-Z]*\)\s*)?\{\s*\}/.test(pack) && !/catch\s*(\([_a-zA-Z]*\)\s*)?\{\s*\}/.test(chart), 'no silent catch in autochart-pack.js or ui-chart.js');
ok(!/\b(CALL|PUT)\b(?! \/)/.test(pack.replace(/never a CALL \/ PUT/g, '')), 'no CALL / PUT advice words in the pack module');
const mail = read('MAILBOX.md');
ok(/2026-10-11 \d\d:\d\d \| S2 → S1 \| T30 API request \|[^\n]*GET \/api\/autochart[^\n]*layers\.zones/.test(mail), 'MAILBOX has the T30 zones API request line');


// ── T56 High-Low zones (fifth switch, /api/highlow/zones) ─────────────────
console.log(' T56 High-Low zones');
const HL = JSON.parse(read('test/fixtures/ui-live-2026-10-12/highlow-zones-NIFTY.json'));
ok(HL.ok === true && HL.info === 'INFO_ONLY' && HL.zones.length === 6 && /REAL answer/.test(HL._fixture), 'fixture is the real trimmed NIFTY answer (6 zones, INFO_ONLY)');
const memD = { d: {}, getItem(k) { return this.d[k] || null; }, setItem(k, v) { this.d[k] = String(v); } };
ok(P.load(memD) === null, 'default: nothing stored → the drawer starts with ST.pack.hlzones false (default OFF)');
P.save({ ribbon: true }, memD);
ok(P.load(memD).hlzones === false, 'saving other switches leaves High-Low zones OFF');
P.save({ hlzones: true }, memD);
ok(P.load(memD).hlzones === true, 'High-Low zones switch remembered under the same key as the others');
const chartSrc = read('public/js/ui-chart.js');
ok(/hlzones: false \}/.test(chartSrc) && /ST\.pack\.hlzones = saved\.hlzones/.test(chartSrc), 'ui-chart.js: hlzones false in the initial state, restored only from storage');
// states
const sOk = P.hlState(HL);
ok(sOk.state === 'ok' && P.availability({ api: true, hl: sOk }).hlzones.enabled === true, 'payload with zones → switch enabled');
const none = P.hlState(Object.assign({}, HL, { zones: [], zonesNote: 'no levels known yet' }));
const aNone = P.availability({ api: true, hl: none }).hlzones;
ok(none.state === 'none' && aNone.enabled === false && aNone.why === 'no zones' && /no levels known yet/.test(aNone.detail), 'payload with no zones → disabled "no zones" (zonesNote in the tooltip)');
const e404 = P.hlState({ ok: false, code: 'NO_SPOT', error: 'no 1-min spot file held for ZZZZ', info: 'INFO_ONLY', verdict: HL.verdict });
const e500 = P.hlState({ ok: false, status: 500, error: 'HTTP 500 (not JSON)' });
const eNet = P.hlState({ ok: false, error: 'could not reach the server: Failed to fetch' });
ok([e404, e500, eNet].every((x) => x.state === 'unavailable') && P.availability({ api: true, hl: e404 }).hlzones.why === 'unavailable' && /NO_SPOT/.test(e404.why) && /HTTP 500/.test(e500.why), '4xx / 5xx / no server → disabled "unavailable" with the reason');
ok(P.availability({ api: true }).hlzones.enabled === false && /loading/.test(P.availability({ api: true }).hlzones.why), 'not answered yet → disabled "loading…"');
ok(P.hlState({ na: 'High-Low zones are drawn on the underlying, not on an option contract' }).state === 'none', 'option contract chart → "no zones" (zones are underlying prices)');
// drawn only from the payload
const endMs = HL.asOf;                                   // 15:30 close of the last bar
const dr = P.hlDrawable(HL, endMs);
ok(dr.zones.length === 6 && dr.dropped === 0, 'all 6 payload zones drawable at the 15:30 close');
const lines = P.hlLines(dr.zones, 'v');
const want = []; HL.zones.forEach((z) => { if (z.lo === z.hi) want.push(z.lo); else want.push(z.hi, z.lo); });
ok(lines.length === want.length && lines.every((l, i) => l.price === want[i]), `price lines are exactly the payload's lo / hi (${lines.length} lines, nothing computed)`);
ok(lines.every((l) => / · INFO ONLY$/.test(l.title) && /^HL /.test(l.title)) && lines.some((l) => /HL CPR_BC\+CPR_TC top/.test(l.title)), 'every line titled from the payload types, ending INFO ONLY');
const inv = JSON.parse(JSON.stringify(HL)); inv.zones[0].lo = 1; inv.zones[0].hi = 2;
ok(P.hlLines(P.hlDrawable(inv, endMs).zones, 'v')[0].price === 2 && P.hlLines(P.hlDrawable(inv, endMs).zones, 'v')[1].price === 1, 'changing the payload changes the lines — the browser draws what it is sent');
ok(P.hlDrawable({ ok: false, zones: HL.zones }, endMs).zones.length === 0, 'an error payload draws nothing');
// look-ahead guard
const at0916 = HL.zones[0].confirmedAt + 60000;          // 09:16 — before the 09:18 ORB levels were known
const early = P.hlDrawable(HL, at0916);
ok(early.zones.length === 4 && early.dropped === 2 && early.zones.every((z) => z.confirmedAt <= at0916), 'cut at 09:16: the two zones confirmed 09:18 (ORB) are dropped, 4 drawn');
ok(P.hlDrawable(HL, HL.zones[0].confirmedAt - 1).zones.length === 0, 'cut before 09:15: nothing drawn');
const fut = JSON.parse(JSON.stringify(HL)); fut.zones[2].confirmedAt = endMs + 300000; delete fut.zones[3].confirmedAt;
const fd = P.hlDrawable(fut, endMs);
ok(fd.zones.length === 4 && fd.dropped === 2, 'a zone confirmed after the last bar, or with no confirmedAt, is never drawn');
const brk = JSON.parse(JSON.stringify(HL)); brk.zones[1].broken = { at: endMs - 600000, atIst: '15:20', label: 'Zone broken — closed through' };
ok(P.hlLines(P.hlDrawable(brk, endMs).zones, 'v').some((l) => /\(broken\)/.test(l.title) && l.lineStyle === 2), 'broken (at ≤ cut) → dashed, "(broken)"');
ok(!P.hlLines(P.hlDrawable(brk, endMs - 900000).zones, 'v').some((l) => /\(broken\)/.test(l.title)), 'a break after the cut is not shown (no look-ahead on breaks either)');
// segments: an edge starts at the first bar opening at/after confirmedAt (not painted over earlier days)
const t915 = HL.zones[0].confirmedAt / 1000;
const times = []; for (let t = t915 - 3 * 86400; t < t915 - 3 * 86400 + 75 * 300; t += 300) times.push(t);   // an earlier day
for (let t = t915; t < t915 + 75 * 300; t += 300) times.push(t);                                            // today 09:15..15:25
const sg = P.hlSegments(P.hlLines(dr.zones, 'v'), times);
ok(sg.segs.length === 8 && sg.notOnBar === 0 && sg.segs.every((x) => x.data[0].time * 1000 >= x.line.confirmedAt && x.data[0].time >= t915), 'every edge starts on today\'s first bar at/after its confirmedAt — none painted over the earlier day');
ok(sg.segs.filter((x) => /ORB/.test(x.line.title)).every((x) => x.data[0].time === t915 + 300), 'ORB zones (confirmed 09:18) start on the 09:20 bar, not the 09:15 bar');
ok(sg.segs.every((x) => x.data[x.data.length - 1].time === times[times.length - 1] && x.data.every((d) => d.value === x.line.price)), 'each edge is flat at the payload price up to the last bar shown');
const sgIn = P.hlSegments(P.hlLines(dr.zones, 'v'), times.slice(0, 76));                                  // last bar = today 09:15 (ORB confirmed inside it)
ok(sgIn.notOnBar === 2 && sgIn.segs.every((x) => !/ORB/.test(x.line.title)), 'a zone confirmed inside the last bar is not drawn yet (2 ORB zones counted, said in the info line)');
ok(/PK\.hlSegments\(PK\.hlLines\(hd\.zones, P\.violet\), bars\.map/.test(chartSrc) && !/hlLines\([^)]*\)\.forEach\(function \(pl\) \{ c\.createPriceLine/.test(chartSrc), 'drawer draws High-Low edges as segments from confirmedAt, not full-width price lines');
// INFO ONLY badge from the payload
ok(P.hlVerdict(HL) === HL.verdict && /PF 0\.58/.test(P.hlVerdict(HL)) && /random 0\.57/.test(P.hlVerdict(HL)), 'badge text = payload verdict "' + HL.verdict + '"');
const alt = JSON.parse(JSON.stringify(HL)); alt.verdict = 'INFO ONLY — backtest PF 0.61 = luck (random 0.60)';
ok(P.hlVerdict(alt) === alt.verdict, 'a different verdict in the payload → a different badge (not hardcoded)');
const noV = JSON.parse(JSON.stringify(HL)); delete noV.verdict;
ok(P.hlVerdict(noV) === 'INFO ONLY — backtest PF 0.58 vs random 0.57', 'no verdict string → built from the payload backtest numbers');
ok(/no backtest verdict/.test(P.hlVerdict({ ok: true })), 'no verdict and no numbers → says so (never invents PF)');
ok(/n 720/.test(P.hlBadgeTitle(HL)) && /2026-04-10\.\.2026-10-09/.test(P.hlBadgeTitle(HL)), 'badge tooltip: n 720 and the window, from the payload');
const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
const packSrc = read('public/js/autochart-pack.js');
ok(!/0\.5[78]/.test(strip(packSrc)) && !/0\.5[78]/.test(strip(chartSrc)), 'PF 0.58 / 0.57 never appear in executable code — only in comments');
ok(/id="uicHlBadge"/.test(P.barHtml(esc)), 'bar carries the INFO ONLY badge slot');
ok(/ST\.pack\.hlzones && avail\.hlzones\.enabled/.test(chartSrc) && /hb\.textContent = PK\.hlVerdict\(H\)/.test(chartSrc) && /hb\.hidden = true/.test(chartSrc), 'drawer: badge shown with the payload verdict while the layer is on, hidden otherwise');
ok(/PK\.hlDrawable\(H, \(bars\[bars\.length - 1\]\.time \+ tfSec\(ST\.tf\)\) \* 1000\)/.test(chartSrc), 'drawer cut = close of the last bar SHOWN (As-of cut included)');
ok(/\/api\/highlow\/zones\?symbol=/.test(chartSrc) && /&day=/.test(chartSrc), 'drawer asks /api/highlow/zones for the day of the last bar shown');
const lgH = P.legendHtml({ hlzones: true }, { violet: 'v' });
ok(/High-Low zone edge/.test(lgH) && /High-Low single level/.test(lgH), 'legend entry for High-Low zones');
ok(!/telegram/i.test(packSrc) && !/\bside\s*:/.test(strip(packSrc)), 'no Telegram, no side field in the pack module');

console.log(`ui-autochart: ${pass} passed`);
