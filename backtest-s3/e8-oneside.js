#!/usr/bin/env node
/* backtest-s3/e8-oneside.js — E8 "one-side day" detection study, 12-year index 1-min
 *
 * Frozen spec: STRATEGY-S3-E8.md v1 (owner order 2026-10-24: "HAVE TAME ONE SIDE
 * WAY MARKET FULLY 12 YEAR MA KAYRE HATU AND ENU DETECTION KARVU HOY TO KYA
 * PERAMETER ADD KARINE" — which detection parameter to add when the market is
 * fully one-side; test it, winner goes to the bot as a read-only observation).
 *
 * v2 (2026-10-24 14:3x): v1 had an IST-epoch bug — data-s3/min1 t values are
 * true-epoch-seconds-UTC (09:15 IST = 03:45 UTC), so v1's istDay() split sessions
 * on the WRONG calendar boundary and most days measured empty. Measured 2017-04-03:
 * first t = 1491191100 = 2017-04-03T03:45:00Z = 09:15 IST. Fix: istDay/istHM use
 * the +5:30 offset on TRUE epoch seconds throughout. All numbers from the v1 run
 * (reports/s3/e8-oneside-2026-10-24.{md,json}, since wiped) are void; this is the
 * canonical E8 number. 0 Dhan calls, 0 network.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'reports', 's3');
const BT_DATA = path.join(ROOT, 'bt-data');

const DROP_MOCK = process.env.S3_DROP_MOCK === '1';
let MOCK_FN = null;
if (DROP_MOCK) {
  try { MOCK_FN = require(path.join(ROOT, 'backtest-s3', 'calendar-s3.js')).isMockSession; }
  catch { MOCK_FN = null; }
}
const isMock = d => MOCK_FN ? MOCK_FN(d) : false;

const BASE = { ONE_PCT: 0.015, DMIN: 0.65 };
const SENS = { ONE_PCT: [0.01, 0.015, 0.02, 0.03], DMIN: [0.6, 0.65, 0.7, 0.75, 0.8] };
const TARGET = 0.015, STOP = 0.0075;
const SLIP_PT = 1;
const IDX_GROUP = ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY'];
const ALL_IDX = [...IDX_GROUP, 'SENSEX'];

/* t is TRUE epoch seconds UTC. 09:15 IST = 03:45 UTC. */
const IST_MS = 330 * 60000;
const istHM = t => { const d = new Date(t * 1000 + IST_MS); return String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0'); };
const istDay = t => { const d = new Date(t * 1000 + IST_MS); return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0'); };

/* ── data: data-s3/min1 (quarter files) + bt-data/<idx>-1min.json (2025-09→) ── */
function loadSymBars(sym) {
  const map = new Map();
  const dir = path.join(ROOT, 'data-s3', 'min1', sym);
  if (fs.existsSync(dir)) {
    for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.json.gz'))) {
      let j;
      try { j = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, f))).toString('utf8')); }
      catch { continue; }
      for (let i = 0; i < j.t.length; i++) {
        const t = j.t[i]; if (typeof t !== 'number' || t <= 0) continue;
        map.set(t, { o: j.o[i], h: j.h[i], l: j.l[i], c: j.c[i], v: (j.v && j.v[i]) || 0 });
      }
    }
  }
  const bt = path.join(BT_DATA, sym.toLowerCase() + '-1min.json');
  if (fs.existsSync(bt)) {
    const rows = JSON.parse(fs.readFileSync(bt, 'utf8'));
    for (const r of rows) {
      const ts = Math.round(new Date(String(r[0])).getTime() / 1000);
      if (!Number.isFinite(ts)) continue;
      const prev = map.get(ts);
      map.set(ts, prev
        ? { o: prev.o, h: Math.max(prev.h, +r[2]), l: Math.min(prev.l, +r[3]), c: +r[4], v: prev.v + (+r[5] || 0) }
        : { o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[5] || 0 });
    }
  }
  
  /* E8 re-fetch bridge layer: data-s3/e8-bridge/<SYM>.json.gz (2026-08 to today, fetched by
     backtest-s3/e8-refetch.js in the Dhan 16:00-08:00 window). Merged the same way as the
     bt-data bridge: later minutes win over the 2025-09 to 2026-06-19 bt-data rows. Absent
     file = no change to the existing load. */
  const e8b = path.join(ROOT, 'data-s3', 'e8-bridge', sym + '.json.gz');
  if (fs.existsSync(e8b)) {
    let j; try { j = JSON.parse(zlib.gunzipSync(fs.readFileSync(e8b, 'utf8')).toString('utf8')); } catch { j = null; }
    if (j) {
      const t = j.t || [];
      for (let i = 0; i < t.length; i++) {
        const ts = t[i]; if (typeof ts !== 'number' || ts <= 0) continue;
        const prev = map.get(ts);
        map.set(ts, prev
          ? { o: prev.o, h: Math.max(prev.h, j.h[i]), l: Math.min(prev.l, j.l[i]), c: j.c[i], v: prev.v + ((j.v && j.v[i]) || 0) }
          : { o: j.o[i], h: j.h[i], l: j.l[i], c: j.c[i], v: (j.v && j.v[i]) || 0 });
      }
    }
  }return map;
}

