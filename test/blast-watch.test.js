'use strict';
/* @test:unit — new module (03-10-2026): blast-watch — minute recorder of the 2940 contracts, the
   "premium doubled in 15 min" watch with a 1–10 score, and the hour-of-day summary. */
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const BW = require('../blast-watch.js');

console.log('blast-watch\n');
/* ── the score, alone ── */
const past = { m: 600, p: 1.0, v: 1000, oi: 5000 };
const a = BW.judge({ type: 'CE', p: 2.6, v: 9000, oi: 7000, bid: 2.55, ask: 2.65, past, stockNow: 101.5, stockPast: 100, avg15: 1000, toExpiry: 0 });
ok(a && a.score === 10 && a.side === 'CALL' && a.sign === '+' && a.jumpPct === 160, `doubled+ in 15 min, volume 8×, stock +1.5%, OI up, expiry day → 10/10 CALL (${a && a.score})`);
ok(BW.judge({ type: 'CE', p: 1.9, v: 9000, oi: 7000, bid: 1.85, ask: 1.95, past, stockNow: 102, stockPast: 100, avg15: 1000, toExpiry: 0 }) === null, 'up only 90 % in 15 min: not listed');
const b = BW.judge({ type: 'PE', p: 2.2, v: 1500, oi: 4000, bid: 0, ask: 2.5, past, stockNow: 101, stockPast: 100, avg15: 1000, toExpiry: 10 });
ok(b && b.score === 1 && b.side === 'WAIT' && /AGAINST/.test(b.why) && /no bid/.test(b.why), `PUT doubled while the stock ROSE and nobody bids: ${b && b.score}/10 WAIT`);
const c = BW.judge({ type: 'PE', p: 2.1, v: 4000, oi: 5200, bid: 2.0, ask: 2.2, past, stockNow: 98.9, stockPast: 100, avg15: 1000, toExpiry: 3 });
ok(c && c.score === 9 && c.side === 'PUT' && c.sign === '−', `PUT doubled, volume 3×, stock −1.1 %, OI up, 3 sessions to expiry → 9/10 PUT (${c && c.score})`);

/* ── a session, minute by minute ── */
const cal = { isTradingDay: () => true, nextTradingDay: (d) => new Date(Date.parse(d + 'T00:00:00Z') + 86400e3).toISOString().slice(0, 10) };
const D = '2026-10-27', at = (h, m) => Date.parse(`${D}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+05:30`);
let clock = at(9, 16);
const opt = { key: 'ABC|CE|110|2026-10-27', kind: 'CE', type: 'CE', sym: 'ABC', strike: 110, expiry: '2026-10-27', ltp: 1.0, at: clock, q: { o: 1.0, v: 0, oi: 5000, bid: 0.95, ask: 1.05 } };
const stk = { key: 'S:ABC', kind: 'STOCK', sym: 'ABC', ltp: 100, at: clock, q: { o: 100, v: 0 } };
const EX = { S: { items: new Map([[stk.key, stk], [opt.key, opt]]) } };
const sent = []; const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-'));
const W = BW.create({ EX, now: () => clock, notify: (t) => sent.push(t), calendar: cal, dir });
for (let m = 16; m <= 59; m++) {
  clock = at(9, m); const late = m >= 45;
  opt.ltp = late ? Math.round((1 + (m - 44) * 0.22) * 100) / 100 : 1.0; opt.q.v += late ? 3000 : 200; opt.q.oi += late ? 300 : 0; opt.q.bid = opt.ltp - 0.05; opt.q.ask = opt.ltp + 0.05; opt.at = clock;
  stk.ltp = late ? 100 + (m - 44) * 0.15 : 100; stk.at = clock;
  W.tick();
}
const v = W.view();
ok(v.status.sessionsToExpiry === 0 && v.status.minutesRecorded === 44, `expiry day; 44 minutes recorded 09:16–09:59 (${v.status.minutesRecorded})`);
const row = v.blasts.find((x) => x.key === opt.key);
ok(row && row.score === 10 && row.side === 'CALL' && row.fromOpen >= 3, `the 110 CE: ${row && row.jumpPct}% in 15 min, ${row && row.fromOpen}x of its open, ${row && row.score}/10 CALL`);
ok(sent.filter((t) => /BLAST/.test(t)).length === 1 && sent.filter((t) => /3x of its first price/.test(t)).length === 1, 'Telegram: one BLAST alert and one 3x alert — never repeated each minute');
ok(sent.every((t) => /Alert only/.test(t)), 'every alert says "alert only"');
const gz = path.join(dir, 'min', `${D}.jsonl.gz`);
ok(fs.existsSync(gz) && fs.statSync(gz).size > 0, 'minutes saved to data/blast-watch/min/DAY.jsonl.gz');
const sum = W.summariseDay(D);
const ev = sum.events.find((e) => e.key === opt.key);
ok(ev && ev.firstAt === '09:16' && ev.at2 === '09:49' && ev.at3 === '09:54' && ev.peakAt === '09:59' && sum.reached3x === 1, `day summary: 2x at ${ev && ev.at2}, 3x at ${ev && ev.at3}, peak ${ev && ev.peakAt}`);
const h = W.view().hours;
ok(h.days.length === 1 && h.slots['09:45–10:15'].x3 === 1, 'hour table: the 3x falls in the 09:45–10:15 slot');
/* outside market hours nothing is recorded */
clock = at(16, 10); const before = W.view().status.minutesRecorded; W.tick();
ok(W.view().status.minutesRecorded === before, 'after 15:30 nothing is recorded');
const src = fs.readFileSync(path.join(__dirname, '..', 'blast-watch.js'), 'utf8');
ok(!/placeOrder|\/orders/i.test(src), 'no order code (read only, alert only)');
console.log(`\n${n} assertions passed`);
