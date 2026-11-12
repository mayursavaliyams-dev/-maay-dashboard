'use strict';
// @test:unit @test:integration @test:failure - generated identities, binary packets,
// fake sockets and account authority; zero real network or production writes.
const assert=require('assert'),path=require('path');
const {EventEmitter}=require('events');
const {createPlan,policyVerdict,normalize,securityId,decimal}=require('../dhan-readonly-pool-plan');
const {DhanReadonlyPool,defaultPolicy}=require('../dhan-readonly-pool');
const {DhanTickFeed,peek}=require('../dhan-tick-feed');
const {liveFactory,SubscriptionPacer}=require('../dhan-readonly-pool-transport');
const {csvRows,parseMaster,fixtureManifest}=require('../dhan-readonly-pool-master');
const DAY='2026-11-08',T=Date.parse(DAY+'T14:30:00+05:30');let n=0;
const eq=(a,b)=>{assert.deepStrictEqual(a,b);n++;},ok=x=>{assert(x);n++;};
const throws=(f,code)=>{assert.throws(f,e=>e.code===code||e.message===code);n++;};
const rejects=async(f,code)=>{await assert.rejects(f,e=>e.code===code||e.message===code);n++;};
const policy=()=>({primarySockets:1,primaryReservedIds:5000,botMaxConnections:3,rawGlobalIdBudget:15000});
const session=t=>({at:new Date(t).toISOString(),calendarKnown:true,timingsKnown:true,segment:'NSE_FNO',tradingDay:true,day:DAY,open:true,phase:'CONTINUOUS',openAt:DAY+'T14:20:00+05:30',closeAt:DAY+'T15:40:00+05:30'});
function fixture(count=5000){
 const underlyings=Array.from({length:218},(_,i)=>({exchange:'NSE',segment:'NSE_EQ',instrument:'EQUITY',id:String(i+1),symbol:'S'+String(i).padStart(3,'0')}));
 const options=Array.from({length:count},(_,i)=>({exchange:'NSE',segment:'NSE_FNO',instrument:'OPTSTK',id:String(100000+i),symbol:underlyings[i%218].symbol,underlyingId:underlyings[i%218].id,expiry:'2026-11-23',optionType:Math.floor(i/218)%2?'PE':'CE',strike:String(100+Math.floor(i/436)),lotSize:100}));
 const records=new Map([...underlyings,...options].map(r=>[r.segment+':'+r.id,r]));
 const master={source:'OFFLINE_FIXTURE',sha256:'a'.repeat(64),records,day:DAY,verifiedAt:new Date(T).toISOString(),currentListingVerified:true};
 return {options,underlyings,master,day:DAY};
}
function coordinator(clock,{occupied=3}={}){
 let used=occupied;const stats={acquired:0,released:0};
 const inventory=()=>({verified:true,coordinated:true,scope:'ENTIRE_DHAN_ACCOUNT',observedAt:new Date(clock.t).toISOString(),occupiedSockets:used});
 return {stats,inventory:async()=>inventory(),acquire:async({sockets})=>{
  const before=inventory();if(used+sockets>5)throw Object.assign(Error('ACCOUNT_LIMIT'),{code:'ACCOUNT_LIMIT'});
  used+=sockets;stats.acquired++;let active=true;
  return {scope:'ENTIRE_DHAN_ACCOUNT',exclusive:true,sockets,expiresAt:clock.t+3600000,inventoryBefore:before,
   assertActive:()=>active,release:async()=>{if(!active)throw Error('double release');active=false;used-=sockets;stats.released++;}};
 }};
}
function offlineFactory(clock,{failAt=-1,closed=true}={}){
 const children=[],state={closed};
 return {kind:'OFFLINE',children,state,create({shard,onFatal}){
  if(shard.id===failAt)throw Error('private transport error');
  const feed=new DhanTickFeed({now:()=>clock.t,tokenProvider:()=>{throw Error('TOKEN_PROVIDER_WAS_USED');}});
  feed.open=true;feed.connectionId=1;feed.lastMsgAt=clock.t;
  const messages=[];const socket={readyState:1,send:s=>messages.push(JSON.parse(s)),close:()=>{socket.readyState=3;}};
  feed.ws=socket;
  const child={feed,shard,messages,onFatal,socket,closeAndWait:async()=>{feed.stop();return state.closed;}};
  children.push(child);return child;
 }};
}
function packet(row,t,{ticker=false,oiOnly=false}={}){
 const option=row.kind==='OPTION',code=oiOnly?5:ticker?2:option?8:4,len=oiOnly?12:ticker?16:option?162:50;
 const b=Buffer.alloc(len);b[0]=code;b.writeUInt16LE(len,1);b[3]=option?2:1;b.writeUInt32LE(Number(row.id),4);
 if(oiOnly){b.writeUInt32LE(1000,8);return b;}
 b.writeFloatLE(100,8);b.writeUInt32LE(Math.floor(t/1000),ticker?12:14);
 if(!ticker){b.writeUInt16LE(10,12);b.writeFloatLE(99,18);b.writeUInt32LE(20000,22);}
 if(option&&!ticker){b.writeUInt32LE(1000,34);for(let lv=0;lv<5;lv++){const o=62+lv*20;b.writeUInt32LE(100,o);b.writeUInt32LE(100,o+4);b.writeFloatLE(99-lv*.05,o+12);b.writeFloatLE(101+lv*.05,o+16);}}
 return b;
}
function poolFor(plan,clock,extra={}){
 const factory=extra.transportFactory||offlineFactory(clock),coord=extra.coordinator||coordinator(clock);
 const pool=new DhanReadonlyPool({plan,enabled:true,simulation:true,transportFactory:factory,coordinator:coord,policyProvider:policy,sessionProvider:()=>session(clock.t),now:()=>clock.t,timer:false,...extra});
 return {pool,factory,coord};
}
async function main(){
 const f=fixture(),plan=createPlan(f);
 eq(plan.optionContracts,5000);eq(plan.underlyingIds,218);eq(plan.totalIds,5218);eq(plan.shards.map(x=>x.records.length),[2609,2609]);
 eq(new Set(plan.records.map(x=>x.key)).size,5218);ok(plan.shards.every(s=>s.records.length<=4500));
 const shuffled=createPlan({...f,options:[...f.options].reverse(),underlyings:[...f.underlyings].reverse()});eq(shuffled.digest,plan.digest);
 ok(Object.isFrozen(plan.records[0])&&Object.isFrozen(plan.shards[0].records));
 throws(()=>new DhanReadonlyPool({plan:Object.freeze({...plan})}),'IMMUTABLE_PLAN_REQUIRED');
 throws(()=>createPlan({...f,options:[f.options[0],f.options[0]]}),'DUPLICATE_FEED_ID');
 throws(()=>createPlan({...f,options:[{...f.options[0],strike:'999'}]}),'MASTER_IDENTITY_MISMATCH');
 throws(()=>createPlan({...f,options:[{...f.options[0],instrument:'OPTIDX'}]}),'NSE_STOCK_SCOPE_REQUIRED');
 throws(()=>createPlan({...f,options:[{...f.options[0],exchange:'BSE'}]}),'NSE_STOCK_SCOPE_REQUIRED');
 throws(()=>createPlan({...f,options:[{...f.options[0],lotSize:0}]}),'INVALID_LOT_SIZE');
 throws(()=>createPlan({...f,underlyings:f.underlyings.slice(1)}),'UNDERLYING_IDENTITY_MISSING');
 for(const id of ['001','1e2','-1','4294967296'])throws(()=>securityId(id),'INVALID_SECURITY_ID');
 eq(decimal('00100.25000'),'100.25');
 const inv={verified:true,coordinated:true,scope:'ENTIRE_DHAN_ACCOUNT',observedAt:new Date(T).toISOString(),occupiedSockets:3};
 eq(policyVerdict(plan,policy(),inv,T).ok,true);eq(policyVerdict(plan,policy(),inv,T).totalAccountSockets,5);
 ok(policyVerdict(plan,{...policy(),botMaxConnections:1},inv,T).reasons.includes('PROJECT_SOCKET_BUDGET'));
 ok(policyVerdict(plan,{...policy(),rawGlobalIdBudget:5000},inv,T).reasons.includes('PROJECT_GLOBAL_ID_BUDGET'));
  ok(policyVerdict(plan,{...policy(),primaryReservedIds:4500},inv,T).reasons.includes('PROJECT_PRIMARY_RESERVATION_TOO_SMALL'));
 ok(policyVerdict(plan,policy(),{...inv,occupiedSockets:4},T).reasons.includes('PROVIDER_ACCOUNT_SOCKET_LIMIT'));
 for(const patch of [{verified:false},{coordinated:false},{scope:'THIS_PROCESS_ONLY'},{observedAt:new Date(T-30001).toISOString()},{observedAt:new Date(T+1).toISOString()}])ok(policyVerdict(plan,policy(),{...inv,...patch},T).reasons.includes('ACCOUNT_INVENTORY_UNVERIFIED'));
 eq([...csvRows('A,B\r\n"one,two","a""b"\r\n')],[['A','B'],['one,two','a"b']]);
 throws(()=>[...csvRows('a,"unterminated')],'MASTER_CSV_UNCLOSED_QUOTE');
 throws(()=>parseMaster('wrong,header\nx,y\n',{day:DAY}),'MASTER_HEADER_CHANGED');
  {
   const header='EXCH_ID,SEGMENT,SECURITY_ID,INSTRUMENT,UNDERLYING_SECURITY_ID,UNDERLYING_SYMBOL,LOT_SIZE,SM_EXPIRY_DATE,STRIKE_PRICE,OPTION_TYPE\n';
   const eqRow='NSE,E,1,EQUITY,NA,S000,1,NA,0,NA\n',option='NSE,D,100000,OPTSTK,1,S000,100,2026-11-23,100.00,CE\n';
   const m=parseMaster(header+eqRow+option,{day:DAY});eq(m.records.size,2);eq(m.currentListingVerified,false);
   const chosen=fixtureManifest(m,{day:DAY,count:1});eq(createPlan({...chosen,master:m,day:DAY}).totalIds,2);
   throws(()=>parseMaster(header+eqRow+option+option,{day:DAY}),'MASTER_DUPLICATE_FEED_ID');
   throws(()=>parseMaster(header+'NSE,E\n',{day:DAY}),'MASTER_COLUMN_COUNT');
   const bad=parseMaster(header+eqRow+option.replace('100.00,CE','oops,CE'),{day:DAY});eq(bad.inventory.invalid,1);
   throws(()=>fixtureManifest(bad,{day:DAY,count:1}),'INSUFFICIENT_DISTINCT_OPTIONS');
  }
 const primaryBefore=peek();
 for(const size of [1,10,100,1000,5000]){
  const clock={t:T},p=createPlan(fixture(size)),{pool,factory,coord}=poolFor(p,clock);
  try{
   await pool.start();eq(pool.state,'OBSERVING');
   for(const child of factory.children)child.feed._onMessage(Buffer.concat(child.shard.records.map(r=>packet(r,clock.t))));
   const c=pool.census({includeIds:true});eq(c.planned,size+218);eq(c.totals.subscribed,size+218);eq(c.totals.received,size+218);eq(c.totals.freshTradePrice,size+218);eq(c.totals.freshOiReceipt,size);eq(c.totals.executableDepth,size);
   eq(c.rows.length,size+218);eq(c.simulation,true);eq(c.liveReadiness,'UNPROVEN');
   ok(factory.children.every(x=>x.messages.every(m=>m.InstrumentCount<=100)));
  }finally{await pool.stop();}eq(coord.stats.released,1);
 }
 eq(peek(),primaryBefore);
 // Reconnect one shard: equal numeric connection IDs on other shards never revive it.
 {
  const clock={t:T},{pool,factory,coord}=poolFor(plan,clock);await pool.start();
  try{
   factory.children.forEach(c=>c.feed._onMessage(Buffer.concat(c.shard.records.map(r=>packet(r,clock.t)))));
   const a=factory.children[0],b=factory.children[1];a.feed.connectionId=2;a.feed.sent.clear();a.feed.seen.clear();a.feed._subscribe([...a.feed.wanted.values()]);
   let c=pool.census();eq(c.totals.freshTradePrice,b.shard.records.length);eq(c.totals.oldConnection,a.shard.records.length);
   const option=a.shard.records.find(r=>r.kind==='OPTION');a.feed._onMessage(packet(option,clock.t,{oiOnly:true}));
   c=pool.census();eq(c.totals.freshTradePrice,b.shard.records.length);eq(c.totals.freshOiReceipt,2501);eq(c.totals.executableDepth,2500);
   a.feed._onMessage(packet(option,clock.t,{ticker:true}));c=pool.census();eq(c.totals.freshTradePrice,b.shard.records.length+1);eq(c.totals.executableDepth,2500);
   eq(pool.snapshot(option.key).poolShardId,0);eq(pool.snapshot(option.key).connectionId,2);
   const foreign=b.shard.records[0];a.feed._onMessage(packet(foreign,clock.t));eq(pool.stats.foreignPackets,1);
   let delivered=0;pool.on('tick',()=>{throw Error('consumer callback');});pool.on('tick',()=>delivered++);
   a.feed._onMessage(Buffer.concat([packet(option,clock.t),packet(option,clock.t)]));eq(pool.stats.consumerErrors,2);eq(delivered,2);
   clock.t+=5001;pool.check();eq(pool.census().totals.freshTradePrice,0);
  }finally{await pool.stop();}eq(coord.stats.released,1);
 }
 // Fail closed before factory creation for current project policy / unknown accounts.
 {
  const clock={t:T},x=poolFor(plan,clock,{policyProvider:()=>({primarySockets:1,primaryReservedIds:5000,botMaxConnections:1,rawGlobalIdBudget:5000})});
  await rejects(x.pool.start(),'PROJECT_SOCKET_BUDGET');eq(x.factory.children.length,0);eq(x.coord.stats.acquired,0);
  const y=poolFor(plan,clock,{coordinator:null});await rejects(y.pool.start(),'ACCOUNT_COORDINATOR_REQUIRED');eq(y.factory.children.length,0);
  const disabled=new DhanReadonlyPool({plan});await rejects(disabled.start(),'POOL_DISABLED');
 }
 // Atomic lease rejects the second racing observer; no extra transport can be made.
 {
  const clock={t:T},coord=coordinator(clock),a=poolFor(plan,clock,{coordinator:coord}),b=poolFor(plan,clock,{coordinator:coord});
  const results=await Promise.allSettled([a.pool.start(),b.pool.start()]);eq(results.filter(x=>x.status==='fulfilled').length,1);
  eq(a.factory.children.length+b.factory.children.length,2);await Promise.all([a.pool.stop(),b.pool.stop()]);eq(coord.stats.released,1);
 }
 // Stop while acquiring: no late connection; reserved slots still released once.
 {
  const clock={t:T},base=coordinator(clock);let resolveAcquire,entered;
  const enteredPromise=new Promise(r=>entered=r);
  const c={inventory:base.inventory,acquire:async args=>{entered();return await new Promise(r=>resolveAcquire=async()=>r(await base.acquire(args)));}};
  const x=poolFor(plan,clock,{coordinator:c});const starting=x.pool.start();await enteredPromise;const stopping=x.pool.stop();await resolveAcquire();
  await rejects(starting,'POOL_START_CANCELLED');await stopping;eq(x.factory.children.length,0);eq(base.stats.released,1);
 }
 // Failed construction, retained slots until real close, expiry and provider805.
 {
  const clock={t:T},factory=offlineFactory(clock,{failAt:1}),x=poolFor(plan,clock,{transportFactory:factory});
  await rejects(x.pool.start(),'POOL_START_FAILED');eq(factory.children[0].messages.length,0);eq(x.coord.stats.released,1);
  const y=poolFor(plan,clock,{transportFactory:offlineFactory(clock,{closed:false})});await y.pool.start();await y.pool.stop();eq(y.pool.state,'DRAIN_BLOCKED_SLOTS_RETAINED');eq(y.coord.stats.released,0);
  y.factory.state.closed=true;await y.pool.retryDrain();eq(y.coord.stats.released,1);
  const z=poolFor(plan,clock);await z.pool.start();z.pool.lease.expiresAt=clock.t;z.pool.check();await z.pool.stop();eq(z.pool.state,'STOPPED');eq(z.coord.stats.released,1);
  const q=poolFor(plan,clock);await q.pool.start();q.factory.children[0].feed.stats.lastDisconnect={code:805};q.pool.check();await q.pool.stop();eq(q.pool.reason,'ACCOUNT_CONNECTION_LIMIT');eq(q.coord.stats.released,1);
 }
  // An injected factory cannot turn the existing primary into an observer shard.
  {
   const clock={t:T},primary={},coord=coordinator(clock);let closed=0;
   const factory={kind:'OFFLINE',create:()=>({feed:primary,closeAndWait:async()=>{closed++;return true;}})};
   const x=poolFor(plan,clock,{primaryFeed:primary,coordinator:coord,transportFactory:factory});
   await rejects(x.pool.start(),'PRIMARY_TRANSPORT_FORBIDDEN');eq(closed,0);eq(coord.stats.released,1);
   const y=new DhanReadonlyPool({plan,enabled:true,simulation:false,now:()=>clock.t,sessionProvider:()=>session(clock.t)});
   await rejects(y.start(),'CURRENT_MASTER_UNVERIFIED');
  }
  // Packet work never invokes filesystem-backed policy/calendar providers.
  {
   const clock={t:T};let policies=0,sessions=0;
   const x=poolFor(plan,clock,{policyProvider:()=>{policies++;return policy();},sessionProvider:()=>{sessions++;return session(clock.t);}});
   await x.pool.start();const counts=[policies,sessions];
   for(const child of x.factory.children)child.feed._onMessage(Buffer.concat(child.shard.records.map(r=>packet(r,clock.t))));
   eq(x.pool.census().totals.freshTradePrice,5218);eq([policies,sessions],counts);
   clock.t+=1600;eq(x.pool.snapshot(plan.records[0].key),null);x.pool.check();ok(x.pool.snapshot(plan.records[0].key));
   await x.pool.stop();
  }
 await transportTests();
 console.log(JSON.stringify({status:'PASS',assertions:n,scope:'Offline pool planning/admission/binary census/reconnect/lease/races/transport',orders:0,realSockets:0,primaryModified:false}));
}
async function transportTests(){
 const saved=process.env.DHAN_CLIENT_CODE;process.env.DHAN_CLIENT_CODE='OFFLINE_POOL_FIXTURE';
 const clock={t:T},sockets=[];let fatal=0,allow=true;
 class FakeWS extends EventEmitter {
  constructor(){super();this.readyState=0;this.messages=[];this.autoClose=true;sockets.push(this);}
  open(){this.readyState=1;this.emit('open');}
  send(text){this.messages.push({at:clock.t,data:JSON.parse(text)});}
  ping(){}
  close(){if(this.autoClose)this.finish();}
  finish(){this.readyState=3;this.emit('close',1000,Buffer.alloc(0));}
 }
 try{
  const factory=liveFactory({WebSocketImpl:FakeWS,tokenProvider:async()=>({ok:true,token:'FAKE_ONLY'}),now:()=>clock.t,autoPace:false,closeTimeoutMs:1});
  const a=factory.create({guard:()=>allow,onFatal:()=>fatal++,now:()=>clock.t}),b=factory.create({guard:()=>allow,onFatal:()=>fatal++,now:()=>clock.t});
  a.feed.want('NSE_FNO',Array.from({length:220},(_,i)=>i+100));b.feed.want('NSE_EQ',[1,2]);
  await new Promise(r=>setImmediate(r));eq(sockets.length,2);sockets.forEach(s=>s.open());
  eq(factory.pacer.pump(),true);eq(factory.pacer.pump(),false);clock.t+=1000;eq(factory.pacer.pump(),true);clock.t+=1000;eq(factory.pacer.pump(),true);clock.t+=1000;eq(factory.pacer.pump(),true);
  eq(a.feed.sent.size,220);eq(b.feed.sent.size,2);ok(sockets.every(s=>s.messages.every(m=>m.data.InstrumentCount<=100)));
  const all=sockets.flatMap(s=>s.messages).sort((a,b)=>a.at-b.at);ok(all.every((x,i)=>i===0||x.at-all[i-1].at>=1000));
  sockets[0].autoClose=false;eq(await a.closeAndWait(),false);sockets[0].finish();eq(await a.closeAndWait(),true);eq(await b.closeAndWait(),true);
  // Guard changes while awaiting a token: no socket may appear afterward.
  let resolveToken;const delayed=liveFactory({WebSocketImpl:FakeWS,tokenProvider:()=>new Promise(r=>resolveToken=r),now:()=>clock.t,autoPace:false,closeTimeoutMs:1});
  const child=delayed.create({guard:()=>allow,onFatal:()=>fatal++,now:()=>clock.t});child.feed.want('NSE_EQ',[3]);const before=sockets.length;
  await child.closeAndWait();resolveToken({ok:true,token:'FAKE_ONLY'});await new Promise(r=>setImmediate(r));eq(sockets.length,before);
  // Reconnect invalidates queued jobs from the previous socket epoch.
  const reconnect=factory.create({guard:()=>allow,onFatal:()=>fatal++,now:()=>clock.t});reconnect.feed.want('NSE_FNO',Array.from({length:220},(_,i)=>i+500));
  await new Promise(r=>setImmediate(r));const old=sockets.at(-1);old.open();clock.t+=1000;factory.pacer.pump();eq(reconnect.feed.sent.size,100);
  old.finish();await reconnect.feed._connect();await new Promise(r=>setImmediate(r));const replacement=sockets.at(-1);replacement.open();eq(reconnect.feed.connectionId,2);
  while(factory.pacer.queue.length){clock.t+=1000;factory.pacer.pump();}eq(reconnect.feed.sent.size,220);eq(old.messages.length,1);eq(replacement.messages.length,3);
  const disconnect=Buffer.alloc(10);disconnect[0]=50;disconnect.writeUInt16LE(10,1);disconnect.writeUInt16LE(805,8);
  replacement.emit('message',disconnect);eq(fatal,1);eq(reconnect.feed.poolAllowed(),false);await reconnect.closeAndWait();eq(reconnect.feed.retryTimer,null);
  throws(()=>new SubscriptionPacer({gapMs:100}),'INVALID_PACER_LIMIT');
 }finally{if(saved===undefined)delete process.env.DHAN_CLIENT_CODE;else process.env.DHAN_CLIENT_CODE=saved;}
}
const priorFeed=process.env.DHAN_WS_FEED;process.env.DHAN_WS_FEED='1';
main().catch(e=>{console.error(e.stack);process.exitCode=1;}).finally(()=>{if(priorFeed===undefined)delete process.env.DHAN_WS_FEED;else process.env.DHAN_WS_FEED=priorFeed;});
