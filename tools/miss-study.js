'use strict';
/**
 * tools/miss-study.js — T135 (P0, research only): what TYPE of 2X option moves the alerts missed or caught late,
 * how early / late every rule was (delivered AND INFO_ONLY), and whether ANY stored observable preceded each class
 * better than random. READ-ONLY: reads stored files, 0 broker calls, no network, writes nothing unless --out is given.
 * No engine / alert / config code is touched or required (only the pure helpers of tools/capture-census.js).
 *
 *   node tools/miss-study.js                                   2026-10-09 + 2026-10-12, summary to stdout
 *   node tools/miss-study.js --days 2026-10-09,2026-10-12 --out <file.json>
 *
 * ── PRE-REGISTERED DEFINITIONS (fixed 2026-10-13 02:20 IST, BEFORE any class / lead / precision number was computed;
 *    the T132 census + scorecard headline numbers were already known). Never re-tuned on 10-09 / 10-12. ──
 *
 * MOVES     = data/capture-census/official/<day>.json (T132: Dhan official 1-min bars, ≥ 2X low → later high,
 *             09:21–15:29). capture status (EARLY / LATE / MISSED) is the census one (any LOGGED predictive alert,
 *             delivered or INFO_ONLY); a second status uses DELIVERED alerts only.
 * CLASS (each move gets every flag that applies; its PRIMARY class is the first in this order):
 *   1 NEWS      a stored item on the move's symbol seen within NEWS_N_MIN (60) minutes before the start.
 *               "seen" = the time OUR logger stored it (news-panel `seen`, nse-filings `seenAt`) — never the
 *               publisher's time (that would be look-ahead). Items seen after the previous session's close and
 *               before 09:15 are observable at 09:15. Earlier items are ignored (already priced in).
 *               INDEX: an item tagged with the index, or kind GLOBAL / REGULATOR (macro).
 *   2 GAP       |09:15 open / previous close − 1| ≥ GAP_X (STOCK 1.5 %, INDEX 0.75 %) AND the move starts
 *               within GAP_START_WITHIN_MIN (30) minutes of 09:15. STOCK: bt-data/bhav-equity open + prevClose.
 *               INDEX: bt-data/<index>-1min.json 09:15 open vs the previous session's last close.
 *   3 LOTTERY   start premium < LOTTERY_Z (Rs 5) OR the option expires that day (expiry-day / deep-OTM lottery).
 *   4 SQUEEZE   one clock-aligned 5-min bar carries ≥ SQUEEZE_SHARE (50 %) of the log move start → peak.
 *   5 SLOW      no single 5-min bar return > SLOW_Y (20 %) (steady drift).
 *   6 OTHER     none of the above (several 20 %+ steps, none dominant = "STEP").
 *   5-min contributions: from the start low through the peak, ref = start price, each bar ends at its last 1-min
 *   close (the peak bar ends at the peak high), contribution = ln(end / ref); they sum exactly to ln(peak / start).
 *   (The SHAPE uses the move's own path — it describes the move, it is not a predictor.)
 *
 * OBSERVABLES (the only things that can be "early"), all STRICTLY before the start bar's open time:
 *   alert:<rule>  every predictive rule in the alerts log (census normAlert + matches: same symbol + side, ±2
 *                 strikes, same expiry), delivered and INFO_ONLY alike; delivery tag kept per alert.
 *   writing       writing-flow candle rows whose class points the move's way (census SIGN_CLASSES).
 *   ema           EMA 9/21 scanner cards (symbol, leg = side).
 *   iv            (the IV-only baseline T135 asks for; fixed 02:55 IST, before it was computed) STOCK chain record of
 *                 data/stock-options/<day>.jsonl (one per symbol ~ every 41 min, first ~09:25) whose ATM IV rose
 *                 ≥ IV_UP_PTS (2 vol points) since the previous record at the same ATM → both sides of that symbol.
 *   burst         STOCK minute-volume burst on the SAMPLED blast-watch minutes (what the bot saw live):
 *                 census burstSignals (≥ 3× the 20-bar mean, ≥ 5 lots).
 *   news          as in class 1. gap as in class 2 (event at 09:15).
 *   Lookback 60 min (census SIGN_LOOKBACK_MIN); gap 30 min.
 * PRECISION (false-positive side): unit = (symbol, side, 5-min bucket) of the TRACKED universe (every sampled
 *   contract's symbol + side, not only the fetched ones). An event is a hit when a 2X move on the same symbol + side
 *   STARTS in [t, t + 60 min) (gap: [09:15, 09:45]). Base = the same hit rate for EVERY universe cluster at the
 *   event's own bucket (time-of-day matched). lift = precision / base, Wilson 95 %.
 * RANDOM: recall vs two shuffles (1,000 draws, seed 135): TIME (same cluster, time uniform 09:15–15:30) and
 *   CLUSTER (same time, random symbol of the same segment). "Beats random" = recall > BOTH p95.
 * HYPOTHESIS GATE (forward only, never on 10-09 / 10-12): n ≥ 30 moves per class, recall > random p95,
 *   precision lift Wilson-low > 1, precision ≥ 2 × base.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');
const CC = require(path.join(ROOT, 'tools', 'capture-census.js'));
const IST = 5.5 * 3600e3;

const PREREG = Object.freeze({
  fixedAt: '2026-10-13T02:20+05:30',
  NEWS_N_MIN: 60,
  GAP_X: Object.freeze({ STOCK: 0.015, INDEX: 0.0075 }),
  GAP_START_WITHIN_MIN: 30,
  LOTTERY_Z: 5,
  SQUEEZE_SHARE: 0.5,
  SLOW_Y: 0.20,
  LOOKBACK_MIN: 60,
  HORIZON_MIN: 60,
  BUCKET_MIN: 5,
  IV_UP_PTS: 2,
  RANDOM_ITER: 1000,
  RANDOM_SEED: 135,
  CLASS_ORDER: Object.freeze(['NEWS', 'GAP', 'LOTTERY', 'SQUEEZE', 'SLOW', 'OTHER']),
  INDEX_MACRO_KINDS: Object.freeze(['GLOBAL', 'REGULATOR']),
  GATE: Object.freeze({ minN: 30, liftLowAbove: 1, precisionVsBase: 2 }),
});
const INDICES = new Set(['NIFTY', 'BANKNIFTY', 'SENSEX', 'FINNIFTY', 'MIDCPNIFTY', 'BANKEX']);

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const r2 = (v) => (isNum(v) ? Math.round(v * 100) / 100 : null);
const r3 = (v) => (isNum(v) ? Math.round(v * 1000) / 1000 : null);
const dayStartUtc = (day) => Date.parse(day + 'T00:00:00Z') - IST;
const atMin = (day, m) => dayStartUtc(day) + m * 60e3;
const istMin = (t) => { const d = new Date(t + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const hm = (t) => (isNum(t) ? new Date(t + IST).toISOString().slice(11, 16) : null);
const OPEN = 9 * 60 + 15, CLOSE = 15 * 60 + 30;

/* ─────────────────────────── pure maths ─────────────────────────── */

