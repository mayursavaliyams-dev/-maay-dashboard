'use strict';
/* @test:unit — 03-10-2026: the 06:00 news report now reads the News Panel's files (complete NSE list,
   12 newspaper feeds, deals, regulators) and carries each item's full text. Contract tests. */
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const NSm = require('../news-speed.js');
const at = (d, hh, mm) => Date.parse(`${d}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+05:30`);

console.log('news-report-panel\n');
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'nrp-'));
for (const d of ['nse-filings', 'news', 'news-panel', 'news-panel/details']) fs.mkdirSync(path.join(data, d), { recursive: true });
const D = '2026-10-03', R = '2026-10-04';
const pdf = 'https://nsearchives.nseindia.com/corporate/LT_order.pdf';
/* the 60 s logger caught the L&T filing; the panel caught it too, plus the INFY one the logger missed */
fs.writeFileSync(path.join(data, 'nse-filings', `${D}.jsonl`), JSON.stringify({ seenAt: new Date(at(D, 11, 1)).toISOString(), symbol: 'LT', company: 'Larsen & Toubro Limited', subject: 'Bagging/Receiving of orders/contracts', detail: 'Larsen & Toubro wins a mega order', sortTime: `${D} 11:00:00`, file: pdf }) + '\n');
const P = (o) => ({ src: 'x', srcName: 'NSE announcements (RSS)', kind: 'FILING', at: at(D, 12, 0), seen: at(D, 12, 1), text: null, link: null, company: null, symbols: [], fo: true, category: null, score: 4, base: 4, sign: '±', side: 'WAIT', tone: 0, flags: [], ...o });
const panel = [
  P({ id: 'p-lt', at: at(D, 11, 0), seen: at(D, 11, 0), title: 'Larsen & Toubro Limited — Bagging/Receiving of orders/contracts', text: 'Larsen & Toubro wins a mega order', link: pdf, symbols: ['LT'], category: 'Bagging/Receiving of orders/contracts' }),
  P({ id: 'p-infy', title: 'Infosys Limited — Bagging/Receiving of orders/contracts', text: 'Infosys signs a large deal with a European bank', link: 'https://nse/infy.pdf', symbols: ['INFY'], category: 'Bagging/Receiving of orders/contracts' }),
  P({ id: 'p-tw', title: 'Infosys Limited — Trading Window', text: 'closure', link: 'https://nse/tw.pdf', symbols: ['INFY'], category: 'Trading Window' }),
  P({ id: 'p-law', kind: 'MEDIA', srcName: 'ET Markets', title: 'Shareholder alert: investors who lost money in HDFC Bank', symbols: ['HDFCBANK'], flags: ['law-firm ad'] }),
  P({ id: 'p-dup', kind: 'MEDIA', srcName: 'Mint Markets', title: 'Infosys signs large deal with European bank, shares rally', symbols: ['INFY'], duplicateOf: 'p-x' }),
  P({ id: 'p-deal', kind: 'DEAL', srcName: 'NSE bulk / block deals', title: 'BLOCK deal: ABC Fund SELL 5,00,000 TCS @ 3900', symbols: ['TCS'], sign: '−' }),
  P({ id: 'p-tg', kind: 'YOUR SOURCE', srcName: 'Your Telegram', title: 'TCS big news', symbols: ['TCS'] }),
  P({ id: 'p-old', title: 'Infosys Limited — Bagging/Receiving of orders/contracts', text: 'yesterday', link: 'https://nse/old.pdf', symbols: ['INFY'], category: 'Bagging/Receiving of orders/contracts', at: at('2026-10-01', 10, 0), seen: at('2026-10-01', 10, 1) }),
];
fs.writeFileSync(path.join(data, 'news-panel', `${D}.jsonl`), panel.map((x) => JSON.stringify(x)).join('\n') + '\n');
const longText = 'Infosys Limited has signed a multi-year agreement. '.repeat(100);
fs.writeFileSync(path.join(data, 'news-panel', 'details', `${D}.jsonl`), [
  { id: 'p-infy', at: at(D, 12, 2), status: 'failed', error: 'HTTP 503', tries: 1, text: '' },
  { id: 'p-infy', at: at(D, 12, 4), status: 'ok', how: 'pdf', chars: longText.length, pages: 2, tries: 2, text: longText },
  { id: 'p-lt', at: at(D, 11, 2), status: 'scanned', how: 'pdf', chars: 0, note: 'scanned PDF (no text layer) — open the PDF', text: '' },
].map((x) => JSON.stringify(x)).join('\n') + '\n');

