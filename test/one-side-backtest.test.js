'use strict';
// @test:unit @test:regression
/* tools/one-side-backtest.js — pure helpers only (no network, no project data). */
const test = require('node:test');
const assert = require('node:assert');
const B = require('../tools/one-side-backtest');

const MIN = 60000, open = Date.parse('2026-11-11T09:15:00+05:30'), close = Date.parse('2026-11-11T15:15:00+05:30');
const bar = (i, o, h, l, c) => ({ t: open + i * MIN, o, h, l, c, v: 1 });

test('dayStats: net and excursions from the first open; null without the opening minute', () => {
  const rows = [bar(0, 100, 101, 99, 100.5), bar(1, 100.5, 106, 100, 105), bar(2, 105, 105, 103, 104)];
  const s = B.dayStats(rows, open, close);
  assert.deepStrictEqual([s.open, s.last, s.bars], [100, 104, 3]);
  assert.ok(Math.abs(s.netPct - 4) < 1e-9 && Math.abs(s.upPct - 6) < 1e-9 && Math.abs(s.downPct + 1) < 1e-9);
  assert.strictEqual(B.dayStats(rows.slice(1), open, close), null);
  assert.strictEqual(B.dayStats([], open, close), null);
});

test('extraOutcome: enters at the next minute open, signs by direction, null on a gap', () => {
  const rows = []; for (let i = 0; i < 360; i++) rows.push(bar(i, 100 + i * 0.01, 100 + i * 0.01 + 0.05, 100 + i * 0.01 - 0.05, 100 + (i + 1) * 0.01));
  const index = new Map(rows.map((r) => [r.t, r]));
  const sig = { direction: 'UP', decisionMs: open + 9 * MIN + 5000 };
  const up = B.extraOutcome(sig, index, close);
  assert.ok(up.m30 > 0 && up.m60 > up.m30 && up.eod > up.m60 && up.mfe >= up.eod && up.mae < 0);
  const down = B.extraOutcome({ ...sig, direction: 'DOWN' }, index, close);
  assert.ok(Math.abs(down.eod + up.eod) < 1e-9);
  index.delete(open + 20 * MIN);
  const gap = B.extraOutcome(sig, index, close);
  assert.deepStrictEqual([gap.m30, gap.eod, gap.mfe], [null, null, null]);
  assert.deepStrictEqual(B.extraOutcome({ direction: null, decisionMs: sig.decisionMs }, index, close), { m30: null, m60: null, eod: null, mfe: null, mae: null });
});

test('bigDayRow: 4-20 % band on net or peak; first detection in the day direction; opposite ones counted', () => {
  const ev = (kind, direction, at, entry, eod) => ({ kind, direction, decisionIst: '2026-11-11T' + at + ':05', entry, eod, mfe: 1, mae: -1 });
  const st = { open: 100, last: 106, netPct: 6, upPct: 7, downPct: -0.5 };
  const r = B.bigDayRow('AAA', '2026-11-11', st, [ev('ONE_SIDE_TRANSITION', 'UP', '10:30', 103, 2.9), ev('ONE_SIDE_TRANSITION', 'UP', '09:45', 101, 4.95),
    ev('ONE_SIDE_TRANSITION', 'DOWN', '09:40', 99.8, -6), ev('SUPERTREND_EMA', 'UP', '09:39', 100.5, 5.4), ev('ONE_SIDE_TRANSITION', 'UP', '09:36', null, null)]);
  assert.deepStrictEqual([r.dir, r.netBig, r.peakBig, r.oneSide.at, r.oneSide.fromOpenPct, r.oneSide.leftToLastPct, r.stEma.at, r.oneSideAgainst], ['UP', true, true, '09:45', 1, 4.95, '09:39', 1]);
  assert.strictEqual(B.bigDayRow('B', 'd', { open: 100, last: 102, netPct: 2, upPct: 3, downPct: -1 }, []), null, 'a 2 % day is not in the band');
  assert.strictEqual(B.bigDayRow('B', 'd', { open: 100, last: 125, netPct: 25, upPct: 26, downPct: 0 }, []), null, 'above 20 % is outside the band');
  const faded = B.bigDayRow('C', 'd', { open: 100, last: 98.5, netPct: -1.5, upPct: 0.2, downPct: -5 }, []);
  assert.deepStrictEqual([faded.dir, faded.netBig, faded.peakBig, faded.oneSide], ['DOWN', false, true, null]);
  const s = B.captureSummary([r, faded], 'oneSide');
  assert.deepStrictEqual([s.net.days, s.net.caught, s.net.caughtPct, s.net.caughtBefore2Pct, s.net.leftAtLeast2Pct, s.peak.days, s.peak.caught], [1, 1, 100, 1, 1, 2, 1]);
});

