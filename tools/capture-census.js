'use strict';
/**
 * capture-census — T39. Every option that went >= 2X (and >= 5X) inside one session, and whether ANY stored
 * alert named its underlying + side (+ strike within +/-2 strikes) BEFORE the move started.
 *
 * WHY: the alert summary counts alerts that later reached 2X; nothing counted the 2X moves that had NO alert.
 * Recall was Unknown. This reads stored files only (0 broker calls, no network) and writes
 * data/capture-census/<day>.json (one file per session) for the scorecard to join later.
 *
 * MOVE DEFINITION (precise; every constant is in DEF and copied into each output file):
 *   bars      INDEX  = data/opt-candles/<day>.json (or market-data/opt-candles-archive) 1-minute OHLC, CLOSED
 *                      candles only (start + 60 s <= 15:30 IST and <= the file's savedAt). The file stores no
 *                      volume, so the "N contracts at both ends" rule CANNOT be enforced for index options:
 *                      volumeChecked = false on every index move. Instead an endpoint candle must not be an
 *                      untraded print: O = H = L = C AND equal to the previous candle's close is skipped.
 *              STOCK  = data/blast-watch/min/<day>.jsonl.gz minute snapshots (LTP + cumulative day volume).
 *                      A snapshot has one price, so low = high = LTP. Minute volume = day volume now - day
 *                      volume at the immediately preceding consecutive minute; gaps/missing/reset counters
 *                      are unknown volume, never bridged with an older value. An endpoint needs >= N_LOTS lot(s) traded in its minute
 *                      (lot from data/writing-flow candle rows; unknown lot -> >= 1 unit, flagged lotKnown:false).
 *   window    bars starting 09:21 .. 15:29 IST ("first candle after 09:20").
 *   start     a valid bar's LOW, premium >= MIN_LOW (Rs 1, the same floor as the milestone rule's minLow).
 *   peak      a LATER valid bar's HIGH.
 *   move      the (start, peak) pair with the largest peak/start in the session (one move per contract per
 *             day, ties -> earliest). t1.5 / t2 / t5 = first bar after the start whose high reached 1.5x / 2x / 5x
 *             of the start price.
 *
 * CAPTURE (only days with a stored alerts-<day>.jsonl; other days -> capture null, reason listed):
 *   an alert MATCHES a move when same underlying AND same side (CE/PE) AND (alert has no strike OR its strike is
 *   within +/-2 strike steps) AND (expiry unknown on either side OR equal).
 *   EARLY  = a matching PREDICTIVE alert with time < start-bar start (conservative: an alert inside the start
 *            minute is not counted early).   LATE = start <= time < t2 bar start.   else MISSED.
 *   Not predictive (reported, never counted): milestone (a FACT: it fires because the price already rose),
 *   position/exit rules (posPremium, trailExit, ivCrush, dayStop, eodReminder), ops/info rules (rateLimit,
 *   dataHealth, digest, banList). Side-less rules (silentBuildup, oiWallShift, events, news) cannot match a
 *   side; they appear only as a "first visible sign".
 *   beforeHalf = a matching predictive alert fired before t1.5 (half of a 2X).
 *
 * FIRST VISIBLE SIGN (every move; the report lists it for MISSED ones): the earliest stored signal in the
 *   SIGN_LOOKBACK_MIN minutes before the start, on the same underlying and the move's side (or side-less):
 *   any alert (any rule) · writing-flow candle row within +/-2 strikes whose class bias points the move's way
 *   (CE: CB, CSC, PW — PE: PB, PSC, CW; writing-flow.js TYPES) · EMA-scanner card (symbol, leg = side) ·
 *   a volume burst in the contract's own minutes (STOCK only: minute volume >= 3x the mean of the previous 20
 *   minutes and >= 5 lots). move-watch rows and iv-oi-ema / oi-mismatch events are NOT stored as event logs
 *   (computed live), so they cannot be a sign here — said in every file (signSourcesMissing).
 *
 * RANDOM BASELINE: the day's predictive matched-capable alerts keep underlying, side, strike, rule; only their
 *   times are redrawn uniformly over 09:15..15:30 IST, RANDOM_ITER times (seeded). Expected EARLY recall and its
 *   95th percentile. Same matching code.
 *
 * Usage: node tools/capture-census.js            all stored days
 *        (EOD, T55: invoke after the close from a separately configured job — see buildDay)
 *        node tools/capture-census.js 2026-10-09  one day (or --day 2026-10-09)
 *        Multiple positional dates are supported; all arguments are validated before any input discovery.
 *        --bars sampled|official                 default sampled; invalid modes are rejected
 *        --no-write                               print the summary only
 * Publication requires usable observed price inputs and an absent destination; existing reports are preserved.
 * --no-write keeps missing/partial-input diagnostics available without publishing.
 * Paper / research only. No order code. Writes guarded new reports through safe-write.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const publication = require('./census-publication');

const ROOT = path.join(__dirname, '..');
const IST = 5.5 * 3600e3;

const DEF = Object.freeze({
  MIN_LOW: 1,
  WINDOW_FROM_MIN: 9 * 60 + 21,
  WINDOW_TO_MIN: 15 * 60 + 29,
  SESSION_OPEN_MIN: 9 * 60 + 15,
  SESSION_CLOSE_MIN: 15 * 60 + 30,
  N_LOTS: 1,
  STRIKE_TOL: 2,
  SIGN_LOOKBACK_MIN: 60,
  BURST_MULT: 3,
  BURST_BARS: 20,
  BURST_MIN_LOTS: 5,
  RANDOM_ITER: 2000,
  RANDOM_SEED: 39,
});

const FACT_RULES = new Set(['milestone']);
const POSITION_RULES = new Set(['posPremium', 'trailExit', 'ivCrush', 'dayStop', 'eodReminder']);
const OPS_RULES = new Set(['rateLimit', 'dataHealth', 'digest', 'banList']);
/** writing-flow.js TYPES bias, read the move's way (asserted equal to the live module in the test) */
const SIGN_CLASSES = Object.freeze({ CE: ['CB', 'CSC', 'PW'], PE: ['PB', 'PSC', 'CW'] });

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const istMin = (t) => { const d = new Date(t + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const hm = (t) => (isNum(t) ? new Date(t + IST).toISOString().slice(11, 16) : null);
const dayStartUtc = (day) => Date.parse(day + 'T00:00:00Z') - IST;
const atMin = (day, m) => dayStartUtc(day) + m * 60e3;
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const k = s.length >> 1; return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2; };
/* linear-interpolated quantile; quantile(a, 0.5) === median(a) */
const quantile = (a, p) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const pos = (s.length - 1) * p, k = Math.floor(pos); return k + 1 < s.length ? s[k] + (s[k + 1] - s[k]) * (pos - k) : s[k]; };
const r2 = (v) => (isNum(v) ? Math.round(v * 100) / 100 : null);

