'use strict';

// Offline shadow replay. The data root can be the active bot's directory, read only.
// Run: node tools/slow-trend-replay.js DATA_ROOT YYYY-MM-DD [OUTPUT_DIR]
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { SlowTrendEngine, buildRvolProfile } = require('../slow-trend/engine');
const calendar = require('../market-calendar');
const { unzipFirst } = require('../expiry-roll');

const MIN = 60_000, STEP = 5 * MIN, DAY = 86_400_000;
const ROOT = path.resolve(__dirname, '..');
const openMs = day => Date.parse(day + 'T09:15:00+05:30');
const dateOf = t => new Date(t + 330 * MIN).toISOString().slice(0, 10);
const fileNames = dir => fs.existsSync(dir) ? fs.readdirSync(dir) : [];
const iso = v => new Date(v).toISOString();
const digest = b => crypto.createHash('sha256').update(b).digest('hex');
const json = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const stem = symbol => symbol.replace(/[^A-Za-z0-9_-]/g, '_');
function validRow(row) {
  if (!Array.isArray(row)) return false;
  const [t,o,h,l,c,v] = row;
  return Number.isSafeInteger(t) && t > 0 && t % MIN === 0 && [o,h,l,c].every(x => Number.isFinite(x) && x > 0) &&
    l <= Math.min(o,c) && h >= Math.max(o,c) && (v === null || (Number.isSafeInteger(v) && v >= 0));
}

function insertMinute(map, row, count) {
  if (!validRow(row)) { count.invalid++; return; }
  const t = row[0];
  if (!map.has(t)) { map.set(t, row); return; }
  const prior = map.get(t);
  if (!prior) return;
  if (prior.slice(1,6).some((v,i) => v !== row[i+1])) {
    count.conflicts++; map.set(t, null);
  } else count.duplicates++;
}

function fiveMinutes(minutes, t) {
  const rows = Array.from({length: 5}, (_, i) => minutes.get(t + i * MIN));
  if (rows.some(x => !x)) return null;
  return {startMs:t, open:rows[0][1], high:Math.max(...rows.map(x => x[2])), low:Math.min(...rows.map(x => x[3])),
    close:rows[4][4], volume:rows.every(x => x[5] !== null) ? rows.reduce((n,x) => n+x[5],0) : null, complete:true};
}

function excursion(watch, future, steps) {
  if (future.length !== steps || future.some((b,i) => !b || b.startMs !== watch.closeMs + i * STEP)) return null;
  const hi = Math.max(watch.price, ...future.map(b=>b.high));
  const lo = Math.min(watch.price, ...future.map(b=>b.low));
  const signed = price => (watch.direction === 'UP' ? 1 : -1) * (price / watch.price - 1) * 100;
  return { favorablePct:Math.max(signed(hi),signed(lo)), adversePct:Math.min(signed(hi),signed(lo)),
    closePct:signed(future.at(-1).close) };
}

