'use strict';
// @test:unit @test:regression @test:integration @test:failure
/* test/chart-kit.test.js — Pro Chart phase 0 (docs/CHART-KIT-PLAN-2026-11-29.md). No network, no broker:
   a fake dhan-history, a temp disk cache, a local http server for the route and the WebSocket. */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const zlib = require('zlib');
const { BarStore, aggregate, compact, TFS } = require('../chart-kit/store');
const { LiveBars, attach } = require('../chart-kit/live');

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const at = (day, hhmm) => Date.parse(`${day}T${hhmm}:00+05:30`);
function minutes(day, from = '09:15', count = 375, base = 100) {
  const out = []; const t0 = at(day, from);
  for (let i = 0; i < count; i++) out.push({ ts: t0 + i * 60e3, open: base + i, high: base + i + 2, low: base + i - 1, close: base + i + 1, volume: 10 });
  return out;
}
class FakeHist {
  constructor(byDay) { this.byDay = byDay; this.calls = []; this.fail = false; }
  async intraday(target, { from, to }) {
    this.calls.push([from, to]);
    if (this.fail) throw new Error('DHAN_RATE');
    const out = []; for (const [d, rows] of Object.entries(this.byDay)) if (d >= from && d <= to) out.push(...rows);
    return out;
  }
  resolve(s) { return s === 'AAA' ? { securityId: '11', segment: 'NSE_EQ', instrument: 'EQUITY', kind: 'equity' } : null; }
  resolveOption() { return null; }
}

