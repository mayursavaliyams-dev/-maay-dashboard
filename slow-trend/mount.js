'use strict';

const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const gunzip = require('node:util').promisify(require('node:zlib').gunzip);
const { createHash } = require('node:crypto');
const calendar = require('../market-calendar');
const { lttMs } = require('../ema-scanner/candles');
const { SlowTrendEngine } = require('./engine');
const { ShadowPath, readFive, isoDay, STEP } = require('./fast-path');
const ROOT = path.resolve(__dirname,'..');
const CASH = {segment:'NSE_CASH',cashClass:'UNKNOWN'};
const dayOpen = day => Date.parse(day+'T09:15:00+05:30');
const normal = day => {
  const s=calendar.sessionAt(day,CASH);
  return s.tradingDay === true && s.timingsKnown && s.calendarKnown && !s.special &&
    s.openMin === 555 && [915,930].includes(s.closeMin) ? (s.closeMin-555)/5 : null;
};

function expectedHistory(day) {
  const days=[];
  let past=day;
  for (let i=0;i<45 && days.length<20;i++) {
    past=calendar.prevExchangeTradingDay(past,CASH);
    if (!past) break;
    if (normal(past)) days.unshift(past);
  }
  return days;
}

async function readJson(file) { return JSON.parse(await fs.promises.readFile(file,'utf8')); }

async function cashIds(file,symbols) {
  const ids=new Map(), wanted=new Set(symbols);
  const input=fs.createReadStream(file);
  const lines=readline.createInterface({input,crlfDelay:Infinity});
  let columns=null;
  try {
    for await (const line of lines) {
      if (!columns) {
        const h=line.trim().split(',');
        columns=['EXCH_ID','SEGMENT','INSTRUMENT','SERIES','UNDERLYING_SYMBOL','SECURITY_ID'].map(n=>h.indexOf(n));
        if (columns.includes(-1)) throw Error('CASH_MASTER_SCHEMA');
        continue;
      }
      if (!line.startsWith('NSE,E,')) continue;
      const row=line.split(','), [ex,seg,kind,series,sym,id]=columns.map(i=>row[i]);
      if (ex==='NSE' && seg==='E' && kind==='EQUITY' && series==='EQ' && wanted.has(sym) && /^[1-9]\d*$/.test(id))
        ids.set(sym,ids.has(sym) && ids.get(sym)!==id ? null : id);
    }
  } finally { lines.close(); input.destroy(); }
  return ids;
}

function datedCloses(csv,previousDay) {
  const [header,...lines]=csv.trim().split(/\r?\n/);
  const fields=header.split(','), date=fields.indexOf('date'), name=fields.indexOf('sym'), close=fields.indexOf('close');
  const result=new Map();
  if ([date,name,close].includes(-1)) return result;
  for (const line of lines) {
    const row=line.split(','), symbol=row[name], value=Number(row[close]);
    if (row[date]===previousDay && symbol) result.set(symbol,
      value>0 && Number.isFinite(value) && !result.has(symbol) ? value : null);
  }
  return result;
}

// Only precomputed curves enter the live path. No historical candles are loaded here.
async function loadDay(root,day,now) {
  const list=await readJson(path.join(root,'data','fo-eligibility',day+'.json'));
  const fetched=Date.parse(list.fetchedAt);
  if (list.day!==day || !Number.isFinite(fetched) || isoDay(fetched)!==day || fetched>now ||
      !list.symbols || !Object.keys(list.symbols).length || !Array.isArray(list.banned) ||
      list.banDate!==day || list.banDateMatchesDay!==true) throw Error('ELIGIBILITY_OR_BAN_UNVERIFIED');
  const expected=expectedHistory(day), prev=calendar.prevExchangeTradingDay(day,CASH);
  let closes=new Map();
  if (prev) {
    try {
      const raw=await fs.promises.readFile(path.join(root,'bt-data','bhav-equity','eq-'+prev.replaceAll('-','')+'.csv.gz'));
      closes=datedCloses((await gunzip(raw)).toString('utf8'),prev);
    } catch (e) { if (!['ENOENT','Z_DATA_ERROR','Z_BUF_ERROR'].includes(e.code)) throw e; }
  }
  let profiles={};
  try {
    const saved=await readJson(path.join(root,'outputs','slow-trend','replay-profiles.json'));
    if (saved.day===day && expected.length===20 && JSON.stringify(expected)===JSON.stringify(saved.expectedDays)) {
      for (const [sym,p] of Object.entries(saved.profiles || {})) {
        if (p.symbol===sym && JSON.stringify(p.days)===JSON.stringify(expected) &&
            p.meanCumulative?.length===75 && p.meanCumulative.every(v=>v===null || (Number.isFinite(v) && v>0))) profiles[sym]=p;
      }
    }
  } catch (e) { if (e.code!=='ENOENT') throw e; }
  return { day, fetched, symbols:Object.keys(list.symbols), banned:new Set(list.banned),
    prev, previousNormal:expected.at(-1), closes, slots:normal(day), profiles };
}

