'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const A = require('../../backtest-s3/e10-agg');

const T26 = Date.UTC(2026, 6, 2, 4, 0), T25 = Date.UTC(2025, 11, 2, 4, 0);
test('summarize: precision over resolved only, unresolved shown, PF from measured option rows', () => {
  const s = A.summarize([
    { t: T26, out: 1, minEarlier: 5, opt: { pnlRs: 300 } },
    { t: T26, out: 0, minEarlier: null, opt: { pnlRs: -100 } },
    { t: T26, out: null, minEarlier: 15, opt: { unmeasured: 'NO_FILE' } },
    { t: T25, out: 1, minEarlier: 10, opt: { unmeasured: 'NO_FILE' } },
  ]);
  assert.strictEqual(s.n, 4); assert.strictEqual(s.resolved, 3); assert.strictEqual(s.unresolved, 1);
  assert.strictEqual(s.precision, 2 / 3); assert.strictEqual(s.falsePct, 1 / 3);
  assert.strictEqual(s.minEarlierMedian, 10); assert.strictEqual(s.matched, 3); assert.strictEqual(s.unmatched, 1);
  assert.strictEqual(s.optN, 2); assert.strictEqual(s.optUnmeasured, 2); assert.strictEqual(s.optPf, 3); assert.strictEqual(s.optNetRs, 200);
  assert.strictEqual(s.byYear['2026'].n, 3); assert.strictEqual(s.byYear['2026'].optSign, 1); assert.strictEqual(s.byYear['2025'].optSign, null);
});
test('summarize: empty -> nulls, no throw', () => {
  const s = A.summarize([]);
  assert.strictEqual(s.n, 0); assert.strictEqual(s.precision, null); assert.strictEqual(s.optPf, null); assert.strictEqual(s.minEarlierMedian, null);
});
test('loadWindow: only files of the variant inside the window', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e10agg-'));
  const w = (f, rows) => fs.writeFileSync(path.join(dir, f), JSON.stringify({ rows }));
  w('out-v0-2026-06-30.json', [{ t: 1 }]); w('out-v0-2026-07-01.json', [{ t: 2 }, { t: 3 }]);
  w('out-v1-2026-07-01.json', [{ t: 4 }]); w('v0-2026-07-02.json', [{ t: 5 }]);
  const o = A.loadWindow('V0', 'oos', dir);
  assert.strictEqual(o.days, 1); assert.deepStrictEqual(o.rows.map((r) => r.t), [2, 3]);
  assert.strictEqual(A.loadWindow('V0', 'learn', dir).rows.length, 1);
});
