'use strict';
/**
 * hypotheses.js — T150 / T151 / T153 (S1, owner order 2026-10-13 ~03:15): a LOG-ONLY forward logger for the
 * pre-registered hypotheses H1–H4 (docs/249-HYPOTHESES-LOG.md is the contract; PREREG below is its copy).
 *
 *   H1  stock option < Rs 5 + heavyWriting on the same stock / type (±2 strikes)            → 2X within 60 min
 *   H2  open drive 09:15–09:20: contract volume ≥ 25 % of its prior-day volume + stock ≥ 0.5 % → 2X within 60 min
 *   H3  material NSE filings only (results / orders / M&A / regulator)                      → 2X within 60 min
 *       + FAST LANE outcome: filing time, our receive time, time to the first ≥ k % 1-min move, media delay
 *   H4  NSE pre-open 09:00–09:08 imbalance (IEP gap + buy/sell qty imbalance, pre-open volume vs 20-day) →
 *       direction of the 09:15–09:45 move. Predicted at ~09:08, outcome at 09:45.
 *
 * LOG-ONLY GUARANTEE: this file requires no alert / inbox / notify / order module and takes no such dependency.
 * Its only outputs are files under data/hypotheses/ and the JSON its status() returns. test/hypotheses.test.js
 * checks the require list and runs a full logger day with every delivery-looking global trapped.
 *
 * AS-OF RULE: every row's time is the moment all its inputs were observable (the inputs' own stored timestamps).
 * The derive functions take `asOf` and ignore any input stamped later; the poison test changes every value after
 * the row time and requires identical rows.
 *
 * The evaluation (random shuffles, census moves) lives in tools/hypotheses-daily.js, outside the bot's require
 * graph; this file holds only the pure rules, the readers, the store, the NSE client and the live timer.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const sw = require('./safe-write');
const { dataDir } = require('./data-paths');

const ROOT = __dirname;
const IST = 5.5 * 3600e3;
const INFO = 'LOG_ONLY';
const OPEN = 9 * 60 + 15, CLOSE = 15 * 60 + 30;
const INDICES = new Set(['NIFTY', 'BANKNIFTY', 'SENSEX', 'FINNIFTY', 'MIDCPNIFTY', 'BANKEX']);

const deepFreeze = (o) => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); } return o; };

/* ── PRE-REGISTERED (docs/249 §1; fixed 2026-10-13 ~03:30 IST before any forward row) ── */
const PREREG = deepFreeze({
  fixedAt: '2026-10-13T03:30+05:30',
  logFrom: '2026-10-13',
  evalFrom: '2026-10-16',
  HORIZON_MIN: 60,
  LOOKBACK_MIN: 60,
  GATE: { minMoves: 30, minClusters: 10, liftLowAbove: 1, precisionVsBase: 2, randomIter: 1000, seed2x: 150, seedH4: 151 },
  H1: { rule: 'heavyWriting', minStrength: 8, strikeTol: 2, maxPremium: 5, classMaxStartPremium: 5 },
  H2: { cutoffHms: [9, 21, 0], minStockMove: 0.005, minVolShareOfPrior: 0.25, classStartFromMin: 9 * 60 + 21, classStartToMin: 10 * 60 + 20 },
  H3: {
    k: 0.005,                 /* first-move threshold: |1-min return| ≥ 0.5 % */
    mediaFromMin: -15, mediaToMin: 24 * 60,
    CATEGORIES: {
      RESULTS: { subject: ['financial result', 'integrated filing- financial', 'integrated filing - financial'], boardOutcomeDetail: 'financial result', media: 'result|profit|revenue|earning|quarter|q[1-4]|net (income|loss)|ebitda|margin' },
      ORDER: { subject: ['bagging/receiving of orders', 'awarding of order', 'award of order'], detail: '(receiv|bag|secur|won|win|award)\\w*\\s(?:\\w+\\s){0,6}(order|contract)', media: 'order|contract|wins?|bags?|award' },
      MA: { subject: ['acquisition', 'amalgamation', 'merger', 'scheme of arrangement', 'open offer', 'takeover', 'sale or disposal', 'demerger'], media: 'acqui|merger|amalgamat|demerg|stake|takeover|open offer|scheme|divest' },
      REGULATOR: { subject: ['action(s) taken or orders passed', 'action(s) initiated or orders passed', 'pendency of litigation'], detail: 'penalt|show cause|adjudicat|search and seizure|enforcement directorate|\\b(SEBI|regulator|tribunal|NCLT|CCI|RBI)\\W+(?:\\w+\\W+){0,5}(order|action|notice|direction)', media: 'sebi|penalt|probe|regulator|show.cause|tax|raid|search|fine|court|ban|order' },
    },
    /* routine filings that mention a material word but are not an event (checked against the 10-09…10-12 filing
       SUBJECTS only, never against outcomes, before the first forward row) */
    EXCLUDE_SUBJECT: ['certificate under sebi', 'copy of newspaper', 'trading window', 'structural digital database', 'statement of deviation', 'investor presentation', 'analysts/institutional investor meet', 'shareholders meeting', 'esop/esos', 'record date', 'credit rating', 'delisting', 'trading plan', 'disclosure under sebi takeover'],
  },
  H4: { minGap: 0.005, minImb: 0.20, volDays: 20, minVolRatio: 1.5, moveAbs: 0.01, fetchFromHms: [9, 8, 15], fetchToHms: [9, 11, 0], minLastUpdateHms: [9, 7, 0], outcomeFromHms: [9, 45, 5], outcomeToHms: [9, 50, 0], outcomeHm: [9, 45] },
  NSE: { minGapMs: 1500, maxPerDay: 200, attemptEveryMs: 15000,
         preopenUrl: 'https://www.nseindia.com/api/market-data-pre-open?key=FO',
         foIndexUrl: 'https://www.nseindia.com/api/equity-stockIndices?index=SECURITIES%20IN%20F%26O',
         homeUrl: 'https://www.nseindia.com/' },
});

