'use strict';
/**
 * oi-mismatch — OI vs price divergences, nine types, each scored 1-10 from z-scores of the symbol's
 * OWN recent changes (docs/204-OI-PRICE-MISMATCH.md). Feeds alerts-engine rule #7.
 *
 * DESCRIPTIVE, NOT PREDICTIVE. The repository already measured OI build-up rules: the OI panel's
 * scorecard (20 sessions, 2,281 calls) is BELOW simply following the market (−2.71 pts in repo memory,
 * −2.95 pts in data/oi-panel/scorecard.json as read 2026-10-09). So every detection here is logged with
 * the price 15 / 30 / 60 min later and at the close (mismatch-outcomes-<day>.jsonl) and a type is
 * "unmeasured" until it has n ≥ 30 known 60-minute outcomes.
 *
 * INPUTS (all already recorded by the bot; this module calls no broker and no network):
 *   chain  index option chains (NIFTY, BANKNIFTY, SENSEX) polled by alerts-engine every minute:
 *          spot + OI per strike. No index futures OI exists in the bot, so "total OI" is the
 *          option OI of the polled strikes.
 *   sweep  data/stock-options/<day>.jsonl — the 210-stock chain sweep. MEASURED cadence per symbol:
 *          14.0 min (2026-09-24), 40.9-42.2 min median (2026-10-01, 10-06, 10-08). A stock's window
 *          is therefore its previous sweep, not 15 min; the real window is on every alert.
 *   oiu    NSE "OI spurts – underlyings" (futures + options combined, ~3-min refresh) as fetched by
 *          alerts-engine: price + total OI, a true 15-min window. Used for stock types 3, 4, 5.
 *
 * POINT IN TIME. A decision at time t uses only snapshots with at ≤ t, and z-scores only baseline
 * samples stamped strictly before the newer snapshot. A future snapshot is ignored.
 * MISSING DATA → no alert, and the reason is counted (status().skips).
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { dataPath } = require('./data-paths.js');

const IST = 5.5 * 3600e3;
const OPEN = 9 * 60 + 15, CLOSE = 15 * 60 + 30;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const ymd = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const minIST = (ms) => { const d = new Date(ms + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const hmOf = (ms) => hm(minIST(ms));
const dayStart = (day) => Date.parse(day + 'T00:00:00Z') - IST;
const r2 = (v) => (isNum(v) ? Math.round(v * 100) / 100 : null);
const r3 = (v) => (isNum(v) ? Math.round(v * 1000) / 1000 : null);
const num = (v) => (v === null || v === undefined || v === '' ? null : (isNum(Number(v)) ? Number(v) : null));
const INDICES = new Set(['NIFTY', 'BANKNIFTY', 'SENSEX', 'FINNIFTY', 'MIDCPNIFTY', 'BANKEX']);

/* ── the defaults (alerts-engine rule #7 settings override the first four) ──────────────────── */
const DEFAULTS = {
  minStrength: 7,          // owner's spec
  lookbackMin: 15,         // the window
  zMin: 1,                 // each leg must be at least 1 σ of the symbol's own history, in the right direction
  minHist: 20,             // baseline samples needed per (symbol, metric) before any strength is computed
  slackMin: 2,             // "then" may be up to 2 min younger than lookback (a 14-min sweep counts as 15)
  maxGapMin: { chain: 20, sweep: 50, oiu: 20 },   // older "then" → no alert ("no earlier snapshot within window")
  freshMin: { chain: 3, sweep: 10, oiu: 7 },      // "now" older than this at decision time → stale, no alert
  flatZ: 0.5,              // type 5: |z of the price change| below this = "flat"
  scale: 2.5,              // strength = clamp(round(scale × geometric mean of the legs' z), 1, 10): 7 ⇔ z ≈ 2.6
  zoneStrikes: 3,          // CE zone = the 3 nearest strikes at/above spot; PE zone = 3 at/below
  baselineCap: 300,        // samples kept per (symbol, metric)
  horizons: [15, 30, 60],  // outcome horizons in minutes, plus the close
  outcomeTolMin: 10,       // a horizon price is the first price seen in [alert + h, alert + h + tol]
  minScoreN: 30,           // hit-rate shown, and "unmeasured" dropped, from n ≥ 30 (60-min horizon)
  dedupeMin: 15,
};
/* the smallest σ used in a z-score — guards a near-constant history from producing z = 1e6 */
const SD_FLOOR = { dP: 0.02, dCEz: 0.2, dPEz: 0.2, dOI: 0.1, dPCR: 0.003, dMP: 0.5, dCEW: 0.5, dPEW: 0.5 };
const METRICS = Object.keys(SD_FLOOR);
const SCALED = new Set(['dP', 'dCEz', 'dPEz', 'dOI', 'dPCR']);   // normalised to a 15-min equivalent by √(15/gap)

/* ── THE NINE TYPES ──────────────────────────────────────────────────────────────────────────────
   legs: [metric, direction]. A leg passes when sign(raw) = direction AND direction × z ≥ zMin.
   expect: the direction the classic reading implies for the price (−1 fade of the move, +1, 0 none).
   Each "variant" is one alternative set of legs (types 8 and 9 have a rally and a fall variant).   */
