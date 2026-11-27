'use strict';
// @test:unit  (S1 new-module contract suite; Testing Rule marker added 2026-11-27)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { buildCombos, niftyFirstDir, save } = require('../tools/combos-build');
const { Store } = require('../oneside/store');

const MIN = 60e3;
const open = (day) => Date.parse(day + 'T09:15:00+05:30');
function dayBars(day, n, { v = 10, up = 1 } = {}) {
  const t0 = open(day);
  return Array.from({ length: n }, (_, i) => {
    const p = 100 + up * i;
    return { t: t0 + i * MIN, o: p, h: p + 0.5, l: p - 0.5, c: p + up * 0.4, v };
  });
}
const DAY = '2026-11-26';
const PRIOR = Array.from({ length: 16 }, (_, i) => new Date(Date.UTC(2026, 9, 20 + i)).toISOString().slice(0, 10));

function mkStore() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'combos-'));
  const s = new Store(root);
  for (const d of PRIOR) { s.writeDay('AAA', d, dayBars(d, 375)); s.writeDay('BBB', d, dayBars(d, 375)); s.writeDay('NIFTY', d, dayBars(d, 375)); }
  s.writeDay('AAA', DAY, dayBars(DAY, 120, { v: 50 })); // RVOL5 5x, rising -> C1 up break
  s.writeDay('BBB', DAY, dayBars(DAY, 120, { v: 5 }));  // RVOL5 0.5 -> not in play
  s.writeDay('NIFTY', DAY, dayBars(DAY, 120));
  return { root, s };
}

test('niftyFirstDir: sign of first 5-min candle, null if short', () => {
  assert.strictEqual(niftyFirstDir(dayBars(DAY, 5)), 1);
  assert.strictEqual(niftyFirstDir(dayBars(DAY, 5, { up: -1 })), -1);
  assert.strictEqual(niftyFirstDir(dayBars(DAY, 3)), null);
});

test('buildCombos: inPlay top by RVOL5, C1 fires, C3 explicit NOT_COMPUTED, NIFTY excluded', () => {
  const { s } = mkStore();
  const rows = buildCombos(s, DAY);
  assert.strictEqual(rows[0].type, 'inPlayTop');
  assert.strictEqual(rows[0].universe, 2);
  assert.deepStrictEqual(rows[0].top.map((x) => x.symbol), ['AAA']);
  assert.ok(Math.abs(rows[0].top[0].rvol5 - 5) < 1e-9);
  const c1 = rows.filter((r) => r.type === 'C1');
  assert.strictEqual(c1.length, 1);
  assert.strictEqual(c1[0].result.dir, 1);
  assert.strictEqual(c1[0].result.signalT, open(DAY) + 5 * MIN);
  assert.strictEqual(rows[rows.length - 1].status, 'NOT_COMPUTED');
});

test('save: jsonl with infoOnly, identical on rerun', () => {
  const { root, s } = mkStore();
  const f = save(root, DAY, buildCombos(s, DAY));
  const a = fs.readFileSync(f, 'utf8');
  save(root, DAY, buildCombos(s, DAY));
  assert.strictEqual(fs.readFileSync(f, 'utf8'), a);
  assert.ok(a.trim().split('\n').every((l) => JSON.parse(l).infoOnly === true));
});