const NS = NSm.create({ dataDir: data, foSymbols: () => ['LT', 'INFY', 'TCS', 'HDFCBANK'], titleStocks: () => [], now: () => at(R, 5, 41),
  classify: (c) => (/orders/.test(c) ? { verdict: 'MAPPED', type: 'ORDER / DEAL' } : /Trading Window/.test(c) ? { verdict: 'NOT_A_CATALYST' } : { verdict: 'UNMAPPED' }),
  sentiment: (t) => (/wins|signs|rally/.test(t) ? { score: 50, label: 'BULLISH' } : { score: 0, label: 'NEUTRAL' }) });
const rep = NS.buildReport(R);
const row = (s) => rep.rows.find((r) => r.symbol === s);

ok(row('INFY') && row('INFY').count === 1 && /European bank/.test(row('INFY').items[0].title), 'a filing only the News Panel caught (logger missed it) is in the report');
ok(row('INFY').score >= 6 && row('INFY').side === 'CALL' && row('INFY').sign === '+', `INFY order filing: ${row('INFY').score}/10 ${row('INFY').sign} ${row('INFY').side}`);
ok(row('LT') && row('LT').count === 1, 'the same L&T filing from the panel and from the 60 s logger (same PDF) is counted once');
ok(!row('HDFCBANK'), 'a law-firm ad is left out of the report');
ok(!rep.rows.some((r) => r.items.some((i) => /Trading Window|closure/.test(i.title))), 'a filing that is not a catalyst (trading window) is left out');
ok(!rep.rows.some((r) => r.items.some((i) => /shares rally/.test(i.title))), 'a copy of a story (duplicateOf) is left out');
ok(!rep.rows.some((r) => r.items.some((i) => /yesterday/.test(i.title))), 'an item outside the window (01-10) is left out');
ok(row('TCS') && row('TCS').count === 1 && row('TCS').sign === '−' && /BLOCK deal/.test(row('TCS').items[0].title), 'a SELL block deal gives TCS a − sign; the panel\'s Telegram copy is not counted twice');
const di = row('INFY').items[0].detail;
ok(di && di.status === 'ok' && di.chars === longText.length && di.text.length === 3000, `full text attached (later ok read wins over the failed one; ${di && di.chars} chars, 3000 kept in the report)`);
const dl = row('LT').items[0].detail;
ok(dl && dl.status === 'scanned' && /scanned/.test(dl.note), 'a scanned PDF is said to be scanned, not guessed');
ok(rep.inputs.panel === 3 && rep.inputs.logger === 0 && rep.inputs.withText === 1, `inputs counted: panel ${rep.inputs.panel}, logger ${rep.inputs.logger}, with text ${rep.inputs.withText}`);
const html = fs.readFileSync(path.join(data, 'news-report', `${R}.html`), 'utf8');
ok(/<details><summary>Full text \(\d+ chars\)<\/summary><pre>Infosys Limited has signed/.test(html) && /full text: scanned/.test(html) && /Sources used: News Panel 3/.test(html), 'HTML: full text opens under the headline; scanned shown; sources line');
ok(rep.rows.every((r) => r.score >= 1 && r.score <= 10 && ['+', '−', '±'].includes(r.sign) && ['CALL', 'PUT', 'WAIT'].includes(r.side)), 'every row has 1–10, +/−, CALL/PUT/WAIT');

