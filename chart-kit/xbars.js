'use strict';
/**
 * chart-kit/xbars — bars that are NOT clock minutes (Pro Chart phase 5, docs/CHART-KIT-PLAN-2026-11-29.md):
 *   sec   N-second bars           (from the tick archive)
 *   tick  N-tick bars             (from the tick archive)
 *   range range bars, size = % of price (ticks; 1-minute closes when the day is not in the archive)
 *   renko renko bricks, size = %  (ticks or 1-minute closes)
 *   lb    N-line break            (closes)
 *   kagi  kagi turning points, reversal = %
 *   pnf   point & figure columns, box = %, reversal = boxes (drawn as candles: X up, O down)
 *
 * TICK ARCHIVE: data/ticks/<day>/<SEG>-<HH>.jsonl.gz, one line per Dhan packet {t, r, id, ltp, ltq, vol, bid?, ask?}.
 * One instrument's ticks are cut out of a day once (a fast string test on `"id":N,` before JSON.parse) and cached in
 * data/chart-kit/ticks/<day>/<SEG>_<ID>.json.gz. Days kept: whatever the archive holds (owner: ~30 days).
 * Price-based bars get times that only RISE: several bricks inside one second are spread by 1 s (labelled `timeIsOrder`).
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const readline = require('readline');
const { writeFileAtomicSync } = require('../safe-write');

const ROOT = path.join(__dirname, '..');
const TICKS = path.join(ROOT, 'data', 'ticks');
const CACHE = path.join(ROOT, 'data', 'chart-kit', 'ticks');
/* named catches (perf-budget: no silent catch): counted, never thrown — the cut-out cache is only an optimisation */
const quiet = { n: 0, last: null };
const note = (why) => { quiet.n++; quiet.last = why; };

function tickDays() { try { return fs.readdirSync(TICKS).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort(); } catch (_) { return []; } }

/** every tick of one instrument on one day → [[tMs, ltp, ltq|null, cumVol|null, bid|null, ask|null]] (cached) */
async function ticksFor(seg, id, day) {
  const cf = path.join(CACHE, day, `${seg}_${id}.v2.json.gz`);   // v2 rows: [t, ltp, ltq, cumVol, bid, ask]
  const d0 = Date.parse(day + 'T00:00:00+05:30'), d1 = d0 + 86400e3;
  const inDay = (a) => a[0] >= d0 && a[0] < d1;              // a packet with a broken / zero exchange time is left out
  try {
    const text = zlib.gunzipSync(fs.readFileSync(cf)).toString('utf8');
    const rows = JSON.parse(text); /* validated on the next line: an array of [t, p, …] */
    if (Array.isArray(rows) && rows.every((a) => Array.isArray(a) && Number.isFinite(a[0]) && a[1] > 0)) return rows.filter(inDay);
  } catch (_) { note('no cut-out cache yet'); }
  const dir = path.join(TICKS, day);
  let files = []; try { files = fs.readdirSync(dir).filter((f) => f.startsWith(seg + '-') && f.endsWith('.jsonl.gz')).sort(); } catch (_) { return null; }
  if (!files.length) return null;
  const needle = `"id":${Number(id)},`, out = [];
  for (const f of files) {
    const rl = readline.createInterface({ input: fs.createReadStream(path.join(dir, f)).pipe(zlib.createGunzip()), crlfDelay: Infinity });
    try {
      for await (const line of rl) {
        if (line.indexOf(needle) < 0) continue;
        let j; try { j = JSON.parse(line); } catch (_) { continue; }    // a truncated last line of a stream is skipped
        if (j.id !== Number(id) || !(j.ltp > 0)) continue;
        const row = [j.t, j.ltp, j.ltq ?? null, j.vol ?? null, j.bid ?? null, j.ask ?? null];
        if (inDay(row)) out.push(row);
      }
    } catch (_) { /* a truncated gzip stream: keep what was read (counted below) */ out.truncated = true; }
  }
  out.sort((a, b) => a[0] - b[0]);
  const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  if (day < today && out.length) {        // a finished day is cut out once
    try { fs.mkdirSync(path.dirname(cf), { recursive: true }); writeFileAtomicSync(cf, zlib.gzipSync(JSON.stringify(out))); } catch (e) { note('cache write ' + e.message); }
  }
  return out;
}

/* trade volume between two packets = cumulative volume difference (a reset or a gap gives null, never a negative) */
function volDiff(prev, cur) { return prev != null && cur != null && cur >= prev ? cur - prev : null; }