/* ─────────────────────────── pure: the move ─────────────────────────── */

/**
 * bars: [{ t, o, h, l, c, vol (minute volume or null), valid }] sorted by t (all inside the window).
 * Returns the best low-to-later-high move or null.
 */
function bestMove(bars, minLow = DEF.MIN_LOW) {
  let lowIdx = -1, best = null;
  for (let j = 0; j < bars.length; j++) {
    const b = bars[j];
    if (!b.valid) continue;
    if (lowIdx >= 0 && isNum(b.h)) {
      const mult = b.h / bars[lowIdx].l;
      if (!best || mult > best.multiple) best = { i: lowIdx, j, multiple: mult };
    }
    if (isNum(b.l) && b.l >= minLow && (lowIdx < 0 || b.l < bars[lowIdx].l)) lowIdx = j;
  }
  if (!best || !(best.multiple > 1)) return null;
  const L = bars[best.i].l;
  const firstAt = (k) => { for (let x = best.i + 1; x < bars.length; x++) { if (bars[x].valid && bars[x].h >= k * L) return bars[x].t; } return null; };
  return {
    start: { t: bars[best.i].t, price: L, vol: bars[best.i].vol },
    peak: { t: bars[best.j].t, price: bars[best.j].h, vol: bars[best.j].vol },
    multiple: best.multiple,
    t15: firstAt(1.5), t2: firstAt(2), t5: firstAt(5),
  };
}

/** index candles [t,o,h,l,c] -> bars (closed, in window, untraded flat prints invalid) */
function indexBars(day, candles, savedAt) {
  const out = [];
  let prevC = null;
  const sorted = [...candles].filter((c) => Array.isArray(c) && isNum(c[0])).sort((a, b) => a[0] - b[0]);
  for (const c of sorted) {
    const [t, o, h, l, cl] = c;
    const m = istMin(t);
    const closed = t + 60e3 <= atMin(day, DEF.SESSION_CLOSE_MIN) && (!isNum(savedAt) || t + 60e3 <= savedAt);
    const flat = o === h && h === l && l === cl && prevC !== null && cl === prevC;
    const ok = [o, h, l, cl].every(isNum) && l > 0;
    if (closed && m >= DEF.WINDOW_FROM_MIN && m <= DEF.WINDOW_TO_MIN) out.push({ t, o, h, l, c: cl, vol: null, valid: ok && !flat });
    if (isNum(cl)) prevC = cl;
  }
  return out;
}

/** Time-sorted stock snapshots -> bars; endpoints need a measured adjacent-minute delta >= minUnits. */
function stockBars(snaps, minUnits) {
  const out = [];
  let prev = null;
  for (const s of snaps) {
    // Consecutive minute observations only. A gap or missing/reset counter cannot
    // establish one-minute volume; never bridge it with an older cumulative value.
    // Compare minute buckets rather than exactly 60,000 ms to tolerate timer jitter.
    const adjacent = prev && isNum(s.t) && isNum(prev.t)
      && Math.floor(s.t / 60000) === Math.floor(prev.t / 60000) + 1
      && isNum(s.m) && isNum(prev.m) && s.m === prev.m + 1;
    const dv = adjacent && isNum(s.v) && s.v >= 0 && isNum(prev.v) && prev.v >= 0 && s.v >= prev.v
      ? s.v - prev.v : null;
    prev = s;
    if (s.m < DEF.WINDOW_FROM_MIN || s.m > DEF.WINDOW_TO_MIN) continue;
    const ok = isNum(s.p) && s.p > 0 && isNum(dv) && dv >= minUnits;
    out.push({ t: s.t, o: s.p, h: s.p, l: s.p, c: s.p, vol: dv, valid: ok });
  }
  return out;
}

/* ─────────────────────────── pure: alerts ─────────────────────────── */

function ruleKind(rule) {
  if (FACT_RULES.has(rule)) return 'fact';
  if (POSITION_RULES.has(rule)) return 'position';
  if (OPS_RULES.has(rule)) return 'ops';
  return 'predictive';
}

