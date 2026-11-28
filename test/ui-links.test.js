/**
 * ui-links — every entity on screen leads to its page. Run: node test/ui-links.test.js
 *
 * @test:unit @test:regression @test:failure @test:integration @test:security
 *
 * WHY THIS EXISTS — measured 2026-09-15
 *
 *   33 pages. Deep links between them: universe → stock, dashboard → strike-history.
 *   That was all. A symbol on the screener, a watchlist, the F&O monitor or the
 *   agents page was text. An instrument name on the dashboard led nowhere. Nine
 *   options pages could not be opened ON an instrument — none read ?inst=. And the
 *   one stock link that existed, on watchlists.html, pointed at /stock.html?symbol=
 *   while stock.html reads ?q=, so it opened an empty page.
 *
 *   /js/links.js now owns the URLs. This suite pins the wiring and the one URL
 *   contract that was actually broken. RATCHET: the lists below may only grow.
 *
 * NOT claimed: characterization (new module), performance, memory-leak, rollback.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const PUB = path.join(__dirname, '..', 'public');
const read = (f) => fs.readFileSync(path.join(PUB, f), 'utf8');
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

console.log('ui-links\n');

/* ── §1 — the module, run in a fake browser ─────────────────────────────────*/
console.log('  §1 — links.js builds one URL per entity');
{
  const src = read('js/links.js');
  const win = { location: { search: '?inst=sensex' } };
  const doc = { head: { appendChild() {} }, createElement: () => ({}), getElementById: () => null, querySelector: () => null };
  const ctx = { window: win, document: doc, location: win.location, URLSearchParams, Event: function () {} };
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  const L = win.agLinks;
  ok(!!L, 'links.js installs window.agLinks');

  ok(L.stockUrl('tcs') === '/stock.html?q=TCS', 'a stock URL uses ?q=, the parameter stock.html actually reads');
  ok(L.stockUrl('ITC', 'propicks') === '/stock.html?q=ITC&tab=propicks', 'and carries the tab');
  ok(L.instUrl('oi.html', 'banknifty') === '/oi.html?inst=BANKNIFTY', 'an instrument URL upper-cases and uses ?inst=');
  ok(L.strikeUrl('NIFTY', 24000, 'ce') === '/strike-history.html?inst=NIFTY&strike=24000&type=CE',
    'a strike URL matches what strike-history.html parses (inst, strike, type)');
  ok(L.helpUrl('manual') === '/help.html?doc=manual', 'a help URL uses ?doc=');

  const a = L.stock('L&T FINANCE');
  ok(/href="\/stock\.html\?q=L%26T%20FINANCE"/.test(a), 'a symbol with & and a space is URL-encoded in the href');
  ok(/>L&amp;T FINANCE</.test(a), 'and HTML-escaped in the text');
  ok(/onclick="event\.stopPropagation\(\)"/.test(a), 'a symbol inside a clickable card opens the stock, not the card');
  ok(/data-aglink/.test(a), 'every generated link carries data-aglink so it can be found');

  ok(L.inst('FINNIFTY', 'oi.html') === 'FINNIFTY', 'an instrument with no page of its own is plain text, not a dead link');
  ok(L.strike('NIFTY', 0, 'CE') === '0', 'a strike of 0 is text — a link to nothing is worse than none');
  ok(L.stocks(['A', 'B']).split('data-aglink').length === 3, 'a list of symbols becomes one link each');

  ok(L.instFromUrl() === 'SENSEX', '?inst=sensex reads as SENSEX');
  win.location.search = '?inst=NOPE';
  ok(L.instFromUrl() === null, 'an unknown instrument in the URL is null, never a guess');
  ok(L.applyInstFromUrl({ click: () => 'x' }) === null, 'and applying it does nothing');
}

/* ── §2 — the wiring ────────────────────────────────────────────────────────*/
console.log('\n  §2 — pages that can be opened on an instrument');
const INST_PAGES = ['oi.html', 'heatmap.html', 'chart.html', 'greeks.html', 'capture.html',
  'pattern-signals.html', 'pop.html', 'payoff.html', 'signal-heatmap.html', 'strategy.html'];
