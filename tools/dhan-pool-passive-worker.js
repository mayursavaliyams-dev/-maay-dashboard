'use strict';
// Credential-free, fixed-command read-only IPC process. It has no pool activation path.
const net=require('net'),tls=require('tls'),http=require('http'),https=require('https');
const blocked=()=>{throw Object.assign(new Error('PASSIVE_WORKER_NETWORK_DISABLED'),{code:'PASSIVE_WORKER_NETWORK_DISABLED'});};
net.Socket.prototype.connect=blocked;net.connect=blocked;net.createConnection=blocked;net.createServer=blocked;
net.Server.prototype.listen=blocked;require('dgram').createSocket=blocked;
tls.connect=blocked;tls.createServer=blocked;http.request=blocked;http.get=blocked;http.createServer=blocked;
https.request=blocked;https.get=blocked;https.createServer=blocked;global.fetch=async()=>blocked();
const {PoolCatalog}=require('../dhan-pool-catalog');
const {request}=require('../dhan-pool-worker-protocol');
const v8=require('v8');
const credentialEnv=()=>Object.keys(process.env).some(k=>/API_KEY|ACCESS_TOKEN|DHAN_|OPENAI_|ANTHROPIC_|TRADE_MODE|NODE_OPTIONS/i.test(k));
const networkInvariant=()=>[net.Socket.prototype.connect,net.connect,net.createConnection,net.createServer,net.Server.prototype.listen,tls.connect,tls.createServer,http.request,http.get,http.createServer,https.request,https.get,https.createServer,require('dgram').createSocket].every(x=>x===blocked);
const unexpectedEnv=credentialEnv();
if(unexpectedEnv||!process.send){process.exit(1);}else{
 const catalog=new PoolCatalog({root:require('path').join(__dirname,'..')});
 const send=value=>{if(process.connected&&Buffer.byteLength(JSON.stringify(value))<=65536)process.send(value,()=>{});};
 function status(){const m=process.memoryUsage();return {version:'dhan-pool-passive-worker-v1',mode:'PASSIVE_NO_NETWORK',state:'DORMANT',pid:process.pid,
   generatedAt:new Date().toISOString(),networkBlocked:networkInvariant(),credentialEnvPresent:credentialEnv(),activated:false,accountInventory:'UNVERIFIED',
   catalog:catalog.status(),subscribed:null,received:null,fresh:null,liveReadiness:'UNPROVEN',
   resources:{rssBytes:m.rss,heapUsedBytes:m.heapUsed,heapLimitBytes:v8.getHeapStatistics().heap_size_limit}};}
 process.on('message',value=>{
   let r;try{r=request(value);}catch(_){if(typeof value?.id==='string')send({v:1,id:value.id,ok:false,error:'IPC_REQUEST_REJECTED'});return;}
   try{
     const result=r.command==='status'?status():r.command==='plan'?catalog.plan(r.params.stage).summary:r.command==='manifest'?catalog.manifest(r.params)
       :{mode:'PASSIVE_NO_NETWORK',state:'POOL_NOT_ACTIVATED',generatedAt:new Date().toISOString(),activated:false,accountInventory:'UNVERIFIED',
         subscribed:null,received:null,fresh:null,shards:[],liveReadiness:'UNPROVEN'};
     send({v:1,id:r.id,ok:true,result});
   }catch(e){send({v:1,id:r.id,ok:false,error:/^[A-Z_]{1,64}$/.test(e.code||'')?e.code:'PASSIVE_REQUEST_FAILED'});}
 });
 process.on('disconnect',()=>process.exit(0));
 send({v:1,type:'ready',pid:process.pid,mode:'PASSIVE_NO_NETWORK',networkBlocked:networkInvariant(),credentialEnvPresent:credentialEnv()});
}