const TYPES = [
  { n: 1, id: 'callWritingRally', name: 'CALL writing into a rally', short: 'CE OI ↑ above spot while price ↑',
    variants: [[['dP', +1], ['dCEz', +1]]], expect: -1,
    read: 'call writers add above the price as it rises — the classic "resistance" reading',
    gu: 'ભાવ વધ્યો અને સાથે ઉપરના સ્ટ્રાઇક પર CALL OI વધ્યું — ઉપર વેચનારા (resistance) ઊભા છે.' },
  { n: 2, id: 'putWritingFall', name: 'PUT writing into a fall', short: 'PE OI ↑ below spot while price ↓',
    variants: [[['dP', -1], ['dPEz', +1]]], expect: +1,
    read: 'put writers add below the price as it falls — the classic "support" reading',
    gu: 'ભાવ ઘટ્યો અને સાથે નીચેના સ્ટ્રાઇક પર PUT OI વધ્યું — નીચે ટેકો (support) બને છે.' },
  { n: 3, id: 'shortCovering', name: 'Short covering (rally on falling OI)', short: 'price ↑ while total OI ↓',
    variants: [[['dP', +1], ['dOI', -1]]], expect: -1, usesTotal: true,
    read: 'the rise is positions closing, not new buying — the classic "weak rally" reading',
    gu: 'ભાવ વધ્યો પણ કુલ OI ઘટ્યું — નવી ખરીદી નહીં, શોર્ટ કવરિંગ; તેજી નબળી ગણાય.' },
  { n: 4, id: 'longUnwinding', name: 'Long unwinding (fall on falling OI)', short: 'price ↓ while total OI ↓',
    variants: [[['dP', -1], ['dOI', -1]]], expect: +1, usesTotal: true,
    read: 'the fall is longs closing, not new selling — the classic "weak fall" reading',
    gu: 'ભાવ ઘટ્યો અને કુલ OI પણ ઘટ્યું — લોંગ પોઝિશન છૂટે છે, નવું વેચાણ નહીં; મંદી નબળી ગણાય.' },
  { n: 5, id: 'silentBuildup', name: 'Silent OI build-up (price flat)', short: 'total OI ↑ while price flat',
    variants: [[['dOI', +1]]], flat: 'dP', expect: 0, usesTotal: true,
    read: 'positions are being built without the price moving — direction unknown',
    gu: 'ભાવ સ્થિર પણ કુલ OI અસામાન્ય રીતે વધ્યું — કોઈ પોઝિશન બનાવે છે; દિશા ખબર નથી.' },
  { n: 6, id: 'supportLeaving', name: 'Support leaving (PUT OI unwinding into a rally)', short: 'PE OI ↓ below spot while price ↑',
    variants: [[['dP', +1], ['dPEz', -1]]], expect: -1,
    read: 'put writers below the price close as it rises — the rally loses its floor',
    gu: 'ભાવ વધ્યો પણ નીચેના સ્ટ્રાઇકનું PUT OI ઘટ્યું — તેજી નીચેથી ટેકો ગુમાવે છે.' },
  { n: 7, id: 'resistanceLeaving', name: 'Resistance leaving (CALL OI unwinding into a fall)', short: 'CE OI ↓ above spot while price ↓',
    variants: [[['dP', -1], ['dCEz', -1]]], expect: +1,
    read: 'call writers above the price close as it falls — the fall loses its ceiling',
    gu: 'ભાવ ઘટ્યો પણ ઉપરના સ્ટ્રાઇકનું CALL OI ઘટ્યું — મંદી ઉપરથી દબાણ ગુમાવે છે.' },
  { n: 8, id: 'pcrAgainstPrice', name: 'PCR moving against price', short: 'PCR ↓ while price ↑, or PCR ↑ while price ↓',
    variants: [[['dP', +1], ['dPCR', -1]], [['dP', -1], ['dPCR', +1]]], expect: -1,
    read: 'the put/call OI ratio moves the other way to the price — writers do not follow the move',
    gu: 'ભાવ એક દિશામાં અને PCR ઉલટી દિશામાં — ઓપ્શન લખનારા ભાવની ચાલ સાથે સહમત નથી.' },
  { n: 9, id: 'wallAgainstPrice', name: 'Max pain / OI wall moving against price', short: 'max pain or wall shifts the other way to the price',
    variants: [[['dP', +1], ['dMP', -1]], [['dP', +1], ['dCEW', -1]], [['dP', -1], ['dMP', +1]], [['dP', -1], ['dPEW', +1]]], expect: -1,
    read: 'max pain, or the biggest CALL wall above / PUT wall below, moves opposite to the price',
    gu: 'ભાવ એક દિશામાં અને મેક્સ પેઇન / OI દીવાલ ઉલટી દિશામાં ખસી.' },
];
const TYPE = Object.fromEntries(TYPES.map((t) => [t.n, t]));
const LABEL = { dP: 'Price', dCEz: 'CE OI above spot', dPEz: 'PE OI below spot', dOI: 'Total OI', dPCR: 'PCR', dMP: 'Max pain', dCEW: 'CE wall', dPEW: 'PE wall' };
const UNIT = { dP: '%', dCEz: '%', dPEz: '%', dOI: '%', dPCR: '', dMP: ' strikes', dCEW: ' strikes', dPEW: ' strikes' };

/* ════════════════════════════════════════════════════════════════════════════════════════════════
   1. PURE FUNCTIONS — a snapshot, the deltas between two snapshots, z, strength, the nine types
   ════════════════════════════════════════════════════════════════════════════════════════════════ */

/** a stock-options archive line (compact, strikes in strikeCols order) → snapshot, or null */
const ARCHIVE_COLS = ['k', 'ceLtp', 'ceOi', 'cePrevOi', 'ceVol', 'ceIv', 'peLtp', 'peOi', 'pePrevOi', 'peVol', 'peIv'];
function snapFromSweep(rec) {
  if (!rec || !rec.ok || !rec.symbol || !isNum(Number(rec.at))) return null;
  const spot = rec.ind && rec.ind.spot ? num(rec.ind.spot.v) : null;
  if (!(spot > 0)) return null;
  const cols = Array.isArray(rec.strikeCols) ? rec.strikeCols : ARCHIVE_COLS;
  const ik = cols.indexOf('k'), ic = cols.indexOf('ceOi'), ip = cols.indexOf('peOi');
  const strikes = [];
  for (const a of rec.strikes || []) {
    if (Array.isArray(a)) { const k = num(a[ik]); if (k !== null) strikes.push({ k, ce: num(a[ic]), pe: num(a[ip]) }); }
    else if (a && isNum(Number(a.k))) strikes.push({ k: Number(a.k), ce: a.ce ? num(a.ce.oi) : null, pe: a.pe ? num(a.pe.oi) : null });
  }
  if (!strikes.length) return null;
  return { src: 'sweep', sym: String(rec.symbol).toUpperCase(), at: Number(rec.at), spot, strikes };
}
/** an index chain as alerts-engine reads it ({ at, spot, rows:[{strike, ce:{oi}, pe:{oi}}] }) → snapshot */
function snapFromChain(sym, ch) {
  if (!ch || !isNum(Number(ch.at)) || !(Number(ch.spot) > 0) || !Array.isArray(ch.rows)) return null;
  const strikes = [];
  for (const r of ch.rows) { const k = num(r && r.strike); if (k === null) continue; strikes.push({ k, ce: r.ce ? num(r.ce.oi) : null, pe: r.pe ? num(r.pe.oi) : null }); }
  if (!strikes.length) return null;
  return { src: 'chain', sym: String(sym).toUpperCase(), at: Number(ch.at), spot: Number(ch.spot), strikes };
}

