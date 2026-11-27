'use strict';
/* tools/dhan-news.js — offline: fake fetch, temp folder, no network, no token. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const N = require('../tools/dhan-news');

const uni = N.buildUniverse({ map: { RELIANCE: { equity: { securityId: '2885', isin: 'INE002A01018' } }, TCS: { equity: { securityId: '11536', isin: 'INE467B01029' } }, BAD: {} } });
const creds = { token: 'x.y.z', clientId: '1' };
const T = Date.parse('2026-11-30T10:00:00+05:30');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dnews-'));
const reply = (status, obj) => async () => ({ ok: status < 400, status, text: async () => JSON.stringify(obj) });

test('universe maps security id, isin and symbol', () => {
  assert.deepStrictEqual(uni.secIds.sort(), ['11536', '2885']);
  assert.strictEqual(N.normalize({ headline: 'a', securityId: 2885 }, uni).fno, 'RELIANCE');
  assert.strictEqual(N.normalize({ headline: 'b', isin: 'INE467B01029' }, uni).fno, 'TCS');
  assert.strictEqual(N.normalize({ headline: 'c', symbol: 'reliance' }, uni).fno, 'RELIANCE');
  assert.strictEqual(N.normalize({ headline: 'd', symbol: 'ZOMATO' }, uni).fno, null);
});

test('real Dhan shape (measured 27-11): newsObject + nseScripCode + isinCode', () => {
  const n = N.normalize({ newsObject: { overallSentiment: 'positive', title: 'Reliance Q2 up', text: 't' }, category: 'COMPANIES', subCategory: 'earnings-financial-results', publishDate: '2026-11-27', isinCode: 'INE002A01018', smSymbol: 'RELIANCE', nseScripCode: 2885, bseScripCode: 500325 }, uni);
  assert.strictEqual(n.headline, 'Reliance Q2 up'); assert.strictEqual(n.sentiment, 'positive'); assert.strictEqual(n.newsTime, '2026-11-27');
  assert.strictEqual(n.fno, 'RELIANCE'); assert.strictEqual(n.securityId, '2885'); assert.strictEqual(n.subCategory, 'earnings-financial-results');
  const b = N.normalize({ newsObject: { title: 'BSE only' }, isinCode: 'INE000X', smSymbol: 'TIRUFOAM', nseScripCode: 0 }, uni);
  assert.strictEqual(b.fno, null);
});

test('extractItems tolerates latestNews and plain arrays', () => {
  assert.strictEqual(N.extractItems({ data: { latestNews: [1, 2] } }).length, 2);
  assert.strictEqual(N.extractItems({ data: [1] }).length, 1);
  assert.strictEqual(N.extractItems({ data: {} }).length, 0);
});

test('DH-902 is recorded as PLAN_REQUIRED, nothing written', async () => {
  const dir = tmp();
  const s = await N.pollOnce({ now: T, fetchImpl: reply(401, { errorCode: 'DH-902', errorMessage: 'This API requires a Pro Traders plan.' }), creds, uni, dir });
  assert.strictEqual(s.ok, false); assert.strictEqual(s.code, 'PLAN_REQUIRED'); assert.strictEqual(s.calls, 1);
  assert.ok(!fs.existsSync(path.join(dir, '2026-11-30.jsonl')));
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'status.json'), 'utf8')).code, 'PLAN_REQUIRED');
});

test('new headlines appended once with firstSeenAt; repeat poll adds 0', async () => {
  const dir = tmp();
  const items = [{ headline: 'Reliance wins order', securityId: '2885', sentiment: 'POSITIVE', publishedAt: '2026-11-30 09:58' }, { headline: 'Macro note', publishedAt: '2026-11-30 09:59' }];
  const f = reply(200, { status: 'success', data: { latestNews: items } });
  const s1 = await N.pollOnce({ now: T, fetchImpl: f, creds, uni, dir });
  assert.strictEqual(s1.ok, true); assert.strictEqual(s1.calls, 2); assert.strictEqual(s1.added, 2); assert.strictEqual(s1.addedFno, 1);
  const rows = fs.readFileSync(path.join(dir, '2026-11-30.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.strictEqual(rows[0].fno, 'RELIANCE'); assert.strictEqual(rows[0].sentiment, 'POSITIVE'); assert.strictEqual(rows[0].firstSeenAt, new Date(T).toISOString());
  const s2 = await N.pollOnce({ now: T + 60e3, fetchImpl: f, creds, uni, dir });
  assert.strictEqual(s2.added, 0);
});

test('no token → NO_TOKEN without any call', async () => {
  let called = 0;
  const s = await N.pollOnce({ now: T, fetchImpl: async () => { called++; }, creds: null, uni, dir: tmp() });
  assert.strictEqual(s.code, 'NO_TOKEN'); assert.strictEqual(called, 0);
});

test('market window: weekdays 08:45-16:00 IST only', () => {
  assert.ok(N.inWindow(T));
  assert.ok(!N.inWindow(Date.parse('2026-11-28T10:00:00+05:30'))); // Saturday
  assert.ok(!N.inWindow(Date.parse('2026-11-30T08:30:00+05:30')));
});
