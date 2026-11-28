'use strict';
// Cooperative cross-process slot reservations. This is NOT a provider session API:
// a trusted account-wide inventory/coordination source must be supplied explicitly.
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const fail=code=>{throw Object.assign(new Error(code),{code});};
class AccountSlotCoordinator {
  constructor({directory,inventoryProvider,now=Date.now,ownerPid=process.pid,alive,ttlMs=60000,autoRenew=true}={}){
    if(typeof directory!=='string'||!path.isAbsolute(directory)||typeof inventoryProvider!=='function')fail('EXPLICIT_ACCOUNT_AUTHORITY_REQUIRED');
    if(!Number.isSafeInteger(ownerPid)||ownerPid<1||!Number.isInteger(ttlMs)||ttlMs<10000||ttlMs>60000)fail('INVALID_SLOT_POLICY');
    this.dir=path.resolve(directory);this.inventoryProvider=inventoryProvider;this.now=now;this.pid=ownerPid;this.ttlMs=ttlMs;this.autoRenew=autoRenew;
    this.alive=alive||((pid)=>{try{process.kill(pid,0);return true;}catch(e){return e.code==='ESRCH'?false:true;}});
  }
  async _provider(){
    let i;try{i=await this.inventoryProvider();}catch(_){fail('ACCOUNT_INVENTORY_UNAVAILABLE');}
    this._assertProvider(i);
    return {verified:true,coordinated:true,scope:'ENTIRE_DHAN_ACCOUNT',observedAt:i.observedAt,occupiedSockets:i.occupiedSockets};
  }
  _assertProvider(i){
    const now=this.now();
    const at=typeof i?.observedAt==='string'?Date.parse(i.observedAt):NaN;
    if(i?.verified!==true||i.coordinated!==true||i.scope!=='ENTIRE_DHAN_ACCOUNT'||!Number.isFinite(now)||!Number.isFinite(at)||at>now||now-at>=30000
      ||!Number.isSafeInteger(i.occupiedSockets)||i.occupiedSockets<1||i.occupiedSockets>5)fail('ACCOUNT_INVENTORY_UNVERIFIED');
    return at;
  }
  _inside(file){const abs=path.resolve(file);if(!abs.toLowerCase().startsWith(this.dir.toLowerCase()+path.sep))fail('SLOT_PATH_OUTSIDE_DIRECTORY');return abs;}
  _archive(lock,tag){
    const archive=this._inside(path.join(this.dir,'locks'));fs.mkdirSync(archive,{recursive:true});
    const target=this._inside(path.join(archive,`${this.now()}-${tag}-${crypto.randomUUID()}.json`));
    // Rename one checked metadata file within the owned directory; never delete it.
    fs.renameSync(this._inside(lock),target);
  }
  _locked(action){
    fs.mkdirSync(this.dir,{recursive:true});const lock=this._inside(path.join(this.dir,'coordinator.lock'));
    let handle;
    try{handle=fs.openSync(lock,'wx');}
    catch(e){
      if(e.code!=='EEXIST')fail('ACCOUNT_COORDINATOR_STORAGE');
      let old;try{old=JSON.parse(fs.readFileSync(lock,'utf8'));}catch(_){fail('ACCOUNT_COORDINATOR_LOCK_UNCERTAIN');}
      if(!Number.isSafeInteger(old.pid)||old.pid<1)fail('ACCOUNT_COORDINATOR_LOCK_UNCERTAIN');
      // Do not race two stale-lock reapers: without an atomic compare-and-rename,
      // a second reaper could move the first reaper's newly acquired lock.
      if(this.alive(old.pid)===false)fail('ACCOUNT_COORDINATOR_DEAD_LOCK_REVIEW');
      fail('ACCOUNT_COORDINATOR_BUSY');
    }
    try{
      fs.writeSync(handle,JSON.stringify({pid:this.pid,at:this.now(),nonce:crypto.randomUUID()}));fs.fsyncSync(handle);
      return action();
    }finally{
      fs.closeSync(handle);
      this._archive(lock,'released');
    }
  }
  _state(){
    const file=this._inside(path.join(this.dir,'leases.jsonl'));if(!fs.existsSync(file))return new Map();
    const bytes=fs.readFileSync(file,'utf8');if(bytes.length>16*1024*1024)fail('SLOT_JOURNAL_REVIEW_REQUIRED');
    const leases=new Map();
    for(const line of bytes.split('\n')){
      if(!line.trim())continue;
      let e;try{e=JSON.parse(line);}catch(_){fail('SLOT_JOURNAL_UNCERTAIN');}
      if(typeof e.id!=='string'||!['reserve','renew','release'].includes(e.kind)||!Number.isFinite(e.at))fail('SLOT_JOURNAL_UNCERTAIN');
      if(e.kind!=='release'&&(!Number.isFinite(e.expiresAt)||e.expiresAt<=e.at||e.expiresAt-e.at>60000))fail('SLOT_JOURNAL_UNCERTAIN');
      if(e.kind==='reserve'){
        if(leases.has(e.id)||!Number.isSafeInteger(e.pid)||e.pid<1||!Number.isSafeInteger(e.sockets)||e.sockets<1||e.sockets>2||!/^[a-f0-9]{64}$/.test(e.poolDigest||''))fail('SLOT_JOURNAL_UNCERTAIN');
        leases.set(e.id,{...e,active:true});
      }else{
        const record=leases.get(e.id);if(!record||record.pid!==e.pid)fail('SLOT_JOURNAL_UNCERTAIN');
        if(e.kind==='release'){if(e.closedConfirmed!==true)fail('SLOT_JOURNAL_UNCERTAIN');record.active=false;}
        else{if(!record.active)fail('SLOT_JOURNAL_UNCERTAIN');record.expiresAt=e.expiresAt;}
      }
    }
    return leases;
  }
  _append(event){
    const file=this._inside(path.join(this.dir,'leases.jsonl'));const fd=fs.openSync(file,'a');
    try{fs.writeSync(fd,JSON.stringify(event)+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  }
  _effective(provider,state){
    let held=0;for(const lease of state.values())if(lease.active)held+=lease.sockets;
    // Deliberately conservative: a provider count may already include an active
    // cooperative lease. Double-counting can deny another observer, never evict primary.
    return {...provider,occupiedSockets:provider.occupiedSockets+held,providerOccupiedSockets:provider.occupiedSockets,reservedSocketCount:held};
  }
  async inventory(){const provider=await this._provider();return this._locked(()=>{
    const state=this._state();this._assertProvider(provider);return this._effective(provider,state);
  });}
  async acquire({poolDigest,sockets,providerLimit}={}){
    if(!/^[a-f0-9]{64}$/.test(poolDigest||'')||!Number.isSafeInteger(sockets)||sockets<1||sockets>2||providerLimit!==5)fail('INVALID_SLOT_REQUEST');
    const provider=await this._provider();
    const record=this._locked(()=>{
      const state=this._state(),observedAt=this._assertProvider(provider),inventoryBefore=this._effective(provider,state);
      if(inventoryBefore.occupiedSockets+sockets>5)fail('PROVIDER_ACCOUNT_SOCKET_LIMIT');
      const at=this.now(),expiresAt=Math.min(at+this.ttlMs,observedAt+30000);
      const item={kind:'reserve',id:crypto.randomUUID(),pid:this.pid,poolDigest,sockets,at,expiresAt};
      this._append(item);return {...item,inventoryBefore};
    });
    let active=true,timer=null,renewing=false,expiresAt=record.expiresAt;
    const lease={scope:'ENTIRE_DHAN_ACCOUNT',exclusive:true,sockets,inventoryBefore:Object.freeze(record.inventoryBefore),get expiresAt(){return expiresAt;},
      assertActive:time=>active&&Number.isFinite(time)&&time>=record.at&&time<=this.now()&&this.now()<lease.expiresAt&&time<lease.expiresAt,
      renew:async()=>{
        if(!active||renewing)fail('SLOT_LEASE_NOT_ACTIVE');renewing=true;
        try{
          if(this.now()>=lease.expiresAt)fail('SLOT_LEASE_EXPIRED');
          const provider=await this._provider();
          this._locked(()=>{
            const state=this._state(),item=state.get(record.id);
            if(!active||!item?.active||item.pid!==this.pid)fail('SLOT_LEASE_NOT_ACTIVE');
            if(this.now()>=lease.expiresAt||this.now()>=item.expiresAt)fail('SLOT_LEASE_EXPIRED');
            const observedAt=this._assertProvider(provider);
            // Include every outstanding reservation, including this lease. The
            // conservative double count is deliberate; uncertainty must deny.
            if(this._effective(provider,state).occupiedSockets>5)fail('PROVIDER_ACCOUNT_SOCKET_LIMIT');
            const at=this.now(),until=Math.min(at+this.ttlMs,observedAt+30000);
            this._append({kind:'renew',id:record.id,pid:this.pid,at,expiresAt:until});expiresAt=until;
          });
          return true;
        }catch(e){active=false;clearInterval(timer);throw e;}finally{renewing=false;}
      },
      release:async proof=>{
        if(proof?.closed!==true)fail('SOCKET_CLOSE_PROOF_REQUIRED');
        active=false;clearInterval(timer);
        this._locked(()=>{const item=this._state().get(record.id);if(!item||item.pid!==this.pid)fail('SLOT_LEASE_NOT_OWNED');
          if(item.active)this._append({kind:'release',id:record.id,pid:this.pid,at:this.now(),closedConfirmed:true});});
        return true;
      }};
    if(this.autoRenew){timer=setInterval(()=>{if(active)lease.renew().catch(()=>{});},Math.floor(Math.min(this.ttlMs,30000)/3));timer.unref?.();}
    return Object.freeze(lease);
  }
}
module.exports={AccountSlotCoordinator};
