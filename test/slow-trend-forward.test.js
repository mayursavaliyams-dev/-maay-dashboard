'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { acceptedProfiles, readPreparedProfiles, readSeedBeforeClose } = require('../tools/slow-trend-forward');
const { expectedHistory } = require('../slow-trend/mount');
const day='2026-11-26', expected=expectedHistory(day), prev=expected.at(-1);
const profile=() => ({ symbol:'MCX', days:expected, meanCumulative:[
  ...Array.from({length:72},(_,i)=>(i+1)*100),null,null,null] });
const file=p => ({day,priorSessionDay:prev,expectedDays:expected,profiles:{MCX:p}});
const accept=saved=>acceptedProfiles(saved,['MCX'],expected,prev,day);

test('use only a symbol-matched cumulative curve for the 20 preceding normal sessions',()=>{
  assert.equal(accept(file(profile())).size,1);
  for(const p of [ {...profile(),symbol:'OTHER'}, {...profile(),days:expected.toReversed()} ])
    assert.equal(accept(file(p)).size,0);
  for(const field of ['day','priorSessionDay','expectedDays'])
    assert.equal(accept({...file(profile()),[field]:null}).size,0);
});
test('reject decreasing, partially missing, impossible late-slot or malformed RVOL curves',()=>{
  for(const [slot,value] of [[11,50],[40,null],[74,9000],[6,-1],[9,Infinity],[7,'300']]){
    const p=profile();
    p.meanCumulative[slot]=value;
    assert.equal(accept(file(p)).size,0);
  }
  const zeroStart=profile();
  zeroStart.meanCumulative[0]=null;
  assert.equal(accept(file(zeroStart)).size,1);
});
test('missing, malformed or future-dated optional profiles leave price scanning available',()=>{
  const later=readPreparedProfiles(__filename,0,['MCX'],expected,prev,day);
  assert.equal(later.reason,'WRITTEN_AFTER_PROBE_STARTED');
  const malformed=readPreparedProfiles(__filename,Date.now()+1000,['MCX'],expected,prev,day);
  assert.equal(malformed.profiles.size,0);
  assert.equal(malformed.reason,'UNREADABLE_PROFILE');
  assert.equal(readPreparedProfiles(__filename+'.missing',Date.now(),['MCX'],expected,prev,day).reason,'ENOENT');
});
test('seed waits for previous close to be published before the target; unchanged snapshots are not reparsed',async()=>{
  const target=3000000, end=target+300000;
  let clock=target, calls=0, revision=0;
  const result=await readSeedBeforeClose('fixture',0,target,end,{
    now:()=>clock, stamp:()=>revision,
    load:()=>{ calls++; return {lastClosed:target-(revision ? 300000 : 600000)}; },
    wait:async ms=>{ clock+=ms; if(clock>=target+3000) revision=1; },
  });
  assert.equal(calls,2);
  assert.equal(result.lastClosed,target-300000);
  assert.ok(clock<end);
  const opening=await readSeedBeforeClose('fixture',target,target,end,{
    now:()=>target,stamp:()=>0,load:()=>({lastClosed:null}),wait:()=>assert.fail(),
  });
  assert.equal(opening.lastClosed,null);
});
