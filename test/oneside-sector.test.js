'use strict';
// @test:unit  (S1 new-module contract suite; Testing Rule marker added 2026-11-27)
/* sector on every ONE-SIDE board row + /api/continuous/sectors counts (S2 sector strip). 0 network. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const S = require('../oneside/sector');
const SC = require('../oneside/scanner');

test('sectorOf: master sector, else NSE industry, else null (never guessed)', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sec-')), 'm.json');
  fs.writeFileSync(f, JSON.stringify([
    { nse_symbol: 'aaa', sector: 'Information Technology', nse_industry: 'IT' },
    { nse_symbol: 'BSE', sector: null, nse_industry: 'Financial Services' },
    { nse_symbol: 'ZZZ', sector: '', nse_industry: null }]));
  assert.strictEqual(S.sectorOf('AAA', f), 'Information Technology');
  assert.strictEqual(S.sectorOf('bse'), 'Financial Services');
  assert.strictEqual(S.sectorOf('ZZZ'), null);
  assert.strictEqual(S.sectorOf('NOPE'), null);
  S._reset();
});

test('real master covers the F&O universe (218/218 with a sector)', () => {
  const fo = require('../contract-name').foStocks().map((x) => x.symbol);
  const n = fo.filter((s) => S.sectorOf(s)).length;
  assert.ok(fo.length >= 200 && n === fo.length, `${n} of ${fo.length}`);
});

test('board rows carry sector from ctx; sectors() counts RUNNING up/down and total per sector', () => {
  const ctxBy = { AAA: { sector: 'IT' }, BBB: { sector: 'IT' }, CCC: { sector: 'Banks' }, DDD: { sector: null } };
  const sc = new SC.OneSideScanner({ day: '2026-11-25', ctxBy });
  const put = (sym, state, dir) => sc.sym.set(sym, { symbol: sym, sm: { state, dir }, last: { t: 1, dir }, lastR: { score: 7 }, dataGap: false, timeline: [] });
  put('AAA', 'RUNNING', 1); put('BBB', 'RUNNING', -1); put('CCC', 'STARTING', 1); put('DDD', 'RUNNING', 1);
  const rows = sc.rows();
  assert.deepStrictEqual(rows.map((r) => [r.symbol, r.sector]), [['AAA', 'IT'], ['BBB', 'IT'], ['CCC', 'Banks'], ['DDD', null]]);
  const sec = sc.sectors();
  assert.deepStrictEqual(sec, [{ sector: 'IT', runningUp: 1, runningDown: 1, total: 2 }, { sector: 'Banks', runningUp: 0, runningDown: 0, total: 1 }]);
});
