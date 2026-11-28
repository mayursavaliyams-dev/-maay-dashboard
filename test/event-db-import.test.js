'use strict';
// @test:unit @test:regression
/**
 * test/event-db-import.test.js — event-db/import-stores.js on a scratch database and scratch store folders.
 * No network, never the real database, never the real stores.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const dbm = require('../event-db/db');
const uni = require('../event-db/universe');
const imp = require('../event-db/import-stores');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log('  ✓ ' + m); };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); pass++; console.log('  ✓ ' + m); };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'eventdb-import-'));
const root = path.join(tmp, 'root');
const w = (rel, rows) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, rows.map((r) => (typeof r === 'string' ? r : JSON.stringify(r))).join('\n') + '\n'); };

console.log('\n§1 classification');
eq(imp.classifyFiling('Outcome of Board Meeting', 'approved the un-audited financial results'), 'RESULTS', 'board outcome with results text = RESULTS');
eq(imp.classifyFiling('Outcome of Board Meeting', 'approved a change of registered office'), 'BOARD_OUTCOME', 'board outcome without results text = BOARD_OUTCOME');
eq(imp.classifyFiling('Copy of Newspaper Publication', 'anything'), null, 'routine paperwork is not an event');
eq(imp.classifyFiling('Press Release', 'Company bags order worth Rs 500 crore'), 'ORDER_WIN', 'a press release is classified by its text');
eq(imp.classifyFiling('Press Release', 'Company celebrates foundation day'), null, 'a press release with no material keyword is skipped');
eq(imp.classifyMedia('Shares jump 5% today', '2026-11-03T05:00:00Z'), null, 'a pure price-move headline is not an event');
eq(imp.classifyMedia('Bonus issues & dividends: Wipro, UltraTech among more than 110 stocks turning ex-date', '2026-11-03T05:00:00Z'), null, 'a market round-up headline is not an event');
ok(imp.classifyMedia('ABC bags order worth Rs 900 crore', '2026-11-03T05:00:00Z').type === 'ORDER_WIN', 'an order headline maps to ORDER_WIN');

console.log('\n§2 import, grouping, F&O gate, idempotency');
const db = dbm.open(path.join(tmp, 'e.db'));
uni.importSnapshot(db, { day: '2026-10-28', fetchedAt: '2026-10-28T03:00:00Z', symbols: { ABC: { lot: 100 }, XYZ: { lot: 50 } }, indices: ['NIFTY'] });
w('data/nse-filings/2026-11-03.jsonl', [
  { seenAt: '2026-11-03T10:31:00Z', symbol: 'ABC', company: 'ABC Limited', subject: 'Outcome of Board Meeting', detail: 'approved the audited financial results', time: '03-Nov-2026 16:00:10', sortTime: '2026-11-03 16:00:10', file: 'https://nsearchives.nseindia.com/corporate/ABC_1.pdf' },
  { seenAt: '2026-11-03T10:32:00Z', symbol: 'ABC', company: 'ABC Limited', subject: 'Outcome of Board Meeting', detail: 'approved the audited financial results', time: '03-Nov-2026 16:00:10', sortTime: '2026-11-03 16:00:10', file: 'https://nsearchives.nseindia.com/corporate/ABC_1.pdf' },
  { seenAt: '2026-11-03T10:40:00Z', symbol: 'ABC', company: 'ABC Limited', subject: 'Integrated Filing- Financial', detail: 'xbrl', time: '03-Nov-2026 16:09:00', sortTime: '2026-11-03 16:09:00', file: 'https://nsearchives.nseindia.com/corporate/ABC_2.xml' },
  { seenAt: '2026-11-03T10:45:00Z', symbol: 'ABC', company: 'ABC Limited', subject: 'Copy of Newspaper Publication', detail: 'x', time: '03-Nov-2026 16:14:00', sortTime: '2026-11-03 16:14:00', file: 'https://nsearchives.nseindia.com/corporate/ABC_3.pdf' },
  { seenAt: '2026-11-03T10:50:00Z', symbol: 'SMALLCO', company: 'Small Co', subject: 'Acquisition', detail: 'x', time: '03-Nov-2026 16:20:00', sortTime: '2026-11-03 16:20:00', file: 'https://nsearchives.nseindia.com/corporate/SM_1.pdf' },
  '{ this line is broken',
]);
w('data/stock-news/2026-11-03.jsonl', [
  { kind: 'FILING', title: 'ABC Limited — Outcome of Board Meeting', url: 'https://nsearchives.nseindia.com/corporate/ABC_1.pdf', category: 'Outcome of Board Meeting', publishedAt: '2026-11-03T10:30:10.000Z', capturedAt: null, symbols: ['ABC'], sourceName: 'NSE corporate announcement' },
  { kind: 'MEDIA', title: 'ABC Q2 results: net profit rises 12%', url: 'https://example.com/a1', publishedAt: '2026-11-03T11:00:00.000Z', capturedAt: '2026-11-03T11:05:00.000Z', symbols: ['ABC'], sourceName: 'Paper One', duplicateOf: null },
  { kind: 'MEDIA', title: 'XYZ bags order worth Rs 900 crore from railways', url: 'https://example.com/x1', publishedAt: '2026-11-03T04:00:00.000Z', capturedAt: null, symbols: ['XYZ'], sourceName: 'Paper One', duplicateOf: null },
  { kind: 'MEDIA', title: 'XYZ wins order worth Rs 900 crore', url: 'https://example.com/x2', publishedAt: '2026-11-03T05:00:00.000Z', capturedAt: '2026-11-03T05:02:00.000Z', symbols: ['XYZ'], sourceName: 'Paper Two', duplicateOf: null },
  { kind: 'MEDIA', title: 'XYZ wins order worth Rs 900 crore', url: 'https://example.com/x3', publishedAt: '2026-11-03T05:10:00.000Z', capturedAt: null, symbols: ['XYZ'], sourceName: 'Paper Three', duplicateOf: 'abc' },
  { kind: 'MEDIA', title: 'Stocks to watch: ABC, XYZ, SMALLCO after quarterly results', url: 'https://example.com/r1', publishedAt: '2026-11-03T02:00:00.000Z', capturedAt: null, symbols: ['ABC', 'XYZ', 'SMALLCO'], sourceName: 'Paper One', duplicateOf: null },
  { kind: 'MEDIA', title: 'XYZ opens a new office', url: 'https://example.com/x4', publishedAt: '2026-11-03T06:00:00.000Z', capturedAt: null, symbols: ['XYZ'], sourceName: 'Paper One', duplicateOf: null },
  { kind: 'MEDIA', title: 'SEBI alleged fraud at XYZ, show cause notice issued', url: 'https://example.com/x5', publishedAt: '2026-11-04T06:00:00.000Z', capturedAt: null, symbols: ['XYZ'], sourceName: 'Paper One', duplicateOf: null, enforcement: { stage: 'ALLEGATION' } },
]);
w('news-engine/data/news/news-20261104.jsonl', [
  { key: 'k1', title: 'XYZ to acquire stake in rival - Paper Four', link: 'https://news.google.com/rss/articles/zzz', publisher: 'Paper Four', publishedAt: '2026-11-04T08:00:00.000Z', firstSeenAt: '2026-11-04T08:03:00.000Z', symbols: ['XYZ'] },
]);

const r1 = imp.importStores(db, root);
eq(r1.badLines, 1, 'a broken line is counted, not fatal');
eq([r1.filings.events, r1.filings.linked, r1.filings.routine, r1.filings.notFno], [1, 1, 1, 1], 'filings: 1 event, the XBRL of the same day linked as support, 1 routine skipped, 1 non-F&O skipped');
eq(r1.filings.duplicates, 2, 'the same PDF seen twice by the logger and once by the RSS store adds no second event');
eq([r1.media.events, r1.media.linked, r1.media.storeDuplicate, r1.media.manySymbols, r1.media.noLane], [3, 2, 1, 1, 1],
  'media: 3 events (order, fraud, M&A); results headline + second order headline linked; store duplicate, round-up and no-keyword headline skipped');
const ev = (sym, type) => db.prepare(`SELECT e.* FROM event e JOIN symbol s ON s.symbol_id = e.symbol_id WHERE s.nse_symbol = ? AND e.event_type = ?`).all(sym, type);
const res = ev('ABC', 'RESULTS');
eq([res.length, res[0].verification, res[0].confidence, res[0].first_public_at, res[0].impact_score], [1, 'PRIMARY_VERIFIED', 'HIGH', '2026-11-03T16:00:10+05:30', null],
  'the filing is the event: PRIMARY_VERIFIED, NSE time kept as IST, no invented impact score');
eq(db.prepare('SELECT role, COUNT(*) AS n FROM event_source WHERE event_id = ? GROUP BY role ORDER BY role').all(res[0].event_id).map((x) => x.role + ':' + x.n), ['ORIGINAL:1', 'SUPPORTING:2'],
  'the results event holds the filing as ORIGINAL and the XBRL + media headline as SUPPORTING');
const ord = ev('XYZ', 'ORDER_WIN');
eq([ord.length, ord[0].verification, ord[0].confidence, ord[0].first_public_at], [1, 'SECONDARY_ONLY', 'LOW', '2026-11-03T09:30:00+05:30'], 'two order headlines = one event, media only = SECONDARY_ONLY / LOW, earliest headline sets the time');
ok(ord[0].impact_score >= 1 && ord[0].impact_score <= 10 && /not a probability/.test(ord[0].impact_reason), 'media impact score is the rule estimate and says so');
eq(ev('XYZ', 'FRAUD_GOVERNANCE').map((x) => x.legal_stage), ['ALLEGATION'], 'an allegation is stored as ALLEGATION, not as a finding');
eq(db.prepare("SELECT source_type FROM source_item WHERE url LIKE 'https://news.google.com/%'").get().source_type, 'AGGREGATOR', 'a Google News link is an AGGREGATOR source');
eq(db.prepare("SELECT time_note FROM source_item WHERE url = 'https://example.com/x1'").get().time_note, 'backfilled from an archive; bot capture time unknown', 'an archive row says its capture time is unknown');
eq(db.prepare("SELECT COUNT(*) AS n FROM event e JOIN symbol s ON s.symbol_id = e.symbol_id WHERE s.nse_symbol = 'SMALLCO'").get().n, 0, 'a stock outside F&O on the date gets no event');

const before = dbm.counts(db);
const r2 = imp.importStores(db, root);
eq([r2.filings.events, r2.filings.linked, r2.media.events, r2.media.linked], [0, 0, 0, 0], 'second run: nothing new');
eq(dbm.counts(db), before, 'second run: every table count unchanged');
db.close();

console.log(`\nevent-db-import: ${pass} passed`);
