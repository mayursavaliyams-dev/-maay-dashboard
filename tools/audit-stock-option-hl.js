#!/usr/bin/env node
'use strict';
/**
 * audit-stock-option-hl — how the option-chain page's call/put HIGH/LOW is measured,
 * checked end to end (docs/173). Read-only: no broker call, no writes outside --out.
 *
 *   node tools/audit-stock-option-hl.js [day] [--out file.json]
 *
 * A  the reads          how many, how far apart, first/last time, the gaps and why
 * B  the contracts      per strike side: used / excluded (0 traded) / no price
 * C  the result         how many high/lows exist, from how many reads, when they fall
 * D  parity             high/low recomputed from the raw archive lines, independently of
 *                       StockOptionsStore._track, compared value by value and time by time
 * E  resolution cost    ESTIMATED on NIFTY/BANKNIFTY/SENSEX 1-minute option candles: what a
 *                       14-minute read misses of the true 1-minute high/low. Index options
 *                       are not stock options — this is a proxy, graded as such.
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const SO = require(path.join(ROOT, 'stock-options.js'));

const args = process.argv.slice(2);
const outIdx = args.indexOf('--out');
const OUT = outIdx >= 0 ? args[outIdx + 1] : null;
const DIR = path.join(ROOT, 'data', 'stock-options');
const day = args.find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a))
  || fs.readdirSync(DIR).filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort().pop().slice(0, 10);

const IST = 330 * 60000;
const hm = (ms) => new Date(ms + IST).toISOString().slice(11, 16);
const q = (arr, p) => { if (!arr.length) return null; const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 0.5))]; };
const r2 = (x) => (x === null || !Number.isFinite(x) ? null : Math.round(x * 100) / 100);
const dist = (arr) => ({ n: arr.length, min: q(arr, 0), p10: q(arr, 0.1), median: q(arr, 0.5), p90: q(arr, 0.9), max: q(arr, 1) });
const openMs = Date.parse(`${day}T03:45:00Z`), closeMs = Date.parse(`${day}T10:00:00Z`);   // 09:15 and 15:30 IST

/* ── read the raw archive once ───────────────────────────────────────────── */
const lines = fs.readFileSync(path.join(DIR, `${day}.jsonl`), 'utf8').split(/\r?\n/).filter(Boolean);
const recs = []; let bad = 0;
for (const l of lines) { try { recs.push(JSON.parse(l)); } catch (_) { bad++; } }
const okRecs = recs.filter((r) => r.ok);
const failed = recs.filter((r) => !r.ok);
const bySym = new Map();
for (const r of okRecs) { if (!bySym.has(r.symbol)) bySym.set(r.symbol, []); bySym.get(r.symbol).push(r); }
for (const a of bySym.values()) a.sort((x, y) => x.at - y.at);

/* ── A. the reads ────────────────────────────────────────────────────────── */
const readsPer = [...bySym.values()].map((a) => a.length);
const gaps = []; const bigGaps = [];
for (const [sym, a] of bySym) for (let i = 1; i < a.length; i++) {
  const g = (a[i].at - a[i - 1].at) / 60000;
  gaps.push(g);
  if (g > 20) bigGaps.push({ sym, from: hm(a[i - 1].at), to: hm(a[i].at), min: r2(g) });
}
/* group the big gaps by their window — one restart shows as the same window on every stock */
const gapWindows = {};
for (const g of bigGaps) { const k = `${g.from.slice(0, 4)}x→${g.to.slice(0, 4)}x`; gapWindows[k] = (gapWindows[k] || 0) + 1; }
const firstReads = [...bySym.values()].map((a) => (a[0].at - openMs) / 60000);
const lastReads = [...bySym.values()].map((a) => (closeMs - a[a.length - 1].at) / 60000);
/* sweep pace: reads per clock minute */
const perMinute = new Map();
for (const r of recs) { const m = Math.floor(r.at / 60000); perMinute.set(m, (perMinute.get(m) || 0) + 1); }
const minutesActive = perMinute.size;
const failReasons = {}; for (const r of failed) failReasons[r.reason || 'unknown'] = (failReasons[r.reason || 'unknown'] || 0) + 1;

/* ── B. contracts: which prices feed the high/low ────────────────────────── */
const side = { used: 0, zeroVolumeExcluded: 0, noPrice: 0, volumeUnknown: 0 };
let strikeCount = [];
const colIdx = (cols, name) => cols.indexOf(name);
for (const r of okRecs) {
  const cols = r.strikeCols || [];
  strikeCount.push((r.strikes || []).length);
  for (const a of r.strikes || []) for (const s of ['ce', 'pe']) {
    const ltp = a[colIdx(cols, `${s}Ltp`)], vol = a[colIdx(cols, `${s}Vol`)];
    if (!(ltp > 0)) side.noPrice++;
    else if (vol === null || vol === undefined) side.volumeUnknown++;
    else if (!(vol > 0)) side.zeroVolumeExcluded++;
    else side.used++;
  }
}

