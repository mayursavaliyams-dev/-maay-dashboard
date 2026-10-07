'use strict';
/* @test:unit — new research script (03-10-2026): bt-big-multiplier — how often a stock option makes
   +400 % / +2500 % after the close, counted only on real trading days, worth at expiry = intrinsic. */
const assert = require('assert');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const BM = require('../bt-big-multiplier.js');

console.log('bt-big-multiplier\n');
const H = 'TradDt,BizDt,Sgmt,Src,FinInstrmTp,FinInstrmId,ISIN,TckrSymb,SctySrs,XpryDt,FininstrmActlXpryDt,StrkPric,OptnTp,FinInstrmNm,OpnPric,HghPric,LwPric,ClsPric,LastPric,PrvsClsgPric,UndrlygPric,SttlmPric,OpnIntrst,ChngInOpnIntrst,TtlTradgVol,TtlTrfVal,TtlNbOfTxsExctd,SsnId,NewBrdLotQty,Rmks,Rsvd1,Rsvd2,Rsvd3,Rsvd4';
const row = (d, x, k, t, o, h, l, c, u, tr, oi = 1000, coi = 0, tp = 'STO') => `${d},${d},FO,NSE,${tp},1,,ABC,,${x},${x},${k},${t},ABC,${o},${h},${l},${c},${c},${c},${u},${c},${oi},${coi},${tr * 100},0,${tr},F1,100,,,,,`;
const X = '2026-01-07', L = '2026-01-28';
/* D0 is only "yesterday" for D1: the stock's close; an entry is the OPEN of a day, decided the evening before */
const D = {
  '2026-01-02': [row('2026-01-02', X, 110, 'CE', 0, 0, 0, 0.4, 100, 0)],
  '2026-01-05': [row('2026-01-05', X, 110, 'CE', 0.4, 0.6, 0.4, 0.5, 100, 20), row('2026-01-05', X, 120, 'CE', 0.1, 0.1, 0.1, 0.1, 100, 8), row('2026-01-05', X, 90, 'PE', 0.05, 0.05, 0.05, 0.05, 100, 6, 500, 500), row('2026-01-05', L, 130, 'CE', 1, 1, 1, 1, 100, 9),
    row('2026-01-05', X, 150, 'CE', 0, 0, 0, 0.05, 100, 0)],
  '2026-01-06': [row('2026-01-06', X, 110, 'CE', 0.5, 3.0, 0.5, 2.0, 108, 15), row('2026-01-06', X, 120, 'CE', 0.2, 3.0, 0.2, 0.2, 108, 2), row('2026-01-06', X, 90, 'PE', 0.5, 2.0, 0.5, 1.5, 108, 30)],
  '2026-01-07': [row('2026-01-07', X, 110, 'CE', 2.5, 2.6, 2, 2.0, 112, 12), row('2026-01-07', X, 120, 'CE', 0.1, 0.1, 0.05, 0.05, 112, 11), row('2026-01-07', X, 90, 'PE', 0.05, 0.05, 0.05, 0.05, 112, 3)],
};
const files = Object.keys(D);
const R = BM.measure({ files, read: (f) => [H, ...D[f]].join('\n'), log: () => {} });

