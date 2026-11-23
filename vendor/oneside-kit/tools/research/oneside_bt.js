// usage: node oneside_bt.js <symlist> <out.jsonl>
const K=require('../..');const fs=require('fs');
const BT=(process.env.BT_DIR||'./bt')+'/';const IST=19800*1000;
const dayKey=t=>new Date(t+IST).toISOString().slice(0,10);
function y(file){const r=JSON.parse(fs.readFileSync(file)).chart.result[0];if(!r||!r.timestamp)return[];const q=r.indicators.quote[0];const o=[];
 r.timestamp.forEach((ts,i)=>{const t=ts*1000;const m=K.minuteOfSession(t);if(m<0||m>=375)return;
  const b={t,o:q.open[i],h:q.high[i],l:q.low[i],c:q.close[i],v:(q.volume[i]>0?q.volume[i]:1)};/* Yahoo gap: null or 0 volume -> 1 (Dhan live always has volume) */if([b.o,b.h,b.l,b.c].some(x=>x==null))return;o.push(b)});return o;}
const out=fs.createWriteStream(process.argv[3]);
for(const sym of fs.readFileSync(process.argv[2],'utf8').split('\n').filter(Boolean)){
 const m5=y(BT+'raw/'+sym+'.json');let m1=[];for(let w=0;w<4;w++){const f=BT+'raw1m/'+sym+'_'+w+'.json';if(fs.existsSync(f))m1=m1.concat(y(f));}
 if(m5.length<2000||m1.length<1000)continue;
 const g5={},g1={};for(const b of m5)(g5[dayKey(b.t)]??=[]).push(b);
 const seen=new Set();for(const b of m1.sort((a,b)=>a.t-b.t)){if(seen.has(b.t))continue;seen.add(b.t);(g1[dayKey(b.t)]??=[]).push(b);}
 const days=Object.keys(g5).sort();
 const daily=days.map(d=>{const a=g5[d];return{d,h:Math.max(...a.map(b=>b.h)),l:Math.min(...a.map(b=>b.l)),c:a[a.length-1].c,o:a[0].o}});
 // sessions for ctx: real 1-min if present else pseudo 1-min from 5-min
 const sess=d=>{if(g1[d]&&g1[d].length>=300)return g1[d];const o=[];for(const b of g5[d])for(let k=0;k<5;k++)o.push({t:b.t+k*60000,o:b.c,h:b.c,l:b.c,c:b.c,v:(b.v||0)/5});return o;};
 // 5-min EMA 9/21 continuous over all 5m bars (for crosses)
 const e9=new K.Ema(9),e21=new K.Ema(21);const cross=[];let p9=null,p21=null;
 for(const b of m5){e9.update(b.c);e21.update(b.c);if(p9!==null){const hm=+K.istHHMM(b.t);
   if(hm>=930&&hm<=1445){if(p9<=p21&&e9.value>e21.value)cross.push({t:b.t+300000,dir:1});if(p9>=p21&&e9.value<e21.value)cross.push({t:b.t+300000,dir:-1});}}
  p9=e9.value;p21=e21.value;}
 for(const d of Object.keys(g1).sort()){
  const bars=g1[d];if(bars.length<300)continue;const k=days.indexOf(d);if(k<21)continue;
  const datr=K.atrWilder(daily.slice(Math.max(0,k-30),k));const prior=days.slice(k-20,k).map(sess);
  const ctx={atr:datr,sigma:K.noiseSigma(prior,14),priorSessions:prior,sectorShare:null};
  const sm=new K.ContinuousState(sym);
  for(let i=0;i<bars.length;i++){const f=K.computeFeatures(bars.slice(0,i+1),ctx);if(!f)continue;const r=sm.step(f,+K.istHHMM(f.t));
   if(r.event&&(r.event.state==='STARTING'||r.event.state==='RUNNING'))out.write(JSON.stringify({sym,d,kind:r.event.state,dir:r.event.dir,i,t:f.t,rv:f.relVolume,score:r.event.score})+'\n');}
  for(const c of cross){if(dayKey(c.t)!==d)continue;const i=bars.findIndex(b=>b.t>=c.t);if(i<0)continue;
   out.write(JSON.stringify({sym,d,kind:'EMA',dir:c.dir,i:i-1,t:bars[i].t-60000})+'\n');}
  // random
  for(let n=0;n<3;n++){const i=15+Math.floor(Math.random()*(bars.length-15-45));out.write(JSON.stringify({sym,d,kind:'RAND',dir:Math.random()<.5?1:-1,i,t:bars[i].t})+'\n');}
  // per-day path file needed for exits: write compact bars
  out.write(JSON.stringify({sym,d,kind:'BARS',datr,b:bars.map(b=>[b.t,b.o,b.h,b.l,b.c])})+'\n');
 }
 console.error('done',sym);
}
out.end();
