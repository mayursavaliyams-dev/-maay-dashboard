'use strict';
/**
 * primary-feeds — SEBI, RBI, NSE deals and openFDA, and the seen-id store that
 * stops a rolling window losing events.
 * Run: node test/primary-feeds.test.js
 *
 * @test:unit @test:regression @test:failure @test:boundary
 * @test:characterization @test:integration @test:security @test:rollback
 *
 * Measured 2026-09-14 (docs/139): SEBI's RSS is a rolling window of 30 items and
 * RBI's of 10. A nightly read arrives after the window has moved and reports
 * success. Attribution is the other risk: a regulator's order carries authority,
 * so a symbol matched from a name FRAGMENT would put that authority behind the
 * wrong company. Every network case here uses an injected fetch.
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const P = require(path.join(ROOT, 'primary-feeds.js'));
const { SeenStore } = require(path.join(ROOT, 'feed-seen.js'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const reply = (txt, status = 200, cookies = []) => async () => ({
  ok: status >= 200 && status < 300, status, text: async () => txt, headers: { getSetCookie: () => cookies } });

const UNI = new Map([
  ['RELIANCE', { s: 'RELIANCE', n: 'RELIANCE INDUSTRIES LIMITED', f: 1 }],
  ['SUNPHARMA', { s: 'SUNPHARMA', n: 'SUN PHARMACEUTICAL INDUSTRIES LTD.', f: 1 }],
  ['ABB', { s: 'ABB', n: 'ABB INDIA LIMITED', f: 1 }],
]);

console.log('primary-feeds\n');
(async () => {

/* ── §1 — RSS parsing and dates ────────────────────────────────────────────*/
console.log('  §1 — RSS');
const RSS = `<rss><channel>
<item><title><![CDATA[Order in the matter of Reliance Industries Limited]]></title><link>https://www.sebi.gov.in/enforcement/orders/sep-2026/x.html</link><pubDate>10 Sep, 2026 +0530</pubDate><description>desc &amp; more</description></item>
<item><title>Circular on margins</title><link>https://www.sebi.gov.in/legal/circulars/sep-2026/y.html</link><pubDate>garbage</pubDate></item>
</channel></rss>`;
{
  const items = P.parseRss(RSS);
  ok(items.length === 2 && items[0].title === 'Order in the matter of Reliance Industries Limited', 'CDATA titles are unwrapped');
  ok(items[0].description === 'desc & more', 'entities are decoded');
  ok(P.parseRssDate('10 Sep, 2026 +0530') !== null, 'SEBI\'s odd "10 Sep, 2026 +0530" date parses');
  ok(P.parseRssDate('Thu, 10 Sep 2026 19:40:00') !== null, 'RBI\'s RFC date parses');
  ok(P.parseRssDate('garbage') === null && P.parseRssDate(null) === null, 'anything else is null, never a guessed time');
}

/* ── §2 — the contract: could not look ≠ nothing there ─────────────────────*/
console.log('\n  §2 — failure is never an empty day');
{
  const f = new P.SebiFeed({ fetch: reply('', 503) });
  const r = await f.fetch();
  ok(r.ok === false && r.reason === 'HTTP_503' && r.rows.length === 0, 'a refused SEBI feed is ok:false with the status');
  const g = new P.SebiFeed({ fetch: reply('<rss><channel></channel></rss>') });
  const e = await g.fetch();
  ok(e.ok === true && e.rows.length === 0, 'an empty channel is ok:true with zero rows — an answer, not a failure');
  const h = new P.SebiFeed({ fetch: reply('<html>blocked</html>') });
  const x = await h.fetch();
  ok(x.ok === false && x.reason === 'NOT_RSS', 'HTML where RSS belongs is NOT_RSS, not an empty day');
  ok(/never called/.test(new P.RbiFeed().status().note), 'before any call a feed says NOT CALLED rather than working');
}
{
  const s = new P.SebiFeed({ fetch: reply(RSS) });
  const r = await s.fetch();
  ok(r.ok && r.rows.length === 2 && r.rows[0].section === 'orders' && r.rows[1].section === 'circulars',
    'the SEBI section (orders / circulars) is read from the link');
  ok(r.rows[1].at === null && r.rows[1].atRaw === 'garbage', 'a row with an unreadable date is kept with at:null');
}
{
  let urls = 0;
  const rbi = new P.RbiFeed({ fetch: async (u) => { urls++; return (await reply(u.includes('notif') ? '' : RSS, u.includes('notif') ? 500 : 200)()); } });
  const r = await rbi.fetch();
  ok(urls === 2 && r.ok && r.rows.length === 2 && /partial/.test(r.detail),
    'RBI reads both feeds; one failing is reported as PARTIAL, not hidden and not fatal');
}
{
  const deals = new P.NseDeals({ fetch: async (u) => String(u).includes('/api/')
    ? reply(JSON.stringify({ BULK_DEALS_DATA: [{ symbol: 'NXST', name: 'Nexus', buySell: 'BUY', clientName: 'WHITEOAK', qty: '7495149', watp: '164', date: '04-Sep-2026' }],
                             BLOCK_DEALS_DATA: [], SHORT_DEALS_DATA: [{ symbol: 'ABH', qty: '10', date: '10-Sep-2026' }] }))()
    : reply('<html>', 200, ['nsit=1; Path=/'])() });
  const r = await deals.fetch();
  ok(r.ok && r.rows.length === 2 && r.rows[0].kind === 'bulk' && r.rows[0].qty === 7495149 && r.rows[0].price === 164,
    'NSE deals are normalised with numeric qty and price');
  ok(r.rows[1].kind === 'short' && r.rows[1].side === null, 'a short-deal row has no side, and none is invented');
}
{
  const fda = new P.FdaRecalls({ fetch: reply('', 404) });
  const r = await fda.fetch();
  ok(r.ok === true && r.rows.length === 0, 'openFDA answers 404 for "no results" — that is an empty day, not a failure');
  const fda2 = new P.FdaRecalls({ fetch: reply(JSON.stringify({ results: [{ recall_number: 'D-1', recalling_firm: 'Sun Pharmaceutical Industries Ltd', classification: 'Class II', report_date: '20260910', reason_for_recall: 'x' }] })) });
  const r2 = await fda2.fetch();
  ok(r2.ok && r2.rows[0].at === Date.parse('2026-09-10T00:00:00Z') && r2.rows[0].firm.startsWith('Sun'), 'a recall row carries firm, class and a parsed date');
}