function maxPainOf(rows) {
  let best = null;
  for (const s of rows) {
    let pain = 0;
    for (const r of rows) pain += Math.max(0, s.k - r.k) * r.ce + Math.max(0, r.k - s.k) * r.pe;
    if (!best || pain < best.pain) best = { k: s.k, pain };
  }
  return best ? best.k : null;
}

/**
 * The changes between two snapshots of one symbol, like with like (only strikes present in both).
 * Returns raw values, the 15-min-equivalent values used for z (√(15/gap) for continuous ones), and
 * a reason for every metric that could not be computed.
 */
function deltasOf(then, now, lookbackMin = 15, zoneN = 3) {
  const gapMin = (now.at - then.at) / 60e3;
  const raw = {}, why = {};
  raw.dP = then.spot > 0 && now.spot > 0 ? (now.spot - then.spot) / then.spot * 100 : null; if (raw.dP === null) why.dP = 'no price';
  if (now.src === 'oiu') {
    raw.dOI = then.oi > 0 && isNum(now.oi) ? (now.oi - then.oi) / then.oi * 100 : null; if (raw.dOI === null) why.dOI = 'no OI';
  } else {
    const T = new Map(then.strikes.map((s) => [s.k, s]));
    const both = now.strikes.filter((s) => T.has(s.k)).map((s) => ({ k: s.k, ce: s.ce, pe: s.pe, ce0: T.get(s.k).ce, pe0: T.get(s.k).pe }));
    both.sort((a, b) => a.k - b.k);
    const S = now.spot;
    const ceZ = both.filter((s) => s.k >= S && isNum(s.ce) && isNum(s.ce0)).slice(0, zoneN);
    const peZ = both.filter((s) => s.k <= S && isNum(s.pe) && isNum(s.pe0)).sort((a, b) => b.k - a.k).slice(0, zoneN);
    const pct = (a, b) => (b > 0 ? (a - b) / b * 100 : null);
    raw.dCEz = ceZ.length >= 2 ? pct(ceZ.reduce((x, s) => x + s.ce, 0), ceZ.reduce((x, s) => x + s.ce0, 0)) : null; if (raw.dCEz === null) why.dCEz = 'fewer than 2 strikes with CE OI above spot';
    raw.dPEz = peZ.length >= 2 ? pct(peZ.reduce((x, s) => x + s.pe, 0), peZ.reduce((x, s) => x + s.pe0, 0)) : null; if (raw.dPEz === null) why.dPEz = 'fewer than 2 strikes with PE OI below spot';
    const full = both.filter((s) => isNum(s.ce) && isNum(s.pe) && isNum(s.ce0) && isNum(s.pe0));
    const tot1 = full.reduce((x, s) => x + s.ce + s.pe, 0), tot0 = full.reduce((x, s) => x + s.ce0 + s.pe0, 0);
    raw.dOI = full.length >= 3 ? pct(tot1, tot0) : null; if (raw.dOI === null) why.dOI = 'fewer than 3 strikes with OI on both sides';
    const ce1 = full.reduce((x, s) => x + s.ce, 0), ce0 = full.reduce((x, s) => x + s.ce0, 0);
    raw.dPCR = full.length >= 3 && ce1 > 0 && ce0 > 0 ? full.reduce((x, s) => x + s.pe, 0) / ce1 - full.reduce((x, s) => x + s.pe0, 0) / ce0 : null; if (raw.dPCR === null) why.dPCR = 'no CALL OI to divide by';
    let step = null; for (let i = 1; i < both.length; i++) { const d = both[i].k - both[i - 1].k; if (d > 0 && (step === null || d < step)) step = d; }
    if (step && full.length >= 3) {
      const mp1 = maxPainOf(full.map((s) => ({ k: s.k, ce: s.ce, pe: s.pe }))), mp0 = maxPainOf(full.map((s) => ({ k: s.k, ce: s.ce0, pe: s.pe0 })));
      raw.dMP = (mp1 - mp0) / step;
      const wall = (rows, side, spot) => { let w = null; for (const s of rows) { const v = s[side]; if (!isNum(v)) continue; if (side.startsWith('ce') ? s.k < spot : s.k > spot) continue; if (!w || v > w.v) w = { k: s.k, v }; } return w; };
      const cw1 = wall(full, 'ce', now.spot), cw0 = wall(full, 'ce0', then.spot), pw1 = wall(full, 'pe', now.spot), pw0 = wall(full, 'pe0', then.spot);
      raw.dCEW = cw1 && cw0 ? (cw1.k - cw0.k) / step : null; if (raw.dCEW === null) why.dCEW = 'no CALL OI above spot';
      raw.dPEW = pw1 && pw0 ? (pw1.k - pw0.k) / step : null; if (raw.dPEW === null) why.dPEW = 'no PUT OI below spot';
      raw.mp = { then: mp0, now: mp1 }; raw.ceWall = cw1 && cw0 ? { then: cw0.k, now: cw1.k } : null; raw.peWall = pw1 && pw0 ? { then: pw0.k, now: pw1.k } : null; raw.step = step;
    } else { for (const k of ['dMP', 'dCEW', 'dPEW']) { raw[k] = null; why[k] = 'fewer than 3 common strikes'; } }
  }
  const f = gapMin > 0 ? Math.sqrt(lookbackMin / gapMin) : null;
  const norm = {};
  for (const k of METRICS) if (isNum(raw[k])) norm[k] = SCALED.has(k) ? (f === null ? null : raw[k] * f) : raw[k];
  return { gapMin, raw, norm, why };
}

/** mean and sample σ of values stamped strictly before `before` */
function statsOf(samples, before) {
  let n = 0, s = 0, s2 = 0;
  for (const x of samples || []) { if (!(x[0] < before)) continue; n++; s += x[1]; s2 += x[1] * x[1]; }
  if (n < 2) return { n, mean: null, sd: null };
  const mean = s / n; const v = Math.max(0, (s2 - n * mean * mean) / (n - 1));
  return { n, mean, sd: Math.sqrt(v) };
}
function zOf(metric, x, st) { if (!isNum(x) || st.mean === null) return null; return (x - st.mean) / Math.max(st.sd, SD_FLOOR[metric] || 1e-9); }
/* each leg's z is capped at Z_CAP before the geometric mean: one extreme leg (an OI jump of z 25)
   cannot carry a weak price leg to 10 — strength 10 needs every leg at ≥ 4 σ */
const Z_CAP = 4;
function strengthOf(zs, scale = DEFAULTS.scale) {
  if (!zs.length || zs.some((z) => !(z > 0))) return null;
  const gm = Math.exp(zs.reduce((a, z) => a + Math.log(Math.min(z, Z_CAP)), 0) / zs.length);
  return Math.max(1, Math.min(10, Math.round(scale * gm)));
}

