'use strict';
// Separate child feeds; never uses shared(), primary.wanted, collectors or archives.
const {DhanTickFeed}=require('./dhan-tick-feed');
const {LIMITS}=require('./dhan-readonly-pool-plan');
class SubscriptionPacer {
  constructor({now=Date.now,gapMs=1000,auto=true,maxQueued=256}={}){
    if(!Number.isInteger(gapMs)||gapMs<1000||!Number.isInteger(maxQueued)||maxQueued<1||maxQueued>256)throw Error('INVALID_PACER_LIMIT');
    this.now=now;this.gapMs=gapMs;this.auto=auto;this.maxQueued=maxQueued;this.queue=[];this.lastSent=null;this.timer=null;
  }
  enqueue(feed,items){
    const epoch=feed.connectionId;
    const fresh=items.filter(x=>{
      const key=x.k||`${x.seg}:${x.id}`,pending=`${epoch}:${key}`;
      if(feed.sent.has(key)||feed.poolPending.has(pending))return false;
      feed.poolPending.add(pending);return true;
    });
    const groups=new Map();for(const x of fresh){const mode=feed._modeOf(x);if(!groups.has(mode))groups.set(mode,[]);groups.get(mode).push(x);}
    for(const [mode,rows]of groups)for(let i=0;i<rows.length;i+=LIMITS.idsPerMessage){
      if(this.queue.length>=this.maxQueued){feed.poolFatal();this.remove(feed);return;}
      this.queue.push({feed,epoch,mode,items:rows.slice(i,i+LIMITS.idsPerMessage)});
    }
    this.arm();
  }
  remove(feed){this.queue=this.queue.filter(x=>x.feed!==feed);feed.poolPending.clear();if(!this.queue.length){clearTimeout(this.timer);this.timer=null;}}
  arm(){
    if(!this.auto||this.timer||!this.queue.length)return;
    const delay=this.lastSent==null?0:Math.max(0,this.gapMs-(this.now()-this.lastSent));
    this.timer=setTimeout(()=>{this.timer=null;this.pump();this.arm();},delay);this.timer.unref?.();
  }
  pump(){
    if(this.lastSent!=null&&this.now()-this.lastSent<this.gapMs)return false;
    while(this.queue.length){
      const job=this.queue.shift(),f=job.feed;
      const items=job.items.filter(x=>{
        const key=x.k||`${x.seg}:${x.id}`;f.poolPending.delete(`${job.epoch}:${key}`);
        return f.connectionId===job.epoch&&f.wanted.has(key)&&!f.sent.has(key);
      });
      if(!f.open||!f.poolAllowed()||f.connectionId!==job.epoch||!items.length)continue;
      try{
        f.ws.send(JSON.stringify({RequestCode:job.mode,InstrumentCount:items.length,
          InstrumentList:items.map(x=>({ExchangeSegment:x.seg,SecurityId:String(x.id)}))}));
        for(const x of items){const key=x.k||`${x.seg}:${x.id}`;f.sent.add(key);f.sentMode.set(key,job.mode);}
        this.lastSent=this.now();return true;
      }catch(_){f.stats.lastError='POOL_SUBSCRIBE_SEND_FAILED';f.poolFatal();return false;}
    }
    return false;
  }
}
function liveFactory({tokenProvider,WebSocketImpl,now=Date.now,autoPace=true,closeTimeoutMs=5000}={}){
  if(!Number.isInteger(closeTimeoutMs)||closeTimeoutMs<1||closeTimeoutMs>10000)throw Error('INVALID_CLOSE_TIMEOUT');
  const pacer=new SubscriptionPacer({now,auto:autoPace});
  return {kind:'LIVE',pacer,create({guard,connectGuard=guard,onFatal,now:clock=now}){
    if(typeof tokenProvider!=='function')throw Error('TOKEN_PROVIDER_REQUIRED');
    let blocked=false,feed;
    const allowed=(refresh=false)=>{try{return !blocked&&(refresh?connectGuard():guard())===true;}catch(_){return false;}};
    const safeToken=async()=>{
      if(!allowed(true))return {ok:false,message:'pool guard closed'};
      try{const result=await tokenProvider();if(!allowed(true))return {ok:false,message:'pool guard closed'};
        return result?.ok===true&&typeof result.token==='string'?{ok:true,token:result.token}:{ok:false,message:'pool token unavailable'};
      }catch(_){return {ok:false,message:'pool token unavailable'};}
    };
    class GuardedFeed extends DhanTickFeed {
      async _connect(){if(!allowed(true))return;return super._connect();}
      _later(ms){if(allowed(true))super._later(ms);}
      _subscribe(items){if(allowed())pacer.enqueue(this,items);}
      _onMessage(buf){
        if(!allowed())return;
        super._onMessage(buf);
        if(this.stats.lastDisconnect?.code===805){blocked=true;pacer.remove(this);onFatal();}
      }
    }
    feed=new GuardedFeed({WebSocketImpl,tokenProvider:safeToken,now:clock});
    feed.poolPending=new Set();feed.poolAllowed=allowed;
    feed.poolFatal=()=>{if(!blocked){blocked=true;onFatal();}};
    feed.on('close',()=>pacer.remove(feed));
    const pendingClose=new Set();
    async function closeAndWait(){
      blocked=true;pacer.remove(feed);
      const ws=feed.ws;
      if(ws&&ws.readyState!==3)pendingClose.add(ws);
      const waits=[...pendingClose].map(socket=>new Promise(resolve=>{
        if(socket.readyState===3){pendingClose.delete(socket);resolve(true);return;}
        let timer;
        const closed=()=>{clearTimeout(timer);pendingClose.delete(socket);resolve(true);};
        socket.once('close',closed);
        timer=setTimeout(()=>{socket.removeListener('close',closed);resolve(false);},closeTimeoutMs);
      }));
      // Capture close observers before stop() clears feed.ws; otherwise lease slots
      // could be released while the provider still has an open TCP/WebSocket.
      feed.stop();
      return (await Promise.all(waits)).every(Boolean)&&pendingClose.size===0;
    }
    return {feed,closeAndWait};
  }};
}
module.exports={SubscriptionPacer,liveFactory};
