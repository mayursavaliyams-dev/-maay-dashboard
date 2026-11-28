'use strict';
// @test:unit @test:regression @test:failure
// Pure fixtures + a VM-mounted endpoint. No production files, broker calls or writes.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const F = require('../big-move-facts');
let passed = 0;
function eq(actual, expected, message) { assert.deepStrictEqual(actual, expected, message); passed++; }
function ok(value, message) { assert.ok(value, message); passed++; }
const catalog = rows => ({rows, source:'fixture master',masterAsOf:'2026-10-01T00:00:00Z'});
const monthly = expiry => ({expiry,kind:'monthly'});

eq(F.day('2026-02-30'),null,'calendar-invalid date is rejected');
eq(F.weekStart('2027-01-01'),'2026-12-28','ISO week uses Monday across year boundary');
eq(F.expiryWeek('bad',catalog([monthly('2026-10-30')])).value,null,'invalid session is unknown');
for(const session of ['2026-10-26','2026-10-27','2026-10-28','2026-10-29','2026-10-30']) {
  eq(F.expiryWeek(session,catalog([monthly('2026-10-30')])).value,true,session+' is expiry week, not only expiry day');
}
eq(F.expiryWeek('2026-10-25',catalog([monthly('2026-10-30')])).value,false,'Sunday belongs to the preceding ISO week');
eq(F.expiryWeek('2026-10-31',catalog([monthly('2026-10-30'),monthly('2026-11-27')])).value,false,'expired current-week contract cannot fire');
eq(F.expiryWeek('2026-12-28',catalog([monthly('2027-01-01')])).value,true,'next listed monthly crossing year keeps ISO week identity (synthetic fixture)');
eq(F.expiryWeek('2026-11-23',catalog([monthly('2026-11-23')])).expiry,'2026-11-23','listed holiday-shifted Monday is used unchanged (synthetic fixture)');
eq(F.expiryWeek('2026-10-19',catalog([{expiry:'2026-10-20',kind:'weekly'},monthly('2026-10-27')])).value,false,'this-week weekly does not substitute for next monthly');
eq(F.expiryWeek('2026-10-19',catalog([{expiry:'2026-10-20'}])).value,null,'unclassified expiry is unknown');
eq(F.expiryWeek('2026-10-19',catalog([])).value,null,'missing expiry is unknown');

function master(expiries,futures) {
  return {expiriesOf:()=>expiries, futureOf:(_s,d)=>{const e=futures.filter(x=>x>=d).sort()[0];return e?{expiry:e,securityId:'fixture-'+e}:null;},status:()=>({master:{builtAt:'2026-10-01T00:00:00Z'}})};
}
const exact=F.monthlyFromMaster(master(['2026-10-20','2026-10-27','2026-11-24'],['2026-10-27','2026-11-24']),'AAA');
eq(exact.rows.map(r=>r.expiry),['2026-10-27','2026-11-24'],'one exact futures date per month identifies monthly, option-only date remains weekly/other');
eq(F.expiryWeek('2026-10-19',exact).value,false,'option-only date cannot fire F28');
eq(F.expiryWeek('2026-10-26',exact).value,true,'nearest listed monthly fires on Monday before Tuesday expiry');
const ambiguous=F.monthlyFromMaster(master(['2026-10-20','2026-10-27','2026-11-24'],['2026-10-20','2026-10-27','2026-11-24']),'AAA');
eq(F.expiryWeek('2026-10-19',ambiguous).value,null,'ambiguous nearer month cannot silently skip to later verified monthly');
const absent=F.monthlyFromMaster(master(['2026-10-20'],[]),'AAA');
eq(F.expiryWeek('2026-10-19',absent).value,null,'untyped expiry list alone cannot prove monthly');
eq(F.monthlyFromMaster({expiriesOf:()=>{throw Error('bad master');}},'AAA').reason,'MASTER_UNAVAILABLE','master failure is explicit');

for(const oi of [0,40,-15,null,undefined,NaN]) {
 const row=F.snapshotFacts({oiChgPct:oi,chgPct:-4,atm:100,expiry:'2026-10-27'});
 eq(row.volRatio,null,'option OI never masquerades as volume');
 eq(row.oiQuadrant,null,'option OI plus spot never becomes a futures quadrant');
 eq(row.optionOiChgPct,typeof oi==='number'&&Number.isFinite(oi)?oi:null,'option OI is separate and genuine zero remains zero');
 ok(row.missing.length===2&&row.optionOiBasis.coverage==='UNVERIFIED_CONTRACT_BASELINE_IDENTITY','missing facts and unverified option contract baseline disclosed');
}