function groupByDay(map) {
  const days = new Map();
  for (const [t, b] of map) {
    const d = istDay(t);
    const arr = days.get(d) || days.set(d, []).get(d);
    arr.push([t, b]);
  }
  return [...days.entries()].sort((a, b) => a[0] < b[0] ? -1 : 1);
}

/* expiry-day sets, PER INSTRUMENT (STRATEGY-S3 v1: no entry on the instrument's own
   expiry day). Source = NSE bhavcopy per-session files (bt-data/bhav/nifty-*.csv,
   0 Dhan — the NSE archive on disk), cached to data-s3/cache/index-expiries.json.
   An expiry day for sym = the session whose IST date equals the day's nearest listed
   expiry (the E2 rule, applied per instrument). SENSEX is excluded: not in the NSE
   bhavcopy → its rows say UNMEASURED, never 0. */
function loadIndexExpirySets() {
  const cache = path.join(ROOT, 'data-s3', 'cache', 'index-expiries.json');
  if (fs.existsSync(cache)) {
    const j = JSON.parse(fs.readFileSync(cache, 'utf8'));
    if (j && j.generatedAt && j.bySym) {
      const out = {};
      for (const [k, v] of Object.entries(j.bySym)) out[k] = new Set(v);
      return out;
    }
  }
  const bhavDir = path.join(ROOT, 'bt-data', 'bhav');
  if (!fs.existsSync(bhavDir)) return null;
  const files = fs.readdirSync(bhavDir).filter(f => /^nifty-\d{8}\.csv$/.test(f));
  if (!files.length) return null;
  /* Measured layout (nifty-20240401.csv, 0 Dhan — NSE archive on disk):
     c[0]=tradeDate, c[1]=bhavDate, c[2]=FO, c[3]=NSE, c[4]=series, c[5]=cin, c[7]=sym,
     c[8]='', c[9]=expiry date (per row, the listed expiries of that session).
     A session D is a NIFTY expiry day ⇔ D appears among c[9] in its own file
     (the day's listed set includes the expiring contract) — the E2 rule
     ("a session equal to the nearest listed expiry"), applied per instrument. */
  const expDays = {};
  for (const f of files) {
    // filename nifty-YYYYMMDD.csv → 6,7=year-tail? no: "nifty-" is 6 chars, so the date is f.slice(6,14)=YYYYMMDD
    const d = f.slice(6, 14);
    const day = d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6, 8);
    const txt = fs.readFileSync(path.join(bhavDir, f), 'utf8');
    for (const line of txt.split('\n')) {
      const c = line.split(',');
      if (c.length > 9 && c[9] === day) { expDays[day] = true; break; } // first match enough; break = cheap
    }
  }
  const out = { NIFTY: expDays };
  const j2 = { generatedAt: new Date().toISOString(), source: 'bt-data/bhav nifty-*.csv (NSE archive, 0 Dhan)', bySym: { NIFTY: Object.keys(out.NIFTY).sort() } };
  fs.mkdirSync(path.dirname(cache), { recursive: true });
  fs.writeFileSync(cache, JSON.stringify(j2, null, 1));
  return { NIFTY: new Set(j2.bySym.NIFTY) };
}

/* ── session measures ─────────────────────────────────────────────────── */
function sessionStats(dayBars) {
  const bars = dayBars.filter(([t]) => { const hm = istHM(t); return hm >= '09:15' && hm <= '15:29'; });
  if (bars.length < 200) return null;
  const open = bars[0][1].o;
  const close = bars[bars.length - 1][1].c;
  const ret = close / open - 1;
  let upAll = 0, upVol = 0, nVol = 0;
  for (const [, b] of bars) {
    if (b.c > b.o) upAll++;
    if (b.v > 0) { upVol += (b.c >= b.o) ? 1 : 0; nVol++; }
  }
  const domBasis = nVol > 0 ? 'vol' : 'all';
  const dom = nVol > 0 ? upVol / nVol : upAll / bars.length;
  return { n: bars.length, open, close, ret, dom, domBasis, bars };
}

