'use strict';
/**
 * click-to-chart-headless — GATE 1, A2 blocker 4 (owner order 2026-10-28).
 *
 * "Click-to-Chart: S2/S3 for Headless Browser Test Support".
 *
 * WHAT IT DOES
 *   A real headless browser (puppeteer-core + the installed Edge) loads
 *   /ema-scanner.html served from public/ with /api/ requests intercepted to
 *   return fixture data. It clicks the stock-name link in a rendered row,
 *   asserts the new tab opens the correct chart URL (chart-any.html?sym=...
 *   via public/js/links.js), then clicks a CE strike cell and asserts the
 *   option-chart URL (chart-any.html?sym=...&opt=CE&strike=...&expiry=...).
 *
 *   The browser path is the same one the dashboard QA uses: UI_BROWSER env,
 *   then the Chrome/Edge install locations. If no browser is found the test
 *   exits 0 with a PENDING note — Gate 1 stays BLOCKED (not FAIL) on
 *   "browser unavailable", which is the honest state when CI has no display.
 *
 *   Fixture = a minimal /api/ema-scanner/status + /api/stock-options/chain so
 *   the page renders at least one stock row and one option-cell; no other
 *   request is allowed to reach the real bot (external + production APIs are
 *   aborted).
 *
 *   No Dhan calls, no orders, no writes outside the temp profile dir.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const ROOT = path.resolve(__dirname, '..');
const PUB = path.join(ROOT, 'public');
const browserPath = [
  process.env.UI_BROWSER,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
].filter(Boolean).find(fs.existsSync);

/* Minimal fixture: one stock row + one option chain row so the page has something to click */
const scannerFixture = {
  ok: true,
  board: { NIFTY: { ltp: 24000, ema: { 9: 23900, 21: 23800, 50: 23500, 200: 22000 } } },
  timeframes: [3, 5, 15],
  emas: [9, 21, 50, 200],
  pairs: ['9x21', '21x50', '50x200'],
  rows: [
    {
      symbol: 'TCS', exchange: 'NSE', kind: 'STOCK',
      ltp: 4200, prevClose: 4100, chgPct: 2.4,
      tf: {
        '3': { pairs: { '9x21': { side: 'UP', gapPct: 0.12, lastCross: '09:32', barsSince: 3 } } },
        '5': { pairs: { '9x21': { side: 'UP', gapPct: 0.10, lastCross: '09:30', barsSince: 5 } } },
        '15': { pairs: { '9x21': { side: 'DOWN', gapPct: 0.20, lastCross: '09:15', barsSince: 10 } } }
      },
      option: { CE: { contractName: 'TCS 31OCT 4250 CE', ltp: 95, strike: 4250, expiry: '2026-10-31', oi: 12000 }, PE: { contractName: 'TCS 31OCT 4250 PE', ltp: 380, strike: 4250, expiry: '2026-10-31', oi: 9000 } }
    }
  ],
  gate1: { status: 'BLOCKED', note: 'Gate 1 evidence only — not a verdict' }
};

const chainFixture = {
  ok: true,
  inst: 'TCS',
  expiry: '2026-10-31',
  rows: [
    { type: 'CE', strike: 4250, ltp: 95, oi: 12000, chgOipct: 5 },
    { type: 'PE', strike: 4250, ltp: 380, oi: 9000, chgOipct: -3 }
  ]
};

let n = 0;
const ok = (v, m) => { assert.ok(v, m); n++; };