/**
 * Judge the nine types for one pair of snapshots.
 * @param {object} d      deltasOf(...)
 * @param {Function} stat (metric) → statsOf(...) for this symbol, before the newer snapshot
 * @param {object} o      { zMin, flatZ, minHist, scale, types:Set<number> }
 * @returns {{ hits: object[], skips: string[] }}
 */
function judge(d, stat, o = {}) {
  const zMin = o.zMin ?? DEFAULTS.zMin, flatZ = o.flatZ ?? DEFAULTS.flatZ, minHist = o.minHist ?? DEFAULTS.minHist, scale = o.scale ?? DEFAULTS.scale;
  const hits = [], skips = [];
  const zc = {};
  const zFor = (m) => {
    if (zc[m] !== undefined) return zc[m];
    if (!isNum(d.norm[m])) return (zc[m] = { miss: `${m}: ${d.why[m] || 'not computed'}` });
    const st = stat(m);
    if (st.n < minHist) return (zc[m] = { miss: `${m}: baseline n=${st.n} < ${minHist}` });
    return (zc[m] = { z: zOf(m, d.norm[m], st), st });
  };
  for (const T of TYPES) {
    if (o.types && !o.types.has(T.n)) continue;
    let best = null, miss = null;
    for (const legs of T.variants) {
      const used = [];
      let ok = true;
      for (const [m, dir] of legs) {
        const z = zFor(m); if (z.miss) { miss = miss || z.miss; ok = false; break; }
        const raw = d.raw[m];
        const passes = m === 'dMP' || m === 'dCEW' || m === 'dPEW' ? Math.sign(raw) === dir && Math.abs(raw) >= 1 : Math.sign(raw) === dir;
        const zd = dir * z.z;
        if (!passes || !(zd >= zMin)) { ok = false; break; }
        used.push({ m, dir, raw: raw, norm: d.norm[m], z: zd, mean: z.st.mean, sd: z.st.sd, n: z.st.n });
      }
      if (!ok) continue;
      if (T.flat) {
        const zp = zFor(T.flat); if (zp.miss) { miss = miss || zp.miss; continue; }
        if (!(Math.abs(zp.z) < flatZ)) continue;
        used.push({ m: T.flat, dir: 0, raw: d.raw[T.flat], norm: d.norm[T.flat], z: zp.z, mean: zp.st.mean, sd: zp.st.sd, n: zp.st.n, flat: true });
      }
      const strength = strengthOf(used.filter((u) => !u.flat).map((u) => u.z), scale);
      if (strength !== null && (!best || strength > best.strength)) best = { type: T.n, strength, legs: used, priceDir: Math.sign(d.raw.dP || 0) };
    }
    if (best) hits.push(best); else if (miss) skips.push(`T${T.n} ${miss}`);
  }
  return { hits, skips };
}

/** the snapshot at or before t, and the newest one at least (lookback − slack) older within maxGap */
function pairAt(hist, t, o) {
  let now = null;
  for (let i = hist.length - 1; i >= 0; i--) if (hist[i].at <= t) { now = hist[i]; break; }
  if (!now) return { why: 'no snapshot at or before the decision time' };
  const lim = now.at - (o.lookbackMin - o.slackMin) * 60e3;
  let then = null;
  for (let i = hist.length - 1; i >= 0; i--) if (hist[i].at <= lim) { then = hist[i]; break; }
  if (!then) return { now, why: `no snapshot ≥ ${o.lookbackMin - o.slackMin} min before ${hmOf(now.at)}` };
  if (now.at - then.at > o.maxGapMin * 60e3) return { now, why: `nearest earlier snapshot is ${Math.round((now.at - then.at) / 60e3)} min old (> ${o.maxGapMin})` };
  return { now, then };
}

/* ════════════════════════════════════════════════════════════════════════════════════════════════
   2. THE DETECTOR — state: snapshot history per (source, symbol), baseline samples, outcomes
   ════════════════════════════════════════════════════════════════════════════════════════════════ */
class MismatchDetector {
  /**
   * @param {object} deps { dir, sweepDir, now, noSpawn, readCapBytes }
   */
  constructor(deps = {}) {
    this.deps = deps;
    this.now = deps.now || Date.now;
    this.dir = deps.dir || dataPath('alerts-engine', 'ALERTS_ENGINE_DIR');
    this.sweepDir = deps.sweepDir || dataPath('stock-options', 'STOCK_OPTIONS_DIR');
    this.readCap = deps.readCapBytes || 8 * 1024 * 1024;
    this.hist = { chain: new Map(), sweep: new Map(), oiu: new Map() };
    this.base = new Map();               // `${src}|${sym}|${metric}` → [[at, value], …] (chronological)
    this.lastSample = new Map();         // `${src}|${sym}` → at of the newer snapshot of the last sample
    this.evaluated = new Map();          // `${src}|${sym}` → at of the last evaluated "now"
    this.recent = new Map();             // `${sym}|${type}` → at (internal dedupe for the scorecard)
    this.pending = new Map();            // alert id → { row, done:Set }
    this.prices = new Map();             // sym → [[at, price]] (only symbols with pending outcomes)
    this.skips = {}; this.lastSkip = {};
    this.stats = { ingested: { chain: 0, sweep: 0, oiu: 0 }, evaluated: 0, detections: 0, outcomes: 0, seedSamples: 0, liveSamples: 0, lastError: null };
    this.sweepRead = { day: null, off: 0 };
    this.day = null;
    this._loadBaseline();
  }

