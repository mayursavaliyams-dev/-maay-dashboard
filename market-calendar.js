'use strict';
/** Shared NSE calendar. Date-helper signatures remain compatible; sessionAt is the
 * strict intraday resolver. A connected feed, one holiday in a year, or a special
 * day's name does not establish that a trading session is currently open. */
const fs = require('fs');
const path = require('path');
const IST = 5.5 * 3600e3;
const FILE = path.join(__dirname, 'config', 'market-holidays.json');
const SEGMENTS = ['NSE_CASH', 'NSE_FNO'];
const ymd = ms => Number.isFinite(ms) && Number.isFinite(new Date(ms + IST).getTime()) ? new Date(ms + IST).toISOString().slice(0, 10) : null;
const validDay = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d + 'T00:00:00Z')) && new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) === d;
const dayOf = x => typeof x === 'string' ? (validDay(x.slice(0, 10)) ? x.slice(0, 10) : null) : ymd(x instanceof Date ? x.getTime() : (x == null ? Date.now() : x));
const isWeekend = day => { const w = new Date(day + 'T00:00:00Z').getUTCDay(); return w === 0 || w === 6; };
const minute = hhmm => typeof hhmm === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(hhmm) ? Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)) : null;
const plus = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
function optsOf(options) { return typeof options === 'string' ? { segment:options } : (options || {}); }
function segmentOf(options) {
  const s = String(optsOf(options).segment || 'NSE_FNO').toUpperCase();
  return ({ NSE_EQ:'NSE_CASH', CASH:'NSE_CASH', CM:'NSE_CASH', FO:'NSE_FNO', NSE_FO:'NSE_FNO' })[s] || s;
}
function applies(entry, segment) { return !entry.segments || entry.segments.includes(segment); }
function normalize(config = {}) {
  if (!config || typeof config!=='object') config={};
  const holidays = (Array.isArray(config.holidays) ? config.holidays : []).map(h => typeof h === 'string' ? {date:h,name:'holiday'} : h).filter(h => h && validDay(h.date));
  const special = (Array.isArray(config.special) ? config.special : []).filter(s => s && validDay(s.date));
  const coverage = (Array.isArray(config.coverage) ? config.coverage : []).filter(c => c && /^\d{4}$/.test(String(c.year)) && c.complete === true && Array.isArray(c.segments));
  return { holidays, map:new Map(holidays.map(h => [h.date, h.name || 'holiday'])), special, coverage,
    years:new Set(coverage.map(c => String(c.year))), regular:config.regular || {}, source:config.source || null };
}
let cache = { mtime:-1, at:0, file:null, ...normalize() };
function load(file = FILE) {
  const t = Date.now(); if (t - cache.at < 30e3 && cache.file === file) return cache;
  let mtime = 0; try { mtime = fs.statSync(file).mtimeMs; } catch (_) {}
  if (mtime === cache.mtime && cache.file === file) { cache.at = t; return cache; }
  let config = {}; try { config = require('./safe-write').readJsonSync(file, { fallback: {} }); } catch (_) { /* corrupt calendar config: keep {} (same as before) */ }
  cache = { file, mtime, at:t, ...normalize(config) }; return cache;
}
function api(getConfig) {
  function holidayRecord(x, options) { const d=dayOf(x), segment=segmentOf(options); return getConfig().holidays.find(h => h.date===d && applies(h,segment)) || null; }
  function specialRecord(x, options) { const d=dayOf(x), segment=segmentOf(options); return getConfig().special.find(s => s.date===d && applies(s,segment)) || null; }
  function isHoliday(x, options) { return !!holidayRecord(x,options); }
  function holidayName(x, options) { return holidayRecord(x,options)?.name || null; }
  function yearCovered(x, options) { const d=dayOf(x), s=segmentOf(options); return !!d && getConfig().coverage.some(c => String(c.year)===d.slice(0,4) && c.segments.includes(s)); }
  // Legacy date helpers retain weekday/holiday behavior. Unported scanners use
  // these with regular candle anchors; making a special Sunday true here would
  // accidentally enable them. They also remain usable for old research dates.
  function isTradingDay(x, options) {
    const d=dayOf(x); if (!d || !SEGMENTS.includes(segmentOf(options))) return false;
    return !isWeekend(d) && !isHoliday(d,options);
  }
  function isExchangeTradingDay(x, options) {
    const d=dayOf(x); if (!d || !SEGMENTS.includes(segmentOf(options))) return null;
    const special=specialRecord(d,options); if (special) return special.tradingDay !== false;
    if (!yearCovered(d,options)) return null;
    return !isWeekend(d) && !isHoliday(d,options);
  }
  function adjacent(x, step, options, exchange=false) {
    const day=dayOf(x); if (!day) return null;
    let d=day; for(let i=0;i<370;i++){
      d=plus(d,step);const trading=exchange?isExchangeTradingDay(d,options):isTradingDay(d,options);
      if(trading===null)return null;if(trading)return d;
    } return null;
  }
  const nextTradingDay=(x,options)=>adjacent(x,1,options);
  const prevTradingDay=(x,options)=>adjacent(x,-1,options);
  const nextExchangeTradingDay=(x,options)=>adjacent(x,1,options,true);
  const prevExchangeTradingDay=(x,options)=>adjacent(x,-1,options,true);
  function sessionAt(t=Date.now(), options={}) {
    const opts=optsOf(options), segment=segmentOf(opts), cashClass=String(opts.cashClass || 'UNKNOWN').toUpperCase();
    const ms=t instanceof Date ? t.getTime() : typeof t==='string' ? Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(t) ? t+'T00:00:00+05:30' : t) : t;
    const d=ymd(ms), dt=d?new Date(ms+IST):null, mins=dt?dt.getUTCHours()*60+dt.getUTCMinutes():null;
    const special=d?specialRecord(d,opts):null, covered=d?yearCovered(d,opts):false, holiday=d?holidayName(d,opts):null;
    const result={ at:d?new Date(ms).toISOString():null, day:d, segment, cashClass, status:'MARKET_SESSION_UNKNOWN', reason:null,
      open:false, inMarketHours:false, tradingDay:null, yearCovered:covered, calendarKnown:false, timingsKnown:false,
      weekend:d?isWeekend(d):null, holiday, special:!!special, name:special?.name || holiday || null,
      phase:'UNKNOWN', istHour:dt?dt.getUTCHours():null, istMinute:dt?dt.getUTCMinutes():null, istMins:mins,
      openMin:null, closeMin:null, openAt:null, closeAt:null, beforeOpen:null, afterClose:null, source:null };
    const unknown=reason=>({...result,reason});
    if (!d) return unknown('INVALID_TIMESTAMP');
    if (!SEGMENTS.includes(segment)) return unknown('SEGMENT_CALENDAR_UNVERIFIED');
    if (!special && !covered) return unknown('CALENDAR_YEAR_UNVERIFIED');
    result.calendarKnown=true;
    result.tradingDay=isExchangeTradingDay(d,opts);
    if (!result.tradingDay) return {...result,status:holiday?'MARKET_CLOSED_HOLIDAY':'MARKET_CLOSED_WEEKEND',reason:holiday?'HOLIDAY':'WEEKEND',phase:'CLOSED',timingsKnown:true};
    const config=getConfig();
    const regular=config.regular[segment];
    const timing=special ? special.sessions?.[segment] : Array.isArray(regular)
      ? regular.filter(r => (!r.from || d>=r.from) && (!r.to || d<=r.to)).sort((a,b)=>String(b.from || '').localeCompare(String(a.from || '')))[0]
      : regular;
    result.source=timing?.source || null;
    result.scheduleFrom=timing?.from || null;
    result.scheduleTo=timing?.to || null;
    // Special timing must carry its own verified segment-specific source.
    if (!timing || timing.verified !== true || !timing.source) return unknown(special?'SPECIAL_SESSION_TIMINGS_UNVERIFIED':'REGULAR_SESSION_TIMINGS_UNVERIFIED');
    const openMin=minute(timing.open), baseClose=minute(timing.close);
    let closeMin=baseClose, unknownCash=false;
    if (segment==='NSE_CASH' && timing.closeByClass) {
      const cas=minute(timing.closeByClass.CAS), non=minute(timing.closeByClass.NON_CAS);
      if (cas===null || non===null || cas<=openMin || non<=openMin) return unknown('INVALID_SESSION_TIMINGS');
      closeMin=cashClass==='CAS'?cas:cashClass==='NON_CAS'?non:Math.min(cas,non);
      unknownCash=!['CAS','NON_CAS'].includes(cashClass) && mins>=Math.min(cas,non) && mins<Math.max(cas,non);
      result.possibleCloseMins={CAS:cas,NON_CAS:non};
      result.closeTimeExact=['CAS','NON_CAS'].includes(cashClass) || cas===non;
      if (!['CAS','NON_CAS'].includes(cashClass) && mins>=Math.max(cas,non)) closeMin=Math.max(cas,non);
    }
    if (openMin===null || closeMin===null || openMin>=closeMin) return unknown('INVALID_SESSION_TIMINGS');
    Object.assign(result,{openMin,closeMin,openAt:d+'T'+timing.open+':00+05:30',
      closeAt:d+'T'+String(Math.floor(closeMin/60)).padStart(2,'0')+':'+String(closeMin%60).padStart(2,'0')+':00+05:30',
      beforeOpen:mins<openMin,afterClose:mins>=closeMin,timingsKnown:!unknownCash});
    if (unknownCash) return {...result,status:'MARKET_SESSION_UNKNOWN',reason:'CASH_CLASS_REQUIRED',phase:'UNKNOWN',afterClose:null};
    const open=mins>=openMin && mins<closeMin;
    const preOpen=minute(timing.preOpen);
    let phase=open?'CONTINUOUS':mins<openMin ? (preOpen!==null&&mins>=preOpen?'PREOPEN':'BEFORE_OPEN'):'AFTER_CLOSE';
    // Auction / postclose data is explicitly separate from continuous trading.
    if (!open && cashClass==='CAS') for(const p of timing.otherPhases || []) {
      const a=minute(p.open),b=minute(p.close);if(a!==null&&b!==null&&mins>=a&&mins<b){phase=p.name;break;}
    }
    return {...result,open,inMarketHours:open,phase,reason:null,status:open?'MARKET_OPEN':mins<openMin?'MARKET_PREOPEN':'MARKET_CLOSED'};
  }
  function list() { const c=getConfig(); return {holidays:c.holidays.map(h=>({date:h.date,name:h.name || 'holiday',...(h.segments?{segments:h.segments}:{})})),special:c.special,years:[...c.years].sort(),coverage:c.coverage}; }
  // Compatibility with the additive first-cycle exchange view (08-Nov01:33).
  // Its public string-hour shape is retained, but it now derives from the same
  // segment-aware official calendar instead of a second hardcoded schedule.
  // Exchange-day navigation describes the exchange, never strategy permission.
  function exchangeSessionAt(t=Date.now(), options={}) {
    const ms=t instanceof Date?t.getTime():t;
    if (!Number.isFinite(ms) || !Number.isFinite(new Date(ms).getTime())) throw new TypeError('exchangeSessionAt requires a timestamp or Date');
    const s=sessionAt(ms,options), hhmm=n=>Number.isFinite(n)?String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0'):null;
    const provenance=typeof s.source==='string'?s.source.match(/\/([A-Z]+)(\d+)\.(?:pdf|zip)$/i):null;
    const strategySupported=s.tradingDay===true && s.special!==true && s.yearCovered===true && s.openMin===555 && Number.isFinite(s.closeMin) && s.closeMin>=915;
    return {...s,open:hhmm(s.openMin),close:hhmm(s.closeMin),
      circular:provenance?'NSE/'+provenance[1].toUpperCase()+'/'+provenance[2]:null,
      hoursVerified:s.timingsKnown===true && !!s.source,
      hoursBasis:s.source?'NSE circular; continuous exchange session, separate from strategy windows':'Exchange session hours unverified or not applicable',
      strategySupported,
      strategyNote:strategySupported?null:'READ_ONLY: special or unverified session is unsupported; existing strategy cutoffs remain unchanged'};
  }
  function today(t=Date.now(), options={}) {
    const s=sessionAt(t,options), d=s.day;
    return {day:d,tradingDay:d?isTradingDay(d,options):false,exchangeTradingDay:s.tradingDay,holiday:s.holiday,weekend:s.weekend,next:d?nextTradingDay(d,options):null,yearCovered:s.yearCovered,session:s,
      exchangeSession:s.at?exchangeSessionAt(Date.parse(s.at),options):null};
  }
  function mount(app) {
    if (!app || typeof app.get!=='function')return;
    app.get('/api/market-calendar',(req,res)=>{res.setHeader('Cache-Control','no-store');res.json({ok:true,...today(Date.now(),{segment:req.query?.segment,cashClass:req.query?.cashClass}),...list()});});
  }
  return {isHoliday,holidayName,isTradingDay,isWeekend,nextTradingDay,prevTradingDay,isExchangeTradingDay,nextExchangeTradingDay,prevExchangeTradingDay,yearCovered,list,today,sessionAt,exchangeSessionAt,mount};
}
const live=api(()=>load());
module.exports={...live,create:config=>{const value=normalize(config);return api(()=>value);},_load:load,FILE};