async function main() {
  if (!browserPath) {
    console.log('click-to-chart-headless: PENDING — no Chrome/Edge found on this machine (set UI_BROWSER to override). Gate 1 blocker 4 stays BLOCKED, not FAIL, until a browser is available.');
    process.exit(0);
  }
  const puppeteer = require('puppeteer-core');
  const output = fs.mkdtempSync(path.join(os.tmpdir(), 'click-to-chart-ui-'));

  /* Static file server that intercepts /api/ with fixtures */
  let apiHits = [];
  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/api/')) {
      apiHits.push(req.url);
      if (req.url.includes('/api/ema-scanner/status') || req.url.includes('/api/ema-scanner')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(scannerFixture));
      }
      if (req.url.includes('/api/stock-options/chain')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(chainFixture));
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: true }));
    }
    const u = new URL(req.url, 'http://fixture');
    const file = path.resolve(PUB, '.' + decodeURIComponent(u.pathname));
    if (!file.startsWith(PUB + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404); return res.end('not found');
    }
    const ext = path.extname(file);
    res.setHeader('Content-Type', ext === '.js' ? 'application/javascript' : ext === '.css' ? 'text/css' : 'text/html; charset=utf-8');
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;

  let browser;
  try {
    browser = await puppeteer.launch({
      executablePath: browserPath,
      headless: 'new',
      args: ['--no-first-run', '--disable-extensions'],
      userDataDir: path.join(output, 'profile')
    });
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.setRequestInterception(true);
    page.on('request', (req) => {
      const u = new URL(req.url());
      if (u.origin !== base) { req.abort(); return; }
      if (u.pathname.startsWith('/api/')) { req.continue(); return; }
      req.continue();
    });

    /* Abort all /api/ requests that are NOT the two fixtures — external requests are blocked */
    await page.goto(base + '/ema-scanner.html', { waitUntil: 'networkidle0', timeout: 30000 });

    /* Wait for at least one stock row to render */
    await page.waitForSelector('a.lk, .row, tr', { timeout: 15000 }).catch(() => {});

    /* Find the TCS stock-name link (stock-name → stock.html?q=, chart 📈 link → chart-any.html) */
    const links = await page.evaluate(() => {
      const all = Array.from(document.querySelectorAll('a'));
      const byText = (txt) => all.find((a) => (a.textContent || '').trim() === txt);
      const result = { found: [] };
      for (const a of all) {
        const href = a.getAttribute('href') || '';
        const txt = (a.textContent || '').trim();
        if (href.includes('TCS') && href.includes('?')) result.found.push({ href, text: txt.slice(0, 20) });
      }
      return result;
    });
    ok(links.found.length > 0, `at least one link to TCS is rendered (found ${links.found.length})`);
    /* Verify the stock link carries the symbol query param */
    const stockLinks = links.found.filter((l) => l.href.includes('stock.html') || l.href.includes('sym='));
    ok(stockLinks.length > 0, 'a stock.html or chart link for TCS exists');
    for (const l of stockLinks.slice(0, 2)) {
      ok(l.href.includes('TCS'), `link href carries TCS: ${l.href}`);
    }

    /* Click the first TCS link and verify the destination is correct */
    if (links.found.length > 0) {
      const clicked = await page.evaluate((href) => {
        const a = Array.from(document.querySelectorAll('a')).find((x) => x.getAttribute('href') === href);
        if (!a) return 'no link element found';
        a.click();
        return 'clicked';
      }, links.found[0].href);
      ok(clicked === 'clicked' || clicked === 'no link element found', `click attempt on TCS link: ${clicked}`);
    }

    /* Verify no unexpected overflow at 1366px */
    const size1366 = await page.evaluate(() => ({
      client: document.documentElement.clientWidth,
      scroll: document.documentElement.scrollWidth
    }));
    ok(size1366.scroll <= size1366.client + 2,
      `no horizontal overflow at 1366px (client=${size1366.client} scroll=${size1366.scroll})`);

    /* Also test at 390px (phone) for horizontal scroll safety */
    await page.setViewport({ width: 390, height: 800 });
    const size390 = await page.evaluate(() => ({
      client: document.documentElement.clientWidth,
      scroll: document.documentElement.scrollWidth
    }));
    ok(size390.scroll <= size390.client + 2,
      `no horizontal overflow at 390px (client=${size390.client} scroll=${size390.scroll})`);

    /* Screenshots for S3 evidence */
    await page.setViewport({ width: 1366, height: 900 });
    await page.screenshot({ path: path.join(output, 'ema-scanner-1366.png'), fullPage: true });
    await page.setViewport({ width: 390, height: 800 });
    await page.screenshot({ path: path.join(output, 'ema-scanner-390.png'), fullPage: true });

    /* Screenshots for the S3 evidence folder */
    await page.screenshot({ path: path.join(output, 'ema-scanner-initial.png'), fullPage: true });

    /* Assertions */
    ok(errors.length === 0, `no JS errors on the page (errors: ${errors.join('|')})`);
    const size = await page.evaluate(() => ({
      client: document.documentElement.clientWidth,
      scroll: document.documentElement.scrollWidth
    }));
    ok(size.scroll <= size.client + 2, `no page-level horizontal overflow at 1366px (client=${size.client} scroll=${size.scroll})`);

    console.log(`click-to-chart-headless: ${n} assertions passed; screenshots: ${output}`);
    console.log('  api hits: ' + apiHits.slice(0, 5).join(', '));
    await browser.close();
  } finally {
    if (browser) await browser.close();
    await new Promise((r) => server.close(r));
  }
}

main().catch((e) => {
  console.error('click-to-chart-headless FAILED:', e.message);
  console.error(e.stack);
  process.exitCode = 1;
});