/** one stored alert -> { id, at, rule, priority, kind, sym, side, strike, expiry } (side/strike null when absent) */
function normAlert(a) {
  const f = a.fields || {};
  const c = a.contract && typeof a.contract === 'object' ? a.contract : null;
  const w = f.writing && typeof f.writing === 'object' ? f.writing : null;
  let sym = c ? c.sym : null;
  if (!sym && typeof a.subject === 'string') { const tok = a.subject.trim().split(/\s+/)[0]; if (/^[A-Z0-9&-]+$/.test(tok)) sym = tok; }
  let side = c && (c.type === 'CE' || c.type === 'PE') ? c.type : null;
  if (!side && w && (w.type === 'CE' || w.type === 'PE')) side = w.type;
  if (!side && f.side === 'CALL') side = 'CE';
  if (!side && f.side === 'PUT') side = 'PE';
  if (!side && a.rule === 'emaCross' && typeof a.title === 'string') side = /\bCALL\b/.test(a.title) ? 'CE' : /\bPUT\b/.test(a.title) ? 'PE' : null;
  if (!side && a.rule === 'squeezeBreakout' && typeof a.title === 'string') side = /\bUP\b/.test(a.title) ? 'CE' : /\bDOWN\b/.test(a.title) ? 'PE' : null;
  const strike = c && isNum(c.strike) ? c.strike : w && isNum(w.strike) ? w.strike : null;
  return { id: a.id || null, at: a.at, rule: a.rule, priority: a.priority || null, kind: ruleKind(a.rule), sym, side, strike, expiry: c && c.expiry ? c.expiry : null };
}

function matches(al, mv) {
  if (al.sym !== mv.sym || al.side !== mv.side) return false;
  if (isNum(al.strike) && !(Math.abs(al.strike - mv.strike) <= DEF.STRIKE_TOL * mv.step + 1e-9)) return false;
  if (al.expiry && mv.expiry && al.expiry !== mv.expiry) return false;
  return true;
}

/** capture of one move by a list of normalised alerts (pure) */
function captureOf(mv, alerts) {
  const pred = alerts.filter((a) => a.kind === 'predictive' && isNum(a.at) && matches(a, mv)).sort((x, y) => x.at - y.at);
  const t2 = mv.t2;
  const early = pred.filter((a) => a.at < mv.start.t);
  const late = pred.filter((a) => a.at >= mv.start.t && isNum(t2) && a.at < t2);
  const fact = alerts.filter((a) => a.kind === 'fact' && isNum(a.at) && matches(a, mv)).sort((x, y) => x.at - y.at)[0] || null;
  const pick = (a, extra) => (a ? { at: a.at, hm: hm(a.at), rule: a.rule, priority: a.priority, alertId: a.id, ...extra } : null);
  const e0 = early[0] || null, eLast = early.length ? early[early.length - 1] : null;
  return {
    status: early.length ? 'EARLY' : late.length ? 'LATE' : 'MISSED',
    early: pick(e0, e0 ? { leadMin: r2((mv.start.t - e0.at) / 60e3) } : {}),
    earlyNearest: pick(eLast, eLast ? { leadMin: r2((mv.start.t - eLast.at) / 60e3) } : {}),
    earlyWithin60: early.some((a) => mv.start.t - a.at <= DEF.SIGN_LOOKBACK_MIN * 60e3),
    late: late.length ? pick(late[0], { minAfterStart: r2((late[0].at - mv.start.t) / 60e3), leadTo2xMin: r2((t2 - late[0].at) / 60e3), xAtAlert: xAt(mv, late[0].at) }) : null,
    beforeHalf: isNum(mv.t15) ? pred.some((a) => a.at < mv.t15) : early.length > 0,
    nEarly: early.length,
    rulesEarly: [...new Set(early.map((a) => a.rule))],
    rulesLate: [...new Set(late.map((a) => a.rule))],
    factMilestone: fact ? { hm: hm(fact.at), at: fact.at } : null,
  };
}

/** premium multiple of the move's start price at time t (last valid bar that started at or before t - 60 s, i.e. closed) — null without bars */
function xAt(mv, t) {
  if (!Array.isArray(mv.bars)) return null;
  let px = null;
  for (const b of mv.bars) { if (b.t + 60e3 > t) break; if (b.valid && isNum(b.c)) px = b.c; }
  return isNum(px) ? r2(px / mv.start.price) : null;
}

/** earliest stored sign in [start - lookback, start) — signals: [{t, sym, side|null, strike|null, signal}] */
function firstSign(mv, signals) {
  const from = mv.start.t - DEF.SIGN_LOOKBACK_MIN * 60e3;
  let best = null;
  for (const s of signals) {
    if (!isNum(s.t) || s.t < from || s.t >= mv.start.t) continue;
    if (s.sym !== mv.sym) continue;
    if (s.side && s.side !== mv.side) continue;
    if (isNum(s.strike) && !(Math.abs(s.strike - mv.strike) <= DEF.STRIKE_TOL * mv.step + 1e-9)) continue;
    if (s.contractKey && s.contractKey !== mv.key) continue;
    if (!best || s.t < best.t) best = s;
  }
  return best ? { t: best.t, hm: hm(best.t), signal: best.signal, minBefore: r2((mv.start.t - best.t) / 60e3) } : null;
}

/** volume bursts of one contract's own minutes -> signals */
function burstSignals(mvKey, sym, side, bars, lot) {
  const out = [];
  const vols = bars.map((b) => b.vol);
  for (let i = DEF.BURST_BARS; i < bars.length; i++) {
    const prev = vols.slice(i - DEF.BURST_BARS, i).filter(isNum);
    if (prev.length < DEF.BURST_BARS / 2 || !isNum(vols[i])) continue;
    const avg = prev.reduce((s, v) => s + v, 0) / prev.length;
    if (avg > 0 && vols[i] >= DEF.BURST_MULT * avg && vols[i] >= DEF.BURST_MIN_LOTS * (lot || 1)) {
      out.push({ t: bars[i].t, sym, side, strike: null, contractKey: mvKey, signal: `volume burst ${r2(vols[i] / avg)}x (own minutes)` });
    }
  }
  return out;
}

