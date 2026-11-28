'use strict';
// Offline fixtures + loopback-only HTTP server. No production writes or broker calls.
const assert = require('assert'), http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
const {spawn} = require('child_process');
const probe = require('../tools/market-session-readonly-probe');
let checks=0;
function equal(a,b) { assert.deepStrictEqual(a,b); checks++; }
function ok(a) { assert(a); checks++; }
const NOW=Date.parse('2026-11-08T09:00:00Z'), ISO=new Date(NOW).toISOString();
const copy=x=>JSON.parse(JSON.stringify(x));
const calendar=()=>({tradingDay:false,session:{at:ISO,calendarKnown:true,timingsKnown:true,segment:'NSE_FNO',open:true,tradingDay:true,
  day:'2026-11-08',phase:'CONTINUOUS',special:true,openAt:'2026-11-08T14:20:00+05:30',closeAt:'2026-11-08T15:40:00+05:30'}});
const readiness=()=>({generatedAt:ISO,privateToken:'DO_NOT_EMIT_FIXTURE_SECRET',market:{open:true,day:'2026-11-08',strategySessionSupported:false},
  coverage:Object.entries({estimate:12,planned:10,subscribed:10,received:10,fresh:10}).map(([key,count])=>({key,count})),
  feed:{live:true,lastMessageAgeSec:0.1,qualityAt:ISO,censusAt:ISO,qualityThresholdMs:5000,
    qualityRows:Object.entries({recentPriceReceipt:10,freshTradePrice:10,freshOiReceipt:8,executableDepth:7,missingExchangeTime:0,staleExchangeTime:0,oldConnection:0}).map(([key,count])=>({key,count})),
    segments:[{segment:'NSE_FNO',wanted:8,subscribed:8,received:8,freshTradePrice:8,freshOiReceipt:8,executableDepth:7}]},
  scanner:{stale:false,candleMaxAgeSec:5,candleLimitSec:90,optionLegs:6,optionWarm:6,wsOptionRoutes:6}});
