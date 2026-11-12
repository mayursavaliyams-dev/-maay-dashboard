'use strict';
// Positive CAS rule matches only. Absence never establishes NON_CAS.
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const {csvRows}=require('./dhan-readonly-pool-master');
const URLS=Object.freeze({broker:'https://images.dhan.co/api-data/api-scrip-master-detailed.csv',fo:'https://nsearchives.nseindia.com/content/fo/fo_mktlots.csv',rule:'https://www.nseindia.com/static/products-services/closing-auction-session'});
const day=t=>new Date(t+19800000).toISOString().slice(0,10);
const err=code=>{throw Object.assign(Error(code),{code});};
function unknown(reason){return Object.freeze({cashClass:'UNKNOWN',verified:false,reason});}
function fromSnapshots({receipt,broker,fo,rule,now=Date.now()}={}){
 if(!Number.isFinite(now)||receipt?.version!=='cash-cas-rule-v1'||receipt.day!==day(now))err('CAS_EVIDENCE_DATE');
 const validDay=receipt.day;
 for(const [name,bytes,limit]of [['broker',broker,64*1024*1024],['fo',fo,200000],['rule',rule,2000000]]){
  const r=receipt.sources?.[name];
  if(!Buffer.isBuffer(bytes)||bytes.length>limit||r?.url!==URLS[name]||r.bytes!==bytes.length||!/^[a-f0-9]{64}$/.test(r.sha256||'')||crypto.createHash('sha256').update(bytes).digest('hex')!==r.sha256)err('CAS_SOURCE_HASH_OR_SCHEMA');
  const at=Date.parse(r.fetchedAt),http=Date.parse(r.httpDate);
  if(!Number.isFinite(at)||at>now+1000||day(at)!==receipt.day||!Number.isFinite(http)||Math.abs(http-at)>300000)err('CAS_SOURCE_RETRIEVAL');
 }
 const text=rule.toString('utf8').replace(/<[^>]*>/g,' ').replace(/&nbsp;/g,' ').replace(/\s+/g,' ').toLowerCase();
 if(!text.includes('applicable only to stocks in the cash segment on which derivative contracts are available'))err('CAS_RULE_UNVERIFIED');
 const local=new Date(now+19800000),month=['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'][local.getUTCMonth()]+'-'+String(local.getUTCFullYear()).slice(-2);
 const lots=csvRows(fo.toString('utf8')),fh=lots.next().value?.map(x=>x.trim()),mi=fh?.indexOf(month),si=fh?.indexOf('SYMBOL');
 if(mi==null||mi<0||si<0)err('CAS_FO_MONTH_UNVERIFIED');
 const members=new Set();let fn=0,stockSection=false;
 for(const row of lots){if(++fn>10000||row.length!==fh.length)err('CAS_FO_SCHEMA');const symbol=row[si].trim(),lot=row[mi].trim();if(row[0].trim()==='Derivatives on Individual Securities'&&symbol.toUpperCase()==='SYMBOL'&&lot===month){if(stockSection)err('CAS_FO_SCHEMA');stockSection=true;continue;}if(!stockSection)continue;if(!lot)continue;if(!/^[1-9]\d*$/.test(lot)||!/^[A-Z0-9&_-]{1,32}$/.test(symbol)||members.has(symbol))err('CAS_FO_SCHEMA');members.add(symbol);}
 if(!stockSection||members.size===0)err('CAS_FO_STOCK_SECTION');
 const rows=csvRows(broker.toString('utf8')),header=rows.next().value;
 const required=['EXCH_ID','SEGMENT','SECURITY_ID','INSTRUMENT','UNDERLYING_SECURITY_ID','UNDERLYING_SYMBOL','SM_EXPIRY_DATE'];
 if(!header||required.some(k=>header.filter(x=>x===k).length!==1))err('CAS_BROKER_SCHEMA');
 const ci=Object.fromEntries(required.map(k=>[k,header.indexOf(k)])),equities=new Map(),active=new Map();let n=0;
 for(const values of rows){
  if(++n>1000000||values.length!==header.length)err('CAS_BROKER_SCHEMA');const get=k=>values[ci[k]];
  if(get('EXCH_ID')!=='NSE')continue;
  const id=get('SECURITY_ID'),symbol=get('UNDERLYING_SYMBOL');
  if(get('SEGMENT')==='E'&&get('INSTRUMENT')==='EQUITY'){
   if(equities.has(id))err('CAS_DUPLICATE_EQUITY');equities.set(id,symbol);
  }
  if(get('SEGMENT')==='D'&&get('INSTRUMENT')==='OPTSTK'&&get('SM_EXPIRY_DATE')>=receipt.day){
   const u=get('UNDERLYING_SECURITY_ID');if(active.has(u)&&active.get(u)!==symbol)err('CAS_IDENTITY_CONFLICT');active.set(u,symbol);
  }
 }
 const matches=new Map();
 for(const [id,symbol]of active)if(/^[1-9]\d*$/.test(id)&&equities.get(id)===symbol&&members.has(symbol))matches.set(id,Object.freeze({cashClass:'CAS',verified:true,basis:'NSE_RULE_AND_CURRENT_MONTH_FO_PLUS_TODAY_BROKER_IDENTITY',symbol,id,validDay:receipt.day,ruleSource:URLS.rule,membershipSource:URLS.fo,membershipLastModified:receipt.sources.fo.lastModified||null}));
 return Object.freeze({status:'CAS_RULE_MATCHES',validDay:receipt.day,matchedIds:matches.size,activeBrokerUnderlyings:active.size,
  classify:(segment,id,t=Date.now())=>!Number.isFinite(t)||day(t)!==validDay?unknown('CAS_EVIDENCE_DATE'):segment!=='NSE_EQ'?unknown('NOT_NSE_CASH_STOCK'):matches.get(String(id))||unknown('NO_VERIFIED_CAS_RULE_MATCH'),
  sources:Object.freeze(Object.fromEntries(['broker','fo','rule'].map(name=>[name,Object.freeze({...receipt.sources[name]})]))),note:'Rule-derived positive membership; not a direct per-security exchange CAS flag. Unmatched/indices remain UNKNOWN; never infer NON_CAS.'});
}
function load(root=__dirname,now=Date.now()){
 try{
  const file=path.join(root,'data/cash-cas/current.json');if(fs.statSync(file).size>16384)err('CAS_RECEIPT_LIMIT');
  const receipt=JSON.parse(fs.readFileSync(file,'utf8')),sources=receipt.sources;
  for(const name of ['broker','fo','rule'])if(!/^[a-f0-9]{64}$/.test(sources?.[name]?.sha256||''))err('CAS_RECEIPT_INVALID');
  const files={broker:path.join(root,'data/dhan-pool/catalog/snapshots',sources.broker.sha256+'.csv'),fo:path.join(root,'data/cash-cas/snapshots',sources.fo.sha256+'.csv'),rule:path.join(root,'data/cash-cas/snapshots',sources.rule.sha256+'.html')};
  const buffers={};for(const [name,p]of Object.entries(files)){const cap=name==='broker'?64*1024*1024:2000000;if(fs.statSync(p).size>cap)err('CAS_SOURCE_LIMIT');buffers[name]=fs.readFileSync(p);}
  return fromSnapshots({receipt,...buffers,now});
 }catch(e){return Object.freeze({status:'UNKNOWN',reason:/^CAS_[A-Z_]+$/.test(e.code||'')?e.code:'CAS_EVIDENCE_UNAVAILABLE',matchedIds:null,classify:()=>unknown('CAS_EVIDENCE_UNAVAILABLE')});}
}
module.exports={URLS,fromSnapshots,load};
