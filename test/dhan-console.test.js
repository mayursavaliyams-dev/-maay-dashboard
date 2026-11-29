'use strict';
/* dhan-console: command parsing, quote/depth + chain shaping, daily cap, news from held sources, call counter.
   All Dhan answers are mocks — 0 real calls. */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const mount = require('../dhan-console/mount');
let n = 0;
function ok(name, fn) { n++; return Promise.resolve().then(fn).then(() => console.log('  ok ' + n + '  ' + name), (e) => { console.error('FAIL', name, '\n   ', e && e.message); process.exitCode = 1; }); }

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dhan-console-'));
fs.mkdirSync(path.join(tmp, 'data', 'dhan'), { recursive: true });
fs.mkdirSync(path.join(tmp, 'data', 'api-calls'), { recursive: true });
fs.mkdirSync(path.join(tmp, 'public'), { recursive: true });
fs.writeFileSync(path.join(tmp, 'data', 'dhan', 'instrument-map.json'), JSON.stringify({ map: { SBIN: { equity: { securityId: '3045' }, options: { lotSizes: ['750'], expiries: ['2026-11-23', '2026-12-29'] } } } }));
fs.writeFileSync(path.join(tmp, 'data', 'api-calls', '2026-11-28.json'), JSON.stringify({ total: 9000, bySource: { bot: 5000 }, refused: { total: 0 } }));
fs.writeFileSync(path.join(tmp, 'public', 'dhan-news.json'), JSON.stringify({ rows: [{ sym: 'SBIN', d: '2026-11-27', h: 'RBI rate headline', s: 'negative', x: 'why' }, { sym: 'ITC', h: 'other' }] }));
let total = 100;
const NOW = Date.parse('2026-11-29T12:00:00+05:30');
function make(extra) {
  const qCalls = [], cCalls = [];
  const api = mount(null, Object.assign({
    root: tmp, now: () => NOW,
    counter: () => ({ day: '2026-11-29', total, limit: 90000, byGroup: { bot: { used: total } }, bySource: { bot: total } }),
    quoteBatch: async (seg, ids) => { qCalls.push([seg, ids]); total += 1; return { 3045: { last_price: 812.5, net_change: 7.5, volume: 123456, average_price: 810.2, ohlc: { open: 805, high: 815, low: 801, close: 805 },
      depth: { buy: [{ price: 812.4, quantity: 100, orders: 3 }], sell: [{ price: 812.6, quantity: 50, orders: 1 }] } } }; },
    chain: { getFull: async (sym, o) => { cCalls.push([sym, o]); total += 1; return { ok: true, expiry: o.expiry, rows: [790, 800, 810, 820, 830].map((k) => ({ strike_price: k, underlying_spot_price: 812.5,
      call_options: { market_data: { ltp: 10 + (830 - k) / 2, oi: 1000, prev_oi: 900, volume: 50, bid_price: 1, ask_price: 2 }, option_greeks: { iv: 20 } }, put_options: { market_data: { ltp: 5, oi: 500 } } })) }; } },
    fetchLocal: async (p) => (/news-ai/.test(p) ? { items: [{ title: 'AI news', source: 'ET', publishedAt: '2026-11-28T05:00:00Z', eventType: 'RESULTS', importance: 3 }] } : { inBan: false, filings: [{ subject: 'Board meeting', date: '2026-11-27' }], deals: [], research: [] }),
  }, extra || {}));
  return { api, qCalls, cCalls };
}
(async () => {
  await ok('parse: symbol alone = everything; quote / chain [expiry] / news / calls / help; bad word refused', () => {
    const { api } = make();
    assert.deepStrictEqual(api.parse('sbin'), { cmd: 'all', sym: 'SBIN' });
    assert.deepStrictEqual(api.parse('SBIN depth'), { cmd: 'quote', sym: 'SBIN' });
    assert.deepStrictEqual(api.parse('sbin chain 2026-12-29'), { cmd: 'chain', sym: 'SBIN', expiry: '2026-12-29' });
    assert.strictEqual(api.parse('SBIN news').cmd, 'news');
    assert.strictEqual(api.parse('calls').cmd, 'calls');
    assert.strictEqual(api.parse('').cmd, 'help');
    assert.strictEqual(api.parse('SBIN buy').cmd, 'bad', 'no trading words');
    assert.strictEqual(api.parse('12 abc').cmd, 'bad');
  });
  await ok('SBIN (all): 1 quote call + 1 chain call, depth 5-level shape, ATM ± 5 rows, nearest unexpired expiry, news 0 calls', async () => {
    const { api, qCalls, cCalls } = make(); total = 100;
    const r = await api.ask('SBIN');
    assert.strictEqual(qCalls.length, 1); assert.deepStrictEqual(qCalls[0], ['NSE_EQ', ['3045']]);
    assert.strictEqual(cCalls.length, 1); assert.strictEqual(cCalls[0][1].expiry, '2026-12-29', '11-23 is past on 11-29');
    assert.strictEqual(r.quote.ltp, 812.5); assert.strictEqual(r.quote.changePct, 0.93); assert.strictEqual(r.quote.depth.buy[0].qty, 100);
    assert.strictEqual(r.chain.atm, 810); assert.strictEqual(r.chain.rows.length, 5); assert.strictEqual(r.chain.rows[0].ce.oiChange, 100); assert.strictEqual(r.chain.lot, 750);
    assert.strictEqual(r.chain.rows[0].pe.oiChange, null, 'missing prev OI → null, not 0');
    assert.strictEqual(r.dhanCalls, 2, 'counter delta during the ask');
    assert.ok(r.news.items.some((x) => x.title === 'RBI rate headline') && r.news.items.some((x) => x.title === 'AI news') && r.news.items.some((x) => x.title === 'Board meeting'));
    assert.ok(!r.news.items.some((x) => x.title === 'other'), 'other stock news not mixed in');
  });
  await ok('news only → 0 Dhan calls; unknown stock → clear error, 0 calls', async () => {
    const { api, qCalls, cCalls } = make();
    const r = await api.ask('SBIN news');
    assert.strictEqual(qCalls.length + cCalls.length, 0); assert.strictEqual(r.dhanCalls, 0);
    const u = await api.ask('ZZZZ');
    assert.strictEqual(u.ok, false); assert.ok(/not in the Dhan F&O instrument map/.test(u.error)); assert.strictEqual(qCalls.length, 0);
  });
  await ok('console daily cap: refuses before calling Dhan', async () => {
    process.env.DHAN_CONSOLE_CAP = '1';
    delete require.cache[require.resolve('../dhan-console/mount')];
    const m2 = require('../dhan-console/mount');
    let calls = 0;
    const api = m2(null, { root: tmp, now: () => NOW, counter: () => ({ total: 1 }), quoteBatch: async () => { calls++; return {}; }, chain: { getFull: async () => { calls++; return { ok: false }; } } });
    const r = await api.ask('SBIN');
    assert.strictEqual(calls, 1, 'only the quote fitted under cap 1'); assert.ok(/cap 1 reached/.test(r.chain.error));
    delete process.env.DHAN_CONSOLE_CAP;
  });
  await ok('calls: today by group/source + last day files', async () => {
    const { api } = make(); total = 8229;
    const r = await api.ask('calls');
    assert.strictEqual(r.kind, 'calls'); assert.strictEqual(r.total, 8229); assert.strictEqual(r.days[0].day, '2026-11-28'); assert.strictEqual(r.days[0].total, 9000);
  });
  await ok('read-only: no order / position / funds endpoint in the module', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'dhan-console', 'mount.js'), 'utf8');
    assert.ok(!/placeOrder|\/v2\/orders|getPositions|fundlimit|getFunds/.test(src));
  });
  console.log('dhan-console: ' + n + ' tests — ' + (process.exitCode ? 'FAILED' : 'all passed'));
})();