/* ── §3 — attribution: whole name or nothing ───────────────────────────────*/
console.log('\n  §3 — a regulator\'s authority is never attached to a name fragment');
{
  const m = P.nameMatcher(UNI);
  ok(m('Order in the matter of Reliance Industries Limited').join() === 'RELIANCE', 'a whole company name in the text attributes');
  ok(m('Sun Pharmaceutical Industries Ltd').join() === 'SUNPHARMA', 'suffixes like Ltd. and Limited do not block a match');
  ok(m('Reliance Power Limited').length === 0, '"Reliance Power" does NOT match Reliance Industries — a fragment is not a name');
  ok(m('ABB').length === 0, 'a one-word name is never matchable — too many texts contain it by accident');
}
{
  const now = Date.parse('2026-09-11T10:00:00Z');
  const r = P.toEvents({
    sebi: [{ id: 'a', title: 'Order in the matter of Reliance Industries Limited', url: 'u', at: now - 3600e3 },
           { id: 'b', title: 'Recovery certificate against Mr. X', url: 'v', at: now - 3600e3 },
           { id: 'c', title: 'no date', url: 'w', at: null }],
    rbi: [{ id: 'r1', title: 'Auction of State Government Securities', at: now }],
    deals: [{ id: 'd1', kind: 'block', symbol: 'RELIANCE', side: 'BUY', qty: 100, price: 2500, client: 'X', at: now },
            { id: 'd2', kind: 'short', symbol: 'RELIANCE', at: now }],
    fda: [{ id: 'f1', firm: 'Sun Pharmaceutical Industries Ltd', classification: 'Class II', reason: 'sterility', at: now }],
  }, UNI, { now });
  ok(r.events.length === 3, 'three events: one SEBI order, one block deal, one FDA recall');
  ok(r.events.every((e) => e.tier === 'A1') && r.events.every((e) => e.sentiment.score === 0),
    'all carry tier A1 and NEUTRAL sentiment — a regulator states facts, not direction');
  ok(r.unattributed.sebi === 1 && r.noTime === 1, 'the unattributable SEBI row and the undated one are COUNTED, not dropped silently');
  ok(r.rbi === 1 && !r.events.some((e) => e.source === 'RBI'), 'RBI rows are counted and never become symbol events');
  ok(!r.events.some((e) => e.id === 'nsedeal:d2'), 'a short-deal row makes no event: quantity alone is not a catalyst');
  const deal = r.events.find((e) => e.id === 'nsedeal:d1');
  ok(deal.eventType === 'CAPITAL' && deal.stocks[0] === 'RELIANCE', 'a block deal is a CAPITAL event for the flows lane, symbol as stated by the exchange');
}

/* ── §4 — the seen store ───────────────────────────────────────────────────*/
console.log('\n  §4 — a rolling window cannot silently drop an event');
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'seen-'));
  const file = path.join(tmp, 'seen.json');
  const a = new SeenStore({ file, cap: 3 });
  ok(a.mark(['x', 'y']).join() === 'x,y', 'first sight: both are new');
  ok(a.mark(['y', 'z']).join() === 'z', 'second read: only the unseen one is new — the overlap of a rolling window is not re-announced');
  const b = new SeenStore({ file });
  ok(b.has('x') && b.has('z'), 'the store survives a restart — an in-memory set would re-announce everything after each boot');
  a.mark(['w']);
  ok(!a.has('x') && a.has('w'), 'the cap drops the OLDEST id first');
  const bad = new SeenStore({ file: path.join(tmp, 'nope', 'dir-as-file') });
  fs.mkdirSync(path.join(tmp, 'nope', 'dir-as-file'), { recursive: true });
  bad.mark(['q']);
  ok(bad.lastWriteError !== null, 'a write failure is RECORDED — "could not remember" is the failure that turns into duplicate alerts');
  fs.writeFileSync(path.join(tmp, 'corrupt.json'), '{not json');
  const c = new SeenStore({ file: path.join(tmp, 'corrupt.json') });
  ok(c.loadError !== null && c.status().size === 0, 'an unreadable file starts empty AND says so');
  fs.rmSync(tmp, { recursive: true, force: true });
}

/* ── §5 — wired ────────────────────────────────────────────────────────────*/
console.log('\n  §5 — reaching the lanes');
{
  const src = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  ok(/\.\.\.filingEvents, \.\.\.feedEvents\]/.test(src), 'the scan unions media, filings and the four feeds');
  ok(/app\.get\('\/api\/fo-monitor\/sources'/.test(src), 'and every source reports on one route');
  ok(/cadence: \{ everyTicks: FO_SCAN_EVERY_TICKS/.test(src), 'the scan cadence is stated on the status route — it runs hourly on the 60s tick, which docs/137 wrongly said did not exist');
  ok(/first EXCHANGE candle reconcile of/.test(src), 'the first exchange-candle reconcile of each day is logged — 10,220 attempts had no success line to look for');
}

console.log(`\n${pass} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
