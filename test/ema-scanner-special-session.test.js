'use strict';
// @test:unit @test:integration @test:regression -- synthetic data, no providers/orders.
const assert=require('assert'),path=require('path'),fs=require('fs'),EventEmitter=require('events');
const ROOT=path.join(__dirname, '..');
const C=require(path.join(ROOT,'ema-scanner/candles'));
const CFG=require(path.join(ROOT,'ema-scanner/config'));
const cfg=CFG.validate(JSON.parse(fs.readFileSync(CFG.DEFAULT_FILE,'utf8')));
const at=(clock,day='2026-11-08')=>Date.parse(`${day}T${clock}:00+05:30`);
const open=at('14:20'),MIN=60000,TF=3*MIN;
let n=0;const eq=(a,b,m)=>{assert.strictEqual(a,b,m);n++;};const ok=(a,m)=>{assert(a,m);n++;};
const minute=(t,k=0)=>({t,o:100+k*.01,h:100.1+k*.01,l:99.9+k*.01,c:100+k*.01,v:10});
const minutes=Array.from({length:90},(_,i)=>minute(at('14:10')+i*MIN,i));
eq(C.aggregate(minutes,3,cfg)[0].t,open,'3m session origin must be14:20, never14:18/09:15');
const SESSION=require(path.join(ROOT,'ema-scanner/session'));
const CAL=require(path.join(ROOT,'market-calendar'));
const historical=Array.from({length:6},(_,i)=>minute(at('09:15','2025-11-06')+i*MIN));
const historicalSpan=SESSION.forDay('2025-11-06',cfg,CAL);
eq(C.aggregate(historical,3,cfg)[0].t,at('09:15','2025-11-06'),'uncovered historical research years retain configured candle anchors');
eq(historicalSpan.historicalBoundsOnly,true,'historical fallback is explicitly labelled as bounds only');
eq(historicalSpan.tradingDay,false,'historical aggregation never establishes live session permission');
eq(SESSION.validSlot(3,historical[0].t,cfg),false,'unverified historical hours cannot pass live finality');
const unverifiedSpecial={sessionAt:()=>({special:true,tradingDay:true,yearCovered:true,openMin:860,closeMin:940})};
eq(SESSION.forDay('2026-11-08',cfg,unverifiedSpecial).tradingDay,false,'a named special without explicit timing/source verification cannot open collection');
eq(SESSION.forDay('2026-11-08',cfg,CAL,'NSE_EQ').source.includes('CMTR76941'),true,'cash collection uses the cash circular, not the F&O source');
eq(SESSION.at(at('15:15','2026-11-06'),cfg,CAL,'NSE_EQ').inMarketHours,false,'ordinary unknown cash class stops at earliest15:15 close');
eq(C.aggregate(Array.from({length:6},(_,i)=>minute(at('09:15','2026-09-14')+i*MIN)),3,cfg).length,0,'known holiday bars cannot enter indicator history');
const D=require(path.join(ROOT,'dhan-connector'));
const {WsBars}=require(path.join(ROOT,'ema-scanner/ws-bars'));
for(const tf of [3,5,15]){
  const bars=C.aggregate(minutes,tf,cfg);
  eq(bars[0].t,open,`${tf}m anchored to actual exchange open`);
  eq(bars[0].gapBefore,false,'no artificial morning gap');
  for(const b of bars)eq((b.t-open)%(tf*MIN),0,'all slot starts share special origin');
}
const full=C.aggregate(minutes,3,cfg);
eq(full.filter(x=>x.full).length,26,'80-minute F&O session has26 complete3m candles');
eq(full.length,26,'incomplete closing tail never enters higher-timeframe indicator history');
eq(C.aggregate(minutes,1,cfg).length,80,'raw1m retains all80 real session minutes including the tail');
const cash=C.aggregate(minutes,3,cfg,'NSE_EQ');
ok(cash.every(x=>x.t<at('15:15')),'underlying retains15:15 continuous-session cutoff');
eq(C.aggregate(minutes,3,cfg,'BSE_FNO').length,0,'NSE circular does not invent BSE special hours');
const friday=C.aggregate(Array.from({length:6},(_,i)=>minute(at('09:15','2026-11-06')+i*MIN)),3,cfg);
eq(friday[0].t,at('09:15','2026-11-06'),'ordinary session anchor unchanged');
const mixed=C.aggregate(friday.flatMap(b=>Array.from({length:3},(_,i)=>minute(b.t+i*MIN))).concat(minutes),3,cfg);
eq(mixed.find(x=>x.day==='2026-11-08').t,open,'mixed-day history uses each day own origin');
eq(SESSION.at(at('14:19'),cfg).inMarketHours,false,'special session closed before14:20');
eq(SESSION.at(open,cfg).inMarketHours,true,'special session opens14:20');
eq(SESSION.at(at('15:39'),cfg).inMarketHours,true,'F&O data continues15:39');
eq(SESSION.at(at('15:40'),cfg).inMarketHours,false,'F&O excludes15:40');
eq(SESSION.at(at('14:25'),cfg).readOnly,true,'special session explicitly read only');
eq(D.marketClosedAt(at('14:04')),true,'REST closed-cache reuse before special preopen');
eq(D.marketClosedAt(at('14:05')),false,'REST refresh lane before special open');
eq(D.marketClosedAt(at('15:39')),false,'REST remains fresh through F&O session');
eq(D.marketClosedAt(at('15:45')),true,'REST returns to closed cache after grace');
function tradedBuilder(){
  const b=new C.CandleBuilder(cfg,'AAA|CE|100','NSE_FNO');
  b.wsTick({exch:open-MIN,recv:open-MIN,ltp:100,cum:100});
  for(let i=0;i<3;i++)eq(b.wsTick({exch:open+i*MIN+1000,recv:open+i*MIN+1000,ltp:100+i*.01,cum:110+i*10}),'applied','actual exchange minute applied');
  return b;
}
let b=tradedBuilder();
const end=open+TF,grace=cfg.candles.wsCloseGraceMs;
eq(b.wsFinal(3,open,end+grace-1,{feedAt:end}).state,'WAIT','not final before close grace');
const final=b.wsFinal(3,open,end+grace,{feedAt:end});
eq(final.state,'FINAL','WS special bar becomes final at grace');eq(final.bar.t,open,'WS exact special slot');eq(final.bar.v,30,'WS volume is measured cumulative delta');
eq(b.wsFinal(3,open+MIN,end+grace).reason,'OUTSIDE SESSION','misaligned special slot rejected');
eq(b.wsFinal(3,at('15:38'),at('15:42')).reason,'OUTSIDE SESSION','partial closing tail cannot become FINAL');
const live=C.finalAt(b,3,open,end+grace,{ws:true,feedAt:end});
eq(live.state,'FINAL','WS/REST history door begins at special origin');eq(live.bars.length,1,'no fabricated morning slots/history');
const advance=b.wsAdvance(1,end+grace,{feedAt:end});eq(advance.length,3,'advance starts at14:20, not09:15');eq(advance[0].t,open,'first advanced minute is actual open');
b=tradedBuilder();b.wsBreak(open+MIN+5000,'test reconnect');
eq(b.wsFinal(3,open,end+grace,{feedAt:end}).state,'UNCOVERED','reconnect still breaks full-slot coverage');
const rest=new C.CandleBuilder(cfg,'AAA|CE|100','NSE_FNO');
rest.upsert1m(minutes.map(m=>({ts:m.t,open:m.o,high:m.h,low:m.l,close:m.c,volume:m.v})),{settledBy:at('15:45')});
eq(C.finalAt(rest,3,open,at('15:45')).state,'FINAL','REST finality uses special anchor too');
eq(C.finalAt(rest,3,open+MIN,at('15:45')).reason,'OUTSIDE SESSION','REST rejects misaligned special request');
class Feed extends EventEmitter{
  constructor(){super();this.wanted=new Map();this.lastMsgAt=at('14:05');this.requests=[];}
  want(seg,ids){this.requests.push({seg,ids});for(const id of ids)this.wanted.set(`${seg}:${id}`,{});}
  live(){return true;}
  status(){return{live:true,wanted:this.wanted.size,subscribed:this.wanted.size};}
}
(async()=>{
  let clock=at('14:04');const feed=new Feed(),w=new WsBars({cfg,now:()=>clock,feed:()=>feed,calendar:CAL,estimate:()=>({over:false})});
  w.registerOptions([{key:'AAA|CE|100|2026-11-23',seg:'NSE_FNO',id:12,sym:'AAA',type:'CE',strike:100,expiry:'2026-11-23',src:'STOCK'}]);
  w.registerOptions([{key:'SENSEX|CE|80000',seg:'BSE_FNO',id:13,sym:'SENSEX',type:'CE',strike:80000,expiry:'2026-11-12',src:'INDEX'}]);
  w.registerUnderlying('IDX_I',101,new C.CandleBuilder(cfg,'SENSEX'),{symbol:'SENSEX',kind:'index'});
  w.tick(clock);eq(feed.requests.length,0,'no subscribe before special preopen');
  clock=at('14:05');w.tick(clock);ok(feed.wanted.has('NSE_FNO:12'),'Sunday router subscribes during verified preopen');eq(feed.wanted.has('BSE_FNO:13'),false,'unverified BSE session not subscribed');
  eq(feed.wanted.has('IDX_I:101'),false,'shared IDX_I feed segment does not make SENSEX an NSE index');
  const emit=(t,cum)=>{clock=t;feed.lastMsgAt=t;feed.emit('tick','NSE_FNO:12',{at:t,ltt:Math.floor(t/1000),last_price:100,volume:cum});};
  emit(open-MIN,100);for(let i=0;i<3;i++)emit(open+i*MIN+1000,110+i*10);
  clock=end+grace;feed.lastMsgAt=clock;w.tick(clock);
  const series=w.optionMinutes('2026-11-08').get('AAA|CE|100|2026-11-23');
  ok(series,'Sunday option series is populated');eq(series.p[860-cfg._derived.openMin],100,'minute arrays preserve absolute regular-session indexing');
  ok(Number.isNaN(series.p[0]),'pre-session minute remains missing, never zero');
  ok(series.p.length>=940-cfg._derived.openMin,'option storage includes special-session late minutes');
  w.stop();
  const move=require(path.join(ROOT,'stock-paper-movement'));
  const bars=[];
  for(const day of ['2026-11-05','2026-11-06'])for(let i=0;i<120;i++)bars.push({...minute(at('09:15',day)+i*TF),tf:3,day,n:3,full:true,sampled:0,gapBefore:false});
  for(let i=0;i<10;i++)bars.push({...minute(open+i*TF,i),tf:3,day:'2026-11-08',n:3,full:true,sampled:0,gapBefore:false});
  clock=at('14:50')+5000;let providerCalls=0,lastSlot;
  const market={universe:()=>({ok:true,symbols:['AAA']}),eligibility:()=>({day:'2026-11-08',eligible:true,banned:false})};
  const obs=move.create({now:()=>clock,calendar:CAL,market,config:{warmup:{minBars:200},indicators:{emaSeed:'sma'}},
    finalAt:(symbol,tf,slot,t)=>{providerCalls++;lastSlot=slot;return{state:'FINAL',bar:bars.at(-1),bars,gap:false,src:'ws',decidedAt:t};}});
  const observation=obs.read('AAA');
  eq(lastSlot,at('14:47'),'movement requests14:20-aligned latest3m slot');eq(observation.lastClosedAt,new Date(at('14:50')).toISOString(),'movement accepts special-session complete history');eq(observation.info,'INFO_ONLY','observation stays informational');
  const before=providerCalls;clock=at('14:19');obs.read('AAA');eq(providerCalls,before,'movement does not query final bars before actual open');clock=at('15:15');obs.read('AAA');eq(providerCalls,before,'underlying observation closes at unchanged15:15 cutoff');
  const engine=require(path.join(ROOT,'stock-paper-engine'));
  const pcfg=JSON.parse(fs.readFileSync(path.join(ROOT,'config/option-system.json'),'utf8'));
  const paper=engine.create({now:()=>clock,calendar:CAL,market,config:pcfg,dir:path.join(__dirname,'unused-paper-store'),gate:{register:()=>{}},execution:()=>({}),write:()=>{throw Error('No paper writes allowed');}});
  for(const time of ['09:30','13:59','14:00','14:20','14:45','15:14']){clock=at(time);eq(paper.state().session.entryOpen,false,'no special-session paper entry at'+time);}
  eq(pcfg.session.no_new_after,'14:00','existing no-new cutoff unchanged');eq(pcfg.session.square_off,'15:15','existing square-off unchanged');eq(paper.state().orders.length,0,'no orders created');
  const alerts=require(path.join(ROOT,'stock-paper-alerts'));
  let alertSlot=null;const alertApi=alerts.create({now:()=>clock,calendar:CAL,market,file:path.join(__dirname,'unused-alert-ledger.json'),inbox:{inbox:()=>({rows:[]})},movement:{indices:()=>[],read:()=>{alertSlot=clock;return null;}}});
  clock=open+21*MIN+4999;await alertApi.tick();eq(alertSlot,null,'match-alert warmup is relative to special open');
  clock=open+21*MIN+5000;await alertApi.tick();ok(alertSlot!==null,'match alerts become eligible for read-only checking after seven real3m bars');
  alertApi.stop();
  const mount=require(path.join(ROOT,'ema-scanner/index'));
  const scfg=JSON.parse(JSON.stringify(cfg));scfg.ws.enabled=false;scfg.ivoi.enabled=false;scfg.live.indices=[];scfg.live.enabled=true;scfg.optionChart.enabled=false;
  let quoteCalls=0,historyCalls=0,paperCalls=0;
  const id={securityId:'1',segment:'NSE_EQ',kind:'equity',instrument:'EQUITY'};
  const hist={resolve:()=>id,intraday:async()=>{historyCalls++;return minutes.filter(m=>m.t+MIN<=clock).map(m=>({ts:m.t,open:m.o,high:m.h,low:m.l,close:m.c,volume:m.v}));},daily:async()=>[]};
  const scanner=mount(null,{cfg:scfg,hist,ownCalendar:false,now:()=>clock,noTimer:true,universe:()=>['AAA'],quoteBatch:async()=>{quoteCalls++;return{'1':{last_price:100,volume:1000,ohlc:{open:100,high:101,low:99,close:100}}};}});
  const builder=new C.CandleBuilder(scfg,'AAA','NSE_EQ');
  scanner.state.sym.set('AAA',{symbol:'AAA',id,kind:'equity',builder,warm:true,warmError:null,daily:[],done:{},wait:{},lastReadAt:null,lastTryAt:null,retryAt:null});
  scanner.state.warmup.done=true;
  for(const name of ['open','onCross','mark'])scanner.book[name]=()=>{paperCalls++;throw Error('Special session must not invoke paper '+name);};
  clock=at('14:19');await scanner.tick();eq(quoteCalls,0,'scanner makes no current-session quote poll before14:20');
  clock=end+scfg.candles.finalizeLagSec*1000;await scanner.tick();
  ok(quoteCalls>0,'real mount polls on verified Sunday open');ok(historyCalls>0,'real mount reads finalized special-session history');
  eq(scanner.statusView(clock).market.exchangeOpen,true,'real mount reports actual special-session exchange open');
  eq(scanner.statusView(clock).market.collectionOpen,true,'real mount preserves read-only special collection');
  eq(scanner.statusView(clock).market.open,false,'actual exchange open never enables unvalidated strategies');eq(scanner.statusView(clock).market.readOnly,true,'real mount exposes special read-only mode');
  eq(builder.build(3,clock)[0].t,open,'real scanner builder uses special origin');eq(scanner.state.cards.length,0,'read-only special collection does not promote signal cards');eq(paperCalls,0,'real mount performs no paper-book actions');
  clock=at('15:16');await scanner.tick();const cashReads=historyCalls;clock=at('15:39');await scanner.tick();eq(historyCalls,cashReads,'underlying REST reads do not continue past preserved cash cutoff');
  const polls=quoteCalls;clock=at('15:40');await scanner.tick();eq(quoteCalls,polls,'real mount stops quote polling at actual F&O close');
  scanner.stop();
  const crossMount=require(path.join(ROOT,'ema-cross'));
  let registrations=0,crossQuotes=0;
  const cross=crossMount(null,{dir:path.join(__dirname,'unused-cross-store'),cfgFile:path.join(__dirname,'absent-cross.json'),hist:{},noTimer:true,quoteBatch:async()=>{crossQuotes++;return{};},wsBars:{registerOptions:list=>{registrations+=list.length;}}});
  cross.S.day='2026-11-08';cross.S.items.set('AAA|CE|100',{key:'AAA|CE|100',kind:'OPT',segment:'NSE_FNO',securityId:123,sym:'AAA',type:'CE',strike:100,expiry:'2026-11-23'});
  const realNow=Date.now;Date.now=()=>clock;
  try{clock=at('14:05');await cross.tick();eq(registrations,1,'real stock ladder registers options on Sunday preopen');eq(crossQuotes,0,'special ladder does not start legacy quote/evaluation lane');eq(cross.onBoundary(at('14:25')+2000),0,'legacy boundary engine cannot emit Sunday strategy signals');eq(cross.decideFinal('2026-11-08',at('14:25')+2000),0,'direct legacy decision door is read-only on Sunday');eq(cross.S.specialSession.readOnly,true,'legacy ladder state explicitly marks read-only session');}
  finally{Date.now=realNow;}
  console.log(JSON.stringify({status:'PASS',assertions:n,scope:'Special-session REST/WS/quote alignment, router, movement, alerts, unchanged entry cutoffs',orders:0,brokerRequests:0}));
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