/* ── D (first, it feeds C). independent recomputation ────────────────────── */
const indep = new Map();   // sym → Map(k → {ce, pe})
for (const [sym, a] of bySym) {
  const m = new Map(); indep.set(sym, m);
  for (const r of a) {
    const cols = r.strikeCols || [];
    for (const row of r.strikes || []) {
      const k = row[colIdx(cols, 'k')];
      if (!m.has(k)) m.set(k, { ce: null, pe: null });
      for (const s of ['ce', 'pe']) {
        const ltp = row[colIdx(cols, `${s}Ltp`)], vol = row[colIdx(cols, `${s}Vol`)];
        if (!(ltp > 0) || !(vol > 0)) continue;
        const h = m.get(k); const c = h[s];
        if (!c) { h[s] = { high: ltp, highAt: r.at, low: ltp, lowAt: r.at, reads: 1 }; continue; }
        if (ltp > c.high) { c.high = ltp; c.highAt = r.at; }
        if (ltp < c.low) { c.low = ltp; c.lowAt = r.at; }
        c.reads++;
      }
    }
  }
}
const store = new SO.StockOptionsStore({ chain: { getFull: async () => ({ ok: false }) }, universe: new Map(), master: new Map(), dir: DIR,
  now: () => Date.parse(`${day}T10:30:00Z`) });
const t0 = Date.now(); const rs = store.restoreToday(); const restoreMs = Date.now() - t0;
let agree = 0, disagree = 0; const disagreements = [];
for (const [sym, m] of indep) {
  const s = store.seriesOf(sym);
  for (const [k, h] of m) for (const sd of ['ce', 'pe']) {
    const a = h[sd], b = s && s.hl.get(k) ? s.hl.get(k)[sd] : null;
    const same = (!a && !b) || (a && b && a.high === b.high && a.low === b.low && a.highAt === b.highAt && a.lowAt === b.lowAt && a.reads === b.reads);
    if (same) agree++; else { disagree++; if (disagreements.length < 10) disagreements.push({ sym, k, sd, indep: a, store: b }); }
  }
}

/* ── C. the result ───────────────────────────────────────────────────────── */
let sidesWithHl = 0, singleRead = 0, flat = 0; const readsPerSide = [];
const atm = { n: 0, highAtFirst: 0, highAtLast: 0, lowAtFirst: 0, lowAtLast: 0, rangePct: [], highHour: {}, lowHour: {}, reads: [] };
for (const [sym, m] of indep) {
  const a = bySym.get(sym); const last = a[a.length - 1];
  const atmK = last.ind && last.ind.atmStrike ? last.ind.atmStrike.v : null;
  const firstAt = a[0].at, lastAt = last.at;
  for (const [k, h] of m) for (const sd of ['ce', 'pe']) {
    const x = h[sd]; if (!x) continue;
    sidesWithHl++; readsPerSide.push(x.reads);
    if (x.reads === 1) singleRead++;
    if (x.high === x.low) flat++;
    if (k === atmK) {
      atm.n++; atm.reads.push(x.reads);
      if (x.highAt === firstAt) atm.highAtFirst++; if (x.highAt === lastAt) atm.highAtLast++;
      if (x.lowAt === firstAt) atm.lowAtFirst++; if (x.lowAt === lastAt) atm.lowAtLast++;
      atm.rangePct.push(r2(((x.high - x.low) / x.low) * 100));
      const hh = hm(x.highAt).slice(0, 2), lh = hm(x.lowAt).slice(0, 2);
      atm.highHour[hh] = (atm.highHour[hh] || 0) + 1; atm.lowHour[lh] = (atm.lowHour[lh] || 0) + 1;
    }
  }
}
/* how many different ATM strikes a stock had today — the table's H/L follows the CURRENT ATM */
const atmRolls = [...bySym.values()].map((a) => new Set(a.map((r) => (r.ind && r.ind.atmStrike ? r.ind.atmStrike.v : null))).size);

