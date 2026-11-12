'use strict';
// read-only view of the price-check part of public/one-side-coverage.json
const j = require('../../public/one-side-coverage.json').prices;
console.log(JSON.stringify({ day: j.day, nseFile: j.nseFile, summary: j.summary }));
for (const v of ['PARTIAL', 'MISMATCH', 'NO_BOT_CANDLES', 'NO_NSE_ROW']) {
  const r = j.rows.filter((x) => x.verdict === v);
  console.log(v, r.length, r.slice(0, 8).map((x) => x.sym + ' dO' + x.dOpen + ' dH' + x.dHigh + ' dL' + x.dLow + ' ' + (x.bot ? x.bot.first + '-' + x.bot.last + ' n' + x.bot.bars : '')).join(' | '));
}
const m = j.rows.filter((x) => x.volPct != null).map((x) => x.volPct).sort((a, b) => a - b);
const c = j.rows.filter((x) => x.closeDiffPct != null).map((x) => Math.abs(x.closeDiffPct)).sort((a, b) => a - b);
console.log('vol% of NSE: min', m[0], 'median', m[m.length >> 1], 'max', m[m.length - 1], '| |last bar vs official close| median', c[c.length >> 1], 'max', c[c.length - 1]);
const p = j.rows.filter((x) => x.verdict === 'PARTIAL');
console.log('PARTIAL split: open only', p.filter((x) => !x.openOk && x.highOk && x.lowOk).length, 'high/low only', p.filter((x) => x.openOk).length, 'both', p.filter((x) => !x.openOk && !(x.highOk && x.lowOk)).length);
