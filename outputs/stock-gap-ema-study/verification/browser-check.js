'use strict';
// Additive, read-only localhost report verification. Explicitly run only after
// the owner-authorized frozen report has been published. No broker or bot writes.
const fs = require('fs');
const path = require('path');
const os = require('os');
const ROOT = path.resolve(__dirname, '../../..');
const puppeteer = require(path.join(ROOT, 'node_modules', 'puppeteer-core'));
const ORIGIN = 'http://127.0.0.1:3000';
const REPORT = '/stock-gap-ema-study.html';
const ALLOWED = new Set([REPORT, '/stock-gap-ema-study.md', '/stock-gap-ema-study.json']);
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

async function geometry(page) {
  return page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const tables = [...document.querySelectorAll('table')].map(table => {
      const box = table.getBoundingClientRect(), wrapper = table.parentElement;
      return { rows: table.rows.length, columns: table.rows[0]?.cells.length || 0, left: box.left, right: box.right, width: box.width,
        wrapperWidth: wrapper.clientWidth, wrapperScrollWidth: wrapper.scrollWidth, wrapperOverflowX: getComputedStyle(wrapper).overflowX };
    });
    const text = document.body.innerText;
    return { title: document.title, lang: document.documentElement.lang, clientWidth: width,
      documentWidth: document.documentElement.scrollWidth, bodyWidth: document.body.scrollWidth,
      horizontalOverflow: document.documentElement.scrollWidth > width || document.body.scrollWidth > width,
      tables, tableCount: tables.length, h1: document.querySelector('h1')?.innerText,
      h2: [...document.querySelectorAll('h2')].map(node => node.innerText),
      invalidText: ['[object Object]', 'NaN', 'undefined'].filter(word => text.includes(word)),
      printButton: [...document.querySelectorAll('button')].find(button => button.innerText.includes('PDF'))?.getAttribute('onclick') || null,
      downloads: [...document.querySelectorAll('a[download]')].map(link => ({ text: link.innerText, href: link.getAttribute('href') })),
      navigation: [...document.querySelectorAll('nav a')].map(link => ({ text: link.innerText, href: link.getAttribute('href') })),
      navDisplay: getComputedStyle(document.querySelector('nav')).display,
      pageTextCharacters: text.length, openingText: text.slice(0, 1400) };
  });
}

async function main() {
  if (!fs.existsSync(path.join(ROOT, 'public', REPORT.slice(1)))) throw new Error('REPORT_NOT_PUBLISHED');
  if (!fs.existsSync(EDGE)) throw new Error('EXPECTED_EDGE_EXECUTABLE_MISSING');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'stock-gap-ui-'));
  let browser;
  const result = { checkedAt: new Date().toISOString(), report: ORIGIN + REPORT, profile, profilesPreserved: true,
    scope: 'HEADLESS_STATIC_REPORT_GET_ONLY', noPdfGenerated: true, results: [] };
  try {
    browser = await puppeteer.launch({ executablePath: EDGE, headless: true, userDataDir: profile,
      args: ['--disable-background-networking', '--disable-component-update', '--disable-sync', '--no-first-run', '--no-default-browser-check'] });
    for (const [name, width, height] of [['desktop', 1440, 1000], ['mobile', 390, 844]]) {
      const page = await browser.newPage(), errors = [], consoleErrors = [], requests = [], blocked = [];
      await page.setViewport({ width, height, deviceScaleFactor: 1, isMobile: name === 'mobile', hasTouch: name === 'mobile' });
      await page.setRequestInterception(true);
      page.on('request', request => {
        let url; try { url = new URL(request.url()); } catch (_) {}
        if (request.method() === 'GET' && url?.origin === ORIGIN && ALLOWED.has(url.pathname) && !url.search) {
          requests.push({ method: request.method(), path: url.pathname }); request.continue();
        } else { blocked.push({ method: request.method(), url: request.url() }); request.abort(); }
      });
      page.on('pageerror', error => errors.push(String(error.message || error)));
      page.on('console', message => { if (message.type() === 'error') consoleErrors.push({ text: message.text(), url: message.location().url || null }); });
      const response = await page.goto(ORIGIN + REPORT, { waitUntil: 'networkidle0', timeout: 15000 });
      await page.evaluate(() => document.fonts.ready);
      const normal = await geometry(page);
      const screenshot = path.join(__dirname, name + '.png');
      await page.screenshot({ path: screenshot, fullPage: true });
      await page.evaluate(() => document.querySelectorAll('details').forEach(details => { details.open = true; }));
      const expanded = await geometry(page);
      // Geometry at A4-like CSS width checks print-media table wrapping. It does
      // not assert PDF pagination or render a PDF artifact.
      await page.emulateMediaType('print');
      await page.setViewport({ width: 794, height: 1123, deviceScaleFactor: 1, isMobile: false });
      // A mobile-emulation change can reload the page. Reopen the disclosures
      // after that change, matching the actual Print/PDF button behavior.
      await page.evaluate(() => document.querySelectorAll('details').forEach(details => { details.open = true; }));
      const print = await geometry(page);
      const printTablesInside = print.tables.every(table => table.left >= -1 && table.right <= print.clientWidth + 1);
      const staticExports = await page.evaluate(async () => {
        const markdown = await fetch('/stock-gap-ema-study.md', { method: 'GET', cache: 'no-store' });
        const md = await markdown.text();
        const metadata = await fetch('/stock-gap-ema-study.json', { method: 'GET', cache: 'no-store' });
        let value = null; try { value = await metadata.json(); } catch (_) {}
        return { markdownStatus: markdown.status, markdownCharacters: md.length, markdownHasTitle: md.includes('GAP + EMA'),
          metadataStatus: metadata.status, metadataValid: !!value && typeof value === 'object' && Array.isArray(value.arms) && value.arms.length === 2,
          generatedAt: value?.generatedAt || null, days: Array.isArray(value?.days) ? value.days : null };
      });
      const unexpectedConsole = consoleErrors.filter(error => error.url !== ORIGIN + '/favicon.ico');
      const pass = response.status() === 200 && !normal.horizontalOverflow && !expanded.horizontalOverflow && !print.horizontalOverflow &&
        normal.tableCount === 4 && expanded.tableCount === 4 && print.tableCount === 4 && !normal.invalidText.length && !expanded.invalidText.length &&
        !print.invalidText.length && print.navDisplay === 'none' && printTablesInside && errors.length === 0 && unexpectedConsole.length === 0 &&
        normal.downloads.some(download => download.href === '/stock-gap-ema-study.md') && typeof normal.printButton === 'string' && normal.printButton.includes('window.print()') &&
        staticExports.markdownStatus === 200 && staticExports.markdownHasTitle && staticExports.metadataStatus === 200 && staticExports.metadataValid;
      result.results.push({ name, pass, httpStatus: response.status(), normal, expanded, print, printTablesInside,
        printScope: 'PRINT_MEDIA_GEOMETRY_ONLY_NOT_PDF_PAGINATION', staticExports, errors, consoleErrors, unexpectedConsole, requests, blocked, screenshot });
      await page.close();
    }
    result.pass = result.results.every(item => item.pass);
  } finally {
    if (browser) await browser.close();
  }
  fs.writeFileSync(path.join(__dirname, 'browser-check-result.json'), JSON.stringify(result, null, 2));
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  if (!result.pass) process.exitCode = 1;
  return result;
}
if (require.main === module) main().catch(error => { process.stderr.write(String(error.stack || error) + '\n'); process.exitCode = 1; });
module.exports = { main };
