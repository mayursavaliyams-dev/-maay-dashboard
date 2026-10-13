#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/e2-expiry.js — STRATEGY-S3-E v1 §E2: expiry-day 5X events on index options (NIFTY, BANKNIFTY, FINNIFTY,
 * MIDCPNIFTY; Dhan rollingoption 1-min, ATM−3 … ATM+3, 2020+) + three pre-move signals at the LIVE thresholds
 * (config/alerts.json: ivSpike, volBurst, oiWallSqueeze.unwindPct) scored on precision vs random and (S2, S3) on PF.
 * 0 Dhan calls.
 *
 * Implementation notes (readings of §E2, fixed before the run):
 *   - rollingoption volume is in UNITS (measured: NIFTY ATM CE 2024-03-01 1-min v 1,115,650; bhav contracts × lot agree);
 *     volBurst.minVolumeLots × lot → units with the lot of that day's NSE bhavcopy, or — when the old-format file has no
 *     lot — the LARGEST lot seen for that index in 2020–2026 (stricter, never looser).
 *   - a contract = strike + type; its minute bar comes from whichever ATM-offset series carried that strike that minute.
 *   - the running low L counts only observed minutes; L < ₹1 → the contract can no longer make an event that day.
 *   - one signal per (signal, index, type) per 15 minutes (cool-down = the live lookback).
 *
 *   node --max-old-space-size=8000 backtest-s3/e2-expiry.js [--sims 1000] [--tag e2-<date>]
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const C = require('./core.js');
const D = require('./data.js');
const O = require('./options.js');
const TR = require('./trials.js');
const RG = require('./regimes.js');

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const SIMS = Number(opt('--sims', 1000)), SEED = Number(opt('--seed', 20261013));
const TAG = opt('--tag', `e2-${new Date(Date.now() + 19800e3).toISOString().slice(0, 10)}`);
const OUT = path.join(ROOT, 'data-s3', 'out', TAG);
const SYMS = ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY'];
const CFG = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'alerts.json'), 'utf8')).rules;
const IVP = CFG.ivSpike.points, IVL = CFG.ivSpike.lookbackMin, VBM = CFG.volBurst.mult, VBN = CFG.volBurst.bars, VBL = CFG.volBurst.minVolumeLots;
const UNW = CFG.oiWallSqueeze.unwindPct / 100, UNL = CFG.oiWallSqueeze.lookbackMin, MINLOW = CFG.milestone.minLow;
const IST_S = 19800;
const istMin = (t) => Math.floor(((t + IST_S) % 86400) / 60);
const istDate = (t) => new Date((t + IST_S) * 1000).toISOString().slice(0, 10);
const TRAIN = [2020, 2023];

/* ───────── pure pieces (tested) ───────── */
/** 5X events of one day. bars: Map(key 'CE|K' → [{m, o,h,l,c, off}] time order) → [{key, type, K, lowM, lowOff, low, m}] */
function fiveX(bars) {
  const out = [];
  for (const [key, arr] of bars) {
    let L = Infinity, lowM = null, lowOff = null;
    for (const b of arr) {
      if (b.l < L) { L = b.l; lowM = b.m; lowOff = b.off; }
      if (L < MINLOW) break;
      if (b.h >= 5 * L && b.m > lowM) { const [type, K] = key.split('|'); out.push({ key, type, K: Number(K), lowM, lowOff, low: L, m: b.m }); break; }
    }
  }
  return out;
}
/** live-threshold signals for one day. series: { CE: Map(m → [{off,K,v,oi,iv,...}]), PE: … }, unitsMin = 20 lots in units */
function signals(series, unitsMin) {
  const S = [];
  const last = { S1: -1e9, 'S2|CE': -1e9, 'S2|PE': -1e9, 'S3|CE': -1e9, 'S3|PE': -1e9 };
  const minutes = [...new Set([...series.CE.keys(), ...series.PE.keys()])].sort((a, b) => a - b);
  const atmIv = (m) => { const a = (series.CE.get(m) || []).find((x) => x.off === 0), b = (series.PE.get(m) || []).find((x) => x.off === 0); return a && b && a.iv > 0 && b.iv > 0 ? (a.iv + b.iv) / 2 : null; };
  const volHist = new Map();   // 'type|K' → recent volumes
  for (const m of minutes) {
    /* S1 IV jump (no side) */
    const now = atmIv(m), then = atmIv(m - IVL);
    if (now !== null && then !== null && now - then >= IVP && m - last.S1 >= IVL) { S.push({ sig: 'S1', m }); last.S1 = m; }
    for (const type of ['CE', 'PE']) {
      const rows = series[type].get(m) || [];
      /* S2 volume burst on a contract */
      for (const x of rows) {
        const k = `${type}|${x.K}`; const h = volHist.get(k) || [];
        if (h.length >= VBN) { const mean = h.slice(-VBN).reduce((a, b) => a + b, 0) / VBN; if (mean > 0 && x.v >= VBM * mean && x.v >= unitsMin && m - last[`S2|${type}`] >= IVL) { S.push({ sig: 'S2', m, type, K: x.K }); last[`S2|${type}`] = m; } }
        h.push(x.v); if (h.length > VBN) h.shift(); volHist.set(k, h);
      }
      /* S3 OI unwinding at the wall (max OI strike inside ATM±3) → ATM of that type */
      if (rows.length) {
        const wall = rows.reduce((a, b) => (b.oi > a.oi ? b : a));
        const past = (series[type].get(m - UNL) || []).find((x) => x.K === wall.K);
        const atm = rows.find((x) => x.off === 0);
        if (past && past.oi > 0 && wall.oi <= past.oi * (1 - UNW) && atm && m - last[`S3|${type}`] >= UNL) { S.push({ sig: 'S3', m, type, K: atm.K }); last[`S3|${type}`] = m; }
      }
    }
  }
  return S;
}

