#!/usr/bin/env node
/* DEEP-RESEARCH: N F&O stocks — OI/CE-PE change, last-6mo results moves,
   news mentions, if-this-then flow. Read-only: local data + files only.
   Usage: node tools/dr-10-stock-report.js <input-list.json> [outSuffix]
   input-list.json: { list: [ {s,m,r,a,x} or "SYMBOL" ] }
*/
const fs=require('fs'),path=require('path');
const ROOT='C:/Users/Admin/Downloads/Expiry-Friday-5x';
const OI_DIR=path.join(ROOT,'data/ema-scanner/iv-history/');
const NEWS_DIR=path.join(ROOT,'data/news/');
const EVENTS_DB=path.join(ROOT,'data/events/events.db');
const RESULTS_FILE=path.join(ROOT,'bt-data/results-move-history.json');

const INPUT_FILE=process.argv[2]||path.join(ROOT,'data/dr-top10-batch2.json');
const OUT_SUFFIX=process.argv[3]||'-b2';
const input=JSON.parse(fs.readFileSync(INPUT_FILE,'utf8'));
const TARGET_STOCKS=input.list.map(e=>typeof e==='string'?e:e.s);
console.log('== DEEP-RESEARCH: '+TARGET_STOCKS.length+' F&O stocks ==');

// latest OI file
const oiFiles=fs.readdirSync(OI_DIR).filter(f=>f.startsWith('oi-')&&f.endsWith('.jsonl')).sort();
const oiLatest=oiFiles[oiFiles.length-1];
console.log('OI file:',oiLatest);

function extractOIChanges(fname,symbol){
  const data=fs.readFileSync(path.join(OI_DIR,fname),'utf8');
  let ce=[],pe=[];
  for(const l of data.split('\n')){
    if(!l)continue;
    let j;try{j=JSON.parse(l)}catch(e){continue}
    if(j.k===symbol+'|CE')ce.push(j);
    else if(j.k===symbol+'|PE')pe.push(j);
  }
  ce.sort((a,b)=>a.t-b.t);pe.sort((a,b)=>a.t-b.t);
  const c0=ce[0]?ce[0].oi:0,c1=ce.length?ce[ce.length-1].oi:0;
  const p0=pe[0]?pe[0].oi:0,p1=pe.length?pe[pe.length-1].oi:0;
  return {symbol,fname,
    ce:{f:c0,l:c1,chg:c1-c0,pct:c0?Math.round((c1-c0)/c0*100):null},
    pe:{f:p0,l:p1,chg:p1-p0,pct:p0?Math.round((p1-p0)/p0*100):null},
    ceN:ce.length,peN:pe.length};
}

function getResultsMove(symbol){
  const r=JSON.parse(fs.readFileSync(RESULTS_FILE,'utf8'));
  const evts=r.events.filter(e=>e.s===symbol&&e.r>='2026-05-01');
  evts.sort((a,b)=>Math.abs(b.x)-Math.abs(a.x));
  return {symbol,eventCount:evts.length,topMoves:evts.slice(0,2),
    bestX:evts.length?Math.max(...evts.map(e=>Math.abs(e.x))):0};
}

function getLastNews(symbol){
  if(!fs.existsSync(NEWS_DIR))return {available:false,count:0,hits:[]};
  const fns=fs.readdirSync(NEWS_DIR).filter(f=>f.startsWith('news-')&&f.endsWith('.jsonl')).sort();
  const use=fns.slice(-5);
  const hits=[];
  for(const f of use){
    let data;try{data=fs.readFileSync(path.join(NEWS_DIR,f),'utf8')}catch(e){continue}
    for(const l of data.split('\n')){
      if(!l)continue;
      let j;try{j=JSON.parse(l)}catch(e){continue}
      const txt=String(j.text||j.headline||j.title||'').toLowerCase();
      if(txt.includes(symbol.toLowerCase()))hits.push({f,ts:j.ts||j.date||'',text:(j.text||j.headline||j.title||'').slice(0,150),src:j.source||''});
    }
  }
  return {available:hits.length>0,count:hits.length,hits:hits.slice(0,4),daysUsed:use.length};
}

