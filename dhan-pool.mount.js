'use strict';
const {PoolIPC}=require('./dhan-pool-ipc');
function number(value,fallback){if(value===undefined)return fallback;if(typeof value!=='string'||!/^\d+$/.test(value))throw Error('BAD_QUERY');return Number(value);}
function query(req,allowed){const q=req.query||{};if(Object.keys(q).some(k=>!allowed.includes(k)))throw Error('BAD_QUERY');return q;}
function mount(app,{service=new PoolIPC(),start=true}={}){
  if(start)service.start();
  app.get('/api/dhan-pool/status',async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    try{query(req,[]);if(service.state==='READY')await service.request('status');const held=service.held();return res.status(held.state==='UNAVAILABLE'?503:200).json({ok:held.state!=='UNAVAILABLE',...held});}
    catch(e){return res.status(e.message==='BAD_QUERY'?400:503).json({ok:false,error:e.message==='BAD_QUERY'?'BAD_QUERY':'POOL_STATUS_UNAVAILABLE',...service.held()});}
  });
  for(const command of ['plan','manifest','census'])app.get('/api/dhan-pool/'+command,async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    try{
      const q=query(req,command==='manifest'?['stage','offset','limit']:command==='plan'?['stage']:[]);
      const params=command==='census'?{}:command==='plan'?{stage:number(q.stage,5000)}:{stage:number(q.stage,5000),offset:number(q.offset,0),limit:number(q.limit,100)};
      const result=await service.request(command,params);return res.json({ok:true,...result});
    }catch(e){const bad=e.message==='BAD_QUERY'||e.code==='IPC_REQUEST_REJECTED';return res.status(bad?400:503).json({ok:false,error:bad?'BAD_QUERY':/^[A-Z_]{1,64}$/.test(e.code||'')?e.code:'POOL_UNAVAILABLE',activated:false,liveReadiness:'UNPROVEN'});}
  });
  return service;
}
module.exports={mount};
