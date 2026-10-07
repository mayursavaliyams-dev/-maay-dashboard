'use strict';
// Read-only browser checks of the rebuilt overview. No trade controls are submitted.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer-core');

async function main() {
  const executablePath = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(file => fs.existsSync(file));
  if (!executablePath) throw new Error('Chrome or Edge is required for the browser check');
  const base = process.env.DASHBOARD_TEST_URL || 'http://127.0.0.1:3000';
  const artifacts = path.resolve('artifacts'); fs.mkdirSync(artifacts, { recursive: true });
  const browser = await puppeteer.launch({ executablePath, headless: true });
  try {
    const page = await browser.newPage(), errors = [], apiCalls = [];
    let fail = false;
    page.on('pageerror', e => errors.push(e.message));
    await page.setRequestInterception(true);
    page.on('request', request => {
      if (request.url().includes('/api/')) {
        apiCalls.push({ method: request.method(), url: request.url() });
        if (request.method() !== 'GET') return request.abort();
      }
      return request.url().endsWith('/api/dashboard') && fail
        ? request.respond({ status: 503, contentType: 'application/json', body: '{"ok":false,"error":"verification outage"}' })
        : request.continue();
    });
    await page.setViewport({ width: 1440, height: 1040, deviceScaleFactor: 1 });
    await page.goto(base + '/dashboard.html', { waitUntil: 'networkidle0' });
    await page.waitForFunction(() => document.getElementById('lastUpdated').textContent.startsWith('Updated'));
    const initial = await page.evaluate(() => ({
      open: document.getElementById('openCount').textContent,
      priced: document.getElementById('pricedCount').textContent,
      pnl: document.getElementById('openPnl').textContent,
      quotes: Array.from(document.querySelectorAll('.quote-price')).map(el => el.textContent),
      cards: document.querySelectorAll('.market-card').length,
      tools: document.querySelectorAll('#toolsGrid a').length,
      overflow: document.documentElement.scrollWidth > innerWidth,
    }));
    assert.strictEqual(initial.cards, 3); assert(initial.tools > 30); assert(!initial.overflow, 'Desktop page overflows horizontally');
    await page.screenshot({ path: path.join(artifacts, 'dashboard-rebuild-desktop.png'), fullPage: true });
    await page.screenshot({ path: path.join(artifacts, 'dashboard-rebuild-preview.png') });
    await page.click('#allToolsBtn');
    await page.type('#toolSearch', 'EMA');
    const visibleTools = await page.$$eval('#toolsGrid a', links => links.filter(a => !a.hidden).map(a => a.textContent));
    assert(visibleTools.length > 0 && visibleTools.every(text => /ema/i.test(text)), 'Tool search does not filter catalog');
    await page.keyboard.press('Escape');
    await page.select('#chartInstrument', 'SENSEX');
    assert.strictEqual(await page.$eval('#chartDescription', el => el.textContent.startsWith('SENSEX')), true);
    await page.locator('[data-position-filter="BANKNIFTY"]').click();
    assert.strictEqual(await page.$eval('[data-position-filter="BANKNIFTY"]', el => el.getAttribute('aria-pressed')), 'true');
    await page.locator('[data-position-filter="ALL"]').click();
    await page.select('#chartInstrument', 'NIFTY');
    // Viewing and cancelling the stop dialog must never send a mutation.
    await page.click('#haltBtn'); await page.keyboard.press('Escape');
    assert(!apiCalls.some(r => r.method !== 'GET'), 'Browser test submitted a mutation');
    await page.setViewport({ width: 2560, height: 1440 });
    await page.evaluate(() => { window.scrollTo(0, 0); document.activeElement.blur(); });
    assert(!await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), 'Large desktop overflows');
    await page.screenshot({ path: path.join(artifacts, 'dashboard-rebuild-wide.png'), fullPage: true });
    await page.setViewport({ width: 390, height: 844 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForFunction(() => document.querySelector('.agrail').getBoundingClientRect().right <= 0);
    assert(!await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), 'Mobile page overflows');
    await page.screenshot({ path: path.join(artifacts, 'dashboard-rebuild-mobile.png'), fullPage: true });
    await page.click('#agrailOpen');
    await page.waitForFunction(() => document.querySelector('.agrail').getBoundingClientRect().left >= -1);
    assert(await page.$eval('.agrail', el => el.getBoundingClientRect().left >= -1), 'Mobile drawer did not open');
    await page.click('#allToolsBtn');
    assert(await page.$eval('#toolsDialog', el => el.open), 'Mobile tools are inaccessible');
    await page.keyboard.press('Escape');
    await page.setViewport({ width: 1440, height: 1040 });
    // Failed refresh must retain the prior book and label it as an older snapshot.
    fail = true;
    await page.click('#refreshBtn');
    await page.waitForFunction(() => document.getElementById('lastUpdated').textContent.startsWith('Update failed'));
    assert.strictEqual(await page.$eval('#openCount', el => el.textContent), initial.open);
    assert.strictEqual(await page.$eval('#dataBanner', el => el.hidden), false);
    assert.strictEqual(await page.$eval('#botState', el => el.textContent), 'Unverified');
    fail = false;
    await page.click('#refreshBtn');
    await page.waitForFunction(() => document.getElementById('lastUpdated').textContent.startsWith('Updated'));
    assert.deepStrictEqual(errors, [], 'Browser JavaScript errors');
    const report = { ok: true, initial, viewportChecks: ['1440x1040', '2560x1440', '390x844'], apiMethods: [...new Set(apiCalls.map(c => c.method))], screenshots: ['dashboard-rebuild-desktop.png', 'dashboard-rebuild-wide.png', 'dashboard-rebuild-mobile.png'] };
    fs.writeFileSync(path.join(artifacts, 'dashboard-verification.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally { await browser.close(); }
}

main().catch(error => { console.error(error.stack); process.exitCode = 1; });