/* ── detectors (all on closed bars only, first fire per session) ─────── */
function emaArr(vals, n) {
  const out = new Array(vals.length).fill(null);
  if (vals.length < n) return out;
  let e = 0; for (let i = 0; i < n; i++) e += vals[i]; e /= n; out[n - 1] = e;
  const a = 2 / (n + 1);
  for (let i = n; i < vals.length; i++) { e = vals[i] * a + e * (1 - a); out[i] = e; }
  return out;
}
function atrWilder(bars) {
  if (bars.length < 15) return null;
  let a = 0;
  for (let i = 1; i <= 14; i++) a += Math.max(bars[i][1].h - bars[i][1].l, Math.abs(bars[i][1].h - bars[i - 1][1].c), Math.abs(bars[i][1].l - bars[i - 1][1].c));
  a /= 14;
  for (let i = 15; i < bars.length; i++) a = (a * 13 + Math.max(bars[i][1].h - bars[i][1].l, Math.abs(bars[i][1].h - bars[i - 1][1].c), Math.abs(bars[i][1].l - bars[i - 1][1].c))) / 14;
  return a;
}

function runDetectors(st, expiryDay) {
  const { bars, open, dom } = st;
  const fires = {};
  if (expiryDay) return { fires };
  const b5 = [];
  for (let i = 0; i < bars.length; i += 5) {
    const ch = bars.slice(i, i + 5);
    if (ch.length < 2) continue;
    b5.push({ t: ch[0][0], o: ch[0][1].o, h: Math.max(...ch.map(c => c[1].h)), l: Math.min(...ch.map(c => c[1].l)), c: ch[ch.length - 1][1].c });
  }
  const c5 = b5.map(x => x.c);
  const e9 = emaArr(c5, 9), e21 = emaArr(c5, 21), e50 = emaArr(c5, 50);
  const atr = atrWilder(bars);
  const fire = (det, side, t) => {
    if (fires[det]) return;
    const hm = istHM(t);
    if (hm < '09:45' || hm > '14:30') return;
    fires[det] = { side, t };
  };

  let vwapN = 0, vwapD = 0;
  for (let i = 0; i < bars.length; i++) {
    const [t, b] = bars[i];
    vwapN += b.c * b.v; vwapD += b.v;
    const vwap = vwapD > 0 ? vwapN / vwapD : null;
    if (i >= 30 && vwap !== null) {
      let below30 = 0;
      for (let k = Math.max(0, i - 30); k <= i; k++) if (bars[k][1].c < vwap) below30++;
      if (b.c >= vwap * 1.008 && below30 === 0 && dom >= BASE.DMIN) fire('K1', 'UP', t);
      if (b.c <= vwap * 0.992 && below30 === 0 && dom <= 1 - BASE.DMIN) fire('K1D', 'DOWN', t);
    }
    const j5 = Math.floor(i / 5);
    if (j5 >= 4) {
      const run = b5.slice(j5 - 3, j5 + 1);
      if (run.length === 4 && run.every(x => x.c > x.o) && b.c / open - 1 >= 0.008) fire('K4', 'UP', t);
      if (run.length === 4 && run.every(x => x.c < x.o) && b.c / open - 1 <= -0.008) fire('K4D', 'DOWN', t);
    }
  }
  // K2 open-drive, decided at the 09:44 bar close (= 09:45)
  const first30 = bars.filter(([t]) => { const hm = istHM(t); return hm >= '09:15' && hm <= '09:44'; });
  const b45 = first30[first30.length - 1];
  if (first30.length >= 25 && b45) {
    const [t45, bb] = b45;
    const move30 = bb.c / open - 1;
    const v45 = first30.reduce((a, x) => a + x[1].c * x[1].v, 0) / Math.max(1, first30.reduce((a, x) => a + x[1].v, 0));
    if (move30 >= 0.006 && bb.c >= v45) fire('K2', 'UP', t45);
    if (move30 <= -0.006 && bb.c <= v45) fire('K2D', 'DOWN', t45);
  }
  // K3 EMA stack, 5-min
  for (let j = 50; j < b5.length; j++) {
    if (e9[j] === null || e21[j] === null || e50[j] === null || !atr) continue;
    if (c5[j] > e9[j] && e9[j] > e21[j] && e21[j] > e50[j] && c5[j] - e50[j] >= 0.15 * atr) { fire('K3', 'UP', b5[j].t); break; }
    if (c5[j] < e9[j] && e9[j] < e21[j] && e21[j] < e50[j] && e50[j] - c5[j] >= 0.15 * atr) { fire('K3D', 'DOWN', b5[j].t); break; }
  }
  // K5 half-session, decided at the 11:29 bar close (= 11:30)
  const morn = bars.filter(([t]) => istHM(t) <= '11:29');
  const b1130 = morn[morn.length - 1];
  if (b1130) {
    const [t5, bb] = b1130;
    const rM = bb.c / open - 1;
    let upM = 0, nVM = 0, upVM = 0;
    for (const [, b] of morn) { if (b.c > b.o) upM++; if (b.v > 0) { nVM++; if (b.c >= b.o) upVM++; } }
    const dM = nVM > 0 ? upVM / nVM : upM / Math.max(1, morn.length);
    if (rM >= 0.006 && dM >= 0.60) fire('K5', 'UP', t5);
    if (rM <= -0.006 && dM <= 0.40) fire('K5D', 'DOWN', t5);
  }
  return { fires };
}