/* ───────── data ───────── */
function loadDays(sym, keep) {
  const dir = path.join(ROOT, 'data-s3', 'ro1', sym); const days = new Map();
  if (!fs.existsSync(dir)) return days;
  for (const f of fs.readdirSync(dir)) {
    const m = /^(CE|PE)_(-?\d)_/.exec(f); if (!m) continue;
    const z = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, f)))); if (!z.bars) continue;
    const type = m[1], off = Number(m[2]);
    for (let i = 0; i < z.t.length; i++) {
      const d = istDate(z.t[i]); if (keep && !keep.has(d)) continue; const mm = istMin(z.t[i]);
      let x = days.get(d); if (!x) { x = { CE: new Map(), PE: new Map() }; days.set(d, x); }
      const row = { off, K: z.strike[i], o: z.o[i], h: z.h[i], l: z.l[i], c: z.c[i], v: z.v[i] || 0, oi: z.oi[i] || 0, iv: z.iv[i] };
      let a = x[type].get(mm); if (!a) { a = []; x[type].set(mm, a); } a.push(row);
    }
  }
  return days;
}
/** NSE bhav lot per index per date (UDiFF era) */
function lots(sym) {
  const dir = path.join(ROOT, 'bt-data', 'bhav-multi'); const out = new Map(); let max = 0;
  for (const f of fs.readdirSync(dir).filter((x) => /^idx-\d{8}\.csv$/.test(x) && x >= 'idx-2020')) {
    const t = fs.readFileSync(path.join(dir, f), 'utf8').split('\n');
    for (const l of t) { const c = l.split(','); if (c[7] !== sym) continue; const lot = Number(c[28]); if (lot > 0) { const d = `${f.slice(4, 8)}-${f.slice(8, 10)}-${f.slice(10, 12)}`; out.set(d, lot); if (lot > max) max = lot; } break; }
  }
  return { of: (d) => out.get(d) || max, max };
}

