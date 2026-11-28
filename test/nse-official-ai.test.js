'use strict';
// @test:unit @test:regression
/* nse-official-ai (2026-11-09): official NSE rows for F&O, AI summary grounded in filing numbers. No network. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const N = require(path.join(__dirname, '..', 'nse-official-ai.js'));

let n = 0;
const ok = (c, m) => { if (!c) { console.error('  ✗ ' + m); process.exit(1); } n++; console.log('  ✓ ' + m); };

ok(N.summaryGrounded('કંપનીને ₹1,250 કરોડનો order મળ્યો', 'received an order worth Rs 1250 crore'), 'number present (commas ignored) → grounded');
ok(!N.summaryGrounded('કંપનીને ₹9,999 કરોડનો order', 'order worth Rs 1250 crore'), 'invented number → not grounded');
ok(!N.summaryGrounded('₹૯૯૯ કરોડ', 'order worth Rs 1250 crore'), 'Gujarati-digit invented number also caught');
ok(N.summaryGrounded('₹૧૨૫૦ કરોડ', 'order worth Rs 1250 crore'), 'Gujarati digits matching the text pass');
ok(N.foreignScript('30 September સુધીના期の results') && !N.foreignScript('Tata Steel એ ₹1,250 કરોડ, 100% stake.'), 'foreign script (CJK) caught; Gujarati + English + ₹ allowed');
ok(N.foreignScript('यह हिंदी') && !N.foreignScript('ગુજરાતી ૧૨૩'), 'Devanagari caught, Gujarati digits allowed');
ok(N.isoOfNse('18-Nov-2026') === '2026-11-18' && N.isoOfNse('bad') === null, 'NSE date → ISO');

const NOW = Date.parse('2026-11-09T10:30:00Z');
const ANN = [
  { seq_id: '1', symbol: 'HFCL', sm_name: 'HFCL Limited', desc: 'Bagging/Receiving of orders/contracts', sort_date: '2026-11-09 15:00:00', attchmntText: 'HFCL has received an order worth Rs 1250 crore.' },
  { seq_id: '2', symbol: 'TTML', sm_name: 'Tata Teleservices', desc: 'Spurt in Volume', sort_date: '2026-11-09 14:00:00', attchmntText: 'Significant increase in volume.' },
  { seq_id: '3', symbol: 'RELIANCE', sm_name: 'Reliance Industries', desc: 'Copy of Newspaper Publication', sort_date: '2026-11-09 13:00:00', attchmntText: 'newspaper' },
  { seq_id: '4', symbol: 'RELIANCE', sm_name: 'Reliance Industries', desc: 'News Verification', sort_date: '2026-11-09 12:00:00', attchmntText: 'The company clarifies that the news item regarding a merger is speculative.' },
];
const BM = [{ bm_symbol: 'HFCL', bm_date: '14-Nov-2026', bm_purpose: 'Board Meeting Intimation', bm_desc: 'HFCL has informed the Exchange about Board Meeting to be held on 14-Nov-2026', bm_timestamp: '06-Nov-2026 10:00' },
  { bm_symbol: 'HFCL', bm_date: '14-Nov-2026', bm_purpose: 'Financial Results', bm_desc: 'results' },
  { bm_symbol: 'NOTFO', bm_date: '12-Nov-2026', bm_purpose: 'x', bm_desc: 'x' }];
const SAST = [{ application_no: '9', symbol: 'RELIANCE', company: 'Reliance', acquirerName: 'Promoter Co', promoterType: 'Y', acqSaleType: 'Acquisition', totAftShare: '50.1', timestamp: '05-Nov-2026 10:00' }];

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nseoff-'));
  const urls = []; let aiCalls = 0, aiUser = '';
  const M = N.create({ dataDir: tmp, now: () => NOW, getFo: () => new Set(['HFCL', 'RELIANCE']),
    nseJson: async (u) => { urls.push(u); if (/announcements/.test(u)) return ANN; if (/board-meetings/.test(u)) return BM; if (/sast/.test(u)) return { data: SAST }; return []; },
    aiAvailable: () => ({ reason: null }),
    ask: async (o) => { aiCalls++; aiUser = o.user; return JSON.stringify([
      { id: '1', summary_gu: 'HFCL ને ₹1250 કરોડનો order મળ્યો', importance: 4 },
      { id: '4', summary_gu: 'કંપનીએ merger ની news ને અટકળ ગણાવી, 51% હિસ્સો', importance: 9 },
    ]); } });

  const r = await M.run({ force: true });
  ok(r.ok, 'run ok');
  ok(urls.length === 3 && urls.some((u) => /from_date=09-11-2026/.test(u)), 'announcements + board meetings + SAST fetched with IST dates');
  const feed = M.feed();
  ok(feed.length === 2 && feed.every((x) => ['HFCL', 'RELIANCE'].includes(x.symbol)), 'only F&O symbols and only listed categories kept (TTML not F&O, newspaper copy skipped)');
  ok(feed.find((x) => x.id === '4').kind === 'RUMOUR_REPLY' && feed.find((x) => x.id === '1').kind === 'ORDER', 'NSE category → kind');
  ok(aiCalls === 1 && !/TTML|newspaper/.test(aiUser), 'one AI call with only kept rows');
  const a1 = feed.find((x) => x.id === '1'), a4 = feed.find((x) => x.id === '4');
  ok(a1.aiStatus === 'DONE' && /1250/.test(a1.summary_gu) && a1.importance === 4, 'grounded summary kept');
  ok(a4.aiStatus === 'SUMMARY_DROPPED' && a4.summary_gu === null && a4.importance === 5, 'summary with invented 51% dropped; importance clamped');
  ok(a4.symbol === 'RELIANCE' && a4.category === 'News Verification', 'symbol/category come from NSE, not the model');
  const bm = M.boardMeetings();
  ok(bm.length === 1 && bm[0].symbol === 'HFCL' && bm[0].date === '2026-11-14', 'official board meetings: F&O only, ISO date');
  ok(bm[0].purpose === 'Financial Results' && /informed the Exchange/.test(bm[0].desc), 'intimation + purpose rows merged into one (specific purpose, longer text)');
  ok(M.sast().length === 1 && M.sast()[0].promoter === true, 'SAST promoter row kept');
  const st = M.status();
  ok(st.sources.insiderPit.ok === false && /UNAVAILABLE/.test(st.sources.insiderPit.note), 'insider PIT reported UNAVAILABLE, never "none"');

  const before = aiCalls; await M.run({});
  ok(aiCalls === before, 'second run: nothing pending → no AI call');

  // NSE blocked → recorded, not empty-as-ok
  const B = N.create({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'nseoff-')), now: () => NOW, getFo: () => new Set(['HFCL']),
    nseJson: async () => { throw new Error('NSE 403'); }, aiAvailable: () => ({ reason: 'off' }), ask: async () => { throw new Error('no'); } });
  const rb = await B.run({ force: true });
  ok(rb.sources.announcements.ok === false && /403/.test(rb.sources.announcements.error), 'NSE blocked → ok:false with reason');
  ok((await N.create({ getFo: () => new Set() }).run()).status === 'NO_FO_LIST', 'no F&O list → refuse');
  const src = fs.readFileSync(path.join(__dirname, '..', 'nse-official-ai.js'), 'utf8');
  ok(!/placeOrder|\/api\/(order|trade)/.test(src), 'no order path');
  console.log(`\n${n} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
