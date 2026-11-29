'use strict';
// S3-E29 candle patterns (frozen in reports/s3/E29-PREREG.md). Pure functions, no I/O, 0 Dhan.
// Bars: { t, o, h, l, c, v } ; t = epoch ms of the bar START (IST wall-clock agnostic).

const IST_OFFSET_MS = 5.5 * 3600 * 1000;

function istMinuteOfDay(t) {
  const d = new Date(t + IST_OFFSET_MS);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

// 1-min -> 3-min buckets aligned to 09:15 IST. Only complete buckets (3 one-minute bars) are kept
// (finalized bar only; a partial bucket is dropped, never guessed).
function to3m(bars1m) {
  const out = [];
  let cur = null;
  for (const b of bars1m) {
    const m = istMinuteOfDay(b.t);
    if (m < 555) continue; // before 09:15
    const key = b.t - ((m - 555) % 3) * 60000;
    if (!cur || cur.t !== key) {
      if (cur && cur.n === 3) out.push(cur);
      cur = { t: key, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v || 0, n: 1 };
    } else {
      cur.h = Math.max(cur.h, b.h); cur.l = Math.min(cur.l, b.l); cur.c = b.c; cur.v += b.v || 0; cur.n += 1;
    }
  }
  if (cur && cur.n === 3) out.push(cur);
  return out.map(({ n, ...r }) => r);
}

const body = (b) => Math.abs(b.c - b.o);
const range = (b) => b.h - b.l;
const green = (b) => b.c > b.o;
const red = (b) => b.c < b.o;
const upperWick = (b) => b.h - Math.max(b.o, b.c);
const lowerWick = (b) => Math.min(b.o, b.c) - b.l;

// Each detector: (bars, i, atr14) -> boolean, evaluated on the finalized bar i.
const PATTERNS = {
  BULL_ENGULF: { dir: 'UP', fn: (B, i) => {
    if (i < 1) return false; const p = B[i - 1], b = B[i];
    return range(b) > 0 && red(p) && green(b) && b.o <= p.c && b.c >= p.o && body(b) > body(p); } },
  BEAR_ENGULF: { dir: 'DOWN', fn: (B, i) => {
    if (i < 1) return false; const p = B[i - 1], b = B[i];
    return range(b) > 0 && green(p) && red(b) && b.o >= p.c && b.c <= p.o && body(b) > body(p); } },
  HAMMER: { dir: 'UP', fn: (B, i) => {
    if (i < 3) return false; const b = B[i], r = range(b), bd = body(b);
    return r > 0 && bd >= 0.1 * r && lowerWick(b) >= 2 * bd && upperWick(b) <= 0.5 * bd
      && b.c >= b.l + (2 / 3) * r && B[i - 1].c < B[i - 3].o; } },
  SHOOTING_STAR: { dir: 'DOWN', fn: (B, i) => {
    if (i < 3) return false; const b = B[i], r = range(b), bd = body(b);
    return r > 0 && bd >= 0.1 * r && upperWick(b) >= 2 * bd && lowerWick(b) <= 0.5 * bd
      && b.c <= b.l + (1 / 3) * r && B[i - 1].c > B[i - 3].o; } },
  MORNING_STAR: { dir: 'UP', fn: (B, i) => {
    if (i < 2) return false; const b1 = B[i - 2], b2 = B[i - 1], b3 = B[i];
    return range(b1) > 0 && range(b3) > 0 && red(b1) && body(b1) >= 0.6 * range(b1)
      && body(b2) <= 0.3 * body(b1) && green(b3) && b3.c > (b1.o + b1.c) / 2; } },
  EVENING_STAR: { dir: 'DOWN', fn: (B, i) => {
    if (i < 2) return false; const b1 = B[i - 2], b2 = B[i - 1], b3 = B[i];
    return range(b1) > 0 && range(b3) > 0 && green(b1) && body(b1) >= 0.6 * range(b1)
      && body(b2) <= 0.3 * body(b1) && red(b3) && b3.c < (b1.o + b1.c) / 2; } },
  THREE_WHITE: { dir: 'UP', fn: (B, i) => {
    if (i < 3) return false;
    for (let k = i - 2; k <= i; k++) {
      const b = B[k], p = B[k - 1];
      if (!(range(b) > 0 && green(b) && body(b) >= 0.5 * range(b))) return false;
      if (k > i - 2 && !(b.c > p.c && b.o >= Math.min(p.o, p.c) && b.o <= Math.max(p.o, p.c))) return false;
    }
    return true; } },
  THREE_BLACK: { dir: 'DOWN', fn: (B, i) => {
    if (i < 3) return false;
    for (let k = i - 2; k <= i; k++) {
      const b = B[k], p = B[k - 1];
      if (!(range(b) > 0 && red(b) && body(b) >= 0.5 * range(b))) return false;
      if (k > i - 2 && !(b.c < p.c && b.o >= Math.min(p.o, p.c) && b.o <= Math.max(p.o, p.c))) return false;
    }
    return true; } },
  BULL_MARUBOZU: { dir: 'UP', fn: (B, i, atr) => {
    const b = B[i], r = range(b);
    return r > 0 && Number.isFinite(atr) && atr > 0 && green(b) && body(b) >= 0.9 * r && r >= 0.05 * atr; } },
  BEAR_MARUBOZU: { dir: 'DOWN', fn: (B, i, atr) => {
    const b = B[i], r = range(b);
    return r > 0 && Number.isFinite(atr) && atr > 0 && red(b) && body(b) >= 0.9 * r && r >= 0.05 * atr; } },
};

// Pattern bar must CLOSE 09:30..14:15 IST (bar start 09:27..14:12 for 3-min bars).
function inWindow(bar3) {
  const closeMin = istMinuteOfDay(bar3.t) + 3;
  return closeMin >= 570 && closeMin <= 855;
}

// First event per pattern per (stock, day) on one session's 3-min bars.
function detectSession(bars3, atr14) {
  const seen = new Set();
  const events = [];
  for (let i = 0; i < bars3.length; i++) {
    if (!inWindow(bars3[i])) continue;
    for (const [name, p] of Object.entries(PATTERNS)) {
      if (seen.has(name)) continue;
      if (p.fn(bars3, i, atr14)) {
        seen.add(name);
        events.push({ pattern: name, dir: p.dir, i, barStart: bars3[i].t, closeAt: bars3[i].t + 180000, close: bars3[i].c });
      }
    }
  }
  return events;
}

module.exports = { PATTERNS, to3m, detectSession, inWindow, istMinuteOfDay };
