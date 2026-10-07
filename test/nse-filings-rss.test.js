'use strict';
/**
 * nse-filings-rss — a day of exchange filings in one call, each attributed by
 * whole company name, timestamped to the second, and never guessed.
 * Run: node test/nse-filings-rss.test.js
 *
 * @test:unit @test:regression @test:boundary @test:failure
 *
 * MEASURED 2026-09-16: the feed carried 976 items for the day against 20 from
 * the market-wide API. The repo's existing name matcher recovered 170 of 210
 * F&O symbols from their own official names; the one in this module recovers
 * 209, and the one it cannot (IOC) is a listed alias rather than a loosened
 * rule. Every assertion below is one of those measured properties.
 *
 * No network. Every fetch is injected.
 */
const assert = require('assert');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const M = require(path.join(ROOT, 'nse-filings-rss.js'));
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
console.log('nse-filings-rss\n');

const UNI = require(path.join(ROOT, 'data', 'stock-universe.json')).stocks.filter((r) => r.f === 1);

/* ── §1 the timestamp is IST and is never guessed ─────────────────────────── */
{
  const t = M.parseAt('16-Sep-2026 17:24:44');
  ok(t === Date.UTC(2026, 8, 16, 17, 24, 44) - 5.5 * 3600e3, '"16-Sep-2026 17:24:44" is read as IST, i.e. 11:54:44 UTC — not as UTC');
  ok(M.parseAt('2026-09-16T17:24:44Z') === null && M.parseAt('') === null && M.parseAt('16 Sep 2026') === null,
     'any other shape yields null — a wrong filing time is worse than none');
}

/* ── §2 the matcher: whole names only, and the ticker itself ──────────────── */
{
  const match = M.buildMatcher(UNI);
  let hit = 0; const miss = [];
  for (const r of UNI) { const g = match(r.n); if (g.includes(String(r.s).toUpperCase())) hit++; else miss.push(r.s); }
  ok(hit >= 209, `the matcher recovers ${hit} of ${UNI.length} F&O symbols from their own official names (repo matcher: 170)`);
  ok(match('Larsen & Toubro Limited').join() === 'LT', '"Larsen & Toubro Limited" → LT');
  ok(match('BHEL').join() === 'BHEL' && match('DLF LIMITED').join() === 'DLF', 'a name that IS the ticker resolves (BHEL, DLF)');
  ok(match('ABB INDIA LIMITED').join() === 'ABB', '"ABB INDIA LIMITED" → ABB once the generic words are dropped');
  ok(match('INDIAN OIL CORP LTD').join() === 'IOC', 'IOC is reached through its listed alias, not by loosening the rule');
  ok(match('Abbott India Limited').length === 0, 'and "Abbott India" is NOT ABB — the rule that would reach it is the one that is refused');
  ok(match('NAVA LIMITED').length === 0 && match('Genus Power Infrastructures Limited').length === 0,
     'a listed company outside F&O attributes nothing');
  ok(match('').length === 0 && match(null).length === 0, 'empty input attributes nothing');
  /* 2026-09-17 live feed: containment made 24 attributions, all wrong, 0 right */
  ok(match('Leela Palaces Hotels & Resorts Limited').length === 0 && match('Lemon Tree Hotels Limited').length === 0
     && match('Chalet Hotels Limited').length === 0, 'another hotel company is NOT INDHOTEL (whose name normalises to just "HOTELS")');
  ok(match('THE INDIAN HOTELS CO. LTD').join() === 'INDHOTEL' && match('The Indian Hotels Company Limited').join() === 'INDHOTEL',
     'while Indian Hotels itself still resolves');
  ok(match('Reliance Home Finance Limited').length === 0 && match('Reliance Mutual Fund - Reliance Int. Fund - QIF').length === 0
     && match('Bajaj Auto Credit Limited').length === 0 && match('Mahindra & Mahindra Financial Services Limited').length === 0
     && match('Angel One Mutual Fund - Angel One Gold ETF').length === 0,
     'a subsidiary, a sister company or a mutual-fund scheme that CONTAINS an F&O name is a different company');
  ok(match('Reliance Industries Limited').join() === 'RELIANCE' && match('Mahindra & Mahindra Limited').join() === 'M&M'
     && match('Bajaj Auto Limited').join() === 'BAJAJ-AUTO', 'and the parent companies themselves still resolve');
}