/** deterministic RNG (mulberry32) */
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** random-time baseline: same alerts (underlying, side, strike, rule), times uniform over the session */
function randomRecall(day, moves, alerts, iter = DEF.RANDOM_ITER, seed = DEF.RANDOM_SEED) {
  const pred = alerts.filter((a) => a.kind === 'predictive' && a.sym && a.side);
  if (!moves.length) return { mean: null, p95: null, iter: 0, alertsUsed: pred.length };
  const lo = atMin(day, DEF.SESSION_OPEN_MIN), span = (DEF.SESSION_CLOSE_MIN - DEF.SESSION_OPEN_MIN) * 60e3;
  /* candidates per move (time-free match) — the time draw is the only random part */
  const cand = moves.map((mv) => pred.filter((a) => matches(a, mv)).length);
  const R = rng(seed), rec = [];
  for (let k = 0; k < iter; k++) {
    let hit = 0;
    for (let m = 0; m < moves.length; m++) {
      const n = cand[m];
      let caught = false;
      for (let q = 0; q < n && !caught; q++) if (lo + R() * span < moves[m].start.t) caught = true;
      if (caught) hit++;
    }
    rec.push(hit / moves.length);
  }
  rec.sort((a, b) => a - b);
  return { mean: r2(rec.reduce((s, v) => s + v, 0) / rec.length * 100) / 100, p95: rec[Math.floor(0.95 * (rec.length - 1))], iter, alertsUsed: pred.length, seed };
}

/* ─────────────────────────── loaders (stored files only) ─────────────────────────── */

function readJsonl(file) {
  if (!fs.existsSync(file)) return { rows: [], bad: 0, present: false };
  const rows = []; let bad = 0;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { rows.push(JSON.parse(line)); } catch (e) { bad++; }
  }
  return { rows, bad, present: true };
}

function loadIndexDay(day, dirs) {
  const archive = require(path.join(ROOT, 'opt-candles-archive.js'));
  let d = null;
  try { d = archive.readDay(day, { dir: dirs.optCandles, to: dirs.optArchive }); } catch (e) { return { error: `opt-candles ${day}: ${e.message}` }; }
  if (!d || !d.series || typeof d.series !== 'object') return null;
  return d;
}

function loadStockDay(day, dirs) {
  const f = path.join(dirs.blastMin, `${day}.jsonl.gz`);
  if (!fs.existsSync(f)) return null;
  let text;
  try { text = zlib.gunzipSync(fs.readFileSync(f)).toString('utf8'); } catch (e) { return { error: `blast-watch ${day}: ${e.message}` }; }
  const series = new Map(); let keys = null, bad = 0, schemaIssues = 0;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let r; try { r = JSON.parse(line); } catch (e) { bad++; continue; }
    if (!r || typeof r !== 'object' || Array.isArray(r)) { bad++; continue; }
    if (r.keys) {
      if (!Array.isArray(r.keys) || r.keys.some((k) => typeof k !== 'string')) {
        schemaIssues++; keys = null; continue;
      }
      if (new Set(r.keys).size !== r.keys.length) schemaIssues++;
      keys = r.keys; continue;
    }
    if (!keys || !Array.isArray(r.p) || r.p.length !== keys.length) { bad++; continue; }
    if (!Array.isArray(r.v) || r.v.length !== keys.length) schemaIssues++;
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i]; if (k.startsWith('S:')) continue;
      let s = series.get(k); if (!s) { s = []; series.set(k, s); }
      s.push({ t: r.t, m: r.m, p: r.p[i], v: r.v ? r.v[i] : null });
    }
  }
  for (const s of series.values()) s.sort((a, b) => a.t - b.t);
  return { series, bad, schemaIssues };
}

/** lot per symbol from the writing-flow candle rows: the day's own file first, else the nearest other stored day */
function loadLots(day, dirs) {
  const lots = new Map();
  let files = [];
  try { files = fs.readdirSync(dirs.writing).filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)); } catch (e) { return { lots, from: null, error: `writing-flow dir: ${e.message}` }; }
  files.sort((a, b) => Math.abs(Date.parse(a.slice(0, 10)) - Date.parse(day)) - Math.abs(Date.parse(b.slice(0, 10)) - Date.parse(day)));
  for (const f of files) {
    for (const r of readJsonl(path.join(dirs.writing, f)).rows) if (r && r.k === 'candle' && r.sym && isNum(r.lot) && !lots.has(r.sym)) lots.set(r.sym, r.lot);
    if (lots.size) return { lots, from: f.slice(0, 10) };
  }
  return { lots, from: null };
}

function stepOf(strikes) {
  const s = [...new Set(strikes)].sort((a, b) => a - b); let st = null;
  for (let i = 1; i < s.length; i++) { const d = s[i] - s[i - 1]; if (d > 0 && (st === null || d < st)) st = d; }
  return st || 1;
}

/* ─────────────────────────── one day ─────────────────────────── */

/** the EMA 9/21 cards folder = the one the alerts engine reads: config/alerts.json inputs.emaCardsDir (read only) */
function cardsDirFromConfig() {
  const sw = require(path.join(ROOT, 'safe-write.js'));
  const cfg = sw.readJsonSync(path.join(ROOT, 'config', 'alerts.json'), { fallback: null });
  const rel = cfg && cfg.inputs && typeof cfg.inputs.emaCardsDir === 'string' ? cfg.inputs.emaCardsDir : null;
  if (!rel) throw new Error('config/alerts.json has no inputs.emaCardsDir — the EMA 9/21 card source is unknown');
  return path.join(ROOT, rel);
}

function defaultDirs() {
  const D = path.join(ROOT, 'data');
  return {
    optCandles: path.join(D, 'opt-candles'), optArchive: path.join(ROOT, 'market-data', 'opt-candles-archive'),
    blastMin: path.join(D, 'blast-watch', 'min'), alerts: path.join(D, 'alerts-engine'),
    writing: path.join(D, 'writing-flow'), cards: cardsDirFromConfig(), out: path.join(D, 'capture-census'),
  };
}

