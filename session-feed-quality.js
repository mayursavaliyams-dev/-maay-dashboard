'use strict';
// Diagnostic held-cache read only; no subscription, quote fetch or order path.
const RAW=require('./feed-quality'),CAL=require('./market-calendar');
let cachedClassifier=null;
function classifier(){if(!cachedClassifier)cachedClassifier=require('./cash-cas-classification').load();return cachedClassifier;}
function summarize(feed,now=Date.now(),options={}){
 const raw=RAW.summarize(feed,now,options);if(!raw)return null;
 const evidence=options.classifier||classifier(),calendar=options.calendar||CAL,ageMs=raw.thresholdMs;
 const fresh=t=>Number.isFinite(t)&&t>0&&t<=now&&now-t<=ageMs;
 const age=t=>Number.isFinite(t)&&t>0&&t<=now?now-t:null;
 const zero=()=>({wanted:0,classified:0,unknown:0,continuousEligible:0,continuousTradePrice:0,continuousDepth:0,excludedNonContinuousFreshPrice:0});
 const totals=zero(),segments={},sessions=new Map(),rows=[];
 for(const [key,contract]of feed.wanted){
  const segment=String(contract.seg||key.split(':')[0]),id=String(contract.id??key.split(':')[1]),row=segments[segment]||(segments[segment]=zero());
  const inc=k=>{totals[k]++;row[k]++;};inc('wanted');
  let classification={cashClass:'UNKNOWN',verified:segment==='NSE_FNO',reason:segment==='NSE_FNO'?null:'SEGMENT_UNVERIFIED'};
  if(segment==='NSE_EQ'){try{classification=evidence.classify(segment,id,now);}catch(_){classification={cashClass:'UNKNOWN',verified:false,reason:'CLASSIFIER_UNAVAILABLE'};}}
  const known=classification?.verified===true&&(segment==='NSE_FNO'||segment==='NSE_EQ'&&classification.cashClass==='CAS');
  let session=null;
  if(known){const sk=segment+':'+classification.cashClass;if(!sessions.has(sk))sessions.set(sk,calendar.sessionAt(now,{segment:segment==='NSE_EQ'?'NSE_CASH':segment,cashClass:classification.cashClass}));session=sessions.get(sk);}
  const timed=known&&session?.calendarKnown===true&&session.timingsKnown===true&&Number.isFinite(Date.parse(session.openAt))&&Number.isFinite(Date.parse(session.closeAt));
  inc(timed?'classified':'unknown');
  const continuous=timed&&session.open===true&&session.phase==='CONTINUOUS';if(continuous)inc('continuousEligible');
  const q=feed.last.get(key),sent=feed.sent.has(key),cid=typeof feed.connectionIdOf==='function'?feed.connectionIdOf(key):feed.connectionId,current=q?.priceConnection===cid;
  const exchange=Number.isFinite(q?.ltt)&&q.ltt>0?q.ltt*1000:null;
  const rawFresh=sent&&current&&Number.isFinite(q?.last_price)&&q.last_price>0&&raw.socketConnected&&fresh(q.priceAt)&&fresh(exchange);
  const inTradeWindow=timed&&exchange!==null&&exchange>=Date.parse(session.openAt)&&exchange<Date.parse(session.closeAt);
  const qualified=continuous&&inTradeWindow&&rawFresh;if(qualified)inc('continuousTradePrice');
  if(rawFresh&&timed&&!continuous)inc('excludedNonContinuousFreshPrice');
  const bid=q?.depth?.buy?.[0],ask=q?.depth?.sell?.[0],pos=x=>Number.isFinite(x)&&x>0;
  if(continuous&&sent&&raw.socketConnected&&q?.depthConnection===cid&&q.depthOk===true&&fresh(q.depthAt)&&pos(bid?.price)&&pos(ask?.price)&&ask.price>=bid.price&&pos(bid?.quantity)&&pos(ask?.quantity))inc('continuousDepth');
  if(segment==='NSE_EQ'&&rows.length<512){
   const reason=!timed?'CLASSIFICATION_OR_SESSION_UNVERIFIED':!continuous?'OUTSIDE_CASH_CONTINUOUS':!sent?'NOT_SUBSCRIBED':!current?'OLD_OR_MISSING_PRICE_CONNECTION':exchange===null?'MISSING_EXCHANGE_TIME':!inTradeWindow?'TRADE_OUTSIDE_CONTINUOUS_WINDOW':!qualified?'STALE_OR_INVALID_PRICE':'FRESH_CONTINUOUS_TRADE';
   rows.push({id,symbol:classification?.symbol||null,cashClass:classification?.cashClass||'UNKNOWN',classificationVerified:timed,classificationBasis:classification?.basis||null,phase:session?.phase||'UNKNOWN',continuousOpen:timed?continuous:null,priceReceiptAgeMs:age(q?.priceAt),exchangeTradeAgeMs:age(exchange),currentPriceConnection:current,continuousFreshTrade:timed?qualified:null,reason});
  }
 }
 return {...raw,sessionQualification:{version:'continuous-session-quality-v1',asOf:raw.asOf,thresholdMs:ageMs,state:'MEASURED_KNOWN_SUBSET',...totals,segments,
  classification:{status:evidence.status,matchedIds:evidence.matchedIds,validDay:evidence.validDay||null,reason:evidence.reason||null,note:evidence.note||null,
    sources:Object.fromEntries(['broker','fo','rule'].map(name=>{const s=evidence.sources?.[name]||{};return [name,{url:s.url||null,sha256:s.sha256||null,fetchedAt:s.fetchedAt||null,lastModified:s.lastModified||null}];}))},
  underlyings:rows,underlyingRowsTruncated:(segments.NSE_EQ?.wanted||0)>rows.length,
  note:'Counts qualify only known sessions/identities; unknown IDs are excluded and reported separately. Raw receipt/depth metrics remain unchanged. Held numeric LTP is never proof of a fresh continuous trade. This is not strategy/order permission.'}};
}
module.exports={summarize,prime:()=>classifier()};