/* ── §3 one item is parsed the way the exchange wrote it ─────────────────── */
{
  const match = M.buildMatcher(UNI);
  const block = '<title>Larsen &amp; Toubro Limited</title><link>https://nsearchives.nseindia.com/corporate/x.pdf</link>'
    + '<description>Larsen &amp; Toubro Limited has informed the Exchange about Schedule of meet |SUBJECT: Analysts/Institutional Investor Meet/Con. Call Updates</description>'
    + '<pubDate>16-Sep-2026 17:24:44</pubDate>';
  const row = M.parseItem(block, match);
  ok(row.symbol === 'LT' && row.symbols.join() === 'LT', 'the company name is attributed to LT');
  ok(row.category === 'Analysts/Institutional Investor Meet/Con. Call Updates', 'the category is the exchange\'s own text after |SUBJECT:');
  ok(row.text === 'Larsen & Toubro Limited has informed the Exchange about Schedule of meet', 'the prose before the marker is kept apart from the category');
  ok(row.at !== null && row.atRaw === '16-Sep-2026 17:24:44', 'the time is parsed and the raw string is kept');
  ok(/\.pdf$/.test(row.attachment), 'the filing PDF link travels with the row');

  const noCat = M.parseItem('<title>BHEL</title><description>BHEL has informed the Exchange.</description><pubDate>16-Sep-2026 09:00:00</pubDate>', match);
  ok(noCat.category === null && noCat.symbol === 'BHEL', 'a description with no |SUBJECT: marker has category NULL — never guessed from the prose');
  ok(M.parseItem('<description>orphan</description>', match) === null, 'an item with no title cannot be read and is dropped, not invented');
}

/* ── §4 the feed contract: a failure is never an empty day ────────────────── */
(async () => {
  const fake = (status, body) => async () => ({ status, ok: status >= 200 && status < 300, text: async () => body, headers: { getSetCookie: () => [] } });
  const f1 = new M.NseFilingsRss({ universe: UNI, fetch: fake(503, ''), minGapMs: 0 });
  const r1 = await f1.fetch();
  ok(r1.ok === false && r1.reason === 'HTTP_503' && r1.rows.length === 0, 'an HTTP failure is ok:false with its reason');
  const f2 = new M.NseFilingsRss({ universe: UNI, fetch: fake(200, '<html>maintenance</html>'), minGapMs: 0 });
  const r2 = await f2.fetch();
  ok(r2.ok === false && r2.reason === 'NOT_RSS', 'a 200 carrying a holding page is NOT_RSS, not an empty day');
  const empty = '<rss xmlns:atom="http://www.w3.org/2005/Atom" version="2.0"><channel><title>NSE News - Latest INSIDER TRADING</title><lastBuildDate>Sun, 04 Oct 2026 16:57:13 +0530</lastBuildDate></channel><text/></rss>';
  const f2b = new M.NseFilingsRss({ universe: UNI, fetch: fake(200, empty), minGapMs: 0 });
  const r2b = await f2b.fetch();
  ok(r2b.ok === true && r2b.rows.length === 0, 'a real feed whose <channel> has no items (NSE insider RSS, Sunday 04-10) is an empty day, not a failure');
  const xml = '<rss><channel>'
    + '<item><title>Larsen &amp; Toubro Limited</title><description>x |SUBJECT: Bagging/Receiving of orders/contracts</description><pubDate>16-Sep-2026 10:00:00</pubDate></item>'
    + '<item><title>Some Small Co Limited</title><description>y |SUBJECT: General Updates</description><pubDate>16-Sep-2026 09:00:00</pubDate></item>'
    + '<item><title>BHEL</title><description>z |SUBJECT: Outcome of Board Meeting</description><pubDate>not-a-date</pubDate></item>'
    + '</channel></rss>';
  const f3 = new M.NseFilingsRss({ universe: UNI, fetch: fake(200, xml), minGapMs: 0 });
  const r3 = await f3.fetch();
  ok(r3.ok && r3.rows.length === 3, 'three items are parsed');
  const c = f3.status().lastCounts;
  ok(c.attributed === 2 && c.symbols === 2 && c.noTime === 1, 'counts: 2 attributed to F&O, 2 distinct symbols, 1 with no usable time');
  const fo = f3.foRows();
  ok(fo.length === 2 && fo[0].symbol === 'LT', 'foRows() returns F&O rows newest first (the one with no time sorts last)');
  ok(f3.foRows(M.parseAt('16-Sep-2026 09:30:00')).length === 1, 'and can be cut to "since" a timestamp');
  const f4 = new M.NseFilingsRss({ fetch: fake(200, xml), minGapMs: 0 });
  await f4.fetch();
  ok(f4.foRows().length === 0 && /NO UNIVERSE/.test(f4.status().attribution), 'with no universe nothing is attributed, and status says so rather than reporting "no F&O filings"');
  console.log(`\n${pass} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