/** T132: official stock bars — the same window and the same "≥ N lots traded in its minute" endpoint rule, on the
 *  exchange 1-min candle (real O/H/L/C + the minute's own volume) instead of one LTP + a day-volume difference */
function officialStockBars(off, minUnits) {
  const out = [];
  for (const b of off) {
    const m = istMin(b.t);
    if (m < DEF.WINDOW_FROM_MIN || m > DEF.WINDOW_TO_MIN) continue;
    const ok = [b.o, b.h, b.l, b.c].every(isNum) && b.l > 0 && isNum(b.v) && b.v >= minUnits;
    out.push({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, vol: isNum(b.v) ? b.v : null, valid: ok });
  }
  return out;
}

function census(day, dirs = defaultDirs(), opts = {}) {
  const notes = [], missing = [];
  const moves = []; let tracked = 0, eligible = 0;
  const trackedBy = { INDEX: 0, STOCK: 0 }, eligibleBy = { INDEX: 0, STOCK: 0 };
  /* T132: bars 'official' — the SAME contract universe (opt-candles keys / blast-watch keys), each priced on its Dhan
     official 1-min candles (bt-data/official-opt-1min); a contract with no official bars is not eligible (counted) */
  const official = opts.bars === 'official';
  const OB = official ? (opts.officialLoader || require(path.join(ROOT, 'tools', 'official-option-bars.js')).loader)(day) : null;
  const offCov = { INDEX: { tracked: 0, official: 0 }, STOCK: { tracked: 0, official: 0 } };
  const notFetched = {};
  const officialInputs = official ? { ok: OB.ok, INDEX: [], STOCK: [] } : null;
  if (official && !OB.ok) missing.push(OB.why);

  /* alerts + signals */
  const alertsFile = path.join(dirs.alerts, `alerts-${day}.jsonl`);
  const AL = readJsonl(alertsFile);
  // A nonempty file is not proof of usable alert evidence. Any rejected envelope
  // can hide an earlier alert, so never turn a partial log into MISSED/zero recall.
  const alertDayStart = dayStartUtc(day);
  const validAlertRows = AL.rows.filter((a) => a && typeof a === 'object' && !Array.isArray(a)
    && a.day === day && isNum(a.at) && a.at >= alertDayStart && a.at < alertDayStart + 86400e3
    && typeof a.rule === 'string' && a.rule.trim().length > 0);
  const invalidAlertRows = AL.rows.length - validAlertRows.length;
  const hasAlerts = AL.present && validAlertRows.length > 0 && !AL.bad && !invalidAlertRows;
  const alertInputs = {
    status: hasAlerts ? 'usable' : AL.bad || invalidAlertRows ? 'partial' : 'unavailable',
    present: AL.present, parsedRows: AL.rows.length, validRows: validAlertRows.length,
    invalidRows: invalidAlertRows, unparsableLines: AL.bad,
    scope: 'Alert envelope and target IST day only; not nested contract validity, collection completeness or delivery proof.',
  };
  // Partial logs supply neither capture metrics nor alert-derived sign/expiry claims.
  const alerts = hasAlerts ? validAlertRows.map(normAlert) : [];
  if (AL.bad) notes.push(`alerts: ${AL.bad} unparsable line(s); capture unavailable`);
  if (invalidAlertRows) notes.push(`alerts: ${invalidAlertRows} invalid or wrong-day row(s); capture unavailable`);
  const WF = readJsonl(path.join(dirs.writing, `${day}.jsonl`));
  const CD = readJsonl(path.join(dirs.cards, `cards-${day}.jsonl`));
  const LT = loadLots(day, dirs);
  const lots = LT.lots;
  if (LT.error) notes.push(LT.error);
  if (LT.from && LT.from !== day) notes.push(`lot sizes taken from writing-flow ${LT.from} (none stored for ${day})`);
  if (!lots.size) notes.push('no lot sizes stored: stock endpoints need >= 1 unit traded (lotKnown false)');
  const signals = [];
  for (const a of alerts) if (a.sym && (a.kind === 'predictive')) signals.push({ t: a.at, sym: a.sym, side: a.side, strike: a.strike, signal: `alert:${a.rule} (${a.priority || '?'})` });
  for (const r of WF.rows) {
    if (!r || r.k !== 'candle' || !Array.isArray(r.rows)) continue;
    for (const row of r.rows) {
      const [strike, , cls] = row;
      for (const side of ['CE', 'PE']) if (SIGN_CLASSES[side].includes(cls)) signals.push({ t: r.close, sym: r.sym, side, strike, signal: `writing-flow:${cls} ${strike} (${r.tf}m)` });
    }
  }
  for (const c of CD.rows) {
    if (!c || !c.symbol || (c.leg !== 'CE' && c.leg !== 'PE')) continue;
    signals.push({ t: c.barEnd, sym: c.symbol, side: c.leg, strike: null, signal: `EMA 9/21 card ${c.cross || ''} ${c.state || ''} score ${isNum(c.score) ? c.score : '?'}`.replace(/\s+/g, ' ').trim() });
  }

  /* index expiry: what the day's alerts name (opt-candles keys carry none) */
  const idxExp = {};
  for (const a of alerts) if (a.expiry && ['NIFTY', 'BANKNIFTY', 'SENSEX', 'FINNIFTY', 'MIDCPNIFTY'].includes(a.sym)) { idxExp[a.sym] = idxExp[a.sym] || {}; idxExp[a.sym][a.expiry] = (idxExp[a.sym][a.expiry] || 0) + 1; }
  const expOf = (sym) => { const e = idxExp[sym]; if (!e) return null; return Object.entries(e).sort((x, y) => y[1] - x[1])[0][0]; };

  /* INDEX */
  const idx = loadIndexDay(day, dirs);
  if (idx && idx.error) { missing.push(idx.error); }
  else if (!idx) missing.push(`INDEX: no opt-candles file for ${day}`);
  else {
    const bySym = {};
    for (const k of Object.keys(idx.series)) { const [sym, st] = k.split('|'); (bySym[sym] = bySym[sym] || []).push(Number(st)); }
    for (const [k, candles] of Object.entries(idx.series)) {
      const [sym, st, side] = k.split('|'); const strike = Number(st);
      if (!Array.isArray(candles) || !isNum(strike) || (side !== 'CE' && side !== 'PE')) { missing.push(`INDEX ${k}: unreadable key/series`); continue; }
      tracked++; trackedBy.INDEX++;
      let bars;
      if (official) {
        offCov.INDEX.tracked++;
        const off = OB.get(sym, side, strike, null);
        if (!off || !off.length) { const w = OB.missingWhy(sym, side, strike, null); notFetched[w] = (notFetched[w] || 0) + 1; continue; }
        offCov.INDEX.official++;
        officialInputs.INDEX.push(off);
        bars = indexBars(day, off.map((b) => [b.t, b.o, b.h, b.l, b.c]), null);
      } else bars = indexBars(day, candles, idx.savedAt);
      if (!bars.some((b) => b.valid && b.l >= DEF.MIN_LOW)) { if (!bars.length) missing.push(`INDEX ${k}: no closed candle in 09:21-15:29`); continue; }
      eligible++; eligibleBy.INDEX++;
      const mv = bestMove(bars);
      if (!mv || mv.multiple < 2) continue;
      moves.push({ key: k, src: 'INDEX', sym, strike, side, expiry: expOf(sym), step: stepOf(bySym[sym]), volumeChecked: false, lotKnown: null, ...mv, burst: [], bars });
    }
  }

  /* STOCK */
  const stk = loadStockDay(day, dirs);
  if (stk && stk.error) missing.push(stk.error);
  else if (!stk) missing.push(`STOCK: no blast-watch minute file for ${day}`);
  else {
    if (stk.bad) notes.push(`blast-watch: ${stk.bad} line(s) unparsable or not matching their header, skipped`);
    const strikesOf = {};
    for (const k of stk.series.keys()) { const [sym, , st, exp] = k.split('|'); const g = sym + '|' + exp; (strikesOf[g] = strikesOf[g] || []).push(Number(st)); }
    for (const [k, snaps] of stk.series) {
      const [sym, side, st, exp] = k.split('|'); const strike = Number(st);
      tracked++; trackedBy.STOCK++;
      const lot = lots.get(sym) || null;
      let bars;
      if (official) {
        offCov.STOCK.tracked++;
        const off = OB.get(sym, side, strike, exp || null);
        if (!off || !off.length) { const w = OB.missingWhy(sym, side, strike, exp || null); notFetched[w] = (notFetched[w] || 0) + 1; continue; }
        offCov.STOCK.official++;
        officialInputs.STOCK.push(off);
        bars = officialStockBars(off, DEF.N_LOTS * (lot || 1));
      } else bars = stockBars(snaps, DEF.N_LOTS * (lot || 1));
      if (!bars.some((b) => b.valid && b.l >= DEF.MIN_LOW)) continue;
      eligible++; eligibleBy.STOCK++;
      const mv = bestMove(bars);
      if (!mv || mv.multiple < 2) continue;
      moves.push({ key: k, src: 'STOCK', sym, strike, side, expiry: exp || null, step: stepOf(strikesOf[sym + '|' + exp] || [strike]), volumeChecked: true, lotKnown: !!lot, lot, ...mv, burst: burstSignals(k, sym, side, bars, lot), bars });
    }
  }

  for (const mv of moves) {
    mv.capture = hasAlerts ? captureOf(mv, alerts) : null;
    mv.firstSign = firstSign(mv, signals.concat(mv.burst));
  }
  const m2 = moves.filter((m) => m.multiple >= 2);
  const rand = hasAlerts ? {
    ...randomRecall(day, m2, alerts, opts.iter),
    INDEX: randomRecall(day, m2.filter((m) => m.src === 'INDEX'), alerts, opts.iter),
    STOCK: randomRecall(day, m2.filter((m) => m.src === 'STOCK'), alerts, opts.iter),
  } : null;
  if (official) {
    for (const p of ['INDEX', 'STOCK']) offCov[p].pct = offCov[p].tracked ? r2((offCov[p].official / offCov[p].tracked) * 100) : null;
    offCov.notFetched = Object.entries(notFetched).sort((a, b) => b[1] - a[1]).map(([why, n]) => ({ why, n }));
    offCov.note = 'universe = the sampled contracts of the day; fetched = every sampled contract whose best move reached >= 1.5X, every scorecard own / mirror contract; the rest (sampled best < 1.5X) were NOT fetched, so official 2X / 5X counts are a LOWER bound';
  }
  const out = {
    day, generatedAt: new Date().toISOString(), tool: 'tools/capture-census.js (T39' + (official ? ', T132 official bars' : '') + ')', brokerCalls: 0,
    bars: official ? 'official' : 'sampled',
    ...(official ? { officialCoverage: offCov, officialFile: OB.ok ? `bt-data/official-opt-1min/${day}.json.gz (${OB.calls == null ? '?' : Math.round(OB.calls)} Dhan calls)` : null } : {}),
    definition: { ...DEF, notPredictive: { fact: [...FACT_RULES], position: [...POSITION_RULES], ops: [...OPS_RULES] }, signClasses: SIGN_CLASSES },
    sources: {
      index: idx && !idx.error ? (official ? 'Dhan official 1-min OHLC (bt-data/official-opt-1min) for the data/opt-candles contract keys; flat-print rule unchanged, volume not used (identical method)' : 'data/opt-candles (1-min OHLC, no volume, no expiry in key)') : null,
      stock: stk && !stk.error ? (official ? 'Dhan official 1-min OHLC + minute volume (bt-data/official-opt-1min) for the blast-watch contract keys' : 'data/blast-watch/min (minute LTP + day volume)') : null,
      alerts: hasAlerts ? `data/alerts-engine/alerts-${day}.jsonl (${validAlertRows.length} rows)` : null,
      writingFlow: WF.present ? `data/writing-flow/${day}.jsonl` : null,
      emaCards: CD.present ? `${path.relative(ROOT, dirs.cards).split(path.sep).join('/')}/cards-${day}.jsonl (config/alerts.json inputs.emaCardsDir)` : null,
    },
    signSourcesMissing: ['move-watch (rows computed live, not stored)', 'iv-oi-ema (no event log; its inputs are the scanner cards used here)', 'oi-mismatch (no mismatch-outcomes file stored; its alerts are in the alerts log)', ...(WF.present ? [] : ['writing-flow (no file this day)']), ...(CD.present ? [] : ['EMA 9/21 cards (no file this day)'])],
    captureReason: hasAlerts ? null : `no usable alert log for ${day} (${AL.present ? `${validAlertRows.length} valid, ${invalidAlertRows} invalid, ${AL.bad} unparsable` : 'missing'}) — moves counted for the base rate only`,
    coverage: { tracked, eligible, trackedBy, eligibleBy, missing, notes, alertInputs, priceInputs: publication.inspectPriceInputs(day, idx, stk, officialInputs) },
    summary: summarise(moves, hasAlerts, rand, { tracked, eligible, trackedBy, eligibleBy }),
    moves: moves.map(({ burst, bars, ...m }) => ({
      ...m, id: `${day}|${m.key}`,
      start: { ...m.start, hm: hm(m.start.t), price: r2(m.start.price) }, peak: { ...m.peak, hm: hm(m.peak.t), price: r2(m.peak.price) },
      multiple: r2(m.multiple), t15hm: hm(m.t15), t2hm: hm(m.t2), t5hm: hm(m.t5), is2x: m.multiple >= 2, is5x: m.multiple >= 5,
    })).sort((a, b) => b.multiple - a.multiple),
  };
  return out;
}