test('stat keeps missing values out and reports n', () => {
  assert.deepStrictEqual(B.stat([1, null, -1, 3]), { n: 3, mean: 1, median: 1, positivePct: 66.7 });
  assert.deepStrictEqual(B.stat([null]), { n: 0, mean: null, median: null, positivePct: null });
});

test('study helpers: breadth counts other stocks first signalled earlier; bins use the learn edges', () => {
  const S = require('../tools/one-side-study');
  const rows = [
    { sym: 'A', day: 'd', direction: 'UP', decisionIst: 'd T09:40', big: true, eod: 2, x: 1 },
    { sym: 'A', day: 'd', direction: 'UP', decisionIst: 'd T10:40', big: true, eod: 1, x: 2 },
    { sym: 'B', day: 'd', direction: 'UP', decisionIst: 'd T10:00', big: false, eod: -1, x: 3 },
    { sym: 'C', day: 'd', direction: 'DOWN', decisionIst: 'd T09:50', big: false, eod: null, x: null },
    { sym: 'C', day: 'd', direction: 'UP', decisionIst: 'd T11:00', big: false, eod: 0.5, x: 4 }];
  S.addBreadth(rows);
  assert.deepStrictEqual(rows.map((r) => r.breadth), [0, 1, 1, 0, 2]);
  const d = S.describe(rows);
  assert.deepStrictEqual([d.n, d.big, d.bigPct, d.eodMean, d.eodMedian, d.eodUpPct], [5, 2, 40, 0.63, 0.75, 75]);
  const t = S.binTable(rows, 'x', [1, 2, 3]);
  assert.deepStrictEqual([t.bins.map((b) => b.n), t.missing], [[1, 1, 1, 1], 1]);
  assert.strictEqual(S.edgesOf(rows, 'x'), null, 'too few rows for quartiles');
});

test('one-side-miss classify: caught, already 4 %, no-chase-only and quality cases', () => {
  const M = require('../tools/one-side-miss');
  const T = Date.parse('2026-11-11T09:36:05+05:30');
  const d = (i, px, reasons, extra) => ({ t: T + i * 180000, status: 'WAIT', direction: null, direction0: 'UP', reasons, evaluated: true, px, ...extra });
  const day = { sym: 'X', day: '2026-11-11', dir: 'UP', netPct: 6, peakPct: 7, open: 100, last: 106 };
  assert.strictEqual(M.classify(day, [d(0, 101, ['Movement efficiency is below 0.65']), d(1, 102, ['ok'], { status: 'DETECTED', direction: 'UP' })]).why, 'CAUGHT');
  assert.strictEqual(M.classify(day, [d(0, 105, [M.CHASE_OPEN])]).why, 'ALREADY_4PCT_AT_FIRST_DECISION');
  const r = M.classify(day, [d(0, 102, [M.CHASE_ATR]), d(1, 105, [M.CHASE_OPEN])]);
  assert.strictEqual(r.why, 'BLOCKED_BY_2ATR_NO_CHASE_BEFORE_4PCT');
  assert.deepStrictEqual([r.firstOnlyChase.at, r.firstOnlyChase.fromOpen, r.firstOnlyOpenChase.leftToLast], ['09:36', 2, 0.95]);
  assert.strictEqual(M.classify(day, [d(0, 102, ['Movement efficiency is below 0.65'])]).why, 'QUALITY_CHECKS_ONLY');
  assert.strictEqual(M.classify(day, [{ ...d(0, null, []), evaluated: false }]).why, 'NO_EVALUATION');
});