function timeBars(ticks, sec) {
  const out = []; let cur = null, pv = null;
  for (const [t, p, , cv] of ticks) {
    const b = Math.floor(t / 1000 / sec) * sec, v = volDiff(pv, cv); pv = cv ?? pv;
    if (!cur || cur.t !== b) { if (cur) out.push(cur); cur = { t: b, o: p, h: p, l: p, c: p, v: v || 0 }; }
    else { if (p > cur.h) cur.h = p; if (p < cur.l) cur.l = p; cur.c = p; cur.v += v || 0; }
  }
  if (cur) out.push(cur);
  return out;
}
function rising(t, last) { return last != null && t <= last ? last + 1 : t; }
function tickBars(ticks, n) {
  const out = []; let cur = null, k = 0, pv = null, last = null;
  for (const [t, p, , cv] of ticks) {
    const v = volDiff(pv, cv); pv = cv ?? pv;
    if (!cur || k >= n) { if (cur) out.push(cur); last = rising(Math.floor(t / 1000), last); cur = { t: last, o: p, h: p, l: p, c: p, v: v || 0 }; k = 0; }
    else { if (p > cur.h) cur.h = p; if (p < cur.l) cur.l = p; cur.c = p; cur.v += v || 0; }
    k++;
  }
  if (cur) out.push(cur);
  return out;
}
/** prices: [[tSec, price]] (ticks or 1-minute closes) */
function rangeBars(prices, pct) {
  const out = []; let cur = null, last = null;
  const size = prices.length ? prices[0][1] * pct / 100 : 0;      // one fixed range, from the first price
  for (const [t, p] of prices) {
    if (!cur) { last = rising(t, last); cur = { t: last, o: p, h: p, l: p, c: p, v: null }; continue; }
    if (Math.max(cur.h, p) - Math.min(cur.l, p) > size) { out.push(cur); last = rising(t, last); cur = { t: last, o: p, h: p, l: p, c: p, v: null }; }
    else { if (p > cur.h) cur.h = p; if (p < cur.l) cur.l = p; cur.c = p; }
  }
  if (cur) out.push(cur);
  return out;
}
function renko(prices, pct) {
  const out = []; if (!prices.length) return out;
  let base = prices[0][1], dir = 0, last = null;
  const box = base * pct / 100; if (!(box > 0)) return out;      // one fixed box size, from the first price
  for (const [t, p] of prices) {
    while (true) {
      if (dir >= 0 && p >= base + box) { last = rising(t, last); out.push({ t: last, o: base, h: base + box, l: base, c: base + box, v: null }); base += box; dir = 1; }
      else if (dir <= 0 && p <= base - box) { last = rising(t, last); out.push({ t: last, o: base, h: base, l: base - box, c: base - box, v: null }); base -= box; dir = -1; }
      else if (dir === 1 && p <= base - 2 * box) { last = rising(t, last); out.push({ t: last, o: base - box, h: base - box, l: base - 2 * box, c: base - 2 * box, v: null }); base -= 2 * box; dir = -1; }
      else if (dir === -1 && p >= base + 2 * box) { last = rising(t, last); out.push({ t: last, o: base + box, h: base + 2 * box, l: base + box, c: base + 2 * box, v: null }); base += 2 * box; dir = 1; }
      else break;
    }
  }
  return out;
}
function lineBreak(prices, n) {
  const out = []; let last = null;
  for (const [t, p] of prices) {
    if (!out.length) { out.push({ t: (last = t), o: p, h: p, l: p, c: p, v: null }); continue; }
    const recent = out.slice(-n), hi = Math.max(...recent.map((b) => Math.max(b.o, b.c))), lo = Math.min(...recent.map((b) => Math.min(b.o, b.c)));
    const prevC = out[out.length - 1].c;
    if (p > hi || p < lo) { const o = prevC; last = rising(t, last); out.push({ t: last, o, h: Math.max(o, p), l: Math.min(o, p), c: p, v: null }); }
  }
  return out.slice(1);
}
function kagi(prices, pct) {
  const out = []; if (!prices.length) return out;
  let dir = 0, ext = prices[0][1], extT = prices[0][0], last = null;
  out.push({ t: (last = extT), value: ext });
  for (const [t, p] of prices) {
    const rev = ext * pct / 100;
    if (dir >= 0 && p > ext) { ext = p; extT = t; if (dir === 0) dir = 1; }
    else if (dir <= 0 && p < ext) { ext = p; extT = t; if (dir === 0) dir = -1; }
    else if ((dir === 1 && p <= ext - rev) || (dir === -1 && p >= ext + rev)) { last = rising(extT, last); out.push({ t: last, value: ext }); dir = -dir; ext = p; extT = t; }
  }
  out.push({ t: rising(extT, last), value: ext });
  return out;
}
function pnf(prices, pct, revBoxes) {
  const out = []; if (!prices.length) return { box: null, bars: out };
  const box = prices[0][1] * pct / 100; if (!(box > 0)) return { box: null, bars: out };
  let col = null, last = null;
  for (const [t, p] of prices) {
    if (!col) { const b = Math.floor(p / box) * box; col = { dir: 0, top: b + box, bot: b, t }; continue; }
    if (col.dir >= 0 && p >= col.top + box) { while (p >= col.top + box) col.top += box; col.dir = col.dir || 1; }
    else if (col.dir <= 0 && p <= col.bot - box) { while (p <= col.bot - box) col.bot -= box; col.dir = col.dir || -1; }
    else if (col.dir === 1 && p <= col.top - (revBoxes + 1) * box) { last = rising(col.t, last); out.push({ t: last, o: col.bot, h: col.top, l: col.bot, c: col.top, v: null, x: 'X' }); const top = col.top - box; let bot = top; while (p <= bot - box) bot -= box; col = { dir: -1, top, bot, t }; }
    else if (col.dir === -1 && p >= col.bot + (revBoxes + 1) * box) { last = rising(col.t, last); out.push({ t: last, o: col.top, h: col.top, l: col.bot, c: col.bot, v: null, x: 'O' }); const bot = col.bot + box; let top = bot; while (p >= top + box) top += box; col = { dir: 1, top, bot, t }; }
  }
  if (col && col.dir) { last = rising(col.t, last); out.push(col.dir === 1 ? { t: last, o: col.bot, h: col.top, l: col.bot, c: col.top, v: null, x: 'X' } : { t: last, o: col.top, h: col.top, l: col.bot, c: col.bot, v: null, x: 'O' }); }
  return { box, bars: out };
}

