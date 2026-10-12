'use strict';
/* @test:unit @test:integration @test:regression @test:failure — T83 / T84 (owner order 2026-10-12, docs/198 §46-58):
 * candles built from Dhan WebSocket trades inside the EMA scanner's CandleBuilder, closed at the boundary + close grace.
 *
 *   1  tick → bar: exchange-time bucketing, close at end + grace (1.5 s), a trade inside the grace counts
 *   2  late tick: a trade for a sealed minute → LATE_TICK (onLate), not applied; the answer is frozen
 *   3  no-trade packets (volume unchanged) never set a price; anomaly re-baselines and breaks coverage
 *   4  untraded bars: covered + no trade → NO_TRADE (no price invented); a 1-min hole inside a bar is counted
 *   5  coverage: a feed break → UNCOVERED → finalAt falls back to the REST door (src 'rest')
 *   6  poison + truncation: bars / alerts up to T never depend on data after T
 *   7  ema-cross end-to-end on a real builder: the stock alert fires at close + grace (latency ≤ 5 s), src 'ws';
 *      view.latency p50/p90, latency jsonl; the alert is never re-fired; the sampled display candle is not a LATE_TICK
 *   8  15:35 reconcile: a bar that differs from the official minutes is flagged on the alert (alert unchanged) + jsonl
 *   9  ws-bars router: fake feed, LTT (IST-as-UTC seconds), option 1-min / 5-min FINAL answers, untraded minutes, files,
 *      feed close → coverage break
 *  10  subscription budget: never above 90 % of 5,000 on the live feed; wsEstimate over → index options refused
 *  11  replay of recorded ticks (none are stored in data/ → synthetic recording): 3 replays identical and = live
 *  12  alerts-engine: FINAL WebSocket closes priced, untraded minute NaN, the record stands where the feed did not cover
 */
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path'); const zlib = require('zlib');
const EventEmitter = require('events');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
console.log('ws-candles (T83 / T84)\n');

const DAY = '2026-10-13';
const at = (day, h, m, s = 0, ms = 0) => Date.parse(`${day}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}+05:30`);
const T = (h, m, s = 0, ms = 0) => at(DAY, h, m, s, ms);
const hm = (ms) => new Date(ms + 5.5 * 3600e3).toISOString().slice(11, 16);
let clock = T(8, 0); const realNow = Date.now; Date.now = () => clock;
const C = require('../ema-scanner/candles.js');
const SCFG = require('../ema-scanner/config.js').load();
const G = SCFG.candles.wsCloseGraceMs;
const WSB = require('../ema-scanner/ws-bars.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wsc-'));

/* ── 1. tick → bar boundary + grace ── */
console.log('§1 tick → bar, close at end + grace');
{
  ok(G === 1500, `close grace = option-system candles.close_grace_ms = ${G} ms`);
  const B = new C.CandleBuilder(SCFG, 'AAA');
  ok(B.wsTick({ exch: T(9, 14, 50), recv: T(9, 14, 50, 300), ltp: 100, cum: 1000 }) === 'baseline', 'the first packet is the volume baseline, never a trade');
  const trades = [[T(9, 15, 5), 101, 1100], [T(9, 16, 30), 103, 1300], [T(9, 17, 10), 99, 1350], [T(9, 19, 58), 102, 1500]];
  for (const [x, p, c] of trades) ok(B.wsTick({ exch: x, recv: x + 400, ltp: p, cum: c }) === 'applied', `trade ${hm(x)} ${p} applied`);
  ok(B.wsTick({ exch: T(9, 19, 59), recv: T(9, 20, 1, 200), ltp: 104, cum: 1600 }) === 'applied', 'a 09:19:59 trade arriving at 09:20:01.2 (inside the 1.5 s grace) is applied to 09:19');
  ok(B.wsFinal(5, T(9, 15), T(9, 20, 1, 499)).state === 'WAIT', '09:15-09:20 at 09:20:01.499 → WAIT (inside the grace)');
  const f = B.wsFinal(5, T(9, 15), T(9, 20, 1, 500), { feedAt: T(9, 20, 1, 400) });
  ok(f.state === 'FINAL' && f.bar.o === 101 && f.bar.h === 104 && f.bar.l === 99 && f.bar.c === 104 && f.bar.v === 600, `at 09:20:01.500 → FINAL o/h/l/c/v 101/104/99/104/600 (volume = cumulative deltas) — got ${JSON.stringify([f.bar.o, f.bar.h, f.bar.l, f.bar.c, f.bar.v])}`);
  ok(f.bar.n === 4 && f.bar.untradedMinutes === 1 && f.bar.src === 'ws', 'four traded minutes, one untraded (09:18) — counted, no price invented');
  ok(B.wsFinal(5, T(9, 20), T(9, 25, 2), { feedAt: T(9, 24) }).state === 'WAIT', 'the feed has not spoken after the bar end → WAIT "WS NOT PAST BAR"');
}

