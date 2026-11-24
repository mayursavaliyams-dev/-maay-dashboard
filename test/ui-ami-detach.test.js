'use strict';
// Read-only VM fixtures: no bot, broker, browser, or ledger calls.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const root = path.join(__dirname,'..');
const html = fs.readFileSync(path.join(root,'public/dashboard.html'),'utf8');
const rail = fs.readFileSync(path.join(root,'public/js/rail.js'),'utf8');
const script = html.slice(html.indexOf('/* AmiBroker bridge card — reads'),html.indexOf('<script src="/js/gb2-alert.js">')).replace(/<\/script>\s*$/,'');
async function fixture(reply, shared, failed) {
  const calls=[], timers=[], attrs={};
  const node={addEventListener(){},querySelector(){return {textContent:''};},innerHTML:''};
  const ctx={window:{},document:{getElementById:()=>node,documentElement:{setAttribute:(k,v)=>{attrs[k]=v;}},querySelector:()=>null},fetch:async p=>{calls.push(p);if(failed)throw Error('offline');return {ok:true,json:async()=>p==='/api/integrations/amibroker'?reply:{}};},setInterval:(f,n)=>timers.push(n),setTimeout(){},Date,Promise};
  if(shared!==undefined)ctx.window.__agAmiIntegration=Promise.resolve(shared);
  vm.runInNewContext(script,ctx); await new Promise(resolve=>setImmediate(resolve));
  return {calls,timers,attrs};
}
(async()=>{
  for(const reply of [{ok:true,enabled:false},{ok:true,enabled:'true'},{enabled:true},null]) {
    const r=await fixture(reply);assert.deepEqual(r.calls,['/api/integrations/amibroker']);assert.equal(r.timers.length,0);assert.equal(r.attrs['data-ami-enabled'],'false');
  }
  const offline=await fixture(null,undefined,true);assert.equal(offline.timers.length,0);assert.equal(offline.attrs['data-ami-enabled'],'false');
  const cached=await fixture(null,false);assert.equal(cached.calls.length,0);assert.equal(cached.timers.length,0);
  const on=await fixture({ok:true,enabled:true});assert(on.calls.includes('/api/amibroker/bridge-panel'));assert(on.calls.includes('/api/ami-signals/health'));assert.deepEqual(on.timers,[15000]);
  const part=rail.slice(rail.indexOf('  var amiEnabled = false;'),rail.indexOf('  function renderPages()'));
  const c={PAGES:[{h:'/ami-signals.html',k:'options'},{h:'/ami-feed.html',k:'options'},{h:'/ami-export-panel.html',k:'options'},{h:'/option-chains.html',k:'options'}],tabOf:p=>p.k};
  vm.createContext(c);vm.runInContext(part,c);assert.equal(vm.runInContext('pagesIn("options").length',c),1);vm.runInContext('amiEnabled=true',c);assert.equal(vm.runInContext('pagesIn("options").length',c),4);
  assert(html.includes('html:not([data-ami-enabled="true"]) #amiChip'));
  assert(html.includes('html:not([data-ami-enabled="true"]) #amiBridgeSec { display:none !important; }'));
  assert(fs.readFileSync(path.join(root,'public/home.html'),'utf8').includes('html:not([data-ami-enabled="true"]) #cAmiExport'));
  const heat = fs.readFileSync(path.join(root,'public/signal-heatmap.html'),'utf8');
  const calls = [];
  const hc = {amiEnabled:false,fetch:(p)=>{calls.push(p);throw Error('unexpected fetch');}};
  vm.createContext(hc);
  vm.runInContext(heat.slice(heat.indexOf('async function loadBacktest()'),heat.indexOf('function paintAmi()')),hc);
  await vm.runInContext('loadBacktest()',hc); await vm.runInContext('loadAmi()',hc); assert.equal(calls.length,0);
  assert(heat.includes('setInterval(loadAll,         CHAIN_REFRESH_MS)'));
  assert(heat.includes('setInterval(loadIndicators,  5000)'));
  const master = fs.readFileSync(path.join(root,'public/master-task.html'),'utf8');
  const mc = {amiEnabled:false,get:(p)=>{calls.push(p);throw Error('unexpected fetch');}};vm.createContext(mc);
  vm.runInContext(master.slice(master.indexOf('  const CHECKS = {'),master.indexOf('  let V = null;')),mc);
  assert.equal((await vm.runInContext('CHECKS.amiV4()',mc)).s,'SKIP');assert.equal(calls.length,0);
  assert(master.includes("r.s === 'SKIP' ? 'EXCLUDED'"));
  for(const file of ['public/dashboard.html','public/home.html','public/option-chains.html','public/signal-heatmap.html','public/master-task.html']){
    const content=fs.readFileSync(path.join(root,file),'utf8');for(const m of content.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g))new vm.Script(m[1]);
  }
  new vm.Script(rail);
  console.log('PASS: Ami UI hidden by default; disabled/offline no bridge calls/timers; explicit enable restores; rail filter, home hiding, inline syntax');
})().catch(e=>{console.error(e);process.exitCode=1;});
