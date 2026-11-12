'use strict';
// Isolated, owner-authorized, read-only October rolling-option reproducibility audit.
// No production source/config/cache writes. Only the established helper's request ledgers/counter.
const fs=require('fs'),path=require('path'),zlib=require('zlib'),crypto=require('crypto'),assert=require('assert');
const ROOT=path.resolve(__dirname,'../..'),OUT=__dirname;
const SYMS=['ADANIENT','BAJAJ-AUTO','HDFCBANK','INFY'],FIELDS=['o','h','l','c','v','oi','iv','spot','strike'];
const SRCFIELDS=['open','high','low','close','volume','oi','iv','spot','strike'];
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const rel=f=>path.relative(ROOT,f).replace(/\\/g,'/');
const read=f=>JSON.parse(zlib.gunzipSync(fs.readFileSync(f)));
const write=(name,data)=>fs.writeFileSync(path.join(OUT,name),JSON.stringify(data,null,2)+'\n',{flag:'wx'});
const day=t=>new Date(t*1000+19800000).toISOString().slice(0,10);
const time=t=>new Date(t*1000+19800000).toISOString().slice(11,16);
const backfill=require(path.join(ROOT,'tools/stock-paper-backfill.js'));
function qa(r){
 const q={bars:r.t.length,misalignedFields:0,duplicateTimestamps:0,unorderedTimestamps:0,nonMinute:0,outsideDay:0,outsideRegular0915to1529:0,internalMissingMinutes:0,missingRegularMinutes:null,invalidOHLC:0,invalidStrike:0,first:r.t.length?time(r.t[0]):null,last:r.t.length?time(r.t.at(-1)):null};
 for(const k of FIELDS)if(!Array.isArray(r[k])||r[k].length!==r.t.length)q.misalignedFields++;
 const set=new Set(r.t);
 for(let i=0;i<r.t.length;i++){
  const t=r.t[i],hm=time(t);if(!Number.isSafeInteger(t)||t%60)q.nonMinute++;
  if(day(t)!==r.request.from)q.outsideDay++;if(hm<'09:15'||hm>'15:29')q.outsideRegular0915to1529++;
  if(i&&t===r.t[i-1])q.duplicateTimestamps++;if(i&&t<r.t[i-1])q.unorderedTimestamps++;
  if(i&&t-r.t[i-1]>60)q.internalMissingMinutes+=(t-r.t[i-1])/60-1;
  if(!['o','h','l','c'].every(k=>Number.isFinite(r[k][i])&&r[k][i]>0)||r.h[i]<Math.max(r.o[i],r.c[i],r.l[i])||r.l[i]>Math.min(r.o[i],r.c[i]))q.invalidOHLC++;
  if(!(Number.isFinite(r.strike[i])&&r.strike[i]>0))q.invalidStrike++;
 }
 if(r.t.length){const first=Date.parse(r.request.from+'T09:15:00+05:30')/1000;q.missingRegularMinutes=0;for(let i=0;i<375;i++)if(!set.has(first+i*60))q.missingRegularMinutes++;}
 return q;
}
function compare(c,n){
 const cm=new Map(c.t.map((t,i)=>[t,i])),nm=new Map(n.t.map((t,i)=>[t,i]));
 const m={cacheBars:c.t.length,freshBars:n.t.length,commonTimestamps:0,missingFresh:0,extraFresh:0,exactOHLC:0,tolerantOHLC:0,exactAllNine:0,exactStrike:0,exactFields:Object.fromEntries(FIELDS.map(k=>[k,0])),maxAbsDifference:Object.fromEntries(FIELDS.map(k=>[k,0])),nullMismatch:Object.fromEntries(FIELDS.map(k=>[k,0])),firstMismatchExamples:[]};
 for(const [t,i]of cm){if(!nm.has(t)){m.missingFresh++;continue;}const j=nm.get(t);m.commonTimestamps++;
  let exact=true,tolerant=true,all=true;for(const k of FIELDS){let equal=c[k][i]===n[k][j];if(equal)m.exactFields[k]++;else all=false;if(c[k][i]===null||n[k][j]===null){if(!equal)m.nullMismatch[k]++;}else m.maxAbsDifference[k]=Math.max(m.maxAbsDifference[k],Math.abs(c[k][i]-n[k][j]));if(['o','h','l','c'].includes(k)){if(!equal)exact=false;if(!Number.isFinite(c[k][i])||!Number.isFinite(n[k][j])||Math.abs(c[k][i]-n[k][j])>0.0100000001)tolerant=false;}}
  if(exact)m.exactOHLC++;if(tolerant)m.tolerantOHLC++;if(all)m.exactAllNine++;if(c.strike[i]===n.strike[j])m.exactStrike++;
  if(!all&&m.firstMismatchExamples.length<5)m.firstMismatchExamples.push({timestamp:t,fields:FIELDS.filter(k=>c[k][i]!==n[k][j]).map(k=>({field:k,cache:c[k][i],fresh:n[k][j]}))});
 }
 for(const t of nm.keys())if(!cm.has(t))m.extraFresh++;
 m.pctOHLCOfCommon=m.commonTimestamps?100*m.exactOHLC/m.commonTimestamps:null;
 m.pctOHLCOfCache=m.cacheBars?100*m.exactOHLC/m.cacheBars:null;
 m.pctAllNineOfCommon=m.commonTimestamps?100*m.exactAllNine/m.commonTimestamps:null;
 return m;
}
function inventory(){
 const all=[],daily=[],aggregates=[],bySymbol={};
 for(const s of SYMS){const dir=path.join(ROOT,'bt-data/stock-paper-1m-20261020/cache',s,'2026');for(const f of fs.readdirSync(dir).filter(f=>f.endsWith('.json.gz')).sort()){const file=path.join(dir,f),b=fs.readFileSync(file),r=read(file),v={file:rel(file),sha256:sha(b),request:r.request,status:r.status,bars:r.t?.length??null,expiryIdentity:r.expiryIdentity,interval:r.interval,fetchedAt:r.fetchedAt};all.push(v);if(r.request.kind==='rolling-option'){assert.equal(r.interval,1);assert.equal(r.expiryIdentity,'ROLLING_MONTH_NEAREST_NOT_EXACT_EXPIRY');if(r.request.from===r.request.to){v.qa=qa(r);daily.push(v);}else aggregates.push(v);}}}
 assert.equal(all.length,844);assert.equal(daily.length,784);assert.equal(aggregates.length,56);
 const unique=new Set(daily.map(x=>x.request.id));assert.equal(unique.size,daily.length);
 for(const s of SYMS){const rows=daily.filter(x=>x.request.symbol===s);assert.equal(rows.length,196);bySymbol[s]={dailyRequests:rows.length,nonemptyRequests:rows.filter(x=>x.bars>0).length,emptyRequests:rows.filter(x=>x.bars===0).length,bars:rows.reduce((a,x)=>a+x.bars,0),internalMissingMinutes:rows.reduce((a,x)=>a+x.qa.internalMissingMinutes,0),outsideRegular0915to1529:rows.reduce((a,x)=>a+x.qa.outsideRegular0915to1529,0),missingRegularMinutes:rows.reduce((a,x)=>a+(x.qa.missingRegularMinutes||0),0)};}
 let aggregateDuplicateBars=0,aggregateMismatches=0;
 for(const v of aggregates){const r=read(path.join(ROOT,v.file));let parts=daily.filter(x=>x.request.symbol===r.request.symbol&&x.request.type===r.request.type&&x.request.offset===r.request.offset).sort((a,b)=>a.request.from.localeCompare(b.request.from));const merged={t:[],...Object.fromEntries(FIELDS.map(k=>[k,[]]))};for(const p of parts){const q=read(path.join(ROOT,p.file));for(const k of ['t',...FIELDS])merged[k].push(...q[k]);}const m=compare(r,merged);aggregateDuplicateBars+=m.commonTimestamps;aggregateMismatches+=m.missingFresh+m.extraFresh+(m.commonTimestamps-m.exactAllNine);}
 const manifest=JSON.parse(fs.readFileSync(path.join(ROOT,'bt-data/stock-paper-1m-20261020/manifest.json'),'utf8'));
 const map=JSON.parse(fs.readFileSync(path.join(ROOT,'data/dhan/instrument-map.json'),'utf8')).map;
 const identity=SYMS.map(symbol=>{const ids=[...new Set(daily.filter(v=>v.request.symbol===symbol).map(v=>v.request.securityId))];const mid=String(manifest.symbols.find(v=>v.symbol===symbol).securityId),cid=String(map[symbol].equity.securityId);return {symbol,cachedUnderlyingSecurityIds:ids,manifestUnderlyingSecurityId:mid,currentLocalMapUnderlyingSecurityId:cid,allAgree:ids.length===1&&ids[0]===mid&&ids[0]===cid};});
 const sample=SYMS.flatMap(s=>['CE','PE'].map(type=>{const v=daily.find(x=>x.request.symbol===s&&x.request.type===type&&x.request.offset===0&&x.request.from==='2026-10-06');assert(v);return {...v,body:backfill.body(v.request)};}));
 const protectedFiles=['tools/phase4-dhan.js','tools/stock-paper-backfill.js','dhan-auth.js','dhan-history.js','dhan-rate.js','api-calls.js','config/api-calls.json','server.js','config/ami-integration.json','bt-data/stock-paper-1m-20261020/manifest.json','bt-data/stock-paper-1m-20261020/status.json'].map(file=>({file,sha256:sha(fs.readFileSync(path.join(ROOT,file)))}));
 return {createdAt:new Date().toISOString(),scope:'Four symbols, 2026-10-06 through 2026-10-19, 1-minute rolling MONTH expiryCode1 ATM +/-3 CE/PE. Full cache inventory, bounded live sample only.',sampleSelection:'Preselected earliest common cached date, ATM CALL and PUT for each of four symbols. No outcome-based selection.',liveRequestMaximum:8,minimumGapMs:2500,tolerance:{OHLCAbsoluteRupees:0.01,meaning:'Numerical tolerance, not verified contract tick size'},fullDailyRequests:784,aggregateFilesExcluded:56,stockFilesExcluded:4,totalUniqueCachedOptionBars:daily.reduce((a,x)=>a+x.bars,0),aggregateDuplicateBars,aggregateMismatches,bySymbol,identity,sample,allFiles:all,protectedFiles};
}
function selftest(){const r={request:{from:'2026-10-06'},t:[Date.parse('2026-10-06T09:15:00+05:30')/1000],o:[1],h:[2],l:[1],c:[2],v:[1],oi:[null],iv:[null],spot:[100],strike:[100]};assert.equal(qa(r).missingRegularMinutes,374);assert.equal(compare(r,r).exactAllNine,1);const n=structuredClone(r);n.c[0]=2.005;n.h[0]=2.005;assert.equal(compare(r,n).exactOHLC,0);assert.equal(compare(r,n).tolerantOHLC,1);n.strike[0]=101;assert.equal(compare(r,n).exactStrike,0);const e=structuredClone(r);for(const k of ['t',...FIELDS])e[k]=[];assert.equal(compare(r,e).missingFresh,1);assert.equal(compare(e,r).extraFresh,1);return {tests:8,passed:true};}
function safeErr(e){return {code:/^[A-Z0-9_:-]{1,50}$/.test(String(e?.code||''))?e.code:'AUDIT_STOP',status:Number.isInteger(e?.status)?e.status:null,message:'Stopped safely; raw exception text withheld.'};}
async function run(){
 const plan=JSON.parse(fs.readFileSync(path.join(OUT,'plan.json'),'utf8'));
 if(fs.existsSync(path.join(OUT,'run-start.json')))throw Object.assign(new Error('No automatic rerun'),{code:'ALREADY_STARTED'});
 for(const v of [...plan.allFiles,...plan.protectedFiles])if(sha(fs.readFileSync(path.join(ROOT,v.file)))!==v.sha256)throw Object.assign(new Error('Baseline changed'),{code:'BASELINE_CHANGED'});
 assert.equal(plan.sample.length,8);assert(backfill.allowed());
 const transport=globalThis.fetch;
 // Any unexpected auth mint/verification or alternate-service call fails before network.
 globalThis.fetch=async()=>{throw Object.assign(new Error('Non-chart network blocked'),{code:'NON_CHART_NETWORK_BLOCKED'});};
 const gate=require(path.join(ROOT,'tools/phase4-dhan.js'));
 const h=gate.init({worker:'codex-october-audit-20261109',gapMs:2500,timeoutMs:30000});
 const auth=require(path.join(ROOT,'dhan-auth.js')),budget=require(path.join(ROOT,'api-calls.js'));
 const originalEnsure=auth.ensureValid;
 auth.ensureValid=async()=>{const s=auth.status();if(!(s.stored?.hoursLeft>0.6))return {ok:false,reason:'Stored authentication unavailable or near expiry; no refresh allowed'};return originalEnsure();};
 const counter=budget.status();if(!counter.ok||!counter.exists||counter.byGroup.tools.remaining<8||counter.remainingForTools<8)throw Object.assign(new Error('Budget unavailable'),{code:'BUDGET_PREFLIGHT_STOP'});
 let expected=null,sent=0,lastStart=0;const networkLog=[];
 h.fetchImpl=async(url,opts)=>{
  if(url!=='https://api.dhan.co/v2/charts/rollingoption'||opts.method!=='POST'||opts.body!==expected||sent>=8)throw Object.assign(new Error('Scope refused'),{code:'NETWORK_SCOPE_REFUSED'});
  const wait=2500-(Date.now()-lastStart);if(wait>0)await new Promise(r=>setTimeout(r,wait));
  lastStart=Date.now();sent++;const rec={number:sent,at:new Date().toISOString(),endpoint:'/v2/charts/rollingoption'};networkLog.push(rec);
  fs.appendFileSync(path.join(OUT,'network-attempts.jsonl'),JSON.stringify(rec)+'\n');
  let response;try{response=await transport(url,{...opts,redirect:'error'});}catch(_){throw Object.assign(new Error('Chart transport failed'),{code:'CHART_TRANSPORT_FAILED'});}
  rec.status=response.status;let text;try{text=await response.text();}catch(_){throw Object.assign(new Error('Chart response unreadable'),{code:'CHART_RESPONSE_UNREADABLE'});}
  let json;try{json=JSON.parse(text);}catch(_){throw Object.assign(new Error('Chart response invalid JSON'),{code:'CHART_RESPONSE_INVALID_JSON',status:response.status});}
  if(!response.ok){const code=String(json.errorCode||json.code||'');const rate=response.status===429||/\b805\b|rate|too many/i.test(String(json.errorMessage||json.message||''));rec.brokerCode=/^(DH-)?\d{3,5}$/.test(code)?code:null;return {status:response.status,text:async()=>JSON.stringify({errorMessage:rate?'Rate refusal':'Chart HTTP refusal (details withheld)',errorCode:rec.brokerCode})};}
  // Preserve only the market arrays: never response headers or arbitrary text/error fields.
  const safe={data:{}};
  for(const branch of ['ce','pe']){if(json?.data?.[branch]===null){safe.data[branch]=null;continue;}if(!json?.data?.[branch])continue;safe.data[branch]={};for(const k of ['timestamp',...SRCFIELDS]){const a=json.data[branch][k];if(a===undefined)continue;if(a===null){safe.data[branch][k]=null;continue;}if(!Array.isArray(a)||a.some(v=>v!==null&&!(typeof v==='number'&&Number.isFinite(v))))throw Object.assign(new Error('Unsafe market shape'),{code:'MARKET_ARRAY_SHAPE_REFUSED'});safe.data[branch][k]=a;}}
  return {status:response.status,text:async()=>JSON.stringify(safe)};
 };
 const result={startedAt:new Date().toISOString(),planned:8,sent:0,completed:0,results:[],stopped:null,budgetBefore:{day:counter.day,total:counter.total,tools:counter.byGroup.tools},authPolicy:'Existing stored credential route only; no mint/refresh/account probes; process network fence; no credentials exposed',rawPayloadPolicy:'Only numerical market arrays and null values preserved, no headers or arbitrary strings'};
 write('run-start.json',{at:result.startedAt,planSha256:sha(fs.readFileSync(path.join(OUT,'plan.json'))),plannedRequests:8});
 for(const v of plan.sample){try{
   if(!backfill.allowed()||gate.marketWindow())throw Object.assign(new Error('Window closed'),{code:'WINDOW_STOP'});
   const s=auth.status();if(!(s.stored?.hoursLeft>0.6))throw Object.assign(new Error('Auth preflight'),{code:'STORED_AUTH_UNAVAILABLE'});
   expected=JSON.stringify(v.body);const r=await gate.post('/v2/charts/rollingoption',v.body,{key:v.request.id,sym:v.request.symbol});
   if(!r.ok)throw Object.assign(new Error('Chart refused'),{code:r.code||'CHART_HTTP_REFUSAL',status:r.status});
   write(v.request.id+'.response.json',r.json);
   const normalized=backfill.normalize(r.json,v.request),cached=read(path.join(ROOT,v.file));
   const row={symbol:v.request.symbol,type:v.request.type,date:v.request.from,offset:v.request.offset,body:v.body,httpStatus:r.status,ms:r.ms,rawBranchBars:r.json.data[v.request.type==='CE'?'ce':'pe'].timestamp.length,droppedOutsideWindow:normalized.droppedOutsideWindow,cacheQA:qa(cached),freshQA:qa(normalized),comparison:compare(cached,normalized)};
   result.results.push(row);result.completed++;console.log(JSON.stringify({completed:result.completed,planned:8,sent,symbol:row.symbol,type:row.type,cacheBars:row.comparison.cacheBars,freshBars:row.comparison.freshBars,exactOHLC:row.comparison.exactOHLC,common:row.comparison.commonTimestamps}));
 }catch(e){result.stopped=safeErr(e);break;}}
 result.sent=sent;result.finishedAt=new Date().toISOString();result.networkLog=networkLog;
 result.sourceAndCacheUnchanged=[...plan.allFiles,...plan.protectedFiles].map(v=>({file:v.file,unchanged:sha(fs.readFileSync(path.join(ROOT,v.file)))===v.sha256}));
 const after=budget.status();result.budgetAfter={day:after.day,total:after.total,tools:after.byGroup?.tools};
 result.aggregate={cacheBars:0,freshBars:0,rawBranchBars:0,droppedOutsideWindow:0,commonTimestamps:0,missingFresh:0,extraFresh:0,exactOHLC:0,tolerantOHLC:0,exactAllNine:0,exactStrike:0};
 for(const r of result.results){for(const k of Object.keys(result.aggregate))result.aggregate[k]+=r.comparison[k]??r[k]??0;}
 const a=result.aggregate;a.pctExactOHLCCommon=a.commonTimestamps?100*a.exactOHLC/a.commonTimestamps:null;a.pctExactOHLCCache=a.cacheBars?100*a.exactOHLC/a.cacheBars:null;a.pctExactAllNineCommon=a.commonTimestamps?100*a.exactAllNine/a.commonTimestamps:null;
 write('result.json',result);console.log(JSON.stringify({finishedAt:result.finishedAt,sent:result.sent,completed:result.completed,stopped:result.stopped,aggregate:a,changedProtectedCount:result.sourceAndCacheUnchanged.filter(v=>!v.unchanged).length}));
}
if(require.main===module){(async()=>{const cmd=process.argv[2];if(cmd==='plan'){write('selftest.json',selftest());const p=inventory();write('plan.json',p);console.log(JSON.stringify({fullDailyRequests:p.fullDailyRequests,liveRequestMaximum:p.liveRequestMaximum,totalUniqueCachedOptionBars:p.totalUniqueCachedOptionBars,aggregateDuplicateBars:p.aggregateDuplicateBars,aggregateMismatches:p.aggregateMismatches,bySymbol:p.bySymbol,identity:p.identity,sample:p.sample.map(v=>({id:v.request.id,body:v.body,bars:v.bars,qa:v.qa}))}));}else if(cmd==='run')await run();else throw Error('Expected plan or run');})().catch(e=>{console.log(JSON.stringify({fatal:safeErr(e)}));process.exitCode=1;});}
module.exports={qa,compare,selftest};