function dateIndex(root, end) {
  const bhavFolder = path.join(root,'bt-data/bhav-equity');
  const eod = new Map();
  for (const name of fileNames(bhavFolder)) {
    const m = /^eq-(\d{4})(\d{2})(\d{2})\.csv\.gz$/.exec(name);
    if (m) eod.set(m.slice(1).join('-'),path.join(bhavFolder,name));
  }
  const monthsBack = new Date(end+'T00:00:00Z'); monthsBack.setUTCFullYear(monthsBack.getUTCFullYear()-12);
  const requestedFrom = monthsBack.toISOString().slice(0,10);
  const regularAudit=path.join(root,'data-s3/e13-store-v2/bars1m/NIFTY');
  const archiveDays=fileNames(regularAudit).filter(n=>/^\d{4}-\d\d-\d\d\.json$/.test(n)).sort();
  const observedFrom=archiveDays[0]?.slice(0,10) || '2026-01-01';
  const dailyOnly = [...eod.keys()].filter(d => d>=requestedFrom && d<observedFrom).sort();
  const unknownCalendar = [];
  const dates = [];
  const cal = calendar.create(json(path.join(root,'config/market-holidays.json')));
  for (let t=Date.parse(observedFrom+'T12:00:00+05:30'); dateOf(t)<=end; t+=DAY) {
    const day = dateOf(t), session = cal.sessionAt(t, {segment:'NSE_CASH',cashClass:'CAS'});
    let slots;
    if (day<'2026-01-01') {
      // Independent exchange-day archive, S3's >=100-stock regular-session screen and
      // a completely populated 09:15–15:29 minute grid on the market benchmark.
      const bench=path.join(regularAudit,day+'.json');
      const dow=new Date(t).getUTCDay();
      const opening=openMs(day);
      const records=fs.existsSync(bench)?json(bench).filter(r=>r.t>=opening && r.t<opening+375*MIN):[];
      if (!eod.has(day) || dow===0 || dow===6 || records.length!==375 ||
          !records.every((r,i)=>r.t===openMs(day)+i*MIN)) {
        if(eod.has(day))unknownCalendar.push(day);
        continue;
      }
      slots=75;
    } else {
      if (!session.timingsKnown || !session.tradingDay || session.special || session.openMin!==555) continue;
      slots=(session.closeMin-session.openMin)/5;
    }
    if (![72,75].includes(slots)) continue;
    const members = new Map();
    if (eod.has(day)) {
      const lines = zlib.gunzipSync(fs.readFileSync(eod.get(day))).toString('utf8').trim().split(/\r?\n/);
      const h = lines.shift().split(','), s=h.indexOf('sym'), d=h.indexOf('date'), exp=h.indexOf('futNearExp');
      if (s<0 || d<0 || exp<0) throw Error('Unexpected bhavcopy schema '+day);
      for (const line of lines) {
        const row=line.split(',');
        if (row[d]===day && row[exp]>=day) members.set(row[s],row[exp]);
      }
    }
    // The front future can expire today while next month's contract remains listed.
    // Supplement its expiry from the matching dated original NSE F&O file.
    const zipName='BhavCopy_NSE_FO_0_0_0_'+day.replaceAll('-','')+'_F_0000.csv.zip';
    const zipFile=['data-s3/e13-store-v2/bhav','data/oneside-store/bhav','data-s3/lake/raw/fo/'+day.slice(0,4)]
      .map(dir=>path.join(root,dir,zipName)).find(f=>fs.existsSync(f));
    const listedStockDerivatives=new Set();
    if (zipFile) {
      const lines=unzipFirst(fs.readFileSync(zipFile)).toString('utf8').split(/\r?\n/);
      const head=lines[0].replace(/^\uFEFF/,'').split(','), dt=head.indexOf('TradDt'),sym=head.indexOf('TckrSymb'),
        kind=head.indexOf('FinInstrmTp'),xp=head.indexOf('XpryDt');
      if ([dt,sym,kind,xp].includes(-1)) throw Error('Unexpected NSE F&O schema '+zipName);
      for(const line of lines) if(line.includes(',STF,') || line.includes(',STO,')) {
        const c=line.split(',');
        if(c[dt]!==day || c[xp]<day || !['STF','STO'].includes(c[kind])) continue;
        listedStockDerivatives.add(c[sym]);
        if(c[kind]==='STF' && c[xp]>(members.get(c[sym])||'')) members.set(c[sym],c[xp]);
      }
    }
    const snapFile=path.join(root,'data/fo-eligibility',day+'.json');
    const snap=fs.existsSync(snapFile)?json(snapFile):null;
    const snapshot=snap && snap.day===day && dateOf(Date.parse(snap.fetchedAt))===day && snap.symbols &&
      typeof snap.source?.lots==='string' && snap.banDateMatchesDay===true && snap.banDate===day && Array.isArray(snap.banned)
      ? {at:Date.parse(snap.fetchedAt),members:new Set(Object.keys(snap.symbols)),banned:new Set(snap.banned)}:null;
    dates.push({day,slots,open:openMs(day),snapshot,eod:members,listedStockDerivatives});
  }
  const previousDay=[...eod.keys()].filter(d=>d<observedFrom).sort().at(-1);
  const prehistory=new Map();
  if (previousDay && openMs(observedFrom)-openMs(previousDay)<=3*DAY) {
    const lines=zlib.gunzipSync(fs.readFileSync(eod.get(previousDay))).toString('utf8').trim().split(/\r?\n/);
    const h=lines.shift().split(',');
    for (const line of lines) {
      const r=line.split(',');
      if (r[h.indexOf('date')]===previousDay) prehistory.set(r[h.indexOf('sym')],r[h.indexOf('futNearExp')]);
    }
  }
  return {dates,requestedFrom,dailyOnly,unknownCalendar,preceding:{day:previousDay,eod:prehistory}};
}

