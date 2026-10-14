'use strict';
/**
 * watchlist-fo.js + .mount.js — owner order 2026-10-14 (docs/259): one live row per F&O stock, 0 Dhan calls.
 *
 * @test:unit @test:integration @test:regression
 *
 * Pins: row count == the Dhan master's NSE OPTSTK count (never a hardcoded 213); a missing input is null, never 0;
 * ATM CE/PE in the owner's contract-name format; only changed fields are pushed, at most 2 batches a second;
 * ?since= returns only rows changed after it; score / sign / side / emaStack rules; futures OI change from the
 * bhavcopy; the WebSocket channel /ws/watchlist-fo sends hello + deltas; no Dhan REST module is required.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const http = require('http');
const CN = require('../contract-name.js');
const { WatchlistFo, emaStackOf, scoreView, cardOf } = require('../watchlist-fo.js');
const WM = require('../watchlist-fo.mount.js');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'watchlist-fo-'));
const BH = path.join(TMP, 'bhav'); fs.mkdirSync(BH);
const uni = CN.foStocks();
const A = uni[0], B = uni[1];
/* 20 bhav days before 2026-10-14: A vol 1,000,000 a day, futOi 2,000,000 on the last day */
for (let i = 0; i < 20; i++) {
  const d = new Date(Date.parse('2026-09-15T00:00:00Z') + i * 864e5).toISOString().slice(0, 10).replace(/-/g, '');
  const rows = ['date,sym,open,high,low,close,prevClose,vol,turnover,trades,delivQty,delivPct,futOi,futChgOi,futVol,futNearClose,futNearExp',
    `x,${A.symbol},1,1,1,1,1,1000000,0,0,0,0,2000000,0,0,0,x`, `x,${B.symbol},1,1,1,1,1,0,0,0,0,0,0,0,0,0,x`];
  fs.writeFileSync(path.join(BH, `eq-${d}.csv.gz`), zlib.gzipSync(rows.join('\n')));
}
const T = Date.parse('2026-10-14T11:00:00+05:30');
const futA = CN.futureOf(A.symbol, '2026-10-14');
const mkFeed = (px, oi) => ({ want() {}, last: new Map([[`NSE_EQ:${Number(A.eqSecurityId)}`, { last_price: px, prevClose: 100, ohlc: { open: 101, high: 105, low: 99, close: 100 }, volume: 500000 }],
  ...(futA ? [[`NSE_FNO:${Number(futA.securityId)}`, { oi }]] : []),
  [`NSE_EQ:${Number(B.eqSecurityId)}`, { last_price: 0, volume: 0, ohlc: { open: 0, high: 0, low: 0, close: 0 } }]]) });
let feed = mkFeed(102, 2100000);
const board = { rows: [{ symbol: A.symbol, ltp: 102, prevClose: 100, tf: { 5: { ema: { 9: 3, 21: 2, 50: 1 } } } }] };
const cards = [{ symbol: A.symbol, day: '2026-10-14', tf: 5, barEnd: T - 60e3, cross: 'UP', leg: 'CE', state: 'ELIGIBLE', score: 72 }];
const W = new WatchlistFo({ now: () => T, feedFn: () => feed, scannerFn: () => ({ board: () => board, cards: () => cards }),
  runningFn: () => [{ underlying: A.symbol, runScore: 8 }, { underlying: A.symbol, runScore: -7 }, { underlying: A.symbol, runScore: 3 }],
  banFn: async () => ({ ok: true, symbols: [B.symbol], tradeDate: '2026-10-14' }), bhavDir: BH, watchDir: path.join(TMP, 'none'), log: { warn() {} } });

