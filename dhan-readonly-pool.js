'use strict';
const {EventEmitter}=require('events');
const {LIMITS,policyVerdict,isPlan}=require('./dhan-readonly-pool-plan');
const quality=require('./feed-quality');
const error=code=>Object.assign(new Error(code),{code});
function defaultPolicy(){
  const c=require('./option-config').load();
  return {primarySockets:1,primaryReservedIds:LIMITS.idsPerSocket,
    botMaxConnections:c.data.ws_max_connections_this_bot,rawGlobalIdBudget:c.data.ws_instrument_budget};
}
function defaultSession(now){return require('./market-calendar').sessionAt(now,{segment:'NSE_FNO'});}
function allowedSession(s,plan,now){
  const at=typeof s?.at==='string'?Date.parse(s.at):NaN;
  const open=typeof s?.openAt==='string'?Date.parse(s.openAt):NaN,close=typeof s?.closeAt==='string'?Date.parse(s.closeAt):NaN;
  return s?.calendarKnown===true&&s.timingsKnown===true&&s.segment==='NSE_FNO'&&s.tradingDay===true
    &&s.day===plan.day&&Number.isFinite(at)&&at<=now&&now-at<=20000
    &&Number.isFinite(open)&&Number.isFinite(close)&&close>open&&now<close
    &&(s.open===true&&s.phase==='CONTINUOUS'&&now>=open||s.open===false&&s.phase==='PREOPEN'&&now<open);
}
class DhanReadonlyPool extends EventEmitter {
  constructor({plan,enabled=false,simulation=false,transportFactory,coordinator,primaryFeed,policyProvider=defaultPolicy,sessionProvider=defaultSession,now=Date.now,timer=true}={}){
    super();
    if(!isPlan(plan))throw error('IMMUTABLE_PLAN_REQUIRED');
    this.plan=plan;this.enabled=enabled===true;this.simulation=simulation===true;this.now=now;
    this.policyProvider=policyProvider;this.sessionProvider=sessionProvider;this.coordinator=coordinator;
    this.primaryFeed=primaryFeed;
    this.factory=transportFactory||require('./dhan-readonly-pool-transport').liveFactory();
    if(this.simulation&&this.factory.kind!=='OFFLINE')throw error('SIMULATION_REQUIRES_OFFLINE_TRANSPORT');
    if(!this.simulation&&this.factory.kind!=='LIVE')throw error('LIVE_TRANSPORT_REQUIRED');
    this.owner=new Map(plan.shards.flatMap(s=>s.records.map(r=>[r.key,s.id])));
    this.records=new Map(plan.records.map(r=>[r.key,r]));
    this.transports=[];this.lease=null;this.state=this.enabled?'STANDBY':'DISABLED';this.reason=null;
    this.running=false;this.allowTimer=timer;this.timer=null;this.lastTouch=0;this.stopPromise=null;
    this.cancelled=false;this.activation=null;
    this.gate={allowed:false,at:0,until:0};
    this.stats={consumerErrors:0,foreignPackets:0,starts:0,stops:0};
  }
  _emit(name,value){for(const listener of this.rawListeners(name)){try{listener.call(this,value);}catch(_){this.stats.consumerErrors++;}}}
  _sessionAllowed(){try{return allowedSession(this.sessionProvider(this.now()),this.plan,this.now());}catch(_){return false;}}
  _listingAllowed(){
    if(this.simulation)return true;
    const m=this.plan.master,at=typeof m.verifiedAt==='string'?Date.parse(m.verifiedAt):NaN;
    return m.source==='VERIFIED_DHAN_MASTER'&&m.currentListingVerified===true&&m.day===this.plan.day
      &&Number.isFinite(at)&&at<=this.now()&&this.now()-at<=24*3600e3
      &&new Date(at+330*60000).toISOString().slice(0,10)===this.plan.day;
  }
  _leaseActive(){
    try{return this.lease?.scope==='ENTIRE_DHAN_ACCOUNT'&&this.lease.exclusive===true
      &&this.lease.sockets===this.plan.shards.length&&Number.isFinite(this.lease.expiresAt)
      &&this.lease.expiresAt>this.now()&&this.lease.assertActive(this.now())===true;}catch(_){return false;}
  }
  _refreshGate(){
    const now=this.now();let allowed=false,until=now,reason='POOL_GATE_UNVERIFIED';
    try{
      const s=this.sessionProvider(now),p=policyVerdict(this.plan,this.policyProvider(),this.lease?.inventoryBefore,now);
      const project=p.reasons.find(x=>x.startsWith('PROJECT_')||x==='SHARD_ID_BUDGET');
      reason=!allowedSession(s,this.plan,now)?'SESSION_UNVERIFIED_OR_CLOSED':!this._listingAllowed()?'CURRENT_MASTER_UNVERIFIED':project||null;
      allowed=reason==null;
      if(allowed)until=Math.min(now+1500,Date.parse(s.closeAt));
    }catch(_){}
    this.gate={allowed,at:now,until,reason};return allowed;
  }
  // No filesystem/calendar calls on a packet or paced-send path. The short gate
  // is refreshed by the controller and synchronously before every connection.
  guard(){const now=this.now();return this.running&&this._leaseActive()&&this.gate.allowed&&now>=this.gate.at&&now<this.gate.until;}
  async start(){
    if(!this.enabled)throw error('POOL_DISABLED');
    if(this.state!=='STANDBY')throw error('POOL_START_ONCE');
    this.state='CHECKING';
    this.activation=this._activate();
    try {
      await this.activation;return this.status();
    }catch(e){
      this.reason=typeof e.code==='string'&&/^[A-Z_]{1,64}$/.test(e.code)?e.code:'POOL_START_FAILED';
      await this.stop(this.reason);throw error(this.reason);
    }
  }
  _continueStart(){if(this.cancelled)throw error('POOL_START_CANCELLED');}
  async _activate(){
      if(!this._sessionAllowed())throw error('SESSION_UNVERIFIED_OR_CLOSED');
      if(!this._listingAllowed())throw error('CURRENT_MASTER_UNVERIFIED');
      if(!this.coordinator||typeof this.coordinator.inventory!=='function'||typeof this.coordinator.acquire!=='function')throw error('ACCOUNT_COORDINATOR_REQUIRED');
      const policy=this.policyProvider(),inventory=await this.coordinator.inventory();
      this._continueStart();
      const verdict=policyVerdict(this.plan,policy,inventory,this.now());
      if(!verdict.ok)throw error(verdict.reasons[0]);
      this.lease=await this.coordinator.acquire({poolDigest:this.plan.digest,sockets:this.plan.shards.length,providerLimit:LIMITS.accountSockets});
      this._continueStart();
      if(!this._leaseActive())throw error('EXCLUSIVE_ACCOUNT_LEASE_REQUIRED');
      const confirmed=policyVerdict(this.plan,this.policyProvider(),this.lease.inventoryBefore,this.now());
      if(!confirmed.ok)throw error(confirmed.reasons[0]);
      this._refreshGate();this.running=true;
      if(!this.guard())throw error('START_GUARD_CHANGED');
      // Reserve all slots and construct all children before asking any child to connect.
      for(const shard of this.plan.shards){
        const transport=this.factory.create({shard,now:this.now,guard:()=>this.guard(),connectGuard:()=>{this._refreshGate();return this.guard();},onFatal:()=>{void this.stop('ACCOUNT_OR_TRANSPORT_BLOCK');}});
        const sharedPrimary=require('./dhan-tick-feed').peek();
        if(transport?.feed&&(transport.feed===sharedPrimary||transport.feed===this.primaryFeed))throw error('PRIMARY_TRANSPORT_FORBIDDEN');
        if(this.transports.some(x=>x.transport.feed===transport?.feed))throw error('DUPLICATE_SHARD_TRANSPORT');
        if(!transport?.feed||typeof transport.closeAndWait!=='function'||typeof transport.feed.want!=='function')throw error('INVALID_POOL_TRANSPORT');
        this.transports.push({id:shard.id,transport});
        transport.feed.on('tick',key=>this._packet(shard.id,key));
      }
      if(!this.guard())throw error('START_GUARD_CHANGED');
      this._touch();this._continueStart();this.state='OBSERVING';this.stats.starts++;
      if(this.allowTimer){this.timer=setInterval(()=>this.check(),1000);this.timer.unref?.();}
  }
  _touch(){
    if(!this.guard())throw error('POOL_GUARD_INVALID');
    for(const shard of this.plan.shards){
      const feed=this.transports.find(x=>x.id===shard.id)?.transport.feed;
      if(!feed)throw error('SHARD_MISSING');
      const groups=new Map();for(const r of shard.records){if(!groups.has(r.segment))groups.set(r.segment,[]);groups.get(r.segment).push(r.id);}
      for(const [seg,ids]of groups){if(!this.guard())throw error('POOL_GUARD_INVALID');feed.want(seg,ids);}
    }
    this.lastTouch=this.now();
  }
  check(){
    if(!this.running)return;
    try{
      this._refreshGate();
      if(!this.guard()){void this.stop(this.gate.reason||'ACCOUNT_LEASE_EXPIRED');return;}
      const verdict=policyVerdict(this.plan,this.policyProvider(),this.lease.inventoryBefore,this.now());
      // The renewable lease covers current account occupancy; evaluate the current
      // project policy independently of the inventory's historical reservation time.
      if(verdict.reasons.some(x=>x.startsWith('PROJECT_')||x==='SHARD_ID_BUDGET')){void this.stop('PROJECT_POLICY_CHANGED');return;}
      if(this.transports.some(x=>x.transport.feed.stats?.lastDisconnect?.code===805)){void this.stop('ACCOUNT_CONNECTION_LIMIT');return;}
      if(this.now()-this.lastTouch>=60000)this._touch();
    }catch(_){void this.stop('POOL_CHECK_FAILED');}
  }
  _packet(shardId,key){
    try{
    if(!this.running||this.owner.get(key)!==shardId){this.stats.foreignPackets++;return;}
    const snapshot=this.snapshot(key);
    if(snapshot)this._emit('tick',{key,shardId,planDigest:this.plan.digest,simulation:this.simulation,snapshot});
    }catch(_){this.stats.consumerErrors++;}
  }
  snapshot(key){
    if(!this.running||!this.guard())return null;
    const shardId=this.owner.get(key);if(shardId==null)return null;
    const child=this.transports.find(x=>x.id===shardId)?.transport.feed;if(!child?.snapshot)return null;
    const record=this.records.get(key);
    const q=child.snapshot(record.segment,record.id,this.now());
    return q?{...q,poolShardId:shardId,planDigest:this.plan.digest,identity:record,simulation:this.simulation}:null;
  }
  census({includeIds=false,ageMs=5000}={}){
    const now=this.now();const fields=['wanted','subscribed','received','recentPriceReceipt','freshTradePrice','freshOiReceipt','executableDepth','missingExchangeTime','staleExchangeTime','oldConnection'];
    const totals=Object.fromEntries(fields.map(x=>[x,0]));const shards=[],issues=[];const rows=[];
    for(const shard of this.plan.shards){
      const feed=this.transports.find(x=>x.id===shard.id)?.transport.feed;
      const q=quality.summarize(feed,now,{ageMs});
      if(!q){issues.push('SHARD_CENSUS_UNAVAILABLE');shards.push({id:shard.id,planned:shard.records.length,quality:null});continue;}
      if(feed.wanted.size!==shard.records.length||shard.records.some(r=>!feed.wanted.has(r.key)))issues.push('SHARD_WANTED_SET_MISMATCH');
      for(const f of fields)totals[f]+=q[f];
      shards.push({id:shard.id,connectionId:feed.connectionId,planned:shard.records.length,quality:q});
      if(includeIds)for(const r of shard.records){
        const last=feed.last.get(r.key),receipt=last?.priceAt,exchange=last?.ltt*1000;
        const age=t=>Number.isFinite(t)&&t>0&&t<=now?now-t:null;
        rows.push({key:r.key,kind:r.kind,shardId:shard.id,connectionId:feed.connectionId,connectionFresh:q.socketConnected,subscribed:feed.sent.has(r.key),
          currentPrice:last?.priceConnection===feed.connectionId,priceReceiptAgeMs:age(receipt),exchangeTradeAgeMs:age(exchange)});
      }
    }
    const valid=this.guard()&&issues.length===0&&shards.length===this.plan.shards.length;
    return {asOf:new Date(now).toISOString(),state:valid?'OBSERVED_COUNTS':'UNVERIFIED',simulation:this.simulation,
      planned:this.plan.totalIds,totals:valid?totals:null,shards,issues,rows:includeIds?rows:undefined,
      liveReadiness:'UNPROVEN',note:'Subscription means messages sent, not provider acknowledgment. OI/depth use receipt times. Per-shard connection provenance is never merged into a single connectionId.'};
  }
  status(){return {version:'dhan-readonly-pool-v1',state:this.state,reason:this.reason,simulation:this.simulation,planDigest:this.plan.digest,
    plannedOptions:this.plan.optionContracts,plannedUnderlyings:this.plan.underlyingIds,plannedIds:this.plan.totalIds,
    poolSockets:this.plan.shards.length,leaseActive:this._leaseActive(),primaryTouched:false,stats:{...this.stats},liveReadiness:'UNPROVEN'};}
  async _drain(){
    const closed=await Promise.all(this.transports.map(async x=>{try{return await x.transport.closeAndWait();}catch(_){return false;}}));
    if(closed.some(x=>x!==true)){this.state='DRAIN_BLOCKED_SLOTS_RETAINED';return this.status();}
    if(this.lease){try{await this.lease.release({closed:true});}catch(_){this.state='LEASE_RELEASE_UNCONFIRMED';return this.status();}}
    this.lease=null;this.state='STOPPED';return this.status();
  }
  stop(reason='STOP_REQUESTED'){
    if(this.stopPromise)return this.stopPromise;
    this.cancelled=true;this.running=false;this.reason=this.reason||reason;clearInterval(this.timer);this.timer=null;this.state='STOPPING';this.stats.stops++;
    this.stopPromise=(async()=>{if(this.activation)await this.activation.catch(()=>{});return this._drain();})();return this.stopPromise;
  }
  retryDrain(){
    if(!['DRAIN_BLOCKED_SLOTS_RETAINED','LEASE_RELEASE_UNCONFIRMED'].includes(this.state))throw error('NO_PENDING_DRAIN');
    this.stopPromise=this._drain();return this.stopPromise;
  }
}
module.exports={DhanReadonlyPool,defaultPolicy,allowedSession};