function wilson(k, n, z = 1.96) {
  if (!n) return { p: null, lo: null, hi: null };
  const p = k / n, d = 1 + z * z / n, c = p + z * z / (2 * n), w = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n));
  return { p: r3(p), lo: r3((c - w) / d), hi: r3((c + w) / d) };
}

function gapPct(open, prevClose) { return isNum(open) && isNum(prevClose) && prevClose > 0 ? open / prevClose - 1 : null; }

/**
 * 5-min contributions of the move start → peak. bars: [{t,o,h,l,c}] 1-min (any order). Returns
 * { contrib:[{bucket,ret}], total, maxShare, maxBarRet } with sum(ln) === ln(peak/start).
 */
function fiveMinPath(bars, start, peak, bucketMin = PREREG.BUCKET_MIN) {
  const total = Math.log(peak.price / start.price);
  const inMove = bars.filter((b) => isNum(b.t) && b.t >= start.t && b.t <= peak.t && isNum(b.c) && b.c > 0).sort((a, b) => a.t - b.t);
  const buckets = new Map();
  for (const b of inMove) { const k = Math.floor(istMin(b.t) / bucketMin) * bucketMin; buckets.set(k, b.c); }
  const peakBucket = Math.floor(istMin(peak.t) / bucketMin) * bucketMin;
  buckets.set(peakBucket, peak.price);
  const keys = [...buckets.keys()].sort((a, b) => a - b).filter((k) => k <= peakBucket);
  let ref = start.price; const contrib = [];
  for (const k of keys) { const end = buckets.get(k); contrib.push({ bucket: k, ln: Math.log(end / ref) }); ref = end; }
  const maxLn = contrib.reduce((m, x) => Math.max(m, x.ln), -Infinity);
  return { contrib, total, maxShare: total > 0 ? maxLn / total : null, maxBarRet: isNum(maxLn) ? Math.exp(maxLn) - 1 : null };
}

/** flags + primary class of one move. f = { newsHit, gap, src, startMin, startPrice, expiry, day, path } */
function classify(f) {
  const flags = {};
  flags.NEWS = !!f.newsHit;
  const gx = PREREG.GAP_X[f.src] || PREREG.GAP_X.STOCK;
  flags.GAP = isNum(f.gap) && Math.abs(f.gap) >= gx && isNum(f.startMin) && f.startMin - OPEN <= PREREG.GAP_START_WITHIN_MIN;
  flags.LOTTERY = (isNum(f.startPrice) && f.startPrice < PREREG.LOTTERY_Z) || (!!f.expiry && f.expiry === f.day);
  const p = f.path;
  flags.SQUEEZE = !!p && isNum(p.maxShare) && p.maxShare >= PREREG.SQUEEZE_SHARE;
  flags.SLOW = !!p && isNum(p.maxBarRet) && p.maxBarRet <= PREREG.SLOW_Y && !flags.SQUEEZE;
  flags.OTHER = false;
  let primary = PREREG.CLASS_ORDER.find((c) => c !== 'OTHER' && flags[c]) || 'OTHER';
  if (primary === 'OTHER') flags.OTHER = true;
  return { primary, flags, shape: flags.SQUEEZE ? 'SQUEEZE' : flags.SLOW ? 'SLOW' : p ? 'STEP' : 'UNKNOWN' };
}

/** news observable time: seen since the previous session close, never before 09:15 of the day; else null */
function newsEffTime(seen, day, prevDay) {
  if (!isNum(seen)) return null;
  const from = atMin(prevDay, CLOSE), open = atMin(day, OPEN), close = atMin(day, CLOSE);
  if (seen < from || seen >= close) return null;
  return Math.max(seen, open);
}

