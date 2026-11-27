'use strict';
// @test:unit  (S1 new-module contract suite; Testing Rule marker added 2026-11-27)
/* kit STEP 4 SUBSCRIPTION TIERS on subscription-manager.js: PRIO stocks (one-side RUNNING/STARTING, alerted, held) are
   trimmed after plain stocks; under budget pressure an own option outside the trimmed band is dropped at once (no
   3-strike / 15-min grace) so ATM±1 (T1) is never starved; adds go ATM-first. Synthetic master/feed, 0 network. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { SubscriptionManager } = require('../subscription-manager.js');

const T = Date.parse('2026-11-25T11:00:00+05:30');
const STOCKS = ['AAA', 'BBB', 'CCC'];
const cn = {
  foStocks: () => STOCKS.map((s, i) => ({ symbol: s, eqSecurityId: String(100 + i) })),
  expiriesOf: () => ['2026-12-29'],
  contractsOf: (u) => { const out = []; for (let i = 0; i < 21; i++) for (const t of ['CE', 'PE']) out.push({ securityId: String((STOCKS.indexOf(u) + 1) * 1000 + i * 2 + (t === 'PE' ? 1 : 0)), exchange: 'NSE', optionType: t, strike: 100 + i * 10 }); return out; },
};
const cfg0 = { enabled: true, dryRun: false, killSwitch: false, intervalSec: 60, moveTriggerPct: 0.5, moveCheckSec: 5, indices: [], stockStrikesEachSide: 3, indexStrikesEachSide: 10,
  nextExpiryIfDaysLeftLe: 2, dropBeyondStrikes: 3, dropAfterMin: 15, batchSize: 100, maxMsgPerSec: 1, perConnection: 5000, budgetPct: 90, maxConnections: 5, allowExtraConnections: false,
  alertConnectionPct: 90, alertRequiredMissingMin: 2, resyncCheckSec: 30, protectAlertMin: 30 };

function world({ budgetIds, prio = new Set(), other = 0 }) {
  const last = new Map(STOCKS.map((s, i) => [`NSE_EQ:${100 + i}`, { last_price: 200 }]));
  const wanted = new Map(), sent = new Set();
  for (let i = 0; i < other; i++) { wanted.set(`T0:${i}`, {}); sent.add(`T0:${i}`); }
  const feed = { last, wanted, sent, unwant(seg, ids) { for (const id of ids) { wanted.delete(`${seg}:${id}`); sent.delete(`${seg}:${id}`); } } };
  const opts = new Map();
  const W = { opts, index: { expiry: {} },
    registerOptions(list) { for (const x of list) { if (opts.has(x.key)) continue; opts.set(x.key, { key: x.key, seg: x.seg, id: x.id, meta: { sym: x.sym, type: x.type, strike: x.strike, expiry: x.expiry } }); wanted.set(`${x.seg}:${x.id}`, {}); sent.add(`${x.seg}:${x.id}`); } return list.length; },
    unregisterOptions(keys) { const out = []; for (const k of keys) { const x = opts.get(k); if (!x) continue; opts.delete(k); out.push({ seg: x.seg, id: x.id }); } return out; } };
  let cfg = { ...cfg0, perConnection: 5000, budgetPct: (budgetIds / 5000) * 100 };
  let clock = T;
  const M = new SubscriptionManager({ now: () => clock, cfgFn: () => cfg, cn, indexMeta: {}, feedFn: () => feed, wsBarsFn: () => W, a8Fn: () => new Set(), resultsFn: () => new Set(),
    positionsFn: () => new Set(), alertsFn: () => new Set(), runningFn: () => new Set(), prioFn: () => prio, emitFn: () => null,
    logDir: fs.mkdtempSync(path.join(os.tmpdir(), 'tiers-')), log: { warn() {}, log() {} } });
  const strikes = (sym) => [...new Set([...opts.values()].filter((o) => o.meta.sym === sym).map((o) => o.meta.strike))].sort((a, b) => a - b);
  return { M, last, wanted, strikes, step: (ms) => { clock += ms; }, setCfg: (x) => { cfg = { ...cfg, ...x }; } };
}
const run = (w) => { w.M.tick(); while (w.M.queue.length) w.M.flush(); };

test('PRIO stock keeps ±3 while plain stocks are trimmed first', () => {
  // full need 3 × 7 × 2 = 42; budget 30 → plain stocks to ±2 (5×2) / ±1, PRIO keeps more
  const w = world({ budgetIds: 30, prio: new Set(['AAA']) });
  run(w);
  assert.strictEqual(w.strikes('AAA').length, 7, `AAA (PRIO) ${w.strikes('AAA')}`);
  assert.ok(w.strikes('BBB').length < 7 && w.strikes('CCC').length < 7);
  assert.ok(w.wanted.size <= 30);
});

test('budget pressure: after a price move the old trimmed-out strikes drop at once; ATM±1 always streamed', () => {
  const w = world({ budgetIds: 18 });    // 3 stocks × ±1 × 2 = 18 → every stock at ±1
  run(w);
  assert.deepStrictEqual(w.strikes('AAA'), [190, 200, 210]);
  w.last.set('NSE_EQ:100', { last_price: 260 }); w.step(60e3);
  run(w);
  assert.deepStrictEqual(w.strikes('AAA'), [250, 260, 270], 'old band dropped immediately (no 15-min wait) and the new ATM±1 fits');
  assert.ok(w.wanted.size <= 18);
});

test('no pressure: the 3-strike / 15-min grace is unchanged', () => {
  const w = world({ budgetIds: 4500 });
  run(w);
  w.last.set('NSE_EQ:100', { last_price: 260 }); w.step(60e3);
  run(w);
  assert.ok(w.strikes('AAA').includes(170), 'old strikes stay inside the grace window when there is room');
});

test('T0 ids of other modules are never dropped; adds go ATM-first', () => {
  const w = world({ budgetIds: 40, other: 22 });   // 18 left → ±1 for all
  const P = w.M.plan();
  const first = P.adds.slice(0, 6).map((a) => a.strike);
  assert.ok(first.every((k) => k === 200), `first adds are ATM strikes: ${first}`);
  run(w);
  for (let i = 0; i < 22; i++) assert.ok(w.wanted.has(`T0:${i}`));
});

test('re-centre rule: ladder re-centres at most once per 5 min; live ATM±1 (T1) always streamed; no pressure', () => {
  const w = world({ budgetIds: 4500 });
  run(w);
  assert.deepStrictEqual(w.strikes('AAA'), [170, 180, 190, 200, 210, 220, 230]);
  w.last.set('NSE_EQ:100', { last_price: 240 }); w.step(60e3);
  run(w);
  const s1 = w.strikes('AAA');
  assert.ok(s1.includes(170) && s1.includes(230), 'anchored band kept inside 5 min');
  assert.ok(s1.includes(230) && s1.includes(240) && s1.includes(250), 'live ATM±1 added');
  assert.ok(!s1.includes(260) && !s1.includes(270), 'no full re-centre yet');
  w.step(5 * 60e3); run(w);
  assert.deepStrictEqual(w.strikes('AAA').filter((k) => k >= 210), [210, 220, 230, 240, 250, 260, 270], 'after 5 min the ladder re-centres on 240');
});
