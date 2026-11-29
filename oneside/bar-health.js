'use strict';

const CUTOFF_MINUTE = 9 * 60 + 20;

function build({ minute, symbols, bars } = {}) {
  const expected = [...new Set((symbols || []).map((s) => String(s || '').trim().toUpperCase()).filter(Boolean))].sort();
  if (!Number.isFinite(minute) || minute < CUTOFF_MINUTE) {
    return { status: 'PENDING', cutoff: '09:20 IST', expected: expected.length, withBars: null, zeroBars: null, missingSymbols: [] };
  }
  const missingSymbols = expected.filter((symbol) => {
    const rows = bars && typeof bars.get === 'function' ? bars.get(symbol) : bars && bars[symbol];
    return !Array.isArray(rows) || rows.length === 0;
  });
  return {
    status: expected.length === 0 ? 'UNIVERSE_UNAVAILABLE' : (missingSymbols.length ? 'GAP' : 'OK'),
    cutoff: '09:20 IST',
    expected: expected.length,
    withBars: expected.length - missingSymbols.length,
    zeroBars: missingSymbols.length,
    missingSymbols,
  };
}

module.exports = { build, CUTOFF_MINUTE };