/** events strictly in [start - lookback, start) on the move's cluster → earliest or null */
function earliestBefore(events, startT, lookbackMin) {
  let best = null;
  for (const e of events) if (e.t < startT && e.t >= startT - lookbackMin * 60e3 && (!best || e.t < best.t)) best = e;
  return best;
}

/** dedupe events to one per (cluster, bucket) keeping the earliest */
function bucketise(events) {
  const m = new Map();
  for (const e of events) {
    const b = Math.floor(istMin(e.t) / PREREG.BUCKET_MIN) * PREREG.BUCKET_MIN;
    const k = `${e.cluster}|${e.day}|${b}`; const x = m.get(k);
    if (!x || e.t < x.t) m.set(k, { ...e, bucket: b });
  }
  return [...m.values()];
}

/** move starts per cluster|day → sorted start times */
function startsIndex(moves) {
  const ix = new Map();
  for (const mv of moves) { const k = `${mv.sym}|${mv.side}|${mv.day}`; (ix.get(k) || ix.set(k, []).get(k)).push(mv.start.t); }
  for (const a of ix.values()) a.sort((x, y) => x - y);
  return ix;
}
const hitAt = (starts, t, horizonMin) => !!starts && starts.some((s) => s >= t && s < t + horizonMin * 60e3);

/**
 * precision of bucketised events vs a time-matched base. universe: Map(day → [cluster]) ; horizon in minutes.
 * gapMode: the hit window is [09:15, 09:15 + GAP_START_WITHIN_MIN].
 */
function precisionOf(events, ix, universe, horizonMin) {
  let k = 0, baseSum = 0;
  const baseCache = new Map();
  for (const e of events) {
    if (hitAt(ix.get(`${e.cluster}|${e.day}`), e.t, horizonMin)) k++;
    const bk = `${e.day}|${e.src}|${e.bucket}`;
    if (!baseCache.has(bk)) {
      const cl = (universe.get(e.day) || []).filter((c) => c.src === e.src);
      const tb = atMin(e.day, e.bucket);   /* base at the bucket start (window ≥ the event's own) → conservative lift */
      const h = cl.filter((c) => hitAt(ix.get(`${c.cluster}|${e.day}`), tb, horizonMin)).length;
      baseCache.set(bk, cl.length ? h / cl.length : 0);
    }
    baseSum += baseCache.get(bk);
  }
  const n = events.length, w = wilson(k, n), base = n ? baseSum / n : null;
  return { n, hits: k, precision: w.p, lo: w.lo, hi: w.hi, base: r3(base), lift: base > 0 && n ? r2(k / n / base) : null, liftLo: base > 0 && isNum(w.lo) ? r2(w.lo / base) : null };
}

/**
 * recall of moves by events (cluster + time) + TIME / CLUSTER shuffles. groups: { name: [move indexes] } — every
 * group is scored on the SAME random draws. Returns { name: {n, k, recall, lo, hi, timeMean, timeP95, clusterMean,
 * clusterP95, beatsRandom} }.
 */
function recallGroups(moves, events, lookbackMin, universe, groups, opts = {}) {
  const ck = (mv) => `${mv.sym}|${mv.side}|${mv.day}`;
  const by = new Map();
  for (const e of events) { const k = `${e.cluster}|${e.day}`; (by.get(k) || by.set(k, []).get(k)).push(e); }
  const inWin = (t, mv) => t < mv.start.t && t >= mv.start.t - lookbackMin * 60e3;
  const realHit = moves.map((mv) => (by.get(ck(mv)) || []).some((e) => inWin(e.t, mv)));
  const iter = opts.iter == null ? PREREG.RANDOM_ITER : opts.iter;
  const R = CC.rng(opts.seed == null ? PREREG.RANDOM_SEED : opts.seed);
  /* needed clusters per day+segment, and the pool size they sit in */
  const movesByKey = new Map(); moves.forEach((mv, i) => { (movesByKey.get(ck(mv)) || movesByKey.set(ck(mv), []).get(ck(mv))).push(i); });
  const poolInfo = new Map();
  for (const e of events) {
    const pk = `${e.day}|${e.src}`; if (poolInfo.has(pk)) continue;
    const pool = (universe.get(e.day) || []).filter((c) => c.src === e.src);
    const needed = pool.map((c) => `${c.cluster}|${e.day}`).filter((k) => movesByKey.has(k));
    poolInfo.set(pk, { size: pool.length, needed });
  }
  const names = Object.keys(groups);
  const tRec = Object.fromEntries(names.map((g) => [g, []])), cRec = Object.fromEntries(names.map((g) => [g, []]));
  const span = (CLOSE - OPEN) * 60e3;
  for (let it = 0; it < iter; it++) {
    /* TIME shuffle: same cluster, uniform session time */
    const th = moves.map((mv) => { const ev = by.get(ck(mv)) || []; const lo = atMin(mv.day, OPEN); for (let q = 0; q < ev.length; q++) if (inWin(lo + R() * span, mv)) return true; return false; });
    /* CLUSTER shuffle: same time, a uniformly drawn cluster of the same segment + day (only draws that land on a move's cluster matter) */
    const ch = new Array(moves.length).fill(false);
    for (const e of events) {
      const P = poolInfo.get(`${e.day}|${e.src}`); if (!P || !P.size) continue;
      const idx = Math.floor(R() * P.size); if (idx >= P.needed.length) continue;
      for (const mi of movesByKey.get(P.needed[idx])) if (!ch[mi] && inWin(e.t, moves[mi])) ch[mi] = true;
    }
    for (const g of names) { const ix = groups[g]; if (!ix.length) continue; tRec[g].push(ix.filter((i) => th[i]).length / ix.length); cRec[g].push(ix.filter((i) => ch[i]).length / ix.length); }
  }
  const p95 = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return r3(s[Math.floor(0.95 * (s.length - 1))]); };
  const mean = (a) => (a.length ? r3(a.reduce((s, v) => s + v, 0) / a.length) : null);
  const out = {};
  for (const g of names) {
    const ix = groups[g]; const n = ix.length, k = ix.filter((i) => realHit[i]).length, w = wilson(k, n);
    const tp = p95(tRec[g]), cp = p95(cRec[g]);
    out[g] = { n, k, recall: w.p, lo: w.lo, hi: w.hi, timeMean: mean(tRec[g]), timeP95: tp, clusterMean: mean(cRec[g]), clusterP95: cp, beatsRandom: n > 0 && iter > 0 ? (k / n > tp && k / n > cp) : null };
  }
  return out;
}
const recallOf = (moves, events, lookbackMin, universe, opts = {}) => recallGroups(moves, events, lookbackMin, universe, { all: moves.map((_, i) => i) }, opts).all;