function allowedAt(symbol, session, previous, t) {
  const s = session.snapshot;
  if (s && t>=s.at) return s.members.has(symbol) && !s.banned.has(symbol);
  // Only a prior close's listed and still-unexpired future can establish membership intraday.
  // Do not promote today's post-close bhavcopy to a morning observation.
  return !!previous && (previous.eod.get(symbol) || '') >= session.day;
}

function cashSpan(symbol, session, previous, minutes) {
  if (session.slots === 75 || session.eod.has(symbol) || session.snapshot?.members.has(symbol) || session.listedStockDerivatives.has(symbol))
    return {slots:session.slots,known:true};
  // At a listing change a stock may have been NON_CAS yesterday and CAS today.
  // Infer NON_CAS only from a complete dated F&O archive with no listing plus
  // observed cash trading in each minute of the additional continuous 15 minutes.
  const nonCas = session.listedStockDerivatives.size>0 && Array.from({length:15},(_,i)=>minutes.get(session.open+(360+i)*MIN))
    .every(row=>row && row[5]>0);
  if (nonCas) return {slots:75,known:true};
  return {slots:session.slots,known:(previous?.eod.get(symbol) || '')>=session.day};
}

function loadFinals(root, target, paths) {
  const dir=path.join(root,'data/orb-scanner'), bySymbol=new Map(), sourceFiles=[];
  let targetStocks={}, capturedAt=null;
  for (const name of fileNames(dir).filter(n=>/^ema-cross-candles-\d{4}-\d\d-\d\d\.json$/.test(n)).sort()) {
    const day=name.slice(18,28);
    if (day>target) continue;
    const raw=fs.readFileSync(path.join(dir,name)), doc=JSON.parse(raw);
    if (doc.day!==day || !doc.items || !Number.isFinite(doc.savedAt)) throw Error('Invalid final archive '+name);
    sourceFiles.push({name,day,sha256:digest(raw),savedAt:doc.savedAt});
    for (const [key, rows] of Object.entries(doc.items)) {
      if (!key.startsWith('S:') || !Array.isArray(rows)) continue;
      const symbol=key.slice(2);
      if (!bySymbol.has(symbol)) bySymbol.set(symbol,new Map());
      const map=bySymbol.get(symbol);
      if (day===target) targetStocks[symbol]=[];
      for (const r of rows) {
        const [t,c,exact,o,h,l,provider,v]=r;
        // Archive-only REST FINAL drops the builder's partial-minute flag. Use the underlying
        // five minutes for those rows; WS FINAL proves coverage (including explicit no-trade).
        if (exact!==1 || provider!=='ws-trades FINAL (EMA scanner builder, close + grace)' ||
          dateOf(t)!==day || t+STEP>doc.savedAt || !validRow([t,o,h,l,c,v])) continue;
        const bar={startMs:t,open:o,high:h,low:l,close:c,volume:v,complete:true};
        if (map.has(t)) {
          const existing=map.get(t);
          if (!existing || ['open','high','low','close','volume'].some(k=>existing[k]!==bar[k])) map.set(t,null);
        } else map.set(t,bar);
        if (day===target) targetStocks[symbol].push(r);
      }
    }
    if (day===target) capturedAt=doc.savedAt;
  }
  if (capturedAt) fs.writeFileSync(paths('replay-target-input.json'),JSON.stringify({
    day:target,savedAt:capturedAt,source:sourceFiles.at(-1),columns:['startMs','close','exact','open','high','low','source','volume'],stocks:targetStocks
  }));
  return {bySymbol,capturedAt,sourceFiles};
}

