'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { Lane, ShadowPath, optionEvidence, nearby, readFive, STEP } = require('../slow-trend/fast-path');
const { mount, expectedHistory, datedCloses, filing, cashIds } = require('../slow-trend/mount');
const { CandleBuilder } = require('../ema-scanner/candles');
const untilImmediate = () => new Promise(resolve=>setImmediate(resolve));
const day='2026-11-26', open=Date.parse(day+'T09:15:00+05:30');
const rules={identityVerified:true,maxAgeMs:5000,maxSpreadPct:2.5};
const contract={exchange:'NSE',instrument:'OPTSTK',option_type:'CE',expiry:'2026-12-29',strike_price:100,securityId:'50'};
function book(t,bid=10,ask=10.1) {
  return {last_price:10,priceCurrent:true,priceAt:t,exchangeMs:t,depthCurrent:true,depthOk:true,depthAt:t,
    depth:{buy:[{price:bid,quantity:3}],sell:[{price:ask,quantity:4}]},volume:25,oi:42,oiAt:t,oiCurrent:true};
}
function bar(i) {
  const close=100+.3*i+4*Math.sin(i*Math.PI/4);
  return {startMs:open+i*STEP,open:close,high:close+.6,low:close-.6,close,volume:150,complete:true};
}
test('near-ATM only, matched side, nearest listed expiry, tracked IDs',()=>{
  const other={...contract,expiry:'2027-01-28'};
  const rows=[other,{...contract,option_type:'PE'}, {...contract,instrument:'OPTIDX'},
    ...([105,100,110,120,95].map(strike_price=>({...contract,strike_price,securityId:String(strike_price)})))];
  assert.deepEqual(nearby(rows,{direction:'UP',price:101,day}).map(c=>c.strike_price),[100,105,95]);
  assert.deepEqual(nearby([{...contract,tracked:false},other],{direction:'UP',price:101,day}),[]);
});
test('stale or invalid book, stale exchange price, wide spread and old identity stay OPTION WAIT',()=>{
  const t=open;
  assert.equal(optionEvidence(contract,book(t),t,rules).status,'QUOTED');
  for(const q of [null,{...book(t),depth:null},book(t,10,20),book(t,12,11),
    {...book(t),priceAt:t-5001},{...book(t),depthAt:t+1},{...book(t),exchangeMs:t-5001},
    {...book(t),depthCurrent:false}, {...book(t),depth:{buy:[{price:10,quantity:0}],sell:[{price:10.1,quantity:5}]}}])
    assert.equal(optionEvidence(contract,q,t,rules).status,'OPTION WAIT');
  assert.equal(optionEvidence(contract,book(t),t,{...rules,identityVerified:false}).status,'OPTION WAIT');
  assert.equal(optionEvidence(contract,{...book(t),oiAt:t-6000},t,rules).oi,null);
});
test('bounded I/O lane exposes refused records and failed writes while the ingest lane progresses',async()=>{
  let release; const gate=new Promise(r=>{release=r;});
  const lane=new Lane(2,async item=>{await gate;if(item.bad) throw Error('disk busy');});
  assert.ok(lane.offer({setupId:'a',closeMs:open}));
  assert.ok(lane.offer({setupId:'b',bad:true}));
  assert.equal(lane.offer({setupId:'c'}),false);
  await untilImmediate();
  assert.equal(lane.status(open).refused,1); assert.equal(lane.inFlight.setupId,'a');
  release(); await untilImmediate();
  assert.equal(lane.status(open).failed,1); assert.equal(lane.status(open).lastFault.id,'b');
});
test('218 simultaneous stocks, delayed journal and delayed filing do not gate WATCH or subsequent bars',async()=>{
  let unblock, now=open, quoteTime=open;
  const stalled=new Promise(r=>{unblock=r;});
  let optionReads=0;
  const path=new ShadowPath({clock:()=>now,rules,journal:()=>stalled,news:()=>stalled.then(()=>null),
    contracts:()=>{optionReads++;return {list:[contract],verified:true};},quote:()=>book(quoteTime)});
  const symbols=Array.from({length:218},(_,i)=>'S'+i);
  path.setUniverse(symbols);
  for(let i=0;i<=24;i++){
    const b=bar(i); now=b.startMs+STEP+1500; quoteTime=now;
    for(const s of symbols) path.ingest(s,b,{normalSession:true,asOfMs:now},{marketAt:now-2000,receivedAt:now-1900});
  }
  assert.equal(optionReads,0);
  for(const row of path.rows.values()) {
    assert.equal(row.status,'WATCH'); assert.equal(row.firstWatch.shadowSentAt,now);
    assert.equal(row.alertSentAt,null); assert.equal(row.alertDeliveredAt,null);
  }
  await untilImmediate();
  assert.equal(optionReads,218);
  assert.ok(path.journal.busy); assert.ok(path.news.busy);
  now+=2000; quoteTime=now;
  path.quote=()=>book(quoteTime,10.05,10.1);
  path.checkReactions();
  const row=path.rows.get('S0');
  assert.equal(row.reaction.kind,'FIRST_OBSERVED_BOOK_CHANGE'); assert.equal(row.reaction.firstWatchCloseMs,bar(24).startMs+STEP);
  const b=bar(25); now=b.startMs+STEP;
  for (const s of symbols) path.ingest(s,b,{normalSession:true,asOfMs:now});
  assert.equal(path.states.get('S0').slot,25);
  assert.equal(path.rows.get('S0').firstWatch.price,bar(24).close);
  assert.equal(optionReads,218);
  unblock(); await untilImmediate();
  assert.equal(path.journal.failed,0);
});
test('a missing minute or unknown volume stays explicit',()=>{
  const cfg=require('../ema-scanner/config').load(), b=new CandleBuilder(cfg,'STOCK','NSE_EQ');
  const rows=Array.from({length:5},(_,i)=>({ts:open+i*60000,open:99,high:101,low:98,close:100,volume:1}));
  b.upsert1m(rows);
  const policy={now:open+STEP+5000,grace:5000,official:true};
  assert.equal(readFive(b,open,policy).volume,5);
  b._bars.get(open).v=null;
  assert.equal(readFive(b,open,policy).volume,null);
  b._bars.delete(open+60000);
  assert.equal(readFive(b,open,policy),null);
});
test('official fallback cannot accept a price sample, invalid minute, early close or disconnected WS',()=>{
  const cfg=require('../ema-scanner/config').load(), b=new CandleBuilder(cfg,'STOCK','NSE_EQ');
  const rows=Array.from({length:5},(_,i)=>({ts:open+i*60000,open:99,high:101,low:98,close:100,volume:1}));
  b.upsert1m(rows);
  const policy={now:open+STEP+5000,grace:5000,official:true};
  assert.equal(readFive(b,open,policy).volume,5);
  assert.equal(readFive(b,open,{...policy,now:open+STEP}),null);
  assert.equal(readFive(b,open,{...policy,official:false,feedAt:policy.now}),null);
  b._bars.get(open).src='tick'; assert.equal(readFive(b,open,policy),null);
  b._bars.get(open).src='rest'; b._bars.get(open).h=90; assert.equal(readFive(b,open,policy),null);
});
test('connected WS can certify an untraded minute, while disconnected coverage never fills it',()=>{
  const cfg=require('../ema-scanner/config').load(), b=new CandleBuilder(cfg,'STOCK','NSE_EQ');
  let cum=50;
  b.wsTick({exch:open-2000,recv:open-2000,ltp:100,cum});
  for(const i of [0,1,3,4]) {
    const t=open+i*60000+20000;
    b.wsTick({exch:t,recv:t+10,ltp:100+i,cum:++cum});
  }
  const p={now:open+STEP+2000,grace:1500,feedAt:open+STEP+100};
  let bar=readFive(b,open,p);
  assert.equal(bar.coveredUntradedMinutes,1); assert.equal(bar.volume,4);
  assert.equal(bar.close,104); assert.equal(bar.open,100);
  b.wsBreak(open+2*60000);
  assert.equal(readFive(b,open,p),null);
});
test('mounted reader uses the existing feed, distinguishes all clocks and gaps on disconnect; no subscribe or shared mutations',async()=>{
  const cfg=require('../ema-scanner/config').load();
  const builder=new CandleBuilder(cfg,'MCX','NSE_EQ');
  const f=new EventEmitter(); f.live=()=>true;
  let now=open-3000, cum=100;
  const router={attached:f,routes:new Map([['NSE_EQ:31181',{kind:'STOCK',key:'MCX',builder}]]),feedAt:()=>now};
  const app={get(p,fn){this.route=fn;}};
  const loaded={day,slots:72,symbols:['MCX','APARINDS'],fetched:open-10000,banned:new Set(),prev:'2026-11-25',profiles:{}};
  const m=mount(app,{clock:()=>now,getRouter:()=>router,config:cfg,load:async()=>loaded,
    getStocks:()=>[{symbol:'MCX',eqSecurityId:31181}],journal:async()=>{},news:async()=>null});
  try {
    m.tick(); await untilImmediate(); m.tick();
    const send=(t,exch,price,vol)=>{
      builder.wsTick({recv:t,exch,ltp:price,cum:vol});
      f.emit('tick','NSE_EQ:31181',{last_price:price,priceAt:t,ltt:exch,volume:vol});
    };
    send(now,now,100,cum);
    for (let i=0;i<5;i++) {const t=open+i*60000+56000; send(t+20,t,100+i,++cum);}
    now=open+STEP+1500; m.tick();
    const row=m.pathState.rows.get('MCX');
    assert.equal(row.candleCloseAt,open+STEP); assert.equal(row.marketAt,open+296000);
    assert.equal(row.receivedAt,row.marketAt+20); assert.equal(row.calculatedAt,now);
    assert.equal(m.pathState.states.get('MCX').slot,0);
    assert.equal(builder._ws.fin.size,0);
    assert.equal(m.pathState.rows.get('APARINDS').status,'WAIT');
    f.emit('close');
    assert.equal(m.pathState.rows.get('MCX').status,'STALE'); assert.ok(m.pathState.states.get('MCX').gap);
    const official=[];
    for (let i=0;i<5;i++) {
      const ts=open+STEP+i*60000, price=110+i;
      send(ts+56020,ts+56000,price,++cum);
      official.push({ts,open:price,high:price,low:price,close:price,volume:1});
    }
    now=open+2*STEP+1500; m.tick();
    assert.equal(m.pathState.states.get('MCX').slot,0);
    now=open+2*STEP+5500;
    builder.upsert1m(official,{settledBy:now}); m.tick();
    assert.equal(m.pathState.states.get('MCX').slot,1);
    assert.equal(m.pathState.states.get('MCX').gap,null);
    assert.equal(f.listenerCount('tick'),1);
    const response=Object.assign(new EventEmitter(),{setHeader(){},json(v){this.body=v;}});
    app.route({},response);
    const busy={setHeader(){},status(n){this.code=n;return this;},json(v){this.body=v;}};
    app.route({},busy); assert.equal(busy.code,429);
    await untilImmediate();
    assert.equal(response.body.mode,'SHADOW'); assert.equal(response.body.verifiedRoutes,1);
    assert.equal(response.body.skippedRefreshes,1);
    response.emit('finish');
  } finally {m.stop();}
  assert.equal(f.listenerCount('tick'),0);
});
test('20 normal sessions skip the retained holiday and special session',()=>{
  const d=expectedHistory(day);
  assert.equal(d.length,20); assert.equal(d.at(-1),'2026-11-25');
  assert.ok(!d.includes('2026-11-24') && !d.includes('2026-11-08'));
});
test('a special session between ordinary days does not age out the last normal RVOL curve',()=>{
  const { SlowTrendEngine,buildRvolProfile }=require('../slow-trend/engine');
  const next='2026-11-09', prev='2026-11-06', days=expectedHistory(next);
  assert.equal(days.at(-1),prev);
  const p=buildRvolProfile('MCX',days.map(day=>({day,normalSession:true,sessionBars:72,volumes:Array(72).fill(100)})),days);
  const b={...bar(0),startMs:Date.parse(next+'T09:15:00+05:30')};
  const e=new SlowTrendEngine('MCX');
  assert.equal(e.onBar(b,{normalSession:true,asOfMs:b.startMs+STEP,priorSessionDay:'2026-11-08',
    priorNormalSessionDay:prev,rvolProfile:p}).rvol,1.5);
});
test('use the immediately preceding exchange session close; conflicts, stale dates and invalid price are unavailable',()=>{
  const rows='date,sym,close\n2026-11-23,STALE,10\n2026-11-25,MCX,3565\n2026-11-25,BAD,-2\n2026-11-25,DUP,5\n2026-11-25,DUP,6';
  const values=datedCloses(rows,'2026-11-25');
  assert.equal(values.get('MCX'),3565);
  assert.equal(values.get('BAD'),null); assert.equal(values.get('DUP'),null); assert.ok(!values.has('STALE'));
});
test('exact cash segment, series and unique security ID are required for the route',async t=>{
  const fs=require('node:fs/promises'), os=require('node:os'), p=require('node:path');
  const dir=await fs.mkdtemp(p.join(os.tmpdir(),'cash-identity-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const file=p.join(dir,'cash.csv');
  await fs.writeFile(file,['EXCH_ID,SEGMENT,INSTRUMENT,SERIES,UNDERLYING_SYMBOL,SECURITY_ID',
    'BSE,E,EQUITY,EQ,ACUTAAS,111','NSE,E,EQUITY,BE,ACUTAAS,112','NSE,E,EQUITY,EQ,ACUTAAS,5578',
    'NSE,E,EQUITY,EQ,AMBIG,10','NSE,E,EQUITY,EQ,AMBIG,12','NSE,D,OPTSTK,EQ,OPT,13'].join('\n'));
  const ids=await cashIds(file,['ACUTAAS','AMBIG','OPT']);
  assert.deepEqual([...ids],[['ACUTAAS','5578'],['AMBIG',null]]);
});
test('filings require official origin, symbol, publication and actual availability by WATCH',async t=>{
  const fs=require('node:fs/promises'), os=require('node:os'), p=require('node:path');
  const root=await fs.mkdtemp(p.join(os.tmpdir(),'shadow-filings-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const dir=p.join(root,'data','nse-filings');
  await fs.mkdir(dir,{recursive:true});
  const r={symbol:'MCX',subject:'Statement',sortTime:day+' 09:00:00',seenAt:new Date(open-1).toISOString(),
    file:'https://nsearchives.nseindia.in/corporate/notice.pdf'};
  await fs.writeFile(p.join(dir,day+'.jsonl'),[r,{...r,sortTime:day+' 09:14:00',seenAt:new Date(open+1).toISOString()},
    {...r,sortTime:day+' 09:14:30',file:'https://nseindia.in.example.org/x'}].map(x=>JSON.stringify(x)).join('\n'));
  assert.equal((await filing(root,{symbol:'MCX',day,observedMs:open})).url,r.file);
  assert.equal(await filing(root,{symbol:'OTHER',day,observedMs:open}),null);
});
test('a changed book after WATCH is recorded with its actual status even if the last trade did not move',async()=>{
  let now=open, q;
  const p=new ShadowPath({clock:()=>now,rules,journal:async()=>{},news:async()=>null,
    contracts:()=>({list:[contract],verified:false}),quote:()=>q});
  p.setUniverse(['MCX']);
  for(let i=0;i<=24;i++) {
    const b=bar(i); now=b.startMs+STEP+1500; q=book(now-1000); p.ingest('MCX',b,{normalSession:true,asOfMs:now});
  }
  await untilImmediate(); const initial=q;
  now+=2000; q={...book(now,10.05,10.1),exchangeMs:initial.exchangeMs};
  p.checkReactions();
  const row=p.rows.get('MCX');
  assert.equal(row.reaction.quoteTime,initial.exchangeMs); assert.equal(row.reaction.depthReceivedAt,now);
  assert.equal(row.optionStatus,'OPTION WAIT'); assert.equal(row.reaction.reason,'CONTRACT_IDENTITY_STALE');
});
