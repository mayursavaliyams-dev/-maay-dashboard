'use strict';
/** @test:unit @test:regression @test:failure — pure synthetic subscription
 * plans; no live feed, broker API, logging, timers or production configuration. */
const assert=require('assert');const {SubscriptionManager}=require('../subscription-manager');
let n=0;const check=(yes,label)=>{assert.ok(yes,label);n++;};
const T=Date.parse('2026-10-15T10:00:00+05:30');
const cfg={enabled:true,dryRun:true,killSwitch:false,indices:[],stockStrikesEachSide:3,indexStrikesEachSide:10,nextExpiryIfDaysLeftLe:2,dropBeyondStrikes:3,dropAfterMin:15,batchSize:100,maxMsgPerSec:1,perConnection:10,budgetPct:90,allowExtraConnections:false,maxConnections:1};
const feed={last:new Map(),wanted:new Map(),sent:new Set()};let sends=0;
const W={opts:new Map(),registerOptions(rows){sends++;for(const r of rows)feed.wanted.set(`${r.seg}:${r.id}`,r);return rows.length;}};
const cn={foStocks:()=>[],expiriesOf:()=>[],contractsOf:()=>[]};
const M=new SubscriptionManager({now:()=>T,cfgFn:()=>cfg,feedFn:()=>feed,wsBarsFn:()=>W,cn,indexMeta:{},a8Fn:()=>new Set(),resultsFn:()=>new Set(),positionsFn:()=>new Set(),alertsFn:()=>new Set(),runningFn:()=>new Set(),log:{warn(){}}});
const row=(id)=>({seg:'NSE_FNO',id,sym:'AAA',type:'CE',strike:100,expiry:'2026-10-27',kind:'STOCK'});
check(M.setInterests('stock-paper',[row(1)]).code==='SUBSCRIPTIONS_DRY_RUN','dry-run is visible as WAIT');
const p=M.plan(T,{preview:true});M.apply(p,T);check(M.flush()===0&&sends===0,'queued interest cannot bypass dry-run through flush');
cfg.dryRun=false;check(M.flush()===1&&sends===1,'live manager sends existing queued interest through paced flush');
feed.sent.add('NSE_FNO:1');check(M.setInterests('stock-paper',[row(1)]).ok,'already streamed book reused');
cfg.dryRun=true;check(M.setInterests('stock-paper',[row(1)]).ok,'existing streamed book usable while manager dry-run');
cfg.dryRun=false;for(let id=2;id<=9;id++)feed.wanted.set(`NSE_FNO:${id}`,row(id));
M.setInterests('stock-paper',[row(10)]);const full=M.plan(T,{preview:true});check(full.summary.manualInterestDenied.includes('NSE_FNO:10')&&!full.adds.some((r)=>r.id===10),'manual interest cannot exceed 90% budget');
M.queue=[[{...row(10),key:'NSE_FNO:10'}]];check(M.flush()===0&&!feed.wanted.has('NSE_FNO:10'),'send-time budget check handles queue race');
cfg.killSwitch=true;M.queue=[[{...row(10),key:'NSE_FNO:10'}]];check(M.flush()===0&&M.setInterests('stock-paper',[row(10)]).code==='SUBSCRIPTIONS_KILLED','kill switch blocks new interests and queued flush');
cfg.killSwitch=false;cfg.enabled=false;check(M.flush()===0&&M.setInterests('stock-paper',[row(10)]).code==='SUBSCRIPTIONS_OFF','disabled manager does not send');
check(!M.setInterests('stock-paper',[{...row(1),seg:'IDX_I'}]).ok,'hook refuses non-stock identity');
check(cfg.dryRun===false&&cfg.budgetPct===90&&cfg.allowExtraConnections===false,'hook never changes configuration');
console.log(`stock-paper-subscriptions: ${n} assertions passed`);