// Exercise actual bigMoveWatch wiring against in-memory dependencies; no disk reports/master.
const d1={ok:true,rows:[{featureNo:'F28',feature:'expiry_week',bucket:'yes',status:'CONFIRMED',direction:'−',label:'OPT2X_PE',liftConfirm:3}]};
const fakeCN={...master(['2026-10-20','2026-10-27'],['2026-10-27']),foStocks:()=>[{symbol:'AAA'}],resolveContract:()=>({contractName:'AAA 27 OCT 2026 CE 100.00'})};
const fakeBoard={session:'2026-10-26',rows:[{sym:'AAA',atm:100,expiry:'2026-10-27',oiChgPct:250,chgPct:3,ce:7,pe:6}]};
const producerSource=fs.readFileSync(path.join(__dirname,'../data-explorer-mount.js'),'utf8');
function producer({report=d1,board=fakeBoard,cn=fakeCN,boardFails=false,banFails=false}={}) {
 const calls={board:0,ban:0};
 const fakeFs={
   existsSync:p=>/reports[\\/]s3$/.test(p)||(banFails&&/fo_secban_/.test(p)),
   readdirSync:()=>['d1-discovery-2026-10-01.json'],
   readFileSync:p=>{if(/fo_secban_/.test(p)){calls.ban++;throw Error('FIXTURE_BAN_UNREADABLE');}return JSON.stringify(report);},
 };
 const dependencies={fs:fakeFs,path,'./safe-write':{readJsonSync:p=>JSON.parse(fakeFs.readFileSync(p))},'./move-watch.js':{build:async()=>{calls.board++;if(boardFails)throw Error('FIXTURE_BOARD_UNAVAILABLE');return board;}},'./contract-name.js':cn,'./big-move-facts':F};
 const box={module:{exports:{}},__dirname:path.join(__dirname,'..'),console,require:n=>{
   if(!Object.prototype.hasOwnProperty.call(dependencies,n))throw Error('Unexpected fixture dependency: '+n);
   return dependencies[n];
 }};
 vm.runInNewContext(producerSource,box);
 return {api:box.module.exports,calls};
}
(async()=>{
 const b=await producer().api.bigMoveWatch();
 eq(b.rows[0].score,-2,'actual endpoint scores F28 before expiry day');
 eq(b.rows[0].expiryWeek,true,'actual endpoint includes expiry-week evidence');
 eq(b.rows[0].volRatio,null,'actual endpoint cannot expose 250% option OI as volume ratio');
 eq(b.rows[0].oiQuadrant,null,'actual endpoint cannot invent futures buildup');
 eq(b.rows[0].optionOiChgPct,250,'actual endpoint keeps options metric separately');
 ok(!b.basis.startsWith('bhav '),'endpoint no longer claims an unread current bhavcopy');
 const f26={featureNo:'F26',feature:'results',bucket:'yes',status:'CONFIRMED',direction:'+',label:'results',liftConfirm:2};
 const f27={featureNo:'F27',feature:'in_ban',bucket:'yes',status:'CONFIRMED',direction:'−',label:'ban',liftConfirm:5};
 const noMaster={foStocks:()=>[{symbol:'AAA'}],expiriesOf:()=>[],resolveContract:()=>null};
 for(const failure of ['board','ban']) {
   const fx=producer({report:{ok:true,rows:[f26,f27]},cn:noMaster,boardFails:failure==='board',banFails:failure==='ban',
     board:{session:'2026-10-26',rows:[{...fakeBoard.rows[0],meeting:{when:'meeting-day'}}]}});
   const result=await fx.api.bigMoveWatch();
   eq(result.ok,true,failure+' failure returns a partial answer instead of throwing');
   eq(result.rows.length,1,failure+' failure retains the known stock universe');
   const row=result.rows[0];
   eq(row.volRatio,null,failure+' failure leaves missing volume null');
   eq(row.oiQuadrant,null,failure+' failure leaves missing futures OI null');
   eq(row.expiryWeek,null,failure+' failure does not guess missing monthly classification');
   ok(row.missing.some(m=>m.field==='expiryWeek')&&row.missing.some(m=>m.field==='volRatio'),failure+' failure retains missing-data reasons');
   if(failure==='board') {
     eq(fx.calls.board,1,'unavailable board exception branch was exercised');
     eq(row.optionOiChgPct,null,'missing board cannot fabricate option OI');
     eq(row.side,null,'missing board meeting evidence cannot fire F26');
   } else {
     eq(fx.calls.ban,1,'unreadable ban-file exception branch was exercised');
     eq(row.optionOiChgPct,250,'ban failure preserves independently supplied option snapshot');
     eq(row.score,1,'valid F26 evidence still scores while missing F27 evidence adds nothing');
     eq(row.side,'CALL','valid independent F26 side remains unchanged');
   }
 }
 console.log('big-move-facts: '+passed+' assertions passed (offline fixtures)');
})().catch(e=>{console.error(e);process.exitCode=1;});
