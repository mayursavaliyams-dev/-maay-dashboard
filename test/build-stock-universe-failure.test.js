'use strict';
// @test:failure @test:integration - execute the real builder with fake HTTPS/fs.
const assert=require('assert'),fs=require('fs'),path=require('path'),vm=require('vm'),zlib=require('zlib');
const {EventEmitter}=require('events');
const ROOT=path.join(__dirname,'..'),FILE=path.join(ROOT,'scripts/build-stock-universe.js'),OUT=path.join(ROOT,'data/stock-universe.json');
const source=fs.readFileSync(FILE,'utf8');
const existing=JSON.stringify({builtAt:'2026-09-01T17:11:27.178Z',marker:'EXISTING_COMPLETE_UNIVERSE',stocks:[{s:'KEEPNSE',e:'NSE'},{s:'KEEPBSE',e:'BSE'}]});
const nse=[
 {segment:'NSE_EQ',instrument_type:'EQ',trading_symbol:'AAA',name:'A Limited',instrument_key:'NSE_EQ|1'},
 {segment:'NSE_EQ',instrument_type:'SM',trading_symbol:'SMALL',name:'Small Limited',instrument_key:'NSE_EQ|2'},
 {segment:'NSE_EQ',instrument_type:'GS',trading_symbol:'BOND',name:'Debt',instrument_key:'NSE_EQ|3'}
];
const bse=[
 {segment:'BSE_EQ',instrument_type:'A',trading_symbol:'AAA',name:'A Cross Listed',instrument_key:'BSE_EQ|1'},
 {segment:'BSE_EQ',instrument_type:'B',trading_symbol:'BBB',name:'B Limited',instrument_key:'BSE_EQ|2'},
 {segment:'BSE_FO',instrument_type:'CE',underlying_symbol:'AAA'},
 {segment:'BSE_EQ',instrument_type:'F',trading_symbol:'DEBT',name:'Bond',instrument_key:'BSE_EQ|3'}
];
let assertions=0;const eq=(a,b)=>{assert.deepStrictEqual(a,b);assertions++;};
async function execute(scenario={}){
 let exitCode=null,data=existing;const writes=[],calls=[],logs=[];
 const fakeFs={
  mkdirSync:()=>{},
  writeFileSync:(file,bytes)=>{if(exitCode!==null)return;assert.equal(file,OUT);writes.push(String(bytes));data=String(bytes);},
  statSync:file=>{assert.equal(file,OUT);return {size:Buffer.byteLength(data)};}
 };
 const https={get:(url,_options,callback)=>{
  const req=new EventEmitter(),exchange=url.includes('/NSE.json.gz')?'NSE':'BSE';calls.push(exchange);
  const spec=scenario[exchange]||{};
  queueMicrotask(()=>{
   if(spec.network){req.emit('error',Error('SYNTHETIC_NETWORK_FAILURE'));return;}
   const res=new EventEmitter();res.statusCode=spec.http||200;res.resume=()=>{};callback(res);
   if(res.statusCode!==200)return;
   const text=spec.invalidJson?'not-json':JSON.stringify(Object.hasOwn(spec,'rows')?spec.rows:exchange==='NSE'?nse:bse);
   const bytes=spec.invalidGzip?Buffer.from('not-gzip'):zlib.gzipSync(Buffer.from(text));
   res.emit('data',bytes);res.emit('end');
  });return req;
 }};
 class FixedDate extends Date{constructor(...args){super(...(args.length?args:['2026-11-08T07:50:00Z']));}static now(){return Date.parse('2026-11-08T07:50:00Z');}}
 const context={__dirname:path.dirname(FILE),Buffer,Date:FixedDate,console:{log:(...v)=>{if(exitCode===null)logs.push(v.join(' '));},error:(...v)=>{if(exitCode===null)logs.push(v.join(' '));}},process:{exit:code=>{if(exitCode===null)exitCode=code;}},
  require:name=>{if(name==='fs')return fakeFs;if(name==='path')return path;if(name==='https')return https;if(name==='zlib')return zlib;throw Error('UNEXPECTED_DEPENDENCY');}};
 let timer;
 try{await Promise.race([vm.runInNewContext(source,context,{filename:FILE,timeout:2000}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('BUILDER_TIMEOUT')),2000);})]);}
 finally{clearTimeout(timer);}
 return {exitCode,data,writes,calls,logs};
}
async function main(){
 const results=[];
 const cases=[
  ['NSE network failure',{NSE:{network:true}}],['BSE network failure',{BSE:{network:true}}],
  ['NSE HTTP503',{NSE:{http:503}}],['BSE corrupt gzip',{BSE:{invalidGzip:true}}],
  ['NSE invalid JSON',{NSE:{invalidJson:true}}],['NSE empty successful response',{NSE:{rows:[]}}],
  ['BSE empty successful response',{BSE:{rows:[]}}],
  ['NSE equity rows have no usable symbol',{NSE:{rows:[{segment:'NSE_EQ',instrument_type:'EQ',name:'Missing symbol'}]}}],
  ['BSE equity rows have no usable symbol',{BSE:{rows:[{segment:'BSE_EQ',instrument_type:'A',trading_symbol:'  '}]}}],
  ['NSE has no admitted equities',{NSE:{rows:[{segment:'NSE_EQ',instrument_type:'GS',trading_symbol:'DEBT'}]}}],
  ['Non-array source JSON',{NSE:{rows:{rows:[]}}}],['Both downloads fail',{NSE:{network:true},BSE:{network:true}}]
 ];
 for(const [name,scenario]of cases){
  const observed=await execute(scenario);
  try{eq(observed.exitCode,1);eq(observed.writes.length,0);eq(observed.data,existing);results.push({name,state:'PASS'});}
  catch(_){results.push({name,state:'FAIL',observedExitCode:observed.exitCode,observedWrites:observed.writes.length,existingBytesPreserved:observed.data===existing});}
 }
 const success=await execute();
 try{
  eq(success.exitCode,0);eq(success.writes.length,1);eq(success.calls,['NSE','BSE']);
  const output=JSON.parse(success.data);
  eq(output.counts,{NSE:2,BSE:2,unique:3,fno:1});eq(output.stocks.map(x=>x.s),['AAA','BBB','SMALL']);
  eq(output.stocks.find(x=>x.s==='AAA'),{s:'AAA',n:'A Limited',e:'NSE',t:'EQ',f:1,k:'NSE_EQ|1'});
  eq(output.stocks.find(x=>x.s==='BBB').f,0);eq(output.stocks.find(x=>x.s==='SMALL').t,'SM');
  results.push({name:'Complete success preserves filters/ranking inputs/NSE priority/cross-exchange FNO mark',state:'PASS'});
 }catch(e){results.push({name:'Complete success',state:'FAIL',error:e.message});}
 const result={status:results.every(x=>x.state==='PASS')?'PASS':'FAIL',assertions,cases:results,
  scope:'Actual refresh entrypoint with synthetic HTTPS/gzip/fs;no production file or network operation',providerRequests:0,productionWrites:0,orders:0};
 console.log(JSON.stringify(result));if(result.status!=='PASS')process.exitCode=1;
}
main().catch(e=>{console.error(e.stack);process.exitCode=1;});