/** per-rule offset (alert − start, minutes; negative = before) of the FIRST matching alert before t2 */
function ruleOffsets(mv, alerts) {
  const out = {};
  const until = isNum(mv.t2) ? mv.t2 : mv.peak.t;
  for (const a of alerts) {
    if (a.kind !== 'predictive' || !isNum(a.at) || a.at >= until || !CC.matches(a, mv)) continue;
    const k = a.rule;
    if (!out[k] || a.at < out[k].at) out[k] = { at: a.at, off: r2((a.at - mv.start.t) / 60e3), delivery: a.delivery };
  }
  return out;
}

const quant = (a, p) => r2(CC.quantile(a, p));

/* ─────────────────────────── loaders (stored files, read-only) ─────────────────────────── */

function readJsonl(file) {
  if (!fs.existsSync(file)) return [];
  const rows = [];
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) { if (!line.trim()) continue; try { rows.push(JSON.parse(line)); } catch (e) { /* counted by the caller via length; unparsable lines are skipped */ } }
  return rows;
}

function deliveryOf(a) {
  if (a.infoOnly === true) return 'INFO_ONLY';
  if (Array.isArray(a.delivered) && a.delivered.some((d) => d && d.ok)) return 'DELIVERED';
  return 'LOGGED';
}

function officialBars(day) {
  const f = path.join(ROOT, 'bt-data', 'official-opt-1min', `${day}.json.gz`);
  if (!fs.existsSync(f)) return null;
  const d = JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString('utf8'));
  const exact = new Map(), loose = new Map();
  for (const [k, leg] of Object.entries(d.legs || {})) {
    const bars = (leg.rows || []).filter((r) => isNum(r[0]) && r[4] > 0).map((r) => ({ t: Math.floor(r[0] / 60e3) * 60e3, o: r[1], h: r[2], l: r[3], c: r[4], v: r[5], valid: true })).sort((a, b) => a.t - b.t);
    exact.set(k, bars); const [s, ty, st] = k.split('|'); const lk = `${s}|${ty}|${Number(st)}`; if (!loose.has(lk)) loose.set(lk, bars);
  }
  return (sym, side, strike, expiry) => exact.get(`${sym}|${side}|${Number(strike)}|${expiry || ''}`) || ((!expiry || INDICES.has(sym)) ? loose.get(`${sym}|${side}|${Number(strike)}`) : null) || null;
}

function bhavDay(day) {
  const f = path.join(ROOT, 'bt-data', 'bhav-equity', `eq-${day.replace(/-/g, '')}.csv.gz`);
  if (!fs.existsSync(f)) return null;
  const lines = zlib.gunzipSync(fs.readFileSync(f)).toString('utf8').split('\n');
  const hdr = lines[0].split(','); const ix = (n) => hdr.indexOf(n);
  const m = new Map();
  for (const l of lines.slice(1)) { const c = l.split(','); if (c.length < 7) continue; m.set(c[ix('sym')], { open: Number(c[ix('open')]), prevClose: Number(c[ix('prevClose')]) }); }
  return m;
}

const IDX_FILES = { NIFTY: 'nifty-1min.json', BANKNIFTY: 'banknifty-1min.json', SENSEX: 'sensex-1min.json', FINNIFTY: 'finnifty-1min.json', MIDCPNIFTY: 'midcpnifty-1min.json' };
function indexGap(sym, day, cache) {
  if (!IDX_FILES[sym]) return null;
  if (!cache[sym]) { const f = path.join(ROOT, 'bt-data', IDX_FILES[sym]); cache[sym] = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : []; }
  const rows = cache[sym];
  let open = null, prevClose = null;
  for (const r of rows) {
    const d = String(r[0]).slice(0, 10);
    if (d < day) prevClose = r[4];
    else if (d === day && String(r[0]).slice(11, 16) === '09:15') { open = r[1]; break; }
    else if (d > day) break;
  }
  return gapPct(open, prevClose);
}

function prevTradingDay(day) {
  const files = fs.readdirSync(path.join(ROOT, 'bt-data', 'bhav-equity')).filter((f) => /^eq-\d{8}\.csv\.gz$/.test(f)).map((f) => `${f.slice(3, 7)}-${f.slice(7, 9)}-${f.slice(9, 11)}`).filter((d) => d < day).sort();
  return files[files.length - 1];
}

