// Timing check: node tools/bench.js 1   (one stock)   |   node tools/bench.js 218   (all stocks)
// Synthetic data; measures compute only (not network). Target: perClosedBarMs <= 1000 for 218.
const K=require('..'),F=require('../test/fixtures');
const {performance}=require('perf_hooks');
const N_STOCKS=+process.argv[2]||1, STRIKES=14, BARS=361; // bar at 15:15
const prior=F.priorDays(20);
const optPrior=[F.makeSession('2026-10-30','chop',{seed:3}).map(b=>({...b,oi:10000}))];
// build universe
const uni=[];
for(let s=0;s<N_STOCKS;s++){
  const bars=F.makeSession('2026-11-02',s%3?'chop':'trendUp',{seed:s+1}).slice(0,BARS);
  const opts=[];for(let k=0;k<STRIKES;k++)opts.push(F.makeSession('2026-11-02','chop',{seed:1000+s*20+k,open:20}).slice(0,BARS).map(b=>({...b,oi:10000})));
  uni.push({bars,opts});
}
// pre-market (once per day)
let t0=performance.now();
const ctxs=uni.map(()=>({atr:K.atrWilder(F.dailyFromSessions(prior)),sigma:K.noiseSigma(prior,14),priorSessions:prior}));
const pre=performance.now()-t0;
// one closed bar for whole universe: features + state + 14 options + verifier
const sms=uni.map((_,i)=>new K.ContinuousState('S'+i));
t0=performance.now();
let verified=0;
for(let i=0;i<uni.length;i++){
  const u=uni[i];
  const f=K.computeFeatures(u.bars,ctxs[i]);
  sms[i].step(f,K.istHHMM(f.t));
  for(const ob of u.opts){ K.multipleFromLow(ob); K.optionsConfirm(ob,optPrior); }
  const o=u.bars[0].o,c=u.bars.at(-1).c, now=u.bars.at(-1).t+60000;
  const v=K.verifier.verifyRow({asOf:now-1000,pctChange:(c/o-1)*100},{bars:u.bars,now,atrDaily:ctxs[i].atr});
  if(v.verified)verified++;
}
const perBar=performance.now()-t0;
console.log(JSON.stringify({stocks:N_STOCKS,contracts:N_STOCKS*STRIKES,preMarketMs:+pre.toFixed(1),perClosedBarMs:+perBar.toFixed(1),verified}));