function minuteFiles(root, secondary, symbol, securityId, oneSide) {
  const files=[], add=(filepath,format)=>{if(fs.existsSync(filepath)) files.push([filepath,format]);};
  add(path.join(root,'bt-data/ema-st-12m',symbol+'.json.gz'),'year');
  const e14=path.join(root,'data-s3/e14/m1',symbol);
  for (const f of fileNames(e14).filter(f=>f.endsWith('.json.gz'))) add(path.join(e14,f),'e14');
  const stockDir=path.join(root,'bt-data/stock-paper-1m-20261020/cache',symbol);
  for (const year of fileNames(stockDir).filter(d=>/^\d{4}$/.test(d)))
    for (const f of fileNames(path.join(stockDir,year)).filter(f=>f.includes('_EQ_') && f.endsWith('.json.gz')))
      add(path.join(stockDir,year,f),'backfill');
  add(path.join(root,'bt-data/od-forward-1min',stem(symbol)+'.json.gz'),'forward');
  for (const f of oneSide.get(stem(symbol)) || []) add(path.join(root,'bt-data/one-side-1m',f),'oneSide');
  add(path.join(root,'data/ema-scanner/warm',stem(symbol)+'.1m.json'),'warm');
  if (secondary!==root) add(path.join(secondary,'data/ema-scanner/warm',stem(symbol)+'.1m.json'),'warm');
  if (securityId) add(path.join(root,'data/orb-scanner/warm','stock-'+securityId+'.json'),'orbWarm');
  add(path.join(root,'data/early915/m1',symbol+'.json'),'early915');
  return files;
}

function minutesFor(files, symbol, counts, manifest) {
  const map=new Map();
  for (const [file,kind] of files) {
    const buf=fs.readFileSync(file);
    const input={symbol,file,sha256:digest(buf),kind};
    manifest.push(input);
    const beforeInvalid=counts.invalid;
    const j=JSON.parse(file.endsWith('.gz')?zlib.gunzipSync(buf):buf);
    const ingest=row=>insertMinute(map,row,counts);
    if (kind==='year') j.forEach(ingest);
    if (kind==='forward' && j.sym===symbol && j.source==='dhan-history.intraday 1m')
      j.bars.forEach(r=>ingest([r.ts,r.open,r.high,r.low,r.close,r.volume]));
    if (kind==='oneSide' && j.sym===symbol && j.vendor==='dhan' && j.kind==='OFFICIAL_1M') j.rows.forEach(ingest);
    if (kind==='warm' && j.key===symbol && j.v===2 && j.vendor==='dhan') j.rows.forEach(ingest);
    if (kind==='orbWarm' && j.v===1) j.rows.forEach(ingest);
    if (kind==='e14' && j.kind==='m1' && j.sym===symbol && j.interval==='1' && j.bars===j.t.length)
      j.t.forEach((t,i)=>ingest([t*1000,j.o[i],j.h[i],j.l[i],j.c[i],j.v[i]]));
    if (kind==='early915' && j.v===1 && j.symbol===symbol)
      j.bars.forEach(r=>ingest([r.t,r.o,r.h,r.l,r.c,r.v]));
    if (kind==='backfill' && j.request?.symbol===symbol && j.request.kind==='stock' && j.source==='Dhan Data API' &&
      Number(j.interval)===1 && j.status==='DATA' && j.timestampUnit==='seconds')
      j.t.forEach((t,i)=>ingest([t*1000,j.o[i],j.h[i],j.l[i],j.c[i],j.v[i]]));
    input.invalidRows=counts.invalid-beforeInvalid;
  }
  return map;
}

