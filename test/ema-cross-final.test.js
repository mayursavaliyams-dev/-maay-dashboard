'use strict';
/* @test:characterization @test:regression @test:unit @test:failure — T77 (2026-10-12): ema-cross decides only on FINAL candles.
 *
 * CHARACTERIZATION (step 1, run on the pre-fix code before any change, 2026-10-12): ema-cross emitted a stock alert AND a raw
 * alert (exact:false) from its OWN 5-min candle built from 3-second quote samples — a PROVISIONAL candle — at the 09:55 close of
 * the fixture below ("PRE-FIX: a stock alert fired on a provisional (sampled, exact:false) candle at 09:55", 2/2 passed).
 * Phase 2 verify of 2026-10-12 measured the cost: 25 of 124 stock alerts fired on a close the exchange candle did not have,
 * 18 with the EMA 9/21 order the other way (reports/phase2-verify-2026-10-12.md).
 *
 * AFTER THE FIX (docs/198 §1-4, §7-8, §22-25, §27-28, §32-33): the same provisional candle emits NOTHING; the cross is decided on
 * the EMA scanner's FINAL bar (the scanner's candles.js finalAt — closed + finalize lag + finality(), the scanner's own door),
 * stamped with the candle close time, once; a decided bucket is frozen (a later write → LATE_TICK log, not applied); an emitted
 * alert is never re-fired, moved or flipped; future data never changes an emitted alert (poison + truncation).
 */
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
console.log('ema-cross-final\n');
const DAY = '2026-10-06'; const at = (h, m, s = 0) => Date.parse(`${DAY}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}+05:30`);
const TF = 300e3, LAG = 5000;
const hm = (ms) => new Date(ms + 5.5 * 3600e3).toISOString().slice(11, 16);
let clock = at(8, 0); const realNow = Date.now; Date.now = () => clock;
const C = require('../ema-scanner/candles.js');
const SCFG = require('../ema-scanner/config.js').load();

/* ── 0. the scanner's door (C.finalAt) on a real CandleBuilder ── */
{
  const B = new C.CandleBuilder(SCFG, 'AAA');
  const rows = []; for (let t = at(9, 15); t < at(9, 25); t += 60e3) rows.push({ ts: t, open: 10, high: 11, low: 9, close: 10 + (t - at(9, 15)) / 60e3, volume: 5 });
  B.upsert1m(rows.slice(0, 5), { settledBy: at(9, 20, 6) });                       // 09:15-09:19 minutes, read after their end + lag
  ok(C.finalAt(B, 5, at(9, 15), at(9, 20, 3)).state === 'WAIT', 'finalAt: 09:15-09:20 bar at 09:20:03 → WAIT (inside the 5 s finalize lag)');
  const f = C.finalAt(B, 5, at(9, 15), at(9, 20, 6));
  ok(f.state === 'FINAL' && f.bar.c === 14 && f.bars.length === 1, 'finalAt: at 09:20:06, all 5 exchange minutes → FINAL, close = the last minute\'s close');
  B.onTick({ ts: at(9, 21, 10), ltp: 50, dayVolume: 100 });
  ok(C.finalAt(B, 5, at(9, 20), at(9, 25, 6)).state === 'WAIT', 'finalAt: a bar holding a quote-sampled minute is NOT final (CANDLE NOT FINAL)');
  B.upsert1m([{ ts: at(9, 31), open: 1, high: 1, low: 1, close: 1, volume: 1 }], { settledBy: at(9, 32, 6) });
  ok(C.finalAt(B, 5, at(9, 25), at(9, 32, 6)).state === 'NO_TRADE', 'finalAt: the source served a later minute and the slot has none → NO_TRADE');
}

