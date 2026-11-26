'use strict';
/**
 * oneside/opt1m — option 1-min bars for the One-Side store, built AFTER THE CLOSE from the bot's own tick archive
 * (data/ticks/<day>/NSE_FNO-*.jsonl.gz, every streamed contract). Kit format (tools/daily/README.md):
 *   <store>/opt1m/<YYYY-MM-DD>/<FinInstrmNm>.json   [{t (bar START), o,h,l,c,v,oi}]
 *
 * Contract name = the NSE F&O bhavcopy FinInstrmNm of the same day, joined on FinInstrmId == Dhan security id
 * (both are the exchange token; measured 2026-11-24: id 47839 = NIFTY26D0125800CE in both). Only contracts present
 * in that day's bhavcopy as STO/IDO are written. Bars use the exchange trade time (tick `t`); v = increase of the
 * cumulative day volume inside the minute (the first bar's v is the volume up to then, flagged by `firstFromCum`);
 * oi = last OI seen in the minute. No-trade minutes between the first and last bar = v:0 flat bars (kit rule).
 * A tick stream that started late gives a SHORTER day — never invented bars. Read-only on ticks and bhavcopy.
 */
const fs = require('fs');
const path = require('path');
const MIN = 60e3;
const IST = 330 * MIN;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** FinInstrmId → { name, tp, sym } from the day's F&O bhavcopy (zip or csv) in <store>/bhav */
function bhavNames(storeRoot, day) {
  const C = require('../vendor/oneside-kit/tools/daily/core');
  const P = require('../vendor/oneside-kit').instruments.parseCsvLine;
  const dir = path.join(storeRoot, 'bhav'), key = day.replace(/-/g, '');
  if (!fs.existsSync(dir)) return null;
  const f = fs.readdirSync(dir).find((n) => n.includes(key));
  if (!f) return null;
  const buf = fs.readFileSync(path.join(dir, f));
  const lines = (f.endsWith('.zip') ? C.unzipFirst(buf) : buf).toString('utf8').split(/\r?\n/).filter(Boolean);
  const h = P(lines[0]), ix = Object.fromEntries(h.map((x, i) => [x, i]));
  const out = new Map();
  for (let i = 1; i < lines.length; i++) {
    const r = P(lines[i]); const tp = r[ix.FinInstrmTp];
    if (tp === 'STO' || tp === 'IDO') out.set(Number(r[ix.FinInstrmId]), { name: r[ix.FinInstrmNm], tp, sym: r[ix.TckrSymb] });
  }
  return out;
}

/** pure: ticks [{t,r,ltp,vol,oi}] of ONE contract (any order) → minute bars, gaps inside filled with v:0.
 *  A trade time before the bot was LISTENING (first receipt r − 1 min) is dropped: the minutes between that old trade
 *  and the stream start are unknown, not "no trade" (measured 23-11: first receipt 11:16 carried a 09:16 trade time). */
function barsFromTicks(ticks, day) {
  const rs = ticks.map((x) => x && x.r).filter(isNum);
  const listenFrom = rs.length ? Math.min(...rs) - MIN : -Infinity;
  const xs = ticks.filter((x) => x && isNum(x.t) && isNum(x.ltp) && x.ltp > 0 && x.t >= listenFrom && new Date(x.t + IST).toISOString().slice(0, 10) === day).sort((a, b) => a.t - b.t);
  const bars = [];
  let cur = null, lastVol = null, first = true;
  for (const x of xs) {
    const m = Math.floor(((x.t + IST) % 86400e3) / MIN);
    if (m < 9 * 60 + 15 || m >= 15 * 60 + 30) continue;
    const bt = x.t - (x.t % MIN);
    if (!cur || cur.t !== bt) {
      if (cur) bars.push(cur);
      cur = { t: bt, o: x.ltp, h: x.ltp, l: x.ltp, c: x.ltp, v: 0, oi: null, _v0: lastVol };
    }
    cur.h = Math.max(cur.h, x.ltp); cur.l = Math.min(cur.l, x.ltp); cur.c = x.ltp;
    if (isNum(x.oi)) cur.oi = x.oi;
    if (isNum(x.vol)) { cur._vEnd = x.vol; lastVol = x.vol; }
  }
  if (cur) bars.push(cur);
  const out = [];
  for (const b of bars) {
    const v = isNum(b._vEnd) ? (isNum(b._v0) ? Math.max(0, b._vEnd - b._v0) : b._vEnd) : 0;
    const bar = { t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v, oi: b.oi };
    if (first) { if (!isNum(b._v0)) bar.firstFromCum = true; first = false; }
    const prev = out[out.length - 1];
    if (prev) for (let t = prev.t + MIN; t < bar.t; t += MIN) out.push({ t, o: prev.c, h: prev.c, l: prev.c, c: prev.c, v: 0, oi: prev.oi });
    out.push(bar);
  }
  return out;
}

/** STREAMING twin of barsFromTicks (same output, byte for byte): two passes over the day's ticks instead of holding
 *  every tick in memory. Measured 26-11-2026: the old build kept all 25.1 M NSE_FNO ticks as objects → 3.1 GB peak heap
 *  inside the bot → with the bot's ~1.3 GB baseline it crossed the ~4 GB V8 limit (OOM crash 19:45 IST, pid 22068).
 *  Pass 1 = first receipt per contract (listenFrom); pass 2 = per-minute state {first/last by trade time, h, l,
 *  last numeric oi / vol}. Ties resolve exactly as the stable sort did: first-read wins for the open, last-read wins
 *  for close / oi / vol. Memory ≈ one small object per contract-minute (~1.2 M on 26-11). */
