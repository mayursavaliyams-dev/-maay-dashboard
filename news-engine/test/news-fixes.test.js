const test = require('node:test');
const assert = require('node:assert');
const { buildMatcher } = require('../engines/news/match');
const { scoreItem } = require('../engines/news/score');

test('foreign Siemens group companies do not tag SIEMENS / ENRIN', () => {
  const m = buildMatcher();
  assert.deepStrictEqual(m.match({ title: 'Siemens Energy AG raises outlook', description: 'Siemens Energy AG said' }), []);
  assert.deepStrictEqual(m.match({ title: 'Siemens Ltd Q2 profit rises' }), ['SIEMENS']);
  assert.deepStrictEqual(m.match({ title: 'Siemens Energy India bags order' }), ['ENRIN']);
});

test('customer named in "order from X" is not the news subject', () => {
  const m = buildMatcher();
  assert.deepStrictEqual(m.match({ title: 'BHEL bags Rs 2,000 crore order from Power Grid' }), ['BHEL']);
  assert.deepStrictEqual(m.match({ title: 'L&T wins order from Power Grid' }), ['LT']);
  assert.ok(m.match({ title: 'Power Grid Corp wins transmission project' }).includes('POWERGRID'));
});

test('stated price surge in description beats the lane default direction', () => {
  const r = scoreItem({
    title: 'This EPC stock hits 20% upper circuit after bank guarantee release',
    description: 'Jyoti Structures shares surged 20% to 13 under its NCLT-approved resolution plan.',
  });
  assert.strictEqual(r.direction, '+');
  assert.strictEqual(r.toneConflict, true);
  assert.notStrictEqual(r.side, 'PUT');
});

test('plain fraud headline stays negative', () => {
  const r = scoreItem({ title: 'ED raid at XYZ Ltd offices over money laundering' });
  assert.strictEqual(r.direction, '-');
  assert.strictEqual(r.side, 'PUT');
});

test('customer rule also covers "order win from X"', () => {
  const m = buildMatcher();
  assert.deepStrictEqual(m.match({ title: 'BHEL shares rise over 3% on order win from Power Grid' }), ['BHEL']);
});

test('title that is only the company name is skipped, real headline is kept', () => {
  const m = buildMatcher();
  assert.strictEqual(m.isNameOnly({ title: 'Aurobindo Pharma Limited - Google News' }), true);
  assert.strictEqual(m.isNameOnly({ title: 'Aurobindo Pharma Limited wins USFDA approval' }), false);
  assert.strictEqual(m.isNameOnly({ title: 'Aurobindo Pharma Limited', description: 'x'.repeat(200) }), false);
});

test('company official feeds load with a symbol and tag their own symbol', () => {
  const os = require('node:os'), fs = require('node:fs'), path = require('node:path');
  const { loadFeeds } = require('../engines/news/feeds');
  const own = loadFeeds({}).filter((f) => f.folder === '5 Company Official');
  assert.strictEqual(own.length, 13);
  assert.ok(own.every((f) => f.symbol && f.tier === 'B'));
  assert.ok(own.some((f) => f.symbol === 'GVT&D'));
  const { createNewsEngine } = require('../engines/news');
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nr-own-'));
  const n = createNewsEngine({ dataDir, alert: () => {} });
  const a = n.ingest({ title: 'New 800 MW supercritical unit synchronised with the grid', link: 'https://x.test/1' }, { feedSymbol: 'BHEL', ownFeed: true });
  assert.deepStrictEqual(a.item.symbols, ['BHEL']);
  const b = n.ingest({ title: 'Another unrelated plain headline about weather today', link: 'https://x.test/2' }, { feedSymbol: 'BHEL' });
  assert.deepStrictEqual(b.item.symbols, []);
});

test('South Indian Bank does not tag INDIANB; real Indian Bank news still does', () => {
  const m = buildMatcher();
  assert.deepStrictEqual(m.match({ title: 'South Indian Bank Q2 profit rises 12%', description: 'South Indian Bank said' }), []);
  assert.ok(m.match({ title: 'Indian Bank Q2 profit rises 12%' }).includes('INDIANB'));
});

test('job advertisements are skipped (recruitment, vacancy, hiring, walk-in, jobs)', () => {
  const m = buildMatcher();
  for (const t of ['Indian Bank recruitment 2026: 500 vacancies', 'SBI walk-in interview', 'Infosys hiring freshers', 'TCS jobs openings'])
    assert.strictEqual(m.isJobAd({ title: t }), true, t);
  assert.strictEqual(m.isJobAd({ title: 'Indian Bank Q2 profit rises 12%' }), false);
});