/* ── the fixture: 120 falling past bars, then today rising; the "exchange" knows the true closes ── */
const past = []; for (let i = 0; i < 120; i++) past.push({ t: at(9, 15) - (120 - i) * TF, c: 100 - i * 0.1, v: 1000 });
function official(poisonAfter = null) {
  const m = new Map(); let p = 88;
  for (let t = at(9, 15); t < at(15, 15); t += TF) {
    p += 1.2;
    let c = p;
    if (poisonAfter !== null && t >= poisonAfter) c = p * 0.6 - (t - poisonAfter) / TF;     // a dramatically different future
    m.set(t, { t, o: c, h: c + 0.5, l: c - 0.5, c, v: 3000 });
  }
  return m;
}
/* fake FINAL source with the scanner's answers: WAIT until end + lag and until "served"; FINAL with the history up to the slot */
function mkSource(off, servedThrough = () => Infinity) {
  return { finalAt: (sym, tf, b, T) => {
    if (T < b + tf * 60e3 + LAG) return { state: 'WAIT', reason: 'CANDLE NOT FINAL', detail: 'lag' };
    if (b > servedThrough()) return { state: 'WAIT', reason: 'CANDLE NOT FINAL', detail: 'not served' };
    const bar = off.get(b); if (!bar) return { state: 'NO_TRADE', bars: [] };
    const bars = past.concat([...off.values()].filter((x) => x.t <= b));
    return { state: 'FINAL', bar, gap: false, bars };
  } };
}
function mount(dir, src) {
  delete require.cache[require.resolve('../ema-cross.js')];
  const ex = require('../ema-cross.js')(null, { dir, hist: {}, quoteBatch: null, cfgFile: path.join(dir, 'none.json'), noTimer: true, finalSource: src, finalizeLagMs: LAG });
  ex.S.day = DAY; ex.S.liveSince = at(8, 0);
  const A = { key: 'S:AAA', kind: 'STOCK', sym: 'AAA', list: '01', past: past.map((b) => ({ ...b, day: '2026-10-05' })), cand: new Map(), liveFrom: null, todayRead: true, ltp: null, prevClose: 88, state: null, decidedT: null, wait: null, provX: null };
  ex.S.items.set(A.key, A);
  const CE = { key: 'AAA|CE|100|x', kind: 'CE', type: 'CE', sym: 'AAA', strike: 100, past: past.map((b) => ({ ...b, day: '2026-10-05' })), cand: new Map(), liveFrom: null, todayRead: true, state: null };
  ex.S.items.set(CE.key, CE);
  return { ex, A, CE };
}
/* one 5-min close: the sampled candle (provisional, +bump on one bucket) is closed and evaluated, then the decisions run */
function step(env, off, t, bump = new Map()) {
  const { ex, A, CE } = env; const o = off.get(t);
  const pc = o.c + (bump.get(t) || 0);
  clock = t + TF + 1500;
  A.cand.set(t, { t, o: pc, h: pc, l: pc, c: pc, v: 3000, exact: false, provider: 'dhan' }); A.ltp = pc;
  CE.cand.set(t, { t, o: pc, h: pc, l: pc, c: pc, v: 10, exact: false, provider: 'dhan' });
  ex.evaluate(t, DAY);
  ex.decideFinal(DAY, clock);                                   // 1.5 s after the close: inside the lag → nothing decided
  clock = t + TF + LAG + 500;
  ex.decideFinal(DAY, clock);
}

