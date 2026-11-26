/* TEST CATEGORIES — @test:unit @test:failure
   dhan-feed-pool.js (26-11-2026): N Dhan WebSocket shards behind the DhanTickFeed surface. In-process fake WebSocket,
   controllable clock — 0 network, 0 Dhan. */
'use strict';
const assert = require('assert');
const EventEmitter = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const flush = () => new Promise((r) => setImmediate(r));

process.env.DHAN_CLIENT_CODE = 'TESTCLIENT';
process.env.DHAN_WS_IDLE_MS = String(24 * 3600e3);
const SOCKETS = [];
class FakeWS extends EventEmitter {
  constructor(url) { super(); this.url = url; this.sentMsgs = []; this.closed = false; SOCKETS.push(this); }
  send(m) { this.sentMsgs.push(JSON.parse(m)); }
  ping() {}
  close() { if (this.closed) return; this.closed = true; setImmediate(() => this.emit('close', 1000, 'stop')); }
}
let clock = Date.parse('2026-11-27T10:00:00+05:30');
const now = () => clock;
const { DhanFeedPool, UnionMap } = require('../dhan-feed-pool');
const TF = require('../dhan-tick-feed');
const mk = (o = {}) => new DhanFeedPool({ connections: 3, perShardCap: 3, staggerMs: 3000, WebSocketImpl: FakeWS, now,
  tokenProvider: async () => ({ ok: true, token: 'tok' }), ...o });
function tickerPkt(segc, id, ltp) { const b = Buffer.alloc(16); b.writeUInt8(2, 0); b.writeUInt16LE(16, 1); b.writeUInt8(segc, 3); b.writeUInt32LE(id, 4); b.writeFloatLE(ltp, 8); b.writeUInt32LE(1, 12); return b; }
function disconnectPkt(code) { const b = Buffer.alloc(10); b.writeUInt8(50, 0); b.writeUInt16LE(10, 1); b.writeUInt8(0, 3); b.writeUInt32LE(0, 4); b.writeUInt16LE(code, 8); return b; }
const sizes = (p) => p.shards.map((s) => s.wanted.size);

