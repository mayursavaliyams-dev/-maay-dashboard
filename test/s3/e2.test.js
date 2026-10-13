'use strict';
/** test/s3/e2.test.js — STRATEGY-S3-E §E2 event + signal rules of backtest-s3/e2-expiry.js on hand-made minutes (offline). */
const assert = require('assert');
const E = require('../../backtest-s3/e2-expiry.js');
let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };

console.log('5X events');
{
  const bars = new Map([['CE|100', [{ m: 600, o: 3, h: 3, l: 2, c: 2, off: 1 }, { m: 610, o: 5, h: 9, l: 5, c: 9, off: 1 }, { m: 620, o: 9, h: 10.5, l: 9, c: 10, off: 0 }]]]);
  const ev = E.fiveX(bars);
  ok(ev.length === 1 && ev[0].m === 620 && ev[0].low === 2 && ev[0].lowOff === 1, 'high 10.5 ≥ 5 × low 2 → one event at the first such minute');
  const tiny = new Map([['PE|90', [{ m: 600, o: 1, h: 1, l: 0.5, c: 0.6, off: -2 }, { m: 601, o: 3, h: 4, l: 3, c: 4, off: -2 }]]]);
  ok(E.fiveX(tiny).length === 0, 'running low below ₹1 (live milestone.minLow) → no event');
  const same = new Map([['CE|100', [{ m: 600, o: 1, h: 6, l: 1, c: 5, off: 0 }]]]);
  ok(E.fiveX(same).length === 0, 'the low minute itself cannot be the 5X minute (order inside a minute unknown)');
}
console.log('signals at the live thresholds');
{
  const CE = new Map(), PE = new Map();
  for (let m = 560; m <= 620; m++) {
    const v = m === 600 ? 400 : 100;                           // burst at 10:00: 4 × the mean of 20 bars
    const wallOi = m >= 610 ? 970 : 1000;                      // 3 % OI drop at the wall over 15 min
    CE.set(m, [{ off: 0, K: 100, v, oi: 500, iv: m >= 595 ? 15 : 11.5 }, { off: 2, K: 110, v: 100, oi: wallOi, iv: 12 }]);
    PE.set(m, [{ off: 0, K: 100, v: 100, oi: 500, iv: m >= 595 ? 15 : 11.5 }]);
  }
  const S = E.signals({ CE, PE }, 150);
  const s1 = S.filter((x) => x.sig === 'S1'), s2 = S.filter((x) => x.sig === 'S2'), s3 = S.filter((x) => x.sig === 'S3');
  ok(s1.length === 1 && s1[0].m === 595, 'S1: ATM IV +3.5 pts within 15 min → one IV-jump signal (cool-down 15 min)');
  ok(s2.length === 1 && s2[0].m === 600 && s2[0].type === 'CE' && s2[0].K === 100, 'S2: 4 × the 20-bar mean and ≥ min units → volume burst on that contract');
  ok(s3.length >= 1 && s3[0].type === 'CE' && s3[0].K === 100 && s3[0].m >= 625 - 15, 'S3: the CE wall (max OI) loses ≥ 2 % in 15 min → CE ATM signal');
  ok(E.signals({ CE, PE }, 1e9).filter((x) => x.sig === 'S2').length === 0, 'S2 refused below the minimum volume (20 lots in units)');
}
console.log(`e2.test: ${n} passed`);
