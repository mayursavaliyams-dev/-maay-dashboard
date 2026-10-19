'use strict';
/* @test:unit @test:regression @test:failure @test:boundary @test:integration */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const N = require('../all-stock-news');
const UI = require('../public/js/all-stock-news');
let n = 0; const ok = (v, m) => { assert.ok(v, m); n++; console.log('  ✓ ' + m); };
const NOW = Date.parse('2026-10-17T10:00:00Z');
const item = (id, title, extra = {}) => ({ id, title, symbols: ['TCS'], kind: 'MEDIA', tier: 'B', source: id, sourceName: id,
  url: `https://${id}.example/story`, publishedAt: new Date(NOW - 60000).toISOString(), ...extra });

console.log('all-stock-news');
{
  const rows = [
    item('court', 'Supreme Court issues notice to TCS in legal petition'),
    item('fraud', 'TCS discloses fraud by an employee', { kind: 'FILING', tier: 'A1', source: 'nse', url: 'https://nseindia.com/a' }),
    item('ceo', 'TCS appoints a new chief executive officer'),
    item('staff', 'TCS employees announce labour strike'),
    item('plain', 'TCS wins a cloud services contract'),
  ];
  const out = N.build(rows, { symbols: ['TCS', 'INFY'], now: NOW, hours: 24 });
  ok(out.total === 5, 'all F&O-stock stories stay visible, including GENERAL');
  ok(out.stockCount === 1 && out.stockSummaries[0].symbol === 'TCS' && out.stockSummaries[0].total === 5, 'Screener-style stock summary aggregates the filtered report');
  ok(out.counts.courtLegal === 1 && out.counts.fraudGovernance === 1 && out.counts.management >= 1 && out.counts.employee >= 1, 'court, fraud, management and employee categories are separate filters');
  const fraud = out.rows.find((r) => r.id === 'fraud');
  ok(fraud.status === 'OFFICIAL_DISCLOSURE' && fraud.redFlag.severity === 'HIGH', 'official employee-fraud disclosure stays distinct from a media allegation');
  ok(fraud.spread === 'LOW_SPREAD', 'a material story seen at one source is labelled LOW_SPREAD');
  ok(out.rows.find((r) => r.id === 'plain').spread === 'SINGLE_SOURCE', 'ordinary one-source news is not promoted to LOW_SPREAD');
  const big = N.build([item('big', 'TCS wins a very large order', { impactScore: 90 })], { symbols: ['TCS'], now: NOW, hours: 24 });
  ok(big.rows[0].spread === 'LOW_SPREAD', 'existing news-engine impact score can mark a large general story with low coverage');
}
{
  const a = item('a', 'High Court issues notice to TCS over employee dispute', { sourceName: 'Outlet A' });
  const b = item('b', 'High Court issues notice to TCS in employee dispute', { sourceName: 'Outlet B', url: 'https://b.example/2' });
  const out = N.build([a, b], { symbols: ['TCS'], now: NOW, hours: 24 });
  ok(out.total === 1 && out.rows[0].independentSources === 2 && out.rows[0].spread === 'MULTI_SOURCE', 'similar cross-source headlines cluster and expose independent-source count');
}
{
  const original = item('orig', 'TCS clarifies court petition report');
  const correction = item('fix', 'Correction: TCS clarifies court petition report');
  const out = N.build([original, correction], { symbols: ['TCS'], now: NOW, hours: 24 });
  ok(out.total === 2 && out.rows.some((r) => r.correction), 'a correction remains a separate newer story, never overwrites the original');
}
{
  const out = N.build([item('x', 'TCS launches fraud prevention platform'), item('bad', 'Index news', { symbols: ['NIFTY'] })], { symbols: ['TCS'], now: NOW, hours: 24 });
  ok(out.total === 1 && !out.rows[0].categories.includes('FRAUD_GOVERNANCE'), 'fraud-prevention products avoid false fraud tags and indices are excluded');
  ok(!N.categoriesOf(item('bull', 'Bulls strike as Sensex jumps 1,400 points'), null).includes('EMPLOYEE_LABOUR'), 'market phrase “bulls strike” is not a labour event');
  ok(!N.categoriesOf(item('generic', 'Union Bank — Board Meeting Intimation', { kind: 'FILING', tier: 'A1', summary: 'employee matters may be discussed' }), null).includes('EMPLOYEE_LABOUR'), 'a word buried in a filing summary does not recategorise its generic headline');
  ok(!N.categoriesOf(item('rules', 'New F&O settlement rules take effect'), null).includes('COURT_LEGAL'), 'market settlement wording is not treated as a court case');
  ok(!N.categoriesOf(item('view', 'Investor keeps deep conviction in TCS'), null).includes('COURT_LEGAL'), 'investment conviction wording is not treated as a criminal conviction');
  ok(!N.categoriesOf(item('workplace', 'TCS expands Digital Workplace Services'), null).includes('EMPLOYEE_LABOUR'), 'digital-workplace products are not treated as employee disputes');
  ok(!N.categoriesOf(item('external', 'JPMorgan CEO comments on Indian IT including TCS'), null).includes('CEO_MANAGEMENT'), 'an external CEO mention without a management change is not tagged against the stock');
  ok(N.categoriesOf(item('resign', 'TCS CEO resigns after board meeting'), null).includes('CEO_MANAGEMENT'), 'a stock CEO resignation stays in management news');
  ok(N.build([item('future', 'TCS CEO resigns', { publishedAt: new Date(NOW + 120000).toISOString() })], { symbols: ['TCS'], now: NOW }).total === 0, 'future timestamps are refused');
}
{
  const old = item('old', 'Bank shares drop after founder files lawsuit', { publishedAt: new Date(NOW - 4 * 86400000).toISOString(), source: 'old', url: 'https://old.example/a' });
  const fresh = item('fresh', 'Bank shares drop after founder files lawsuit', { source: 'fresh', url: 'https://fresh.example/a' });
  const out = N.build([old, fresh], { symbols: ['TCS'], now: NOW, hours: 168 });
  ok(out.total === 1 && out.rows[0].independentSources === 2, 'an exact media headline repeated days later clusters once while official generic filings remain date-specific');
}
{
  const routes = new Map();
  require('../all-stock-news.mount').mount({ get: (p, h) => routes.set(p, h) }, { getItems: () => [item('one', 'TCS CEO resigns')], getSymbols: () => ['TCS'], now: () => NOW });
  ok(routes.size === 1 && routes.has('/api/all-stock-news'), 'mount exposes one read-only GET route');
  let code = 200, body, headers = {}; const res = { status(x) { code = x; return this; }, setHeader(k, v) { headers[k] = v; }, json(x) { body = x; } };
  routes.get('/api/all-stock-news')({ query: { hours: '24', category: 'CEO_MANAGEMENT', spread: 'ALL', symbol: 'TCS' } }, res);
  ok(code === 200 && body.ok && body.total === 1 && headers['Cache-Control'] === 'no-store', 'route validates filters and returns uncached F&O results');
  code = 200; routes.get('/api/all-stock-news')({ query: { symbol: 'NIFTY' } }, res);
  ok(code === 400 && !body.ok, 'route refuses symbols outside the F&O stock universe');
}
{
  const poison = { id: 'p', at: new Date(NOW).toISOString(), title: '<img src=x onerror=bad>', symbols: ['TCS'], categories: ['GENERAL'], status: 'MEDIA_REPORT', score: 1, spread: 'SINGLE_SOURCE', independentSources: 1,
    sources: [{ name: '<script>', url: 'javascript:alert(1)' }] };
  const html = UI.rowHtml(poison);
  ok(!html.includes('<img') && !html.includes('<script>') && !html.includes('javascript:'), 'UI escapes headlines and source names and refuses unsafe links');
  ok(UI.safeUrl('https://example.com/a') && UI.safeUrl('https://u:p@example.com') === null, 'UI allows plain HTTP(S) links and refuses embedded credentials');
  const summary = UI.summarizeRows([{ ...poison, symbols: ['TCS'], official: true, spread: 'LOW_SPREAD', categories: ['COURT_LEGAL'] }]);
  ok(summary.length === 1 && summary[0].total === 1 && summary[0].official === 1 && summary[0].courtLegal === 1, 'UI search can rebuild matching stock summaries without stale counts');
  ok(/data-stock="TCS"/.test(UI.summaryRowHtml(summary[0])), 'stock summary rows expose a safe drill-down control');
}
{
  const page = fs.readFileSync(path.join(ROOT, 'public', 'all-stock-news.html'), 'utf8');
  const rail = fs.readFileSync(path.join(ROOT, 'public', 'js', 'rail.js'), 'utf8');
  const server = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  ok(/lang="gu"/.test(page) && /LOW SPREAD/.test(page) && /ડેટા મળ્યો નથી/.test(page), 'Gujarati page explains low coverage and missing data');
  ok(/id="printPdf"/.test(page) && /window\.print/.test(page) && /@media print/.test(page) && /@page\{size:A4 landscape/.test(page), 'page has a one-click A4 landscape PDF/print report layout');
  ok(/id="summaryTable"/.test(page) && /id="newsTable"/.test(page) && /id="reportMeta"/.test(page), 'report separates stock summary, news detail and reproducible filter metadata');
  ok(rail.includes("h: '/all-stock-news.html'") && rail.includes("t: 'All Stock News'"), 'shared sidebar links the new tab');
  ok(/all-stock-news\.mount\.js/.test(server) && /getItems: \(o\) => _allStockNewsItems\(o\)/.test(server), 'server mounts the seven-day saved-news adapter');
}
console.log(`all-stock-news: ${n} passed`);