async function streamBars(day, names, TA, tickDir, stats) {
  const dayStart = Date.parse(`${day}T00:00:00+05:30`), dayEnd = dayStart + 86400e3;
  const minR = new Map(); let ticks = 0;
  for await (const x of TA.readTicks(day, { seg: 'NSE_FNO', by: 't' }, { dir: tickDir, stats })) {
    ticks++;
    const id = Number(x.id);
    if (!names.has(id)) continue;
    const m = minR.get(id);
    if (isNum(x.r)) { if (m === undefined || m === null || x.r < m) minR.set(id, x.r); }
    else if (m === undefined) minR.set(id, null);
  }
  const st = new Map();
  for await (const x of TA.readTicks(day, { seg: 'NSE_FNO', by: 't' }, { dir: tickDir, stats: {} })) {
    const id = Number(x.id);
    if (!minR.has(id)) continue;
    if (!(isNum(x.t) && isNum(x.ltp) && x.ltp > 0)) continue;
    const r0 = minR.get(id);
    if (r0 !== null && x.t < r0 - MIN) continue;
    if (x.t < dayStart || x.t >= dayEnd) continue;
    const mm = Math.floor(((x.t + IST) % 86400e3) / MIN);
    if (mm < 9 * 60 + 15 || mm >= 15 * 60 + 30) continue;
    const bt = x.t - (x.t % MIN);
    let c = st.get(id); if (!c) { c = new Map(); st.set(id, c); }
    let s = c.get(bt);
    if (!s) { s = { fT: x.t, o: x.ltp, lT: x.t, c: x.ltp, h: x.ltp, l: x.ltp, oiT: -Infinity, oi: null, vT: -Infinity, vol: null }; c.set(bt, s); }
    else {
      if (x.t < s.fT) { s.fT = x.t; s.o = x.ltp; }
      if (x.t >= s.lT) { s.lT = x.t; s.c = x.ltp; }
      if (x.ltp > s.h) s.h = x.ltp;
      if (x.ltp < s.l) s.l = x.ltp;
    }
    if (isNum(x.oi) && x.t >= s.oiT) { s.oiT = x.t; s.oi = x.oi; }
    if (isNum(x.vol) && x.t >= s.vT) { s.vT = x.t; s.vol = x.vol; }
  }
  /* minute states → the same bar list barsFromTicks returns; a contract's states are released once read */
  function barsOf(id) {
    const c = st.get(id); if (!c) return [];
    const mins = [...c.keys()].sort((a, b) => a - b);
    const out = []; let lastVol = null, first = true;
    for (const t of mins) {
      const s = c.get(t);
      const v0 = lastVol;
      if (isNum(s.vol)) lastVol = s.vol;
      const v = isNum(s.vol) ? (isNum(v0) ? Math.max(0, s.vol - v0) : s.vol) : 0;
      const bar = { t, o: s.o, h: s.h, l: s.l, c: s.c, v, oi: s.oi };
      if (first) { if (!isNum(v0)) bar.firstFromCum = true; first = false; }
      const prev = out[out.length - 1];
      if (prev) for (let g = prev.t + MIN; g < bar.t; g += MIN) out.push({ t: g, o: prev.c, h: prev.c, l: prev.c, c: prev.c, v: 0, oi: prev.oi });
      out.push(bar);
    }
    st.delete(id);
    return out;
  }
  return { ticks, ids: [...minR.keys()], barsOf };
}

/** build every contract of `day` that is both streamed and in the bhavcopy → <store>/opt1m/<day>/<name>.json */
async function build(day, { storeRoot, tickDir }) {
  const names = bhavNames(storeRoot, day);
  if (!names) return { ok: false, day, reason: 'no F&O bhavcopy for the day in the store (run kit fetch-bhav.js first)' };
  const TA = require('../tick-archive');
  const stats = {};
  const S = await streamBars(day, names, TA, tickDir, stats);
  const ticks = S.ticks;
  const by = new Map(S.ids.map((id) => [id, null]));
  const outDir = path.join(storeRoot, 'opt1m', day);
  fs.mkdirSync(outDir, { recursive: true });
  let files = 0, bars = 0, firstFromCum = 0, minT = null, maxT = null;
  for (const id of by.keys()) {
    const b = S.barsOf(id);
    if (!b.length) continue;
    if (b[0].firstFromCum) firstFromCum++;
    minT = minT === null ? b[0].t : Math.min(minT, b[0].t); maxT = maxT === null ? b[b.length - 1].t : Math.max(maxT, b[b.length - 1].t);
    require('../safe-write').writeFileAtomicSync(path.join(outDir, `${names.get(Number(id)).name}.json`), JSON.stringify(b));
    files++; bars += b.length;
  }
  const hhmm = (t) => (t === null ? null : new Date(t + IST).toISOString().slice(11, 16));
  return { ok: true, day, ticksRead: ticks, contractsInBhav: names.size, contractsStreamed: by.size, files, bars, firstFromCum, firstBar: hhmm(minT), lastBar: hhmm(maxT), badLines: stats.badLines || 0 };
}

module.exports = { build, barsFromTicks, bhavNames, streamBars };
