'use strict';
/* E23 pure rule functions (PRE-REG reports/s3/E23-PREREG.md). Offline, no I/O, no Dhan.
   Bars: [{t,o,h,l,c}] ascending, 3-min. dir: 'UP' | 'DOWN'. */
const P = Object.freeze({ trapLook: 6, rangeLen: 20, erLen: 20, erMax: 0.18, moveAdrMax: 0.6, camK: 1.1, soupBack: 3 });

// Kaufman efficiency ratio over the last n closes ending at index i (inclusive).
function er(bars, i, n = P.erLen) {
  if (i < n) return null;
  let path = 0;
  for (let k = i - n + 1; k <= i; k++) path += Math.abs(bars[k].c - bars[k - 1].c);
  return path === 0 ? 0 : Math.abs(bars[i].c - bars[i - n].c) / path;
}
// R1 TRAP: within trapLook bars before the signal bar (index s), a bar swept the prior 20-bar extreme and every later close
// (up to and including s) is back inside the range. UP => sweep of prior high, closes <= that high.
function isTrap(bars, s, dir) {
  const from = Math.max(P.rangeLen, s - P.trapLook);
  for (let j = from; j <= s; j++) {
    const win = bars.slice(j - P.rangeLen, j);
    if (win.length < P.rangeLen) continue;
    if (dir === 'UP') {
      const hi = Math.max(...win.map((b) => b.h));
      if (bars[j].h > hi) { let back = true; for (let k = j; k <= s; k++) if (bars[k].c > hi) back = false; if (back) return true; }
    } else {
      const lo = Math.min(...win.map((b) => b.l));
      if (bars[j].l < lo) { let back = true; for (let k = j; k <= s; k++) if (bars[k].c < lo) back = false; if (back) return true; }
    }
  }
  return false;
}
// R1 CHOPPY: ER(20) < 0.18 AND |close - dayOpen| / adr14 < 0.6.
function isChoppy(bars, s, dayOpen, adr14) {
  const e = er(bars, s); if (e === null || !(adr14 > 0)) return false;
  return e < P.erMax && Math.abs(bars[s].c - dayOpen) / adr14 < P.moveAdrMax;
}
function r1Veto(bars, s, dir, dayOpen, adr14) { return isTrap(bars, s, dir) ? 'TRAP' : isChoppy(bars, s, dayOpen, adr14) ? 'CHOPPY' : null; }

// R2 Camarilla levels from prior-day H,L,C.
function camarilla(h, l, c) {
  const r = h - l, k = P.camK;
  return { H3: c + r * k / 4, H4: c + r * k / 2, L3: c - r * k / 4, L4: c - r * k / 2 };
}
// R2 first event per type for one day. Returns [{type,dir,i}] type BREAK_UP/BREAK_DOWN/REJECT_H3/REJECT_L3; fade dir is opposite.
function camEvents(bars, lv) {
  const out = [], seen = {};
  const add = (type, dir, i) => { if (!seen[type]) { seen[type] = 1; out.push({ type, dir, i }); } };
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    if (b.c > lv.H4) add('BREAK_UP', 'UP', i);
    if (b.c < lv.L4) add('BREAK_DOWN', 'DOWN', i);
    if (b.h >= lv.H3 && b.c < lv.H3 && b.h <= lv.H4) add('REJECT_H3', 'DOWN', i);
    if (b.l <= lv.L3 && b.c > lv.L3 && b.l >= lv.L4) add('REJECT_L3', 'UP', i);
  }
  return out;
}
// R4 Turtle Soup: new 20-bar extreme at j, then within soupBack bars a close back inside => enter opposite at that bar.
function soup(bars) {
  for (let j = P.rangeLen; j < bars.length; j++) {
    const win = bars.slice(j - P.rangeLen, j), hi = Math.max(...win.map((b) => b.h)), lo = Math.min(...win.map((b) => b.l));
    for (const [dir, hit, inside] of [['UP', bars[j].h > hi, (c) => c <= hi], ['DOWN', bars[j].l < lo, (c) => c >= lo]]) {
      if (!hit) continue;
      for (let k = j; k <= Math.min(bars.length - 1, j + P.soupBack); k++) if (inside(bars[k].c)) return { sweep: dir, entryDir: dir === 'UP' ? 'DOWN' : 'UP', sweepI: j, i: k };
    }
  }
  return null;
}
module.exports = { P, er, isTrap, isChoppy, r1Veto, camarilla, camEvents, soup };
