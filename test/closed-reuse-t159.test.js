'use strict';
/**
 * T159 L0 (owner data budget 2026-10-13, docs/251 §7) — dhan-connector reuses chain / index-quote / basket-quote answers
 * for DHAN_CLOSED_REUSE_MS (10 min) while closed; normal lane gaps cover verified open-15min through close+5min.
 *
 * @test:unit @test:regression
 *
 * MEASURED before the fix: 9,198 of the bot's 52,448 lane calls on 2026-10-13 (17 %) were made outside 09:15–15:30.
 * Offline: a stubbed _fetchChain counts would-be Dhan calls; no network.
 */
const assert = require('assert');
const DhanConnector = require('../dhan-connector.js');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const at = (s) => Date.parse(s + '+05:30');

console.log('marketClosedAt / reuseFor');
ok(DhanConnector.marketClosedAt(at('2026-10-13T08:59:59')) && !DhanConnector.marketClosedAt(at('2026-10-13T09:00:00')), '08:59 closed, 09:00 open (pre-open is never served stale)');
ok(!DhanConnector.marketClosedAt(at('2026-10-13T15:44:59')) && DhanConnector.marketClosedAt(at('2026-10-13T15:45:00')), 'date-versioned F&O close15:40: refresh through15:44, closed reuse from15:45');
ok(!DhanConnector.marketClosedAt(at('2026-07-31T15:34:59')) && DhanConnector.marketClosedAt(at('2026-07-31T15:35:00')), 'historical pre-Aug3 close15:30 retains15:35 reuse boundary');
ok(DhanConnector.marketClosedAt(at('2026-10-17T11:00:00')) && DhanConnector.marketClosedAt(at('2026-10-18T11:00:00')), 'Saturday / Sunday closed all day');
ok(DhanConnector.marketClosedAt(at('2026-10-20T11:00:00')), 'an NSE holiday (2026-10-20, config/market-holidays.json) is closed all day');
ok(DhanConnector.reuseFor(3100, at('2026-10-13T12:00:00')) === 3100 && DhanConnector.reuseFor(3100, at('2026-10-13T20:00:00')) === 600000, 'open → the lane gap (3.1 s); closed → 10 min');

console.log('\n_chain reuse');
async function count(startIso, stepMs, reads) {
  let t = at(startIso), calls = 0;
  const c = new DhanConnector({ now: () => t, tokenProvider: async () => ({ ok: true, token: 't' }), fetchImpl: async () => { throw new Error('no network in tests'); } });
  /* like the real _fetchChain: the answer ARRIVES later (after an await) and is stored with its arrival time */
  c._fetchChain = async (inst) => { calls++; await new Promise((r) => setImmediate(r)); const out = { strikes: [], expiry: '2026-10-19', spotPrice: 25000 }; const prev = c._chainCache[inst]; c._chainCache[inst] = { at: t, data: out, promise: prev ? prev.promise : null }; return out; };
  for (let i = 0; i < reads; i++) { await c._chain('NIFTY'); t += stepMs; }
  return calls;
}
(async () => {
  ok(await count('2026-10-13T12:00:00', 4000, 10) === 10, 'market open: a read every 4 s asks Dhan every time (gap 3.1 s) — unchanged');
  ok(await count('2026-10-13T20:00:00', 60000, 30) === 3, 'closed (20:00): one read a minute for 30 min asks Dhan 3 times (once per 10 min) instead of 30');
  ok(await count('2026-10-13T15:30:00', 60000, 10) === 10, '15:30-15:39 remains inside the verified F&O session; closed-cache reuse cannot hide late trades');
  ok(await count('2026-10-13T15:40:00', 60000, 10) === 5, '15:40-15:44 grace keeps five reads; from15:45 the latest answer is reused');
  /* L2: a SUBSCRIBED id the feed never sent a packet for (= no trade today) reuses its REST quote 60 s, not 5 s */
  {
    const t = at('2026-10-13T12:00:00');
    const sent = new Set(['NSE_FNO:1', 'NSE_FNO:2']), seen = new Set(['NSE_FNO:2']);
    const feed = { live: () => true, want() {}, take: (seg, ids) => ({ out: {}, need: ids }), sent, seen };
    const c = new DhanConnector({ now: () => t, tokenProvider: async () => ({ ok: true, token: 't' }), fetchImpl: async () => { throw new Error('no network'); } });
    c._tickFeed = () => feed; c._upstoxFeed = () => null;
    const asked = [];
    c._serialiseQuote = async (fn) => fn();
    c._post = async (p, body) => { asked.push(...body.NSE_FNO); return { data: { NSE_FNO: Object.fromEntries(body.NSE_FNO.map((id) => [String(id), { last_price: 10 }])) } }; };
    await c.quoteBatch('NSE_FNO', [1, 2, 3]);
    for (const k of c._batchCache.keys()) c._batchCache.get(k).at -= 30000;   // 30 s later
    asked.length = 0;
    await c.quoteBatch('NSE_FNO', [1, 2, 3]);
    ok(asked.join() === '2,3' && c._stats.quoteSilentReused === 1, `30 s later: the silent subscribed id 1 is reused; id 2 (had packets) and id 3 (not subscribed) ask REST again (asked ${asked.join()})`);
    for (const k of c._batchCache.keys()) c._batchCache.get(k).at -= 31000;   // 61 s after id 1's answer
    asked.length = 0;
    await c.quoteBatch('NSE_FNO', [1]);
    ok(asked.join() === '1', 'after 60 s the silent id asks REST again');
  }
  process.env.DHAN_CLOSED_REUSE_MS = '0';
  ok(await count('2026-10-13T20:00:00', 60000, 5) === 5, 'DHAN_CLOSED_REUSE_MS=0 switches it off (every read asks)');
  delete process.env.DHAN_CLOSED_REUSE_MS;
  console.log(`\nclosed-reuse-t159: ${n} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
