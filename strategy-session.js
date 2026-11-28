'use strict';
// Exchange hours and the strategy's validated 09:15 candle anchor are distinct.
function regularSession(session) {
  const supported = !!session && session.special !== true && session.yearCovered === true && Number.isFinite(session.istMins)
    && session.openMin === 555 && Number.isFinite(session.closeMin) && session.closeMin >= 915;
  const exchangeOpen = session?.inMarketHours === true;
  const ambiguousCashClose = session?.cashClass === 'UNKNOWN' && Number.isFinite(session?.possibleCloseMins?.CAS)
    ? Math.min(session.possibleCloseMins.CAS, session.possibleCloseMins.NON_CAS) : 930;
  const strategyCloseMin = Math.min(930, session?.closeMin ?? 930, ambiguousCashClose);
  const inStrategyWindow = Number.isFinite(session?.istMins) && session.istMins >= 555 && session.istMins < strategyCloseMin;
  const strategyOpen = exchangeOpen && supported && inStrategyWindow;
  return { ...session, exchangeOpen, strategySessionSupported:supported,
    exchangeTradingDay:session?.tradingDay ?? null, exchangeBeforeOpen:session?.beforeOpen ?? null, exchangeAfterClose:session?.afterClose ?? null,
    tradingDay:supported && session?.tradingDay === true,
    beforeOpen:supported && session?.tradingDay === true && session.istMins < 555,
    afterClose:supported && session?.tradingDay === true && session.istMins >= strategyCloseMin,
    strategyCloseMin, inMarketHours:strategyOpen, open:strategyOpen,
    status:exchangeOpen && !supported ? 'MARKET_OPEN_STRATEGY_WAIT' : exchangeOpen && !inStrategyWindow ? 'MARKET_OPEN_STRATEGY_CLOSED' : session?.status || 'MARKET_SESSION_UNKNOWN',
    strategyReason:supported ? null : 'Regular-session candle anchors and entry/exit windows are not validated for this session; WAIT.' };
}
module.exports = { regularSession };