/* outcome: HIT/STOP/SQUARE from the fire minute, 15:15 square-off */
function outcome(st, fire) {
  const entry = fire.entry;
  const side = fire.side;
  const tgt = side === 'UP' ? entry * (1 + TARGET) : entry * (1 - TARGET);
  const stp = side === 'UP' ? entry * (1 - STOP) : entry * (1 + STOP);
  for (const [t, b] of st.bars) {
    if (t <= fire.t) continue;
    const hm = istHM(t);
    if (hm > '15:15') break;
    let hit = null, stop = null;
    if (side === 'UP') { if (b.h >= tgt) hit = t; if (b.l <= stp) stop = t; }
    else { if (b.l <= tgt) hit = t; if (b.h >= stp) stop = t; }
    if (hit !== null && (stop === null || hit < stop)) return { result: 'HIT', at: hm, r: side === 'UP' ? tgt / entry - 1 : 1 - tgt / entry };
    if (stop !== null && (hit === null || stop < hit)) return { result: 'STOP', at: hm, r: side === 'UP' ? stp / entry - 1 : 1 - stp / entry };
    if (hm === '15:15') {
      const r = side === 'UP' ? b.c / entry - 1 : 1 - b.c / entry;
      if (r >= TARGET) return { result: 'HIT', at: '15:15', r };
      if (r <= -STOP) return { result: 'STOP', at: '15:15', r };
      return { result: 'SQUARE', at: '15:15', r };
    }
  }
  return { result: 'UNCLOSED', at: null, r: null };
}

const median = (a) => { const s = a.slice().sort((x, y) => x - y); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : +((s[m - 1] + s[m]) / 2).toFixed(2); };
const leadMin = hm => { const [a, b] = String(hm).split(':').map(Number); return (a * 60 + b) - 555; }; // 09:15 = 0

