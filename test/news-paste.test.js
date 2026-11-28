'use strict';
/* news-paste.js — offline: temp root with held sources, no network. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const P = require('../news-paste');

const aliases = [{ sym: 'ICICIBANK', names: ['icici bank'] }, { sym: 'BIOCON', names: ['biocon'] }, { sym: 'M&M', names: ['mahindra mahindra'] }];
const T = Date.parse('2026-11-27T19:00:00+05:30');
function root() {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'np-'));
  fs.mkdirSync(path.join(r, 'data', 'nse-filings'), { recursive: true }); fs.mkdirSync(path.join(r, 'data', 'dhan-news'), { recursive: true });
  fs.writeFileSync(path.join(r, 'data', 'nse-filings', '2026-11-27.jsonl'), JSON.stringify({ symbol: 'ICICIBANK', subject: 'GST demand order', detail: 'ICICI Bank received a GST demand of Rs 36.80 crore', sortTime: '2026-11-27 18:10:00' }) + '\n');
  fs.writeFileSync(path.join(r, 'data', 'dhan-news', '2026-11-27.jsonl'), JSON.stringify({ key: 'k1', headline: 'Biocon secures Brazil approval for Pertuzumab biosimilar', newsTime: '2026-11-27', sentiment: 'positive', fno: 'BIOCON' }) + '\n');
  return r;
}

test('findStocks: symbol word and company name', () => {
  assert.deepStrictEqual(P.findStocks('ICICIBANK gets tax notice', aliases), ['ICICIBANK']);
  assert.deepStrictEqual(P.findStocks('Shares of Biocon jump after approval', aliases), ['BIOCON']);
  assert.deepStrictEqual(P.findStocks('Nothing about listed names here', aliases), []);
});

test('VERIFIED by an NSE filing (shared amount on the same stock)', async () => {
  const r = root();
  const row = await P.paste({ text: 'ICICI Bank hit with ₹36.80 crore GST demand notice', now: T, root: r, aliases });
  assert.strictEqual(row.fno, 'ICICIBANK'); assert.strictEqual(row.verify.status, 'VERIFIED'); assert.strictEqual(row.verify.matches[0].src, 'NSE filing');
  assert.ok(fs.readFileSync(path.join(r, 'data', 'dhan-news', 'pasted.jsonl'), 'utf8').includes('owner-paste'));
});

test('VERIFIED by Dhan News, sentiment carried over', async () => {
  const row = await P.paste({ text: 'Biocon gets Brazil approval for its Pertuzumab biosimilar drug', now: T, root: root(), aliases });
  assert.strictEqual(row.verify.status, 'VERIFIED'); assert.strictEqual(row.sentiment, 'positive');
});

test('MEDIA_ONLY via RSS, UNVERIFIED when nothing matches; short text refused', async () => {
  const rss = async () => [{ title: 'Mahindra & Mahindra unveils new electric SUV range', t: T }];
  const a = await P.paste({ text: 'M&M unveils new electric SUV range today', now: T, root: root(), aliases, rss });
  assert.strictEqual(a.verify.status, 'MEDIA_ONLY');
  const b = await P.paste({ text: 'ICICIBANK to open a moon branch next year', now: T, root: root(), aliases });
  assert.strictEqual(b.verify.status, 'UNVERIFIED');
  await assert.rejects(P.paste({ text: 'short', now: T, root: root(), aliases }));
});

test('a bare company-name title is not a match', () => {
  assert.strictEqual(P.isMatch(P.similar('ICICI Bank receives GST demand order', 'ICICI Bank Limited'), true), false);
  assert.strictEqual(P.isMatch(P.similar('ICICI Bank receives Rs 36.80 crore GST demand', 'ICICI Bank gets ₹36.80 crore tax demand'), true), true);
});
