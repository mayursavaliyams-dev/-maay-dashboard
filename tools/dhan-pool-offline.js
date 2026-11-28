'use strict';
// Offline acceptance only: cached identities + simulated binary prices + fake sockets.
const fs=require('fs'),path=require('path'),assert=require('assert');
const {EventEmitter}=require('events');
const {performance}=require('perf_hooks');
const {loadCachedMaster,fixtureManifest}=require('../dhan-readonly-pool-master');
const {createPlan,policyVerdict,validDay}=require('../dhan-readonly-pool-plan');
const {DhanReadonlyPool,defaultPolicy}=require('../dhan-readonly-pool');
const {liveFactory}=require('../dhan-readonly-pool-transport');
function binary(row,now){
  const option=row.kind==='OPTION',buf=Buffer.alloc(option?162:50);
  buf[0]=option?8:4;buf.writeUInt16LE(buf.length,1);buf[3]=option?2:1;buf.writeUInt32LE(Number(row.id),4);
  buf.writeFloatLE(100,8);buf.writeUInt16LE(1,12);buf.writeUInt32LE(Math.floor(now/1000),14);buf.writeFloatLE(100,18);buf.writeUInt32LE(10000,22);
  if(option){buf.writeUInt32LE(1000,34);for(let i=0;i<5;i++){const o=62+i*20;buf.writeUInt32LE(100,o);buf.writeUInt32LE(100,o+4);buf.writeFloatLE(99.5-i*.05,o+12);buf.writeFloatLE(100.5+i*.05,o+16);}}
  return buf;
}
async function runOffline({masterFile=path.join(__dirname,'..','data','dhan','api-scrip-master-detailed.csv'),day=new Date(Date.now()+330*60000).toISOString().slice(0,10)}={}){
  if(!validDay(day)||path.extname(fs.realpathSync(masterFile)).toLowerCase()!=='.csv')throw Error('PUBLIC_MASTER_CSV_REQUIRED');
  const began=performance.now(),master=loadCachedMaster(masterFile,{day});const parsedMs=performance.now()-began;
  const stages=[];let totalWireSends=0,networkAttempts=0;
  const priorClient=process.env.DHAN_CLIENT_CODE,priorFeed=process.env.DHAN_WS_FEED;
  process.env.DHAN_CLIENT_CODE='OFFLINE_POOL_FIXTURE';process.env.DHAN_WS_FEED='1';
  try{
    for(const optionCount of [1,10,100,1000,5000]){
      const started=performance.now(),manifest=fixtureManifest(master,{day,count:optionCount}),plan=createPlan({...manifest,master,day});
      const clock={now:Date.parse(day+'T14:30:00+05:30')},sockets=[];let releases=0;
      class OfflineSocket extends EventEmitter{
        constructor(){super();this.readyState=0;this.sent=[];sockets.push(this);queueMicrotask(()=>{this.readyState=1;this.emit('open');});}
        send(text){this.sent.push({at:clock.now,message:JSON.parse(text)});totalWireSends++;}
        ping(){}
        close(){this.readyState=3;this.emit('close',1000,Buffer.alloc(0));}
      }
      // This factory is explicitly OFFLINE; its WebSocket implementation is an
      // EventEmitter with no network code. No real token provider is used.
      const adapter=liveFactory({WebSocketImpl:OfflineSocket,tokenProvider:async()=>({ok:true,token:'OFFLINE_FAKE_TOKEN'}),now:()=>clock.now,autoPace:false});
      const factory={kind:'OFFLINE',create:adapter.create};
      const inventory=()=>({verified:true,coordinated:true,scope:'ENTIRE_DHAN_ACCOUNT',observedAt:new Date(clock.now).toISOString(),occupiedSockets:3});
      const coordinator={inventory:async()=>inventory(),acquire:async({sockets})=>({scope:'ENTIRE_DHAN_ACCOUNT',exclusive:true,sockets,
        expiresAt:clock.now+3600000,inventoryBefore:inventory(),assertActive:()=>true,release:async()=>{releases++;}})};
      const pool=new DhanReadonlyPool({plan,enabled:true,simulation:true,transportFactory:factory,coordinator,
        policyProvider:()=>({primarySockets:1,primaryReservedIds:5000,botMaxConnections:3,rawGlobalIdBudget:15000}),
        sessionProvider:()=>({at:new Date(clock.now).toISOString(),calendarKnown:true,timingsKnown:true,segment:'NSE_FNO',tradingDay:true,day,open:true,phase:'CONTINUOUS',openAt:day+'T14:20:00+05:30',closeAt:day+'T15:40:00+05:30'}),now:()=>clock.now,timer:false});
      let census,messageCount=0,maxMessageIds=0,queueInitially=0;
      try{
        await pool.start();await new Promise(resolve=>setImmediate(resolve));queueInitially=adapter.pacer.queue.length;
        let iterations=0;
        while(adapter.pacer.queue.length){if(iterations++>200)throw Error('OFFLINE_QUEUE_DID_NOT_DRAIN');pool.check();adapter.pacer.pump();clock.now+=1000;}
        pool.check();
        for(const child of pool.transports){
          const shard=plan.shards.find(s=>s.id===child.id);
          child.transport.feed.ws.emit('message',Buffer.concat(shard.records.map(r=>binary(r,clock.now))));
        }
        census=pool.census();assert.equal(census.state,'OBSERVED_COUNTS');
        for(const field of ['wanted','subscribed','received','freshTradePrice'])assert.equal(census.totals[field],plan.totalIds);
        assert.equal(census.totals.freshOiReceipt,optionCount);assert.equal(census.totals.executableDepth,optionCount);
        const messages=sockets.flatMap(s=>s.sent).sort((a,b)=>a.at-b.at);
        assert(messages.every((m,i)=>m.message.InstrumentCount<=100&&(!i||m.at-messages[i-1].at>=1000)));
        messageCount=messages.length;maxMessageIds=Math.max(...messages.map(m=>m.message.InstrumentCount));
      }finally{await pool.stop();}
      assert.equal(releases,1);assert(sockets.every(s=>s.readyState===3));
      const actualPolicy=defaultPolicy();
      stages.push({optionContracts:optionCount,underlyingIds:plan.underlyingIds,distinctPlannedIds:plan.totalIds,shardSizes:plan.shards.map(s=>s.records.length),
        identityMatchedToCachedMaster:true,masterCurrentListingVerified:false,simulationOnly:true,syntheticQuality:census.totals,
        queuedMessages:queueInitially,messageCount,maxMessageIds,fakeSocketsCreated:sockets.length,simulatedPacerElapsedSec:(clock.now-Date.parse(day+'T14:30:00+05:30'))/1000,
        configuredProjectGate:policyVerdict(plan,actualPolicy,null,Date.now()),
        elapsedMs:Math.round(performance.now()-started),processRssMiB:Math.round(process.memoryUsage().rss/1024/1024),leasesReleased:releases});
    }
  }finally{if(priorClient===undefined)delete process.env.DHAN_CLIENT_CODE;else process.env.DHAN_CLIENT_CODE=priorClient;
    if(priorFeed===undefined)delete process.env.DHAN_WS_FEED;else process.env.DHAN_WS_FEED=priorFeed;}
  return {version:'dhan-pool-offline-acceptance-v1',at:new Date().toISOString(),day,mode:'OFFLINE_CACHED_IDENTITY_AND_SIMULATED_BINARY_REPLAY',
    master:{source:master.source,sha256:master.sha256,mtime:master.mtime,inventory:master.inventory,currentListingVerified:false},stages,
    elapsedMs:Math.round(performance.now()-began),parseMs:Math.round(parsedMs),syntheticSubscriptionMessages:totalWireSends,
    policyUsedForSimulation:'FIXTURE_ONLY: three bot sockets, raw global budget15000; live configuration was not changed',
    accountEvidence:'SIMULATED_GLOBAL_COORDINATOR; actual other account sockets UNVERIFIED',
    networkAttempts,orders:0,primaryFeedTouched:false,liveCapacityVerified:false,liveFreshnessVerified:false};
}
async function cli(args=process.argv.slice(2)){
 const options={};for(let i=0;i<args.length;i+=2){const key={'--master':'masterFile','--day':'day','--out':'out'}[args[i]];
  if(!key||args[i+1]==null||args[i+1].startsWith('--')||Object.hasOwn(options,key))throw Error('INVALID_OFFLINE_OPTIONS');options[key]=args[i+1];}
 const result=await runOffline(options),text=JSON.stringify(result,null,2)+'\n';
 if(options.out)fs.writeFileSync(options.out,text,{encoding:'utf8',flag:'wx'});process.stdout.write(text);
}
if(require.main===module)cli().catch(()=>{process.stderr.write('Offline pool test failed; check public master, options and new output path.\n');process.exitCode=1;});
module.exports={runOffline,cli};
