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
{
  /* §E stocks: 2 ticks per side (tick 0.05 → 0.10 per side) on a ₹100 stock, R = 0.5 */
  const mm = Q.minuteMap(mins([[0, 100, 100.1, 99.9, 100], [7, 100.2, 100.6, 100.1, 100.5]]));
  ok(Math.abs(Q.outcome(mm, M0, 1, 0.005, 0.1).rNet - (0.5 - 0.2) / 0.5) < 1e-9, '§E stock slippage 2 ticks per side → (0.5 − 0.2) / 0.5 R');
  const mmEq = Q.minuteMap(mins([[0, 100, 100.1, 99.9, 100], [314, 100.1, 100.2, 100, 100.2]]));
  const oEq = Q.outcome(mmEq, M0, 1, 0.005, 0);
  ok(oEq.why === 'lastbar' && Math.abs(oEq.rNet - 0.4) < 1e-9, '§E equity 15:15 cut (no 15:15 bar) → exit at the last close, why = lastbar');
  const days = new Map([['2019-12-31', 1], ['2020-01-01', 2], ['2021-06-01', 3]]);
  const u = Q.universeDays(days, new Set([2020]));
  ok(u.size === 1 && u.get('2020-01-01') === 2, '§E universeDays keeps only the universe years');
}
{
  const H2 = Q.h2Events('X', new Map([['2024-03-05', [{ t: Date.parse('2024-03-05T09:15:00+05:30') / 1000, o: 100, h: 100, l: 100, c: 100 }, { t: Date.parse('2024-03-05T09:20:00+05:30') / 1000, o: 100, h: 100.7, l: 100, c: 100.6 }]]]), 0.005);
  ok(H2.length === 1 && H2[0].dir === 'UP' && new Date(H2[0].t).toISOString() === '2024-03-05T03:51:00.000Z', 'H2: +0.6 % by the 09:20 close → UP, decision 09:21 IST');
}

{
  const { edgeCount } = require('../../backtest-s3/h2-float-edge.js');
  const day = (c) => [{ t: Date.parse('2024-03-05T09:15:00+05:30') / 1000, o: 100, h: 100, l: 100, c: 100 }, { t: Date.parse('2024-03-05T09:20:00+05:30') / 1000, o: 100, h: 101, l: 100, c }];
  const r = edgeCount(new Map([['a', day(100.5)], ['b', day(100.6)], ['c', day(100.2)]]), 0.005);
  ok(r.missed === 1 && r.counted === 1, 'float edge: exact +0.5 % (100 → 100.5) counted as missed, +0.6 % counted, +0.2 % neither');
}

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
console.log('report sensitivity (events.csv → hit at M 0.25 / 0.5 / 1.0, whole-session PF)');
{
  const { sensRows } = require('../../backtest-s3/squeeze-report.js');
  const H = 'variant,sym,date,year,decision,dir,alerts,flips,tradeable,entry,hit,leadMin,rNet,why,dirRight,hit025,hit100';
  const csv = [H,
    'SQZ-5,NIFTY,2024-01-01,2024,10:00,UP,1,0,true,1,true,5,0.9,target,true,true,false',
    'SQZ-5,FINNIFTY,2024-01-01,2024,10:00,UP,1,0,true,1,false,,-1.1,stop,false,true,false',
    'SQZ-5,NIFTY,2024-01-02,2024,15:00,UP,1,0,false,1,false,,-0.5,squareoff,false,false,false',
    'SQZ-5,NIFTY,2024-01-03,2024,15:00,UP,1,0,false,,,,,no entry bar,,,', ''].join('\n');
  const rows = sensRows(csv);
  const ix = rows.find((r) => r.group === 'index'), l3 = rows.find((r) => r.group === 'live3');
  ok(ix.n === 2 && ix.h25 === 2 && ix.h50 === 1 && ix.h100 === 0, 'hits counted on tradeable events only');
  ok(ix.all === 3 && Math.abs(ix.pfAll - 0.9 / 1.6) < 1e-9, 'whole session: non-tradeable included, no-entry row skipped, PF = 0.9 / 1.6');
  ok(l3.n === 1 && l3.all === 2, 'live3 = NIFTY/BANKNIFTY/SENSEX only');
}
console.log(`squeeze.test: ${n} passed`);
