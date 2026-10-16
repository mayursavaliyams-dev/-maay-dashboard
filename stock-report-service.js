'use strict';
const fs=require('fs'), path=require('path'), crypto=require('crypto');
const sw=require('./safe-write'), {dataDir}=require('./data-paths');
const aiModule=require('./openai-stock-report');
const validId=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{8,100}$/.test(id);
const hash=v=>crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
function evidenceHash(e) {
  function stable(v,key) {
    if(['asOf','generatedAt','retrievedAt','ageMs','localCache'].includes(key)) return undefined;
    if(Array.isArray(v))return v.map(x=>stable(x,''));
    if(v&&typeof v==='object')return Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k],k)]).filter(([,x])=>x!==undefined));
    if(['from','to'].includes(key)&&typeof v==='string')return v.slice(0,10);
    return v;
  }
  return hash(stable(e,''));
}
function create(o={}) {
  const dir=o.dir||dataDir('stock-reports','STOCK_REPORTS_DIR'), clock=o.now||Date.now;
  const data=o.data||require('./stock-report-data').create(o.dataOptions||{}), ai=o.ai||aiModule.create(o.aiOptions||{});
  const indexFile=path.join(dir,'index.json'), file=id=>path.join(dir,id+'.json');
  const index=()=>sw.readJsonSync(indexFile,{fallback:{requests:{},hashes:{},active:null}});
  let current=null, storageError=null;
  function get(id) {if(!validId(id))return null;return sw.readJsonSync(file(id),{fallback:null});}
  function latest(input={}) {
    const symbol=typeof input.symbol==='string'?input.symbol.trim().toUpperCase():'', expiry=input.expiry;
    if(!/^[A-Z0-9&-]{1,30}$/.test(symbol)||!/^\d{4}-\d{2}-\d{2}$/.test(expiry||''))return null;
    const ix=index(), ids=new Set(Object.values(ix.requests||{}).map(x=>x&&x.id).filter(validId));
    if(validId(ix.active?.id))ids.add(ix.active.id);
    let best=null, bestAt=-1;
    for(const id of [...ids].slice(-5000)){
      const r=get(id);if(!r||r.symbol!==symbol||r.expiry!==expiry)continue;
      const at=Date.parse(r.generatedAt||r.asOf||'');
      if(!best||(Number.isFinite(at)?at:0)>=bestAt){best=r;bestAt=Number.isFinite(at)?at:0;}
    }
    return best;
  }
  function persist(r){sw.writeJsonSync(file(r.id),r);return r;}
  const alive=pid=>{try{process.kill(pid,0);return true;}catch(_){return false;}};
  function recover() {
    if(!fs.existsSync(indexFile))return;
    sw.withLock(indexFile,()=>{const ix=index();if(ix.active&&!alive(ix.active.pid)){const r=get(ix.active.id);if(r&&r.status==='GENERATING')persist({...r,status:'PARTIAL',ai:{status:'UNAVAILABLE',model:aiModule.MODEL,reason:'RESTART_INTERRUPTED_NO_AUTOMATIC_RETRY',costUnknown:true}});ix.active=null;sw.writeJsonSync(indexFile,ix);}});
  }
  function status(){return {...ai.status(),generating:current!=null,...(storageError?{reason:storageError}: {})};}
  function submit(input) {
    if(!input||!validId(input.requestId)||typeof input.symbol!=='string'||!/^[A-Z0-9&-]{1,30}$/.test(input.symbol)||!/^\d{4}-\d{2}-\d{2}$/.test(input.expiry||'')||(input.newsDays!=null&&input.newsDays!==7))return {ok:false,code:'INVALID_REPORT_REQUEST',reason:'Valid F&O symbol, expiry and unique requestId required'};
    const args={symbol:input.symbol,expiry:input.expiry,newsDays:7}, signature=hash(args);
    recover();
    let launch=null;
    const result=sw.withLock(indexFile,()=>{
      const ix=index(), prior=ix.requests[input.requestId];
      if(prior){if(prior.signature!==signature)return {ok:false,code:'REQUEST_ID_CONFLICT',reason:'Request ID already used for different input'};const r=get(prior.id);return {ok:true,id:prior.id,status:r?.status||'FAILED',reused:true};}
      if(ix.active||current)return {ok:false,code:'GENERATION_BUSY',reason:'Only one report may generate at a time'};
      const id='spr_'+crypto.randomBytes(16).toString('hex');
      persist({id,...args,status:'GENERATING',generatedAt:new Date(clock()).toISOString(),sources:[],news:[],missing:[],ai:{status:'PENDING',model:aiModule.MODEL}});
      ix.requests[input.requestId]={id,signature};ix.active={id,pid:process.pid};sw.writeJsonSync(indexFile,ix);launch={id,args};
      return {ok:true,id,status:'GENERATING'};
    });
    if(launch){current=launch.id;Promise.resolve().then(()=>run(launch)).catch(()=>{storageError='REPORT_PERSISTENCE_FAILED';current=null;});}
    return result;
  }
  async function run({id,args}) {
    let facts=null;
    try {
      facts=await data.build({...args,now:clock()});const aiState=ai.status();const eh=hash({evidence:evidenceHash(facts),model:aiState.model||aiModule.MODEL,promptVersion:aiState.promptVersion||aiModule.PROMPT_VERSION,available:aiState.available});
      const cachedId=index().hashes[eh], cached=cachedId&&get(cachedId);
      if(cached&&cached.status!=='GENERATING')persist({...cached,id,reusedFrom:cachedId});
      else {
        // Save factual tables before the paid step, so failure never hides them.
        const base={...facts,id,status:'GENERATING',evidenceHash:eh,generatedAt:new Date(clock()).toISOString(),ai:{status:'PENDING',model:aiModule.MODEL}};
        persist(base);
        const generated=await ai.generate(facts,id);
        const missing=[...(facts.missing||[]),...(facts.futures?.missing||[]),...(facts.options?.missing||[]),...(facts.intraday?.missing||[])];
        persist({...base,status:generated.status==='READY'&&!missing.length&&!facts.news?.some(n=>n.partial)?'COMPLETE':'PARTIAL',ai:generated});
      }
      sw.withLock(indexFile,()=>{const ix=index();ix.hashes[eh]=cachedId||id;sw.writeJsonSync(indexFile,ix);});
    }catch(err){persist({...get(id),...(facts||{}),id,status:facts?'PARTIAL':'FAILED',ai:{status:'UNAVAILABLE',model:aiModule.MODEL,reason:'REPORT_DATA_OR_STORAGE_UNAVAILABLE'},missing:[...(facts?.missing||[]),'Report data could not be completed; no automatic paid retry.']});}
    finally {sw.withLock(indexFile,()=>{const ix=index();if(ix.active?.id===id)ix.active=null;sw.writeJsonSync(indexFile,ix);});current=null;}
  }
  return {submit,get,latest,status,recover,dir,markdown:id=>{const r=get(id);return r?markdown(r):null;}};
}
const text=v=>String(v==null?'—':typeof v==='object'?JSON.stringify(v):v).replace(/[\r\n]+/g,' ').replace(/[\\`*_{}\[\]<>|]/g,'\\$&');
const safeUrl=v=>{try{const u=new URL(v);return ['http:','https:'].includes(u.protocol)?u.href.replace(/[()]/g,c=>encodeURIComponent(c)):null;}catch(_){return null;}};
function markdown(r) {
  const lines=[`# ${text(r.symbol)} — સમાચાર અને OI રિપોર્ટ`,'',`સમય: ${text(r.asOf||r.generatedAt)} · Expiry: ${text(r.expiry)} · સ્થિતિ: ${text(r.status)}`,'',`સમાચાર: ${text(r.newsWindow?.from)} થી ${text(r.newsWindow?.to)}`,`પૂર્ણ સત્રો: ${text((r.sessions||[]).join(', '))} · Baseline: ${text(r.baselineDay)}`,''];
  const sources=new Map((r.sources||[]).map(s=>[s.id,s]));
  function citations(ids){return (ids||[]).map(id=>{const s=sources.get(id),url=safeUrl(s?.url);return url?`[${text(s.title||s.source||id)}](${url})`:text(s?.title||id);}).join(' · ');}
  function narratives(title,items){if(!items?.length)return;lines.push(`## ${title}`,'');for(const n of items)lines.push(`${text(n.text)} ${citations(n.sourceIds)}`,'');}
  if(r.ai?.status==='READY'){
    narratives('મુખ્ય સાર',[r.ai.summary]);narratives('સમાચારનું વિશ્લેષણ',r.ai.events);narratives('OIનું અર્થઘટન',r.ai.oiExplanation);narratives('હકારાત્મક મુદ્દા',r.ai.positives);narratives('નકારાત્મક મુદ્દા',r.ai.negatives);narratives('અનિશ્ચિતતા',r.ai.uncertainties);
  }else lines.push(`AI ઉપલબ્ધ નથી: ${text(r.ai?.reason||r.ai?.status)}`,'');
  lines.push('## વિગતવાર સમાચાર','');for(const n of r.news||[])lines.push(`### ${text(n.title)}`,'',`${text(n.kind)} · પ્રકાશિત: ${text(n.publishedAt)} · પ્રથમ નોંધ: ${text(n.firstSeenAt)}`,'',text(n.details?.text||n.details||n.summary),'',`અધૂરી માહિતી: ${text(n.partial)} · સુધારો: ${text(n.correction)}`,citations([n.sourceId]),'');
  function table(title,rows,keys){lines.push(`## ${title}`,'');if(!rows?.length){lines.push('માહિતી ઉપલબ્ધ નથી.','');return;}lines.push('| '+keys.join(' | ')+' |','| '+keys.map(()=>'---').join(' | ')+' |');for(const row of rows)lines.push('| '+keys.map(k=>text(row[k])).join(' | ')+' |');lines.push('');}
  table('Futures — સમાન expiry',r.futures?.rows,['day','expiry','price','priceChangePct','oi','oiChange','oiChangePct','buildUp']);
  table('Futures — તમામ expiryનું કુલ OI',r.futures?.aggregate,['day','oi','scope']);
  table('CE/PE OI અને PCR',r.options?.daily,['day','ceOi','peOi','pcr','coverage']);
  table('Exact option contracts',r.options?.rows,['day','expiry','strike','type','oi','oiChange','oiChangePct','premium','premiumChangePct']);
  table('આજના futures — અલગ સમય',r.intraday?.futures,['symbol','expiry','price','priceAt','oi','oiAt','stale']);
  table('આજના options — અલગ સમય',r.intraday?.options,['expiry','strike','type','price','priceAt','oi','oiAt','stale']);
  table('આગામી ઘટનાઓ',r.upcoming,['date','title','timingVerified','note']);
  lines.push('## Coverage અને ખૂટતી માહિતી','',text(r.coverage),'',text(r.ai?.coverage),'',text({oiUnits:r.options?.oiUnit||r.options?.units||r.options?.unit,futuresUnits:r.futures?.oiUnit||r.futures?.units||r.futures?.unit}), '');
  for(const m of [...(r.missing||[]),...(r.futures?.missing||[]),...(r.options?.missing||[]),...(r.intraday?.missing||[])])lines.push('- '+text(m));
  lines.push('','## સ્ત્રોતો','');for(const s of sources.values())lines.push(`- ${citations([s.id])} · ${text(s.kind)} · ${text(s.publishedAt||s.session||s.day)} `);
  lines.push('','Option OI પરથી buying/writingનો નિશ્ચિત દાવો થઈ શકતો નથી. આ અભ્યાસ રિપોર્ટ છે.','');return lines.join('\n');
}
module.exports={create,evidenceHash,markdown,validId};
