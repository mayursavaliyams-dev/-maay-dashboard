'use strict';
/* test/ui-rss-feeds.test.js — RSS Feeds page (public/js/rss-feeds-view.js + public/rss-feeds.html). Pure builders, no browser.
// @test:unit @test:regression */
const test = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const V = require('../public/js/rss-feeds-view.js');
const PUB = path.join(__dirname, '..', 'public');
const strip = (h) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const NOW = Date.parse('2026-11-25T05:00:00Z');

const FEED = { id: 'f1', url: 'https://ex.com/feed.xml?a=1&b=2', name: 'Ex <b>News</b>', enabled: true, status: 'WARN', lastItemAt: new Date(NOW - 5 * 60e3).toISOString(),
  itemsMatched24h: 12, lastError: null, verify: { status: 'WARN', reasons: ['NO_DATE: 3 of 20 item(s) without a date'], checkedAt: new Date(NOW).toISOString(), http: 200, ms: 120, kind: 'rss2', title: 'Ex', items: 20, noDate: 3, newestAt: new Date(NOW - 3600e3).toISOString(), ageH: 1, dupPct: 0, fnoMatched: 4, fnoExamples: [{ symbols: ['SBIN'], title: 'SBIN results' }] } };

test('IST time is fixed +05:30 and a bad value is a dash', () => {
  assert.strictEqual(V.ist(Date.parse('2026-11-25T04:00:00Z')), '25-11 09:30 IST');
  assert.strictEqual(V.ist(null), '—');
  assert.strictEqual(V.ist('junk'), '—');
});
test('ago text', () => {
  assert.strictEqual(V.ago(NOW - 30e3, NOW), '30 s ago');
  assert.strictEqual(V.ago(NOW - 10 * 60e3, NOW), '10 min ago');
  assert.strictEqual(V.ago(NOW - 5 * 3600e3, NOW), '5 h ago');
  assert.strictEqual(V.ago(undefined, NOW), '—');
});
test('status chip colours: VERIFIED green, WARN amber, FAILED red, unknown neutral', () => {
  assert.match(V.statusChip('VERIFIED'), /rs-chip g/);
  assert.match(V.statusChip('WARN'), /rs-chip a/);
  assert.match(V.statusChip('FAILED'), /rs-chip r/);
  assert.match(V.statusChip(null), /rs-chip w[^>]*>—</);
});
test('feed row escapes names/urls and shows every column', () => {
  const h = V.feedRow(FEED, NOW, null);
  assert.ok(!h.includes('<b>News</b>'), 'name must be escaped');
  assert.ok(h.includes('a=1&amp;b=2'));
  const t = strip(h);
  for (const x of ['WARN', 'NO_DATE', '5 min ago', '12', 'on', 'Verify now', 'Archive']) assert.ok(t.includes(x), x);
  assert.match(h, /data-act="toggle"[^>]*checked/);
});
test('null counts and times are dashes, never 0', () => {
  const h = V.feedRow({ id: 'x', url: 'https://a.b/c', enabled: false, status: null, itemsMatched24h: null, lastItemAt: null }, NOW, null);
  const t = strip(h);
  assert.ok(!/\b0\b/.test(t), t);
  assert.ok(t.includes('—'));
  assert.ok(!/checked/.test(h));
});
test('news-radar origin gets a tag; last poll error is shown in reasons', () => {
  const h = V.feedRow({ ...FEED, origin: 'news-radar', lastError: 'HTTP 503' }, NOW, null);
  assert.ok(h.includes('news-radar'));
  assert.ok(strip(h).includes('last poll: HTTP 503'));
});
test('table: empty, unavailable and filled states', () => {
  assert.ok(V.feedsTable([], NOW).includes('No feeds yet'));
  assert.ok(V.feedsTable(null, NOW).includes('not available'));
  assert.ok(V.feedsTable([FEED], NOW, 'f1').includes('rs-row open'));
});
test('verify checks: pass and fail marks with reasons', () => {
  const t = strip(V.verifyChecks(FEED.verify));
  assert.ok(t.includes('✓ Safe fetch'));
  assert.ok(t.includes('✗ Dates present on every item'));
  assert.ok(t.includes('3 without a date'));
  assert.ok(t.includes('SBIN: SBIN results'));
  const bad = strip(V.verifyChecks({ status: 'FAILED', reasons: ['HTTP: HTTP 404'], http: 404, checkedAt: new Date(NOW).toISOString() }));
  assert.ok(bad.includes('✗ Safe fetch'));
  assert.ok(bad.includes('—'));
  assert.ok(V.verifyChecks(null).includes('No verify result'));
});
test('items list: IST, symbol chip, late feed flag, unsafe link not clickable', () => {
  const rows = [
    { sym: 'SBIN', t: Date.parse('2026-11-25T04:00:00Z'), title: 'SBIN <i>up</i>', url: 'https://ex.com/a', lateFeed: true, tSource: 'published' },
    { sym: 'TCS', t: Date.parse('2026-11-25T03:00:00Z'), title: 'TCS news', url: 'javascript:alert(1)', tSource: 'received' }
  ];
  const h = V.itemsList(rows, 20);
  assert.ok(h.includes('25-11 09:30 IST'));
  assert.ok(h.includes('late feed'));
  assert.ok(h.includes('(received)'));
  assert.ok(!h.includes('<i>up</i>'));
  assert.ok(!h.includes('javascript:'));
  assert.strictEqual((h.match(/<a /g) || []).length, 1);
  assert.ok(V.itemsList([], 20).includes('No matched'));
  assert.ok(V.itemsList(null, 20).includes('not available'));
  assert.strictEqual((V.itemsList(new Array(30).fill(rows[0]), 20).match(/<li>/g) || []).length, 20);
});
test('page wiring: view script, rail, no inner scrollbar, no Telegram, read-only API verbs only', () => {
  const html = fs.readFileSync(path.join(PUB, 'rss-feeds.html'), 'utf8');
  assert.ok(html.includes('/js/rss-feeds-view.js'));
  assert.ok(html.includes('/js/rail.js'));
  assert.ok(html.includes('Import OPML (Feeder export)'));
  assert.ok(!/overflow-y\s*:\s*(auto|scroll)/.test(html));
  assert.ok(!/telegram/i.test(html));
  assert.ok(/rss-feeds\.html/.test(fs.readFileSync(path.join(PUB, 'js', 'rail.js'), 'utf8')));
  assert.ok(!/api\/(orders|execute)/.test(html));
});