/** news items (news-panel + nse-filings) with the EARLIEST time our logger stored them */
function newsItems(days) {
  const byId = new Map();
  const add = (id, seen, syms, kind, title) => { const x = byId.get(id); if (!x || seen < x.seen) byId.set(id, { id, seen, syms, kind, title }); };
  for (const d of days) {
    for (const r of readJsonl(path.join(ROOT, 'data', 'news-panel', `${d}.jsonl`))) if (r && r.id && isNum(r.seen)) add(r.id, r.seen, Array.isArray(r.symbols) ? r.symbols : [], r.kind || null, r.title || '');
    for (const r of readJsonl(path.join(ROOT, 'data', 'nse-filings', `${d}.jsonl`))) {
      const seen = Date.parse(r.seenAt); if (!r.symbol || !isNum(seen)) continue;
      add(`nse|${r.symbol}|${r.sortTime}|${r.subject}`, seen, [r.symbol], 'FILING', r.subject || '');
    }
  }
  return [...byId.values()];
}

function universeOf(day) {
  const dirs = { optCandles: path.join(ROOT, 'data', 'opt-candles'), optArchive: path.join(ROOT, 'market-data', 'opt-candles-archive'), blastMin: path.join(ROOT, 'data', 'blast-watch', 'min'), writing: path.join(ROOT, 'data', 'writing-flow') };
  const clusters = new Map();
  const stk = CC.loadStockDay(day, dirs);
  const lots = CC.loadLots(day, dirs).lots;
  const bursts = [];
  if (stk && stk.series) {
    for (const [k, snaps] of stk.series) {
      const [sym, side] = k.split('|'); if (side !== 'CE' && side !== 'PE') continue;
      clusters.set(`${sym}|${side}`, { cluster: `${sym}|${side}`, sym, side, src: 'STOCK' });
      const lot = lots.get(sym) || null;
      for (const b of CC.burstSignals(k, sym, side, CC.stockBars(snaps, (lot || 1)), lot)) bursts.push({ t: b.t, sym, side });
    }
  }
  try {
    const d = require(path.join(ROOT, 'opt-candles-archive.js')).readDay(day, { dir: dirs.optCandles, to: dirs.optArchive });
    for (const k of Object.keys((d && d.series) || {})) { const [sym, , side] = k.split('|'); if (side === 'CE' || side === 'PE') clusters.set(`${sym}|${side}`, { cluster: `${sym}|${side}`, sym, side, src: 'INDEX' }); }
  } catch (e) { /* no index candles stored for the day → the INDEX universe is empty and the report says n = 0 */ }
  return { clusters: [...clusters.values()], bursts };
}

/* ─────────────────────────── the study ─────────────────────────── */

/** the census file of a day: official first, the sampled one only when opts.allowSampled; null when neither */
function censusFileOf(day, opts = {}) {
  const off = path.join(ROOT, 'data', 'capture-census', 'official', `${day}.json`);
  if (fs.existsSync(off)) return { file: off, bars: 'official' };
  const smp = path.join(ROOT, 'data', 'capture-census', `${day}.json`);
  if (opts.allowSampled && fs.existsSync(smp)) return { file: smp, bars: 'sampled' };
  return null;
}

/** every day ≥ since with a census file (official, or sampled when allowSampled) */
function censusDaysSince(since, opts = {}) {
  const set = new Set();
  const add = (d) => { try { for (const f of fs.readdirSync(d)) if (/^\d{4}-\d{2}-\d{2}\.json$/.test(f) && f.slice(0, 10) >= since) set.add(f.slice(0, 10)); } catch (e) { if (e.code !== 'ENOENT') throw e; } };
  add(path.join(ROOT, 'data', 'capture-census', 'official'));
  if (opts.allowSampled) add(path.join(ROOT, 'data', 'capture-census'));
  return [...set].sort();
}

