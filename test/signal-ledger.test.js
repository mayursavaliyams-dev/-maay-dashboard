'use strict';
// @test:unit  (S1 new-module contract suite; Testing Rule marker added 2026-11-27)
/* Scanner Scorecard (signal-ledger/): first-seen marks, no-look-ahead verification, missing data, NA, INFO. 0 network. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const L = require('../signal-ledger/ledger');
const S = require('../signal-ledger/sources');

const DAY = '2026-11-25';
const ms = (h, m, s = 0) => Date.parse(`${DAY}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}+05:30`);
const CFG = { ...L.DEFAULT_CFG, horizonsMin: [15, 30, 60] };
function bars(start, step) { const x = []; let p = start; for (let m = 9 * 60 + 15; m <= 15 * 60 + 29; m++) { const o = p; p += step; x.push({ t: ms(Math.floor(m / 60), m % 60), o, h: Math.max(o, p), l: Math.min(o, p), c: p, v: 1 }); } return x; }

function world() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sl-'));
  for (const [s, step] of [['AAA', 0.05], ['BBB', -0.05], ['CCC', 0]]) { fs.mkdirSync(path.join(d, 'oneside-store', 'bars1m', s), { recursive: true }); fs.writeFileSync(path.join(d, 'oneside-store', 'bars1m', s, `${DAY}.json`), JSON.stringify(bars(100, step))); }
  fs.mkdirSync(path.join(d, 'continuous'), { recursive: true });
  const al = [
    { type: 'alert', symbol: 'AAA', dir: 1, state: 'STARTING', closeT: ms(10, 0), seenAt: ms(10, 0, 4) },
    { type: 'alert', symbol: 'AAA', dir: 1, state: 'RUNNING', closeT: ms(10, 30), seenAt: ms(10, 30, 3) },
    { type: 'alert', symbol: 'BBB', dir: 1, state: 'STARTING', closeT: ms(11, 0) },
    { type: 'alert', symbol: 'CCC', dir: -1, state: 'STARTING', closeT: ms(12, 0) },
    { type: 'alert', symbol: 'ZZZ', dir: 1, state: 'STARTING', closeT: ms(12, 0) },
    { type: 'alert', symbol: 'AAA', dir: 1, state: 'STARTING', closeT: ms(15, 20) },
    { type: 'cap-summary' }];
  fs.writeFileSync(path.join(d, 'continuous', `${DAY}-alerts.jsonl`), al.map((x) => JSON.stringify(x)).join('\n') + '\n');
  fs.mkdirSync(path.join(d, 'alerts-engine'), { recursive: true });
  fs.writeFileSync(path.join(d, 'alerts-engine', `alerts-${DAY}.jsonl`), [
    { at: ms(9, 50), rule: 'milestone', title: '2X from day low', contract: { sym: 'AAA', type: 'PE', strike: 90, expiry: '2026-12-29' }, fields: { side: 'PUT' }, delivered: ['inbox'] },
    { at: ms(9, 51), rule: 'oiPriceMismatch', contract: { sym: 'AAA' }, fields: {}, delivered: ['inbox'] },
    { at: ms(9, 52), rule: 'milestone', contract: { sym: 'AAA', type: 'CE', strike: 110, expiry: '2026-12-29' }, fields: { side: 'CALL' }, delivered: [] }].map((x) => JSON.stringify(x)).join('\n') + '\n');
  return d;
}

test('first-seen: per scanner + key, in time order; the repeat carries the first time and its count', () => {
  const o = L.buildDay(world(), DAY, CFG);
  const aaa = o.rows.filter((r) => r.source === 'ONE-SIDE' && r.key === 'AAA');
  assert.deepStrictEqual(aaa.map((r) => [r.isFirst, r.n, r.firstHM]), [[true, 1, '10:00'], [false, 2, '10:00'], [false, 3, '10:00']]);
  const first = o.rows.find((r) => r.symbol === 'AAA');
  assert.strictEqual(first.source, 'ALERT milestone', 'the alerts-engine PUT at 09:50 came before ONE-SIDE');
  assert.strictEqual(aaa[0].firstAnySource, 'ALERT milestone');
  assert.ok(!o.rows.some((r) => r.detail === undefined && r.source === 'ALERT milestone' && r.key.includes('110')), 'undelivered alert is not a signal');
});

test('verification: entry = open of the first bar starting at/after the signal (no look-ahead); band; INFO; NO_DATA; NA', () => {
  const o = L.buildDay(world(), DAY, CFG);
  const a = o.rows.find((r) => r.source === 'ONE-SIDE' && r.key === 'AAA' && r.n === 1);
  assert.strictEqual(a.entryAt, ms(10, 1), 'signal seen 10:00:04 → the 10:01 bar, never the 10:00 bar');
  assert.strictEqual(a.h['15'].outcome, 'CORRECT');
  const b = o.rows.find((r) => r.key === 'BBB');
  assert.strictEqual(b.h['30'].outcome, 'WRONG', 'UP signal on a falling stock');
  const c = o.rows.find((r) => r.key === 'CCC');
  assert.strictEqual(c.h['60'].outcome, 'BREAKEVEN', 'flat stock → inside the band');
  assert.strictEqual(o.rows.find((r) => r.key === 'ZZZ').h.close.outcome, 'NO_DATA', 'no bars → ડેટા મળ્યો નથી, not guessed');
  assert.strictEqual(o.rows.find((r) => r.source === 'ONE-SIDE' && r.n === 3).h['15'].outcome, 'NA', 'signal after 15:15 is not scored');
  assert.strictEqual(o.rows.find((r) => r.source === 'ALERT oiPriceMismatch').h.close.outcome, 'INFO');
  const put = o.rows.find((r) => r.source === 'ALERT milestone');
  assert.strictEqual(put.h.close.outcome, 'WRONG', 'PUT alert verified on the underlying: AAA rose → wrong');
  const late60 = o.rows.find((r) => r.source === 'ONE-SIDE' && r.n === 2);
  assert.ok(late60.h['60'].outcome === 'CORRECT');
});

test('summary: counts and % of scored per horizon; merge across days adds up', () => {
  const o = L.buildDay(world(), DAY, CFG);
  const s = o.summary.find((x) => x.source === 'ONE-SIDE');
  assert.strictEqual(s.n, 6); assert.strictEqual(s.first, 4);
  const c = s.h['15'];
  assert.strictEqual(c.scored, c.CORRECT + c.WRONG + c.BREAKEVEN);
  assert.ok(Math.abs(c.pct.correct + c.pct.wrong + c.pct.breakeven - 100) < 0.2);
  const m = L.mergeSummaries([o, o], CFG).find((x) => x.source === 'ONE-SIDE');
  assert.strictEqual(m.n, 12); assert.strictEqual(m.h['15'].CORRECT, 2 * c.CORRECT);
});

test('mount: /api/scorecard and /api/scorecard/first-seen answer from held files', async () => {
  const d = world(); const routes = {};
  const app = { get: (p, f) => { routes[p] = f; } };
  require('../signal-ledger/mount')(app, { dataDir: d });
  const call = (p, q) => new Promise((ok) => routes[p]({ query: q }, { json: ok, status: () => ({ json: ok }) }));
  const r = await call('/api/scorecard', { day: DAY, days: '5' });
  assert.ok(r.ok && r.days.includes(DAY) && r.summary.length >= 2, JSON.stringify(r).slice(0, 200));
  const f = await call('/api/scorecard/first-seen', { day: DAY });
  assert.ok(f.ok && f.rows.length >= 7 && f.rows.some((x) => x.isFirst) && f.rows.some((x) => !x.isFirst));
  assert.ok(S.heldDays(d).includes(DAY));
});

test('news adapter: Dhan / bot-made / paste rows with sentiment, live first-seen only', () => {
  const fs = require('fs'), os = require('os'), path = require('path');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sl-news-')); fs.mkdirSync(path.join(d, 'dhan-news'));
  const rows = [
    { key: 'a', fno: 'HAL', sentiment: 'positive', via: 'all', firstSeenAt: '2026-11-30T04:00:00Z', headline: 'h1' },
    { key: 'b', fno: 'VEDL', sentiment: 'negative', via: 'bot-made', subCategory: 'crude-headline', firstSeenAt: '2026-11-30T02:00:00Z' },
    { key: 'c', fno: 'TCS', sentiment: 'neutral', via: 'all', firstSeenAt: '2026-11-30T04:00:00Z' },
    { key: 'd', fno: 'INFY', sentiment: 'positive', via: 'backfill', firstSeenAt: '2026-11-30T04:00:00Z' },
    { key: 'e', fno: 'ONGC', sentiment: 'positive', via: 'all', firstSeenAt: '2026-11-29T04:00:00Z' }];
  fs.writeFileSync(path.join(d, 'dhan-news', '2026-11-30.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const S = require('../signal-ledger/sources');
  const out = S.ADAPTERS.news(d, '2026-11-30');
  assert.deepStrictEqual(out.map((x) => [x.source, x.symbol, x.dir]), [['NEWS Dhan', 'HAL', 1], ['NEWS 🧠 headline', 'VEDL', -1]]);
});
