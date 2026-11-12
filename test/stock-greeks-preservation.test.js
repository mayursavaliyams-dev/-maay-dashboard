'use strict';
// @test:unit @test:integration @test:regression @test:failure @test:boundary
// Individual stocks only. Actual adapter code with isolated dependencies, fake responses,
// injected clocks, and temp archives. Never imports auth/provider implementations or server.
const assert=require('assert'),fs=require('fs'),path=require('path'),os=require('os'),vm=require('vm');
const ROOT=path.join(__dirname,'..'),G=require('../stock-option-greeks'),SO=require('../stock-options'),T=require('../stock-option-table');
let n=0;function eq(a,b,msg){n++;assert.deepStrictEqual(JSON.parse(JSON.stringify(a)),b,msg);}function ok(a,msg){n++;assert.ok(a,msg);}
const fields=['delta','gamma','theta','vega'],now=Date.parse('2026-11-06T10:30:00+05:30'),greeks={delta:.52,gamma:.0012,theta:-4.5,vega:13.2};
function raw(source='dhan',g=greeks){return{ok:true,source,receivedAt:now+2000,expiry:'2026-11-23',rows:[{strike_price:1400,underlying_spot_price:1401,call_options:{instrument_key:'fixture-ce',market_data:{ltp:20,oi:100,prev_oi:90,volume:30,bid_price:19,ask_price:21},option_greeks:{iv:24,...g}},put_options:{instrument_key:'fixture-pe',market_data:{ltp:19,oi:0,prev_oi:0,volume:0,bid_price:18,ask_price:20},option_greeks:{iv:25,delta:0,gamma:0,theta:0,vega:0}}}]};}
const clone=x=>JSON.parse(JSON.stringify(x));
for(const value of [null,undefined,'',' ',true,false,[],[0],[1],{},NaN,Infinity,-Infinity,'NaN','Infinity','0x10','1e999']){
 eq(G.number(value),null,'invalid scalar rejected');const r=SO.buildRecord('RELIANCE',raw('dhan',Object.fromEntries(fields.map(k=>[k,value]))),null,{now});
 for(const k of fields){eq(r.strikes[0].ce[k],null,'invalid '+k);eq(T.chainOf(r).strikes[0].ce.greekSources[k],null,'invalid source '+k);}
}
for(const [v,want]of [[0,0],[-0,0],[-2,-2],[' 0 ',0],['-.25',-.25],['1.2e-3',.0012],['+2',2]])for(const k of fields)eq(G.number(v),want,'finite value '+k);
for(const source of ['dhan','upstox',undefined,null,'other']){
 const input={...raw(source),source},before=clone(input),rec=SO.buildRecord('RELIANCE',input,null,{now}),c=T.chainOf(rec);
 const known=['dhan','upstox'].includes(source);
 for(const k of fields){eq(rec.strikes[0].ce[k],greeks[k],'record preserves '+k);eq(c.strikes[0].ce[k],greeks[k],'API preserves '+k);eq(c.strikes[0].pe[k],0,'API genuine zero '+k);eq(c.strikes[0].ce.greekSources[k],known?'broker':null,'per-field source '+k);}
 eq(rec.greeksEvidence.provider,known?source:null,'provider exact');eq(c.greeksEvidence.modelFallback,false,'no local model substitution');eq(c.greeksEvidence.providerAt,null,'provider time unknown');eq(c.greeksEvidence.recordAt,now,'existing record time preserved');eq(c.greeksEvidence.recordAtBasis,'SWEEP_REQUEST_START','record timestamp not quote time');eq(c.greeksEvidence.receivedAt,now+2000,'completion separate from request');eq(c.greeksEvidence.units,'provider-native; not normalized','no scaling claim');eq(c.greeksEvidence.unitsVerified,false,'units not fully certified');eq(input,before,'input unchanged');
}
for(const bad of [null,undefined,[],false])eq(G.values(bad),{delta:null,gamma:null,theta:null,vega:null},'missing Greek object');
for(const marker of [{modelFallback:true},{unresolved:true},{origin:'MODEL'}]){const input={...raw(),...marker},rec=SO.buildRecord('RELIANCE',input,null,{now});eq(rec.greeksEvidence.origin,'UNAVAILABLE','explicit nonfeed input rejected');for(const k of fields){eq(rec.strikes[0].ce[k],null,'explicit marker no fabricated '+k);eq(T.chainOf(rec).strikes[0].ce.greekSources[k],null,'explicit marker no broker source');}for(const k of fields)eq(G.values({...greeks,...marker})[k],null,'per-leg explicit marker rejected');}
const LEGACY=['k','ceLtp','ceOi','cePrevOi','ceVol','ceIv','peLtp','peOi','pePrevOi','peVol','peIv','ceBid','ceAsk','ceBidQty','ceAskQty','peBid','peAsk','peBidQty','peAskQty'];
eq(SO.STRIKE_COLS.slice(0,19),LEGACY,'frozen legacy prefix');eq(SO.STRIKE_COLS.slice(19),['ceDelta','ceGamma','ceTheta','ceVega','peDelta','peGamma','peTheta','peVega'],'append-only eight Greek columns');
function adapter(name,clock){
 const m={exports:{}};class Clock extends Date{constructor(...a){super(...(a.length?a:[clock.now]));}static now(){return clock.now;}}
 const req=x=>{if(x==='fs')return{};if(x==='path')return path;if(x==='./stock-option-greeks')return G;if(x==='./dhan-auth')return{ensureValid(){throw Error('auth prohibited')}};if(x==='./dhan-rate')return{run:(lane,gap,fn)=>fn(),stats:()=>({})};if(x==='./contract-name')return{noteExpiryList(){throw Error('unrequested expiry path')}};if(x==='./safe-write')return{readJsonSync:()=>({map:{RELIANCE:{options:{underlyingSecurityId:1,segment:'E',lotSizes:[500]}}}})};throw Error('unmocked dependency '+x)};
 vm.runInNewContext(fs.readFileSync(path.join(ROOT,name),'utf8'),{module:m,exports:m.exports,require:req,process:{env:{}},__dirname:ROOT,Date:Clock,console,AbortSignal,setTimeout:()=>{throw Error('unexpected timer')}},{filename:name});return m.exports;
}
(async()=>{
 // Real Dhan adapter normalization must reject malformed raw values BEFORE general Number coercion.
 for(const bad of [false,true,' ',[],[1],null]){
  const clock={now},D=adapter('dhan-chain.js',clock).DhanChain,d=new D({now:()=>clock.now,tokenProvider:async()=>({ok:true,token:'synthetic-fixture'})});
  d._post=async()=>{clock.now+=2000;return{ok:true,status:200,json:{data:{last_price:1401,oc:{'1400':{ce:{last_price:20,implied_volatility:24,greeks:Object.fromEntries(fields.map(k=>[k,bad]))},pe:{last_price:19,greeks:{delta:0,gamma:0,theta:0,vega:0}}}}}}}};
  const r=await d.getFull('RELIANCE',{expiry:'2026-12-28'});ok(r.ok,'Dhan fixture success');eq(r.source,'dhan','Dhan source');eq(r.receivedAt,now+2000,'Dhan response processing time');eq(r.expiry,'2026-12-28','explicit stock expiry unchanged');
  for(const k of fields){eq(r.rows[0].call_options.option_greeks[k],null,'Dhan rejects raw '+k);eq(r.rows[0].put_options.option_greeks[k],0,'Dhan retains zero '+k);}
 }
 // Upstox completion time and source survive cache reuse without fabricating a fresh Greek time.
 const clock={now},U=adapter('stock-chain.js',clock).StockChain,u=new U({token:'synthetic-fixture',universe:new Map([['RELIANCE',{f:1,k:'fixture'}]]),minGapMs:60000});let calls=0;
 u._get=async p=>{calls++;clock.now+=1000;return{ok:true,status:200,json:{data:p.startsWith('/option/contract')?[{expiry:'2026-11-23'}]:raw('upstox').rows}}};
 const first=await u.getFull('RELIANCE');eq(first.source,'upstox','Upstox explicit source');eq(first.at,now+2000,'legacy at unchanged');eq(first.receivedAt,first.at,'local completion aliases at');clock.now+=10000;const cached=await u.getFull('RELIANCE');ok(cached.cached,'cache reused');eq(cached.receivedAt,first.receivedAt,'cache keeps original receipt');eq(calls,2,'cache performs no extra fake request');
 const rec=SO.buildRecord('RELIANCE',cached,null,{now:clock.now});eq(rec.greeksEvidence.receivedAt,now+2000,'old receipt not replaced by new record time');eq(rec.greeksEvidence.recordAt,clock.now,'request time still separate');eq(rec.greeksEvidence.providerAt,null,'no invented provider timestamp');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'stock-greeks-'));
 try{
  let at=now;const provider={getFull:async()=>{at+=2000;return{...raw(),receivedAt:at}}};
  const store=new SO.StockOptionsStore({chain:provider,dir,universe:new Map(),now:()=>at});const live=await store.refresh('RELIANCE');eq(live.at,now,'refresh samples request start');eq(live.greeksEvidence.receivedAt,now+2000,'refresh keeps later receipt');
  const file=path.join(dir,'2026-11-06.jsonl'),saved=JSON.parse(fs.readFileSync(file,'utf8').trim());eq(saved.strikes[0].length,27,'new archive width');eq(saved.greeksEvidence,live.greeksEvidence,'evidence persists exactly');
  const restored=new SO.StockOptionsStore({chain:provider,dir,universe:new Map(),now:()=>now+100000});restored.restoreToday();const rr=restored.latest.get('RELIANCE'),api=T.chainOf(rr);
  for(const side of ['ce','pe'])for(const k of fields){eq(rr.strikes[0][side][k],live.strikes[0][side][k],'roundtrip '+side+k);eq(api.strikes[0][side][k],live.strikes[0][side][k],'API roundtrip '+side+k);eq(api.strikes[0][side].greekSources[k],'broker','roundtrip source '+side+k);}
  eq(api.greeksEvidence.receivedAt,now+2000,'restore does not freshen receipt');eq(api.greeksEvidence.providerAt,null,'restore keeps unknown observation time');
  const variants=[{cols:LEGACY.slice(0,11),name:'old11'},{cols:LEGACY,name:'old19'},{cols:null,name:'unnamed',extra:true},{cols:[...SO.STRIKE_COLS].reverse(),name:'reordered'},{cols:['k','ceDelta','peTheta'],name:'partial'},{cols:SO.STRIKE_COLS,name:'malformed'}];
  for(const v of variants){const folder=path.join(dir,v.name);fs.mkdirSync(folder);const cols=v.cols||LEGACY;const idx=k=>SO.STRIKE_COLS.indexOf(k);let arr=cols.map(k=>saved.strikes[0][idx(k)]);if(v.extra)arr.push(99,98,97,96,95,94,93,92);if(v.name==='malformed')for(let i=19;i<27;i++)arr[i]=i%2?false:' ';
   const row={...saved,strikes:[arr]};delete row.greeksEvidence;if(v.cols)row.strikeCols=v.cols;else delete row.strikeCols;const f=path.join(folder,'2026-11-06.jsonl'),text=JSON.stringify(row)+'\n';fs.writeFileSync(f,text);
   const s=new SO.StockOptionsStore({chain:provider,dir:folder,universe:new Map(),now:()=>now});s.restoreToday();const r=s.latest.get('RELIANCE'),view=T.chainOf(r);eq(fs.readFileSync(f,'utf8'),text,'legacy bytes preserved '+v.name);eq(view.greeksEvidence.origin,'UNRECORDED','missing evidence not fabricated '+v.name);eq(view.greeksEvidence.receivedAt,null,'legacy no invented receipt '+v.name);
   for(const side of ['ce','pe'])for(const k of fields){const named=side+k[0].toUpperCase()+k.slice(1),present=v.cols&&v.cols.includes(named)&&v.name!=='malformed';eq(r.strikes[0][side][k],present?live.strikes[0][side][k]:null,'named archive decode '+v.name+side+k);eq(view.strikes[0][side].greekSources[k],null,'unrecorded source '+v.name+side+k);}
  }
  for(const marker of [{modelFallback:true,origin:'MODEL'},{unresolved:true}]){const marked={...live,greeksEvidence:{...live.greeksEvidence,...marker}};for(const k of fields){eq(T.chainOf(marked).strikes[0].ce.greekSources[k],null,'explicit saved marker not relabeled broker');eq(G.sources(greeks,marked.greeksEvidence)[k],null,'direct source check respects explicit marker');}}
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
 console.log('stock Greek preservation: '+n+' checks passed');
})().catch(e=>{console.error(e);process.exitCode=1});