const reports=[];
for(const sym of TARGET_STOCKS){
  let oi;
  try{oi=extractOIChanges(oiLatest,sym);}
  catch(e){oi={symbol:sym,fname:oiLatest,ce:{pct:null},pe:{pct:null},missing:true};}
  const rm=getResultsMove(sym);
  const nw=getLastNews(sym);
  const ceUp=(oi.ce.pct||0)>=5, peDown=(oi.pe.pct||0)<=-5;
  const peUp=(oi.pe.pct||0)>=5, ceDown=(oi.ce.pct||0)<=-5;
  let side='WAIT';
  if(ceUp&&peDown)side='CALL';
  else if(peUp&&ceDown)side='PUT';
  let score=1+Math.min(5,Math.abs(oi.ce.pct||0)/15+Math.abs(oi.pe.pct||0)/15)
    +Math.min(2,rm.bestX/3)+(nw.available?1:0);
  score=Math.round(Math.min(10,score));
  reports.push({oi,results:rm,news:nw,side,score});
  console.log('  '+sym+': CE='+(oi.ce.pct==null?'?':oi.ce.pct)+'% ('+(oi.ce.chg/1e6).toFixed(2)+'M) PE='+(oi.pe.pct==null?'?':oi.pe.pct)+'% ('+(oi.pe.chg/1e6).toFixed(2)+'M) bestX='+rm.bestX.toFixed(1)+' news='+nw.count+' -> '+side+' score='+score);
}

const flowText=reports.map(r=>{
  const sym=r.oi.symbol;
  const bestMove=r.results.topMoves[0];
  const invalidation=r.side==='CALL'?'PE OI up >10% or stock closes below 200-day EMA':
                    r.side==='PUT'?'CE OI up >10% or stock closes above 200-day EMA':
                    'stock closes inside ATM ±2% without a clear catalyst';
  const triggerTxt='CE OI up >'+Math.max(5,Math.round((r.oi.ce.pct||0)*0.5))+'% & PE OI down >'+Math.max(3,Math.round(Math.abs(r.oi.pe.pct||0)*0.5))+'%';
  return '\n### '+sym+' ('+r.side+', score '+r.score+'/10)\n'
    +(r.oi.missing?'OI: ડેટા મળ્યો નથી (symbol not in '+r.oi.fname+')\n':'')
    +'If '+triggerTxt+'\n'
    +'  AND stock closes above 200-day EMA (bullish) or below (bearish)\n'
    +'  THEN enter '+r.side+' at open next session, target +8%, stop -4%\n'
    +'Invalidation: '+invalidation+'\n'
    +'No-chase: if today move >4%, do NOT enter, wait next session\n'
    +(bestMove?('Past results evidence: '+r.results.eventCount+' events since 2026-05, best '+bestMove.s+' ('+bestMove.m+'->'+bestMove.r+', |r|='+bestMove.a+'%, x='+bestMove.x+')\n'):'')
    +('News last 5d: '+(r.news.available?r.news.count+' items':'none'))
    +(r.news.hits&&r.news.hits.length?('\nSample: '+r.news.hits.map(h=>h.f+': '+h.text).join(' | ')):'');
}).join('\n\n');

const out=path.join(ROOT,'data/dr-full-report'+OUT_SUFFIX+'.txt');
fs.writeFileSync(out,
  'DEEP-RESEARCH '+TARGET_STOCKS.length+'-Stock Report\n'
  +new Date().toISOString()+'\nOI source: '+oiLatest+'\n\n'
  +TARGET_STOCKS.join(', ')+'\n\n'+flowText+'\n');
fs.writeFileSync(path.join(ROOT,'data/dr-oi-snapshot'+OUT_SUFFIX+'.json'),
  JSON.stringify({file:oiLatest,symbols:reports.map(r=>({symbol:r.oi.symbol,ceP:r.oi.ce.pct,peP:r.oi.pe.pct,ceF:r.oi.ce.f,ceL:r.oi.ce.l,peF:r.oi.pe.f,peL:r.oi.pe.l}))},null,2));
console.log('\nSaved '+out+' and data/dr-oi-snapshot'+OUT_SUFFIX+'.json');
