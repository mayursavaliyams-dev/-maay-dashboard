'use strict';
const assert = require('assert');
const { EmaFastTracker } = require('../ema-fast/tracker');
const { Ema } = require('../vendor/oneside-kit/lib/ema');
let pass = 0; const t = (n, f) => { f(); pass++; console.log('ok', n); };

t('incremental EMA == batch EMA', () => {
  const cl = [100, 101, 99, 102, 105, 103, 104, 108, 107, 110, 109, 111];
  const tr = new EmaFastTracker(); tr._get('A', '3m');
  cl.forEach((c, i) => tr.onBarClose('A', '3m', c, i));
  const e9 = new Ema(9), e21 = new Ema(21); cl.forEach(c => { e9.update(c); e21.update(c); });
  const s = tr.state.get('A|3m');
  assert.ok(Math.abs(s.fast.value - e9.value) < 1e-12 && Math.abs(s.slow.value - e21.value) < 1e-12);
});
t('trigger price is exact: close at trigger -> EMAs equal', () => {
  const tr = new EmaFastTracker(); const trig = tr.seed('B', '3m', 98, 100);
  assert.strictEqual(trig.side, 'UP');
  const f = new Ema(9, 98), s = new Ema(21, 100); f.update(trig.price); s.update(trig.price);
  assert.ok(Math.abs(f.value - s.value) < 1e-9);
});
t('stages PROVISIONAL -> CONFIRMED -> VERIFIED', () => {
  const tr = new EmaFastTracker(); const trig = tr.seed('C', '3m', 98, 100);
  assert.strictEqual(tr.onTick('C', '3m', trig.price - 1, 1), null);
  const sig = tr.onTick('C', '3m', trig.price + 0.5, 2); assert.strictEqual(sig.stage, 'PROVISIONAL');
  const c = tr.onBarClose('C', '3m', trig.price + 1, 3); assert.strictEqual(c.stage, 'CONFIRMED');
  tr.verify(c, trig.price + 1.01, 4); assert.strictEqual(c.stage, 'VERIFIED');
});
t('REST disagreement -> REJECTED with reason', () => {
  const tr = new EmaFastTracker(); const trig = tr.seed('D', '3m', 98, 100);
  const c = tr.onBarClose('D', '3m', trig.price + 1, 1);
  tr.verify(c, trig.price + 10, 2);
  assert.strictEqual(c.stage, 'REJECTED'); assert.strictEqual(c.history.at(-1).reason, 'REST_DISAGREES');
});
t('provisional that closes back below trigger -> REJECTED', () => {
  const tr = new EmaFastTracker(); const trig = tr.seed('E', '3m', 98, 100);
  const p = tr.onTick('E', '3m', trig.price + 1, 1);
  assert.strictEqual(tr.onBarClose('E', '3m', trig.price - 1, 2), null);
  assert.strictEqual(p.stage, 'REJECTED');
});
t('REST missing -> REJECTED', () => {
  const tr = new EmaFastTracker(); const trig = tr.seed('F', '3m', 102, 100);
  const c = tr.onBarClose('F', '3m', trig.price - 1, 1); assert.strictEqual(c.side, 'DOWN');
  tr.verify(c, null, 2); assert.strictEqual(c.history.at(-1).reason, 'REST_MISSING');
});
console.log(`${pass} pass 0 fail`);

// ---- state file (STEP 3b item 1) ----
{
  const fs = require('fs'), os = require('os'), path = require('path');
  const S = require('../ema-fast/state');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'emastate-'));
  const cl = Array.from({ length: 30 }, (_, i) => 100 + Math.sin(i / 3) * 5 + i * 0.2);
  t('state: short history -> null row', () => assert.strictEqual(S.rowFromCloses('A', '3m', cl.slice(0, 10)), null));
  t('state: save/load/seed round trip equals live tracker', () => {
    const row = S.rowFromCloses('A', '3m', cl);
    S.save('2026-11-23', [row, null], dir);
    assert.strictEqual(S.loadLatest('2026-11-23', dir), null);      // strictly before
    const doc = S.loadLatest('2026-11-24', dir);
    assert.strictEqual(doc.rows.length, 1);
    const tr = new EmaFastTracker(); const r = S.seedTracker(tr, doc);
    assert.deepStrictEqual(r, { seeded: 1, stateDate: '2026-11-23' });
    const ref = new EmaFastTracker(); ref._get('A', '3m'); cl.forEach((c, i) => ref.onBarClose('A', '3m', c, i));
    assert.ok(Math.abs(tr.trigger('A', '3m').price - ref.trigger('A', '3m').price) < 1e-9);
  });
  t('state: corrupt newest file falls back to previous; bad date rejected', () => {
    fs.writeFileSync(path.join(dir, '2026-11-25.json'), '{oops');
    assert.strictEqual(S.loadLatest('2026-11-26', dir).date, '2026-11-23');
    assert.throws(() => S.save('../x', [], dir));
  });
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(`ema-fast: ${pass} pass`);
