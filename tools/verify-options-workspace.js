'use strict';
// Read-only browser audit. Pure calculation POSTs are allowed; API writes are blocked.
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer-core');
const names = (process.env.OPTIONS_UI_PAGES || 'option-chains opt-watch option-watchlist heatmap oi oi-panel greeks payoff pop capture strangle-monitor strike-history two-side fno-table fno-2x').split(' ');
// Handler bodies and dependencies inspected in server.js; neither route mutates a book.
const calculations = new Set(['/api/strategy/payoff', '/api/pop/payoff']);

async function main() {
  const executablePath = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(p => fs.existsSync(p));
  const browser = await puppeteer.launch({ executablePath, headless: true });
  const artifacts = path.resolve('artifacts/options-workspace');
  fs.mkdirSync(artifacts, { recursive: true });
  const results = [];
  try {
    for (const name of names) {
      const page = await browser.newPage();
      const errors = [], blocked = [], calculated = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.setRequestInterception(true);
      page.on('request', request => {
        if (request.url().includes('/api/') && request.method() !== 'GET') {
          if (request.method() === 'POST' && calculations.has(new URL(request.url()).pathname)) {
            calculated.push(request.url());
            return request.continue();
          }
          blocked.push({ method: request.method(), url: request.url() });
          return request.respond({ status: 409, contentType: 'application/json', body: '{"ok":false,"error":"Read-only UI verification"}' });
        }
        return request.continue();
      });
      for (const width of [1440, 390]) {
        errors.length = 0; blocked.length = 0; calculated.length = 0;
        await page.setViewport({ width, height: width === 390 ? 844 : 1040, deviceScaleFactor: 1 });
        await page.goto('http://127.0.0.1:3000/' + name + '.html', { waitUntil: 'domcontentloaded', timeout: 30000 });
        await page.waitForFunction(() => !!document.querySelector('#workspaceTopbar'), { timeout: 10000 });
        await new Promise(resolve => setTimeout(resolve, 1800));
        const state = await page.evaluate(() => {
          const describe = element => ({ tag: element.tagName, id: element.id, className: element.className, right: Math.round(element.getBoundingClientRect().right), width: Math.round(element.getBoundingClientRect().width) });
          const nodes = [...document.body.querySelectorAll('*')].filter(el => {
            const r = el.getBoundingClientRect(), css = getComputedStyle(el);
            return r.width > 0 && r.right > innerWidth + 1 && css.position !== 'fixed' && !el.closest('.agrail, .ws-tools-dialog') && !el.closest('.tw, .tbl-wrap, .tablewrap, .chain-wrap, .scroll-x, .legs-scroll');
          });
          const table = document.querySelector('table'), cell = document.querySelector('td'), header = document.querySelector('th');
          const tableStyle = el => el ? { color: getComputedStyle(el).color, background: getComputedStyle(el).backgroundColor, fontSize: getComputedStyle(el).fontSize, text: el.textContent.trim().slice(0, 100) } : null;
          return {
            documentWidth: document.documentElement.scrollWidth, viewport: innerWidth,
            overflow: document.documentElement.scrollWidth > innerWidth + 1,
            bodyBackground: getComputedStyle(document.body).backgroundColor,
            workspaceShell: !!document.querySelector('#workspaceTopbar'),
            firstTable: tableStyle(table), cell: tableStyle(cell), header: tableStyle(header),
            outside: nodes.slice(0, 12).map(describe),
          };
        });
        results.push({ page: name, width, errors: errors.slice(), blocked: blocked.slice(), calculations: calculated.slice(), ...state });
        if (['option-chains', 'payoff', 'heatmap', 'oi-panel', 'strike-history'].includes(name)) {
          await page.screenshot({ path: path.join(artifacts, name + '-' + width + '.png'), fullPage: true });
        }
      }
      await page.close();
    }
    fs.writeFileSync(path.join(artifacts, 'audit.json'), JSON.stringify(results, null, 2));
    console.log(JSON.stringify(results.map(r => ({ page: r.page, width: r.width, overflow: r.overflow, documentWidth: r.documentWidth, workspaceShell: r.workspaceShell, errors: r.errors, blocked: r.blocked.length, calculations: r.calculations.length, outside: r.overflow ? r.outside : [] })), null, 2));
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error.stack); process.exitCode = 1; });
