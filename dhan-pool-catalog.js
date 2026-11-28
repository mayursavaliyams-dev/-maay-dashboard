'use strict';
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const {parseMaster,fixtureManifest}=require('./dhan-readonly-pool-master');
const {createPlan,policyVerdict}=require('./dhan-readonly-pool-plan');
const SOURCE='https://images.dhan.co/api-data/api-scrip-master-detailed.csv';
const day=t=>new Date(t+330*60000).toISOString().slice(0,10);
const fail=code=>{throw Object.assign(new Error(code),{code});};
const stages=Object.freeze([1,10,100,1000,5000]);
class PoolCatalog {
  constructor({root=__dirname,now=Date.now}={}){this.root=path.resolve(root);this.now=now;this.master=null;this.stat=null;this.digest=null;this.receiptKey=null;this.plans=new Map();this.cacheDay=null;}
  receipt(){
    const folder=path.join(this.root,'data','dhan-pool','catalog'),receipt=path.join(folder,'current.json');
    let value;
    try{if(fs.statSync(receipt).size>16384)fail('CATALOG_RECEIPT_INVALID');value=JSON.parse(fs.readFileSync(receipt,'utf8'));}
    catch(e){if(e.code==='ENOENT')fail('CATALOG_MISSING');fail('CATALOG_RECEIPT_INVALID');}
    const fetched=Date.parse(value.fetchedAt),http=Date.parse(value.httpDate),modified=Date.parse(value.lastModified);
    if(value.version!=='dhan-pool-catalog-v1'||value.source!==SOURCE||value.publicUnauthenticated!==true
      ||!/^[a-f0-9]{64}$/.test(value.sha256||'')||!Number.isSafeInteger(value.bytes)||value.bytes<1||value.bytes>64*1024*1024
      ||!Number.isFinite(fetched)||fetched>this.now()+1000||!Number.isFinite(http)||Math.abs(http-fetched)>300000
      ||!Number.isFinite(modified)||modified>fetched+300000)fail('CATALOG_RECEIPT_INVALID');
    const file=path.join(folder,'snapshots',value.sha256+'.csv');
    if(value.sha256!==this.digest){this.master=null;this.stat=null;this.plans.clear();this.digest=value.sha256;}
    const receiptKey=value.sha256+'|'+value.fetchedAt;
    if(receiptKey!==this.receiptKey){this.plans.clear();this.receiptKey=receiptKey;}
    let stat;try{stat=fs.statSync(file);}catch(_){fail('CATALOG_SNAPSHOT_MISSING');}
    if(stat.size!==value.bytes)fail('CATALOG_SIZE_MISMATCH');
    const unchanged=this.stat&&this.stat.size===stat.size&&this.stat.mtimeMs===stat.mtimeMs;
    if(!unchanged&&this.master){this.master=null;this.stat=null;this.plans.clear();}
    return {file,stat,meta:{source:SOURCE,sha256:value.sha256,bytes:value.bytes,fetchedAt:new Date(fetched).toISOString(),
      httpDate:new Date(http).toISOString(),lastModified:new Date(modified).toISOString(),retrievedDayIST:day(fetched),
      retrievedToday:day(fetched)===day(this.now()),catalogFileVerified:!!this.master&&!!unchanged,liveIdentityVerified:false}};
  }
  status(){
    try{const {meta}=this.receipt();return {state:meta.catalogFileVerified?'VERIFIED_PUBLISHED_SNAPSHOT':'RECEIPT_AVAILABLE',...meta,
      currentBrokerMasterVerified:meta.catalogFileVerified&&meta.retrievedToday,liveIdentityVerified:false};}
    catch(e){return {state:'UNVERIFIED',reason:/^[A-Z_]{1,64}$/.test(e.code||'')?e.code:'CATALOG_UNAVAILABLE',currentBrokerMasterVerified:false,liveIdentityVerified:false};}
  }
  _master(){
    const {file,stat,meta}=this.receipt(),today=day(this.now());
    if(!this.master){
      let bytes,after;try{bytes=fs.readFileSync(file);after=fs.statSync(file);}catch(_){fail('CATALOG_SNAPSHOT_READ_FAILED');}
      if(bytes.length!==meta.bytes||stat.size!==after.size||stat.mtimeMs!==after.mtimeMs)fail('CATALOG_CHANGED_DURING_READ');
      if(crypto.createHash('sha256').update(bytes).digest('hex')!==meta.sha256)fail('CATALOG_HASH_MISMATCH');
      let m;try{m=parseMaster(bytes.toString('utf8'),{day:today,sha256:meta.sha256,mtime:after.mtime.toISOString()});}catch(_){fail('CATALOG_SCHEMA_OR_READ_FAILED');}
      if(m.inventory.invalid!==0)fail('CATALOG_INVALID_IDENTITIES');
      this.master=m;this.stat={size:stat.size,mtimeMs:stat.mtimeMs};
    }
    this.master.source='VERIFIED_DHAN_MASTER';this.master.day=meta.retrievedDayIST;
    this.master.verifiedAt=meta.fetchedAt;this.master.currentListingVerified=meta.retrievedToday;
    if(this.cacheDay!==today){this.plans.clear();this.cacheDay=today;}
    return {master:this.master,meta:{...meta,catalogFileVerified:true,currentBrokerMasterVerified:meta.retrievedToday,liveIdentityVerified:false},today};
  }
  plan(stage=5000){
    if(!stages.includes(stage))fail('INVALID_PLAN_STAGE');
    const {master,meta,today}=this._master();
    let plan=this.plans.get(stage);
    if(!plan){const manifest=fixtureManifest(master,{day:today,count:stage});plan=createPlan({...manifest,master,day:today});this.plans.set(stage,plan);}
    let data;try{data=JSON.parse(fs.readFileSync(path.join(this.root,'config','option-system.json'),'utf8')).data;}catch(_){data={};}
    const policy={primarySockets:1,primaryReservedIds:5000,botMaxConnections:data.ws_max_connections_this_bot,rawGlobalIdBudget:data.ws_instrument_budget};
    const gate=policyVerdict(plan,policy,null,this.now());
    return {plan,summary:{mode:'PASSIVE_NO_NETWORK',state:'PLANNED_NOT_ACTIVATED',stage,planDigest:plan.digest,day:today,
      optionContracts:plan.optionContracts,underlyingIds:plan.underlyingIds,totalIds:plan.totalIds,shardSizes:plan.shards.map(s=>s.records.length),
      selection:'DETERMINISTIC_IDENTITY_PLAN_NOT_LIQUIDITY_OR_TRADING_SELECTION',catalog:meta,policy:gate,
      accountInventory:'UNVERIFIED',activated:false,subscribed:null,received:null,fresh:null,liveReadiness:'UNPROVEN'}};
  }
  manifest({stage=5000,offset=0,limit=100}={}){
    if(!Number.isInteger(offset)||offset<0||offset>6000||!Number.isInteger(limit)||limit<1||limit>100)fail('INVALID_MANIFEST_PAGE');
    const {plan,summary}=this.plan(stage);
    return {mode:'PASSIVE_NO_NETWORK',planDigest:plan.digest,masterSha256:plan.master.sha256,total:plan.totalIds,offset,limit,
      rows:plan.records.slice(offset,offset+limit),catalog:summary.catalog,activated:false,liveIdentityVerified:false};
  }
}
module.exports={PoolCatalog,SOURCE,stages};
