'use strict';
// @test:integration @test:failure - temp master/catalog, fake IPC failures and a
// real credential-free passive child. No live pool or provider connection.
const fs=require('fs'),os=require('os'),path=require('path'),crypto=require('crypto'),assert=require('assert');
const {EventEmitter}=require('events');
const {PoolIPC,minimalEnv}=require('../dhan-pool-ipc');
const {PoolCatalog,SOURCE}=require('../dhan-pool-catalog');
const protocol=require('../dhan-pool-worker-protocol');
const mount=require('../dhan-pool.mount.js').mount;
let n=0;const eq=(a,b)=>{assert.deepStrictEqual(a,b);n++;},ok=x=>{assert(x);n++;};
const reject=async(p,c)=>{await assert.rejects(p,e=>e.code===c||e.message===c);n++;};
const T=Date.now(),DAY=new Date(T+330*60000).toISOString().slice(0,10);
const wait=ms=>new Promise(r=>setTimeout(r,ms));
function fixture(root){
 const rows=['EXCH_ID,SEGMENT,SECURITY_ID,INSTRUMENT,UNDERLYING_SECURITY_ID,UNDERLYING_SYMBOL,LOT_SIZE,SM_EXPIRY_DATE,STRIKE_PRICE,OPTION_TYPE'];
 for(let i=0;i<218;i++)rows.push(`NSE,E,${i+1},EQUITY,NA,S${String(i).padStart(3,'0')},1,NA,0,NA`);
 for(let i=0;i<5000;i++)rows.push(`NSE,D,${100000+i},OPTSTK,${i%218+1},S${String(i%218).padStart(3,'0')},100,2099-11-23,${100+Math.floor(i/436)},${Math.floor(i/218)%2?'PE':'CE'}`);
 const bytes=Buffer.from(rows.join('\n')+'\n'),sha=crypto.createHash('sha256').update(bytes).digest('hex');
 const folder=path.join(root,'data','dhan-pool','catalog');fs.mkdirSync(path.join(folder,'snapshots'),{recursive:true});
 const file=path.join(folder,'snapshots',sha+'.csv');fs.writeFileSync(file,bytes);
 const receipt={version:'dhan-pool-catalog-v1',source:SOURCE,sha256:sha,bytes:bytes.length,fetchedAt:new Date(T).toISOString(),httpDate:new Date(T).toISOString(),lastModified:new Date(T-3600000).toISOString(),publicUnauthenticated:true};
 fs.writeFileSync(path.join(folder,'current.json'),JSON.stringify(receipt));
 fs.mkdirSync(path.join(root,'config'),{recursive:true});fs.writeFileSync(path.join(root,'config','option-system.json'),JSON.stringify({data:{ws_max_connections_this_bot:1,ws_instrument_budget:5000}}));
 return {folder,file,receipt};
}
function workerStatus(pid){return {mode:'PASSIVE_NO_NETWORK',state:'DORMANT',pid,activated:false,networkBlocked:true,credentialEnvPresent:false,catalog:{state:'UNVERIFIED'},resources:{rssBytes:1,heapUsedBytes:1,heapLimitBytes:1}};}
class FakeChild extends EventEmitter{
 constructor(){super();this.pid=12345;this.connected=true;this.exitCode=null;this.signalCode=null;this.messages=[];this.auto=true;this.kills=0;}
 send(m,cb){this.messages.push(m);cb?.();if(this.auto)queueMicrotask(()=>this.emit('message',{v:1,id:m.id,ok:true,result:m.command==='status'?workerStatus(this.pid):{mode:'PASSIVE_NO_NETWORK',activated:false,state:'POOL_NOT_ACTIVATED'}}));}
 disconnect(){this.connected=false;this.emit('disconnect');}
 kill(){this.kills++;this.exitCode=1;this.emit('exit',1);}
 ready(){this.emit('message',{v:1,type:'ready',pid:this.pid,mode:'PASSIVE_NO_NETWORK',networkBlocked:true,credentialEnvPresent:false});}
}
async function main(){
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'pool-ipc-')),hold=setInterval(()=>{},1000);
 try{
  const id=crypto.randomUUID();for(const bad of [{v:1,id,command:'activate'},{v:1,id,command:'status',params:{token:'x'}},{v:1,id,command:'plan',params:{stage:6000}},{v:1,id,command:'manifest',params:{limit:101}}]){assert.throws(()=>protocol.request(bad),/IPC_REQUEST_REJECTED/);n++;}
  eq(protocol.request({v:1,id,command:'plan',params:{stage:5000}}).params.stage,5000);
  const data=fixture(temp),catalog=new PoolCatalog({root:temp,now:()=>T});
  eq(catalog.status().currentBrokerMasterVerified,false);const plan=catalog.plan(5000).summary;
  eq(plan.totalIds,5218);eq(plan.shardSizes,[2609,2609]);eq(plan.activated,false);eq(plan.subscribed,null);eq(plan.liveReadiness,'UNPROVEN');
  ok(plan.policy.reasons.includes('PROJECT_SOCKET_BUDGET'));ok(plan.policy.reasons.includes('ACCOUNT_INVENTORY_UNVERIFIED'));
  eq(catalog.status().currentBrokerMasterVerified,true);eq(catalog.status().liveIdentityVerified,false);eq(catalog.manifest({limit:100}).rows.length,100);
  const stale=new PoolCatalog({root:temp,now:()=>T+2*86400000});eq(stale.plan(1).summary.catalog.currentBrokerMasterVerified,false);
  const original=fs.readFileSync(path.join(data.folder,'current.json'),'utf8');fs.writeFileSync(path.join(data.folder,'current.json'),'{bad');eq(catalog.status().state,'UNVERIFIED');
  assert.throws(()=>catalog.plan(1),e=>e.code==='CATALOG_RECEIPT_INVALID');n++;fs.writeFileSync(path.join(data.folder,'current.json'),original);
  // Catalog source is fixed; a changed SHA or non-official source cannot be promoted.
  fs.writeFileSync(path.join(data.folder,'current.json'),JSON.stringify({...data.receipt,source:'https://example.com/master.csv'}));eq(catalog.status().currentBrokerMasterVerified,false);
  fs.writeFileSync(path.join(data.folder,'current.json'),original);
  const intact=fs.readFileSync(data.file),tampered=Buffer.from(intact);tampered[tampered.length-5]=tampered[tampered.length-5]===48?49:48;
  fs.writeFileSync(data.file,tampered);fs.utimesSync(data.file,new Date(T+1000),new Date(T+1000));
  assert.throws(()=>catalog.plan(1),e=>e.code==='CATALOG_HASH_MISMATCH');n++;
  fs.writeFileSync(data.file,intact);fs.utimesSync(data.file,new Date(T+2000),new Date(T+2000));eq(catalog.plan(1).summary.optionContracts,1);
  const child=new FakeChild();let forks=0,forkOptions;
  const ipc=new PoolIPC({root:temp,forkImpl:(_f,_a,o)=>{forks++;forkOptions=o;return child;},now:()=>T,startupMs:1000,requestMs:30,heartbeatMs:60000});
  ipc.start();child.ready();await wait(0);eq(ipc.held().workerFresh,true);eq(ipc.held().activated,false);
  eq(forkOptions.detached,false);eq(forkOptions.windowsHide,true);eq(forkOptions.execArgv,['--max-old-space-size=384']);
  eq(Object.keys(forkOptions.env).some(k=>/API_KEY|DHAN_|TOKEN|NODE_OPTIONS/.test(k)),false);
  await reject(ipc.request('activate'),'IPC_REQUEST_REJECTED');eq(forks,1);
  child.auto=false;await reject(ipc.request('plan',{stage:1}),'IPC_REQUEST_TIMEOUT');eq(ipc.held().state,'UNAVAILABLE');eq(ipc.held().catalog,null);
  await reject(ipc.request('status'),'IPC_WORKER_UNAVAILABLE');eq(forks,1);ipc.stop();
  const bad=new FakeChild(),badIpc=new PoolIPC({forkImpl:()=>bad,startupMs:1000});badIpc.start();bad.emit('message',{v:1,type:'ready',pid:bad.pid,mode:'LIVE',networkBlocked:false});eq(badIpc.state,'UNAVAILABLE');badIpc.stop();
  const crowded=new FakeChild(),busy=new PoolIPC({forkImpl:()=>crowded,requestMs:1000,heartbeatMs:60000});busy.start();crowded.ready();await wait(0);crowded.auto=false;
  const promises=Array.from({length:4},()=>busy.request('census').catch(e=>e.code));await reject(busy.request('census'),'IPC_BACKPRESSURE');
  crowded.emit('exit',1);eq((await Promise.all(promises)).every(c=>c==='IPC_WORKER_EXITED'),true);eq(busy.pending.size,0);eq(busy.held().workerFresh,false);busy.stop();
  // Routes are fixed GET-only and never accept a start/refresh/credentials path.
  const routes={},fake={state:'READY',start:()=>{},held:()=>({state:'READY',activated:false}),request:async(c,p)=>({mode:'PASSIVE_NO_NETWORK',activated:false,command:c,params:p})};
  mount({get:(p,h)=>routes[p]=h},{service:fake,start:false});eq(Object.keys(routes).length,4);eq(routes['/api/dhan-pool/start'],undefined);
  const call=async(p,q)=>{let body,code=200;const res={setHeader:()=>{},status:n=>{code=n;return res;},json:x=>body=x};await routes[p]({query:q},res);return {code,body};};
  eq((await call('/api/dhan-pool/plan',{activate:'1'})).code,400);eq((await call('/api/dhan-pool/census',{})).body.activated,false);
  const B=require('../bot-readiness'),primary={market:{open:true,state:'MARKET_OPEN',strategySessionSupported:true},
    feed:{wanted:1,subscribed:1,withData:1,quality:{asOf:new Date(T).toISOString(),thresholdMs:5000,subscribed:1,freshTradePrice:1}}};
  const without=B.build(primary,T),failed=B.build({...primary,pool:{mode:'PASSIVE_NO_NETWORK',state:'UNAVAILABLE',activated:false,accountInventory:'UNVERIFIED'}},T);
  eq(failed.overall,without.overall);eq(failed.coverage,without.coverage);eq(failed.dataPool.controlState,'UNAVAILABLE');eq(failed.dataPool.activated,false);
  // A REAL child runs the actual passive script with credential-free env.
  const childRoot=path.join(temp,'real');fs.mkdirSync(childRoot);fixture(childRoot);
  const files=['dhan-pool-catalog.js','dhan-pool-worker-protocol.js','dhan-readonly-pool-master.js','dhan-readonly-pool-plan.js','tools/dhan-pool-passive-worker.js'];
  for(const file of files){const target=path.join(childRoot,file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,fs.readFileSync(path.join(__dirname,'..',file)));}
  const prior=process.env.OPENAI_API_KEY;process.env.OPENAI_API_KEY='OFFLINE_SENTINEL_DO_NOT_INHERIT';
  const real=new PoolIPC({root:childRoot,startupMs:5000,requestMs:8000,heartbeatMs:60000});
  try{
   real.start();for(let i=0;i<500&&real.state==='STARTING';i++)await wait(10);eq(real.state,'READY');
   const status=await real.request('status');eq(status.credentialEnvPresent,false);eq(status.networkBlocked,true);eq(status.activated,false);
   const p=await real.request('plan',{stage:5000});eq(p.totalIds,5218);eq(p.shardSizes,[2609,2609]);eq(p.catalog.currentBrokerMasterVerified,true);eq(p.accountInventory,'UNVERIFIED');
   const page=await real.request('manifest',{stage:5000,offset:0,limit:100});eq(page.rows.length,100);eq(page.liveIdentityVerified,false);
   const census=await real.request('census');eq(census.received,null);eq(census.fresh,null);eq(census.activated,false);
   const rawId=crypto.randomUUID(),rawReply=new Promise(resolve=>{const on=m=>{if(m.id===rawId){real.child.removeListener('message',on);resolve(m);}};real.child.on('message',on);});
   real.child.send({v:1,id:rawId,command:'activate',params:{}});eq((await rawReply).error,'IPC_REQUEST_REJECTED');eq(real.state,'READY');
   fs.writeFileSync(path.join(childRoot,'data','dhan-pool','catalog','current.json'),'{broken');
   await reject(real.request('plan',{stage:1}),'CATALOG_RECEIPT_INVALID');eq((await real.request('status')).catalog.state,'UNVERIFIED');eq(real.state,'READY');
  }finally{
   const exited=new Promise(resolve=>{if(real.child?.exitCode!=null)resolve();else real.child?.once('exit',resolve);});real.stop();await Promise.race([exited,wait(2500)]);
   if(prior===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=prior;
  }
  ok(real.child.exitCode!=null||real.child.signalCode!=null);
 }finally{clearInterval(hold);if(!path.resolve(temp).toLowerCase().startsWith(path.resolve(os.tmpdir()).toLowerCase()+path.sep))throw Error('TEMP_CLEANUP_PATH_REQUIRED');fs.rmSync(temp,{recursive:true,force:true});}
 console.log(JSON.stringify({status:'PASS',assertions:n,scope:'Catalog receipts,passive IPC,routes,timeouts,backpressure,real child,no inherited keys,no activation',realProviderSockets:0,orders:0}));
}
main().catch(e=>{console.error(e.stack);process.exitCode=1;});
