'use strict';
// @test:unit  (S1 new-module contract suite; Testing Rule marker added 2026-11-27)
const test = require('node:test');
const assert = require('node:assert');
const BU = require('../oneside/optflow-buildup');

const H = 'TradDt,FinInstrmTp,TckrSymb,XpryDt,ClsPric,PrvsClsgPric,OpnIntrst,ChngInOpnIntrst';
test('parse: picks largest-OI stock future and labels 4 states', () => {
  const csv = [H,
    '2026-11-23,STF,AAA,2026-12-29,110,100,2000,1000',   // +10%, OI +100% -> LONG_BUILDUP
    '2026-11-23,STF,AAA,2026-11-23,110,100,50,10',       // smaller OI, ignored
    '2026-11-23,STF,BBB,2026-12-29,90,100,1500,500',     // -10%, OI up -> SHORT_BUILDUP
    '2026-11-23,STF,CCC,2026-12-29,105,100,500,-500',    // up, OI down -> SHORT_COVERING
    '2026-11-23,STF,DDD,2026-12-29,95,100,800,-200',     // down, OI down -> LONG_UNWINDING
    '2026-11-23,STO,EEE,2026-12-29,95,100,800,-200',     // option, ignored
    '2026-11-23,STF,FFF,2026-12-29,100,100,800,100'      // flat price -> no label
  ].join('\n');
  const prev = new Map([['AAA|2026-12-29', 100], ['BBB|2026-12-29', 100], ['CCC|2026-12-29', 100], ['DDD|2026-12-29', 100], ['FFF|2026-12-29', 100]]);
  const r = BU.parse(csv, prev);
  assert.equal(r.day, '2026-11-23');
  const m = Object.fromEntries(r.rows.map((x) => [x.symbol, x.state]));
  assert.deepEqual(m, { AAA: 'LONG_BUILDUP', BBB: 'SHORT_BUILDUP', CCC: 'SHORT_COVERING', DDD: 'LONG_UNWINDING' });
  assert.equal(r.rows.every((x) => x.side === 'WAIT'), true);
  assert.equal(r.rows.find((x) => x.symbol === 'AAA').oiChgPct, 100);
});
test('parse: missing columns -> empty', () => assert.deepEqual(BU.parse('a,b\n1,2'), { day: null, rows: [] }));
test('load: real held bhav gives rows', () => {
  const b = BU.load(require('path').join(__dirname, '..'));
  if (!b.file) return;
  assert.ok(b.rows.length > 50, 'rows ' + b.rows.length);
});
