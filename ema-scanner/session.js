'use strict';
// Exchange sessions for held-data scanning. Strategy config and cutoffs are never rewritten.
const CAL = require('../market-calendar');
const MIN = 60000;
const hm = s => /^\d{2}:\d{2}$/.test(s || '') ? Number(s.slice(0, 2)) * 60 + Number(s.slice(3)) : null;
function forDay(day, cfg, calendar = CAL, segment = 'NSE_FNO') {
  const D = cfg._derived;
  const timestamp = Date.parse(day + 'T00:00:00+05:30');
  const exchangeSegment = ({NSE_EQ:'NSE_CASH',IDX_I:'NSE_CASH',BSE_INDEX:'BSE_CASH',BSE_EQ:'BSE_CASH'})[segment] || segment;
  if (calendar && typeof calendar.sessionAt === 'function') {
    const raw = calendar.sessionAt(timestamp,{segment:exchangeSegment,cashClass:'UNKNOWN'});
    const special = raw?.special === true;
    const known = raw && raw.calendarKnown === true && (raw.yearCovered === true || special);
    const timed = known && raw.timingsKnown === true && typeof raw.source==='string' && raw.source.length>0 && Number.isFinite(raw.openMin) && Number.isFinite(raw.closeMin) && raw.openMin < raw.closeMin;
    const trading = timed && raw.tradingDay === true;
    if (!trading) return {day,tradingDay:false,special,readOnly:true,openMin:D.openMin,closeMin:D.closeMin,
      source:raw?.source || null,unsupported:raw?.reason || 'Exchange calendar or session timings unavailable',
      historicalBoundsOnly:raw?.reason==='CALENDAR_YEAR_UNVERIFIED' && !special && ['NSE_CASH','NSE_FNO'].includes(exchangeSegment)};
    const closeMin = special ? raw.closeMin : Math.min(D.closeMin,raw.closeMin);
    return {day,tradingDay:true,special,readOnly:special,openMin:raw.openMin,closeMin,
      exchangeCloseMin:raw.closeMin,source:raw.source || null,
      underlyingPolicy:exchangeSegment==='NSE_CASH'?'Continuous cash observation only; unknown CAS class uses earliest close':null};
  }
  // Compatibility for older injected calendars. Production uses the strict,
  // segment-specific resolver above; unknown production hours never fall back.
  const wd = new Date(day + 'T00:00:00Z').getUTCDay();
  const regular = calendar && typeof calendar.isTradingDay === 'function' ? calendar.isTradingDay(day) : wd > 0 && wd < 6 && !(calendar && calendar.isHoliday && calendar.isHoliday(day));
  const exchange = calendar && typeof calendar.exchangeSessionAt === 'function' ? calendar.exchangeSessionAt(timestamp) : null;
  const special = !!(exchange && exchange.special && exchange.tradingDay && exchange.hoursVerified);
  if (!special) return { day, tradingDay: !!regular, special: false, readOnly: false, openMin: D.openMin, closeMin: D.closeMin, source: null };
  // NSE timings do not establish BSE's session. Do not guess for SENSEX/BANKEX options.
  if (String(segment).startsWith('BSE')) return { day, tradingDay: false, special: true, readOnly: true, openMin: D.openMin, closeMin: D.closeMin, source: exchange.source, unsupported: 'BSE special session not verified' };
  const openMin = hm(exchange.open), exchangeClose = hm(exchange.close);
  if (openMin === null || exchangeClose === null || openMin >= exchangeClose) return { day, tradingDay: false, special: true, readOnly: true, openMin: D.openMin, closeMin: D.closeMin, source: exchange.source, unsupported: 'Invalid verified session hours' };
  // CMTR76941: cash CAS continuous trading ends15:15, non-CAS15:30. Keep the existing
  // equity decision cutoff15:15 until per-security CAS membership is verified.
  const underlying = segment === 'NSE_EQ' || segment === 'IDX_I';
  const closeMin = underlying ? Math.min(exchangeClose, D.equityEndMin || 915) : exchangeClose;
  return { day, tradingDay: closeMin > openMin, special: true, readOnly: true, openMin, closeMin,
    exchangeCloseMin: exchangeClose, source: exchange.source,
    underlyingPolicy: underlying ? 'Continuous cash observation only; existing equity cutoff preserved' : null };
}
function at(t, cfg, calendar = CAL, segment = 'NSE_FNO') {
  const local = new Date(t + cfg._derived.tzOffsetMs), day = local.toISOString().slice(0, 10);
  const span = forDay(day, cfg, calendar, segment), minute = local.getUTCHours() * 60 + local.getUTCMinutes();
  const exchangeSegment = ({NSE_EQ:'NSE_CASH',IDX_I:'NSE_CASH',BSE_INDEX:'BSE_CASH',BSE_EQ:'BSE_CASH'})[segment] || segment;
  const raw = calendar && typeof calendar.sessionAt==='function' ? calendar.sessionAt(t,{segment:exchangeSegment,cashClass:'UNKNOWN'}) : null;
  return { ...span, minute, inMarketHours: span.tradingDay && (!raw || raw.inMarketHours===true) && minute >= span.openMin && minute < span.closeMin };
}
function validSlot(tf, slot, cfg, segment = 'NSE_FNO', calendar = CAL) {
  const local = new Date(slot + cfg._derived.tzOffsetMs), day = local.toISOString().slice(0, 10);
  const span = forDay(day, cfg, calendar, segment);
  if (span.unsupported) return false;
  if (!span.special) return true; // preserve ordinary-session behavior
  const open = Date.parse(day + 'T00:00:00Z') + span.openMin * MIN - cfg._derived.tzOffsetMs;
  const close = Date.parse(day + 'T00:00:00Z') + span.closeMin * MIN - cfg._derived.tzOffsetMs;
  return span.tradingDay && Number.isInteger(tf) && tf > 0 && slot >= open && slot + tf * MIN <= close && (slot - open) % (tf * MIN) === 0;
}
module.exports = { forDay, at, validSlot };