function summarise(moves, hasAlerts, rand, cov) {
  const part = (list) => {
    const s = { n: list.length, clusters: null, EARLY: null, LATE: null, MISSED: null, recallEarly: null, beforeHalf: null, earlyWithin60: null, medianLeadMin: null, leadMinP25: null, leadMinP75: null, medianLeadNearestMin: null, medianLateLeadTo2xMin: null, medianLateXAtAlert: null };
    if (!hasAlerts || !list.length) return s;
    const c = (st) => list.filter((m) => m.capture.status === st).length;
    s.EARLY = c('EARLY'); s.LATE = c('LATE'); s.MISSED = c('MISSED');
    s.recallEarly = r2(s.EARLY / list.length * 100) / 100;
    s.beforeHalf = list.filter((m) => m.capture.beforeHalf).length;
    s.earlyWithin60 = list.filter((m) => m.capture.earlyWithin60).length;
    s.medianLeadMin = median(list.filter((m) => m.capture.early).map((m) => m.capture.early.leadMin));
    /* T55: lead spread (S2 Capture tab) — same EARLY list as medianLeadMin */
    { const leads = list.filter((m) => m.capture.early).map((m) => m.capture.early.leadMin); s.leadMinP25 = r2(quantile(leads, 0.25)); s.leadMinP75 = r2(quantile(leads, 0.75)); }
    s.medianLeadNearestMin = median(list.filter((m) => m.capture.earlyNearest).map((m) => m.capture.earlyNearest.leadMin));
    s.medianLateXAtAlert = median(list.filter((m) => m.capture.status === 'LATE' && isNum(m.capture.late.xAtAlert)).map((m) => m.capture.late.xAtAlert));
    s.medianLateLeadTo2xMin = median(list.filter((m) => m.capture.status === 'LATE').map((m) => m.capture.late.leadTo2xMin));
    /* clusters: neighbouring strikes of one underlying + side ride ONE price move — effective n is the cluster count */
    const cl = new Map();
    for (const m of list) { const k = `${m.sym}|${m.side}`; const best = cl.get(k); const rank = { EARLY: 0, LATE: 1, MISSED: 2 }[m.capture.status]; if (best === undefined || rank < best) cl.set(k, rank); }
    s.clusters = { n: cl.size, EARLY: [...cl.values()].filter((v) => v === 0).length, LATE: [...cl.values()].filter((v) => v === 1).length, MISSED: [...cl.values()].filter((v) => v === 2).length };
    return s;
  };
  const m2 = moves.filter((m) => m.multiple >= 2), m5 = moves.filter((m) => m.multiple >= 5);
  const byRule = {};
  if (hasAlerts) for (const m of m2) {
    for (const r of m.capture.rulesEarly) { byRule[r] = byRule[r] || { early: 0, late: 0 }; byRule[r].early++; }
    for (const r of m.capture.rulesLate) { byRule[r] = byRule[r] || { early: 0, late: 0 }; byRule[r].late++; }
  }
  return {
    baseRate: { tracked: cov.tracked, eligible: cov.eligible, moves2x: m2.length, moves5x: m5.length, rate2x: cov.eligible ? r2(m2.length / cov.eligible * 1000) / 1000 : null, rate5x: cov.eligible ? r2(m5.length / cov.eligible * 1000) / 1000 : null, trackedBy: cov.trackedBy, eligibleBy: cov.eligibleBy },
    x2: { all: part(m2), INDEX: part(m2.filter((m) => m.src === 'INDEX')), STOCK: part(m2.filter((m) => m.src === 'STOCK')) },
    x5: { all: part(m5), INDEX: part(m5.filter((m) => m.src === 'INDEX')), STOCK: part(m5.filter((m) => m.src === 'STOCK')) },
    byRule2x: byRule,
    random2x: rand,
    /* T39 acceptance shape */
    acceptance: hasAlerts ? { moves2x: m2.length, moves5x: m5.length, alertedBeforeHalf: part(m2).beforeHalf, recall: part(m2).recallEarly, medianLeadMin: part(m2).medianLeadMin, randomRecall: rand ? rand.mean : null } : null,
  };
}