/* ── E. resolution cost on 1-minute index option candles (ESTIMATED proxy) ─ */
function resolution(stepMin) {
  const dirs = [path.join(ROOT, 'data', 'opt-candles'), path.join(ROOT, 'data', 'warehouse', 'L0_mirror', 'opt-candles')];
  const files = new Map();
  for (const d of dirs) if (fs.existsSync(d)) for (const f of fs.readdirSync(d)) if (/^\d{4}-\d{2}-\d{2}\.json$/.test(f)) files.set(f, path.join(d, f));
  const highMiss = [], lowMiss = [], highTimeErr = [], lowTimeErr = []; let exactHigh = 0, exactLow = 0, series = 0, daysUsed = 0;
  for (const [, p] of [...files].sort()) {
    let j; try { j = JSON.parse(fs.readFileSync(p, 'utf8')); } catch (_) { continue; }
    daysUsed++;
    for (const bars of Object.values(j.series || {})) {
      if (!Array.isArray(bars) || bars.length < 300) continue;       // a near-full session only
      let th = -Infinity, tl = Infinity, thAt = null, tlAt = null;
      for (const b of bars) { if (b[2] > th) { th = b[2]; thAt = b[0]; } if (b[3] > 0 && b[3] < tl) { tl = b[3]; tlAt = b[0]; } }
      if (!(th > 0) || !(tl > 0) || tl === Infinity) continue;
      /* every possible phase of a stepMin read, so the answer does not depend on luck */
      for (let off = 0; off < stepMin; off++) {
        let sh = -Infinity, sl = Infinity, shAt = null, slAt = null;
        for (let i = off; i < bars.length; i += stepMin) { const c = bars[i][4]; if (!(c > 0)) continue; if (c > sh) { sh = c; shAt = bars[i][0]; } if (c < sl) { sl = c; slAt = bars[i][0]; } }
        if (!(sh > 0)) continue;
        series++;
        highMiss.push(((th - sh) / th) * 100); lowMiss.push(((sl - tl) / tl) * 100);
        highTimeErr.push(Math.abs(shAt - thAt) / 60000); lowTimeErr.push(Math.abs(slAt - tlAt) / 60000);
        if (Math.abs(th - sh) < 1e-9) exactHigh++; if (Math.abs(sl - tl) < 1e-9) exactLow++;
      }
    }
  }
  const d = (a) => { const x = dist(a); for (const k of Object.keys(x)) if (k !== 'n') x[k] = r2(x[k]); return x; };
  return { stepMin, days: daysUsed, samples: series,
    highBelowTruePct: d(highMiss), lowAboveTruePct: d(lowMiss),
    highTimeOffMin: d(highTimeErr), lowTimeOffMin: d(lowTimeErr),
    exactHighPct: r2((exactHigh / series) * 100), exactLowPct: r2((exactLow / series) * 100) };
}

const report = {
  day, generatedAt: new Date().toISOString(),
  A_reads: {
    archiveLines: lines.length, unreadable: bad, okRecords: okRecs.length, failedRecords: failed.length, failReasons,
    stocks: bySym.size, readsPerStock: dist(readsPer),
    minutesBetweenReads: (() => { const x = dist(gaps); for (const k of Object.keys(x)) if (k !== 'n') x[k] = r2(x[k]); return x; })(),
    gapsOver20Min: bigGaps.length, gapWindows,
    firstReadMinAfterOpen: dist(firstReads.map(r2)), lastReadMinBeforeClose: dist(lastReads.map(r2)),
    firstReadAt: hm(Math.min(...recs.map((r) => r.at))), lastReadAt: hm(Math.max(...recs.map((r) => r.at))),
    activeMinutes: minutesActive, readsPerActiveMinute: r2(recs.length / minutesActive),
  },
  B_contracts: { strikesPerRecord: dist(strikeCount), sideReads: side,
    usedPct: r2((side.used / (side.used + side.zeroVolumeExcluded + side.noPrice + side.volumeUnknown)) * 100) },
  C_result: { strikeSidesWithHighLow: sidesWithHl, readsPerSide: dist(readsPerSide), fromOneReadOnly: singleRead, highEqualsLow: flat,
    atm: { sides: atm.n, readsPerSide: dist(atm.reads), highAtFirstRead: atm.highAtFirst, highAtLastRead: atm.highAtLast,
           lowAtFirstRead: atm.lowAtFirst, lowAtLastRead: atm.lowAtLast, rangePct: dist(atm.rangePct), highByHour: atm.highHour, lowByHour: atm.lowHour },
    atmStrikesPerStock: dist(atmRolls) },
  D_parity: { restoredLines: rs.lines, restoreMs, compared: agree + disagree, agree, disagree, disagreements },
  E_resolution_ESTIMATED: [1, 5, 14].map(resolution),
};
const txt = JSON.stringify(report, null, 1);
if (OUT) fs.writeFileSync(OUT, txt);
console.log(txt);
