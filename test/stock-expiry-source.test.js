'use strict';
// @test:unit @test:integration @test:regression @test:failure
// Stock-only fixtures, injected provider and temp archive; no server/provider imports.
const fs=require('fs'),path=require('path'),os=require('os'),Module=require('module'),assert=require('assert');
const ROOT=path.join(__dirname,'..');
function load(file){const filename=path.join(ROOT,'stock-options.js'),m=new Module(filename,module);m.filename=filename;m.paths=Module._nodeModulePaths(ROOT);m._compile(fs.readFileSync(file,'utf8'),filename);return m.exports;}
const SO=process.argv[2]?load(process.argv[2]):require('../stock-options');
let checks=0,failures=0;
function eq(a,b,label){checks++;try{assert.deepStrictEqual(JSON.parse(JSON.stringify(a)),b,label);}catch(e){failures++;console.error('FAIL '+label+': '+e.message.slice(0,160));}}
function ok(a,label){checks++;if(!a){failures++;console.error('FAIL '+label);}}
const now=Date.parse('2026-11-06T10:30:00+05:30');
const chain={ok:true,expiry:'2026-11-23',rows:[{strike_price:1400,underlying_spot_price:1401,
 call_options:{instrument_key:'NSE_FNO|fixture-ce',market_data:{ltp:12,oi:100,prev_oi:90,volume:40,bid_price:11,ask_price:13,bid_qty:10,ask_qty:12},option_greeks:{iv:24,delta:.5,gamma:.001,theta:-2,vega:3}},
 put_options:{instrument_key:'NSE_FNO|fixture-pe',market_data:{ltp:9,oi:0,prev_oi:0,volume:0,bid_price:8,ask_price:10,bid_qty:0,ask_qty:10},option_greeks:{iv:26,delta:0,gamma:0,theta:0,vega:0}}}]};
const sourceCases=[['dhan','dhan-chain.expiry'],['upstox','upstox-contract (nearest)'],[undefined,'upstox-contract (nearest)'],[null,'upstox-contract (nearest)'],['','upstox-contract (nearest)'],['another-broker','chain.expiry (source unverified)'],['Dhan','chain.expiry (source unverified)'],[false,'chain.expiry (source unverified)'],[0,'chain.expiry (source unverified)'],[{},'chain.expiry (source unverified)'],[[],'chain.expiry (source unverified)']];
function withoutSource(r){const clone=JSON.parse(JSON.stringify(r));delete clone.greeksEvidence;for(const k of ['spot','strikes','expiry'])delete clone.ind[k].src;return clone;}
for(const [source,label] of sourceCases)for(const expiry of ['2026-11-23','2026-12-28',null,undefined]){
 const input={...chain,source,expiry},before=JSON.stringify(input),legacy=SO.buildRecord('RELIANCE',{...chain,expiry},null,{now});
 const r=SO.buildRecord('RELIANCE',input,null,{now});
 eq(r.ind.expiry.src,label,'expiry source '+String(source)+' '+String(expiry));eq(r.ind.expiry.v,expiry||null,'expiry value unchanged');
 eq(withoutSource(r),withoutSource(legacy),'all numeric and remaining record fields unchanged (provider evidence tested separately)');eq(JSON.stringify(input),before,'input not mutated');
 eq(r.strikes[0].pe.delta,0,'genuine feed delta zero retained');eq(r.strikes[0].ce.delta,.5,'feed delta retained');eq(r.ind.atmIv.v,25,'IV mean unchanged');
 const sourcePrefix=source?String(source):'upstox';eq(r.ind.spot.src,sourcePrefix+'-chain.underlying_spot_price','existing spot attribution unchanged');eq(r.ind.strikes.src,sourcePrefix+'-chain rows','existing strike attribution unchanged');
 if(source==='dhan')ok(!/nearest|upstox|master|expirylist/i.test(r.ind.expiry.src),'Dhan label makes no unsupported origin/selection claim');
}
for(const input of [null,undefined,{rows:[]},{source:'dhan',rows:[]},{source:'unknown',rows:[]}]){
 const r=SO.buildRecord('RELIANCE',input,null,{now});eq(r.ind.expiry.v,null,'missing expiry stays null');eq(r.ok,false,'missing chain remains unavailable');
}
// Source-only correction must also preserve computed changes against the previous read.
for(const source of ['dhan','upstox']){
 const a=SO.buildRecord('RELIANCE',{...chain,source},null,{now}),b=SO.buildRecord('RELIANCE',{...chain,source},a,{now:now+60000});
 eq(b.delta.ceOi,0,'zero OI change stays measured');eq(b.delta.atmCeLtpPct,0,'zero premium change stays measured');eq(b.delta.sinceMs,60000,'interval unchanged');eq(b.ind.expiry.src,source==='dhan'?'dhan-chain.expiry':'upstox-contract (nearest)','label survives subsequent sweep');
}
(async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'stock-expiry-source-'));
 try{
  const provider={getFull:async()=>({...chain,source:'dhan'})};
  const store=new SO.StockOptionsStore({chain:provider,universe:new Map([['RELIANCE',{s:'RELIANCE',f:1}]]),dir,now:()=>now});
  const r=await store.refresh('RELIANCE');eq(r.ind.expiry.src,'dhan-chain.expiry','injected stock refresh uses supplied provider');
  const file=path.join(dir,'2026-11-06.jsonl'),saved=JSON.parse(fs.readFileSync(file,'utf8').trim());
  eq(saved.ind.expiry.src,'dhan-chain.expiry','future archive keeps corrected source');eq(saved.strikeCols,SO.STRIKE_COLS,'archive columns unchanged');eq(saved.strikes[0].length,SO.STRIKE_COLS.length,'archive row width unchanged');
  const restored=new SO.StockOptionsStore({chain:provider,universe:new Map(),dir,now:()=>now});restored.restoreToday();eq(restored.latest.get('RELIANCE').ind.expiry.src,'dhan-chain.expiry','new label restores verbatim');
  // An older record is historical evidence and is not silently relabelled at read time.
  const historical={...saved,symbol:'TCS',ind:{...saved.ind,expiry:{v:saved.ind.expiry.v,src:'upstox-contract (nearest)'}}};
  fs.appendFileSync(file,JSON.stringify(historical)+'\n');const before=fs.readFileSync(file,'utf8');
  const oldReader=new SO.StockOptionsStore({chain:provider,universe:new Map(),dir,now:()=>now});oldReader.restoreToday();eq(oldReader.latest.get('TCS').ind.expiry.src,'upstox-contract (nearest)','historical source preserved');eq(fs.readFileSync(file,'utf8'),before,'restore never rewrites archive');
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
 console.log(`stock expiry source: ${checks-failures}/${checks} checks PASS; ${failures} failures`);if(failures)process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1});