/**
 * tf text → spec. 1S 5S 10S 15S 30S · T100 (ticks) · R0.2 (range %) · RENKO0.5 · LB3 · KAGI1 · PNF0.5 / PNF0.5X3
 * → { kind, n, needTicks, label } | null
 */
const SECS = [1, 5, 10, 15, 30];
function parseSpec(tfRaw) {
  const s = String(tfRaw || '').trim().toUpperCase();
  let m;
  const pct = (x) => { const v = Number(x); return v >= 0.01 && v <= 20 ? v : null; };
  if ((m = /^(\d+)S$/.exec(s)) && SECS.includes(Number(m[1]))) return { kind: 'sec', n: Number(m[1]), needTicks: true, label: m[1] + ' સેકન્ડ' };
  if ((m = /^T(\d+)$/.exec(s)) && Number(m[1]) >= 5 && Number(m[1]) <= 5000) return { kind: 'tick', n: Number(m[1]), needTicks: true, label: m[1] + ' ticks' };
  if ((m = /^R([\d.]+)$/.exec(s)) && pct(m[1])) return { kind: 'range', n: pct(m[1]), needTicks: false, label: 'Range ' + m[1] + '%' };
  if ((m = /^RENKO([\d.]+)$/.exec(s)) && pct(m[1])) return { kind: 'renko', n: pct(m[1]), needTicks: false, label: 'Renko ' + m[1] + '%' };
  if ((m = /^LB(\d)$/.exec(s)) && Number(m[1]) >= 2 && Number(m[1]) <= 5) return { kind: 'lb', n: Number(m[1]), needTicks: false, closes: true, label: m[1] + '-line break (1-minute closes)' };
  if ((m = /^KAGI([\d.]+)$/.exec(s)) && pct(m[1])) return { kind: 'kagi', n: pct(m[1]), needTicks: false, label: 'Kagi ' + m[1] + '%' };
  if ((m = /^PNF([\d.]+)(?:X(\d))?$/.exec(s)) && pct(m[1])) return { kind: 'pnf', n: pct(m[1]), rev: m[2] ? Math.max(1, Math.min(5, Number(m[2]))) : 3, needTicks: false, label: 'P&F ' + m[1] + '% × ' + (m[2] || 3) };
  return null;
}
/** ticks [[tMs,p,q,cv]] or 1-minute rows → bars for a spec. prices for price-based kinds: [[tSec, p]] */
function build(spec, ticks, prices) {
  switch (spec.kind) {
    case 'sec': return { bars: timeBars(ticks, spec.n) };
    case 'tick': return { bars: tickBars(ticks, spec.n) };
    case 'range': return { bars: rangeBars(prices, spec.n) };
    case 'renko': return { bars: renko(prices, spec.n) };
    case 'lb': return { bars: lineBreak(prices, spec.n) };
    case 'kagi': return { bars: kagi(prices, spec.n).map((k) => ({ t: k.t, o: k.value, h: k.value, l: k.value, c: k.value, v: null })), line: true };
    case 'pnf': { const r = pnf(prices, spec.n, spec.rev); return { bars: r.bars || [], box: r.box ?? null }; }
    default: return { bars: [] };
  }
}

module.exports = { quiet, tickDays, ticksFor, timeBars, tickBars, rangeBars, renko, lineBreak, kagi, pnf, volDiff, parseSpec, build, SECS };
