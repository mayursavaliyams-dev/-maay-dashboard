'use strict';
// @test:failure @test:integration - synthetic packets and public-source fixtures only.
const assert=require('assert'),crypto=require('crypto');
const CAS=require('../cash-cas-classification'),Q=require('../session-feed-quality'),R=require('../bot-readiness');
const CAL=require('../market-calendar'),P=require('../tools/market-session-readonly-probe');
const at=s=>Date.parse('2026-11-08T'+s+'+05:30');let n=0;
const eq=(a,b)=>{assert.deepStrictEqual(a,b);n++;};
const fails=(f,code)=>{assert.throws(f,e=>e.code===code);n++;};
const broker=Buffer.from('EXCH_ID,SEGMENT,SECURITY_ID,INSTRUMENT,UNDERLYING_SECURITY_ID,UNDERLYING_SYMBOL,SM_EXPIRY_DATE\nNSE,E,1,EQUITY,1,AAA,\nNSE,E,2,EQUITY,2,BBB,\nNSE,D,101,OPTSTK,1,AAA,2026-11-23\n');
const fo=Buffer.from('UNDERLYING,SYMBOL,NOV-26,DEC-26\nDerivatives on Individual Securities,Symbol,NOV-26,DEC-26\nA Limited,AAA,10,10\n');
const rule=Buffer.from('<p>Phase 1: Applicable only to stocks in the cash segment on which derivative contracts are available.</p>');
function args(){
 const sources={};for(const [name,bytes]of Object.entries({broker,fo,rule}))sources[name]={url:CAS.URLS[name],sha256:crypto.createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length,fetchedAt:'2026-11-08T08:00:00+05:30',httpDate:'2026-11-08T02:30:00Z',lastModified:name==='fo'?'2026-10-30T13:39:03Z':null};
 return {receipt:{version:'cash-cas-rule-v1',day:'2026-11-08',sources},broker,fo,rule,now:at('14:25:01')};
}
const input=args(),classification=CAS.fromSnapshots(input);
eq(classification.matchedIds,1);eq(classification.classify('NSE_EQ','1',at('14:25:01')).cashClass,'CAS');
eq(classification.classify('NSE_EQ','2',at('14:25:01')).cashClass,'UNKNOWN');eq(classification.classify('IDX_I','1',at('14:25:01')).verified,false);
eq(classification.classify('NSE_EQ','1',Date.parse('2026-11-09T14:25:00+05:30')).verified,false);
input.receipt.day='2026-11-09';eq(classification.classify('NSE_EQ','1',Date.parse('2026-11-09T14:25:00+05:30')).verified,false);
let a=args();a.receipt.sources.fo.sha256='a'.repeat(64);fails(()=>CAS.fromSnapshots(a),'CAS_SOURCE_HASH_OR_SCHEMA');
a=args();a.receipt.day='2026-11-07';fails(()=>CAS.fromSnapshots(a),'CAS_EVIDENCE_DATE');
a=args();a.receipt.sources.rule.url='https://example.com/rule';fails(()=>CAS.fromSnapshots(a),'CAS_SOURCE_HASH_OR_SCHEMA');
a=args();a.receipt.sources.fo.fetchedAt='2026-11-08T15:00:00+05:30';fails(()=>CAS.fromSnapshots(a),'CAS_SOURCE_RETRIEVAL');
function changed(name,bytes){const a=args();a[name]=bytes;a.receipt.sources[name].bytes=bytes.length;a.receipt.sources[name].sha256=crypto.createHash('sha256').update(bytes).digest('hex');return a;}
fails(()=>CAS.fromSnapshots(changed('rule',Buffer.from('No verified rule'))),'CAS_RULE_UNVERIFIED');
fails(()=>CAS.fromSnapshots(changed('fo',Buffer.from('UNDERLYING,SYMBOL,DEC-26\nA,AAA,10\n'))),'CAS_FO_MONTH_UNVERIFIED');
function feed(now,eqTrade=now,eqId='1'){
 const quote=t=>({last_price:100,priceAt:now,priceConnection:7,ltt:Math.floor(t/1000),depthConnection:7,depthAt:now,depthOk:true,depth:{buy:[{price:99,quantity:10}],sell:[{price:101,quantity:10}]}});
 return {open:true,lastMsgAt:now,connectionId:7,wanted:new Map([['NSE_EQ:'+eqId,{seg:'NSE_EQ',id:eqId}],['NSE_FNO:101',{seg:'NSE_FNO',id:'101'}]]),sent:new Set(['NSE_EQ:'+eqId,'NSE_FNO:101']),last:new Map([['NSE_EQ:'+eqId,quote(eqTrade)],['NSE_FNO:101',{...quote(now),oi:100,oiAt:now,oiConnection:7}]])};
}
function report(q,now){return R.build({market:{...CAL.sessionAt(now,{segment:'NSE_FNO'}),strategySessionSupported:false,cashSession:CAL.sessionAt(now,{segment:'NSE_CASH'})},feed:{wanted:2,subscribed:2,withData:2,live:true,quality:q},scanner:{health:{ws:{subscription:{estimate:{count:2}}}}}},now);}
for(const [clock,qualified,excluded]of [['08:30:01',0,2],['14:25:01',2,0],['15:20:01',1,1],['15:32:01',1,1],['15:40:01',0,2]]){
 const now=at(clock),q=Q.summarize(feed(now),now,{classifier:classification});
 eq(q.freshTradePrice,2);eq(q.sessionQualification.continuousTradePrice,qualified);eq(q.sessionQualification.excludedNonContinuousFreshPrice,excluded);eq(q.sessionQualification.unknown,0);
 const r=report(q,now);eq(r.coverage.find(x=>x.key==='fresh').count,qualified);eq(r.feed.freshnessBasis,'CONTINUOUS_SESSION_EXCHANGE_TIME');
 if(clock==='15:20:01'){
  eq(q.sessionQualification.underlyings[0].phase,'CAS_ORDER_ENTRY');eq(q.sessionQualification.underlyings[0].continuousFreshTrade,false);
  eq(q.sessionQualification.continuousDepth,1);eq(r.overall,'WAIT_STRATEGY');
  eq(P.evaluate(r,now).issues,[]);eq(P.evaluate(r,now).coverage.fresh,1);
 }
}
let now=at('14:20:01'),q=Q.summarize(feed(now,at('14:19:59')),now,{classifier:classification});
eq(q.freshTradePrice,2);eq(q.sessionQualification.continuousTradePrice,1);eq(q.sessionQualification.underlyings[0].reason,'TRADE_OUTSIDE_CONTINUOUS_WINDOW');
now=at('14:25:01');q=Q.summarize(feed(now,at('14:00:00')),now,{classifier:classification});eq(q.sessionQualification.continuousTradePrice,1);eq(q.sessionQualification.underlyings[0].continuousFreshTrade,false);
q=Q.summarize(feed(now,now,'2'),now,{classifier:classification});eq(q.sessionQualification.unknown,1);eq(q.sessionQualification.underlyings[0].continuousFreshTrade,null);
let r=report(q,now);eq(r.coverage.find(x=>x.key==='fresh').count,null);eq(r.feed.continuousKnownSubsetFresh,1);eq(P.evaluate(r,now).issues.includes('SESSION_CLASSIFICATION_INCOMPLETE'),true);
const f=feed(now);f.last.get('NSE_EQ:1').priceConnection=6;q=Q.summarize(f,now,{classifier:classification});eq(q.sessionQualification.continuousTradePrice,1);eq(q.sessionQualification.underlyings[0].reason,'OLD_OR_MISSING_PRICE_CONNECTION');
f.last.get('NSE_EQ:1').priceConnection=7;f.last.get('NSE_EQ:1').last_price=Infinity;q=Q.summarize(f,now,{classifier:classification});eq(q.sessionQualification.continuousTradePrice,1);
eq(Q.summarize(null,now,{classifier:classification}),null);
q=Q.summarize(feed(now),now,{classifier:classification});q.sessionQualification.classified=3;
r=report(q,now);eq(r.coverage.find(x=>x.key==='fresh').count,null);eq(r.feed.sessionQualification,null);eq(P.evaluate(r,now).issues.includes('SESSION_QUALIFICATION_UNAVAILABLE'),true);
q=Q.summarize(feed(now),now,{classifier:classification});q.sessionQualification.continuousTradePrice=3;
r=report(q,now);eq(r.coverage.find(x=>x.key==='fresh').count,null);
console.log(JSON.stringify({status:'PASS',assertions:n,scope:'Positive CAS source proof,unknown fail-closed,continuous-vs-auction trades,held LTP age,readiness and probe integration',orders:0,providerRequests:0}));
