'use strict';
/** test/s3/e5opt.test.js — E5 OPTIONS fetch planning (pure, offline, 0 Dhan calls). */
const assert = require('assert');
let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };

const P = require('../../backtest-s3/e5opt-plan.js');

/* a trades.csv: NIFTY 2019-03 (weekly month, two trades) + BANKNIFTY 2015-04 (monthly) + a stock row (excluded) */
const csv = [
  'variant,group,sym,date,year,dir,sigM,entryM,entry,sl,tgt,R,slAtr,exitM,exit,why,rNet,trend,strength,vol,era,e21x',
  'E5-3m-15-21-ema9,index,NIFTY,2019-03-05,2019,1,0,0,0,0,0,0,0,0,0,sl,0,,,,,,',
  'E5-3m-15-21-ema9,index,NIFTY,2019-03-08,2019,1,0,0,0,0,0,0,0,0,0,sl,0,,,,,,',
  'E5-3m-15-21-ema9,index,BANKNIFTY,2015-04-06,2015,1,0,0,0,0,0,0,0,0,0,sl,0,,,,,,',
  'E5-3m-15-21-ema9,stocks,RELIANCE,2019-03-05,2019,1,0,0,0,0,0,0,0,0,0,sl,0,,,,,,'
].join('\n');
const p = P.plan(csv);
ok(p.units === 2, 'units: the stock row is excluded (Dhan has no rolling stock-option series)');
ok(p.tasks.length === 20, '20 tasks total = 2 instrument-months × 2 CE/PE × 5 strikes');
const nifty = p.tasks.filter((t) => t.sym === 'NIFTY' && t.ym === '2019-03');
const bank = p.tasks.filter((t) => t.sym === 'BANKNIFTY' && t.ym === '2015-04');
ok(nifty.length === 10 && bank.length === 10, '10 tasks per instrument-month (CE/PE × 5 strikes)');
ok(bank.every((t) => t.flag === 'MONTH' && t.code === 1 && t.trades === 1), '2015-04 BANKNIFTY: monthly → code 1, 1 trade');
ok(nifty.every((t) => t.flag === 'WEEK' && t.code === 4 && t.trades === 2), '2019-03 NIFTY: weekly → code 4 (last of 4), 2 trades');
ok(JSON.stringify(P.STRIKES) === '[-2,-1,0,1,2]', 'strike offsets ATM−2 … ATM+2');
ok(JSON.stringify(P.INDEX4) === '["NIFTY","BANKNIFTY","FINNIFTY","MIDCPNIFTY"]', 'index-only instruments per the frozen §4');

console.log(`e5opt.test: ${n} passed`);