  /* ── baseline: seed (sweep, previous days' archives) + live (chain, oiu) ─────────────────────── */
  baseFile() { return path.join(this.dir, 'mismatch-baseline.json'); }
  seedFile() { return path.join(this.dir, 'mismatch-baseline-seed.json'); }
  _loadBaseline() {
    const bad = {}; let nBad = 0;
    for (const [f, tag] of [[this.seedFile(), 'seedSamples'], [this.baseFile(), 'liveSamples']]) {
      let j; try { j = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { continue; }
      if (!j || !j.keys) continue;
      if (tag === 'seedSamples') this.seedInfo = { builtAt: j.builtAt, before: j.before, days: j.days };
      for (const [k, arr] of Object.entries(j.keys)) {
        if (!Array.isArray(arr)) continue;
        const cur = this.base.get(k) || [];
        for (const x of arr) {
          if (!(Array.isArray(x) && isNum(x[0]) && isNum(x[1]))) continue;
          /* a live sample stamped on a weekend / holiday came from a non-session feed (Sat 2026-10-10: spot
             frozen, OI moving — docs/207 §12); it is moved to a quarantine file, never into the baseline */
          if (tag === 'liveSamples' && !this._sessionDay(ymd(x[0]))) { (bad[k] = bad[k] || []).push(x); nBad++; continue; }
          cur.push(x); this.stats[tag]++;
        }
        cur.sort((a, b) => a[0] - b[0]); this.base.set(k, cur.slice(-DEFAULTS.baselineCap));
      }
    }
    if (nBad && !this._quarantine(bad, nBad)) for (const [k, arr] of Object.entries(bad)) { const cur = (this.base.get(k) || []).concat(arr).sort((x, y) => x[0] - y[0]); this.base.set(k, cur.slice(-DEFAULTS.baselineCap)); }   // quarantine not written: keep them rather than lose them
  }
  /** an exchange session on `day`? deps.isTradingDay (tests) or market-calendar (+ listed special sessions) */
  _sessionDay(day) {
    if (this._sd && this._sd.has(day)) return this._sd.get(day);
    let v = true;
    try {
      if (this.deps.isTradingDay) v = !!this.deps.isTradingDay(day);
      else { const cal = require('./market-calendar.js'); v = cal.isTradingDay(day) || (cal.list().special || []).some((s) => s && s.date === day); }
    } catch (_) { v = true; }
    (this._sd = this._sd || new Map()).set(day, v); return v;
  }
  _quarantine(bad, n) {
    const f = path.join(this.dir, `mismatch-baseline.quarantine-${ymd(this.now())}.json`);
    let q = { reason: 'live baseline samples stamped on a non-trading day (market-calendar) — a non-session feed, kept out of the baseline (docs/207 §12)', keys: {} };
    try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); if (j && j.keys) q = j; } catch (_) {}
    for (const [k, arr] of Object.entries(bad)) { const have = new Set((q.keys[k] || []).map((x) => x[0])); q.keys[k] = (q.keys[k] || []).concat(arr.filter((x) => !have.has(x[0]))); }
    q.updatedAt = new Date(this.now()).toISOString();
    try { require('./safe-write').writeJsonSync(f, q); this.stats.nonTradingQuarantined = (this.stats.nonTradingQuarantined || 0) + n; return true; }
    catch (e) { this.stats.lastError = 'baseline quarantine write: ' + e.message; return false; }
  }
  addSample(src, sym, metric, at, v) {
    const k = `${src}|${sym}|${metric}`; const a = this.base.get(k) || [];
    if (a.length && a[a.length - 1][0] > at) { a.push([at, v]); a.sort((x, y) => x[0] - y[0]); } else a.push([at, v]);
    if (a.length > DEFAULTS.baselineCap) a.splice(0, a.length - DEFAULTS.baselineCap);
    this.base.set(k, a);
  }
  persistBaseline() {
    const keys = {};
    for (const [k, a] of this.base) if (!k.startsWith('sweep|')) keys[k] = a.map((x) => [x[0], r3(x[1])]);
    try { fs.mkdirSync(this.dir, { recursive: true }); const tmp = this.baseFile() + '.tmp'; fs.writeFileSync(tmp, JSON.stringify({ version: 1, updatedAt: new Date(this.now()).toISOString(), note: 'chain + oiu samples; sweep samples come from the seed (archives) and today', keys })); fs.renameSync(tmp, this.baseFile()); }
    catch (e) { this.stats.lastError = 'baseline write: ' + e.message; }
  }
  /** once a day: (re)build the sweep seed from the previous sessions' archives in a CHILD process */
  ensureSeed(day) {
    if (this.deps.noSpawn || this._seeding || (this.seedInfo && this.seedInfo.before === day)) return;
    this._seeding = true;
    try {
      const ch = spawn(process.execPath, [__filename, '--seed', '--before', day, '--out', this.seedFile(), '--sweep-dir', this.sweepDir], { stdio: 'ignore', windowsHide: true });
      ch.on('exit', (code) => {
        this._seeding = false;
        if (code !== 0) { this.stats.lastError = `seed exited ${code}`; return; }
        for (const k of [...this.base.keys()]) if (k.startsWith('sweep|')) this.base.set(k, this.base.get(k).filter((x) => x[0] >= dayStart(day)));
        const keep = this.base; this.base = new Map(); this.stats.seedSamples = 0; this.stats.liveSamples = 0; this._loadBaseline();
        for (const [k, a] of keep) if (k.startsWith('sweep|')) for (const x of a) this.addSample(...k.split('|'), x[0], x[1]);
      });
      ch.on('error', (e) => { this._seeding = false; this.stats.lastError = 'seed failed: ' + e.message; });
    } catch (e) { this._seeding = false; this.stats.lastError = 'seed failed: ' + e.message; }
  }

  /* ── ingest ─────────────────────────────────────────────────────────────────────────────────── */
  _push(snap) {
    const H = this.hist[snap.src]; const h = H.get(snap.sym) || [];
    if (h.length && h[h.length - 1].at === snap.at) return false;
    h.push(snap); if (h.length > 1 && h[h.length - 2].at > snap.at) h.sort((a, b) => a.at - b.at);
    while (h.length > 2 && h[0].at < h[h.length - 1].at - 180 * 60e3) h.shift();
    while (h.length > 240) h.shift();
    H.set(snap.sym, h); this.stats.ingested[snap.src]++;
    /* a baseline sample from this snapshot and its window partner, stamped at this snapshot —
       spaced ≥ (lookback − slack) apart so overlapping minute windows are not counted many times */
    const o = this._opts(snap.src); const key = `${snap.src}|${snap.sym}`;
    const last = this.lastSample.get(key);
    if (last === undefined || snap.at - last >= (o.lookbackMin - o.slackMin) * 60e3) {
      const p = pairAt(h, snap.at, o);
      if (p.then && p.now === snap) {
        const d = deltasOf(p.then, p.now, o.lookbackMin, DEFAULTS.zoneStrikes);
        for (const m of METRICS) if (isNum(d.norm[m])) this.addSample(snap.src, snap.sym, m, snap.at, d.norm[m]);
        this.lastSample.set(key, snap.at);
      }
    }
    if (this.prices.has(snap.sym)) this.observePrice(snap.sym, snap.at, snap.src === 'oiu' ? snap.price : snap.spot);
    return true;
  }
  ingestChain(sym, ch) { const s = snapFromChain(sym, ch); return s ? this._push(s) : false; }
  ingestSweepRecord(rec) { const s = snapFromSweep(rec); return s ? this._push(s) : false; }
  ingestOiU(sym, at, price, oi) { if (!(price > 0) || !(oi > 0) || !isNum(at)) return false; return this._push({ src: 'oiu', sym: String(sym).toUpperCase(), at, spot: price, price, oi }); }
  /** today's sweep archive, read incrementally from a byte offset (at most readCap bytes per call) */
  readSweeps(day) {
    const f = path.join(this.sweepDir, `${day}.jsonl`);
    if (this.sweepRead.day !== day) this.sweepRead = { day, off: 0, lines: 0, bad: 0 };
    const R = this.sweepRead;
    let st; try { st = fs.statSync(f); } catch (_) { return { ok: false, error: `no ${path.basename(f)} yet` }; }
    if (st.size < R.off) R.off = 0;
    if (st.size === R.off) return { ok: true, added: 0, behindBytes: 0 };
    const len = Math.min(this.readCap, st.size - R.off);
    let txt; try { const fd = fs.openSync(f, 'r'); const b = Buffer.alloc(len); fs.readSync(fd, b, 0, len, R.off); fs.closeSync(fd); txt = b.toString('utf8'); } catch (e) { return { ok: false, error: e.message }; }
    const cut = txt.lastIndexOf('\n'); if (cut < 0) return { ok: true, added: 0, behindBytes: st.size - R.off, note: 'a line longer than the read cap is still being read' };
    R.off += Buffer.byteLength(txt.slice(0, cut + 1));
    let added = 0;
    for (const line of txt.slice(0, cut).split('\n')) { if (!line) continue; R.lines++; let r; try { r = JSON.parse(line); } catch (_) { R.bad++; continue; } if (this.ingestSweepRecord(r)) added++; }
    return { ok: true, added, behindBytes: st.size - R.off, lines: R.lines, bad: R.bad };
  }

  _opts(src, cfg = this._cfg || {}) {
    return { lookbackMin: cfg.lookbackMin ?? DEFAULTS.lookbackMin, slackMin: DEFAULTS.slackMin, maxGapMin: DEFAULTS.maxGapMin[src], freshMin: DEFAULTS.freshMin[src],
      zMin: cfg.zMin ?? DEFAULTS.zMin, minHist: cfg.minHist ?? DEFAULTS.minHist, flatZ: DEFAULTS.flatZ, scale: DEFAULTS.scale };
  }
  _skip(reason, sym) { const k = reason.replace(/\d+(\.\d+)?/g, '#'); this.skips[k] = (this.skips[k] || 0) + 1; if (sym) this.lastSkip[sym] = reason; }

  /**
   * Evaluate every symbol whose newest snapshot (at ≤ t) has not been judged yet.
   * @param {number} t   the decision time
   * @param {object} cfg alerts-engine rule #7 settings ({ minStrength, lookbackMin, zMin, minHist })
   * @returns {object[]} detections with strength ≥ minStrength, after the internal 15-min dedupe
   */
  evaluate(t, cfg = {}, { dedupeMin = DEFAULTS.dedupeMin } = {}) {
    this._cfg = cfg;
    const minStrength = cfg.minStrength ?? DEFAULTS.minStrength;
    const out = [];
    const oiuFresh = (sym) => { const h = this.hist.oiu.get(sym); return !!(h && h.length && h.some((x) => x.at <= t && t - x.at <= DEFAULTS.freshMin.oiu * 60e3)); };
    for (const src of ['chain', 'sweep', 'oiu']) {
      const o = this._opts(src, cfg);
      for (const [sym, h] of this.hist[src]) {
        const p = pairAt(h, t, o);
        if (!p.now) continue;
        const ek = `${src}|${sym}`;
        if (this.evaluated.get(ek) === p.now.at) continue;          // this snapshot was judged already
        this.evaluated.set(ek, p.now.at);
        if (t - p.now.at > o.freshMin * 60e3) { this._skip(`${src}: newest snapshot ${Math.round((t - p.now.at) / 60e3)} min old (> ${o.freshMin})`, sym); continue; }
        if (!p.then) { this._skip(`${src}: ${p.why}`, sym); continue; }
        this.stats.evaluated++;
        const d = deltasOf(p.then, p.now, o.lookbackMin, DEFAULTS.zoneStrikes);
        /* which types this source answers: oiu → 3-5 (futures+options OI); a stock's sweep → the rest
           when NSE OI is fresh for it (one source per type per symbol, never both) */
        let types = null;
        if (src === 'oiu') types = new Set([3, 4, 5]);
        else if (src === 'sweep' && oiuFresh(sym)) types = new Set([1, 2, 6, 7, 8, 9]);
        const stat = (m) => statsOf(this.base.get(`${src}|${sym}|${m}`), p.now.at);
        const J = judge(d, stat, { ...o, types });
        for (const s of J.skips) this._skip(`${src}: ${s}`, sym);
        for (const hit of J.hits) {
          if (hit.strength < minStrength) continue;
          const rk = `${sym}|${hit.type}`; const prev = this.recent.get(rk);
          if (prev !== undefined && p.now.at - prev < dedupeMin * 60e3) continue;
          this.recent.set(rk, p.now.at);
          const T = TYPE[hit.type];
          const sdP = stat('dP').sd;
          out.push({ id: `mm-${ymd(p.now.at)}-${sym}-${hit.type}-${p.now.at}`, sym, src, type: hit.type, typeId: T.id, typeName: T.name, short: T.short, strength: hit.strength,
            at: p.now.at, thenAt: p.then.at, gapMin: r2(d.gapMin), price: p.now.spot, priceThen: p.then.spot, expect: T.expect === 0 ? 0 : -hit.priceDir || T.expect,
            sigmaP15: isNum(sdP) ? Math.max(sdP, SD_FLOOR.dP) : null,
            legs: hit.legs.map((u) => ({ m: u.m, label: LABEL[u.m], raw: r3(u.raw), norm: r3(u.norm), z: r2(u.z), n: u.n, flat: !!u.flat })),
            context: { mp: d.raw.mp || null, ceWall: d.raw.ceWall || null, peWall: d.raw.peWall || null, step: d.raw.step || null } });
          this.stats.detections++;
        }
      }
    }
    for (const x of out) this.recordAlert(x);
    return out;
  }

  /* ── outcomes: price 15 / 30 / 60 min later and at the close ───────────────────────────────── */
  outFile(day) { return path.join(this.dir, `mismatch-outcomes-${day}.jsonl`); }
  _appendOut(day, row) { try { fs.mkdirSync(this.dir, { recursive: true }); fs.appendFileSync(this.outFile(day), JSON.stringify(row) + '\n'); } catch (e) { this.stats.lastError = 'outcome write: ' + e.message; } }
  setDay(day) {
    if (this.day === day) return;
    this.day = day; this.pending = new Map(); this.prices = new Map(); this.recent = new Map(); this.skips = {}; this.lastSkip = {};
    /* a restart: today's alerts without all their outcomes are pending again; the dedupe is restored */
    for (const r of readJsonl(this.outFile(day))) {
      if (r.kind === 'alert') { this.pending.set(r.id, { row: r, done: new Set() }); const k = `${r.sym}|${r.type}`; if (!(this.recent.get(k) >= r.at)) this.recent.set(k, r.at); if (!this.prices.has(r.sym)) this.prices.set(r.sym, []); }
      else if (r.kind === 'outcome' && this.pending.has(r.id)) this.pending.get(r.id).done.add(String(r.h));
    }
    for (const [id, p] of this.pending) if (p.done.size >= DEFAULTS.horizons.length + 1) this.pending.delete(id);
  }
  recordAlert(x) {
    const day = ymd(x.at); this.setDay(this.day || day);
    const row = { kind: 'alert', id: x.id, day, at: x.at, hm: hmOf(x.at), sym: x.sym, src: x.src, type: x.type, typeName: x.typeName, strength: x.strength, price: x.price, expect: x.expect, sigmaP15: x.sigmaP15, gapMin: x.gapMin, legs: x.legs };
    this._appendOut(day, row);
    this.pending.set(x.id, { row, done: new Set() });
    if (!this.prices.has(x.sym)) this.prices.set(x.sym, []);
    this.observePrice(x.sym, x.at, x.price);
  }
  observePrice(sym, at, price) {
    const a = this.prices.get(sym); if (!a || !isNum(at) || !(price > 0)) return;
    if (a.length && a[a.length - 1][0] >= at) { if (a.some((x) => x[0] === at)) return; a.push([at, price]); a.sort((x, y) => x[0] - y[0]); return; }
    a.push([at, price]);
  }
  /** resolve every pending horizon that is due; returns the outcome rows written */
  resolveOutcomes(t) {
    const rows = [], tol = DEFAULTS.outcomeTolMin * 60e3;
    for (const [id, p] of this.pending) {
      const A = p.row, a = this.prices.get(A.sym) || [];
      const closeAt = dayStart(A.day) + CLOSE * 60e3;
      for (const h of [...DEFAULTS.horizons.map(String), 'close']) {
        if (p.done.has(h)) continue;
        let row = null;
        if (h === 'close') {
          if (t < closeAt + 60e3) continue;
          let last = null; for (const x of a) if (x[0] <= closeAt && x[0] >= closeAt - tol && x[0] > A.at) last = x;
          row = last ? this._outcome(A, h, last, (closeAt - A.at) / 60e3) : { kind: 'outcome', id, h, known: false, why: `no price seen in the last ${DEFAULTS.outcomeTolMin} min before the close` };
        } else {
          const target = A.at + Number(h) * 60e3;
          if (target > closeAt) { row = { kind: 'outcome', id, h, known: false, why: 'horizon is after the close' }; }
          else {
            const hit = a.find((x) => x[0] >= target && x[0] <= target + tol);
            if (hit) row = this._outcome(A, h, hit, Number(h));
            else if (t > target + tol) row = { kind: 'outcome', id, h, known: false, why: `no price seen in [${hmOf(target)}, +${DEFAULTS.outcomeTolMin} min] (bot down or source gap)` };
          }
        }
        if (!row) continue;
        p.done.add(h); this._appendOut(A.day, row); rows.push(row); this.stats.outcomes++;
      }
      if (p.done.size >= DEFAULTS.horizons.length + 1) this.pending.delete(id);
    }
    return rows;
  }
  _outcome(A, h, x, mins) {
    const movePct = (x[1] - A.price) / A.price * 100;
    let hit;
    if (A.expect === 0) { const need = isNum(A.sigmaP15) ? A.sigmaP15 * Math.sqrt(Math.max(1, mins) / 15) : null; hit = need === null ? null : Math.abs(movePct) >= need; }
    else hit = Math.sign(movePct) === A.expect;
    return { kind: 'outcome', id: A.id, h, known: true, at: x[0], hm: hmOf(x[0]), price: x[1], movePct: r3(movePct), dirMovePct: A.expect ? r3(movePct * A.expect) : null, hit };
  }

  /* ── the forward scorecard: every outcomes file, per type, per horizon; hit-rate from n ≥ 30 ─── */
  scorecard({ force = false } = {}) {
    const t = this.now();
    if (!force && this._sc && t - this._scAt < 10 * 60e3) return this._sc;
    let files = []; try { files = fs.readdirSync(this.dir).filter((f) => /^mismatch-outcomes-\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort(); } catch (_) {}
    const A = new Map(), O = [];
    for (const f of files) for (const r of readJsonl(path.join(this.dir, f))) { if (r.kind === 'alert') A.set(r.id, r); else if (r.kind === 'outcome') O.push(r); }
    const types = {};
    for (const T of TYPES) types[T.n] = { type: T.n, name: T.name, alerts: 0, horizons: {} };
    for (const a of A.values()) if (types[a.type]) types[a.type].alerts++;
    for (const o of O) {
      const a = A.get(o.id); if (!a || !types[a.type]) continue;
      const H = types[a.type].horizons[o.h] || (types[a.type].horizons[o.h] = { n: 0, hits: 0, unknown: 0, sumDir: 0, sumAbs: 0 });
      if (!o.known || o.hit === null || o.hit === undefined) { H.unknown++; continue; }
      H.n++; if (o.hit) H.hits++; if (isNum(o.dirMovePct)) H.sumDir += o.dirMovePct; H.sumAbs += Math.abs(o.movePct || 0);
    }
    for (const T of Object.values(types)) {
      for (const [h, H] of Object.entries(T.horizons)) {
        T.horizons[h] = { n: H.n, unknown: H.unknown, hitPct: H.n >= DEFAULTS.minScoreN ? r2(H.hits / H.n * 100) : null, hits: H.hits,
          avgMoveInReadingDirPct: H.n >= DEFAULTS.minScoreN && TYPE[T.type].expect !== 0 ? r3(H.sumDir / H.n) : null, avgAbsMovePct: H.n >= DEFAULTS.minScoreN ? r3(H.sumAbs / H.n) : null,
          note: H.n >= DEFAULTS.minScoreN ? null : `n=${H.n} < ${DEFAULTS.minScoreN}: not shown` };
      }
      const n60 = T.horizons['60'] ? T.horizons['60'].n : 0;
      T.measured = n60 >= DEFAULTS.minScoreN; T.n60 = n60;
    }
    this._sc = { ok: true, builtAt: new Date(t).toISOString(), files: files.length, alerts: A.size, types,
      hit: 'directional types: the price at the horizon is on the side the classic reading implies (−sign of the move for fades, see doc 204); type 5: |move| ≥ the symbol\'s own 1σ for that horizon',
      gate: `hit-rate shown from n ≥ ${DEFAULTS.minScoreN}; a type is "unmeasured" until its 60-min horizon has n ≥ ${DEFAULTS.minScoreN}` };
    this._scAt = t;
    return this._sc;
  }
  measuredOf(type) { const sc = this.scorecard(); const T = sc.types[type]; return T ? { measured: T.measured, n: T.n60, hitPct: T.measured ? T.horizons['60'].hitPct : null } : { measured: false, n: 0, hitPct: null }; }

  status() {
    return { day: this.day, ingested: this.stats.ingested, evaluated: this.stats.evaluated, detections: this.stats.detections, outcomes: this.stats.outcomes, pending: this.pending.size,
      baseline: { keys: this.base.size, seedSamples: this.stats.seedSamples, liveSamples: this.stats.liveSamples, seed: this.seedInfo || null, seeding: !!this._seeding },
      sweepRead: this.sweepRead, skips: this.skips, lastError: this.stats.lastError };
  }
}

