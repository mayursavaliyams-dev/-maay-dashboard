'use strict';
// @test:unit @test:integration @test:regression @test:failure
// Executes the actual snapshot normalizer and analyzer in isolated VMs. No server
// import, provider, network, process activation or writes. Registry time is injected.
const assert=require('assert'),fs=require('fs'),path=require('path'),vm=require('vm');
const ROOT=path.join(__dirname,'..');
const server=fs.readFileSync(process.argv[2]||path.join(ROOT,'server.js'),'utf8');
const analyzerSource=fs.readFileSync(path.join(ROOT,'option-analyzer.js'),'utf8');
function slice(start,end){const a=server.indexOf(start),b=server.indexOf(end,a+start.length);assert(a>=0&&b>a,'snapshot source boundaries');return server.slice(a,b);}
const num=slice('const _numOrNull =','\n/* Format a number');
const normalize=slice('    const normalizeLeg =','\n    const strikes = (chain?.strikes || [])');
let checks=0,failures=0;
function eq(actual,expected,label){checks++;try{assert.deepStrictEqual(JSON.parse(JSON.stringify(actual)),expected,label);}catch(e){failures++;console.error('FAIL '+label+': '+e.message.slice(0,160));}}
function ok(value,label){checks++;if(!value){failures++;console.error('FAIL '+label);}}
function analyzer(time){const mod={exports:{}};vm.runInNewContext(analyzerSource,{module:mod,exports:mod.exports,require:name=>{if(name==='./instrument-registry.js')return{timeToExpiryYears:()=>time};throw Error('Unexpected dependency '+name)}});return new mod.exports();}
function run(leg,{time=null,type='CE',fallback,override=false,bsm=false}={}){
 const a=analyzer(time),updates=[];let fallbackCalls=0;
 const realCalculate=a.calculateGreeks.bind(a);
 a.calculateGreeks=(...args)=>{fallbackCalls++;if(bsm)throw Error('BSM must bypass fallback');return override?fallback:realCalculate(...args)};
 const context={inst:'NIFTY',spot:24000,_bsmT:7/365,optionAnalyzer:a,_numOrNull:null,_updateOptHL:(...args)=>updates.push(args),_getOptHL:()=>({high:10,low:1}),_noteCatch:()=>{throw Error('Unexpected IV exception')}};
 const fn=vm.runInNewContext(num+'\n'+normalize+'\nnormalizeLeg;',context);
 return {row:fn(leg,type,24000),updates,fallbackCalls,a};
}
const G=['delta','gamma','theta','vega'];
const feed={delta:0,gamma:0.002,theta:-3,vega:12};
const base={ltp:5,iv:24,oi:100,changeOI:0,volume:50,bid:4.9,ask:5.1,securityId:'fixture'};
// Actual unresolved analyzer output must never be promoted, for either option side
// or any subset of genuine vendor Greeks. The true feed zero remains a feed zero.
for(const type of ['CE','PE'])for(const time of [null,0,-1,NaN])for(let mask=0;mask<16;mask++){
 const leg={...base};for(let i=0;i<4;i++)if(mask&(1<<i))leg[G[i]]=feed[G[i]];
 const {row,updates,fallbackCalls}=run(leg,{time,type});
 for(let i=0;i<4;i++){const g=G[i],present=!!(mask&(1<<i));eq(row[g],present?feed[g]:null,type+' unresolved '+String(time)+' mask'+mask+' '+g);eq(row[g+'Src'],present?'feed':null,'source '+g);}
 eq(row.iv,24,'observed IV retained');eq(row.ivSource,'feed','IV provenance unchanged');eq(row.oi,100,'OI retained');eq(row.changeOI,0,'measured OI zero retained');eq(updates.length,1,'one existing H/L update');eq(fallbackCalls,1,'existing fallback call count');
}
// Resolved legacy fallback and its genuine zero values retain their exact values.
for(const type of ['CE','PE']){
 const reference=analyzer(7/365).calculateGreeks(24000,type,24000,'NIFTY');
 const {row}=run(base,{time:7/365,type});
 for(const g of G){eq(row[g],reference[g],'resolved actual '+type+' '+g);eq(row[g+'Src'],'model','resolved source '+g);}
}
for(const values of [{delta:0,gamma:0,theta:0,vega:0},{delta:.5,gamma:.002,theta:-2,vega:20,unresolved:false}]){
 const {row}=run(base,{override:true,fallback:values});
 for(const g of G){eq(row[g],values[g],'resolved model values '+g);eq(row[g+'Src'],'model','resolved model label '+g);}
}
// A marked-unresolved object is rejected even if its placeholders are nonzero.
for(const values of [{...feed,unresolved:true},null,undefined,{}]){
 let result;try{result=run(base,{override:true,fallback:values});}catch(e){ok(false,'missing fallback must not throw: '+e.message);continue;}
 for(const g of G){eq(result.row[g],null,'unavailable fallback '+g);eq(result.row[g+'Src'],null,'unavailable source '+g);}
}
// Field-level absence remains unavailable, not zero; feed takes precedence.
for(const invalid of [null,undefined,'',NaN,Infinity,'not-a-number']){
 const fallback=Object.fromEntries(G.map(g=>[g,invalid]));const {row}=run(base,{override:true,fallback});
 for(const g of G){eq(row[g],null,'invalid field '+g);eq(row[g+'Src'],null,'invalid field source '+g);}
 const fed=run({...base,...feed},{override:true,fallback}).row;
 for(const g of G){eq(fed[g],feed[g],'feed priority '+g);eq(fed[g+'Src'],'feed','feed priority source '+g);}
}
// Real primary IV solver/raw Greeks still work when registry fallback is unresolved.
for(const type of ['CE','PE']){
 const a=analyzer(null),T=7/365,sigma=.24,premium=a.blackScholesPrice(24000,24000,T,.065,sigma,type);
 const {row,fallbackCalls}=run({...base,iv:null,ltp:premium},{bsm:true,type});
 ok(row.iv>0,'primary BSM IV resolved '+type);eq(row.ivSource,'bsm','primary BSM IV source');eq(fallbackCalls,0,'primary BSM skips registry fallback');
 for(const g of G){ok(Number.isFinite(row[g]),'primary BSM finite '+g);eq(row[g+'Src'],'model','primary BSM source '+g);}
}
eq(run(null).row,{},'absent leg preserved');eq(run(null).updates.length,0,'absent leg no H/L update');
console.log(`snapshot unresolved Greeks: ${checks-failures}/${checks} checks PASS; ${failures} failures`);
if(failures)process.exitCode=1;