/* ── small helpers ── */
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const r2 = (v) => (isNum(v) ? Math.round(v * 100) / 100 : null);
const r4 = (v) => (isNum(v) ? Math.round(v * 1e4) / 1e4 : null);
const istDay = (t) => new Date(t + IST).toISOString().slice(0, 10);
const istMin = (t) => { const d = new Date(t + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const hms = (t) => (isNum(t) ? new Date(t + IST).toISOString().slice(11, 19) : null);
const dayStart = (day) => Date.parse(day + 'T00:00:00Z') - IST;
const atMin = (day, m) => dayStart(day) + m * 60e3;
const atHms = (day, [h, m, s]) => dayStart(day) + ((h * 60 + m) * 60 + (s || 0)) * 1e3;
const symOfSubject = (s) => { const tok = String(s || '').trim().split(/\s+/)[0]; return /^[A-Z0-9&-]+$/.test(tok) ? tok : null; };

const _caught = new Map();
function noteCatch(tag, e) {
  const c = _caught.get(tag) || { n: 0, last: 0 }; c.n++;
  const now = Date.now();
  if (now - c.last > 600000) { c.last = now; console.warn('[hypotheses] caught ' + tag + ': ' + (e && e.message ? e.message : e) + ' (x' + c.n + ')'); }
  _caught.set(tag, c);
}

let _cal = null;
function cal() {
  if (!_cal) { try { _cal = require('./market-calendar'); } catch (e) { noteCatch('calendar', e); _cal = { isTradingDay: (d) => { const w = new Date(d + 'T00:00:00Z').getUTCDay(); return w !== 0 && w !== 6; }, nextTradingDay: (d) => { let x = d; for (let i = 0; i < 7; i++) { x = new Date(Date.parse(x + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10); const w = new Date(x + 'T00:00:00Z').getUTCDay(); if (w !== 0 && w !== 6) return x; } return x; }, prevTradingDay: (d) => { let x = d; for (let i = 0; i < 7; i++) { x = new Date(Date.parse(x + 'T00:00:00Z') - 864e5).toISOString().slice(0, 10); const w = new Date(x + 'T00:00:00Z').getUTCDay(); if (w !== 0 && w !== 6) return x; } return x; } }; }
  }
  return _cal;
}

/* ─────────────────────────── stored-file readers ─────────────────────────── */

function readJsonl(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  const rows = [];
  for (const line of text.split('\n')) { if (!line.trim()) continue; try { rows.push(JSON.parse(line)); } catch (e) { noteCatch('jsonl-line', e); } }
  return rows;
}

/** incremental reader of an append-only file. gz = a file of appended gzip members (blast-watch min). */
function tailReader(file, { gz = false } = {}) {
  const S = { file, offset: 0, carry: '' };
  function read() {
    let size;
    try { size = fs.statSync(file).size; } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
    if (size < S.offset) { S.offset = 0; S.carry = ''; }
    if (size === S.offset) return [];
    const fd = fs.openSync(file, 'r');
    let buf;
    try { buf = Buffer.alloc(size - S.offset); fs.readSync(fd, buf, 0, buf.length, S.offset); } finally { fs.closeSync(fd); }
    let text;
    if (gz) {
      try { text = zlib.gunzipSync(buf).toString('utf8'); }
      catch (e) { noteCatch('tail-gz-partial', e); return []; }   /* a member still being written: read it next tick */
      S.offset = size;
      return text.split('\n').filter((l) => l.trim());
    }
    text = S.carry + buf.toString('utf8');
    S.offset = size;
    const parts = text.split('\n');
    S.carry = parts.pop();
    return parts.filter((l) => l.trim());
  }
  return { read, state: S };
}

/**
 * Minute snapshots of data/blast-watch/min (stock LTP 'S:SYM' + option LTP / cumulative day volume per key
 * 'SYM|CE|STRIKE|EXPIRY'). ring = how many rows to keep (Infinity in the 15:45 job); retainBefore = times whose
 * last earlier row is kept regardless of the ring (H2 cut-off).
 */
function snapStore({ ring = Infinity, retainBefore = [] } = {}) {
  const S = { ver: null, rows: [], opens: new Map(), firstS: new Map(), byLeg: new Map(), retained: new Map(), sSeries: ring === Infinity ? new Map() : null };
  function header(h) {
    if (!Array.isArray(h.keys)) return;
    const idx = new Map(); h.keys.forEach((k, i) => idx.set(k, i));
    S.ver = { keys: h.keys, idx };
    h.keys.forEach((k, i) => {
      if (k.startsWith('S:')) { const sym = k.slice(2); const o = Array.isArray(h.o) ? h.o[i] : null; if (isNum(o) && o > 0 && !S.opens.has(sym)) S.opens.set(sym, { o, at: isNum(h.at) ? h.at : 0 }); return; }
      const [sym, type, strike, expiry] = k.split('|');
      if (type !== 'CE' && type !== 'PE') return;
      const lk = `${sym}|${type}`; let m = S.byLeg.get(lk); if (!m) { m = new Map(); S.byLeg.set(lk, m); }
      if (!m.has(k)) m.set(k, { key: k, strike: Number(strike), expiry: expiry || '' });
    });
  }
  function row(r) {
    if (!S.ver || !Array.isArray(r.p) || r.p.length !== S.ver.keys.length || !isNum(r.t)) return;
    const x = { t: r.t, m: r.m, ver: S.ver, p: r.p, v: Array.isArray(r.v) ? r.v : null };
    for (let i = 0; i < S.ver.keys.length; i++) {
      const k = S.ver.keys[i]; if (!k.startsWith('S:')) continue;
      const p = r.p[i]; if (!isNum(p) || p <= 0) continue;
      const sym = k.slice(2);
      if (!S.firstS.has(sym)) S.firstS.set(sym, { p, t: r.t });
      if (S.sSeries) { let a = S.sSeries.get(sym); if (!a) { a = []; S.sSeries.set(sym, a); } a.push({ t: r.t, m: r.m, c: p }); }
    }
    for (const cut of retainBefore) if (r.t < cut && (!S.retained.has(cut) || S.retained.get(cut).t < r.t)) S.retained.set(cut, x);
    S.rows.push(x);
    if (S.rows.length > ring) S.rows.splice(0, S.rows.length - ring);
  }
  function ingestLine(line) {
    let o; try { o = JSON.parse(line); } catch (e) { noteCatch('snap-line', e); return; }
    if (o && o.keys) header(o); else if (o) row(o);
  }
  /** last row with t ≤ at that carries key → { p, v, t } */
  function at(key, t) {
    let lo = 0, hi = S.rows.length - 1, pos = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (S.rows[mid].t <= t) { pos = mid; lo = mid + 1; } else hi = mid - 1; }
    for (let i = pos; i >= 0; i--) { const x = S.rows[i]; const j = x.ver.idx.get(key); if (j !== undefined) return { p: x.p[j], v: x.v ? x.v[j] : null, t: x.t }; }
    return null;
  }
  const legs = (sym, type) => [...((S.byLeg.get(`${sym}|${type}`) || new Map()).values())];
  const openOf = (sym, asOf) => { const o = S.opens.get(sym); if (o && o.at <= asOf) return o.o; const f = S.firstS.get(sym); return f && f.t <= asOf ? f.p : null; };
  return { ingestLine, header, row, at, legs, openOf, retained: (cut) => S.retained.get(cut) || null, series: (sym) => (S.sSeries ? S.sSeries.get(sym) || [] : []), rows: () => S.rows, S };
}

function loadSnapFile(file, opts) {
  const st = snapStore(opts);
  let buf; try { buf = fs.readFileSync(file); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  const text = zlib.gunzipSync(buf).toString('utf8');
  for (const l of text.split('\n')) if (l.trim()) st.ingestLine(l);
  return st;
}

function stepOf(strikes) {
  const s = [...new Set(strikes)].sort((a, b) => a - b); let st = null;
  for (let i = 1; i < s.length; i++) { const d = s[i] - s[i - 1]; if (d > 0 && (st === null || d < st)) st = d; }
  return st || 1;
}

/** previous-day F&O bhav volume in UNITS (contracts × lot) per 'SYM|TYPE|STRIKE|EXPIRY' */
function priorVolumes(prevDay, dir = path.join(ROOT, 'bt-data', 'bhav-stocks')) {
  const f = path.join(dir, `stk-${String(prevDay).replace(/-/g, '')}.csv.gz`);
  let buf; try { buf = fs.readFileSync(f); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  const lines = zlib.gunzipSync(buf).toString('utf8').split('\n');
  const h = lines[0].split(','); const ix = (n) => h.indexOf(n);
  const [iS, iE, iK, iT, iV, iL] = ['sym', 'expiry', 'strike', 'type', 'vol', 'lot'].map(ix);
  const m = new Map();
  for (const l of lines.slice(1)) {
    const c = l.split(','); if (c.length < h.length - 1) continue;
    const vol = Number(c[iV]), lot = Number(c[iL]);
    if (!isNum(vol) || !isNum(lot)) continue;
    m.set(`${c[iS]}|${c[iT]}|${Number(c[iK])}|${c[iE]}`, vol * lot);
  }
  return m;
}

/* ─────────────────────────── H1 ─────────────────────────── */

/** rows for heavyWriting alerts at or before asOf. snaps: snapStore. */
function deriveH1({ day, asOf, alerts, snaps, loggedBy = 'live' }) {
  const P = PREREG.H1, out = [];
  for (const a of alerts) {
    if (!a || a.rule !== P.rule || a.day !== day || !isNum(a.at) || a.at > asOf) continue;
    const w = a.fields && a.fields.writing;
    if (!w || !isNum(w.strength) || w.strength < P.minStrength || (w.type !== 'CE' && w.type !== 'PE') || !isNum(w.strike)) continue;
    const sym = (a.contract && a.contract.sym) || symOfSubject(a.subject);
    if (!sym || INDICES.has(sym) || a.tag === 'INDEX') continue;
    const legs = snaps.legs(sym, w.type);
    const byExp = new Map(); for (const l of legs) { (byExp.get(l.expiry) || byExp.set(l.expiry, []).get(l.expiry)).push(l); }
    const contracts = [];
    for (const [exp, ls] of byExp) {
      const step = stepOf(ls.map((l) => l.strike));
      for (const l of ls) {
        if (Math.abs(l.strike - w.strike) > P.strikeTol * step + 1e-9) continue;
        const q = snaps.at(l.key, a.at);
        if (!q || !isNum(q.p) || q.p <= 0 || q.p >= P.maxPremium) continue;
        contracts.push({ key: l.key, strike: l.strike, expiry: exp, ltp: q.p, ltpAt: hms(q.t) });
      }
    }
    if (!contracts.length) continue;
    out.push(mkRow('H1', day, a.at, sym, [w.type], contracts.sort((x, y) => x.strike - y.strike),
      `2X on ${sym} ${w.type} starts within ${PREREG.HORIZON_MIN} min (cheap option + heavy ${w.type} writing)`,
      { alertId: a.id || null, strength: w.strength, cls: w.cls || null, writingStrike: w.strike, dOIc: isNum(w.dOIc) ? w.dOIc : null, delivery: a.infoOnly ? 'INFO_ONLY' : 'LOGGED' },
      `H1|${day}|${a.id || `${sym}|${w.type}|${w.strike}|${a.at}`}`, loggedBy));
  }
  return out;
}

/* ─────────────────────────── H2 ─────────────────────────── */

function deriveH2({ day, asOf, snaps, priorVol, loggedBy = 'live' }) {
  const P = PREREG.H2, cut = atHms(day, P.cutoffHms);
  if (asOf < cut) return { rows: [], why: 'before 09:21' };
  if (!priorVol) return { rows: [], why: 'NO_PRIOR_BHAV' };
  const x = snaps.retained(cut);
  if (!x || x.t < atMin(day, OPEN)) return { rows: [], why: 'NO_SNAPSHOT_09_15_09_20' };
  const out = [];
  for (let i = 0; i < x.ver.keys.length; i++) {
    const k = x.ver.keys[i]; if (!k.startsWith('S:')) continue;
    const sym = k.slice(2), ltp = x.p[i], open = snaps.openOf(sym, x.t);
    if (!isNum(ltp) || !isNum(open) || open <= 0) continue;
    const s = ltp / open - 1;
    const side = s >= P.minStockMove ? 'CE' : s <= -P.minStockMove ? 'PE' : null;
    if (!side) continue;
    const contracts = [];
    for (const l of snaps.legs(sym, side)) {
      const j = x.ver.idx.get(l.key); if (j === undefined || !x.v) continue;
      const v = x.v[j], pv = priorVol.get(l.key);
      if (!isNum(v) || !isNum(pv) || pv <= 0 || v < P.minVolShareOfPrior * pv) continue;
      contracts.push({ key: l.key, strike: l.strike, expiry: l.expiry, vol0920: v, priorDayVol: pv, share: r4(v / pv), ltp: x.p[j] });
    }
    if (!contracts.length) continue;
    out.push(mkRow('H2', day, x.t, sym, [side], contracts.sort((a, b) => b.share - a.share),
      `2X on ${sym} ${side} starts within ${PREREG.HORIZON_MIN} min (open drive ${r2(s * 100)} %)`,
      { stockMovePct: r2(s * 100), open, ltp0920: ltp, snapshotAt: hms(x.t), qualifying: contracts.length }, `H2|${day}|${sym}|${side}`, loggedBy));
  }
  return { rows: out, why: null };
}

/* ─────────────────────────── H3 ─────────────────────────── */

const _re = new Map();
const re = (s) => { if (!_re.has(s)) _re.set(s, new RegExp(s, 'i')); return _re.get(s); };

/** material category of one NSE filing, or null */
function classifyFiling(f) {
  const subj = String((f && f.subject) || '').toLowerCase(), det = String((f && f.detail) || '');
  const C = PREREG.H3.CATEGORIES;
  if (PREREG.H3.EXCLUDE_SUBJECT.some((s) => subj.includes(s))) return null;
  if (C.RESULTS.subject.some((s) => subj.includes(s))) return 'RESULTS';
  if (subj.includes('outcome of board meeting') && det.toLowerCase().includes(C.RESULTS.boardOutcomeDetail)) return 'RESULTS';
  /* the exchange's own subject wins; the detail text is read only when no subject matched */
  if (C.ORDER.subject.some((s) => subj.includes(s))) return 'ORDER';
  if (C.MA.subject.some((s) => subj.includes(s))) return 'MA';
  if (C.REGULATOR.subject.some((s) => subj.includes(s))) return 'REGULATOR';
  if (re(C.ORDER.detail).test(det)) return 'ORDER';
  if (re(C.REGULATOR.detail).test(det)) return 'REGULATOR';
  return null;
}

const MON = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
/** "12-Oct-2026 09:30:11" (IST) → ms, else null */
function parseNseTime(s) {
  const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(s || '').trim());
  if (!m || MON[m[2]] === undefined) return null;
  return Date.UTC(+m[3], MON[m[2]], +m[1], +m[4], +m[5], +(m[6] || 0)) - IST;
}

/** the session a receive time belongs to: { day, t } (t = 09:15 for a filing seen outside the session) */
function effectiveSession(seenMs) {
  const C = cal(), d = istDay(seenMs);
  if (C.isTradingDay(d)) {
    if (seenMs < atMin(d, OPEN)) return { day: d, t: atMin(d, OPEN) };
    if (seenMs < atMin(d, CLOSE)) return { day: d, t: seenMs };
  }
  const n = C.nextTradingDay(d);
  return { day: n, t: atMin(n, OPEN) };
}

/** H3 rows for filings received at or before asOf whose effective session is `day` (or any day when day is null) */
function deriveH3({ day = null, asOf, filings, foSet, loggedBy = 'live' }) {
  const out = [];
  for (const f of filings) {
    if (!f || !f.symbol) continue;
    const seen = Date.parse(f.seenAt); if (!isNum(seen) || seen > asOf) continue;
    const cat = classifyFiling(f); if (!cat) continue;
    const eff = effectiveSession(seen); if (day && eff.day !== day) continue;
    const fs0 = typeof foSet === 'function' ? foSet(eff.day) : foSet;
    if (!fs0 || !fs0.has(f.symbol)) continue;
    const filedAt = parseNseTime(f.time);
    out.push(mkRow('H3', eff.day, eff.t, f.symbol, ['CE', 'PE'], null,
      `2X on ${f.symbol} (CE or PE) starts within ${PREREG.HORIZON_MIN} min (material filing: ${cat})`,
      { category: cat, subject: String(f.subject || '').slice(0, 120), detail: String(f.detail || '').slice(0, 240), filingAt: filedAt, filingTime: f.time || null, receivedAt: seen, receiveLagSec: isNum(filedAt) ? Math.round((seen - filedAt) / 1000) : null, file: f.file || null },
      `H3|${eff.day}|${f.symbol}|${f.sortTime || f.time || ''}|${String(f.subject || '').slice(0, 60)}`, loggedBy));
  }
  return out;
}

/**
 * FAST LANE: first 1-min bar from `fromT` to `toT` whose |close / previous close − 1| ≥ k.
 * bars: [{t, c}] sorted (t = the bar's minute start or the snapshot time). prevClose seeds the first bar.
 */
function firstMove(bars, fromT, toT, k = PREREG.H3.k, prevClose = null) {
  let prev = null;
  const sorted = bars.filter((b) => isNum(b.t) && isNum(b.c) && b.c > 0).sort((a, b) => a.t - b.t);
  for (let i = 0; i < sorted.length; i++) {
    const b = sorted[i];
    const ref = i === 0 ? (isNum(prevClose) && prevClose > 0 ? prevClose : null) : sorted[i - 1].c;
    prev = ref;
    if (b.t < fromT || b.t > toT || !isNum(prev)) continue;
    const ret = b.c / prev - 1;
    if (Math.abs(ret) >= k) return { t: b.t, time: hms(b.t), ret: r4(ret), dir: ret > 0 ? 'UP' : 'DOWN' };
  }
  return null;
}

/** earliest same-event MEDIA item for an H3 row (stored-by-us time), else null */
function mediaFor(row, newsItems) {
  const P = PREREG.H3, f = row.features;
  const base = isNum(f.filingAt) ? f.filingAt : f.receivedAt;
  const lo = base + P.mediaFromMin * 60e3, hi = base + P.mediaToMin * 60e3;
  const kw = re(P.CATEGORIES[f.category].media);
  let best = null;
  for (const n of newsItems) {
    if (!n || n.kind !== 'MEDIA' || !isNum(n.seen) || n.seen < lo || n.seen > hi) continue;
    if (!Array.isArray(n.symbols) || !n.symbols.includes(row.symbol)) continue;
    if (!kw.test(`${n.title || ''} ${n.text || ''}`)) continue;
    if (!best || n.seen < best.seen) best = n;
  }
  if (!best) return null;
  return { seenAt: best.seen, time: hms(best.seen), src: best.src || null, title: String(best.title || '').slice(0, 140), delayMin: r2((best.seen - base) / 60e3), beforeFiling: best.seen < base };
}

/* ─────────────────────────── H4 ─────────────────────────── */

const pick = (o, paths) => { for (const p of paths) { let v = o; for (const k of p.split('.')) v = v == null ? undefined : v[k]; if (v !== undefined && v !== null && v !== '' && v !== '-') { const n = Number(v); if (Number.isFinite(n)) return n; } } return null; };

/** NSE market-data-pre-open JSON → { ok, rows, bad, why } (never "no imbalance" on a shape change) */
function parsePreopen(j) {
  if (!j || !Array.isArray(j.data)) return { ok: false, rows: [], bad: 0, why: 'parse_failed: no data[]' };
  const rows = []; let bad = 0;
  for (const d of j.data) {
    const md = (d && d.metadata) || {}, po = (d && d.detail && d.detail.preOpenMarket) || {};
    const sym = md.symbol || d.symbol || null;
    const iep = pick({ md, po }, ['po.IEP', 'md.iep', 'po.finalPrice', 'md.lastPrice']);
    const prevClose = pick({ md, po }, ['md.previousClose', 'po.prevClose']);
    const buyQty = pick({ md, po }, ['po.totalBuyQuantity', 'po.ati.totalbuyQuantity', 'po.ati.totalBuyQuantity']);
    const sellQty = pick({ md, po }, ['po.totalSellQuantity', 'po.ati.totalSellQuantity']);
    const preVol = pick({ md, po }, ['po.finalQuantity', 'md.finalQuantity', 'po.totTradedQty']);
    if (!sym || !isNum(iep) || !isNum(prevClose) || prevClose <= 0 || !isNum(buyQty) || !isNum(sellQty)) { bad++; continue; }
    const lu = po.lastUpdateTime || null;
    rows.push({ sym, iep, prevClose, buyQty, sellQty, preVol: isNum(preVol) ? preVol : null, lastUpdate: lu, lastUpdateAt: parseNseTime(lu) });
  }
  if (!rows.length) return { ok: false, rows, bad, why: `parse_failed: 0 of ${j.data.length} rows had symbol + IEP + prevClose + buy/sell qty` };
  return { ok: true, rows, bad, why: null };
}

/** NSE equity-stockIndices (F&O list) JSON → Map sym → { open, last } */
function parseFoIndex(j) {
  const m = new Map();
  if (!j || !Array.isArray(j.data)) return m;
  for (const d of j.data) {
    if (!d || !d.symbol || d.priority === 1) continue;
    const open = Number(d.open), last = Number(d.lastPrice);
    if (isNum(open) && open > 0 && isNum(last) && last > 0) m.set(d.symbol, { open, last });
  }
  return m;
}

/** features of one pre-open row; hist: { measured, bySym: Map(sym → [preVol …]) } */
function h4Features(r, hist) {
  const gap = r.iep / r.prevClose - 1;
  const tot = r.buyQty + r.sellQty;
  const imb = tot > 0 ? (r.buyQty - r.sellQty) / tot : null;
  let volRatio = null, volWhy = null;
  const a = hist && hist.bySym ? hist.bySym.get(r.sym) : null;
  if (!hist || !hist.measured) volWhy = `UNMEASURED: ${hist ? hist.days : 0} of ${PREREG.H4.volDays} pre-open days stored`;
  else if (!a || a.length < PREREG.H4.volDays) volWhy = `UNMEASURED: ${a ? a.length : 0} of ${PREREG.H4.volDays} days for ${r.sym}`;
  else { const mean = a.reduce((s, v) => s + v, 0) / a.length; volRatio = mean > 0 && isNum(r.preVol) ? r4(r.preVol / mean) : null; if (volRatio === null) volWhy = 'UNMEASURED: zero mean or no pre-open volume'; }
  return { gapPct: r2(gap * 100), gap: r4(gap), imb: r4(imb), buyQty: r.buyQty, sellQty: r.sellQty, preVol: r.preVol, volRatio, volWhy, iep: r.iep, prevClose: r.prevClose, lastUpdate: r.lastUpdate };
}

function h4Predict(f) {
  const P = PREREG.H4;
  if (!f || !isNum(f.gap) || !isNum(f.imb)) return null;
  if (f.gap >= P.minGap && f.imb >= P.minImb) return 'UP';
  if (f.gap <= -P.minGap && f.imb <= -P.minImb) return 'DOWN';
  return null;
}

function deriveH4({ day, fetchedAt, parsed, hist, loggedBy = 'live' }) {
  const out = [];
  for (const r of parsed.rows) {
    const f = h4Features(r, hist), d = h4Predict(f);
    if (!d) continue;
    const v = isNum(f.volRatio) ? f.volRatio >= PREREG.H4.minVolRatio : null;
    out.push(mkRow('H4', day, fetchedAt, r.sym, [d === 'UP' ? 'CE' : 'PE'], null,
      `${r.sym} 09:15→09:45 ${d} (pre-open gap ${f.gapPct} %, imbalance ${f.imb})`,
      { ...f, direction: d, h4v: v, h4vWhy: v === null ? f.volWhy : null }, `H4|${day}|${r.sym}`, loggedBy));
  }
  return out;
}

/** outcome of one H4 row from { open, last } */
function h4Outcome(row, q, src) {
  if (!q || !isNum(q.open) || !isNum(q.last) || q.open <= 0) return { filledAt: Date.now(), src, r: null, why: 'NO_PRICE' };
  const r = q.last / q.open - 1, d = row.features.direction, A = PREREG.H4.moveAbs;
  const move = r >= A ? 'UP' : r <= -A ? 'DOWN' : null;
  return { filledAt: Date.now(), src, open: q.open, at0945: q.last, rPct: r2(r * 100), r: r4(r), move, hit: move === d, signRight: r === 0 ? null : (r > 0) === (d === 'UP') };
}

/* ─────────────────────────── rows + verdict ─────────────────────────── */

function mkRow(h, day, t, symbol, sides, contract, prediction, features, id, loggedBy) {
  return { id, hypothesis: h, day, time: hms(t), t, symbol, contract: contract || null, sides, prediction, features, loggedAt: Date.now(), loggedBy, outcome: null, info: INFO };
}

/**
 * The pre-registered gate (pure). s = { n, clusters, recall, timeP95, clusterP95, precision, base, liftLo, rows }
 * → { verdict: 'PASS'|'FAIL'|'COLLECTING', checks, why }
 */
function verdictOf(s) {
  const G = PREREG.GATE;
  const checks = {
    moves: { need: `≥ ${G.minMoves}`, got: s.n, ok: isNum(s.n) && s.n >= G.minMoves },
    clusters: { need: `≥ ${G.minClusters}`, got: s.clusters, ok: isNum(s.clusters) && s.clusters >= G.minClusters },
    recallVsRandom: { need: '> both random p95', got: s.recall, p95: [s.timeP95, s.clusterP95], ok: isNum(s.recall) && isNum(s.timeP95) && isNum(s.clusterP95) && s.recall > s.timeP95 && s.recall > s.clusterP95 },
    liftLow: { need: `Wilson low ÷ base > ${G.liftLowAbove}`, got: s.liftLo, ok: isNum(s.liftLo) && s.liftLo > G.liftLowAbove },
    precisionVsBase: { need: `≥ ${G.precisionVsBase} × base`, got: isNum(s.precision) && isNum(s.base) && s.base > 0 ? r2(s.precision / s.base) : null, ok: isNum(s.precision) && isNum(s.base) && s.base > 0 && s.precision >= G.precisionVsBase * s.base },
  };
  if (!s.rows || !checks.moves.ok || !checks.clusters.ok) return { verdict: 'COLLECTING', checks, why: !s.rows ? 'no prediction row yet' : `n ${s.n || 0} of ${G.minMoves} moves, ${s.clusters || 0} of ${G.minClusters} clusters` };
  const failed = Object.entries(checks).filter(([, c]) => !c.ok).map(([k]) => k);
  return { verdict: failed.length ? 'FAIL' : 'PASS', checks, why: failed.length ? `failed: ${failed.join(', ')}` : 'all pre-registered checks pass (still INFO_ONLY until an APPROVALS row)' };
}

/* ─────────────────────────── store ─────────────────────────── */

const dirOf = (dir) => dir || dataDir('hypotheses', 'HYPOTHESES_DIR');
const dayFile = (day, dir) => path.join(dirOf(dir), `${day}.jsonl`);
const readDay = (day, dir) => readJsonl(dayFile(day, dir));

const _ids = new Map();
function idsOf(day, dir) {
  const k = dayFile(day, dir);
  if (!_ids.has(k)) _ids.set(k, new Set(readDay(day, dir).map((r) => r.id)));
  return _ids.get(k);
}
/** append rows not already in the day's file (dedupe by id). Returns rows written. */
function appendRows(day, rows, dir) {
  const ids = idsOf(day, dir), fresh = rows.filter((r) => r && r.id && !ids.has(r.id));
  if (!fresh.length) return [];
  fs.mkdirSync(dirOf(dir), { recursive: true });
  fs.appendFileSync(dayFile(day, dir), fresh.map((r) => JSON.stringify(r)).join('\n') + '\n');
  for (const r of fresh) ids.add(r.id);
  return fresh;
}
/** atomic rewrite (outcomes filled). Predictions are never changed: the caller passes the rows it read. */
function rewriteDay(day, rows, dir) {
  fs.mkdirSync(dirOf(dir), { recursive: true });
  sw.writeFileAtomicSync(dayFile(day, dir), rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : ''));
  _ids.set(dayFile(day, dir), new Set(rows.map((r) => r.id)));
}
const stateFile = (day, dir) => path.join(dirOf(dir), `state-${day}.json`);
const readState = (day, dir) => sw.readJsonSync(stateFile(day, dir), { fallback: { day, nseCalls: 0, h2: null, h4: {}, notes: [] } });
const writeState = (day, st, dir) => { fs.mkdirSync(dirOf(dir), { recursive: true }); sw.writeJsonSync(stateFile(day, dir), st); };
const preopenFile = (day, dir, suffix = '') => path.join(dirOf(dir), 'preopen', `${day}${suffix}.json`);

/** pre-open volume history: the last `n` stored pre-open days before `day` */
function volHistory(day, dir, n = PREREG.H4.volDays) {
  let files = [];
  try { files = fs.readdirSync(path.join(dirOf(dir), 'preopen')).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f) && f.slice(0, 10) < day).sort().slice(-n); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const bySym = new Map();
  for (const f of files) {
    const j = sw.readJsonSync(path.join(dirOf(dir), 'preopen', f), { fallback: null });
    if (!j || !Array.isArray(j.rows)) continue;
    for (const r of j.rows) if (r && r.sym && isNum(r.preVol)) (bySym.get(r.sym) || bySym.set(r.sym, []).get(r.sym)).push(r.preVol);
  }
  return { days: files.length, measured: files.length >= n, bySym };
}

/* ─────────────────────────── polite NSE client ─────────────────────────── */

function nseClient({ fetch, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), counter }) {
  const N = PREREG.NSE;
  let jar = '', jarAt = 0, lastAt = -Infinity;
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
  async function polite(url, headers) {
    if (!counter.take()) throw Object.assign(new Error(`NSE daily cap ${N.maxPerDay} reached`), { capped: true });
    const wait = lastAt + N.minGapMs - now(); if (wait > 0) await sleep(wait);
    lastAt = now();
    return fetch(url, { headers, timeout: 15000 });
  }
  async function cookies(force) {
    if (!force && jar && now() - jarAt < 5 * 60e3) return jar;
    const r = await polite(N.homeUrl, { 'User-Agent': UA, Accept: 'text/html', 'Accept-Language': 'en-US,en;q=0.9' });
    const sc = (r.headers && r.headers.raw && r.headers.raw()['set-cookie']) || [];
    jar = sc.map((c) => c.split(';')[0]).join('; '); jarAt = now();
    return jar;
  }
  async function getJson(url) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const c = await cookies(attempt > 0);
      const r = await polite(url, { 'User-Agent': UA, Accept: 'application/json, text/plain, */*', 'Accept-Language': 'en-US,en;q=0.9', Referer: 'https://www.nseindia.com/market-data/pre-open-market-cm-and-emerge-market', Cookie: c, 'X-Requested-With': 'XMLHttpRequest' });
      if ((r.status === 401 || r.status === 403) && attempt === 0) continue;
      if (!r.ok) throw new Error(`NSE ${r.status}`);
      const txt = await r.text();
      try { return JSON.parse(txt); } catch (e) { throw new Error('NSE non-JSON: ' + txt.slice(0, 60).replace(/\s+/g, ' ')); }
    }
    throw new Error('NSE blocked (401/403 twice)');
  }
  return { getJson };
}

