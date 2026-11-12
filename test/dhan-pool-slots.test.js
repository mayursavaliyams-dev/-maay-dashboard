'use strict';
// @test:integration @test:failure - real filesystem locks and two child processes,
// isolated temp state, fake authoritative inventory, zero broker/network activity.
const fs=require('fs'),os=require('os'),path=require('path'),assert=require('assert');
const {spawn}=require('child_process');
const {AccountSlotCoordinator}=require('../dhan-readonly-pool-slots');
const {createPlan}=require('../dhan-readonly-pool-plan');
const {DhanReadonlyPool}=require('../dhan-readonly-pool');
const {DhanTickFeed}=require('../dhan-tick-feed');
let n=0;const eq=(a,b)=>{assert.deepStrictEqual(a,b);n++;};
const rejects=async(p,code)=>{await assert.rejects(p,e=>e.code===code);n++;};
const T=Date.parse('2026-11-08T14:30:00+05:30');
async function main(){
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'pool-slots-')),clock={t:T};
 const provider=async()=>({verified:true,coordinated:true,scope:'ENTIRE_DHAN_ACCOUNT',observedAt:new Date(clock.t).toISOString(),occupiedSockets:3});
 const make=(name,extra={})=>new AccountSlotCoordinator({directory:path.join(temp,name),inventoryProvider:provider,now:()=>clock.t,autoRenew:false,...extra});
 try{
  const c=make('main');eq((await c.inventory()).occupiedSockets,3);
  const lease=await c.acquire({poolDigest:'a'.repeat(64),sockets:2,providerLimit:5});eq(lease.assertActive(clock.t),true);eq((await c.inventory()).occupiedSockets,5);
  await rejects(c.acquire({poolDigest:'b'.repeat(64),sockets:1,providerLimit:5}),'PROVIDER_ACCOUNT_SOCKET_LIMIT');
  await rejects(lease.release(),'SOCKET_CLOSE_PROOF_REQUIRED');eq((await c.inventory()).occupiedSockets,5);
  clock.t+=60001;eq(lease.assertActive(clock.t),false);eq((await c.inventory()).occupiedSockets,5);
  await rejects(c.acquire({poolDigest:'b'.repeat(64),sockets:1,providerLimit:5}),'PROVIDER_ACCOUNT_SOCKET_LIMIT');
  await rejects(lease.renew(),'SLOT_LEASE_EXPIRED');eq(lease.assertActive(clock.t),false);eq((await c.inventory()).occupiedSockets,5);
  await lease.release({closed:true});await lease.release({closed:true});eq((await c.inventory()).occupiedSockets,3);
  const events=fs.readFileSync(path.join(temp,'main','leases.jsonl'),'utf8').trim().split('\n').map(JSON.parse);eq(events.map(x=>x.kind),['reserve','release']);
  eq(fs.existsSync(path.join(temp,'main','coordinator.lock')),false);eq(fs.readdirSync(path.join(temp,'main','locks')).length>0,true);
  const unknown=make('unknown',{inventoryProvider:async()=>({verified:false})});await rejects(unknown.inventory(),'ACCOUNT_INVENTORY_UNVERIFIED');eq(fs.existsSync(path.join(temp,'unknown')),false);
  const busy=path.join(temp,'busy');fs.mkdirSync(busy);fs.writeFileSync(path.join(busy,'coordinator.lock'),JSON.stringify({pid:process.pid}));
  await rejects(make('busy').inventory(),'ACCOUNT_COORDINATOR_BUSY');eq(fs.existsSync(path.join(busy,'coordinator.lock')),true);
  const dead=path.join(temp,'dead');fs.mkdirSync(dead);fs.writeFileSync(path.join(dead,'coordinator.lock'),JSON.stringify({pid:123456}));
  await rejects(make('dead',{alive:()=>false}).inventory(),'ACCOUNT_COORDINATOR_DEAD_LOCK_REVIEW');eq(fs.existsSync(path.join(dead,'coordinator.lock')),true);
  const corrupt=path.join(temp,'corrupt');fs.mkdirSync(corrupt);fs.writeFileSync(path.join(corrupt,'leases.jsonl'),'not-json\n');
  await rejects(make('corrupt').inventory(),'SLOT_JOURNAL_UNCERTAIN');eq(fs.readFileSync(path.join(corrupt,'leases.jsonl'),'utf8'),'not-json\n');
  // A real two-process race uses the same atomic lock/journal. One claim wins;
  // the other denies, even if the first process has already exited.
  const preloads=[];for(let i=0;i<process.execArgv.length;i++)if(process.execArgv[i]==='--require')preloads.push('--require',process.execArgv[++i]);
  const moduleFile=path.join(__dirname,'..','dhan-readonly-pool-slots.js'),shared=path.join(temp,'race');
  const code=`const {AccountSlotCoordinator}=require(${JSON.stringify(moduleFile)});const t=${clock.t};const c=new AccountSlotCoordinator({directory:${JSON.stringify(shared)},now:()=>t,autoRenew:false,inventoryProvider:async()=>({verified:true,coordinated:true,scope:'ENTIRE_DHAN_ACCOUNT',observedAt:new Date(t).toISOString(),occupiedSockets:3})});c.acquire({poolDigest:'c'.repeat(64),sockets:2,providerLimit:5}).then(()=>console.log('CLAIMED')).catch(e=>console.log(e.code));`;
  const run=()=>new Promise((resolve,reject)=>{const child=spawn(process.execPath,[...preloads,'-e',code],{stdio:['ignore','pipe','pipe']});let out='',err='';child.stdout.on('data',x=>out+=x);child.stderr.on('data',x=>err+=x);child.on('error',reject);child.on('close',status=>status===0?resolve(out.trim()):reject(Error(err)));});
  const outcomes=await Promise.all([run(),run()]);eq(outcomes.filter(x=>x==='CLAIMED').length,1);
  eq((await make('race').inventory()).occupiedSockets,5);
  const raceEvents=fs.readFileSync(path.join(shared,'leases.jsonl'),'utf8').trim().split('\n').map(JSON.parse);eq(raceEvents.filter(x=>x.kind==='reserve').length,1);
  // Controller integration: close timeout keeps the file reservation; a later
  // confirmed close releases it. No primary is involved.
  const u={exchange:'NSE',segment:'NSE_EQ',instrument:'EQUITY',symbol:'TEST',id:'1'};
  const o={exchange:'NSE',segment:'NSE_FNO',instrument:'OPTSTK',symbol:'TEST',id:'2',underlyingId:'1',expiry:'2026-11-23',optionType:'CE',strike:'100',lotSize:10};
  const plan=createPlan({options:[o],underlyings:[u],day:'2026-11-08',master:{source:'OFFLINE_FIXTURE',sha256:'d'.repeat(64),records:new Map([['NSE_EQ:1',u],['NSE_FNO:2',o]])}});
  let closed=false;const factory={kind:'OFFLINE',create:()=>{const feed=new DhanTickFeed({now:()=>clock.t});feed.open=true;feed.connectionId=1;feed.ws={send:()=>{},close:()=>{}};return {feed,closeAndWait:async()=>{feed.stop();return closed;}};}};
  const authority=make('integrated'),pool=new DhanReadonlyPool({plan,enabled:true,simulation:true,transportFactory:factory,coordinator:authority,timer:false,now:()=>clock.t,
    policyProvider:()=>({primarySockets:1,primaryReservedIds:5000,botMaxConnections:3,rawGlobalIdBudget:15000}),
    sessionProvider:()=>({at:new Date(clock.t).toISOString(),calendarKnown:true,timingsKnown:true,segment:'NSE_FNO',tradingDay:true,day:'2026-11-08',open:true,phase:'CONTINUOUS',openAt:'2026-11-08T14:20:00+05:30',closeAt:'2026-11-08T15:40:00+05:30'})});
  await pool.start();eq((await authority.inventory()).occupiedSockets,4);await pool.stop();eq(pool.state,'DRAIN_BLOCKED_SLOTS_RETAINED');eq((await authority.inventory()).occupiedSockets,4);
  closed=true;await pool.retryDrain();eq(pool.state,'STOPPED');eq((await authority.inventory()).occupiedSockets,3);
 }finally{
  if(!path.resolve(temp).toLowerCase().startsWith(path.resolve(os.tmpdir()).toLowerCase()+path.sep))throw Error('TEMP_CLEANUP_PATH_REQUIRED');
  fs.rmSync(temp,{recursive:true,force:true});
 }
 console.log(JSON.stringify({status:'PASS',assertions:n,scope:'Cooperative slot journal,atomic two-process race,closed proof,expired/dead retention,corruption,controller drain',realSockets:0,orders:0}));
}
main().catch(e=>{console.error(e.stack);process.exitCode=1;});