(async () => {
  console.log('dhan-feed-pool');

  /* 1. routing: shard 0 fills first, then the most free room; cap per shard; every shard full → refused */
  {
    const p = mk();
    p.want('NSE_EQ', [1, 2, 3, 4, 5, 6, 7]);
    ok(p.shards[0].wanted.size === 3 && sizes(p).reduce((a, b) => a + b) === 7 && Math.max(...sizes(p)) <= 3, `shard 0 fills first to its cap, the rest spread (${sizes(p)})`);
    p.want('NSE_EQ', [8, 9, 10]);
    ok(sizes(p).every((x) => x === 3) && p.refused === 1, `no shard above perShardCap; the 10th id is refused and counted (${sizes(p)}, refused ${p.refused})`);
    const o4 = p.ownerOf('NSE_EQ:4');
    p.want('NSE_EQ', [4, 4, 5]);
    ok(p.ownerOf('NSE_EQ:4') === o4 && sizes(p).every((x) => x === 3), 'ownership is stable: wanting a held id again never moves or duplicates it');
    ok(p.wanted.size === 9 && p.wanted.has('NSE_EQ:9') && p.wanted.get('NSE_EQ:1').id === 1 && [...p.wanted.keys()].length === 9 && p.wanted instanceof UnionMap,
      'wanted is a read-only union over the shards (size / has / get / keys)');
    const r = p.unwant('NSE_EQ', [4, 99]);
    ok(r.removed === 1 && p.ownerOf('NSE_EQ:4') === null && p.wanted.size === 8, 'unwant routes to the owner shard and releases ownership');
    p.want('NSE_EQ', [11]);
    ok(p.wanted.size === 9 && p.refused === 1, 'the freed slot is reused');
    p.stop();
  }

  /* 2. staggered open: only shard 0 connects first; shard 1 waits until shard 0 is open + staggerMs */
  {
    await flush(); await flush(); SOCKETS.length = 0;
    const p = mk({ perShardCap: 2 });
    p.want('NSE_EQ', [1, 2, 3, 4]);
    await flush(); await flush();
    ok(SOCKETS.length === 1, `before shard 0 is open only ONE socket exists (${SOCKETS.length})`);
    const ws0 = SOCKETS[0]; ws0.emit('open');
    ok(p.shards[0].open && ws0.sentMsgs.length === 1 && ws0.sentMsgs[0].InstrumentCount === 2, 'shard 0 opens and subscribes only ITS ids');
    await p.shards[1]._connect(); await flush();
    ok(SOCKETS.length === 1, 'shard 1 still waits: the stagger time has not passed');
    clock += 3000;
    await p.shards[1]._connect(); await flush();
    ok(SOCKETS.length === 2, 'after staggerMs shard 1 connects');
    const ws1 = SOCKETS[1]; ws1.emit('open');
    ok(ws1.sentMsgs[0].InstrumentList.map((x) => x.SecurityId).join(',') === '3' && p.ownerOf('NSE_EQ:4') === 2, 'ids beyond shard 0 go to the most free room (3 → shard 1, 4 → shard 2); shard 1 subscribes only id 3');

    /* 3. ticks re-emitted, quote / take / snapshot route to the owner shard, merged sent/seen */
    const ticks = []; p.on('tick', (k, q) => ticks.push([k, q.last_price]));
    ws1.emit('message', tickerPkt(1, 3, 250.5));
    ws0.emit('message', tickerPkt(1, 1, 101));
    ok(ticks.length === 2 && ticks[0][0] === 'NSE_EQ:3' && ticks[0][1] === 250.5, "'tick' is re-emitted with the same (key, quote) signature");
    ok(p.quote('NSE_EQ', 3).last_price === 250.5 && p.quote('NSE_EQ', 1).last_price === 101 && p.quote('NSE_EQ', 77) === null, 'quote routes by owner; an unowned id → null (REST answers it)');
    const t = p.take('NSE_EQ', [1, 3, 2, 77]);
    ok(t.out['1'] && t.out['3'] && t.need.includes(2) && t.need.includes(77), 'take merges served ids across shards; the rest are "need"');
    ok(p.sent.size === 3 && p.seen.has('NSE_EQ:3') && p.last.get('NSE_EQ:3').last_price === 250.5, 'sent / seen / last unions see every shard');
    ok(p.connectionIdOf('NSE_EQ:3') === p.shards[1].connectionId && p.last.get('NSE_EQ:3').priceConnection === p.connectionIdOf('NSE_EQ:3'), 'connectionIdOf(key) = the owner shard connection (feed-quality uses it)');
    const st = p.status();
    ok(st.shards.length === 3 && st.shards[0].wanted === 2 && st.shards[1].open && st.pool.capacity === 6 && st.wanted === 4 && st.live === true, 'status(): pool summary + per-shard rows');

    /* 4. a shard close carries its keys (ws-bars breaks only those candles) */
    const closes = []; p.on('close', (info) => closes.push(info));
    ws1.emit('close', 1006, 'drop'); await flush();
    ok(closes.length === 1 && closes[0].shard === 1 && closes[0].keys.has('NSE_EQ:3') && !closes[0].keys.has('NSE_EQ:1'), "'close' names the shard and ITS keys only");
    ok(p.shards[0].open && p.quote('NSE_EQ', 1) && p.quote('NSE_EQ', 3) === null, 'shard 0 keeps serving; the closed shard serves nothing old');

    /* 5. Dhan 805 on ANY shard → the NEWEST active extra shard is stopped, DEGRADED, its ids unplaced, alert; shard 0 untouched */
    clock += 3000; await p.shards[1]._connect(); await flush(); SOCKETS[2].emit('open');
    clock += 3000; await p.shards[2]._connect(); await flush();
    const ws2 = SOCKETS[SOCKETS.length - 1]; ws2.emit('open');
    ok(p.shards[2].open && p.shards[2].sent.has('NSE_EQ:4'), 'shard 2 open with id 4');
    const alerts = []; p.on('alert', (a) => alerts.push(a));
    ws0.emit('message', disconnectPkt(805));
    ok(p.state === 'DEGRADED' && p.disabled.has(2) && !p.disabled.has(0) && !p.disabled.has(1), '805 → newest extra shard (2) stopped, shard 0 and 1 kept');
    ok(p.unplaced.has('NSE_EQ:4') && p.unplaced.size === 1 && p.shards[0].wanted.size === 2 && p.shards[1].wanted.size === 1, 'its ids are reported unplaced — nothing moved silently into another socket');
    ok(alerts.length === 1 && alerts[0].stopped === 2 && /805/.test(alerts[0].why) && closes.some((c) => c.shard === 2), "an 'alert' and a shard 'close' are emitted");
    ok(p.shards[0].pausedUntil > clock, "shard 0 keeps the single feed's own 805 pause (behaviour unchanged)");
    p.want('NSE_EQ', [4]);
    ok(p.shards[2].wanted.size === 1 && !p.shards[2].open && p.quote('NSE_EQ', 4) === null, 'a stopped shard is never re-routed or reconnected');
    await p.shards[2]._connect(); await flush();
    ok(!p.shards[2].open && !p.shards[2].connecting, 'the stopped shard refuses to reconnect (gate)');
    ok(p.status().pool.active === 2 && p.status().pool.capacity === 4 && p.status().pool.state === 'DEGRADED', 'capacity shrinks to the active shards');
    p.stop();
  }

  /* 6. setFull before routing is remembered for the shard that later owns the id; tap propagates */
  {
    const p = mk({ perShardCap: 1 });
    const tapped = []; p.tap = (k) => tapped.push(k);
    p.setFull('NSE_EQ', [7]);
    p.want('NSE_EQ', [6, 7]);
    const s7 = p.shards[p.ownerOf('NSE_EQ:7')];
    ok(s7.full.has('NSE_EQ:7') && p.full.has('NSE_EQ:7'), 'setFull on a not-yet-routed id reaches its owner shard (FULL mode there)');
    ok(p.shards.every((s) => s.tap === p.tap), 'tap (tick-archive / collector) is set on every shard');
    p.stop();
  }

  /* 7. subscription-manager on the pool: capacity = perShardCap × active shards; status lists every shard */
  {
    const { SubscriptionManager } = require('../subscription-manager.js');
    const STOCKS = ['AAA', 'BBB', 'CCC'];
    const cn = { foStocks: () => STOCKS.map((s, i) => ({ symbol: s, eqSecurityId: String(100 + i) })), expiriesOf: () => ['2026-12-29', '2027-01-25'],
      contractsOf: (u, e) => { const out = []; for (let i = 0; i < 21; i++) for (const t of ['CE', 'PE']) out.push({ securityId: String((e === '2027-01-25' ? 50000 : 0) + (STOCKS.indexOf(u) + 1) * 1000 + i * 2 + (t === 'PE' ? 1 : 0)), exchange: 'NSE', optionType: t, strike: 100 + i * 10 }); return out; } };
    const run = (pool, cfgX = {}) => {
      const cfg = { enabled: true, dryRun: false, killSwitch: false, intervalSec: 60, moveTriggerPct: 0.5, moveCheckSec: 5, indices: [], stockStrikesEachSide: 3, indexStrikesEachSide: 10,
        nextExpiryIfDaysLeftLe: 2, dropBeyondStrikes: 3, dropAfterMin: 15, batchSize: 100, maxMsgPerSec: 1, perConnection: 5000, budgetPct: 0.36, maxConnections: 5, allowExtraConnections: false,
        alertConnectionPct: 90, alertRequiredMissingMin: 2, resyncCheckSec: 30, protectAlertMin: 30, ...cfgX };
      const opts = new Map();
      const W = { opts, index: { expiry: {} },
        registerOptions(list) { for (const x of list) { if (opts.has(x.key)) continue; opts.set(x.key, { key: x.key, seg: x.seg, id: x.id, meta: { sym: x.sym, type: x.type, strike: x.strike, expiry: x.expiry } }); pool.want(x.seg, [x.id]); } return list.length; },
        unregisterOptions(keys) { const out = []; for (const k of keys) { const x = opts.get(k); if (!x) continue; opts.delete(k); out.push({ seg: x.seg, id: x.id }); } return out; } };
      pool.want('NSE_EQ', [100, 101, 102]);
      for (const s of pool.shards || [pool]) for (const [k] of s.wanted) if (k.startsWith('NSE_EQ:')) s.last.set(k, { last_price: 200 });
      const M = new SubscriptionManager({ now: () => clock, cfgFn: () => cfg, cn, indexMeta: {}, feedFn: () => pool, wsBarsFn: () => W, a8Fn: () => new Set(), resultsFn: () => new Set(),
        positionsFn: () => new Set(), alertsFn: () => new Set(), runningFn: () => new Set(), prioFn: () => new Set(), emitFn: () => null,
        logDir: fs.mkdtempSync(path.join(os.tmpdir(), 'pool-subs-')), log: { warn() {}, log() {} } });
      M.tick(); while (M.queue.length) M.flush();
      return { M, W };
    };
    const single = new TF.DhanTickFeed({ WebSocketImpl: FakeWS, now, tokenProvider: async () => ({ ok: true, token: 'tok' }) });
    const a = run(single);
    const pool = mk({ connections: 2, perShardCap: 18 });
    const b = run(pool);
    ok(single.wanted.size <= 18, `single feed: everything fits ONE connection budget (18 ids incl. 3 underlyings: ${single.wanted.size})`);
    ok(pool.wanted.size > single.wanted.size && pool.wanted.size <= 36 && pool.shards[1].wanted.size > 0, `pool of 2: capacity doubles and spills into shard 2 (${pool.wanted.size} = ${sizes(pool)})`);
    const st = b.M.status();
    ok(st.connections.length === 2 && st.connections[1].count === pool.shards[1].wanted.size && st.pool && st.pool.connections === 2, '/api/subscriptions/status lists every shard + pool summary');
    ok(a.M.status().connections.length === 1 && a.M.status().pool === null, 'single feed: status shape unchanged (one connection, pool null)');
    /* nextMonth (default off): when on, every stock also streams the next expiry at its own width */
    const big = mk({ connections: 2, perShardCap: 4500 });
    const c = run(big, { budgetPct: 90, nextMonth: { enabled: true, strikesEachSide: 5 } });
    const exps = new Set([...c.W.opts.values()].map((o) => o.meta.expiry));
    const nextN = [...c.W.opts.values()].filter((o) => o.meta.expiry === '2027-01-25' && o.meta.sym === 'AAA').length;
    const curN = [...c.W.opts.values()].filter((o) => o.meta.expiry === '2026-12-29' && o.meta.sym === 'AAA').length;
    ok(exps.has('2027-01-25') && nextN === 22 && curN === 14, `nextMonth on: next expiry at ±5 (22 legs), current stays ±3 (14 legs) [${nextN}/${curN}]`);
    const off = mk({ connections: 2, perShardCap: 4500 });
    const d = run(off, { budgetPct: 90 });
    ok(![...d.W.opts.values()].some((o) => o.meta.expiry === '2027-01-25'), 'nextMonth absent/off: no next expiry (behaviour unchanged)');
    for (const x of [single, pool, big, off]) x.stop();
  }

  /* 7b. ws-bars: a shard 'close' breaks only that shard's candles; the single feed's bare 'close' breaks all (unchanged) */
  {
    const { WsBars } = require('../ema-scanner/ws-bars');
    const wb = new WsBars({ now, feed: () => null });
    const broken = [];
    const mkRoute = (k) => ({ builder: { wsBreak: () => broken.push(k) }, key: k });
    for (const k of ['NSE_FNO:1', 'NSE_FNO:2', 'NSE_FNO:3']) wb.routes.set(k, mkRoute(k));
    wb._onClose({ shard: 1, keys: new Set(['NSE_FNO:2']) });
    ok(broken.join(',') === 'NSE_FNO:2', 'ws-bars: a pool shard close breaks only the keys of that shard');
    broken.length = 0; wb._onClose();
    ok(broken.length === 3, 'ws-bars: the single feed close (no argument) still breaks every candle');
  }

  /* 8. the switch: feedPool off (today's config) → shared() is the single DhanTickFeed */
  {
    TF._resetShared();
    /* 26-11 20:13 the live config turned the pool ON (owner order): check the live config is either off or a valid pool, then test the OFF path explicitly */
    const live = TF.poolConfig();
    ok(live === null || (live.connections >= 2 && live.connections <= 5 && live.perShardCap <= 5000), 'config/subscriptions.json feedPool → null (off) or a valid pool (2..5 sockets, <= 5,000 per socket)');
    const f = TF.shared({ pool: null, tokenProvider: async () => ({ ok: true, token: 'tok' }), WebSocketImpl: FakeWS });
    ok(f instanceof TF.DhanTickFeed && !f.isPool, 'shared() returns the single DhanTickFeed exactly as before');
    TF._resetShared();
    const g = TF.shared({ pool: { connections: 2, perShardCap: 10, staggerMs: 3000 }, tokenProvider: async () => ({ ok: true, token: 'tok' }), WebSocketImpl: FakeWS });
    ok(g.isPool && g.shards.length === 2 && g.shards.every((s) => s.tap === g.tap), 'an enabled pool config → shared() returns the pool (archive/collector taps on every shard)');
    TF._resetShared();
    const h = new DhanFeedPool({ connections: 9, perShardCap: 9999 });
    ok(h.connections === 5 && h.perShardCap === 5000, 'hard ceilings: ≤ 5 connections, ≤ 5,000 ids per socket');
  }

  console.log(`\ndhan-feed-pool: ${n} passed`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
