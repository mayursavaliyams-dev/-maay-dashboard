#!/usr/bin/env node
'use strict';
/**
 * bt-writing-intraday-explore.js — docs/208 T4 (EXPLORATORY, NO VERDICT): writing-flow and OI-price-mismatch events on
 * the recorded blast-watch minute sessions -> the stock's move over the next 15 / 30 / 60 minutes.
 *
 *   node --max-old-space-size=4096 bt-writing-intraday-explore.js
 *
 * Production code is used read-only, pure parts only:
 *   writing-flow.js  new WritingFlow({ readOnly: true, dir: <empty scratch dir>, config: {} = spec defaults, lotOf: bhav lot })
 *                    .setDay / .readStockMinutes (reads data/blast-watch/min/<day>.jsonl.gz) / .compute(sym, tf) — the
 *                    production candle classification (CW/PW/CB/PB/CSC/PSC/UNW + strength). readOnly: it never writes.
 *   oi-mismatch.js   deltasOf / statsOf / judge on minute ladder snapshots, 15-min window, decision every 15 min.
 * Sessions: the COMPLETE recorded days (2026-10-05, 10-06, 10-08); 2026-10-09 is still being recorded and is excluded.
 * Outcome: stock LTP at decision (the candle's last minute) -> +h minutes (newest LTP in the last 3 slots), raw and
 * idiosyncratic (minus the median move of all ladder stocks over the same minutes), signed by the classic reading.
 * CIs: day-clustered bootstrap (resample whole sessions; with 3 sessions this is crude) and, secondary, stock-day clustered.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const WF = require('C:/Users/Admin/Downloads/Expiry-Friday-5x/writing-flow.js');
const OM = require('C:/Users/Admin/Downloads/Expiry-Friday-5x/oi-mismatch.js');

const ROOT = 'C:/Users/Admin/Downloads/Expiry-Friday-5x';
const MIN_DIR = path.join(ROOT, 'data', 'blast-watch', 'min');
const OUT = path.join(ROOT, 'bt-data', 'writing-intraday-explore.json');
const EMPTY_DIR = path.join(process.env.BT_SCRATCH || path.join(require('os').tmpdir(), 'bt-wf-explore-empty'));
const DAYS = ['2026-10-05', '2026-10-06', '2026-10-08'];
const HS = [15, 30, 60];
const BOOT = 2000, SEED = 2084;
const IST = 5.5 * 3600e3, OPEN = WF.OPEN;
const dayStart = (day) => Date.parse(day + 'T00:00:00Z') - IST;
const fin = (x) => typeof x === 'number' && Number.isFinite(x);
const r2 = (x) => (fin(x) ? +x.toFixed(2) : null);
const r3 = (x) => (fin(x) ? +x.toFixed(3) : null);
function median(a) { const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : NaN; }
function mulberry32(a) { return function () { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function quantile(sorted, p) { const n = sorted.length; if (!n) return NaN; const h = (n - 1) * p, f = Math.floor(h); return f + 1 < n ? sorted[f] + (h - f) * (sorted[f + 1] - sorted[f]) : sorted[f]; }

/* lots from the latest stock-option bhavcopy (UDiFF lot column) — only for contracts; strength is a ratio of contracts */
function loadLots() {
  const files = fs.readdirSync(path.join(ROOT, 'bt-data', 'bhav-stocks')).filter((f) => /^stk-\d{8}\.csv\.gz$/.test(f)).sort();
  const f = path.join(ROOT, 'bt-data', 'bhav-stocks', files[files.length - 1]);
  const lines = zlib.gunzipSync(fs.readFileSync(f)).toString().split('\n');
  const h = lines[0].split(','), ix = Object.fromEntries(h.map((k, i) => [k.trim(), i]));
  const m = new Map();
  for (let i = 1; i < lines.length; i++) { const c = lines[i].split(','); if (c.length < 5) continue; const lot = Number(c[ix.lot]); if (lot > 0) m.set(c[ix.sym] + '|' + c[ix.expiry], lot), m.set(c[ix.sym], lot); }
  return { m, file: path.basename(f) };
}

/* the newest positive value in slots [lo, hi] */
function at(arr, lo, hi) { if (!arr) return null; for (let i = Math.min(hi, arr.length - 1); i >= Math.max(0, lo); i--) { const v = arr[i]; if (fin(v) && v > 0) return v; } return null; }

