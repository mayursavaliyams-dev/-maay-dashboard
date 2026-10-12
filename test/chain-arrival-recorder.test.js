'use strict';
/**
 * T79 — SENSEX options 1-min: 104 of 375 candles on 2026-10-12. Cause (ours): the opt-candles recorder was fed only by
 * snapshot builders; alerts-engine read SENSEX through the read-only Sensibull route, so SENSEX was recorded only on
 * warehouse-capture's 300 s poll. Fix: every broker index chain that ARRIVES is recorded (chain-arrival-recorder.js,
 * wired in server.js _onIndexChainArrival). Plus a per-segment coverage metric on /api/feed/index-chains.
 *
 *   @test:unit @test:regression @test:characterization
 *
 * No broker call, no server boot: pure functions, fake feeds, and a source check of the server wiring.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const EventEmitter = require('events');

const ROOT = path.join(__dirname, '..');
const R = require(path.join(ROOT, 'chain-arrival-recorder.js'));
let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log('  ✓ ' + m); };
const DAY = '2026-10-13';
const T = (h, m, s = 0) => Date.parse(`${DAY}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}+05:30`);

console.log('§1 recordArrivedChain — every leg of an arrived chain reaches the recorder');
{
  const calls = [];
  const update = (...a) => calls.push(a);
  const chain = { strikes: [
    { strike: 82000, ce: { ltp: 410.5, oi: 1200, changeOI: 30, bid: 410, ask: 411, volume: 900, high: null, low: null }, pe: { ltp: 380.05, oi: null, volume: 10 } },
    { strike: 82100, ce: { ltp: null, oi: 5 }, pe: { ltp: 0 } },          // no price → nothing recorded (never a zero)
    { strike: 'x', ce: { ltp: 5 } },
  ] };
  const r = R.recordArrivedChain('sensex', chain, { update, tracked: (i) => i === 'SENSEX' });
  ok(r.legs === 2 && calls.length === 2, `2 priced legs recorded, null / 0 LTP legs and a bad strike skipped (got ${r.legs})`);
  ok(calls[0][0] === 'SENSEX' && calls[0][1] === 82000 && calls[0][2] === 'CE' && calls[0][3] === 410.5 && calls[0][6] === 1200 && calls[0][8].volume === 900,
    'the same arguments _buildOptionSnapshot passes to _updateOptHL (inst, strike, type, ltp, high, low, oi, changeOI, {bid, ask, volume})');
  ok(calls[1][6] === null && calls[0][4] === null, 'absent OI / high stay null — never laundered to 0');
  const u = R.recordArrivedChain('FINNIFTY', chain, { update, tracked: (i) => i === 'SENSEX' });
  ok(u.legs === 0 && /not a tracked index/.test(u.skipped), 'an index the H/L tracker does not hold is skipped, with the reason');
  ok(R.recordArrivedChain('SENSEX', null, { update }).legs === 0 && R.recordArrivedChain('SENSEX', chain, {}).skipped === 'no recorder', 'no chain / no recorder → nothing, no throw');
  ok(R.SEGMENT.SENSEX === 'BSE_FNO' && R.SEGMENT.NIFTY === 'NSE_FNO' && R.SEGMENT.BANKNIFTY === 'NSE_FNO', 'segment labels: SENSEX on BSE_FNO, NIFTY / BANKNIFTY on NSE_FNO');
}

console.log('\n§2 coverage — the 2026-10-12 shape vs the fixed shape');
{
  /* a fake 1-min recorder: minute buckets, exactly as server.js _recordOptCandle keys them */
  const run = (everySec) => {
    const mins = new Set();
    const update = (inst, k, type, ltp, h, l, oi, cOI, meta) => mins.add(Math.floor(meta.at / 60000) * 60000);
    for (let t = T(9, 15, 3); t < T(15, 30); t += everySec * 1000) {
      R.recordArrivedChain('SENSEX', { strikes: [{ strike: 82000, ce: { ltp: 100, at: t } }] }, { update: (...a) => update(...a.slice(0, 8), { at: t }) });
    }
    return R.coverage(mins, T(15, 40));
  };
  const old = run(300), fixed = run(15);
  ok(old.minutesWithBar === 75 && old.minutesElapsed === 375 && old.maxGapMin === 4, `one chain every 300 s (warehouse-capture only) → ${old.minutesWithBar}/375 minutes, gaps of ${old.maxGapMin} min — the 10-12 SENSEX pattern`);
  ok(fixed.minutesWithBar === 375 && fixed.pct === 100 && fixed.maxGapMin === 0 && fixed.first === '09:15' && fixed.last === '15:29', `every arrival (~15 s) → ${fixed.minutesWithBar}/375 minutes, ${fixed.pct} %, no gap`);
  const mid = R.coverage([T(9, 15), T(9, 16), T(9, 20)], T(9, 21, 30));
  ok(mid.minutesElapsed === 6 && mid.minutesWithBar === 3 && mid.maxGapMin === 3, 'mid-session: elapsed counts only closed minutes since 09:15 (6 at 09:21:30), gap 09:17-09:19 = 3');
  const pre = R.coverage([], T(9, 0));
  ok(pre.minutesElapsed === 0 && pre.pct === null && pre.maxGapMin === null, 'before the open: nothing elapsed, pct null (not 0 %)');
}