async function filing(root,event) {
  let latest=null;
  for (const store of ['nse-filings','stock-news']) {
    const raw=store==='nse-filings', stream=fs.createReadStream(path.join(root,'data',store,event.day+'.jsonl'));
    const lines=readline.createInterface({input:stream,crlfDelay:Infinity});
    try {
      for await (const line of lines) {
        if (!line.trim()) continue;
        const r=JSON.parse(line);
        if (raw ? r.symbol!==event.symbol : r.kind!=='OFFICIAL' || !r.symbols?.includes(event.symbol)) continue;
        const url=raw?r.file:r.url;
        let host;
        try { const link=new URL(url); if(link.protocol!=='https:') continue; host=link.hostname; } catch { continue; }
        const source=/(^|\.)nseindia\.(com|in)$/.test(host) ? 'NSE' :
          /(^|\.)bseindia\.com$/.test(host) ? 'BSE' : null;
        const utc=raw?Date.parse((r.sortTime || '').replace(' ','T')+'+05:30'):Date.parse(r.publishedAt);
        const seen=Date.parse(raw?r.seenAt:r.writtenAt);
        if (source && Number.isFinite(utc) && utc<=event.observedMs && Number.isFinite(seen) && seen<=event.observedMs &&
            (!latest || utc>latest.publishedAt)) latest={source,title:raw?r.subject:r.title,url,publishedAt:utc,seenAt:seen};
      }
    } catch(e) { if (e.code!=='ENOENT') throw e; }
    finally { lines.close(); stream.destroy(); }
  }
  return latest;
}