/* ── 2. late tick ── */
console.log('\n§2 late tick');
{
  const B = new C.CandleBuilder(SCFG, 'AAA'); const late = []; B.onLate = (e) => late.push(e);
  B.wsTick({ exch: T(9, 14, 50), recv: T(9, 14, 50), ltp: 100, cum: 0 });
  B.wsTick({ exch: T(9, 19, 0), recv: T(9, 19, 0, 300), ltp: 100, cum: 10 });
  const f1 = B.wsFinal(5, T(9, 15), T(9, 20, 1, 600), { feedAt: T(9, 20, 1) });
  const snap = JSON.stringify(f1);
  ok(B.wsTick({ exch: T(9, 19, 59), recv: T(9, 20, 1, 600), ltp: 150, cum: 20 }) === 'late', 'a 09:19:59 trade arriving at 09:20:01.6 → LATE (its minute was sealed at 09:20:01.5)');
  ok(late.length === 1 && late[0].kind === 'WS_LATE_TICK' && late[0].minute === T(9, 19) && late[0].ltp === 150 && late[0].old && late[0].old.c === 100, 'reported through onLate: WS_LATE_TICK, minute, price, the minute bar it would have touched');
  ok(B.wsFinal(5, T(9, 15), T(9, 30)) === f1 && JSON.stringify(B.wsFinal(5, T(9, 15), T(9, 30))) === snap, 'the FINAL answer is frozen: the same object, byte-identical');
  ok(B.wsTick({ exch: T(9, 20, 2), recv: T(9, 20, 2, 100), ltp: 101, cum: 25 }) === 'applied' && B._ws.min.get(T(9, 20)).v === 5, 'the next trade carries only its own volume (the late one\'s 10 is logged, never moved into 09:20)');
}

/* ── 3. no-trade packets, anomaly ── */
console.log('\n§3 packets that are not trades');
{
  const B = new C.CandleBuilder(SCFG, 'AAA');
  B.wsTick({ exch: T(9, 10), recv: T(9, 15, 0, 100), ltp: 50, cum: 500 });
  ok(B.wsTick({ exch: T(9, 10), recv: T(9, 15, 10), ltp: 55, cum: 500 }) === 'noTrade', 'volume unchanged (a depth / quote update) → noTrade, its price is NOT used');
  ok(!B._ws.min.size, 'no minute was made from it');
  ok(B.wsTick({ exch: T(9, 16), recv: T(9, 16, 0, 100), ltp: 51, cum: 400 }) === 'anomaly' && B.wsStatus().breaks === 1, 'cumulative volume went DOWN → anomaly: re-baselined, coverage broken (those bars go to the REST door)');
  const I = new C.CandleBuilder(SCFG, 'NIFTY');
  I.wsTick({ exch: T(9, 14, 59), recv: T(9, 14, 59, 100), ltp: 25000, cum: null });
  ok(I.wsTick({ exch: T(9, 15, 1), recv: T(9, 15, 1, 100), ltp: 25001, cum: null }) === 'applied' && I.wsTick({ exch: T(9, 15, 1), recv: T(9, 15, 1, 200), ltp: 25001, cum: null }) === 'noTrade',
    'index (no volume): a new value / time is an update, a repeat is not; volume stays null (never 0)');
  const fi = I.wsFinal(1, T(9, 15), T(9, 16, 2), { feedAt: T(9, 16, 1) });
  ok(fi.state === 'FINAL' && fi.bar.v === null, 'index bar volume null');
}

/* ── 4. untraded bars ── */
console.log('\n§4 untraded bars');
{
  const B = new C.CandleBuilder(SCFG, 'OPT');
  B.wsTick({ exch: T(9, 14), recv: T(9, 14, 50), ltp: 5, cum: 0 });
  B.wsTick({ exch: T(9, 16, 5), recv: T(9, 16, 5, 100), ltp: 5.5, cum: 50 });
  const now = T(9, 30, 2);
  const a = B.wsFinal(5, T(9, 20), now, { feedAt: now });
  ok(a.state === 'NO_TRADE' && a.untraded === true && !('bar' in a), '09:20-09:25 covered with no trade → NO_TRADE, untraded, no OHLC at all');
  const ones = B.wsAdvance(1, now, { feedAt: now });
  ok(ones.length === 15 && ones.filter((r) => r.state === 'FINAL').length === 1 && ones.filter((r) => r.state === 'NO_TRADE').length === 14, `1-min answers 09:15-09:29: 1 FINAL + 14 NO_TRADE (got ${ones.map((r) => r.state[0]).join('')})`);
  ok(B.wsAdvance(1, now, { feedAt: now }).length === 0, 'wsAdvance is incremental (each slot answered once)');
}

