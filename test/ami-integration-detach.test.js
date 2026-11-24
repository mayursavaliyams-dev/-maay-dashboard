'use strict';
// Offline tests: no server.js boot, broker, production files, or history writes.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const A = require('../ami-integration');
assert.equal(A.enabled, false);
const source = fs.readFileSync(require.resolve('../ami-integration'),'utf8');
function isolated(content) {
  const sandbox = {module:{exports:{}},__dirname:__dirname,require:n=>n==='fs'?{readFileSync:()=>{if(content instanceof Error) throw content; return content;}}:require(n)};
  vm.runInNewContext(source,sandbox); return sandbox.module.exports;
}
for (const input of ['{}','{"enabled":"true"}','bad json',new Error('missing')]) assert.equal(isolated(input).enabled,false);
const enabled = isolated('{"enabled":true}'); assert.equal(enabled.enabled,true);
function response(){return {headers:{},setHeader(k,v){this.headers[k]=v;},status(n){this.code=n;return this;},type(v){this.mime=v;return this;},json(v){this.body=v;return this;},send(v){this.body=v;return this;}};}
const blocked=['/api/amibroker/order','/api/amibroker/signal','/api/amibroker/webhook','/api/amibroker/push-signal','/api/amibroker/reset-signal','/api/amibroker/signals-all','/api/ami-signals/build-symbols','/api/ami-feed','/api/ami-feed/status','/api/ami-export/kit','/api/ami-export/eod','/api/ami-export-panel/summary','/API/AMIBROKER/ORDER/','/api/amibroker/%6Frder'];
for(const route of blocked) for(const method of ['GET','POST','HEAD']){
  let calls=0; const res=response(); A.gate({path:route,method},res,()=>calls++);
  assert.equal(calls,0,route); assert.equal(res.code,503,route); assert.equal(res.body.error,'AMIBROKER_TEMPORARILY_DISABLED');
}
for(const route of ['/ami-signals.html','/ami-feed.html','/ami-heatmap.html','/ami-export-panel.html']){
  const res=response(); A.gate({path:route},res,()=>assert.fail('page bypass')); assert.equal(res.code,200); assert(res.body.includes('અસ્થાયી'));
}
for(const route of ['/api/signal','/api/stock/candles','/api/ema-scanner','/api/tradingview','/signal-heatmap.html','/dashboard.html']){
 let calls=0;A.gate({path:route},response(),()=>calls++);assert.equal(calls,1,route);
}
let resumed=0;enabled.gate({path:'/api/amibroker/order'},response(),()=>resumed++);assert.equal(resumed,1);
// Actual data module excludes Ami votes, while preserving explicit non-Ami candle fallback.
const signals=require('../ami-signals');
assert.deepEqual(signals.loadRows().rows,[]); assert.equal(signals.indexView('NIFTY').usable,false);
const routes={};signals({get:(p,f)=>routes[p]=f}, {candleFallback:async()=>({source:'fixture-dhan',intervalMin:1440,candles:[{t:1,o:2,h:3,l:1,c:2}]})});
(async()=>{
 const res=response();await routes['/api/stock/candles']({query:{symbol:'TEST'}},res);assert.equal(res.body.source,'fixture-dhan');assert.equal(res.body.candles.length,1);assert(res.body.note.includes('temporarily disabled'));
 const available=response();routes['/api/stock/candles/available']({},available);assert.deepEqual(available.body.symbols,[]);assert.equal(available.body.disabled,true);
 const emptyRoutes={};signals({get:(p,f)=>emptyRoutes[p]=f},{candleFallback:async()=>null});
 const empty=response();await emptyRoutes['/api/stock/candles']({query:{symbol:'TEST'}},empty);assert.equal(empty.body.reason,'AMIBROKER_TEMPORARILY_DISABLED');assert(!empty.body.detail.includes('/api/ami-signals'));
 const server=fs.readFileSync(path.join(__dirname,'../server.js'),'utf8');
 assert(server.indexOf('AMI.mount(app)')<server.indexOf('app.use(express.static'));
 for(const fragment of ['if (AMI.enabled) amiBridge.registerRoutes','if (AMI.enabled) {\n  try { _consolidateAmiSignals()',"if (AMI.enabled) try { require('./ami-export.mount.js')","if (AMI.enabled) try { require('./ami-export-panel.mount.js')"]){ assert(server.replace(/\r/g,'').includes(fragment),fragment); }
 assert(fs.readFileSync(path.join(__dirname,'../orb-scanner.js'),'utf8').includes("if (require('./ami-integration').enabled) AF ="));
 console.log('PASS: offline config fail-closed/resume, all Ami route methods blocked, preserved routes, empty votes, Dhan fallback, guarded timers/export mount');
})().catch(e=>{console.error(e);process.exitCode=1;});
