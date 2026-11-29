'use strict';
// S3-E29 trade builder (frozen in reports/s3/E29-PREREG.md). Pure functions, no I/O, 0 Dhan.
// Entry = next 1-min bar OPEN after the pattern bar closes; stop 0.5 x ATR14 (E14 simTrade, same costs);
// exits 15 / 30 / 60 min or 15:15 whichever first; GATED exit = 30 min (15/60 descriptive only);
// HIT = +0.5 ATR14 in direction before the stop, within 15 min (descriptive).
// Context (variant B): RVOL >= 2 AND VWAP side; RVOL is supplied by the caller (definition = E12b, next step).
const E = require('./e14-run');

const MIN = 60000;
const EXITS = Object.freeze([15, 30, 60]);
const GATED_EXIT = 30;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

// Session VWAP up to and including the bar that starts at t (typical price x volume). null if no volume.
function vwapAt(bars1m, tInclusive) {
  let pv = 0, vv = 0;
  for (const b of bars1m) {
    if (b.t > tInclusive) break;
    const v = b.v || 0; if (!(v > 0)) continue;
    pv += ((b.h + b.l + b.c) / 3) * v; vv += v;
  }
  return vv > 0 ? pv / vv : null;
}

// HIT: +0.5 ATR in direction reached before the stop, within 15 min from entry. Same bar touching both = not a hit
// (stop assumed first, conservative).
function hit15(bars1m, side, entryT, atr) {
  const i0 = bars1m.findIndex((b) => b.t === entryT);
  if (i0 < 0 || !isNum(atr) || !(atr > 0)) return null;
  const entry = bars1m[i0].o, d = E.FROZEN.stopAtr * atr, up = side === 'UP';
  const tgt = up ? entry + 0.5 * atr : entry - 0.5 * atr, stop = up ? entry - d : entry + d;
  for (let j = i0; j < bars1m.length && bars1m[j].t < entryT + 15 * MIN; j++) {
    const b = bars1m[j];
    if (up ? b.l <= stop : b.h >= stop) return false;
    if (up ? b.h >= tgt : b.l <= tgt) return true;
  }
  return false;
}

// One event -> trade record with all three exits. closeAt = pattern bar close (epoch ms); day15 = 15:15 IST epoch ms.
function buildTrade(bars1m, ev, atr, day15) {
  const entryT = ev.closeAt;
  if (!bars1m.some((b) => b.t === entryT)) return null; // next 1-min bar must exist (no guess)
  const exits = {};
  for (const m of EXITS) {
    const tr = E.simTrade(bars1m, ev.dir, entryT, atr, Math.min(entryT + m * MIN, day15));
    exits[m] = tr ? { net: tr.net, gross: tr.gross, how: tr.how } : null;
  }
  if (!exits[GATED_EXIT]) return null;
  return { pattern: ev.pattern, dir: ev.dir, entryT, net: exits[GATED_EXIT].net, exits, hit: hit15(bars1m, ev.dir, entryT, atr) };
}

// Variant B context check. rvol must be a finite number from the caller; missing -> false (never guessed).
function contextOk(bars1m, ev, rvol) {
  if (!isNum(rvol) || rvol < 2) return false;
  const vw = vwapAt(bars1m, ev.closeAt - MIN);
  if (vw === null) return false;
  return ev.dir === 'UP' ? ev.close > vw : ev.close < vw;
}

module.exports = { EXITS, GATED_EXIT, vwapAt, hit15, buildTrade, contextOk };
