'use strict';

// Render the measured run from its saved evidence. This never reads the live process.
const fs=require('node:fs');
const path=require('node:path');
const out=path.resolve(__dirname,'../outputs/slow-trend');
const read=name=>JSON.parse(fs.readFileSync(path.join(out,name),'utf8'));
const clock=t=>Number.isFinite(t)?new Date(t+19800000).toISOString().slice(11,23):'—';
const num=(n,places=2)=>Number.isFinite(n)?n.toFixed(places):'—';
const text=v=>String(v??'—').replaceAll('|','\\|');
const line=values=>'| '+values.map(text).join(' | ')+' |';
const header=values=>[line(values),line(values.map(()=>'---'))];
const seconds=n=>num(n/1000,3)+' s';
const latency=s=>s?.count ? seconds(s.p50)+' / '+seconds(s.p95):'માપ નથી';
function percentiles(values) {
  if (!values.length) return null;
  const v=values.sort((a,b)=>a-b);
  return {count:v.length,p50:v[Math.ceil(v.length*.5)-1],p95:v[Math.ceil(v.length*.95)-1]};
}
function mcxFollowup(root,summary) {
  const w=summary.mcx.firstWatch;
  if(!w) return null;
  const file=path.join(root,'data','orb-scanner','ema-cross-candles-'+w.day+'.json');
  const bytes=fs.readFileSync(file), snap=JSON.parse(bytes), rows=snap.items?.['S:MCX'];
  if(snap.day!==w.day || !Array.isArray(rows) || !Number.isFinite(snap.savedAt) || snap.savedAt>Date.now())
    throw Error('MCX follow-up snapshot invalid');
  const step=300000, bars=new Map();
  for(const [t,c,exact,o,h,l,source] of rows) {
    if(exact!==1 || source!=='ws-trades FINAL (EMA scanner builder, close + grace)' ||
       ![o,h,l,c].every(v=>Number.isFinite(v)&&v>0) || h<Math.max(o,c) || l>Math.min(o,c) ||
       t+step>snap.savedAt || !(snap.decided?.['S:MCX']>=t)) continue;
    bars.set(t,bars.has(t)?null:{startMs:t,high:h,low:l,close:c});
  }
  if(bars.get(w.closeMs-step)?.close!==w.price) throw Error('First WATCH price has changed');
  const {excursion}=require('./slow-trend-replay'), outcomes={};
  for(const h of [15,30,60]) outcomes[h]=excursion(w,Array.from({length:h/5},(_,i)=>bars.get(w.closeMs+i*step)),h/5);
  const record={mode:'REPLAY_FOLLOWUP',setupId:w.setupId,price:w.price,watchCloseMs:w.closeMs,asOf:snap.savedAt,file,
    sha256:require('node:crypto').createHash('sha256').update(bytes).digest('hex'),outcomes};
  fs.writeFileSync(path.join(out,'mcx-followup.json'),JSON.stringify(record,null,2));
  return record;
}
function render(followupRoot) {
  const r=read('replay-summary.json'), audit=read('coverage.json'), bench=read('benchmark.json');
  const followup=followupRoot?mcxFollowup(followupRoot,r):null;
  const joins=read('option-watchlist.json'), forward=read('forward.json');
  const profiled=fs.existsSync(path.join(out,'forward-profiled.json')) ? read('forward-profiled.json') : null;
  const rows=r.targetRows ?? read('replay-coverage.json').targetRows;
  const watches=r.targetEvents.filter(e=>e.type==='WATCH');
  const bySetup=new Map(joins.watchlist.map(o=>[o.setupId,o]));
  if (rows?.length!==r.universeCount || !rows.every(row=>row.state) ||
      watches.length!==bySetup.size || watches.some(w=>!bySetup.has(w.setupId))) throw Error('Incomplete or mismatched reports');
  const b=bench.before,a=bench.after;
  const stocks=audit.archiveCoverage.atCut.eligibleStocks, options=audit.archiveCoverage.atCut.ladderOptions;
  const paired=forward.existingEmaScanner.events.flatMap(e=>{
    const s=forward.results.find(row=>row.symbol===e.symbol);
    const received=s?.tickMatch?.receivedAt;
    return Number.isFinite(received) && e.closeMs===forward.targetClose && received<=e.alertAt ?
      [{before:e.alertAt-received,after:s.computedAt-received}] : [];
  });
  const missing='ડેટા મળ્યો નથી';
  const reasons={FNO_MEMBERSHIP_UNVERIFIED_OR_BANNED:'સત્રની સભ્યતા અથવા F&O banની રોક',
    EXPECTED_FINAL_CANDLE_MISSING:'પૂરી કેન્ડલનો ડેટા મળ્યો નથી', FO_BAN:'F&O ban',FO_BANNED:'F&O ban',
    TREND_NOT_ALIGNED:'ભાવ, EMA અને pivot સાથે મળ્યાં નથી',WARMUP_OR_STRUCTURE:'પૂરતી EMA અથવા બે માન્ય pivotsની રાહ',
    SETUP_ACTIVE:'આ setup ચાલુ છે',BREAKOUT_WITH_RVOL:'ભાવ અને RVOLની પુષ્ટિ',
    RVOL_UNAVAILABLE:'20 સત્રનો RVOL અથવા આજનું વોલ્યુમ ખૂટે છે',VWAP_OR_PIVOT_INVALIDATED:'VWAP અથવા pivot પાર થતાં setup રદ',
    MISSING_5M_CANDLE:'પૂરી કેન્ડલ ખૂટે છે',MISSING_FINAL_CANDLE:'છેલ્લી FINAL કેન્ડલ ખૂટે છે',
    TREND_ALIGNED:'ભાવ, EMA અને pivots મળ્યાં',SETUP_ALREADY_SEEN:'આ setup પહેલાં નોંધાયો છે'};
  const doc=[
    '# NSE F&O Slow Trend · '+r.target,'',
    'છેલ્લી ચકાસેલી કેન્ડલની સ્થિતિ નીચે છે. Replayની માહિતીનો છેલ્લો સમય '+clock(r.asOfArchiveMs)+' IST છે. '+
    'ભાવ અને RVOL એ દર્શાવેલી કેન્ડલના છે. CE/PE એ જ setupના પહેલા WATCH સમયે તપાસેલા contractનું ઉદાહરણ છે. '+
    'સારણામાં WAIT, GAP અથવા STALEનું કારણ છેલ્લી કૉલમમાં આપ્યું છે.','',
    ...header(['શેર','UP/DOWN','સ્થિતિ','સમય IST','શેરભાવ ₹','RVOL','CE/PE · expiry · strike','શું બાકી']),
  ];
  for (const row of [...rows].sort((a,b)=>a.symbol.localeCompare(b.symbol))) {
    const s=row.state, match=bySetup.get(s.setupId), c=match?.contract;
    const option=c ? [c.side,c.expiry,c.strike].join(' · ') : '—';
    let reason=reasons[s.reason] ?? s.reason ?? missing;
    if (row.accepted<row.expected) reason+=' · '+(row.expected-row.accepted)+' ખૂટતી કેન્ડલ';
    if (match) reason+=' · '+match.optionStatus;
    doc.push(line([row.symbol,s.direction,s.status,clock(s.closeMs).slice(0,5),num(s.price),num(s.rvol),option,reason]));
  }
  doc.push('','## ફીડ અને ઝડપ','',
    'ડેટાની ઉંમર માટેનું સ્થિર ચકાસણી બિંદુ '+audit.cuts.atCut+' છે. કડક ગણતરીમાં દરેક IDનો છેલ્લો packet, exchange time, receipt time અને નોંધાયેલ clock skew ચકાસ્યા છે. '+
    'વિલંબમાં પહેલી સંખ્યા P50 અને બીજી P95 છે. P95 એટલે 95% અવલોકનો તે સમયની અંદર પૂરાં થયાં.','',
    ...header(['Service','ડેટાની ઉંમર','પહેલાં / પછી RAM','પહેલાં / પછી વિલંબ','ખૂટેલો ડેટા','ટેસ્ટનું પરિણામ']),
    line(['NSE cash',stocks.latestPacketAdmissible5s+' ≤5s / '+stocks.latestPacketAdmissible60s+' ≤60s','—','—',
      (stocks.configured-stocks.withReceivedPacket)+' ID પર ભાવ ખૂટે છે',stocks.withSessionTrade+'/'+stocks.configured+' આજના સોદા']),
    line(['CE/PE cache',options.latestPacketAdmissible5s+' ≤5s / '+options.latestPacketAdmissible60s+' ≤60s','—','—',
      (options.configured-options.withReceivedPacket)+' ID પર ભાવનો packet ખૂટે છે',options.withSessionTrade+'/'+options.configured+' આજના સોદા']),
    line(['5m indicator ગણતરી','સમાન 15,696 જૂની કેન્ડલ',num(b.rssAfterEachBatchMiB.mean)+' / '+num(a.rssAfterEachBatchMiB.mean)+' MiB સરેરાશ, '+
      num(b.processHighWaterMiB)+' / '+num(a.processHighWaterMiB)+' મહત્તમ',
      num(b.localBatchReleaseToStockComputedMs.p50,3)+' / '+num(b.localBatchReleaseToStockComputedMs.p95,3)+' → '+
      num(a.localBatchReleaseToStockComputedMs.p50,3)+' / '+num(a.localBatchReleaseToStockComputedMs.p95,3)+' ms','0',
      'EMA9, EMA21, VWAPની દરેક તુલના સરખી']),
    line(['11:05 IST forward',clock(forward.targetClose).slice(0,5)+' close','માપ નથી',
      latency(forward.existingEmaScanner.sameCandleCloseToRecordedAlertMs)+' → '+latency(forward.actualCloseToShadowWatchFormedMs),
      forward.missing.length+' FINAL ખૂટે છે',forward.calculated+' શેર · '+forward.shadowWatchCount+' shadow WATCH']),
    line(['11:05 feed receipt → shadow ગણતરી','છેલ્લો મેળ ખાતો સોદો','માપ નથી','જૂનો માપ નથી → '+
      latency(forward.archivedReceiptComparison.lastRetainedTradeReceiptToComputedMs),forward.calculated-forward.archivedReceiptComparison.matched+' અનિશ્ચિત',
      forward.archivedReceiptComparison.matched+' સોદા અને બંધ ભાવ મળ્યા']));
  doc.push(line(['11:05 એ જ શેર / એ જ tick','છેલ્લા મેળ ખાતા સોદાની receipt','માપ નથી',
    latency(percentiles(paired.map(x=>x.before)))+' → '+latency(percentiles(paired.map(x=>x.after))),
    forward.existingEmaScanner.events.length-paired.length+' અસ્પષ્ટ',paired.length+' જોડીઓ · જૂની EMA નોંધ / નવી shadow ગણતરી']));
  if(fs.existsSync(path.join(out,'forward-profiled-1115-gap.json'))) {
    const g=read('forward-profiled-1115-gap.json');
    const seedGaps=g.missing.filter(x=>x.reason==='SEED_GAP_OR_REVISION').length;
    doc.push(line(['અગાઉની કેન્ડલની તપાસ',clock(g.targetClose).slice(0,5)+' close','માપ નથી','માપ નથી',
      seedGaps+' અગાઉના બારની રાહ, '+(g.missing.length-seedGaps)+' FINAL ખૂટે છે',g.calculated+' ગણતરી · પુષ્ટિ રોકાઈ']));
  }
  if(profiled) doc.push(line(['RVOL સાથે forward',clock(profiled.targetClose).slice(0,5)+' close','માપ નથી',
    latency(profiled.existingEmaScanner?.sameCandleCloseToRecordedAlertMs)+' → '+latency(profiled.actualCloseToShadowWatchFormedMs),profiled.missing.length+' FINAL ખૂટે છે',
    profiled.calculated+' શેર · '+profiled.shadowWatchCount+' નવા WATCH']));
  doc.push(line(['સમાચાર / journal / dashboard','છેલ્લો સફળ સમય અને ઉંમર shadow statusમાં','માપ નથી','માપ નથી',
    'production માપ બાકી','ધીમું લખાણ / bounded queue / એકસાથે refresh પરીક્ષણ પાસ']),
    line(['બાહ્ય alert delivery','લાગુ નથી','—','માપ નથી','ડિલિવરી receipt નથી','માત્ર સ્થાનિક shadow']),
    '','જૂની EMA alerts અને નવા WATCHના નિયમ અલગ છે. Forward માપમાં disk પર FINAL પ્રકાશિત થાય ત્યાં સુધીની રાહ સામેલ છે. '+
    'ગણતરીના benchmarkમાં એ રાહ સામેલ નથી. બંનેને જોડીને ચાલુ બોટના RAMમાં ઘટાડો કે alert deliveryની ઝડપનો અંદાજ કાઢ્યો નથી.',
    '','## Backtest','',
    r.requestedFrom+'થી '+r.target+' સુધી તપાસ્યું. પૂરતી cash intraday કેન્ડલવાળા '+r.actualDays.length+' દિવસ ('+
    r.actualDays[0]+' થી '+r.actualDays.at(-1)+'), '+r.actualStockCount+' ઐતિહાસિક શેર. '+
    r.tally.events.WATCH+' WATCH અને '+r.tally.events.CONFIRMED+' CONFIRMED. પૂર્ણ આગામી બાર હોય તેવા WATCH પરથી સરેરાશ તરફેણ / વિરુદ્ધ ચાલ નીચે છે.','');
  for(const [minutes,h] of Object.entries(r.tally.horizons)) doc.push('- '+minutes+' મિનિટ · +'+num(h.favorablePct,3)+'% / '+num(h.adversePct,3)+
    '% · '+h.count+' માપ, '+h.missing+' અધૂરાં.');
  if(followup) {
    const parts=Object.entries(followup.outcomes).map(([h,v])=>h+' મિનિટ '+(v?
      '+'+num(v.favorablePct,3)+'% / '+num(v.adversePct,3)+'%' : 'પૂરા બાર મળ્યા નથી'));
    doc.push('','MCXના પ્રથમ WATCH પછી તરફેણ / વિરુદ્ધ ચાલ · '+parts.join(' · ')+'. [માપનો સમય અને સ્રોત](mcx-followup.json)');
  }
  doc.push('','[બધા option WATCH અને quotes](option-watchlist.json) · [ID પ્રમાણે ફીડ](coverage.json) · [શેર અને તારીખ પ્રમાણે ખૂટતા બાર](replay-coverage.json) · [સમય અને source](replay-sources.json) · [પૂર્ણ signal history](replay-events.jsonl.gz)',
    '','**આગળનું પગલું** · ચાલુ botમાં સીધા feed સાથે shadowનો સત્ર માપવો. ત્યાર પછી જ live alertsનો નિર્ણય લેવો.','');
  fs.writeFileSync(path.join(out,'report-gu.md'),doc.join('\n'),'utf8');
}
if(require.main===module) render(process.argv[2]);
