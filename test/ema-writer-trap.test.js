'use strict';
/* @test:unit — 05-10-2026 OI / WRITER TRAP (owner chose "both" traps). A 5-min close beyond the stock's biggest-OI CE strike of
   the open while that CE's OI has fallen ≥ 5 % = CALL WRITERS TRAPPED (short-covering, CALL side); mirror for PUT. Once per stock
   per side per day, score + reason; 554 days of bhavcopy showed no next-day edge → side WAIT, page only; the move after it measured. */
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
console.log('ema-writer-trap\n');
const DAY = '2026-10-06'; const at = (h, m) => Date.parse(`${DAY}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+05:30`);
const sent = []; const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exwt-'));
const ex = require('../ema-cross.js')(null, { dir, hist: {}, quoteBatch: null, cfgFile: path.join(dir, 'none.json'), noTimer: true, notify: (t) => sent.push(t) });
ex.S.day = DAY;
const st = { key: 'S:AAA', kind: 'STOCK', sym: 'AAA', cand: new Map(), ltp: 106, prevClose: 100 };
ex.S.items.set(st.key, st);
const oi = { CE: { 100: [50000, 52000], 102: [60000, 61000], 104: [90000, 70000], 106: [40000, 41000] }, PE: { 96: [30000, 30000], 98: [80000, 81000], 100: [50000, 49000] } };
for (const type of ['CE', 'PE']) for (const [k, [o0, now]] of Object.entries(oi[type])) {
  const key = `AAA|${type}|${k}`; ex.S.items.set(key, { key, kind: type, type, sym: 'AAA', strike: Number(k), oi0: o0, q: { oi: now }, cand: new Map() });
}
const bars = []; for (let i = 0; i < 25; i++) bars.push({ t: at(9, 15) + i * 300e3, c: 100 + i * 0.25, v: i === 24 ? 5000 : 1000 });
const T = Date.now();
let out = ex._internals.writerTrap(st, bars, 24, T);   // close 106 > CE wall 104 (most OI at the open), its OI 90000 → 70000 (−22%)
const w = out[0];
ok(out.length === 1 && w.kind === 'CALL WRITERS TRAPPED' && w.wall === 104 && w.oiChgPct === -22.22, `CALL writers trapped at the 104 wall (OI ${w && w.oiChgPct}%)`);
ok(w.score === 9 && w.side === 'WAIT' && w.sign === '+' && /volume ×5/.test(w.why) && /day \+6%/.test(w.why), `score ${w.score}/10 ${w.sign} ${w.side} — WAIT: 554 days of bhavcopy showed no next-day edge`);
ok(sent.length === 0 && /page only/.test(w.delivery) && !('telegram' in w), 'nothing sent — a watch on the page until the live record shows an edge (no message field, A16)');
out = ex._internals.writerTrap(st, bars, 24, T);
ok(out.length === 0, 'once per stock per side per day');
/* the PUT wall 98 is not broken (close 106) → no PUT trap; OI rising at the wall → no trap either */
ok(!ex.S.writerTraps.some((x) => x.lean === 'PUT'), 'PUT wall not broken → nothing on the PUT side');
const st2 = { key: 'S:BBB', kind: 'STOCK', sym: 'BBB', cand: new Map(), ltp: 106, prevClose: 100 }; ex.S.items.set(st2.key, st2);
for (const [k, o0, now, type] of [[100, 50000, 52000, 'CE'], [104, 90000, 95000, 'CE'], [106, 40000, 41000, 'CE'], [96, 1, 1, 'PE'], [98, 2, 2, 'PE'], [100, 3, 3, 'PE']]) ex.S.items.set(`BBB|${type}|${k}`, { key: `BBB|${type}|${k}`, kind: type, type, sym: 'BBB', strike: k, oi0: o0, q: { oi: now }, cand: new Map() });
ok(ex._internals.writerTrap(st2, bars, 24, T).length === 0, 'price above the CE wall but its OI rising (writers adding) → not a trap');
/* the move after it is measured like the stock alerts */
st.cand.set(at(11, 15), { t: at(11, 15), c: 108 }); st.cand.set(at(11, 30), { t: at(11, 30), c: 110 });
w.at = at(11, 15); w.close = 106;
ex._internals.measure(at(12, 20));
ok(w.m15 !== null && w.m15 > 0, `move after the trap measured (+15 min ${w.m15}%)`);
const v = ex.view();
ok(v.writerTraps.length === 1 && /no next-day edge/.test(v.writerRule) && /WAIT/.test(v.writerRule), 'view: writer traps + the measured rule text');
console.log(`\n${n} assertions passed`);
