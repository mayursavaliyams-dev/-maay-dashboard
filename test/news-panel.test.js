'use strict';
/* @test:unit @test:regression — new module (03-10-2026): News Panel — every source on its own clock, 24×7;
   new items saved once; per-item and per-stock 1–10, +/−, CALL/PUT/WAIT; source state visible. */
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const NP = require('../news-panel.js');
console.log('news-panel\n');
const at = (d, hh, mm) => Date.parse(`${d}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+05:30`);
let clock = at('2026-10-04', 21, 0);                                  // a Sunday night: it still reads
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'np-'));
let filings = [{ id: 'f1', at: clock - 120e3, title: 'Tata Motors Limited — Bagging/Receiving of orders/contracts', company: 'Tata Motors Limited', symbols: ['TATAMOTORS'], category: 'Bagging/Receiving of orders/contracts', text: 'bags order worth Rs 500 crore' }];
let media = [{ id: 'm1', at: clock - 600e3, title: 'Infosys shares surge after strong deal win', link: 'https://x/1' }, { id: 'm2', at: clock - 5 * 86400e3, title: 'Old story about Infosys', link: 'https://x/old' }];
let failRbi = true;
const sources = [
  { key: 'nse-ann', name: 'NSE', kind: 'FILING', every: 60e3, read: async () => filings },
  { key: 'media', name: 'ET', kind: 'MEDIA', every: 120e3, read: async () => media },
  { key: 'rbi', name: 'RBI', kind: 'REGULATOR', every: 600e3, read: async () => { if (failRbi) throw new Error('HTTP 403'); return []; } },
  { key: 'deals', name: 'Deals', kind: 'DEAL', every: 600e3, read: async () => [{ id: 'd1', at: clock - 3600e3, title: 'BLOCK deal: X BUY 1,000 INFY @ 1500', symbols: ['INFY'], side: 'BUY' }] },
];
const P = NP.create({ dir, now: () => clock, sources, foSymbols: () => ['TATAMOTORS', 'INFY', 'RELIANCE'],
  detect: (t) => (/infosys|infy/i.test(t) ? ['INFY'] : /reliance/i.test(t) ? ['RELIANCE'] : []),
  classify: (c) => (/order/i.test(c) ? { verdict: 'MAPPED', type: 'ORDER_WIN' } : /trading window/i.test(c) ? { verdict: 'NOT_A_CATALYST' } : { verdict: 'UNMAPPED' }) });
