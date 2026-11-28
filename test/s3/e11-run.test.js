'use strict';
const test = require('node:test'), assert = require('node:assert');
const { dailyFrom1m, firstTouch, precisionRow, randomBaseline, keepVerdict } = require('../../backtest-s3/e11-run.js');

const bar = (t, o, h, l, c) => ({ t, o, h, l, c, v: 1 });

test('dailyFrom1m: high/low/last close; empty -> null', () => {
  assert.deepEqual(dailyFrom1m([bar(1, 10, 12, 9, 11), bar(2, 11, 13, 10, 10.5)]), { h: 13, l: 9, c: 10.5 });
  assert.equal(dailyFrom1m([]), null);
});

test('firstTouch: up target first, stop first, both in one bar = stop, neither = null', () => {
  const up = [bar(1, 100, 100, 100, 100), bar(2, 100, 101, 99.8, 100.6), bar(3, 100, 100, 99, 99)];
  assert.equal(firstTouch(up, 0, 1, 2), 1);          // +1 reached on bar 2 before -1 on bar 3
  assert.equal(firstTouch(up, 0, -1, 2), 0);         // short: +1 hit first = stop
  const both = [bar(1, 100, 100, 100, 100), bar(2, 100, 102, 98, 100)];
  assert.equal(firstTouch(both, 0, 1, 2), 0);
  assert.equal(firstTouch([bar(1, 100, 100, 100, 100), bar(2, 100, 100.5, 99.5, 100)], 0, 1, 2), null);
  assert.equal(firstTouch(up, 0, 1, null), null);
});

test('precisionRow: unresolved excluded, Wilson CI present', () => {
  const r = precisionRow([1, 0, 1, null]);
  assert.equal(r.n, 3); assert.equal(r.k, 2); assert.equal(r.unresolved, 1);
  assert.ok(Math.abs(r.precision - 2 / 3) < 1e-12);
  assert.ok(r.ci.lo < r.precision && r.ci.hi > r.precision);
  assert.equal(precisionRow([]).precision, null);
});

test('randomBaseline: seeded -> identical twice', () => {
  const bars = { A: [bar(1, 100, 100, 100, 100), bar(2, 100, 102, 100, 101)], B: [bar(1, 50, 50, 50, 50), bar(2, 50, 50, 48, 49)] };
  const ev = [{ t: 1, dir: 1 }, { t: 1, dir: -1 }];
  const a = randomBaseline(ev, bars, { A: 2, B: 2 }, 50, 7), b = randomBaseline(ev, bars, { A: 2, B: 2 }, 50, 7);
  assert.deepEqual(a, b);
  assert.ok(a.p95 >= 0 && a.p95 <= 1);
});

test('keepVerdict: n < 100 never kept; CI low must beat base; never "EDGE"', () => {
  const base = { precision: 0.5 };
  assert.equal(keepVerdict(base, { n: 99, precision: 0.9, ci: { lo: 0.8 } }, null), 'NOT KEPT');
  assert.equal(keepVerdict(base, { n: 200, precision: 0.55, ci: { lo: 0.48 } }, null), 'NOT KEPT');
  assert.equal(keepVerdict(base, { n: 200, precision: 0.7, ci: { lo: 0.63 } }, { p95: 0.72 }), 'NOT KEPT');
  assert.equal(keepVerdict(base, { n: 200, precision: 0.7, ci: { lo: 0.63 } }, { p95: 0.6 }), 'PROMISING, INSUFFICIENT SPAN');
});

test('CHECKS: C-a threshold 1.5 inclusive; C-h keeps bar close <= 15:00 IST', () => {
  const { CHECKS } = require('../../backtest-s3/e11-run.js');
  assert.equal(CHECKS['C-a'].pass({ relVolume: 1.5 }), true);
  assert.equal(CHECKS['C-a'].pass({ relVolume: 1.49 }), false);
  assert.equal(CHECKS['C-a'].pass({ relVolume: null }), false);
  const ist = (hh, mm) => Date.UTC(2026, 10, 20, hh, mm) - 330 * 60e3;   // IST wall time -> epoch
  assert.equal(CHECKS['C-h'].pass({ t: ist(14, 59) }), true);    // closes 15:00
  assert.equal(CHECKS['C-h'].pass({ t: ist(15, 0) }), false);    // closes 15:01
});