/* ─────────────────────────── CLI ─────────────────────────── */

function allDays(dirs) {
  const s = new Set();
  const archive = require(path.join(ROOT, 'opt-candles-archive.js'));
  for (const d of archive.listDays({ dir: dirs.optCandles, to: dirs.optArchive })) s.add(d);
  if (fs.existsSync(dirs.blastMin)) for (const f of fs.readdirSync(dirs.blastMin)) { const m = /^(\d{4}-\d{2}-\d{2})\.jsonl\.gz$/.exec(f); if (m) s.add(m[1]); }
  return [...s].sort();
}

/**
 * buildDay(day) — T55 end-of-day step: build + write data/capture-census/<day>.json for ONE session (0 broker calls).
 * Not on a timer and does not register a scheduled job. An authorized caller can run it after the close:
 *   node tools/capture-census.js 2026-10-12        ("--day 2026-10-12" also works)
 * GET /api/alerts-engine/capture then serves the newest file.
 */
function buildDay(day, dirs) {
  if (!validDay(day)) throw new Error('buildDay: day must be a real YYYY-MM-DD date');
  if (dirs === undefined) dirs = defaultDirs();
  const c = census(day, dirs);
  publishReport(c, dirs.out);
  return c;
}

/** Publish only validated new evidence. All supported census writers share this lock/path. */
function publishReport(report, outDir) {
  if (!report || !validDay(report.day)) throw new Error('publishReport: day must be a real YYYY-MM-DD date');
  publication.assertPublishable(report);
  const file = path.join(outDir, `${report.day}.json`);
  const sw = require(path.join(ROOT, 'safe-write.js'));
  sw.withLock(file, () => {
    if (fs.existsSync(file)) {
      const e = new Error(`CENSUS_REPORT_EXISTS: preserving existing report ${report.day}`);
      e.code = 'CENSUS_REPORT_EXISTS'; throw e;
    }
    sw.writeJsonSync(file, report);
  });
  return report;
}