function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const strategySha = crypto.createHash('sha1').update(fs.readFileSync(path.join(ROOT, 'STRATEGY-S3-E.md'))).digest('hex');
  const EXP = D.expiries(); const rnd = C.mulberry32(SEED);
  const VARIANTS = [{ id: 'E2-S2-volBurst' }, { id: 'E2-S3-oiUnwind' }];
  const TB = require('./tables.js').make({ SIMS, SEED, VARIANTS, OUT, strategySha, GROUPS: ['index'], LABEL: 'E2 — expiry-day signal → buy the signalled contract next minute, SL −30 %, half +40 %, +60 %, 15:15; ₹25,000; charges.js + 1 % slippage per side' });
  const freq = { days: 0, events: 0, byIndex: {}, byOff: {}, byHour: {}, byType: {} };
  const prec = {}; const rowsPF = []; const unm = {};
  const evCsv = fs.createWriteStream(path.join(OUT, 'events-5x.csv')); evCsv.write('sym,date,type,strike,lowMin,lowOffset,low,eventMin\n');
  const sgCsv = fs.createWriteStream(path.join(OUT, 'signals.csv')); sgCsv.write('sym,date,signal,minute,type,strike,hit60,pnlRs,unmeasured\n');
  for (const sym of SYMS) {
    const exps = new Set(EXP.index.get(sym) || []);
    const all = loadDays(sym, exps);   // expiry days only (memory)
    const L = lots(sym);
    const eDays = [...all.keys()].filter((d) => exps.has(d)).sort();
    const byYear = new Map(); for (const d of eDays) { const y = Number(d.slice(0, 4)); if (!byYear.has(y)) byYear.set(y, []); byYear.get(y).push(d); }
    /* per day: contract bars, 5X events, signals */
    const cache = new Map();
    const dayInfo = (d) => {
      if (cache.has(d)) return cache.get(d);
      const S = all.get(d); const bars = new Map(); const D1 = new Map();
      for (const type of ['CE', 'PE']) for (const [m, rows] of S[type]) for (const r of rows) {
        const k = `${type}|${r.K}`; let a = bars.get(k); if (!a) { a = []; bars.set(k, a); } a.push({ m, o: r.o, h: r.h, l: r.l, c: r.c, off: r.off });
        const dk = `${type}`; let x = D1.get(dk); if (!x) { x = new Map(); D1.set(dk, x); } let mm = x.get(m); if (!mm) { mm = new Map(); x.set(m, mm); } mm.set(r.K, { o: r.o, h: r.h, l: r.l, c: r.c });
      }
      for (const a of bars.values()) a.sort((p, q) => p.m - q.m);
      const ev = fiveX(bars);
      const info = { ev, D1, S, bars }; cache.set(d, info); return info;
    };
    const hit60 = (info, m, keys) => info.ev.some((e) => keys.includes(e.key) && e.m > m && e.m <= m + 60);
    const atmKeys = (S, m, offs) => { const ks = []; for (const type of ['CE', 'PE']) for (const r of S[type].get(m) || []) if (offs.includes(r.off)) ks.push(`${type}|${r.K}`); return ks; };
    for (const d of eDays) {
      const info = dayInfo(d); const y = Number(d.slice(0, 4));
      freq.days++; freq.events += info.ev.length; freq.byIndex[sym] = freq.byIndex[sym] || { days: 0, events: 0 }; freq.byIndex[sym].days++; freq.byIndex[sym].events += info.ev.length;
      for (const e of info.ev) {
        const mny = e.type === 'CE' ? e.lowOff : -e.lowOff;   // + = OTM
        freq.byOff[mny] = (freq.byOff[mny] || 0) + 1; const hr = Math.floor(e.m / 60); freq.byHour[hr] = (freq.byHour[hr] || 0) + 1; freq.byType[e.type] = (freq.byType[e.type] || 0) + 1;
        evCsv.write([sym, d, e.type, e.K, e.lowM, mny, e.low, e.m].join(',') + '\n');
      }
      const sigs = signals(info.S, VBL * L.of(d));
      const pool = byYear.get(y) || [];
      for (const s of sigs) {
        const keys = s.sig === 'S1' ? atmKeys(info.S, s.m, [-1, 0, 1]) : [`${s.type}|${s.K}`];
        const h = hit60(info, s.m, keys);
        const pk = `${s.sig}|${y <= TRAIN[1] ? 'train' : 'test'}`; const P = prec[pk] || (prec[pk] = { n: 0, h: 0, sims: new Float64Array(SIMS), simN: new Float64Array(SIMS) }); P.n++; if (h) P.h++;
        let tr = null;
        if (s.sig !== 'S1') {
          const Dm = info.D1.get(s.type); tr = Dm ? O.optionTrade(Dm, s.K, s.m + 1) : { unmeasured: 'no premiums' };
          if (tr.unmeasured) unm[tr.unmeasured.replace(/\d+:\d+|\d{4,}/g, '#')] = (unm[tr.unmeasured.replace(/\d+:\d+|\d{4,}/g, '#')] || 0) + 1;
          else rowsPF.push({ v: s.sig === 'S2' ? 'E2-S2-volBurst' : 'E2-S3-oiUnwind', g: 'index', s: sym, d, y, dir: s.type === 'CE' ? 1 : -1, r: tr.pnlRs, trend: 'n/a', strength: 'n/a', vol: 'n/a', era: 'expiry', expiryDay: true, resultDay: false, budgetDay: RG.BUDGET.has(d) });
        }
        sgCsv.write([sym, d, s.sig, s.m, s.type || '', s.K || '', h, tr && tr.pnlRs !== undefined ? tr.pnlRs.toFixed(0) : '', tr && tr.unmeasured ? tr.unmeasured : ''].join(',') + '\n');
        /* random: random expiry day of the same index + year, same minute, random contract of the class */
        const A = s.sig !== 'S1' && tr && !tr.unmeasured ? TB.acc(`index|${s.sig === 'S2' ? 'E2-S2-volBurst' : 'E2-S3-oiUnwind'}|Y${y}`) : null;
        for (let k = 0; k < SIMS && pool.length; k++) {
          const rd = pool[Math.floor(rnd() * pool.length)]; const ri = dayInfo(rd);
          let rk;
          if (s.sig === 'S1') rk = atmKeys(ri.S, s.m, [-1, 0, 1]);
          else { const rows = ri.S[s.type].get(s.m) || []; const cand = s.sig === 'S2' ? rows : rows.filter((x) => x.off === 0); if (!cand.length) continue; const pick = cand[Math.floor(rnd() * cand.length)]; rk = [`${s.type}|${pick.K}`];
            if (A) { const Dm = ri.D1.get(s.type); const rt = Dm ? O.optionTrade(Dm, pick.K, s.m + 1) : null; if (rt && rt.pnlRs !== undefined) { if (rt.pnlRs > 0) A.pos[k] += rt.pnlRs; else A.neg[k] -= rt.pnlRs; } } }
          if (!rk.length) continue;
          P.simN[k]++; if (hit60(ri, s.m, rk)) P.sims[k]++;
        }
      }
      if (cache.size > 40) cache.clear();
    }
    console.log(`${sym}: expiry days with premiums ${eDays.length}, 5X events so far ${freq.events}`);
  }
  evCsv.end(); sgCsv.end();
  const precision = Object.entries(prec).map(([k, P]) => {
    const [sig, half] = k.split('|'); const rates = []; for (let s = 0; s < SIMS; s++) if (P.simN[s]) rates.push(P.sims[s] / P.simN[s]); rates.sort((a, b) => a - b);
    const p = P.n ? P.h / P.n : null, base = rates[rates.length >> 1];
    const z = 1.96, wl = P.n ? (p + z * z / (2 * P.n) - z * Math.sqrt((p * (1 - p) + z * z / (4 * P.n)) / P.n)) / (1 + z * z / P.n) : null;
    return { signal: sig, half, n: P.n, hits: P.h, precisionPct: 100 * p, randomMedianPct: 100 * base, randomP95Pct: 100 * rates[Math.floor(rates.length * 0.95)], lift: base > 0 ? p / base : null, wilsonLowLift: base > 0 ? wl / base : null };
  });
  const res = TB.tables(rowsPF, { unmeasured: unm });
  res.frequency = freq; res.precision = precision; res.params = { ivSpike: CFG.ivSpike, volBurst: CFG.volBurst, oiWallSqueeze: CFG.oiWallSqueeze, minLow: MINLOW };
  /* --no-ledger: timing smoke only (its result file is not read); every real run is counted */
  const N = args.includes('--no-ledger') ? TR.total() : TR.add({ study: 'E2 expiry-day 5X', run: `${TAG} (S1 IV jump, S2 volume burst, S3 OI unwinding)`, rows: 3, note: 'STRATEGY-S3-E §E2' });
  res.globalTrials = N;
  res.dsr = Object.fromEntries(VARIANTS.map((V) => [V.id, C.deflatedSharpe(rowsPF.filter((r) => r.v === V.id).map((r) => r.r / 25000), N)]));
  fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify(res, null, 1));
  console.log(`expiry days ${freq.days}, 5X events ${freq.events}, signals ${Object.values(prec).reduce((a, p) => a + p.n, 0)}, PF rows ${rowsPF.length}, global trials ${N}; wrote ${OUT}`);
}

if (require.main === module) main();
module.exports = { fiveX, signals };
