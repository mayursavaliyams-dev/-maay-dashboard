/**
 * ui-qa — static ratchet for UI Steps 3, 5, 8, 9, 10 (docs/232-UI-UPGRADE-REPORT.md).
 * Run: node test/ui-qa.test.js
 *
 * @test:regression @test:unit
 *
 * Source-level checks only (no browser in npm test). The browser half — page loads, console errors, deep links,
 * first paint, JS weight, accessibility audits — is test/ui-smoke-headless.js, run by hand against the bot.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const PUB = path.join(__dirname, '..', 'public');
const read = (f) => fs.readFileSync(path.join(PUB, f), 'utf8');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const inline = (html) => [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);

console.log('ui-qa (home, alert center, help, performance, QA gates)');

const kit = read('js/ui-kit.js'), help = read('js/ui-help.js'), table = read('js/ui-table.js'), chart = read('js/ui-chart.js');
const home = read('home.html'), alerts = read('alerts.html'), glossary = read('glossary.html'), rail = read('js/rail.js');
const css = read('css/app.css'), tokens = read('css/tokens.css');

// ── every v2 page and every UI script parses ────────────────────────────────
const v2 = fs.readdirSync(PUB).filter((f) => f.endsWith('.html') && /<html[^>]*data-ui="v2"/.test(read(f).slice(0, 600)));
let bad = [];
for (const f of v2) inline(read(f)).forEach((src, i) => { try { new vm.Script(src, { filename: f + '#' + i }); } catch (e) { bad.push(f + '#' + i + ': ' + e.message); } });
ok(v2.length >= 50 && bad.length === 0, `${v2.length} v2 pages: every inline script parses${bad.length ? ' — ' + bad.join('; ') : ''}`);
for (const f of ['ui-kit.js', 'ui-help.js', 'ui-table.js', 'ui-chart.js', 'ticker.js']) {
  let err = null; try { new vm.Script(read('js/' + f), { filename: f }); } catch (e) { err = e.message; }
  ok(!err, `js/${f} parses${err ? ': ' + err : ''}`);
}
const kitVers = v2.map((f) => (/\/js\/ui-kit\.js\?v=(\d{8}[a-z]?)"/.exec(read(f)) || [])[1]);
ok(kitVers.every((v) => v && v === kitVers[0]), `every v2 page loads the same ui-kit.js version (cache cannot mix old and new kit): ${[...new Set(kitVers)].join(', ')}`);

// ── Step 3: home ────────────────────────────────────────────────────────────
ok(!/coming in Step 3|Placeholder only/.test(home), 'home.html is no longer the placeholder');
const cards = ['cMarket', 'cSignals', 'cHits', 'cNews', 'cBuzz', 'cHealth', 'cPaper', 'cRisk', 'cEvents'];
ok(cards.every((c) => new RegExp('id="' + c + '"').test(home)), 'home has the nine cards (market, signals, 2X/5X, news, buzz, health, paper P&L, risk, events)');
const goLinks = [...home.matchAll(/<a class="go" href="([^"]+)"/g)].map((m) => m[1].split('?')[0].replace(/^\//, ''));
ok(goLinks.length >= 10 && goLinks.every((f) => fs.existsSync(path.join(PUB, f))), `every home card links to a page that exists (${goLinks.length} links)`);
const homeApis = [...new Set([...strip(inline(home).join('\n')).matchAll(/'\/api\/([a-z0-9\-/]+)/g)].map((m) => m[1].replace(/\/$/, '')))];
const allowed = ['indices', 'vix', 'stock-hl', 'iv-oi-ema/table', 'iv-oi-ema/boards/multiplier', 'news-diagram/days', 'news-report', 'buzz/view', 'ops/health', 'signal-paper/status', 'risk', 'results-watch', 'catalyst-calendar', 'move-watch', 'alerts-engine/stream', 'outlook/latest', 'boot-reasons', 'api-spend', 'paper/books', 'api-calls/today', 'big-move-watch'];  // big-move-watch: T257 (S1 T256 step 2, docs/261 §3, the Home card reads GET /api/big-move-watch)
const unknown = homeApis.filter((u) => !allowed.some((a) => u === a || u.indexOf(a + '/') === 0 || u.indexOf(a + '?') === 0 || u === a.split('/')[0]));
ok(unknown.length === 0, `home reads only existing endpoints (${homeApis.join(', ')})${unknown.length ? ' — unexpected: ' + unknown.join(', ') : ''}`);
ok(/badge\('info_only'/.test(home) && /docs\/218/.test(home), 'top signals carry INFO_ONLY with the Phase-4 reason (docs/218)');
ok(/No CALL \/ PUT passed every gate/.test(home), 'home shows WAIT rows, said so, when no CALL / PUT passed');
ok(/not the NSE advance\/decline/i.test(home + help), 'breadth is labelled for what it is (F&O stocks vs open, not NSE A/D)');
ok(/K\.poll\(loadAll, \{ open: 30000, closed: 120000 \}\)/.test(home), 'home polls 30 s in market hours / 2 min otherwise (UIKit.poll)');
ok(/\/ws\/news-diagram/.test(home) && /EventSource\('\/api\/alerts-engine\/stream'\)/.test(home), 'home is live through the news-diagram WebSocket and the alerts SSE');
ok(/K\.help\.tour\(STEPS, 'home'/.test(home) && (home.match(/\{ sel: '/g) || []).length === 5 && /Skip tour/.test(help), 'first-run tour: 5 steps, skippable, remembered (ag-tour-home)');
ok(/not_mounted/.test(home) && /F\.rs\(|F\.num\(|F\.pct\(/.test(home), 'home: 404 → "Backend not mounted", numbers through the null-safe formatter');
ok(!/placeOrder|\/api\/(order|trade\/place|execute)/i.test(strip(inline(home).join('\n'))), 'home has no order path');

// ── shared kit: toast, fmt, empty, poll, batch, help ────────────────────────
ok(/fmt: fmt, empty: empty, toast: toast, poll: poll, batch: batch, help: help/.test(kit), 'UIKit exposes fmt, empty, toast, poll, batch, help');
const kitSandbox = { window: {}, document: { documentElement: { getAttribute: () => null, setAttribute() {}, classList: { toggle() {}, add() {}, remove() {} }, style: { setProperty() {} } }, readyState: 'loading', addEventListener() {}, querySelectorAll: () => [], getElementById: () => null }, localStorage: { getItem: () => null, setItem() {} }, matchMedia: () => ({ matches: false }), location: { pathname: '/x', search: '', origin: 'http://x' }, URL, URLSearchParams, setTimeout, clearTimeout, setInterval, CustomEvent: function () {}, MutationObserver: function () { this.observe = () => {}; }, fetch: () => Promise.reject(new Error('no')) };
kitSandbox.window = kitSandbox;
vm.createContext(kitSandbox); vm.runInContext(read('js/ui-kit.js'), kitSandbox);
const U = kitSandbox.UIKit, F = U.fmt;
ok(F.num(null) === '—' && F.pct(undefined) === '—' && F.rs(NaN) === '—' && F.num(0) === '0', 'fmt: null / undefined / NaN → "—", a real 0 prints 0');
ok(F.pop(0.9993) === '≥99%' && F.pop(100) === '≥99%' && F.pop(0.42) === '42%' && F.pop(null) === '—', 'PoP is capped at "≥99%", never a bare 100%');
ok(/Market closed/.test(U.empty('closed')) && /needs 30 days/.test(U.empty('short', 30)) && /Backend not mounted/.test(U.empty('not_mounted')), 'empty states explain why: market closed, IV history short (needs N days), backend not mounted');
ok(/role="status"/.test(U.empty('no_rows')), 'empty states are announced (role=status)');
ok(U.badge('stale', U.staleText(240000)).indexOf('STALE 4m') > 0 && U.badge('no-such', 'TYPO').indexOf('TYPO') > 0, 'badges render fixture states (stale with age, unknown kind keeps its words)');
ok(/role', 'alert'\)|setAttribute\('role', 'alert'\)/.test(kit) && /\.uik-toasts\{position:fixed;top:/.test(css) && /@media \(max-width:600px\)\{\s*\/\* phone: a top sheet/.test(css), 'one toast: top-right on a desktop, a top sheet on a phone, P1 = role=alert');
ok(/document\.hidden/.test(kit.slice(kit.indexOf('function poll'), kit.indexOf('function batch'))), 'UIKit.poll skips while the tab is hidden');
ok(/gap = ms \|\| 250/.test(kit), 'UIKit.batch defaults to 250 ms (≤ 4 renders a second)');
ok(/\.uik-hidden \*,\.uik-hidden \*::before,\.uik-hidden \*::after\{animation-play-state:paused !important\}/.test(css) && /uik-hidden/.test(kit), 'animations pause while the tab is hidden');
ok(/lazyScript\('\/js\/ui-help\.js'/.test(kit), 'help + glossary script is loaded on first use (no new <script> tag on pages)');

// ── Step 5: alert center ────────────────────────────────────────────────────
for (const id of ['fPri', 'fTag', 'fRule', 'fSym', 'fQ', 'fFrom', 'fTo', 'fUnread', 'markRead', 'muteBtn', 'sndTest', 'fDay', 'tb', 'kpis', 'snd', 'save'])
  assert.ok(new RegExp('id="' + id + '"').test(alerts), 'alerts.html keeps / has #' + id);
ok(true, 'alerts.html: priority, [STOCK]/[INDEX], type, symbol, time range, unread filters + mark-read, mute, sound test (old IDs kept)');
ok(/<th>Outcome<\/th>/.test(alerts) && /alerts-engine\/summary\?day=/.test(alerts) && /SL hit/.test(alerts), 'Outcome column (max X, SL hit) from the existing summary API, "—" when none');
ok(alerts.includes(`<td class="tag">' + tagCell(a) + '</td>'`) && alerts.includes(`'[' + t + ']'`),'tag renders as [STOCK] / [INDEX] (T105: tagCell, "[—]" when the backend sends none)');
ok(/localStorage\.getItem\(readKey\(\)\)/.test(alerts) && /catch \(e\) \{ READ = \{\}; \}/.test(alerts), 'unread state in localStorage, wrapped in try/catch');
ok(/fetch\('\/api\/alerts-engine\/settings', \{ method: 'POST'/.test(alerts) && !fs.readFileSync(path.join(__dirname, '..', 'alerts-engine.js'), 'utf8').includes('docs/232'), 'mute goes through the existing settings API; alerts-engine.js untouched');
ok(/muteLottery/.test(alerts) && /no per-type mute/.test(alerts), 'mute says which lever it pulls (muteLottery, else the rule off)');
ok(/UIKit\.openChartLink\(a\.getAttribute\('href'\)/.test(alerts), '"candle ↗" opens the shared chart drawer at the alert candle');
ok(/UIKit\.toast\(/.test(alerts) && /UIKit\.batch\(function \(\) \{ kpis\(lastFeed\); drawLog\(\); \}, 250\)/.test(alerts), 'alerts use the shared toast; SSE renders are batched');
ok(!/#ff8aa0/.test(alerts), 'P1 chip no longer a literal pastel (token text colour, AA in light and dark)');

// ── Step 9: help ────────────────────────────────────────────────────────────
const sb = { window: {}, document: { addEventListener() {} }, CSS: { escape: (s) => s }, addEventListener() {} }; sb.window = sb; vm.createContext(sb); vm.runInContext(help, sb);
const H = sb.UIHelp;
ok(H.GLOSSARY.length >= 90 && H.GLOSSARY.every((e) => e.id && e.t && e.d && e.g), `glossary: ${H.GLOSSARY.length} entries, each with id, label, definition, group`);
const ids = H.GLOSSARY.map((e) => e.id); ok(new Set(ids).size === ids.length, 'glossary ids are unique (deep links /glossary.html#id)');
const ivCols = ['Time', 'Symbol', 'Side', 'Score x/10 ±', 'Raw /15', 'EMA Cross', 'Cross Time', 'Cross Price', 'Bars Since', '% Since Cross', 'IV Now', 'IV Δ Open', 'IV vs 7D', 'IV %ile', 'OI Buildup', 'OI Δ 15m', 'PCR', 'Vol x', 'VWAP', 'NIFTY', 'Sector', 'RS %', 'Opt Flow', 'Room %', 'Exp Move %', 'BE Move %', 'Theta ₹/hr', 'Potential X', 'Prob', 'Mismatch', 'ATM/OTM1 Premium', 'Lot', '1-Lot ₹', 'Lots', 'SL/Target', 'Loss/Profit ₹', 'News ±', 'Flags'];
const miss = ivCols.filter((c) => !H.lookup(c, 'iv-oi-ema')); ok(miss.length === 0, `every scanner column (38) has a "?"${miss.length ? ' — missing: ' + miss.join(', ') : ''}`);
const wbCols = ['Time', 'Underlying', 'Strike', 'CE/PE', 'Type', 'OI Δ (contracts)', 'OI Δ %', 'Premium Δ %', 'Strength', 'Distance from spot %', 'Bias', 'Chart'];
ok(wbCols.every((c) => H.lookup(c, 'writing-board')), 'every writing-board column has a "?"');
const hlCols = ['#', 'Stock', 'Spot', 'Stock low', 'Stock high', 'Best contract', 'Buy low', 'Sell high', 'Capture ×', 'Low→High', '≥2× contracts', 'Max high÷low', 'Near low', 'Expiry', 'Contract', 'ATM', 'Day low', 'Day high', 'High ÷ low', 'Low first?', 'Best capture', 'LTP', 'From low', 'Prints'];
ok(hlCols.every((c) => H.lookup(c, 'stock-hl')), 'every stock-hl column (both views) has a "?"');
const alCols = ['Time', 'Pri', 'Tag', 'Alert', 'Contract / subject', 'Premium', 'Potential', 'Prob (n)', 'Side', 'Outcome', 'Delivered', 'Chart'];
ok(alCols.every((c) => H.lookup(c, 'alerts')), 'every alert-log column has a "?"');
ok(['સ્ટોક', 'સ્કોર', 'કારણ', 'ભાવ · ફેરફાર', 'આજનો ગ્રાફ', 'ATM · CE / PE', 'IV · ક્રમ', 'OI ફેરફાર', 'સમાચાર', 'AmiBroker'].every((c) => H.lookup(c, 'move-watch')), 'every move-watch column has a "?" (English definition)');
ok(H.lookup('Time', 'alerts').g === 'Alerts' || H.lookup('Time', 'alerts').id === 'time', 'a header shared by pages resolves per page group');
ok(/content:"\?"/.test(css) && /aria-label="What is /.test(help), 'the "?" is drawn by CSS (header text unchanged for the table helper) and has an accessible name');
ok(/ev\.stopPropagation\(\); ev\.preventDefault\(\); openPop\(b\)/.test(help) && /, true\);/.test(help), 'a "?" click is stopped in the capture phase (never also sorts the column)');
for (const [f, pg] of [['js/iv-oi-ema-view.js', 'iv-oi-ema'], ['stock-hl.html', 'stock-hl'], ['move-watch.html', 'move-watch'], ['writing-board.html', 'writing-board'], ['alerts.html', 'alerts']])
  assert.ok(new RegExp("UIKit\\.help\\.headers\\(.*'" + pg + "'\\)").test(read(f)), f + ' wires the "?" headers');
ok(true, 'the five main tables wire the "?" headers (iv-oi-ema, stock-hl, move-watch, writing-board, alerts) + home cards');
ok(/UIHelp\.render\(\$\('list'\)/.test(glossary) && /\{ h: '\/glossary\.html'/.test(rail), 'glossary.html renders the one list and has a rail entry');
ok(/s: 'Overview'/.test(rail) && !/s: 'Placeholder'/.test(rail), 'rail: Home is the overview, not a placeholder');

// ── Step 8: performance ─────────────────────────────────────────────────────
ok(/var VMIN = 200/.test(table) && /uit-spacer/.test(table) && /this\.pool/.test(table), 'tables over 200 rows are virtualised (pool + spacer rows)');
ok(/Table\.prototype\.rows = function \(\) \{[\s\S]{0,200}if \(this\.pool\) return this\.pool/.test(table), 'filter / sort / CSV read every row (the pool), not only the drawn ones');
ok(/renderSoon = window\.UIKit && UIKit\.batch/.test(read('js/iv-oi-ema-view.js')), 'scanner SSE renders batched (≤ 4/s)');
ok(/if \(document\.hidden\) \{ drawPending = true; return; \}/.test(read('news-diagram.html')) && /classList\.contains\('radar'\)\) \{ drawD1/.test(read('news-diagram.html')), 'news diagram: nothing painted while hidden; Sankey/diagram panes drawn only when visible');

// ── WORKLOCK queue: daily history + market-closed flag ──────────────────────
ok(/'\/api\/chart\/daily\?symbol='/.test(chart) && /var YEARS = \[1, 2, 5, 12\]/.test(chart) && /ST\.years = 2|years: 2 \}/.test(chart), 'drawer D = /api/chart/daily with a 1y/2y/5y/12y chooser (default 2y)');
ok(/split\/bonus\? not adjusted/.test(chart) && /NOT adjusted/.test(chart) && /not interpolated/.test(chart), 'drawer: suspects drawn as "split/bonus? not adjusted", gaps said, never filled');
ok(/\/api\/chart\/daily\?/.test(read('chart-any.html')) && /id="dYears"/.test(read('chart-any.html')), 'chart-any ?tf=D uses /api/chart/daily with the years chooser');
ok(/nonTradingDay/.test(read('writing-board.html')) && /Market closed — showing/.test(read('writing-board.html')) && /Market closed — showing/.test(chart), 'writing-board + drawer writing layer: "Market closed — showing <day>"');

// ── Follow-ups (docs/233): Watchlist virtual list + worker; alert Sound/Enabled toggles ──
const ow = read('opt-watch.html'), owJs = strip(inline(ow).join('\n')), worker = read('js/opt-watch-worker.js');
{ let err = null; try { new vm.Script(worker, { filename: 'opt-watch-worker.js' }); } catch (e) { err = e.message; } ok(!err, `js/opt-watch-worker.js parses${err ? ': ' + err : ''}`); }
ok(/new Worker\('\/js\/opt-watch-worker\.js'\)/.test(owJs) && /cmd: 'view'/.test(owJs) && /cmd: 'load'/.test(owJs) && /root\.postMessage\(\{ id: m\.id, kind: 'order', order: o, total: ROWS\.length \}, \[o\.buffer\]\)/.test(worker),
  'opt-watch: search + sort run in a Web Worker (the order comes back as a transferred Int32Array)');
ok(/window\.OptWatchCore|root\.OptWatchCore/.test(worker) && /useInline\(\)/.test(owJs) && /CORE\.filterSort\(/.test(owJs), 'opt-watch: without Worker support the SAME rules run inline (OptWatchCore)');
{
  const sbw = { self: {} }; sbw.self = sbw; vm.createContext(sbw); vm.runInContext(worker, sbw);
  const fs2 = sbw.OptWatchCore.filterSort;
  const R = [{ name: 'HDFCBANK OCT 690 CE', type: 'CE', kind: 'CE', ltp: 5 }, { name: 'HDFCBANK', kind: 'STOCK', ltp: null }, { name: 'RELIANCE OCT 1400 PE', type: 'PE', kind: 'PE', ltp: 9 }, { name: 'HDFCBANK OCT 700 PE', type: 'PE', kind: 'PE', ltp: 2 }];
  ok([...fs2(R, { q: 'hdfc 700', side: '', sort: '', dir: -1 })].join() === '3' && [...fs2(R, { q: '', side: 'PE', sort: '', dir: -1 })].join() === '1,2,3', 'worker search: every word must match the name; side keeps that type + STOCK rows');
  ok([...fs2(R, { q: '', side: '', sort: 'ltp', dir: -1 })].join() === '2,0,3,1' && [...fs2(R, { q: '', side: '', sort: 'ltp', dir: 1 })].join() === '3,0,2,1', 'worker sort: by value either way, a null price is last in BOTH directions');
}
// Owner rule 2026-10-12 (docs/233 "full-page scroll"): the page scrolls, the table box scrolls SIDEWAYS only
ok(/<div class="tw" data-fit>/.test(ow) && /\/js\/fit\.js/.test(ow) && /\.tw\{overflow-x:auto;overflow-y:hidden;/.test(ow) && !/\.tw\[data-fit\]\{overflow:auto/.test(ow), 'opt-watch: the table box scrolls sideways only — the page scrolls up/down (owner rule 2026-10-12), the virtual rows follow the window');
/* T68 (12-10): the windowing moved into UIKit.table's data-source mode — test/ui-optwatch.test.js runs it on a stub DOM */
ok(/const OVER = \d+;/.test(owJs) && /source: SRC/.test(owJs) && /spacerRow\(start \* rh\)/.test(read('js/ui-table.js')) && !/\$\('tb'\)\.innerHTML = rows\.map/.test(owJs), 'opt-watch: only the rows on screen are drawn (UIKit.table virtual rows, spacer rows above/below), not all ~2,980');
ok(/void td\.offsetWidth/.test(owJs) && /FLASH\.set\(r\.key/.test(owJs) && /PREV = new Map\(j\.rows\.map/.test(owJs), 'opt-watch: a live tick patches visible cells in place (flash restarts); off-screen rows only update their data');
ok(["'/api/opt-watch?list='", "'/api/expiry-roll'"].every((u) => ow.includes(u)) && ['q', 'side', 'ref', 'note', 'tabs', 'hd', 'tb', 'foot', 'kpi', 'roll'].every((id) => new RegExp('id="' + id + '"').test(ow)), 'opt-watch: same API calls and element IDs as before');
ok(/'\/api\/alerts-engine\/mute'/.test(alerts) && /r\.status === 404/.test(alerts) && /backend mute API not available yet/.test(alerts), 'alerts: the mute API is feature-detected; on 404 Sound shows disabled ("backend mute API not available yet")');
ok(!/localStorage[^\n]*mute/i.test(strip(inline(alerts).join('\n'))), 'alerts: no local fake mute (nothing in localStorage pretends to silence the server)');
ok(/x\.s === 409/.test(alerts) && /x\.j\.lockReason \|\| LOCK_TEXT/.test(alerts), 'alerts: a 409 LOCKED reply is toasted with its lockReason');
ok(/window\.confirm\('Disable "/.test(alerts) && /postMute\(type, \{ enabled: false, confirm: true \}\)/.test(alerts) && /postMute\(type, \{ enabled: true \}\)/.test(alerts) && /CONFIRM_REQUIRED/.test(alerts),
  'alerts: Enabled OFF asks first and sends confirm:true; enabling needs no confirm; a 400 CONFIRM_REQUIRED is toasted');
ok(/patch\[kind\] = el\.checked;\s+\/\/ Sound: no confirm/.test(alerts) && !/data-mute="sound"[^;]*lockedEnabled/.test(alerts), 'alerts: Sound never asks and is never locked (P3 / critical P5 may be silenced; only Enabled is locked)');
ok(/id="fMuted"/.test(alerts) && /'&includeMuted=1'/.test(alerts) && /if \(!audit && isOwnerMuted\(a\)\) return false;/.test(alerts), 'alerts: disabled types are hidden from the log; "show disabled (audit)" loads feed ?includeMuted=1');
ok(/a\.soundMuted \? '🔕 '/.test(alerts) && /!a\.soundMuted && a\.sound/.test(alerts) && /aria-label="sound muted">🔕/.test(alerts), 'alerts: a Sound-OFF alert is still shown (row + toast carry 🔕) and never played');
{
  const src = alerts.slice(alerts.indexOf('var MUTE = null'), alerts.indexOf('function postMute'));
  const sba = { esc: (s) => String(s == null ? '' : s), SETTINGS: { rules: [{ id: 'a', p: 'P1', name: 'A', on: true, sound: 'loud' }, { id: 'r', p: 'P3', name: 'R', on: true, sound: 'beep' }, { id: 'h', p: 'P5', name: 'H', on: true, sound: 'none' }, { id: 'c', p: 'P5', name: 'C', on: true, sound: 'none', critical: true }] }, fetch: () => Promise.reject(new Error('no')), Promise };
  vm.createContext(sba); vm.runInContext(src + '; this.__ = { soundCell, enabledCell, lockOf, setMute, get M() { return MUTE; } };', sba);
  const T = sba.__, rule = (id) => sba.SETTINGS.rules.find((r) => r.id === id);
  ok(T.lockOf('r') === 'Risk alerts cannot be disabled' && T.lockOf('c') && !T.lockOf('h') && !T.lockOf('a'), 'alerts (no API): P3 locked, a P5 flagged critical locked, other P5 / P1 not — read from the payload priority, no ids typed');
  ok(/disabled data-locked="1" title="Risk alerts cannot be disabled"/.test(T.enabledCell(rule('r'))) && !/disabled/.test(T.enabledCell(rule('a'))) && /disabled/.test(T.soundCell(rule('a'))), 'alerts (no API): Enabled of a P3 type is a locked checkbox; Sound is disabled for every type');
  T.setMute({ ok: true, types: [{ type: 'a', sound: false, enabled: true, lockedEnabled: false }, { type: 'r', sound: true, enabled: true, lockedEnabled: true, lockReason: 'P3 always on' }, { type: 'h', sound: true, enabled: true, lockedEnabled: false }] });
  ok(!/disabled/.test(T.soundCell(rule('a'))) && !/ checked/.test(T.soundCell(rule('a'))) && /data-mute="enabled"[^>]*disabled data-locked="1" title="P3 always on"/.test(T.enabledCell(rule('r'))), 'alerts (API live): Sound is live and mirrors the API; a lockedEnabled type uses its lockReason as the tooltip');
  ok(/critical P5 alerts are always delivered/.test(T.enabledCell(rule('h'))), 'alerts (API live): a P5 type says "critical P5 alerts are always delivered" (the lock is per alert; T58 wording)');
}

// ── Step 10: accessibility floor ────────────────────────────────────────────
ok(/function a11yFloor\(\)/.test(kit) && /setAttribute\('role', 'main'\)/.test(kit), 'shell gives unnamed fields a name from their own title/placeholder and a page without <main> a role=main');
ok(/--dim:\s+#7a8aa1/.test(tokens) && /--up-text: #166534/.test(tokens), 'tokens: dark --dim and light --up-text reach AA 4.5:1');
ok(/<main/.test(home) && /<main/.test(alerts) && /<main/.test(glossary) && /<main/.test(read('move-watch.html')), 'home, alerts, glossary, move-watch have a <main> landmark');
ok(/\.uik-help:focus-visible\{outline:2px solid var\(--info\)/.test(css) && /\.uik-toast :focus-visible/.test(css), 'new controls have a visible focus ring');

// ── Old pages (OLD-PAGES.md, owner's decision 2026-10-11) ───────────────────
{
  const RETIRED = { 'command.html': 'dashboard.html', 'command-pro.html': 'dashboard.html', 'health-dashboard.html': 'data-panel.html',
    'chart.html': 'chart-any.html', 'charts4.html': 'chart-any.html', 'signals4.html': 'orb-scanner.html' };
  // what a browser would execute: every <script> that is not type="text/plain"
  const live = (html) => [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].filter((m) => !/type="text\/plain"/.test(m[1]));
  for (const [f, to] of Object.entries(RETIRED)) {
    const s = read(f);
    ok(new RegExp('<html[^>]*data-retired="' + to.replace('.', '\\.') + '"').test(s) && /id="retiredBanner"[^>]*>[\s\S]{0,200}<b>RETIRED<\/b>/.test(s)
      && new RegExp('retiredBanner[\\s\\S]{0,600}href="/' + to.replace('.', '\\.') + '"').test(s) && fs.existsSync(path.join(PUB, to)),
    `${f}: RETIRED banner links to ${to} (which exists)`);
    const runs = live(s);
    ok(runs.every((m) => /src="\/js\/(rail|fit)\.js/.test(m[1]) && !m[2].trim()), `${f}: only rail.js / fit.js can run — every page script is type="text/plain" (no fetch, timer or socket)`);
    ok(/<div class="retired-old" hidden aria-hidden="true" inert>/.test(s), `${f}: the old markup (static placeholder numbers) is hidden, not shown`);
  }
  const cmd = read('command.html');
  ok(/RETIRED<\/b> shows unreliable\/fake data\. Use <a href="\/dashboard\.html">/.test(cmd), 'command.html says "RETIRED — shows unreliable/fake data. Use …" in its banner');
  ok(/Math\.random/.test(cmd) && !live(cmd).some((m) => /Math\.random/.test(m[2])), 'command.html: Math.random exists only inside a non-executing text/plain block — no random number can reach the DOM');
  ok(/hasAttribute\('data-retired'\)\) return;/.test(rail.slice(rail.indexOf('function loadTicker'), rail.indexOf('function loadTicker') + 600)), 'rail.js does not load the polling ticker on a retired page');
  ok(Object.keys(RETIRED).every((f) => new RegExp("h: '/" + f.replace('.', '\\.') + "',[^}]*\\(retired\\)'[^}]*k: 'old'").test(rail)), 'rail keeps the six retired pages in the old group, labelled "(retired)"');
  // no new page links into a retired page (the old pages themselves and the rail are allowed)
  const OLD = new Set([...Object.keys(RETIRED), 'signal-heatmap.html', 'ami-heatmap.html', 'freechart.html']);
  const into = [];
  for (const f of fs.readdirSync(PUB).filter((x) => x.endsWith('.html') && !OLD.has(x)))
    for (const r of Object.keys(RETIRED))   // links (href or an agLinks call), not prose in comments
      if (new RegExp('(href=["\']/?|agLinks\\.\\w+\\([^)]*["\'])' + r.replace('.', '\\.')).test(read(f))) into.push(f + '→' + r);
  ok(into.length === 0, `no current page links into a retired page${into.length ? ': ' + into.join(', ') : ''}`);

  // signal-heatmap: migrated to v2 + partial-confluence honesty (Part B #7, #8)
  const sh = read('signal-heatmap.html');
  ok(/<html[^>]*data-ui="v2"/.test(sh) && /css\/app\.css/.test(sh) && /\/js\/ui-kit\.js\?v=\d{8}[a-z]?"/.test(sh), 'signal-heatmap is a v2 page (app.css + ui-kit shell)');
  ok(/id="tbLive"/.test(sh) && /\$\{av\}\/\$\{tf\} live/.test(sh), 'signal-heatmap states "N/11 live" in the top bar');
  ok(/const liveMin\s+= covKnown \? Math\.ceil\(tf \* 8 \/ 11\) : null;/.test(sh) && /const thin\s+= !covKnown \|\| av < liveMin;/.test(sh), 'below 8 of 11 live (or coverage unknown) is PARTIAL DATA');
  ok(/PARTIAL DATA — \$\{covKnown \? av \+ '\/' \+ tf : '\?'\} live · WAIT/.test(sh) && /engine raw \(partial\)/.test(sh), 'on partial data the verdict reads "PARTIAL DATA — N/11 live · WAIT" and the engine numbers stay visible as raw');
  ok(/f\.available === false \|\| typeof f\.score !== 'number'/.test(sh) && />UNKNOWN</.test(sh) && /\.ind-sc\.unk\{color:var\(--yellow\)/.test(sh), 'every no-feed factor renders UNKNOWN in amber, not a score');
  ok(/'algo feed offline'/.test(sh) && /algoOffline = !r;/.test(sh), 'the 127.0.0.1:8091 algo target reads "algo feed offline" when absent, not zeros');
  ok(/AMI_STALE_MS/.test(sh) && /Date\.parse\(j\.time\)/.test(sh), 'signal-heatmap: AMI staleness is the age of the push, not of the poll');

  // ami-heatmap: kept and fixed (no bare 100%, missing → —, stale surfaced)
  const ah = read('ami-heatmap.html');
  const popLine = /const popTxt = [^\n]+/.exec(ah);
  const popTxt = popLine ? vm.runInNewContext('(' + popLine[0].replace(/^const popTxt = /, '').replace(/;\s*$/, '') + ')') : null;
  ok(popTxt && popTxt(100) === '≥99%' && popTxt(99.4) === '≥99%' && popTxt(42.3) === '42%' && popTxt(null) === '—', 'ami-heatmap: PoP prints "≥99%" at or above 99, "—" when unknown — never a bare 100%');
  ok(!/\$\{p\.toFixed\(0\)\}%/.test(ah) && /PoP <small>\(risk-neutral, 1−\|Δ\|\)<\/small>/.test(ah) && /not probability of profit, not a safety guarantee/.test(ah), 'ami-heatmap: PoP is labelled risk-neutral (1−|Δ|) with the Part B tooltip');
  ok(!/₹\$\{fmtP\((ce|pe)Ltp/.test(ah) && !/fmtOI\((ce|pe)\.volume\|\|0\)/.test(ah) && !/Math\.abs\((ce|pe)\.delta\|\|0\)/.test(ah), 'ami-heatmap: missing LTP / volume / delta render "—", not 0');
  ok(/id="amiFeedSt"/.test(ah) && /AMI STALE/.test(ah) && /AMI_STALE_MS/.test(ah), 'ami-heatmap: a stale AmiBroker feed is shown STALE in words');
}

/* option-system Save guard (owner 2026-10-11, after the unexplained 11:47 5 → 7 change) + the safe-save
   contract (docs/206 §9.4, docs/234): POST /api/config/change {file, patch, who, reason, confirm:true},
   feature-detected, falling back to the old (audited) POST /api/option-system with the same guard. */
{
  const os = read('option-system.html'), osJs = strip(inline(os).join('\n'));
  ok(/id="who" value=""/.test(os) && !/id="who" value="owner"/.test(os), 'option-system: "Changed by" has no default — a name must be typed');
  ok(/who\.length < 2/.test(osJs) && /who\.length > 80/.test(osJs) && /\/\^settings page\$\/i\.test\(who\)/.test(osJs), 'option-system: Save refuses a name under 2 or over 80 characters, and "settings page" (the backend refuses it too)');
  ok(/<input id="reason"[^>]*maxlength="300"[^>]*aria-required="true"/.test(os) && /reason\.length < 5/.test(osJs), 'option-system: a required Reason field (5–300 chars) sits next to "Changed by"');
  ok(!/who: \$\('who'\)\.value \|\| 'owner'/.test(os), 'option-system: no silent fallback to who "owner"');
  const conf = osJs.indexOf('window.confirm('), postNew = osJs.indexOf("postJson('/api/config/change', { file: 'option-system', patch: p, who: who"), postOld = osJs.indexOf("postJson('/api/option-system'");
  ok(conf > 0 && postNew > conf && postOld > conf && /\\n\\nReason: ' \+ reason/.test(osJs) && /→/.test(osJs), 'option-system: the confirm (every old → new + the reason) comes before BOTH saving POSTs');
  /* dry run (docs/206 §9.x): the only POST before the confirm is {dryRun:true} — no who/reason/confirm, nothing written */
  const dryAt = osJs.indexOf("postJson('/api/config/change', { file: 'option-system', patch: p, dryRun: true })");
  ok(dryAt > 0 && dryAt < conf && /d\.j\.dryRun === true/.test(osJs) && /wsPreview\(p\)/.test(osJs), 'option-system: a server dry run precedes the confirm; without dryRun:true in the reply the page preview is used');
  ok(/postJson\('\/api\/config\/change', \{ file: 'option-system', patch: p, who: who, reason: reason, confirm: true \}\)/.test(osJs), 'option-system: Save → POST /api/config/change {file, patch, who, reason, confirm:true}');
  ok(/if \(x\.s === 404 && !x\.j\.code\) return viaOld\(\);/.test(osJs) && /MODE === 'old' \? viaOld\(\)/.test(osJs), 'option-system: a 404 from /api/config/change falls back to the old route (no second confirm); once known, the old route is used directly');
  ok(/fetch\('\/api\/config\/changes\?file=option-system&limit=100'/.test(osJs) && /r\.status === 404/.test(osJs) && /'\/api\/option-system\/changes\?limit=300'/.test(osJs), 'option-system: the change log reads /api/config/changes (newest first); a 404 there switches log + Save to the old API');
  ok(/'\/api\/config\/audit\?id=' \+ encodeURIComponent\(c\.auditId\)/.test(osJs) && /c\.audit \|\|/.test(osJs), 'option-system: each log row links to its disk audit record (GET /api/config/audit?id=)');
  ok(['WHO_REQUIRED', 'REASON_REQUIRED', 'CONFIRM_REQUIRED', 'VALIDATION', 'WS_BUDGET'].every((c) => osJs.includes("code === '" + c + "'")) && /errs\.join\('; '\)/.test(osJs), 'option-system: every error code (400 WHO/REASON/CONFIRM_REQUIRED, VALIDATION with all errors, 409 WS_BUDGET) has its own message');
  ok(/updateButtons\(\);\s+\/\/ first:[^\n]*\n\s+\$\('saveMsg'\)\.innerHTML = '<span class="err">Not saved/.test(inline(os).join('\n')), 'option-system: the refusal text is written AFTER updateButtons() (which used to wipe it while edits were pending)');
  // the page-side WebSocket preview uses the server's formula (option-config.js wsEstimate, T84 index ladder 3 × 2 × 21 = 126): ±3 = 3,966 fits, ±4 = 4,818 is over 90% of 5,000
  const src = osJs.slice(osJs.indexOf('function wsCount'), osJs.indexOf('function showWs'));
  const CUR = { stockStrikesEachSide: 3, count: 3966, capacity: 5000, limit: 4500, refusePct: 90, pct: 79.3, over: false, connections: 1, perConnectionLimit: 5000, maxStockStrikesEachSide: 3, breakdown: { stockLadder: { stocks: 213, sides: 2, strikes: 7, contracts: 2982 }, stockPrices: 213, otherIds: 645, indexStrikesOnWs: 126, indexLadder: { indices: 3, sides: 2, strikesEachSide: 10, contracts: 126 } } };
  const sbo = { CURWS: CUR, WS_KEYS: ['universe.stock_strikes_each_side', 'universe.index_strikes_each_side', 'data.ws_instrument_budget', 'data.ws_max_connections_this_bot'], byKey: (k) => (k === 'data.ws_instrument_budget' ? { value: 5000 } : null) };
  vm.createContext(sbo); vm.runInContext(src + '; this.__ = { wsPreview, wsLine, wsRule };', sbo);
  const P3 = sbo.__.wsPreview({ 'universe.stock_strikes_each_side': 3 }), P4 = sbo.__.wsPreview({ 'universe.stock_strikes_each_side': 4 });
  ok(P3.count === 3966 && P3.pct === 79.3 && !P3.over && P4.count === 4818 && P4.over && P4.maxStockStrikesEachSide === 3 && sbo.__.wsPreview({ 'ema.fast': 8 }) === null, 'option-system: WS preview = the server formula (±3 → 3,966 = 79.3% under the line; ±4 → 4,818 over; only WS keys trigger it)');
  ok(/90% of 5,000 = 4,500/.test(sbo.__.wsRule(P4)) && /±3 = 3,966/.test(sbo.__.wsRule(P4)) && /OVER the 90% line/.test(sbo.__.wsLine(P4)), 'option-system: the WS rule is spelled out — "90% of 5,000 = 4,500 … largest allowed ±3 = 3,966"');
}

/* Next Session Outlook page (docs/227 hand-over, docs/234) */
{
  const ol = read('outlook.html'), olJs = strip(inline(ol).join('\n'));
  ok(/<html[^>]*data-ui="v2"/.test(ol) && /\/js\/rail\.js/.test(ol) && /\/js\/ui-kit\.js\?v=\d{8}[a-z]?"/.test(ol) && /\/js\/fit\.js/.test(ol) && (ol.match(/<[a-z][^>]*\sdata-fit(?=[\s>=])/gi) || []).length === 1, 'outlook: v2 page with rail, ui-kit shell, fit.js and exactly one fit region');
  ok(/\{ h: '\/outlook\.html',[^}]*k: 'live'/.test(rail), 'outlook: rail entry in the Live group');
  ok(['/latest', "/model'", "/indicators'", "/sectors'", "/accuracy'", "/history?days="].every((u) => olJs.includes(u)) && /BASE = '\/api\/outlook'/.test(olJs), 'outlook: reads all six endpoints (latest, history, accuracy, indicators, sectors, model)');
  ok(/'\/ws\/outlook'/.test(olJs) && /j\.type === 'hello'/.test(olJs) && /j\.type === 'update'/.test(olJs) && /K\.poll\(tick/.test(olJs), 'outlook: live through WS /ws/outlook (hello + update) with a polling fallback');
  ok(!/\b(CALL|PUT|BUY|SELL)\b/.test(ol) && !/sideChip/.test(ol), 'outlook: no CALL / PUT / BUY / SELL word and no side chip anywhere on the page');
  ok(/class="disc" role="note"/.test(ol) && />INFO ONLY</.test(ol) && /L\.disclaimer/.test(olJs), 'outlook: INFO ONLY disclaimer always visible (the API text replaces the default)');
  ok(/NO EDGE vs the S&amp;P close/.test(olJs) && /h\.edgeWhy/.test(olJs) && /S&amp;P-sign baseline/.test(olJs) && /\(n <span class="num">' \+ nfmt\(mt\.n\)/.test(olJs), 'outlook: edge:false is shown with "model x% vs S&P-sign baseline y% (n N)" and the edgeWhy text');
  ok(/'<b class="num">' \+ p1\(c\.p\) \+ '<\/b> of <b class="num">' \+ nfmt\(c\.n\)/.test(olJs) && /UNMEASURED/.test(olJs), 'outlook: confidence reads "p% of n [CI]" or UNMEASURED');
  ok(/class="cand" role="note"/.test(olJs) && /<span>CANDIDATE<\/span>/.test(olJs) && /\.cand\{[^}]*dashed/.test(ol), 'outlook: the ridge candidate sits in a muted, dashed CANDIDATE box');
  ok(/UNMEASURED<\/span> <span class="muted">exposure, not a trade side/.test(ol) && /b\.basis/.test(olJs), 'outlook: sectors are exposure only, labelled UNMEASURED with the API basis');
  ok(/var why = it\.reason \|\| it\.fetchError/.test(olJs) && /no value and no reason given by the API/.test(olJs) && /b\.missing/.test(olJs), 'outlook: every null indicator shows its reason (GIFT Nifty, FII/DII, unopened Asian markets) + the missing list');
  ok(/K\.table\(\$\('histTable'\)/.test(olJs) && /function barSvg/.test(olJs) && /<svg class="ch"/.test(olJs), 'outlook: history through UIKit.table; accuracy as a small inline SVG');
  {
    const src = olJs.slice(olJs.indexOf('var HOL = null'), olJs.indexOf('function renderSched'));
    const sb2 = {}; vm.createContext(sb2); vm.runInContext(src + '; this.__ = { slotList, set: function (h) { HOL = h; } };', sb2);
    const T = sb2.__, IST = (s) => Date.parse(s + '+05:30');
    const nx = T.slotList(IST('2026-10-11T14:00:00'), IST('2026-10-13T00:00:00')).filter((s) => s.publishes);
    ok(nx.length === 4 && nx[0].at === IST('2026-10-11T20:00:00') && nx[1].at === IST('2026-10-12T06:30:00') && nx[2].at === IST('2026-10-12T08:45:00') && nx[3].at === IST('2026-10-12T20:00:00'), 'outlook schedule: Sun 14:00 → next runs Sun 20:00, Mon 06:30, 08:45, 20:00 (IST)');
    T.set({ '2026-10-20': 'Dussehra' });
    const d = T.slotList(IST('2026-10-20T00:00:00'), IST('2026-10-20T23:59:00'));
    ok(d.filter((s) => s.skip === 'Dussehra').map((s) => s.job).join() === 'early,morning' && d.some((s) => s.job === 'evening' && !s.skip), 'outlook schedule: 06:30 / 08:45 skip an NSE holiday, 20:00 still runs');
    const sat = T.slotList(IST('2026-10-17T00:00:00'), IST('2026-10-17T23:59:00'));
    ok(sat.length === 1 && sat[0].job === 'measure' && !sat[0].publishes, 'outlook schedule: Saturday only re-measures (publishes nothing)');
  }
  ok(/id="cOutlook"/.test(home) && /<a class="go" href="\/outlook\.html">/.test(home) && /'\/api\/outlook\/latest'/.test(home) && /NO EDGE vs the S&amp;P close/.test(home), 'home: one Outlook card (lean, confidence, the no-edge line) linking to /outlook.html');
}

// ── T182: watchlists.html RUNNING STRIKES — contract-name guard (docs/233 §T182) ──
{
  const wl = read('watchlists.html'), rsJs = read('js/running-strikes.js');
  const cn = wl.search(/<script src="\/js\/contract-name\.js/), rs = wl.indexOf('/js/running-strikes.js');
  ok(cn > 0 && cn < wl.indexOf('</head>') && rs > cn, 'watchlists: contract-name.js loads in <head>, before running-strikes.js renders any contract');
  ok(/window\.agContract \?/.test(rsJs) && /\{ broker: false \}/.test(rsJs) && /class="ag-ctr-brk"/.test(rsJs), 'running-strikes.js: names through the shared formatter (guarded), Broker = the shared T176 button');
}

// ── T278 (10-24): fo-lots-display.html — v2 page, full-page scroll, no invented numbers ──
{
  const fl = read('fo-lots-display.html');
  ok(/<html[^>]*data-ui="v2"/.test(fl) && /\/js\/rail\.js/.test(fl) && /\/js\/ui-kit\.js\?v=\d{8}[a-z]?"/.test(fl) && /\/js\/fit\.js/.test(fl),
    'fo-lots-display: v2 page with rail, ui-kit shell and fit.js (same wiring as T255/T272 pages)');
  ok(!/overflow(-x)?\s*:\s*(auto|scroll)/.test(fl) && !/height\s*:\s*100vh|height\s*:\s*calc\(.+vh/.test(fl),
    'fo-lots-display: no inner scrollbar (owner full-page-scroll rule 2026-10-12)');
  ok(!/\bCALL\b|\bPUT\b|\bWAIT\b/.test(fl), 'fo-lots-display: no CALL / PUT / WAIT word anywhere on the page (lot table is a static reference)');
  ok(/function lot\(v\)/.test(fl) && /'—'/.test(fl), 'fo-lots-display: lot() helper maps missing → "—"');
  ok(/\{ h: '\/fo-lots-display\.html',[^}]*k: 'options'/.test(rail), 'fo-lots-display: rail entry in the Options group');
}

console.log(`\nui-qa: ${pass} passed`);
