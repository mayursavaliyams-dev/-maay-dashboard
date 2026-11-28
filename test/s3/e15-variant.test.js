'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { variantSide, selectVariant, VARIANTS } = require('../../backtest-s3/e15-variant');

const chk = (o = {}) => ({ A1: true, A2: true, A3: true, A4: true, A5: true, A6: true, A7: true, ...o });
const mk = ({ open, low, high, ltp, up = {}, down = {} }) => ({
  open, low, high, ltp, rvol: 2,
  up: { side: 'UP', checks: chk(up.checks), tabCount: up.tabCount ?? 2 },
  down: { side: 'DOWN', checks: chk({ A1: false, A2: false, A4: false, ...(down.checks || {}) }), tabCount: down.tabCount ?? 0 },
});
const lv = { prevClose: 100 };

test('variants are the frozen three', () => {
  assert.deepStrictEqual(Object.keys(VARIANTS), ['V1', 'V2', 'V3']);
});
test('V1: open 0.08% above low passes A1 (tolerance), 0.2% fails', () => {
  const ok = mk({ open: 100.5, low: 100.42, high: 102, ltp: 101.5, up: { checks: { A1: false } } });
  assert.ok(variantSide(ok, lv, 'V1'));
  const bad = mk({ open: 100.5, low: 100.29, high: 102, ltp: 101.5, up: { checks: { A1: false } } });
  assert.strictEqual(variantSide(bad, lv, 'V1'), null);
});
test('V2: +3.5% passes with cap 4.0, fails at 4.5; V1 keeps cap 2.5', () => {
  const e = mk({ open: 100.5, low: 100.5, high: 104, ltp: 103.5, up: { checks: { A4: false } } });
  assert.ok(variantSide(e, lv, 'V2'));
  assert.strictEqual(variantSide(e, lv, 'V1'), null);
  const f = mk({ open: 100.5, low: 100.5, high: 105, ltp: 104.5, up: { checks: { A4: false } } });
  assert.strictEqual(variantSide(f, lv, 'V2'), null);
});
test('V3 = both; other failed check (A5) still rejects; tabs < 2 rejects', () => {
  const e = mk({ open: 100.5, low: 100.45, high: 104, ltp: 103.5, up: { checks: { A1: false, A4: false } } });
  assert.ok(variantSide(e, lv, 'V3'));
  assert.strictEqual(variantSide(mk({ open: 100.5, low: 100.5, high: 102, ltp: 101.5, up: { checks: { A5: false } } }), lv, 'V3'), null);
  assert.strictEqual(variantSide(mk({ open: 100.5, low: 100.5, high: 102, ltp: 101.5, up: { tabCount: 1 } }), lv, 'V3'), null);
});
test('selectVariant ranks by tabs then rvol, skips excluded', () => {
  const a = { symbol: 'AAA', ev: mk({ open: 101, low: 101, high: 102, ltp: 101.5 }) };
  const b = { symbol: 'BBB', ev: mk({ open: 101, low: 101, high: 102, ltp: 101.5, up: { tabCount: 3 } }) };
  const x = { symbol: 'XXX', excluded: 'F&O ban', ev: a.ev };
  const r = selectVariant([a, b, x], { AAA: lv, BBB: lv, XXX: lv }, 'V1');
  assert.deepStrictEqual(r.map((q) => q.st.symbol), ['BBB', 'AAA']);
});
