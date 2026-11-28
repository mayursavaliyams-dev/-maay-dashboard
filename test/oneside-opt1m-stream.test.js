'use strict';
// @test:unit  (S1 new-module contract suite; Testing Rule marker added 2026-11-27)
/* oneside/opt1m streaming build (26-11-2026 OOM fix): build() must write exactly what the old hold-every-tick build wrote
   (barsFromTicks over all of a contract's ticks) while keeping only per-minute state. Synthetic gzip tick files; 0 network. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const O = require('../oneside/opt1m');

const DAY = '2026-11-26';
const at = (hh, mm, ss = 0) => Date.parse(`${DAY}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}+05:30`);

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'opt1m-'));
  const store = path.join(root, 'store'), ticks = path.join(root, 'ticks', DAY);
  fs.mkdirSync(path.join(store, 'bhav'), { recursive: true }); fs.mkdirSync(ticks, { recursive: true });
  fs.writeFileSync(path.join(store, 'bhav', `BhavCopy_NSE_FO_0_0_0_${DAY.replace(/-/g, '')}_F_0000.csv`),
    'TradDt,FinInstrmTp,FinInstrmId,TckrSymb,FinInstrmNm\n' +
    `${DAY},STO,101,AAA,AAA26DEC100CE\n${DAY},STO,102,AAA,AAA26DEC100PE\n${DAY},IDO,103,NIFTY,NIFTY26D0125800CE\n${DAY},STO,104,BBB,BBB26DEC50CE\n`);
  /* rows in archive (receipt) order, across two hour files; out-of-order trade times, equal-time ties, missing vol/oi,
     a pre-listen trade (t < first receipt − 1 min), out-of-session and other-day trades, a contract not in the bhavcopy (999),
     zero / bad ltp, and one contract with no numeric r */
  const h10 = [
    { t: at(9, 14, 30), r: at(10, 5), id: 101, ltp: 5, vol: 10, oi: 1 },          // before the listening window (r0 − 1 min) → dropped
    { t: at(10, 4, 50), r: at(10, 5), id: 101, ltp: 6, vol: 20, oi: 2 },
    { t: at(10, 5, 10), r: at(10, 5, 11), id: 101, ltp: 7, vol: 30 },
    { t: at(10, 5, 10), r: at(10, 5, 12), id: 101, ltp: 7.5, vol: 31, oi: 3 },     // tie on t: last read wins close/oi/vol
    { t: at(10, 5, 2), r: at(10, 5, 13), id: 101, ltp: 6.5 },                      // out of order: earlier t → open
    { t: at(10, 9, 0), r: at(10, 9, 1), id: 101, ltp: 8, vol: 45, oi: 4 },          // gap minutes 10:06-10:08 filled v:0
    { t: at(10, 1, 0), r: at(10, 1, 1), id: 102, ltp: 3 },                          // no vol ever
    { t: at(10, 1, 30), r: at(10, 1, 31), id: 102, ltp: 0 },                        // bad ltp
    { t: at(10, 2, 0), r: at(10, 2, 1), id: 999, ltp: 9, vol: 1 },                  // not in bhavcopy
    { t: at(15, 31, 0), r: at(10, 2, 2), id: 103, ltp: 50, vol: 5 },                // out of session
    { t: at(10, 3, 0), r: null, id: 104, ltp: 2, vol: 7 },                          // no numeric r anywhere → no listen filter
  ];
  const h11 = [
    { t: at(10, 9, 30), r: at(11, 0, 1), id: 101, ltp: 7.8, vol: 44, oi: 5 },       // vol went DOWN → v clamps at 0 as before
    { t: at(10, 5, 10), r: at(11, 0, 2), id: 101, ltp: 7.9, vol: 32, oi: 6 },       // late equal-t tie read last → wins
    { t: at(10, 20, 0), r: at(11, 0, 3), id: 103, ltp: 51, oi: 9 },
    { t: Date.parse('2026-11-25T10:00:00+05:30'), r: at(11, 0, 4), id: 103, ltp: 52, vol: 6 },   // other day
    { t: at(9, 30, 0), r: null, id: 104, ltp: 2.5 },
  ];
  const gz = (rows) => zlib.gzipSync(rows.map((x) => JSON.stringify(x)).join('\n') + '\n');
  fs.writeFileSync(path.join(ticks, 'NSE_FNO-10.jsonl.gz'), gz(h10));
  fs.writeFileSync(path.join(ticks, 'NSE_FNO-11.jsonl.gz'), gz(h11));
  return { store, tickDir: path.join(root, 'ticks'), all: [...h10, ...h11] };
}

test('streaming build writes exactly what barsFromTicks over every tick gives (old build), per contract', async () => {
  const F = fixture();
  const r = await O.build(DAY, { storeRoot: F.store, tickDir: F.tickDir });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.ticksRead, F.all.length);
  assert.strictEqual(r.contractsStreamed, 4, 'contracts in the bhavcopy that appeared (999 excluded)');
  const names = { 101: 'AAA26DEC100CE', 102: 'AAA26DEC100PE', 103: 'NIFTY26D0125800CE', 104: 'BBB26DEC50CE' };
  let written = 0;
  for (const [id, name] of Object.entries(names)) {
    const want = O.barsFromTicks(F.all.filter((x) => x.id === Number(id)).map((x) => ({ t: x.t, r: x.r, ltp: x.ltp, vol: x.vol, oi: x.oi })), DAY);
    const f = path.join(F.store, 'opt1m', DAY, `${name}.json`);
    if (!want.length) { assert.ok(!fs.existsSync(f), `${name}: no bars → no file`); continue; }
    assert.strictEqual(fs.readFileSync(f, 'utf8'), JSON.stringify(want), `${name} byte-identical to the old build`);
    written++;
  }
  assert.strictEqual(r.files, written);
  const a = JSON.parse(fs.readFileSync(path.join(F.store, 'opt1m', DAY, 'AAA26DEC100CE.json'), 'utf8'));
  const b5 = a.find((x) => x.t === at(10, 5));
  assert.deepStrictEqual([b5.o, b5.c, b5.oi], [6.5, 7.9, 6], 'open = earliest t, close/oi = last read among equal t');
  assert.ok(a.some((x) => x.t === at(10, 7) && x.v === 0), 'gap minute filled flat');
  assert.ok(!a.some((x) => x.t === at(9, 14)), 'pre-listen trade dropped');
});

test('streaming build keeps memory to per-minute state (no per-tick arrays)', async () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'oneside', 'opt1m.js'), 'utf8');
  const build = src.slice(src.indexOf('async function build('));
  assert.ok(!/\.push\(\{ t: x\.t, r: x\.r/.test(build), 'build() no longer collects every tick');
  assert.ok(/streamBars\(/.test(build));
});