/* ─────────────────────────── the live logger ─────────────────────────── */

/**
 * deps: now, fetch (node-fetch compatible; only NSE URLs), dir (data/hypotheses), alertsDir, blastDir, filingsDir,
 * foDir, bhavStkDir, sleep. No notify / inbox / order dependency exists — by design.
 */
function createLogger(deps = {}) {
  const now = deps.now || Date.now;
  const dir = dirOf(deps.dir);
  const D = {
    alerts: deps.alertsDir || path.join(ROOT, 'data', 'alerts-engine'),
    blast: deps.blastDir || path.join(ROOT, 'data', 'blast-watch', 'min'),
    filings: deps.filingsDir || path.join(ROOT, 'data', 'nse-filings'),
    fo: deps.foDir || path.join(ROOT, 'data', 'fo-eligibility'),
    bhav: deps.bhavStkDir || path.join(ROOT, 'bt-data', 'bhav-stocks'),
  };
  const fetchFn = deps.fetch || ((...a) => require('node-fetch')(...a));
  const L = { day: null, snaps: null, tBlast: null, tAlerts: null, tFilings: null, filingsDay: null, prior: undefined, fo: new Map(), st: null, busy: false, ticks: 0, lastError: null, lastTickAt: null, timer: null, written: { H1: 0, H2: 0, H3: 0, H4: 0 } };
  const counter = { take: () => { if (!L.st) return false; if (L.st.nseCalls >= PREREG.NSE.maxPerDay) return false; L.st.nseCalls++; writeState(L.day, L.st, dir); return true; } };
  const nse = nseClient({ fetch: fetchFn, now, sleep: deps.sleep, counter });

  function foSet(day) {
    if (L.fo.has(day)) return L.fo.get(day);
    let set = null;
    try {
      const files = fs.readdirSync(D.fo).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f) && f.slice(0, 10) <= day).sort();
      const j = files.length ? sw.readJsonSync(path.join(D.fo, files[files.length - 1]), { fallback: null }) : null;
      if (j && j.symbols) set = new Set(Object.keys(j.symbols));
    } catch (e) { noteCatch('fo-set', e); }
    L.fo.set(day, set);
    return set;
  }

  function rollDay(day) {
    L.day = day;
    L.st = readState(day, dir);
    L.snaps = snapStore({ ring: 20, retainBefore: [atHms(day, PREREG.H2.cutoffHms)] });
    L.tBlast = tailReader(path.join(D.blast, `${day}.jsonl.gz`), { gz: true });
    L.tAlerts = tailReader(path.join(D.alerts, `alerts-${day}.jsonl`));
    L.prior = undefined;
  }

  const write = (rows) => {
    const byDay = new Map(); for (const r of rows) (byDay.get(r.day) || byDay.set(r.day, []).get(r.day)).push(r);
    let n = 0; for (const [d, rs] of byDay) { const w = appendRows(d, rs, dir); n += w.length; for (const r of w) L.written[r.hypothesis]++; }
    return n;
  };

  function stepFilings(t) {
    const d = istDay(t);
    if (!L.filingsBooted) {
      /* first tick after a (re)start: yesterday's evening filings belong to today's session */
      L.filingsBooted = true;
      const y = new Date(Date.parse(d + 'T00:00:00Z') - 864e5).toISOString().slice(0, 10);
      write(deriveH3({ asOf: t, filings: readJsonl(path.join(D.filings, `${y}.jsonl`)), foSet }));
    }
    if (L.filingsDay !== d) { L.filingsDay = d; L.tFilings = tailReader(path.join(D.filings, `${d}.jsonl`)); }
    const lines = L.tFilings.read(); if (!lines.length) return;
    const fl = []; for (const l of lines) { try { fl.push(JSON.parse(l)); } catch (e) { noteCatch('filing-line', e); } }
    write(deriveH3({ asOf: t, filings: fl, foSet }));
  }

  function stepSession(t) {
    const day = L.day, m = istMin(t);
    if (m < OPEN - 1 || m > CLOSE + 1) return;
    const blastLines = L.tBlast.read();
    /* first read of the day (a mid-session start): the backlog of alerts needs the snapshots the ring will drop,
       so it is scored once on a full store of the same lines, then thrown away */
    const full = !L.sessionBooted && blastLines.length > L.snaps.S.rows.length + 20 ? snapStore({ ring: Infinity }) : null;
    L.sessionBooted = true;
    for (const l of blastLines) { L.snaps.ingestLine(l); if (full) full.ingestLine(l); }
    const al = []; for (const l of L.tAlerts.read()) { try { al.push(JSON.parse(l)); } catch (e) { noteCatch('alert-line', e); } }
    if (al.length) write(deriveH1({ day, asOf: t, alerts: al, snaps: full || L.snaps }));
    if (!L.st.h2 || (L.st.h2.why && m <= 9 * 60 + 30)) {
      if (t >= atHms(day, PREREG.H2.cutoffHms)) {
        if (L.prior === undefined) { try { L.prior = priorVolumes(cal().prevTradingDay(day), D.bhav); } catch (e) { noteCatch('prior-bhav', e); L.prior = null; } }
        const r = deriveH2({ day, asOf: t, snaps: L.snaps, priorVol: L.prior });
        const n = write(r.rows);
        L.st.h2 = { at: t, rows: n, why: r.why }; writeState(day, L.st, dir);
        if (r.why === 'NO_PRIOR_BHAV') L.prior = undefined;   /* the bhav job may land before 09:30: look again */
      }
    }
  }

  async function stepH4(t) {
    const day = L.day, H = PREREG.H4, h4 = L.st.h4 || (L.st.h4 = {});
    const from = atHms(day, H.fetchFromHms), to = atHms(day, H.fetchToHms);
    if (!h4.predictedAt && t >= from && (!h4.lastTryAt || t - h4.lastTryAt >= PREREG.NSE.attemptEveryMs)) {
      if (t < to) {
        h4.lastTryAt = t; h4.tries = (h4.tries || 0) + 1;
        try {
          const j = await nse.getJson(PREREG.NSE.preopenUrl);
          const p = parsePreopen(j);
          if (!p.ok) throw new Error(p.why);
          const lu = Math.max(...p.rows.map((r) => (isNum(r.lastUpdateAt) ? r.lastUpdateAt : 0)));
          if (lu > 0 && lu < atHms(day, H.minLastUpdateHms)) throw new Error(`pre-open snapshot not final yet (lastUpdate ${hms(lu)})`);
          const fetchedAt = now();
          const hist = volHistory(day, dir);
          sw.writeJsonSync(preopenFile(day, dir), { day, fetchedAt, fetchedHms: hms(fetchedAt), source: PREREG.NSE.preopenUrl, bad: p.bad, histDays: hist.days, rows: p.rows.map((r) => ({ ...r, ...h4Features(r, hist) })) });
          const n = write(deriveH4({ day, fetchedAt, parsed: p, hist }));
          Object.assign(h4, { predictedAt: fetchedAt, rows: n, universe: p.rows.length, lastError: null });
        } catch (e) { h4.lastError = e.message; noteCatch('h4-preopen', e); }
        writeState(day, L.st, dir);
      } else if (!h4.historyOnlyAt && istMin(t) < CLOSE && (h4.historyTries || 0) < 3 && (!h4.lastHistTryAt || t - h4.lastHistTryAt >= 5 * 60e3) && !fs.existsSync(preopenFile(day, dir))) {
        /* missed the 09:08–09:11 window: collect the day's pre-open for the 20-day history only — no prediction.
           At most 3 tries, 5 min apart (polite: a failing NSE is not hammered all day) */
        h4.lastTryAt = t; h4.lastHistTryAt = t; h4.historyTries = (h4.historyTries || 0) + 1; h4.missedWindow = true;
        try {
          const p = parsePreopen(await nse.getJson(PREREG.NSE.preopenUrl));
          if (!p.ok) throw new Error(p.why);
          const fetchedAt = now();
          sw.writeJsonSync(preopenFile(day, dir), { day, fetchedAt, fetchedHms: hms(fetchedAt), late: true, note: 'fetched after 09:11 — history only, NO prediction logged', source: PREREG.NSE.preopenUrl, bad: p.bad, rows: p.rows });
          h4.historyOnlyAt = fetchedAt;
        } catch (e) { h4.lastError = e.message; noteCatch('h4-history', e); }
        writeState(day, L.st, dir);
      }
    }
    const of = atHms(day, H.outcomeFromHms), ot = atHms(day, H.outcomeToHms);
    if (h4.predictedAt && !h4.outcomeAt && t >= of && t < ot && (!h4.lastOutTryAt || t - h4.lastOutTryAt >= PREREG.NSE.attemptEveryMs)) {
      h4.lastOutTryAt = t;
      try {
        const m = parseFoIndex(await nse.getJson(PREREG.NSE.foIndexUrl));
        if (!m.size) throw new Error('parse_failed: F&O index snapshot had no rows');
        const at = now();
        sw.writeJsonSync(preopenFile(day, dir, '-0945'), { day, at, hms: hms(at), source: PREREG.NSE.foIndexUrl, rows: [...m].map(([sym, q]) => ({ sym, ...q })) });
        const rows = readDay(day, dir);
        for (const r of rows) if (r.hypothesis === 'H4' && !r.outcome) r.outcome = h4Outcome(r, m.get(r.symbol), 'nse-0945');
        rewriteDay(day, rows, dir);
        Object.assign(h4, { outcomeAt: at, lastError: null });
      } catch (e) { h4.lastError = e.message; noteCatch('h4-outcome', e); }
      writeState(day, L.st, dir);
    }
  }

  async function tick() {
    if (L.busy) return;
    L.busy = true;
    try {
      const t = now(); L.ticks++; L.lastTickAt = t;
      const day = istDay(t);
      stepFilings(t);
      if (cal().isTradingDay(day)) {
        if (L.day !== day) rollDay(day);
        stepSession(t);
        await stepH4(t);
      }
      L.lastError = null;
    } catch (e) { L.lastError = e.message; noteCatch('tick', e); }
    finally { L.busy = false; }
  }

  function start(everyMs = 20000) {
    if (L.timer) return;
    L.timer = setInterval(() => { tick().catch((e) => noteCatch('tick-async', e)); }, everyMs);
    if (L.timer.unref) L.timer.unref();
    setTimeout(() => { tick().catch((e) => noteCatch('tick-first', e)); }, 5000).unref();
  }
  function stop() { if (L.timer) clearInterval(L.timer); L.timer = null; }
  const info = () => ({ running: !!L.timer, ticks: L.ticks, lastTickAt: L.lastTickAt, lastError: L.lastError, writtenSinceStart: { ...L.written }, day: L.day });
  return { tick, start, stop, info, L };
}

