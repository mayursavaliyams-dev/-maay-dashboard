 'use strict';
// @test:unit @test:integration @test:regression @test:failure
// Full census source, all filesystem/archive/gzip/persistence in memory; no provider imports.
const fs=require('fs'),path=require('path'),vm=require('vm'),assert=require('assert');
const sourcePath=process.argv[2]||path.join(__dirname,'..','tools','capture-census.js');
const source=fs.readFileSync(sourcePath,'utf8');
const publication=require(path.join(path.dirname(sourcePath),'census-publication.js'));
const DAY='2026-11-06',at=m=>Date.parse(DAY+'T00:00:00Z')-19800000+m*60000;
let checks=0,failed=0;
function eq(a,b,label){checks++;try{assert.deepStrictEqual(JSON.parse(JSON.stringify(a)),b,label);}catch(e){failed++;console.error('FAIL '+label+': '+e.message.slice(0,150));}}
function ok(a,label){checks++;if(!a){failed++;console.error('FAIL '+label);}}
const alert=(extra={})=>({day:DAY,at:at(560),rule:'volBurst',contract:{sym:'ITC',type:'CE',strike:400,expiry:'2026-11-23'},...extra});
function run(alertText,{official=false}={}){
 const dirs={optCandles:'index',optArchive:'archive',blastMin:'stock',alerts:'alerts',writing:'writing',cards:'cards',out:'output'},files=new Map(),writes=[];
 if(alertText!==undefined)files.set(path.join(dirs.alerts,`alerts-${DAY}.jsonl`),alertText);
 const idx={date:DAY,savedAt:at(1000),series:{'NIFTY|25000|CE':[]}},snaps=[{keys:['ITC|CE|400|2026-11-23'],at:at(560)}];
 for(let m=555;m<930;m++)idx.series['NIFTY|25000|CE'].push([at(m),m<562?2:6,m<562?2:6,m<562?2:6,m<562?2:6]);
 // Preserve one valid traded index start, not a repeated flat observation.
 idx.series['NIFTY|25000|CE'][561-555]=[at(561),2,2.1,2,2.1];
 for(let m=560;m<930;m++)snaps.push({t:at(m)+1000,m,p:[m<562?2:6],v:[100+(m-560)*100]});
 files.set(path.join(dirs.blastMin,DAY+'.jsonl.gz'),snaps.map(x=>JSON.stringify(x)).join('\n'));
 const fakeFs={existsSync:f=>files.has(f),readFileSync:f=>{if(!files.has(f))throw Error('Unexpected read '+f);return files.get(f)},readdirSync:()=>[]};
 const mod={exports:{}};
 const req=n=>{if(n==='fs')return fakeFs;if(n==='path')return path;if(n==='zlib')return{gunzipSync:x=>({toString:()=>x})};if(n==='./census-publication')return publication;if(n.endsWith('opt-candles-archive.js'))return{readDay:()=>idx};if(n.endsWith('safe-write.js'))return{withLock:(f,fn)=>fn(),writeJsonSync:(f,x)=>writes.push([f,x])};throw Error('Unmocked require '+n)};
 vm.runInNewContext(source,{module:mod,exports:mod.exports,require:req,__dirname:path.dirname(sourcePath),Map,Set,Date,console:{log(){},error(){}}},{filename:sourcePath});
 const stockOff=snaps.slice(1).map(r=>({t:at(r.m),o:r.p[0],h:r.p[0],l:r.p[0],c:r.p[0],v:100}));
 const indexOff=idx.series['NIFTY|25000|CE'].map(([t,o,h,l,c])=>({t,o,h,l,c}));
 const officialLoader=()=>({ok:true,calls:0,get:sym=>sym==='ITC'?stockOff:indexOff,missingWhy:()=>null});
 const result=mod.exports.census(DAY,dirs,{iter:10,...(official?{bars:'official',officialLoader}:{})});
 return{result,writes,api:mod.exports,dirs};
}
const encode=rows=>rows.map(x=>JSON.stringify(x)).join('\n');
function unavailable(text,label,options){const f=run(text,options),r=f.result;
 eq(r.moves.length,2,label+' independent moves');eq(r.summary.baseRate.moves2x,2,label+' base rate');
 eq(r.moves.map(m=>m.capture),[null,null],label+' capture null');eq(r.summary.acceptance,null,label+' acceptance null');eq(r.summary.random2x,null,label+' random null');
 for(const src of ['all','INDEX','STOCK'])for(const field of ['EARLY','LATE','MISSED','recallEarly','clusters'])eq(r.summary.x2[src][field],null,label+' '+src+' '+field);
 eq(r.sources.alerts,null,label+' source not promoted');ok(typeof r.captureReason==='string'&&r.captureReason.length>0,label+' reason');eq(f.writes.length,0,label+' census writes zero');
 ok(r.coverage.alertInputs&&r.coverage.alertInputs.status!=='usable',label+' unusable diagnostics');
 eq(r.coverage.priceInputs.status,'usable',label+' independent valid price publication readiness');
 eq(r.moves.map(m=>m.firstSign),[null,null],label+' no alert-derived first sign');
 // Price-only publication remains permitted, in memory only.
 f.api.publishReport(r,'diagnostic-output');eq(f.writes.length,1,label+' valid price-only publication preserved');
 return r;
}
const invalidRows=[null,false,7,'text',[],{},alert({day:'2026-11-05'}),alert({at:null}),alert({at:'1793937000000'}),alert({at:1e300}),alert({at:at(0)-1}),alert({at:at(1440)}),alert({rule:''}),alert({rule:'   '}),alert({rule:7}),alert({rule:null})];
for(const [i,row]of invalidRows.entries()){unavailable(encode([row]),'invalid '+i);unavailable(encode([alert(),row]),'mixed '+i);}
unavailable(undefined,'missing');unavailable(' \n\n','empty');unavailable('{bad','bad JSON');unavailable(encode([alert()])+'\n{bad','mixed bad JSON');unavailable(encode([alert({day:'2026-11-05'})]),'official invalid',{official:true});
for(const [label,rows,status]of [
 ['matching',[alert()],'EARLY'],['nonmatching',[alert({contract:{sym:'OTHER',type:'PE'}})],'MISSED'],
 ['ops only',[alert({rule:'rateLimit'})],'MISSED'],['fact only',[alert({rule:'milestone'})],'MISSED'],
 ['unknown rule',[alert({rule:'newRuleNotInRegistry'})],'EARLY'],['day start',[alert({at:at(0)})],'EARLY'],['day end',[alert({at:at(1440)-1})],'MISSED'],
 ['outside market',[alert({at:at(480)})],'EARLY'],['no subject or side',[{day:DAY,at:at(560),rule:'pcRestart'}],'MISSED'],
]){const{result:r}=run(encode(rows));eq(r.coverage.alertInputs&&r.coverage.alertInputs.status,'usable',label+' status');eq(r.moves.find(m=>m.src==='STOCK').capture?.status,status,label+' stock classification');ok(r.summary.acceptance!==null,label+' acceptance');ok(r.summary.random2x!==null,label+' random available');eq(r.coverage.alertInputs&&r.coverage.alertInputs.invalidRows,0,label+' no invalid');}
console.log(`capture-census alert evidence: ${checks-failed}/${checks} checks PASS; ${failed} failures`);if(failed)process.exitCode=1;
