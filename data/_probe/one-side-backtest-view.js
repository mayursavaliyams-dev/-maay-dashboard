'use strict';
// read-only view of an outputs/one-side-backtest/*.json result: node data/_probe/one-side-backtest-view.js <file>
const j = require(require('path').resolve(process.argv[2]));
const f = (s) => (s && s.n ? `n${s.n} mean ${s.mean} med ${s.median} +${s.positivePct}%` : 'n0');
console.log(j.generatedAt, j.range, 'sessions', j.days.length, 'stocks', j.symbols, 'decisions', j.decisions, 'events', j.events);
console.log('skipped', JSON.stringify(j.skipped), 'assumptions', j.assumptions.length);
for (const kind of Object.keys(j.summary)) {
  const k = j.summary[kind];
  console.log('\n##', kind);
  for (const g of ['all', 'UP', 'DOWN']) console.log(g.padEnd(5), 'events', k[g].events, '| 9m', f(k[g].m9), '| 18m', f(k[g].m18), '| 30m', f(k[g].m30), '| 60m', f(k[g].m60), '| EOD', f(k[g].eod), '| MFE med', k[g].mfe.median, 'MAE med', k[g].mae.median);
  console.log('by day:'); for (const d of k.byDay) console.log(' ', d.day, 'ev', String(d.events).padStart(5), '| 18m', f(d.m18), '| EOD', f(d.eod));
  console.log('by hour:'); for (const d of k.byHour) console.log(' ', d.hour, 'ev', String(d.events).padStart(5), '| 18m', f(d.m18), '| 60m', f(d.m60), '| EOD', f(d.eod));
}
console.log('\ncoverage by day:'); for (const d of j.coverageByDay) console.log(' ', d.day, d.basis, 'members', d.members, 'fullDay', d.stocksWithFullDay, 'anyData', d.stocksWithAnyData, 'evaluated', d.stocksEvaluated, 'oneSide', d.oneSide, 'st', d.st);
console.log('\nwait reasons:'); for (const w of j.waitReasons.slice(0, 12)) console.log(' ', String(w.n).padStart(7), w.reason);
if (j.bigMoves) {
  const b = j.bigMoves, g = (s) => `days ${s.days} caught ${s.caught} (${s.caughtPct}%) medianTime ${s.medianTime} | fromOpen med ${s.fromOpenPct.median} | left med ${s.leftToLastPct.median} mean ${s.leftToLastPct.mean} +${s.leftToLastPct.positivePct}% | caught<2% ${s.caughtBefore2Pct} | left>=2% ${s.leftAtLeast2Pct}`;
  console.log('\n## BIG MOVES', JSON.stringify(b.band), 'stockDays', b.stockDays, 'oneSideEvents', b.oneSideEvents, 'onNetBigDays', b.oneSideEventsOnNetBigDays);
  for (const k of ['oneSide', 'stEma']) for (const s of ['net', 'netUp', 'netDown', 'peak']) console.log(k.padEnd(8), s.padEnd(8), g(b[k][s]));
  console.log('by day:'); for (const d of b.byDay) console.log(' ', d.day, 'netBig', d.netBigDays, 'up', d.up, 'down', d.down, 'caught', d.caughtOneSide);
  console.log('top:'); for (const d of b.days.filter((x) => x.netBig).slice(0, 25)) console.log(' ', d.day, d.sym.padEnd(11), d.dir.padEnd(4), 'net', d.netPct, 'peak', d.peakPct, '| oneSide', d.oneSide ? `${d.oneSide.at} @${d.oneSide.fromOpenPct}% left ${d.oneSide.leftToLastPct}%` : 'NOT CAUGHT', '| against', d.oneSideAgainst);
}