/* ─────────────────────────── status (the route) ─────────────────────────── */

function status({ dir, now = Date.now, logger = null } = {}) {
  const day = istDay(now());
  const rows = readDay(day, dir);
  const per = {}; for (const h of ['H1', 'H2', 'H3', 'H4']) per[h] = { rows: rows.filter((r) => r.hypothesis === h).length, withOutcome: rows.filter((r) => r.hypothesis === h && r.outcome).length };
  const st = sw.readJsonSync(stateFile(day, dir), { fallback: null });
  const ev = sw.readJsonSync(path.join(dirOf(dir), 'eval-latest.json'), { fallback: null });
  return {
    ok: true, info: INFO, note: 'LOG-ONLY forward test — nothing here is an alert or a trade signal (docs/249)',
    evalFrom: PREREG.evalFrom, prereg: PREREG,
    today: { day, rows: per, late: rows.filter((r) => r.loggedBy !== 'live').length, loggedOver10MinAfterRowTime: rows.filter((r) => r.loggedAt - r.t > 600000).length, nseCalls: st ? st.nseCalls : 0, h2: st ? st.h2 : null, h4: st ? { predictedAt: st.h4 && st.h4.predictedAt ? hms(st.h4.predictedAt) : null, outcomeAt: st.h4 && st.h4.outcomeAt ? hms(st.h4.outcomeAt) : null, missedWindow: !!(st.h4 && st.h4.missedWindow), lastError: st.h4 ? st.h4.lastError || null : null } : null },
    logger: logger ? logger.info() : null,
    evaluation: ev || { generatedAt: null, why: 'no evaluation yet — tools/hypotheses-daily.js writes it at 15:45; verdicts start from ' + PREREG.evalFrom,
      H1: { verdict: 'COLLECTING' }, H2: { verdict: 'COLLECTING' }, H3: { verdict: 'COLLECTING' }, H4: { verdict: 'COLLECTING' }, H4V: { verdict: 'UNMEASURED' } },
  };
}

module.exports = {
  PREREG, INFO, istDay, istMin, hms, atMin, atHms, readJsonl, tailReader, snapStore, loadSnapFile, stepOf, priorVolumes,
  deriveH1, deriveH2, deriveH3, classifyFiling, parseNseTime, effectiveSession, firstMove, mediaFor,
  parsePreopen, parseFoIndex, h4Features, h4Predict, deriveH4, h4Outcome, verdictOf,
  dirOf, dayFile, readDay, appendRows, rewriteDay, readState, writeState, preopenFile, volHistory, nseClient, createLogger, status,
};