function main() {
  const t0 = Date.now();
  fs.mkdirSync(EMPTY_DIR, { recursive: true });
  if (fs.readdirSync(EMPTY_DIR).length) throw new Error('scratch dir for WritingFlow must be empty: ' + EMPTY_DIR);
  const LOTS = loadLots();
  const events = [];         // { kind:'writing'|'mismatch', day, sym, tf, cls|type, strength, expect, slot, mv:{h:{raw, idio}} }
  const base = new Map();    // mismatch baselines, carried across the sessions in time order
  const sessionInfo = {};
  for (const day of DAYS) {
    const f = path.join(MIN_DIR, `${day}.jsonl.gz`);
    if (!fs.existsSync(f)) { sessionInfo[day] = { missing: true }; continue; }
    const wf = new WF.WritingFlow({ readOnly: true, dir: EMPTY_DIR, blastMinDir: MIN_DIR, config: {}, lotOf: (sym, exp) => LOTS.m.get(sym + '|' + exp) || LOTS.m.get(sym) || null, now: () => dayStart(day) + 16 * 3600e3 });
    wf.setDay(day);
    const S = wf.readStockMinutes(day);
    const syms = wf.symbols();
    const upto = dayStart(day) + (15 * 60 + 30) * 60e3;
    /* spot series and the cross-sectional median move per (start slot, h) */
    const spot = new Map(); for (const s of syms) { const X = wf.series(s); if (X && X.spot) spot.set(s, X.spot); }
    const medCache = new Map();
    const medMove = (s0, h) => {
      const k = s0 + '|' + h; if (medCache.has(k)) return medCache.get(k);
      const mv = []; for (const sp of spot.values()) { const a = at(sp, s0 - 2, s0), b = at(sp, s0 + h - 2, s0 + h); if (a && b) mv.push(b / a - 1); }
      const v = mv.length >= 20 ? median(mv) : NaN; medCache.set(k, v); return v;
    };
    const moves = (sym, s0) => { const sp = spot.get(sym); const a = at(sp, s0 - 2, s0); const o = {}; for (const h of HS) { const b = at(sp, s0 + h - 2, s0 + h); const raw = a && b && s0 + h <= WF.NMIN - 1 ? b / a - 1 : NaN; const md = medMove(s0, h); o[h] = { raw, idio: fin(raw) && fin(md) ? raw - md : NaN }; } return o; };
    let nW = 0, nM = 0, lotMissing = 0;
    for (const sym of syms) {
      const X = wf.series(sym);
      if (!X || X.src !== 'STOCK') continue;
      if (!wf.lotOf(X)) lotMissing++;
      /* writing-flow: every closed 5- and 15-min candle; one event per (candle, class), the strongest strike */
      for (const tf of [5, 15]) {
        const R = wf.compute(sym, tf, upto); if (!R.ok) continue;
        for (const k of R.candles) {
          const s0 = (k.j + 1) * tf - 1;              // the candle's last minute slot
          const best = new Map();
          for (const [strike, type, cls, dOIc, dOIpct, dPpct, strength] of k.crow) {
            const b = best.get(cls); const sv = fin(strength) ? strength : -1;
            if (!b || sv > b.sv) best.set(cls, { sv, strength, strike, type, dOIpct, dPpct });
          }
          if (!best.size) continue;
          const mv = moves(sym, s0);
          for (const [cls, b] of best) { events.push({ kind: 'writing', day, sym, tf, cls, strength: b.strength, expect: WF.TYPES[cls].expect, slot: s0, mv }); nW++; }
        }
      }
      /* mismatch: ladder snapshots every 15 min from 09:45 (slot 30), window 15 min, decision at the slot's start */
      const legs = [...X.legs.values()];
      const snap = (s) => {
        const sp = at(X.spot, s - 2, s); if (!sp) return null;
        const by = new Map();
        for (const Lg of legs) { let v = null; for (let i = s; i >= s - 2 && i >= 0; i--) { const x = Lg.oi[i]; if (fin(x) && x >= 0) { v = x; break; } } if (v === null) continue; const o = by.get(Lg.strike) || { k: Lg.strike, ce: null, pe: null }; o[Lg.type === 'CE' ? 'ce' : 'pe'] = v; by.set(Lg.strike, o); }
        return by.size ? { spot: sp, strikes: [...by.values()] } : null;
      };
      for (let s = 30; s <= WF.NMIN - 16; s += 15) {
        const nowS = s - 1, thenS = s - 16;
        const a = snap(nowS), b = snap(thenS); if (!a || !b) continue;
        const atNow = dayStart(day) + (OPEN + nowS) * 60e3, atThen = atNow - 15 * 60e3;
        const d = OM.deltasOf({ src: 'sweep', sym, at: atThen, spot: b.spot, strikes: b.strikes }, { src: 'sweep', sym, at: atNow, spot: a.spot, strikes: a.strikes }, 15, OM.DEFAULTS.zoneStrikes);
        const J = OM.judge(d, (m) => OM.statsOf(base.get(`${sym}|${m}`), atNow), {});
        for (const m of OM.METRICS) if (fin(d.norm[m])) { let arr = base.get(`${sym}|${m}`); if (!arr) { arr = []; base.set(`${sym}|${m}`, arr); } arr.push([atNow, d.norm[m]]); if (arr.length > OM.DEFAULTS.baselineCap) arr.shift(); }
        if (!J.hits.length) continue;
        const mv = moves(sym, nowS);
        for (const h of J.hits) { events.push({ kind: 'mismatch', day, sym, tf: 15, cls: 'T' + h.type, strength: h.strength, expect: OM.TYPE[h.type].expect === 0 ? 0 : (-h.priceDir || OM.TYPE[h.type].expect), slot: nowS, mv }); nM++; }
      }
    }
    sessionInfo[day] = { stocks: syms.length, keys: S.keys.length, lastMinute: S.lastM, writingEvents: nW, mismatchEvents: nM, stocksLotMissing: lotMissing };
    process.stderr.write(`  ${day}: ${syms.length} stocks, writing ${nW}, mismatch ${nM}, ${((Date.now() - t0) / 1000).toFixed(0)}s\n`);
  }

  /* summaries by kind / tf / class / strength bucket */
  const bucket = (s) => (!fin(s) ? 'noStrength' : s <= 3 ? 's1-3' : s <= 6 ? 's4-6' : 's7-10');
  const groups = new Map();
  for (const e of events) for (const bk of [bucket(e.strength), 'all']) {
    const key = `${e.kind}|${e.tf}|${e.cls}|${bk}`; let g = groups.get(key); if (!g) { g = []; groups.set(key, g); } g.push(e);
  }
  const rng = mulberry32(SEED);
  function clusterCI(items, val, clusterOf) {
    const cl = new Map(); for (const it of items) { const v = val(it); if (!fin(v)) continue; const k = clusterOf(it); let c = cl.get(k); if (!c) { c = { s: 0, n: 0 }; cl.set(k, c); } c.s += v; c.n++; }
    const C = [...cl.values()]; if (C.length < 2) return null;
    const res = new Float64Array(BOOT);
    for (let b = 0; b < BOOT; b++) { let s = 0, n = 0; for (let q = 0; q < C.length; q++) { const c = C[Math.floor(rng() * C.length)]; s += c.s; n += c.n; } res[b] = n ? s / n : NaN; }
    const so = Float64Array.from(res.filter(fin)).sort();
    return [r3(quantile(so, 0.025) * 1e4), r3(quantile(so, 0.975) * 1e4)];
  }
  /* reference: mean |idio| of every writing event of the same tf (for UNW) / every mismatch evaluation hit (for T5) */
  const refAbs = {};
  for (const kind of ['writing', 'mismatch']) for (const tf of [5, 15]) for (const h of HS) {
    const v = events.filter((e) => e.kind === kind && e.tf === tf && fin(e.mv[h].idio)).map((e) => Math.abs(e.mv[h].idio));
    if (v.length) refAbs[`${kind}|${tf}|${h}`] = v.reduce((a, x) => a + x, 0) / v.length;
  }
  const table = [];
  for (const [key, g] of [...groups].sort()) {
    const [kind, tf, cls, bk] = key.split('|');
    const row = { kind, tf: +tf, cls, strength: bk, n: g.length, days: [...new Set(g.map((e) => e.day))].length, stocks: new Set(g.map((e) => e.sym)).size, h: {} };
    for (const h of HS) {
      const ok = g.filter((e) => fin(e.mv[h].raw));
      if (!ok.length) { row.h[h] = { n: 0 }; continue; }
      const dird = ok[0].expect !== 0;
      if (dird) {
        const sr = ok.map((e) => e.expect * e.mv[h].raw), si = ok.filter((e) => fin(e.mv[h].idio)).map((e) => e.expect * e.mv[h].idio);
        const perDay = {}; for (const day of DAYS) { const v = ok.filter((e) => e.day === day && fin(e.mv[h].idio)).map((e) => e.expect * e.mv[h].idio); if (v.length) perDay[day] = { n: v.length, meanIdioBp: r2(v.reduce((a, x) => a + x, 0) / v.length * 1e4) }; }
        row.h[h] = { n: ok.length, hitRaw: r3(sr.filter((x) => x > 0).length / sr.length), hitIdio: si.length ? r3(si.filter((x) => x > 0).length / si.length) : null, meanSignedRawBp: r2(sr.reduce((a, x) => a + x, 0) / sr.length * 1e4),
          meanSignedIdioBp: si.length ? r2(si.reduce((a, x) => a + x, 0) / si.length * 1e4) : null,
          ciIdioBp_dayCluster: clusterCI(ok, (e) => e.expect * e.mv[h].idio, (e) => e.day), ciIdioBp_stockDayCluster: clusterCI(ok, (e) => e.expect * e.mv[h].idio, (e) => e.day + '|' + e.sym), perDay };
      } else {
        const a = ok.filter((e) => fin(e.mv[h].idio)).map((e) => Math.abs(e.mv[h].idio));
        const ref = refAbs[`${kind}|${tf}|${h}`];
        row.h[h] = { n: a.length, meanAbsIdioBp: r2(a.reduce((x, y) => x + y, 0) / a.length * 1e4), refMeanAbsIdioBp: r2(ref * 1e4), absLiftVsAllEventsOfKind: r3(a.reduce((x, y) => x + y, 0) / a.length / ref),
          ciAbsIdioBp_dayCluster: clusterCI(ok, (e) => Math.abs(e.mv[h].idio), (e) => e.day) };
      }
    }
    table.push(row);
  }
  /* console */
  console.log(`T4 exploratory — sessions ${DAYS.join(', ')} (2026-10-09 excluded: still recording). lots from ${LOTS.file}. NO VERDICT.`);
  console.log(JSON.stringify(sessionInfo));
  console.log(`${'kind/tf/class/strength'.padEnd(34)} ${'n'.padStart(6)} | +15: hitI idio bp [day CI]            | +30: hitI idio bp [day CI]            | +60: hitI idio bp [day CI]`);
  for (const r of table) {
    if (r.strength !== 'all' && r.strength !== 's7-10') continue;
    const cell = (h) => { const x = r.h[h]; if (!x || !x.n) return 'n=0'.padEnd(38); if (x.meanAbsIdioBp !== undefined) return `|mv| ${x.meanAbsIdioBp} vs ${x.refMeanAbsIdioBp} (x${x.absLiftVsAllEventsOfKind})`.padEnd(38); return `${((x.hitIdio * 100).toFixed(1) + '%').padStart(6)} ${String(x.meanSignedIdioBp).padStart(7)} ${JSON.stringify(x.ciIdioBp_dayCluster)}`.padEnd(38); };
    console.log(`${(r.kind + '/' + r.tf + '/' + r.cls + '/' + r.strength).padEnd(34)} ${String(r.n).padStart(6)} | ${cell(15)}| ${cell(30)}| ${cell(60)}`);
  }
  const DEVIATIONS = [
    'EXPLORATORY: 3 complete sessions (2026-10-05, 10-06, 10-08); 2026-10-09 is being recorded right now and is excluded. No verdict is given (docs/208 T4).',
    'Writing-flow is run with the spec defaults (config {} -> SPEC + LOCAL: OI 2%, premium 1%, 20-window baseline, 5 minimum), not the live config file, so the run is reproducible; lots from the latest stock-option bhavcopy (strength is a ratio of contracts, so the lot only matters for the 1-contract floor). Its strength baseline is intraday only (no strength before 5 earlier windows), as in production.',
    'One writing event per (stock, timeframe, candle, class): the strongest strike of that class in the candle (several strikes of one candle share one outcome).',
    'Mismatch: snapshots are the blast-watch LADDER (ATM +-3, 7 strikes), not the 210-stock sweep the live module uses for stocks; types 3-5 use the ladder total OI (no futures OI intraday). Decisions every 15 minutes from 09:45, 15-minute window; z baselines carried across the three sessions in time order (minHist 20 -> the first ~20 decisions of each stock produce nothing).',
    'Outcome price = newest stock LTP in the last 3 minute slots at decision and at +h; idiosyncratic = minus the median move of all ladder stocks over the same slots (>= 20 stocks). Events whose +h passes 15:30 have no outcome.',
    'CIs: day-clustered bootstrap (resample sessions with replacement, 2,000, seeded) — with 3 sessions it can only show whether the sign holds across days; stock-day clustered CI is secondary and optimistic (moves within a session are correlated across stocks).',
  ];
  console.log('\nDEVIATIONS:'); DEVIATIONS.forEach((d, k) => console.log(`  ${k + 1}. ${d}`));
  const out = { study: 'docs/208 T4 — intraday writing-flow / mismatch events -> next 15/30/60 min (EXPLORATORY, NO VERDICT)', generatedAt: new Date().toISOString(), runtimeSec: Math.round((Date.now() - t0) / 1000),
    sessions: sessionInfo, horizonsMin: HS, lotsFrom: LOTS.file, config: { writing: WF.SPEC, local: WF.LOCAL, mismatch: OM.DEFAULTS, BOOT, SEED }, units: 'bp = basis points of the stock price; signed = in the classic reading\'s direction (CW, PB, PSC down; PW, CB, CSC up; mismatch: oi-mismatch expect)',
    table, DEVIATIONS };
  fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
  console.log(`\nSaved ${OUT} (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
}
main();
