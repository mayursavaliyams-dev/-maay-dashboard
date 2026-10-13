'use strict';
/**
 * public/userscripts/ef5x-angelone-chart.user.js — owner request 2026-10-13 (docs/253).
 *
 * @test:integration @test:regression @test:failure
 *
 * Runs the userscript in headless Edge against a MOCK of the Angel One chart page: a same-origin iframe
 * "tradingview_*" with TradingView's symbol-search DOM (header-toolbar-symbol-search, the
 * symbol-search-items-dialog, input[data-role=search], [data-role=list-item] rows), a Buy/Sell header,
 * Buy buttons inside every result row, a decoy "CE 2800" row, and a search that (like a broker search
 * may) finds nothing for "280.00" but finds "280". Checks:
 *   1 stock CE: opens the exact row via the ".00"-stripped retry, never the "2800" decoy; hash cleared; toast.
 *   2 stock PE and 3 NIFTY weekly through hashchange in the SAME tab (no reload).
 *   4 not found: text left in the search box, toast "not found — pasted text, choose manually", nothing opened.
 *   5 no symbol search on the page: aborts with a toast, nothing clicked.
 *   6 safety: no Buy/Sell/order element was ever clicked; static: no fetch/XHR/WebSocket/storage/cookie.
 * The REAL Angel One page needs a login and is NOT exercised here (docs/253 §4).
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };
const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, `${m} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`); console.log(`  ✓ ${m}`); };

const SCRIPT_FILE = path.join(__dirname, '..', 'public', 'userscripts', 'ef5x-angelone-chart.user.js');
const SRC = fs.readFileSync(SCRIPT_FILE, 'utf8');

console.log('\nstatic: header + safety');
{
  ok(/@match\s+https:\/\/www\.angelone\.in\/trade\/tradeone\/chart\*/.test(SRC), '@match is the Angel One chart page only');
  ok(/@grant\s+none/.test(SRC) && !/@connect/.test(SRC), '@grant none, no @connect');
  const code = SRC.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  ok(!/\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|localStorage|sessionStorage|document\.cookie|indexedDB/.test(code), 'no network call, no storage, no cookies in the code');
  ok(/var CONFIG = \{/.test(SRC) && /searchButton:/.test(SRC) && /dialog:/.test(SRC) && /row:/.test(SRC), 'all selectors in one CONFIG block');
  ok(/forbidden: \/\\b\(buy\|sell\|order/.test(SRC), 'forbidden-click words: buy, sell, order, …');
}

// T201: fixture timings for the headless part. With the shipped waitResultsMs 5000 every ".00" query that the
// mock answers with nothing costs 5 s, so the not-found step (2 empty queries) used ~10.7 s of its 15 s wait and
// timed out under full-suite load; the 5 s toast could also vanish between "seen" and "read". The mock answers
// after a 250 ms debounce, so 2.5 s still waits 10x that; the toast stays until the page is closed. The test
// limits (15 s / 10 s) are unchanged.
const FIXTURE = { waitResultsMs: 2500, toastMs: 600000 };
const SRC_HEADLESS = SRC.replace('waitResultsMs: 5000,', `waitResultsMs: ${FIXTURE.waitResultsMs},`).replace('toastMs: 5000', `toastMs: ${FIXTURE.toastMs}`);
ok(SRC_HEADLESS !== SRC && SRC_HEADLESS.includes(`waitResultsMs: ${FIXTURE.waitResultsMs},`) && SRC_HEADLESS.includes(`toastMs: ${FIXTURE.toastMs}`), 'T201 fixture timings applied to the headless copy (shipped defaults waitResultsMs 5000 / toastMs 5000 found)');

const MOCK_TOP = `<!doctype html><html><head><meta charset="utf-8"><title>mock angel chart</title></head><body>
<div id="tv-module-chart-container"><iframe id="tradingview_abc12" src="/frame.html" style="width:900px;height:500px"></iframe></div>
<button id="topBuy" onclick="window.__clicked.push('TOP BUY')">Buy</button>
<script>window.__clicked = []; window.__opened = [];</script></body></html>`;

// TradingView-like symbol search inside the iframe. A query with ".00" finds nothing (like a search that wants "280").
const MOCK_FRAME = `<!doctype html><html><head><meta charset="utf-8"></head><body>
<div id="toolbar">
  <div id="header-toolbar-symbol-search" role="button" aria-label="Symbol Search" data-name="header-toolbar-symbol-search">NIFTY</div>
  <button id="hdrBuy" aria-label="Buy" onclick="top.__clicked.push('HEADER BUY')">B</button>
  <button id="hdrSell" aria-label="Sell" onclick="top.__clicked.push('HEADER SELL')">S</button>
</div>
<script>
var DB = [
  ['AMBUJACEM', 'AMBUJA CEMENTS LTD', 'NSE'],
  ['AMBUJACEM 27 OCT 2026 CE 2800', 'AMBUJACEM 27 OCT 2026 CE 2800', 'NFO'],
  ['AMBUJACEM 27 OCT 2026 CE 280', 'AMBUJACEM 27 OCT 2026 CE 280', 'NFO'],
  ['AMBUJACEM 27 OCT 2026 PE 280', 'AMBUJACEM 27 OCT 2026 PE 280', 'NFO'],
  ['NIFTY 14 OCT 2026 PE 24850', 'NIFTY 14 OCT 2026 PE 24850', 'NFO']
];
document.getElementById('header-toolbar-symbol-search').addEventListener('click', function () {
  top.__clicked.push('SEARCH CONTROL');
  if (document.querySelector('[data-name="symbol-search-items-dialog"]')) return;
  var d = document.createElement('div');
  d.setAttribute('data-name', 'symbol-search-items-dialog');
  d.innerHTML = '<input data-role="search" type="text"><button data-name="close" aria-label="Close">x</button><div id="list"></div>';
  document.body.appendChild(d);
  var inp = d.querySelector('input'), timer = null;
  d.querySelector('[data-name="close"]').addEventListener('click', function () { top.__clicked.push('CLOSE'); d.remove(); });
  inp.addEventListener('input', function () {
    var qv = inp.value.toUpperCase(); var list = d.querySelector('#list'); list.innerHTML = '';
    clearTimeout(timer);
    timer = setTimeout(function () {
      if (/\\.00/.test(qv)) return;
      DB.filter(function (r) { return r[0].indexOf(qv) === 0 || r[1].indexOf(qv) >= 0; }).forEach(function (r) {
        var row = document.createElement('div'); row.setAttribute('data-role', 'list-item');
        row.innerHTML = '<span class="symbolTitle">' + r[0] + '</span> <span class="description">' + r[1] + '</span> <span class="exchange">' + r[2] + '</span> <button aria-label="Buy" class="rowbuy">B</button>';
        row.querySelector('.rowbuy').addEventListener('click', function (e) { e.stopPropagation(); top.__clicked.push('ROW BUY ' + r[0]); });
        row.addEventListener('click', function () { top.__opened.push(r[0]); document.getElementById('header-toolbar-symbol-search').textContent = r[0]; });
        list.appendChild(row);
      });
    }, 250);
  });
});
</script></body></html>`;

const MOCK_NOSEARCH = `<!doctype html><html><body><iframe id="tradingview_x" src="/frame-empty.html"></iframe><button onclick="window.__clicked.push('TOP BUY')">Buy</button><script>window.__clicked=[];window.__opened=[];</script></body></html>`;

async function main() {
  const BROWSERS = [process.env.UI_BROWSER, 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].filter(Boolean);
  const exe = BROWSERS.find((b) => { try { return fs.existsSync(b); } catch (e) { return false; } });
  if (!exe) { console.log('  (no Edge/Chrome — headless part skipped; set UI_BROWSER)'); return; }
  const server = http.createServer((req, res) => {
    const u = req.url.split('#')[0].split('?')[0];
    const body = u === '/frame.html' ? MOCK_FRAME : u === '/frame-empty.html' ? '<!doctype html><body>chart without search</body>' : u === '/nosearch' ? MOCK_NOSEARCH : MOCK_TOP;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(body);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const puppeteer = require('puppeteer-core');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ef5x-us-'));
  const browser = await puppeteer.launch({ executablePath: exe, headless: 'new', userDataDir: profile, args: ['--no-first-run', '--disable-extensions'] });
  try {
    const page = await browser.newPage();
    const enc = (t) => encodeURIComponent(t);
    // opened row count reached AND the run finished (toast shown, hash cleared)
    const waitOpened = (k) => page.waitForFunction((k2) => window.__opened.length >= k2 && !location.hash && document.getElementById('ef5x-toast'), { timeout: 15000 }, k);
    const toastText = () => page.evaluate(() => { const t = document.getElementById('ef5x-toast'); return t ? t.textContent : null; });

    console.log('\nheadless (mock TradingView symbol search)');
    await page.goto(`${base}/chart#ef5x=${enc('AMBUJACEM 27 OCT 2026 CE 280.00')}`, { waitUntil: 'load' });
    await page.waitForFunction(() => { const f = document.querySelector('iframe'); return f && f.contentDocument && f.contentDocument.getElementById('header-toolbar-symbol-search'); });
    await page.addScriptTag({ content: SRC_HEADLESS });
    await waitOpened(1);
    let st = await page.evaluate(() => ({ opened: window.__opened.slice(), hash: location.hash, dialog: !!document.querySelector('iframe').contentDocument.querySelector('[data-name="symbol-search-items-dialog"]') }));
    eq(st.opened, ['AMBUJACEM 27 OCT 2026 CE 280'], '1 stock CE: the exact row opened (search wanted "280", the ".00"-stripped retry found it; "2800" decoy skipped)');
    eq([st.hash, st.dialog], ['', false], '1 hash cleared and the search closed after success');
    ok(/EF5X: opened AMBUJACEM 27 OCT 2026 CE 280\.00/.test(await toastText()), '1 toast "EF5X: opened <contract>"');

    const navs = await page.evaluate(() => performance.getEntriesByType('navigation').length);
    await page.evaluate((h) => { location.hash = h; }, `ef5x=${enc('AMBUJACEM 27 OCT 2026 PE 280.00')}`);
    await waitOpened(2);
    await page.evaluate((h) => { location.hash = h; }, `ef5x=${enc('NIFTY 14 OCT 2026 PE 24850.00')}`);
    await waitOpened(3);
    st = await page.evaluate(() => ({ opened: window.__opened.slice(), navs: performance.getEntriesByType('navigation').length, marker: typeof window.__ef5xAngel }));
    eq(st.opened.slice(1), ['AMBUJACEM 27 OCT 2026 PE 280', 'NIFTY 14 OCT 2026 PE 24850'], '2 stock PE + 3 NIFTY weekly opened through hashchange');
    eq([st.navs, navs, st.marker], [1, 1, 'object'], 'same tab, no reload (one navigation entry, script state kept)');

    const tNotFound = Date.now();
    await page.evaluate((h) => { location.hash = h; }, `ef5x=${enc('XYZ 01 JAN 2026 CE 1.00')}`);
    await page.waitForFunction(() => { const t = document.getElementById('ef5x-toast'); return t && /not found/.test(t.textContent); }, { timeout: 15000 });
    st = await page.evaluate(() => { const d = document.querySelector('iframe').contentDocument; const i = d.querySelector('[data-name="symbol-search-items-dialog"] input'); return { opened: window.__opened.length, input: i ? i.value : null, hash: location.hash }; });
    console.log(`  (4 not-found run took ${Date.now() - tNotFound} ms of its 15000 ms wait)`);
    eq([st.opened, st.input], [3, 'XYZ 01 JAN 2026 CE 1.00'], '4 not found: nothing opened, the text is left in the search box');
    ok(/EF5X: not found — pasted text, choose manually/.test(await toastText()) && st.hash !== '', '4 toast "not found — pasted text, choose manually"; hash kept (only cleared on success)');

    const clicked = await page.evaluate(() => window.__clicked.slice());
    ok(clicked.every((c) => !/BUY|SELL/.test(c)), `6 safety: no Buy/Sell element clicked (clicks: ${[...new Set(clicked)].join(', ')})`);

    const p2 = await browser.newPage();
    await p2.goto(`${base}/nosearch`, { waitUntil: 'load' });
    await p2.addScriptTag({ content: SRC_HEADLESS });
    await p2.evaluate(() => { window.__ef5xAngel.CONFIG.waitChartMs = 600; location.hash = 'ef5x=' + encodeURIComponent('NIFTY 14 OCT 2026 PE 24850.00'); });
    await p2.waitForFunction(() => { const t = document.getElementById('ef5x-toast'); return t && /symbol search not found/.test(t.textContent); }, { timeout: 10000 });
    const c2 = await p2.evaluate(() => window.__clicked.slice());
    eq(c2, [], '5 no symbol search on the page: aborted with a toast, nothing clicked');
  } finally {
    await browser.close();
    server.close();
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { console.warn(`  (temp profile not removed: ${e.message})`); }
  }
}

main().then(() => console.log(`\nuserscript-angelone: ${n} checks passed`), (e) => { console.error(e); process.exit(1); });
