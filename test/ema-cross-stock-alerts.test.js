'use strict';
/* @test:unit — 05-10-2026 (04-10 audit: EMA Cross gave 1,373 alerts a day, BUY only, one per contract). STOCK alerts:
   one per stock per side per 60 min, bullish AND bearish, 09:30–15:00 only, score 1–10 with the reason, Telegram only with
   volume ≥ 1.5× and at most 10 an hour, the move after 15/30/60 min measured. A rule, not a backtest. */
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
console.log('ema-cross-stock-alerts\n');
const DAY = '2026-10-06'; const at = (h, m) => Date.parse(`${DAY}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+05:30`);
const TF = 300e3;
const sent = [];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exsa-'));
/* T77: stock alerts are decided on FINAL bars only — here the test's candles stand in for the EMA scanner's FINAL bars */
const finalSource = { finalAt: (sym, tf, b) => {
  const it = ex.S.items.get('S:' + sym); const bars = ex.seriesOf(it, DAY).filter((x) => x.t <= b);
  return bars.length && bars[bars.length - 1].t === b ? { state: 'FINAL', bar: bars[bars.length - 1], gap: false, bars } : { state: 'NO_TRADE', bars };
} };
const ex = require('../ema-cross.js')(null, { dir, hist: {}, quoteBatch: null, cfgFile: path.join(dir, 'none.json'), noTimer: true, notify: (t) => sent.push(t), finalSource });
ex.S.day = DAY;
/* a stock whose past 120 candles fall, then today's candles rise (bull alignment) — or the mirror */
function stock(sym, dirn, vol) {
  const past = []; for (let i = 0; i < 120; i++) past.push({ t: at(9, 15) - (120 - i) * TF, c: 100 - dirn * i * 0.1, v: 1000, day: '2026-10-05' });
  return { key: 'S:' + sym, kind: 'STOCK', sym, list: '01', past, cand: new Map(), liveFrom: null, todayRead: true, ltp: null, prevClose: 88, state: null, volBoost: vol };
}
const items = ex.S.items;
const A = stock('AAA', 1, 3); items.set(A.key, A);            // falls then rises → CALL
const B = stock('BBB', -1, 1); items.set(B.key, B);           // rises then falls → PUT, low volume
for (let k = 0; k < 6; k++) items.set(`AAA|CE|${k}`, { key: `AAA|CE|${k}`, kind: 'CE', type: 'CE', sym: 'AAA', past: null, cand: new Map(), state: k < 3 });
let lastA = 88, lastB = 112;
function step(t0) {
  lastA += 1.2; lastB -= 1.2;
  A.cand.set(t0, { t: t0, c: lastA, v: 1000 * A.volBoost }); A.ltp = lastA;
  B.cand.set(t0, { t: t0, c: lastB, v: 1000 * B.volBoost }); B.ltp = lastB;
  ex.evaluate(t0, DAY); ex.decideFinal(DAY, t0 + TF + 6000);
}
for (let t = at(9, 15); t < at(10, 40); t += TF) step(t);
const sa = ex.S.stockAlerts;
const a = sa.find((x) => x.symbol === 'AAA'), b = sa.find((x) => x.symbol === 'BBB');
ok(a && a.lean === 'CALL' && b && b.lean === 'PUT', 'bullish alignment → CALL side; bearish alignment → PUT side (was BUY only)');
ok(minOf(a.at) >= 570 && minOf(b.at) >= 570, `no stock alert before 09:30 (AAA ${a.time}, BBB ${b.time})`);
function minOf(ms) { const d = new Date(ms + 5.5 * 3600e3); return d.getUTCHours() * 60 + d.getUTCMinutes(); }
ok(a.score >= 7 && a.side === 'CALL' && a.volX >= 1.5 && /volume ×/.test(a.why) && /3\/6 CE contracts aligned/.test(a.why), `AAA: ${a.score}/10 ${a.sign} ${a.side} — ${a.why}`);
ok(b.score < 7 && b.side === 'WAIT' && /under 1.5/.test(b.why), `BBB: ${b.score}/10 ${b.sign} ${b.side} — low volume stays WAIT`);
ok(sa.filter((x) => x.symbol === 'AAA').length === 1 && sa.every((x) => ['AAA', 'BBB'].includes(x.symbol)), 'one stock alert per stock, never one per contract');
/* A16 (2026-10-12): Telegram removed — page only (was: a message for the volume-confirmed one) */
ok(sent.length === 0 && sa.every((x) => !('telegram' in x) && x.final === true), 'page only: nothing sent, no message field; every stock alert decided on a FINAL bar');
ok(typeof a.lagSec === 'number', 'lag after the candle close is stored');
/* cooldown: break and re-align within 60 min → no second alert; after 60 min → alert */
const bars = ex.seriesOf(A, DAY), last = bars.length - 1;
const x0 = { ema9: 1, ema21: 1, ema50: 1 };
const tooSoon = { ...bars[last], t: a.at - TF + 40 * 60e3 }; const later = { ...bars[last], t: a.at - TF + 65 * 60e3 };
ok(ex._internals.stockAlert(A, [...bars.slice(0, last), tooSoon], last, 'CALL', x0, Date.now()) === null && ex.S.saSkipped.cooldown >= 1, 'same stock, same side again 40 min later → no alert (60-min cooldown)');
ok(ex._internals.stockAlert(A, [...bars.slice(0, last), later], last, 'CALL', x0, Date.now()) !== null, '65 min later → alert again');
ex.S.stockAlerts.pop();
/* measure: m15 / m30 / m60 in the alert's direction */
ok(a.m15 !== null && a.m15 > 0 && a.m30 > 0, `the move after the alert is measured (+15 min ${a.m15}%, +30 min ${a.m30}%)`);
const v = ex.view();
ok(v.stockAlerts.length === sa.length && v.scorecard.CALL.alerts === 1 && v.scorecard.PUT.alerts === 1 && v.scorecard.CALL.hit30 === 100, 'view: stock alerts + scorecard by side');
ok(/not a backtest/.test(v.stockRule), 'the rule says it is a rule, not a backtest');
/* a 3rd stock aligning after 15:00 → no alert */
const C = stock('CCC', 1, 3); items.set(C.key, C); let lastC = 88;
for (let t = at(14, 30); t < at(15, 25); t += TF) { lastC += 1.2; C.cand.set(t, { t, c: lastC, v: 3000 }); C.ltp = lastC; ex.evaluate(t, DAY); ex.decideFinal(DAY, t + TF + 6000); }
const c = sa.find((x) => x.symbol === 'CCC');
ok(!c || minOf(c.at) <= 900, `nothing after 15:00 (${c ? c.time : 'no alert'})`);
console.log(`\n${n} assertions passed`);
