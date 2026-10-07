'use strict';
/* @test:unit @test:failure — dhan-history Upstox fallback (30-09-2026): while Dhan refuses candle calls, 1-min candles come from Upstox */
const assert = require('assert'); let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const rate = require('../dhan-rate.js');
const auth = require('../dhan-auth.js');
const feed = require('../upstox-tick-feed.js');
const UC = require('../upstox-candles.js');
const DhanHistory = require('../dhan-history.js');

const NOW = Date.parse('2026-09-30T05:00:00Z');           // 10:30 IST
const bar = (iso, c) => [iso, c - 1, c + 1, c - 2, c, 100, 0];
const upCalls = [];
const U = new UC.UpstoxHistory({ token: 'x', now: () => NOW, minGapMs: 0, fetch: async (url) => {
  upCalls.push(url);
  const today = /\/intraday\//.test(url);
  const candles = today ? [bar('2026-09-30T09:16:00+05:30', 12), bar('2026-09-30T09:15:00+05:30', 11)]
                        : [bar('2026-09-29T15:29:00+05:30', 10), bar('2026-09-29T09:15:00+05:30', 9)];
  return { ok: true, status: 200, text: async () => JSON.stringify({ status: 'success', data: { candles } }), json: async () => ({ status: 'success', data: { candles } }) };
} });

