#!/usr/bin/env node
/* Read-only: base-rate of forward 5-trading-day moves from NSE official EOD
   closes (data/events/events.db price_daily). For every symbol x day in a
   window, forward move = close[D+5]/close[D]-1. Outputs P(>+1%), P(<-1%),
   P(|.|<=1%) so signal hit-rates can be compared against the base rate.
   ALSO computes Wilson 95% CIs for the measured OI-signal hit-rates. */
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('C:/Users/Admin/Downloads/Expiry-Friday-5x/data/events/events.db', { readOnly: true });

const tdays = db.prepare("SELECT trade_date FROM trading_day WHERE session_type='REGULAR' ORDER BY trade_date").all().map(r => r.trade_date);
const tidx = new Map(tdays.map((d, i) => [d, i]));
const closes = {}; // sym -> array aligned to tdays (null if missing)
db.prepare("SELECT s.nse_symbol, p.trade_date, p.close FROM price_daily p JOIN symbol s ON s.symbol_id=p.symbol_id WHERE p.quality='OFFICIAL_EOD'").all()
  .forEach(r => {
    const i = tidx.get(r.trade_date);
    if (i === undefined) return;
    (closes[r.nse_symbol] ||= new Array(tdays.length).fill(null))[i] = r.close;
  });

const NFORW = 5, TH = 1.0;
function windowStats(fromDate, toDate, label) {
  // clamp to actual regular trading days (endpoints may be weekends/holidays)
  let i0 = tdays.findIndex(d => d >= fromDate); if (i0 < 0) i0 = tdays.length;
  let i1 = -1; for (let i = tdays.length - 1; i >= 0; i--) { if (tdays[i] <= toDate) { i1 = i; break; } }
  if (i1 < i0) { console.log(label + ': empty window'); return; }
  let up = 0, down = 0, amb = 0, pairs = 0;
  const all = [];
  for (const sym in closes) {
    const arr = closes[sym];
    for (let i = i0; i <= i1; i++) {
      const base = arr[i], fwd = arr[i + NFORW];
      if (base == null || fwd == null) continue;
      pairs++;
      const mv = (fwd - base) / base * 100;
      all.push(mv);
      if (mv > TH) up++;
      else if (mv < -TH) down++;
      else amb++;
    }
  }
  const mean = all.length ? all.reduce((a, b) => a + b, 0) / all.length : 0;
  const sd = all.length > 1 ? Math.sqrt(all.reduce((a, b) => a + (b - mean) * (b - mean), 0) / (all.length - 1)) : 0;
  all.sort((a, b) => a - b);
  const med = all.length ? all[Math.floor(all.length / 2)] : 0;
  console.log(label + ': pairs=' + pairs
    + '  P(>' + TH + '%)=' + (pairs ? (100 * up / pairs).toFixed(1) : '?') + '%'
    + '  P(<-' + TH + '%)=' + (pairs ? (100 * down / pairs).toFixed(1) : '?') + '%'
    + '  P(|.|<=' + TH + '%)=' + (pairs ? (100 * amb / pairs).toFixed(1) : '?') + '%'
    + '  mean fwd5d=' + mean.toFixed(2) + '% sd=' + sd.toFixed(2) + '% median=' + med.toFixed(2) + '%');
}
console.log('BASE RATES (NSE official EOD, all ' + Object.keys(closes).length + ' symbols in DB):');
windowStats('2026-08-03', '2026-10-30', 'last ~3 months (2026-08-03..2026-10-30 base dates)');
windowStats('2025-11-01', '2026-10-30', 'last ~12 months (2025-11-01..2026-10-30 base dates)');

// Wilson 95% CI for measured OI-signal hit rates
function wilson(k, n) {
  if (!n) return null;
  const z = 1.96, p = k / n;
  const den = 1 + z * z / n;
  const c = (p + z * z / (2 * n) - z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))) / den;
  const d = (p + z * z / (2 * n) + z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))) / den;
  return [Math.round(100 * c), Math.round(100 * d)];
}
console.log('\nMEASURED OI-SIGNAL HIT-RATES (95% Wilson CI), fwd 5d, threshold |move|>1%:');
const cells = [
  ['5%', 'CALL', 7, 11], ['5%', 'PUT', 3, 18], ['5%', 'overall', 10, 29],
  ['25%', 'CALL', 1, 3], ['25%', 'PUT', 2, 5], ['25%', 'overall', 3, 8],
  ['50%', 'CALL', 1, 2], ['50%', 'overall', 1, 2],
];
for (const [th, side, h, n] of cells) {
  const ci = wilson(h, n);
  console.log('  OI>=' + th + ' ' + side.padEnd(8) + ': ' + h + '/' + n + ' = ' + Math.round(100 * h / n) + '%  CI95=[' + (ci ? ci[0] + '-' + ci[1] : 'n/a') + '%]');
}
console.log('\nCAVEAT: base rate = unconditional stock-day forward move (NSE bhavcopy). Signal cells are tiny samples (n=2-29).');