ok(R.sessions === 4 && R.range[0] === '2026-01-02' && R.range[1] === '2026-01-07', '4 sessions read in date order');
ok(R.entries === 7, `7 entries: bought at the open of a day with ≥5 trades (expiry day included), never on the first session, never an untraded row (${R.entries})`);
ok(R.openContractsLeftOut === 1, 'a contract that has not expired yet is left out (its outcome is not known)');
ok(R.all.hit5xSure === 42.857 && R.all.hit26xSure === 14.286, `+400% sure 3 of 7, +2500% sure 1 of 7 — got ${R.all.hit5xSure} / ${R.all.hit26xSure}`);
ok(R.all.hit26x === 28.571, 'a 30x high printed on a 2-trade day counts as raw only, not "sure"');
ok(R.all.next5x === 14.286, 'same-day 5x: bought at the open (0.50), high 3.00 that day');
ok(R.all.ev5 === 125.7, `EV at 5x: (+4 −1 +4 +4 −1 −0.2 −1) / 7 = +125.7% per ₹1 before costs — got ${R.all.ev5}`);
ok(R.contracts.reached5x === 2 && R.contracts.reached26x === 1, 'each contract is one event, however many evenings it could have been bought');
const pe = R.events26x.find((e) => e.type === 'PE');
ok(pe && pe.multiple === 40 && pe.day === '2026-01-05' && pe.peakDay === '2026-01-06' && pe.sessions === 1 && pe.atExpiry === 0, 'the 90 PE event: bought 0.05, 2.00 (40x) next day, worth 0 at expiry (stock closed 112)');
const ce = R.biggest5x.find((e) => e.strike === 110);
ok(ce && ce.multiple === 7.5 && ce.stockMovePct === 8 && ce.atExpiry === 2, '110 CE: best entry 0.40 → 3.00 (7.5x) as the stock rose 8% from the evening before; worth ₹2 at expiry');
ok(R.by.premium['₹0.05–1'].entries === 6 && R.by.premium['₹1–3'].entries === 1 && R.by.daysLeft['1–3 days'].entries === 5 && R.by.daysLeft['expiry day'].entries === 2, 'buckets: the price paid, days left (expiry day its own row)');
ok(R.by.oiChange['OI +50%+ / new'].entries === 1 && R.by.oiChange['no trade yesterday'].entries >= 1, 'OI change is YESTERDAY\'s (known before the open); no trade yesterday is its own row');
ok(R.hitDays.top[0].day === '2026-01-06' && R.hitDays.top[0].hits5x === 2, 'the day the 5x highs happened is counted once per contract');
/* a stray high: 80 PE prints ₹5.00 on a day the stock never went below 93.5 (from its future) — not believed */
const fut = (d, h, l) => `${d},${d},FO,NSE,STF,2,,ABC,,${X},${X},0,,ABCFUT,${l},${h},${l},${h},${h},${h},100,${h},1,0,1,0,50,F1,100,,,,,`;
const D2 = { '2026-01-02': [row('2026-01-02', X, 80, 'PE', 0, 0, 0, 0.05, 100, 0)],
  '2026-01-05': [row('2026-01-05', X, 80, 'PE', 0.05, 0.05, 0.05, 0.05, 100, 12), row('2026-01-05', X, 95, 'PE', 0.3, 0.3, 0.3, 0.3, 100, 12), fut('2026-01-05', 101, 99)],
  '2026-01-06': [row('2026-01-06', X, 80, 'PE', 0.05, 5.0, 0.05, 0.05, 94, 20), row('2026-01-06', X, 95, 'PE', 0.3, 2.0, 0.3, 1.0, 94, 20), fut('2026-01-06', 106, 93.5)],
  '2026-01-07': [row('2026-01-07', X, 80, 'PE', 0.05, 0.05, 0.05, 0.05, 100, 12), row('2026-01-07', X, 95, 'PE', 0, 0, 0, 0.05, 100, 0), fut('2026-01-07', 101, 99)] };
const R2 = BM.measure({ files: Object.keys(D2), read: (f) => [H, ...D2[f]].join('\n'), log: () => {} });
ok(R2.all.hit26x === 40 && R2.events26x.length === 0 && R2.contracts.reached5x === 1 && R2.biggest5x[0].strike === 95 && R2.biggest5x[0].multiple === 6.7, 'a 100x high the stock\'s own range could not pay (80 PE, stock never below 93.5) is not believed; the 95 PE 6.7x is');
/* a contract re-struck for a split vanishes before expiry: its outcome is unknown, left out */
const D3 = { '2026-01-02': [row('2026-01-02', X, 200, 'PE', 0, 0, 0, 1, 200, 0)], '2026-01-05': [row('2026-01-05', X, 200, 'PE', 1, 1, 1, 1, 200, 10)], '2026-01-06': [row('2026-01-06', X, 100, 'PE', 1, 1, 1, 1, 100, 10)], '2026-01-07': [row('2026-01-07', X, 100, 'PE', 1, 1, 1, 1, 100, 10)] };
const R3 = BM.measure({ files: Object.keys(D3), read: (f) => [H, ...D3[f]].join('\n'), log: () => {} });
ok(R3.contracts.adjustedLeftOut === 1 && R3.biggest5x.length === 0 && R3.entries === 2, 'a 200 PE that vanished after a 1:2 split is left out — not "worth 100 at expiry"');
const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'bt-big-multiplier.js'), 'utf8');
ok(!/placeOrder|\/orders/i.test(src), 'no order code (read only)');
console.log(`\n${n} assertions passed`);