test('CHECKS: C-d needs same dir and vwapSide >= 0.9', () => {
  const { CHECKS } = require('../../backtest-s3/e11-run.js');
  assert.equal(CHECKS['C-d'].pass({ dir: 1, fdir: 1, vwapSide: 0.9 }), true);
  assert.equal(CHECKS['C-d'].pass({ dir: 1, fdir: -1, vwapSide: 1 }), false);
  assert.equal(CHECKS['C-d'].pass({ dir: -1, fdir: -1, vwapSide: 0.89 }), false);
  assert.equal(CHECKS['C-d'].pass({ dir: 1, fdir: 1, vwapSide: null }), false);
});

test('CHECKS: C-b NIFTY first-30-min dir, known only from 09:45 IST; niftyFirst30Dir', () => {
  const { CHECKS, niftyFirst30Dir } = require('../../backtest-s3/e11-run.js');
  const ist = (hh, mm) => Date.UTC(2026, 10, 20, hh, mm) - 330 * 60e3;
  assert.equal(CHECKS['C-b'].pass({ t: ist(9, 44), dir: 1, niftyDir: 1 }), true);    // closes 09:45
  assert.equal(CHECKS['C-b'].pass({ t: ist(9, 43), dir: 1, niftyDir: 1 }), false);   // not known yet
  assert.equal(CHECKS['C-b'].pass({ t: ist(10, 0), dir: -1, niftyDir: 1 }), false);
  assert.equal(CHECKS['C-b'].pass({ t: ist(10, 0), dir: 1, niftyDir: 0 }), false);
  assert.equal(CHECKS['C-b'].pass({ t: ist(10, 0), dir: 1, niftyDir: null }), false);
  const bars = [{ t: ist(9, 44), o: 1, c: 99 }, { t: ist(9, 15), o: 100, c: 101 }];
  assert.equal(niftyFirst30Dir(bars), -1);
  assert.equal(niftyFirst30Dir([{ t: ist(9, 15), o: 100, c: 101 }]), null);
});

test('CHECKS: C-c sector same-side count >= 5 at the event minute (self included, no look-ahead)', () => {
  const { CHECKS, sectorSameCount } = require('../../backtest-s3/e11-run.js');
  assert.equal(CHECKS['C-c'].pass({ sectorSame: 5 }), true);
  assert.equal(CHECKS['C-c'].pass({ sectorSame: 4 }), false);
  assert.equal(CHECKS['C-c'].pass({ sectorSame: null }), false);
  const mk = (o, c) => [{ t: 1, o, c: o }, { t: 2, o: c, c }, { t: 3, o: c, c: o - 50 }];
  const barsBySym = { A: mk(100, 110), B: mk(100, 101), C: mk(100, 90), D: mk(100, 120) };
  const idx = {}; for (const [s, b] of Object.entries(barsBySym)) { idx[s] = new Map(); b.forEach((x, i) => idx[s].set(x.t, i)); }
  const sec = (s) => (s === 'D' ? 'OTHER' : 'X');
  assert.equal(sectorSameCount({ symbol: 'A', t: 2, dir: 1 }, { barsBySym, idx }, sec), 2);   // A, B up; C down; D other sector; t=3 ignored
  assert.equal(sectorSameCount({ symbol: 'A', t: 2, dir: -1 }, { barsBySym, idx }, sec), 1);
  assert.equal(sectorSameCount({ symbol: 'Z', t: 2, dir: 1 }, { barsBySym, idx }, () => null), null);
});

test('B3: 5-min buckets aligned to 09:15 IST; EMA 9/21 cross only on a sign flip after warm-up', () => {
  const { fiveMinCloses, emaCross5m } = require('../../backtest-s3/e11-run.js');
  const ist = (hh, mm) => Date.UTC(2026, 10, 20, hh, mm) - 330 * 60e3;
  const b = (hh, mm, c) => ({ t: ist(hh, mm), o: c, h: c, l: c, c });
  const f = fiveMinCloses([b(9, 14, 1), b(9, 15, 10), b(9, 19, 11), b(9, 20, 12)]);
  assert.deepEqual(f.map((x) => [x.k, x.c]), [[0, 11], [1, 12]]);   // 09:14 dropped; 09:19 closes bucket 0
  const prior = [Array.from({ length: 60 }, (_, i) => b(9 + Math.floor((15 + i) / 60), (15 + i) % 60, 100 - i * 0.1))];  // falling -> fast < slow
  const day = Array.from({ length: 60 }, (_, i) => b(9 + Math.floor((15 + i) / 60), (15 + i) % 60, 100 + i));           // rising -> one UP cross
  const ev = emaCross5m(prior, day);
  assert.equal(ev.length, 1);
  assert.equal(ev[0].dir, 1);
  assert.deepEqual(emaCross5m(prior, day), ev);   // deterministic
  assert.equal(emaCross5m([], [b(9, 15, 5)]).length, 0);   // no prior, no flip -> no event
});