function deps({cal=calendar,ready=readiness,health=()=>({status:'ok',bootId:123})}={}) {
  const calls=[];
  return {calls,now:()=>NOW,sleep:async()=>{},request:async p=>{
    calls.push(p); if(p===probe.PATHS[0])return cal(); if(p===probe.PATHS[1])return health(); if(p===probe.PATHS[2])return ready(); throw Error('Unexpected path');
  }};
}
async function main() {
  equal(probe.baseUrl(),'http://127.0.0.1:3000');
  for(const value of ['https://127.0.0.1:3000','http://example.com','http://127.0.0.1.evil.test','http://u:p@localhost','http://localhost/api/orders','http://localhost/?a=1','http://localhost/#x']) {
    assert.throws(()=>probe.baseUrl(value),/LOCALHOST_BASE_REQUIRED/);checks++;
  }
  equal(probe.baseUrl('http://[::1]:3000'),'http://[::1]:3000');
  let d=deps({cal:()=>{const c=calendar();c.session.open=false;return c;}});
  let r=await probe.run({},d);
  equal(r.state,'SKIPPED_MARKET_CLOSED'); equal(d.calls,[probe.PATHS[0]]); equal(r.samples,[]);
  d=deps({cal:()=>{const c=calendar();c.session.calendarKnown=false;return c;}});
  equal((await probe.run({},d)).state,'INCONCLUSIVE_CALENDAR'); equal(d.calls.length,1);
  d=deps({cal:()=>{const c=calendar();c.session.at=new Date(NOW-21000).toISOString();return c;}});
  equal((await probe.run({},d)).state,'INCONCLUSIVE_CALENDAR');
  for (const patch of [{phase:'PREOPEN'},{openAt:new Date(NOW+1).toISOString()},{closeAt:ISO},{day:'2026-11-09'},{tradingDay:false}]) {
    d=deps({cal:()=>{const c=calendar();Object.assign(c.session,patch);return c;}});
    equal((await probe.run({},d)).state,'INCONCLUSIVE_CALENDAR');
  }
  d=deps();r=await probe.run({samples:2,intervalMs:1000},d);
  equal(r.state,'OBSERVED_HELD_COUNTS'); equal(r.samples.length,2); equal(r.samples[0].state,'COMPLETE_FRESH_COUNTS');
  equal(r.liveReadiness,'UNPROVEN'); equal(r.contractIdentity,'UNVERIFIED'); equal(r.scaleStagesExecuted,false);
  equal(r.samples[0].strategySessionSupported,false); equal(r.samples[0].quality.freshOiReceipt,8);
  equal(r.samples[0].freshFraction,1); ok(!JSON.stringify(r).includes('DO_NOT_EMIT_FIXTURE_SECRET'));
  ok(d.calls.every(p=>probe.PATHS.includes(p))); equal(d.calls.length,10);
  let q=readiness();q.coverage.find(x=>x.key==='fresh').count=3;q.feed.qualityRows.find(x=>x.key==='freshTradePrice').count=3;
  r=probe.evaluate(q,NOW); equal(r.state,'PARTIAL_FRESH_COUNTS'); equal(r.freshFraction,0.3);
  q=readiness();q.feed.qualityAt=null;r=probe.evaluate(q,NOW);equal(r.coverage.fresh,null);equal(r.quality.freshOiReceipt,null);equal(r.state,'INCONCLUSIVE_DATA');
  q=readiness();q.feed.censusAt=new Date(NOW+1).toISOString();equal(probe.evaluate(q,NOW).coverage.fresh,null);
  q=readiness();q.feed.qualityAt=new Date(NOW-5001).toISOString();equal(probe.evaluate(q,NOW).coverage.fresh,null);
  q=readiness();q.generatedAt=new Date(NOW-10001).toISOString();equal(probe.evaluate(q,NOW).state,'INCONCLUSIVE_DATA');
  q=readiness();q.generatedAt=new Date(NOW-1).toISOString();equal(probe.evaluate(q,NOW).coverage.fresh,null);
  q=readiness();q.feed.live=false;ok(probe.evaluate(q,NOW).issues.includes('FEED_NOT_CONNECTED_OR_UNVERIFIED'));
  q=readiness();q.coverage.find(x=>x.key==='received').count=11;ok(probe.evaluate(q,NOW).issues.includes('COVERAGE_COUNT_INCONSISTENCY'));
  q=readiness();q.feed.qualityRows.find(x=>x.key==='freshTradePrice').count=9;ok(probe.evaluate(q,NOW).issues.includes('FRESH_CENSUS_COUNT_MISMATCH'));
  q=readiness();q.feed.segments[0].freshOiReceipt=9;ok(probe.evaluate(q,NOW).issues.includes('SEGMENT_COUNT_INCONSISTENCY'));
  q=readiness();for(const row of q.coverage)row.count=0;for(const row of q.feed.qualityRows)row.count=0;q.feed.segments=[];
  equal(probe.evaluate(q,NOW).state,'NO_SUBSCRIPTIONS');equal(probe.evaluate(q,NOW).freshFraction,null);equal(probe.evaluate(q,NOW).coverage.fresh,0);
  q=readiness();q.coverage.find(x=>x.key==='subscribed').count='10';equal(probe.evaluate(q,NOW).coverage.subscribed,null);
  let n=0;d=deps({health:()=>({status:'ok',bootId:++n===1?123:456})});r=await probe.run({samples:1},d);
  equal(r.state,'INCONCLUSIVE_PROCESS_RESTART');equal(r.samples.length,0);
  n=0;d=deps({cal:()=>{const c=calendar();c.session.open=++n===1;return c;}});equal((await probe.run({samples:1},d)).state,'INCONCLUSIVE_SESSION_CHANGED');
  d=deps({ready:()=>{const q=readiness();q.market.day='2026-11-09';return q;}});equal((await probe.run({samples:1},d)).state,'INCONCLUSIVE_SESSION_CHANGED');
  d=deps();d.request=async()=>{throw Error('SECRET_PROVIDER_DETAIL');};r=await probe.run({},d);equal(r.state,'INCONCLUSIVE_LOCAL_STATUS');ok(!JSON.stringify(r).includes('SECRET_PROVIDER_DETAIL'));
  for(const options of [{samples:0},{samples:21},{samples:1.1},{intervalMs:0},{intervalMs:60001}]) {await assert.rejects(probe.run(options,deps()),/INVALID_SAMPLE_OPTIONS/);checks++;}
  const seen=[];
  const server=http.createServer((req,res)=>{
    seen.push({method:req.method,path:req.url});
    if(req.url===probe.PATHS[0]){const c=calendar();c.session.at=new Date().toISOString();c.session.open=false;res.setHeader('Content-Type','application/json');res.end(JSON.stringify(c));}
    else {res.writeHead(302,{Location:'http://example.com/never-follow'});res.end();}
  });
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'market-probe-'));
  try {
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const base='http://127.0.0.1:'+server.address().port;
    await assert.rejects(probe.requestJson(base,'/api/orders'),/PATH_NOT_ALLOWED/);checks++;equal(seen.length,0);
    await assert.rejects(probe.requestJson(base,'/healthz'),/LOCAL_STATUS_UNAVAILABLE/);checks++;
    const out=path.join(temp,'report.json');
    async function cliRun(extra=[]) {
      return await new Promise(resolve=>{const child=spawn(process.execPath,[path.join(__dirname,'..','tools','market-session-readonly-probe.js'),'--base',base,'--samples','1','--out',out,...extra]);let stdout='',stderr='';child.stdout.on('data',x=>stdout+=x);child.stderr.on('data',x=>stderr+=x);child.on('close',code=>resolve({code,stdout,stderr}));});
    }
    const first=await cliRun();equal(first.code,0);equal(JSON.parse(first.stdout).state,'SKIPPED_MARKET_CLOSED');ok(fs.existsSync(out));
    const saved=fs.readFileSync(out,'utf8'),second=await cliRun();equal(second.code,2);equal(fs.readFileSync(out,'utf8'),saved);
    ok(seen.every(x=>x.method==='GET'&&probe.PATHS.includes(x.path)));
  } finally { await new Promise(resolve=>server.close(resolve));fs.rmSync(temp,{recursive:true,force:true}); }
  console.log(JSON.stringify({status:'PASS',assertions:checks,scope:'Offline evaluator, calendar boundaries, process restart, localhost GET transport, CLI no-overwrite',orders:0,brokerRequests:0}));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
