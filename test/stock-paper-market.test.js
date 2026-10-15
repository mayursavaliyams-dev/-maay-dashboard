'use strict';
/** @test:unit @test:integration @test:regression @test:failure
 * Real packet parser + cached market adapter, fake authoritative master and
 * dated eligibility files. No broker connection, API call or production data. */
const assert=require('assert'),fs=require('fs'),os=require('os'),path=require('path');
const {DhanTickFeed}=require('../dhan-tick-feed');
const {create}=require('../stock-paper-market');
let n=0;const check=(yes,label)=>{assert.ok(yes,label);n++;};
const TMP=fs.mkdtempSync(path.join(os.tmpdir(),'stock-paper-market-'));
let time=Date.parse('2026-10-15T10:00:00+05:30');const start=time;
const f=new DhanTickFeed({now:()=>time});f.open=true;f.connectionId=1;f.lastMsgAt=time;
function packet(code,id,{price=10,oi=5000,bid=9.95,ask=10,seg=2}={}){
  const size=code===8?162:code===2?16:12,b=Buffer.alloc(size);b.writeUInt8(code,0);b.writeUInt16LE(size,1);b.writeUInt8(seg,3);b.writeUInt32LE(id,4);
  if(code===8){b.writeFloatLE(price,8);b.writeUInt32LE(oi,34);for(let i=0;i<5;i++){const off=62+i*20;b.writeUInt32LE(500,off);b.writeUInt32LE(500,off+4);b.writeFloatLE(bid-i*0.05,off+12);b.writeFloatLE(ask+i*0.05,off+16);}}
  if(code===2)b.writeFloatLE(price,8);if(code===5)b.writeUInt32LE(oi,8);if(code===6)b.writeFloatLE(price,8);return b;
}
const raw=(symbol='AAA',more={})=>({symbol,securityId:'101',exchange:'NSE',instrument:'OPTSTK',expiry:'2026-10-27',strike_price:100,option_type:'CE',lot_size:100,tick_size:5,...more});
const master={symbols:()=>['AAA','NIFTY','CASH'],contracts:(s)=>s==='AAA'?[raw(),raw('AAA',{securityId:'102',strike_price:105}),raw('AAA',{securityId:'103',instrument:'FUTSTK'}),raw('AAA',{securityId:'104',exchange:'BSE'}),raw('AAA',{securityId:'105',expiry:'2026-10-15'})]:s==='NIFTY'?[raw(s,{instrument:'OPTIDX'})]:[],age:()=>({exists:true,builtAt:new Date(time-60000).toISOString()})};
const cn={foStocks:()=>[{symbol:'AAA',eqSecurityId:'1'}]};
const interests=[];const manager={setInterests:(owner,rows)=>{interests.push({owner,rows});return{ok:false,code:'SUBSCRIPTIONS_DRY_RUN',reason:'dry run'};}};
const m=create({now:()=>time,master,cn,feedFn:()=>f,managerFn:()=>manager,eligibilityDir:TMP});
try{
  check(JSON.stringify(m.universe().symbols)==='["AAA"]','only master NSE OPTSTK underlying enters universe');
  f._onMessage(packet(2,1,{seg:1,price:101}));f._onMessage(packet(8,101));
  const cs=m.contracts('AAA');check(cs.expiry==='2026-10-27'&&cs.contracts.length===2&&cs.spot===101,'default expiry strictly after today; no futures or other exchange');
  const c=cs.contracts[0];check(c.tick===0.05&&c.lot===100,'tick paise converts to rupees; lot is contract-specific');
  check(m.resolve(c).ok&&!m.resolve({...c,tick:0.01}).ok&&!m.resolve({...c,securityId:'999'}).ok,'exact identity rejects forged tick/security id');
  check(!m.resolve({...c,instrument:'OPTIDX',symbol:'NIFTY'}).ok,'index option cannot be resolved');
  let q=m.quote(c);check(q.bid===9.95&&q.ask===10&&q.depthAt===start&&q.oiAt===start&&q.priceAt===start,'FULL packet supplies separate timestamps and float-noise-normalized prices');
  time+=1000;f._onMessage(packet(5,101,{oi:6000}));q=m.quote(c);check(q.oiAt===time&&q.depthAt===start&&q.priceAt===start,'OI-only packet cannot refresh price or depth');
  time+=1000;f._onMessage(packet(2,101,{price:10.1}));q=m.quote(c);check(q.priceAt===time&&q.depthAt===start&&q.oiAt===start+1000,'ticker cannot refresh OI or depth');
  time+=1000;f._onMessage(packet(6,101,{price:9}));q=m.quote(c);check(q.priceAt===start+2000&&q.depthAt===start,'previous-close packet cannot refresh price/depth');
  time=start+7000;f.lastMsgAt=time;q=m.quote(c);check(q.ageMs===7000,'socket heartbeat does not make old book fresh');
  f.connectionId++;f.seen.clear();f._onMessage(packet(2,101));q=m.quote(c);
  check(q.ltp===10&&q.depthAt===null&&q.oiAt===null&&q.bid===null&&q.oi===null,'reconnect then ticker cannot revive old book/OI');
  f._onMessage(packet(8,101));const detached=f.snapshot('NSE_FNO',101,time);detached.depth.buy[0].price=999;check(f.snapshot('NSE_FNO',101,time).depth.buy[0].price!==999,'snapshot callers cannot mutate live book');
  f.open=false;q=m.quote(c);check(!q.connectionFresh&&q.bid===null&&q.priceAt===null,'closed connection never publishes usable book');f.open=true;
  f._onMessage(packet(8,101,{bid:20,ask:10}));q=m.quote(c);check(q.depthAt===null&&q.bid===null,'invalid crossed packet invalidates depth timestamp');
  f._onMessage(packet(8,101));check(m.watch(c).code==='SUBSCRIPTIONS_DRY_RUN'&&interests.length===1,'watch honors manager refusal without creating a feed subscription');
  check(f.wanted.size===0,'reads and watch never call feed.want');
  m.protect([c]);time+=61000;m.protect([c]);check(interests.at(-1).rows.length===1,'open positions remain interested after watch TTL');m.protect([]);check(interests.at(-1).rows.length===0,'expired watch is released with no position');
  const file=path.join(TMP,'2026-10-15.json');const save=(extra={})=>{fs.writeFileSync(file,JSON.stringify({day:'2026-10-15',fetchedAt:new Date(time-1).toISOString(),symbols:{AAA:{lot:100}},banned:[],banDate:'2026-10-15',banDateMatchesDay:true,...extra}));time+=1001;};
  check(m.eligibility('AAA').eligible===null,'missing daily eligibility remains unknown');save();check(m.eligibility('AAA').eligible===true&&m.eligibility('AAA').banned===false,'same-day known ban file permits eligible stock');
  save({banDate:'2026-10-14',banDateMatchesDay:false});check(m.eligibility('AAA').banned===null,'stale ban file cannot mean no ban');
  save({banned:['AAA']});check(m.eligibility('AAA').banned===true,'positive ban retained');save({fetchedAt:new Date(time+10000).toISOString()});check(m.eligibility('AAA').eligible===null,'future snapshot cannot authorize earlier entry');
  console.log(`stock-paper-market: ${n} assertions passed`);
}finally{f.stop();const root=path.resolve(os.tmpdir())+path.sep;if(!path.resolve(TMP).startsWith(root))throw Error('unsafe cleanup');fs.rmSync(TMP,{recursive:true,force:true});}
