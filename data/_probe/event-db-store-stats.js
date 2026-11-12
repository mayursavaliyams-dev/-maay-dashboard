'use strict';
// read-only: field statistics of the stores that will feed the event DB
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const rd = (d) => fs.readdirSync(path.join(ROOT, d)).filter((f) => f.endsWith('.jsonl')).sort().flatMap((f) => fs.readFileSync(path.join(ROOT, d, f), 'utf8').split('\n').filter(Boolean).map((l) => { try { return { f, ...JSON.parse(l) }; } catch (_) { return { f, _bad: 1 }; } }));
const tally = (rows, fn) => { const m = {}; for (const r of rows) { const k = String(fn(r)); m[k] = (m[k] || 0) + 1; } return Object.entries(m).sort((a, b) => b[1] - a[1]); };
const top = (t, n = 25) => t.slice(0, n).map(([k, v]) => k + ':' + v).join(' | ');

const sn = rd('data/stock-news');
console.log('STOCK-NEWS rows', sn.length, 'bad', sn.filter((r) => r._bad).length);
console.log(' kind', top(tally(sn, (r) => r.kind)));
console.log(' tier', top(tally(sn, (r) => r.tier)));
console.log(' category', top(tally(sn, (r) => r.category)));
console.log(' nSymbols', top(tally(sn, (r) => (r.symbols || []).length)));
console.log(' dup', top(tally(sn, (r) => (r.duplicateOf ? 'dup' : 'orig'))));
console.log(' publishedAt null', sn.filter((r) => !r.publishedAt).length, 'capturedAt null', sn.filter((r) => !r.capturedAt).length, 'archive', sn.filter((r) => r.firstSeenIsArchive).length);
console.log(' uniq ids', new Set(sn.map((r) => r.id)).size, 'enforcement', top(tally(sn, (r) => (r.enforcement ? JSON.stringify(r.enforcement).slice(0, 60) : 'null')), 6));
const nonMedia = sn.filter((r) => r.kind && r.kind !== 'MEDIA');
console.log(' nonMedia sample', JSON.stringify(nonMedia[Math.floor(nonMedia.length / 2)] || null).slice(0, 900));
console.log(' rowsPerMonth', top(tally(sn, (r) => String(r.day).slice(0, 7))));

const nf = rd('data/nse-filings');
console.log('\nNSE-FILINGS rows', nf.length, 'bad', nf.filter((r) => r._bad).length, 'uniq file', new Set(nf.map((r) => r.file)).size, 'uniq sym|time|subject', new Set(nf.map((r) => r.symbol + '|' + r.sortTime + '|' + r.subject)).size);
console.log(' no file', nf.filter((r) => !r.file).length, 'no time', nf.filter((r) => !r.sortTime).length, 'symbols', new Set(nf.map((r) => r.symbol)).size);
console.log(' subject', top(tally(nf, (r) => r.subject), 60));
console.log(' perDay', top(tally(nf, (r) => r.f), 20));

const rn = rd('news-engine/data/news').filter((r) => r.f.startsWith('news-'));
console.log('\nRADAR rows', rn.length, 'uniq key', new Set(rn.map((r) => r.key)).size);
console.log(' lane', top(tally(rn, (r) => r.lane)));
console.log(' nSymbols', top(tally(rn, (r) => (r.symbols || []).length)));
console.log(' publishedAt null', rn.filter((r) => !r.publishedAt).length);

const dn = rd('data/news');
const snUrls = new Set(sn.map((r) => r.url));
const withStocks = dn.filter((r) => (r.stocks || []).length);
console.log('\nDATA/NEWS rows', dn.length, 'withStocks', withStocks.length, 'of those url already in stock-news', withStocks.filter((r) => snUrls.has(r.url)).length);
console.log(' stocks sample', JSON.stringify((withStocks[0] || {}).stocks).slice(0, 200));
