'use strict';
/* @test:unit @test:integration @test:failure @test:performance — new module (29-09-2026): contract tests, no characterization (nothing prior to pin) */
/* option-orb at full size: 210 stocks → 1260 contracts; quote baskets ≤ 1000; ban list; indices. */
const assert = require('assert'); const path = require('path'); const os = require('os'); const fs = require('fs');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const DAY = '2026-10-01';
let clock = Date.parse(`${DAY}T09:14:00+05:30`); const realNow = Date.now; Date.now = () => clock;
const STOCKS = []; for (let i = 0; i < 211; i++) STOCKS.push('S' + i); STOCKS.push('BANNED');
const IDX = { NIFTY: 13, BANKNIFTY: 25, FINNIFTY: 27, MIDCPNIFTY: 442, SENSEX: 51 };
let next = 90000; const ids = new Map(), segOf = new Map();
const hist = {
  resolve: (s) => IDX[s] ? { securityId: String(IDX[s]), segment: 'IDX_I' } : STOCKS.includes(s) ? { securityId: String(1000 + STOCKS.indexOf(s)), segment: 'NSE_EQ' } : null,
  expiries: (s) => (IDX[s] ? ['2026-10-01', '2026-10-06'] : ['2026-10-27']),
  strikes: (s) => { const a = []; const b = IDX[s] ? 22000 : 1000; const st = IDX[s] ? 50 : 10; for (let k = b - 10 * st; k <= b + 10 * st; k += st) a.push(k); return a; },
  resolveOption: (sym, o) => { const k = `${sym}|${o.expiry}|${o.strike}|${o.type}`; if (!ids.has(k)) { ids.set(k, String(next++)); segOf.set(ids.get(k), sym === 'SENSEX' ? 'BSE_FNO' : 'NSE_FNO'); } return { securityId: ids.get(k), segment: segOf.get(ids.get(k)), instrument: IDX[sym] ? 'OPTIDX' : 'OPTSTK', lot: 75 }; },
  intraday: async () => [],
};
const calls = [];
const quoteBatch = async (seg, list) => { calls.push({ seg, n: list.length }); const o = {}; for (const id of list) o[id] = { last_price: seg === 'IDX_I' ? 22000 : seg === 'NSE_EQ' ? 1000 : 12, volume: 5, ohlc: { high: 13, low: 11 } }; return o; };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oos-'));
(async () => {
  console.log('option-orb scale\n');
  /* 05-10-2026: stocks only by default */
  const dirS = fs.mkdtempSync(path.join(os.tmpdir(), 'oos0-'));
  const o0 = require('../option-orb.js')(null, { dir: dirS, universe: () => STOCKS, quoteBatch, hist, noTimer: true, banList: async () => ({ ok: true, symbols: ['BANNED', 'S210'] }) });
  ok(o0.SET.indices === false, 'default: indices OFF — F&O stock options only (owner 05-10)');
  clock += 2000; await o0.tick(); clock = Date.parse(`${DAY}T09:15:02+05:30`); await o0.tick();
  ok([...o0.S.legs.values()].every((l) => !IDX[l.sym]) && o0.S.legs.size === 1260, `default run: ${o0.S.legs.size} contracts, 0 index contracts`);
  clock = Date.parse(`${DAY}T09:14:00+05:30`); calls.length = 0;
  const oo = require('../option-orb.js')(null, { dir, universe: () => STOCKS, quoteBatch, hist, noTimer: true, banList: async () => ({ ok: true, symbols: ['BANNED', 'S210'] }) });
  oo.SET.indices = true;   // the switch still works when the owner turns indices back on
  const t0 = realNow(); clock += 2000; await oo.tick(); clock = Date.parse(`${DAY}T09:15:04+05:30`); calls.length = 0; await oo.tick(); const ms = realNow() - t0;
  const legs = [...oo.S.legs.values()];
  const stockLegs = legs.filter((l) => !IDX[l.sym]).length, idxLegs = legs.filter((l) => IDX[l.sym]).length;
  ok(stockLegs === 1260, `210 stocks × 6 = ${stockLegs} stock contracts`);
  ok(!legs.some((l) => l.sym === 'BANNED' || l.sym === 'S210'), 'F&O ban-list stocks get no contracts');
  ok(idxLegs === 30, 'indices NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY, SENSEX: 6 each (30)');
  ok(legs.filter((l) => l.sym === 'SENSEX').every((l) => l.segment === 'BSE_FNO'), 'SENSEX options on BSE_FNO');
  ok(legs.filter((l) => IDX[l.sym]).every((l) => l.expiry === '2026-10-06'), 'index weekly expiring today → next weekly');
  const fno = calls.filter((c) => c.seg === 'NSE_FNO');
  ok(fno.length === 2 && fno.every((c) => c.n <= 1000) && fno.reduce((s, c) => s + c.n, 0) === 1260 + 24, `NSE_FNO basket in pieces ≤ 1000 (${fno.map((c) => c.n).join(' + ')})`);
  ok(oo.view().counts.priced === 1290, 'all 1290 contracts priced after one poll');
  ok(ms < 1500, `two polls of 1290 contracts took ${ms} ms (well inside the 2-s tick)`);
  Date.now = realNow; console.log(`\n${n} assertions passed`); process.exit(0);
})().catch((e) => { Date.now = realNow; console.error(e); process.exit(1); });
