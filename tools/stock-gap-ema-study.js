'use strict';
// Frozen five-session, offline comparison. Never boot the scanner or an engine.
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const {study}=require('./stock-gap-ema');
const {loadReferences}=require('./stock-gap-reference');
const {renderReport}=require('./stock-gap-ema-report');
const DAYS=['2026-11-02','2026-11-03','2026-11-04','2026-11-05','2026-11-06'];
const BASE='outputs/stock-weekly-reports/2026-11-08T16-17-22-287Z-22532';
const BASE_REPORT='6e81693f88850cba085ecae965616f26d1344b560727600a26f7123a49f4716c';
const BASE_REPLAY='cadc5a83751872f2411d519f518b198277203752c85357b93aa88770d9e6cdc5';
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const read=f=>JSON.parse(fs.readFileSync(f,'utf8').replace(/^\uFEFF/,''));
function parseArgs(args){
  let root=null;
  if(args.length){if(args.length!==2||args[0]!=='--project-root'||!args[1]||args[1].startsWith('--'))throw Error('Only --project-root PATH is accepted; study dates/rules are frozen');root=args[1];}
  return {projectRoot:path.resolve(root||path.join(__dirname,'..'))};
}
function verify(root,manifest){
  root=path.resolve(root);
  if(!Array.isArray(manifest))throw Error('Invalid evidence manifest');
  const changed=[];
  for(const m of manifest){
    if(!m||typeof m.path!=='string'||!m.path.trim()||(m.sha256!==null&&!/^[a-f0-9]{64}$/i.test(m.sha256||'')))throw Error('Invalid evidence manifest entry');
    const f=path.resolve(root,m.path),rel=path.relative(root,f);
    if(rel==='..'||rel.startsWith('..'+path.sep)||path.isAbsolute(rel))throw Error('Evidence path escapes project');
    let actual=null;try{actual=hash(fs.readFileSync(f));}catch(e){if(e.code!=='ENOENT')throw e;}
    if(actual!==m.sha256)changed.push(m.path);
  }
  if(changed.length)throw Error('EVIDENCE_CHANGED: '+changed.slice(0,5).join(', '));
}
function writeAtomic(file,content){
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const temp=file+'.tmp-'+process.pid+'-'+crypto.randomBytes(4).toString('hex');
  fs.writeFileSync(temp,content,{flag:'wx'});fs.renameSync(temp,file);
}
function matchFrozenManifest(expected,current){
  const keyed=list=>{
    if(!Array.isArray(list)||!list.length)throw Error('Invalid frozen input manifest');
    const map=new Map();
    for(const m of list){
      if(!m||typeof m.path!=='string'||!m.path.trim()||(m.sha256!==null&&!/^[a-f0-9]{64}$/i.test(m.sha256||'')))throw Error('Invalid frozen input manifest entry');
      const key=m.path.replace(/\\/g,'/');
      if(map.has(key))throw Error('Duplicate frozen input manifest entry');
      map.set(key,m.sha256);
    }
    return map;
  };
  const a=keyed(expected),b=keyed(current);
  if(a.size!==b.size||[...a].some(([p,h])=>b.get(p)!==h))throw Error('CURRENT_INPUTS_DIFFER_FROM_FROZEN_BASELINE');
}
function assembleView(result,meta){
  const late=meta.inputDiagnostics.membership.filter(x=>x.fetchedAt&&Date.parse(x.fetchedAt)>Date.parse(x.day+'T09:18:05+05:30')).map(x=>x.day);
  const direct=result.cohorts.flatMap(c=>{
    const a=c.comparisons?.EMA9_21,b=c.comparisons?.EMA5_13;
    if(!a?.candidateSignalId||!b?.candidateSignalId||typeof a.candidateAt!=='string'||typeof b.candidateAt!=='string')return [];
    const t9=Date.parse(a.candidateAt),t5=Date.parse(b.candidateAt);
    return Number.isFinite(t9)&&Number.isFinite(t5)?[(t9-t5)/60000]:[];
  }).sort((a,b)=>a-b);
  const mid=Math.floor(direct.length/2);
  const crossArm={samples:direct.length,earlier:direct.filter(n=>n>0).length,equal:direct.filter(n=>n===0).length,later:direct.filter(n=>n<0).length,
    medianMinutes:!direct.length?null:direct.length%2?direct[mid]:(direct[mid-1]+direct[mid])/2};
  const baselineIds=new Set(result.cohorts.flatMap(c=>Object.values(c.comparisons||{}).map(x=>x.baselineSignalId).filter(Boolean)));
  const arms=result.arms.map(a=>({id:a.id,label:a.id==='EMA9_21'?'GAP + EMA 9/21':'GAP + EMA 5/13',
    candidateCount:a.counts.MATCHED+a.counts.CANDIDATE_ONLY,matchedBaselineCount:a.counts.MATCHED,
    lead:{earlier:a.lead.earlier,same:a.lead.equal,later:a.lead.later,medianMinutes:a.lead.medianMinutes},
    cohorts:{candidateOnly:a.counts.CANDIDATE_ONLY,baselineOnly:a.counts.BASELINE_ONLY,neither:a.counts.NEITHER,ineligible:a.counts.INELIGIBLE,total:result.cohorts.length},
    stockReturns:Object.fromEntries([9,18].map(n=>[n,{meanDirectionalPct:a.markouts[n].meanDirectionalPct,samples:a.markouts[n].measured}])),
    paired18:{samples:a.paired[18].measured,candidateMeanPct:a.paired[18].meanCandidatePct,baselineMeanPct:a.paired[18].meanBaselinePct}}));
  const reasonCounts={};for(const c of result.cohorts)for(const [reason,count] of Object.entries(c.waitReasons||{}))reasonCounts[reason]=(reasonCounts[reason]||0)+count;
  return {generatedAt:meta.finishedAt,days:DAYS,status:'EXPLORATORY / INFO_ONLY',unitLabel:'Stock × session',baseline:{label:'હાલનું EMA9/21 + ST10/2',signals:baselineIds.size},arms,crossArm,
    diagnostics:{eligibilityLateDays:late,coverageText:`${Object.keys(meta.symbols).length} F&O stocks × 5 sessions; retained1m data; raw opening-gap hypothesis.`,
      missingText:`Preopen reference missing rows: ${meta.referenceDiagnostics.missingRows}; source status: ${meta.referenceDiagnostics.status}. Corporate actions: UNKNOWN.`,
      reasonCounts,referenceDays:meta.referenceDiagnostics.days},sources:meta.manifest,
    notes:[
      'આ પાંચ દિવસનો exploratory અભ્યાસ છે; અલગ future/out-of-sample data પર પુષ્ટિ બાકી છે.',
      '09:18 earliest theoretical observation છે; paper entry09:30થી જ અને બધા હાલના risk gates લાગુ રહે છે.',
      'Gap =09:15 candleના openની datedNSEpreopen prevClose સામેની ટકાવારી. Indicative IEP વાપર્યું નથી.',
      'Prior session date calendar પરથી અનુમાનિત છે. Split/dividend adjustment ચકાસાયેલ નથી; raw gap તરીકે વાંચવું.',
      'Baseline અને candidate બંનેમાં પ્રથમ same-direction opening observation જ સરખાવ્યું છે. Candidateપછીનું અનુકૂળ baseline પસંદ કર્યું નથી.',
      'Lead + એટલે candidateવહેલો; - એટલે મોડો. Unmatched signalને વહેલો ગણ્યો નથી.',
      'વહેલું થવાનું કારણ ફક્ત EMAનો period નથી: candidateમાં7current-candles/SuperTrendની વધારાની રાહ પણ નથી.',
      'Retained REST candles પાછળથી સુધરેલા હોઈ શકે; મૂળ live arrival/deliveryનો આ પુરાવો નથી.',
      'કોઈ live detector, order, strategy, risk limit કે daily task બદલાયો નથી.'
    ]};
}
async function main({projectRoot}){
  const root=path.resolve(projectRoot),start=new Date(),runId=start.toISOString().replace(/[:.]/g,'-')+'-'+process.pid;
  const out=path.join(root,'outputs','stock-gap-ema-study'),runDir=path.join(out,runId);
  // Exact immutable baseline was independently audited before this hypothesis.
  const baseReportBytes=fs.readFileSync(path.join(root,BASE,'report.json'));
  const baseReplayBytes=fs.readFileSync(path.join(root,BASE,'replay.json'));
  if(hash(baseReportBytes)!==BASE_REPORT||hash(baseReplayBytes)!==BASE_REPLAY)throw Error('FROZEN_BASELINE_CHECKSUM_MISMATCH');
  const baselineReport=JSON.parse(baseReportBytes),baseline=JSON.parse(baseReplayBytes);
  if(JSON.stringify(baseline.days)!==JSON.stringify(DAYS))throw Error('FROZEN_BASELINE_DATE_MISMATCH');
  const baselineTools=baselineReport.tooling.map(m=>({path:path.relative(root,m.path),sha256:m.sha256}));
  verify(root,[...baselineReport.manifest,...baselineTools]);
  const toolNames=['stock-gap-ema-study.js','stock-gap-ema.js','stock-gap-reference.js','stock-gap-ema-report.js'];
  const toolsManifest=toolNames.map(f=>({path:path.join(__dirname,f),sha256:hash(fs.readFileSync(path.join(__dirname,f)))}));
  const protocolPath=path.join(__dirname,'..','docs','STOCK-GAP-EMA-STUDY.txt');
  toolsManifest.push({path:protocolPath,sha256:hash(fs.readFileSync(protocolPath))});
  const cfgModule=require(path.join(root,'ema-scanner/config.js'));
  const config=cfgModule.validate(cfgModule.applyOptionSystem(read(path.join(root,'config/ema-scanner.json')),read(path.join(root,'config/option-system.json'))).raw);
  const calendar=require(path.join(root,'market-calendar.js')).create(read(path.join(root,'config/market-holidays.json')));
  const loaded=require(path.join(root,'tools/stock-weekly-inputs.js')).loadInputs({projectRoot:root,days:DAYS});
  const frozenInputs=baselineReport.manifest.filter(m=>/^data\/(fo-eligibility|ema-scanner\/warm)\//.test(m.path.replace(/\\/g,'/')));
  matchFrozenManifest(frozenInputs,loaded.manifest);
  const symbolsByDay=Object.fromEntries(DAYS.map(d=>[d,Object.keys(loaded.symbols).filter(s=>loaded.symbols[s].eligibilityByDay[d]?.eligible===true)]));
  const references=loadReferences({projectRoot:root,days:DAYS,symbolsByDay,calendar});
  const manifest=[...new Map([...baselineReport.manifest,...loaded.manifest,...baselineTools,...references.manifest].map(m=>[m.path.replace(/\\/g,'/'),m])).values(),
    {path:BASE+'/report.json',sha256:BASE_REPORT},{path:BASE+'/replay.json',sha256:BASE_REPLAY}];
  verify(root,manifest);
  process.stdout.write(JSON.stringify({phase:'LOADED',stocks:Object.keys(loaded.symbols).length,days:DAYS,references:references.diagnostics.status})+'\n');
  const result=study({projectRoot:root,config,calendar,days:DAYS,symbols:loaded.symbols,references:references.references,
    baselineSignals:baseline.signals,baselineOutcomes:baseline.outcomes});
  verify(root,manifest);
  if(toolsManifest.some(m=>hash(fs.readFileSync(m.path))!==m.sha256))throw Error('STUDY_SOURCE_CHANGED');
  const meta={startedAt:start.toISOString(),finishedAt:new Date().toISOString(),runId,manifest,toolsManifest,
    inputDiagnostics:loaded.diagnostics,referenceDiagnostics:references.diagnostics,symbols:loaded.symbols};
  const view=assembleView(result,meta),rendered=renderReport(view);
  const evidence={version:'stock-gap-ema-study-v1',startedAt:meta.startedAt,finishedAt:meta.finishedAt,runId,days:DAYS,
    manifest,toolsManifest,baselineReplaySha256:BASE_REPLAY,inputDiagnostics:loaded.diagnostics,referenceDiagnostics:references.diagnostics,view,result};
  fs.mkdirSync(runDir,{recursive:true});
  const files={'study.json':JSON.stringify(evidence,null,2),'report.html':rendered.html,'report.md':rendered.markdown};
  for(const [f,bytes] of Object.entries(files))fs.writeFileSync(path.join(runDir,f),bytes,{flag:'wx'});
  // Static read-only report activation; no server, scheduler or trading changes.
  writeAtomic(path.join(root,'public/stock-gap-ema-study.html'),rendered.html);
  writeAtomic(path.join(root,'public/stock-gap-ema-study.md'),rendered.markdown);
  writeAtomic(path.join(root,'public/stock-gap-ema-study.json'),JSON.stringify(view,null,2));
  writeAtomic(path.join(out,'latest.json'),JSON.stringify({runDir,runId,finishedAt:meta.finishedAt,sha256:hash(fs.readFileSync(path.join(runDir,'study.json')))},null,2));
  const summary={runDir,days:DAYS,cohorts:result.cohorts.length,signals:result.signals.length,arms:result.arms};
  process.stdout.write(JSON.stringify(summary)+'\n');return summary;
}
if(require.main===module){let o;try{o=parseArgs(process.argv.slice(2));}catch(e){process.stderr.write(e.message+'\n');process.exitCode=2;}if(o)main(o).catch(e=>{process.stderr.write(e.message+'\n');process.exitCode=1;});}
module.exports={parseArgs,verify,matchFrozenManifest,assembleView,main,DAYS};
