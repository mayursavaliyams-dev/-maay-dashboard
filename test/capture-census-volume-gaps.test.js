'use strict';
// @test:unit @test:integration @test:regression @test:failure
// Isolated stock-option snapshots only. No broker calls or production report rebuild.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const C = require('../tools/capture-census');
const day = '2026-11-06';
const start = Date.parse(day + 'T00:00:00Z') - 330 * 60000;
const snap = (m, v, p = 2, offset = 0) => ({ t: start + m * 60000 + offset, m, p, v });
let checks = 0;
const eq = (a, b, text) => { checks++; assert.deepStrictEqual(a, b, text); };
const bars = (s, units = 100) => C.stockBars(s, units).map(b => [b.vol, b.valid]);

eq(bars([snap(560, 100), snap(561, 200)]), [[100, true]], 'pre-window minute remains the valid first baseline');
eq(bars([snap(560, 100), snap(565, 200)]), [[null, false]], 'multi-minute gap is unknown volume');
eq(bars([snap(560, 100), snap(561, null), snap(562, 200), snap(563, 300)]), [[null, false], [null, false], [100, true]], 'null breaks baseline and next adjacent pair recovers');
for (const v of [undefined, NaN, Infinity, -Infinity, '100', -1]) {
  eq(bars([snap(560, 100), snap(561, v), snap(562, 200), snap(563, 300)]), [[null, false], [null, false], [100, true]], 'invalid current/prior volume cannot be bridged');
}
eq(bars([snap(560, 200), snap(561, 100), snap(562, 200)]), [[null, false], [100, true]], 'counter reset is unknown, then recovers');
eq(bars([snap(560, 100), snap(561, 100)]), [[0, false]], 'measured zero remains zero, but below endpoint minimum');
eq(bars([snap(560, 100), snap(561, 199)]), [[99, false]], 'ordinary below-lot delta remains measured');
eq(bars([snap(560, 100), snap(561, 200, 0)]), [[100, false]], 'volume cannot make missing price eligible');
eq(bars([snap(560, 100), snap(561, 200), snap(561, 300), snap(562, 400)]), [[100, true], [null, false], [100, true]], 'duplicate minute is not a separate volume observation');
eq(bars([snap(562, 100), snap(561, 200)]), [[null, false], [null, false]], 'reversed time cannot make a volume delta');
const mismatchedMinute = snap(562, 200); mismatchedMinute.m = 561;
eq(bars([snap(560, 100), mismatchedMinute]), [[null, false]], 'timestamp gap cannot be hidden by adjacent stored minute');
const mismatchedTime = snap(561, 200); mismatchedTime.m = 565;
eq(bars([snap(560, 100), mismatchedTime]), [[null, false]], 'minute-label gap cannot be hidden by adjacent timestamp bucket');
for (const t of [null, NaN, Infinity, '2026-11-06']) {
  const bad = snap(561, 200); bad.t = t;
  eq(bars([snap(560, 100), bad, snap(562, 300)]), [[null, false], [null, false]], 'invalid time cannot bridge cumulative volumes');
}
eq(bars([snap(560, 100, 2, 2500), snap(561, 200, 2, 4400)]), [[100, true]], 'normal timer jitter in consecutive minute buckets is supported');
eq(bars([snap(560, 100, 2, 59000), snap(562, 200, 2, 500)]), [[null, false]], '60.5-second label skip is conservatively unknown, not called an outage');
eq(bars([snap(560, 100), { ...snap(561, 200), t: snap(561, 200).t + 86400000 }]), [[null, false]], 'different day cannot reuse prior session volume');
eq(C.bestMove(C.stockBars([snap(560, 100), snap(561, 200), snap(566, 400, 10), snap(567, 500)], 100)), null, 'unsupported gap peak cannot become a5X move');
eq(C.bestMove(C.stockBars([snap(560, 100, 5), snap(561, 200, 5), snap(566, 400, 1), snap(567, 500, 5)], 100)), null, 'unsupported gap low cannot become a5X move');
const genuine = C.bestMove(C.stockBars([snap(560, 100), snap(561, 200), snap(562, 300, 10)], 100));
eq(genuine.multiple, 5, 'genuine measured5X endpoint remains eligible');
// Deterministic normal-path characterization against the previous contiguous-delta rule.
for (let sample = 0; sample < 32; sample++) {
  let volume = sample * 100;
  const observations = Array.from({ length: 26 }, (_, i) => { volume += (sample * 13 + i * 17) % 130; return snap(560 + i, volume, 1 + i / 10, (sample * 37 + i * 191) % 59000); });
  const expected = observations.slice(1).map((s, i) => { const delta = s.v - observations[i].v; return [delta, delta >= 100]; });
  eq(bars(observations), expected, 'contiguous monotonic path retains all prior measured deltas');
}
const burst = [snap(560, 100)];
for (let m = 561; m <= 581; m++) burst.push(snap(m, 100 + (m - 560) * 10));
burst.push(snap(586, 1200, 10));
eq(C.burstSignals('FIXTURE|CE|100|2026-11-23', 'FIXTURE', 'CE', C.stockBars(burst, 1), 1), [], 'multi-minute cumulative jump cannot become an own-minute volume burst');
// Integration: actual loader + census on temporary gzip/writing-flow/alert inputs.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'census-volume-gap-'));
const dirs = Object.fromEntries(['optCandles', 'optArchive', 'blastMin', 'writing', 'cards', 'alerts', 'out'].map(k => [k, path.join(root, k)]));
for (const dir of Object.values(dirs)) fs.mkdirSync(dir, { recursive: true });
try {
  fs.writeFileSync(path.join(dirs.writing, day + '.jsonl'), JSON.stringify({ k: 'candle', sym: 'FIXTURE', lot: 100, rows: [] }) + '\n');
  fs.writeFileSync(path.join(dirs.alerts, 'alerts-' + day + '.jsonl'), JSON.stringify({ day, at: start + 559 * 60000, rule: 'volBurst', contract: { sym: 'FIXTURE', type: 'CE', strike: 100, expiry: '2026-11-23' } }) + '\n');
  function run(observations) {
    const rows = [{ keys: ['FIXTURE|CE|100|2026-11-23'] }, ...observations.map(s => ({ t: s.t, m: s.m, p: [s.p], v: [s.v] }))];
    fs.writeFileSync(path.join(dirs.blastMin, day + '.jsonl.gz'), zlib.gzipSync(rows.map(x => JSON.stringify(x)).join('\n')));
    return C.census(day, dirs, { iter: 5 });
  }
  for (const bad of [
    [snap(560, 100), snap(561, 200), snap(566, 400, 10), snap(567, 500)],
    [snap(560, 100), snap(561, 200), snap(562, null), snap(563, 400, 10), snap(564, 500)],
  ]) {
    const c = run(bad);
    eq(c.coverage.trackedBy.STOCK, 1, 'integration still tracks the observed contract');
    eq(c.coverage.eligibleBy.STOCK, 1, 'integration preserves measured valid endpoints');
    eq(c.summary.baseRate.moves2x, 0, 'unsupported endpoint does not inflate2X count');
    eq(c.summary.baseRate.moves5x, 0, 'unsupported endpoint does not inflate5X count');
    eq(c.moves, [], 'unsupported move is not classified early/late/missed');
  }
  const good = run([snap(560, 100), snap(561, 200), snap(562, 300, 10)]);
  eq(good.summary.baseRate.moves5x, 1, 'genuine5X still counted end to end');
  eq(good.moves[0].capture.status, 'EARLY', 'genuine move retains alert matching');
  eq(good.moves[0].volumeChecked, true, 'measured endpoint keeps volume evidence');
  eq(good.moves[0].start.vol, 100, 'measured start volume preserved');
  eq(good.moves[0].peak.vol, 100, 'measured peak volume preserved');
  const official = C.officialStockBars([{ t: start + 561 * 60000, o: 2, h: 10, l: 2, c: 10, v: 100 }], 100);
  eq(official[0].vol, 100, 'official supplied minute volume untouched');
  eq(official[0].valid, true, 'official eligibility unchanged');
} finally {
  if (!root.startsWith(path.join(os.tmpdir(), 'census-volume-gap-'))) throw Error('Unexpected fixture path');
  fs.rmSync(root, { recursive: true, force: true });
}
console.log(checks + ' assertions passed (isolated stock-option census fixtures)');