function readJsonl(f) {
  let txt; try { txt = fs.readFileSync(f, 'utf8'); } catch (_) { return []; }
  const out = []; for (const l of txt.split('\n')) { if (!l) continue; try { out.push(JSON.parse(l)); } catch (_) {} }
  return out;
}

/* ════════════════════════════════════════════════════════════════════════════════════════════════
   3. SEED + REPLAY (offline; run in a child process by the engine, or by hand)
      node oi-mismatch.js --seed   --before YYYY-MM-DD [--days 10] [--out file] [--sweep-dir dir]
      node oi-mismatch.js --replay YYYY-MM-DD [--days 10]    detections a day would have produced
   ════════════════════════════════════════════════════════════════════════════════════════════════ */
function archiveDays(sweepDir, before, days) {
  let f = []; try { f = fs.readdirSync(sweepDir).filter((x) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(x) && x.slice(0, 10) < before).sort(); } catch (_) {}
  return f.slice(-days).map((x) => x.slice(0, 10));
}
function seedFromArchives(sweepDir, before, days = 10) {
  const det = new MismatchDetector({ dir: path.join(require('os').tmpdir(), 'mm-seed-unused'), sweepDir, noSpawn: true });
  det.base = new Map(); det.stats.seedSamples = 0; det.stats.liveSamples = 0;
  const used = archiveDays(sweepDir, before, days);
  for (const d of used) { det.hist.sweep = new Map(); det.lastSample = new Map(); det.sweepRead = { day: null, off: 0 }; det.readCap = Infinity; det.readSweeps(d); }
  const keys = {}; let n = 0;
  for (const [k, a] of det.base) if (k.startsWith('sweep|')) { keys[k] = a.map((x) => [x[0], r3(x[1])]); n += a.length; }
  return { version: 1, builtAt: new Date().toISOString(), before, days: used, samples: n, keys };
}
function replayDay(sweepDir, day, days = 10, cfg = {}) {
  const seed = seedFromArchives(sweepDir, day, days);
  const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'mm-replay-'));
  fs.writeFileSync(path.join(tmp, 'mismatch-baseline-seed.json'), JSON.stringify(seed));
  const det = new MismatchDetector({ dir: tmp, sweepDir, noSpawn: true, now: () => Date.now() });
  const recs = readJsonl(path.join(sweepDir, `${day}.jsonl`)).sort((a, b) => a.at - b.at);
  const all = [];
  for (const r of recs) { det.ingestSweepRecord(r); all.push(...det.evaluate(Number(r.at) + 1000, { minStrength: 1, ...cfg })); }
  const byType = {}, byStrength = {};
  for (const x of all) { byType[x.type] = (byType[x.type] || 0) + 1; byStrength[x.strength] = (byStrength[x.strength] || 0) + 1; }
  const ge7 = all.filter((x) => x.strength >= (cfg.minStrength7 || 7));
  const t7 = {}; for (const x of ge7) t7[x.type] = (t7[x.type] || 0) + 1;
  fs.rmSync(tmp, { recursive: true, force: true });
  return { day, seedDays: seed.days, seedSamples: seed.samples, records: recs.length, detectionsAnyStrength: all.length, byType, byStrength, strength7plus: ge7.length, strength7plusByType: t7, skips: det.skips };
}

