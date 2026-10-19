'use strict';
/* Fixture-only browser QA. Static files are local and every API request is intercepted. */
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const puppeteer = require('puppeteer-core');
const ROOT = path.resolve(__dirname, '..'), PUB = path.join(ROOT, 'public');
const browserPath = [process.env.UI_BROWSER, 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].filter(Boolean).find(fs.existsSync);
if (!browserPath) throw new Error('Headless Chrome/Edge unavailable');
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'all-stock-news-ui-'));
let n = 0; const ok = (v, m) => { assert.ok(v, m); n++; };
const at = '2026-10-17T09:00:00.000Z';
const fixture = { ok: true, at, hours: 168, total: 3, stockCount: 2, symbols: ['HDFCBANK', 'TCS'], counts: { official: 1, lowSpread: 1, courtLegal: 1, fraudGovernance: 1, management: 1, employee: 1 },
  stockSummaries: [
    { symbol: 'TCS', total: 2, official: 1, lowSpread: 1, courtLegal: 0, fraudGovernance: 1, management: 1, employee: 1, maxScore: 81, latestAt: at },
    { symbol: 'HDFCBANK', total: 1, official: 0, lowSpread: 0, courtLegal: 1, fraudGovernance: 0, management: 0, employee: 0, maxScore: 62, latestAt: at },
  ],
  coverage: { requestedDays: 8, daysRead: 7, note: '1 day(s) have no saved stock-news file', mediaSources: [{ id: 'mint', name: 'Mint', status: 'UNKNOWN' }], filings: { lastOkAt: at } },
  rows: [
    { id: '1', at, title: 'TCS discloses fraud by an employee', symbols: ['TCS'], categories: ['FRAUD_GOVERNANCE', 'EMPLOYEE_LABOUR'], status: 'OFFICIAL_DISCLOSURE', official: true, correction: false, score: 81, material: true, spread: 'LOW_SPREAD', independentSources: 1, sources: [{ name: 'NSE', url: 'https://nseindia.com/a' }], redFlag: { name: 'fraud disclosed by company', severity: 'HIGH' } },
    { id: '2', at, title: 'High Court hears HDFCBANK petition', symbols: ['HDFCBANK'], categories: ['COURT_LEGAL'], status: 'CLAIMED', official: false, correction: false, score: 62, material: true, spread: 'MULTI_SOURCE', independentSources: 2, sources: [{ name: 'Mint', url: 'https://livemint.com/a' }, { name: 'ET', url: 'https://economictimes.indiatimes.com/a' }] },
    { id: '3', at, title: 'TCS appoints new CEO', symbols: ['TCS'], categories: ['CEO_MANAGEMENT'], status: 'MEDIA_REPORT', official: false, correction: false, score: 18, material: false, spread: 'SINGLE_SOURCE', independentSources: 1, sources: [{ name: 'Media', url: 'https://example.com/a' }] },
  ] };
async function main() {
  let apiAtServer = 0, external = 0, methods = [];
  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/api/')) { apiAtServer++; res.writeHead(500); return res.end(); }
    const u = new URL(req.url, 'http://fixture'), file = path.resolve(PUB, '.' + decodeURIComponent(u.pathname));
    if (!file.startsWith(PUB + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end(); }
    res.setHeader('Content-Type', path.extname(file) === '.js' ? 'application/javascript' : path.extname(file) === '.css' ? 'text/css' : 'text/html; charset=utf-8'); fs.createReadStream(file).pipe(res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${server.address().port}`; let browser;
  try {
    browser = await puppeteer.launch({ executablePath: browserPath, headless: 'new', args: ['--no-first-run', '--disable-extensions'], userDataDir: path.join(output, 'profile') });
    const page = await browser.newPage(), errors = []; page.on('pageerror', (e) => errors.push(e.message)); await page.setRequestInterception(true);
    page.on('request', (req) => { const u = new URL(req.url()); if (u.origin !== base && !req.url().startsWith('data:')) { external++; return req.abort(); } if (u.pathname === '/api/all-stock-news') { methods.push(req.method()); return req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(fixture) }); } if (u.pathname.startsWith('/api/')) return req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, count: 0, unread: 0 }) }); req.continue(); });
    for (const width of [1366, 390]) {
      await page.setViewport({ width, height: 900 }); await page.goto(base + '/all-stock-news.html', { waitUntil: 'networkidle0' });
      await page.waitForFunction(() => document.querySelectorAll('#rows tr').length === 3);
      ok((await page.$eval('#kLow', (e) => e.textContent)) === '1', 'LOW SPREAD KPI renders');
      ok((await page.$eval('#kStocks', (e) => e.textContent)) === '2' && (await page.$$eval('#summaryRows tr', (x) => x.length)) === 2, 'stock-wise Screener summary renders');
      ok((await page.$eval('#coverage', (e) => e.textContent)).includes('saved days 7/8'), 'coverage gap stays visible');
      ok((await page.$eval('#coverage', (e) => e.textContent)).includes('1 unknown'), 'unknown source health is not reported as healthy');
      ok((await page.$eval('#rows', (e) => e.textContent)).includes('બંધ / રદ') === false && (await page.$eval('#rows', (e) => e.textContent)).includes('Official filing'), 'claim/official state renders without inventing a closure');
      const size = await page.evaluate(() => ({ client: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth }));
      ok(size.scroll <= size.client + 1, `no page-level horizontal overflow at ${width}px`);
      await page.screenshot({ path: path.join(output, `all-stock-news-${width}.png`), fullPage: true });
    }
    await page.type('#search', 'court'); await page.waitForFunction(() => document.querySelectorAll('#rows tr').length === 1);
    ok((await page.$eval('#rows', (e) => e.textContent)).includes('High Court'), 'headline search filters locally');
    ok((await page.$eval('#kStocks', (e) => e.textContent)) === '1' && (await page.$eval('#summaryRows', (e) => e.textContent)).includes('HDFCBANK'), 'local search updates stock summary and KPI counts');
    await page.$eval('#search', (e) => { e.value = ''; e.dispatchEvent(new Event('input')); });
    await page.emulateMediaType('print');
    const pdfPath = path.join(output, 'all-stock-news-report.pdf'); await page.pdf({ path: pdfPath, format: 'A4', landscape: true, printBackground: true });
    ok(fs.statSync(pdfPath).size > 10000, 'A4 landscape PDF report renders with fixture data');
    ok(await page.$eval('#reportMeta', (e) => getComputedStyle(e.closest('.report-head')).display !== 'none' && e.textContent.includes('168 કલાક')), 'print report includes coverage/filter metadata');
    await page.emulateMediaType('screen');
    ok(methods.length >= 2 && methods.every((m) => m === 'GET'), 'page uses GET only');
    ok(errors.length === 0 && apiAtServer === 0 && external === 0, `no JS errors, production API or external requests (errors=${errors.join('|')}, api=${apiAtServer}, external=${external})`);
    console.log(`ui-all-stock-news-browser: ${n} passed; screenshots: ${output}`);
  } finally { if (browser) await browser.close(); await new Promise((r) => server.close(r)); }
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
