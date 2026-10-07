'use strict';
// Read-only checks of the shared workspace frame. Order/action requests are blocked.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer-core');

async function main() {
  const executablePath = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
  if (!executablePath) throw new Error('Install Chrome or Edge to verify the workspace');
  const base = process.env.DASHBOARD_TEST_URL || 'http://127.0.0.1:3000';
  const artifacts = path.resolve('artifacts'); fs.mkdirSync(artifacts, { recursive: true });
  const browser = await puppeteer.launch({ executablePath, headless: true });
  const results = [];
  try {
    const page = await browser.newPage();
    let statusFails = false;
    const errors = [], blocked = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setRequestInterception(true);
    page.on('request', request => {
      if (request.url().includes('/api/') && request.method() !== 'GET') { blocked.push(request.method() + ' ' + request.url()); return request.abort(); }
      if (statusFails && request.url().endsWith('/api/dashboard')) return request.respond({ status: 503, contentType: 'application/json', body: '{"ok":false}' });
      return request.continue();
    });
    for (const route of ['trade', 'option-chains', 'orb-scanner', 'data-panel', 'stock', 'news-panel', 'dashboard-advanced', 'health-dashboard', 'command-pro', 'workspace']) {
      errors.length = 0;
      await page.setViewport({ width: 1440, height: 1040 });
      await page.goto(base + '/' + route + '.html', { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#workspaceTopbar');
      await page.waitForFunction(() => document.querySelector('#workspaceMode').textContent !== 'MODE —');
      const desktop = await page.evaluate(() => ({
        headers: document.querySelectorAll('#workspaceTopbar').length,
        bg: getComputedStyle(document.body).backgroundColor,
        rail: document.querySelector('.agrail').getBoundingClientRect().width,
        top: getComputedStyle(document.body).paddingTop,
        tickerTop: document.querySelector('.agtk').getBoundingClientRect().top,
        catalog: window.agWorkspaceCatalog.length,
        mode: document.querySelector('#workspaceMode').textContent,
        overflow: document.documentElement.scrollWidth > innerWidth + 1,
        contextBelowCommands: document.querySelector('.desk-section-nav').getBoundingClientRect().top >= document.querySelector('.desk-command-row').getBoundingClientRect().bottom - 1,
      }));
      assert.strictEqual(desktop.headers, 1, route + ': duplicate/missing header');
      assert.strictEqual(desktop.bg, 'rgb(13, 17, 24)', route + ': inconsistent dark background');
      assert.strictEqual(desktop.rail, 224, route + ': inconsistent navigation width');
      assert.strictEqual(desktop.top, '104px'); assert.strictEqual(desktop.tickerTop, 74);
      assert(desktop.catalog > 50, 'Incomplete catalog');
      assert(desktop.contextBelowCommands, route + ': contextual links must sit below command actions');
      await page.keyboard.down('Control'); await page.keyboard.press('k'); await page.keyboard.up('Control');
      assert(await page.$eval('#workspaceTools', el => el.open));
      await page.type('#workspaceToolSearch', 'EMA');
      const matches = await page.$$eval('.ws-tool-link', links => links.filter(a => !a.hidden).map(a => a.textContent));
      assert(matches.length > 0 && matches.every(text => /ema/i.test(text)), 'Catalog filtering failed');
      await page.keyboard.press('Escape');
      assert(!await page.$eval('#workspaceTools', el => el.open));
      await page.click('#agrailTg');
      assert.strictEqual(await page.$eval('body', el => el.style.paddingLeft), '64px');
      await page.click('#agrailTg');
      assert.strictEqual(await page.$eval('#workspaceTopbar', el => el.style.left), '224px');
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: path.join(artifacts, 'workspace-' + route + '-desktop.png') });
      await page.setViewport({ width: 390, height: 844 });
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForFunction(() => document.querySelector('.agrail').getBoundingClientRect().right <= 0);
      const mobile = await page.evaluate(() => ({ overflow: document.documentElement.scrollWidth > innerWidth + 1, left: document.querySelector('#workspaceTopbar').getBoundingClientRect().left, padding: document.body.style.paddingLeft }));
      assert.strictEqual(mobile.left, 0, route + ': mobile header must align to viewport'); assert.strictEqual(mobile.padding, '0px');
      await page.screenshot({ path: path.join(artifacts, 'workspace-' + route + '-mobile.png') });
      await page.click('#agrailOpen');
      await page.waitForFunction(() => document.querySelector('.agrail').getBoundingClientRect().left >= -1);
      await page.click('#workspaceAllTools');
      assert(await page.$eval('#workspaceTools', el => el.open), 'Mobile tools unavailable');
      await page.keyboard.press('Escape');
      results.push({ route, desktop, mobile, errors: [...errors] });
    }
    // The library uses the authoritative catalog and keeps unavailable searches explicit.
    await page.setViewport({ width: 1440, height: 1040 });
    await page.goto(base + '/workspace.html', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.library-tool');
    const libraryCount = await page.$$eval('.library-tool', links => links.length);
    assert.strictEqual(libraryCount, await page.evaluate(() => window.agWorkspaceCatalog.length - 1));
    const commandLabels = await page.$$eval('.library-tool', links => links.filter(a => /\/(dashboard|command)\.html$/.test(a.getAttribute('href'))).map(a => a.textContent.trim()));
    assert.strictEqual(new Set(commandLabels).size, 2, 'Command tools must have distinct names');
    await page.type('#librarySearch', 'EMA');
    const libraryMatches = await page.$$eval('.library-tool', links => links.filter(a => !a.hidden).map(a => a.textContent));
    assert(libraryMatches.length > 0 && libraryMatches.every(text => /ema/i.test(text)));
    await page.$eval('#librarySearch', input => { input.value = 'no-such-tool-xyz'; input.dispatchEvent(new Event('input')); });
    assert(!await page.$eval('#libraryEmpty', el => el.hidden));
    await page.$eval('#librarySearch', input => { input.value = ''; input.dispatchEvent(new Event('input')); });
    assert.strictEqual(await page.$$eval('.library-tool', links => links.filter(a => !a.hidden).length), libraryCount);
    await page.type('.desk-nav-filter', 'EMA');
    assert(await page.$$eval('.desk-nav-group a', links => links.some(a => !a.hidden && /ema/i.test(a.textContent))));
    // Theme selection persists through reload and follows the user to another tool.
    await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), page.click('#workspaceTheme')]);
    await page.waitForSelector('#workspaceTopbar');
    assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
    assert.strictEqual(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(245, 246, 248)');
    await page.goto(base + '/trade.html', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#workspaceTopbar');
    assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
    await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), page.click('#workspaceTheme')]);
    await page.waitForSelector('#workspaceTopbar');
    assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
    await page.goto(base + '/stock.html?q=TCS&tab=propicks', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#workspaceTopbar');
    assert.strictEqual(await page.$eval('.ws-breadcrumb b', el => el.textContent), 'Strategy lab');
    assert(await page.$eval('.desk-group-links a[href="/stock.html?tab=propicks"]', el => el.getAttribute('aria-current') === 'page'));
    // A failed shared status fetch must explicitly withdraw the displayed mode.
    statusFails = true;
    await page.goto(base + '/data-panel.html', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.querySelector('#workspaceSession')?.textContent === 'Status unavailable');
    assert.strictEqual(await page.$eval('#workspaceMode', el => el.textContent), 'MODE —');
    statusFails = false;
    await page.goto(base + '/data-panel.html', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.querySelector('#workspaceMode')?.textContent.includes('ORDERS'));
    await page.goto(base + '/login.html', { waitUntil: 'domcontentloaded' });
    assert(!await page.$('.agrail')); assert(!await page.$('#workspaceTopbar'));
    const report = { ok: results.every(r => !r.desktop.overflow && !r.mobile.overflow && r.errors.length === 0), results, blocked };
    fs.writeFileSync(path.join(artifacts, 'workspace-verification.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    assert(report.ok, 'Workspace page errors/overflow: see artifacts/workspace-verification.json');
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error.stack); process.exitCode = 1; });
