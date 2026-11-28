'use strict';
// @test:unit @test:regression
/* tools/nse-positioning.js parsers — offline, real file shapes from NSE (27-11-2026). */
const test = require('node:test');
const assert = require('node:assert');
const P = require('../tools/nse-positioning');

test('participant OI: rows per client type, net long-short per segment', () => {
  const t = '""Participant wise Open Interest (no. of contracts) in Equity Derivatives as on Nov 27, 2026"",,,\n' +
    'Client Type,Future Index Long,Future Index Short,Future Stock Long,Future Stock Short       ,Option Index Call Long,Option Index Put Long,Option Index Call Short,Option Index Put Short\n' +
    'FII,36644,129516,3397359,2555574,738171,840936,902148,526515\n';
  const p = P.parsePoi(t);
  assert.strictEqual(p.asOf, 'Nov 27, 2026');
  assert.deepStrictEqual(P.netOf(p.rows.FII), { idxFut: -92872, stkFut: 841785, idxCall: -163977, idxPut: 314421 });
});

test('combined OI: used % of MWPL and ban flag', () => {
  const t = 'Date, ISIN, Scrip Name, NSE Symbol, MWPL, Open Interest, Future Equivalent Open Interest, Limit for Next Day\n' +
    '27-NOV-2026,INE702C01027,APL APOLLO TUBES LTD,APLAPOLLO,22910401,55219150,22389742.79,No Fresh Positions\n' +
    '27-NOV-2026,INE466L01038,360 ONE WAM LIMITED,360ONE,57218515,7522500,4501942.76,49855646\n';
  const r = P.parseCoi(t);
  assert.strictEqual(r[0].sym, 'APLAPOLLO'); assert.strictEqual(r[0].ban, true); assert.strictEqual(r[0].usedPct, 97.7);
  assert.strictEqual(r[1].ban, false); assert.strictEqual(r[1].usedPct, 7.9); assert.strictEqual(r[1].nextLimit, 49855646);
});

test('ban list file', () => {
  assert.deepStrictEqual(P.parseBan('Securities in Ban For Trade Date 27-NOV-2026:\n1,APLAPOLLO\n2,MANAPPURAM\n'), { date: '27-NOV-2026', symbols: ['APLAPOLLO', 'MANAPPURAM'] });
});
