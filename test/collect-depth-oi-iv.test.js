'use strict';
/* @test:unit @test:integration @test:failure @test:performance — T152 depth / OI / IV collection (collect-depth-oi-iv.js, docs/247)
 *
 *   1  FULL packet fixture → 5-level book parsed for a STOCK (NSE_EQ) and an option; a stock gets no OI (never 0)
 *   2  dhan-tick-feed setFull: FULL mode (21) for named stocks, re-sent once when already in QUOTE (17), IDX_I refused,
 *      a reconnect subscribes them in FULL from the start; unchanged ids stay QUOTE
 *   3  scope: ONLY the A8 stocks + the 5 indices + their ladders (a non-A8 stock and its options are ignored)
 *   4  depth throttle: ≤ 1 row per instrument per 1-s receive bucket, the bucket's LAST book; identical books skipped;
 *      a pending book is stored by the sweep; gzip round trip through the depth archive (depth-<SEG>-<HH>.jsonl.gz)
 *   5  OI minute bars per contract (open / close / packets per receive minute)
 *   6  BSM: textbook value (Hull), price → IV → price round trip over a grid, normCdf accuracy
 *   7  solver failures counted by reason (belowIntrinsic, priceTooSmall, lowVega, staleSpot, noSpot, expired, noExpiry)
 *   8  the minute job: IV from the last trade of a traded minute, spot paired at the trade; untraded minute not attempted;
 *      late trades counted; minute file <ws-bars dir>/<day>-oi-iv-1m.jsonl.gz with ivSource 'bsm', flag 'ESTIMATED'
 *   9  bounded: ready list + depth queue full → dropped and counted; the tap never throws
 *  10  attach(): config enabled:false leaves feed.tap untouched; enabled chains after the tick archive's tap
 *  11  budget: the 90 % WebSocket rule recomputed for FULL mode (real option-config estimate)
 *  12  the tap is cheap (µs per packet) + a bytes/row bench for the disk estimate
 * Every file goes to a temp directory; nothing touches data/.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
console.log('collect-depth-oi-iv (T152)\n');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'collect-test-'));
process.env.TICK_ARCHIVE_DIR = path.join(TMP, 'shared');            // the shared archives never reach data/
const C = require('../collect-depth-oi-iv.js');
const { DhanTickFeed } = require('../dhan-tick-feed.js');
const at = (h, m, s = 0, ms = 0, day = '2026-10-13') => Date.parse(`${day}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}+05:30`);
const sec = (ms) => Math.floor(ms / 1000);

function fullPkt(segc, id, { ltp, vol = 1000, oi = 0, ltq = 1, lttSec, bids, asks }) {
  const b = Buffer.alloc(162);
  b.writeUInt8(8, 0); b.writeUInt16LE(162, 1); b.writeUInt8(segc, 3); b.writeUInt32LE(id, 4);
  b.writeFloatLE(ltp, 8); b.writeUInt16LE(ltq, 12); b.writeUInt32LE(lttSec, 14); b.writeFloatLE(ltp, 18);
  b.writeUInt32LE(vol, 22); b.writeUInt32LE(oi, 34); b.writeFloatLE(ltp - 5, 46); b.writeFloatLE(ltp - 3, 50); b.writeFloatLE(ltp + 9, 54); b.writeFloatLE(ltp - 9, 58);
  for (let lv = 0; lv < 5; lv++) {
    const o = 62 + lv * 20, B = bids[lv], A = asks[lv];
    b.writeUInt32LE(B[1], o); b.writeUInt32LE(A[1], o + 4); b.writeUInt16LE(B[2], o + 8); b.writeUInt16LE(A[2], o + 10); b.writeFloatLE(B[0], o + 12); b.writeFloatLE(A[0], o + 16);
  }
  return b;
}
const book = (bid, ask, step = 0.05) => ({ bids: [0, 1, 2, 3, 4].map((i) => [Math.round((bid - i * step) * 100) / 100, 100 * (i + 1), i + 1]), asks: [0, 1, 2, 3, 4].map((i) => [Math.round((ask + i * step) * 100) / 100, 50 * (i + 1), i + 2]) });
const qBook = (bid, ask, step = 0.05) => { const B = book(bid, ask, step); return { buy: B.bids.map(([price, quantity, orders]) => ({ price, quantity, orders })), sell: B.asks.map(([price, quantity, orders]) => ({ price, quantity, orders })) }; };

/* a ws-bars stand-in: the router's routes / opts maps, its dir and lock flag */
function fakeWsBars(dir) {
  const routes = new Map(), opts = new Map();
  const und = (kind, key, seg, id) => routes.set(`${seg}:${id}`, { kind, key, seg, id });
  und('STOCK', 'RELIANCE', 'NSE_EQ', 2885); und('STOCK', 'M&M', 'NSE_EQ', 2031); und('STOCK', 'WIPRO', 'NSE_EQ', 3787);
  und('INDEX', 'NIFTY', 'IDX_I', 13); und('INDEX', 'SENSEX', 'IDX_I', 51);
  const opt = (key, seg, id, meta) => { opts.set(key, { key, seg, id, meta }); routes.set(`${seg}:${id}`, { kind: 'OPTION', key, seg, id }); };
  opt('NIFTY|CE|25000', 'NSE_FNO', 40001, { sym: 'NIFTY', type: 'CE', strike: 25000, expiry: '2026-10-20', src: 'INDEX' });
  opt('NIFTY|PE|25000', 'NSE_FNO', 40002, { sym: 'NIFTY', type: 'PE', strike: 25000, expiry: '2026-10-20', src: 'INDEX' });
  opt('RELIANCE|CE|1180|2026-10-27', 'NSE_FNO', 50001, { sym: 'RELIANCE', type: 'CE', strike: 1180, expiry: '2026-10-27', src: 'STOCK' });
  opt('WIPRO|CE|250|2026-10-27', 'NSE_FNO', 60001, { sym: 'WIPRO', type: 'CE', strike: 250, expiry: '2026-10-27', src: 'STOCK' });
  return { routes, opts, dir, writer: true };
}
const CFG = () => JSON.parse(JSON.stringify(C.loadConfig().cfg));          // the real config file, validated
function mkCollector({ dir, clock, cfg, archive, registry = { nextExpiry: () => '2026-10-20' } } = {}) {
  const c = cfg || CFG(); c.enabled = true;
  const W = fakeWsBars(path.join(dir, 'ws-bars'));
  const A = archive !== undefined ? archive : new C.DepthArchive({ dir: path.join(dir, 'ticks'), now: () => clock.t, timer: false, lock: false, diskFree: () => 150 });
  const col = new C.Collector({ cfg: c, now: () => clock.t, archive: A, wsBars: () => W, timer: false, registry, estimate: () => ({ count: 3966, pct: 79.3, limit: 4500, capacity: 5000 }) });
  col.refreshScope(clock.t);
  return { col, W, A };
}
const q = (o) => ({ depthOk: true, ...o });

