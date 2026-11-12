'use strict';
/* @test:unit @test:regression @test:failure @test:boundary @test:integration */
const assert=require('assert'),fs=require('fs'),path=require('path');
const {StockOptionsStore,resolveUniverseSnapshot:R}=require('../stock-options');
const {mount}=require('../all-stock-news.mount');
let checks=0;const ok=(v,m)=>{assert.ok(v,m);checks++;console.log('  PASS '+m);};
const NOW=Date.parse('2026-11-08T10:00:00Z');
const snap=(symbols=['A','B','C'],extra={})=>({day:'2026-11-08',fetchedAt:'2026-11-08T02:56:47.772Z',source:{lots:'https://nsearchives.nseindia.com/content/fo/fo_mktlots.csv'},symbols:Object.fromEntries(symbols.map(s=>[s,{lot:100,lotMonth:'NOV-26'}])),...extra});
const legacy=new Map([['OLD',{s:'OLD',f:1}],['B',{s:'B',f:1}],['SEARCH',{s:'SEARCH',f:0}]]);
const make=(get,extra={})=>new StockOptionsStore({chain:{getFull:async()=>({ok:false,reason:'FIXTURE_NO_CHAIN',rows:[]})},universe:legacy,getUniverseSnapshot:get,now:()=>NOW,...extra});
(async()=>{
  const raw=snap();const before=JSON.stringify(raw);const current=R(raw,NOW);
  ok(current.ok&&current.symbols.join(',')==='A,B,C'&&current.count===3,'current official membership wins, sorted without a hardcoded count');
  ok(current.day===raw.day&&current.fetchedAt===raw.fetchedAt&&current.source===raw.source.lots,'date and provenance remain attached');
  ok(current.tradingPermission===false,'membership never grants trading permission');
  ok(JSON.stringify(raw)===before,'snapshot is not mutated');
  const st=make(()=>raw);
  ok(st.symbols().join(',')==='A,B,C'&&!st.symbols().includes('OLD'),'new names included; retired/static-only names excluded');
  ok(st.status().universe.ok&&st.status().symbols===3&&st.status().perTick===15,'status exposes dated universe; original batch bound retained');
  ok(make().symbols().join(',')==='OLD,B','legacy explicitly supplied constructor unchanged');
  ok(make().status().universe.basis==='LEGACY_SUPPLIED_UNIVERSE','legacy source is honestly distinguished');
  const banned=snap(['A'],{banned:['A'],banDate:'2026-11-06',banDateMatchesDay:false});
  ok(R(banned,NOW).symbols.includes('A'),'ban and stale ban evidence do not remove observational/news membership');
  const indices=snap(['A','NIFTY','BANKNIFTY','FINNIFTY','MIDCPNIFTY','NIFTYNXT50','NIFTYFPI','SENSEX','BANKEX']);
  ok(R(indices,NOW).symbols.join(',')==='A'&&R(indices,NOW).excludedIndices.length===8,'all supported index identities excluded');
  const rolled=snap(['A']);rolled.symbols.A.lotMonth='DEC-26';
  ok(R(rolled,NOW).ok,'official next listed lot month remains valid after expiry; no guessed calendar-month rule');
  for(const [name,input,at] of [
    ['missing',null,NOW],['yesterday',snap(['A'],{day:'2026-11-07'}),NOW],['tomorrow',snap(['A'],{day:'2026-11-09'}),NOW],
    ['missing time',snap(['A'],{fetchedAt:null}),NOW],['bad time',snap(['A'],{fetchedAt:'wrong'}),NOW],
    ['future time',snap(['A'],{fetchedAt:'2026-11-08T10:00:01Z'}),NOW],['time from another day',snap(['A'],{fetchedAt:'2026-11-07T02:00:00Z'}),NOW],
    ['unverified source',snap(['A'],{source:{lots:'https://example.com'}}),NOW],['missing source',snap(['A'],{source:null}),NOW],
    ['array map',snap([],{symbols:[]}),NOW],['null map',snap([],{symbols:null}),NOW],['empty map',snap([]),NOW],
    ['index only',snap(['NIFTY']),NOW],['invalid clock',snap(),NaN],['invalid symbol',snap(['a']),NOW],
    ['invalid row',snap([],{symbols:{A:null}}),NOW],['array row',snap([],{symbols:{A:[]}}),NOW],
    ['zero lot',snap([],{symbols:{A:{lot:0,lotMonth:'NOV-26'}}}),NOW],['string lot',snap([],{symbols:{A:{lot:'100',lotMonth:'NOV-26'}}}),NOW],
    ['fractional lot',snap([],{symbols:{A:{lot:1.5,lotMonth:'NOV-26'}}}),NOW],['missing month',snap([],{symbols:{A:{lot:100}}}),NOW],
    ['bad month',snap([],{symbols:{A:{lot:100,lotMonth:'BAD-26'}}}),NOW]
  ]) { const r=R(input,at);ok(!r.ok&&r.symbols.length===0&&r.reason,'fail closed: '+name); }
  ok(make(()=>{throw Error('fixture');}).universeStatus().reason==='ELIGIBILITY_PROVIDER_FAILED','provider errors are explicit and cannot fall back to legacy');
  let held=snap(),time=NOW,calls=[];
  const changing=make(()=>held,{perTick:1,now:()=>time,chain:{getFull:async s=>{calls.push(s);return {ok:false,reason:'FIXTURE',rows:[]};}}});
  await changing.tick();held=snap(['A','C','D']);await changing.tick();
  ok(calls.join(',')==='A,C','queued removed B cannot be swept');
  await changing.tick();await changing.tick();await changing.tick();
  ok(calls.includes('D')&&!calls.includes('B'),'added D enters next sweep, removed B never reappears');
  ok(changing.status().sweeps===0,'interrupted membership sweep not counted as completed');
  held=snap();time=NOW;calls=[];
  const during=make(()=>held,{perTick:3,chain:{getFull:async s=>{calls.push(s);if(s==='A')held=snap(['A','C']);return {ok:false,reason:'FIXTURE'};}}});
  const d=await during.tick();ok(calls.join(',')==='A,C'&&d.processed===2,'membership rechecked inside the already-spliced async batch');
  held=snap();time=Date.parse('2026-11-08T18:29:59Z');calls=[];
  const midnight=make(()=>held,{perTick:3,now:()=>time,chain:{getFull:async s=>{calls.push(s);time=Date.parse('2026-11-08T18:30:00Z');return {ok:false,reason:'FIXTURE'};}}});
  const crossed=await midnight.tick();
  ok(calls.join(',')==='A'&&crossed.skipped==='universe_unavailable'&&crossed.processed===1,'IST midnight interrupts before the next request');
  ok(midnight.status().queued===0&&midnight.status().sweeps===0,'stale queue cleared without counting success');
  ok((await midnight.tick()).processed===0&&calls.length===1,'stale provider makes zero further chain calls');
  held=snap(['NEW'],{day:'2026-11-09',fetchedAt:'2026-11-08T18:30:00Z'});
  const recovered=await midnight.tick();ok(recovered.processed===1&&calls.at(-1)==='NEW','next-day snapshot recovers without stale queued members');
  const boundedCalls=[];const bounded=make(()=>snap(['A','B','C','D']),{perTick:2,chain:{getFull:async s=>{boundedCalls.push(s);return {ok:false,reason:'FIXTURE'};}}});
  const tick=await bounded.tick();ok(tick.processed===2&&tick.remaining===2&&boundedCalls.length===2,'perTick requests and queue bound unchanged');
  const zero=[];const unavailable=make(()=>null,{chain:{getFull:async s=>zero.push(s)}});
  ok((await unavailable.tick()).skipped==='universe_unavailable'&&zero.length===0,'missing current source cannot sweep cached flags');
  function route(universe,provider=true) {
    let handler,items=0,code=200,body,headers={};
    const deps={now:()=>NOW,getSymbols:()=>['LEGACY'],getItems:()=>{items++;return [];}};
    if(provider)deps.getUniverse=()=>universe;
    mount({get:(p,h)=>handler=h},deps);
    const res={status:n=>{code=n;return res;},json:b=>{body=b;return res;},setHeader:(k,v)=>headers[k]=v};
    handler({query:{symbol:provider?'A':'LEGACY'}},res);return {code,body,items,headers};
  }
  const good=route(R(snap(),NOW));ok(good.code===200&&good.body.symbols.join(',')==='A,B,C','news uses same snapshot, not separate static callback');
  ok(good.body.universe.fetchedAt===raw.fetchedAt&&good.headers['Cache-Control']==='no-store','news exposes dated provenance without caching');
  const bad=route(R(snap(['A'],{day:'2026-11-07'}),NOW));
  ok(bad.code===503&&bad.body.code==='UNIVERSE_UNAVAILABLE'&&bad.items===0,'news missing membership returns 503 before collecting items or rejecting symbol');
  ok(bad.body.universe.day==='2026-11-07','unavailable news keeps evidence date');
  ok(route(null).code===503,'null news universe fails closed');
  ok(route(null,false).code===200,'legacy news injection remains compatible');
  const server=fs.readFileSync(path.join(__dirname,'..','server.js'),'utf8');
  ok(/getUniverseSnapshot: \(\) => _foElig\.snapshot/.test(server),'production sweep wired to existing held eligibility; no fetch in provider');
  ok(/getUniverse: \(\) => _soStore\.universeStatus\(\)/.test(server),'production news wired to same membership evidence');
  const vm=require('vm');
  const tableStart=server.indexOf("app.get('/api/stock-options/table',");
  const tableEnd=server.indexOf('\n});',tableStart)+4;
  const tableSource=server.slice(tableStart,tableEnd);
  let tableHandler,tableCode=200,tableBody;
  vm.runInNewContext(tableSource,{app:{get:(p,h)=>{tableHandler=h;}},_soStore:{universeStatus:()=>R(null,NOW)}});
  const tableRes={status(n){tableCode=n;return this;},json(b){tableBody=b;return this;}};
  tableHandler({query:{}},tableRes);
  ok(tableCode===503&&tableBody.code==='UNIVERSE_UNAVAILABLE','actual table handler refuses misleading empty-success on missing membership');
  ok(crossed.sweepComplete===false&&d.sweepComplete===false,'partial-day and membership-interrupted batches never signal completion');
  let finalTime=Date.parse('2026-11-08T18:29:59Z');
  const last=make(()=>snap(['A']),{perTick:1,now:()=>finalTime,chain:{getFull:async()=>{finalTime=Date.parse('2026-11-08T18:30:00Z');return {ok:false,reason:'FIXTURE'};}}});
  const lastTick=await last.tick();ok(lastTick.skipped==='universe_unavailable'&&lastTick.sweepComplete===false,'midnight during final awaited request cannot count as completion');
  const goodStore=make(()=>snap(['A']),{perTick:1});const goodTick=await goodStore.tick();
  ok(goodTick.sweepComplete===true,'unchanged valid completed sweep explicitly signals completion');
  const tickStart=server.indexOf('async function _soTick() {');
  const tickEnd=server.indexOf('\nlet _foLastFilings',tickStart);
  async function callTick(result) {
    let quotes=0,assess=0;
    const context={getMarketSession:()=>({inMarketHours:true}),_soStore:{tick:async()=>result,symbols:()=>['A'],latest:new Map(),status:()=>({sweeps:0})},
      foStock:{quotes:async()=>{quotes++;return {quotes:new Map(),missing:[]};}},_soQuoteCache:{},_foLastEvents:[],_foLast:null,
      _calendar:{mechanical:()=>({status:'NOT_EX_DATE'})},_sm:{assessAll:()=>{assess++;return [];}},
      _momentsLedger:{record:()=>({written:0,unchanged:0}),stats:{writeErrors:0}},console:{log(){},warn(m){throw Error(m);}}};
    vm.runInNewContext(server.slice(tickStart,tickEnd)+'\nthis.run=_soTick;',context);
    await context.run();return {quotes,assess};
  }
  for(const [name,result] of [['partial midnight',crossed],['final midnight',lastTick],['removed final batch',d]]) {
    const effect=await callTick(result);ok(effect.quotes===0&&effect.assess===0,'actual _soTick skips downstream quotes/assessment: '+name);
  }
  const completeEffect=await callTick(goodTick);ok(completeEffect.quotes===1&&completeEffect.assess===1,'actual _soTick preserves normal completed-sweep downstream work');
  let dayTime=NOW,daySnapshot=snap(),dayCalls=[];
  const overnight=make(()=>daySnapshot,{perTick:1,now:()=>dayTime,chain:{getFull:async s=>{dayCalls.push(s);return {ok:false,reason:'FIXTURE'};}}});
  await overnight.tick();
  dayTime=Date.parse('2026-11-09T10:00:00Z');daySnapshot=snap(['A','B','C'],{day:'2026-11-09',fetchedAt:'2026-11-09T02:00:00Z'});
  const dayTwo=await overnight.tick();
  ok(dayCalls.join(',')==='A,A'&&dayTwo.remaining===2&&!dayTwo.sweepComplete,'fresh next-day same membership reseeds full sweep, not yesterday remainder');
  ok(overnight.status().sweeps===0,'old partial day never counts as completed');
  dayTime=Date.parse('2026-11-08T18:29:59Z');daySnapshot=snap();dayCalls=[];
  const simultaneous=make(()=>daySnapshot,{perTick:3,now:()=>dayTime,chain:{getFull:async s=>{dayCalls.push(s);dayTime=Date.parse('2026-11-08T18:30:01Z');daySnapshot=snap(['A','B','C'],{day:'2026-11-09',fetchedAt:'2026-11-08T18:30:00Z'});return {ok:false,reason:'FIXTURE'};}}});
  const changedDay=await simultaneous.tick();
  ok(dayCalls.join(',')==='A'&&changedDay.reason==='ELIGIBILITY_DAY_CHANGED'&&!changedDay.sweepComplete,'new valid day arriving inside batch also interrupts instead of mixing days');
  console.log(`stock-sweep-universe: ${checks} assertions passed`);
})().catch(e=>{console.error(e);process.exitCode=1;});
