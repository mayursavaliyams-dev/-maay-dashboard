'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path'), os = require('os');
const C = require('./core');
const FX = path.join(__dirname, 'fixtures');
test('bhavcopy csv parses futures + options (real NSE 18 Nov sample)', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bh')); fs.mkdirSync(path.join(d, 'bhav'));
  fs.copyFileSync(path.join(FX, 'BhavCopy_NSE_FO_0_0_0_20261118_F_0000.csv'), path.join(d, 'bhav', 'BhavCopy_NSE_FO_0_0_0_20261118_F_0000.csv'));
  const b = C.loadBhav(d, '2026-11-18');
  assert.equal(b.fut.TITAN['2026-11-23'].close > 0, true);
  const pe = b.opt.TITAN['2026-11-23'].find(r => r.strike === 4800 && r.type === 'PE');
  assert.equal(pe.high, 158); assert.equal(pe.low, 22.85);
});
test('zip reader gives the same csv as the plain file', () => {
  const z = C.unzipFirst(fs.readFileSync(path.join(FX, 'bhav-sample.zip'))).toString('utf8');
  assert.equal(z, fs.readFileSync(path.join(FX, 'BhavCopy_NSE_FO_0_0_0_20261118_F_0000.csv'), 'utf8'));
});
test('news tag: BEFORE / AFTER / NONE windows', () => {
  const t = Date.UTC(2026, 10, 18, 4, 30), prev = t - 18 * 3600000;
  assert.equal(C.newsTag([{ t: t - 600000, title: 'a' }], t, prev).tag, 'BEFORE');
  assert.equal(C.newsTag([{ t: t - 600000, title: 'a' }], t, prev).minutes, 10);
  assert.equal(C.newsTag([{ t: t + 1800000, title: 'b' }], t, prev).tag, 'AFTER');
  assert.equal(C.newsTag([{ t: t + 7200000, title: 'c' }], t, prev).tag, 'NONE');
  assert.equal(C.newsTag([{ t: prev - 60000, title: 'old' }], t, prev).tag, 'NONE');
  assert.equal(C.newsTag(undefined, t, prev).tag, 'NONE');
});
test('outcome enters at NEXT bar open (no look-ahead) and stops at -0.5 ATR', () => {
  const t0 = Date.UTC(2026, 10, 18, 3, 45);
  const bars = Array.from({ length: 20 }, (_, i) => ({ t: t0 + i * 60000, o: 100 + i, h: 100.5 + i, l: 99.5 + i, c: 100 + i }));
  const o = C.outcome(bars, 5, 1, 10, 0);
  assert.equal(o.entry, 106); assert.equal(o.entryT, bars[6].t);
  const down = C.outcome(bars, 5, -1, 10, 0); assert.equal(down.trendR, -1);
});
test('weekend news counts as BEFORE for a Monday alert (news loaded by calendar day)', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'nw')); fs.mkdirSync(path.join(d, 'news'));
  const sat = Date.UTC(2026, 10, 21, 6, 0); // Sat 21 Nov 11:30 IST
  fs.writeFileSync(path.join(d, 'news', '2026-11-21.jsonl'), JSON.stringify({ sym: 'TITAN', t: sat, title: 'weekend filing', source: 'NSE' }) + '\n');
  const news = C.loadNews(d, ['2026-11-23']);
  const fri = Date.UTC(2026, 10, 20, 10, 0), mon = Date.UTC(2026, 10, 23, 4, 5);
  assert.equal(C.newsTag(news.TITAN, mon, fri).tag, 'BEFORE');
});
test('index symbols are not listed as stocks', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sy'));
  for (const s of ['NIFTY', 'BANKNIFTY', 'TITAN']) fs.mkdirSync(path.join(d, 'bars1m', s), { recursive: true });
  assert.deepEqual(C.listSymbols(d), ['TITAN']);
});
