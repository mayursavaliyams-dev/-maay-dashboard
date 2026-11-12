'use strict';
// @test:unit @test:regression
/* news-ai-tagger (2026-11-09): model readings are validated against article text + F&O list; no network. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const T = require(path.join(__dirname, '..', 'news-ai-tagger.js'));

let n = 0;
const ok = (c, m) => { if (!c) { console.error('  ✗ ' + m); process.exit(1); } n++; console.log('  ✓ ' + m); };

const NOW = Date.parse('2026-11-09T07:30:00Z'); // 13:00 IST
const uni = { symbols: { HFCL: {}, IRB: {}, NUVAMA: {}, DIVISLAB: {} }, names: { HFCL: 'HFCL LIMITED', IRB: 'IRB INFRA', NUVAMA: 'NUVAMA WEALTH', DIVISLAB: "DIVI'S LAB" } };
const items = [
  { id: 'a1', title: 'HFCL shares locked in 5% lower circuit despite record Q2 profit', summary: 'Board meeting scheduled for November 14.', ts: NOW - 3600e3, stocks: [] },
  { id: 'a2', title: 'Highway Infrastructure rally ahead of board meeting', summary: 'Directors meet on November 14.', ts: NOW - 3600e3, stocks: [] },
  { id: 'a3', title: 'Nuvama Wealth Management Q2 Results: Profit rises 19%', summary: '', ts: NOW - 3600e3, stocks: [] },
  { id: 'a4', title: 'Duplicate story', summary: '', ts: NOW, duplicateOf: 'a1', stocks: [] },
  { id: 'a5', title: 'Very old story', summary: '', ts: NOW - 10 * 86400e3, stocks: [] },
];
const answer = [
  { id: 'a1', companies: ['HFCL'], symbols: [{ symbol: 'HFCL', mention: 'HFCL' }], eventType: 'BOARD_MEETING', eventDate: '2026-11-14', dateText: 'November 14', importance: 4, why: 'board meeting date announced' },
  { id: 'a2', companies: ['Highway Infrastructure', 'Made Up Ltd'], symbols: [{ symbol: 'HIGHWAYINF', mention: 'Highway Infrastructure' }], eventType: 'BOARD_MEETING', eventDate: '2026-11-14', dateText: 'November 14', importance: 3, why: 'x' },
  { id: 'a3', companies: ['Nuvama Wealth Management'], symbols: [{ symbol: 'NUVAMA', mention: 'Nuvama Wealth' }, { symbol: 'IRB', mention: 'IRB Infra' }], eventType: 'RESULTS', eventDate: '2026-12-25', dateText: 'Christmas', importance: 9, why: 'results' },
];

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'news-ai-'));
  let calls = 0, lastUser = '';
  const M = T.create({ dataDir: tmp, now: () => NOW, getItems: () => items, getUniverse: () => uni,
    aiAvailable: () => ({ enabled: true, keyPresent: true, reason: null }),
    ask: async (o) => { calls++; lastUser = o.user; return 'Here:\n' + JSON.stringify(answer); } });

  const r = await M.runOnce();
  ok(r.ok && r.status === 'DONE' && r.tagged === 3 && calls === 1, 'one batch call tags the 3 fresh, non-duplicate items');
  ok(r.pending === 3, 'duplicates and >3-day-old items are skipped');
  ok(/HFCL — HFCL LIMITED/.test(lastUser) && !/a4|Very old/.test(lastUser), 'prompt carries the F&O list and only pending items');

  const s = JSON.parse(fs.readFileSync(M._file, 'utf8')).tags;
  ok(s.a1.symbols.length === 1 && s.a1.symbols[0].symbol === 'HFCL' && s.a1.eventDate === '2026-11-14', 'valid symbol + verbatim date kept');
  ok(s.a2.symbols.length === 0 && s.a2.dropped[0].reason === 'not in F&O list', 'symbol outside F&O list dropped and counted');
  ok(!s.a2.companies.includes('Made Up Ltd') && s.a2.companies.includes('Highway Infrastructure'), 'company not in the text is dropped');
  ok(s.a3.symbols.map((x) => x.symbol).join() === 'NUVAMA' && s.a3.dropped.some((d) => d.symbol === 'IRB' && /mention/.test(d.reason)), 'symbol whose mention is not in the text is dropped');
  ok(s.a3.eventDate === null && /dateText not found/.test(s.a3.dateRejected), 'invented date text rejected → eventDate null');
  ok(s.a3.importance === 5, 'importance clamped to 1..5');
  ok(!('direction' in s.a1) && !('sentiment' in s.a1), 'no direction field ever stored');

  const up = M.upcoming();
  ok(up.length === 1 && up[0].id === 'a1', 'upcoming: F&O items with a future validated date only');
  ok(M.upcoming({ foOnly: false }).length === 2, 'upcoming all=1 also lists non-F&O dated items');
  ok(M.forStock('hfcl').length === 1, 'per-stock lookup (case-insensitive)');
  const st = M.status();
  ok(st.totalTagged === 3 && st.withFoSymbol === 2 && st.withEventDate === 2 && st.newStockLinks === 2, 'status counts');

  const r2 = await M.runOnce();
  ok(r2.tagged === 0 && calls === 1, 'second run: nothing pending, no AI call');

  // failures
  const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), 'news-ai-'));
  const F = T.create({ dataDir: tmp2, now: () => NOW, getItems: () => items, getUniverse: () => uni,
    aiAvailable: () => ({ enabled: true, keyPresent: true, reason: null }), ask: async () => null });
  const rf = await F.runOnce();
  ok(rf.status === 'FAILED' && rf.tagged === 0 && !fs.existsSync(F._file), 'gateway down (null) → nothing marked done, retried next run');
  const N = T.create({ dataDir: tmp2, getItems: () => items, getUniverse: () => uni, aiAvailable: () => ({ reason: 'CLAUDE_AI_ENABLED is not true' }), ask: async () => { throw new Error('must not call'); } });
  ok((await N.runOnce()).status === 'AI_UNAVAILABLE', 'AI off → no call');
  const E = T.create({ dataDir: tmp2, getItems: () => items, getUniverse: () => ({ symbols: {} }), aiAvailable: () => ({ reason: null }), ask: async () => { throw new Error('must not call'); } });
  ok((await E.runOnce()).status === 'NO_FO_LIST', 'no F&O list → fail closed, no call');

  ok(M.parseArray('noise [1,2] tail').length === 2 && M.parseArray('no json') === null, 'parseArray tolerant + null on junk');
  const src = fs.readFileSync(path.join(__dirname, '..', 'news-ai-tagger.js'), 'utf8');
  ok(!/placeOrder|\/api\/(order|trade|strangle)/.test(src), 'module has no order path');

  console.log(`\n${n} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
