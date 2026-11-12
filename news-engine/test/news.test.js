'use strict';
// node --test test/
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseRss } = require('../engines/news/rss');
const { buildMatcher } = require('../engines/news/match');
const { scoreItem } = require('../engines/news/score');
const { NewsStore } = require('../engines/news/store');
const { loadFeeds } = require('../engines/news/feeds');

const now = new Date().toUTCString();
const old = new Date(Date.now() - 3 * 864e5).toUTCString();
const FIX = `<?xml version="1.0"?><rss><channel>
<item><title>Larsen &amp; Toubro bags order worth Rs 5,000 crore - Moneycontrol</title><link>https://x/1</link><pubDate>${now}</pubDate></item>
<item><title>L&amp;T bags order worth Rs 5,000 crore from Middle East - ET</title><link>https://x/2</link><pubDate>${now}</pubDate></item>
<item><title>USFDA issues warning letter to Sun Pharma plant</title><link>https://x/3</link><pubDate>${now}</pubDate></item>
<item><title>Nifty ends flat ahead of US inflation data</title><link>https://x/4</link><pubDate>${now}</pubDate></item>
<item><title>Tata Steel shares jump 4% after Q2 results beat estimates</title><link>https://x/5</link><pubDate>${now}</pubDate></item>
<item><title>SEBI bars promoter of Adani Enterprises?</title><link>https://x/6</link><pubDate>${old}</pubDate></item>
<item><title><![CDATA[ITC shares — कंपनी update & more]]></title><link>https://x/7</link></item>
<item><title>India is a big market for banks</title><link>https://x/8</link><pubDate>${now}</pubDate></item>
</channel></rss>`;

const m = buildMatcher();

test('rss parse', () => {
  const it = parseRss(FIX);
  assert.strictEqual(it.length, 8);
  assert.strictEqual(it[0].title.startsWith('Larsen & Toubro'), true);
  assert.strictEqual(it[6].publishedAt, null); // missing date stays null, not 0
});

test('match symbols', () => {
  const it = parseRss(FIX);
  assert.deepStrictEqual(m.match(it[0]), ['LT']);
  assert.deepStrictEqual(m.match(it[1]), ['LT']);
  assert.deepStrictEqual(m.match(it[2]), ['SUNPHARMA']);
  assert.deepStrictEqual(m.match(it[3]), []);
  assert.deepStrictEqual(m.match(it[4]), ['TATASTEEL']);
  assert.ok(m.match(it[6]).includes('ITC'));
  assert.deepStrictEqual(m.match(it[7]), []); // generic words do not match
});

test('score lanes', () => {
  const it = parseRss(FIX);
  const a = scoreItem(it[0]); assert.strictEqual(a.side, 'CALL'); assert.strictEqual(a.direction, '+'); assert.ok(a.score >= 7);
  const b = scoreItem(it[2]); assert.strictEqual(b.side, 'PUT'); assert.strictEqual(b.direction, '-');
  const c = scoreItem(it[3]); assert.strictEqual(c.side, 'WAIT'); assert.ok(c.score <= 3);
  const d = scoreItem(it[4]); assert.strictEqual(d.direction, '+'); assert.strictEqual(d.side, 'CALL');
  const e = scoreItem({ ...it[5], firstSeenAt: new Date().toISOString() }); assert.ok(e.score <= 3, 'old news capped');
  const f = scoreItem(it[6]); assert.strictEqual(f.freshnessMin, null);
});

test('dedupe exact + fuzzy', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'news-'));
  const s = new NewsStore({ dataDir: dir });
  const base = { firstSeenAt: new Date().toISOString(), score: 7, symbols: ['LT'] };
  assert.ok(s.upsert({ ...base, title: 'Larsen & Toubro bags order worth Rs 5,000 crore - Moneycontrol' }, 'A').isNew);
  assert.ok(!s.upsert({ ...base, title: 'Larsen & Toubro bags order worth Rs 5,000 crore - ET Markets' }, 'B').isNew);
  assert.ok(!s.upsert({ ...base, title: 'Larsen & Toubro bags order worth Rs 5,000 crore from client' }, 'C').isNew);
  assert.strictEqual(s.items.length, 1);
  assert.deepStrictEqual(s.items[0].sources, ['A', 'B', 'C']);
  assert.strictEqual(new NewsStore({ dataDir: dir }).items.length, 1); // reload from jsonl
});

test('feeds load + tiers', () => {
  const f = loadFeeds({ watchlist: ['RELIANCE'] });
  assert.ok(f.length >= 230);
  assert.strictEqual(f.find((x) => x.symbol === 'RELIANCE').tier, 'A');
  assert.strictEqual(f.find((x) => x.symbol === 'TCS').tier, 'B');
  assert.ok(f.filter((x) => x.tier === 'A').length < 40);
});