/* ── 5. coverage: a feed break → the REST door ── */
console.log('\n§5 coverage');
{
  const B = new C.CandleBuilder(SCFG, 'AAA');
  B.wsTick({ exch: T(9, 14), recv: T(9, 14, 50), ltp: 100, cum: 0 });
  B.wsTick({ exch: T(9, 16), recv: T(9, 16, 0, 100), ltp: 101, cum: 10 });
  B.wsBreak(T(9, 17, 30), 'feed closed');
  B.wsTick({ exch: T(9, 18), recv: T(9, 18, 0, 100), ltp: 102, cum: 30 });           // re-baseline after reconnect
  ok(B.wsFinal(5, T(9, 15), T(9, 20, 2)).state === 'UNCOVERED', 'a break inside the bar → UNCOVERED (the WebSocket did not see all its trades)');
  const rows = []; for (let t = T(9, 15); t < T(9, 20); t += 60e3) rows.push({ ts: t, open: 100, high: 103, low: 99, close: 102.5, volume: 7 });
  B.upsert1m(rows, { settledBy: T(9, 20, 6) });
  const fin = C.finalAt(B, 5, T(9, 15), T(9, 20, 6), { ws: true, feedAt: T(9, 20, 5) });
  ok(fin.state === 'FINAL' && fin.src === 'rest' && fin.bar.c === 102.5, 'finalAt({ ws }) → the REST door decides it (src rest, the exchange close)');
  B.wsTick({ exch: T(9, 21), recv: T(9, 21, 0, 100), ltp: 103, cum: 40 });
  const w2 = C.finalAt(B, 5, T(9, 20), T(9, 25, 2), { ws: true, feedAt: T(9, 25, 1) });
  ok(w2.state === 'FINAL' && w2.src === 'ws' && w2.bars.length === 2 && w2.bars[0].c === 102.5 && w2.bars[1].c === 103, 'the next, covered bar → WebSocket FINAL; its history uses the REST-final 09:15 bar (no hole, no guess)');
}

/* ── synthetic market: 3 past sessions (REST minutes) falling, today rising (WebSocket trades every 10 s) ── */
const PAST = ['2026-10-08', '2026-10-09', '2026-10-12'];
function pastRows() {
  const rows = []; let p = 300;
  for (const d of PAST) for (let m = 9 * 60 + 15; m < 15 * 60 + 15; m++) { p -= 0.03; rows.push({ ts: at(d, Math.floor(m / 60), m % 60), open: p, high: p + 0.1, low: p - 0.1, close: +p.toFixed(2), volume: 100 }); }
  return rows;
}
const PROWS = pastRows();
const startPx = PROWS[PROWS.length - 1].close;
/* today's trade path: a dip to 09:45, then a steady rise; poisonAfter → after it, a crash */
function trades(until, poisonAfter = null) {
  const out = []; let cum = 5000;
  for (let t = T(9, 15, 0); t < until; t += 10e3) {
    const k = (t - T(9, 15)) / 60e3;
    let p = k < 30 ? startPx - k * 0.05 : startPx - 1.5 + (k - 30) * 0.12;
    if (poisonAfter !== null && t >= poisonAfter) p = startPx - 40 - (t - poisonAfter) / 60e3;
    cum += 37;
    out.push({ exch: t, recv: t + 350, ltp: +p.toFixed(2), cum });
  }
  return out;
}
function mkBuilder() {
  const B = new C.CandleBuilder(SCFG, 'AAA');
  B.upsert1m(PROWS, { settledBy: T(8, 0) });
  B.wsTick({ exch: T(9, 0), recv: T(9, 0, 0, 200), ltp: startPx, cum: 5000 });       // the subscription snapshot (baseline)
  return B;
}

/* ── 6. poison + truncation at the builder ── */
console.log('\n§6 poison + truncation (builder)');
{
  const cut = T(11, 0);
  const run = (poison, until) => {
    const B = mkBuilder(); for (const x of trades(until, poison)) B.wsTick(x);
    const out = []; for (let s = T(9, 15); s + 300e3 <= cut; s += 300e3) { const r = B.wsFinal(5, s, Math.min(until, T(15, 31)) + 2000, { feedAt: until }); out.push(JSON.stringify(r.bar || r.state)); }
    return out;
  };
  const full = run(null, T(15, 0)), pois = run(cut, T(15, 0)), trunc = run(null, cut);
  ok(full.length === 21 && JSON.stringify(full) === JSON.stringify(pois), 'POISON: a crash after 11:00 leaves every bar up to 11:00 byte-identical (21 bars)');
  ok(JSON.stringify(full) === JSON.stringify(trunc), 'TRUNCATION: data ending at 11:00 → the same bars');
}