function study(days, opts = {}) {
  const allMoves = [], events = { news: [], gap: [], writing: [], ema: [], burst: [], iv: [] }, alertEvents = {};
  const universe = new Map(), notes = [], idxCache = {}, censusBars = {};
  const cardsDir = path.join(ROOT, JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'alerts.json'), 'utf8')).inputs.emaCardsDir);
  for (const day of days) {
    /* T154 (2026-10-13): the growing forward sample — official census preferred; with opts.allowSampled a day that
       has only the sampled census is used and marked; a day with neither is skipped with a note (never a throw) */
    const cf = censusFileOf(day, opts);
    if (!cf) { notes.push(`${day}: no capture census (official${opts.allowSampled ? ' or sampled' : ''}) — day skipped`); continue; }
    if (cf.bars === 'sampled') notes.push(`${day}: SAMPLED census used (no official bars for the day)`);
    const cen = require(path.join(ROOT, 'safe-write.js')).readJsonSync(cf.file);
    if ((cen.moves || []).some((x) => x.is2x && !x.capture)) { notes.push(`${day}: census has no alert log (capture null) — day skipped`); continue; }
    censusBars[day] = cf.bars;
    const OB = officialBars(day);
    const prev = prevTradingDay(day);
    const bhav = bhavDay(day);
    if (!bhav) notes.push(`${day}: no bhav-equity file — STOCK gap unknown`);
    const U = universeOf(day);
    const clusterSet = new Set(U.clusters.map((c) => c.cluster));
    universe.set(day, U.clusters);
    const srcOf = (sym) => (INDICES.has(sym) ? 'INDEX' : 'STOCK');
    const ev = (sym, side, t, extra = {}) => ({ cluster: `${sym}|${side}`, sym, side, t, day, src: srcOf(sym), ...extra });
    /* alerts */
    const raw = readJsonl(path.join(ROOT, 'data', 'alerts-engine', `alerts-${day}.jsonl`)).filter((a) => a && a.day === day && isNum(a.at));
    const alerts = raw.map((a) => ({ ...CC.normAlert(a), delivery: deliveryOf(a) }));
    for (const a of alerts) {
      if (a.kind !== 'predictive' || !a.sym || !a.side || !clusterSet.has(`${a.sym}|${a.side}`)) continue;
      (alertEvents[a.rule] = alertEvents[a.rule] || []).push(ev(a.sym, a.side, a.at, { delivery: a.delivery }));
    }
    /* news */
    const nd = []; for (let k = 0; k < 5; k++) nd.push(new Date(Date.parse(day) - k * 864e5).toISOString().slice(0, 10));
    const items = newsItems(nd);
    const newsBySym = new Map();
    for (const it of items) {
      const te = newsEffTime(it.seen, day, prev); if (te == null) continue;
      const syms = new Set(it.syms.filter((s) => typeof s === 'string'));
      if (PREREG.INDEX_MACRO_KINDS.includes(it.kind)) for (const s of INDICES) syms.add(s);
      for (const s of syms) { (newsBySym.get(s) || newsBySym.set(s, []).get(s)).push({ t: te, title: it.title, kind: it.kind }); for (const side of ['CE', 'PE']) if (clusterSet.has(`${s}|${side}`)) events.news.push(ev(s, side, te)); }
    }
    /* gap */
    const gapOf = (sym) => (INDICES.has(sym) ? indexGap(sym, day, idxCache) : bhav && bhav.get(sym) ? gapPct(bhav.get(sym).open, bhav.get(sym).prevClose) : null);
    const gapSyms = new Set(U.clusters.map((c) => c.sym));
    for (const s of gapSyms) { const g = gapOf(s); const gx = PREREG.GAP_X[srcOf(s)]; if (isNum(g) && Math.abs(g) >= gx) for (const side of ['CE', 'PE']) if (clusterSet.has(`${s}|${side}`)) events.gap.push(ev(s, side, atMin(day, OPEN), { gap: g })); }
    /* writing-flow + EMA cards */
    for (const r of readJsonl(path.join(ROOT, 'data', 'writing-flow', `${day}.jsonl`))) {
      if (!r || r.k !== 'candle' || !Array.isArray(r.rows) || !isNum(r.close)) continue;
      for (const row of r.rows) for (const side of ['CE', 'PE']) if (CC.SIGN_CLASSES[side].includes(row[2]) && clusterSet.has(`${r.sym}|${side}`)) events.writing.push(ev(r.sym, side, r.close));
    }
    for (const c of readJsonl(path.join(cardsDir, `cards-${day}.jsonl`))) if (c && (c.leg === 'CE' || c.leg === 'PE') && isNum(c.barEnd) && clusterSet.has(`${c.symbol}|${c.leg}`)) events.ema.push(ev(c.symbol, c.leg, c.barEnd));
    for (const b of U.bursts) events.burst.push(ev(b.sym, b.side, b.t));
    for (const r of readJsonl(path.join(ROOT, 'data', 'stock-options', `${day}.jsonl`))) {
      const d = r && r.ok && r.delta; if (!d || !isNum(d.atmIv) || d.sameAtm === false || !isNum(r.at)) continue;
      if (d.atmIv >= PREREG.IV_UP_PTS) for (const side of ['CE', 'PE']) if (clusterSet.has(`${r.symbol}|${side}`)) events.iv.push(ev(r.symbol, side, r.at));
    }
    /* moves */
    const delivered = alerts.filter((a) => a.delivery === 'DELIVERED');
    for (const m of cen.moves.filter((x) => x.is2x)) {
      const bars = OB ? OB(m.sym, m.side, m.strike, m.src === 'STOCK' ? m.expiry : null) : null;
      const mv = { ...m, day, bars: bars || [] };
      const pth = bars && bars.length ? fiveMinPath(bars, m.start, m.peak) : null;
      const nb = earliestBefore(newsBySym.get(m.sym) || [], m.start.t, PREREG.NEWS_N_MIN);
      const g = gapOf(m.sym);
      const cls = classify({ newsHit: !!nb, gap: g, src: m.src, startMin: istMin(m.start.t), startPrice: m.start.price, expiry: m.expiry, day, path: pth });
      const offs = ruleOffsets(mv, alerts);
      const capDel = CC.captureOf(mv, delivered);
      const lateAll = Object.values(offs).filter((o) => o.off >= 0).sort((a, b) => a.off - b.off)[0] || null;
      allMoves.push({
        id: m.id, day, src: m.src, sym: m.sym, side: m.side, strike: m.strike, expiry: m.expiry, step: m.step,
        start: m.start, peak: m.peak, t2: m.t2, multiple: m.multiple, status: m.capture.status, statusDelivered: capDel.status,
        cls: cls.primary, flags: cls.flags, shape: cls.shape, gap: r3(g), news: nb ? { hm: hm(nb.t), minBefore: r2((m.start.t - nb.t) / 60e3), title: String(nb.title).slice(0, 90) } : null,
        maxShare: pth ? r3(pth.maxShare) : null, maxBarRet: pth ? r3(pth.maxBarRet) : null,
        offsets: offs, xAtFirstLate: lateAll ? CC.xAt(mv, lateAll.at) : null,
      });
    }
  }
  /* bucketised event sets */
  const EV = {};
  for (const [k, v] of Object.entries(events)) EV[k] = bucketise(v);
  for (const [rule, v] of Object.entries(alertEvents)) EV[`alert:${rule}`] = bucketise(v);
  EV['alert:any'] = bucketise([].concat(...Object.values(alertEvents)));
  EV['alert:delivered'] = bucketise([].concat(...Object.values(alertEvents)).filter((e) => e.delivery === 'DELIVERED'));
  const ix = startsIndex(allMoves);
  return { days, prereg: PREREG, moves: allMoves, EV, ix, universe, notes, iter: opts.iter, censusBars };
}

