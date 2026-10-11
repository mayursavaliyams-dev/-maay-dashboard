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
ok(v2.every((f) => /\/js\/ui-kit\.js\?v=20261011/.test(read(f))), 'every v2 page loads the same ui-kit.js version (cache cannot mix old and new kit)');

// ── Step 3: home ────────────────────────────────────────────────────────────
ok(!/coming in Step 3|Placeholder only/.test(home), 'home.html is no longer the placeholder');
const cards = ['cMarket', 'cSignals', 'cHits', 'cNews', 'cBuzz', 'cHealth', 'cPaper', 'cRisk', 'cEvents'];
ok(cards.every((c) => new RegExp('id="' + c + '"').test(home)), 'home has the nine cards (market, signals, 2X/5X, news, buzz, health, paper P&L, risk, events)');
const goLinks = [...home.matchAll(/<a class="go" href="([^"]+)"/g)].map((m) => m[1].split('?')[0].replace(/^\//, ''));
ok(goLinks.length >= 10 && goLinks.every((f) => fs.existsSync(path.join(PUB, f))), `every home card links to a page that exists (${goLinks.length} links)`);
const homeApis = [...new Set([...strip(inline(home).join('\n')).matchAll(/'\/api\/([a-z0-9\-/]+)/g)].map((m) => m[1].replace(/\/$/, '')))];
const allowed = ['indices', 'vix', 'stock-hl', 'iv-oi-ema/table', 'iv-oi-ema/boards/multiplier', 'news-diagram/days', 'news-report', 'buzz/view', 'ops/health', 'signal-paper/status', 'risk', 'results-watch', 'catalyst-calendar', 'move-watch', 'alerts-engine/stream'];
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
ok(alerts.includes(`<td class="tag">[' + esc(a.tag) + ']</td>'`), 'tag renders as [STOCK] / [INDEX]');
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
ok(/<div class="tw" data-fit>/.test(ow) && /\/js\/fit\.js/.test(ow) && /\.tw\[data-fit\]\{overflow:auto !important\}/.test(ow), 'opt-watch: the table is the fit region (no page scroll) and still scrolls sideways');
ok(/const OVER = \d+;/.test(owJs) && /spacer\(start \* rh\)/.test(owJs) && !/\$\('tb'\)\.innerHTML = rows\.map/.test(owJs), 'opt-watch: only the rows on screen are drawn (spacer rows above/below), not all ~2,980');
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
  ok(/critical alerts always on/.test(T.enabledCell(rule('h'))), 'alerts (API live): a P5 type says "critical alerts always on" (the lock is per alert)');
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
  ok(/<html[^>]*data-ui="v2"/.test(sh) && /css\/app\.css/.test(sh) && /\/js\/ui-kit\.js\?v=20261011/.test(sh), 'signal-heatmap is a v2 page (app.css + ui-kit shell)');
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

/* option-system Save guard (owner 2026-10-11, after the unexplained 11:47 5 → 7 change) */
{
  const os = read('option-system.html');
  ok(/id="who" value=""/.test(os) && !/id="who" value="owner"/.test(os), 'option-system: "Changed by" has no default — a name must be typed');
  ok(/who\.length < 2/.test(os) && /window\.confirm\(/.test(os) && /→/.test(os), 'option-system: Save refuses without a name and asks to confirm every old → new value');
  ok(!/who: \$\('who'\)\.value \|\| 'owner'/.test(os), 'option-system: no silent fallback to who "owner"');
}

console.log(`\nui-qa: ${pass} passed`);
