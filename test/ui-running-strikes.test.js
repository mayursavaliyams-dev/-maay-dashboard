/**
 * ui-running-strikes — T182 (owner order 2026-10-13): the "RUNNING STRIKES" filter on /watchlists.html.
 * Run: node test/ui-running-strikes.test.js        docs/233 §T182
 *
 * @test:unit @test:regression
 *
 * presets filter (and combine / exclude) correctly · sort by Run Score high → low · the 11 columns · full Dhan-style
 * contract name · INFO_ONLY + FIXTURE badges · null → "—" · booleans ✓/✗ with screen-reader text · row click →
 * openChart on the PREMIUM with EMA 9 / 21 + VWAP (and the drawer computes a premium VWAP) · ↗ Broker present ·
 * phone cards · live cadence per closed candle · no silent catch · GET only.
 * T210: live preferred; ok-empty → why + sample WITH FIXTURE; error → sample WITH FIXTURE; fixture → live on the next poll
 * without reload; 'ws-trades' → WS chip; h5 LOG-ONLY note; 3-min cadence.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const eq = (a, b, m) => { assert.deepStrictEqual(plain(a), b, m + ' — got ' + JSON.stringify(a)); console.log('  ✓ ' + m); pass++; };
const PUB = path.join(__dirname, '..', 'public');
const read = (f) => fs.readFileSync(path.join(PUB, f), 'utf8');
const plain = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

console.log('ui-running-strikes (T182 Watchlist RUNNING STRIKES)');

const ctx = { console, setTimeout, clearTimeout, Date, JSON, Math }; ctx.window = ctx;
vm.createContext(ctx);
vm.runInContext(read('js/contract-name.js'), ctx, { filename: 'contract-name.js' });
vm.runInContext(read('js/running-strikes.js'), ctx, { filename: 'running-strikes.js' });
const RS = ctx.RunningStrikes;
const FIX = JSON.parse(read('js/fixtures/running-strikes.json'));
const rows = FIX.rows;
ok(RS && typeof RS.mount === 'function', 'window.RunningStrikes loads in a sandbox (no DOM at load time)');

// ── presets ───────────────────────────────────────────────────────────────
const ids = (sel) => RS.applyPresets(rows, sel).map((r) => r.securityId).sort();
const want = (f) => rows.filter(f).map((r) => r.securityId).sort();
eq(RS.PRESETS.map((p) => p.label), ['Running ≥ 7', 'Running ≥ 8 & Buying', 'Index only', 'Stocks only'], 'the four preset chips, English labels');
eq(ids([]), want(() => true), 'no preset = every row');
eq(ids(['r7']), want((r) => r.runScore >= 7), 'Running ≥ 7 → runScore ≥ 7 (−7.2 is not ≥ 7)');
eq(ids(['r8b']), want((r) => r.runScore >= 8 && r.flow === 'BUYING'), 'Running ≥ 8 & Buying → score ≥ 8 AND flow BUYING');
eq(ids(['idx']), want((r) => r.segment === 'INDEX'), 'Index only');
eq(ids(['stk']), want((r) => r.segment === 'STOCK'), 'Stocks only');
eq(ids(['r8b', 'stk']), want((r) => r.runScore >= 8 && r.flow === 'BUYING' && r.segment === 'STOCK'), 'score + segment presets combine (AND)');
eq(plain(RS.togglePreset(['r7'], 'r8b')), ['r8b'], 'picking ≥ 8 & Buying clears ≥ 7 (one score group)');
eq(plain(RS.togglePreset(['idx', 'r7'], 'stk')), ['r7', 'stk'], 'picking Stocks only clears Index only, keeps the score chip');
eq(plain(RS.togglePreset(['r7'], 'r7')), [], 'picking an active chip unpicks it');
eq(plain(RS.togglePreset(['r7'], 'nope')), ['r7'], 'an unknown id changes nothing');
eq(RS.applyPresets([{ runScore: null, flow: 'BUYING', segment: 'INDEX' }], ['r7']).length, 0, 'a missing score never passes a score preset');
eq(RS.applyPresets([{ runScore: 9 }], ['idx']).length, 0, 'a missing segment is not guessed into Index only');

// ── sort ──────────────────────────────────────────────────────────────────
const sorted = RS.sortRows(rows.concat([{ securityId: 'x', runScore: null }])).map((r) => r.runScore);
eq(sorted, rows.map((r) => r.runScore).sort((a, b) => b - a).concat([null]), 'sorted by Run Score high → low, missing score last');
eq(RS.SORT_LABEL, 'Run Score ±', 'the table helper default sort column is "Run Score ±" (desc)');

// ── columns + cells ───────────────────────────────────────────────────────
eq(plain(RS.COLS), ['Contract', 'Run Score ±', 'Running since (min)', 'X from day low', 'R² 30m', 'EMA 9>21', 'Above VWAP', 'Flow', 'Spread %', 'Vol x', '↗ Broker'], 'the 11 owner columns, in order');
const c0 = RS.cells(rows[0]);
eq(c0.length, 11, 'a row renders 11 cells');
ok(/AMBUJACEM/.test(RS.cells(rows[2])[0]) && RS.contractText(rows[2]) === 'AMBUJACEM 27 OCT 2026 CE 280.00', 'contract name = contractName verbatim, full Dhan format');
const built = rows.find((r) => r.contractName === null);
eq(RS.contractText(built), 'NIFTY 19 OCT 2026 PE 24850.00', 'no contractName → built by the shared formatter (full format, 2 decimals)');
ok(/ag-ctr-cp ce/.test(c0[0]) && /ag-ctr-copy/.test(c0[0]) && !/ag-ctr-brk/.test(c0[0]), 'contract cell: CE chip + Copy (the Broker button sits in its own column)');
ok(/class="ag-ctrw rs-brkw"><button type="button" class="ag-ctr-brk"[^>]*data-copy="NIFTY 19 OCT 2026 CE 25200.00"[^>]*data-sid="40011"/.test(c0[10]), '↗ Broker column = the shared T176 button (exact name + securityId), inside .ag-ctrw');
ok(/\+8\.6/.test(c0[1]) && /rs-score up/.test(c0[1]), 'Run Score signed (+8.6)');
ok(/−7\.2/.test(RS.cells(rows.find((r) => r.runScore < 0))[1]), 'negative Run Score shown with a minus (−7.2)');
ok(/\+0\.8/.test(RS.cells(Object.assign({}, rows[0], { runScore: 9.4 }), 8.6)[1]), 'change since the previous candle shown (+0.8)');
eq([c0[2], c0[3], c0[4], c0[8], c0[9]], ['35', '2.41×', '0.93', '0.35%', '3.2×'], 'running since / X from day low / R² / spread % / vol x formatted');
ok(/✓/.test(c0[5]) && /rs-sr">yes</.test(c0[5]) && /aria-hidden="true">✓/.test(c0[5]), 'true → ✓ with "yes" for screen readers');
const tcs = RS.cells(rows.find((r) => r.underlying === 'TCS'));
ok(/✗/.test(tcs[6]) && /rs-sr">no</.test(tcs[6]), 'false → ✗ with "no" for screen readers');
ok(/>Buying</.test(c0[7]) && />Writing</.test(tcs[7]) && />Covering</.test(RS.cells(rows.find((r) => r.flow === 'COVERING'))[7]), 'flow labels Buying / Writing / Covering');
const nul = RS.cells(built), nul2 = RS.cells(rows.find((r) => r.underlying === 'ICICIPRULI')), sx = RS.cells(rows.find((r) => r.underlying === 'SENSEX'));
ok(/>—</.test(nul[2]) && />—</.test(nul[6]) && />—</.test(nul[9]) && />—</.test(nul2[4]) && />—</.test(nul2[8]) && />—</.test(sx[7]), 'null running since / above VWAP / vol x / R² / spread / flow → "—" (never 0)');
ok(!/>0(\.0+)?</.test(nul.join('') + nul2.join('')), 'no null is printed as 0');
ok(/&lt;img/.test(RS.cells(Object.assign({}, rows[0], { flow: '<img>' }))[7]), 'an unknown flow string is escaped');

// ── live S1 T183 shape (MAILBOX 18:3x, docs/255; live after the 18:17 restart) ──
const sc = RS.cells(Object.assign({}, rows[0], { flow: 'SHORT_COVERING' }))[7], lu = RS.cells(Object.assign({}, rows[0], { flow: 'LONG_UNWINDING' }))[7];
ok(/rs-flow-covering/.test(sc) && />Short covering</.test(sc), 'live SHORT_COVERING → "Short covering" (amber covering style)');
ok(/rs-flow-unwinding/.test(lu) && />Long unwinding</.test(lu) && /LONG_UNWINDING/.test(lu), 'live LONG_UNWINDING → "Long unwinding", tooltip keeps the server word');
ok(RS.asOfIso({ asOf: '2026-10-14T03:51:00.000Z', rows: [] }) === '2026-10-14T03:51:00.000Z', 'age from asOf when sent');
ok(RS.asOfIso({ rows: [{ candleCloseAt: '2026-10-14T03:48:00.000Z' }, { candleCloseAt: '2026-10-14T03:51:00.000Z' }] }) === '2026-10-14T03:51:00.000Z', 'no asOf → newest row candleCloseAt (the data\'s own time)');
ok(RS.asOfIso({ rows: [], n: 0 }) === null, 'no asOf and no rows → null (never "now")');
const RSSRC = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'running-strikes.js'), 'utf8');
ok(/!\(p\.rows \|\| \[\]\)\.length && p\.why/.test(RSSRC) && /'No running strikes yet — ' \+ p\.why/.test(RSSRC), 'live empty answer with no sample file → the server\'s why in the table, not "no asOf — not shown"');

// ── phone card ────────────────────────────────────────────────────────────
const card = RS.cardHtml(rows[0]);
ok(/NIFTY.*19 OCT 2026.*CE.*25200\.00/.test(card) && /Run Score/.test(card) && /35 min/.test(card) && /Buying/.test(card) && /ag-ctr-brk/.test(card), 'phone card: full contract name, Run Score, running since, flow, ↗ Broker');
const html = read('watchlists.html');
ok(/@media\(max-width:600px\)\{\.rs-tablebox\{display:none\}\.rs-cards\{display:block\}/.test(html), '≤ 600 px: the table hides and the cards show');
ok(/\.rs-tw\{overflow-x:auto;overflow-y:visible\}/.test(html) && !/#rs[A-Za-z]*\{[^}]*max-height/.test(html) && !/\.rs-[a-z-]+\{[^}]*overflow-y:(auto|scroll)/.test(html), 'no inner vertical scroller (only the wide table may scroll sideways)');

// ── row click → drawer on the premium ─────────────────────────────────────
const sp = plain(RS.chartSpec(rows[0], FIX));
eq(sp, { symbol: 'NIFTY', tf: '5', at: null, layers: 'ema9,ema21,vwap,vol', opts: { type: 'CE', strike: 25200, expiry: '2026-10-19', title: 'NIFTY 19 OCT 2026 CE 25200.00', source: 'running-strikes' } }, 'row → openChart(underlying, tf, null, "ema9,ema21,vwap,vol", {type, strike, expiry}) = the contract premium');
eq(RS.chartSpec({ underlying: 'X', optionType: 'XX', strike: 1 }, FIX), null, 'a row with no CE/PE opens no chart');
eq(RS.chartSpec(rows[0], { tfMin: 3 }).tf, '3', 'payload tfMin picks the drawer timeframe');
const js = read('js/running-strikes.js');
ok(/UIKit\.openChart\(sp\.symbol, sp\.tf, sp\.at, sp\.layers, sp\.opts\)/.test(js) && /rowChart: function \(tr\) \{[^}]*chartSpec\(r, S\.payload\)/.test(js), 'card / row click and the table helper rowChart both open UIKit.openChart with chartSpec');
// the drawer: VWAP of an option premium (generic, ui-chart.js)
const cctx = { console, window: null, location: { search: '', pathname: '/watchlists.html', hash: '' }, document: { head: null, querySelector: () => null, addEventListener() {} }, requestAnimationFrame: () => 0, Date, Math, JSON };
cctx.window = cctx; vm.createContext(cctx); vm.runInContext(read('js/ui-chart.js'), cctx, { filename: 'ui-chart.js' });
const vw = cctx.UIChart._vwapOf;
const t0 = Date.UTC(2026, 9, 13, 3, 45) / 1000;   // 09:15 IST
const bars = [{ time: t0, high: 12, low: 9, close: 9 }, { time: t0 + 300, high: 15, low: 12, close: 15 }, { time: t0 + 86400, high: 21, low: 21, close: 21 }];
const v = plain(vw(bars, [{ time: t0, value: 100 }, { time: t0 + 300, value: 300 }, { time: t0 + 86400, value: 50 }]));
eq(v.rows.map((r) => +r.value.toFixed(4)), [10, 13, 21], 'drawer _vwapOf: Σ(hlc3·vol)/Σvol, causal, resets each IST day');
const nv = plain(vw(bars, []));
ok(nv.noVol && nv.rows.length === 0, 'no volume → no VWAP line (never flat / zero)');
const ui = read('js/ui-chart.js');
ok(/if \(ST\.opts\.type && !daily\) \{[\s\S]{0,200}vwapOf\(all, m\.vol\)/.test(ui) && /VWAP \(premium\)/.test(ui) && !/VWAP: drawn on the underlying, not on an option contract/.test(ui), 'drawer draws the option premium VWAP (no more "not on an option contract")');

// ── badges, chips, fixture ────────────────────────────────────────────────
ok(/'<span class="tag rs-info" title="' \+ esc\(p\.rule/.test(js) && /p\.info \|\| 'INFO_ONLY'/.test(js), 'INFO_ONLY badge = payload.info, tooltip = the backend rule text');
ok(/rs-fixbadge[^']*'[^>]*>FIXTURE</.test(js.replace(/\\'/g, '')) || /FIXTURE<\/span>/.test(js), 'FIXTURE badge markup present');
ok(/S\.fixture \? '<span class="tag no rs-fixbadge"/.test(js), 'FIXTURE badge shown whenever the rows come from the fixture');
ok(/'No running strikes yet — '/.test(js) && /'Live data unavailable — '/.test(js) && /fixture=1/.test(js), 'T210: fixture only on an empty or failed live answer, or with ?fixture=1');
ok(FIX.fixture === true && FIX.info === 'INFO_ONLY' && FIX.rows.length >= 8, 'fixture file is marked fixture:true, INFO_ONLY, 9 rows');
ok(/BarsChip\.of\(bp\)/.test(js) && /AgeChip\.describe\(\{ computedAt:/.test(js), 'bars chip (T141) from the payload, age chip (T143) from asOf');
ok(/state === 'noage'/.test(js), 'an answer with no asOf is not shown (age unknown)');

// ── live cadence ──────────────────────────────────────────────────────────
const cc = Date.UTC(2026, 9, 13, 5, 0);
eq(RS.nextDelay({ candleCloseAt: new Date(cc).toISOString(), tfMin: 5 }, cc + 10000), 5 * 60000 + 4000 - 10000, 'next GET = candleCloseAt + tf + 4 s');
eq(RS.nextDelay({ nextCandleCloseAt: cc + 60000 }, cc), 64000, 'payload nextCandleCloseAt wins');
eq(RS.nextDelay({ rows: [{ candleCloseAt: cc }], tfMin: 1 }, cc + 30000), 34000, 'row candleCloseAt used when the top level has none');
eq(RS.nextDelay({ candleCloseAt: cc, tfMin: 5 }, cc + 3600000), 120000, 'last candle long gone (market closed) → every 2 min');
eq(RS.nextDelay(null, cc, true), 60000, '?fixture=1 (forced sample) → re-read each minute');
const at0916 = Date.UTC(2026, 9, 14, 3, 46, 30);   // 09:16:30 IST
eq(RS.nextDelay({ ok: true, rows: [], bars: 'ws-trades', why: 'x' }, at0916), 94000, 'T210: live answer with no candle time → the next 3-min close (09:18:00 IST) + 4 s');
eq(RS.nextDelay({}, Date.UTC(2026, 9, 14, 3, 48, 2)), 5000, 'just after a 3-min close (09:18:02) → GET at close + 4 s (floor 5 s), not a full candle later');
eq(RS.nextDelay({ candleCloseAt: Date.UTC(2026, 9, 14, 3, 51) }, Date.UTC(2026, 9, 14, 3, 52)), 3 * 60000 + 4000 - 60000, 'candleCloseAt with no tfMin → 3-min candles (close + 3 min + 4 s)');
ok(/if \(!S\.prefs\.on \|\| document\.hidden\) return;/.test(js) && /visibilitychange/.test(js), 'no GET while the tab is hidden; one GET on return');
ok(/m\.tr\.cells\[i\]\.innerHTML = h/.test(js) && !/tbody\.innerHTML = rows/.test(js), 'rows update in place, cell by cell (no rebuild)');

// ── page wiring + rules ───────────────────────────────────────────────────
ok(/id="rsToggle"[^>]*aria-pressed[^>]*>RUNNING STRIKES</.test(html), 'toggle button "RUNNING STRIKES" with aria-pressed');
const head = html.slice(0, html.indexOf('</head>'));
ok(/<script src="\/js\/contract-name\.js\?v=\d{8}[a-z]?"><\/script>/.test(head), 'contract-name.js loads in <head> (formatter + broker prefetch)');
const order = ['/js/ui-kit.js', '/js/ui-chart.js', '/js/bars-chip.js', '/js/age-chip.js', '/js/running-strikes.js', 'RunningStrikes.mount()'].map((s) => html.indexOf(s));
ok(order.every((x, i) => x > 0 && (i === 0 || x > order[i - 1])), 'scripts load in order, then RunningStrikes.mount()');
ok(/try \{ var o = JSON\.parse\(root\.localStorage/.test(js) && /catch \(e\) \{ agCatch\('running-strikes\.prefs\.write'/.test(js), 'choices remembered in localStorage with try/catch → agCatch');
ok(!/catch\s*\(\w*\)\s*\{\s*\}/.test(js) && !/\.catch\(function \(\) \{\s*\}\)/.test(js), 'no silent catch in running-strikes.js');
ok(!/method:\s*['"](POST|PUT|PATCH|DELETE)/i.test(js), 'GET only');
ok(!/telegram/i.test(js + html.slice(html.indexOf('rsCard'), html.indexOf('</section>'))), 'Telegram never rendered');
ok(!/\b(BUY|SELL) (CE|PE|CALL|PUT)\b|\bbuy (the )?(call|put)\b/i.test(js), 'no CALL/PUT advice text');

// ── T210: live first; FIXTURE only on an empty or failed live answer; switch to live without reload ──
const LIVE_EMPTY = { ok: true, info: 'INFO_ONLY', rows: [], n: 0, slot: null, bars: 'ws-trades', why: 'no closed 3-min candle evaluated yet today (market closed, the feed not live, or the bot started after the close)',
  h5: { hypothesis: 'H5', info: 'LOG-ONLY', rule: 'runScore ≥ 7 → hit = a FINAL 1-min close ≥ 2× entry before one ≤ −30% (EOD = miss)', events: { opened: 0, resolved: 0 }, verdict: 'PENDING', why: '0 of 30 resolved events — judged at n ≥ 30' } };
const LIVE_ROWS = { ok: true, info: 'INFO_ONLY', bars: 'ws-trades', asOf: '2026-10-14T03:48:05.000Z', rule: 'live rule text', n: 2, h5: LIVE_EMPTY.h5,
  rows: [{ contractName: 'NIFTY 20 OCT 2026 CE 25300.00', securityId: 50001, underlying: 'NIFTY', expiry: '2026-10-20', strike: 25300, optionType: 'CE', segment: 'INDEX', runScore: 7.4, runningSinceMin: 9, flow: 'BUYING', candleCloseAt: '2026-10-14T03:48:00.000Z' },
         { contractName: 'TCS 27 OCT 2026 PE 3000.00', securityId: 50002, underlying: 'TCS', expiry: '2026-10-27', strike: 3000, optionType: 'PE', segment: 'STOCK', runScore: -6.1, runningSinceMin: 3, flow: 'WRITING', candleCloseAt: '2026-10-14T03:48:00.000Z' }] };
function fakeEl(tag, id) {
  const e = { tag, id, attrs: {}, children: [], parentNode: null, _html: '', textContent: '', className: '', hidden: false, cells: [], L: {} };
  e.classList = { set: new Set(), add(c) { this.set.add(c); }, remove(c) { this.set.delete(c); }, toggle(c, on) { if (on) this.set.add(c); else this.set.delete(c); }, contains(c) { return this.set.has(c); } };
  Object.defineProperty(e, 'innerHTML', { get() { return e._html; }, set(v) {
    e._html = String(v); e.children.forEach((k) => { k.parentNode = null; }); e.children = [];
    if (tag === 'tr') e.cells = [...e._html.matchAll(/<td class="rs-c\d+">([\s\S]*?)<\/td>/g)].map((m) => ({ innerHTML: m[1], classList: { add() {} } }));
  } });
  e.setAttribute = (k, v) => { e.attrs[k] = String(v); };
  e.getAttribute = (k) => (k in e.attrs ? e.attrs[k] : null);
  e.hasAttribute = (k) => k in e.attrs;
  e.appendChild = (k) => { if (k.parentNode) k.parentNode.removeChild(k); k.parentNode = e; e.children.push(k); return k; };
  e.removeChild = (k) => { e.children = e.children.filter((x) => x !== k); k.parentNode = null; return k; };
  e.insertAdjacentHTML = (pos, h) => { const k = fakeEl('div'); k._html = h; k.parentNode = e; e.children.push(k); };
  e.addEventListener = (t, fn) => { (e.L[t] = e.L[t] || []).push(fn); };
  e.querySelectorAll = () => [];
  return e;
}
async function mountWith(api) {
  const els = {}, timers = [];
  const doc = { hidden: false, getElementById: (id) => els[id] || (els[id] = fakeEl(id === 'rsRows' ? 'tbody' : 'div', id)), createElement: (t) => fakeEl(t), addEventListener() {} };
  const mctx = { console, Date, JSON, Math, Object, Array, String, Number, isFinite, Promise, document: doc, location: { search: '' },
    setTimeout: (fn, ms) => { timers.push(ms); return timers.length; }, clearTimeout() {}, setInterval() { return 0; }, encodeURIComponent,
    localStorage: { getItem: () => null, setItem() {} }, agCatch: (t, e, w) => { mctx.caught.push(t); } };
  mctx.caught = []; mctx.window = mctx;
  mctx.fetch = (u) => { const r = u === '/js/fixtures/running-strikes.json' ? { s: 200, j: FIX } : api.current(u); if (r instanceof Error) return Promise.reject(r); return Promise.resolve({ status: r.s, text: () => Promise.resolve(typeof r.j === 'string' ? r.j : JSON.stringify(r.j)) }); };
  vm.createContext(mctx);
  ['js/contract-name.js', 'js/bars-chip.js', 'js/age-chip.js', 'js/running-strikes.js'].forEach((p) => vm.runInContext(read(p), mctx, { filename: p }));
  const P = mctx.RunningStrikes.mount();
  for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r));
  const rowsIn = () => els.rsRows.children.filter((c) => c.hasAttribute('data-k')).map((c) => c.getAttribute('data-k'));
  return { P, S: P.state, els, timers, rowsIn, ctx: mctx, again: async () => { await P.tick(); for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); } };
}
(async () => {
  // live rows → live, no FIXTURE
  const A = { current: () => ({ s: 200, j: LIVE_ROWS }) };
  const M1 = await mountWith(A);
  ok(M1.S.fixture === false && M1.els.rsFix.innerHTML === '' && M1.rowsIn().length === 2, 'live rows → rendered live (2 rows), no FIXTURE badge');
  ok(M1.els.rsNote.textContent === '' && /WS/.test(M1.els.rsBars.innerHTML) && /live rule text/.test(M1.els.rsRule.innerHTML), 'live: no why/error note; bars "ws-trades" → WS chip; the server rule');
  // ok-empty → why on top + fixture rows WITH the badge
  A.current = () => ({ s: 200, j: LIVE_EMPTY });
  const M2 = await mountWith(A);
  ok(M2.S.fixture === true && /FIXTURE/.test(M2.els.rsFix.innerHTML) && M2.rowsIn().length === FIX.rows.length, 'ok + rows [] → the sample rows WITH the FIXTURE badge');
  ok(M2.els.rsNote.textContent.indexOf('No running strikes yet — ' + LIVE_EMPTY.why) === 0 && /rs-why/.test(M2.els.rsNote.className) && !/bad/.test(M2.els.rsNote.className), 'ok-empty: the backend why shown plainly above the rows ("No running strikes yet — <why>")');
  ok(/SAMPLE rows \(FIXTURE\)/.test(M2.els.rsNote.textContent), 'the note says the rows below are sample rows');
  ok(/WS/.test(M2.els.rsBars.innerHTML) && !/SAMPLED/.test(M2.els.rsBars.innerHTML), 'bars chip comes from the LIVE payload (ws-trades → WS), not the sample file');
  ok(/H5 LOG-ONLY/.test(M2.els.rsH5.innerHTML) && /PENDING/.test(M2.els.rsH5.innerHTML) && /0 of 30 resolved/.test(M2.els.rsH5.innerHTML) && /not a signal/.test(M2.els.rsH5.innerHTML), 'h5 block → small LOG-ONLY note with the payload text (rule, verdict, why)');
  ok(M2.timers.some((ms) => ms >= 5000 && ms <= 184000 && ms !== 60000), 'sample shown because live is empty → next GET timed to the next 3-min close (not the 1-min fixture cadence)');
  // switch fixture → live on the next poll, no reload
  A.current = () => ({ s: 200, j: LIVE_ROWS });
  await M2.again();
  ok(M2.S.fixture === false && M2.els.rsFix.innerHTML === '' && M2.els.rsNote.textContent === '', 'next poll with live rows → FIXTURE badge and why dropped, same page (no reload)');
  eq(M2.rowsIn().sort(), ['sid:50001', 'sid:50002'], 'the sample rows are gone; only the live rows remain');
  ok(!/<small class="rs-d"/.test(M2.els.rsRows.children.map((c) => c._html).join('')), 'no fake "change since previous candle" across sample → live');
  // live rows shown, then a failed poll → keep the live rows, not the sample
  A.current = () => ({ s: 500, j: { ok: false, error: 'boom' } });
  await M2.again();
  ok(M2.S.fixture === false && M2.rowsIn().length === 2 && /^Not updated: boom/.test(M2.els.rsNote.textContent) && /bad/.test(M2.els.rsNote.className), 'after live rows, an error keeps the last live rows ("Not updated: …"), never swaps in samples');
  // error from the start → error on top + fixture WITH badge
  const M3 = await mountWith({ current: () => ({ s: 500, j: { ok: false, error: 'chain cache cold' } }) });
  ok(M3.S.fixture === true && /FIXTURE/.test(M3.els.rsFix.innerHTML) && M3.rowsIn().length === FIX.rows.length, 'error (HTTP 500) → the sample rows WITH the FIXTURE badge');
  ok(/^Live data unavailable — chain cache cold/.test(M3.els.rsNote.textContent) && /bad/.test(M3.els.rsNote.className), 'error text shown above the rows');
  const M4 = await mountWith({ current: () => new Error('offline') });
  ok(M4.S.fixture === true && /could not reach the server: offline/.test(M4.els.rsNote.textContent) && M4.ctx.caught.indexOf('running-strikes.load') >= 0, 'network error → sample WITH badge + the error, logged through agCatch');
  const M5 = await mountWith({ current: () => ({ s: 404, j: { ok: false } }) });
  ok(M5.S.fixture === true && /HTTP 404/.test(M5.els.rsNote.textContent), '404 → sample WITH badge + "HTTP 404"');
  // error → live on the next poll
  M3.P; const A3 = { current: () => ({ s: 500, j: { ok: false, error: 'x' } }) }; const M6 = await mountWith(A3);
  A3.current = () => ({ s: 200, j: LIVE_ROWS }); await M6.again();
  ok(M6.S.fixture === false && M6.els.rsFix.innerHTML === '' && M6.rowsIn().length === 2, 'error → live rows on the next poll, badge dropped, no reload');
  eq(RS.h5Html(null), '', 'no h5 in the payload → nothing shown');
  ok(/&lt;b&gt;/.test(RS.h5Html({ rule: '<b>', verdict: 'PENDING' })), 'h5 text escaped');
  console.log(`\n${pass} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });

