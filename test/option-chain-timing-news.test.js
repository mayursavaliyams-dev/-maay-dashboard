'use strict';
/**
 * Option-chain timing, call/put high-low, and stock news with a source check (docs/172).
 * Run: node test/option-chain-timing-news.test.js
 *
 * @test:unit @test:regression @test:boundary @test:integration
 *
 * WHAT THIS GUARDS
 *
 *   1. The day series: every read of a stock is kept (restored reads too), and each
 *      strike's CE and PE high/low carries the TIME it was seen. A premium of 0 (not
 *      traded) is never a low. A repeated or older read is not counted twice.
 *   2. Timing: last read, the read before it, the gap, and a next-read time ONLY while
 *      the market is open — a closed market never shows an invented due time.
 *   3. News: an NSE filing is OFFICIAL, an outlet's report is MEDIA; the link check
 *      flags a link that does not belong to the named source; published and first-seen
 *      times are both kept; BEFORE/AFTER a move is a time fact within 24 h, never
 *      a cause.
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const SO = require(path.join(ROOT, 'stock-options.js'));
const T = require(path.join(ROOT, 'stock-option-table.js'));
const N = require(path.join(ROOT, 'stock-news.js'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

const chainAt = (spot, ceLtp, peLtp, iv, atm = 100) => ({ ok: true, expiry: '2026-09-29', rows: [90, 100, 110].map((k) => ({
  strike_price: k, underlying_spot_price: spot,
  call_options: { market_data: { ltp: k === atm ? ceLtp : 1, oi: 1000, prev_oi: 900, volume: 50, bid_price: 1, ask_price: 1.2 }, option_greeks: { iv, delta: 0.5 } },
  put_options: { market_data: { ltp: k === atm ? peLtp : 1, oi: 2000, prev_oi: 2100, volume: 40, bid_price: 1, ask_price: 1.2 }, option_greeks: { iv: iv + 2, delta: -0.5 } },
})) });

console.log('option-chain timing, high/low and news\n');

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-tn-'));
  const T0 = Date.parse('2026-09-17T03:55:00Z');   // 09:25 IST
  let clock = T0;
  let next = chainAt(100, 5, 4, 20);
  const chain = { getFull: async () => next };
  const universe = new Map([['AAA', { s: 'AAA', f: 1 }]]);

  /* ── §1 day series and high/low ──────────────────────────────────────────── */
  console.log('  §1 — every read kept; CE and PE high/low with their times');
  const a = new SO.StockOptionsStore({ chain, universe, dir: tmp, now: () => clock });
  await a.refresh('AAA');                                                   // 09:25 CE 5   PE 4
  clock = T0 + 14 * 60000; next = chainAt(101, 6.5, 3.2, 21); await a.refresh('AAA');   // 09:39 CE 6.5 PE 3.2
  clock = T0 + 28 * 60000; next = chainAt(99, 4.2, 0, 19); await a.refresh('AAA');      // 09:53 CE 4.2 PE 0 (not traded)
  const s = a.seriesOf('aaa');
  ok(s && s.reads.length === 3 && s.reads[0].at === T0 && s.reads[2].at === T0 + 28 * 60000, 'three reads in order, looked up case-insensitively');
  const h = s.hl.get(100);
  ok(h.ce.high === 6.5 && h.ce.highAt === T0 + 14 * 60000 && h.ce.low === 4.2 && h.ce.lowAt === T0 + 28 * 60000,
    'call high 6.5 at 09:39 and low 4.2 at 09:53 — each with the time it was seen');
  ok(h.pe.high === 4 && h.pe.highAt === T0 && h.pe.low === 3.2 && h.pe.lowAt === T0 + 14 * 60000 && h.pe.reads === 2,
    'a put premium of 0 (not traded) is never a low: low stays 3.2, and only 2 put reads count');
  {
    /* an untraded contract still carries an old last price — it must not feed the high/low */
    const stale = chainAt(100, 5, 4, 20);
    stale.rows[0].call_options.market_data = { ...stale.rows[0].call_options.market_data, ltp: 34.8, volume: 0 };
    stale.rows[0].put_options.market_data = { ...stale.rows[0].put_options.market_data, ltp: 0.3, volume: null };
    const u = new SO.StockOptionsStore({ chain: { getFull: async () => stale }, universe, dir: path.join(tmp, 'stale'), now: () => T0 });
    await u.refresh('AAA');
    const h90 = u.seriesOf('AAA').hl.get(90);
    ok(!h90 || (h90.ce === null && h90.pe === null),
      'a strike with 0 traded (CE 34.8) or unknown volume (PE 0.3) gives NO high/low — an old last price is not today\'s (POWERGRID CE 230, 2026-09-17)');
  }
  a._track(a.latest.get('AAA'));
  ok(a.seriesOf('AAA').reads.length === 3, 'the same read offered again is not counted twice');

  const b = new SO.StockOptionsStore({ chain, universe, dir: tmp, now: () => clock });
  b.restoreToday();
  const sb = b.seriesOf('AAA');
  ok(sb && sb.reads.length === 3 && sb.reads.every((x) => x.restored) && sb.hl.get(100).ce.high === 6.5,
    'after a restart the series and high/low are rebuilt from the archive, reads marked restored');

  /* ── §2 timing and since-previous ─────────────────────────────────────────── */
  console.log('\n  §2 — when read, when next, what changed');
  const rec = b.latest.get('AAA');
  const open = T.timingOf(rec, { series: sb, roundMin: 14, marketOpen: true });
  ok(open.lastReadAt === T0 + 28 * 60000 && open.prevReadAt === T0 + 14 * 60000 && open.minutesBetweenReads === 14 && open.readsToday === 3,
    'last read 09:53, the one before 09:39, 14 minutes apart, 3 reads today');
  ok(open.nextReadDueAt === T0 + 42 * 60000, 'market open: next read due one round (14 min) after the last');
  const closed = T.timingOf(rec, { series: sb, roundMin: 14, marketOpen: false });
  ok(closed.nextReadDueAt === null && /market closed/.test(closed.nextReadWhy), 'market closed: no invented next-read time, and it says why');
  const sp = T.sincePrevOf(a.latest.get('AAA'));
  ok(sp.available === true && sp.minutes === 14, 'since the previous read: available, 14 minutes');
  ok(T.sincePrevOf({ delta: null }).available === false, 'a first read has nothing to compare and says so');
  const bm = T.biggestMove(sb);
  ok(bm && bm.side === 'CE' && bm.from === 6.5 && bm.to === 4.2 && bm.pct === -35.38,
    'biggest change between two reads: CE 6.5 → 4.2 = -35.38% (the put 3.2 → 0 is untraded and skipped)');
  ok(T.biggestMove(null) === null && T.biggestMove({ reads: [{ at: 1, atm: 100, ce: 1, pe: 1 }] }) === null, 'fewer than two reads: no biggest move');
  ok(T.biggestMove({ reads: [{ at: 1, atm: 100, ce: 1, pe: 1 }, { at: 2, atm: 110, ce: 9, pe: 9 }] }) === null,
    'two reads on DIFFERENT ATM strikes are not compared — different contracts');
  /* X: the multiple, and whether it could have been caught */
  const bx = T.bestX(sb);
  ok(bx && bx.x === 1.55 && bx.side === "CE" && bx.strike === 100, "the biggest X today is CE 100: 6.5 / 4.2 = 1.55X");
  ok(bx.lowCameFirst === false, "and it says the low came AFTER the high, so nobody could have caught it");
  ok(bx.fromFirst === 1.3 && /not a trade/.test(bx.note), "it also carries the multiple from the day first price, and states it is not a trade");
  ok(T.bestX(null) === null && T.bestX({ hl: new Map() }) === null, "no series, or a series with nothing traded, gives no X");
  const hl = T.hlOf(sb, 100);
  ok(hl.ce.high === 6.5 && /not the exchange/.test(hl.note), 'the high/low note says these are at OUR reads, not the exchange high/low');

  const tab = T.table({ symbols: ['AAA', 'ZZZ'], latest: b.latest, dayFirst: b.dayFirst, now: clock, seriesOf: (x) => b.seriesOf(x),
                        newsBySymbol: new Map([['AAA', { count: 2, official: 1, latestAt: '2026-09-17T04:00:00.000Z' }]]), roundMin: 14, marketOpen: true });
  const r = tab.rows[0];
  ok(r.timing.readsToday === 3 && r.hl && r.hl.strike === rec.ind.atmStrike.v && r.news.count === 2 && r.news.official === 1,
    'a table row carries timing, the ATM strike\'s high/low, and its news count');
  const ch = T.chainOf(rec, sb);
  ok(ch.reads.length === 3 && ch.strikes.find((x) => x.k === 100).hl.ce.low === 4.2 && ch.biggestMove.pct === -35.38 && ch.hlNote,
    'the chain carries every read, per-strike high/low and the biggest change');
  ok(T.chainOf(rec).reads.length === 0 && T.chainOf(rec).strikes[0].hl === null, 'without a series the chain still renders — high/low null, not 0');

  /* ── §3 news: tier, link check, times ────────────────────────────────────── */
  console.log('\n  §3 — official vs media, link check, times');
  const media = { id: 'x1', title: 'AAA wins order', url: 'https://www.livemint.com/market/aaa', source: 'livemint', sourceName: 'Mint Markets',
                  publishedAt: '2026-09-17T04:00:00.000Z', capturedAt: '2026-09-17T04:21:00.000Z', stocks: ['AAA'], sectors: [] };
  const m = N.fromMedia(media, { livemint: { lastOkAt: '2026-09-17T04:20:00.000Z', status: 'OK' } });
  ok(m.kind === 'MEDIA' && m.tier === 'B' && m.verification.level === 'MEDIA' && /not an official filing/.test(m.verification.label),
    'an outlet\'s report is MEDIA and says it is not an official filing');
  ok(m.verification.link.matches === true && m.verification.link.host === 'www.livemint.com' && m.lagMin === 21 && m.verification.feed.status === 'OK',
    'its link belongs to livemint.com; published 09:30, seen 21 minutes later; the feed\'s own health rides along');
  const spoof = N.fromMedia({ ...media, id: 'x2', url: 'https://livemint.com.evil.example/aaa' });
  ok(spoof.verification.link.matches === false && /not to livemint\.com/.test(spoof.verification.link.why),
    'a look-alike host (livemint.com.evil.example) FAILS the link check and says where it really points');
  ok(N.fromMedia({ ...media, id: 'x3', url: null }).verification.link.matches === null, 'no link: the check is null (unknown), never passed');
  ok(N.fromMedia({ ...media, id: 'x4', source: 'somewhere' }).verification.link.matches === null, 'an unknown source is not checked, and is not passed either');
  ok(N.fromMedia({ ...media, capturedAt: undefined }).lagMin === null, 'no first-seen time: lag is null, not 0');

  const filing = { company: 'AAA Limited', symbols: ['AAA'], symbol: 'AAA', category: 'Outcome of Board Meeting', text: 'results',
                   attachment: 'https://nsearchives.nseindia.com/corporate/AAA.pdf', at: Date.parse('2026-09-17T03:40:00.000Z') };
  const fl = N.fromFiling(filing, { lastOkAt: Date.parse('2026-09-17T04:30:00.000Z'), lastError: null });
  ok(fl.kind === 'FILING' && fl.tier === 'A1' && fl.verification.level === 'OFFICIAL' && fl.verification.link.matches === true,
    'an NSE filing is OFFICIAL, and its nsearchives.nseindia.com attachment passes the link check');
  ok(fl.capturedAt === null && /first-seen is not recorded/.test(fl.capturedWhy) && fl.publishedAt === '2026-09-17T03:40:00.000Z',
    'a filing keeps the exchange\'s time; per-row first-seen is not recorded and it says so rather than inventing one');

  const items = N.collect({ media: [media, media, { title: '' }], filings: [filing] });
  ok(items.length === 2 && items[0].kind === 'MEDIA' && items[1].kind === 'FILING', 'collect de-duplicates, drops untitled items, newest first');

  /* ── §4 before / after a move ────────────────────────────────────────────── */
  console.log('\n  §4 — before or after the move: time, not cause');
  const moveAt = Date.parse('2026-09-17T04:12:00.000Z');
  const rel = N.forSymbol('aaa', { items, moves: [{ at: moveAt, kind: 'MOMENT', label: 'price, volume and options moved' }], now: Date.parse('2026-09-17T06:00:00.000Z') });
  const rm = rel.items.find((x) => x.kind === 'MEDIA'), rf = rel.items.find((x) => x.kind === 'FILING');
  ok(rf.vsMove.when === 'BEFORE' && rf.vsMove.minutes === 32, 'the 09:10 filing came 32 minutes BEFORE the 09:42 move');
  ok(rm.vsMove.when === 'BEFORE' && rm.vsMove.minutes === 12, 'the 09:30 report came 12 minutes before it');
  const late = N.relate([{ ...m, publishedAt: '2026-09-17T05:00:00.000Z' }], [{ at: moveAt, kind: 'MOMENT' }]);
  ok(late[0].vsMove.when === 'AFTER' && late[0].vsMove.minutes === 48, 'a report published after the move is AFTER, 48 minutes');
  const far = N.relate([{ ...m, publishedAt: '2026-09-15T04:00:00.000Z' }], [{ at: moveAt, kind: 'MOMENT' }]);
  ok(far[0].vsMove === null, 'more than 24 hours away from any move: no relation claimed');
  ok(N.relate([m], [])[0].vsMove === null, 'no recorded move: no relation claimed');
  ok(rel.count === 2 && rel.official === 1 && rel.before === 2 && /never a claim of cause/.test(rel.rule), 'the answer counts and states its rule: never a claim of cause');
  ok(N.forSymbol('AAA', { items, moves: [], now: Date.parse('2026-09-20T06:00:00.000Z'), hours: 48 }).count === 0, 'items older than the window are left out');
  const sum = N.summaryBySymbol(items, { now: Date.parse('2026-09-17T06:00:00.000Z'), hours: 24 });
  ok(sum.get('AAA').count === 2 && sum.get('AAA').official === 1 && sum.get('AAA').latestAt === '2026-09-17T04:00:00.000Z',
    'per-stock summary for the table: 2 items, 1 official, newest 09:30 IST');

  /* ── §5 wiring ───────────────────────────────────────────────────────────── */
  console.log('\n  §5 — wired');
  const server = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  ok(/app\.get\('\/api\/stock-options\/news-feed'/.test(server) && /_stockNewsFor\(s, series\)/.test(server)
     && /seriesOf: \(x\) => _soStore\.seriesOf\(x\)/.test(server), 'server: news-feed route, chain news, table series all wired');
  const route = server.slice(server.indexOf("app.get('/api/stock-options/news-feed'"), server.indexOf("app.get('/api/stock-options/news-feed'") + 2500);
  ok(!/_foScan|ivQuote|_appendIv/.test(route), 'the news route never triggers the F&O scan — no IV quote can be written from it');
  const page = fs.readFileSync(path.join(ROOT, 'public', 'option-chains.html'), 'utf8');
  ok(/\/api\/stock-options\/news-feed/.test(page) && /id="newsp"/.test(page) && /hlCe/.test(page) && /readTimes/.test(page),
    'page: news panel, call/put high-low and read-time columns');
  ok((page.match(/<[a-z][^>]*\sdata-fit(?=[\s>=])/gi) || []).length === 1, 'the page still has exactly one data-fit region');
  ok(/nLegend: '[^']*does not prove|nLegend: '[^']*સાબિત નથી/.test(page), 'the page says a news item beside a move does not prove cause');

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${pass} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
