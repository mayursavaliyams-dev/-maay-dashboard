/**
 * ui-fo-live — T229 (S1 MAILBOX 2026-10-14 15:4x): the "F&O LIVE" list on /watchlists.html.
 * Run: node test/ui-fo-live.test.js        docs/233 §T229 · backend docs/259
 *
 * @test:unit @test:regression
 *
 * 15 columns · null → "—" (never 0) · sign / side / emaStack / score as sent (no page direction) · side INFO_ONLY ·
 * owner-format contract names with Copy + ↗ Broker · filters (AND, one per group) + search · sort by Score ·
 * delta merge changes only the fields sent · WS hello/delta + ?since= poll fallback · no silent catch · GET only.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const eq = (a, b, m) => { assert.deepStrictEqual(JSON.parse(JSON.stringify(a)), b, m + ' — got ' + JSON.stringify(a)); console.log('  ✓ ' + m); pass++; };
const PUB = path.join(__dirname, '..', 'public');
const read = (f) => fs.readFileSync(path.join(PUB, f), 'utf8');

console.log('ui-fo-live (T229 Watchlist F&O LIVE)');

const ctx = { console, setTimeout, clearTimeout, Date, JSON, Math }; ctx.window = ctx;
vm.createContext(ctx);
vm.runInContext(read('js/contract-name.js'), ctx, { filename: 'contract-name.js' });
vm.runInContext(read('js/fo-live.js'), ctx, { filename: 'fo-live.js' });
const FL = ctx.FoLive;
const FIX = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'ui-fo-live-2026-10-14.json'), 'utf8'));
const rows = FIX.rows;
const by = (s) => rows.find((r) => r.symbol === s);
ok(FL && typeof FL.mount === 'function', 'window.FoLive loads in a sandbox (no DOM at load time)');
ok(rows.length >= 6, 'fixture = trimmed live answer (' + rows.length + ' rows)');

// ── columns + cells ───────────────────────────────────────────────────────
eq(FL.COLS.length, 15, '15 columns');
const c = FL.cells(by('BIOCON'));
eq(c.length, 15, 'cells() gives one cell per column');
const strip = (h) => String(h).replace(/<[^>]+>/g, '');
ok(/BIOCON \d+ [A-Z]{3} \d{4} CE [\d.]+/.test(strip(c[6])) && /ag-ctr-brk/.test(c[6]) && /ag-ctr-copy/.test(c[6]), 'ATM CE in the owner format with Copy + ↗ Broker buttons');
ok(/ PE /.test(strip(c[7])), 'ATM PE in the owner format');
ok(/fl-call/.test(c[10]) && /INFO_ONLY/.test(c[10]), 'side CALL shown as sent, tooltip INFO_ONLY — not a trade');
eq(strip(FL.cells(by('CUMMINSIND'))[10]), 'PUT', 'side PUT as sent');
eq(strip(FL.cells(by('ABB'))[11]), 'MIXED', 'emaStack as sent');
eq(strip(FL.cells(by('ABB'))[9]), by('ABB').sign, 'sign as sent (no page direction)');

// null → "—", never 0
const nul = Object.assign({}, by('ABB'), { ltp: null, chgPct: null, dayLow: null, dayHigh: null, volVsAvg20: null, futOiChgPct: null, atmCE: null, atmPE: null,
  scannerScore: null, sign: null, side: null, emaStack: null, runningStrikesCount: null, resultDate: null, banFlag: null });
const nc = FL.cells(nul);
ok(nc.slice(1).every((h) => strip(h) === '—'), 'every null field → "—" (14 of 14, never 0)');
eq(strip(FL.cells(Object.assign({}, nul, { chgPct: 0 }))[2]), '0.00 %', 'a real 0 stays 0 (only null is "—")');
eq(strip(FL.cells(Object.assign({}, nul, { chgPct: -1.5 }))[2]), '−1.50 %', 'negative change with a real minus sign');
eq(strip(FL.cells(by('AMBUJACEM'))[14]), 'BAN', 'banFlag true → BAN');
eq(strip(FL.cells(by('ABB'))[14]), 'no', 'banFlag false → no');
// T230 (live 10-21): applyChanged rewrites a td only when td.innerHTML !== cells()[i]; the browser re-serialises a raw "&"
// as "&amp;", so a raw "&" made that cell rewrite + flash on every delta with nothing changed → no raw "&" in any cell
const rawAmp = /&(?!amp;|lt;|gt;|quot;|#\d+;)/;
const ampBad = [];
rows.concat([Object.assign({}, by('ABB'), { banFlag: true }), nul]).forEach((r) => FL.cells(r).forEach((h, i) => { if (rawAmp.test(h)) ampBad.push(r.symbol + ' col ' + i); }));
ok(ampBad.length === 0, 'T230: no raw "&" in any cell (browser re-serialisation = a flash on every delta) ' + ampBad.slice(0, 3).join(', '));
ok(/next · 2026-10-15/.test(strip(FL.cells(by('360ONE'))[13])), 'resultDate → "when · date" as sent');
ok(/&lt;x&gt;/.test(FL.rowHtml(Object.assign({}, nul, { symbol: '<x>' }))), 'symbol escaped');

// ── filters + search + sort ───────────────────────────────────────────────
const syms = (rs) => rs.map((r) => r.symbol).sort();
eq(syms(FL.applyFilters(rows, ['call'])), ['BIOCON'], 'CALL side filter');
eq(syms(FL.applyFilters(rows, ['ban'])), ['AMBUJACEM'], 'In ban filter');
eq(syms(FL.applyFilters(rows, ['res'])), syms(rows.filter((r) => r.resultDate)), 'Results filter');
eq(syms(FL.applyFilters(rows, ['s7', 'put'])), ['CUMMINSIND'], 'filters combine (AND)');
eq(FL.toggleFilter(['call'], 'put'), ['put'], 'picking PUT clears CALL (same group)');
eq(FL.toggleFilter(['call', 's7'], 'call'), ['s7'], 'picking again unpicks');
eq(FL.toggleFilter(['nope'], 's7'), ['s7'], 'unknown ids dropped');
eq(syms(FL.applyFilters(rows, [], 'cum')), ['CUMMINSIND'], 'search is case-free on symbol');
const sorted = FL.sortRows(rows).map((r) => r.scannerScore);
ok(sorted[0] === 9 && sorted[sorted.length - 1] === null, 'sort by Score high → low, null last');

// ── delta merge ───────────────────────────────────────────────────────────
const map = {};
eq(FL.mergeRows(map, rows).length, rows.length, 'hello: every row added');
eq(FL.mergeRows(map, [{ symbol: 'ABB', ltp: 7010, updatedAt: 'x' }]), ['ABB'], 'delta: changed symbol reported');
ok(map.ABB.ltp === 7010 && map.ABB.atmCE === by('ABB').atmCE, 'delta changes only the fields it carries');
eq(FL.mergeRows(map, [{ symbol: 'ABB', ltp: 7010, updatedAt: 'x' }]), [], 'same values → no change');
eq(FL.mergeRows(map, [{ symbol: 'NEWCO', ltp: 1 }]), ['NEWCO'], 'a new symbol in a delta is added');

// ── T240: "base = bhav <day>" from refs.lastBhav (label only) ─────────────
eq(FL.prevWeekday('2026-10-14'), '2026-10-13', 'prevWeekday: Wed → Tue');
eq(FL.prevWeekday('2026-10-12'), '2026-10-09', 'prevWeekday: Mon → Fri (weekend skipped)');
eq(FL.prevWeekday('bad'), null, 'prevWeekday: bad day → null');
const live = FL.bhavBase(FIX.refs, FIX.universe.day);
eq([FIX.refs.lastBhav, FIX.universe.day], ['eq-20261012.csv.gz', '2026-10-14'], 'fixture = live answer with lastBhav 2 days old');
eq(live.day, '2026-10-12', 'day read from the file name as sent');
ok(live.stale === true && /2-day change/.test(live.text) && /base = bhav 2026-10-12/.test(live.text), 'older than the previous weekday → stale, "(2-day change)"');
ok(/eq-20261012\.csv\.gz/.test(live.tip) && /2026-10-13/.test(live.tip) && /holidays not checked/.test(live.tip), 'tooltip names the file, the expected day and the holiday caveat');
const fresh = FL.bhavBase({ lastBhav: 'eq-20261009.csv.gz' }, '2026-10-12');
ok(fresh.stale === false && fresh.text === 'base = bhav 2026-10-09', 'Friday bhav on a Monday session → not stale, plain label');
const none = FL.bhavBase(null, '2026-10-14');
ok(none.day === null && none.stale === null && none.text === 'base = bhav —' && /not sent/.test(none.tip), 'no refs → "—" + "not sent", never a guessed day');
const noDay = FL.bhavBase({ lastBhav: 'eq-20261013.csv.gz' }, null);
ok(noDay.stale === null && /session day unknown/.test(noDay.tip), 'no session day → stale unknown, not amber');
ok(/id="flBase"[^>]*hidden/.test(read('watchlists.html')) && /\.tag\.no\{/.test(read('watchlists.html')), 'page: base chip (hidden until data) + amber .tag.no style');
ok(/S\.refs = p\.refs/.test(read('js/fo-live.js')) && /classList\.toggle\('no', !!\(b && b\.stale\)\)/.test(read('js/fo-live.js')), 'refs taken from every answer; amber only when stale is true');

// ── T243: refs refresh while the WebSocket is live + T236 null chgPct after the close ──
const js243 = read('js/fo-live.js');
eq(FL.REFS_SEC, 300, 'refs / universe re-read every 300 s while the socket is live');
ok(/setInterval\(function \(\) \{ if \(!document\.hidden && S\.prefs\.on && S\.wsLive\) load\(S\.ts\); \}, REFS_SEC \* 1000\)/.test(js243),
  'socket live + tab visible → one GET ?since=<last ts> (WS deltas carry no refs, S1 T237 bhav lands mid-day)');
ok(/if \(p\.universe\) S\.universe = p\.universe;/.test(js243) && /S\.refs = p\.refs/.test(js243), 'a ?since= answer replaces refs + universe → the chip follows');
const m243 = {};
FL.mergeRows(m243, [Object.assign({}, by('ABB'), { chgPct: 0, prevClose: by('ABB').ltp })]);
eq(FL.mergeRows(m243, [{ symbol: 'ABB', chgPct: null, prevClose: null, updatedAt: 'y' }]), ['ABB'], 'T236 delta chgPct 0 → null is a change (not skipped)');
ok(m243.ABB.chgPct === null && strip(FL.cells(m243.ABB)[2]) === '—', 'after the T236 fix a null chgPct shows "—", never the old 0.00 %');

// ── page wiring (static) ──────────────────────────────────────────────────
const html = read('watchlists.html'), js = read('js/fo-live.js');
ok(/id="flToggle"/.test(html) && /id="flCard"[^>]*hidden/.test(html), 'F&O LIVE toggle + card (hidden until on)');
ok(/js\/fo-live\.js\?v=/.test(html) && /FoLive\.mount\(\)/.test(html), 'script loaded after contract-name.js and mounted');
ok(html.indexOf('contract-name.js') < html.indexOf('fo-live.js'), 'contract-name.js before fo-live.js');
ok(/\/ws\/watchlist-fo/.test(js) && /type === 'hello'/.test(js) && /type === 'delta'/.test(js), 'WS hello + delta handled');
ok(/'\?since='/.test(js) && /pollFallbackSec/.test(js), 'poll fallback with ?since= at the server cadence');
ok(!/method\s*:\s*['"](POST|PUT|DELETE|PATCH)/i.test(js), 'GET only');
ok(!/catch\s*\(\s*\w*\s*\)\s*\{\s*\}/.test(js), 'no silent catch');
ok(!/telegram/i.test(js + html.slice(html.indexOf('flCard'), html.indexOf('T182 RUNNING'))), 'no Telegram');
ok(/\.note\{[^}]*display:none/.test(html) && /flCards/.test(html) && /@media\(max-width:600px\)\{\.rs-tablebox\{display:none\}\.rs-cards\{display:block\}/.test(html), 'phone ≤ 600 px: cards instead of the table');

console.log('ui-fo-live: ' + pass + ' passed');