(async () => {
  console.log('§1 universe + row content');
  await W.refreshBan(T);
  W.build(T);
  ok(uni.length > 100 && W.rows.size === uni.length, `row count = the Dhan master NSE OPTSTK count (${uni.length}), not a hardcoded number`);
  const a = W.rows.get(A.symbol);
  ok(a.ltp === 102 && a.chgPct === 2 && a.open === 101 && a.dayHigh === 105 && a.dayLow === 99 && a.prevClose === 100 && a.volume === 500000 && a.volVsAvg20 === 0.5, 'price fields from the feed packet; volume ÷ 20-session bhav average = 0.5');
  ok(futA ? (a.futOI === 2100000 && a.futOiChgPct === 5) : a.futOI === null, `futures OI from the feed, change vs yesterday's bhavcopy futOi (+5 %)${futA ? '' : ' (no future listed → null)'}`);
  ok(/^[A-Z0-9&-]+ \d{2} [A-Z]{3} \d{4} CE \d+\.\d{2}$/.test(a.atmCE) && /^[A-Z0-9&-]+ \d{2} [A-Z]{3} \d{4} PE \d+\.\d{2}$/.test(a.atmPE) && a.atmCE.endsWith(a.atmStrike.toFixed(2)), `ATM contract names in the owner format (${a.atmCE})`);
  ok(a.scannerScore === 7 && a.sign === '+' && a.side === 'CALL' && a.emaStack === 'UP' && a.runningStrikesCount === 2 && a.info === 'INFO_ONLY', 'score 72 → 7, UP cross +, ELIGIBLE CE → CALL, EMA 9>21>50 → UP, 2 running strikes with |score| ≥ 7');
  const b = W.rows.get(B.symbol);
  const nums = ['ltp', 'chgPct', 'open', 'dayHigh', 'dayLow', 'prevClose', 'volume', 'volVsAvg20', 'futOI', 'futOiChgPct', 'atmStrike', 'scannerScore', 'runningStrikesCount'];
  ok(nums.every((k) => b[k] !== 0) && b.ltp === null && b.volume === null && b.volVsAvg20 === null && b.atmCE === null && b.banFlag === true, 'a stock whose packet says 0 (and whose bhav volume is 0): every number null, never 0; ban flag from the NSE list');
  const c = W.rows.get(uni[2].symbol);
  ok(nums.every((k) => c[k] === null) && c.side === 'WAIT' && c.banFlag === false, 'a stock with no packet, no board, no card: nulls + WAIT (banFlag false = checked, not in ban)');

  console.log('§2 rules');
  ok(emaStackOf({ 9: 1, 21: 2, 50: 3 }) === 'DOWN' && emaStackOf({ 9: 2, 21: 1, 50: 3 }) === 'MIXED' && emaStackOf(null) === null, 'emaStack DOWN / MIXED / null');
  ok(JSON.stringify(scoreView({ state: 'BLOCKED', cross: 'DOWN', leg: 'PE', score: 25 }, 'UP')) === JSON.stringify({ scannerScore: 3, sign: '−', side: 'WAIT' }), 'BLOCKED card → WAIT, its cross gives the sign');
  ok(JSON.stringify(scoreView(null, 'MIXED')) === JSON.stringify({ scannerScore: null, sign: '±', side: 'WAIT' }) && scoreView({ state: 'ELIGIBLE', leg: 'PE', cross: 'DOWN', score: 4 }).scannerScore === 1, 'no card → sign from emaStack (MIXED ±); a score < 10 still shows 1');
  ok(cardOf([{ symbol: 'X', tf: 15, barEnd: 5 }, { symbol: 'X', tf: 5, barEnd: 5 }, { symbol: 'X', tf: 3, barEnd: 4 }], 'X', null).tf === 5, 'newest card; at the same bar end the 5-min card wins');

  console.log('§3 deltas, batch rate, since');
  W.flush(T);
  const got = []; W.listeners.add((m) => got.push(m));
  feed = mkFeed(103, 2100000);
  W.build(T + 1000);
  const m1 = W.flush(T + 1000);
  const d = m1.rows.find((r) => r.symbol === A.symbol);
  ok(m1.rows.length === 1 && Object.keys(d).sort().join() === 'chgPct,ltp,symbol,updatedAt' && d.ltp === 103, 'only the changed fields of the changed row are pushed (ltp, chgPct)');
  ok(W.flush(T + 1500) === null, 'nothing changed → nothing pushed');
  /* 5 seconds of a price changing every 100 ms: the flush timer (500 ms) sends at most 2 a second */
  const pushes = []; const W2 = new WatchlistFo({ now: () => T, feedFn: () => feed, scannerFn: () => null, runningFn: () => null, banFn: async () => null, bhavDir: BH, watchDir: path.join(TMP, 'none'), log: { warn() {} } });
  W2.listeners.add((m) => pushes.push(m.ts));
  W2.build(T);
  for (let ms = 0; ms < 5000; ms += 100) { feed = mkFeed(100 + ms / 100, 2100000); W2.build(T + ms); if (ms % 500 === 0) W2.flush(T + ms); }
  const perSec = new Map(); for (const ts of pushes) { const s = Math.floor((ts - T) / 1000); perSec.set(s, (perSec.get(s) || 0) + 1); }
  ok(Math.max(...perSec.values()) <= 2 && pushes.length === 10, `50 price changes in 5 s → ${pushes.length} batches, max ${Math.max(...perSec.values())} per second (≤ 2)`);
  const sinceAll = W.snapshot({ since: T + 500 });
  ok(sinceAll.n === 1 && sinceAll.rows[0].symbol === A.symbol && W.snapshot().n === uni.length && sinceAll.dhanCalls === 0, '?since= returns only the rows changed after it; the full table otherwise; dhanCalls 0');

  console.log('§4 HTTP + WebSocket');
  const express = require('express'); const app = express();
  const Wm = WM.mount(app, { start: false, now: () => T, feedFn: () => feed, scannerFn: () => null, runningFn: () => null, banFn: async () => null, bhavDir: BH, watchDir: path.join(TMP, 'none'), log: { warn() {} } });
  Wm.build(T);
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  WM.attachWs(srv);
  const get = (p) => new Promise((r, j) => http.get(`http://127.0.0.1:${srv.address().port}${p}`, (res) => { let s = ''; res.on('data', (x) => (s += x)); res.on('end', () => r({ code: res.statusCode, j: JSON.parse(s) })); }).on('error', j));
  const g = await get('/api/watchlist/fo-live');
  ok(g.code === 200 && g.j.n === uni.length && g.j.universe.count === uni.length && g.j.push.ws === '/ws/watchlist-fo' && g.j.push.maxPerSec === 2, 'GET /api/watchlist/fo-live: all rows, universe count, ws path, 2/s');
  ok((await get('/api/watchlist/fo-live?since=abc')).code === 400, 'a bad ?since= → 400');
  const WSc = require('ws');
  const msgs = [];
  const c1 = new WSc(`ws://127.0.0.1:${srv.address().port}/ws/watchlist-fo`);
  await new Promise((r) => c1.on('open', r));
  c1.on('message', (x) => msgs.push(JSON.parse(String(x))));
  await new Promise((r) => setTimeout(r, 150));
  feed = mkFeed(150, 2100000); Wm.build(T + 2000); Wm.flush(T + 2000);
  await new Promise((r) => setTimeout(r, 200));
  ok(msgs[0] && msgs[0].type === 'hello' && msgs[0].snapshot.n === uni.length && msgs.some((m) => m.type === 'delta' && m.rows.some((r) => r.symbol === A.symbol && r.ltp === 150)), 'WebSocket: hello with the full table, then a delta with the changed fields');
  c1.close(); srv.close();

  console.log('§5 static');
  const src = fs.readFileSync(path.join(__dirname, '..', 'watchlist-fo.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  ok(!/dhan-connector|dhan-rate|api-calls|_post\(|fetch\(/.test(src), 'no Dhan REST module, no fetch — the endpoint costs 0 Dhan calls');
  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(`\nwatchlist-fo: ${n} passed`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