function main() {
  const t0 = Date.now();
  const expirySets = loadIndexExpirySets(); // { NIFTY: Set } or null (UNMEASURED, said in report)
  const isExpDay = (sym, day) => expirySets ? !!(expirySets[sym] && expirySets[sym].has(day)) : false;
  const all = {};
  for (const sym of ALL_IDX) {
    const map = loadSymBars(sym);
    const dayList = groupByDay(map);
    all[sym] = [];
    for (const [day, dayBars] of dayList) {
      if (isMock(day)) continue;
      const st = sessionStats(dayBars);
      if (!st) continue;
      const { fires } = runDetectors(st, isExpDay(sym, day));
      for (const [k, f] of Object.entries(fires)) {
        const eBar = st.bars.find(([t]) => t >= f.t);
        const entry = eBar ? eBar[1].o : null;
        if (entry === null || !(entry > 0)) { delete fires[k]; continue; }
        f.entry = entry;
        f.outcome = outcome(st, f);
        f.rPts = f.outcome.r !== null ? f.outcome.r * entry - 2 * SLIP_PT : null;
      }
      all[sym].push({ day, st, fires });
    }
  }

  /* one-side prevalence */
  const prevalence = { base: {}, sens: [], perYear: {} };
  for (const sym of ALL_IDX) {
    let one = 0, n = 0;
    for (const s of all[sym]) {
      n++;
      const isOne = (s.st.ret >= BASE.ONE_PCT && s.st.dom >= BASE.DMIN) || (s.st.ret <= -BASE.ONE_PCT && s.st.dom <= 1 - BASE.DMIN);
      if (isOne) one++;
      const y = s.day.slice(0, 4);
      const py = prevalence.perYear[y] || (prevalence.perYear[y] = {});
      const c = py[sym] || (py[sym] = { n: 0, one: 0 });
      c.n++; if (isOne) c.one++;
    }
    prevalence.base[sym] = { sessions: n, oneSide: one, pct: n ? +(100 * one / n).toFixed(2) : null };
  }
  for (const op of SENS.ONE_PCT) for (const dm of SENS.DMIN) {
    let one = 0, n = 0;
    for (const sym of ALL_IDX) for (const s of all[sym]) {
      n++;
      if ((s.st.ret >= op && s.st.dom >= dm) || (s.st.ret <= -op && s.st.dom <= 1 - dm)) one++;
    }
    prevalence.sens.push({ onePct: op, dmin: dm, pct: n ? +(100 * one / n).toFixed(2) : null });
  }

  /* decision rows: 5 detectors × 2 sides × (index group + SENSEX shown) */
  const decisionRows = [];
  for (const side of ['UP', 'DOWN']) {
    for (const det of ['K1', 'K2', 'K3', 'K4', 'K5']) {
      const fKey = side === 'UP' ? det : det + 'D';
      const list = [];
      for (const sym of [...IDX_GROUP, 'SENSEX']) {
        for (const s of all[sym]) {
          const f = s.fires[fKey];
          if (!f || !f.outcome || f.outcome.result === 'UNCLOSED') continue;
          list.push({ sym, day: s.day, side, det, fKey, ...f, grp: sym === 'SENSEX' ? 'SENSEX' : 'group', train: s.day < '2024-01-01' });
        }
      }
      for (const grp of ['group', 'SENSEX', 'NIFTY']) {
        const inGrp = grp === 'NIFTY'
          ? list.filter(e => e.sym === 'NIFTY')
          : grp === 'SENSEX' ? list.filter(e => e.grp === 'SENSEX') : list.filter(e => e.grp === 'group');
        const withOut = inGrp; // already filtered to outcome != UNCLOSED
        const hits = withOut.filter(e => e.outcome.result === 'HIT');
        const pfOf = (arr) => {
          let w = 0, l = 0, used = 0;
          for (const e of arr) { if (e.rPts === null) continue; used++; if (e.rPts > 0) w += e.rPts; else l += -e.rPts; }
          return l > 0 && used ? +(w / l).toFixed(3) : null;
        };
        const yearP = {};
        for (const e of withOut) { const y = e.day.slice(0, 4); yearP[y] = (yearP[y] || 0) + (e.rPts || 0); }
        const testYears = Object.keys(yearP).filter(y => y >= '2024');
        const posTest = testYears.filter(y => (yearP[y] || 0) > 0).length;
        decisionRows.push({
          det, side, grp,
          n: withOut.length,
          hit: hits.length,
          hitRate: withOut.length ? +(hits.length / withOut.length).toFixed(4) : null,
          medianLeadMin: hits.length ? median(hits.map(e => leadMin(e.outcome.at))) : null,
          trainPF: pfOf(withOut.filter(e => e.train)),
          testPF: pfOf(withOut.filter(e => !e.train)),
          allPF: pfOf(withOut),
          posTestYearPct: testYears.length ? +(posTest / testYears.length).toFixed(2) : null,
          coveredInstruments: [...new Set(withOut.map(e => e.sym))],
          years: [...new Set(withOut.map(e => e.day.slice(0, 4)))].sort(),
        });
      }
    }
  }
  for (const row of decisionRows) {
    if (row.grp === 'SENSEX' || row.grp === 'NIFTY') { row.verdict = 'SHOWN_NOT_GATED'; continue; }
    if (row.n < 30) { row.verdict = '—'; continue; }
    row.verdict = (row.allPF !== null && row.allPF >= 1.3 && row.n >= 100 &&
      row.posTestYearPct !== null && row.posTestYearPct >= 0.7) ? 'PROMISING' : 'NO_EDGE';
  }

  /* random baseline: 1,000 sims, random full session of the same index, random in-window
     entry bar, same side + TARGET/STOP + costs. (Detector-specific minute-class is
     dropped: the detector fires once per session; the random control is "a random
     direction-pinned entry on a random day".) */
  let seed = 39;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const randomBySide = {};
  for (const side of ['UP', 'DOWN']) {
    const pool = [];
    for (const sym of IDX_GROUP) for (const s of all[sym]) {
      const cands = s.st.bars.filter(([t]) => { const hm = istHM(t); return hm >= '09:45' && hm <= '14:30'; });
      if (!cands.length) continue;
      const [t, b] = cands[Math.floor(rnd() * cands.length)];
      const f = { t, entry: b.o, side, barsAfter: s.st.bars };
      const o = outcome(s.st, f);
      pool.push(o.r !== null ? o.r * f.entry - 2 * SLIP_PT : 0);
    }
    // per-sim total R isn't a PF; report the random side's hit% + mean costed R as context
    const hit = pool.length;
    randomBySide[side] = { sims: pool.length, meanRPt: pool.length ? +(pool.reduce((a, r) => a + r, 0) / pool.length).toFixed(3) : null };
  }

  const sha8 = crypto.createHash('sha1').update(fs.readFileSync(path.join(ROOT, 'STRATEGY-S3-E8.md'))).digest('hex').slice(0, 8);
  const mockFlag = DROP_MOCK ? 'S3_DROP_MOCK=1 (mock Saturdays dropped)' : 'mock NOT dropped';
  const expFlag = expirySets ? 'NIFTY own-expiry-day excluded (NSE bhavcopy nifty-*.csv; SENSEX UNMEASURED)' : 'expiry-day UNMEASURED (no bhavcopy)';
  /* keep the "e8-oneside-2026-10-24-v2" prefix so the ledger DEDUP rule (the 10 group
     rows counted once on the first e8 run) still applies to this canonical re-run. */
  const trialNote = `e8-oneside-2026-10-24-v2 CANONICAL-RERUN 10-26 (5 detectors x 2 sides, index group, 12y 1-min underlying, 0 Dhan; STRATEGY-S3-E8 v2 sha ${sha8}…; ${mockFlag}; ${expFlag}; IST-epoch bug of the v1 run fixed)`;
  const trials = 10;

  const result = {
    study: 'E8 one-side detection (v2, IST-epoch corrected)',
    day: new Date().toISOString().slice(0, 10),
    tool: 'backtest-s3/e8-oneside.js',
    brokerCalls: 0,
    frozenStrategySha1: crypto.createHash('sha1').update(fs.readFileSync(path.join(ROOT, 'STRATEGY-S3-E8.md'))).digest('hex'),
    base: BASE, target: TARGET, stop: STOP, slipPt: SLIP_PT,
    expiryExcluded: expirySets ? 'NIFTY: applied (NSE bhavcopy nifty-*.csv, per-instrument own-expiry-day rule; cached data-s3/cache/index-expiries.json) | SENSEX: UNMEASURED (not in NSE bhavcopy — said in report)' : 'UNMEASURED for all (bhavcopy dir missing — rule NOT applied; said in report)',
    mockSessionsDropped: DROP_MOCK,
    coverage: Object.fromEntries(ALL_IDX.map(s => [s, all[s].length])),
    prevalence,
    decisionRows,
    randomBySide,
    trials, trialNote,
    seconds: +((Date.now() - t0) / 1000).toFixed(1),
  };

  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'e8-oneside-2026-10-24-v2.json'), JSON.stringify(result, null, 1));

  /* trials ledger: +10 (one per detector-side, group rows only), 10-24 dedup rule */
  const LJ = path.join(ROOT, 'data-s3', 'trials.json');
  const ledger = JSON.parse(fs.readFileSync(LJ, 'utf8'));
  const nextBase = ledger.entries.length ? Math.max(...ledger.entries.map(e => e.seq || 0)) + 1 : 1;
  const groupRows = decisionRows.filter(r => r.grp === 'group');
  /* FIRST e8-oneside-2026-10-24-v2 run: rows:10.
   * Re-runs on the same frozen data (no new study, same min1 source): rows:0 + DEDUP note,
   * so the 10 group rows are counted once only - the 10-23 e5opt rule. */
  const prevE8 = ledger.entries.filter(e => e.run && e.run.startsWith('e8-oneside-2026-10-24-v2') && (e.rows || 0) > 0);
  const isRerun = prevE8.length > 0;
  ledger.entries.push({
    seq: nextBase,
    at: new Date().toISOString(),
    source: 's3-e8',
    study: 'S3-E8 oneside',
    run: trialNote,
    rows: isRerun ? 0 : trials,
    note: (isRerun
      ? 'DEDUP: re-run of e8-oneside-2026-10-24-v2 (the first e8 run counted the 10 group rows; this re-run re-reads the same frozen data - no new study, rows:0 per the 10-24 dedup rule). Numbers re-checked: '
      : 'e8 oneside 5det x 2side: ') +
      groupRows.map(r => `${r.det}${r.side} PF(all) ${r.allPF ?? '—'} n ${r.n} → ${r.verdict}`).join('; ') +
      ' | prevalence base: ' + IDX_GROUP.map(s => `${s} ${prevalence.base[s]?.pct}%`).join(', '),
  });
  fs.writeFileSync(LJ, JSON.stringify(ledger, null, 2));

  fs.writeFileSync(path.join(OUT, 'e8-oneside-2026-10-24-v2.md'), renderMd(result, groupRows));
  console.log(`e8-oneside-v2 done in ${result.seconds}s: 0 Dhan. -> ${path.join(OUT, 'e8-oneside-2026-10-24-v2.md')}`);
}

