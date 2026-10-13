'use strict';
/**
 * test/s3/squeeze.test.js — STRATEGY-S3-SQUEEZE v1: §C outcome rules on hand-made minutes (offline), and PARITY:
 * backtest-s3/squeeze.js squeezeAlerts (bounded window) gives exactly the alerts of bt-squeeze-60d.js replay() (S1's
 * reference replay of the live evSqueeze) on the last 40 NIFTY sessions on disk (read-only, 0 network).
 */
const assert = require('assert');
const path = require('path');
const Q = require('../../backtest-s3/squeeze.js');
let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };

const T0 = Date.parse('2024-03-05T10:00:00+05:30') / 1000;
const mins = (rows) => rows.map(([i, o, h, l, c]) => ({ t: T0 + i * 60, o, h, l, c }));
const M0 = 600;

console.log('§C outcomes');
{
  const mm = Q.minuteMap(mins([[0, 100, 100.1, 99.9, 100], [1, 100, 100.2, 99.9, 100.1], [7, 100.2, 100.6, 100.1, 100.5]]));
  const o = Q.outcome(mm, M0, 1, 0.005, 0);
  ok(o.hit && o.leadMin === 7 && o.why === 'target', 'UP hit +0.5 % at minute 7 → lead 7 min');
  ok(Math.abs(o.rNet - 1) < 1e-9, 'target = +1 R (no slippage)');
  const o2 = Q.outcome(mm, M0, 1, 0.005, 1);
  ok(Math.abs(o2.rNet - (0.5 - 2) / 0.5) < 1e-9, '1 point per side slippage → (0.5 − 2) / 0.5 R');
}
{
  const mm = Q.minuteMap(mins([[0, 100, 100.1, 99.9, 100], [3, 100, 100.6, 99.4, 100]]));
  const o = Q.outcome(mm, M0, 1, 0.005, 0);
  ok(!o.hit && o.why === 'stop(both)' && Math.abs(o.rNet + 1) < 1e-9, 'target and stop in one minute → MISS, −1 R');
}
{
  const mm = Q.minuteMap(mins([[0, 100, 100.1, 99.9, 100], [314, 100.2, 100.3, 100.1, 100.3], [315, 100.3, 100.4, 100.2, 100.3]]));
  const o = Q.outcome(mm, M0, -1, 0.005, 0);
  ok(o.why === 'squareoff' && o.dirRight === false, 'no hit → square-off at the 15:15 open; direction measured at 15:14');
}
ok(Q.outcome(Q.minuteMap([]), M0, 1, 0.005) === null, 'no entry bar → null (not counted)');

console.log('parity with S1 replay (live evSqueeze)');
{
  const D = require('../../backtest-s3/data.js');
  const SQ = require(path.join(__dirname, '..', '..', 'bt-squeeze-60d.js'));
  const { days } = D.minutes('NIFTY');
  const dates = [...days.keys()].sort();
  if (dates.length < 80) { console.log('  (skipped: NIFTY 1-min not on disk)'); }
  else {
    const use = dates.slice(-60); const target = new Set(use.slice(-40));
    const rows = []; for (const d of use) for (const x of days.get(d)) rows.push({ ts: x.t * 1000, open: x.o, high: x.h, low: x.l, close: x.c });
    const R = SQ.frozenRule().R;
    for (const tf of [5, 3]) {
      const mine = Q.squeezeAlerts('NIFTY', rows, tf, R).alerts.filter((a) => target.has(a.day)).map((a) => `${a.barT}|${a.dir}`);
      const ref = SQ.replay('NIFTY', SQ.routeCandles(rows, tf), target, R).map((a) => `${a.barT}|${a.dir}`);
      ok(mine.length > 0 && JSON.stringify(mine) === JSON.stringify(ref), `tf ${tf}: ${mine.length} alerts identical to S1 replay (${ref.length})`);
    }
  }
}
console.log(`squeeze.test: ${n} passed`);
