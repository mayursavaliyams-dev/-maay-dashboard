'use strict';
// @test:failure - fake account evidence only; no credential or provider access.
const assert=require('assert'),fs=require('fs'),os=require('os'),path=require('path');
const {EventEmitter}=require('events');
const {AccountSlotCoordinator}=require('../dhan-readonly-pool-slots');
const {createPlan,policyVerdict}=require('../dhan-readonly-pool-plan');
const {DhanReadonlyPool}=require('../dhan-readonly-pool');
const T=Date.parse('2026-11-08T14:30:00+05:30'),temp=fs.mkdtempSync(path.join(os.tmpdir(),'occupancy-gates-'));
let assertions=0;
const eq=(a,b)=>{assert.deepStrictEqual(a,b);assertions++;};
const rejects=async(p,code)=>{await assert.rejects(p,e=>e.code===code);assertions++;};
const proof=(clock,occupiedSockets=1,age=0)=>({verified:true,coordinated:true,scope:'ENTIRE_DHAN_ACCOUNT',observedAt:new Date(clock.t-age).toISOString(),occupiedSockets});
const make=(name,clock,provider)=>new AccountSlotCoordinator({directory:path.join(temp,name),inventoryProvider:provider,now:()=>clock.t,autoRenew:false});
const request={poolDigest:'a'.repeat(64),sockets:2,providerLimit:5};
function fixture(optionCount=1,underlyingCount=1){
 const underlyings=Array.from({length:underlyingCount},(_,i)=>({exchange:'NSE',segment:'NSE_EQ',instrument:'EQUITY',symbol:'STOCK'+i,id:String(i+1)}));
 const options=Array.from({length:optionCount},(_,i)=>({exchange:'NSE',segment:'NSE_FNO',instrument:'OPTSTK',symbol:underlyings[i%underlyingCount].symbol,id:String(10000+i),underlyingId:String(i%underlyingCount+1),expiry:'2026-11-23',optionType:i%2?'PE':'CE',strike:String(100+i),lotSize:10}));
 const records=new Map([...underlyings.map(r=>['NSE_EQ:'+r.id,r]),...options.map(r=>['NSE_FNO:'+r.id,r])]);
 return createPlan({options,underlyings,day:'2026-11-08',master:{source:'OFFLINE_FIXTURE',sha256:'b'.repeat(64),records}});
}
const groups=[
 ['expired lease cannot resurrect',async()=>{
  const clock={t:T},c=make('expired',clock,async()=>proof(clock)),lease=await c.acquire(request);
  clock.t=lease.expiresAt+1;
  await rejects(lease.renew(),'SLOT_LEASE_EXPIRED');eq(lease.assertActive(clock.t),false);
  eq((await c.inventory()).reservedSocketCount,2);
  await lease.release({closed:true});eq((await c.inventory()).reservedSocketCount,0);
 }],
 ['lease expires with occupancy evidence',async()=>{
  const clock={t:T},c=make('freshness',clock,async()=>proof(clock,1,25000)),lease=await c.acquire(request);
  eq(lease.expiresAt,T+5000);clock.t=T+5000;eq(lease.assertActive(clock.t),false);
  eq((await c.inventory()).reservedSocketCount,2);await lease.release({closed:true});
 }],
 ['renewal rechecks conservative capacity',async()=>{
  const clock={t:T};let occupied=1;
  const c=make('capacity',clock,async()=>proof(clock,occupied)),lease=await c.acquire(request);
  const previousExpiry=lease.expiresAt;clock.t+=1000;occupied=4;
  await rejects(lease.renew(),'PROVIDER_ACCOUNT_SOCKET_LIMIT');eq(lease.assertActive(clock.t),false);
  eq(lease.expiresAt,previousExpiry);eq((await c.inventory()).reservedSocketCount,2);
  await lease.release({closed:true});eq((await c.inventory()).reservedSocketCount,0);
 }],
 ['fresh valid renewal remains possible',async()=>{
  const clock={t:T},c=make('valid-renew',clock,async()=>proof(clock)),lease=await c.acquire(request);
  clock.t+=10000;await lease.renew();eq(lease.assertActive(clock.t),true);eq(lease.expiresAt,clock.t+30000);
  const events=fs.readFileSync(path.join(temp,'valid-renew','leases.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
  eq(events.map(x=>x.kind),['reserve','renew']);await lease.release({closed:true});
 }],
 ['snapshot freshness checked inside reservation lock',async()=>{
  const clock={t:T},c=make('lock-delay',clock,async()=>proof(clock)),state=c._state.bind(c);
  c._state=()=>{const value=state();clock.t+=31000;return value;};
  await rejects(c.acquire(request),'ACCOUNT_INVENTORY_UNVERIFIED');
  eq(fs.existsSync(path.join(temp,'lock-delay','leases.jsonl')),false);
 }],
 ['late provider response cannot revive lease',async()=>{
  const clock={t:T};let delay=false;
  const c=make('late-renew',clock,async()=>{if(delay)clock.t+=31000;return proof(clock);}),lease=await c.acquire(request);
  delay=true;await rejects(lease.renew(),'SLOT_LEASE_EXPIRED');eq(lease.assertActive(clock.t),false);
  delay=false;eq((await c.inventory()).reservedSocketCount,2);await lease.release({closed:true});
 }],
 ['lease proof cannot be extended by callers',async()=>{
  const clock={t:T},c=make('immutable',clock,async()=>proof(clock)),lease=await c.acquire(request);
  eq(Object.isFrozen(lease),true);eq(Object.isFrozen(lease.inventoryBefore),true);
  assert.throws(()=>{lease.expiresAt=T+3600000;},TypeError);assertions++;
  assert.throws(()=>{lease.inventoryBefore.occupiedSockets=0;},TypeError);assertions++;
  clock.t=T+30000;eq(lease.assertActive(clock.t),false);
  await lease.release({closed:true});eq((await c.inventory()).reservedSocketCount,0);
 }],
 ['invalid evidence never produces account totals',async()=>{
  const clock={t:T},plan=fixture(),policy={primarySockets:1,primaryReservedIds:5000,botMaxConnections:3,rawGlobalIdBudget:15000};
  for(const patch of [{verified:false},{coordinated:false},{scope:'LOCAL_PROCESS'},{observedAt:new Date(T-30001).toISOString()},{observedAt:new Date(T+1).toISOString()},{occupiedSockets:0},{occupiedSockets:6}]){
   const result=policyVerdict(plan,policy,{...proof(clock),...patch},T);
   eq(result.ok,false);eq(result.totalAccountSockets,null);
  }
  eq(policyVerdict(plan,policy,proof(clock),NaN).totalAccountSockets,null);
 }],
 ['5218-ID plan respects primary reserve and distinct gates',async()=>{
  const clock={t:T},plan=fixture(5000,218),base={primarySockets:1,primaryReservedIds:5000,botMaxConnections:3,rawGlobalIdBudget:15000};
  eq([plan.optionContracts,plan.underlyingIds,plan.totalIds,plan.shards.map(s=>s.records.length)],[5000,218,5218,[2609,2609]]);
  const current=policyVerdict(plan,{...base,botMaxConnections:1,rawGlobalIdBudget:5000},proof(clock),T);
  eq(current.reasons.includes('PROJECT_SOCKET_BUDGET'),true);eq(current.reasons.includes('PROJECT_GLOBAL_ID_BUDGET'),true);
  eq(policyVerdict(plan,{...base,rawGlobalIdBudget:11353},proof(clock,3),T).reasons.includes('PROJECT_GLOBAL_ID_BUDGET'),true);
  eq(policyVerdict(plan,{...base,rawGlobalIdBudget:11354},proof(clock,3),T).ok,true);
  eq(policyVerdict(plan,base,proof(clock,4),T).reasons.includes('PROVIDER_ACCOUNT_SOCKET_LIMIT'),true);
  eq(policyVerdict(plan,base,null,T).totalAccountSockets,null);
  eq(policyVerdict(plan,{...base,primaryReservedIds:4999},proof(clock),T).reasons.includes('PROJECT_PRIMARY_RESERVATION_TOO_SMALL'),true);
 }],
 ['lost authority stops only observer and retains unclosed slots',async()=>{
  const clock={t:T};let occupied=1,closed=false,creates=0;
  const c=make('controller',clock,async()=>proof(clock,occupied));
  const primary={wanted:new Set(['KEEP_PRIMARY']),sent:new Set(['KEEP_PRIMARY'])};
  const factory={kind:'OFFLINE',create:()=>{
   creates++;const feed=new EventEmitter();feed.stats={};feed.wanted=new Set();
   feed.want=(segment,ids)=>{for(const id of ids)feed.wanted.add(segment+':'+id);};
   return {feed,closeAndWait:async()=>closed};
  }};
  const pool=new DhanReadonlyPool({plan:fixture(),enabled:true,simulation:true,transportFactory:factory,coordinator:c,primaryFeed:primary,timer:false,now:()=>clock.t,
   policyProvider:()=>({primarySockets:1,primaryReservedIds:5000,botMaxConnections:3,rawGlobalIdBudget:15000}),
   sessionProvider:()=>({at:new Date(clock.t).toISOString(),calendarKnown:true,timingsKnown:true,segment:'NSE_FNO',tradingDay:true,day:'2026-11-08',open:true,phase:'CONTINUOUS',openAt:'2026-11-08T14:20:00+05:30',closeAt:'2026-11-08T15:40:00+05:30'})});
  await pool.start();eq(creates,1);occupied=5;clock.t+=1000;
  await rejects(pool.lease.renew(),'PROVIDER_ACCOUNT_SOCKET_LIMIT');pool.check();await pool.stopPromise;
  eq(pool.state,'DRAIN_BLOCKED_SLOTS_RETAINED');eq((await c.inventory()).reservedSocketCount,1);
  eq([...primary.wanted],['KEEP_PRIMARY']);eq([...primary.sent],['KEEP_PRIMARY']);eq(creates,1);
  closed=true;await pool.retryDrain();eq(pool.state,'STOPPED');eq((await c.inventory()).reservedSocketCount,0);
 }]
];
async function main(){
 const results=[];
 try{
  for(const [name,run]of groups){try{await run();results.push({name,state:'PASS'});}catch(e){results.push({name,state:'FAIL',error:e.code||e.message});}}
 }finally{
  if(!path.resolve(temp).toLowerCase().startsWith(path.resolve(os.tmpdir()).toLowerCase()+path.sep))throw Error('TEMP_CLEANUP_PATH_REQUIRED');
  fs.rmSync(temp,{recursive:true,force:true});
 }
 const record={status:results.every(r=>r.state==='PASS')?'PASS':'FAIL',assertions,groups:results,scope:'Fake authority evidence and dormant policy/controller only',realSockets:0,orders:0};
 console.log(JSON.stringify(record));if(record.status!=='PASS')process.exitCode=1;
}
main().catch(e=>{console.error(e.stack);process.exitCode=1;});
