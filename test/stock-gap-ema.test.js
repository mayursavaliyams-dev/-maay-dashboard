'use strict';
/** Synthetic frozen-protocol checks. No production data writes or network. */
const assert=require('assert'), path=require('path');
const {study,firstComparison,referenceReason}=require('../tools/stock-gap-ema');
const {SOURCE}=require('../tools/stock-gap-reference');
const root=process.env.STOCK_GAP_TEST_ROOT || path.join(__dirname, '..'); // was the old-PC path C:/Users/Admin/Downloads (fixed 2026-11-29)
const calendar=require(path.join(root,'market-calendar')).create({coverage:[{year:2026,complete:true,segments:['NSE_CASH','NSE_FNO']}],regular:{NSE_CASH:{open:'09:15',close:'15:15',verified:true,source:'SYNTHETIC_TEST'}}});
const weekly=require(path.join(root,'tools/stock-weekly-replay'));
const MIN=60000, day='2026-11-02', open=Date.parse(day+'T09:15:00+05:30');
const config={_derived:{openMin:555,closeMin:930,equityEndMin:915,tzOffsetMs:330*MIN},candles:{finalizeLagSec:5},warmup:{minBars:200},indicators:{emaSeed:'sma'}};
const clone=x=>JSON.parse(JSON.stringify(x));
let count=0;const check=(v,label)=>{assert.ok(v,label);count++;};
function fixture(sign=1){
 const rows=[];
 for(const d of ['2026-10-29','2026-10-30',day]){
  const start=Date.parse(d+'T09:15:00+05:30');
  for(let i=0;i<360;i++){
   const o=d===day?100+sign*(1+i*.003):100, c=d===day?o+sign*.003:100;
   rows.push({t:start+i*MIN,o,h:Math.max(o,c)+.2,l:Math.min(o,c)-.2,c,v:100});
  }
 }
 return {projectRoot:root,calendar,config,days:[day],symbols:{AAA:{rows,provenance:{vendor:'dhan',kind:'OFFICIAL_1M'},eligibilityByDay:{[day]:{asOf:day+'T08:30:00+05:30',eligible:true,banned:false}}}},
  references:{[day]:{AAA:{day,referenceDay:day,previousDay:'2026-10-30',previousDayBasis:'INFERRED_NSE_PREVCLOSE_AND_CALENDAR',prevClose:100,availableAt:day+'T08:45:00+05:30',source:SOURCE /* NSE live host moved to nseindia.in (docs/DR-SESSION-RECORD-2026-11-16.md); fixture follows the loader, 2026-11-29 */}}},baselineSignals:[],baselineOutcomes:[]};
}
function makeBaseline(input,t,direction='UP',id='base'){
 const b={signalId:id,symbol:'AAA',day,kind:'SUPERTREND_EMA',direction,decisionMs:t,decisionAt:new Date(t).toISOString()};
 input.baselineSignals.push(b);
 input.baselineOutcomes.push(weekly.underlyingOutcome(b,weekly.normalizeRows(input.symbols.AAA.rows).index,{tradingDay:true,openMin:555,closeMin:915,special:false}));
 return b;
}
const original=fixture(), before=JSON.stringify({s:original.symbols,r:original.references});
const base=study(original);
check(original.references[day].AAA.source===SOURCE,'synthetic valid reference uses the frozen loader source identity');
check(JSON.stringify({s:original.symbols,r:original.references})===before,'evidence is not mutated');
check(base.signals.length===2,'one first candidate in each of exactly two frozen arms');
check(base.signals.every(s=>s.decisionMs===open+3*MIN+5000),'first completed3m can emit at09:18:05 using historical warmup');
check(base.signals.every(s=>s.beforePaperEntryWindow&&s.snapshot.informationOnly),'early signals remain information only before09:30');
check(base.signals.every(s=>s.direction==='UP'&&s.studySide==='CALL'),'positive gap continuation direction');
check(base.cohorts[0].decisions===25&&base.cohorts[0].readyDecisions===25,'09:18..10:30 closes inclusive');
check(base.arms.every(a=>a.counts.CANDIDATE_ONLY===1&&a.lead.medianMinutes===null),'unmatched candidates do not manufacture lead');
check(base.outcomes.every(o=>Date.parse(o.entryAt)===open+4*MIN),'09:18:05 information uses09:19 open for markout');
check(base.outcomes.every(o=>o.horizons[9].exitAt===new Date(open+13*MIN).toISOString()),'nine minute horizon uses contiguous completed minutes');
const down=study(fixture(-1));
check(down.signals.length===2&&down.signals.every(s=>s.direction==='DOWN'&&s.studySide==='PUT'),'negative gap exact bearish mirror');
const partial=fixture();partial.untilMs=open+2*MIN+59999;
check(study(partial).signals.length===0,'forming first3m candle does not signal');
partial.untilMs=open+3*MIN+4999;
check(study(partial).signals.length===0,'five-second finality grace cannot be shortened');
const truncated=fixture(), full=fixture(), cutoff=open+30*MIN+5000;
truncated.untilMs=full.untilMs=cutoff;truncated.symbols.AAA.rows=truncated.symbols.AAA.rows.filter(r=>r.t+MIN<=cutoff);
const prefixResult=study(truncated), fullResult=study(full);
check(JSON.stringify(prefixResult.signals)===JSON.stringify(fullResult.signals),'future rows do not affect prefix candidates');
check(JSON.stringify(prefixResult.outcomes)===JSON.stringify(fullResult.outcomes),'outcomes respect explicit evidence horizon');
const poison=fixture();poison.untilMs=cutoff;
poison.symbols.AAA.rows.filter(r=>r.t>=open+31*MIN).forEach(r=>{r.o*=100;r.h*=100;r.l*=100;r.c*=100;});
check(JSON.stringify(study(poison).signals)===JSON.stringify(fullResult.signals),'future price spike cannot alter earlier EMA/ATR decisions');
const late=fixture();late.symbols.AAA.eligibilityByDay[day].asOf=day+'T09:32:00+05:30';
const lateResult=study(late);
check(lateResult.signals.every(s=>s.decisionMs>=open+18*MIN+5000)&&lateResult.signals.length===2,'eligibility delayed to09:32 means earliest09:33:05');
check(lateResult.cohorts[0].waitReasons.ELIGIBILITY_NOT_YET_AVAILABLE===5,'unavailable early eligibility counted exactly');
const lateRef=fixture();lateRef.references[day].AAA.availableAt=day+'T09:32:00+05:30';
check(study(lateRef).signals.every(s=>s.decisionMs>=open+18*MIN+5000),'reference received later is never backdated');
for(const mutation of [f=>{delete f.references[day].AAA;},f=>{f.references[day].AAA.prevClose=null;},f=>{f.references[day].AAA.prevClose=0;},f=>{f.references[day].AAA.prevClose=NaN;},f=>{f.references[day].AAA.day='2026-11-03';},f=>{f.references[day].AAA.referenceDay='2026-10-30';},f=>{f.references[day].AAA.previousDay='2026-10-29';},f=>{f.references[day].AAA.previousDayBasis='UNKNOWN';},f=>{f.references[day].AAA.availableAt=day+'T10:45:00+05:30';},f=>{f.references[day].AAA.availableAt='2026-10-30T08:30:00+05:30';},f=>{f.references[day].AAA.source='';}]){
 const f=fixture();mutation(f);check(study(f).signals.length===0,'missing/wrong-day/unknown/future reference fails closed');
}
for(const source of ['made-up-provider','https://www.nseindia.com/api/market-data-pre-open?key=ALL','http://www.nseindia.com/api/market-data-pre-open?key=FO',SOURCE+'&extra=1']){
 const f=fixture();f.references[day].AAA.source=source;
 check(referenceReason(f.references[day].AAA,day,open+3*MIN+5000,'2026-10-30')==='REFERENCE_SOURCE_UNVERIFIED','core boundary rejects nonexact NSE source identity');
 check(study(f).signals.length===0,'counterfeit or different reference source cannot produce candidates');
}
for(const mutation of [f=>{f.symbols.AAA.eligibilityByDay[day].banned=true;},f=>{f.symbols.AAA.eligibilityByDay[day].banned=null;},f=>{f.symbols.AAA.eligibilityByDay[day].eligible=null;},f=>{delete f.symbols.AAA.eligibilityByDay[day].asOf;},f=>{f.symbols.AAA.eligibilityByDay[day].asOf=day+'T10:45:27+05:30';},f=>{f.symbols.AAA.provenance=null;}]){
 const f=fixture();mutation(f);check(study(f).signals.length===0,'ban/unknown/future eligibility or unverified source cannot signal');
}
const warm=fixture();warm.symbols.AAA.rows=warm.symbols.AAA.rows.filter(r=>r.t>=open);
check(study(warm).signals.length===0,'insufficient warm history is not replaced by first-bar seeding');
const missing=fixture();missing.symbols.AAA.rows=missing.symbols.AAA.rows.filter(r=>r.t!==open+MIN);
check(study(missing).signals.length===0,'missing first candle minute never filled');
const duplicate=fixture();duplicate.symbols.AAA.rows.push({...duplicate.symbols.AAA.rows.find(r=>r.t===open)});
check(study(duplicate).signals.length===0,'duplicate open minute quarantines it');
const volume=fixture();volume.symbols.AAA.rows.find(r=>r.t===open).v=null;
check(study(volume).signals.length===0,'null measured volume is not converted to zero');
const zero=fixture();zero.symbols.AAA.rows.filter(r=>r.t>=open).forEach(r=>r.v=0);
check(study(zero).signals.length===0,'all-zero session volume cannot establish measured activity');
const small=fixture();small.references[day].AAA.prevClose=100.8;
check(study(small).cohorts[0].status==='GAP_BELOW_THRESHOLD','sub0.50percent raw gap excluded without threshold tuning');
const threshold=fixture();threshold.references[day].AAA.prevClose=101/1.005;
check(study(threshold).signals.length===2,'fixed exactly0.50percent threshold is inclusive');
const chase=fixture();chase.symbols.AAA.rows.filter(r=>r.t>=open).forEach((r,i)=>{r.o=i===0?101:107;r.c=107;r.h=107.2;r.l=i===0?100.8:106.8;});
check(study(chase).signals.length===0,'morethan4percent session move blocks chasing');
const noContinue=fixture();noContinue.symbols.AAA.rows.filter(r=>r.t>=open).forEach(r=>{r.o=101;r.c=100.9;r.h=101.2;r.l=100.7;});
check(study(noContinue).signals.length===0,'gap-up fading below actualopen is not continuation');
const matched=fixture();const baseline=makeBaseline(matched,open+21*MIN+5000);
const matchedResult=study(matched);
check(matchedResult.arms.every(a=>a.counts.MATCHED===1&&a.lead.medianMinutes===18&&a.lead.earlier===1),'lead is positive18minutes onlywithsame-direction observedbaseline');
check(matchedResult.arms.every(a=>a.paired[9].measured===1&&a.paired[18].measured===1),'paired return comparison uses bothmeasuredhorizons andsamecohort');
const earlierBase=fixture();earlierBase.symbols.AAA.rows.filter(r=>r.t>=open&&r.t<open+24*MIN).forEach(r=>{r.o=101;r.c=100.9;r.h=101.2;r.l=100.7;});
makeBaseline(earlierBase,open+21*MIN+5000,'UP','first');makeBaseline(earlierBase,open+45*MIN+5000,'UP','later');
const earlierResult=study(earlierBase);
check(earlierResult.signals.length===2&&earlierResult.cohorts[0].comparisons.EMA9_21.baselineSignalId==='first','baseline selection never cherry-picks nextsignal aftercandidate');
check(earlierResult.arms.every(a=>a.lead.later===1&&a.lead.medianMinutes<0),'earlier baseline produces NEGATIVE lead forlatecandidate');
const opposite=fixture();makeBaseline(opposite,open+21*MIN+5000,'DOWN');
check(study(opposite).arms.every(a=>a.counts.CANDIDATE_ONLY===1),'opposite baseline direction never matches');
const jointly=fixture();jointly.references[day].AAA.availableAt=day+'T09:45:00+05:30';
makeBaseline(jointly,open+21*MIN+5000,'UP','before-reference');makeBaseline(jointly,open+36*MIN+5000,'UP','joint');
check(study(jointly).cohorts[0].comparisons.EMA9_21.baselineSignalId==='joint','baseline before referenceavailability excluded fromjointcohort');
const altered=fixture();makeBaseline(altered,open+21*MIN+5000);altered.baselineOutcomes[0].horizons[9].directionalPct+=1;
const alteredResult=study(altered);
check(alteredResult.cohorts[0].comparisons.EMA9_21.paired[9].reason==='SAVED_BASELINE_OUTCOME_MISMATCH'&&alteredResult.arms[0].paired[9].measured===0,'altered baseline markout cannot enterpairedcomparison');
const badBasis=fixture();makeBaseline(badBasis,open+21*MIN+5000);badBasis.baselineOutcomes[0].basis='OPTION_PNL';
check(study(badBasis).cohorts[0].comparisons.EMA9_21.paired[9].reason==='SAVED_BASELINE_OUTCOME_MISMATCH','incompatible baseline outcome provenance cannot enterunderlyingcomparison');
const absentOutcome=fixture();makeBaseline(absentOutcome,open+21*MIN+5000);absentOutcome.baselineOutcomes=[];
check(study(absentOutcome).cohorts[0].comparisons.EMA9_21.paired[9].reason==='SAVED_BASELINE_OUTCOME_MISSING','missing historical baseline outcomes stayunknown');
check(firstComparison(null,baseline).classification==='BASELINE_ONLY'&&firstComparison(null,baseline).leadMinutes===null,'baseline-only is not falselead');
check(firstComparison(null,null).classification==='NEITHER'&&firstComparison(null,null).leadMinutes===null,'neither evidence staysnull');
check(firstComparison({signalId:'x',decisionMs:baseline.decisionMs},baseline).leadMinutes===0,'simultaneouscandidate iszero lead');
const legacyCalendar=fixture();legacyCalendar.calendar={yearCovered:()=>true,isTradingDay:()=>true,prevExchangeTradingDay:()=> '2026-10-30'};
let calendarThrew=false;try{study(legacyCalendar);}catch(e){calendarThrew=/strict sessionAt/.test(e.message);}
check(calendarThrew,'legacy weekday fallback calendar is rejected before replay');
for(const invalidDay of [day,'2026-10-30','2026-10-29']){
 const f=fixture();f.calendar={...calendar,sessionAt:(time,options)=>{const s=calendar.sessionAt(time,options);return s.day===invalidDay?{...s,source:null}:s;}};
 check(study(f).signals.length===0,'missing verified session source in current/prior/warmup history blocks candidates');
}
const samePrevious=fixture();samePrevious.calendar={...calendar,prevExchangeTradingDay:()=>day};samePrevious.references[day].AAA.previousDay=day;
check(study(samePrevious).signals.length===0,'same-day lookup cannot masquerade as previous exchange session');
for(const mutation of [f=>{f.days=['2026-02-30'];},f=>{f.days=[day,day];},f=>{f.symbols.NIFTY=f.symbols.AAA;},f=>{delete f.config;},f=>{f.untilMs=NaN;},f=>{makeBaseline(f,open+21*MIN+5000);f.baselineSignals.push({...f.baselineSignals[0]});}]){
 const f=fixture();mutation(f);let threw=false;try{study(f);}catch(_){threw=true;}check(threw,'invalid protocol/baseline input rejected');
}
console.log(`stock-gap-ema: ${count} checks PASS (synthetic, no production writes/network)`);
