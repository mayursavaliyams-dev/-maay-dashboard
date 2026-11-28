'use strict';
// @test:unit  (S1 new-module contract suite; Testing Rule marker added 2026-11-27)
/* stockFutures (26-11): each F&O STOCK's near-month FUTSTK is a plain feed id (F.want), never a ws-bars option; counted in
   capacity, sent first, unwanted when switched off; default off = plan unchanged. Synthetic master/feed, 0 network. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { SubscriptionManager } = require('../subscription-manager.js');

const T = Date.parse('2026-11-27T11:00:00+05:30');
const STOCKS = ['AAA', 'BBB'];
const cn = {
  foStocks: () => STOCKS.map((s, i) => ({ symbol: s, eqSecurityId: String(100 + i) })),
  expiriesOf: () => ['2026-12-29'],
  contractsOf: (u) => { const out = []; for (let i = 0; i < 11; i++) for (const t of ['CE', 'PE']) out.push({ securityId: String((STOCKS.indexOf(u) + 1) * 1000 + i * 2 + (t === 'PE' ? 1 : 0)), exchange: 'NSE', optionType: t, strike: 150 + i * 10 }); return out; },
  futureOf: (u) => ({ securityId: String(9000 + STOCKS.indexOf(u)), expiry: '2026-12-29' }),
};
const cfg0 = { enabled: true, dryRun: false, killSwitch: false, intervalSec: 60, moveTriggerPct: 0.5, moveCheckSec: 5, indices: [], stockStrikesEachSide: 1, indexStrikesEachSide: 10,
  nextExpiryIfDaysLeftLe: 2, dropBeyondStrikes: 3, dropAfterMin: 15, batchSize: 100, maxMsgPerSec: 1, perConnection: 5000, budgetPct: 90, maxConnections: 5, allowExtraConnections: false,
  alertConnectionPct: 90, alertRequiredMissingMin: 2, resyncCheckSec: 30, protectAlertMin: 30 };

function world(extra = {}) {
  const last = new Map(STOCKS.map((s, i) => [`NSE_EQ:${100 + i}`, { last_price: 200 }]));
  const wanted = new Map(), sent = new Set(), wantCalls = [];
  const feed = { last, wanted, sent,
    want(seg, ids) { wantCalls.push([seg, ids.slice()]); for (const id of ids) { wanted.set(`${seg}:${id}`, {}); sent.add(`${seg}:${id}`); } },
    unwant(seg, ids) { for (const id of ids) { wanted.delete(`${seg}:${id}`); sent.delete(`${seg}:${id}`); } } };
  const opts = new Map();
  const W = { opts, index: { expiry: {} },
    registerOptions(list) { for (const x of list) { if (opts.has(x.key)) continue; opts.set(x.key, { key: x.key, seg: x.seg, id: x.id, meta: { sym: x.sym, type: x.type, strike: x.strike, expiry: x.expiry } }); wanted.set(`${x.seg}:${x.id}`, {}); sent.add(`${x.seg}:${x.id}`); } return list.length; },
    unregisterOptions(keys) { const out = []; for (const k of keys) { const x = opts.get(k); if (!x) continue; opts.delete(k); out.push({ seg: x.seg, id: x.id }); } return out; } };
  let cfg = { ...cfg0, ...extra };
  const M = new SubscriptionManager({ now: () => T, cfgFn: () => cfg, cn, indexMeta: {}, feedFn: () => feed, wsBarsFn: () => W, a8Fn: () => new Set(), resultsFn: () => new Set(),
    positionsFn: () => new Set(), alertsFn: () => new Set(), runningFn: () => new Set(), prioFn: () => null, emitFn: () => null,
    logDir: fs.mkdtempSync(path.join(os.tmpdir(), 'futs-')), log: { warn() {}, log() {} } });
  return { M, W, feed, wanted, wantCalls, setCfg: (x) => { cfg = { ...cfg, ...x }; } };
}
const run = (w) => { w.M.tick(); while (w.M.queue.length) w.M.flush(); };

test('default (stockFutures absent/off): no FUTSTK in the plan, nothing wanted directly', () => {
  const w = world();
  run(w);
  assert.strictEqual(w.wantCalls.length, 0);
  assert.ok(![...w.wanted.keys()].some((k) => k === 'NSE_FNO:9000'));
  assert.strictEqual(w.M.last.futures.enabled, false);
  assert.strictEqual(w.wanted.size, 2 * 3 * 2, 'only the option bands (2 stocks × ±1 × CE/PE)');
});

test('enabled: one near-month future per stock via F.want (not ws-bars), sent first, counted in the plan', () => {
  const w = world({ stockFutures: { enabled: true } });
  const P = w.M.plan(T, { preview: true });
  assert.deepStrictEqual(P.adds.slice(0, 2).map((a) => a.key).sort(), ['NSE_FNO:9000', 'NSE_FNO:9001'], 'futures are the first adds');
  assert.strictEqual(P.summary.required, 2 * 3 * 2 + 2);
  run(w);
  assert.ok(w.wanted.has('NSE_FNO:9000') && w.wanted.has('NSE_FNO:9001'));
  assert.ok(![...w.W.opts.values()].some((o) => o.meta.type === 'FUT'), 'a future is never registered as a ws-bars option');
  assert.deepStrictEqual(w.wantCalls[0], ['NSE_FNO', [9000, 9001]]);
  assert.deepStrictEqual(w.M.last.futures, { enabled: true, required: 2, held: 0, toDrop: 0 });
  run(w);
  assert.strictEqual(w.M.last.futures.held, 2);
  assert.strictEqual(w.M.last.budget.otherIds, 0, 'own futures are not counted as another module\'s ids');
  assert.strictEqual(w.M.last.adds, 0, 'nothing re-added on the next plan');
});

test('switched off again: held futures are unwanted, options untouched', () => {
  const w = world({ stockFutures: { enabled: true } });
  run(w); run(w);
  const opts = w.W.opts.size;
  w.setCfg({ stockFutures: { enabled: false } });
  run(w);
  assert.ok(!w.wanted.has('NSE_FNO:9000') && !w.wanted.has('NSE_FNO:9001'));
  assert.strictEqual(w.W.opts.size, opts);
  assert.strictEqual(w.M.futKeys.size, 0);
});

test('a master without futureOf → stockFutures quietly off (plan unchanged)', () => {
  const w = world({ stockFutures: { enabled: true } });
  const cn2 = { ...cn }; delete cn2.futureOf; w.M.cn = cn2;
  run(w);
  assert.strictEqual(w.wantCalls.length, 0);
  assert.strictEqual(w.M.last.futures.enabled, false);
});