function tickEvidence(root, target, securityId) {
  const dir=path.join(root,'data/ticks',target), threshold=3741.4, start=openMs(target);
  let touch=null,exact=null,files=[],earliest=null;
  for (const name of fileNames(dir).filter(f=>/^NSE_EQ-\d\d(?:-p\d+)?\.jsonl\.gz$/.test(f)).sort()) {
    const raw=fs.readFileSync(path.join(dir,name));
    // Current hour may have an open final gzip member. Only completed JSON lines are evidence.
    const lines=zlib.gunzipSync(raw,{finishFlush:zlib.constants.Z_SYNC_FLUSH}).toString('ascii').split('\n');
    lines.pop();
    files.push({name,bytes:raw.length,sha256:digest(raw)});
    for (const line of lines) {
      if (!line.includes('"id":'+Number(securityId)+',')) continue;
      const row=JSON.parse(line);
      if (Number(row.id)!==Number(securityId) || !Number.isFinite(row.t) || !Number.isFinite(row.r) ||
          row.t<start || dateOf(row.t)!==target || !(row.ltp>0)) continue;
      if (earliest===null || row.t<earliest) earliest=row.t;
      if (row.ltp>=threshold && (!touch || row.t<touch.t || (row.t===touch.t && row.r<touch.r))) touch=row;
      if (row.ltp===threshold && (!exact || row.t<exact.t || (row.t===exact.t && row.r<exact.r))) exact=row;
    }
  }
  return {threshold,firstRetainedTradeMs:earliest,firstRetainedAtOrAbove:touch,firstRetainedExact:exact,files};
}