/* ─────────────────────────── summaries ─────────────────────────── */

function summarise(S, opts = {}) {
  const segs = ['STOCK', 'INDEX'];
  const out = { prereg: S.prereg, days: S.days, notes: S.notes, n: {}, classTable: {}, flagTable: {}, leadLag: {}, noAlert: {}, observables: {}, earliest: {} };
  const missLate = (m) => m.status !== 'EARLY';
  for (const seg of segs) {
    const M = S.moves.filter((m) => m.src === seg);
    out.n[seg] = { all: M.length, missedLate: M.filter(missLate).length, EARLY: M.filter((m) => m.status === 'EARLY').length, LATE: M.filter((m) => m.status === 'LATE').length, MISSED: M.filter((m) => m.status === 'MISSED').length, earlyDelivered: M.filter((m) => m.statusDelivered === 'EARLY').length, clusters: new Set(M.map((m) => `${m.day}|${m.sym}|${m.side}`)).size };
    const ct = {}, ft = {};
    for (const c of PREREG.CLASS_ORDER) {
      const inC = M.filter((m) => m.cls === c), ml = inC.filter(missLate);
      ct[c] = { missedLate: ml.length, shareMissedLate: M.filter(missLate).length ? r3(ml.length / M.filter(missLate).length) : null, MISSED: inC.filter((m) => m.status === 'MISSED').length, LATE: inC.filter((m) => m.status === 'LATE').length, EARLY: inC.filter((m) => m.status === 'EARLY').length, all: inC.length, clusters: new Set(inC.map((m) => `${m.day}|${m.sym}|${m.side}`)).size };
      ft[c] = M.filter((m) => m.flags[c]).length;
    }
    ft.shapeSQUEEZE = M.filter((m) => m.shape === 'SQUEEZE').length; ft.shapeSLOW = M.filter((m) => m.shape === 'SLOW').length; ft.shapeSTEP = M.filter((m) => m.shape === 'STEP').length; ft.shapeUNKNOWN = M.filter((m) => m.shape === 'UNKNOWN').length;
    /* multi-label flags among MISSED + LATE only, and the SENSITIVITY "primary class if NEWS is skipped" (reported,
       labelled post-hoc: the NEWS flag fires on most symbols every day, see the news precision) */
    const ML = M.filter(missLate);
    ft.missedLate = Object.fromEntries(['NEWS', 'GAP', 'LOTTERY', 'SQUEEZE', 'SLOW', 'STEP'].map((c) => [c, c === 'STEP' ? ML.filter((m) => m.shape === 'STEP').length : ML.filter((m) => m.flags[c]).length]));
    const noNews = {};
    for (const m of ML) { const c = ['GAP', 'LOTTERY', 'SQUEEZE', 'SLOW'].find((k) => m.flags[k]) || 'OTHER'; noNews[c] = (noNews[c] || 0) + 1; }
    ft.missedLatePrimaryWithoutNews = noNews;
    out.classTable[seg] = ct; out.flagTable[seg] = ft;
    /* lead / lag: per class (all rules pooled = first alert of any rule) and per rule × delivery */
    const ll = { byClass: {}, byRule: {} };
    for (const c of PREREG.CLASS_ORDER.concat(['ALL'])) {
      const inC = c === 'ALL' ? M : M.filter((m) => m.cls === c);
      const first = inC.map((m) => Object.values(m.offsets).reduce((b, o) => (b == null || o.off < b ? o.off : b), null)).filter(isNum);
      const firstDel = inC.map((m) => Object.values(m.offsets).filter((o) => o.delivery === 'DELIVERED').reduce((b, o) => (b == null || o.off < b ? o.off : b), null)).filter(isNum);
      ll.byClass[c] = { n: inC.length, withAlert: first.length, p25: quant(first, 0.25), median: quant(first, 0.5), p75: quant(first, 0.75), noAlert: inC.length - first.length, noAlertShare: inC.length ? r3((inC.length - first.length) / inC.length) : null, withDelivered: firstDel.length, deliveredMedian: quant(firstDel, 0.5), noDeliveredShare: inC.length ? r3((inC.length - firstDel.length) / inC.length) : null };
    }
    const rules = new Set(); for (const m of M) for (const r of Object.keys(m.offsets)) rules.add(r);
    for (const r of rules) {
      for (const dl of ['ALL', 'DELIVERED', 'INFO_ONLY', 'LOGGED']) {
        const offs = M.map((m) => m.offsets[r]).filter((o) => o && (dl === 'ALL' || o.delivery === dl)).map((o) => o.off);
        if (!offs.length) continue;
        ll.byRule[`${r}|${dl}`] = { n: offs.length, early: offs.filter((o) => o < 0).length, p25: quant(offs, 0.25), median: quant(offs, 0.5), p75: quant(offs, 0.75), byClass: Object.fromEntries(PREREG.CLASS_ORDER.map((c) => { const o = M.filter((m) => m.cls === c).map((m) => m.offsets[r]).filter((x) => x && (dl === 'ALL' || x.delivery === dl)).map((x) => x.off); return [c, o.length ? { n: o.length, median: quant(o, 0.5) } : null]; })) };
      }
    }
    const lateX = M.filter((m) => m.status === 'LATE' && isNum(m.xAtFirstLate)).map((m) => m.xAtFirstLate);
    ll.lateXAtFirstAlert = { n: lateX.length, p25: quant(lateX, 0.25), median: quant(lateX, 0.5), p75: quant(lateX, 0.75) };
    out.leadLag[seg] = ll;
    /* observables: recall per class (within lookback) + precision on the whole universe */
    const ob = {};
    for (const [name, evs] of Object.entries(S.EV)) {
      const E = evs.filter((e) => e.src === seg);
      if (!E.length) continue;
      const isGap = name === 'gap';
      const look = isGap ? PREREG.GAP_START_WITHIN_MIN : PREREG.LOOKBACK_MIN, hor = isGap ? PREREG.GAP_START_WITHIN_MIN : PREREG.HORIZON_MIN;
      const prec = precisionOf(E, S.ix, S.universe, hor);
      const groups = { ALL: M.map((_, i) => i), MISSED_LATE: M.map((m, i) => (missLate(m) ? i : -1)).filter((i) => i >= 0) };
      for (const c of PREREG.CLASS_ORDER) groups[c] = M.map((m, i) => (m.cls === c ? i : -1)).filter((i) => i >= 0);
      const rec = recallGroups(M, E, look, S.universe, groups, { iter: opts.iter, seed: PREREG.RANDOM_SEED });
      ob[name] = { events: E.length, precision: prec, recall: rec };
    }
    out.observables[seg] = ob;
    /* earliest observable per move (any source) */
    const er = {};
    const EI = {};
    for (const [name, evs] of Object.entries(S.EV)) { if (name === 'alert:any' || name === 'alert:delivered') continue; const mp = new Map(); for (const x of evs) { const k = `${x.cluster}|${x.day}`; (mp.get(k) || mp.set(k, []).get(k)).push(x); } EI[name] = mp; }
    for (const c of PREREG.CLASS_ORDER) {
      const inC = M.filter((m) => m.cls === c); if (!inC.length) continue;
      const cnt = {}; const leads = [];
      for (const m of inC) {
        let best = null;
        for (const [name, mp] of Object.entries(EI)) {
          const look = name === 'gap' ? PREREG.GAP_START_WITHIN_MIN : PREREG.LOOKBACK_MIN;
          const e = earliestBefore(mp.get(`${m.sym}|${m.side}|${m.day}`) || [], m.start.t, look);
          if (e && (!best || e.t < best.t)) best = { t: e.t, name };
        }
        cnt[best ? best.name : 'none'] = (cnt[best ? best.name : 'none'] || 0) + 1;
        if (best) leads.push((m.start.t - best.t) / 60e3);
      }
      er[c] = { n: inC.length, firstSource: cnt, leadMedianMin: quant(leads, 0.5) };
    }
    out.earliest[seg] = er;
  }
  return out;
}