console.log('\n§3 the recorded 2026-10-12 file (evidence, read only)');
{
  const f = path.join(ROOT, 'data', 'opt-candles', '2026-10-12.json');
  if (!fs.existsSync(f)) console.log('  (data/opt-candles/2026-10-12.json moved to the archive — evidence check skipped)');
  else {
    const doc = JSON.parse(fs.readFileSync(f, 'utf8'));
    const per = {};
    for (const [k, rows] of Object.entries(doc.series)) { const i = k.split('|')[0]; per[i] = per[i] || new Set(); for (const r of rows) per[i].add(r[0]); }
    const cov = Object.fromEntries(Object.entries(per).map(([i, s]) => [i, R.coverage(s, Date.parse('2026-10-12T15:40:00+05:30'))]));
    ok(cov.NIFTY.minutesWithBar === 375 && cov.BANKNIFTY.minutesWithBar === 375, 'NIFTY and BANKNIFTY: 375 / 375 minutes (fed by alerts-engine\'s write-through analytics routes)');
    ok(cov.SENSEX.minutesWithBar === 104 && cov.SENSEX.maxGapMin >= 4, `SENSEX: ${cov.SENSEX.minutesWithBar} / 375, max gap ${cov.SENSEX.maxGapMin} min — the T79 finding`);
  }
}

