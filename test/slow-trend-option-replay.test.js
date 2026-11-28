'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {record, decorate, groupCandidates} = require('../tools/slow-trend-option-replay');
const D = Date.parse('2026-11-26T10:50:01.500+05:30');
const rules = {stale:{quoteMaxAgeSec:30},option:{maxSpreadPct:2.5}};
const create = () => ({symbol:'MCX',currentDayMaster:true,day:'2026-11-26',decisionMs:D,
  state:{nextBooks:[],nextCarriedBooks:[],nextTrades:[]}});
const price = (c,r,t,p,bid=100,ask=101)=>record(c,{r:D+r,t:D+t,ltp:p,bid,ask,vol:90,oi:42},false);
const depth = (c,r,bid,ask)=>record(c,{r:D+r,b:[[bid,100]],a:[[ask,120]]},true);

test('Uses the most recent observed top without upgrading its independent depth time', () => {
  const c=create();
  depth(c,-2500,90,91);
  price(c,-500,-1000,101);
  const r=decorate(c,rules);
  assert.equal(r.atWatch.bid,100);
  assert.equal(r.atWatch.depth.bid,90);
  assert.equal(r.atWatch.depthReceiptAgeMs,2500);
  assert.equal(r.atWatch.quoteReceiptAt,D-500);
});

test('Before-cutoff joins exclude future exchange events and packet changes received afterwards',()=>{
  const c=create();
  price(c,-900,-1500,102);
  price(c,-100,700,130);
  price(c,200,700,131,101,102);
  const r=decorate(c,rules);
  assert.equal(r.atWatch.lastTrade.price,102);
  assert.equal(r.firstLaterDifferentTrade.price,131);
  assert.equal(r.firstLaterBookObservation.receivedAfterMs,200);
});

test('Finds the first actual price change across unsorted sibling files; ignores repeated book',()=>{
  const c=create();
  depth(c,-100,100,101);
  depth(c,280,104,105);
  depth(c,60,100,101);
  price(c,180,100,103,99,101);
  depth(c,250,103,104);
  const r=decorate(c,rules);
  assert.equal(r.firstLaterBookObservation.receivedAfterMs,180);
  assert.equal(r.firstLaterBookObservation.bid,99);
});

test('Missing depth, stale price and stale master yield OPTION WAIT even with printable bid/ask',()=>{
  const c=create(); c.currentDayMaster=false;
  price(c,-9000,-90000,25,24.8,25);
  const r=decorate(c,rules);
  assert.equal(r.optionStatus,'OPTION WAIT');
  assert.equal(r.atWatch.ask,25);
  assert.ok(r.reasons.includes('NO_RECENT_TWO_SIDED_DEPTH_RECORD'));
  assert.ok(r.reasons.includes('NO_RECENT_SESSION_TRADE'));
  assert.ok(r.reasons.includes('NO_SAME_DAY_INSTRUMENT_MASTER'));
});

test('One archived ID gives independent as-of evidence for two different WATCH setups',()=>{
  const first={...create(),id:100}, later={...create(),id:100,decisionMs:D+30000};
  const groups=groupCandidates([{options:[first]},{options:[]},{options:[later]}]);
  assert.equal(groups.size,1);
  for (const c of groups.get(100)) {
    depth(c,-5,100,101);
    depth(c,1000,101,102);
    depth(c,31000,103,104);
  }
  assert.equal(decorate(first,rules).atWatch.bid,100);
  assert.equal(decorate(later,rules).atWatch.bid,101);
  assert.equal(decorate(later,rules).firstLaterBookObservation.bid,103);
});
