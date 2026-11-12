'use strict';
// @test:unit @test:integration @test:failure — pure report + GET/export and isolated getter failures.
// Fixture-only: no server boot, credentials, network, broker, or runtime writes.
const assert = require('assert');
const R = require('../bot-readiness');
const NOW = Date.parse('2026-11-08T04:00:00Z');
const fixture = () => ({
  market:{day:'2026-11-08',open:false,status:'CLOSED',reason:'outside verified session'},
  feed:{wanted:881,subscribed:881,withData:879,open:true,live:true,lastMsgAgeSec:0.1},
  scanner:{warmup:{warm:223,total:223,failed:[]},optionLegs:{total:455,warm:386},stale:{isStale:true,maxAgeSec:120000,limitSec:90},
    health:{ws:{subscription:{estimate:{count:3966}},routes:{total:678,underlyings:223,options:455,covering:3}}}},
  ami:{enabled:false},claude:{enabled:false,hasApiKey:true,model:'fixture-claude'},openai:{available:true,model:'fixture-openai'},
  news:{items:12,sources:4,lastRefresh:NOW-60000,refreshSec:300},factualReportsAvailable:true,
  backfill:{status:'DOWNLOADING',cursor:1436,total:428370,bars:4807636,failed:0,at:new Date(NOW-6*3600e3).toISOString()}
});
const row = (r,key) => r.coverage.find(x=>x.key===key);
let n=0;
function check(name,fn){fn();n++;console.log('PASS '+name);}
check('received data and config estimate are not reported as fresh subscriptions',()=>{
 const r=R.build(fixture(),NOW);assert.equal(row(r,'estimate').count,3966);assert.equal(row(r,'planned').count,881);assert.equal(row(r,'subscribed').count,881);assert.equal(row(r,'received').count,879);assert.strictEqual(row(r,'fresh').count,null);assert.equal(r.overall,'WAIT_MARKET');
});
check('AI key presence is not authenticated and disabled wins',()=>{
 const r=R.build(fixture(),NOW);assert.equal(r.providers[0].state,'DISABLED');assert.equal(r.providers[1].state,'AUTH_NOT_VERIFIED');
 assert.equal(R.build({openai:{available:false}},NOW).providers[1].state,'NOT_CONFIGURED');
});
check('missing counts remain null while measured zero survives',()=>{
 const r=R.build({feed:{subscribed:0,withData:0,wanted:'0'}},NOW);assert.strictEqual(row(r,'planned').count,null);assert.strictEqual(row(r,'subscribed').count,0);assert.strictEqual(row(r,'received').count,0);assert.equal(r.overall,'WAIT_SESSION');
});
check('fresh exchange-time census requires recency, full denominator and declared basis',()=>{
 const f=fixture();f.market.open=true;f.market.status='OPEN';f.feed.freshness={verified:true,timestampBasis:'EXCHANGE_TRADE_TIME',checkedAt:NOW-1000,maxAgeSec:5,total:881,freshCount:870};
 assert.equal(row(R.build(f,NOW),'fresh').count,870);assert.equal(R.build(f,NOW).overall,'WAIT_DATA');
 f.feed.freshness.timestampBasis='RECEIPT_TIME';assert.strictEqual(row(R.build(f,NOW),'fresh').count,null);
 f.feed.freshness.timestampBasis='EXCHANGE_TRADE_TIME';f.feed.freshness.checkedAt=NOW-6000;assert.strictEqual(row(R.build(f,NOW),'fresh').count,null);
 f.feed.freshness.checkedAt=NOW;f.feed.freshness.total=5000;assert.strictEqual(row(R.build(f,NOW),'fresh').count,null);
});
check('held feed quality keeps price/exchange and OI/depth receipt counts distinct',()=>{
 const f=fixture();f.feed.quality={asOf:NOW-1000,thresholdMs:5000,subscribed:881,recentPriceReceipt:800,freshTradePrice:700,freshOiReceipt:600,executableDepth:500,missingExchangeTime:80,staleExchangeTime:101,oldConnection:2,segments:{NSE_FNO:{wanted:600,subscribed:600,received:590,freshTradePrice:500}}};
 const r=R.build(f,NOW);assert.equal(row(r,'fresh').count,700);assert.equal(r.feed.qualityRows.find(x=>x.key==='freshOiReceipt').count,600);assert.equal(r.feed.segments[0].freshTradePrice,500);
 f.feed.quality.asOf=NOW-6000;assert.strictEqual(row(R.build(f,NOW),'fresh').count,null);
 f.feed.quality.asOf=NOW+100;assert.strictEqual(row(R.build(f,NOW),'fresh').count,null);
 f.feed.quality.asOf=NOW;f.feed.quality.freshTradePrice=900;assert.strictEqual(row(R.build(f,NOW),'fresh').count,null);
});
check('special timing unknown stays WAIT_SESSION even if closed flag exists',()=>{
 const f=fixture();f.market={open:false,status:'SPECIAL_SESSION_TIME_UNKNOWN'};assert.equal(R.build(f,NOW).overall,'WAIT_SESSION');
});
check('open special exchange session never implies validated strategy window',()=>{
 const f=fixture();f.market={open:true,status:'OPEN_SPECIAL',special:true,strategySessionSupported:false,openMin:1080,closeMin:1140,sources:['https://example.test/fno'],cashSession:{open:true,status:'OPEN_SPECIAL',openMin:1085,closeMin:1145,source:'https://example.test/cash'}};
 const r=R.build(f,NOW);assert.equal(r.overall,'WAIT_STRATEGY');assert.equal(r.stages.find(s=>s.id==='scanner').state,'WAIT_STRATEGY');assert.equal(r.market.segments[0].openIST,'18:00');assert.equal(r.market.segments[1].openIST,'18:05');assert.notDeepEqual(r.market.segments[0].sources,r.market.segments[1].sources);assert(R.markdown(r).includes('https://example.test/cash'));
});
check('class-dependent CASH close never appears as one exact close',()=>{
 const f=fixture();f.market.cashSession={inMarketHours:false,status:'MARKET_SESSION_UNKNOWN',closeMin:915,closeTimeExact:false,possibleCloseMins:{CAS:915,NON_CAS:930}};
 const cash=R.build(f,NOW).market.segments[1];assert.strictEqual(cash.closeIST,null);assert.equal(cash.possibleCloseTimes,'CAS 15:15; NON_CAS 15:30');
});
check('stale checkpoint overrides DOWNLOADING and cannot establish a running worker',()=>{
 const r=R.build(fixture(),NOW);assert.equal(r.backfill.status,'STALE_SNAPSHOT');assert.equal(r.backfill.reportedStatus,'DOWNLOADING');assert.equal(r.backfill.stale,true);assert.equal(r.backfill.complete,false);
 const f=fixture();f.backfill.at=NOW+1000;assert.equal(R.build(f,NOW).backfill.status,'UNVERIFIED');
});
check('secret fields and provider errors are never copied into report',()=>{
 const f=fixture();f.claude.apiKey='fake-secret-do-not-copy';f.openai.rawError='fake-secret-do-not-copy';f.news.lastError='fake-secret-do-not-copy';f.scanner.counts={ELIGIBLE:0,private:'fake-secret-do-not-copy'};
 assert(!JSON.stringify(R.build(f,NOW)).includes('fake-secret-do-not-copy'));
});
check('Markdown includes coverage gaps, timestamp, pipeline and exact sources',()=>{
 const md=R.markdown(R.build(fixture(),NOW));assert(md.includes('2026-11-08 09:30:00 IST'));assert(md.includes('ડેટા મળ્યો નથી'));assert(md.includes('STALE_SNAPSHOT'));assert(md.includes('AUTH_NOT_VERIFIED'));assert(md.includes('/api/claude-status'));assert(md.includes('OI/depthના receipt time'));assert(md.includes('આગળનું પગલું'));
});
(async()=>{
 const routes={},calls=[];
 R.mount({get:(p,f)=>routes[p]=f},{now:()=>NOW,factualReportsAvailable:true,getFeed:()=>{calls.push('feed');return fixture().feed;},getClaude:()=>{throw Error('DO_NOT_LEAK');},getMarket:async()=>fixture().market});
 const response=()=>({headers:{},setHeader(k,v){this.headers[k]=v;},status(s){this.statusCode=s;return this;},type(t){this.contentType=t;return this;},json(j){this.body=j;return this;},send(s){this.body=s;return this;}});
 const res=response();await routes['/api/bot-readiness']({},res);
 check('GET isolates a failing status getter and includes exact exported Markdown',()=>{assert.equal(calls.length,1);assert(res.body.ok);assert(res.body.missing.some(x=>x.startsWith('Claude:')));assert(!JSON.stringify(res.body).includes('DO_NOT_LEAK'));assert.equal(res.body.markdown,R.markdown(res.body));assert.equal(res.headers['Cache-Control'],'no-store');});
 const md=response();await routes['/api/bot-readiness/markdown']({},md);
 check('Markdown download is GET only with named attachment',()=>{assert.equal(Object.keys(routes).length,2);assert(md.headers['Content-Disposition'].includes('bot-readiness.md'));assert(md.body.startsWith('# Bot'));});
 console.log(n+' readiness checks passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