(async () => {
  /* ── 1 FULL packet fixture → book parsed; stock has no OI ── */
  {
    const clock = { t: at(10, 0, 0) };
    const feed = new DhanTickFeed({ now: () => clock.t });
    const B = book(1180.5, 1180.6);
    feed._onMessage(fullPkt(1, 2885, { ltp: 1180.55, vol: 5000, oi: 0, lttSec: sec(clock.t), ...B }));
    const s = feed.last.get('NSE_EQ:2885');
    ok(s.depth && s.depth.buy.length === 5 && s.depth.sell.length === 5, 'FULL packet (code 8, 162 B) for a stock: 5 bid + 5 ask levels parsed');
    ok(s.depth.buy[0].price === 1180.5 && s.depth.buy[0].quantity === 100 && s.depth.buy[0].orders === 1 && s.depth.sell[4].price === 1180.8 && s.depth.sell[4].quantity === 250 && s.depth.sell[4].orders === 6, 'level prices, quantities and order counts land on the right side and level');
    ok(s.depthOk === true, 'the feed\'s own sanity check passes a sane stock book');
    ok(s.oi === undefined, 'a stock in FULL mode gets NO oi field (Dhan sends 0 there — never stored as 0)');
    feed._onMessage(fullPkt(2, 40001, { ltp: 120.5, vol: 900, oi: 456000, lttSec: sec(clock.t), ...book(120.45, 120.55) }));
    ok(feed.last.get('NSE_FNO:40001').oi === 456000, 'an option FULL packet keeps its OI');
    const bad = book(1180.5, 1180.6); bad.bids[0][0] = 1190; // best bid above best ask
    feed._onMessage(fullPkt(1, 2886, { ltp: 1180.55, lttSec: sec(clock.t), ...bad }));
    ok(feed.last.get('NSE_EQ:2886').depthOk === false && feed.stats.depthRejected === 1, 'a crossed book fails the sanity check (counted)');
    feed.seen.add('NSE_EQ:2886'); feed.open = true; feed.lastMsgAt = clock.t;
    const took = feed.take('NSE_EQ', [2886]);
    ok(took.out['2886'] && took.out['2886'].depth === undefined, 'take(): a stock whose book failed the check is served WITHOUT a book (never a misread book)');
    feed.open = false;
  }

  /* ── 2 setFull: FULL mode for named stocks ── */
  {
    const clock = { t: at(9, 0, 0) };
    const sent = [];
    const feed = new DhanTickFeed({ now: () => clock.t });
    const fake = { send: (s) => sent.push(JSON.parse(s)), close: () => {} };
    feed.ws = fake; feed.open = true; feed.lastMsgAt = clock.t;
    feed.want('NSE_EQ', [2885, 1333]); feed.want('IDX_I', [13]);
    ok(sent.length === 2 && sent.every((m) => m.RequestCode === 17), 'before setFull: stocks and the index are subscribed in QUOTE mode (17)');
    const r1 = feed.setFull('NSE_EQ', [2885]);
    ok(r1.added === 1 && r1.resubscribed === 1 && sent[2].RequestCode === 21 && sent[2].InstrumentList.length === 1 && sent[2].InstrumentList[0].SecurityId === '2885', 'setFull: the already-subscribed stock is re-sent once with RequestCode 21 (FULL)');
    const r2 = feed.setFull('NSE_EQ', [2885]);
    ok(r2.added === 0 && r2.resubscribed === 0 && sent.length === 3, 'setFull is idempotent (no second re-send)');
    const r3 = feed.setFull('IDX_I', [13]);
    ok(r3.refused === 1 && feed.stats.fullRefused === 1 && sent.length === 3, 'an index is refused (no order book exists) and counted');
    ok(feed.status().fullForced === 1, 'status().fullForced counts the forced ids');
    feed._reset(); feed.ws = fake; feed.open = true; sent.length = 0;
    feed._subscribe([...feed.wanted.entries()].map(([k, v]) => ({ ...v, k })));
    const modeOf = (id) => sent.find((m) => m.InstrumentList.some((i) => i.SecurityId === String(id))).RequestCode;
    ok(modeOf(2885) === 21 && modeOf(1333) === 17 && modeOf(13) === 17, 'after a reconnect: the forced stock is FULL from the start, the others stay QUOTE');
    feed.stop();
  }

  /* ── 3 scope ── */
  {
    const clock = { t: at(10, 0, 0) };
    const { col } = mkCollector({ dir: path.join(TMP, 's3'), clock });
    const S = col.scopeInfo;
    ok(col.scope.has('NSE_EQ:2885') && col.scope.has('NSE_EQ:2031') && !col.scope.has('NSE_EQ:3787'), 'A8 stocks in scope (RELIANCE, M&M), a non-A8 stock (WIPRO) is not');
    ok(col.scope.has('NSE_FNO:40001') && col.scope.has('NSE_FNO:50001') && !col.scope.has('NSE_FNO:60001'), 'index ladder + A8 stock ladder in scope, a non-A8 stock\'s option is not');
    ok(S.stocks.wanted === 25 && S.stocks.found === 2 && S.stocks.missing.length === 23 && S.indices.found === 2 && S.indices.missing.includes('BANKNIFTY'), 'scope reports what it found and what is missing (never claims coverage it does not have)');
    ok(col.scope.get('IDX_I:13').depth === false && col.scope.get('NSE_EQ:2885').depth === true && col.scope.get('NSE_FNO:40001').under === col.scope.get('IDX_I:13'), 'an index has no depth; an option is linked to its underlying');
    ok(S.depthInstruments === 5, 'depth instruments = 2 stocks + 3 options');
  }

  /* ── 4 depth throttle + archive round trip ── */
  {
    const clock = { t: at(10, 0, 0) };
    const { col, A } = mkCollector({ dir: path.join(TMP, 's4'), clock });
    const k = 'NSE_EQ:2885';
    for (let i = 0; i < 10; i++) { clock.t = at(10, 0, 0, i * 100); col.tap(k, q({ last_price: 1180.5, volume: 100, ltt: sec(clock.t), at: clock.t, depth: qBook(1180.5 + i * 0.05, 1180.6 + i * 0.05) })); }
    ok(col.c.depthStored === 0 && col.c.depthSuperseded === 9, '10 books inside one second: nothing stored yet, 9 superseded');
    clock.t = at(10, 0, 1, 50);
    col.tap(k, q({ last_price: 1180.5, volume: 100, ltt: sec(clock.t), at: clock.t, depth: qBook(1181.0, 1181.1) }));
    ok(col.c.depthStored === 1, 'a book in the next second stores the previous second\'s LAST book');
    clock.t = at(10, 0, 2, 10);
    col.tap(k, q({ last_price: 1180.5, volume: 100, ltt: sec(clock.t), at: clock.t, depth: qBook(1181.0, 1181.1) }));
    ok(col.c.depthStored === 2, 'second 1\'s book stored when second 2 begins');
    clock.t = at(10, 0, 3, 10);
    col.tap(k, q({ last_price: 1180.5, volume: 100, ltt: sec(clock.t), at: clock.t, depth: qBook(1181.0, 1181.1) }));
    ok(col.c.depthStored === 2 && col.c.depthSame === 1, 'an identical book is not stored again (counted as same)');
    col.tap(k, q({ last_price: 1180.5, volume: 100, ltt: sec(clock.t), at: clock.t, depthOk: false, depth: qBook(1190, 1181) }));
    ok(col.c.depthSeen === 13, 'a book that failed the feed\'s sanity check is not even looked at');
    clock.t = at(10, 0, 9);
    col.tap(k, q({ last_price: 1180.5, volume: 100, ltt: sec(clock.t), at: clock.t, depth: qBook(1180.1, 1180.2) }));
    clock.t = at(10, 0, 10, 500); col.sweepDepth(clock.t);
    ok(col.c.depthStored === 3, 'the sweep stores a pending book once its second is over (no later packet needed)');
    await A.flush(); await A.close();
    const rows = C.readDepthSync('2026-10-13', { dir: path.join(TMP, 's4', 'ticks') });
    ok(rows.length === 3 && rows.every((r) => r.seg === 'NSE_EQ' && r.id === 2885), 'depth-NSE_EQ-10.jsonl.gz holds the 3 stored books');
    ok(rows[0].b[0][0] === 1180.95 && rows[0].a[0][0] === 1181.05 && rows[0].b.length === 5 && rows[0].b[4][1] === 500 && rows[0].a[1][2] === 3, 'the stored book is the second\'s LAST book with all 5 levels [price, qty, orders]');
    const perSec = new Map(); for (const r of rows) { const kk = `${r.id}:${sec(r.r)}`; perSec.set(kk, (perSec.get(kk) || 0) + 1); }
    ok([...perSec.values()].every((v) => v <= 1), 'at most ONE row per instrument per second of receive time');
    ok(fs.existsSync(path.join(TMP, 's4', 'ticks', '2026-10-13', 'depth-NSE_EQ-10.jsonl.gz')) && fs.existsSync(path.join(TMP, 's4', 'ticks', '2026-10-13', 'depth-manifest.json')) && !fs.existsSync(path.join(TMP, 's4', 'ticks', '2026-10-13', 'manifest.json')), 'file family depth-<SEG>-<HH>.jsonl.gz + depth-manifest.json (the tick archive\'s manifest.json is not touched)');
    const man = JSON.parse(fs.readFileSync(path.join(TMP, 's4', 'ticks', '2026-10-13', 'depth-manifest.json'), 'utf8'));
    ok(man.rows === 3 && /\[price, qty, orders\]/.test(man.rowFormat), 'depth manifest counts the rows and states the depth row format');
    const TA = require('../tick-archive.js');
    const tickRows = []; for await (const r of TA.readTicks('2026-10-13', {}, { dir: path.join(TMP, 's4', 'ticks') })) tickRows.push(r);
    ok(tickRows.length === 0, 'the tick reader (readTicks) never mistakes a depth file for a tick file');
  }

  /* ── 5 OI minute bars ── */
  {
    const clock = { t: at(10, 0, 5) };
    const { col } = mkCollector({ dir: path.join(TMP, 's5'), clock });
    const k = 'NSE_FNO:40001';
    const oiSeq = [[at(10, 0, 5), 1000], [at(10, 0, 30), 1500], [at(10, 0, 59), 1400], [at(10, 1, 10), 1800], [at(10, 1, 40), 1750]];
    for (const [t, oi] of oiSeq) { clock.t = t; col.tap(k, q({ last_price: 100, volume: 10, oi, ltt: sec(t), at: t, depth: qBook(99.95, 100.05) })); }
    clock.t = at(10, 2, 2); col.closeMinute(clock.t);
    const s = col.seriesOf('NIFTY|CE|25000');
    ok(s && s.length === 2, 'two OI minutes for the contract');
    ok(JSON.stringify(s[0].oi) === JSON.stringify([1000, 1400, 3]) && JSON.stringify(s[1].oi) === JSON.stringify([1800, 1750, 2]), 'OI minute bar = [open, close, packets] per receive minute (10:00: 1000→1400 ×3, 10:01: 1800→1750 ×2)');
    ok(col.c.oiMinutes === 2 && col.status().oi.today === 2, 'oi minutes counted in status');
    ok(col.scope.get('NSE_EQ:2885').oiM === undefined, 'a stock gets no OI series');
  }

  /* ── 6 BSM ── */
  {
    const hullC = C.bsmPrice({ S: 42, K: 40, T: 0.5, r: 0.1, sigma: 0.2, type: 'CE' }), hullP = C.bsmPrice({ S: 42, K: 40, T: 0.5, r: 0.1, sigma: 0.2, type: 'PE' });
    ok(Math.abs(hullC - 4.7594) < 1e-4 && Math.abs(hullP - 0.8086) < 1e-4, `textbook value (Hull, S 42 K 40 r 10% T 0.5 σ 20%): CE ${hullC.toFixed(4)} = 4.7594, PE ${hullP.toFixed(4)} = 0.8086`);
    ok(Math.abs(C.normCdf(1) - 0.841344746068543) < 1e-14 && Math.abs(C.normCdf(-3) - 0.00134989803163009) < 1e-15 && C.normCdf(0) === 0.5, 'normCdf accurate to 1e-14');
    let trips = 0, worstPx = 0, worstIv = 0, refused = 0;
    for (const S of [25000, 1180]) for (const m of [0.97, 0.99, 1, 1.01, 1.03]) for (const days of [0.3, 1, 7, 30]) for (const sig of [0.08, 0.15, 0.3, 0.6]) for (const type of ['CE', 'PE']) {
      const K = Math.round(S * m), T = days / 365;
      const px = C.bsmPrice({ S, K, T, r: 0.065, sigma: sig, type });
      const res = C.impliedVol({ price: px, S, K, T, r: 0.065, type }, { minPrice: 0, minVegaTicks: 0 });
      if (!res.ok) { refused++; continue; }
      const back = C.bsmPrice({ S, K, T, r: 0.065, sigma: res.iv, type });
      worstPx = Math.max(worstPx, Math.abs(back - px)); if (C.bsmVega({ S, K, T, r: 0.065, sigma: sig }) * 0.01 > 0.05) worstIv = Math.max(worstIv, Math.abs(res.iv - sig));
      trips++;
    }
    ok(trips >= 300 && worstPx < 1e-6, `price → IV → price round trip: ${trips} cases, worst price error ${worstPx.toExponential(1)} (< 1e-6); ${refused} refused (price below the volMin floor)`);
    ok(worstIv < 1e-6, `where one vol point moves the price by ≥ a tick the IV comes back exactly (worst |ΔIV| ${worstIv.toExponential(1)})`);
  }

  /* ── 7 solver failures, by reason ── */
  {
    const base = { S: 25000, T: 7 / 365, r: 0.065 };
    ok(C.impliedVol({ ...base, K: 24000, price: 990, type: 'CE' }).reason === 'belowIntrinsic', 'deep ITM priced under intrinsic → belowIntrinsic');
    ok(C.impliedVol({ ...base, K: 27000, price: 0.3, type: 'CE' }, { minPrice: 0.5 }).reason === 'priceTooSmall', 'deep OTM at 0.30 → priceTooSmall');
    const lowK = 1000, lowPx = 1180 - lowK * Math.exp(-0.065 * 7 / 365) + 0.2;
    ok(C.impliedVol({ S: 1180, K: lowK, T: 7 / 365, r: 0.065, price: lowPx, type: 'CE' }, { minPrice: 0.5 }).reason === 'lowVega', 'deep ITM stock CE with ₹0.20 time value: one vol point moves the price by < a tick → lowVega (not identifiable)');
    ok(C.impliedVol({ ...base, K: 26500, price: 0.6, type: 'CE' }, { minPrice: 0.5 }).ok === true, 'a NIFTY OTM at ₹0.60 still moves ≥ a tick per vol point → solved (not refused for being cheap)');
    ok(C.impliedVol({ ...base, K: 25000, price: 26000, type: 'CE' }).reason === 'aboveMax', 'a price above the spot → aboveMax');
    ok(C.impliedVol({ ...base, K: 25000, T: 0, price: 50, type: 'CE' }).reason === 'expired', 'T = 0 → expired');
    ok(C.impliedVol({ ...base, K: 25000, price: 50, type: 'XX' }).reason === 'badInput', 'bad type → badInput');
    ok(C.yearsToExpiry(at(15, 30, 0, 0, '2026-10-20'), '2026-10-20') === 0 && Math.abs(C.yearsToExpiry(at(15, 30, 0, 0, '2026-10-19'), '2026-10-20') - 1 / 365) < 1e-12, 'time to expiry measured to 15:30 IST of the expiry date (registry close rule), / 365');

    const clock = { t: at(10, 0, 0) };
    const { col } = mkCollector({ dir: path.join(TMP, 's7'), clock });
    const opt = 'NSE_FNO:40001', spot = 'IDX_I:13';
    const trade = (t, ltp, vol) => { clock.t = t; col.tap(opt, q({ last_price: ltp, volume: vol, oi: 5, ltt: sec(t), at: t, depth: qBook(ltp - 0.05, ltp + 0.05) })); };
    trade(at(10, 0, 1), 100, 1); trade(at(10, 0, 2), 100, 2);                // baseline, then a trade with NO spot yet
    clock.t = at(10, 1, 2); col.closeMinute(clock.t);
    ok(col.c.fail.noSpot === 1, 'a trade before any spot tick → noSpot');
    clock.t = at(10, 1, 3); col.tap(spot, { last_price: 25000, at: clock.t, ltt: sec(clock.t) });
    trade(at(10, 1, 50), 100, 3);                                              // spot 47 s old
    clock.t = at(10, 2, 2); col.closeMinute(clock.t);
    ok(col.c.fail.staleSpot === 1, 'spot older than maxSpotAgeSec (30 s) at the trade → staleSpot');
    const st = col.status();
    ok(st.iv.solverFailures.total === 2 && st.iv.solverFailures.byReason.noSpot === 1 && st.iv.today.failures.staleSpot === 1 && st.iv.minutes === 0, 'status: failures by reason, 0 IV minutes — nothing invented');
    const ln = col.seriesOf('NIFTY|CE|25000');
    ok(ln.every((r) => r.iv === null) && ln.some((r) => r.fail === 'staleSpot'), 'the series marks the failed minute with its reason and no IV');
    col.scope.get(opt).expiry = null;
    clock.t = at(10, 2, 10); col.tap(spot, { last_price: 25000, at: clock.t, ltt: sec(clock.t) });
    trade(at(10, 2, 20), 100, 4);
    clock.t = at(10, 3, 2); col.closeMinute(clock.t);
    ok(col.c.fail.noExpiry === 1, 'a contract without an expiry → noExpiry');
  }

  /* ── 8 the minute job: IV + minute file ── */
  {
    const clock = { t: at(10, 0, 0) };
    const dir = path.join(TMP, 's8');
    const { col } = mkCollector({ dir, clock });
    const opt = 'NSE_FNO:40001', spot = 'IDX_I:13';
    const T0 = C.yearsToExpiry(at(10, 0, 40), '2026-10-20');
    const px = Math.round(C.bsmPrice({ S: 25010, K: 25000, T: T0, r: 0.065, sigma: 0.12, type: 'CE' }) * 100) / 100;
    clock.t = at(10, 0, 0); col.tap(spot, { last_price: 25000, at: clock.t, ltt: sec(clock.t) });
    clock.t = at(10, 0, 1); col.tap(opt, q({ last_price: px - 5, volume: 100, oi: 7, ltt: sec(clock.t), at: clock.t, depth: qBook(px - 5.05, px - 4.95) }));   // baseline
    clock.t = at(10, 0, 20); col.tap(opt, q({ last_price: px - 2, volume: 150, oi: 7, ltt: sec(clock.t), at: clock.t, depth: qBook(px - 2.05, px - 1.95) }));
    clock.t = at(10, 0, 39); col.tap(spot, { last_price: 25010, at: clock.t, ltt: sec(clock.t) });
    clock.t = at(10, 0, 40); col.tap(opt, q({ last_price: px, volume: 200, oi: 9, ltt: sec(clock.t), at: clock.t, depth: qBook(px - 0.05, px + 0.05) }));
    clock.t = at(10, 0, 50); col.tap(opt, q({ last_price: px, volume: 200, oi: 9, ltt: sec(at(10, 0, 40)), at: clock.t, depth: qBook(px - 0.1, px + 0.1) }));   // book-only: no trade
    clock.t = at(10, 1, 2); col.closeMinute(clock.t);
    const s = col.seriesOf('NIFTY|CE|25000');
    ok(s.length === 1 && s[0].iv && Math.abs(s[0].iv[0] - 12) < 0.05 && s[0].iv[1] === px && s[0].iv[2] === 25010, `IV of the minute's LAST trade with the spot paired at that trade: ${s[0].iv && s[0].iv[0]} % (built from σ 12 %, price rounded to the paisa)`);
    ok(col.c.ivAttempts === 1 && col.c.ivMinutes === 1, 'one traded minute → one attempt → one IV minute');
    clock.t = at(10, 1, 3); col.tap(opt, q({ last_price: px + 1, volume: 210, oi: 9, ltt: sec(at(10, 0, 59)), at: clock.t, depth: qBook(px + 0.95, px + 1.05) }));
    ok(col.c.lateTrades === 1, 'a trade for an already closed minute is LATE: counted, not applied');
    clock.t = at(10, 3, 2); col.closeMinute(clock.t);
    ok(col.c.ivAttempts === 1, 'an untraded minute is not attempted (no price to invert)');
    await col._writeChain;
    const f = path.join(dir, 'ws-bars', '2026-10-13-oi-iv-1m.jsonl.gz');
    ok(fs.existsSync(f), 'minute file written next to the ws-bars 1-min bars: <day>-oi-iv-1m.jsonl.gz');
    const lines = zlib.gunzipSync(fs.readFileSync(f)).toString('utf8').trim().split('\n').map((l) => JSON.parse(l));
    const L0 = lines.find((l) => l.m === '10:00');
    ok(L0 && L0.tf === 1 && L0.ivSource === 'bsm' && L0.flag === 'ESTIMATED' && L0.r === 0.065 && L0.q === 0, 'each line carries ivSource:"bsm", flag:"ESTIMATED", r, q');
    ok(L0.oi['NIFTY|CE|25000'][0] === 7 && L0.oi['NIFTY|CE|25000'][1] === 9 && Math.abs(L0.iv['NIFTY|CE|25000'][0] - 12) < 0.05, 'the line keys OI [open, close, packets] and IV [ivPct, price, spot] by the ws-bars option key');
    const st = col.status();
    ok(st.minuteFile.bytes > 0 && st.iv.expiryCheck.match === 1 && st.budget.ok === true, 'status: minute-file bytes, index expiry cross-checked against the registry, budget ok');
    const W2 = fakeWsBars(path.join(dir, 'ro')); W2.writer = false;
    const { col: c2 } = mkCollector({ dir: path.join(TMP, 's8b'), clock });
    c2.wsBarsFn = () => W2; c2._write(new Map([[at(10, 0), { oi: { a: [1, 1, 1] }, iv: {}, ivFail: {} }]])); await c2._writeChain;
    ok(!fs.existsSync(path.join(dir, 'ro')), 'a process that is not the ws-bars lock holder writes no minute file');
  }

  /* ── 9 bounded + never throws ── */
  {
    const clock = { t: at(10, 0, 0) };
    const cfg = CFG(); cfg.limits.maxReady = 100;
    const { col } = mkCollector({ dir: path.join(TMP, 's9'), clock, cfg });
    for (let i = 0; i < 300; i++) col._ready({ kind: 'oi', e: col.scope.get('NSE_FNO:40001'), m: at(10, 0), o: 1, c: 1, n: 1 });
    ok(col.ready.length === 100 && col.c.drops.ready === 200 && col.status().drops.ready === 200, 'ready list bounded: 200 over the limit DROPPED and counted');
    const A = new C.DepthArchive({ dir: path.join(TMP, 's9', 'ticks'), now: () => clock.t, timer: false, lock: false, diskFree: () => 150, maxQueue: 3 });
    for (let i = 0; i < 5; i++) A.pushRow('NSE_EQ:1', { r: clock.t, t: clock.t, b: [], a: [] });
    ok(A.queue.length === 3 && A.c.drops.queueFull === 2, 'depth queue bounded: 2 dropped (queueFull) and counted');
    let threw = false;
    try { col.tap('NSE_EQ:2885', null); col.tap('NSE_EQ:2885', { depthOk: true, depth: { buy: 5 } }); } catch (e) { threw = true; }
    ok(!threw && col.c.tapErrors >= 1 && col.errors >= 1, 'garbage packets never throw out of tap() (counted in tapErrors)');
    const badArch = { pushRow: () => { throw new Error('disk on fire'); }, status: () => null };
    const { col: c3 } = mkCollector({ dir: path.join(TMP, 's9b'), clock, archive: badArch });
    let threw2 = false;
    try { clock.t = at(10, 0, 0); c3.tap('NSE_EQ:2885', q({ last_price: 1, volume: 1, at: clock.t, ltt: sec(clock.t), depth: qBook(1180.5, 1180.6) })); clock.t = at(10, 0, 1, 500); c3.tap('NSE_EQ:2885', q({ last_price: 1, volume: 1, at: clock.t, ltt: sec(clock.t), depth: qBook(1180.55, 1180.65) })); } catch (e) { threw2 = true; }
    ok(!threw2 && c3.c.tapErrors === 1, 'an archive that throws is contained inside tap() (counted)');
  }

  /* ── 10 attach(): config flag + tap chaining ── */
  {
    const save = process.env.DHAN_WS_URL; delete process.env.DHAN_WS_URL;
    const offCfg = path.join(TMP, 'collect-off.json'), onCfg = path.join(TMP, 'collect-on.json');
    const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'collect.json'), 'utf8'));
    raw.scope.stocksFile = path.join(__dirname, '..', raw.scope.stocksFile);
    fs.writeFileSync(offCfg, JSON.stringify({ ...raw, enabled: false })); fs.writeFileSync(onCfg, JSON.stringify({ ...raw, enabled: true }));
    const f1 = new DhanTickFeed({}); const prev1 = () => {}; f1.tap = prev1;
    const c1 = C.attach(f1, { configPath: offCfg });
    ok(f1.tap === prev1 && c1.enabled === false && /enabled:false/.test(c1.disabledWhy), 'enabled:false → feed.tap untouched, status says why');
    await C._resetShared();
    const f2 = new DhanTickFeed({}); let prevCalls = 0; f2.tap = () => { prevCalls++; };
    const c2 = C.attach(f2, { configPath: onCfg });
    ok(c2.enabled === true && f2.tap !== null && typeof f2.tap === 'function', 'enabled:true → the collector is chained on feed.tap');
    let emitted = 0; f2.on('tick', () => { emitted++; });
    f2._onMessage(fullPkt(2, 40001, { ltp: 120.5, vol: 900, oi: 4, lttSec: sec(Date.now()), ...book(120.45, 120.55) }));
    ok(prevCalls === 1 && emitted === 1, 'the earlier tap (tick archive) still gets every packet, and the feed still emits it');
    f2.tap = (() => { const inner = f2.tap; return inner; })();
    await C._resetShared();
    const f3 = new DhanTickFeed({}); f3.tap = () => { throw new Error('previous tap broke'); };
    const c3 = C.attach(f3, { configPath: onCfg });
    let threw = false; try { f3._onMessage(fullPkt(2, 40001, { ltp: 120.5, vol: 900, oi: 4, lttSec: sec(Date.now()), ...book(120.45, 120.55) })); } catch (e) { threw = true; }
    ok(!threw && c3.errors >= 1, 'a throwing earlier tap never reaches the feed loop (contained, counted)');
    await C._resetShared();
    const bad = path.join(TMP, 'collect-bad.json'); fs.writeFileSync(bad, JSON.stringify({ ...raw, enabled: true, typo: 1 }));
    const f4 = new DhanTickFeed({}); const p4 = () => {}; f4.tap = p4;
    const c4 = C.attach(f4, { configPath: bad });
    ok(f4.tap === p4 && c4.enabled === false && /unknown key typo/.test(c4.disabledWhy), 'a broken config (unknown key) → collector OFF with the reason, feed untouched');
    const tampered = path.join(TMP, 'collect-tampered.json'); const rt = JSON.parse(JSON.stringify(raw)); rt.scope.stocks[24] = 'WIPRO'; fs.writeFileSync(tampered, JSON.stringify(rt));
    ok(/differs from the frozen A8 list/.test(C.loadConfig(tampered).errors.join(' ')), 'a stock list that differs from the frozen A8 list is refused');
    await C._resetShared();
    const TA = require('../tick-archive.js');
    const f5 = new DhanTickFeed({});
    const ta = TA.attach(f5);
    const c5 = C.attach(f5, { configPath: onCfg });
    ok(ta.writer === true && c5.archive.writer === true && c5.archive.useLock === false && /shares the tick archive/.test(c5.archive.lockWhy), 'the depth archive shares the tick archive\'s writer decision (one writer.lock, no second lock write)');
    await C._resetShared(); await TA._resetShared();
    const app = { routes: {}, get(p, h) { this.routes[p] = h; } };
    C.mount(app);
    let body = null; app.routes['/api/collect/status']({}, { json: (b) => { body = b; }, status() { return this; } });
    ok(body && body.attached === false && body.configOk === true, 'GET /api/collect/status answers before the feed exists (attached:false, config checked)');
    if (save !== undefined) process.env.DHAN_WS_URL = save;
  }

  /* ── 11 budget (real option-config estimate) ── */
  {
    const clock = { t: at(10, 0, 0) };
    const { col } = mkCollector({ dir: path.join(TMP, 's11'), clock });
    col.estimateFn = null;                                                // the real option-config.js wsEstimate
    const b = col.budget();
    ok(b.before && b.after.count === b.before.count, `instrument count unchanged by FULL mode: ${b.before.count} (${b.before.pct} % of ${b.before.capacity})`);
    ok(b.afterIfModeCountsTwice.count === b.before.count + 25 && b.afterIfModeCountsTwice.count <= b.before.limit && b.ok === true, `worst case if Dhan counted the 25 re-subscribes twice: ${b.afterIfModeCountsTwice.count} (${b.afterIfModeCountsTwice.pct} %) ≤ the 90 % line ${b.before.limit}`);
    ok(b.packetBytes.full === 162 && b.packetBytes.quote === 50, 'packet sizes: QUOTE 50 B, FULL 162 B');
  }

  /* ── 12 cost on the live path + bytes per depth row ── */
  {
    const clock = { t: at(10, 0, 0) };
    const { col, A } = mkCollector({ dir: path.join(TMP, 's12'), clock });
    const N = 200000;
    const outQ = { last_price: 5, volume: 1, at: clock.t, ltt: sec(clock.t) };
    let t0 = process.hrtime.bigint();
    for (let i = 0; i < N; i++) col.tap('NSE_FNO:999999', outQ);
    const outUs = Number(process.hrtime.bigint() - t0) / 1e3 / N;
    const books = Array.from({ length: 50 }, (_, i) => qBook(100 + i * 0.05, 100.1 + i * 0.05));
    t0 = process.hrtime.bigint();
    for (let i = 0; i < N; i++) { const t = clock.t + i * 7; col.tap('NSE_FNO:40001', { depthOk: true, depth: books[i % 50], last_price: 100, volume: 1000 + (i >> 3), oi: 50000 + (i >> 5), ltt: sec(t), at: t }); }
    const inUs = Number(process.hrtime.bigint() - t0) / 1e3 / N;
    ok(outUs < 2 && inUs < 10, `tap cost: out-of-scope ${outUs.toFixed(3)} µs, in-scope option ${inUs.toFixed(3)} µs per packet`);
    /* bytes per stored depth row after gzip: a random-walk book, 5 levels, 400 instruments */
    const B = new C.DepthArchive({ dir: path.join(TMP, 's12', 'bench'), now: () => clock.t, timer: false, lock: false, diskFree: () => 150, maxQueue: 1e6 });
    let rnd = 7; const rand = () => (rnd = (rnd * 16807) % 2147483647) / 2147483647;
    const mids = Array.from({ length: 400 }, (_, i) => (i < 25 ? 1000 + i * 40 : 20 + i));
    for (let s = 0; s < 600; s++) for (let i = 0; i < 400; i++) {
      if (rand() < 0.4) continue;                                         // ~60 % of instrument-seconds store a changed book
      mids[i] = Math.max(1, mids[i] + (rand() - 0.5) * 0.2);
      const m = Math.round(mids[i] * 20) / 20;
      const lv = (dir) => [0, 1, 2, 3, 4].map((j) => [Math.round((m + dir * (0.05 + j * 0.05)) * 100) / 100, Math.round(rand() * 40) * 25 + 25, 1 + Math.floor(rand() * 9)]);
      B.pushRow(`NSE_FNO:${40000 + i}`, { r: clock.t + s * 1000 + Math.floor(rand() * 999), t: (sec(clock.t) + s) * 1000, b: lv(-1), a: lv(1) });
    }
    await B.flush(); await B.close();
    const st = B.status();
    const perRow = B.c.bytes / B.c.rows;
    ok(perRow > 10 && perRow < 150, `bench: ${B.c.rows} depth rows → ${perRow.toFixed(1)} B/row gzip (${(B.c.raw / B.c.rows).toFixed(0)} B raw, ratio ${(B.c.raw / B.c.bytes).toFixed(1)}); disk drops ${st.process.drops}`);
    console.log(`  bench: depth ${perRow.toFixed(1)} B/row gz → upper bound per day: 501 instruments × 22,500 s × ${perRow.toFixed(1)} B = ${(501 * 22500 * perRow / 1e6).toFixed(0)} MB`);
    await A.close();
  }

  await C._resetShared();
  console.log(`\n${n} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
