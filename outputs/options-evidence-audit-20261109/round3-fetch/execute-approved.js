'use strict';
// One-shot, exact 12-request owner-authorized audit. No production code/config writes.
const fs=require('fs'),path=require('path'),crypto=require('crypto'),assert=require('assert');
const ROOT=path.resolve(__dirname,'../../..'),OUT=path.join(__dirname,'run-20261109-1601');
const PLAN_SHA='ae24e222d59068dec88be1e6350ab3b0164dec7085ab131862529f73518bd1c4';
// Parent independently revalidated the five frozen tuples against this exact current file.
const VERIFIED_CURRENT_MASTER_SHA='d9891d7690a42fd7d7a1a8c2f16aa43c4df2f4925c15f1360562fc49d55ff044';
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const write=(n,v)=>fs.writeFileSync(path.join(OUT,n),JSON.stringify(v,null,2)+'\n',{flag:'wx'});
const append=(n,v)=>fs.appendFileSync(path.join(OUT,n),JSON.stringify(v)+'\n');
const fail=code=>Object.assign(new Error(code),{code});
const safeError=e=>({code:/^[A-Z0-9_:-]{1,60}$/.test(String(e?.code||''))?e.code:'AUDIT_STOP',httpStatus:Number.isInteger(e?.status)?e.status:null,message:'Stopped safely. Raw exception and response text withheld.'});
const fields=['timestamp','open','high','low','close','volume','oi','open_interest','iv','spot','strike'];
function safeArrays(x){
 if(!x||typeof x!=='object'||Array.isArray(x))throw fail('MARKET_OBJECT_SCHEMA');
 const o={};
 for(const k of fields){if(x[k]===undefined)continue;if(x[k]===null){o[k]=null;continue;}
  if(!Array.isArray(x[k])||x[k].some(v=>v!==null&&!(typeof v==='number'&&Number.isFinite(v))))throw fail('MARKET_ARRAY_SCHEMA');o[k]=x[k];}
 return o;
}
function validateArrays(x,rolling){
 if(!Array.isArray(x.timestamp))throw fail('TIMESTAMP_ARRAY_REQUIRED');
 const n=x.timestamp.length;
 for(const k of ['open','high','low','close','volume',...(rolling?['strike']:[])])if(!Array.isArray(x[k])||x[k].length!==n)throw fail('REQUIRED_MARKET_ARRAY');
 for(const k of Object.keys(x))if(Array.isArray(x[k])&&x[k].length!==n)throw fail('MISALIGNED_MARKET_ARRAY');
 let prior=-Infinity;
 for(let i=0;i<n;i++){
  const sec=x.timestamp[i]>1e12?x.timestamp[i]/1000:x.timestamp[i];
  if(!Number.isSafeInteger(sec)||sec%60!==0||sec<=prior)throw fail('INVALID_MINUTE_TIMESTAMPS');prior=sec;
  if(!['open','high','low','close'].every(k=>Number.isFinite(x[k][i])&&x[k][i]>0)||x.high[i]<Math.max(x.open[i],x.close[i],x.low[i])||x.low[i]>Math.min(x.open[i],x.close[i]))throw fail('INVALID_OHLC');
  if(rolling&&!(Number.isFinite(x.strike[i])&&x.strike[i]>0))throw fail('INVALID_STRIKE');
  for(const k of ['volume','oi','open_interest','iv'])if(Array.isArray(x[k])&&x[k][i]!==null&&x[k][i]<0)throw fail('INVALID_NONNEGATIVE_FIELD');
 }
 return n;
}
function sanitizedMarket(json,request){
 if(json?.errorCode||json?.errorType||json?.status==='failure'||json?.status==='failed')throw fail('BUSINESS_REFUSAL');
 if(request.question==='Q7'){
  const safe={data:{}};
  for(const branch of ['ce','pe']){const x=json?.data?.[branch];if(x===null){safe.data[branch]=null;continue;}if(x===undefined)continue;safe.data[branch]=safeArrays(x);validateArrays(safe.data[branch],true);}
  if(!safe.data.ce)throw fail('CALL_BRANCH_REQUIRED');return safe;
 }
 if(Array.isArray(json?.timestamp)){const safe=safeArrays(json);validateArrays(safe,false);return safe;}
 if(Array.isArray(json?.data?.timestamp)){const safe={data:safeArrays(json.data)};validateArrays(safe.data,false);return safe;}
 throw fail('ACTIVE_INTRADAY_SCHEMA');
}
function counts(json,req){
 const x=req.question==='Q7'?json.data.ce:(json.data||json),all=x.timestamp.map(t=>t>1e12?t/1000:t);
 const d=t=>new Date(t*1000+19800000).toISOString().slice(0,10), hm=t=>new Date(t*1000+19800000).toISOString().slice(11,16);
 const requested=all.filter(t=>d(t)===req.day),regular=requested.filter(t=>hm(t)>='09:15'&&hm(t)<='15:29');
 return {rawBars:all.length,requestedDayBars:requested.length,regularSessionBars:new Set(regular).size,
  outsideRequestedDay:all.length-requested.length,outsideRegularOnRequestedDay:requested.length-regular.length,
  firstIST:all.length?new Date(all[0]*1000+19800000).toISOString().replace('Z','+05:30'):null,
  lastIST:all.length?new Date(all.at(-1)*1000+19800000).toISOString().replace('Z','+05:30'):null,
  regularStartIST:regular.length?hm(regular[0]):null,regularEndIST:regular.length?hm(regular.at(-1)):null};
}
function loadValidatedPlan(){
 const b=fs.readFileSync(path.join(__dirname,'plan.json'));if(sha(b)!==PLAN_SHA)throw fail('APPROVED_PLAN_CHANGED');const p=JSON.parse(b);
 assert.equal(p.maximumRequests,12);assert.equal(p.requests.length,12);
 const old=read(path.join(ROOT,'outputs/dhan-october-cache-audit-20261109/plan.json'));
 const fixed=read(path.join(ROOT,'outputs/options-evidence-audit-20261109/fixed-contract-route/prepared-requests.json'));
 const bf=require(path.join(ROOT,'tools/stock-paper-backfill.js'));
 for(let i=0;i<12;i++){
  const r=p.requests[i];assert.equal(r.sequence,i+1);assert.equal(r.method,'POST');assert.equal(sha(JSON.stringify(r.body)),r.serializedBodySha256);
  if(i<7){assert.equal(r.question,'Q7');assert.equal(r.offset,i-3);assert.equal(r.symbol,'HDFCBANK');assert.equal(r.day,'2026-10-06');assert.equal(r.url,'https://api.dhan.co/v2/charts/rollingoption');assert.deepStrictEqual(r.body,bf.body(r.cacheRequest));assert.equal(r.cacheRequest.type,'CE');assert.equal(r.cacheRequest.securityId,'1333');assert.equal(r.cacheRequest.offset,i-3);assert.equal(r.cacheRequest.from,'2026-10-06');assert.equal(r.cacheRequest.to,'2026-10-06');assert(old.allFiles.find(x=>x.file===r.cacheFile&&x.sha256===r.cachedSha256));}
  else{const c=fixed.cases[i-7];assert.equal(r.question,'Q8');assert.equal(r.key,c.signalId);assert.equal(r.url,'https://api.dhan.co/v2/charts/intraday');assert.deepStrictEqual(r.body,c.requestPreparedNotSent.body);}
 }
 assert.equal(new Set(p.requests.map(r=>r.url+'\n'+JSON.stringify(r.body))).size,12);return p;
}
function selftest(){
 const p=loadValidatedPlan();let tests=0;
 const valid={timestamp:[1791258300],open:[1],high:[2],low:[1],close:[2],volume:[4],strike:[700]};
 assert.equal(validateArrays(valid,true),1);tests++;
 assert.equal(validateArrays({timestamp:[],open:[],high:[],low:[],close:[],volume:[],strike:[]},true),0);tests++;
 for(const bad of [{...valid,open:['secret']},{...valid,timestamp:[1791258301]},{...valid,high:[0]},{...valid,strike:[null]},{...valid,oi:[1,2]}]){assert.throws(()=>validateArrays(safeArrays(bad),true));tests++;}
 assert.throws(()=>sanitizedMarket({errorCode:'805'},p.requests[0]));tests++;
 assert.equal(counts({data:{ce:valid}},p.requests[0]).regularSessionBars,1);tests++;
 console.log(JSON.stringify({selftest:'PASS',tests,approvedPayloads:p.requests.length,planSha256:PLAN_SHA}));
}
async function run(){
 const plan=loadValidatedPlan();
 if(fs.existsSync(OUT))throw fail('ONE_SHOT_RUN_ALREADY_EXISTS');fs.mkdirSync(OUT);
 const beforeSaved=read(path.join(__dirname,'source-hashes.json')).baselineAndAfter;
 const current=beforeSaved.map(v=>({file:v.file,sha256:sha(fs.readFileSync(path.join(ROOT,v.file))),previousWindowCheckSha256:v.afterSha256}));
 const drift=current.filter(v=>v.sha256!==v.previousWindowCheckSha256);
 const result={startedAt:new Date().toISOString(),planSha256:PLAN_SHA,planned:12,gateInvocations:0,networkAttempts:0,httpResponses:0,completed:0,results:[],stopped:null,
  authPolicy:'Stored authentication only via existing guarded helper; no refresh/mint/account probes; all non-allowlisted process fetches blocked.',
  noAutomaticRetries:true,rawPolicy:'Numeric market arrays and nulls only. No headers, credentials, arbitrary provider strings or raw exception text.',
  preRunInputDrift:drift,identityLimitations:['Rolling MONTH expiryCode1 is not exact-expiry proof.','The five frozen current-master Security IDs are request candidates, not historical dated identity certification.'],networkLog:[]};
 result.currentMasterVerification={sha256:VERIFIED_CURRENT_MASTER_SHA,source:'Parent independent current-master inspection: all five frozen IDs each have one NSE/D row matching symbol, expiry, strike, side, lot and OPTSTK.',historicalAsOfProof:false};
 write('run-start.json',{startedAt:result.startedAt,planSha256:PLAN_SHA,planned:12});write('plan-copy.json',plan);write('source-baseline.json',current);
 let budget=null;
 try{
  if(drift.some(v=>!['bt-data/stock-paper-1m-20261020/status.json','data/dhan/api-scrip-master-detailed.csv'].includes(v.file)))throw fail('PROTECTED_BASELINE_CHANGED');
  const backfill=require(path.join(ROOT,'tools/stock-paper-backfill.js')),gate=require(path.join(ROOT,'tools/phase4-dhan.js'));
  result.initialWindow={backfillAllowed:backfill.allowed(),phase4MarketWindow:gate.marketWindow()};
  if(!backfill.allowed()||gate.marketWindow())throw fail('WINDOW_STOP');
  const transport=globalThis.fetch;
  globalThis.fetch=async()=>{throw fail('NON_ALLOWLISTED_NETWORK_BLOCKED');};
  const h=gate.init({worker:'codex-round3-20261109-1601',gapMs:2500,timeoutMs:30000});
  const auth=require(path.join(ROOT,'dhan-auth.js'));budget=require(path.join(ROOT,'api-calls.js'));
  const storedOnlyEnsure=auth.ensureValid;
  auth.ensureValid=async()=>{try{const s=auth.status();if(!(s.stored?.hoursLeft>0.6))return {ok:false,reason:'STORED_AUTH_UNAVAILABLE'};const a=await storedOnlyEnsure();return a?.ok?{ok:true,token:a.token}:{ok:false,reason:'STORED_AUTH_UNAVAILABLE'};}catch(_){throw fail('STORED_AUTH_UNAVAILABLE');}};
  const b=budget.status();
  result.budgetBefore={day:b.day,total:b.total,source:b.process?.source,tools:b.byGroup?.tools,remainingForTools:b.remainingForTools};
  if(!b.ok||!b.exists||b.process?.source!=='phase4'||b.file!=='data/api-calls/'+b.day+'.json'||!(b.byGroup?.tools?.remaining>=12)||!(b.remainingForTools>=12))throw fail('BUDGET_PREFLIGHT_STOP');
  let expected=null,lastStart=0;
  h.fetchImpl=async(url,opts)=>{
   if(!expected||url!==expected.url||opts.method!=='POST'||opts.body!==JSON.stringify(expected.body)||result.networkAttempts>=12||result.networkLog.some(v=>v.sequence===expected.sequence))throw fail('NETWORK_SCOPE_REFUSED');
   if(!backfill.allowed()||gate.marketWindow())throw fail('WINDOW_STOP');
   const wait=2500-(Date.now()-lastStart);if(wait>0)await new Promise(r=>setTimeout(r,wait));
   lastStart=Date.now();result.networkAttempts++;
   const rec={number:result.networkAttempts,sequence:expected.sequence,question:expected.question,key:expected.key,endpoint:new URL(url).pathname,startedAt:new Date().toISOString(),status:null,outcome:'TRANSPORT_PENDING'};
   result.networkLog.push(rec);append('network-attempts.jsonl',rec);
   let response;
   try{response=await transport(url,{...opts,redirect:'error'});}catch(_){rec.outcome='TRANSPORT_FAILED_OUTCOME_UNKNOWN';append('network-outcomes.jsonl',rec);throw fail('CHART_TRANSPORT_FAILED');}
   result.httpResponses++;rec.status=response.status;rec.receivedAt=new Date().toISOString();
   let json;
   try{json=JSON.parse(await response.text());}catch(_){rec.outcome='HTTP_BODY_UNREADABLE_OR_INVALID_JSON';append('network-outcomes.jsonl',rec);throw Object.assign(fail('CHART_RESPONSE_INVALID_JSON'),{status:response.status});}
   if(!response.ok){
    const rawCode=String(json?.errorCode||json?.code||''),rate=response.status===429||/\b805\b|rate|too many/i.test(String(json?.errorMessage||json?.message||''));
    rec.brokerCode=/^(DH-)?\d{3,5}$/.test(rawCode)?rawCode:null;rec.outcome='HTTP_REFUSAL';append('network-outcomes.jsonl',rec);
    return {status:response.status,text:async()=>JSON.stringify({errorMessage:rate?'Rate refusal':'Chart HTTP refusal details withheld',errorCode:rec.brokerCode})};
   }
   let safe;try{safe=sanitizedMarket(json,expected);}catch(e){rec.outcome='SCHEMA_OR_BUSINESS_REFUSAL';rec.error=safeError(e);append('network-outcomes.jsonl',rec);throw Object.assign(fail(e.code||'SCHEMA_STOP'),{status:response.status});}
   rec.outcome='VALID_NUMERIC_MARKET_RESPONSE';append('network-outcomes.jsonl',rec);
   return {status:response.status,text:async()=>JSON.stringify(safe)};
  };
  for(const req of plan.requests){
   if(!backfill.allowed()||gate.marketWindow())throw fail('WINDOW_STOP');
   if(req.question==='Q8'&&sha(fs.readFileSync(path.join(ROOT,'data/dhan/api-scrip-master-detailed.csv')))!==VERIFIED_CURRENT_MASTER_SHA)throw fail('VERIFIED_CURRENT_MASTER_CHANGED');
   if(!(auth.status().stored?.hoursLeft>0.6))throw fail('STORED_AUTH_UNAVAILABLE');
   expected=req;result.gateInvocations++;
   const r=await gate.post(new URL(req.url).pathname,req.body,{key:req.key,sym:req.symbol});
   if(!r.ok)throw Object.assign(fail(r.code||'CHART_HTTP_REFUSAL'),{status:r.status});
   const filename=String(req.sequence).padStart(2,'0')+'-'+req.question+'.response.json';write(filename,r.json);
   const row={sequence:req.sequence,question:req.question,key:req.key,symbol:req.symbol,day:req.day,offset:req.offset??null,securityId:req.body.securityId,
    requestBody:req.body,responseFile:filename,httpStatus:r.status,ms:r.ms,outcome:'DATA',...counts(r.json,req)};
   if(row.rawBars===0)row.outcome='EMPTY_VALID_RESPONSE';
   result.results.push(row);result.completed++;append('completed-cases.jsonl',row);
   console.log(JSON.stringify({completed:result.completed,sequence:row.sequence,question:row.question,symbol:row.symbol,offset:row.offset,httpStatus:row.httpStatus,rawBars:row.rawBars,requestedDayBars:row.requestedDayBars,regularSessionBars:row.regularSessionBars,networkAttempts:result.networkAttempts}));
  }
 }catch(e){result.stopped=safeError(e);}
 result.finishedAt=new Date().toISOString();
 result.notCompleted=12-result.completed;result.notSent=12-result.networkAttempts;
 result.httpStatusCounts=result.networkLog.reduce((o,r)=>{if(r.status!==null)o[r.status]=(o[r.status]||0)+1;return o;},{});
 result.hashPreservation=current.map(v=>({file:v.file,beforeSha256:v.sha256,afterSha256:sha(fs.readFileSync(path.join(ROOT,v.file)))}));
 result.hashPreservation.forEach(v=>v.unchanged=v.beforeSha256===v.afterSha256);
 if(budget){const b=budget.status();result.budgetAfter={day:b.day,total:b.total,source:b.process?.source,tools:b.byGroup?.tools,remainingForTools:b.remainingForTools,processReserved:b.process?.reserved};}
 result.status=result.completed===12?'COMPLETED':result.networkAttempts===0?'STOPPED_BEFORE_NETWORK':'STOPPED_PARTIAL';
 write('result.json',result);
 console.log(JSON.stringify({status:result.status,startedAt:result.startedAt,finishedAt:result.finishedAt,gateInvocations:result.gateInvocations,networkAttempts:result.networkAttempts,httpResponses:result.httpResponses,httpStatusCounts:result.httpStatusCounts,completed:result.completed,notSent:result.notSent,stopped:result.stopped,changedFiles:result.hashPreservation.filter(v=>!v.unchanged).map(v=>v.file),out:OUT}));
}
if(require.main===module)(async()=>{if(process.argv[2]==='selftest')selftest();else if(process.argv[2]==='run')await run();else throw fail('EXPECTED_SELFTEST_OR_RUN');})().catch(e=>{console.log(JSON.stringify({fatal:safeError(e)}));process.exitCode=1;});