(async () => {
  console.log('§1 aggregation');
  {
    const rows = minutes('2026-11-27', '09:15', 375);
    const b5 = aggregate(rows, 5);
    ok(b5.length === 75, '375 minutes → 75 five-minute bars');
    ok(b5[0].t === at('2026-11-27', '09:15') / 1000 && b5[1].t === at('2026-11-27', '09:20') / 1000, 'buckets start at 09:15 IST, then 09:20 (seconds)');
    ok(b5[0].o === 100 && b5[0].c === 105 && b5[0].h === 106 && b5[0].l === 99 && b5[0].v === 50, 'OHLCV: first open, last close, max high, min low, summed volume');
    const b125 = aggregate(rows, 125);
    ok(b125.length === 3 && b125[2].t === at('2026-11-27', '13:25') / 1000, '125m: three bars per session (09:15, 11:20, 13:25)');
    const two = aggregate(minutes('2026-11-26').concat(minutes('2026-11-27')), 60);
    ok(two.filter((b) => b.t >= at('2026-11-27', '09:15') / 1000)[0].t === at('2026-11-27', '09:15') / 1000, 'a new day starts a new bucket (no bar spans two sessions)');
    const idx = aggregate(minutes('2026-11-27', '09:15', 10).map((r) => ({ ...r, volume: null })), 5);
    ok(idx[0].v === null && compact(idx).v === undefined, 'an index (no volume) keeps volume null and the compact answer omits v');
    const c = compact(b5);
    ok(Array.isArray(c.t) && c.t.length === 75 && c.v.length === 75 && !('oi' in c), 'compact answer: parallel arrays t/o/h/l/c/v');
    ok(aggregate([{ ts: at('2026-11-27', '09:15'), open: null, high: 1, low: 1, close: 1 }], 5).length === 0, 'a row with a missing price is skipped, never drawn as zero');
  }

  console.log('§2 store: disk cache, trading days, today TTL, paging, failure');
  {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ck-'));
    const byDay = { '2026-11-25': minutes('2026-11-25'), '2026-11-26': minutes('2026-11-26'), '2026-11-27': minutes('2026-11-27'), '2026-11-30': minutes('2026-11-30', '09:15', 60) };
    const H = new FakeHist(byDay);
    let now = at('2026-11-29', '12:00');            // a Sunday
    const S = new BarStore({ hist: H, dir, now: () => now });
    const T = { securityId: '11', segment: 'NSE_EQ' };
    const r1 = await S.bars(T, 5, { limit: 150 });
    ok(r1.bars.length === 150 && H.calls.length === 1, 'missing past days are asked in ONE ranged call');
    ok(!H.calls.some(([f, t]) => f === '2026-11-29' || t === '2026-11-29'), 'Sunday (today) is not asked: not a trading day');
    ok(fs.existsSync(path.join(dir, 'NSE_EQ_11', '2026-11-27.json.gz')), 'finished days are written to disk (gzip)');
    const S2 = new BarStore({ hist: H, dir, now: () => now });
    const before = H.calls.length;
    const r2 = await S2.bars(T, 5, { limit: 150 });
    ok(H.calls.length === before && S2.stats.diskHits >= 2, 'a new store (after a restart) reads the disk: 0 Dhan calls');
    ok(JSON.stringify(r2.bars) === JSON.stringify(r1.bars), 'and the bars are identical');
    const older = await S2.bars(T, 5, { to: r2.bars[0].t, limit: 75 });
    ok(older.bars.length === 75 && older.bars[older.bars.length - 1].t < r2.bars[0].t, 'paging with `to` returns only older bars');
    // today (Monday, trading day): short TTL + shared reads
    now = at('2026-11-30', '10:15');
    const c0 = H.calls.length;
    await Promise.all([S2.bars(T, 1, { limit: 50 }), S2.bars(T, 1, { limit: 50 })]);
    ok(H.calls.filter(([f]) => f === '2026-11-30').length === 1 && H.calls.length - c0 === 1, "today's rows: two charts at once → one shared read");
    await S2.bars(T, 1, { limit: 50 });
    ok(H.calls.length - c0 === 1, "a second load within 15 s uses the cached today rows");
    now += 16e3; await S2.bars(T, 1, { limit: 50 });
    ok(H.calls.length - c0 === 2, 'after 15 s today is read again');
    ok(!fs.existsSync(path.join(dir, 'NSE_EQ_11', '2026-11-30.json.gz')), "today's (changing) bars are never written to disk");
    // failure is not cached
    const F = new FakeHist({}); F.fail = true;
    const S3 = new BarStore({ hist: F, dir: fs.mkdtempSync(path.join(os.tmpdir(), 'ck-f-')), now: () => at('2026-11-29', '12:00') });
    await assert.rejects(S3.bars(T, 5, { limit: 20 }), /DHAN_RATE/); n++; console.log('  ✓ a failed Dhan read is an error, not an empty chart');
    F.fail = false; F.byDay = { '2026-11-27': minutes('2026-11-27') };
    const r3 = await S3.bars(T, 5, { limit: 20 });
    ok(r3.bars.length === 20, '…and it is not cached: the next load asks again and gets the bars');
    await assert.rejects(S3.bars(T, 7), /tf must be/); n++; console.log('  ✓ an unsupported timeframe is refused (' + TFS.join(',') + ')');
  }

  console.log('§3 live forming bar');
  {
    let now = at('2026-11-30', '10:00');
    const L = new LiveBars({ now: () => now, peekFeed: () => null });
    const got = []; const send = (m) => got.push(m);
    ok(L.sub('NSE_EQ:11', send) && !L.sub('bad key', send), 'subscribe by SEG:ID; a malformed key is refused');
    const tick = (hhmm, p, vol) => L.onTick('NSE_EQ:11', { last_price: p, ltt: Math.floor(at('2026-11-30', hhmm) / 1000), volume: vol, at: now });
    tick('10:00', 100, 1000); tick('10:00', 103, 1100); tick('10:00', 99, 1200);
    L._push('NSE_EQ:11');
    let m = got[got.length - 1];
    ok(m.t === at('2026-11-30', '10:00') / 1000 && m.o === 100 && m.h === 103 && m.l === 99 && m.c === 99, 'ticks in one minute → one bar O/H/L/C');
    ok(m.v === null, 'the first minute seen has no volume baseline → no invented volume');
    tick('10:01', 101, 1300); tick('10:01', 102, 1450); L._push('NSE_EQ:11');
    m = got[got.length - 1];
    ok(m.t === at('2026-11-30', '10:01') / 1000 && m.v === 250, 'next minute: new bar, volume = cumulative difference (1450 − 1200)');
    tick('10:00', 50, 1500); L._push('NSE_EQ:11');
    ok(got[got.length - 1].l === 101, 'a late tick for a closed minute never repaints');
    L.onTick('NSE_EQ:99', { last_price: 5, ltt: 1, at: now });
    ok(L.stats.routed === 5, 'ticks for ids nobody watches are ignored');
    L.unsub('NSE_EQ:11', send);
    ok(L.subs.size === 0 && L.cur.size === 0, 'the last unsubscribe frees the key');
  }

  console.log('§4 route + WebSocket (local server, fake history)');
  {
    const express = require('express');
    const M = require('../chart-kit/mount');
    const H = new FakeHist({ '2026-11-27': minutes('2026-11-27') });
    M._setHist(H);
    M._setStore(new BarStore({ hist: H, dir: fs.mkdtempSync(path.join(os.tmpdir(), 'ck-m-')), now: () => at('2026-11-29', '12:00') }));
    const app = express(); M.mount(app, { prewarm: false });
    const server = http.createServer(app); await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const port = server.address().port;
    const get = (u, h = {}) => new Promise((res, rej) => http.get({ host: '127.0.0.1', port, path: u, headers: h }, (r) => { const b = []; r.on('data', (d) => b.push(d)); r.on('end', () => res({ status: r.statusCode, headers: r.headers, body: Buffer.concat(b) })); }).on('error', rej));
    const r = await get('/api/bars?symbol=AAA&tf=1&limit=200', { 'accept-encoding': 'gzip' });
    const j = JSON.parse((r.headers['content-encoding'] === 'gzip' ? zlib.gunzipSync(r.body) : r.body).toString()); if (!j.ok) console.log('    body:', JSON.stringify(j).slice(0, 300));
    ok(r.status === 200 && r.headers['content-encoding'] === 'gzip', 'GET /api/bars answers gzip when asked');
    ok(j.ok && j.count === 200 && j.key === 'NSE_EQ:11' && j.t.length === 200 && j.timing && j.lastMinT === at('2026-11-27', '15:29') / 1000, 'compact bars + the live key + timing + the last minute held');
    ok((await get('/api/bars?symbol=ZZZ&tf=5')).status === 404, 'unknown symbol → 404, never a different instrument');
    ok((await get('/api/bars?symbol=AAA&tf=7')).status === 400, 'unsupported tf → 400');
    ok((await get('/api/bars?symbol=..%2Fx&tf=5')).status === 400, 'a malformed symbol is refused');
    const st = JSON.parse((await get('/api/chart-kit/status')).body.toString());
    ok(st.ok && st.store && st.store.requests >= 1 && st.live && st.live.path === '/ws/chart-kit', 'status reports store and live counters');
    // WebSocket
    const ws0 = attach(server, M._live());
    ok(ws0.attached && ws0.path === '/ws/chart-kit', 'WS attaches on its own path');
    const WS = require('ws');
    const c = new WS(`ws://127.0.0.1:${port}/ws/chart-kit`);
    const msgs = []; c.on('message', (d) => msgs.push(JSON.parse(String(d))));
    await new Promise((res) => c.on('open', res));
    c.send(JSON.stringify({ type: 'sub', key: 'NSE_EQ:11' }));
    await new Promise((res) => setTimeout(res, 150));
    ok(msgs[0].type === 'hello' && msgs.some((x) => x.type === 'subbed' && x.key === 'NSE_EQ:11'), 'hello, then the subscription is confirmed');
    M._live().onTick('NSE_EQ:11', { last_price: 123.4, ltt: Math.floor(Date.now() / 1000), volume: 5, at: Date.now() });
    await new Promise((res) => setTimeout(res, 450));
    const bar = msgs.find((x) => x.type === 'bar');
    ok(bar && bar.c === 123.4 && bar.key === 'NSE_EQ:11', 'a tick reaches the page as a forming bar within the throttle window');
    c.close(); await new Promise((res) => setTimeout(res, 100));
    ok(M._live().subs.size === 0, 'closing the page unsubscribes');
    ws0.close(); server.close();
    // prewarm: every symbol's past days go to disk; an unknown name is counted, never guessed
    H.symbols = () => ['AAA'];
    const pw = await M.prewarmRun('2026-11-30');
    ok(!pw.running && pw.done === 1 && pw.failed === pw.symbols - 1 && pw.doneAt, 'prewarm: AAA warmed; the index names this fake cannot resolve are counted as failed');
  }
  console.log(`\n${n} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
