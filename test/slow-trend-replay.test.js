'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {excursion,fiveMinutes,insertMinute,allowedAt,cashSpan}=require('../tools/slow-trend-replay');
const t=Date.parse('2026-11-26T09:15:00+05:30'), min=60000;

function fixture(){
  const map=new Map(), counts={duplicates:0,invalid:0,conflicts:0};
  for(let i=0;i<5;i++) insertMinute(map,[t+i*min,100+i,101+i,99+i,100+i,10+i],counts);
  return {map,counts};
}
test('five timestamped CASH minutes preserve OHLC and sum actual volume',()=>{
  const {map}=fixture();
  assert.deepEqual(fiveMinutes(map,t),{startMs:t,open:100,high:105,low:99,close:104,volume:60,complete:true});
});
test('identical overlapping caches do not add extra volume',()=>{
  const {map,counts}=fixture(); insertMinute(map,[...map.get(t)],counts);
  assert.equal(counts.duplicates,1); assert.equal(fiveMinutes(map,t).volume,60);
});
test('contradictory authoritative observations quarantine the slot, even if repeated',()=>{
  const {map,counts}=fixture(); const first=map.get(t);
  insertMinute(map,[t,100,101,99,100,11],counts); insertMinute(map,first,counts);
  assert.equal(counts.conflicts,1); assert.equal(fiveMinutes(map,t),null);
});
test('an absent minute cannot be filled from a later minute',()=>{
  const {map}=fixture(); map.delete(t+min);
  assert.equal(fiveMinutes(map,t),null);
});
test('invalid OHLC rejected and unknown volume remains unknown',()=>{
  const {map,counts}=fixture();insertMinute(map,[t,100,90,80,100,100],counts);
  assert.equal(counts.invalid,1);map.get(t)[5]=null;assert.equal(fiveMinutes(map,t).volume,null);
});
test('UP excursions exclude the signal candle and measure both extremes',()=>{
  const w={closeMs:t,price:100,direction:'UP'};
  const bars=Array.from({length:3},(_,i)=>({startMs:t+i*5*min,high:102+i,low:99-i,close:101}));
  const m=excursion(w,bars,3);assert.ok(Math.abs(m.favorablePct-4)<1e-10);assert.ok(Math.abs(m.adversePct+3)<1e-10);
  assert.equal(excursion(w,[{...bars[0],startMs:t-5*min},...bars.slice(1)],3),null);
});
test('DOWN excursions reverse sign and incomplete future horizons stay missing',()=>{
  const w={closeMs:t,price:100,direction:'DOWN'};
  const b={startMs:t,high:101,low:97,close:98};
  const m=excursion(w,[b],1);assert.ok(Math.abs(m.favorablePct-3)<1e-10);assert.ok(Math.abs(m.adversePct+1)<1e-10);
  assert.equal(excursion(w,[b],3),null);assert.equal(excursion(w,[null],1),null);
});
test('eligibility obeys dated snapshot time, prior futures expiry and ban status',()=>{
  const s={day:'2026-11-26',snapshot:{at:t,members:new Set(['A','B']),banned:new Set(['B'])}};
  const p={eod:new Map([['X','2026-11-25'],['Y','2026-12-29']])};
  assert.equal(allowedAt('A',s,p,t-1),false);assert.equal(allowedAt('A',s,p,t),true);
  assert.equal(allowedAt('X',s,p,t-1),false);assert.equal(allowedAt('Y',s,p,t-1),true);
  assert.equal(allowedAt('B',s,p,t),false);assert.equal(allowedAt('Y',s,p,t),false);
});
test('historical non-CAS baselines need the dated roster and all fifteen extra traded minutes',()=>{
  const s={day:'2026-10-27',open:t,slots:72,eod:new Map(),listedStockDerivatives:new Set(['MCX'])};
  const m=new Map();
  for(let i=0;i<15;i++) m.set(t+(360+i)*min,[t+(360+i)*min,100,101,99,100,5]);
  assert.deepEqual(cashSpan('CUB',s,null,m),{slots:75,known:true});
  assert.deepEqual(cashSpan('MCX',s,null,m),{slots:72,known:true});
  m.delete(t+360*min);
  assert.deepEqual(cashSpan('CUB',s,null,m),{slots:72,known:false});
});
