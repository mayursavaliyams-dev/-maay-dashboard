'use strict';
const contract = { symbol: 'HDFCBANK', securityId: '12345', segment: 'NSE_FNO', instrument: 'OPTSTK', expiry: '2026-10-27', strike: 1700, type: 'CE', lot: 550, tick: 0.05 };
function report() {
  return { id: 'fixture-report', status: 'COMPLETE', symbol: 'HDFCBANK', expiry: contract.expiry, asOf: Date.now(), generatedAt: Date.now(), sessions: ['2026-10-13', '2026-10-14'], baselineDay: '2026-10-12',
    sources: [{ id: 'n1', url: 'https://www.nseindia.com/example', title: 'Exchange filing', source: 'NSE', publishedAt: '2026-10-14T12:00:00+05:30' }, { id: 'f1', url: 'https://www.nseindia.com/archive', title: 'Official archive', source: 'NSE', publishedAt: '2026-10-14T18:00:00+05:30' }],
    news: [{ id: 'news-1', title: 'કંપનીની નવી જાહેરાત', summary: 'ચકાસેલા સ્રોતની વિગત અહીં વાંચો.', details: 'આ વિગત ફક્ત પરીક્ષણ માટે છે.', sourceId: 'n1', publishedAt: '2026-10-14T12:00:00+05:30', firstSeenAt: '2026-10-14T12:01:00+05:30' }],
    futures: { oiUnit: 'underlying units as published', rows: [{ day: '2026-10-14', expiry: contract.expiry, price: 1702, priceChangePct: 1.2, oi: 25000, oiChange: 1500, oiChangePct: 6.38, buildUp: 'LONG_BUILDUP', sourceId: 'f1' }], aggregate: [{ day: '2026-10-14', oi: 45000 }], missing: [] },
    options: { expiry: contract.expiry, daily: [{ day: '2026-10-14', ceOi: 20000, peOi: 16000, pcr: 0.8, sourceId: 'f1' }], rows: [{ day: '2026-10-14', strike: 1700, type: 'CE', premium: 25.5, premiumChangePct: 3.2, oi: 11000, oiChange: 1200, oiChangePct: 12.24, sourceId: 'f1' }, { day: '2026-10-14', strike: 1700, type: 'PE', premium: null, oi: null, oiChange: null }], missing: ['કેટલાક contractsનો પહેલાનો OI મળ્યો નથી.'] },
    intraday: { asOf: Date.now(), futures: [], options: [{ day: '2026-10-15', strike: 1700, type: 'CE', price: 26, oi: 12000, oiChange: 1000, priceAt: Date.now(), oiAt: Date.now() }], missing: ['Futuresનો તાજો ભાવ મળ્યો નથી.'], coverage: 'મળેલી માહિતી પૂરતી' },
    upcoming: [{ day: '2026-10-17', title: 'Results', sourceIds: ['n1'] }], missing: ['પહેલાંની IV માહિતી મળી નથી.'],
    ai: { status: 'READY', model: 'fixture', summary: { text: 'સમાચાર અને OIને અલગ પુરાવા તરીકે જુઓ.', sourceIds: ['n1', 'f1'] }, events: [{ text: 'જાહેરાત ચકાસાઈ છે.', sourceIds: ['n1'] }], oiExplanation: [{ text: 'OI વધ્યું છે; તે એકલું ખરીદીનો પુરાવો નથી.', sourceIds: ['f1'] }], positives: [{ text: 'માહિતી ઉપલબ્ધ છે.', sourceIds: ['n1'] }], negatives: [], uncertainties: [{ text: 'IV મળ્યું નથી.', sourceIds: [] }] } };
}
function movement(symbol = 'HDFCBANK', direction = 'UP', now = Date.now()) {
  return { ok: true, info: 'INFO_ONLY', version: 'one-side-v1', instrumentKind: 'STOCK', volumeApplicable: true, basis: 'STOCK_PRICE_VOLUME', symbol, tfMin: 3, status: 'DETECTED', direction, studySide: direction === 'UP' ? 'CALL' : 'PUT', asOf: new Date(now).toISOString(), lastClosedAt: new Date(Math.floor(now / 180000) * 180000).toISOString(), source: 'FIXTURE_FINAL_1M', closedBars: 25,
    metrics: { movePct: direction === 'UP' ? 0.85 : -0.85, ema9: 1702, ema21: 1699, vwap: 1700, efficiency: 0.8, directionalFraction: 0.83, structureFraction: 0.75, pullbackPct: 0.12, extensionAtr: 0.8, relativeVolume: null }, reasons: ['પૂર્ણ થયેલી candlesમાં એક દિશાની ચાલ દેખાય છે.'], missing: ['સાપેક્ષ volume માટે પૂરતો આધાર મળ્યો નથી.'], thresholds: {} };
}
const movementIndices = ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX'];
function indexMovement(symbol = 'NIFTY', direction = 'UP', now = Date.now()) {
  const r = movement(symbol, direction, now);
  return { ...r, version: 'one-side-index-v1', instrumentKind: 'INDEX', volumeApplicable: false, basis: 'INDEX_PRICE_ONLY', metrics: { ...r.metrics, vwap: null, relativeVolume: null }, missing: [] };
}
module.exports = { contract, report, movement, indexMovement, movementIndices };
