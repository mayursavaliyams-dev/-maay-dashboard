'use strict';
// @test:unit  (S1 new-module contract suite; Testing Rule marker added 2026-11-27)
/* option-freshness (26-11 owner): FRESH / QUOTE_ONLY / STALE + ages carried by the Dhan tick feed. 0 network. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const OF = require('../option-freshness');

const CFG = { freshRecvMs: 3000, freshTradeMs: 60000, staleRecvMs: 30000 };

test('classify: FRESH needs a recent packet AND a recent trade; QUOTE_ONLY uses the bid/ask mid; STALE has no reference', () => {
  assert.deepStrictEqual(OF.classify({ recvAgeMs: 500, lttAgeMs: 2000, ltp: 10, bid: 9.9, ask: 10.1 }, CFG).state, 'FRESH');
  assert.strictEqual(OF.classify({ recvAgeMs: 500, lttAgeMs: 2000, ltp: 10 }, CFG).ref, 10);
  const q = OF.classify({ recvAgeMs: 500, lttAgeMs: 90e3, ltp: 10, bid: 11, ask: 12 }, CFG);
  assert.deepStrictEqual([q.state, q.ref, q.refSrc], ['QUOTE_ONLY', 11.5, 'mid'], 'an old trade is not the price: mid of the live book');
  assert.deepStrictEqual(OF.classify({ recvAgeMs: 500, lttAgeMs: 90e3, ltp: 10, bid: 12, ask: 11 }, CFG).ref, null, 'crossed book → no mid');
  assert.strictEqual(OF.classify({ recvAgeMs: 10e3, lttAgeMs: 1000, ltp: 10 }, CFG).state, 'QUOTE_ONLY', 'packets 10 s old: not FRESH');
  assert.strictEqual(OF.classify({ recvAgeMs: 500, lttAgeMs: null, ltp: 10 }, CFG).state, 'QUOTE_ONLY', 'unknown trade time is never FRESH');
  const s = OF.classify({ recvAgeMs: 31e3, lttAgeMs: 1000, ltp: 10, bid: 9, ask: 11 }, CFG);
  assert.deepStrictEqual([s.state, s.ref], ['STALE', null]);
  assert.strictEqual(OF.classify({ recvAgeMs: null, lttAgeMs: 1000, ltp: 10 }, CFG).state, 'STALE');
});

test('lttMs: Dhan IST-as-UTC seconds are aligned to the receive clock; ages never invent 0', () => {
  const recv = Date.parse('2026-11-27T10:00:05Z');
  const ist = Math.floor((recv + 5.5 * 3600e3) / 1000) - 5;   // trade 5 s before, written as IST-as-UTC
  assert.strictEqual(OF.lttMs(ist, recv), recv - 5000);
  assert.strictEqual(OF.lttMs(Math.floor(recv / 1000) - 5, recv), recv - 5000);
  assert.strictEqual(OF.lttMs(0, recv), null);
  const a = OF.ages({ ltt: Math.floor(recv / 1000) - 8, priceAt: recv }, recv + 2000);
  assert.deepStrictEqual([a.lttAgeMs, a.recvAgeMs], [10000, 2000]);
  assert.deepStrictEqual(OF.ages({}, recv), { lttAt: null, lttAgeMs: null, recvAgeMs: null });
});

test('config: missing file → defaults; values from the file', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'of-'));
  assert.deepStrictEqual(OF.config(Date.now(), path.join(d, 'none.json')), { ...OF.DEFAULTS });
  const f = path.join(d, 'c.json'); fs.writeFileSync(f, JSON.stringify({ freshRecvMs: 1000, staleRecvMs: 9000 }));
  assert.deepStrictEqual(OF.config(Date.now(), f), { freshRecvMs: 1000, freshTradeMs: 60000, staleRecvMs: 9000 });
  const live = JSON.parse(fs.readFileSync(OF.FILE, 'utf8'));
  assert.ok(live.freshRecvMs > 0 && live.staleRecvMs > live.freshRecvMs, 'shipped config is sane');
});

test('DhanTickFeed quote()/snapshot()/take() carry lttAgeMs / recvAgeMs; existing fields unchanged', () => {
  const { DhanTickFeed } = require('../dhan-tick-feed');
  let now = Date.parse('2026-11-27T05:00:00Z');
  const F = new DhanTickFeed({ now: () => now, WebSocketImpl: class {}, tokenProvider: async () => ({ ok: false }) });
  F.open = true; F.lastMsgAt = now;
  const b = Buffer.alloc(16); b.writeUInt8(2, 0); b.writeUInt16LE(16, 1); b.writeUInt8(1, 3); b.writeUInt32LE(777, 4); b.writeFloatLE(101.5, 8); b.writeUInt32LE(Math.floor(now / 1000) - 12, 12);
  F._onMessage(b);
  now += 1500; F.lastMsgAt = now;
  const q = F.quote('NSE_EQ', 777);
  assert.ok(q && Math.abs(q.last_price - 101.5) < 1e-6);
  assert.strictEqual(q.recvAgeMs, 1500);
  assert.strictEqual(q.lttAgeMs, 13500);
  const sn = F.snapshot('NSE_EQ', 777);
  assert.strictEqual(sn.recvAgeMs, 1500);
  const tk = F.take('NSE_EQ', [777]);
  assert.strictEqual(tk.out['777'].lttAgeMs, 13500);
  assert.ok('feedAt' in tk.out['777'] && 'ltt' in tk.out['777'], 'old fields kept');
  assert.strictEqual(F.last.get('NSE_EQ:777').recvAgeMs, undefined, 'the stored quote is not mutated');
});