function validDay(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const t = Date.parse(day + 'T00:00:00Z');
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === day;
}

function parseArgs(argv) {
  if (!Array.isArray(argv)) throw new Error('capture-census: arguments must be an array');
  const days = [], seen = new Set();
  let bars = 'sampled', write = true, explicitDay = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--day' || arg === '--bars' || arg === '--no-write') {
      if (seen.has(arg)) throw new Error(`capture-census: repeated option ${arg}`);
      seen.add(arg);
      if (arg === '--no-write') { write = false; continue; }
      const value = argv[++i];
      if (arg === '--bars') {
        if (value !== 'sampled' && value !== 'official') throw new Error('capture-census: --bars must be sampled or official');
        bars = value;
      } else {
        if (days.length) throw new Error('capture-census: --day cannot be combined with positional dates');
        if (!validDay(value)) throw new Error('capture-census: --day requires a real YYYY-MM-DD date');
        explicitDay = true; days.push(value);
      }
    } else {
      if (!validDay(arg)) throw new Error('capture-census: expected a real YYYY-MM-DD date or a supported option');
      if (explicitDay) throw new Error('capture-census: --day cannot be combined with positional dates');
      days.push(arg);
    }
  }
  return { days, bars, write };
}

function main(argv) {
  // Validate the whole request first: a mistyped day must never become an all-days rebuild.
  const { days, bars, write } = parseArgs(argv);
  const dirs = defaultDirs();
  const list = days.length ? days : allDays(dirs);
  /* T132: --bars official → data/capture-census/official/<day>.json (the sampled <day>.json stays what the API serves) */
  const outDir = bars === 'official' ? path.join(dirs.out, 'official') : dirs.out;
  const rows = [];
  for (const day of list) {
    const c = census(day, dirs, { bars });
    if (write) publishReport(c, outDir);
    const s = c.summary;
    rows.push({ day, tracked: s.baseRate.tracked, eligible: s.baseRate.eligible, m2: s.baseRate.moves2x, m5: s.baseRate.moves5x, alerts: !!c.sources.alerts, acc: s.acceptance, priceInputStatus: c.coverage.priceInputs.status, publicationReasons: c.coverage.priceInputs.reasons });
    console.log(`${day} tracked ${s.baseRate.tracked} eligible ${s.baseRate.eligible} 2X ${s.baseRate.moves2x} 5X ${s.baseRate.moves5x}` + (s.acceptance ? ` | EARLY ${s.x2.all.EARLY} LATE ${s.x2.all.LATE} MISSED ${s.x2.all.MISSED} recall ${s.acceptance.recall} random ${s.acceptance.randomRecall}` : ' | no usable alert log') + ` | PRICE INPUTS ${c.coverage.priceInputs.status}`);
  }
  return rows;
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { DEF, SIGN_CLASSES, bestMove, indexBars, stockBars, officialStockBars, loadLots, loadStockDay, normAlert, matches, captureOf, xAt, firstSign, burstSignals, randomRecall, census, summarise, ruleKind, stepOf, rng, quantile, buildDay, publishReport, main };
