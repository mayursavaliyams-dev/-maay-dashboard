'use strict';
// Pure planning. Never opens a socket, reads credentials or changes the primary feed.
const crypto = require('crypto');
const LIMITS = Object.freeze({accountSockets:5, idsPerSocket:5000, idsPerMessage:100, softIdsPerSocket:4500, maxPoolSockets:2});
const plans=new WeakSet();
const fail = code => { throw Object.assign(new Error(code), {code}); };
const integer = (value,min,max,code) => Number.isSafeInteger(value) && value>=min && value<=max ? value : fail(code);
function securityId(value) {
  const text=String(value);
  if(!/^[1-9]\d*$/.test(text) || !Number.isSafeInteger(Number(text)) || Number(text)>4294967295) fail('INVALID_SECURITY_ID');
  return text;
}
function decimal(value) {
  const text=String(value);
  if(!/^\d+(?:\.\d+)?$/.test(text) || !Number.isFinite(Number(text)) || Number(text)<=0) fail('INVALID_STRIKE');
  const [whole,fraction='']=text.split('.');
  const a=whole.replace(/^0+(?=\d)/,''),b=fraction.replace(/0+$/,'');
  return a+(b?'.'+b:'');
}
function validDay(day) { return typeof day==='string' && /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day+'T00:00:00Z')) && new Date(day+'T00:00:00Z').toISOString().slice(0,10)===day; }
function normalize(row,kind) {
  if(!row || row.exchange!=='NSE' || row.segment!==(kind==='OPTION'?'NSE_FNO':'NSE_EQ') || row.instrument!==(kind==='OPTION'?'OPTSTK':'EQUITY')) fail('NSE_STOCK_SCOPE_REQUIRED');
  if(typeof row.symbol!=='string' || !/^[A-Z0-9&_-]{1,32}$/.test(row.symbol)) fail('INVALID_UNDERLYING_SYMBOL');
  const result={kind,exchange:'NSE',segment:row.segment,instrument:row.instrument,id:securityId(row.id),symbol:row.symbol};
  result.key=result.segment+':'+result.id;
  if(kind==='OPTION') {
    if(!validDay(row.expiry) || !['CE','PE'].includes(row.optionType)) fail('INVALID_OPTION_IDENTITY');
    result.underlyingId=securityId(row.underlyingId);result.expiry=row.expiry;result.optionType=row.optionType;
    result.strike=decimal(row.strike);result.lotSize=integer(row.lotSize,1,1e9,'INVALID_LOT_SIZE');
  }
  return Object.freeze(result);
}
function createPlan({options,underlyings,master,day}) {
  if(!validDay(day)) fail('INVALID_PLAN_DAY');
  if(!Array.isArray(options) || options.length<1 || options.length>5000 || !Array.isArray(underlyings) || underlyings.length<1) fail('INVALID_MANIFEST_SIZE');
  if(!master || !(master.records instanceof Map) || !/^[a-f0-9]{64}$/.test(master.sha256||'') || !['CACHED_DHAN_MASTER','VERIFIED_DHAN_MASTER','OFFLINE_FIXTURE'].includes(master.source)) fail('MASTER_EVIDENCE_REQUIRED');
  const records=[],keys=new Set(),identities=new Set(),equities=new Map();
  for(const [kind,rows] of [['UNDERLYING',underlyings],['OPTION',options]]) for(const row of rows) {
    const record=normalize(row,kind);
    if(keys.has(record.key)) fail('DUPLICATE_FEED_ID');
    const fromMaster=master.records.get(record.key);
    if(!fromMaster || JSON.stringify(normalize(fromMaster,kind))!==JSON.stringify(record)) fail('MASTER_IDENTITY_MISMATCH');
    if(kind==='OPTION' && record.expiry<day) fail('EXPIRED_OPTION');
    const identity=kind==='OPTION'?[record.symbol,record.expiry,record.optionType,record.strike].join('|'):record.symbol;
    if(identities.has(kind+'|'+identity)) fail('DUPLICATE_CONTRACT_IDENTITY');
    identities.add(kind+'|'+identity);keys.add(record.key);records.push(record);
    if(kind==='UNDERLYING')equities.set(record.id,record.symbol);
  }
  for(const row of records)if(row.kind==='OPTION' && equities.get(row.underlyingId)!==row.symbol)fail('UNDERLYING_IDENTITY_MISSING');
  const sockets=Math.ceil(records.length/LIMITS.softIdsPerSocket);
  if(sockets>LIMITS.maxPoolSockets)fail('POOL_CAPACITY_EXCEEDED');
  records.sort((a,b)=>a.key.localeCompare(b.key,'en'));
  const shards=Array.from({length:sockets},(_,i)=>({id:i,records:[]}));
  records.forEach((row,i)=>shards[i%sockets].records.push(row));
  for(const shard of shards) {Object.freeze(shard.records);Object.freeze(shard);}
  const canonical={day,masterSha256:master.sha256,records,shards:shards.map(s=>s.records.map(r=>r.key))};
  const digest=crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
  const plan=Object.freeze({version:'dhan-readonly-pool-plan-v1',digest,day,optionContracts:options.length,underlyingIds:underlyings.length,totalIds:records.length,
    master:Object.freeze({source:master.source,sha256:master.sha256,day:master.day||null,verifiedAt:master.verifiedAt||null,
      currentListingVerified:master.currentListingVerified===true&&master.day===day}),
    limits:LIMITS,records:Object.freeze(records),shards:Object.freeze(shards),liveCapacityVerified:false});
  plans.add(plan);return plan;
}
function policyVerdict(plan,policy,inventory,now=Date.now()) {
  const reasons=[];const p=policy||{},i=inventory||{};
  const positive=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
  if(!plan||!Array.isArray(plan.shards))return {ok:false,reasons:['PLAN_REQUIRED']};
  const primarySockets=positive(p.primarySockets,1,5)?p.primarySockets:null;
  const primaryIds=positive(p.primaryReservedIds,1,25000)?p.primaryReservedIds:null;
  const maxBot=positive(p.botMaxConnections,1,5)?p.botMaxConnections:null;
  const globalRaw=positive(p.rawGlobalIdBudget,1,25000)?p.rawGlobalIdBudget:null;
  if(primarySockets==null||primaryIds==null||maxBot==null||globalRaw==null)reasons.push('PROJECT_POLICY_UNKNOWN');
  if(primarySockets!=null&&primaryIds!=null&&primaryIds<primarySockets*LIMITS.idsPerSocket)reasons.push('PROJECT_PRIMARY_RESERVATION_TOO_SMALL');
  if(primarySockets!=null&&maxBot!=null&&primarySockets+plan.shards.length>maxBot)reasons.push('PROJECT_SOCKET_BUDGET');
  if(primaryIds!=null&&globalRaw!=null&&primaryIds+plan.totalIds>Math.floor(globalRaw*0.9))reasons.push('PROJECT_GLOBAL_ID_BUDGET');
  if(plan.shards.some(s=>s.records.length>LIMITS.softIdsPerSocket))reasons.push('SHARD_ID_BUDGET');
  const at=typeof i.observedAt==='string'?Date.parse(i.observedAt):NaN;
  const inventoryValid=i.verified===true&&i.coordinated===true&&i.scope==='ENTIRE_DHAN_ACCOUNT'&&Number.isFinite(now)&&Number.isFinite(at)&&at<=now&&now-at<30000&&positive(i.occupiedSockets,1,5);
  if(!inventoryValid)reasons.push('ACCOUNT_INVENTORY_UNVERIFIED');
  else {
    if(primarySockets!=null&&i.occupiedSockets<primarySockets)reasons.push('ACCOUNT_PRIMARY_NOT_RESERVED');
    if(i.occupiedSockets+plan.shards.length>LIMITS.accountSockets)reasons.push('PROVIDER_ACCOUNT_SOCKET_LIMIT');
  }
  return {ok:reasons.length===0,reasons,requestedPoolSockets:plan.shards.length,
    plannedPoolIds:plan.totalIds,primaryReservedIds:primaryIds,projectSoftGlobalBudget:globalRaw==null?null:Math.floor(globalRaw*0.9),
    totalBotSockets:primarySockets==null?null:primarySockets+plan.shards.length,
    totalAccountSockets:inventoryValid?i.occupiedSockets+plan.shards.length:null};
}
module.exports={LIMITS,securityId,decimal,validDay,normalize,createPlan,policyVerdict,isPlan:plan=>plans.has(plan)};
