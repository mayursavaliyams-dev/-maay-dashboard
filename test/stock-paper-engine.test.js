'use strict';
/** @test:unit @test:integration @test:regression @test:failure
 * Real shared PAPER gate + durable isolated ledger. Synthetic executable books,
 * fake calendar/clock. No live feed, production data or network. */
const assert=require('assert'),fs=require('fs'),os=require('os'),path=require('path');
const Engine=require('../stock-paper-engine'),Gate=require('../paper-gate'),sw=require('../safe-write');
const config=JSON.parse(fs.readFileSync(path.join(__dirname,'../config/option-system.json'),'utf8'));
const ex=require('../execution-config').DEFAULTS;
const TMP=fs.mkdtempSync(path.join(os.tmpdir(),'stock-paper-engine-'));
let n=0,seq=0;const check=(yes,label)=>{assert.ok(yes,label);n++;};
const at=(hm,day='2026-10-15')=>Date.parse(`${day}T${hm}:00+05:30`);
const contract=(symbol='AAA')=>({symbol,securityId:String(100+[...symbol].reduce((a,c)=>a+c.charCodeAt(0),0)),segment:'NSE_FNO',instrument:'OPTSTK',expiry:'2026-10-27',strike:100,type:'CE',lot:100,tick:0.05});
function world(extra={}) {
  const dir=path.join(TMP,String(++seq));let time=at('10:00'),bid=9.95,ask=10,depth=null,connection=true,ban=false,eligible=true,masterFresh=true,bidQty=500,askQty=500;
  const calendar={yearCovered:()=>true,isTradingDay:()=>true};
  const market={resolve(c){const expected=contract(c&&c.symbol);return c&&JSON.stringify(c)===JSON.stringify(expected)?{ok:true,contract:{...c}}:{ok:false,code:'CONTRACT_MISMATCH',reason:'fixture master mismatch'};},
    eligibility:()=>({day:new Date(time+330*60000).toISOString().slice(0,10),eligible,banned:ban}),watch:()=>({ok:false,code:'SUBSCRIPTIONS_DRY_RUN'}),protect:()=>({ok:true}),
    quote:()=>({bid,ask,bidQty,askQty,ltp:ask,depthAt:depth===null?time:depth,priceAt:time,oi:null,oiAt:null,connectionFresh:connection,masterFresh,atmStrike:100,strikeStep:5})};
  const now=()=>time;
  const gate=Gate.create({dir:path.join(dir,'gate'),now,config,log:()=>{}});
  const opts={dir:path.join(dir,'book'),now,market,gate,config,execution:ex,calendar,...extra};
  const E=Engine.create(opts);
  const order=(symbol='AAA',more={})=>E.createOrder({requestId:`request-${++seq}`,contract:contract(symbol),lots:1,mode:'LIVE',maxAsk:ask,...more});
  return {E,gate,opts,dir,market,calendar,order,set(v){if(v.time!==undefined)time=v.time;if(v.bid!==undefined)bid=v.bid;if(v.ask!==undefined)ask=v.ask;if(v.depth!==undefined)depth=v.depth;if(v.connection!==undefined)connection=v.connection;if(v.ban!==undefined)ban=v.ban;if(v.eligible!==undefined)eligible=v.eligible;if(v.masterFresh!==undefined)masterFresh=v.masterFresh;if(v.bidQty!==undefined)bidQty=v.bidQty;if(v.askQty!==undefined)askQty=v.askQty;},now};
}
try {
  {
    const w=world(),input={requestId:'stable-request-1',contract:contract(),lots:1,mode:'LIVE',maxAsk:10};
    const r=w.E.createOrder(input);check(r.ok&&r.position.entryPrice===10&&r.position.qty===100,'LIVE fills exact ask and whole lot');
    check(fs.existsSync(w.E.file)&&JSON.parse(fs.readFileSync(w.E.file)).positions.length===1,'position durable before acknowledgement');
    check(w.gate.status().openGated.length===1,'filled entry consumes shared gate slot');
    check(w.E.createOrder(input).duplicate&&w.E.state().positions.length===1,'same request does not duplicate entry');
    check(w.E.createOrder({...input,lots:2}).code==='IDEMPOTENCY_CONFLICT','same id with different payload refused');
    check(w.E.state().positions[0].unrealized===-5,'mark uses executable bid, not LTP');
    w.set({connection:false});check(w.E.state().positions[0].unrealized===null,'disconnected P&L remains unknown');
  }
  {
    const w=world();let r=w.order('AAA',{mode:'LIMIT',limitPrice:9.5,maxAsk:undefined});
    check(r.ok&&r.order.status==='PENDING'&&w.gate.status().openGated.length===0,'unreached limit reserves no risk');
    w.set({ask:9.55,bid:9.5});w.E.tick();check(w.E.state().orders[0].limitPrice===9.5&&w.E.state().positions.length===0,'limit never chases ask');
    w.set({ask:9.5,bid:9.45});w.E.tick();check(w.E.state().positions[0].entryPrice===9.5&&w.gate.status().openGated.length===1,'limit gates at actual ask fill');
  }
  {
    const w=world();check(!w.order('AAA',{maxAsk:9.95}).ok&&w.E.state().positions.length===0,'LIVE price rise above displayed maxAsk rejected');
    check(w.order('AAA',{lots:1.5}).code==='BAD_LOTS','fractional lots refused');
    check(w.order('AAA',{maxAsk:10.01}).code==='BAD_PRICE','off-tick request refused');
    check(w.order('AAA',{lots:26}).code==='CAPITAL','capital per trade enforced');
    check(w.E.createOrder({requestId:'bad-contract-1',contract:{...contract(),lot:1},lots:1,mode:'LIVE',maxAsk:10}).code==='CONTRACT_MISMATCH','forged lot cannot affect sizing');
  }
  for(const [change,label] of [[{depth:at('09:59')},'old depth'],[{depth:at('10:01')},'future depth'],[{connection:false},'old connection'],[{masterFresh:false},'old master'],[{askQty:99},'insufficient ask size'],[{ask:10.05,bid:11},'crossed book'],[{ask:null,bid:null},'missing depth despite LTP']]) {
    const w=world();w.set(change);const r=w.order('AAA',{maxAsk:10.1});check(!r.ok&&w.gate.status().openGated.length===0,`${label} cannot fill or reserve risk`);
  }
  for(const [change,code] of [[{ban:true},'FNO_BAN'],[{ban:null},'BAN_UNKNOWN'],[{eligible:null},'ELIGIBILITY_UNKNOWN'],[{time:at('09:29')},'ENTRY_SESSION'],[{time:at('14:00')},'ENTRY_SESSION'],[{time:at('10:00','2026-10-27')},'EXPIRY_BLOCK']]) {
    const w=world();w.set(change);check(w.order().code===code,`${code} enforced`);
  }
  {
    const w=world();w.calendar.isTradingDay=()=>false;check(w.order().code==='ENTRY_SESSION','holiday blocks entry');
    w.calendar.isTradingDay=()=>true;w.calendar.yearCovered=()=>false;check(w.order().code==='ENTRY_SESSION','unknown calendar year blocks entry');
  }
  {
    const w=world();w.order('AAA');check(!w.order('AAA').ok,'one position per underlying enforced by shared gate');w.order('BBB');w.order('CCC');check(!w.order('DDD').ok&&w.E.state().positions.length===3,'shared three-open cap cannot be bypassed');
  }
  {
    const w=world();for(let i=0;i<6;i++){w.set({ask:10,bid:9.95});check(w.order().ok,`daily trade ${i+1} allowed`);w.set({bid:16,ask:16.05});w.E.tick();}
    w.set({ask:10,bid:9.95});check(!w.order().ok&&w.E.state().closed.length===6,'seventh daily entry refused through actual shared gate');
  }
  {
    const w=world();for(let i=0;i<2;i++){w.set({ask:10,bid:9.95});w.order();w.set({bid:7,ask:7.05});w.E.tick();}w.set({ask:10,bid:9.95});check(!w.order().ok,'two actual paper losses block further entry');
  }
  {
    const w=world();const a=w.order();w.set({bid:16,ask:16.05});w.E.tick();
    const c=w.E.state().closed[0];check(c.exitReason==='TARGET'&&c.exitPrice===16&&c.pnl===600,'target exits at bid and computes gross lot P&L');
    check(w.gate.status().openGated.length===0&&c.gateSynced,'exit releases shared risk slot');
    check(w.E.close(a.position.id,{requestId:'closed-again-1'}).code==='NOT_FOUND','closed position cannot be sold again');
  }
  {
    const w=world();w.order();w.set({bid:0.5,ask:0.55});w.E.tick();check(w.E.state().closed[0].exitReason==='STOP','exit below entry premium floor is permitted');
  }
  {
    const w=world();const r=w.order();w.set({bid:7,bidQty:0});w.E.tick();check(w.E.state().positions[0].exitRequested.reason==='STOP','unfillable stop intent persists');
    w.set({bid:8,bidQty:500});w.E.tick();check(w.E.state().closed[0].exitPrice===8&&w.E.state().closed[0].exitReason==='STOP','stop remains armed after price recovers');
  }
  {
    const w=world();const r=w.order();w.set({connection:false,time:at('15:15')});w.E.tick();
    check(w.E.state().positions[0].status==='EXIT_PENDING'&&w.E.state().positions[0].unrealized===null,'15:15 square-off awaits book with unknown P&L');
    w.set({connection:true,time:at('15:31')});w.E.tick();check(w.E.state().closed.length===0&&w.E.state().positions[0].status==='UNRESOLVED','after-close quote cannot backfill exit; status becomes unresolved');
    w.set({time:at('09:16','2026-10-16')});w.E.tick();check(w.E.state().closed[0].closedAt===w.now(),'recovered exit uses next real executable session book');
  }
  {
    const w=world();const r=w.order('AAA',{mode:'LIMIT',limitPrice:9,maxAsk:undefined});
    check(w.E.cancel(r.order.id,{requestId:'cancel-limit-1'}).ok,'user cancels pending order durably');w.set({ask:8.95,bid:8.9});w.E.tick();check(w.E.state().positions.length===0,'cancelled limit never fills');
  }
  {
    const w=world();w.order('AAA',{mode:'LIMIT',limitPrice:9,maxAsk:undefined});w.set({time:at('14:00'),ask:8.95,bid:8.9});w.E.tick();check(w.E.state().orders[0].status==='CANCELLED'&&w.E.state().positions.length===0,'pending entry cancelled at cutoff before any fill');
  }
  {
    const w=world();w.order('AAA');w.order('BBB',{mode:'LIMIT',limitPrice:9,maxAsk:undefined});
    const g2=Gate.create({dir:path.join(w.dir,'gate'),now:w.now,config,log:()=>{}}),E2=Engine.create({...w.opts,gate:g2});
    check(E2.state().positions.length===1&&E2.state().positions[0].recoveryGap,'open position restored with explicit recovery gap');
    check(E2.state().orders.find((r)=>r.contract.symbol==='BBB').status==='CANCELLED','restart cancels pending orders without retrospective fills');
    check(g2.status().openGated.length===1,'restored gate id is registered before sweep');
  }
  {
    const w=world();let failOnce=true;
    const E=Engine.create({...w.opts,write(s){if(s.positions.length&&failOnce){failOnce=false;throw new Error('fixture disk failure after gate');}fs.mkdirSync(path.dirname(w.E.file),{recursive:true});sw.writeJsonSync(w.E.file,s);}});
    const input={requestId:'crash-fill-request',contract:contract(),lots:1,mode:'LIVE',maxAsk:10};
    check(E.createOrder(input).code==='PERSISTENCE_BLOCKED','cannot acknowledge an unpersisted position');
    const E2=Engine.create({...w.opts,gate:Gate.create({dir:path.join(w.dir,'gate'),now:w.now,config,log:()=>{}})});
    check(E2.state().positions.length===1&&E2.state().positions[0].entryPrice===10,'durable fill intent reconciles gate entry after interrupted write');
    check(E2.createOrder(input).duplicate&&E2.state().positions.length===1,'interrupted request cannot duplicate fill on retry');
  }
  {
    const dir=path.join(TMP,'corrupt');fs.mkdirSync(dir);fs.writeFileSync(path.join(dir,'state.json'),'{broken');const w=world({dir});
    check(w.order().code==='PERSISTENCE_BLOCKED'&&fs.readFileSync(path.join(dir,'state.json'),'utf8')==='{broken','corrupt ledger fails closed and is never overwritten');
  }
  {
    const dir=path.join(TMP,'bad-shape');fs.mkdirSync(dir);const raw=JSON.stringify({version:1,orders:[],positions:[{id:'fake',contract:contract()}],closed:[],requests:{}});fs.writeFileSync(path.join(dir,'state.json'),raw);const w=world({dir});
    check(w.order().code==='PERSISTENCE_BLOCKED'&&fs.readFileSync(path.join(dir,'state.json'),'utf8')===raw,'parseable but malformed persisted position fails closed');
  }
  {
    const raw={yearCovered:true,special:false,openMin:555,closeMin:940,inMarketHours:true,status:'MARKET_OPEN',istMins:600};
    for(const change of [{special:true},{inMarketHours:false},{yearCovered:false}]) {
      const w=world({calendar:{yearCovered:()=>true,isTradingDay:()=>true,sessionAt:()=>({...raw,...change})}});
      check(w.order().code==='ENTRY_SESSION','unvalidated special/closed/unknown exchange session cannot fill during configured entry hours');
      check(w.E.state().positions.length===0&&w.gate.status().openGated.length===0,'session refusal does not reserve shared risk');
    }
    const w=world({calendar:{yearCovered:()=>true,isTradingDay:()=>true,sessionAt:()=>({...raw,istMins:935})}});
    w.set({time:at('15:35')});const s=w.E.state().session;
    check(s.exchangeOpen===true&&s.open===false&&s.close===930,'extended FNO hours do not extend paper strategy close');
  }
  console.log(`stock-paper-engine: ${n} assertions passed`);
}finally{const root=path.resolve(os.tmpdir())+path.sep;if(!path.resolve(TMP).startsWith(root))throw Error('unsafe temp cleanup');fs.rmSync(TMP,{recursive:true,force:true});}