/* ── 7 + 8. ema-cross end-to-end on a real builder ── */
console.log('\n§7 ema-cross: alert at close + grace, latency');
function mountX(dir, B, feedAtFn) {
  delete require.cache[require.resolve('../ema-cross.js')];
  const src = { ws: true, finalAt: (sym, tf, b, now) => C.finalAt(B, tf, b, now, { ws: true, feedAt: feedAtFn() }), reconcile: (sym, tf, day) => B.wsReconcile(tf, day, null) };
  const ex = require('../ema-cross.js')(null, { dir, hist: {}, quoteBatch: null, cfgFile: path.join(dir, 'none.json'), noTimer: true, finalSource: src, finalizeLagMs: 5000, closeGraceMs: G, wsBars: null });
  ex.S.day = DAY; ex.S.liveSince = T(8, 0);
  const A = { key: 'S:AAA', kind: 'STOCK', sym: 'AAA', list: '01', past: [], cand: new Map(), liveFrom: null, todayRead: true, ltp: null, prevClose: startPx, state: null, decidedT: null, wait: null, provX: null };
  ex.S.items.set(A.key, A);
  return { ex, A };
}
function runDay(dir, { poison = null, until = T(12, 30) } = {}) {
  const B = mkBuilder(); let feedAt = T(9, 0);
  const E = mountX(dir, B, () => feedAt);
  const ticks = trades(until, poison); let k = 0;
  for (let b = T(9, 15); b + 300e3 <= until; b += 300e3) {
    const end = b + 300e3;
    while (k < ticks.length && ticks[k].recv < end + G + 150) { clock = ticks[k].recv; B.wsTick(ticks[k]); feedAt = ticks[k].recv; k++; }
    clock = end + G + 150; feedAt = Math.max(feedAt, end + 500);
    E.ex.onBoundary(clock);
    /* the sampled display candle of the same bucket closes on the next 3-s tick, AFTER the decision */
    const sn = { start: b, o: 1, h: 999, l: 1, c: 999, cumFirst: null, cumLast: null, lastAt: end - 2000, src: 'dhan', srcs: ['dhan'] };
    E.ex.closeSnap(E.A, sn);
  }
  return { ...E, B };
}
const d7 = fs.mkdtempSync(path.join(tmp, 'x7-'));
const R = runDay(d7);
{
  const sa = R.ex.S.stockAlerts, ra = R.ex.S.alerts.filter((a) => a.key === 'S:AAA');
  ok(R.ex.S.final.decided >= 30 && R.ex.S.final.bySrc.ws === R.ex.S.final.decided, `every bucket decided on WebSocket FINAL bars (${R.ex.S.final.bySrc.ws} of ${R.ex.S.final.decided})`);
  ok(sa.length >= 1, `a stock alert fired (${sa.map((a) => `${a.lean} ${a.time}`).join(', ')})`);
  const a0 = sa[0];
  ok(a0.src === 'ws' && a0.latencyMs === G + 150 && a0.latencyMs <= 5000 && a0.seenAt === a0.at + G + 150, `latency = alert time − candle close = ${a0.latencyMs} ms (target ≤ 5 s, limit ≤ 30 s)`);
  ok(a0.at === a0.candleCloseAt && a0.final === true, 'stamped with the candle CLOSE time, FINAL');
  ok(ra.length >= 1 && ra[0].src === 'ws' && ra[0].latencyMs === G + 150, 'the raw alignment alert carries src + latency too');
  const v = R.ex.view();
  ok(v.latency.stockAlerts.n === sa.length && v.latency.stockAlerts.p50Sec === 1.65 && v.latency.stockAlerts.p90Sec === 1.65 && v.latency.over30s === 0 && v.latency.bySource.ws.n === sa.length,
    `view.latency: n ${v.latency.stockAlerts.n}, p50 ${v.latency.stockAlerts.p50Sec} s, p90 ${v.latency.stockAlerts.p90Sec} s, over 30 s: ${v.latency.over30s}`);
  ok(v.latency.decisions.n === R.ex.S.final.decided && v.latency.decisions.p90Sec === 1.65, `decision latency over every bucket: p90 ${v.latency.decisions.p90Sec} s`);
  ok(v.final.closeGraceMs === G && /WebSocket/.test(v.final.source) && !('decideLatMs' in JSON.parse(JSON.stringify(v.final))), 'view.final names the WebSocket source and the grace (the raw latency array is not served)');
  const lf = path.join(d7, `ema-cross-latency-${DAY}.jsonl`);
  const rows = fs.readFileSync(lf, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  ok(rows.length === sa.length && rows.every((r) => r.kind === 'STOCK_ALERT' && r.latencyMs === G + 150 && r.src === 'ws'), `latency jsonl: one row per stock alert (${rows.length})`);
  const lt = path.join(d7, `ema-cross-late-ticks-${DAY}.jsonl`);
  ok(!fs.existsSync(lt) && R.ex.S.final.provisionalAfterFinal > 0, `the bucket's own sampled display candle closing after the decision is counted (${R.ex.S.final.provisionalAfterFinal}), not logged as LATE_TICK`);
  const before = JSON.stringify(sa);
  clock += 60e3; R.ex.onBoundary(clock); R.ex.decideFinal(DAY, clock);
  ok(JSON.stringify(R.ex.S.stockAlerts) === before, 'deciding again changes nothing (never re-fired, moved or flipped)');
  const lateSn = { start: a0.at - 300e3, o: 1, h: 999, l: 1, c: 999, cumFirst: null, cumLast: null, lastAt: clock, src: 'dhan', srcs: ['dhan'] };
  R.ex.closeSnap(R.A, lateSn);
  ok(fs.existsSync(lt) && fs.readFileSync(lt, 'utf8').includes('TICK_AFTER_FINAL') && JSON.stringify(R.ex.S.stockAlerts) === before, 'a sample that arrives AFTER the decision is still a LATE_TICK (logged, not applied)');
}
{
  /* poison at the alert level: the future after T never changes an alert up to T */
  const Tc = T(11, 30);
  const key = (E) => E.ex.S.stockAlerts.concat(E.ex.S.alerts).filter((a) => a.at <= Tc).map((a) => JSON.stringify({ id: a.id, at: a.at, lean: a.lean, side: a.side, score: a.score, close: a.close, ema9: a.ema9, ema21: a.ema21, ema50: a.ema50, latencyMs: a.latencyMs, src: a.src }));
  const P = runDay(fs.mkdtempSync(path.join(tmp, 'x7p-')), { poison: Tc }), Tr = runDay(fs.mkdtempSync(path.join(tmp, 'x7t-')), { until: Tc });
  const full = key(R);
  ok(full.length >= 2 && JSON.stringify(full) === JSON.stringify(key(P)), `POISON (ema-cross): a crash after ${hm(Tc)} → every alert up to ${hm(Tc)} identical (${full.length})`);
  ok(JSON.stringify(full) === JSON.stringify(key(Tr)), `TRUNCATION (ema-cross): data ending at ${hm(Tc)} → the same alerts`);
  const fb = (E) => E.B.wsFinal(5, Tc, T(12, 31), { feedAt: T(12, 31) });
  ok(fb(P).bar.c < fb(R).bar.c - 30, `and the poisoned future really was different (11:30 bar close ${fb(P).bar.c} vs ${fb(R).bar.c})`);
}

console.log('\n§8 the 15:35 reconcile');
{
  const a0 = R.ex.S.stockAlerts[0]; const barT = a0.at - 300e3;
  const snapNoRec = (() => { const x = { ...a0 }; delete x.reconcile; return JSON.stringify(x); })();
  /* the official minutes: the WebSocket bars' minutes, except the alert bar's last minute closes 0.40 higher */
  const off = [];
  for (const m of R.B._ws.min.values()) off.push({ ts: m.t, open: m.o, high: m.h + (m.t === barT + 240e3 ? 0.4 : 0), low: m.l, close: m.c + (m.t === barT + 240e3 ? 0.4 : 0), volume: m.v });
  R.B.upsert1m(off, { settledBy: T(15, 36) });
  clock = T(15, 35, 5);
  const sum = R.ex.reconcileDay(DAY);
  ok(sum.stocks === 1 && sum.mismatch === 1 && sum.match >= 20 && sum.alertsFlagged >= 1, `reconcile: ${sum.bars} WebSocket bars → ${sum.match} match, ${sum.mismatch} mismatch, ${sum.unverifiable} unverifiable; ${sum.alertsFlagged} alert(s) flagged`);
  ok(a0.reconcile && a0.reconcile.status === 'MISMATCH' && a0.reconcile.fields.includes('c') && a0.reconcile.fields.includes('h') && Math.abs(a0.reconcile.official.c - (a0.close + 0.4)) < 0.006,'the alert carries the flag: MISMATCH on c and h, with the official bar');
  const after = (() => { const x = { ...a0 }; delete x.reconcile; return JSON.stringify(x); })();
  ok(after === snapNoRec, 'everything else on the alert is unchanged (it stays as emitted)');
  const rf = path.join(d7, `ema-cross-reconcile-${DAY}.jsonl`);
  const rr = fs.readFileSync(rf, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  ok(rr.length === 1 && rr[0].kind === 'BAR_MISMATCH' && rr[0].barT === barT && rr[0].alerts.includes(a0.id) && rr[0].alertKept === true, 'ema-cross-reconcile-<day>.jsonl: one row per mismatching bar, with the alerts on it');
  const lr = fs.readFileSync(path.join(d7, `ema-cross-latency-${DAY}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  ok(lr[lr.length - 1].kind === 'DAY_SUMMARY' && lr[lr.length - 1].stockAlerts.p90Sec === 1.65 && lr[lr.length - 1].reconcile.mismatch === 1, 'the day summary row (p50 / p90 + reconcile) closes the latency file');
}

/* ── 9. the router ── */
console.log('\n§9 ws-bars router');
class FakeFeed extends EventEmitter {
  constructor(pre = 0) { super(); this.wanted = new Map(); for (let i = 0; i < pre; i++) this.wanted.set(`NSE_EQ:${900000 + i}`, 1); this.lastMsgAt = 0; this.isLive = true; this.wants = 0; }
  live() { return this.isLive; }
  want(seg, ids) { this.wants++; for (const id of ids) this.wanted.set(`${seg}:${Number(id)}`, { seg, id }); }
  status() { return { live: this.isLive, wanted: this.wanted.size, subscribed: this.wanted.size, withData: 0, overLimit: 0, lastMsgAgeSec: 0 }; }
  pkt(seg, id, { exchMs, recv, ltp, vol }) { this.lastMsgAt = recv; this.emit('tick', `${seg}:${id}`, { last_price: ltp, volume: vol, ltt: Math.floor((exchMs + 5.5 * 3600e3) / 1000), at: recv }); }
}
const wdir = path.join(tmp, 'wsb');
const feed = new FakeFeed();
const W = WSB.create({ cfg: SCFG, now: () => clock, dir: wdir, writer: true, feed: () => feed, estimate: () => ({ count: 3966, pct: 79.3, over: false, limit: 4500, refusePct: 90 }), calendar: null });
{
  ok(C.lttMs(Math.floor((T(10, 0, 5) + 5.5 * 3600e3) / 1000), T(10, 0, 6)) === T(10, 0, 5) && C.lttMs(Math.floor(T(10, 0, 5) / 1000), T(10, 0, 6)) === T(10, 0, 5), 'LTT: Dhan seconds, IST-written-as-UTC or true epoch → the same exchange ms');
  W.registerOptions([{ key: 'ABC|CE|100|2026-10-27', seg: 'NSE_FNO', id: 111, sym: 'ABC', type: 'CE', strike: 100, expiry: '2026-10-27', src: 'STOCK' },
    { key: 'NIFTY|PE|25000', seg: 'NSE_FNO', id: 222, sym: 'NIFTY', type: 'PE', strike: 25000, expiry: '2026-10-13', src: 'INDEX' }], { replace: 'STOCK' });
  W.registerUnderlying('NSE_EQ', 2885, new C.CandleBuilder(SCFG, 'RELIANCE'), { symbol: 'RELIANCE', kind: 'equity' });
  clock = T(9, 10); W.tick(clock);
  ok(feed.listenerCount('tick') === 1 && feed.wanted.has('NSE_FNO:111') && feed.wanted.has('NSE_FNO:222') && feed.wanted.has('NSE_EQ:2885'),
    'attached to the feed; at 09:10 (before the open) the stock and both contracts are subscribed — the baseline packet comes before 09:15');
  const P = (id, s, ms, ltp, vol, lag = 300) => { clock = T(9, 15) + s * 1000 + ms + lag; feed.pkt('NSE_FNO', id, { exchMs: T(9, 15) + s * 1000 + ms, recv: clock, ltp, vol }); };
  P(111, -30, 0, 4.0, 1000); P(222, -30, 0, 80, 5000);                      // baselines (subscription snapshot)
  P(111, 10, 0, 4.2, 1100); P(222, 20, 0, 79, 5100);                        // 09:15
  clock = T(9, 16, 1, 600); feed.lastMsgAt = clock - 100; W.closeMinute(clock);
  let M = W.optionMinutes(DAY).get('ABC|CE|100|2026-10-27');
  ok(M && M.p[0] === 4.2 && M.st[0] === 1 && Number.isNaN(M.p[1]) && W.optionMinutes(DAY).get('NIFTY|PE|25000').p[0] === 79, '09:15 FINAL at 09:16:01.6 (CE close 4.2, index PE 79); 09:16 not yet answered');
  P(111, 70, 0, 4.6, 1300); P(111, 245, 0, 5.1, 1450);                      // 09:16 · 09:19
  clock = T(9, 20, 1, 700); feed.lastMsgAt = clock; W.closeMinute(clock);
  M = W.optionMinutes(DAY).get('ABC|CE|100|2026-10-27');
  ok(M.p[1] === 4.6 && M.st[2] === 2 && M.st[3] === 2 && Number.isNaN(M.p[2]) && M.p[4] === 5.1 && M.v[1] === 200, '09:16 4.6 (vol 200), 09:17-09:18 untraded (NaN, st 2), 09:19 5.1');
  const b5 = W.optionBars('ABC|CE|100|2026-10-27', 5);
  ok(b5.length === 1 && b5[0].o === 4.2 && b5[0].h === 5.1 && b5[0].c === 5.1 && b5[0].v === 450 && b5[0].untradedMinutes === 2, '5-min FINAL 09:15-09:20: o 4.2 h 5.1 c 5.1 v 450, 2 untraded minutes');
  P(111, 239, 0, 9.9, 1500, 63000);                                          // a 09:18:59 trade arriving at 09:20:02 — 09:18 was sealed at 09:19:01.5
  const f1 = fs.readFileSync(path.join(wdir, `${DAY}-1m.jsonl.gz`));
  const lines = zlib.gunzipSync(f1).toString('utf8').trim().split('\n').map((l) => JSON.parse(l));
  ok(lines.length === 5 && lines[0].m === '09:15' && lines[0].bars['ABC|CE|100|2026-10-27'][3] === 4.2 && lines[2].untraded === 2, `FINAL 1-min bars appended to <day>-1m.jsonl.gz (${lines.length} minute lines, untraded counted)`);
  clock = T(9, 21, 1, 700); W.closeMinute(clock);
  const lt = fs.readFileSync(path.join(wdir, `${DAY}-late-ticks.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  ok(lt.length === 1 && lt[0].kind === 'WS_LATE_TICK' && lt[0].ltp === 9.9 && lt[0].applied === false && W.optionMinutes(DAY).get('ABC|CE|100|2026-10-27').p[3] !== 9.9, 'a trade for a sealed minute → <day>-late-ticks.jsonl, the bar unchanged');
  feed.emit('close');
  ok(W.stats.breaks === 1 && [...W.routes.values()].every((r) => !r.builder.wsStatus().armed), 'feed close → every builder\'s coverage broken (re-armed by the next packet)');
  P(111, 400, 0, 6, 1600); clock = T(9, 23, 1, 700); feed.lastMsgAt = clock; W.closeMinute(clock);
  const after = W.optionMinutes(DAY).get('ABC|CE|100|2026-10-27');
  ok(after.st[6] === 0 && Number.isNaN(after.p[6]) && after.st[7] === 2, '09:21 (feed closed at 09:21:01.7, re-armed 09:21:40) stays UNKNOWN — never NO_TRADE, never a price; 09:22 covered again → untraded');
  const st = W.status(clock);
  ok(st.routes.options === 2 && st.subscription.limit === 4500 && st.closeGraceMs === G && st.optionSeries === 2, 'status: routes, subscription limit 4,500, grace');
  ok(W.reconcileKey('ABC|CE|100|2026-10-27', [{ ts: T(9, 15), open: 4.2, high: 4.2, low: 4.2, close: 4.4, volume: 100 }, { ts: T(9, 16), open: 4.6, high: 4.6, low: 4.6, close: 4.6, volume: 200 }], 'dhan', DAY).mismatch >= 1
    && fs.readFileSync(path.join(wdir, `${DAY}-reconcile.jsonl`), 'utf8').includes('"fields":["c"]'), 'option reconcile against the evening rows: the 09:15 close mismatch is logged');
  W.stop();
}

/* ── 10. subscription budget ── */
console.log('\n§10 subscription budget');
{
  const f2 = new FakeFeed(4400);
  const W2 = new WSB.WsBars({ cfg: SCFG, now: () => clock, feed: () => f2, estimate: () => ({ count: 3966, over: false, limit: 4500, refusePct: 90 }), calendar: null });
  const list = []; for (let i = 0; i < 200; i++) list.push({ key: `X|CE|${i}`, seg: 'NSE_FNO', id: 5000 + i, sym: 'X', type: 'CE', strike: i, expiry: '2026-10-27', src: i < 150 ? 'STOCK' : 'INDEX' });
  W2.registerOptions(list); W2.attach(); W2.want(T(9, 10));
  ok(f2.wanted.size === 4500 && W2.subs.refused === 100 && /100 id\(s\) not subscribed/.test(W2.subs.reason), `never above 90 % of 5,000 on the live feed: ${f2.wanted.size} wanted, ${W2.subs.refused} refused (${W2.subs.reason})`);
  ok([...f2.wanted.keys()].filter((k) => /^NSE_FNO:5/.test(k)).length === 100 && f2.wanted.has('NSE_FNO:5000') && !f2.wanted.has('NSE_FNO:5199'), 'the stock ladder is subscribed first; the index options are the ones left out');
  const f3 = new FakeFeed(0);
  const W3 = new WSB.WsBars({ cfg: SCFG, now: () => clock, feed: () => f3, estimate: () => ({ count: 4600, over: true, limit: 4500, refusePct: 90 }), calendar: null });
  W3.registerOptions(list); W3.attach(); W3.want(T(9, 10));
  ok(!f3.wanted.has('NSE_FNO:5199') && f3.wanted.has('NSE_FNO:5000') && /over its 90% line/.test(W3.subs.indexRefused), 'option-config wsEstimate over its 90 % line → index options refused (reported)');
  const OC = require('../option-config.js');
  const e = OC.wsEstimate(OC.load());
  ok(!e.over && e.count <= 0.9 * 5000 && e.breakdown.indexStrikesOnWs === 3 * 2 * (2 * SCFG.ws.indexStrikesEachSide + 1), `shipped config: wsEstimate ${e.count} = ${e.pct}% of 5,000 (index ladder ${e.breakdown.indexStrikesOnWs}) — under 90 %`);
}

/* ── 11. replay of recorded ticks ── */
console.log('\n§11 replay');
{
  const stored = fs.existsSync(path.join(__dirname, '..', 'data', 'ws-ticks')) ? fs.readdirSync(path.join(__dirname, '..', 'data', 'ws-ticks')) : [];
  const rec = path.join(tmp, 'recorded-ticks.jsonl');
  const tk = trades(T(10, 30));
  fs.writeFileSync(rec, tk.map((x) => JSON.stringify(['NSE_EQ:1', x.exch, x.recv, x.ltp, x.cum])).join('\n') + '\n');
  const replay = () => {
    const B = mkBuilder();
    for (const l of fs.readFileSync(rec, 'utf8').trim().split('\n')) { const [, exch, recv, ltp, cum] = JSON.parse(l); B.wsTick({ exch, recv, ltp, cum }); }
    const out = []; for (let s = T(9, 15); s < T(10, 30); s += 300e3) out.push(JSON.stringify(C.finalAt(B, 5, s, T(10, 31), { ws: true, feedAt: T(10, 30, 59) })));
    return out;
  };
  const r1 = replay(), r2 = replay(), r3 = replay();
  const live = (() => { const B = mkBuilder(); for (const x of tk) B.wsTick(x); const out = []; for (let s = T(9, 15); s < T(10, 30); s += 300e3) out.push(JSON.stringify(C.finalAt(B, 5, s, T(10, 31), { ws: true, feedAt: T(10, 30, 59) }))); return out; })();
  ok(stored.length === 0, 'no recorded WebSocket ticks exist in data/ (raw ticks were never persisted) → a synthetic recording is replayed');
  ok(r1.length === 15 && JSON.stringify(r1) === JSON.stringify(r2) && JSON.stringify(r2) === JSON.stringify(r3), 'the same recording replayed 3× → identical FINAL answers (and histories)');
  ok(JSON.stringify(r1) === JSON.stringify(live), 'replay = live (the same production builder, the same ticks)');
}

/* ── 12. alerts-engine reads the FINAL closes ── */
console.log('\n§12 alerts-engine');
{
  const { AlertsEngine, NMIN, OPEN } = require('../alerts-engine.js');
  const adir = fs.mkdtempSync(path.join(tmp, 'ae-'));
  const dirs = { optCandles: path.join(adir, 'oc'), blastMin: path.join(adir, 'bm'), emaCards: path.join(adir, 'ema'), newsPanel: path.join(adir, 'news'), boardMeetings: path.join(adir, 'bmt.json'), ledgers: [], stockOptions: path.join(adir, 'so') };
  const wsMap = new Map();
  const p = new Float64Array(NMIN).fill(NaN), v = new Float64Array(NMIN).fill(NaN), stt = new Uint8Array(NMIN);
  p[45] = 6.05; stt[45] = 1; stt[46] = 2;                                 // 10:00 traded 6.05, 10:01 covered, no trade
  wsMap.set('ABC|CE|100|2026-10-27', { key: 'ABC|CE|100|2026-10-27', sym: 'ABC', type: 'CE', strike: 100, expiry: '2026-10-27', src: 'STOCK', p, v, st: stt, lastM: OPEN + 46 });
  const E = new AlertsEngine({ now: () => clock, dir: adir, configFile: path.join(adir, 'alerts.json'), dirs, noBuild: true, inbox: { send: async () => ({}) }, lotOf: () => 100, wsBars: { optionMinutes: () => wsMap } });
  const recP = new Float32Array(NMIN).fill(NaN); recP[44] = 5.5; recP[46] = 6.3;   // the minute record (sampled)
  const stock = { c: new Map([['ABC|CE|100|2026-10-27', { key: 'ABC|CE|100|2026-10-27', p: recP, v: new Float64Array(NMIN).fill(NaN), oi: new Float64Array(NMIN).fill(NaN) }],
    ['ABC|PE|100|2026-10-27', { key: 'ABC|PE|100|2026-10-27', p: (() => { const a = new Float32Array(NMIN).fill(NaN); a[46] = 3; return a; })(), v: new Float64Array(NMIN).fill(NaN), oi: new Float64Array(NMIN).fill(NaN) }]]) };
  clock = T(10, 2, 20);
  const ctx = { t: clock, day: DAY, m: OPEN + 47, chains: {}, stock, index: null, ws: E.readWsMinutes(DAY) };
  const cs = E.contracts(ctx);
  const ce = cs.find((c) => c.key === 'ABC|CE|100|2026-10-27'), pe = cs.find((c) => c.key === 'ABC|PE|100|2026-10-27');
  ok(ce && ce.wsFinal && ce.ltp === 6.05, `a covered contract is priced on its last FINAL close (6.05), not the sampled 6.3 — got ${ce && ce.ltp}`);
  ok(Number.isNaN(ce.series.p[46]) && Math.abs(ce.series.p[45] - 6.05) < 1e-6 && Math.abs(ce.series.p[44] - 5.5) < 1e-6, 'its series: 10:01 untraded → NaN (no invented price); 10:00 FINAL; 09:59 (not covered) keeps the record');
  ok(pe && !pe.wsFinal && pe.ltp === 3, 'a contract the feed did not cover keeps the minute record');
  ok(E.inputs.wsOptionBars && E.inputs.wsOptionBars.contracts === 1, 'input health: wsOptionBars contracts 1');
}

Date.now = realNow;
WSB._reset();
console.log(`\n${n} assertions passed`);
