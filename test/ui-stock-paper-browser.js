'use strict';
/* Fixture-only headless browser integration. Every /api request is intercepted;
 * the ephemeral loopback server serves static public files only. No live bot or production writes.
 * Run: node test/ui-stock-paper-browser.js
 */
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const puppeteer = require('puppeteer-core'), FIX = require('./fixtures/stock-paper-ui');
const ROOT = path.resolve(__dirname, '..'), PUB = path.join(ROOT, 'public');
const browserPath = [process.env.UI_BROWSER, 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'].filter(Boolean).find(p => fs.existsSync(p));
if (!browserPath) throw new Error('Headless Edge/Chrome unavailable');
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'stock-paper-ui-'));
let n = 0; const check = (condition, label) => { assert.ok(condition, label); n++; };
const clone = x => JSON.parse(JSON.stringify(x));
const fixtureOffset = Date.parse('2026-10-16T11:00:10+05:30') - Date.now(), fixtureNow = () => Date.now() + fixtureOffset;
async function main() {
  let apiReachedServer = 0, externalRequests = 0;
  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/api/')) { apiReachedServer++; res.writeHead(500); return res.end('Fixture interception required'); }
    const url = new URL(req.url, 'http://fixture'), target = path.resolve(PUB, '.' + decodeURIComponent(url.pathname));
    if (!target.startsWith(PUB + path.sep) || !fs.existsSync(target) || !fs.statSync(target).isFile()) { res.writeHead(404); return res.end(); }
    const type = path.extname(target); res.setHeader('Content-Type', type === '.js' ? 'application/javascript' : type === '.css' ? 'text/css' : type === '.html' ? 'text/html; charset=utf-8' : 'application/octet-stream'); fs.createReadStream(target).pipe(res);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  let browser;
  try {
    browser = await puppeteer.launch({ executablePath: browserPath, headless: 'new', args: ['--no-first-run', '--disable-extensions'], userDataDir: path.join(output, 'profile') });
    const page = await browser.newPage(), errors = [], posts = [], quoteLots = [], movementRequests = [];
    let movementMode = 'UP', releaseMovement = null, movementActive = 0, movementMaxActive = 0, movementUniverseCalls = 0, movementUniverse404 = false;
    let watched = false, stale = false, deny = false, poll = 0, latestReport = null, latestCalls = 0;
    let matchRows = [];
    const positions = [], orders = [], closed = [];
    await page.evaluateOnNewDocument(offset => { const realNow = Date.now; Date.now = () => realNow() + offset; }, fixtureOffset);
    await page.evaluateOnNewDocument(() => { const interval = window.setInterval; window.setInterval = (fn, ms, ...args) => interval(fn, ms === 15000 ? 1000 : ms, ...args); });
    page.on('pageerror', e => errors.push(e.message));
    await page.setViewport({ width: 1366, height: 900 }); await page.setRequestInterception(true);
    page.on('request', async req => {
      const u = new URL(req.url());
      if (u.origin !== base && !req.url().startsWith('data:')) { externalRequests++; return req.abort(); }
      if (!u.pathname.startsWith('/api/')) return req.continue();
      const method = req.method(), body = req.postData() ? JSON.parse(req.postData()) : null;
      const reply = (j, status = 200) => req.respond({ status, contentType: 'application/json', body: JSON.stringify(j) });
      if (method === 'POST') {
        posts.push({ path: u.pathname, body, headers: req.headers() });
        if (deny) return reply({ ok: false, reason: 'Fixture access denied' }, 403);
      }
      if (u.pathname === '/api/stock-paper/universe') return reply({ ok: true, symbols: ['HDFCBANK', 'TCS'] });
      if (u.pathname === '/api/stock-paper/movement/alerts') return reply({ ok: true, running: true, marketOpen: true, ready: 1, universe: 2, lastScanAt: new Date(fixtureNow()).toISOString(), rows: matchRows });
      if (u.pathname === '/api/stock-paper/movement/universe') { movementUniverseCalls++; return movementUniverse404 ? reply({ ok: false, reason: 'Missing index universe' }, 404) : reply({ ok: true, indices: FIX.movementIndices }); }
      if (u.pathname === '/api/stock-paper/movement') {
        const symbol = u.searchParams.get('symbol'), mode = movementMode;
        movementRequests.push({ symbol, method }); movementActive++; movementMaxActive = Math.max(movementMaxActive, movementActive);
        try {
          if (mode === 'DELAY') await new Promise(resolve => { releaseMovement = resolve; });
          if (mode === 'FAIL') return await reply({ ok: false, reason: 'Fixture unavailable' }, 503);
          if (mode === '404') return await reply({ ok: false, reason: 'Missing route' }, 404);
          const factory = FIX.movementIndices.includes(symbol) ? FIX.indexMovement : FIX.movement;
          const movement = factory(symbol, mode === 'DOWN' ? 'DOWN' : 'UP', fixtureNow() - (mode === 'STALE' ? 80000 : 0));
          movement.supertrendEma = { version: 'supertrend-ema-v1', length: 10, factor: 2, emaFast: 9, emaSlow: 21, status: 'SIGNAL', direction: mode === 'DOWN' ? 'DOWN' : 'UP', studySide: mode === 'DOWN' ? 'PUT' : 'CALL', signalId: symbol + ':fixture', score: 10, line: 1695, ema9: 1700, ema21: 1698, cancelLevel: 1700, reasonGu: 'પૂર્ણ candle પર બંનેની નવી પુષ્ટિ મળી.' };
          if (mode === 'WAIT') { movement.status = 'WAIT'; movement.direction = null; movement.studySide = 'WAIT'; movement.reasons = ['હજુ એકતરફી ચાલની શરતો પૂર્ણ નથી.']; }
          return await reply(movement);
        } finally { movementActive--; }
      }
      if (u.pathname === '/api/stock-paper/contracts') {
        const symbol = u.searchParams.get('symbol');
        return reply({ ok: true, symbol, spot: 1701, expiries: [FIX.contract.expiry], expiry: FIX.contract.expiry,
          contracts: ['CE','PE'].flatMap((type, i) => [1700, 1720].map((strike, j) => ({ ...FIX.contract, symbol, type, strike, securityId: String(12345 + i * 10 + j) }))) });
      }
      if (u.pathname === '/api/stock-paper/quote') { quoteLots.push(u.searchParams.get('lots')); return reply({ ok: true, canBuy: watched && !stale, reason: watched ? null : 'Watch the selected contract',
        contract: { ...FIX.contract, symbol: u.searchParams.get('symbol'), expiry: u.searchParams.get('expiry'), securityId: u.searchParams.get('securityId'), strike: +u.searchParams.get('strike'), type: u.searchParams.get('type') },
        quote: watched ? { bid: 25, ask: 25.5, bidQty: 1100, askQty: 1100, ltp: 25.25, depthAt: fixtureNow() - (stale ? 20000 : 25), source: 'FIXTURE' } : { bid: null, ask: null, depthAt: null, ltp: null } }); }
      if (u.pathname === '/api/stock-paper/state') return reply({ ok: true, paper: true, now: Date.now(), session: { open: true, entryOpen: true }, limits: { capitalPerTrade: 25000, slPct: 30, targetPct: 60 }, orders, positions, closed, aiStatus: { available: true, model: 'fixture-model', busy: false } });
      if (u.pathname === '/api/stock-paper/watch') { watched = true; return reply({ ok: true }); }
      if (u.pathname === '/api/stock-paper/orders') {
        if (body.mode === 'LIMIT') { const order = { id: 'order-1', contract: body.contract, status: 'PENDING', lots: body.lots, limitPrice: body.limitPrice, createdAt: Date.now() }; orders.push(order); return reply({ ok: true, order }); }
        const position = { id: 'pos-1', contract: body.contract, lots: body.lots, qty: body.lots * body.contract.lot, entryPrice: body.maxAsk, mark: null, unrealized: null, status: 'OPEN', stopPrice: 17.85, targetPrice: 40.8, openedAt: Date.now() }; positions.push(position); return reply({ ok: true, position });
      }
      if (u.pathname === '/api/stock-paper/positions/pos-1/close') { closed.push({ ...positions.shift(), status: 'CLOSED', exitPrice: 26, pnl: 550, closedAt: Date.now(), exitReason: 'MANUAL' }); return reply({ ok: true }); }
      if (u.pathname === '/api/stock-paper/orders/order-1/cancel') { orders[0].status = 'CANCELLED'; return reply({ ok: true }); }
      if (u.pathname === '/api/stock-paper/reports/latest') { latestCalls++; return reply({ ok: true, report: latestReport && latestReport.symbol === u.searchParams.get('symbol') && latestReport.expiry === u.searchParams.get('expiry') ? latestReport : null }); }
      if (u.pathname === '/api/stock-paper/reports') { poll = 0; return reply({ ok: true, id: 'fixture-report', status: 'GENERATING' }); }
      if (u.pathname === '/api/stock-paper/reports/fixture-report') { poll++; const report = poll < 2 ? { id: 'fixture-report', symbol: 'HDFCBANK', expiry: FIX.contract.expiry, status: 'GENERATING', ai: { status: 'PENDING' } } : { ...FIX.report(), id: 'fixture-report' }; if (report.status !== 'GENERATING') latestReport = report; return reply({ ok: true, report }); }
      if (u.pathname === '/api/market-calendar') return reply({ holidays: [], yearCovered: true });
      if (u.pathname === '/api/option-system') return reply({ ok: true, values: { brokerChart: {} } });
      if (u.pathname === '/api/chart/universe') return reply({ ok: true, stocks: ['HDFCBANK'], indices: [] });
      if (u.pathname === '/api/indices') return reply({ ok: true, indices: [] });
      return reply({ ok: true, status: 'OK', rows: [] });
    });
    await page.goto(base + '/stock-paper.html', { waitUntil: 'networkidle0' });
    await page.waitForFunction(() => !document.querySelector('#spWatch').disabled);
    check(posts.length === 0, 'initial page load performs no mutating request');
    check((await page.$eval('#spAiStatus', e => e.textContent)).includes('fixture-model'), 'actual AI availability/model schema appears in overview');
    check(await page.$eval('#spAsk', e => e.textContent) === '—' && await page.$eval('#spBuy', e => e.disabled), 'missing Ask stays dash and blocks Live Paper Buy');
    const href = await page.$eval('#spOptionChart', e => e.getAttribute('href'));
    check(href.includes('tf=3') && href.includes('expiry=2026-10-27') && href.includes('type=CE') && href.includes('strike=1700'), 'browser exact option3m link preserves chosen identity');
    check(await page.$eval('#spContract .ag-ctr-brk', e => e.getAttribute('data-sid')) === '12345', 'existing broker helper receives exact security id');
    await page.waitForFunction(() => document.querySelector('#spMovementBody').textContent.includes('↑ ઉપરની'));
    check((await page.$eval('#spMovementBody', e => e.textContent)).includes('અભ્યાસ: CALL') && movementRequests[0].symbol === 'HDFCBANK', 'selected stock loads a fresh upward study with completed-candle metrics');
    check(await page.$eval('[data-supertrend-side]', e => e.dataset.supertrendSide) === 'CALL', 'SuperTrend + EMA fresh signal renders with existing movement request');
    check(await page.$eval('#spMovementSymbol', e => e.value) === '__STOCK__' && await page.$$eval('#spMovementSymbol option', xs => xs.length) === 6, 'separate movement selector defaults to the stock and loads five enabled indices');
    const stockOnlySymbols = await page.$$eval('#spSymbol option', xs => xs.map(x => x.value));
    check(stockOnlySymbols.join(',') === 'HDFCBANK,TCS' && !stockOnlySymbols.some(x => FIX.movementIndices.includes(x)), 'index universe never enters the stock order/news selector');
    await page.select('#spMovementSymbol', 'NIFTY');
    await page.waitForFunction(() => document.querySelector('#spMovementBody').textContent.includes('NIFTY') && document.querySelector('#spMovementBody').textContent.includes('ભાવ આધારિત તપાસ'));
    check((await page.$eval('#spMovementBody', e => e.textContent)).includes('VWAP / volume લાગુ પડતું નથી') && await page.$eval('#spSymbol', e => e.value) === 'HDFCBANK' && await page.$eval('#spType', e => e.value) === 'CE' && await page.$eval('#spStrike', e => e.value) === '1700', 'index selection uses price-only labels without changing stock/CE/strike');
    check((await page.$eval('#spReportSelection', e => e.textContent)).startsWith('HDFCBANK') && await page.$eval('#spBuy', e => e.disabled), 'index movement leaves report stock and paper eligibility unchanged');
    movementMode = 'DOWN'; await page.select('#spMovementSymbol', 'BANKNIFTY');
    await page.waitForFunction(() => document.querySelector('#spMovementBody').textContent.includes('BANKNIFTY') && document.querySelector('#spMovementBody').textContent.includes('અભ્યાસ: PUT'));
    const beforeStockChange = movementRequests.length;
    await page.select('#spSymbol', 'TCS'); await page.waitForFunction(() => document.querySelector('#spReportSelection').textContent.startsWith('TCS'));
    check(await page.$eval('#spMovementSymbol', e => e.value) === 'BANKNIFTY' && (await page.$eval('#spMovementBody', e => e.textContent)).includes('BANKNIFTY') && movementRequests.length === beforeStockChange, 'chosen index persists without refetching when the order/news stock changes');
    await page.select('#spMovementSymbol', '__STOCK__');
    await page.waitForFunction(() => document.querySelector('#spMovementBody').textContent.includes('TCS') && !document.querySelector('#spMovementBody').textContent.includes('ભાવ આધારિત તપાસ'));
    check(movementRequests.at(-1).symbol === 'TCS', 'returning to follow-stock mode uses the current order/news stock');
    movementMode = 'DELAY'; await page.select('#spMovementSymbol', 'NIFTY');
    for (let attempts = 0; !releaseMovement && attempts < 50; attempts++) await new Promise(resolve => setTimeout(resolve, 10));
    check(typeof releaseMovement === 'function', 'fixture holds an index response for the index-to-stock race');
    movementMode = 'UP'; await page.select('#spSymbol', 'HDFCBANK'); await page.select('#spMovementSymbol', '__STOCK__');
    check(!(await page.$eval('#spMovementBody', e => e.textContent)).includes('અભ્યાસ: PUT'), 'changing movement target clears the previous observation while the request is pending');
    releaseMovement(); releaseMovement = null;
    await page.waitForFunction(() => document.querySelector('#spMovementBody').textContent.includes('HDFCBANK') && document.querySelector('#spMovementBody').textContent.includes('↑ ઉપરની'));
    check(!(await page.$eval('#spMovementBody', e => e.textContent)).includes('ભાવ આધારિત તપાસ') && movementRequests.at(-1).symbol === 'HDFCBANK' && movementMaxActive === 1, 'late index response cannot overwrite the newer stock target or overlap a request');
    check(posts.length === 0 && movementUniverseCalls === 1, 'index selection and stock changes use zero POSTs and only one universe load');
    movementMode = 'DOWN'; await page.click('#spMovementRefresh');
    await page.waitForFunction(() => document.querySelector('#spMovementBody').textContent.includes('↓ નીચેની'));
    check((await page.$eval('#spMovementBody', e => e.textContent)).includes('અભ્યાસ: PUT') && await page.$eval('#spType', e => e.value) === 'CE' && await page.$eval('#spBuy', e => e.disabled), 'downward study changes neither option selection nor missing-quote buy eligibility');
    movementMode = 'STALE'; await page.click('#spMovementRefresh');
    await page.waitForFunction(() => document.querySelector('#spMovementBody').textContent.includes('માહિતી જૂની છે'));
    check((await page.$eval('#spMovementBody [data-movement-status]', e => e.dataset.movementStatus)) === 'WAIT', 'stale backend response loses its active direction');
    movementMode = 'FAIL'; await page.click('#spMovementRefresh');
    await page.waitForFunction(() => document.querySelector('#spMovementBody').textContent.includes('ચાલની માહિતી મળી નથી'));
    check((await page.$eval('#spMovementBody [data-movement-status]', e => e.dataset.movementStatus)) === 'UNAVAILABLE', 'failed refresh clears the prior movement');
    movementMode = '404'; await page.click('#spMovementRefresh');
    await page.waitForFunction(() => document.querySelector('#spMovementBody').textContent.includes('server update બાકી છે'));
    check((await page.$eval('#spMovementBody', e => e.textContent)).includes('Detection માટે server update બાકી છે'), 'old server route absence is explicit, not reported as no movement');
    movementMode = 'DELAY'; const movementCount = movementRequests.length; await page.click('#spMovementRefresh');
    for (let attempts = 0; !releaseMovement && attempts < 50; attempts++) await new Promise(resolve => setTimeout(resolve, 10));
    check(typeof releaseMovement === 'function', 'fixture holds one movement response to exercise a selection race');
    await page.click('#spRefresh'); await page.click('#spRefresh');
    check(movementRequests.length === movementCount + 1, 'repeated refresh does not overlap the in-flight movement GET');
    movementMode = 'DOWN'; await page.select('#spSymbol', 'TCS');
    check(!(await page.$eval('#spMovementBody', e => e.textContent)).includes('અભ્યાસ: CALL'), 'new stock selection immediately clears the previous direction');
    releaseMovement(); releaseMovement = null;
    await page.waitForFunction(() => document.querySelector('#spMovementBody').textContent.includes('TCS') && document.querySelector('#spMovementBody').textContent.includes('અભ્યાસ: PUT'));
    check(movementRequests.at(-1).symbol === 'TCS' && movementMaxActive === 1, 'late old-stock response is discarded and the latest selected stock is fetched once');
    movementMode = 'UP'; await page.select('#spSymbol', 'HDFCBANK');
    await page.waitForFunction(() => document.querySelector('#spMovementBody').textContent.includes('HDFCBANK') && document.querySelector('#spMovementBody').textContent.includes('↑ ઉપરની'));
    await page.evaluate(() => { const originalNow = Date.now; Date.now = () => originalNow() + 76000; window.fixtureResetMovementClock = () => { Date.now = originalNow; }; });
    await page.waitForFunction(() => document.querySelector('#spMovementBody').textContent.includes('માહિતી જૂની છે'));
    check(await page.$eval('#spMovementBody [data-movement-status]', e => e.dataset.movementStatus) === 'WAIT', 'displayed movement expires locally when no fresh response arrives for75seconds');
    await page.evaluate(() => window.fixtureResetMovementClock());
    movementMode = 'WAIT'; await page.click('#spMovementRefresh');
    await page.waitForFunction(() => document.querySelector('#spMovementBody').textContent.includes('હજુ એકતરફી ચાલની શરતો'));
    check(posts.length === 0 && movementRequests.every(r => r.method === 'GET'), 'movement selection and refresh generate only read requests and no paper orders');
    movementMode = 'UP'; await page.click('#spMovementRefresh'); await page.waitForFunction(() => document.querySelector('#spMovementBody').textContent.includes('↑ ઉપરની'));
    await page.click('#spWatch'); await page.waitForFunction(() => !document.querySelector('#spBuy').disabled);
    check(posts[0].path.endsWith('/watch') && posts[0].body.contract.instrument === 'OPTSTK', 'Watch is an explicit exact-contract action');
    await page.$eval('#spControlToken', e => { e.value = 'fixture-control-only'; });
    await page.$eval('#spLots', e => { e.value = '2'; e.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.waitForFunction(() => !document.querySelector('#spBuy').disabled);
    await page.click('#spBuy'); await page.waitForFunction(() => document.querySelector('#spOpenCount').textContent === '1');
    const buy = posts.find(p => p.path.endsWith('/orders'));
    check(quoteLots.includes('2'), 'quantity changes re-check eligibility for the actual selected lot count');
    check(buy.body.mode === 'LIVE' && buy.body.maxAsk === 25.5 && buy.body.lots === 2 && buy.body.contract.expiry === FIX.contract.expiry, 'Live Paper Buy submits exact displayed Ask ceiling, contract and lots');
    check(typeof buy.body.requestId === 'string' && buy.headers['x-control-token'] === 'fixture-control-only', 'POST uses idempotency id and control header');
    check(!page.url().includes('fixture-control-only') && !(await page.evaluate(() => JSON.stringify(localStorage))).includes('fixture-control-only'), 'credential never enters URL or local storage');
    check((await page.$eval('#spBookOpen', e => e.textContent)).includes('SL 17.85'), 'open position shows backend risk prices');
    await page.click('[data-action="close"]'); await page.waitForFunction(() => document.querySelector('#spOpenCount').textContent === '0');
    check(posts.some(p => p.path === '/api/stock-paper/positions/pos-1/close'), 'manual close submits only to paper position route');
    await page.click('input[name="spMode"][value="LIMIT"]'); await page.type('#spLimit', '24');
    await page.click('#spBuy'); await page.waitForFunction(() => document.querySelector('#spPendingCount').textContent === '1');
    const limit = posts.filter(p => p.path.endsWith('/orders')).at(-1);
    check(limit.body.mode === 'LIMIT' && limit.body.limitPrice === 24 && limit.body.maxAsk === undefined, 'Limit order preserves the entered limit without a live repricing field');
    await page.click('#spTabOrders'); await page.click('[data-action="cancel"]'); await page.waitForFunction(() => document.querySelector('#spPendingCount').textContent === '0');
    await page.click('#spTabHistory');
    check((await page.$eval('#spBookHistory', e => e.textContent)).includes('CANCELLED') && (await page.$eval('#spBookHistory', e => e.textContent)).includes('550.00'), 'history retains cancelled order and completed gross paper result');
    await page.click('#spGenerate'); await page.waitForFunction(() => document.querySelector('#spReportStatus').textContent === 'તૈયાર', { timeout: 10000 });
    const reportPost = posts.find(p => p.path.endsWith('/reports'));
    check(reportPost.body.symbol === 'HDFCBANK' && reportPost.body.expiry === FIX.contract.expiry && reportPost.body.newsDays === 7, 'report generation follows selected stock/expiry with bounded7day window');
    check(await page.$$eval('#spReportBody .sp-table', els => els.length) >= 5 && (await page.$eval('#spReportBody', e => e.textContent)).includes('સમાચાર અને OIને અલગ પુરાવા'), 'async report renders detailed factual tables and Gujarati AI narrative');
    check((await page.$eval('#spDownload', e => e.getAttribute('href'))).endsWith('/fixture-report/markdown') && !(await page.$eval('#spPrint', e => e.hidden)), 'saved report exposes Markdown and Print');
    await page.click('#spReportRefresh'); await page.waitForFunction(() => document.querySelector('#spReportStatus').textContent === 'તૈયાર', { timeout: 10000 });
    const reportRequests = posts.filter(p => p.path.endsWith('/reports'));
    check(reportRequests.length === 2 && reportRequests[0].body.requestId !== reportRequests[1].body.requestId, 'explicit report Refresh starts a new protected evidence request');
    await page.evaluate(() => { window.print = () => { window.fixturePrinted = true; }; }); await page.click('#spPrint');
    check(await page.evaluate(() => window.fixturePrinted === true), 'Print invokes the report print layout');
    check(await page.$$eval('#spReportBody a[target="_blank"]', els => els.every(e => e.rel.includes('noopener'))), 'all cited source tabs are isolated');
    stale = true; await page.click('input[name="spMode"][value="LIVE"]'); await page.click('#spRefresh'); await page.waitForFunction(() => document.querySelector('#spQuoteBadge').textContent.includes('જૂના'));
    check(await page.$eval('#spBuy', e => e.disabled), 'stale depth disables Live Paper Buy despite a displayed Ask');
    deny = true; await page.click('#spWatch'); await page.waitForFunction(() => document.querySelector('#spMessage').textContent.includes('પ્રવેશ મળ્યો નથી'));
    check(!(await page.$eval('#spMessage', e => e.textContent)).includes('fixture-control-only'), 'auth error remains readable without echoing credential'); deny = false;
    await page.click('#spRefresh'); await page.waitForFunction(() => document.querySelector('#spMessage').textContent === 'માહિતી ફરી મેળવી.');
    await page.select('#spMovementSymbol', 'NIFTY'); await page.waitForFunction(() => document.querySelector('#spMovementBody').textContent.includes('ભાવ આધારિત તપાસ'));
    check((await page.$eval('#spReportSelection', e => e.textContent)).startsWith('HDFCBANK') && movementUniverseCalls === 1, 'later index refresh keeps the completed stock report and does not reload the universe');
    await page.evaluate(() => { window.fixtureMatchToasts = []; window.UIKit.toast = x => window.fixtureMatchToasts.push(x); });
    matchRows = [{ id: 'fixture-match', at: new Date(fixtureNow()).toISOString(), title: 'HDFCBANK · SuperTrend + EMA · CALL અભ્યાસ', body: 'નવી પૂર્ણ 3-minute candle પર પુષ્ટિ. INFO_ONLY.' }];
    await page.waitForFunction(() => window.fixtureMatchToasts.length === 1 && document.querySelector('#spMatchAlerts').textContent.includes('HDFCBANK'));
    await new Promise(resolve => setTimeout(resolve, 1200));
    check(await page.evaluate(() => window.fixtureMatchToasts.length === 1), 'new match toast exactly once over repeated polls');
    for (const width of [1366, 390]) {
      await page.setViewport({ width, height: 900 }); await page.evaluate(() => window.scrollTo(0, 0)); await new Promise(resolve => setTimeout(resolve, 200));
      const sizes = await page.evaluate(() => ({ width: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth }));
      check(sizes.scroll <= sizes.width + 1, `no page-level sideways overflow at ${width}px (${sizes.scroll}/${sizes.width})`);
      await page.screenshot({ path: path.join(output, `stock-paper-${width}.png`), fullPage: true });
    }
    await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
    await page.screenshot({ path: path.join(output, 'stock-paper-mobile-light.png'), fullPage: true });
    const postsBeforeUniverseFailure = posts.length; movementUniverse404 = true;
    await page.reload({ waitUntil: 'networkidle0' });
    await page.waitForFunction(() => document.querySelector('#spMovementUniverseStatus').textContent.includes('server update બાકી છે') && document.querySelector('#spMovementBody').textContent.includes('HDFCBANK') && document.querySelector('#spReportStatus').textContent === 'તૈયાર');
    check(await page.$eval('#spMovementSymbol', e => e.value) === '__STOCK__' && await page.$eval('#spMovementSymbol', e => e.disabled) && await page.$$eval('#spMovementSymbol option', xs => xs.length) === 1, 'missing index-universe route leaves a clear message and working stock-follow mode');
    check(!(await page.$eval('#spWatch', e => e.disabled)) && (await page.$eval('#spReportSelection', e => e.textContent)).startsWith('HDFCBANK') && posts.length === postsBeforeUniverseFailure, 'universe404 does not block stock paper/report controls or create a mutation');
    check((await page.$eval('#spReportBody', e => e.textContent)).includes('સમાચાર અને OIને અલગ પુરાવા') && latestCalls > 1, 'page reload automatically restores the latest matching saved factual report');
    check(errors.length === 0, 'no browser JavaScript errors: ' + errors.join('; '));
    check(apiReachedServer === 0 && externalRequests === 0, 'all API traffic intercepted; no production or external requests');
    console.log(`ui-stock-paper-browser: ${n} passed; screenshots: ${output}`);
  } finally { if (browser) await browser.close(); await new Promise(resolve => server.close(resolve)); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