/* no panel files → the report is built exactly as before */
const data2 = fs.mkdtempSync(path.join(os.tmpdir(), 'nrp2-')); fs.mkdirSync(path.join(data2, 'nse-filings'));
fs.copyFileSync(path.join(data, 'nse-filings', `${D}.jsonl`), path.join(data2, 'nse-filings', `${D}.jsonl`));
const rep2 = NSm.create({ dataDir: data2, foSymbols: () => ['LT'], titleStocks: () => [], now: () => at(R, 5, 41), classify: () => ({ verdict: 'MAPPED', type: 'ORDER' }), sentiment: () => ({ score: 0, label: 'NEUTRAL' }) }).buildReport(R, { save: false });
ok(rep2.rows.length === 1 && rep2.inputs.logger === 1 && rep2.inputs.panel === 0 && rep2.inputs.panelFiles === 0, 'without News Panel files the 60 s logger still feeds the report');

/* 04-10-2026 audit: three things that reached the real 06:00 report */
const data3 = fs.mkdtempSync(path.join(os.tmpdir(), 'nrp3-')); fs.mkdirSync(path.join(data3, 'news'));
const M3 = [
  { title: 'Hindustan Unilever Q4 Preview: Price cuts, slow demand to hurt topline', url: 'https://mc/old', sourceName: 'Moneycontrol', publishedAt: '2024-04-20T05:00:00Z', capturedAt: new Date(at(D, 9, 0)).toISOString(), stocks: ['HINDUNILVR'] },
  { title: 'At 52-week lows: RIL, ONGC, M&M, Airtel and 69 other stocks', url: 'https://bs/list', sourceName: 'Business Std', publishedAt: new Date(at(D, 10, 0)).toISOString(), capturedAt: new Date(at(D, 10, 5)).toISOString(), stocks: ['RELIANCE', 'ONGC', 'M&M', 'BHARTIARTL'] },
  { title: 'Infosys wins large deal', url: 'https://et/ok', sourceName: 'ET', publishedAt: new Date(at(D, 11, 0)).toISOString(), capturedAt: new Date(at(D, 11, 2)).toISOString(), stocks: ['INFY'] },
];
fs.writeFileSync(path.join(data3, 'news', `news-${D}.jsonl`), M3.map((x) => JSON.stringify(x)).join('\n') + '\n');
const origin3 = { rowsOf: () => [{ title: 'HDFC Bank Shareholder Alert: ClaimsFiler Reminds Investors With Losses In Excess Of $100,000 Of Lead Plaintiff Deadline', sourceName: 'PR Newswire', stage: 'PRESS WIRE', publishedAt: at(D, 12, 0), seenAt: at(D, 12, 1), moves: ['HDFCBANK'] }] };
const ts3 = (t) => (/RIL/.test(t) ? ['RELIANCE', 'ONGC', 'M&M', 'BHARTIARTL'] : /Unilever/.test(t) ? ['HINDUNILVR'] : /Infosys/.test(t) ? ['INFY'] : []);
const R3 = NSm.create({ dataDir: data3, origin: origin3, foSymbols: () => ['HINDUNILVR', 'RELIANCE', 'ONGC', 'M&M', 'BHARTIARTL', 'INFY', 'HDFCBANK'], titleStocks: ts3, now: () => at(R, 5, 41),
  classify: () => ({ verdict: 'UNMAPPED' }), sentiment: () => ({ score: 0, label: 'NEUTRAL' }) }).buildReport(R, { save: false });
const syms3 = R3.rows.map((r) => r.symbol).sort().join(',');
ok(syms3 === 'INFY', `only the real story stays (got ${syms3}): an April-2024 story served by a dead feed, a 52-week-low list naming 4 stocks, and a US law-firm ad through PR Newswire are left out`);
console.log(`\n${n} assertions passed`);