function mount(app,{root=ROOT, clock=Date.now, getRouter=()=>require('../ema-scanner/ws-bars').peek(),
  config=require('../ema-scanner/config').load(), load=loadDay, getStocks=null,
  master=require('../dhan-contracts'), journal, news}={}) {
  const grace=config.candles.wsCloseGraceMs, maxAgeMs=config.stale.quoteMaxAgeSec*1000;
  const rules={maxAgeMs,maxSpreadPct:config.option.maxSpreadPct};
  const pendingFiles=new Map();
  async function writeEvent(e) {
    const folder=path.join(root,'outputs','slow-trend','shadow',e.day);
    if (!pendingFiles.has(e.day)) {
      await fs.promises.mkdir(folder,{recursive:true});
      pendingFiles.clear(); pendingFiles.set(e.day,true);
    }
    const key=createHash('sha256').update(e.setupId+'|'+e.type).digest('hex');
    // Atomic publish; a restarted writer cannot create a second observation for this setup/stage.
    const file=path.join(folder,key+'.json');
    const tmp=file+'.'+process.pid+'.tmp';
    await fs.promises.writeFile(tmp,JSON.stringify(e));
    try { await fs.promises.link(tmp,file); } catch(err) { if (err.code!=='EEXIST') throw err; }
    finally { await fs.promises.unlink(tmp); }
  }
  let feed=null, dayInfo=null, loading=false, stopped=false, lastLoad=-Infinity, activeDay=null, lastCut=null;
  let stockIds=new Map(), routes=new Map(), byKey=new Map(), changedMembership=true, routingCut=null;
  let inputVersion=null, identityVersion=null;
  const stamps=new Map(), lateCounts=new Map(), revisionCounts=new Map(), disputed=new Set(), retry=new Set();
  let missedDeadline=null;
  const pathState=new ShadowPath({clock,rules,journal:journal || writeEvent,news:news || (e=>filing(root,e)),
    contracts:(s,d)=>{
      const router=getRouter();
      const list=master.contracts(s,{today:d}).map(c=>{
        const item=router?.routes.get('NSE_FNO:'+c.securityId);
        const meta=item && router.opts.get(item.key)?.meta;
        const tracked=meta ? meta.src==='STOCK' && meta.sym===s && meta.expiry===c.expiry &&
          meta.type===c.option_type && meta.strike===c.strike_price : feed?.seen?.has('NSE_FNO:'+c.securityId)===true;
        return {...c,tracked};
      });
      return {list,verified:master.age().fromToday===true};
    },
    quote:(c,t)=>{
      const q=feed?.snapshot('NSE_FNO',c.securityId,t);
      return q && {...q,exchangeMs:lttMs(q.ltt,q.priceAt)};
    }});
  async function refresh(day,t) {
    if (loading || stopped || t-lastLoad<30000) return;
    lastLoad=t; loading=true;
    try {
      let version=null;
      if (load===loadDay) {
        const files=[path.join(root,'data','fo-eligibility',day+'.json'),
          path.join(root,'outputs','slow-trend','replay-profiles.json')];
        const prev=calendar.prevExchangeTradingDay(day,CASH);
        if (prev) files.push(path.join(root,'bt-data','bhav-equity','eq-'+prev.replaceAll('-','')+'.csv.gz'));
        const stats=await Promise.all(files.map(f=>fs.promises.stat(f).catch(e=>{if(e.code==='ENOENT')return null;throw e;})));
        version=day+'|'+stats.map(s=>s?.mtimeMs ?? '-').join('|');
      }
      const info=version && version===inputVersion && dayInfo ? dayInfo : await load(root,day,t);
      if (stopped || day!==isoDay(clock())) return;
      let ids=stockIds;
      if (getStocks) ids=new Map(getStocks().map(r=>[r.symbol,String(r.eqSecurityId)]));
      else {
        const file=master.CSV(), stat=await fs.promises.stat(file);
        const identity=day+'|'+info.fetched+'|'+stat.mtimeMs;
        if (identity!==identityVersion) { ids=await cashIds(file,info.symbols); identityVersion=identity; }
      }
      if (stopped || day!==isoDay(clock())) return;
      pathState.setUniverse(info.symbols);
      stockIds=ids; dayInfo=info; changedMembership=true; inputVersion=version;
    } catch(e) {
      dayInfo=null; routes.clear(); byKey.clear();
      for (const sym of pathState.states.keys()) pathState.gap(sym,'MEMBERSHIP_UNVERIFIED','WAIT');
      pathState.fault('membership',e.message);
    }
    finally { loading=false; }
  }
  function disconnect() {
    for (const s of routes.keys()) pathState.gap(s,'FEED_DISCONNECTED','STALE');
    stamps.clear();
  }
  function packet(key,q) {
    const symbol=byKey.get(key);
    if (!symbol || !q) return;
    const receivedAt=q.priceAt, marketAt=lttMs(q.ltt,receivedAt);
    if (!Number.isFinite(receivedAt) || marketAt===null || marketAt>receivedAt+1500 ||
        !Number.isFinite(q.last_price) || !(q.last_price>0)) {
      pathState.fault('validation','INVALID_PRICE_OR_CLOCK');
      if (dayInfo && clock()>=dayOpen(dayInfo.day) && clock()<dayOpen(dayInfo.day)+dayInfo.slots*STEP)
        pathState.gap(symbol,'INVALID_PRICE_OR_CLOCK');
      return;
    }
    const slot=Math.floor(marketAt/STEP)*STEP;
    pathState.note('feed',receivedAt,marketAt);
    let held=stamps.get(symbol);
    if (!held) { held={last:null,prev:null,cum:null}; stamps.set(symbol,held); }
    const cum=q.volume;
    const changed=Number.isSafeInteger(cum) && Number.isSafeInteger(held.cum) && cum>held.cum;
    held.cum=cum;
    if (!changed || !dayInfo || marketAt<dayOpen(dayInfo.day)) return;
    if (!held.last || slot>held.last.slot) { held.prev=held.last; held.last={slot,marketAt,receivedAt}; }
    else {
      const item=held.last.slot===slot ? held.last : held.prev;
      if (item?.slot===slot && marketAt>=item.marketAt) Object.assign(item,{marketAt,receivedAt});
    }
    pathState.note('validation',receivedAt,marketAt);
  }
  function observePacket(key,q) {
    try { packet(key,q); } catch(e) {
      pathState.fault('validation',e.message);
      const symbol=byKey.get(key);
      if (symbol) pathState.gap(symbol,'INVALID_FEED_PACKET');
    }
  }
  function updateRoutes(router) {
    // Point lookups only; the option ladder is never traversed in a candle cycle.
    routes=new Map(); byKey=new Map();
    for (const sym of dayInfo.symbols) {
      const key='NSE_EQ:'+stockIds.get(sym), r=router.routes.get(key);
      if (r?.kind==='STOCK' && r.key===sym && !dayInfo.banned.has(sym)) { routes.set(sym,r); byKey.set(key,sym); }
      else pathState.gap(sym,dayInfo.banned.has(sym)?'FO_BAN':'NSE_CASH_ROUTE_MISSING','WAIT');
    }
  }
  function seed(engine,builder,sym) {
    const prev=dayInfo.prev, slots=prev && normal(prev);
    if (!slots || engine.day) return;
    const start=dayOpen(prev);
    for(let i=0;i<slots;i++) {
      const t=start+i*STEP;
      const bar=readFive(builder,t,{official:true,now:clock(),grace});
      if (!bar) break;
      pathState.ingest(sym,bar,{silent:true,asOfMs:t+STEP,normalSession:true,sessionBars:slots});
    }
  }
  function calculate(sym,r,slot,t,router) {
    const b=r.builder, eng=pathState.states.get(sym);
    seed(eng,b,sym);
    const open=dayOpen(dayInfo.day);
    const ctx={normalSession:true,sessionBars:dayInfo.slots,priorSessionDay:dayInfo.prev,
      priorNormalSessionDay:dayInfo.previousNormal,rvolProfile:dayInfo.profiles[sym]};
    const revisions=b.stats?.lateRefused || 0;
    if (revisionCounts.has(sym) && revisions!==revisionCounts.get(sym)) disputed.add(sym);
    revisionCounts.set(sym,revisions);
    if (disputed.has(sym)) { pathState.gap(sym,'FROZEN_REST_REVISION_REQUIRES_INDEPENDENT_VERIFICATION'); return; }
    const lastLate=b._ws.stats.late, prevLate=lateCounts.get(sym);
    lateCounts.set(sym,lastLate);
    if (prevLate!==undefined && lastLate!==prevLate) {
      // Late packets may revise an already consumed candle. Rebuild from held official
      // minutes through the affected slot; meanwhile make the affected row unavailable.
      pathState.states.set(sym,new SlowTrendEngine(sym));
      pathState.gap(sym,'LATE_TICK_REQUIRES_OFFICIAL_REBUILD');
      return;
    }
    // Only fully settled official minutes can bridge a missing minute or a mid-day start.
    let next=eng.day===dayInfo.day ? open+(eng.slot+1)*STEP : open;
    for (;next<slot;next+=STEP) {
      const bar=readFive(b,next,{official:true,now:t,grace:config.candles.finalizeLagSec*1000});
      if (!bar) { pathState.gap(sym,'MISSING_VERIFIED_HISTORY'); return false; }
      const repaired=pathState.ingest(sym,bar,{...ctx,asOfMs:t,reconciled:true,late:true,silent:true});
      if (eng.lastBar?.startMs!==next || !repaired) { pathState.gap(sym,'RECONCILIATION_INCOMPLETE'); return; }
    }
    const state=stamps.get(sym), stamp=[state?.last,state?.prev].find(x=>x?.slot===slot);
    const stale=!stamp || t-stamp.marketAt>maxAgeMs || t-stamp.receivedAt>maxAgeMs;
    if (stale || !feed?.live(t)) { pathState.gap(sym,'NO_FRESH_CASH_TRADE','STALE'); return; }
    if (router.feedAt()<slot+STEP) {
      pathState.rows.set(sym,{symbol:sym,status:'WAIT',reason:'AWAITING_FEED_WATERMARK',asOfMs:t});
      return false;
    }
    const needsRepair=!!eng.gap;
    const bar=readFive(b,slot,needsRepair ?
      {now:t,grace:config.candles.finalizeLagSec*1000,official:true} : {now:t,grace,feedAt:router.feedAt()});
    if (!bar) { pathState.gap(sym,'INCOMPLETE_OR_UNCOVERED_5M'); return false; }
    const result=pathState.ingest(sym,bar,{...ctx,reconciled:needsRepair,asOfMs:t},stamp);
    const row=pathState.rows.get(sym), previous=dayInfo.closes?.get(sym);
    if (row && result) {
      row.candleSource=needsRepair?'HELD_SETTLED_OFFICIAL_MINUTES':'HELD_WS_TRADES';
      row.coveredUntradedMinutes=bar.coveredUntradedMinutes;
      row.previousCloseDay=previous ? dayInfo.prev : null;
      row.previousClose=previous ?? null;
      row.fromPreviousClosePct=previous && eng.lastBar?.startMs===slot ? 100*(bar.close/previous-1) : null;
    }
  }
  function tick() {
    const t=clock(), day=isoDay(t);
    if (activeDay!==day) {
      activeDay=day; dayInfo=null; lastCut=null; lastLoad=-Infinity;
      stamps.clear(); lateCounts.clear(); revisionCounts.clear(); disputed.clear(); retry.clear();
      routes.clear(); byKey.clear(); pathState.pending.clear(); pathState.rows.clear();
    }
    void refresh(day,t);
    const router=getRouter();
    if (!dayInfo?.slots || !router) return;
    if (router.attached!==feed) {
      if (feed) { detach(); disconnect(); }
      feed=router.attached;
      feed?.on('tick',observePacket); feed?.on('close',disconnect);
    }
    const open=dayOpen(day), cut=Math.floor((t-grace)/STEP)*STEP;
    if (changedMembership || cut!==routingCut) { updateRoutes(router); routingCut=cut; changedMembership=false; }
    if (t<open || t>open+dayInfo.slots*STEP+maxAgeMs) return;
    if (!feed?.live(t) || t-router.feedAt()>config.ws.staleMs) { disconnect(); return; }
    if (cut>open && cut<=open+dayInfo.slots*STEP && (cut!==lastCut || (retry.size && t<=missedDeadline))) {
      const symbols=cut!==lastCut ? [...routes.keys()] : [...retry];
      lastCut=cut;
      missedDeadline=cut+maxAgeMs;
      retry.clear();
      for (const sym of symbols) {
        const r=routes.get(sym);
        if (!r) continue;
        try { if(calculate(sym,r,cut-STEP,t,router)===false) retry.add(sym); }
        catch(e) { pathState.fault('scanner',e.message); pathState.gap(sym,'SCANNER_ERROR'); }
      }
    }
    pathState.checkReactions();
  }
  function detach() { feed?.removeListener('tick',observePacket); feed?.removeListener('close',disconnect); }
  const timer=setInterval(()=>{try { tick(); } catch(e) { pathState.fault('scheduler',e.message); }},1000);
  timer.unref();
  let serving=null, skippedRefreshes=0;
  function dashboard(res) {
    const t=clock();
    res.setHeader('Cache-Control','no-store');
    pathState.note('dashboard',t,pathState.stages.scanner?.sourceAt ?? null);
    const view=pathState.status();
    view.rows=view.rows.map(row=>{
      const last=stamps.get(row.symbol)?.last;
      const age=last ? t-last.marketAt : null;
      if (['WATCH','CONFIRMED','LATE'].includes(row.status) &&
          (!dayInfo || !feed?.live(t) || age===null || age>maxAgeMs || age<0 ||
          t>=dayOpen(dayInfo.day)+dayInfo.slots*STEP+maxAgeMs)) {
        return {...row,status:'STALE',lastCandleStatus:row.status,reason:'NO_CURRENT_CASH_TRADE',dataAgeMs:age};
      }
      return {...row,dataAgeMs:age};
    });
    res.json({...view,day:dayInfo?.day ?? null,verifiedRoutes:routes.size,skippedRefreshes,
      cashIds:Object.fromEntries(stockIds),pendingCandleRetries:retry.size});
  }
  app.get('/api/slow-trend/shadow',(_req,res)=>{
    if (serving) {
      skippedRefreshes++;
      res.setHeader('Retry-After','1');
      return res.status(429).json({mode:'SHADOW',reason:'REFRESH_ALREADY_IN_FLIGHT'});
    }
    serving=res;
    const release=()=>{if(serving===res) serving=null;};
    res.once('finish',release);
    res.once('close',release);
    setImmediate(()=>{
      if(res.destroyed) return;
      try { dashboard(res); } catch(e) {
        pathState.fault('dashboard',e.message);
        res.status(503).json({mode:'SHADOW',reason:'STATUS_UNAVAILABLE'});
      }
    });
  });
  return {tick,pathState,stop(){stopped=true;clearInterval(timer);detach();}};
}

module.exports={mount,filing,loadDay,expectedHistory,datedCloses,cashIds};
