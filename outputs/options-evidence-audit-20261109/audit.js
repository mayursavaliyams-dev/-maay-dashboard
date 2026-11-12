'use strict';
// Standalone offline audit. Only Node built-ins. Never imports application modules.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '../..');
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const readJSON = p => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
const finite = x => typeof x === 'number' && Number.isFinite(x);
const dayOf = t => new Date(t + 19800000).toISOString().slice(0, 10);
const minuteOf = t => Math.floor(((t + 19800000) % 86400000) / 60000);
const hm = s => { const a = s.split(':').map(Number); return a[0] * 60 + a[1]; };
function lastAt(rows, t) {
  let lo = 0, hi = rows.length;
  while (lo < hi) { const m = (lo + hi) >>> 1; if (rows[m].at <= t) lo = m + 1; else hi = m; }
  return lo ? rows[lo - 1] : null;
}
function expiryOf(r) { return r && r.ind && r.ind.expiry && r.ind.expiry.v; }
function keyOf(s, expiry, strike, side) { return `${s}|${expiry}|${strike}|${side}`; }
function bookOf(r, strike, side) {
  if (!r || r.conflict || !Array.isArray(r.strikeCols)) return null;
  const cols = r.strikeCols, ki = cols.indexOf('k');
  const matches = (r.strikes || []).filter(v => v[ki] === strike);
  if (matches.length !== 1) return null;
  const v = matches[0], get = n => { const i = cols.indexOf(side + n); return i < 0 ? null : v[i]; };
  return { bid:get('Bid'), ask:get('Ask'), bidQty:get('BidQty'), askQty:get('AskQty'), ltp:get('Ltp'), at:r.at };
}
function goodBook(q) { return !!q && finite(q.bid) && finite(q.ask) && q.bid > 0 && q.ask >= q.bid; }
function quoteAt(rows, expiry, strike, side, t) {
  let j = rows.length - 1; while (j >= 0 && rows[j].at > t) j--;
  for (; j >= 0; j--) { const r=rows[j]; if(expiryOf(r)!==expiry) continue; const b=bookOf(r,strike,side); if(b) return b; }
  return null;
}
function datedLot(e, s, t, expiry) {
  if (!e || e.day !== dayOf(t) || !finite(Date.parse(e.fetchedAt)) || Date.parse(e.fetchedAt)>t) return {ok:false,reason:'ELIGIBILITY_NOT_AVAILABLE_AT_DECISION'};
  const member=e.symbols && e.symbols[s];
  if(!member) return {ok:false,reason:'NOT_DATED_FNO_MEMBER'};
  if(e.banDateMatchesDay!==true || e.banDate!==e.day || !Array.isArray(e.banned)) return {ok:false,reason:'DATED_BAN_UNKNOWN'};
  if(e.banned.includes(s)) return {ok:false,reason:'DATED_FNO_BAN'};
  const names=['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'];
  const expected=/^\d{4}-\d{2}-\d{2}$/.test(expiry||'')?`${names[Number(expiry.slice(5,7))-1]}-${expiry.slice(2,4)}`:null;
  if(!expected || member.lotMonth!==expected || !Number.isSafeInteger(member.lot) || member.lot<=0) return {ok:false,reason:'DATED_LOT_MONTH_UNVERIFIED'};
  return {ok:true,lot:member.lot,lotMonth:member.lotMonth,asOf:e.fetchedAt,source:e.source?.lots||null};
}
function breakEven(ask, bid, qty, rates, mult=1) {
  if(!(finite(ask)&&finite(bid)&&ask>0&&bid>0&&bid<=ask&&Number.isSafeInteger(qty)&&qty>0)) return null;
  const tax=(rates.exchangeRate+rates.sebiRate)*(1+rates.gstRate);
  const buy=tax+rates.stampBuyRate, sell=tax+rates.sttSellRate;
  const fixed=2*rates.brokeragePerOrderINR*(1+rates.gstRate);
  if(mult*sell>=1) return null;
  const exitBid=(ask*(1+mult*buy)+mult*fixed/qty)/(1-mult*sell);
  return {exitBid, requiredBidRisePctOfEntry:100*(exitBid-bid)/ask, requiredRiseOverEntryAskPct:100*(exitBid-ask)/ask, spreadFloorPct:100*(ask-bid)/ask, premiumOutlayINR:ask*qty};
}
function stats(values) {
  const a=values.filter(finite).sort((x,y)=>x-y);if(!a.length)return {n:0,min:null,p10:null,median:null,p90:null,max:null};
  const q=p=>a[Math.floor((a.length-1)*p)];return {n:a.length,min:a[0],p10:q(.1),median:q(.5),p90:q(.9),max:a[a.length-1]};
}
const csvCell=x=>x===null||x===undefined?'':/[",\r\n]/.test(String(x))?'"'+String(x).replace(/"/g,'""')+'"':String(x);
function writeCSV(p, rows) { const cols=Object.keys(rows[0]||{});fs.writeFileSync(p,[cols.join(','),...rows.map(r=>cols.map(k=>csvCell(r[k])).join(','))].join('\n')+'\n',{flag:'wx'}); }
function main(outName='run-001') {
  if(!/^run-[A-Za-z0-9_-]+$/.test(outName)) throw new Error('Output must be a new run-* subfolder in the isolated audit directory');
  const out=path.join(__dirname,outName);if(fs.existsSync(out))throw new Error('Refuse to overwrite existing audit run');
  const p=readJSON(path.join(__dirname,'protocol.json'));
  const sources=[p.replayPath,...p.days.flatMap(d=>[`data/stock-options/${d}.jsonl`,`data/fo-eligibility/${d}.json`]),'stock-options.js','stock-paper-engine.js','charges.js','config/option-system.json','server.js'];
  const manifest=sources.map(f=>{const b=fs.readFileSync(path.join(ROOT,f));return {path:f,bytes:b.length,sha256:sha(b)};});
  if(manifest[0].sha256!==p.expectedReplaySha256)throw new Error('Frozen replay checksum mismatch');
  const replay=readJSON(path.join(ROOT,p.replayPath));if(JSON.stringify(replay.days)!==JSON.stringify(p.days))throw new Error('Frozen dates differ');
  const events=[...replay.signals,...replay.oneSideTransitions];
  if(new Set(events.map(s=>s.signalId)).size!==events.length)throw new Error('Duplicate signal IDs');
  const outcomes=new Map(replay.outcomes.map(x=>[x.signalId,x]));
  const elig={}, index=new Map(), archiveStats=[], allArchiveSymbols=new Set(), malformed=[];
  for(const day of p.days){
    elig[day]=readJSON(path.join(ROOT,`data/fo-eligibility/${day}.json`));
    const lines=fs.readFileSync(path.join(ROOT,`data/stock-options/${day}.jsonl`),'utf8').trim().split(/\r?\n/);
    let count=0,strikes=0,invalid=0,exactIdRows=0,receiptRows=0,providerRows=0,duplicateRows=0,conflicts=0;
    const by=new Map(), ident=new Map();
    for(let n=0;n<lines.length;n++){
      let r;try{r=JSON.parse(lines[n]);}catch(e){invalid++;malformed.push({day,line:n+1,reason:'INVALID_JSON'});continue;}
      if(r.day!==day||!finite(r.at)||dayOf(r.at)!==day||typeof r.symbol!=='string'||r.ok!==true||!Array.isArray(r.strikeCols)||!Array.isArray(r.strikes)){invalid++;malformed.push({day,line:n+1,reason:'INVALID_ARCHIVE_ENVELOPE'});continue;}
      r.line=n+1;count++;strikes+=r.strikes.length;allArchiveSymbols.add(r.symbol);
      if(r.securityId||r.strikeCols.some(x=>/securityId|instrumentKey/i.test(x)))exactIdRows++;
      if(finite(r.receivedAt)||finite(r.receiptAt))receiptRows++;
      if(finite(r.providerAt)||finite(r.quoteAt)||finite(r.exchangeAt))providerRows++;
      const ik=r.symbol+'|'+r.at,prev=ident.get(ik);
      if(prev){duplicateRows++;if(JSON.stringify({...prev,line:0})!==JSON.stringify({...r,line:0})){prev.conflict=true;r.conflict=true;conflicts++;}}
      else ident.set(ik,r);
      if(!by.has(r.symbol))by.set(r.symbol,[]);by.get(r.symbol).push(r);
    }
    const gaps=[];for(const [s,rows]of by){rows.sort((a,b)=>a.at-b.at);index.set(day+'|'+s,rows);for(let i=1;i<rows.length;i++)if(rows[i].at>rows[i-1].at)gaps.push((rows[i].at-rows[i-1].at)/1000);}
    archiveStats.push({day,lines:lines.length,validSnapshots:count,invalidSnapshots:invalid,symbols:by.size,strikeRows:strikes,exactIdRows,receiptRows,providerRows,duplicateRows,conflicts,symbolGapSeconds:stats(gaps)});
  }
  const rows=[],horizonRows=[],buckets={},costs=[];
  const counters=()=>({signals:0,archiveSymbolPresent:0,selectionTuplePresent:0,datedLotEvidence:0,inCurrentPaperWindow:0,positiveSelectionBook:0,oneLotWithinCapital:0,oneLotDepthAtSelection:0,entryNominalFresh5s:0,entryNominalFresh60s:0,certifiedTrades:0});
  for(const s of events){
    const o=outcomes.get(s.signalId);if(!o)throw new Error('Missing frozen outcome '+s.signalId);
    const t=s.decisionMs,entryMs=Date.parse(o.entryAt),expected=(Math.floor(t/60000)+1)*60000;
    if(entryMs!==expected)throw new Error('Frozen next-minute entry mismatch '+s.signalId);
    const list=index.get(s.day+'|'+s.symbol)||[],sel=lastAt(list,t),expiry=expiryOf(sel),strike=sel?.ind?.atmStrike?.v,side=s.direction==='UP'?'ce':s.direction==='DOWN'?'pe':null;
    const tuple=!!side&&typeof expiry==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(expiry)&&expiry>s.day&&finite(strike)&&strike>0&&!sel.conflict;
    const lot=datedLot(elig[s.day],s.symbol,t,expiry),qb=tuple?bookOf(sel,strike,side):null;
    const entry=tuple?quoteAt(list,expiry,strike,side,entryMs):null;
    const age=entry?entryMs-entry.at:null,selectionAge=sel?t-sel.at:null;
    const inWindow=minuteOf(entryMs)>=hm(p.paperEntryWindow.startIST)&&minuteOf(entryMs)<hm(p.paperEntryWindow.lastEntryExclusiveIST);
    const cap=goodBook(qb)&&lot.ok?qb.ask*lot.lot<=p.capitalPerTradeCeilingINR:false;
    const depth=goodBook(qb)&&lot.ok&&finite(qb.bidQty)&&finite(qb.askQty)&&qb.bidQty>=lot.lot&&qb.askQty>=lot.lot;
    const flags={archiveSymbolPresent:!!list.length,selectionTuplePresent:tuple,datedLotEvidence:lot.ok,inCurrentPaperWindow:inWindow,positiveSelectionBook:goodBook(qb),oneLotWithinCapital:cap,oneLotDepthAtSelection:depth,entryNominalFresh5s:goodBook(entry)&&age<=5000,entryNominalFresh60s:goodBook(entry)&&age<=60000};
    const exclusions=[];if(!list.length)exclusions.push('NO_SYMBOL_ARCHIVE');if(!sel)exclusions.push('NO_TIMESTAMP_AT_OR_BEFORE_DECISION');if(!tuple)exclusions.push('NO_VALID_LOGICAL_CONTRACT_TUPLE');if(!lot.ok)exclusions.push(lot.reason);if(!inWindow)exclusions.push('OUTSIDE_CURRENT_STOCK_PAPER_ENTRY_WINDOW');if(!goodBook(qb))exclusions.push('SELECTION_BOOK_INVALID');if(tuple&&!cap)exclusions.push('ONE_LOT_EXCEEDS_CAP_OR_UNVERIFIED');if(tuple&&!depth)exclusions.push('ONE_LOT_DEPTH_UNVERIFIED');if(!flags.entryNominalFresh5s)exclusions.push('ENTRY_TIMESTAMP_PROXIMITY_GT_5S_OR_MISSING');
    exclusions.push('DATED_SECURITY_ID_TICK_NOT_CERTIFIED','PROVIDER_QUOTE_AND_RECEIPT_TIME_MISSING','DATE_EFFECTIVE_FULL_FEES_NOT_CERTIFIED','HISTORICAL_RUNTIME_AVAILABILITY_UNVERIFIED');
    let cost=null,updated=null,stress=null;
    if(tuple&&lot.ok&&goodBook(qb)&&cap&&depth){cost=breakEven(qb.ask,qb.bid,lot.lot,p.costScenario);updated=breakEven(qb.ask,qb.bid,lot.lot,{...p.costScenario,...p.costScenario.candidateUpdatedRates});stress=breakEven(qb.ask,qb.bid,lot.lot,{...p.costScenario,...p.costScenario.candidateUpdatedRates},2);costs.push({signalId:s.signalId,kind:s.kind,day:s.day,inWindow,nominalSelectionAgeSeconds:selectionAge/1000,spreadFloorPct:cost.spreadFloorPct,defaultHurdlePct:cost.requiredBidRisePctOfEntry,updatedScenarioHurdlePct:updated.requiredBidRisePctOfEntry,updatedDoubleChargesHurdlePct:stress.requiredBidRisePctOfEntry});}
    rows.push({signalId:s.signalId,kind:s.kind,day:s.day,symbol:s.symbol,direction:s.direction,decisionAt:s.decisionAt,entryAt:o.entryAt,selectionAt:sel?new Date(sel.at).toISOString():null,selectionAgeSeconds:selectionAge===null?null:selectionAge/1000,expiry:tuple?expiry:null,strike:tuple?strike:null,side:side?.toUpperCase(),logicalKey:tuple?keyOf(s.symbol,expiry,strike,side):null,lot:lot.ok?lot.lot:null,lotEvidenceAt:lot.ok?lot.asOf:null,lotMonth:lot.ok?lot.lotMonth:null,selectionBid:goodBook(qb)?qb.bid:null,selectionAsk:goodBook(qb)?qb.ask:null,selectionBidQty:qb?.bidQty??null,selectionAskQty:qb?.askQty??null,entryBookAt:entry?new Date(entry.at).toISOString():null,entryAgeSeconds:age===null?null:age/1000,...flags,spreadFloorPct:cost?.spreadFloorPct??null,repoDefaultCostHurdlePct:cost?.requiredBidRisePctOfEntry??null,parentSuppliedRateHurdlePct:updated?.requiredBidRisePctOfEntry??null,doubleChargeStressHurdlePct:stress?.requiredBidRisePctOfEntry??null,exactContractCertified:false,quoteAvailabilityCertified:false,netPnl:null,netWin:null,exclusions:exclusions.join(';')});
    for(const key of ['ALL',s.kind,s.day+'|'+s.kind]){if(!buckets[key])buckets[key]=counters();const b=buckets[key];b.signals++;for(const [k,v]of Object.entries(flags))if(v)b[k]++;}
    for(const minutes of [9,18]){
      const end=entryMs+minutes*60000,q=tuple?quoteAt(list,expiry,strike,side,end):null,exitAge=q?end-q.at:null;
      const endpoint5=flags.entryNominalFresh5s&&goodBook(q)&&exitAge<=5000,endpoint60=flags.entryNominalFresh60s&&goodBook(q)&&exitAge<=60000;
      let pathFresh=0;for(let i=0;i<=minutes;i++){const at=entryMs+i*60000,v=tuple?quoteAt(list,expiry,strike,side,at):null;if(goodBook(v)&&at-v.at<=5000)pathFresh++;}
      const hx=[...exclusions];if(!(goodBook(q)&&exitAge<=5000))hx.push('EXIT_TIMESTAMP_PROXIMITY_GT_5S_OR_MISSING');if(pathFresh!==minutes+1)hx.push('ONE_MINUTE_PATH_EVIDENCE_INCOMPLETE');
      horizonRows.push({signalId:s.signalId,kind:s.kind,day:s.day,symbol:s.symbol,minutes,logicalKey:tuple?keyOf(s.symbol,expiry,strike,side):null,entryAt:o.entryAt,exitTargetAt:new Date(end).toISOString(),entryAgeSeconds:age===null?null:age/1000,exitBookAt:q?new Date(q.at).toISOString():null,exitAgeSeconds:exitAge===null?null:exitAge/1000,nominalEndpointPair5s:endpoint5,nominalEndpointPair60s:endpoint60,freshMinuteCheckpoints:pathFresh,requiredMinuteCheckpoints:minutes+1,nominalPathComplete5s:pathFresh===minutes+1,underlyingHorizonMeasured:o.horizons[String(minutes)].status==='MEASURED',certified:false,netPnl:null,netWin:null,exclusions:hx.join(';')});
    }
  }
  const horizonSummary=[];for(const kind of ['SUPERTREND_EMA','ONE_SIDE_TRANSITION'])for(const minutes of[9,18]){const a=horizonRows.filter(x=>x.kind===kind&&x.minutes===minutes);horizonSummary.push({kind,minutes,signals:a.length,nominalPairs5s:a.filter(x=>x.nominalEndpointPair5s).length,nominalPairs60s:a.filter(x=>x.nominalEndpointPair60s).length,nominalCompletePaths5s:a.filter(x=>x.nominalPathComplete5s).length,underlyingMeasured:a.filter(x=>x.underlyingHorizonMeasured).length,certifiedTrades:0,netWinRate:null,netPnl:null});}
  const exclusionCounts={};for(const r of rows)for(const e of r.exclusions.split(';'))exclusionCounts[e]=(exclusionCounts[e]||0)+1;
  const costSummary=[];for(const kind of ['SUPERTREND_EMA','ONE_SIDE_TRANSITION']){const a=costs.filter(c=>c.kind===kind&&c.inWindow);costSummary.push({kind,scope:'Current paper-entry window; valid recorded bid/ask, enough one-lot displayed depth and premium <= capital ceiling; all snapshots remain unverified for availability',signals:a.length,uniqueSnapshotWeighting:'Signal-weighted; overlapping repeated snapshots are not independent',nominalSelectionAgeSeconds:stats(a.map(x=>x.nominalSelectionAgeSeconds)),spreadFloorPct:stats(a.map(x=>x.spreadFloorPct)),repoDefaultHurdlePct:stats(a.map(x=>x.defaultHurdlePct)),parentSuppliedRatesHurdlePct:stats(a.map(x=>x.updatedScenarioHurdlePct)),doubleChargeStressHurdlePct:stats(a.map(x=>x.updatedDoubleChargesHurdlePct))});}
  const signalSymbols=[...new Set(events.map(x=>x.symbol))].sort();
  const unchanged=manifest.map(m=>({...m,unchanged:sha(fs.readFileSync(path.join(ROOT,m.path)))===m.sha256}));
  if(unchanged.some(x=>!x.unchanged))throw new Error('Input/protected-source drift: refuse output publication');
  const report={version:p.version,protocolSha256:sha(fs.readFileSync(path.join(__dirname,'protocol.json'))),scriptSha256:sha(fs.readFileSync(__filename)),status:'NO_CERTIFIED_OPTION_TRADES_NET_WIN_RATE_UNMEASURABLE',days:p.days,scope:'Frozen weekly stock replay; existing GAP+EMA candidate study not substituted',events:events.length,signalSymbols:signalSymbols.length,archiveStats,buckets,horizonSummary,exclusionCounts,costSummary,missingArchiveSymbols:signalSymbols.filter(s=>!allArchiveSymbols.has(s)),malformed,datedLotFinding:'Dated official monthly lot evidence is available separately. Compact archive does not carry securityId/tick or provider/receipt timestamp. Do not treat missing archive IDs as absent dated lot evidence.',timingFinding:'stock-options.js captures now before awaiting chain.getFull. At-or-before joins do not establish as-of availability; all nominal freshness statistics are optimistic timestamp proximity only.',fullFeeStatus:'UNVERIFIED; legacy defaults and parent-supplied updated rates are scenarios, not current-fee certification',netPnl:null,netWinRate:null,profitFactor:null,certifiedTrades:0,limitations:['No tick-path stop/target execution simulation. Fixed-horizon quote coverage only.','Historical snapshots may predate fetch completion; timestamp-only matching can overstate coverage.','No extrapolation of sparse quotes, no midpoint/LTP fills, no switching strike/expiry.','Dated security IDs/tick rules and contemporaneous active subscription/connection evidence were not certified.','Current source/config gate comparison is not proof of historical live settings.','Repeated signals and shared snapshots are dependent; counts are not independent trades.','No risk/portfolio/sizing execution, fee-bill reconciliation or broker fills.','No statement about every possible held data source; this audits frozen replay, dated eligibility and the five chain archives.'],manifest:unchanged};
  fs.mkdirSync(out);
  fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});writeCSV(path.join(out,'signals.csv'),rows);writeCSV(path.join(out,'horizons.csv'),horizonRows);writeCSV(path.join(out,'cost-scenarios.csv'),costs);
  const md=['# Offline stock-option evidence audit','',`Status: ${report.status}`,'',`Frozen cohort: ${events.length} stock observations, ${p.days[0]} through ${p.days.at(-1)}. No active bot changes, provider calls or orders.`,'','## Findings',`- Certified option trades: 0. Net win rate, P&L and profit factor are unavailable, not zero.`,`- Archived chain snapshots: ${archiveStats.reduce((a,x)=>a+x.validSnapshots,0)}; missing signal symbols: ${report.missingArchiveSymbols.join(', ')||'none'}.`,`- Exact contract IDs/tick and confirmed provider/receipt times are not certified. Dated November lot evidence was tested separately.`,`- Entry-window diagnostic: ${p.paperEntryWindow.startIST} <= entry < ${p.paperEntryWindow.lastEntryExclusiveIST} IST. Current-source comparison only.`,'','## Quote proximity (not executable fills)',...horizonSummary.map(x=>`- ${x.kind}, ${x.minutes}m: ${x.nominalPairs5s}/${x.signals} nominal endpoint pairs within 5 seconds; ${x.nominalPairs60s} within 60 seconds; ${x.nominalCompletePaths5s} complete minute-checkpoint paths.`),'','## Conservative cost feasibility','The audit does not calculate historical trade P&L from stale books. It reports only algebraic spread/fee hurdles on recorded one-lot books meeting the current capital/depth gates. Fees are scenarios, not fully verified date-effective bills. A low hurdle does not establish a valid trade.',...costSummary.map(x=>`- ${x.kind}: ${x.signals} signal-weighted recorded books in the current entry window. Median spread-only hurdle ${x.spreadFloorPct.median?.toFixed(3)??'NA'}%; legacy-default break-even bid-rise hurdle ${x.repoDefaultHurdlePct.median?.toFixed(3)??'NA'}%; supplied-rate scenario ${x.parentSuppliedRatesHurdlePct.median?.toFixed(3)??'NA'}%; double-charge stress ${x.doubleChargeStressHurdlePct.median?.toFixed(3)??'NA'}%. These percentages use entry ask as denominator and include the spread already present.`),'','The supplied-rate scenario uses STT 0.15% and exchange+IPFT 0.03553%, from parent-supplied NSE references, not independently verified here. Other rates are repository defaults. No added slippage is estimated; actual total frictions could be higher.','',...p.costScenario.candidateUpdatedRates.sources.map(x=>`- ${x}`),'','## Required next evidence','1. Dated contract master proving exact identity, tick, expiry and lot for selected contracts.','2. Provider/receipt timestamps and sufficiently frequent executable bid/ask/depth, without backfilling unavailable observations.','3. Verified date-effective full broker/exchange charges, then an isolated fixed-protocol net replay.','4. Independent forward/out-of-sample evidence with expectancy and drawdown, not an optimized win-rate target.','','## Reproduce','From the repository root:','node outputs/options-evidence-audit-20261109/audit.test.js','node outputs/options-evidence-audit-20261109/audit.js run-002','Use a fresh run name. Existing runs are never overwritten. Only the new audit folder is written. All listed input/protected-source hashes are checked before publication.','','Full per-signal exclusions: signals.csv. Two fixed horizons per signal: horizons.csv. Descriptive hurdles: cost-scenarios.csv. Hashes and aggregate facts: report.json.',''];
  fs.writeFileSync(path.join(out,'REPORT.md'),md.join('\n'),{flag:'wx'});
  const outManifest=fs.readdirSync(out).map(f=>({file:f,sha256:sha(fs.readFileSync(path.join(out,f))),bytes:fs.statSync(path.join(out,f)).size}));fs.writeFileSync(path.join(out,'output-manifest.json'),JSON.stringify(outManifest,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({out,status:report.status,buckets:report.buckets.ALL,horizonSummary,costSummary,missingArchiveSymbols:report.missingArchiveSymbols,inputAndProtectedHashesMatched:unchanged.length},null,2));
}
module.exports={lastAt,bookOf,goodBook,quoteAt,datedLot,breakEven,stats,keyOf};
if(require.main===module)main(process.argv[2]||'run-001');