(async () => {
  const got = await P.tick();
  let v = P.view({});
  ok(got === 3 && v.items.length === 3, 'Sunday 21:00: all sources read, 3 new items (a 5-day-old story is not news)');
  const f = v.items.find((x) => x.id === 'f1'), m = v.items.find((x) => x.id === 'm1'), d = v.items.find((x) => x.id === 'd1');
  ok(f.score >= 6 && f.sign === '+' && f.side === 'CALL' && f.fo && f.cls === 'ORDER_WIN', 'order-win filing of an F&O stock: 6+ , +, CALL');
  ok(m.symbols.join() === 'INFY' && m.score === 5 && m.sign === '+', 'media naming the stock in the headline: 4 +1 strong tone');
  ok(d.sign === '+' && d.score === 5 && d.side === 'WAIT', 'block deal BUY: +, 5, WAIT (CALL/PUT only at 6+)');
  const s = v.sources.find((x) => x.key === 'rbi'); ok(s.state === 'FAIL' && /403/.test(s.error), 'a refused source is shown as FAIL with its error');
  const st = v.stocks.find((x) => x.symbol === 'INFY');
  ok(st && st.items === 2 && st.kinds.length === 2 && st.score === 7 && st.side === 'CALL', 'stock table: INFY deal 5 +1 two kinds +1 strong tone → 7, CALL');
  ok(v.stocks.every((r) => r.score >= 1 && r.score <= 10 && ['+', '−', '±'].includes(r.sign) && ['CALL', 'PUT', 'WAIT'].includes(r.side)), 'every stock row has 1–10, +/−, CALL/PUT/WAIT');
  ok(fs.readFileSync(path.join(dir, '2026-10-04.jsonl'), 'utf8').trim().split('\n').length === 3, 'each new item written once to the day file');
  clock += 30e3; ok(await P.tick() === 0, '30 s later: nothing due, nothing read twice');
  filings = filings.concat([{ id: 'f2', at: clock - 10e3, title: 'Reliance Industries Limited — Trading Window', symbols: ['RELIANCE'], category: 'Trading Window' }]);
  clock += 31e3; ok(await P.tick() === 1, '61 s: the filings feed is read again, only the new filing is added');
  v = P.view({ min: 4 }); ok(!v.items.some((x) => x.id === 'f2'), 'a "trading window" filing (not a catalyst, score 1) is hidden by "Important only"');
  v = P.view({ fo: '0', kind: 'MEDIA' }); ok(v.items.length === 1 && v.items[0].kind === 'MEDIA', 'kind filter');
  /* restart: reads the day file back, never adds the same item twice */
  const P2 = NP.create({ dir, now: () => clock, sources, foSymbols: () => ['TATAMOTORS', 'INFY', 'RELIANCE'], detect: () => [], classify: () => ({ verdict: 'UNMAPPED' }) });
  ok(P2.items.length === 4 && (await P2.tick()) === 0, 'after a restart: the 4 saved items are back and nothing is added twice');
  /* the real NSE RSS (40 items of 03-10-2026) through the real reader, with an injected fetch */
  const RSS = require('../nse-filings-rss.js'); const xml = fs.readFileSync(path.join(__dirname, 'fixtures', 'nse-rss-announcements-20261003-40.xml'), 'utf8');
  const feed = new RSS.NseFilingsRss({ which: 'announcements', universe: [{ s: 'BANKINDIA', n: 'Bank Of India' }, { s: 'PFC', n: 'Power Finance Corporation Limited' }], fetch: async () => ({ ok: true, status: 200, text: async () => xml, headers: new Map() }) });
  const r = await feed.fetch(); ok(r.ok && r.rows.length === 40 && r.rows.every((x) => x.at), 'real NSE RSS: 40 filings read, each with its own time');
  /* found on the first live read: the same story from 3 ET feeds, US law-firm ads, "stocks to buy" lists */
  const dir3 = fs.mkdtempSync(path.join(os.tmpdir(), 'np3-')); const t3 = clock;
  const P3 = NP.create({ dir: dir3, now: () => t3, foSymbols: () => ['HDFCBANK', 'NRBBEARING'], detect: (t) => (/hdfc bank/i.test(t) ? ['HDFCBANK'] : []), classify: () => ({ verdict: 'UNMAPPED' }), sources: [
    { key: 'a', name: 'ET Markets', kind: 'MEDIA', every: 1, read: async () => [{ id: 'a1', at: t3 - 60e3, title: "Anup Bagchi's big test at HDFC Bank is winning back investor trust" }, { id: 'a2', at: t3 - 60e3, title: "Vaishali Parekh's top 3 stocks to buy: HDFC Bank, NRB Bearings" }] },
    { key: 'b', name: 'ET Stocks', kind: 'MEDIA', every: 1, read: async () => [{ id: 'b1', at: t3 - 50e3, title: "Anup Bagchi's big test at HDFC Bank is winning back investor trust" }] },
    { key: 'g', name: 'PR Newswire', kind: 'GLOBAL', every: 1, read: async () => [{ id: 'g1', at: t3 - 40e3, title: 'HDFC Bank Shareholder Alert: ClaimsFiler Reminds Investors With Losses', symbols: ['HDFCBANK'] }] }] });
  await P3.tick(); const v3 = P3.view({});
  ok(v3.items.length === 3 && v3.counts.duplicates24h === 1 && P3.items.find((x) => x.id === 'b1').duplicateOf === 'a1', 'the same headline from a second feed is kept once (copy hidden, counted)');
  const law = P3.items.find((x) => x.id === 'g1'), lst = P3.items.find((x) => x.id === 'a2');
  ok(law.score === 1 && law.flags.includes('law-firm ad') && lst.score <= 2 && lst.flags.includes('list story'), 'law-firm ad scores 1, list story 2 — both labelled');
  const hd = v3.stocks.find((x) => x.symbol === 'HDFCBANK'); ok(hd && hd.items === 3 && hd.side === 'WAIT', 'HDFCBANK: the copy is not counted; ads and lists do not make it a PUT');
  /* the page's Refresh button: every source read now, not twice within 20 s */
  let reads = 0; const t4 = clock; let c4 = t4;
  const P4 = NP.create({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'np4-')), now: () => c4, foSymbols: () => [], detect: () => [], classify: () => ({ verdict: 'UNMAPPED' }),
    sources: [{ key: 'slow', name: 'S', kind: 'MEDIA', every: 600e3, read: async () => { reads++; return [{ id: 'r' + reads, at: c4, title: 'item number ' + reads + ' about markets today' }]; } }] });
  await P4.tick(); c4 += 30e3; await P4.tick();
  const rf = await P4.refreshNow(); const rf2 = await P4.refreshNow();
  ok(reads === 2 && rf.ok && rf.added === 1 && !rf2.ok && rf2.waitSec > 0, 'Refresh reads a 10-min source at once (1 new item); a second click within 20 s waits');
  /* full details: only items that name an F&O stock (or SEBI/RBI) are read, newest first, once */
  let c5 = clock; const P5 = NP.create({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'np5-')), now: () => c5, foSymbols: () => ['INFY'], detect: (t) => (/infosys/i.test(t) ? ['INFY'] : []), classify: () => ({ verdict: 'UNMAPPED' }),
    detailsReader: { readDetails: async (x) => ({ status: 'ok', text: 'FULL TEXT of ' + x.title, how: 'articleBody' }) },
    sources: [{ key: 'm', name: 'ET', kind: 'MEDIA', every: 1, read: async () => [{ id: 'a', at: c5, title: 'Infosys bags big order from a European bank', link: 'https://x/a' }, { id: 'b', at: c5, title: 'Market wrap for the day today here', link: 'https://x/b' }] }] });
  await P5.tick(); const d1 = await P5.detailTick(), d2 = await P5.detailTick();
  const v5 = P5.view({ fo: '0' });
  ok(d1 && d1.id === 'a' && d2 === null && /FULL TEXT/.test(P5.detailOf('a').text) && v5.items.find((x) => x.id === 'b').detail === null && v5.details.today === 1, 'full text read once for the F&O item; the non-F&O item is not fetched');
  /* an item that failed twice with the old reader (v1) gets one more try with the new one, then stops */
  const dir6 = fs.mkdtempSync(path.join(os.tmpdir(), 'np6-')); fs.mkdirSync(path.join(dir6, 'details'), { recursive: true });
  const D6 = new Date(clock + 5.5 * 3600e3).toISOString().slice(0, 10);
  fs.writeFileSync(path.join(dir6, 'details', `${D6}.jsonl`), JSON.stringify({ id: 'x1', at: clock, status: 'failed', error: 'no article text found on the page', tries: 2, text: '' }) + '\n'
    + JSON.stringify({ id: 'x2', v: 2, at: clock, status: 'failed', error: 'HTTP 500', tries: 2, text: '' }) + '\n');
  let c6 = clock + 60e3, n6 = 0; const P6 = NP.create({ dir: dir6, now: () => c6, foSymbols: () => ['INFY'], detect: () => ['INFY'], classify: () => ({ verdict: 'UNMAPPED' }),
    detailsReader: { readDetails: async () => { n6++; return { status: 'failed', error: 'still nothing' }; } },
    sources: [{ key: 'm', name: 'SEBI', kind: 'REGULATOR', every: 1, read: async () => [{ id: 'x1', at: clock, title: 'SEBI order in the matter of Infosys one', link: 'https://x/1' }, { id: 'x2', at: clock, title: 'SEBI order in the matter of Infosys two', link: 'https://x/2' }] }] });
  await P6.tick(); const e1 = await P6.detailTick(), e2 = await P6.detailTick();
  ok(n6 === 1 && e1 && e1.id === 'x1' && e1.v === 2 && e1.tries === 2 && e2 === null, 'old-reader failure retried once with the new reader; a new-reader failure (2 tries) is not retried');
  const src = fs.readFileSync(path.join(__dirname, '..', 'news-panel.js'), 'utf8');
  ok(!/placeOrder|\/orders/i.test(src), 'no order code (read only)');
  ok(NP.MEDIA.length === 12 && !NP.MEDIA.some((m) => /moneycontrol\.com\/rss\/business/.test(m.url)), '12 media feeds; the dead Moneycontrol feed is not used');
  console.log(`\n${n} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
