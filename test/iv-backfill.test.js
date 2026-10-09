'use strict';
/**
 * PHASE 3 — IV backfill from Dhan rollingoption (2026-10-09). docs/213-IV-BACKFILL-AND-RISK.md.
 *
 * @test:unit @test:regression @test:failure
 *
 * Offline only: no network call. Every write goes to a temp file (IV_HISTORY_FILE).
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'iv-backfill-'));
process.env.IV_HISTORY_FILE = path.join(TMP, 'iv_history.jsonl');
let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };
const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, `${m} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`); console.log(`  ✓ ${m}`); };
const bf = require('../tools/iv-backfill-dhan.js');
const ivs = require('../iv-snapshot.js');

console.log('\nrequest windows (measured limits)');
{
  const days = bf.lastTradingDays(62, '2026-10-09', { includeFrom: true });
  eq([days.length, days[0], days[61]], [62, '2026-07-14', '2026-10-09'], '62 trading days ending today after the close');
  const w = bf.windows(days);
  const cal = (x) => (Date.parse(x.to) - Date.parse(x.from)) / 86400e3;
  ok(w.every((x) => cal(x) <= 45), 'every window ≤ 45 calendar days (88 and 92 were refused)');
  ok(w.length === 2 && w[0].to < w[1].from, 'two windows, no overlap');
  eq(bf.requestBody('NIFTY', 'index', 13, 'CALL', w[1]).toDate, '2026-10-09', 'toDate is inclusive (measured) — no +1 day');
  eq(bf.requestBody('SENSEX', 'index', 51, 'PUT', w[0]).exchangeSegment, 'BSE_FNO', 'SENSEX → BSE_FNO');
  eq(bf.requestBody('RELIANCE', 'stock', 2885, 'PUT', w[0]).instrument, 'OPTSTK', 'stock → OPTSTK keyed by the equity id');
  eq(bf.requestBody('BANKNIFTY', 'index', 25, 'PUT', w[0]).expiryFlag, 'MONTH', 'BANKNIFTY is monthly');
  ok(bf.marketWindow(Date.parse('2026-10-09T11:00:00+05:30')) && !bf.marketWindow(Date.parse('2026-10-09T15:40:00+05:30')) && !bf.marketWindow(Date.parse('2026-10-10T11:00:00+05:30')), 'refuses 08:55-15:35 on weekdays only');
}

console.log('\nrows: expiry day, source, nulls');
{
  const calRow = { expiries: ['2026-10-06', '2026-10-13'], from: 'bt-data/bhav-multi' };
  const ce = new Map([['2026-10-06', { close: 37.75, iv: 44.73, spot: 22717.7, strike: 22700 }], ['2026-10-07', { close: 138.35, iv: 9.51, spot: 22615.45, strike: 22600 }]]);
  const pe = new Map([['2026-10-06', { close: 11.7, iv: 30.91, spot: 22717.7, strike: 22700 }]]);
  const rows = bf.toRows('NIFTY', 'index', ['2026-10-06', '2026-10-07', '2026-10-08'], ce, pe, 'WEEK', 1, calRow);
  eq([rows[0].expiry, rows[0].expiryDay, rows[1].expiry, rows[1].expiryDay], ['2026-10-06', true, '2026-10-13', false], 'expiry = nearest listed ≥ day; expiry day flagged');
  eq(rows[0].source, 'backfill-rollingoption', 'source tag');
  eq([rows[1].atmPeIv, rows[1].atmStraddle], [null, null], 'missing side → null, straddle null (never 0)');
  ok(rows[2].atmCeIv === null && /no 15:00 bar/.test(rows[2].reason), 'no bar → all-null row with a reason');
  eq(bf.nearExpiry({ expiries: ['2026-10-08'], from: 'warehouse chain capture' }, '2026-10-05'), null, 'captures-only calendar with no earlier expiry → unknown (null), not a guess');
}

console.log('\nstore: never overwrite a live row; complete a partial backfill row');
{
  const live = { date: '2026-10-09', underlying: 'NIFTY', kind: 'index', atmStrike: 22550, atmCeIv: 10.55, atmPeIv: 10.8, atmStraddle: 207.1, spot: 22533.65, source: 'data/warehouse/L0_raw/chain/NIFTY/2026-10-09.jsonl' };
  const partial = { date: '2026-10-08', underlying: 'ABB', kind: 'stock', atmStrike: 5000, atmCeIv: null, atmPeIv: 30, atmStraddle: null, spot: 5010, source: 'backfill-rollingoption' };
  ivs.store([live, partial]);
  const st = bf.storeBackfill([
    { ...live, atmCeIv: 10.86, atmPeIv: 10.72, atmStraddle: 203.7, source: 'backfill-rollingoption' },
    { ...partial, atmCeIv: 31, atmStraddle: 180 },
    { date: '2026-10-07', underlying: 'ABB', kind: 'stock', atmStrike: 5000, atmCeIv: 29, atmPeIv: 29, atmStraddle: 170, spot: 4990, source: 'backfill-rollingoption' },
  ]);
  const h = ivs.loadHistory();
  eq(h.get('2026-10-09|NIFTY').atmCeIv, 10.55, 'live snapshot row kept as is');
  eq([h.get('2026-10-08|ABB').atmCeIv, h.get('2026-10-08|ABB').atmStraddle], [31, 180], 'partial backfill row completed on a re-run');
  eq([st.replacedPartial, st.added, st.kept], [1, 1, 1], 'counts: 1 replaced-partial, 1 added, 1 kept');
  eq(fs.readFileSync(process.env.IV_HISTORY_FILE, 'utf8').trim().split('\n').length, 3, 'still one row per date+underlying');
  const st2 = bf.storeBackfill([{ ...partial, atmCeIv: null }]);
  eq(st2.kept, 1, 'a row with FEWER fields never replaces a fuller one');
}

delete process.env.IV_HISTORY_FILE;
try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) {}
console.log(`\n${n} assertions passed`);