function main(argv) {
  const di = argv.indexOf('--days'), si = argv.indexOf('--since'), allowSampled = argv.includes('--allow-sampled');
  const days = di >= 0 ? argv[di + 1].split(',') : si >= 0 ? censusDaysSince(argv[si + 1], { allowSampled }) : ['2026-10-09', '2026-10-12'];
  const oi = argv.indexOf('--out'); const ii = argv.indexOf('--iter');
  if (!days.length) { const res = { tool: 'tools/miss-study.js (T135)', generatedAt: new Date().toISOString(), brokerCalls: 0, days: [], why: 'no census day in range yet' }; if (oi >= 0) require(path.join(ROOT, 'safe-write.js')).writeJsonSync(argv[oi + 1], res); console.log(res.why); return res; }
  const S = study(days, { allowSampled });
  const sum = summarise(S, { iter: ii >= 0 ? Number(argv[ii + 1]) : PREREG.RANDOM_ITER });
  const res = { tool: 'tools/miss-study.js (T135)', generatedAt: new Date().toISOString(), brokerCalls: 0, censusBars: S.censusBars, ...sum, moves: S.moves.map(({ offsets, ...m }) => ({ ...m, startHm: hm(m.start.t), peakHm: hm(m.peak.t), offsets })) };
  if (oi >= 0) fs.writeFileSync(argv[oi + 1], JSON.stringify(res, null, 1));
  for (const seg of ['STOCK', 'INDEX']) console.log(seg, JSON.stringify(sum.n[seg]), JSON.stringify(Object.fromEntries(Object.entries(sum.classTable[seg]).map(([k, v]) => [k, v.missedLate]))));
  return res;
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { censusFileOf, censusDaysSince, universeOf, PREREG, wilson, gapPct, fiveMinPath, classify, newsEffTime, earliestBefore, bucketise, startsIndex, hitAt, precisionOf, recallOf, recallGroups, ruleOffsets, deliveryOf, study, summarise, main };
