'use strict';
/** test/s3/e5opt.test.js — T222 E5 OPTIONS fetch planning (pure, offline, 0 Dhan calls). */
const assert = require('assert');
let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };

const P = require('../../backtest-s3/e5opt-plan.js');

/* codesOf on a synthetic kind map: the month kind decides the codes (§4 nearest-monthly + last-days re-centre) */
{
  const g = (ym) => ({ '2024-03': 'weekly', '2024-04': 'monthly', '2024-05': 'monthly', '2024-06': 'weekly', '2024-07': 'weekly' }[ym] || null);
  ok(P.codesOf('2024-03', g).codes.join(',') === '1', 'WEEKLY month + next MONTHLY → code 1 only (the nearest monthly)');
  ok(P.codesOf('2024-04', g).codes.join(',') === '1,2', 'MONTHLY month + next MONTHLY → codes 1 + 2 (last-days re-centre)');
  ok(P.codesOf('2024-06', g).codes.join(',') === '1', 'WEEKLY + WEEKLY + MONTHLY → code 1 only (the list starts at the 2024-07 monthly)');
  const g2 = (ym) => ({ '2020-01': 'monthly', '2020-02': 'monthly' }[ym] || null);
  ok(P.codesOf('2019-12', g2).codes.join(',') === '1', 'pre-horizon month, next measured MONTHLY → code 1 (nearest monthly)');
  ok(P.codesOf('2020-01', g2).codes.join(',') === '1,2', 'both measured MONTHLY → codes 1 + 2');
  const g3 = (ym) => null;
  ok(P.codesOf('2024-03', g3).codes.length === 0, 'no measured kind of the month OR the next → UNFETCHABLE, no guessed code');
  ok(P.addYm('2024-12', 1) === '2025-01' && P.addYm('2025-01', 12) === '2026-01', 'addYm rolls years');
}

/* a trades.csv: NIFTY 2024-03 (weekly month, two trades) + FINNIFTY 2025-06 (monthly month) + a stock row (excluded) */
const csv = [
  'variant,group,sym,date,year,dir,sigM,entryM,entry,sl,tgt,R,slAtr,exitM,exit,why,rNet,trend,strength,vol,era,e21x',
  'E5-3m-15-21-ema9,index,NIFTY,2024-03-05,2024,1,0,0,0,0,0,0,0,0,0,sl,0,,,,,,',
  'E5-3m-15-21-ema9,index,NIFTY,2024-03-08,2024,1,0,0,0,0,0,0,0,0,0,sl,0,,,,,,',
  'E5-3m-15-21-ema9,index,FINNIFTY,2025-06-06,2025,1,0,0,0,0,0,0,0,0,0,sl,0,,,,,,',
  'E5-3m-15-21-ema9,stocks,RELIANCE,2025-06-06,2025,1,0,0,0,0,0,0,0,0,0,sl,0,,,,,,'
].join('\n');
/* the kind map the same months carry in the MEASURED L2 table (2024-03 NIFTY weekly; 2025-06/07 FINNIFTY monthly) */
const kinds = { NIFTY: { '2024-03': 'weekly', '2024-04': 'monthly' }, FINNIFTY: { '2025-06': 'monthly', '2025-07': 'monthly' } };
const p = P.plan(csv, kinds);
ok(p.units === 2, 'units: the stock row is excluded (Dhan has no rolling stock-option series)');
const nifty = p.tasks.filter((t) => t.sym === 'NIFTY' && t.ym === '2024-03');
const finn = p.tasks.filter((t) => t.sym === 'FINNIFTY' && t.ym === '2025-06');
ok(nifty.length === 10 && nifty.every((t) => t.fetchable && t.code === 1 && /WEEKLY month/.test(t.why)), 'weekly month: 10 tasks, code 1 only');
ok(finn.length === 20 && finn.every((t) => t.fetchable), 'monthly month + next monthly: 20 tasks (codes 1 + 2)');
ok(finn.filter((t) => t.code === 1).length === 10 && finn.filter((t) => t.code === 2).length === 10, 'the 20 = 10 code-1 + 10 code-2');
ok(p.totals.fetchable === 30 && p.totals.unfetchable === 0 && p.totals.units === 2, 'totals split fetchable / unfetchable');
ok(JSON.stringify(P.STRIKES) === '[-2,-1,0,1,2]', 'strike offsets ATM−2 … ATM+2');
ok(JSON.stringify(P.INDEX4) === '["NIFTY","BANKNIFTY","FINNIFTY","MIDCPNIFTY"]', 'index-only instruments per the frozen §4');
ok(P.EXP_FROM.NIFTY === '2020-07' && P.EXP_FROM.MIDCPNIFTY === '2021-12', 'EXP_FROM = the measured index option starts (never signal months before them)');

console.log(`e5opt.test: ${n} passed`);
