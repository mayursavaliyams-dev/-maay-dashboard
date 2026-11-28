'use strict';
/* A read-only summary of held state. This module neither fetches broker data nor
   calls an AI provider, reads credentials, changes settings, or writes reports. */
const VERSION = 'bot-readiness-v1';
const MISSING = 'ડેટા મળ્યો નથી';
const count = v => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null;
const number = v => typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
const obj = v => v && typeof v === 'object' && !Array.isArray(v) ? v : {};
const iso = v => {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : Date.parse(v);
  return Number.isFinite(n) ? new Date(n).toISOString() : null;
};
const text = (v, max = 200) => typeof v === 'string' ? v.slice(0, max) : null;
const value = v => v == null ? MISSING : String(v);
const ist = t => new Date(t + 19800000).toISOString().replace('T', ' ').slice(0, 19) + ' IST';
function sessionView(raw, segment) {
  const s = obj(raw), minute = x => Number.isInteger(x) && x >= 0 && x <= 1440 ? String(Math.floor(x / 60)).padStart(2,'0') + ':' + String(x % 60).padStart(2,'0') : null;
  const sources = (Array.isArray(s.sources) ? s.sources : s.source ? [s.source] : [])
    .map(x=>typeof x === 'string' ? text(x,300) : text(obj(x).url || obj(x).source || obj(x).ref,300)).filter(Boolean);
  return {segment, state:text(s.state || s.status || s.session,100) || 'UNVERIFIED', open:typeof s.open === 'boolean' ? s.open : typeof s.inMarketHours === 'boolean' ? s.inMarketHours : null,
    openIST:s.timingsKnown === false ? null : minute(s.openMin), closeIST:s.timingsKnown === false || s.closeTimeExact === false ? null : minute(s.closeMin),
    possibleCloseTimes:s.closeTimeExact === false ? Object.entries(obj(s.possibleCloseMins)).map(([key,val])=>key.slice(0,30)+' '+value(minute(val))).join('; ') : null,
    closeTimeExact:typeof s.closeTimeExact === 'boolean' ? s.closeTimeExact : null, special:typeof s.special === 'boolean' ? s.special : null,
    sources:sources.slice(0,6), reason:text(s.reason || s.note), tradingDay:typeof s.tradingDay === 'boolean' ? s.tradingDay : null};
}
function aiState(raw, provider) {
  const a = obj(raw);
  const configured = typeof a.hasApiKey === 'boolean' ? a.hasApiKey
    : typeof a.keyPresent === 'boolean' ? a.keyPresent
      : typeof a.available === 'boolean' ? a.available : null;
  const state = !raw ? 'UNVERIFIED' : a.enabled === false ? 'DISABLED'
    : configured === false ? 'NOT_CONFIGURED' : configured === true ? 'AUTH_NOT_VERIFIED' : 'UNVERIFIED';
  return { provider, state, configured, model:text(a.model, 90),
    note: state === 'DISABLED' ? 'હાલ બંધ છે; કોઈ નવી AI call કરી નથી.'
      : state === 'NOT_CONFIGURED' ? 'API સેટઅપ મળ્યો નથી; factual report ચાલુ રહી શકે.'
        : 'Keyની હાજરી સફળ authenticationનો પુરાવો નથી; આ report કોઈ paid call કરતું નથી.' };
}
function build(input = {}, now = Date.now()) {
  if (!Number.isFinite(now)) throw new TypeError('Invalid readiness time');
  const m = obj(input.market), s = obj(input.scanner), f = obj(input.feed || obj(s.health).feed);
  const a = obj(input.ami), n = obj(input.news), b = obj(input.backfill), stale = obj(s.stale);
  const marketOpen = typeof m.open === 'boolean' ? m.open : typeof m.inMarketHours === 'boolean' ? m.inMarketHours : null;
  const marketState = text(m.state || m.status || m.session) || (marketOpen === true ? 'OPEN' : marketOpen === false ? 'CLOSED' : 'UNKNOWN');
  const marketUnknown = marketOpen == null || /UNKNOWN|UNVERIFIED/.test(marketState);
  const warmup = obj(s.warmup), legs = obj(s.optionLegs), ws = obj(obj(s.health).ws), routes = obj(ws.routes);
  const feedKnown = Object.keys(f).length > 0;
  // A received packet, an open socket, and a recent last-message age never prove
  // freshness of every contract. Only a separately measured exchange-time census
  // with its explicit denominator/threshold can populate this field.
  const quality = obj(f.quality), qualityAt = iso(quality.asOf), qualityThreshold = number(quality.thresholdMs);
  const qualityValid = qualityAt && qualityThreshold > 0 && Date.parse(qualityAt) <= now && now - Date.parse(qualityAt) <= qualityThreshold
    && count(quality.subscribed) === count(f.subscribed) && count(quality.subscribed) != null;
  const census = obj(f.freshness);
  const censusAt = iso(census.checkedAt), threshold = number(census.maxAgeSec);
  const censusRecent = censusAt && threshold != null && Date.parse(censusAt) <= now && now - Date.parse(censusAt) <= threshold * 1000;
  const subscribed = count(f.subscribed), measuredFresh = count(census.freshCount);
  const qualifiedFresh = qualityValid ? count(quality.freshTradePrice) : null;
  const sq = obj(quality.sessionQualification), hasSessionQualification = quality.sessionQualification != null;
  const sessionQualityValid = qualityValid && sq.version === 'continuous-session-quality-v1' && sq.asOf === quality.asOf
    && count(sq.wanted) != null && count(sq.wanted) === count(f.wanted) && count(sq.unknown) != null && count(sq.classified) != null
    && sq.classified + sq.unknown === sq.wanted && count(sq.continuousTradePrice) != null && count(sq.continuousEligible) != null
    && sq.continuousTradePrice <= sq.continuousEligible && sq.continuousEligible <= sq.classified && sq.continuousTradePrice <= quality.freshTradePrice;
  const continuousKnownFresh = sessionQualityValid ? count(sq.continuousTradePrice) : null;
  const freshCount = hasSessionQualification ? (sessionQualityValid && sq.unknown === 0 ? continuousKnownFresh : null) : qualifiedFresh != null && qualifiedFresh <= subscribed ? qualifiedFresh
    : census.timestampBasis === 'EXCHANGE_TRADE_TIME' && census.verified === true && censusRecent
      && measuredFresh != null && subscribed != null && count(census.total) === subscribed && measuredFresh <= subscribed ? measuredFresh : null;
  const coverage = [
    { key:'estimate', label:'Config પ્રમાણે WS અંદાજ', count:count(obj(obj(ws.subscription).estimate).count), source:'/api/ema-scanner → health.ws.subscription.estimate.count' },
    { key:'planned', label:'માગેલા feed IDs', count:count(f.wanted), source:'/api/ema-scanner → health.feed.wanted' },
    { key:'subscribed', label:'Subscribe થયેલા IDs', count:subscribed, source:'/api/ema-scanner → health.feed.subscribed' },
    { key:'received', label:'આ connectionમાં data મળેલા IDs', count:count(f.withData), source:'/api/ema-scanner → health.feed.withData' },
    { key:'fresh', label:hasSessionQualification ? 'Continuous sessionથી ચકાસેલા તાજા ભાવ (અજ્ઞાત IDs હોય તો અધૂરું)' : 'હમણાં તાજા exchange-timeવાળા ભાવ', count:freshCount, source:hasSessionQualification ? 'held feed → known continuous sessions + exchange time; unknown IDs excluded' : qualifiedFresh != null ? 'held feed → quality.freshTradePrice (receipt + exchange time)' : 'અલગ exchange-time census જરૂરી' }
  ];
  const qualityRows = [
    ['recentPriceReceipt','હાલમાં મળેલા ભાવ (receipt time)'],
    ['freshTradePrice','Exchange time + receiptથી તાજા ભાવ'],
    ['freshOiReceipt','હાલમાં મળેલું OI (receipt time)'],
    ['executableDepth','તાજેતરનું પૂરું bid/ask depth (receipt time)'],
    ['missingExchangeTime','Exchange trade time મળ્યો નથી'],
    ['staleExchangeTime','Exchange trade time જૂનો છે'],
    ['oldConnection','જૂના connectionના ભાવ cache entries']
  ].map(([key,label])=>({key,label,count:qualityValid ? count(quality[key]) : null}));
  if (hasSessionQualification) {
    qualityRows.find(x=>x.key==='freshTradePrice').label='Raw exchange time + receiptથી તાજા ભાવ (session permission નથી)';
    qualityRows.push({key:'continuousTradePrice',label:'Known continuous sessionsમાં તાજા trades (known subset)',count:continuousKnownFresh},
      {key:'sessionUnknownIds',label:'Session/classification અજ્ઞાત IDs',count:sessionQualityValid ? count(sq.unknown) : null});
  }
  const gaps = [];
  if (marketUnknown) gaps.push('Trading sessionનો સમય/સ્થિતિ ચકાસેલ નથી; live readinessનો નિર્ણય બાકી.');
  if (m.strategySessionSupported === false) gaps.push('આ session માટે સામાન્ય 09:15 candle/entry નિયમો ચકાસેલા નથી; strategy WAIT રાખવી.');
  if (hasSessionQualification && (!sessionQualityValid || sq.unknown > 0)) gaps.push('Continuous-session classification અધૂરી છે; raw quote/auction tick અથવા held LTPને fresh continuous trade માનવું નહીં.');
  if (freshCount == null) gaps.push('દરેક contractના exchange trade time પરથી fresh coverage માપેલું મળ્યું નથી.');
  if (!feedKnown) gaps.push('Dhan feedનું held status મળ્યું નથી.');
  if (stale.isStale === true) gaps.push(marketOpen ? 'Scanner candles જૂના છે; નવા signal માટે WAIT.' : 'Scannerમાં જૂના sessionના candles છે; બજાર બંધ હોવાની સ્થિતિ સાથે વાંચો.');
  if (count(legs.total) != null && count(legs.warm) != null && legs.warm < legs.total) gaps.push(`${legs.total - legs.warm} option legsનું warm-up પૂરું નથી.`);
  const getterErrors = Array.isArray(input.getterErrors) ? input.getterErrors.filter(x => typeof x === 'string').slice(0, 12) : [];
  for (const key of getterErrors) gaps.push(`${key}: held status વાંચી શકાયું નથી.`);
  const providers = [aiState(input.claude, 'Claude API'), aiState(input.openai, 'OpenAI report')];
  const backfillAt = iso(b.generatedAt || b.at), backfillAgeSec = backfillAt && Date.parse(backfillAt) <= now ? Math.floor((now - Date.parse(backfillAt)) / 1000) : null;
  const total = count(b.total), cursor = count(b.cursor);
  const backfill = { status:backfillAgeSec == null ? 'UNVERIFIED' : backfillAgeSec > 600 ? 'STALE_SNAPSHOT' : text(b.status, 80) || 'UNVERIFIED',
    reportedStatus:text(b.status, 80), cursor, total, bars:count(b.bars), failed:count(b.failed),
    checkedAt:backfillAt, ageSec:backfillAgeSec, stale:backfillAgeSec == null ? null : backfillAgeSec > 600,
    complete:total != null && total > 0 && cursor === total && b.status === 'COMPLETE' && count(b.failed) === 0,
    note:'Checkpoint stored work બતાવે છે; worker હમણાં ચાલે છે અથવા historical coverage સંપૂર્ણ છે તેની ખાતરી નથી.' };
  const newsAt = iso(n.lastRefresh || n.lastRefreshAt);
  const feedState = !feedKnown ? 'UNVERIFIED' : f.live === true || f.open === true ? 'CONNECTED_NOT_FULLY_VERIFIED' : 'NOT_CONNECTED';
  const stages = [
    { id:'dhan', label:'Dhan data', state:feedState, detail:'Socket connection અને બધા ભાવની તાજગી અલગ છે.' },
    { id:'quality', label:'સમય + contract તપાસ', state:freshCount == null ? 'UNVERIFIED' : freshCount === subscribed ? 'MEASURED' : 'DATA_GAP', detail:'જૂનો અથવા અધૂરો data → WAIT.' },
    { id:'scanner', label:'Local EMA / SuperTrend', state:m.strategySessionSupported === false ? 'WAIT_STRATEGY' : !input.scanner ? 'UNVERIFIED' : stale.isStale === true ? 'WAIT_DATA' : 'STATUS_AVAILABLE', detail:m.strategySessionSupported === false ? 'Exchange ખુલ્લું હોવું strategyનું special-session validation નથી.' : 'Closed candles અને સ્થાનિક ગણતરીથી shortlist.' },
    { id:'news', label:'Official news / filings', state:!input.news ? 'UNVERIFIED' : newsAt ? 'STATUS_AVAILABLE' : 'TIMESTAMP_MISSING', detail:'Collection timeને publication time ન માનવો.' },
    { id:'report', label:'ગુજરાતી factual report', state:input.factualReportsAvailable === true ? 'AVAILABLE' : 'UNVERIFIED', detail:'AI unavailable હોય તો પણ ઉપલબ્ધ facts અને missing data બતાવવા.' }
  ];
  const overall = marketUnknown ? 'WAIT_SESSION' : marketOpen === false ? 'WAIT_MARKET' : m.strategySessionSupported === false ? 'WAIT_STRATEGY'
    : freshCount == null || !subscribed ? 'VERIFY_COVERAGE' : freshCount < subscribed || stale.isStale === true ? 'WAIT_DATA' : 'VERIFY_SIGNALS';
  return {
    ok:true, version:VERSION, generatedAt:new Date(now).toISOString(), generatedAtIST:ist(now), overall,
    summary:marketUnknown ? 'બજારના sessionની ચકાસણી બાકી છે.' : marketOpen === false
      ? 'બજાર બંધ છે. આ held-status report છે; સંપૂર્ણ live acceptance test બાકી છે.'
      : m.strategySessionSupported === false ? 'Exchange ખુલ્લું છે, પરંતુ આ ખાસ session માટે strategyના candle/entry નિયમો ચકાસેલા નથી: WAIT.'
        : 'બજાર ખુલ્લું છે; દરેક contractની તાજગી અને signal checks અલગથી ચકાસવા.',
    market:{ open:marketOpen, state:marketState, day:text(m.day, 10), reason:text(m.reason || m.note), source:'/api/market-calendar',
      strategySessionSupported:typeof m.strategySessionSupported === 'boolean' ? m.strategySessionSupported : null,
      segments:[sessionView(m,'FNO'),sessionView(m.cashSession,'CASH')] },
    coverage, feed:{ state:feedState, live:typeof f.live === 'boolean' ? f.live : null, lastMessageAgeSec:number(f.lastMsgAgeSec), censusAt:hasSessionQualification && sessionQualityValid ? qualityAt : freshCount == null ? null : qualifiedFresh != null ? qualityAt : censusAt,
      qualityRows, qualityAt:qualityValid ? qualityAt : null, qualityThresholdMs:qualityValid ? qualityThreshold : null,
      freshnessBasis:hasSessionQualification ? 'CONTINUOUS_SESSION_EXCHANGE_TIME' : 'RAW_EXCHANGE_TIME',
      continuousKnownSubsetFresh:continuousKnownFresh, sessionQualification:sessionQualityValid ? sq : null,
      segments:qualityValid ? Object.entries(obj(quality.segments)).slice(0, 16).map(([segment, q])=>({ segment:segment.slice(0, 40),
        wanted:count(obj(q).wanted), subscribed:count(obj(q).subscribed), received:count(obj(q).received),
        freshTradePrice:count(obj(q).freshTradePrice), freshOiReceipt:count(obj(q).freshOiReceipt), executableDepth:count(obj(q).executableDepth),
        continuousTradePrice:sessionQualityValid ? count(obj(obj(sq.segments)[segment]).continuousTradePrice) : null,
        sessionUnknownIds:sessionQualityValid ? count(obj(obj(sq.segments)[segment]).unknown) : null })) : [],
      note:'Data મળ્યું ≠ અત્યારે fresh. Counts feed IDs છે; stocks/CE/PEનું અલગ વર્ગીકરણ અહીં ચકાસેલું નથી.' },
    scanner:{ stockWarm:count(warmup.warm), stockPlanned:count(warmup.total), stockFailed:Array.isArray(warmup.failed) ? warmup.failed.length : count(warmup.failed),
      optionLegs:count(legs.total), optionWarm:count(legs.warm), wsRoutes:count(routes.total), wsRoutesCovering:count(routes.covering),
      wsUnderlyingRoutes:count(routes.underlyings), wsOptionRoutes:count(routes.options), candleMaxAgeSec:number(stale.maxAgeSec), candleLimitSec:number(stale.limitSec),
      stale:typeof stale.isStale === 'boolean' ? stale.isStale : null, decisions:{ELIGIBLE:count(obj(s.counts).ELIGIBLE),WATCH:count(obj(s.counts).WATCH),BLOCKED:count(obj(s.counts).BLOCKED)}, source:'/api/ema-scanner' },
    ami:{ state:a.enabled === false ? 'DISABLED' : a.enabled === true ? 'ENABLED' : 'UNVERIFIED', source:'/api/integrations/amibroker' },
    providers, news:{ items:count(n.items), sources:count(n.sources), lastRefresh:newsAt, refreshSec:number(n.refreshSec),
      factualReportsAvailable:input.factualReportsAvailable === true, source:'/api/news/status', note:'હાજર સમાચારની સંખ્યા સંપૂર્ણ news coverageનો પુરાવો નથી.' },
    backfill, dataPool:{ mode:text(obj(input.pool).mode), controlState:text(obj(input.pool).state),
      workerPid:count(obj(input.pool).workerPid), workerFresh:typeof obj(input.pool).workerFresh==='boolean'?obj(input.pool).workerFresh:null,
      activated:typeof obj(input.pool).activated==='boolean'?obj(input.pool).activated:null,
      accountInventory:text(obj(input.pool).accountInventory)||'UNVERIFIED',
      catalog:obj(input.pool).catalog||null, liveReadiness:'UNPROVEN',
      note:'Passive observer only; its status does not alter primary coverage or strategy permission.' }, stages, missing:gaps,
    priorities:[
      { priority:'P1', task:'દરેક scannerમાં exact expiry, strike અને lotનું authoritative contract સાથે matching ચકાસવું; અજ્ઞાત હોય તો WAIT.' },
      { priority:'P1', task:'બજાર ખુલ્લું હોય ત્યારે planned → subscribed → received → fresh coverage acceptance.' },
      { priority:'P1', task:'ખરેખર comparable volume baseline અને એક જ futures contractના price/OI મેળવવા; ત્યાં સુધી missing બતાવવું.' },
      { priority:'P1', task:'Special-sessionના live candles અને INFO_ONLY observations ચકાસવા; paper entry બંધ જ રાખવી. બાકી modulesની calendar તપાસ ચાલુ છે.' },
      { priority:'P2', task:'Backfill checkpoint આગળ વધે છે તે માપવું; સંપૂર્ણ data આવ્યા પછી જ historical પરિણામ ગણવું.' },
      { priority:'P2', task:'Alert બન્યો, panelમાં દેખાયો અને વપરાશકર્તાને પહોંચ્યો—ત્રણેયનો અલગ પુરાવો મેળવવો.' },
      { priority:'P2', task:'ચકાસેલા sources સાથે factual shortlist report; owner key setup ફરી શરૂ કરાવે અને authentication સફળ થાય પછી AI ચકાસવું.' }
    ],
    outsideVerification:[ 'InvestingPro account/features અને automatic access ચકાસેલા નથી.', 'Claude chat / Google AI Proને bot API connection તરીકે ગણ્યા નથી.' ],
    note:'આ system readiness report છે; prediction score, win rate કે નફાની ખાતરી નથી. કોઈ order અથવા paid AI call થતી નથી.'
  };
}
function markdown(r) {
  const cell = v => value(v).replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ');
  const lines = ['# Bot પ્રગતિ અને readiness', '', `તપાસ: ${r.generatedAtIST}`, `સ્થિતિ: ${r.overall}`, '', r.summary, '',
    '| Exchange session | સ્થિતિ | Open IST | Close IST | Source |', '|---|---|---|---|---|',
    ...r.market.segments.map(x=>`| ${x.segment} | ${cell(x.state)} | ${cell(x.openIST)} | ${cell(x.possibleCloseTimes ? 'વર્ગ મુજબ: '+x.possibleCloseTimes : x.closeIST)} | ${cell(x.sources.join('; ') || null)} |`), '',
    'Exchangeનો session અને strategyની મંજૂર candle/entry window અલગ છે.', '',
    '| Data coverage | Count | પુરાવો |', '|---|---:|---|',
    ...r.coverage.map(x => `| ${cell(x.label)} | ${cell(x.count)} | ${cell(x.source)} |`), '', r.feed.note, '',
    '| સમયની ચકાસણી | Count |', '|---|---:|', ...r.feed.qualityRows.map(x=>`| ${cell(x.label)} | ${cell(x.count)} |`), '',
    'OI/depthના receipt timeને exchange update time તરીકે ગણ્યા નથી.', '',
    ...(r.feed.sessionQualification ? [`Continuous session known-subset fresh: ${cell(r.feed.continuousKnownSubsetFresh)}; unclassified IDs: ${cell(r.feed.sessionQualification.unknown)}.`, 'Raw auction/receipt freshness અને held LTP continuous underlying tradeનો પુરાવો નથી.', ''] : []),
    '| ભાગ | સ્થિતિ |', '|---|---|', `| AmiBroker | ${r.ami.state} |`,
    ...r.providers.map(x => `| ${x.provider} | ${x.state} |`),
    `| Read-only pool (IPC) | ${cell(r.dataPool?.mode)} / ${cell(r.dataPool?.controlState)}; activated=${cell(r.dataPool?.activated)} |`,
    `| Latest broker master | verified=${cell(r.dataPool?.catalog?.currentBrokerMasterVerified)}; fetched=${cell(r.dataPool?.catalog?.fetchedAt)} |`,
    `| Underlying warm-up (stock + index) | ${cell(r.scanner.stockWarm)} / ${cell(r.scanner.stockPlanned)} |`,
    `| Scannerમાં tracked CE/PE subset warm-up | ${cell(r.scanner.optionWarm)} / ${cell(r.scanner.optionLegs)} |`,
    `| News items / sources | ${cell(r.news.items)} / ${cell(r.news.sources)} |`,
    `| Backfill tasks | ${cell(r.backfill.cursor)} / ${cell(r.backfill.total)} (${r.backfill.status}) |`, '',
    'Dhan → data/contract checks → local scanner → shortlist + official news → ગુજરાતી factual report',
    'જૂનો/અધૂરો data → WAIT; ઉપલબ્ધ AI → factsનો વધારાનો સાર.', '',
    '## બાકી ચકાસણી', '', ...r.missing.map(x => `- ${x}`), ...r.outsideVerification.map(x => `- ${x}`), '',
    '## આગળનું પગલું', '', ...r.priorities.map(x => `- ${x.priority}: ${x.task}`), '',
    `Sources: ${r.market.source}, ${r.scanner.source}, ${r.ami.source}, /api/claude-status, /api/stock-paper/state, ${r.news.source}, /stock-paper-backfill-status.json`, '',
    r.note, '', 'AI keyની હાજરી authenticationનો પુરાવો નથી. ' + r.backfill.note, ''];
  return lines.join('\n');
}
function mount(app, deps = {}) {
  const keys = ['Market','Feed','Scanner','Ami','Claude','OpenAI','News','Backfill','Pool'];
  const names = {OpenAI:'openai'};
  async function snapshot() {
    const input = {getterErrors:[], factualReportsAvailable:deps.factualReportsAvailable === true};
    await Promise.all(keys.map(async key => {
      const get = deps['get' + key]; if (typeof get !== 'function') return;
      let timer;
      try {
        input[names[key] || key.toLowerCase()] = await Promise.race([
          Promise.resolve().then(get),
          new Promise((_, reject)=>{ timer = setTimeout(()=>reject(Error('STATUS_TIMEOUT')), 2000); })
        ]);
      }
      catch (_) { input.getterErrors.push(key); }
      finally { clearTimeout(timer); }
    }));
    return build(input, typeof deps.now === 'function' ? deps.now() : Date.now());
  }
  function handler(asMarkdown) { return async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const report = await snapshot();
      if (asMarkdown) { res.setHeader('Content-Disposition', 'attachment; filename="bot-readiness.md"'); return res.type('text/markdown; charset=utf-8').send(markdown(report)); }
      return res.json({...report, markdown:markdown(report)});
    } catch (_) { return res.status(503).json({ok:false,error:'READINESS_UNAVAILABLE'}); }
  }; }
  app.get('/api/bot-readiness', handler(false));
  app.get('/api/bot-readiness/markdown', handler(true));
  return {snapshot};
}
module.exports = {VERSION, build, markdown, mount};
