'use strict';
// Independent arithmetic reconstruction from raw files. Does not import audit.js.
const fs=require('fs'),path=require('path'),crypto=require('crypto'),assert=require('assert');
const ROOT=path.resolve(__dirname,'../..'),RUN=path.join(__dirname,process.argv[2]||'run-001');
const J=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const SHA=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
let checks=0;const eq=(x,y,label)=>{assert.deepStrictEqual(x,y,label);checks++;};
function csv(p){const lines=fs.readFileSync(p,'utf8').trimEnd().split('\n');function parse(s){let a=[],v='',q=false;for(let i=0;i<s.length;i++){let c=s[i];if(c==='"'){if(q&&s[i+1]==='"'){v+='"';i++;}else q=!q;}else if(c===','&&!q){a.push(v);v='';}else v+=c;}a.push(v);return a;}const h=parse(lines[0]);return lines.slice(1).map(l=>Object.fromEntries(parse(l).map((v,i)=>[h[i],v])));}
const p=J(path.join(__dirname,'protocol.json')),report=J(path.join(RUN,'report.json')),frozen=J(path.join(ROOT,p.replayPath));
eq(SHA(path.join(ROOT,p.replayPath)),p.expectedReplaySha256,'frozen SHA');
eq(SHA(path.join(__dirname,'protocol.json')),report.protocolSha256,'protocol SHA');eq(SHA(path.join(__dirname,'audit.js')),report.scriptSha256,'script SHA');
for(const m of report.manifest)eq(SHA(path.join(ROOT,m.path)),m.sha256,m.path);
for(const m of J(path.join(RUN,'output-manifest.json')))eq(SHA(path.join(RUN,m.file)),m.sha256,m.file);
const sRows=csv(path.join(RUN,'signals.csv')),hRows=csv(path.join(RUN,'horizons.csv'));
const events=[...frozen.signals,...frozen.oneSideTransitions],raw=new Map(),elig={};
for(const d of p.days){elig[d]=J(path.join(ROOT,`data/fo-eligibility/${d}.json`));for(const line of fs.readFileSync(path.join(ROOT,`data/stock-options/${d}.jsonl`),'utf8').trim().split('\n')){const r=JSON.parse(line);const k=d+'|'+r.symbol;if(!raw.has(k))raw.set(k,[]);raw.get(k).push(r);}}
const byEvent=new Map(events.map(x=>[x.signalId,x])),outcomes=new Map(frozen.outcomes.map(x=>[x.signalId,x]));
eq(sRows.length,events.length);eq(new Set(sRows.map(x=>x.signalId)).size,events.length);eq(hRows.length,2*events.length);
const rawQ=(list,t,expiry,strike,side)=>{
 const matches=list.filter(r=>r.at<=t&&r.ind?.expiry?.v===expiry).sort((a,b)=>b.at-a.at);
 for(const r of matches){const c=r.strikeCols,k=c.indexOf('k');const st=r.strikes.filter(v=>v[k]===strike);if(st.length!==1)continue;const v=st[0],get=n=>v[c.indexOf(side+n)];return {at:r.at,bid:get('Bid'),ask:get('Ask'),bidQty:get('BidQty'),askQty:get('AskQty')};}return null;
};
const valid=q=>q&&typeof q.bid==='number'&&typeof q.ask==='number'&&Number.isFinite(q.bid)&&Number.isFinite(q.ask)&&q.bid>0&&q.ask>=q.bid;
for(const s of sRows){const e=byEvent.get(s.signalId),list=raw.get(e.day+'|'+e.symbol)||[],latest=list.filter(r=>r.at<=e.decisionMs).sort((a,b)=>b.at-a.at)[0];eq(s.netPnl,'');eq(s.netWin,'');eq(s.exactContractCertified,'false');eq(s.quoteAvailabilityCertified,'false');eq(s.entryAt,outcomes.get(e.signalId).entryAt);eq(s.selectionAt,latest?new Date(latest.at).toISOString():'');
 if(s.logicalKey){const expiry=latest.ind.expiry.v,strike=latest.ind.atmStrike.v,side=e.direction==='UP'?'ce':'pe';eq(s.logicalKey,[e.symbol,expiry,strike,side].join('|'));eq(Number(s.lot),elig[e.day].symbols[e.symbol].lot);assert(Date.parse(elig[e.day].fetchedAt)<=e.decisionMs);checks++;const t=Date.parse(s.entryAt),q=rawQ(list,t,expiry,strike,side);eq(s.entryAgeSeconds,q?String((t-q.at)/1000):'');eq(s.entryNominalFresh5s,String(!!(valid(q)&&t-q.at<=5000)));eq(s.entryNominalFresh60s,String(!!(valid(q)&&t-q.at<=60000)));}
 if(s.parentSuppliedRateHurdlePct){const A=Number(s.selectionAsk),B=Number(s.selectionBid),Q=Number(s.lot),X=B+A*Number(s.parentSuppliedRateHurdlePct)/100;const rate={...p.costScenario,...p.costScenario.candidateUpdatedRates};const buy=A*Q,sell=X*Q,ex=(buy+sell)*rate.exchangeRate,sebi=(buy+sell)*rate.sebiRate;const fees=40+sell*rate.sttSellRate+ex+sebi+buy*rate.stampBuyRate+rate.gstRate*(40+ex+sebi);assert(Math.abs((sell-buy)-fees)<1e-7);checks++;}
}
for(const h of hRows){const e=byEvent.get(h.signalId),list=raw.get(e.day+'|'+e.symbol)||[];eq(h.netPnl,'');eq(h.netWin,'');eq(h.certified,'false');if(h.logicalKey){const[s,expiry,k,side]=h.logicalKey.split('|'),strike=Number(k),et=Date.parse(h.entryAt),xt=Date.parse(h.exitTargetAt),a=rawQ(list,et,expiry,strike,side),b=rawQ(list,xt,expiry,strike,side);eq(h.exitAgeSeconds,b?String((xt-b.at)/1000):'');for(const limit of[5000,60000])eq(h[limit===5000?'nominalEndpointPair5s':'nominalEndpointPair60s'],String(!!(valid(a)&&valid(b)&&et-a.at<=limit&&xt-b.at<=limit)));let count=0;for(let t=et;t<=xt;t+=60000){const q=rawQ(list,t,expiry,strike,side);if(valid(q)&&t-q.at<=5000)count++;}eq(Number(h.freshMinuteCheckpoints),count);eq(h.nominalPathComplete5s,String(count===Number(h.requiredMinuteCheckpoints)));}}
for(const h of report.horizonSummary){const a=hRows.filter(x=>x.kind===h.kind&&Number(x.minutes)===h.minutes);eq(h.nominalPairs5s,a.filter(x=>x.nominalEndpointPair5s==='true').length);eq(h.nominalPairs60s,a.filter(x=>x.nominalEndpointPair60s==='true').length);eq(h.nominalCompletePaths5s,a.filter(x=>x.nominalPathComplete5s==='true').length);}
const receipt={status:'PASS',checks,method:'Independent raw archive reconstruction; does not import audit.js; every signal and both horizons checked, cost equation re-solved, input/output/source hashes verified',run:path.basename(RUN)};
fs.writeFileSync(path.join(RUN,'independent-verification.json'),JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(receipt,null,2));
