'use strict';
// Offline report writer. Only network access is fixed localhost GET health.
const fs = require('fs'), path = require('path'), crypto = require('crypto'), http = require('http');
const { replay } = require('./stock-weekly-replay');
const { loadInputs } = require('./stock-weekly-inputs');
const VERSION = 'stock-weekly-report-v1', DAY = 86400000, IST = 19800000;
const hash = b => crypto.createHash('sha256').update(b).digest('hex');
const dayOf = t => new Date(t + IST).toISOString().slice(0, 10);
const validDay = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d + 'T00:00:00Z')) && new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) === d;
const addDay = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pct = x => typeof x === 'number' && Number.isFinite(x) ? `${x >= 0 ? '+' : ''}${x.toFixed(3)}%` : 'ડેટા મળ્યો નથી';
const when = s => s ? new Date(s).toLocaleString('en-GB', {timeZone:'Asia/Kolkata',hour12:false}) + ' IST' : '—';
function parseArgs(args) {
  const o = {}; const keys = {'--project-root':'projectRoot','--latest':'latest','--from':'from','--to':'to','--out':'out'};
  for(let i=0;i<args.length;i++) {
    const k=keys[args[i]];
    if(!k || o[k] !== undefined || !args[i+1] || args[i+1].startsWith('--')) throw new Error('Invalid, duplicate or missing argument');
    o[k]=args[++i];
  }
  if(o.latest !== undefined && (!/^[1-5]$/.test(o.latest) || o.from || o.to)) throw new Error('--latest must be1..5 and exclusive with --from/--to');
  if((o.from || o.to) && (!validDay(o.from) || !validDay(o.to) || o.from>o.to || Date.parse(o.to)-Date.parse(o.from)>31*DAY)) throw new Error('Valid ordered --from and --to within31days required');
  o.latest=o.latest ? Number(o.latest) : o.from ? undefined : 5;
  o.projectRoot=path.resolve(o.projectRoot || path.join(__dirname,'..'));
  o.out=path.resolve(o.out || path.join(o.projectRoot,'outputs','stock-weekly-reports'));
  // Output stays in the dedicated report tree, never raw data/census/source.
  const allowed=path.join(o.projectRoot,'outputs','stock-weekly-reports');
  if(o.out!==allowed && !o.out.startsWith(allowed+path.sep)) throw new Error('Output must be inside outputs/stock-weekly-reports');
  return o;
}
function selectDays(o, calendar, now=Date.now()) {
  const days=[], excluded=[]; const today=dayOf(now);
  const candidates=o.from ? Array.from({length:Math.round((Date.parse(o.to)-Date.parse(o.from))/DAY)+1},(_,i)=>addDay(o.from,i)).reverse() : Array.from({length:60},(_,i)=>addDay(today,-i));
  for(const d of candidates) {
    const s=calendar.sessionAt(Date.parse(d+'T00:00:00+05:30'),{segment:'NSE_CASH',cashClass:'UNKNOWN'});
    let reason=null;
    if(d>today) reason='FUTURE_SESSION';
    else if(s.calendarKnown!==true || s.yearCovered!==true) throw new Error('CALENDAR_UNVERIFIED:'+d);
    else if(s.special) reason='SPECIAL_SESSION_EXCLUDED';
    else if(s.tradingDay!==true) reason='NON_TRADING_DAY';
    else if(s.timingsKnown!==true || !s.source || !Number.isFinite(s.closeMin)) throw new Error('SESSION_TIMINGS_UNVERIFIED:'+d);
    // Conservative wait until15:30 even when held stock candles stop15:15.
    else if(now<Date.parse(d+'T00:00:00+05:30')+Math.max(930,s.closeMin)*60000+5000) reason='SESSION_NOT_COMPLETED';
    if(reason) excluded.push({day:d,reason}); else days.push(d);
    if(o.latest && days.length===o.latest) break;
  }
  if(!days.length || (o.latest && days.length!==o.latest)) throw new Error('COMPLETED_REGULAR_SESSIONS_UNAVAILABLE');
  return {days:days.sort(),excluded};
}
function readManifest(root, relative) {
  const f=path.join(root,relative);
  try { const b=fs.readFileSync(f); return {path:relative,sha256:hash(b),bytes:b.length}; }
  catch(e) { if(e.code==='ENOENT') return {path:relative,sha256:null,bytes:null}; throw e; }
}
function checkManifest(root, manifest) {
  return manifest.filter(m=>readManifest(root,m.path).sha256!==m.sha256).map(m=>m.path);
}
function atomic(file, value) {
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const temp=file+'.tmp-'+process.pid+'-'+crypto.randomBytes(4).toString('hex');
  fs.writeFileSync(temp,value,{flag:'wx'}); fs.renameSync(temp,file);
}
function json(file,value) { atomic(file,JSON.stringify(value,null,2)+'\n'); }
function writeStatus(o,audit) {
  json(path.join(o.out,'status.json'),audit);
  json(path.join(o.projectRoot,'public','stock-weekly-report-status.json'),audit);
}
function health() {
  return new Promise(resolve=>{
    let done=false; const finish=value=>{if(!done){done=true;resolve({checkedAt:new Date().toISOString(),...value});}};
    const req=http.get('http://127.0.0.1:3000/healthz',{timeout:2500},res=>{
      let body='';res.setEncoding('utf8'); res.on('data',chunk=>{body+=chunk;if(body.length>262144){req.destroy();finish({ok:false,reason:'HEALTH_RESPONSE_TOO_LARGE'});}});
      res.on('end',()=>{try {const d=JSON.parse(body); finish({ok:res.statusCode===200&&d.status==='ok'&&Number.isFinite(d.bootId)&&Number.isFinite(d.uptimeSec),httpStatus:res.statusCode,bootId:d.bootId??null,bootTime:Number.isFinite(d.bootId)?new Date(d.bootId).toISOString():null,uptimeSec:d.uptimeSec??null});}catch(_){finish({ok:false,reason:'HEALTH_INVALID_RESPONSE'});}});
    });
    req.on('timeout',()=>{req.destroy();finish({ok:false,reason:'HEALTH_TIMEOUT'});});req.on('error',()=>finish({ok:false,reason:'HEALTH_UNAVAILABLE'}));
  });
}
function acquire(out) {
  fs.mkdirSync(out,{recursive:true});const file=path.join(out,'worker.lock');
  // Serialize ALL acquisitions/reclamation. An abandoned gate fails closed and
  // needs inspection, rather than racing to archive somebody else's live lock.
  const gate=path.join(out,'worker-acquire.lock');let gateFd;
  try {gateFd=fs.openSync(gate,'wx');}catch(e){if(e.code==='EEXIST')throw new Error('LOCK_CHECK_IN_PROGRESS_OR_ABANDONED');throw e;}
  try {
    fs.writeFileSync(gateFd,JSON.stringify({pid:process.pid,at:new Date().toISOString()}));fs.closeSync(gateFd);gateFd=null;
    if(fs.existsSync(file)){
      let old;try{old=JSON.parse(fs.readFileSync(file,'utf8'));}catch(_){throw new Error('UNKNOWN_WORKER_LOCK');}
      if(!Number.isInteger(old.pid)||old.pid<=0)throw new Error('UNKNOWN_WORKER_LOCK');
      try{process.kill(old.pid,0);throw new Error('REPORT_ALREADY_RUNNING');}catch(err){if(err.code!=='ESRCH')throw err;}
      fs.renameSync(file,file+'.stale-'+Date.now()+'-'+process.pid);
    }
    const fd=fs.openSync(file,'wx');fs.writeFileSync(fd,JSON.stringify({pid:process.pid,at:new Date().toISOString()}));fs.closeSync(fd);return file;
  } finally {
    if(gateFd!==null&&gateFd!==undefined)fs.closeSync(gateFd);
    fs.renameSync(gate,gate+'.released-'+Date.now()+'-'+crypto.randomBytes(4).toString('hex'));
  }
}
function summarize(result) {
  const coverage=result.days.map(day=>{
    const rows=result.symbolDays.filter(r=>r.day===day);
    const counts=k=>rows.reduce((s,r)=>s+(r[k]||0),0);
    return {day,symbols:rows.length,expectedMinutes:counts('expectedMinutes'),presentMinutes:counts('presentMinutes'),missingMinutes:counts('missingMinutes'),completeSymbols:rows.filter(r=>r.sourceVerified&&r.expectedMinutes>0&&r.missingMinutes===0&&r.knownVolumeMinutes===r.expectedMinutes).length,decisions:counts('decisions'),indicatorDecisions:counts('indicatorDecisions'),signals:counts('stSignals'),oneSideTransitions:counts('oneSideTransitions')};
  });
  const measurements=[];
  for(const kind of ['SUPERTREND_EMA','ONE_SIDE_TRANSITION'])for(const minutes of [9,18]){
    const all=result.outcomes.filter(o=>o.kind===kind), measured=all.map(o=>o.horizons[minutes]).filter(h=>h.status==='MEASURED');
    if(measured.some(h=>typeof h.directionalPct!=='number'||!Number.isFinite(h.directionalPct)))throw new Error('INVALID_MEASURED_RETURN');
    measurements.push({kind,minutes,observations:all.length,measured:measured.length,missing:all.length-measured.length,averageDirectionalPct:measured.length?measured.reduce((s,h)=>s+h.directionalPct,0)/measured.length:null});
  }
  const waits={};for(const d of result.symbolDays)for(const [k,v] of Object.entries(d.waitReasons))waits[k]=(waits[k]||0)+v;
  return {coverage,measurements,waitReasons:waits,signals:result.signals.length,oneSideTransitions:result.oneSideTransitions.length,optionPnl:null,optionStatus:'EXACT_CONTRACT_EXECUTION_UNVERIFIED'};
}
function render(report) {
  const s=report.summary;
  const lines=['# રોજનો Stock Backtest Report','',`સમય: ${when(report.finishedAt)} | સમયગાળો: ${report.days[0]} થી ${report.days.at(-1)}`,'',`સ્થિતિ: **${report.status}** · હાલના નિયમોથી જૂના dataનો અભ્યાસ · કોઈ trade નથી.`,'',
    '| દિવસ | Stocks | મળેલા 1m candles | અધૂરા minutes | EMA + ST matches | One-side ફેરફાર |','|---|---:|---:|---:|---:|---:|',
    ...s.coverage.map(c=>`| ${c.day} | ${c.completeSymbols}/${c.symbols} | ${c.presentMinutes} | ${c.missingMinutes} | ${c.signals} | ${c.oneSideTransitions} |`),'',
    'માપેલો સમય: 09:15–15:15 IST (1m candles 09:15–15:14). 15:15 પછીનો sampled tail વાપર્યો નથી; આખા 15:30 સુધીના sessionનો દાવો નથી.',
    'Stocks = આ અભ્યાસના સમયગાળામાં સંપૂર્ણ ભાવ/volume coverageવાળા / અભ્યાસના સભ્યો. Membership અથવા warm-upની ખામી diagnosticsમાં અલગ છે.','',
    '| અભ્યાસ | પછીનો સમય | માપેલા / કુલ | દિશા પ્રમાણે સરેરાશ stock ફેરફાર |','|---|---:|---:|---:|',
    ...s.measurements.map(m=>`| ${m.kind==='SUPERTREND_EMA'?'EMA9/21 + ST10/2':'One-side ફેરફાર'} | ${m.minutes} મિનિટ | ${m.measured}/${m.observations} | ${pct(m.averageDirectionalPct)} |`),'',
    '**આ stock ભાવનો ફેરફાર છે. CALL/PUTનો નફો, ખર્ચ બાદનું પરિણામ કે win rate નથી.** એકબીજા સાથે overlap થતાં observations સ્વતંત્ર trades નથી.','',
    '```text','જૂના 1m candles → બંધ થયેલા 3m candles → EMA9/21 + ST10/2',
    '  ↑ UP match   → CALL અભ્યાસ → નિર્ણય પછીના પ્રથમ minute openથી +9/+18m stock ફેરફાર',
    '  ↓ DOWN match → PUT અભ્યાસ  → નીચેનો stock ફેરફાર હકારાત્મક ગણાય',
    '  ? gap / unknown eligibility / ban → WAIT',
    '  exact option bid–ask મળ્યા નથી → option P&L: ડેટા મળ્યો નથી','```','',
    'સ્કોર નિયમો મળ્યાનો પુરાવો છે, જીતવાની સંભાવના નથી. આ જૂના signals છે; અત્યારે ખરીદવાની સલાહ નથી.','',
    '| છેલ્લાં 20 ઐતિહાસિક matches | IST સમય | અભ્યાસ | પુરાવા score /10 |','|---|---|---|---:|',
    ...report.sampleSignals.map(x=>`| ${x.symbol} | ${when(x.decisionAt)} | ${x.direction==='UP'?'CALL':'PUT'} | ${x.evidenceScore??'—'} |`),'',
    '| WAITનું કારણ | નિર્ણયોની સંખ્યા |','|---|---:|',...Object.entries(s.waitReasons).sort((a,b)=>b[1]-a[1]).map(([k,v])=>`| ${k} | ${v} |`),'',
    'WAITના કારણો overlap થઈ શકે; આ અલગ-અલગ tradesની ગણતરી નથી.',
    'મર્યાદા: downloaded REST candles પાછળથી સુધરેલા હોઈ શકે. મૂળ live alert પહોંચ્યો હતો તેનો આ પુરાવો નથી. Eligibility મળવાના સમય પહેલાં WAIT. હાલના entry/risk gatesની સંપૂર્ણ trade simulation નથી.','',
    `Excluded sessions: ${report.excluded.map(x=>x.day+' '+x.reason).join('; ')||'કોઈ નહીં'}`,
    `Input diagnostics: ${JSON.stringify(report.inputDiagnostics)}`,'',
    `Bot health checks: ${report.healthChecks.length}; બધા સફળ: ${report.healthChecks.every(h=>h.ok)?'હા':'ના / ચકાસવાનું બાકી'}. Source hash અને runtime boot અલગ પુરાવા છે.`,
    `Evidence ID: ${report.fingerprint}`,'',
    'આગળનું પગલું: રોજ 18:30 IST છેલ્લા પાંચ પૂર્ણ regular sessions ફરી તપાસવા; missing dataને PARTIAL બતાવવું. ચોક્કસ option history અને executable bid–ask ચકાસાયા પછી જ option P&L ઉમેરવું.','',
    '## Sources',...report.manifest.map(m=>`- ${m.path} — SHA256 ${m.sha256||'MISSING'}`),''];
  const markdown=lines.join('\n');
  const table=(headers,rows)=>'<div class="scroll"><table><thead><tr>'+headers.map(h=>'<th>'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map(c=>'<td>'+esc(c)+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
  const html='<!doctype html><html lang="gu"><meta charset="utf-8"><link rel="stylesheet" href="/css/tokens.css"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Stock Backtest Report</title><style>body{font:16px system-ui,sans-serif;background:#f5f7fb;color:#18263b;margin:0;padding:24px}main{max-width:1200px;margin:auto}section{background:white;border:1px solid #ccd5e1;border-radius:12px;padding:20px;margin:16px 0}h1{font-size:26px}table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:10px;border-bottom:1px solid #dde3ec;white-space:nowrap}.scroll{overflow:auto}a,button{display:inline-block;padding:9px;margin:5px;border:1px solid #7191bb;border-radius:7px;color:#174477;background:white}pre{white-space:pre-wrap;font:inherit;line-height:1.9}.muted{color:#52627a}@media print{button,nav{display:none}body{padding:0;background:white}section{break-inside:avoid}}@media(max-width:600px){body{padding:10px}section{padding:12px}}@media(min-width:1920px){main{max-width:1700px}}</style><main><nav><a href="/home.html">Home</a><a href="/stock-paper.html">Stock Paper</a><a href="/stock-weekly-report.md" download>Download Markdown</a><button onclick="window.print()">Print / PDF</button><button onclick="location.reload()">Refresh</button></nav><h1>રોજનો Stock Backtest Report</h1><p>'+esc(report.days[0]+' → '+report.days.at(-1)+' | '+report.status+' | '+when(report.finishedAt))+'</p><section><strong>EMA9/21 + SuperTrend10/2 · 3-minute</strong><p>હાલના નિયમોથી જૂના stock dataનો અભ્યાસ. રોજ18:30 IST · છેલ્લાં પાંચ પૂર્ણ regular sessions.</p>'+table(['દિવસ','સંપૂર્ણ Stocks','1m candles','Missing minutes','ST matches','One-side'],s.coverage.map(c=>[c.day,c.completeSymbols+'/'+c.symbols,c.presentMinutes,c.missingMinutes,c.signals,c.oneSideTransitions]))+'</section><section><h2>Signal પછી શું થયું?</h2>'+table(['અભ્યાસ','સમય','માપેલા / કુલ','સરેરાશ stock ફેરફાર'],s.measurements.map(m=>[m.kind,m.minutes+'m',m.measured+'/'+m.observations,pct(m.averageDirectionalPct)]))+'<p><b>આ CALL/PUTનો નફો કે win rate નથી.</b> Option P&amp;L: ડેટા મળ્યો નથી. Overlapping observations સ્વતંત્ર trades નથી.</p></section><section><h2>જો આવું થાય તો…</h2><pre>1m candles → finalized 3m → EMA + SuperTrend match\n↑ UP → CALL અભ્યાસ → +9/+18m stock ફેરફાર\n↓ DOWN → PUT અભ્યાસ → નીચેનો ફેરફાર હકારાત્મક\n? gaps / અજાણી eligibility / ban → WAIT\nExact option bid–ask અજાણ્યા → Option P&amp;L અજ્ઞાત</pre></section><section><h2>છેલ્લાં20 ઐતિહાસિક matches</h2>'+table(['Stock','IST સમય','અભ્યાસ','પુરાવા score /10'],report.sampleSignals.map(x=>[x.symbol,when(x.decisionAt),x.direction==='UP'?'CALL':'PUT',x.evidenceScore??'—']))+'<p>Score = નિયમોનો પુરાવો; સંભાવના નથી. આ જૂના signals છે.</p></section><section><h2>ડેટાની મર્યાદા અને આગળનું પગલું</h2><p>જૂના REST candles પાછળથી સુધરેલા હોઈ શકે. Eligibility મળ્યા પહેલાં WAIT. મૂળ live availability, alert delivery, option fills તથા સંપૂર્ણ risk simulation ચકાસેલ નથી.</p><p>રોજ18:30 IST આ report આપમેળે બનશે. PC ચાલુ અને user logged in હોવા જોઈએ. સમાન data હોય તો છેલ્લું પરિણામ ફરી વપરાય છે.</p><p>આગળનું પગલું: exact contract અને executable bid–ask મળ્યા પછી option P&amp;Lનું અલગ પરીક્ષણ.</p><details><summary>સ્રોત / diagnostics</summary><pre>'+esc(JSON.stringify({excluded:report.excluded,diagnostics:report.inputDiagnostics,waitReasons:s.waitReasons,health:report.healthChecks,fingerprint:report.fingerprint,manifest:report.manifest},null,2))+'</pre></details></section></main><script src="/js/rail.js?v=20261005-restored"></script></html>';
  const statusWidget='<section><b>છેલ્લો automatic/manual પ્રયાસ:</b> <span id="run-status">ચકાસાઈ રહ્યું છે…</span><p class="muted">CACHED એટલે સમાન dataનું અગાઉનું પરિણામ. ઉપરનો સમય મૂળ reportનો છે.</p></section><script type="module">const el=document.getElementById("run-status");fetch("/stock-weekly-report-status.json?t="+Date.now(),{cache:"no-store"}).then(r=>{if(!r.ok)throw Error();return r.json()}).then(s=>{el.textContent=[s.status,s.updatedAt||s.finishedAt||s.startedAt,s.error||"",s.completedSymbols===undefined?"":s.completedSymbols+"/"+s.totalSymbols+" stocks"].filter(Boolean).join(" · ")}).catch(()=>{el.textContent="હાલની સ્થિતિ મળી નથી; ઉપર reportનો સમય જુઓ."});</script>';
  const scope='<p class="muted">માપેલો સમય: <b>09:15–15:15 IST</b> (1m candles 09:15–15:14). 15:15 પછીનો sampled tail વાપર્યો નથી. સંપૂર્ણ coverage આ સમયગાળા પૂરતું છે.</p>';
  return {markdown,html:html.replace('<style>','<style>*{box-sizing:border-box}body,main,pre{overflow-wrap:anywhere}main{min-width:0}').replace('<h1>',statusWidget+'<h1>').replace('</h1>','</h1>'+scope)};
}
function publishMirrors(root,out,report,rendered,runDir) {
  atomic(path.join(root,'public','stock-weekly-report.md'),rendered.markdown);
  atomic(path.join(root,'public','stock-weekly-backtest.html'),rendered.html);
  json(path.join(root,'public','stock-weekly-report.json'),report);
  json(path.join(out,'latest.json'),{fingerprint:report.fingerprint,runDir,status:report.status,finishedAt:report.finishedAt,days:report.days,reportSha256:hash(fs.readFileSync(path.join(runDir,'report.json')))});
}
async function run(o) {
  const lock=acquire(o.out), startedAt=new Date().toISOString();
  const runId=startedAt.replace(/[:.]/g,'-')+'-'+process.pid;
  const audit={version:VERSION,startedAt,runId,pid:process.pid,status:'STARTING'};
  try {
    const sourceNames=['stock-paper-movement.js','ema-scanner/candles.js','ema-scanner/session.js','ema-scanner/indicators.js','ema-scanner/config.js','market-calendar.js','option-config.js','data-paths.js','safe-write.js','config/ema-scanner.json','config/option-system.json','config/market-holidays.json'];
    const sources=sourceNames.map(f=>readManifest(o.projectRoot,f));
    if(sources.some(f=>!f.sha256))throw new Error('REQUIRED_SOURCE_MISSING');
    // Hash this runner/core/loader even when executed from isolated worktree.
    const tooling=['stock-weekly-report.js','stock-weekly-replay.js','stock-weekly-inputs.js'].map(f=>({path:path.join(__dirname,f),sha256:hash(fs.readFileSync(path.join(__dirname,f)))}));
    const configModule=require(path.join(o.projectRoot,'ema-scanner/config.js'));
    const raw=f=>JSON.parse(fs.readFileSync(path.join(o.projectRoot,f),'utf8').replace(/^\uFEFF/,''));
    const cfg=configModule.validate(configModule.applyOptionSystem(raw('config/ema-scanner.json'),raw('config/option-system.json')).raw);
    const calendar=require(path.join(o.projectRoot,'market-calendar.js')).create(raw('config/market-holidays.json'));
    const selection=selectDays(o,calendar);const loaded=loadInputs({projectRoot:o.projectRoot,days:selection.days});
    const manifest=[...sources,...loaded.manifest];
    const fingerprint=hash(JSON.stringify({version:VERSION,days:selection.days,manifest,tooling:tooling.map(t=>({name:path.basename(t.path),sha256:t.sha256}))}));
    const healthChecks=[await health()];Object.assign(audit,{days:selection.days,fingerprint,healthChecks,status:'RUNNING',completedSymbols:0,totalSymbols:Object.keys(loaded.symbols).length});writeStatus(o,audit);
    let latest=null;try{latest=JSON.parse(fs.readFileSync(path.join(o.out,'latest.json'),'utf8'));}catch(e){if(e.code!=='ENOENT')throw new Error('LATEST_POINTER_INVALID');}
    if(latest?.fingerprint===fingerprint && typeof latest.runDir==='string' && path.dirname(latest.runDir)===o.out){
      const reportBytes=fs.readFileSync(path.join(latest.runDir,'report.json'));
      if(!latest.reportSha256||hash(reportBytes)!==latest.reportSha256)throw new Error('CACHED_REPORT_CHANGED');
      const report=JSON.parse(reportBytes.toString('utf8'));
      if(report.fingerprint!==fingerprint || checkManifest(o.projectRoot,manifest).length)throw new Error('CACHED_EVIDENCE_CHANGED');
      publishMirrors(o.projectRoot,o.out,report,render(report),latest.runDir);
      Object.assign(audit,{status:'CACHED',completedSymbols:Object.keys(loaded.symbols).length,finishedAt:new Date().toISOString(),report:latest.runDir});writeStatus(o,audit);json(path.join(o.out,'attempt-'+runId+'.json'),audit);return audit;
    }
    const combined={version:'stock-weekly-replay-v1',days:selection.days,symbolDays:[],signals:[],oneSideTransitions:[],outcomes:[]};
    const names=Object.keys(loaded.symbols).sort();
    for(let i=0;i<names.length;i++) {
      const symbol=names[i];const part=replay({days:selection.days,symbols:{[symbol]:loaded.symbols[symbol]},config:cfg,projectRoot:o.projectRoot,calendar});
      for(const k of ['symbolDays','signals','oneSideTransitions','outcomes'])combined[k].push(...part[k]);
      combined.parameters=part.parameters;combined.limitations=part.limitations;
      if((i+1)%10===0 || i===names.length-1){
        audit.completedSymbols=i+1;audit.lastSymbol=symbol;audit.updatedAt=new Date().toISOString();
        if(Date.now()-Date.parse(healthChecks.at(-1).checkedAt)>60000)healthChecks.push(await health());
        writeStatus(o,audit);process.stdout.write(JSON.stringify({progress:i+1,total:names.length})+'\n');
      }
      await new Promise(resolve=>setImmediate(resolve));
    }
    const changed=checkManifest(o.projectRoot,manifest);
    if(changed.length || tooling.some(t=>hash(fs.readFileSync(t.path))!==t.sha256))throw new Error('INPUT_OR_SOURCE_CHANGED_DURING_REPLAY');
    healthChecks.push(await health());combined.signals.sort((a,b)=>a.decisionMs-b.decisionMs||a.symbol.localeCompare(b.symbol));
    const summary=summarize(combined), complete=loaded.diagnostics.status==='COMPLETE_INPUTS'&&summary.coverage.every(c=>c.symbols>0&&c.completeSymbols===c.symbols);
    const report={version:VERSION,runId,startedAt,finishedAt:new Date().toISOString(),days:selection.days,excluded:selection.excluded,status:complete?'PRICE_REPLAY_COMPLETE_OPTION_PNL_UNAVAILABLE':names.length?'PARTIAL':'NO_DATA',fingerprint,summary,parameters:combined.parameters,limitations:combined.limitations,inputDiagnostics:loaded.diagnostics,manifest,tooling,healthChecks,sampleSignals:combined.signals.slice(-20)};
    const runDir=path.join(o.out,runId);fs.mkdirSync(runDir,{recursive:false});const rendered=render(report);
    for(const [name,content] of Object.entries({'report.json':JSON.stringify(report,null,2),'replay.json':JSON.stringify(combined),'report.md':rendered.markdown,'report.html':rendered.html}))fs.writeFileSync(path.join(runDir,name),content,{flag:'wx'});
    publishMirrors(o.projectRoot,o.out,report,rendered,runDir);
    Object.assign(audit,{status:'COMPLETE',reportStatus:report.status,finishedAt:report.finishedAt,report:runDir});writeStatus(o,audit);json(path.join(o.out,'attempt-'+runId+'.json'),audit);return audit;
  } catch(e) {
    Object.assign(audit,{status:'FAILED',finishedAt:new Date().toISOString(),error:e.message});writeStatus(o,audit);json(path.join(o.out,'attempt-'+runId+'.json'),audit);throw e;
  } finally {
    // Preserve even completed lock evidence; never delete project files.
    if(fs.existsSync(lock))fs.renameSync(lock,path.join(o.out,'lock-'+runId+'.released'));
  }
}
if(require.main===module){let opts;try{opts=parseArgs(process.argv.slice(2));}catch(e){process.stderr.write(e.message+'\n');process.exitCode=2;}if(opts)run(opts).then(r=>process.stdout.write(JSON.stringify({status:r.status,report:r.report})+'\n')).catch(e=>{process.stderr.write(e.message+'\n');process.exitCode=1;});}
module.exports={parseArgs,selectDays,summarize,render,readManifest,checkManifest,acquire,run,health,VERSION};