if (require.main === module) {
  const a = process.argv.slice(2), arg = (k, d) => { const i = a.indexOf(k); return i >= 0 && a[i + 1] ? a[i + 1] : d; };
  const sweepDir = arg('--sweep-dir', dataPath('stock-options', 'STOCK_OPTIONS_DIR'));
  if (a.includes('--seed')) {
    const before = arg('--before', ymd(Date.now())); const out = arg('--out', path.join(dataPath('alerts-engine', 'ALERTS_ENGINE_DIR'), 'mismatch-baseline-seed.json'));
    const s = seedFromArchives(sweepDir, before, Number(arg('--days', 10)));
    fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out + '.tmp', JSON.stringify(s)); fs.renameSync(out + '.tmp', out);
    console.log(JSON.stringify({ ok: true, before, days: s.days, samples: s.samples, keys: Object.keys(s.keys).length, out }));
  } else if (a.includes('--replay')) {
    console.log(JSON.stringify(replayDay(sweepDir, arg('--replay'), Number(arg('--days', 10))), null, 1));
  } else console.log('usage: node oi-mismatch.js --seed --before YYYY-MM-DD [--days 10] | --replay YYYY-MM-DD');
}

module.exports = { MismatchDetector, TYPES, TYPE, DEFAULTS, Z_CAP, SD_FLOOR, METRICS, LABEL, UNIT, snapFromSweep, snapFromChain, deltasOf, statsOf, zOf, strengthOf, judge, pairAt, maxPainOf, seedFromArchives, replayDay, INDICES };