(async () => {
  /* ── 1. the provisional candle no longer fires; the FINAL bar does, stamped with its close time ── */
  const OFF = official();
  /* find the official crossing bucket, then bump the sampled close of the bucket BEFORE it so the sampled series aligns early */
  const X = require('../ema-cross.js');
  const offCloses = past.map((b) => b.c).concat([...OFF.values()].map((b) => b.c));
  const kOff = X.crossings(offCloses).out[0].i - past.length; const tOff = at(9, 15) + kOff * TF;
  const bump = new Map([[tOff - TF, 6]]);
  const d1 = fs.mkdtempSync(path.join(os.tmpdir(), 'exfin-'));
  const E1 = mount(d1, mkSource(OFF));
  let sawProvisional = false;
  for (let t = at(9, 15); t < at(15, 15); t += TF) {
    const before = { sa: E1.ex.S.stockAlerts.length, al: E1.ex.S.alerts.length };
    const o = OFF.get(t); const pc = o.c + (bump.get(t) || 0);
    clock = t + TF + 1500;
    E1.A.cand.set(t, { t, o: pc, h: pc, l: pc, c: pc, v: 3000, exact: false, provider: 'dhan' }); E1.A.ltp = pc;
    E1.CE.cand.set(t, { t, o: pc, h: pc, l: pc, c: pc, v: 10, exact: false, provider: 'dhan' });
    E1.ex.evaluate(t, DAY);
    if (t === tOff - TF) {
      sawProvisional = E1.A.provX && E1.A.provX.up === true;
      ok(sawProvisional && E1.ex.S.stockAlerts.length === before.sa && E1.ex.S.alerts.length === before.al,
        `POST-FIX: the sampled candle aligns at ${hm(t + TF)} (the pre-fix alert) — nothing is emitted from it`);
    }
    E1.ex.decideFinal(DAY, clock);
    if (t === tOff) ok(E1.ex.S.stockAlerts.length === before.sa && E1.A.wait && E1.A.wait.reason === 'CANDLE NOT FINAL', `${hm(t + TF)}:01.5 — inside the finalize lag: WAIT "CANDLE NOT FINAL", no decision`);
    clock = t + TF + LAG + 500;
    E1.ex.decideFinal(DAY, clock);
  }
  const sa = E1.ex.S.stockAlerts, ra = E1.ex.S.alerts;
  ok(E1.ex.S.final.heldProvisional >= 1, `crosses seen on sampled candles are only counted (heldProvisional ${E1.ex.S.final.heldProvisional})`);
  ok(sa.length === 1 && sa[0].at === tOff + TF && sa[0].time === hm(tOff + TF) && sa[0].candleCloseAt === tOff + TF && sa[0].final === true,
    `the stock alert is decided on the FINAL bar and stamped with its CLOSE time (${sa[0] && sa[0].time}, not the sampled ${hm(tOff)})`);
  ok(sa[0].close === Math.round(OFF.get(tOff).c * 100) / 100 && sa[0].seenAt >= tOff + TF + LAG, `its close is the exchange close (${sa[0].close}); emitted after close + lag (§32)`);
  const rS = ra.filter((a) => a.key === 'S:AAA');
  ok(rS.length === 1 && rS[0].final === true && rS[0].exact === true && rS[0].at === tOff + TF && rS[0].id === `S:AAA|${tOff}`, 'raw alert: FINAL, exact, close-time stamped, stable id');
  ok(!ra.some((a) => a.key === E1.CE.key), 'a contract never alerts on its sampled candles (no intraday exchange source)');
  ok(E1.ex.S.final.provisionalCrossDiffers >= 1, `the sampled-vs-FINAL disagreement is counted (${E1.ex.S.final.provisionalCrossDiffers})`);
  const lt = path.join(d1, `ema-cross-late-ticks-${DAY}.jsonl`);
  const rows = fs.existsSync(lt) ? fs.readFileSync(lt, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
  ok(rows.some((r) => r.kind === 'PROVISIONAL_CROSS_DIFFERS' && r.barT === tOff - TF && r.applied === false), 'logged: the bucket where the sampled candle would have fired (PROVISIONAL_CROSS_DIFFERS)');

  /* ── 2. frozen: a later write to a decided bucket is not applied, it is a LATE_TICK ── */
  const decided = E1.A.cand.get(tOff); const snapA = JSON.stringify(sa[0]), snapR = JSON.stringify(rS[0]);
  E1.ex.closeSnap(E1.A, { start: tOff, o: 1, h: 999, l: 1, c: 999, cumFirst: null, cumLast: null, lastAt: clock, src: 'dhan', srcs: ['dhan'] });
  E1.ex._internals.applyToday(E1.A, [{ ts: tOff + 60e3, open: 1, high: 2, low: 0.5, close: 1.5, volume: 9 }], DAY);
  ok(E1.A.cand.get(tOff) === decided && E1.A.cand.get(tOff).c === OFF.get(tOff).c, 'a late sample and a broker refill for a decided bucket are NOT applied (frozen)');
  const rows2 = fs.readFileSync(lt, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const late = rows2.filter((r) => r.kind === 'TICK_AFTER_FINAL' || r.kind === 'REFILL_AFTER_FINAL');
  ok(late.length === 2 && late.every((r) => r.barT === tOff && r.old.c === OFF.get(tOff).c && r.applied === false && r.alertsTouched.includes(rS[0].id)) && E1.ex.S.final.lateTicks >= 3,
    'each is logged as LATE_TICK: symbol, candle, old / new OHLCV, the alerts it touched, not applied');

  /* ── 3. never re-fired, moved or flipped ── */
  E1.ex.decideFinal(DAY, clock + 60e3);
  /* even if that bucket reached the alert step again with a different (flipped) bar, the way decideBar calls it … */
  const flipped = new Map(OFF); flipped.set(tOff, { ...OFF.get(tOff), c: 10 });
  const prev = E1.ex.S.stockAlerts.length;
  const fakeBars = past.concat([...flipped.values()].filter((x) => x.t <= tOff)).map((b) => ({ ...b, exact: true }));
  ok(E1.ex._internals.stockAlert(E1.A, fakeBars, fakeBars.length - 1, 'PUT', { ema9: 1, ema21: 2, ema50: 3 }, clock) === null && E1.ex.S.stockAlerts.length === prev,
    'the same stock + bucket is never alerted again, on either side (write-once)');
  ok(JSON.stringify(E1.ex.S.stockAlerts[0]).length > 0 && (() => { const a = { ...E1.ex.S.stockAlerts[0] }, b = JSON.parse(snapA); for (const k of ['m15', 'm30', 'm60']) { delete a[k]; delete b[k]; } return JSON.stringify(a) === JSON.stringify(b); })()
    && JSON.stringify(rS[0]) === snapR, 'the emitted alerts are byte-identical after the late writes (only the +15/30/60 outcome fields fill in)');

  /* ── 4. FUTURE-DATA POISON + TRUNCATION (§27, §28): alerts up to T never depend on data after T ── */
  const T = tOff + 6 * TF;
  const runDay = (off, upTo) => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'exfp-')); const E = mount(d, mkSource(off));
    for (let t = at(9, 15); t < upTo; t += TF) step(E, off, t, bump);
    return E.ex.S.stockAlerts.concat(E.ex.S.alerts).filter((a) => a.at <= T).map((a) => JSON.stringify({ id: a.id, at: a.at, lean: a.lean, side: a.side, score: a.score, close: a.close, ema9: a.ema9, ema21: a.ema21, ema50: a.ema50, volX: a.volX, final: a.final }));
  };
  const full = runDay(OFF, at(15, 15)), poisoned = runDay(official(T), at(15, 15)), cut = runDay(OFF, T);
  ok(full.length >= 2 && JSON.stringify(full) === JSON.stringify(poisoned), `POISON: the future after ${hm(T)} changed dramatically → every alert up to ${hm(T)} identical (${full.length})`);
  ok(JSON.stringify(full) === JSON.stringify(cut), `TRUNCATION: data ending at ${hm(T)} → the same alerts up to ${hm(T)}`);

  /* ── 5. restart: decided buckets restored (frozen), nothing re-fired; buckets closed while down = history ── */
  E1.ex._internals.save();
  const j = JSON.parse(fs.readFileSync(path.join(d1, `ema-cross-candles-${DAY}.json`), 'utf8'));
  ok(j.decided && j.decided['S:AAA'] === E1.A.decidedT, 'the last FINAL-decided bucket per stock is saved');
  delete require.cache[require.resolve('../ema-cross.js')];
  const E2 = mount(d1, mkSource(OFF)); E2.ex.S.items.get('S:AAA').decidedT = null;
  E2.ex._internals.load(DAY);
  ok(E2.ex.S.items.get('S:AAA').decidedT === E1.A.decidedT && E2.ex.S.stockAlerts.length === 1, 'restart: decidedT and the stock alert restored');
  clock = at(15, 31); E2.ex.decideFinal(DAY, clock);
  ok(E2.ex.S.stockAlerts.length === 1 && E2.ex.S.alerts.filter((a) => a.key === 'S:AAA').length === 1, 'restart: nothing re-decided, nothing re-fired');
  const d3 = fs.mkdtempSync(path.join(os.tmpdir(), 'exfr-'));
  const E3 = mount(d3, mkSource(OFF)); E3.ex.S.liveSince = at(13, 0);           // a cold start at 13:00
  clock = at(13, 0, 10); E3.ex.decideFinal(DAY, clock);
  ok(E3.ex.S.stockAlerts.length === 0 && E3.ex.S.alerts.some((a) => a.key === 'S:AAA' && a.fromHistory && a.final) && E3.ex.S.final.history > 0,
    'cold start at 13:00: the morning is decided as HISTORY on FINAL bars — never fired late as a stock alert');

  /* ── 6. no FINAL source → WAIT with the reason, no alert (fail closed) ── */
  const d4 = fs.mkdtempSync(path.join(os.tmpdir(), 'exfn-'));
  const E4 = mount(d4, null);
  for (let t = at(9, 15); t < at(11, 0); t += TF) step(E4, OFF, t, bump);
  ok(E4.ex.S.stockAlerts.length === 0 && E4.ex.S.alerts.length === 0 && E4.A.wait && E4.A.wait.reason === 'NO FINAL SOURCE', 'no FINAL source → WAIT "NO FINAL SOURCE", nothing emitted');

  /* ── 7. A16: no message-channel field in the answer ── */
  const v = E1.ex.view();
  ok(!/telegram/i.test(JSON.stringify(v)), 'view: no Telegram field anywhere (owner A16)');
  ok(v.final && v.final.finalizeLagSec === 5 && v.final.decided > 0 && /FINAL/.test(v.rule), `view.final: decided ${v.final.decided}, waits ${JSON.stringify(v.final.waits)}, late ticks ${v.final.lateTicks}`);

  Date.now = realNow;
  console.log(`\n${n} assertions passed`);
})().catch((e) => { Date.now = realNow; console.error(e); process.exit(1); });