function run({root,target,out}) {
  fs.mkdirSync(out,{recursive:true});
  const latestFile=path.join(root,'data/fo-eligibility',target+'.json');
  const targetSnapshot=fs.existsSync(latestFile)?json(latestFile):null;
  const universe=targetSnapshot?.symbols?Object.keys(targetSnapshot.symbols):[];
  if (!universe.length || targetSnapshot.day!==target) throw Error('No dated stock universe '+target);
  const mapping=json(path.join(root,'data/dhan/instrument-map.json')).map;
  const index=dateIndex(root,target), {dates}=index;
  const endIndex=dates.findIndex(d=>d.day===target);
  if (endIndex<0) throw Error('Target is outside supported regular CASH calendar');
  const pending=new Map(), id=crypto.randomUUID();
  function stage(name) {
    const file=path.join(out,name+'.'+id+'.pending');
    pending.set(name,file); return file;
  }
  const finals=loadFinals(root,target,stage);
  const symbols=[...new Set([...universe,...fileNames(path.join(root,'bt-data/stock-paper-1m-20261020/cache')),
    ...fileNames(path.join(root,'data-s3/e14/m1')),
    ...fileNames(path.join(root,'bt-data/ema-st-12m')).filter(x=>x.endsWith('.json.gz')).map(x=>x.slice(0,-8))])].sort();
  const oneSide=new Map();
  for (const f of fileNames(path.join(root,'bt-data/one-side-1m')).filter(f=>f.endsWith('.json.gz'))) {
    const name=f.split('__')[0]; if (!oneSide.has(name)) oneSide.set(name,[]); oneSide.get(name).push(f);
  }
  const inputFiles=[], targetRows=[], coverage={}, profiles={}, mcxDay=[], targetEvents=[];
  const touches=tickEvidence(root,target,mapping.MCX?.equity?.securityId);
  const tally={uniqueMinutes:0,invalid:0,duplicates:0,conflicts:0,finalDisagreements:0,minuteBars:0,heldFinalBars:0,
    expectedBars:0,missingBars:0,processedBars:0,symbolDaysWithBars:0,completeEligibleDays:0,withProfile:0,daysWithWatches:0,
    signalCoverageBars:0,kitSupplementBars:0,
    events:{},horizons:Object.fromEntries([15,30,60].map(h=>[h,{count:0,missing:0,favorablePct:0,adversePct:0,closePct:0}]))};
  const profilesDays=dates.slice(endIndex-20,endIndex).map(d=>d.day);
  const startByStock={}, actualStocks=[], desired=new Set(universe);
  const dayCoverage=new Set(), eventPath=stage('replay-events.jsonl.gz');
  const fd=fs.openSync(eventPath,'w');
  try { for (const symbol of symbols) {
    const minutes=minutesFor(minuteFiles(root,ROOT,symbol,mapping[symbol]?.equity?.securityId,oneSide),symbol,tally,inputFiles);
    tally.uniqueMinutes+=minutes.size;
    let first=Infinity,last=-Infinity;
    for (const [t,r] of minutes) if (r) {first=Math.min(first,t);last=Math.max(last,t);}
    const held=finals.bySymbol.get(symbol) || new Map();
    const kit=new Map();
    const kitFile=path.join(root,'data/oneside-store/bars1m',symbol,target+'.json');
    if (fs.existsSync(kitFile)) {
      const raw=fs.readFileSync(kitFile);
      inputFiles.push({symbol,file:kitFile,sha256:digest(raw),kind:'target held final minutes, positive volume only'});
      for (const r of JSON.parse(raw)) {
        const row=[r.t,r.o,r.h,r.l,r.c,r.v];
        // Its writer replaces unavailable volume and no-trade placeholders with zero.
        // Positive-volume real FINALs can supplement only otherwise missing 5m candles.
        if (r.v>0 && dateOf(r.t)===target && validRow(row)) insertMinute(kit,row,tally);
      }
    }
    for (const t of kit.keys()) {first=Math.min(first,t);last=Math.max(last,t);}
    for (const [t,r] of held) if (r) {first=Math.min(first,t);last=Math.max(last,t);}
    startByStock[symbol]=Number.isFinite(first)?{first:dateOf(first),last:dateOf(last)}:null;
    const eng=new SlowTrendEngine(symbol), prior20=new Map(), events=[];
    const missingDays=[], partial={}, blocked=[], markouts=tally.horizons;
    let count=0;
    for (let i=0;i<dates.length;i++) {
      const session=dates[i], {day,open}=session, previous=dates[i-1] || index.preceding, expectedDays=dates.slice(Math.max(0,i-20),i).map(d=>d.day);
      const span=cashSpan(symbol,session,previous,minutes), slots=span.slots;
      const expected=day===target && finals.capturedAt ? Math.max(0,Math.min(slots,Math.floor((finals.capturedAt-open)/STEP))) : slots;
      const eligibleDay=allowedAt(symbol,session,previous,open + Math.max(expected,1)*STEP);
      const eligibleSome=eligibleDay || allowedAt(symbol,session,previous,open);
      const rowBars=Array(expected).fill(null), missing=[], eventsHere=[];
      let lastEvaluation=null;
      const potential=first<open+expected*STEP && last>=open;
      if (potential) {
        for (let j=0;j<expected;j++) {
          const t=open+j*STEP, archive=held.get(t), authoritative=fiveMinutes(minutes,t);
          const hasConflict=Array.from({length:5},(_,k)=>minutes.get(t+k*MIN)).includes(null);
          if (authoritative && archive && ['open','high','low','close','volume'].some(k=>authoritative[k]!==archive[k])) tally.finalDisagreements++;
          const original=day===target ? archive : null;
          const fallback=day===target && !archive && !authoritative ? fiveMinutes(kit,t):null;
          const chosen=hasConflict?null:(original || authoritative || archive || fallback);
          if (chosen) {
            rowBars[j]=chosen;
            if(chosen===authoritative)tally.minuteBars++;
            else if(chosen===fallback)tally.kitSupplementBars++;
            else tally.heldFinalBars++;
          }
        }
      }
      const accepted=rowBars.filter(Boolean).length;
      if (accepted && eligibleSome) {dayCoverage.add(day);count+=accepted;tally.symbolDaysWithBars++;tally.signalCoverageBars+=accepted;}
      const profile=expectedDays.length===20 && expectedDays.every(d=>prior20.has(d)) ?
        buildRvolProfile(symbol,expectedDays.map(d=>prior20.get(d)),expectedDays):null;
      if (profile && day===target && desired.has(symbol)) profiles[symbol]=profile;
      if (eligibleSome) {
        tally.expectedBars+=expected;
        tally.missingBars+=expected-accepted;
        if (profile && accepted) tally.withProfile++;
        if (!accepted) missingDays.push(day);
      } else if(potential) blocked.push(day);
      // Keep stock price history and regular cash volume independent of the F&O observation gate.
      {
        for (let j=0;j<expected;j++) {
          const b=rowBars[j], t=open+(j+1)*STEP;
          if (!b) {missing.push(j);continue;}
          const result=eng.onBar(b,{normalSession:true,sessionBars:slots,priorSessionDay:previous?.day,rvolProfile:profile,asOfMs:t});
          if (eligibleSome && result.status!=='GAP') tally.processedBars++;
          const eligible=allowedAt(symbol,session,previous,t);
          if (symbol==='MCX' && day===target)
            mcxDay.push({closeMs:t,price:b.close,high:b.high,low:b.low,status:result.status,reason:result.reason,
              rvol:result.rvol,vwap:result.vwap,source:held.get(b.startMs)===b?'held FINAL 5m':'held 5x1m'});
          // A transition before eligibility was known stays hidden for its entire setup.
          if (result.event?.type==='WATCH' && eligible) eventsHere.push(result.event.setupId);
          if (day===target) {
            const active=eng.active && eventsHere.includes(eng.active.id) && eligible ? eng.active : null;
            const quality=['GAP','STALE','LATE'].includes(result.status);
            lastEvaluation={closeMs:t,price:b.close,eligible,direction:active?.direction ?? null,
              status:eligible?(quality?result.status:(active?.status ?? 'WAIT')):'WAIT',
              reason:eligible?result.reason:'FNO_MEMBERSHIP_UNVERIFIED_OR_BANNED',rvol:result.rvol,
              setupId:active?.id ?? null,firstWatchCloseMs:active?.firstWatchCloseMs ?? null};
          }
          if (result.event && eligible && eventsHere.includes(result.event.setupId)) {
            const event={...result.event}; delete event.observedMs;
            event.replay=true;
            if (event.type==='WATCH') {
              event.outcomes={};
              for (const [h,total] of Object.entries(markouts)) {
                const n=Number(h)/5;
                const m=excursion(event,rowBars.slice(j+1,j+1+n),n);
                event.outcomes[h]=m;
                if (m) {total.count++;for(const k of Object.keys(m))total[k]+=m[k];}else total.missing++;
              }
            }
            tally.events[event.type]=(tally.events[event.type] || 0)+1; events.push(event);
            if (day===target) targetEvents.push(event);
          }
        }
        if (eligibleSome && accepted>0 && missing.length) partial[day]=missing;
        if (accepted && !missing.length && expected===slots){
          if(eligibleSome) tally.completeEligibleDays++;
          if (span.known && rowBars.every(b=>Number.isSafeInteger(b.volume))) prior20.set(day,{
            day,symbol,sessionBars:slots,normalSession:true,volumes:rowBars.map(b=>b.volume)
          });
        }
        if (eventsHere.length) tally.daysWithWatches++;
      }
      for (const d of prior20.keys()) if (d<expectedDays[0]) prior20.delete(d);
      if (day===target && desired.has(symbol)) {
        const dueCloseMs=open+expected*STEP;
        const state=lastEvaluation?.closeMs===dueCloseMs ? lastEvaluation :
          {closeMs:null,price:null,eligible:eligibleDay,direction:null,status:expected?'GAP':'WAIT',
            reason:expected?'EXPECTED_FINAL_CANDLE_MISSING':'FIRST_CANDLE_NOT_CLOSED',rvol:null,setupId:null,firstWatchCloseMs:null};
        targetRows.push({symbol,expected,accepted,profile:!!profile,snapshotEligible:eligibleDay,
          latest:rowBars.findLast(b=>b)?.close ?? null,missing:eligibleSome?missing:[],dueCloseMs,lastEvaluation,state});
      }
    }
    if (count) actualStocks.push(symbol);
    coverage[symbol]={acceptedFiveMinuteBars:count,missingEligibleDays:missingDays,missingSlotsByPartialDay:partial,
      dateRangeWithHeldFiles:startByStock[symbol],membershipUnavailableOrBannedDays:blocked};
    if (events.length) fs.writeSync(fd,zlib.gzipSync(events.map(e=>JSON.stringify(e)+'\n').join('')));
  }} finally {fs.closeSync(fd);}
  for (const h of Object.values(tally.horizons)) for (const k of ['favorablePct','adversePct','closePct']) h[k]=h.count?h[k]/h.count:null;
  const output=(name,obj)=>fs.writeFileSync(stage(name),JSON.stringify(obj,null,2)+'\n');
  output('replay-profiles.json',{day:target,priorSessionDay:dates[endIndex-1]?.day,expectedDays:profilesDays,profiles});
  output('replay-coverage.json',{requestedFrom:index.requestedFrom,through:target,
    dailyBhavcopyOnlyDates:index.dailyOnly,excludedUnverifiedOrSpecialPre2026Dates:index.unknownCalendar,
    normalSessions:dates.map(d=>d.day),bySymbol:coverage,sessionSlotZero:'09:15 IST',slotMinutes:5,targetRows});
  output('replay-sources.json',{root,secondaryWarmRoot:ROOT,files:inputFiles,finals:finals.sourceFiles,
    notes:['Paired authoritative minute conflicts are quarantined. For historical days a complete authoritative five-minute aggregate outranks archived WS finals. The target-day replay prioritizes the recorded primary WS FINAL five-minute candle. Exchange-minute archive-only FINALs omit the original minute gap flag and are excluded.',
      'Membership uses a dated NSE lot/ban snapshot after its fetch or the prior regular session’s unexpired F&O bhavcopy. Ban unknown before a dated ban snapshot; shadow stock observation only.',
      '2026 calendar uses dated stock derivative listing for CAS. Prior non-CAS sessions require no stock future in the full dated NSE roster and actual positive-volume cash trading in all 15 additional minutes. Prior 2025 sessions use dated EOD archive plus the S3 regular-day screen and a full 375-minute NIFTY grid (observed historical hours).',
      'Historical F&O equity minute archive cohort includes held research universe and target constituents. Constituents without minute history cannot contribute.',
      'Complete 15/30/60-minute excursions only, measured from the WATCH close against subsequent highs/lows. Positive=favorable; negative=adverse. No fill prices, costs, option returns, or delivery times.']});
  const actualDays=[...dayCoverage].sort();
  const mcxEvents=targetEvents.filter(e=>e.symbol==='MCX');
  const summary={target,asOfArchiveMs:finals.capturedAt,requestedFrom:index.requestedFrom,asOfArchiveUtc:finals.capturedAt?iso(finals.capturedAt):null,
    actualDays,actualStockCount:actualStocks.length,actualStocks,universeCount:universe.length,checkedSymbols:symbols.length,
    targetStockRowsWithBars:targetRows.filter(r=>r.accepted).length,targetFullThroughCutoff:targetRows.filter(r=>r.expected>0 && r.accepted===r.expected).length,
    targetMissing:targetRows.filter(r=>!r.accepted).map(r=>r.symbol),targetProfileCount:Object.keys(profiles).length,tally,
    mcx:{firstWatch:mcxEvents.find(e=>e.type==='WATCH') || null,firstTouch:touches,events:mcxEvents,closedCandles:mcxDay},targetRows,
    targetEvents:targetEvents.sort((a,b)=>a.closeMs-b.closeMs||a.symbol.localeCompare(b.symbol))};
  summary.runId=id;
  summary.artifactSha256=Object.fromEntries([...pending].map(([name,file])=>[name,digest(fs.readFileSync(file))]));
  output('replay-summary.json',summary);
  // Each previous complete file remains readable until replacement. A summary is published last,
  // with all member hashes so a reader can detect a publication race across multiple files.
  for (const [name,file] of pending) fs.renameSync(file,path.join(out,name));
  return summary;
}

if (require.main===module) {
  const [dataRoot,target,output]=process.argv.slice(2);
  if (!dataRoot || !/^\d{4}-\d\d-\d\d$/.test(target || '')) throw Error('Usage: node tools/slow-trend-replay.js DATA_ROOT YYYY-MM-DD [OUTPUT_DIR]');
  const s=run({root:path.resolve(dataRoot),target,out:path.resolve(output || path.join(ROOT,'outputs/slow-trend'))});
  console.log(JSON.stringify({days:s.actualDays.length,stocks:s.actualStockCount,profiles:s.targetProfileCount,events:s.tally.events,mcx:s.mcx.firstWatch},null,2));
}
module.exports={run,excursion,fiveMinutes,insertMinute,allowedAt,cashSpan};
