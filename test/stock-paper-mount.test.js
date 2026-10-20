'use strict';
/** @test:integration @test:security @test:regression */
const assert=require('assert'),express=require('express'),http=require('http');
const {mount}=require('../stock-paper.mount'),{ControlAuth}=require('../control-auth');
let mutations=0,reads=0,movementReads=0;
const contract={symbol:'TEST',securityId:'100',expiry:'2026-10-27',strike:100,type:'CE'};
const market={universe:()=>({ok:true,symbols:['TEST']}),contracts:()=>({ok:true,contracts:[contract]}),watch:()=>{mutations++;return {ok:true};}};
const engine={state:()=>({ok:true,orders:[],positions:[],closed:[]}),inspect:()=>{reads++;return {ok:true,contract,canBuy:false};},createOrder:()=>{mutations++;return {ok:true};},cancel:()=>{mutations++;return {ok:true};},close:()=>{mutations++;return {ok:true};},start:()=>{},stop:()=>{}};
const reports={status:()=>({available:true}),get:id=>id==='report_test'?{id,status:'PARTIAL'}:null,latest:({symbol,expiry})=>symbol==='TEST'&&expiry==='2026-10-27'?{id:'report_test',symbol,expiry,status:'PARTIAL'}:null,markdown:id=>id==='report_test'?'# ગુજરાતી':null,submit:()=>{mutations++;return {ok:true,id:'report_test',status:'GENERATING'};},recover:()=>{}};
const movement={indices:()=>['NIFTY'],read:symbol=>{movementReads++;if(symbol==='THROW')throw new Error('private fixture details');return ['TEST','NIFTY'].includes(symbol)?{ok:true,info:'INFO_ONLY',symbol,tfMin:3,status:'WAIT',direction:null,studySide:'WAIT',reasons:['Candle not final']}:{ok:false,code:'INVALID_SYMBOL'};}};
const auth=new ControlAuth({token:()=> 'fixture-control',audit:false,log:{log:()=>{},warn:()=>{}}});
const app=express();app.use(express.json());assert.throws(()=>mount(app,{}),/control/);assert.throws(()=>mount(app,{control:()=>()=>{}}),/risk/);
let alertStarts=0,alertStops=0;
const mounted=mount(app,{control:action=>auth.gate(action),gate:{},market,engine,reports,movement,start:false,movementAlerts:{status:()=>({ok:true,running:false,rows:[]}),start:()=>{alertStarts++;},stop:()=>{alertStops++;}}});
const server=app.listen(0,'127.0.0.1');
function call(route,method='GET',token=null){return new Promise((resolve,reject)=>{const r=http.request({host:'127.0.0.1',port:server.address().port,path:'/api/stock-paper'+route,method,headers:{'content-type':'application/json',...(token?{'x-control-token':token}:{})}},res=>{let body='';res.on('data',b=>body+=b);res.on('end',()=>resolve({status:res.statusCode,body,headers:res.headers}));});r.on('error',reject);r.end(method==='POST'?'{}':undefined);});}
(async()=>{
  await new Promise(r=>server.listening?r():server.once('listening',r));
  for(const route of ['/watch','/orders','/orders/x/cancel','/positions/x/close','/reports']){assert.equal((await call(route,'POST')).status,401);assert.equal(mutations,0);}
  for(const route of ['/universe','/contracts?symbol=TEST','/state','/quote?symbol=TEST&expiry=2026-10-27&strike=100&type=CE&securityId=100','/reports/report_test','/reports/report_test/markdown'])assert.equal((await call(route)).status,200);
  assert.equal(JSON.parse((await call('/reports/latest?symbol=TEST&expiry=2026-10-27')).body).report.id,'report_test');assert.equal(JSON.parse((await call('/reports/latest?symbol=OTHER&expiry=2026-10-27')).body).report,null);assert.equal(mutations,0,'latest report GET is read-only');
  assert.equal(mutations,0,'GET never mutates');assert.equal(reads,1);assert.equal((await call('/quote?symbol=TEST&strike=99&type=CE&securityId=100')).status,400);assert.equal((await call('/reports/missing')).status,404);
  const move=await call('/movement?symbol=TEST');assert.equal(move.status,200);assert.equal(move.headers['cache-control'],'no-store');assert.equal(JSON.parse(move.body).info,'INFO_ONLY');assert.equal(JSON.parse(move.body).direction,null);assert.equal(movementReads,1);assert.equal(mutations,0,'movement GET cannot submit an order or report');
  const indices=await call('/movement/universe');assert.equal(indices.status,200);assert.equal(indices.headers['cache-control'],'no-store');assert.deepEqual(JSON.parse(indices.body),{ok:true,indices:['NIFTY']});
  const alerts=await call('/movement/alerts');assert.equal(alerts.status,200);assert.equal(alerts.headers['cache-control'],'no-store');assert.deepEqual(JSON.parse(alerts.body).rows,[]);assert.equal(alertStarts,0);assert.equal(mutations,0,'alert GET cannot scan or send');
  mounted.stop();assert.equal(alertStops,1,'mount shuts down alert worker');
  assert.deepEqual(JSON.parse((await call('/universe')).body).symbols,['TEST'],'index observation never broadens stock order universe');
  assert.equal((await call('/movement?symbol=NIFTY')).status,200);assert.equal((await call('/movement?symbol=BANKEX')).status,400);assert.equal((await call('/movement')).status,400);assert.equal((await call('/movement?symbol=TEST','POST','fixture-control')).status,404);assert.equal((await call('/movement/universe','POST','fixture-control')).status,404);assert.equal(mutations,0);
  const failedMovement=await call('/movement?symbol=THROW');assert.equal(failedMovement.status,500);assert.equal(JSON.parse(failedMovement.body).code,'STOCK_PAPER_UNAVAILABLE');assert(!failedMovement.body.includes('private fixture'));assert.equal(mutations,0);
  assert.equal((await call('/reports','POST','fixture-control')).status,200);assert.equal(mutations,1);assert.equal((await call('/orders','POST','fixture-control')).status,200);assert.equal(mutations,2);
  const md=await call('/reports/report_test/markdown');assert(md.headers['content-type'].includes('text/markdown'));assert(md.headers['content-disposition'].includes('attachment'));
  console.log('stock-paper-mount: authorization, read-only, exact contract, export PASS');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>server.close());