console.log('\n§4 server.js wiring (source check — server.js is never booted in the suite)');
{
  const src = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  const hook = src.slice(src.indexOf('function _onIndexChainArrival'), src.indexOf('function _onIndexChainArrival') + 1400);
  ok(/recordArrivedChain\(k, chain, \{ update: _updateOptHL/.test(hook), '_onIndexChainArrival records every arrived chain through _updateOptHL');
  ok(hook.indexOf('recordArrivedChain') < hook.indexOf('if (_feedAlreadyObserved(k, at)) return;'), 'recorded BEFORE the "already observed" early return (an arrival is one fetch, recorded once)');
  ok(/_noteCatch\('chain-arrival-record'/.test(hook), 'a recorder failure is logged, never silent, and never loses the chain');
  ok(/_noteOptMinute\(inst, day, min\)/.test(src) && /_noteOptMinute\(String\(key\)\.split\('\|'\)\[0\], day, r\[0\]\)/.test(src), 'coverage minutes are noted on every recorded bar and on the boot restore');
  const route = src.slice(src.indexOf("app.get('/api/feed/index-chains'"), src.indexOf("app.get('/api/feed/index-chains'") + 2200);
  ok(/candleCoverage/.test(route) && /segment:/.test(route) && /bars: 'sampled'/.test(route) && /segmentCoverage/.test(route), '/api/feed/index-chains carries candleCoverage per index (segment, bars: sampled) and wsOptions per segment');
}

console.log('\n§5 the WebSocket side: BSE_FNO packets parse and reach a SENSEX option builder');
{
  const { DhanTickFeed, SEG_CODE } = require(path.join(ROOT, 'dhan-tick-feed.js'));
  ok(SEG_CODE.BSE_FNO === 8 && SEG_CODE.NSE_FNO === 2 && SEG_CODE.IDX_I === 0, 'dhan-tick-feed segment codes: BSE_FNO 8, NSE_FNO 2, IDX_I 0 (Dhan v2 annexure)');
  const feed = new DhanTickFeed({ now: () => T(10, 0, 5) });
  const ticks = [];
  feed.on('tick', (k, q) => ticks.push([k, q.last_price]));
  const b = Buffer.alloc(62);
  b.writeUInt8(8, 0); b.writeUInt16LE(62, 1); b.writeUInt8(8, 3); b.writeUInt32LE(1117383, 4);
  b.writeFloatLE(412.5, 8); b.writeUInt32LE(Math.floor((T(10, 0, 4) + 5.5 * 3600e3) / 1000), 14); b.writeUInt32LE(5000, 22);
  feed._onMessage(b);
  ok(ticks.length === 1 && ticks[0][0] === 'BSE_FNO:1117383' && ticks[0][1] === 412.5, 'a FULL packet with segment byte 8 → tick "BSE_FNO:<id>" (SENSEX options are not dropped by the parser)');
  /* server.js's static require graph (string-literal requires, followed transitively — the perf-budget scope rule) */
  const seen = new Set(), q = ['server.js'];
  while (q.length) {
    const f = q.pop(); if (seen.has(f)) continue; seen.add(f);
    let s; try { s = fs.readFileSync(path.join(ROOT, f), 'utf8'); } catch (e) { continue; }   // a dynamic / missing target is not part of the graph
    for (const m of s.matchAll(/require\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g)) {
      let p = path.posix.normalize(path.posix.join(path.posix.dirname(f), m[1]));
      if (!/\.(js|json)$/.test(p)) p += fs.existsSync(path.join(ROOT, p + '.js')) ? '.js' : '/index.js';
      if (p.endsWith('.js')) q.push(p);
    }
  }
  ok(seen.size > 50 && seen.has('dhan-tick-feed.js') && seen.has('chain-arrival-recorder.js') && !seen.has('dhan-ws-feed.js'),
    `dhan-ws-feed.js (old connector: BSE_FNO coded 4, IDX_I 1 — wrong for Dhan v2) is outside the bot's require graph (${seen.size} files); the live feed is dhan-tick-feed.js`);

  const C = require(path.join(ROOT, 'ema-scanner', 'candles.js'));
  const SCFG = require(path.join(ROOT, 'ema-scanner', 'config.js')).load();
  const WSB = require(path.join(ROOT, 'ema-scanner', 'ws-bars.js'));
  let clock = T(9, 10);
  class FakeFeed extends EventEmitter {
    constructor() { super(); this.wanted = new Map(); this.lastMsgAt = 0; }
    live() { return true; }
    want(seg, ids) { for (const id of ids) this.wanted.set(`${seg}:${Number(id)}`, 1); }
    status() { return { live: true, wanted: this.wanted.size, subscribed: this.wanted.size, withData: 0, overLimit: 0, lastMsgAgeSec: 0 }; }
    pkt(seg, id, exchMs, recv, ltp, vol) { this.lastMsgAt = recv; this.emit('tick', `${seg}:${id}`, { last_price: ltp, volume: vol, ltt: Math.floor((exchMs + 5.5 * 3600e3) / 1000), at: recv }); }
  }
  const ff = new FakeFeed();
  const W = new WSB.WsBars({ cfg: SCFG, now: () => clock, feed: () => ff, estimate: () => ({ count: 3966, over: false, limit: 4500, refusePct: 90 }), calendar: null });
  W.registerOptions([{ key: 'SENSEX|CE|82000', seg: 'BSE_FNO', id: 1117383, sym: 'SENSEX', type: 'CE', strike: 82000, expiry: '2026-10-15', src: 'INDEX' },
    { key: 'NIFTY|PE|25000', seg: 'NSE_FNO', id: 222, sym: 'NIFTY', type: 'PE', strike: 25000, expiry: '2026-10-13', src: 'INDEX' }]);
  W.attach(); W.want(clock);
  ok(ff.wanted.has('BSE_FNO:1117383') && ff.wanted.has('NSE_FNO:222'), 'the SENSEX contract is subscribed on BSE_FNO, the NIFTY one on NSE_FNO');
  ff.pkt('BSE_FNO', 1117383, T(9, 14, 50), T(9, 14, 50), 400, 1000);         // baseline
  ff.pkt('BSE_FNO', 1117383, T(9, 15, 10), T(9, 15, 10), 410, 1100);
  clock = T(9, 16, 2); ff.lastMsgAt = clock; W.closeMinute(clock);
  const cov = W.segmentCoverage();
  const bse = cov.bySegment.find((s) => s.segment === 'BSE_FNO'), nse = cov.bySegment.find((s) => s.segment === 'NSE_FNO');
  ok(bse && bse.contracts === 1 && bse.withTrades === 1 && bse.tradedMinutes === 1 && bse.bars === 'ws-trades', `segmentCoverage BSE_FNO: 1 contract, traded, 1 FINAL minute (${JSON.stringify(bse)})`);
  ok(nse && nse.contracts === 1 && nse.withTrades === 0 && nse.tradedMinutes === 0, 'NSE_FNO contract with no packet: 0 traded — a silent segment shows as 0, per segment');
  ok(C && typeof W.status === 'function' && W.status(clock).routes.options === 2, 'status() unchanged alongside the new segmentCoverage()');
  W.stop();
}

console.log(`\nchain-arrival-recorder: ${n} checks passed`);