(async () => {
  console.log('dhan-history → Upstox fallback\n');
  auth.ensureValid = async () => ({ token: 't' });
  feed.resolveKey = async (seg, id) => (String(id) === '999' ? null : `NSE_FO|${id}`);
  UC.shared = () => U;
  const id = { symbol: 'X', securityId: '45000', segment: 'NSE_FNO', instrument: 'OPTIDX' };

  // 1. Dhan healthy → Dhan answers, Upstox untouched
  rate._reset();
  let dhanCalls = 0;
  const dhanOk = async () => { dhanCalls++; return { ok: true, status: 200, text: async () => JSON.stringify({ timestamp: [1790740500], open: [5], high: [6], low: [4], close: [5.5], volume: [1] }) }; };
  let h = new DhanHistory({ fetch: dhanOk, now: () => NOW });
  let rows = await h.intraday(id, { from: '2026-09-30' });
  ok(dhanCalls === 1 && upCalls.length === 0 && rows.length === 1, 'Dhan healthy: candles from Dhan, Upstox not asked');

  // 2. Dhan answers 429 → the same call is answered from Upstox
  rate._reset(); process.env.DHAN_RATE_BACKOFF = '0';
  const dhan429 = async () => { dhanCalls++; return { ok: false, status: 429, text: async () => JSON.stringify({ errorMessage: '805 Too many requests' }) }; };
  h = new DhanHistory({ fetch: dhan429, now: () => NOW });
  rows = await h.intraday(id, { from: '2026-09-29', to: '2026-09-30' });
  ok(rows.length === 4 && rows[0].close === 9 && rows[3].close === 12, '429 from Dhan → 4 bars from Upstox (yesterday + today), oldest first');
  ok(upCalls.some((u) => /minutes\/1\/2026-09-29\/2026-09-29/.test(u)) && upCalls.some((u) => /intraday\/NSE_FO%7C45000\/minutes\/1/.test(u)), 'Upstox asked for history up to yesterday and today\'s intraday');
  ok(h._stats.upstoxFallback === 1, 'the fallback is counted (upstoxFallback 1)');

  // 3. Lane already refusing (2 in a row) → Dhan not even asked
  rate._reset(); delete process.env.DHAN_RATE_BACKOFF;                 // the streak only counts with back-off on (production)
  rate.noteRefusal('data'); rate.noteRefusal('data');
  dhanCalls = 0; upCalls.length = 0;
  h = new DhanHistory({ fetch: dhan429, now: () => NOW });
  rows = await h.intraday(id, { from: '2026-09-30' });
  ok(dhanCalls === 0 && rows.length === 2 && upCalls.length === 1, 'lane refusing 2+ in a row: Dhan skipped, today\'s 2 bars from Upstox in one call');

  // 4. Upstox cannot resolve the id → Dhan's error still reaches the caller (nothing invented)
  rate._reset(); process.env.DHAN_RATE_BACKOFF = '0'; dhanCalls = 0;
  h = new DhanHistory({ fetch: dhan429, now: () => NOW });
  let err = null; try { await h.intraday({ ...id, securityId: '999' }, { from: '2026-09-30' }); } catch (e) { err = e; }
  ok(err && err.code === 'DHAN_RATE' && dhanCalls === 1, 'no Upstox key → the Dhan rate error is thrown, no made-up bars');

  // 5. Not 1-minute → no fallback
  rate._reset(); upCalls.length = 0;
  h = new DhanHistory({ fetch: dhan429, now: () => NOW });
  err = null; try { await h.intraday(id, { interval: '5', from: '2026-09-30' }); } catch (e) { err = e; }
  ok(err && upCalls.length === 0, '5-minute interval: no Upstox fallback (Upstox rows here are 1-minute)');

  // 6. Opt-out
  rate._reset(); upCalls.length = 0;
  h = new DhanHistory({ fetch: dhan429, now: () => NOW }); h.noUpstoxFallback = true;
  err = null; try { await h.intraday(id, { from: '2026-09-30' }); } catch (e) { err = e; }
  ok(err && upCalls.length === 0, 'noUpstoxFallback = true turns it off');

  // 7. Upstox fails → Dhan still tried when lane is refusing
  rate._reset(); delete process.env.DHAN_RATE_BACKOFF; rate.noteRefusal('data'); rate.noteRefusal('data'); dhanCalls = 0;
  UC.shared = () => ({ enabled: () => true, minutesByKey: async () => { throw new Error('upstox down'); } });
  h = new DhanHistory({ fetch: dhanOk, now: () => NOW });
  rows = await h.intraday(id, { from: '2026-09-30' });
  ok(rows.length === 1 && dhanCalls === 1 && h._stats.upstoxFallbackFailed === 1 && /upstox down/.test(h._stats.lastUpstoxError), 'Upstox error → Dhan is tried; the failure is recorded');

  // 8. server.js's candle shim (dhan-connector client._post) — same fallback, Dhan's six-array shape
  UC.shared = () => U; upCalls.length = 0;
  const DhanConnector = require('../dhan-connector.js');
  rate._reset(); delete process.env.DHAN_RATE_BACKOFF; rate.noteRefusal('data'); rate.noteRefusal('data');
  let cCalls = 0;
  const c = new DhanConnector({ tokenProvider: async () => ({ ok: true, token: 't' }), fetchImpl: async () => { cCalls++; return { status: 429, text: async () => '{"errorMessage":"805 Too many requests"}' }; } });
  let r = await c.client._post('/v2/charts/intraday', { securityId: '13', exchangeSegment: 'IDX_I', instrument: 'INDEX', interval: '1', fromDate: '2026-09-30 09:14:00', toDate: '2026-09-30 09:15:30' });
  ok(cCalls === 0 && r.timestamp.length === 1 && r.close[0] === 11 && r.timestamp[0] === Date.parse('2026-09-30T09:15:00+05:30') / 1000,
     'shim: lane refusing → Upstox answers in Dhan shape (epoch seconds), time window respected, Dhan not called');
  const before = upCalls.length;
  await c.client._post('/v2/charts/intraday', { securityId: '13', exchangeSegment: 'IDX_I', instrument: 'INDEX', interval: '1', fromDate: '2026-09-30 09:14:00', toDate: '2026-09-30 09:15:30' });
  ok(upCalls.length === before, 'shim: the same request within 30 s is served from cache (Upstox budget kept)');
  rate._reset(); process.env.DHAN_RATE_BACKOFF = '0';
  r = await c.client._post('/v2/charts/intraday', { securityId: '14', exchangeSegment: 'IDX_I', instrument: 'INDEX', interval: '1', fromDate: '2026-09-30', toDate: '2026-09-30' });
  ok(cCalls === 1 && r.timestamp.length === 2, 'shim: Dhan 429 → the same call answered from Upstox');
  feed.resolveKey = async () => null;
  r = await c.client._post('/v2/charts/intraday', { securityId: '15', exchangeSegment: 'IDX_I', instrument: 'INDEX', interval: '1', fromDate: '2026-09-30', toDate: '2026-09-30' });
  ok(r.timestamp.length === 0 && c._stats.candleFailed === 1, 'shim: no Upstox key → empty arrays as before (nothing invented)');

  // 9. Dhan refusing with a long queue AND Upstox out of budget → answered at once (no hour-long wait)
  const realStats = rate.stats;
  rate.stats = () => ({ data: { refusedInARow: 9, queued: 40 } });
  UC.shared = () => ({ enabled: () => true, minutesByKey: async () => { throw Object.assign(new Error('own call budget reached'), { code: 'UPSTOX_BUDGET' }); } });
  feed.resolveKey = async (seg, id) => `NSE_FO|${id}`;
  dhanCalls = 0; h = new DhanHistory({ fetch: dhanOk, now: () => NOW });
  let t0 = Date.now(); err = null; try { await h.intraday(id, { from: '2026-09-30' }); } catch (e) { err = e; }
  ok(err && err.code === 'DHAN_RESTING' && dhanCalls === 0 && Date.now() - t0 < 500 && /budget/.test(err.message), 'both brokers busy → DHAN_RESTING at once, Dhan not queued');
  cCalls = 0;
  const r9 = await c.client._post('/v2/charts/intraday', { securityId: '16', exchangeSegment: 'IDX_I', instrument: 'INDEX', interval: '1', fromDate: '2026-09-30', toDate: '2026-09-30' });
  ok(r9.timestamp.length === 0 && cCalls === 0, 'shim: both busy → empty arrays at once, Dhan not queued');
  rate.stats = realStats;

  // 10. right after a restart: streak 0, but a recent refusal and a queue building → Upstox first
  rate.stats = () => ({ data: { refusedInARow: 0, queued: 12, lastRefusalAt: new Date().toISOString() } });
  UC.shared = () => U; feed.resolveKey = async (seg, id) => `NSE_FO|${id}`; upCalls.length = 0; dhanCalls = 0;
  h = new DhanHistory({ fetch: dhanOk, now: () => NOW });
  rows = await h.intraday(id, { from: '2026-09-30' });
  ok(dhanCalls === 0 && rows.length === 2 && upCalls.length === 1, 'after a restart (streak 0, recent refusal, 12 queued): Upstox answers, no wait behind Dhan');
  rate.stats = () => ({ data: { refusedInARow: 0, queued: 12, lastRefusalAt: new Date(Date.now() - 600e3).toISOString() } });
  dhanCalls = 0; upCalls.length = 0; rate.stats = realStats; rate._reset();
  h = new DhanHistory({ fetch: dhanOk, now: () => NOW }); rows = await h.intraday(id, { from: '2026-09-30' });
  ok(dhanCalls === 1 && upCalls.length === 0, 'Dhan healthy (no recent refusal): Dhan answers, Upstox budget untouched');

  delete process.env.DHAN_RATE_BACKOFF;
  console.log(`\n${n} assertions passed`); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