for (const f of INST_PAGES) {
  const s = read(f);
  ok(/js\/links\.js/.test(s) && /agLinks\.applyInstFromUrl\(/.test(s), `${f} reads ?inst= through links.js`);
  const incAt = s.indexOf('js/links.js'), useAt = s.indexOf('agLinks.applyInstFromUrl(');
  ok(incAt < useAt, `${f} includes links.js BEFORE using it`);
}
ok(/params\.get\('inst'\)/.test(read('strike-history.html')), 'strike-history.html reads ?inst= itself (it always did)');

console.log('\n  §3 — pages that link OUT');
const OUT = {
  'screener.html': /agLinks\.stock\(r\.symbol\)/,
  'watchlists.html': /agLinks\.stock\(s, \{ tab: 'propicks' \}\)/,
  'fo-monitor.html': /agLinks\.stocks\(row\.symbols/,
  'agents.html': /agLinks\.stock\(o\.symbol\)/,
  'universe.html': /\/stock\.html\?q=\$\{encodeURIComponent\(r\.symbol\)\}/,
  'dashboard.html': /agLinks\.inst\(inst, 'oi\.html'/,
  'signals4.html': /agLinks\.strike\(s\.inst, buy\.strike, buy\.type\)/,
  'strangle-monitor.html': /agLinks\.strike\(pos\.inst, pos\.ce\.strike, 'CE'/,
  'oi.html': /agLinks\.strike\(INST, s\.strike, s\.type/,
  'heatmap.html': /agLinks\.strike\(activeInst, s\.strike/,
  'readiness.html': /const GO = \{/,
};
for (const [f, re] of Object.entries(OUT)) ok(re.test(read(f)), `${f} links its entities`);

/* THE ONE THAT WAS BROKEN: a link to a parameter the target does not read. */
console.log('\n  §4 — no page links to a parameter its target does not read');
{
  const pages = fs.readdirSync(PUB).filter((f) => f.endsWith('.html'));
  const stockSrc = read('stock.html');
  ok(/get\('q'\)/.test(stockSrc) && !/get\('symbol'\)/.test(stockSrc), 'stock.html reads ?q= and not ?symbol=');
  const offenders = pages.filter((f) => /stock\.html\?symbol=/.test(read(f)));
  ok(offenders.length === 0, `no page links to /stock.html?symbol= (was: watchlists.html)${offenders.length ? ' — ' + offenders.join(', ') : ''}`);
  const dashInst = pages.filter((f) => /dashboard\.html\?inst=/.test(read(f)));
  ok(dashInst.length === 0, 'no page links dashboard.html?inst= — the dashboard does not read it');
}

/* ── §5 — the readiness map names real pages and real check ids ────────────*/
console.log('\n  §5 — readiness links');
{
  const r = read('readiness.html');
  const m = r.match(/const GO = \{([\s\S]*?)\};/);
  ok(!!m, 'readiness.html declares its check → page map');
  const targets = [...m[1].matchAll(/\['(\/[^'?]+)/g)].map((x) => x[1]);
  for (const t of new Set(targets)) ok(fs.existsSync(path.join(PUB, t.slice(1))), `readiness target ${t} exists`);
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const ids = [...m[1].matchAll(/'([a-z-]+)':/g)].map((x) => x[1]);
  for (const id of ids) ok(new RegExp(`id: '${id}'`).test(server), `readiness check id '${id}' exists in server.js`);
}

/* ── §6 — a link never carries a raw value into HTML ───────────────────────*/
console.log('\n  §6 — escaping');
{
  const src = read('js/links.js');
  ok(/function esc\(/.test(src) && /replace\(\/"\/g, '&quot;'\)/.test(src), 'links.js escapes quotes — a symbol cannot break out of an attribute');
  const pages = fs.readdirSync(PUB).filter((f) => f.endsWith('.html'));
  const inline = pages.filter((f) => /agLinks\.(stock|inst|strike)\([^)]*\)\s*\+\s*'</.test(read(f)));
  ok(inline.length === 0, 'no page concatenates raw HTML onto a generated link');
}

console.log(`\n${pass} assertions passed`);