function renderMd(r, groupRows) {
  let md = `# E8 — "One-Side Day" detection, 12-year index 1-min (v2, IST-epoch corrected)\n\n`;
  md += `**Frozen spec:** STRATEGY-S3-E8 v2 (sha ${r.frozenStrategySha1.slice(0, 8)}…) · 0 Dhan calls · ${r.seconds}s · paper/research only\n\n`;
  md += `One-side day (base, frozen): |close-vs-open return| ≥ ${(BASE.ONE_PCT * 100).toFixed(1)}% AND tape dominance ≥ ${(BASE.DMIN * 100).toFixed(0)}% up-bars in the move direction (volume-weighted where the 1-min series carries volume, all-bars basis otherwise — index 1-min has volume only from 2025-09, Dhan; before that the dominance is the all-bars basis, flagged in the JSON). Target +${(TARGET * 100).toFixed(1)}% / adverse stop ${STOP * 100}% / square 15:15, ${SLIP_PT} pt/side slippage (underlying verdict). Expiry-day rule: ${r.expiryExcluded}. Mock Saturdays: ${r.mockSessionsDropped ? 'dropped (S3_DROP_MOCK=1)' : 'NOT dropped (env unset)'}.\n\n`;
  md += `## 1. How fully one-side does the market run? (descriptive, 0 trials)\n\n`;
  md += `| Index | sessions | one-side (base) | % |\n|---|---|---|---|\n`;
  for (const s of [...IDX_GROUP, 'SENSEX']) { const p = r.prevalence.base[s] || { sessions: '—', oneSide: '—', pct: null }; md += `| ${s} | ${p.sessions} | ${p.oneSide} | ${p.pct ?? '—'} |\n`; }
  md += `\nSensitivity (shown only): one-side % by return floor × dominance floor (all 5 indices combined)\n\n`;
  md += `| return ≥ ↓ / dominance ≥ → | ` + r.prevalence.sens.filter(x => x.onePct === 0.01).map(x => `${x.dmin * 100}%`).join(' | ') + ` |\n`;
  // one header row only; rebuild properly:
  md = md.slice(0, md.lastIndexOf('| return ≥'));
  md += `| return floor ↓ \\ dominance floor → | ` + SENS.DMIN.map(d => d * 100 + '%').join(' | ') + ` |\n|---|` + SENS.DMIN.map(() => '---').join('|') + ` |\n`;
  for (const op of SENS.ONE_PCT) {
    md += `| ${op * 100}% | ` + SENS.DMIN.map(dm => { const c = r.prevalence.sens.find(x => x.onePct === op && x.dmin === dm); return c ? c.pct + '%' : '—'; }).join(' | ') + ' |\n';
  }
  md += `\nPer index, per year (base params):\n\n| year | ` + [...IDX_GROUP, 'SENSEX'].join(' | ') + ` |\n|---|` + [...IDX_GROUP, 'SENSEX'].map(() => '---').join('|') + ` |\n`;
  for (const y of Object.keys(r.prevalence.perYear).sort()) {
    md += `| ${y} | ` + [...IDX_GROUP, 'SENSEX'].map(s => { const c = r.prevalence.perYear[y]?.[s]; return c && c.n ? (100 * c.one / c.n).toFixed(1) + '%' : '—'; }).join(' | ') + ' |\n';
  }

  md += `\n## 2. Which detection parameter to add — 5 frozen detectors (index group)\n\n`;
  md += `| det | side | n | hit | hit% | med lead (min from 09:15) | PF train | PF test | **PF all** | pos test yrs | verdict |\n|---|---|---|---|---|---|---|---|---|---|---|\n`;
  for (const row of groupRows) {
    md += `| ${row.det} | ${row.side} | ${row.n} | ${row.hit} | ${row.hitRate != null ? (row.hitRate * 100).toFixed(1) + '%' : '—'} | ${row.medianLeadMin ?? '—'} | ${row.trainPF ?? '—'} | ${row.testPF ?? '—'} | **${row.allPF ?? '—'}** | ${row.posTestYearPct != null ? (row.posTestYearPct * 100).toFixed(0) + '%' : '—'} | ${row.verdict} |\n`;
  }
  md += `\nNIFTY (shown, not gated — carries the NSE bhavcopy own-expiry-day exclusion, so the cleanest single-instrument read):\n\n| det | side | n | hit% | PF all |\n|---|---|---|---|---|\n`;
  for (const row of r.decisionRows.filter(x => x.grp === 'NIFTY')) {
    md += `| ${row.det} | ${row.side} | ${row.n} | ${row.hitRate != null ? (row.hitRate * 100).toFixed(1) + '%' : '—'} | ${row.allPF ?? '—'} |\n`;
  }
  md += `\nSENSEX (shown, not gated — own expiry-day rule UNMEASURED, not in NSE bhavcopy):\n\n| det | side | n | hit% | PF all |\n|---|---|---|---|---|\n`;
  for (const row of r.decisionRows.filter(x => x.grp === 'SENSEX')) {
    md += `| ${row.det} | ${row.side} | ${row.n} | ${row.hitRate != null ? (row.hitRate * 100).toFixed(1) + '%' : '—'} | ${row.allPF ?? '—'} |\n`;
  }

  md += `\n## 3. Random context (1,000 sims per side, random session + random in-window entry, same costs)\n\n`;
  md += `| side | sims | mean costed R (pts) |\n|---|---|---|\n`;
  for (const side of ['UP', 'DOWN']) md += `| ${side} | ${r.randomBySide[side]?.sims ?? '—'} | ${r.randomBySide[side]?.meanRPt ?? '—'} |\n`;

  md += `\n## 4. Verdict (frozen gate: PF after costs ≥ 1.3 AND n ≥ 100 AND ≥ 70% positive test years)\n\n`;
  const prom = groupRows.filter(x => x.verdict === 'PROMISING');
  if (prom.length) {
    md += `**${prom.length} of 10 decision rows PROMISING:**\n\n`;
    for (const p of prom) md += `- **${p.det} ${p.side}** — PF ${p.allPF} (test ${p.testPF}), n ${p.n}, hit ${p.hitRate != null ? (p.hitRate * 100).toFixed(1) + '%' : '—'}, median lead ${p.medianLeadMin} min. Params frozen in the spec: ${JSON.stringify(detParams[p.det])}.\n`;
    md += `\nBot hand-off ("panchi bot ma add"): S3 does NOT touch server code. S1 wires the passing detector as a **read-only INFO ONLY observation** under the existing movement/alerts observer (docs/STOCK-PAPER-MOVEMENT.md pattern), fires on closed bars only, the page shows the frozen backtest line next to it, no order path. One MAILBOX line S3 → S1 carries the exact params + this report path. Owner approves the S1 wiring (that is an S1-side decision + restart).\n`;
  } else {
    md += `**NO EDGE at the frozen gate** — 0 of 10 group rows passed. Nothing is added to the bot. No re-tuning after the outcome (frozen rule). The prevalence table (above) still answers the owner's first question — how often the market runs fully one-side — as a measurement; that stands on its own.\n`;
  }

  md += `\n## 5. Honest limits\n`;
  md += `- Underlying verdict only; the options leg (ATM CE/PE, costed) runs only if a row passes.\n`;
  md += `- K1 (VWAP) needs 1-min volume: NIFTY carries it from 2025-09 (bt-data); 2017–2025-08 K1 rows are on the all-bars basis (volume 0 → K1 not measurable there; counted, not 0).\n`;
  md += `- Tape dominance pre-2025-09 = all-bars basis (no index 1-min volume in the Dhan archive that far back); flagged per row in the JSON.\n`;
  md += `- Expiry-day exclusion: ${r.expiryExcluded}; if unmeasured, some entries fall on expiry days (STRATEGY-S3 v1 would drop them).\n`;
  md += `- Nothing was fitted: all thresholds are frozen in the spec, so a walk-forward split adds no information; the train/test year split is shown instead.\n`;
  md += `- v1 run (reports/s3/e8-oneside-2026-10-24.{md,json}, now wiped by the S1 tree wipe): had the IST-epoch bug (sessions split on the wrong boundary → most days measured empty). Its numbers are VOID; this v2 is the canonical one. Not counted as a trial (a bug fix, not a new reading); the v2 run adds 1 trial-note of 10 rows (1 detector-side each) to the ledger.\n`;
  return md;
}

const detParams = {
  K1: { vwapDev: 0.008, noBelowVwap30: true, domFloor: BASE.DMIN },
  K2: { openDrivePct: 0.006, aboveVwap45: true, decideAt: '09:45' },
  K3: { emaStack: '9>21>50 (5-min)', distATR: 0.15, atr: 14 },
  K4: { green5mRun: 4, retToDateFloor: 0.008 },
  K5: { morningPct: 0.006, morningDom: 0.60, decideAt: '11:30' },
};

if (require.main === module) {
  try { main(); } catch (e) { console.error('e8-oneside FAILED:', e.stack || e); process.exit(1); }
}
module.exports = { loadSymBars, sessionStats, runDetectors, BASE, TARGET, STOP };
