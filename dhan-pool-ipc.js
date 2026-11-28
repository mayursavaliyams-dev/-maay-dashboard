'use strict';
const path=require('path'),crypto=require('crypto');
const {fork}=require('child_process');
const {request:validate}=require('./dhan-pool-worker-protocol');
const err=code=>Object.assign(new Error(code),{code});
const minimalEnv=()=>Object.fromEntries(['SystemRoot','WINDIR','ComSpec','PATH','PATHEXT','TEMP','TMP','LANG','TZ','LC_ALL'].filter(k=>typeof process.env[k]==='string').map(k=>[k,process.env[k]]));
class PoolIPC {
  constructor({root=__dirname,forkImpl=fork,now=Date.now,startupMs=5000,requestMs=8000,heartbeatMs=10000}={}){
    this.root=path.resolve(root);this.forkImpl=forkImpl;this.now=now;this.startupMs=startupMs;this.requestMs=requestMs;this.heartbeatMs=heartbeatMs;
    this.child=null;this.started=false;this.closed=false;this.state='NOT_STARTED';this.reason=null;this.pending=new Map();this.payload=null;
    this.lastResponseAt=null;this.startTimer=null;this.heartbeat=null;this.killTimer=null;this.stats={lateReplies:0,rejectedReplies:0,timeouts:0};
  }
  start(){
    if(this.started)return this.held();this.started=true;this.state='STARTING';
    try{
      this.child=this.forkImpl(path.join(this.root,'tools','dhan-pool-passive-worker.js'),[],{cwd:this.root,env:minimalEnv(),
        execArgv:['--max-old-space-size=384'],windowsHide:true,detached:false,serialization:'json',stdio:['ignore','ignore','ignore','ipc']});
      const child=this.child;
      child.on('message',msg=>this._message(msg));
      child.on('error',()=>this._fail('IPC_WORKER_ERROR'));
      child.on('exit',()=>{clearTimeout(this.killTimer);this._fail('IPC_WORKER_EXITED');});
      child.on('disconnect',()=>this._fail('IPC_WORKER_DISCONNECTED'));
      this.startTimer=setTimeout(()=>this._fail('IPC_START_TIMEOUT'),this.startupMs);this.startTimer.unref?.();
    }catch(_){this._fail('IPC_WORKER_START_FAILED');}
    return this.held();
  }
  _message(msg){
    if(this.closed||this.state==='UNAVAILABLE')return;
    let bytes;try{bytes=Buffer.byteLength(JSON.stringify(msg));}catch(_){this._fail('IPC_REPLY_INVALID');return;}
    if(bytes>65536){this.stats.rejectedReplies++;this._fail('IPC_REPLY_LIMIT');return;}
    if(msg?.v===1&&msg.type==='ready'){
      if(this.state!=='STARTING'||msg.pid!==this.child?.pid||msg.mode!=='PASSIVE_NO_NETWORK'||msg.networkBlocked!==true||msg.credentialEnvPresent!==false){this._fail('IPC_HANDSHAKE_REJECTED');return;}
      clearTimeout(this.startTimer);this.state='READY';
      this.request('status').catch(()=>{});
      this.heartbeat=setInterval(()=>{if(this.state==='READY'&&this.pending.size===0)this.request('status').catch(()=>{});},this.heartbeatMs);this.heartbeat.unref?.();return;
    }
    const job=typeof msg?.id==='string'?this.pending.get(msg.id):null;
    if(!job){this.stats.lateReplies++;return;}
    this.pending.delete(msg.id);clearTimeout(job.timer);
    if(msg.v!==1||typeof msg.ok!=='boolean'){job.reject(err('IPC_REPLY_INVALID'));this._fail('IPC_REPLY_INVALID');return;}
    if(!msg.ok){job.reject(err(/^[A-Z_]{1,64}$/.test(msg.error||'')?msg.error:'IPC_REQUEST_FAILED'));return;}
    const result=msg.result;
    if(!result||result.mode!=='PASSIVE_NO_NETWORK'||result.activated!==false
      ||/"(?:apiKey|accessToken|password|authorization|secret)"\s*:/i.test(JSON.stringify(result))){job.reject(err('IPC_PASSIVE_PROTECTION_FAILED'));this._fail('IPC_PASSIVE_PROTECTION_FAILED');return;}
    if(job.command==='status'&&(result.pid!==this.child?.pid||result.state!=='DORMANT'||result.networkBlocked!==true||result.credentialEnvPresent!==false
      ||!result.catalog||typeof result.catalog!=='object'||Array.isArray(result.catalog)||!result.resources
      ||!['rssBytes','heapUsedBytes','heapLimitBytes'].every(k=>Number.isFinite(result.resources[k])&&result.resources[k]>=0))){job.reject(err('IPC_STATUS_SCHEMA_INVALID'));this._fail('IPC_STATUS_SCHEMA_INVALID');return;}
    if(job.command==='status'){this.payload=JSON.parse(JSON.stringify(result));this.lastResponseAt=this.now();}
    job.resolve(result);
  }
  request(command,params={}){
    let message;try{message=validate({v:1,id:crypto.randomUUID(),command,params});}catch(_){return Promise.reject(err('IPC_REQUEST_REJECTED'));}
    if(this.closed||this.state!=='READY'||!this.child?.connected)return Promise.reject(err('IPC_WORKER_UNAVAILABLE'));
    if(this.pending.size>=4)return Promise.reject(err('IPC_BACKPRESSURE'));
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{this.stats.timeouts++;this._fail('IPC_REQUEST_TIMEOUT');},this.requestMs);timer.unref?.();
      this.pending.set(message.id,{resolve,reject,timer,command});
      try{this.child.send(message,e=>{if(e)this._fail('IPC_SEND_FAILED');});}catch(_){this._fail('IPC_SEND_FAILED');}
    });
  }
  held(){
    const fresh=this.payload&&this.lastResponseAt!=null&&this.now()>=this.lastResponseAt&&this.now()-this.lastResponseAt<=30000&&this.state==='READY';
    return {version:'dhan-pool-ipc-v1',mode:'PASSIVE_NO_NETWORK',state:this.state,reason:this.reason,workerPid:this.child?.pid||null,
      generatedAt:new Date(this.now()).toISOString(),lastResponseAt:this.lastResponseAt==null?null:new Date(this.lastResponseAt).toISOString(),
      workerFresh:!!fresh,activated:false,accountInventory:'UNVERIFIED',catalog:fresh?JSON.parse(JSON.stringify(this.payload.catalog)):null,
      resources:fresh?{...this.payload.resources}:null,networkBlocked:fresh?this.payload.networkBlocked:null,
      credentialEnvPresent:fresh?this.payload.credentialEnvPresent:null,subscribed:null,received:null,fresh:null,liveReadiness:'UNPROVEN',stats:{...this.stats}};
  }
  _closeChild(){
    const child=this.child;if(!child)return;
    try{if(child.connected)child.disconnect();}catch(_){}
    if(child.exitCode==null&&child.signalCode==null){this.killTimer=setTimeout(()=>{try{if(child.exitCode==null&&child.signalCode==null)child.kill();}catch(_){}},1000);this.killTimer.unref?.();}
  }
  _fail(code){
    if(this.closed||this.state==='UNAVAILABLE')return;
    this.state='UNAVAILABLE';this.reason=code;this.payload=null;clearTimeout(this.startTimer);clearInterval(this.heartbeat);
    for(const job of this.pending.values()){clearTimeout(job.timer);job.reject(err(code));}this.pending.clear();this._closeChild();
  }
  stop(){
    if(this.closed)return;this.closed=true;this.state='STOPPED';this.payload=null;clearTimeout(this.startTimer);clearInterval(this.heartbeat);
    for(const job of this.pending.values()){clearTimeout(job.timer);job.reject(err('IPC_STOPPED'));}this.pending.clear();this._closeChild();
  }
}
module.exports={PoolIPC,minimalEnv};
